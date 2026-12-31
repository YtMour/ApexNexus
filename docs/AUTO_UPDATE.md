# ApexNexus 自动更新 · 运维手册

> 写给三个月后的自己：这份文档假设你**忘了**所有细节，只剩服务器 root shell 和这份文件。
> 组件间的一切约定（socket 协议、状态机、错误码、流水线）以冻结契约
> [plans/AUTO_UPDATE_CONTRACT.md](plans/AUTO_UPDATE_CONTRACT.md) 为准，本文只引用它的章节号；
> 契约改了而这里没改，以契约为准。
>
> 章节速查：§1 架构 · §2 首次铺设 · §3 日常发版（含 §3.1 canary 灰度怎么读）· §4 回滚 ·
> §5 演练 · §6 组织迁移 · §7 故障排查 · §8 状态文件。

---

## 1. 架构总览

契约 §0 的原图，照搬：

```
 GitHub (v* tag)
   └─ release.yml ──build──▶ ghcr.io/ytmour/apexnexus-api:vX.Y.Z  (+sha-, +latest)
         │                   ghcr.io/ytmour/apexnexus-web:vX.Y.Z
         └──────────────────▶ release.json (Release Asset)
                                      │ ①check（Updater 持 GH 只读凭据拉取）
 服务器宿主 ┌────────────────────────▼─────────────────────┐
 │  apexnexus-updater (systemd, 独立用户, 不碰 docker.sock)  │
 │   · Unix Socket: /run/apexnexus-updater/updater.sock      │
 │   · 状态目录:   /var/lib/apexnexus-updater/                │
 │   · 配置:       /etc/apexnexus-updater/config.env          │
 └───────▲───────────────────────────────────────────────────┘
         │ ②socket JSON-lines（HMAC 签名）  ※compose 只挂 socket 文件进 api 容器
   apexnexus-api 容器 ──③HTTP──▶ 管理员浏览器
         GET/POST /api/admin/update/{check,apply,status}
 ```

白话版——三个问题说清整个系统：

**谁持有凭据？** 只有 Updater。GitHub 只读 PAT（拉 GHCR 私有镜像 + 拉 Release 清单）和
HMAC secret 都只存在 `/etc/apexnexus-updater/config.env`（`root:updater` 0640，别的用户读不了）。
api 容器里**没有 docker.sock、没有源码、没有任何 GH token**（契约 §0 不变量 1、§12 决策 2）——
它只是通过一个只读语义的 Unix socket 文件对 Updater 喊话：「查一下」「更新」「现在什么状态」。
就算 api 容器被打穿，攻击者拿到的也只是三个 op 的门铃声。

**谁动容器？** 只有 Updater。`apply` 时 Updater 以 `updater` 用户（docker 组补充组成员，
契约 §6.4）跑 `docker compose pull / up -d --no-deps api web` 子进程，并亲手改写 `.env`
里的两行镜像指针。api 容器自己从不碰 docker——它只在被 recreate 前把 job_id 交回浏览器
（契约 §0 不变量 4：apply 是异步 job，解开「响应者即被杀进程」悖论）。

**真值在哪？** 服务器 `.env` 的四个镜像变量（`API_IMAGE` / `WEB_IMAGE` / `PREV_*`）。
**回滚 = 恢复 `.env` 里的镜像指针再 up 一次**（契约 §0 不变量 2）。tag 是给人看的，
digest 才是真值——pull 完必须比对（不变量 3），所以 `last_good.env` 里的两行就是全系统的
存档点，`dumps/` 里的 pg_dump 是数据库的存档点。

链路总结成一句话：**打 tag → CI 把镜像推 GHCR、把 release.json 挂 Release → 管理员在后台
点「更新」→ api 隔着 socket 让 Updater 干活 → Updater 改 `.env`、pull、recreate、等健康、
核版本，哪步炸了就照 `last_good.env` 滚回去。**

波 P144 起 release 流水分两层看：**镜像构建只等版本节奏闸**（api/web 的 needs 就它一个，
和四个测试 job 并行跑）；**release.json 由 manifest job 收 api + web + Journey E2E +
updater/后端/vet/前端单测全绿才写**——deploy-prod 和 Updater 读的都是 manifest，所以
部署门槛没变，变的是构建不再串在测试后面（10m46 → 5m35）。坏 tag 的结局：镜像躺在
GHCR 没人部署，`latest` 指针也没动。ci.yml 另挂 push 预检（main 分支），api-e2e 起栈
前登录 GHCR 拉私仓 `:latest`。

---

## 2. 首次铺设（一次性）

顺序很重要：**先装 Updater，再从 compose 重建 api/web**——因为新版 compose 会把
`${UPDATER_SOCK_HOST}` 挂进 api 容器，socket 文件不存在时 docker 会建一个同名**目录**，
后端检测到不是 socket 就一路 503 `updater_unavailable`（契约 §3）。

### 2.1 服务器建用户 / 组 / 目录

用仓库里的安装脚本（updater Agent 交付物，契约 §6.4 注释：「install.sh 负责建用户/组/目录/
`docker login ghcr.io`」）：

```bash
# 交叉编译产物丢上服务器（Updater 是纯 stdlib 独立 module，一个二进制完事，契约 §12 决策 6）
scp tools/updater/apexnexus-updater deploy/install.sh server:/tmp/

ssh server
cd /tmp && sudo bash install.sh          # 建 updater 用户/组、/etc/apexnexus-updater、
                                          # /var/lib/apexnexus-updater、装 systemd unit
sudo install -m 0755 /tmp/apexnexus-updater /usr/local/bin/apexnexus-updater
sudo systemctl daemon-reload
sudo systemctl enable --now apexnexus-updater
systemctl status apexnexus-updater        # active (running) 即成功
```

脚本建出来的布局（契约 §6.1）：

```
/etc/apexnexus-updater/config.env          # 配置（root:updater 0640）
/var/lib/apexnexus-updater/
  ├── state.json / last_good.env / history/ / dumps/ / lock/
/run/apexnexus-updater/updater.sock        # root:updater 0660（Updater 起来才有）
```

> 注意：`deploy/install.sh` 由 updater Agent 并行施工，若实际参数与本节有出入，以脚本
> `--help` / 脚本头注释为准，回来改这一节。

