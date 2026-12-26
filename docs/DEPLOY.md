# 部署指南（生产 / 演示）

> 目标：一条命令起全栈（Postgres + Redis + API + nginx），空库只建一个初始管理员，不带任何演示数据。
> 演示/测试环境用环境变量覆盖即可，不需要改代码。

## 1. 生产部署（默认）

> **两种模式并存**：本节是**源码构建模式**（`up -d --build`），适合开发机与首次铺设
> ——第一次总得在本机 build 出镜像把基线跑起来。生产服务器日常发版推荐**镜像拉取模式**：
> 服务器上只留 `docker-compose.yml` + `.env`，从 GHCR 拉官方镜像，见第 5 节「镜像拉取模式」。

```bash
cp .env.example .env          # 首次
# 至少改这三项（不要用默认值）：
#   JWT_SECRET=<32 字节以上随机串>
#   BOOTSTRAP_ADMIN_USERNAME / BOOTSTRAP_ADMIN_PASSWORD（首次启动建超管，8 位以上）
#   CORS_ORIGINS=https://你的域名

docker compose up -d --build
docker compose ps             # 四个容器都应是 Up / healthy
curl -s localhost:48880/api/health
```

- 默认端口：Web `48773`、API `48880`、Postgres `48532`、Redis `48379`（都可在 `.env` 改）。
- `SEED_DEMO` 默认 **false**：空库不会写入演示用户 / 队伍 / 赛事。
- 首次启动若配置了 `BOOTSTRAP_ADMIN_*`，会创建一个超管；账号已存在则跳过，**不会覆盖密码**。
- 登录后第一件事：在「个人资料」改密码；上线前确认：
  - `CAPTCHA_DEV_CODE` 为空；
  - `RATE_LIMIT_ENABLED=true`；
  - `JWT_SECRET` 不是演示值（启动日志会警告）；
  - 上传目录是命名卷（compose 已配 `apexnexus-uploads`）。
- 反向代理 / HTTPS：Web 容器里的 nginx 负责 `/api/` 与 `/uploads/` 反代；
  前面再挂一层 HTTPS 反代时，把 `TRUSTED_PROXIES` 设成上游网段（默认已包含内网段）。

## 2. 演示 / 端到端测试环境

```bash
# 冷门端口 + 种子数据 + 联调验证码（不要在生产开）
SEED_DEMO=true \
RATE_LIMIT_ENABLED=false \
CAPTCHA_DEV_CODE=246810 \
SIGNUP_DAILY_LIMIT=200 \
API_PORT=49880 WEB_PORT=49773 POSTGRES_PORT=49532 REDIS_PORT=49379 \
docker compose up -d --build

API_BASE=http://127.0.0.1:49880/api CAPTCHA_DEV_CODE=246810 \
  node frontend/scripts/api-e2e.mjs
```

- 种子账号：`referee`（超管）/ `ops`、`ops2`（维护员）/ `caster`（主播），密码 `apexnexus2026`；
  生产部署请勿开启 `SEED_DEMO`。
- E2E 脚本自带清理（创建的用户/赛事/消息都会删），可重复执行。

## 3. 清空数据（重新开始）

**方式 A：只清业务数据，保留表结构与管理账号**

```bash
docker compose exec postgres psql -U apex -d apexnexus -c "
TRUNCATE TABLE penalties, spectator_applications,
  analytics_events, drop_picks, feedbacks, hall_comments, hall_likes, hall_posts,
  audit_logs, notifications, match_results, matches, registrations, news_posts,
  tournaments, team_invites, lft_posts, team_members, teams, users
RESTART IDENTITY CASCADE;"
```

> 这会连管理员一起清掉；重启 API 时 `BOOTSTRAP_ADMIN_*` 会重新建出初始管理员。

**方式 B：连库一起重置**

```bash
docker compose down -v        # -v 会删除 postgres / redis / uploads 三个命名卷
docker compose up -d --build
```

**方式 C：本机便携库（仅开发）**

```bash
D:\ApexNexus\.tmp\pg\pgsql\bin\pg_ctl.exe -D D:\ApexNexus\.tmp\pgdata stop
# 需要重置时删除 .tmp/pgdata 后重新 initdb
```

## 4. 备份

```bash
# 逻辑备份（含结构+数据）
docker compose exec -T postgres pg_dump -U apex apexnexus > backup-$(date +%F).sql
# 上传的图片
docker run --rm -v apexnexus_apexnexus-uploads:/data -v "%cd%":/backup alpine tar czf /backup/uploads.tgz -C /data .
```

## 4.5 权限分发（超管 → 合作伙伴/主播）

- 超管在「系统 → 权限」把权限逐格授予其它角色；站点设置（自动备份开关与保留天数）由 `settings.manage` 控制。
- 后台菜单按权限显隐；设置页在无权限时只读，不会把 403 抛成红屏。
- 自动备份：设置页开启，每天写一份到 uploads/backup，保留 1-30 天；备份是整库快照，含用户密码哈希，按敏感文件保管。

## 4.6 角色与权限（v29）

