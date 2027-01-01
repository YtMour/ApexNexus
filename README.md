# EVO CUP · Apex 社区赛事运营平台

面向《Apex 英雄》玩家社区的赛事运营系统：社区办赛申请、报名审核、20 队原子名额、
ALGS 计分、SSE 实时跳分、三态落点板、EP 结算与商城履约——一套系统承载完整的
赛季生命周期。

![Version](https://img.shields.io/badge/VERSION-v35.36.10-ff4d2e?style=flat-square) ![Go](https://img.shields.io/badge/Go_1.26-00ADD8?style=flat-square) ![React](https://img.shields.io/badge/React_19-61DAFB?style=flat-square) ![License](https://img.shields.io/badge/License-AGPL--3.0-8b93a7?style=flat-square)

<p align="center"><img src="docs/screenshots/cover.png" alt="EVO CUP 首页" width="900"></p>

---

## 平台概览

20 队原子名额、ALGS 计分、实时跳分——社区赛最脏最累的活，交给系统。

平台服务三类角色：

| | |
| --- | --- |
| **选手** | 组队、报名、查看赛程与积分、兑换商城 |
| **赛管 / 裁判** | 审核报名、圈定名单、录分落点、处置违规 |
| **运营管理员** | 办赛申请、赛事矩阵、权限矩阵、数据看板与站点分析 |

**核心亮点**

- **20 队原子名额** —— Redis Lua 一次算完「查重 + 判容量 + 落位」，高并发抢位不超卖，第 21 队自动进候补
- **池化报名 + 三态审核** —— 新报名先进池子不占位，赛管圈定正选与候补；通过 / 退回补充 / 驳回，退回后一键重新提交
- **ALGS 计分引擎** —— 12/9/7/5/4/3/2/1 名次分 + 击杀分 + 四级同分顺位 + 赛点制夺冠冻结
- **SSE 实时跳分** —— 裁判录分，全场观众的积分榜免刷新同步跳动
- **三态落点板** —— 自由跳伞 / 游戏内随机 / ALGS 蛇形轮抽，赛前落点一个入口
- **EP 经济闭环** —— 赛事通行证结算、商城兑换、订单履约与永久流水
- **权限矩阵** —— 34 把权限键 × 5 分组，角色默认矩阵 + 按人覆盖
- **自更新发布线** —— tag 推 GHCR 双镜像，后台点一次按钮完成 canary 两段式更新与自动回滚

---

## 赛事运营

从主播提交办赛申请，到开赛那一刻的自动锁定，全程不需要人盯。

- 办赛申请审核通过即生成赛事，娱乐赛与竞技场由队长直接拉起
- 开赛前自动截止报名；正选退赛，候补自动递补；T-0 锁定名单
- 房间码保险箱：自定义密码只对已确认队员可见，开赛前 5 分钟解锁
- 金属杯 / 绿玩免审资格，免审通过仍核当前资格
- 赛后 24 小时归档缓冲：核对成绩、修改信息任何编辑自动续期

<p align="center"><img src="docs/screenshots/tournaments.png" alt="赛事矩阵与作战日历" width="900"></p>

---

## 落点与计分

大逃杀开赛前的落点，和 20 局打完后的每一分，都在同一条链上。

- **跳伞** —— 自由跳伞，网站不出板，各队自己找点
- **随机跳点** —— 落点由游戏内随机，网站不抽签、不分点
- **选点轮抽** —— 支持顺序、蛇形、三图均衡和 ELO 顺位，队长在赛事页选点，超时可补选
- **Apex 房间** —— 裁判可核对正选队伍及分图落点，一键同步当前大厅的队名和落点，按需启用完整控房
- 逐局录分即时入榜，同分四级顺位自动裁决；赛点制打到赛点即冻结
- ELO 双轨：个人 Evaluator 评分 + 赛事准入门槛，圈名单防炸鱼
- 判罚与申诉统一时间线：取消资格、移出报名、单局置零，可撤销

<p align="center"><img src="docs/screenshots/points.png" alt="赛事积分中心：战队排名与数据之最" width="900"></p>

---

## 技术基座

```text
                ┌───────────────────────────────────────────┐
                │              Nginx（:48773）              │
                │   web 静态资源 · /api 反代 · gzip_static  │
                └──────────┬───────────────────┬────────────┘
                           │                   │
                ┌──────────▼─────┐   ┌─────────▼───────────────┐
                │  Web SPA       │   │  API（Gin · :48880）    │
                │  React 19      │   │  269 路由 / JWT / SSE   │
                │  后台懒加载壳  │   │  状态机 ticker（30s）   │
                └────────────────┘   └────┬───────────┬────┬───┘
                                          │           │    │
                           ┌──────────────▼─┐  ┌─────▼────┐│
                           │ PostgreSQL 16  │  │ Redis 7  ││
                           │ 53 表 JSONB  │  │ Lua 名额 ││
                           └────────────────┘  └──────────┘│
                              ┌────────────────────────────▼──┐
                              │ Updater daemon（UDS · HMAC）  │
                              └───────────────────────────────┘
```

| 前端 | 后端 | 基础设施 |
| --- | --- | --- |
| React 19 · TypeScript · Vite | Go 1.25 · Gin · GORM | PostgreSQL 16（JSONB · 53 表） |
| TanStack Query · Zustand · Tailwind CSS 4 | JWT · SSE Hub · 状态机 ticker | Redis 7（Lua 原子名额） |
| i18next · 8 种语言 | 计分纯函数 · 落点 advisory lock | Docker Compose · GHCR |

269 条路由 · 69 张数据表 · 34 把权限键 · 25 个后台页 · 96 个后端测试文件。
EVO 设计语言：深海军石墨 / 冷纸双底、0 圆角、0.571 斜切、等宽遥测标签，
暗亮双模式 × 三套主题。

---

## 部署

```text
git tag vX.Y.Z → GitHub Actions 构建 GHCR 双镜像
              → 管理后台「版本更新」→ canary 两段式重建
              → 健康核对，任一环节失败自动回滚 last_good
```

| 服务 | 端口 |
| --- | --- |
| Web（Nginx） | 48773 |
| API | 48880 |
| PostgreSQL | 48532 |
| Redis | 48379 |

主机 Updater 经 Unix socket 接收签名指令：镜像指针改写 → digest 校验 →
pg_dump 备份 → canary 重建 → 版本核对，全程无需登录服务器。

---

## 文档索引

| 文档 | 内容 |
| --- | --- |
| [docs/PROJECT_SPEC.md](docs/PROJECT_SPEC.md) | 完整立项与技术规格 |
| [docs/API.md](docs/API.md) | API 契约 |
| [docs/AUTO_UPDATE.md](docs/AUTO_UPDATE.md) | 自更新协议与运维手册 |
| [docs/DEPLOY.md](docs/DEPLOY.md) · [docs/CAPACITY.md](docs/CAPACITY.md) | 部署与容量 |
| [docs/SECURITY.md](docs/SECURITY.md) · [docs/PERMISSIONS.md](docs/PERMISSIONS.md) | 安全与权限矩阵 |
| [docs/EP-API.md](docs/EP-API.md) · [docs/SHOP-API.md](docs/SHOP-API.md) | EP 与商城契约 |
| [docs/PERFORMANCE.md](docs/PERFORMANCE.md) · [docs/FONTS.md](docs/FONTS.md) | 性能与字体 |
| [docs/APEX_FORMATS.md](docs/APEX_FORMATS.md) | 赛制格式说明 |
| [docs/APEX_LIVEAPI.md](docs/APEX_LIVEAPI.md) | Apex 房间直连、逐局推送、禁用计算与隔离演练 |
| [docs/APEX_LIVEAPI_DEPLOY.md](docs/APEX_LIVEAPI_DEPLOY.md) | 正式站部署、赛前验收与回退，含部署助手交接指令 |

---

**Canonical 仓库**：[YtMour/ApexNexus](https://github.com/YtMour/ApexNexus) · 版本与发布以本仓库 tag 为准

## 许可

GNU Affero General Public License v3.0，全文见 [LICENSE](LICENSE)；
版权归属与第三方素材谱系见 [NOTICE](NOTICE)。

> 本项目为社区粉丝项目，与 EA / Respawn Entertainment 无隶属关系。
> Apex Legends、ALGS 及相关官方素材版权归其权利人所有。