### 2.2 `/etc/apexnexus-updater/config.env` 逐字段

照契约 §6.2 模板写，`chmod 640`、`chown root:updater`：

```dotenv
COMPOSE_DIR=/opt/apexnexus
COMPOSE_FILE=docker-compose.yml
COMPOSE_BIN=docker
SOCKET_PATH=/run/apexnexus-updater/updater.sock
STATE_DIR=/var/lib/apexnexus-updater
RELEASE_MANIFEST_URL=https://raw.githubusercontent.com/<owner>/<repo>/manifest/release.json
UPDATE_HMAC_SECRET=<与服务器 .env 一致，openssl rand -hex 32>
GHCR_USER=ytmour
GHCR_TOKEN=<packages:read PAT>
API_HEALTH_URL=http://127.0.0.1:48880/api/health
HEALTH_TIMEOUT=120s
CANARY=true
CANARY_STABLE=30s
WEB_HEALTH_URL=http://127.0.0.1:48773/
DUMP_KEEP=3
```

| 字段 | 谁用 | 说明 / 填错的后果 |
| --- | --- | --- |
| `COMPOSE_DIR` | Updater | compose 子进程的工作目录，**docker-compose.yml 必须留在这个目录**；填错 → `compose_error` |
| `COMPOSE_FILE` | Updater | 一般不改；只有换 compose 文件名才动 |
| `COMPOSE_BIN` | Updater | 默认 `docker`；老机器用 `docker-compose` 才改 |
| `SOCKET_PATH` | Updater | 监听路径，必须和服务器 `.env` 的 `UPDATER_SOCK_HOST`、compose 挂载源三方一致 |
| `STATE_DIR` | Updater | 状态目录（§8）；systemd 的 `ReadWritePaths` 也指向它，两处要一致 |
| `RELEASE_MANIFEST_URL` | Updater | 拉 release.json（契约 §2）。默认指 Release Asset 主位置；Release 被删/改坏时切备用：`https://raw.githubusercontent.com/<owner>/<repo>/manifest/release.json` |
| `UPDATE_HMAC_SECRET` | Updater | 必须与服务器 `.env` 的 `UPDATE_HMAC_SECRET` **逐字节相同**；不一致 → 所有签名请求 `E_BADSIG`（§7）。**留空 = fail-closed**：只信本机 CLI，socket 全拒（契约 §5.2） |
| `GHCR_USER` | Updater | GHCR 登录用户名，PAT 所属账号（或 bot）的用户名 |
| `GHCR_TOKEN` | Updater | `packages:read` PAT（§2.3 签发）；过期/撤销 → `pull_failed` |
| `API_HEALTH_URL` | Updater | 健康轮询地址，走宿主机映射端口（`API_PORT` 改过就要跟着改） |
| `HEALTH_TIMEOUT` | Updater | waiting_healthy 的总预算，默认 120s；机器慢/迁移多可加大 |
| `CANARY` | Updater | 灰度总开关，默认 `true`：api 先换、稳 30s、再换 web（怎么读见 §3.1，契约 §14.1.1）。改成 `false` 退回一次到位——省下的 30 秒换来的是「web 也挂了才知道」，紧急安全修复才值得。**手滑填 `no`/`1` 不报错**：非 `false` 一律当 true，你以为关了其实没关 |
| `CANARY_STABLE` | Updater | 观察窗长度，默认 `30s`；窗内每 5s 复查一次 api health。`30` 当秒算、`1m` 也收；填 `0` 等于「api 一活就动 web」（灰度基本白开），填 `300s` 就是每次发版白等五分钟 |
| `WEB_HEALTH_URL` | Updater | web 存活探针，默认 `http://127.0.0.1:48773/`（走宿主映射端口，`WEB_PORT` 改过要跟着改）。它只要求「30s 内有 HTTP 响应」、状态码不挑——**指到 api 端口上也照样报绿**，于是 web 整层挂掉都没人吭声；指到不存在的端口 → 每次发版都 `web_unhealthy` 回滚（§7） |
| `DUMP_KEEP` | Updater | `dumps/` 保留几份 pg_dump，默认 3（§8） |

### 2.3 `docker login ghcr.io`：packages:read PAT 签发

为什么单独签发而不是用管理 token：Updater 只需要**拉**镜像，给 `packages:read` 就够；
私有仓拉 manifest 再补 `contents:read`。凭据泄漏时爆炸半径最小（契约 §12 决策 2 的延伸）。

白话步骤（网页）：

1. 登录 GitHub → 右上头像 → **Settings**；
2. 左列拉到最底 → **Developer settings**（或直接开 `github.com/settings/tokens`）；
3. **Fine-grained tokens** → **Generate new token**：
   - Name：`apexnexus-updater`；Expiration：按团队习惯（建议 ≤1 年，到期记得续，过期症状是 `pull_failed`）；
   - **Repository access**：选 ApexNexus 那个仓库（私有库拉 manifest 需要）；
   - **Permissions → Repository permissions**：`Contents: Read-only`、`Packages: Read-only`；
4. （备选，更省事）**Tokens (classic)** → Generate new token (classic) → 只勾 `read:packages` + `repo`；
5. 生成后**立刻复制**（`ghp_` / `github_pat_` 开头，离开页面就再也看不到）。

服务器上写入凭据——**必须以 updater 用户身份登**，因为 compose pull 是 Updater 进程
（`User=updater`，契约 §6.4）以它的 `HOME` 下的 docker config 找凭据，root 登了不算：

```bash
sudo -u updater -H bash -c 'read -rs T; docker login ghcr.io -u ytmour --password-stdin <<<"$T"'
# 提示后粘贴 PAT，回车

# 验证：以 updater 身份真拉一次
sudo -u updater -H docker pull ghcr.io/ytmour/apexnexus-api:latest
```

> 私有包的可见性：GHCR 首次 push 后包默认 private 且 linked 到仓库；仓库是 private +
> PAT 有 Packages:Read 即可拉，无需额外设置。组织迁移后见 §6。

### 2.4 服务器 `.env` 新增变量（照契约 §4）

追加到 `/opt/apexnexus/.env`。**哪些 Updater 会写、哪些人工维护**标在右列——
`API_IMAGE` / `WEB_IMAGE` 每次 apply 都会被 Updater 改写（先锚点到 `last_good.env` 再写，
契约 §6.3 第 2、7 步），人工手改它们是合法的回滚手段（§4.2）：