- 「系统 → 权限」可建自定义角色（基础角色 + 勾权限）；合作方/主播给 base=maintainer 或 organizer 即可进后台。
- 用户改角色支持自建角色；后台菜单按权限显隐。
- 备份为全站数据（含用户密码哈希，恢复后可直接登录），仅 backup.restore 可恢复；请按敏感文件保管。

## 5. 镜像拉取模式（生产推荐）

> 为什么推荐：源码构建模式下每次发版都要在服务器上 `up -d --build`——Go 编译吃 CPU、
> 前端构建慢、回滚要翻 git 历史。镜像模式把构建挪到 GitHub Actions（GHCR），服务器只留
> `docker-compose.yml` + `.env` 两个文件：发版 = 打 tag，更新 = 后台点一下（或改两行
> `.env` 指针后 `pull && up -d`），回滚 = 恢复 `.env` 里的镜像指针。自动更新、digest
> 校验、失败自动回滚由宿主机 Updater 负责，完整运维手册见
> [AUTO_UPDATE.md](AUTO_UPDATE.md)（架构 §1、首次铺设 §2、发版 §3、回滚 §4）。

### 5.1 最短操作序列

前提：服务器上的 `docker-compose.yml` 是镜像版（api/web 无 `build:` 段、走 `${API_IMAGE}` /
`${WEB_IMAGE}` 变量）；`.env` 已含 `GHCR_OWNER` / `UPDATER_*` / `UPDATE_HMAC_SECRET` 等
新增变量（清单见 AUTO_UPDATE.md §2.4）；`docker login` 的只读 PAT 签发步骤见 §2.3。

```bash
cd /opt/apexnexus            # COMPOSE_DIR：这个目录只需要 docker-compose.yml 和 .env

# ① 登录 GHCR——注意以 updater 用户登：compose pull 是 Updater 以该用户身份跑的，
#    root 登了不算（凭据存在各自主场的 ~/.docker/config.json 里）
sudo -u updater -H bash -c 'read -rs T; docker login ghcr.io -u ytmour --password-stdin <<<"$T"'

# ② .env 写镜像指针（人工维护；之后每次自动更新，Updater 会改写这两行）
#    API_IMAGE=ghcr.io/ytmour/apexnexus-api:1.4.0
#    WEB_IMAGE=ghcr.io/ytmour/apexnexus-web:1.4.0

# ③ 拉镜像 + 只重建 api/web（postgres/redis/uploads 卷都不动）
docker compose pull api web
docker compose up -d --no-deps api web

# ④ 验收
docker compose ps                                  # 四个容器 Up / healthy
curl -s localhost:48880/api/health                 # data.version 应等于新 tag 版本
```

### 5.2 两种模式的取舍

| | 源码构建（第 1 节） | 镜像拉取（本节） |
| --- | --- | --- |
| 服务器要什么 | 整个仓库 + Go/Node 构建开销 | 只要 compose 文件 + .env |
| 发版 | 登服务器 git pull + build | 打 tag，后台点一下 |
| 回滚 | 翻 git 历史重新 build | 恢复 `.env` 两行指针，秒级 |
| 适用 | 开发机、首次铺设基线、紧急救火 | **生产日常** |

### 5.3 服务器上留什么、删什么

- `docker-compose.yml` —— **必留**。Updater 的 compose 子进程从这里跑（`COMPOSE_DIR`）。
- `.env` —— **必留**。镜像指针真值 + 全部敏感项所在（AUTO_UPDATE.md §1「真值在哪」）。
- `backend/`、`frontend/`、`tools/` 等源码 —— 基线切换确认健康后可删（操作序列见
  AUTO_UPDATE.md §2.5 第 ⑨ 步）。
- 开发机想要 build 模式：加 `docker-compose.dev.yml` override，**不要改主文件**。

### 5.4 升级节奏（canary 默认开）

- **默认灰度**：后台点一次更新不是 api/web 一把 recreate，而是 **api 先换 → 健康 + 版本复核 →
  观察窗 30s（`CANARY_STABLE`，窗内每 5s 复查一次 api health）→ web 再换 → web 探针 30s 内
  要有响应**。任一步失败自动 `rolling_back`：恢复 `last_good.env` 后 api web **一把回**
  （回滚不灰度，不会停在「老 api + 新 web」的半程状态）。完整读法见
  [AUTO_UPDATE.md](AUTO_UPDATE.md) §3.1，字段与失败分类见契约 §14.1.1。
- **耗时预期**：比一次到位多约 30-60 秒（观察窗 30s + web 二次 recreate）；机器慢主要吃在
  api 的启动预算 `HEALTH_TIMEOUT`（默认 120s），那部分灰度开不开都一样。
- **紧急安全修复想快就临时关灰度**（改 config.env + restart，`config.env` 是启动时读的，
  不 restart 不算改）：

  ```bash
  sudo sed -i 's/^CANARY=.*/CANARY=false/' /etc/apexnexus-updater/config.env
  sudo systemctl restart apexnexus-updater
  # ... 发版（一次到位，api web 一把 recreate）...
  sudo sed -i 's/^CANARY=.*/CANARY=true/'  /etc/apexnexus-updater/config.env
  sudo systemctl restart apexnexus-updater      # 发完开回来，否则以后每次都没有那 30 秒后悔窗
  ```