| 变量 | 示例 | 维护方 | 说明 |
| --- | --- | --- | --- |
| `API_IMAGE` | `ghcr.io/ytmour/apexnexus-api:1.3.0` | **Updater 写**，人工可改 | 镜像指针真值之一（不变量 2） |
| `WEB_IMAGE` | `ghcr.io/ytmour/apexnexus-web:1.3.0` | **Updater 写**，人工可改 | 同上 |
| `PREV_API_IMAGE` / `PREV_WEB_IMAGE` | `...:1.2.0` | **Updater 维护** | 仅回滚参考，别手改 |
| `GHCR_OWNER` | `ytmour` | 人工 | compose 默认镜像名的 owner 段；组织迁移时改它（§6） |
| `UPDATER_SOCKET` | `/run/apexnexus-updater.sock` | 人工 | **容器内**路径，固定值，别改 |
| `UPDATER_SOCK_HOST` | `/run/apexnexus-updater/updater.sock` | 人工 | **宿主**路径，compose 挂载源；必须 = config.env 的 `SOCKET_PATH` |
| `UPDATER_GID` | `999` | 人工 | 宿主 updater 组 gid（`id -g updater` 查），compose 用它给 api 容器 `group_add` |
| `UPDATE_HMAC_SECRET` | `<openssl rand -hex 32>` | 人工 | 与 config.env 同值；两边都永不入库（`.gitignore` 已挡 `.env`） |
| `RELEASE_MANIFEST_URL` | `https://github.com/.../release.json` | 人工（仅参考） | 真正生效的是 config.env 里那份（Updater 用它拉清单），`.env` 这行是备忘 |
| `APP_VERSION` / `GIT_SHA` | `1.3.0` / `a1b2c3d` | 人工（仅展示） | 仅供展示；**真值以容器内二进制 ldflags 为准**（契约 §1.3；§6.3 第 9 步版本复核核的是二进制） |

敏感项原则（契约 §4）：`POSTGRES_PASSWORD` / `JWT_SECRET` / `BOOTSTRAP_ADMIN_*` /
`UPDATE_HMAC_SECRET` 只存在于服务器 `.env` 和 `config.env` 两个文件里。

### 2.5 从 build 模式切到镜像模式（首次切换序列）

前提：服务器还在源码构建模式跑着、四个容器 healthy；仓库已带新版 compose（api/web 去掉
`build:` 改镜像变量，契约 §3）。**compose 文件切换后必须留在服务器上**——Updater 的
compose 子进程全靠它。

```bash
# ① 发一个基线 tag（用当前服务器实际跑的代码打，作为镜像模式的第一个已知好版本）
cd /path/to/repo
git tag v1.3.1 && git push origin v1.3.1
#    → 去 Actions 看 release.yml 三个 job（api / web / manifest）全绿（契约 §9）

# ② 服务器同步 compose 文件（还在源码模式的服务器直接 git pull；只拷文件也行）
cd /opt/apexnexus
git pull                                  # 或：scp repo/docker-compose.yml .
# ③ .env 追加 §2.4 的全部变量，API_IMAGE/WEB_IMAGE 指到基线版本 1.3.1

# ④ PAT 登录（§2.3，updater 用户身份）+ 装 Updater（§2.1、§2.2）
sudo systemctl enable --now apexnexus-updater
ls -l /run/apexnexus-updater/updater.sock   # socket 文件必须已存在（不是目录！）

# ⑤ 拉镜像并核对 digest（tag 是给人看的，digest 是真值，不变量 3）
docker compose pull api web
#    对照 release.json 里的 api_digest/web_digest：
docker image inspect ghcr.io/ytmour/apexnexus-api:1.3.1 \
  --format '{{range .RepoDigests}}{{.}}\n{{end}}'

# ⑥ 只重建 api/web（postgres/redis/uploads 都不动）
docker compose up -d --no-deps api web

# ⑦ 确认健康
docker compose ps                          # 四个 Up/healthy
curl -s localhost:48880/api/health         # data.version 应为 1.3.1（不是 dev！）
docker compose exec api ls /run/ | grep -i updater   # 是文件不是目录

# ⑧ 手写第一份回滚锚点（之后每次 apply，Updater 第 2 步会自动写，这份只是首次兜底）
sudo tee /var/lib/apexnexus-updater/last_good.env >/dev/null <<EOF
API_IMAGE=$(grep '^API_IMAGE=' .env | cut -d= -f2)
WEB_IMAGE=$(grep '^WEB_IMAGE=' .env | cut -d= -f2)
EOF
sudo chown updater:updater /var/lib/apexnexus-updater/last_good.env

# ⑨ 健康确认后，删源码依赖 —— compose 文件 + .env 必须留下
rm -rf backend frontend tools
ls /opt/apexnexus        # 应剩：docker-compose.yml  .env（.env.example 可选）

# ⑩ 回归：后台「版本更新」页 check 一次，current_version=1.3.1、has_update=false
```

---

## 3. 日常发版流程

从打 tag 到页面刷新，全程约 5-10 分钟：

1. **打 tag**（本地或 GitHub「Draft a new release」选新 tag 都行，CI 认 `v*` tag push，
   契约 §9）：

   ```bash
   git tag v1.4.0 && git push origin v1.4.0
   # 补发漏网的版本：Actions → release.yml → Run workflow（workflow_dispatch，填 tag）
   ```

2. **等 CI 三个 job 绿**：Actions → release.yml → `api` / `web` 并行构建推 GHCR
   （`<ver>`、`sha-<short>`、`latest` 三套 tag），`manifest` 汇总两个 digest 写
   release.json 双写（Release Asset + `manifest` orphan 分支，契约 §2、§9）。
   任何红 → 不发版，修了重推 tag 即可（tag 未发布前服务器无感知）。

3. **后台 check**：管理员登录 → 左侧「版本更新」（`/admin/update`）。进页面自动拉一次
   check（60s 缓存），显示 current / latest / changelog / 是否带迁移（契约 §8）。
   刚发完 tag 想立刻看到 → 点「检查更新」；Updater 侧清单有 5 分钟缓存（契约 §5.3 ①），
   等 `manifest_cached_at` 过去或再点一次即可。

   > 入口需要 **`update.manage`** 权限（P30b 起三接口都是路由级 enforce，契约 §14.1.3）：
   > 超管默认有，角色矩阵里跟随 `backup.read` 的默认值可调配——没这把键的角色左侧看不到
   > 「版本更新」这一项，手输 URL 也被路由级 gate 弹回。

4. **apply**：点「开始更新」→ 若 `requires_db_migrate=true`，弹确认框列出
   `migrations_added`（这就是为什么要先看清第 2 步 CI 算出来的迁移清单，契约 §2.1）→
   输入 `UPDATE` 二次确认 → POST apply 拿 `job_id`（202）。

5. **盯状态机**（契约 §5.4）：

   ```
   queued → pulling → digest_verifying → dumping → recreating
          → waiting_healthy → version_checking → healthy   ✅
   ```

   页面每 2s 轮询 status；**recreating 窗口里 api 容器正在被换，502 / 404 / 网络错误一律
   视为「仍在进行」**，连续失败超 180s 才显示 failed（契约 §8 交互 4）——所以中途
   页面短暂报错别慌，别去 ssh。
   （P30b 起这串 `state` 枚举不变，灰度分段看新增的 `phase_detail`——**默认就是灰度模式**，
   怎么读见 §3.1。）

6. **healthy 后刷新**：toast「更新完成」+ 顶部横幅提示刷新 → 浏览器强刷（web 镜像换了；
   `index.html` 是 no-cache、assets 带 hash，正常强刷一次即可，契约 §3.1）。

7. **抽查**（30 秒习惯）：`curl -s localhost:48880/api/health` 看 version 对得上；
   传一张头像 / 开一篇旧资讯确认 uploads 卷没丢。

### 3.1 canary 灰度发布怎么读

`CANARY` 默认就是 `true`（契约 §14.1.1），所以**默认情况下一次发版不是一刀切**：api 先换，
站住 30 秒，才动 web。于是日志天然分两段读——第一段看后端、第二段看前端壳，
两段之间那 30 秒是**唯一免费的后悔窗口**。

先学会一行命令看游标（`phase_detail` 就是「现在在灰度哪一段」，`state` 枚举 P30b 没变）：

```bash
grep -E '"(state|phase_detail|failure_class|rolled_back)"' /var/lib/apexnexus-updater/state.json
# 想连日志一起看：把 logs 段的 ts/level/msg 也 grep 出来，或 jq '.logs[-8:]'
```

**第一段：api 灰度 + 观察窗**（形如，msg 文案以实现为准）：

```text
recreating       phase_detail=api_recreate    改写 .env 镜像指针 → ...:1.4.0 / ...:1.4.0
recreating       phase_detail=api_recreate    docker compose up -d --no-deps api 完成
waiting_healthy  phase_detail=api_healthy     轮询 http://127.0.0.1:48880/api/health
waiting_healthy  phase_detail=api_healthy     健康检查通过
version_checking phase_detail=api_healthy     复核 /api/health 的 version 字段
waiting_healthy  phase_detail=canary_stable   观察窗 30s（每 5s 复查 api health）   ← 后悔窗开始
```

读法：

- `up -d --no-deps api` 这行是分界——**它后面没有 web**。此刻老 web 还在跑、新 api 已经上，
  站的是「新后端 + 老前端」的半程状态。能这么站的前提是迁移纪律「只加不改不删」
  （契约 §12 决策 5）：老前端解析新 api 的响应必须还成立。
- 「健康检查通过」和 version 复核两行都过了才算灰度第一段成功；version 核的是 **api 二进制里
  的 ldflags 版本**（契约 §1.3），不是 `.env` 的 `APP_VERSION`。
- `canary_stable` 出现 = 新 api 已经在扛真实流量。窗内每 5s 复查一次（常规健康轮询是 3s 一次，
  窗内刻意放松：它不再是「等启动」，是「看它站不站得住」）。

**第二段：web 跟进 + 探针 + 审计留痕**：

```text
recreating       phase_detail=web_recreate   docker compose up -d --no-deps web 完成
recreating       phase_detail=web_recreate   web 探针 http://127.0.0.1:48773/ 有响应
version_checking phase_detail=pinned         .env 补 pinned-api-digest / pinned-web-digest
healthy                                 更新完成：1.4.0（a1b2c3d）
```

web 探针只要求「30s 内有 HTTP 响应」，**状态码不挑**——nginx 起来就返回东西（哪怕是 502 也算活）。
所以它挡的是「web 容器根本没起来 / 端口指错」，不挡「web 起来了但页面是错的」，
后者还得靠你自己开一眼浏览器。最后那两行 `pinned-*-digest` 是审计留痕（契约 §14.1.2），
注释不是真值，别拿它做校验。

**观察窗内 api 挂了会怎样**：窗内复查不过（容器退出循环、新迁移写崩、OOM）→ 走 `rolling_back`：
恢复 `last_good.env` 后 `up -d --no-deps api web` **一把回**——**回滚不灰度**，不会退回
「老 api + 新 web」这种半吊子，两个一起回锚点，然后重新轮询健康。终态是
`healthy` + `rolled_back=true` + `failure_class=health_timeout`，前端红色横幅（契约 §8 交互 5）。
你这边最多损失 30 秒；用户侧的损失是 api 换容器 + 回滚两次重启的窗口，而 web 在这两段
**一次都没被动过**——这也是灰度真正省钱的地方：观察窗里 api 挂了，故障面只有 api 那一个容器，
不像一次到位那样 api/web 一起翻车。

**什么时候值得 `CANARY=false`**（紧急安全修复想快，就是它）：

- 打的是**安全补丁**（鉴权 / JWT / 上传路径穿越之类），你在跟一个正在利用它的人赛跑，
  每次发版省下的 30 秒都要抢；
- 这次改动 **api web 必须原子生效**（新 api 的响应格式老前端根本解析不了），
  半程窗口本身就是故障，观察窗纯属白等；
- 迁移很大、pg_dump + 启动迁移本身要跑一两分钟，观察窗只是把「什么时候开始回滚判定」往后推。

临时关（改 config.env + restart，**别改仓库**；config.env 是启动时读的，不 restart 不算改）：