- **想调观察窗**：`CANARY_STABLE=60s`，同样要 `systemctl restart apexnexus-updater`；
  `CANARY=false` 时该项不生效。web 探针地址在 `WEB_HEALTH_URL`（默认
  `http://127.0.0.1:48773/`，`WEB_PORT` 改过要跟着改，否则每次发版都 `web_unhealthy` 回滚）。
- **发完顺手看一眼审计留痕**：`.env` 里 `# pinned-api-digest=` / `# pinned-web-digest=` 两行
  是本次生效镜像的 digest 留痕（注释、不是真值，Updater 每次幂等维护）——真值仍是
  `digest_verifying` 步骤与清单的比对，见 AUTO_UPDATE.md §8。
- **谁能点**：入口与三接口都要 `update.manage` 权限（超管默认有，角色矩阵跟随 `backup.read`
  的默认值可调配）。

## 6. 常见排查

| 现象 | 检查 |
| --- | --- |
| API 起不来 / 反复重启 | `docker compose logs api`；多半是 `DATABASE_URL` 或 `JWT_SECRET` 没配 |
| **整站 /api 全部 502**（登录、验证码、埋点都挂） | ① `docker compose ps` 看 api 是否 Up/healthy；<br>② `docker compose logs api --tail 50` 找启动失败原因（数据库连不上 / JWT_SECRET / 迁移报错）；<br>③ 若 api 正常但仍 502：这是 nginx 启动时缓存了旧的容器 IP（api 重建后 IP 会变）。本版已改成运行时解析（resolver 127.0.0.11 + 变量 proxy_pass），**升级后需重启一次 web**：`docker compose restart web`；<br>④ 502 现在会返回 JSON `upstream_unavailable`，前端会把这句话直接显示出来。 |
| 502 / 静态页正常但接口 404 | nginx 的 `/api/` 反代目标是否指向 `api:8080` |
| 上传 413 | 反向代理层的 `client_max_body_size`（默认 4m）与 `UPLOAD_MAX_BYTES` |
| 登录页没有验证码 / 一直「加载失败」 | ① `curl -s https://域名/api/auth/captcha \| head -c 120` 应返回 `{"data":{"image":"data:image/svg+xml;base64,...`；<br>② 返回 HTML 或 404 → `/api/` 没反代到后端（静态站只部署了前端）；<br>③ 返回 429 → 该出口 IP 触发了限流（验证码 120/min，注册 5/min），多人共享 NAT/CDN 出口时调大或临时设 `RATE_LIMIT_ENABLED=false` 验证；<br>④ 前端报错文案会直接显示 HTTP 状态与原因，照着查。 |
| 首页还有资讯卡片，点进去空白 | 已修：首页不再拼写死的示例资讯，空库时显示「暂无资讯」；若仍看到旧卡片，是浏览器缓存了旧 bundle，强刷即可 |
| 后台列表空 | 生产是空库，先建赛事；不要以为坏了 |
| **CI 构建镜像红：`解决失败：alpine:3.20 … 502 网关损坏`** | Docker Hub 侧瞬时故障，与代码无关。① 先 `docker pull alpine:3.20` 试水，拉得动就是恢复了；② `gh run rerun <runId> --failed` 补跑失败 job 即可，别改 Dockerfile。**别在本地绕** —— compose 的 `api` 服务是纯拉取模式（`image: ${API_IMAGE:-ghcr.io/…}`，没有 `build:` 段），构建定义只在 `release.yml` 的 `docker/build-push-action` 里；本地 `docker compose build api` 只会得到 `No services to build` 并白起一个 buildx 守护进程。真要本地推：`docker build -f backend/Dockerfile ./backend` + `docker push ghcr.io/<owner>/apexnexus-api:<tag>`，但三套 tag（sha / semver / latest）由 `metadata-action` 生成，本地推得手工拼 40 位 sha。 |
| **CI 一轮里好几个 job 是 `cancelled` 而不是 `failure`** | force-push 触发的。同一分支两次 push，GitHub 的 concurrency 组会掐掉先起的那个 run —— `Updater 测试` 的 `go test` 明明 success、下一步却被 cancel 就是这个形状。先看 `gh run list --limit 4` 的时间戳对齐两个 commit，再对最新那个 `gh run rerun --failed`。 |

## 7. 发布检查清单

- [ ] `.env` 的 `JWT_SECRET` 已替换为随机长串
- [ ] `SEED_DEMO=false`、`CAPTCHA_DEV_CODE=`（空）
- [ ] `BOOTSTRAP_ADMIN_PASSWORD` 强密码，登录后已改
- [ ] `RATE_LIMIT_ENABLED=true`
- [ ] `docker compose ps` 四个容器 healthy
- [ ] `curl /api/health`、注册（带验证码）、后台登录、上传头像各走一遍
- [ ] 备份任务已挂（pg_dump + uploads 卷）