```bash
sudo sed -i 's/^CANARY=.*/CANARY=false/' /etc/apexnexus-updater/config.env
sudo systemctl restart apexnexus-updater
# ... 发版 ...
sudo sed -i 's/^CANARY=.*/CANARY=true/'  /etc/apexnexus-updater/config.env
sudo systemctl restart apexnexus-updater      # 记得开回来，否则以后每次发版都没有后悔窗
```

> 演练影响：§5.1 坏 tag 演练在 `CANARY=true` 下轨迹会多两段（api 变 alpine → 观察窗复查不过 →
> `rolling_back` 一把回），`failure_class` 仍是 `health_timeout`，验收点 A-E 一个不变。
> 想专门演练 v1 那条一次到位路径，就临时 `CANARY=false` 再跑。

---

## 4. 回滚

### 4.1 自动回滚怎么发生

契约 §6.3 流水线简化版（step 4-9 任何一步失败都走回滚分支）：

```
apply 落盘 job → 锚点：.env 两行先写进 last_good.env（先锚点后动手）
  → pulling → digest_verifying → dumping → recreating → waiting_healthy → version_checking → healthy ✅
        ✕ 任意失败                     │
        ▼                              │
   rolling_back：恢复 last_good.env → up -d --no-deps api web
        → 再走 waiting_healthy → version_checking
        → healthy 且 rolled_back=true ✅     ✕ 回滚也失败 → failed（人工介入，走 §4.2）
```

要点：**回滚不需要网络重拉**——last_good 版本的镜像还在本地；回滚后的 healthy 是带
`rolled_back=true` 的终态，前端显示红色横幅 + `failure_class` + 日志尾部（契约 §8 交互 5），
七个 failure_class（第七类 `web_unhealthy` 是 P30b 新增）见契约 §5.4 与 §14.1.1。
canary 开着的时候注意：**回滚不灰度**——恢复 `last_good.env` 后 api web 一把回，
不会退回「老 api + 新 web」的半程状态（契约 §14.1.1）。

### 4.2 手动回滚（三层兜底，从轻到重）

**第一层：Updater 的 rollback op**（契约 §5.3 ④，回到 `last_good.env` 并重建）。
签名公式（契约 §5.2）：`sig = HMAC_SHA256(secret, op + "\n" + (job_id||"-") + "\n" + ts + "\n" + nonce)`，
ts 是 Unix 毫秒、容差 ±60s（服务器时间漂了就先 `chronyc makestep`）。nc 一行式：

```bash
# root 执行（socket 是 root:updater 0660；没 nc 就 apt install netcat-openbsd）
SECRET=$(grep '^UPDATE_HMAC_SECRET=' /etc/apexnexus-updater/config.env | cut -d= -f2-)
TS=$(date +%s%3N); NONCE=$(openssl rand -hex 16)
SIG=$(printf 'rollback\n-\n%s\n%s' "$TS" "$NONCE" \
      | openssl dgst -sha256 -hmac "$SECRET" -hex | awk '{print $NF}')
printf '{"op":"rollback","ts":%s,"nonce":"%s","sig":"%s"}\n' "$TS" "$NONCE" "$SIG" \
  | nc -U /run/apexnexus-updater/updater.sock
# → {"ok":true,"op":"rollback","job_id":"..."}，之后同 §4.1 流水线自动滚回

# 顺手可发的 check / status（把 op 换掉即可；status 可带 job_id）：
printf '{"op":"check","ts":%s,"nonce":"%s","sig":"%s"}\n' "$TS" "$NONCE" "$SIG" \
  | nc -U /run/apexnexus-updater/updater.sock
```

**第二层：`.env` 手改**（Updater 本身坏了 / systemd 起不来时用）。回滚锚点就在
`/var/lib/apexnexus-updater/last_good.env`（API_IMAGE/WEB_IMAGE 两行，apply 第 2 步自动写）：

```bash
cd /opt/apexnexus
cat /var/lib/apexnexus-updater/last_good.env      # 对照目标值
# 删掉 .env 里坏的两行，把锚点两行原样追加回去（或干脆 vim 手改）
cp .env .env.bak-manual
sed -i '/^API_IMAGE=/d; /^WEB_IMAGE=/d' .env \
  && grep -E '^(API_IMAGE|WEB_IMAGE)=' /var/lib/apexnexus-updater/last_good.env >> .env
docker compose up -d --no-deps api web
curl -s localhost:48880/api/health               # version 应回到旧版
# 滚完记得把 /etc/apexnexus-updater 那边修好，否则下一个 job 还是手动
```

（`PREV_API_IMAGE` / `PREV_WEB_IMAGE` 是再往前一版的参考——last_good 也炸了的极端情况才用。）

**第三层：数据库快照恢复**（新版本迁移写坏了数据才需要；正常回滚不动库，迁移纪律是
「只加不改不删」，契约 §12 决策 5）。Updater 每次 apply 前用 `pg_dump -Fc` 存了快照
（契约 §6.3 第 6 步，`dumps/<job_id>.dump`，失败只 warn 不中断）：

```bash
# ① 停 api 减少写入冲突（web 可以留着挡 502）
docker compose stop api

# ② 恢复（-Fc 是 custom 格式，用 pg_restore 不是 psql；-T 去 TTY 走管道）
docker compose exec -T postgres pg_restore -U apex -d apexnexus \
  --clean --if-exists --no-owner \
  < /var/lib/apexnexus-updater/dumps/<job_id>.dump

# ③ 拉回 api
docker compose up -d api
curl -s localhost:48880/api/health
```

整库彻底重建的极端情况（drop 重来再灌）：

```bash
docker compose stop api
docker compose exec -T postgres psql -U apex -d postgres \
  -c 'DROP DATABASE apexnexus WITH (FORCE); CREATE DATABASE apexnexus OWNER apex;'
docker compose exec -T postgres pg_restore -U apex -d apexnexus \
  --no-owner --if-exists < /var/lib/apexnexus-updater/dumps/<job_id>.dump
docker compose up -d api
```

> dumps 是敏感文件（整库含密码哈希），按 §4.5/4.6 备份的保管级别对待。

---

## 5. 演练手册

上线前各跑一轮，之后建议每季度各一轮。两个演练共用验收点。

### 5.1 坏 tag 演练（伪造一个起不来的版本）

思路：不真造坏镜像，直接把 `.env` 两个指针指到 **alpine:3.20**——服务器上现成就有
（uploads-init 用它，pull 零成本），alpine 里没有 api 二进制，healthcheck 永远不过，
正好把 `health_timeout → rolling_back` 这条路走通。

> 为什么两个指针都要指坏：健康检查和版本复核都打在 **api** 上（`API_HEALTH_URL`、
> health 的 version 字段，契约 §1.4、§6.3 第 8-9 步）。只指坏 `WEB_IMAGE` 的话 api 照样
> healthy、版本照样对，状态机会停在 healthy 而站点整层 502——那是另一个真实故障场景
> （web 挂了），但触发不了状态机回滚，验收不到本节目标。

```bash
# ① 记录现场
cd /opt/apexnexus
cp .env .env.bak-$(date +%F)
cat /var/lib/apexnexus-updater/last_good.env

# ② 指坏（模拟「manifest 里就是一个坏版本」）
sed -i 's|^API_IMAGE=.*|API_IMAGE=alpine:3.20|; s|^WEB_IMAGE=.*|WEB_IMAGE=alpine:3.20|' .env

# ③ 触发：后台「版本更新」页点开始更新，或用 §4.2 的 nc 一行式发 op=apply
#    （走后台页面更真实——顺带演练前端横幅）
```

预期状态机轨迹（HEALTH_TIMEOUT=120s，所以 waiting_healthy 会挂两分钟，别急着杀）：

```
queued → pulling（秒过，本地有 alpine）→ digest_verifying → dumping
       → recreating（api/web 都变成 alpine，闪退循环）
       → waiting_healthy（轮询满 120s）→ 失败
       → rolling_back（恢复 last_good.env → up -d）
       → waiting_healthy → version_checking → healthy（rolled_back=true，failure_class=health_timeout）
```

> digest_verifying 小插曲：alpine 的 digest 当然不等于「manifest digest」——演练走
> 的是手改 `.env` 而非真 manifest，Updater 校验对象是远端清单；若你的 Updater 实现在
> 无 job 清单时按本地校验放行/拦截，以实际行为为准，拦下来 `digest_mismatch` 回滚
> 同样是合格演练结果（路径不同、验收点相同）。

**验收点（两个演练通用）：**

```bash
# A. .env 已回到 last_good 两行
grep -E '^(API_IMAGE|WEB_IMAGE)=' /opt/apexnexus/.env

# B. 服务活着、版本正确
docker compose ps                                   # 全 Up/healthy
curl -s localhost:48880/api/health                  # version = 演练前版本

# C. uploads 卷 10001 无损（api 容器换了 N 次，卷属主不能被 root 重建污染）
docker run --rm -v apexnexus_apexnexus-uploads:/data alpine \
  sh -c 'stat -c "%u:%g %a" /data'                  # 期望输出：10001:10001 755

# D. 状态留痕
cat /var/lib/apexnexus-updater/state.json | head -40    # rolled_back=true, failure_class 对
ls /var/lib/apexnexus-updater/history/                  # 本 job 快照已归档

# E. 前端横幅：红色「已回滚」+ failure_class + 日志尾部（契约 §8 交互 5）

# 收尾
mv /opt/apexnexus/.env.bak-* /opt/apexnexus/.env   # 若 C 步前 .env 还没被 Updater 复原
```

### 5.2 断网演练（GHCR 拉不到）

思路：在宿主上把 `ghcr.io` 的 443 挡掉，预期 `pulling` 阶段失败 → `pull_failed` 回滚。
回滚本身不拉新镜像（last_good 版本在本地），所以断网也能滚回去——这正是设计意图。

```bash
# ① 解析并挡（ghcr.io 在 CDN 后面可能解析出多个 IP，循环全挡；
#    挡 OUTPUT 是因为 pull 是 dockerd 进程从宿主发出的）
for ip in $(getent ahostsv4 ghcr.io | awk '{print $1}' | sort -u); do
  sudo iptables -I OUTPUT -d "$ip" -p tcp --dport 443 -j DROP
  echo blocked $ip
done
#    备胎（CDN IP 挡不干净时）：echo "127.0.0.1 ghcr.io" | sudo tee -a /etc/hosts
#    注意 dockerd 有 DNS 缓存，hosts 法可能要 sudo systemctl restart docker（容器会短暂闪断）

# ② 确认挡住了
curl -sv --max-time 5 https://ghcr.io/ 2>&1 | tail -3     # 应超时/拒绝

# ③ 触发 apply（同 §5.1 ③）
```

预期状态机轨迹：

```
queued → pulling（docker compose pull 卡到报错）→ 失败
       → rolling_back（恢复 last_good.env → up -d，本地镜像直接起）
       → waiting_healthy → version_checking → healthy（rolled_back=true，failure_class=pull_failed）
```

**验收点：** §5.1 的 A-E 全跑一遍，另外：

```bash
# F. failure_class 与日志
grep -o '"failure_class":"[^"]*"' /var/lib/apexnexus-updater/state.json   # pull_failed
journalctl -u apexnexus-updater --since "-10min" | grep -iE 'pull|error'

# G. 前端状态轮询的容错窗口：api 被 recreate 期间页面会短暂报错，全程不应显示「failed」（契约 §8 交互 4）
```

收尾：

```bash
for ip in $(getent ahostsv4 ghcr.io | awk '{print $1}' | sort -u); do
  sudo iptables -D OUTPUT -d "$ip" -p tcp --dport 443 -j DROP
done
sudo iptables -L OUTPUT -n | grep 443        # 应为空
# hosts 备胎法：删掉 /etc/hosts 里加的那行，systemctl restart docker
curl -s --max-time 5 https://ghcr.io/ >/dev/null; echo "恢复: $?"
```

---

## 6. 组织迁移预案（个人仓 → 组织仓）

**为什么代码零改动**（契约 §0 不变量 2 + §9）：CI 的镜像名全程由
`github.repository_owner` / 仓库名推导、不硬编码；compose 镜像默认值的 owner 段走
`GHCR_OWNER` 变量；api 容器里没有 token、没有 compose 文件以外的部署知识；服务器真值
全在 `.env` + `config.env` 两个文件里。所以迁移 = **建仓、推 tag、改两个文件的若干行、
换 PAT、重登一次、演练一轮**，仓库里一行代码都不碰。

Checklist（按顺序打勾）：

- [ ] **1. 组织建仓**：org 下建 `apexnexus`（**仓库名必须一致**——GHCR 包名跟仓库名走，
      镜像名变了 `.env` 就得改两截）；private，与现状一致。
- [ ] **2. 仓设置**：Settings → Actions → General → Workflow permissions 选
      **Read and write**（release.yml 的 `permissions:` 块已声明 `contents:write, packages:write`，
      组织侧默认若是 read-only 会被它压住，但要确认 org 没强制策略）。
- [ ] **3. 迁 tag 与分支**：

      ```bash
      git remote add org git@github.com:<org>/apexnexus.git
      git push org --tags                # tag 全量（release.yml 认 tag push 触发）
      git push org main                  # 或整仓镜像：git push org --mirror（确认 org 仓是空仓）
      ```

- [ ] **4. 出基线**：推一个已有 tag 或手动 `workflow_dispatch`（填 tag）触发一轮 release.yml；
      等 api / web / manifest 三 job 绿 → GHCR 出现 `ghcr.io/<org>/apexnexus-{api,web}`，
      Release Asset 与 `manifest` orphan 分支就位（CI 自己推的，不用手建）。
      首次 push 后去 org 仓 Settings 或 GHCR 页面确认包已建、可见性正确。
- [ ] **5. 改服务器 `.env`**（人工维护项）：

      ```dotenv
      GHCR_OWNER=<org>
      API_IMAGE=ghcr.io/<org>/apexnexus-api:<当前版本>
      WEB_IMAGE=ghcr.io/<org>/apexnexus-web:<当前版本>
      RELEASE_MANIFEST_URL=https://raw.githubusercontent.com/<org>/apexnexus/manifest/release.json
      ```

      （`PREV_*` 不动——它们只是参考，指向旧仓的历史 tag 也无妨。）
- [ ] **6. 换 PAT + 改 `config.env`**：新 PAT 按 §2.3 步骤签发，Repository access 选
      **org 的仓**（Packages:Read + Contents:Read）；旧 PAT 确认无他用后撤销。

      ```dotenv
      # /etc/apexnexus-updater/config.env
      RELEASE_MANIFEST_URL=https://raw.githubusercontent.com/<org>/apexnexus/manifest/release.json
      GHCR_USER=<bot 或成员用户名>
      GHCR_TOKEN=<新 PAT>
      ```

      ```bash
      sudo systemctl restart apexnexus-updater
      ```

- [ ] **7. 重跑 docker login**（updater 用户身份，新 PAT）：

      ```bash
      sudo -u updater -H bash -c 'read -rs T; docker login ghcr.io -u <GHCR_USER> --password-stdin <<<"$T"'
      sudo -u updater -H docker pull ghcr.io/<org>/apexnexus-api:<当前版本>   # 验证
      ```

- [ ] **8. 演练一轮 check + rollback**：
      - `op=check`（§4.2 一行式）→ 应返回 `has_update=false`、`current_version` 正确、
        `manifest_cached_at` 是新的——说明新仓的 Release 清单拉通了；
      - 再跑一轮 §5.1 坏 tag 演练，确认 pull / recreate / 回滚在新前缀下全通；
      - 发一个真实 `vX.Y.Z+1` patch tag 走完整 §3 流程收官。
- [ ] **9. 清理**：旧仓 Archive（只读不删——GHCR 里旧包和 release.json 历史留着当保险）；
      删本地 `org` remote 视习惯。

> 回滚预案：第 5-7 步任何一步做错，`.env` 前缀改回个人仓 + PAT 换回 + restart updater
> 即恢复——前提是旧仓**只 Archive 不删**（Archive 后 GHCR 拉取仍可用；彻底删仓则旧包
> 需临时改回 public 或重新 link，所以先 Archive 观察两周再决定）。

---

## 7. 故障排查表

| 码 / 现象 | 在哪看到 | 原因 | 处置 |
| --- | --- | --- | --- |
| `E_BUSY` | apply 响应 / updater 日志 | `lock/` 被占：已有 job 在跑（契约 §6.3 第 1 步） | 等当前 job 结束（status 可查）；updater 崩在 job 中间时锁会残留——`ps` 确认无 apply 子进程后 `rmdir /var/lib/apexnexus-updater/lock`，再看 state.json 决定 rollback |
| `E_BADSIG` | apply/check 响应；后端 500 `updater_auth`（契约 §7.1） | 两边 `UPDATE_HMAC_SECRET` 不一致，或服务器时间漂出 ±60s 容差（契约 §5.2） | ① 逐字节比对 `.env` 与 `config.env` 的 secret（注意 `cut -d=` 截值时尾部空格/换行）；② `chronyc makestep` 校时后重试 |
| `updater_unavailable` | check 返回 503（契约 §7.1） | socket 不存在 / 是目录不是文件 / updater 没起 / `UPDATER_SOCK_HOST` 与 `SOCKET_PATH` 不一致 | ① `systemctl status apexnexus-updater`；② `ls -l /run/apexnexus-updater/updater.sock`（**s 开头**才算 socket，`d` 开头是 compose 建的目录假挂载——删目录、起 updater、`up -d api` 重挂）；③ 比对三方路径（§2.4 表） |
| `confirm_required` | apply 返回 409，data 带 `migrations_added`（契约 §7.2） | `requires_db_migrate=true` 但请求没带 `confirm_migration=true`——这是**特性不是故障** | 看清迁移清单（后端和 Updater 各挡一层），回后台重新点「开始更新」，确认框输入 `UPDATE` |
| `job_running` | apply 返回 409 `job_running`（契约 §7.2，即 E_BUSY 的 HTTP 面） | 同 `E_BUSY` | 同 `E_BUSY`；前端场景下刷新页面看轮询里的当前 job 即可 |
| `digest_mismatch` | 状态机停在 digest_verifying 后回滚；failure_class 同名（契约 §5.4、§6.3 第 5 步） | 本地缓存 tag 指向旧镜像 / ghproxy 之类的中间层缓存 / manifest 与镜像不配套 | ① `docker image inspect <img> --format '{{.RepoDigests}}'` 对比 release.json 的 digest；② `docker compose pull api web` 强制重拉（必要时先 `docker rmi`）；③ 核对 `RELEASE_MANIFEST_URL` 是否指对了仓/分支 |
| `health_timeout` | waiting_healthy 挂满 `HEALTH_TIMEOUT` 后回滚；failure_class 同名（契约 §6.3 第 8 步） | api 起不来：迁移 SQL 报错、配置错、镜像本身坏、健康 URL 端口错 | ① `docker compose logs api --tail 100`（回滚前的日志先抄下来，或看 history/ 快照的 logs 字段）；② 手跑 §4.2 第二层确认能滚回；③ 修好后发 patch tag 重发；④ 数据写坏才动 §4.2 第三层 pg_restore |
| `version_mismatch` | version_checking 失败回滚；failure_class 同名（契约 §6.3 第 9 步） | health 返回的 version ≠ manifest.version：镜像里是旧二进制（构建时 build-arg 没注入 / 拉到了 tag 缓存） | ① `curl -s localhost:48880/api/health` 看实际 version；② 查 release.yml 的 `APP_VERSION` build-arg 是否进了 Dockerfile（契约 §1.2、§9）；③ digest 比对排除缓存；④ 通常随 digest_mismatch 一起出现，先修 pull 链 |
| `web_unhealthy` | web recreate 后 30s 探针不出声 → 回滚；failure_class 同名（契约 §14.1.1 ⑦e，**P30b 新增第七类**，只在 `CANARY=true` 时可能出现） | web 容器重建后 `WEB_HEALTH_URL` 没人应：nginx 起不来（`/api/` 反代缓存了旧容器 IP，见 DEPLOY.md §6 那条 502）、`WEB_PORT` 改了而 config.env 没跟着改、web 镜像本身坏 | ① `curl -i localhost:48773/` 直接打探针地址（**任何状态码都算活**，超时/拒绝才是真挂）；② `docker compose ps web` + `docker compose logs web --tail 50`（回滚前的日志先看 history/ 快照）；③ 核对 `WEB_HEALTH_URL` 端口 = `.env` 的 `WEB_PORT`；④ 已经自动回滚成 last_good（api web 一把回），修好后发 patch tag 重发；⑤ 想先把站跑起来不等探针：`CANARY=false` + `systemctl restart apexnexus-updater`（代价：web 挂了没人报） |

> 通用三板斧：`cat /var/lib/apexnexus-updater/state.json`（当前 job 全量状态 + logs）、
> `ls /var/lib/apexnexus-updater/history/`（历史 job 快照）、
> `journalctl -u apexnexus-updater -e`（systemd 视角）。

---

## 8. 日志与状态文件

全在 `/var/lib/apexnexus-updater/`（契约 §6.1）：

| 路径 | 内容 | 格式 | 清理策略 |
| --- | --- | --- | --- |
| `state.json` | 当前/最近一个 job 的状态 | 单个 JSON：`job_id / state / failure_class / started_at / updated_at / deadline_at / target{api_image,web_image,version} / previous{...} / logs[{ts,level,msg}]`；**tmp+rename 原子写**，任何时刻读都是完整 JSON | 不清理，永远只有「最近一个」；完成时快照复制进 `history/` 后原地继续作为最新态 |
| `state.json` 的 `phase_detail`（P30b 新增） | 灰度分段游标：现在在 canary 的哪一段 | 空 / `api_recreate` / `api_healthy` / `canary_stable` / `web_recreate` / `pinned`（契约 §14.1.1）；`CANARY=false` 时恒为空，P30b 之前的历史快照同理——**`state` 枚举没变，分段只认这个字段** | 跟着 state.json 一起原子写、一起归档进 `history/`，无独立文件、无独立清理 |
| `.env` 的 `# pinned-*-digest=` 注释行（P30b 新增） | digest 审计留痕：「现在跑的两个 digest 当时是谁拉进来的」 | `/opt/apexnexus/.env` 里紧跟在 `API_IMAGE` / `WEB_IMAGE` 下方两行：`# pinned-api-digest=sha256:...` / `# pinned-web-digest=sha256:...`；**是注释不是变量**，compose 与 Updater 都不读它 | **幂等维护**：每次写 `.env` 先摘旧行再追加，永远只有这两行；人工删了下次 apply 自己长回来。**不是真值**——真值仍是 `digest_verifying` 步骤与 manifest 的比对（契约 §14.1.2）；结构化版本是 state.json 的 `applied_api_digest` / `applied_web_digest`，两处不一致时以字段为准 |
| `history/` | 每个**完成** job 一份 state 快照 | 同 state.json 结构，按 job_id 命名 | 每次发版 +1，量极小（一年几十个）；要洁癖就 `find /var/lib/apexnexus-updater/history -type f -mtime +365 -delete`，没有强制 |
| `last_good.env` | 回滚锚点 | dotenv **恰好两行**：`API_IMAGE=` / `WEB_IMAGE=`（契约 §6.1、§6.3 第 2 步：每次 apply 先锚点后动手） | 不清理；**只许 Updater 写**（或 §2.5 ⑧ 首次手建）；人只读不写，回滚时是抄它不是改它 |
| `dumps/` | 升级前数据库快照 | `pg_dump -Fc` custom 格式（恢复用 pg_restore，见 §4.2 第三层）；文件名 `<job_id>.dump` | **自动**：保留 `DUMP_KEEP=3` 份（契约 §6.2），多余的 Updater 自己删；手动加删都行，别清空——这是数据兜底 |
| `lock/` | mkdir 式 job 锁 | 空目录，存在即有 job | 正常自动释放（§6.3 第 10 步）；唯一要手动 `rmdir` 的场景见 §7 `E_BUSY` 行 |

脱敏规则（契约 §5.4，读日志时别奇怪）：logs 只记操作语义与镜像引用——**不 dump `.env`
全文、不记 secret、digest 截前 19 位**。所以日志里看到 `sha256:1234567890123456`
这种「短 digest」是正常的，不是截断损坏。

敏感性分级：`state.json` / `history/` / `last_good.env` 只有镜像引用（低敏）；
`dumps/` 是**整库快照含密码哈希**，与 §4 备份同级别保管，`/var/lib` 目录权限别放开。
