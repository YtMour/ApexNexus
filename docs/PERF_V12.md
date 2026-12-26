# ApexNexus 性能与模块化评审（v12）

> 采样环境：Docker Compose 全栈（API + Postgres 16 + Redis 7 + nginx 静态站点），
> 宿主机 Windows / WSL2，容器端口 49880（API）/ 49773（Web）/ 49532（PG）/ 49379（Redis）。
> 数据量：7 场赛事、20 支战队、65 名用户、约 1.2 万条浏览埋点（seed 演示数据）。
> 采样时间：2026-12-11，`frontend/scripts/load-test.mjs` 与本文脚本均为冷缓存后连跑 8 次。
> **归档（波 P33 文档审计 · 2026-12-23）**：本文是 vv12 时点的工作快照，按原样保留不再维护——
> 路由数、权限键数、页面清单等计数与当时的实现绑定，以现值为准（波 P114 复核）：269 路由 · 69 张 AutoMigrate 表 ·
> 34 权限键 · 24 后台页 · 18 公开页。现行规格看 [PROJECT_SPEC.md](PROJECT_SPEC.md)，
> 接口契约看 [API.md](API.md)，权限矩阵看 [PERMISSIONS.md](PERMISSIONS.md)。
>

## 0. 一句话结论

后端单接口都在 **4～7 ms**（P95 ≤ 21 ms），瓶颈不在 SQL 而在「谁在重复调用、谁在写放大」；
前端首屏 bundle 已经按路由拆过，剩下的成本集中在 Home（74.8 KB gz 17.8 KB）与 AdminApp（158.9 KB gz 41.9 KB）。
下一步优先做 **三件事**：把 GET 接口的副作用去掉、后台列表去 N+1、验证码/限流状态外置到 Redis。

## 1. 实测基线

| 端点 | 平均 | P95 | 响应体 |
| --- | --- | --- | --- |
| `GET /api/tournaments` | 3.8 ms | 11.2 ms | 4.1 KB |
| `GET /api/tournaments/:id` | 7.0 ms | 21.3 ms | 8.2 KB |
| `GET /api/tournaments/:id/standings` | 4.1 ms | 6.2 ms | 5.1 KB |
| `GET /api/points/standings` | 4.6 ms | 10.6 ms | <1 KB（304 走缓存） |
| `GET /api/hall` | 4.3 ms | 4.8 ms | 2.6 KB |
| `GET /api/auth/captcha`（新增） | 未计入（旧镜像） | — | ~1.4 KB SVG |

构建产物（`vite build`，gzip 后）：

| chunk | 原始 | gzip |
| --- | --- | --- |
| react | 222.4 KB | 69.2 KB |
| motion | 161.2 KB | 57.1 KB |
| AdminApp | 158.9 KB | 41.9 KB |
| index | 138.8 KB | 42.9 KB |
| shell | 107.1 KB | 34.7 KB |
| TournamentDetail | 100.0 KB | 29.7 KB |
| Home | 74.8 KB | 17.8 KB |

## 2. 发现的问题（按影响排序）

### P0-1 · GET 接口有写副作用（已修一半）

`GET /api/tournaments/:id/drop-board` 首次访问会生成并**落库** `drop_order`。
赛事详情页此前为了显示“当前顺位”每次浏览都请求它 —— 等于每次浏览一次写事务 + 一次缓存失效。
**已修**：详情页改用赛事详情自带的 `dropMap/dropMode`，不再请求 drop-board。
**待办**：跳点页自身也应区分「只读预览」与「初始化」，或把生成动作收敛到管理员点击“生成顺位”。

### P0-2 · 后台赛事列表 N+1

`AdminTournaments()` 对每场赛事调用 `TournamentDetail()`（内部 3～5 条查询）。
20 场赛事 = 60～100 条 SQL；数据量上来后后台首屏会先卡在这里。
**建议**：新增 `AdminTournamentRow` 投影查询（一条 JOIN + 一条聚合），详情页再按需拉全量。

### P0-3 · 有状态组件在进程里

- 注册验证码（本轮新增）与「每 IP 日配额」都在内存 → 多实例部署时验证码可能落到另一台机器、配额各算各的；
- 限流器同样是进程内令牌桶。

**建议**：把三者统一成 `internal/ratelimit` + Redis（Lua 原子），无 Redis 时回落到内存（现有 `buildAllocator` 已有这套降级范式）。

### P1-1 · 热点读接口的 ETag 覆盖不全

`/tournaments`、`/points/*` 已有 ETag/304；`/players/:id`、`/hall/:id`、`/teams` 仍是全量返回。
选手卡片是新接口，建议直接补 `respondPublicJSON`（一行），后续接入 CDN 也省事。

### P1-2 · 索引仍有缺口

现有索引覆盖了 `tournaments(status, starts_at)`（含部分索引）、`registrations(tournament_id, status)`、`match_results(tournament_id)`。
建议补：
- `match_results(team_id)`（选手卡片按队伍聚合，EXPLAIN 显示 seq scan）；
- `drop_picks(tournament_id)`（重置/统计按赛事过滤）；
- `audit_logs(created_at DESC)`（后台审计默认按时间倒序）；
- `analytics_events(created_at)` 已有，但 `path` 前缀检索可加 `text_pattern_ops`。

### P1-3 · SSE 连接无上限

`/api/tournaments/:id/stream` 每个连接一个 goroutine + 心跳 ticker。公开接口，理论上可被单 IP 挂满。
**建议**：按 IP/赛事限制并发连接数（例如每赛事 200、每 IP 5），并在断开时确保 ticker 停止（现有实现已 defer，但缺限流）。

### P1-4 · 前端：Home 与 AdminApp 是最大两块

- Home 首屏 74.8 KB（gzip 17.8 KB）里混了 hero、赛程、资讯、积分预览多个区块，建议按视口懒加载（`React.lazy` + `IntersectionObserver`）；
- AdminApp 158.9 KB 是单页全量引入 9 个后台页面，改成每个页面 `lazy()` 可再省 60～80 KB；
- 图片仍是 PNG 为主（`public/assets`），建议统一 WebP/AVIF + `loading="lazy"` + 尺寸占位，避免 CLS。

### P2 · 观测与压测

- 缺 pprof / expvar（建议挂在 `/api/admin/debug/pprof`，仅 staff 可访问）；
- 缺结构化指标（QPS、P95、错误率、DB 连接池等待）；
- 现成脚本：`frontend/scripts/load-test.mjs`（接口压测）、`web-vitals.mjs`（前端指标），建议纳入 CI 夜间任务。

## 2.9 v13 进展（已落地）

| 事项 | 状态 | 说明 |
| --- | --- | --- |
| 后台赛事列表去 N+1 | ✅ | `AdminTournaments` 改为固定 4 条查询（赛事 + 报名计数 + 有成绩局数 + 冠军队伍），组装抽成纯函数 |
| 索引补齐 | ✅ | `match_results(team_id)`、`drop_picks(tournament_id)`、`audit_logs(created_at DESC)`，迁移里幂等创建 |
| 选手卡片 ETag | ✅ | `GET /api/players/:id` 改走 `respondPublicJSON`，支持 304 |
| SSE 连接配额 | ✅ | 单赛事 200、单 IP 5，超限 429 `sse_quota`，释放幂等 |
| 验证码/注册配额外置 | ✅ | Redis 实现 + 失效自动回落内存（跨实例可用，单机不依赖 Redis） |
| 详情页 drop-board 写放大 | ✅ | 详情页改用赛事自带 dropMap/dropMode，不再请求 drop-board |

仍未做：限流器仍为进程内（P0 清单里唯一剩项）、Home/AdminApp 分块懒加载、pprof/指标。

## 3. 模块化改造路线

### 3.1 后端：`internal/service` 正在变成“上帝包”

现状：`service/` 约 1.1 万行，`tournament.go` 单文件 1500 行，混合了「HTTP 入参校验、事务、缓存失效、通知、SSE 广播」。
建议分三步，**每步都能独立上线**：

1. **抽纯规则**（低风险）：把计分、跳点排序、报名状态机、权限判定移到 `internal/domain/{scoring,drop,registration,authz}`，
   `service` 只做编排。现有 `scoring` 包已是范例。
2. **按聚合拆服务**（中风险）：`service/tournament`、`service/team`、`service/admin`、`service/player` 各自成包，
   共享 `DB / Cache / Alloc / Hub` 通过 `deps` 结构注入，避免包间循环。
3. **DTO 与 handler 分离**（低风险）：`httpapi` 只做绑定/校验/序列化，返回结构体搬到 `internal/api/dto`。

### 3.2 前端：feature 边界已经清晰，缺“公共层收口”

- `features/*` 已经是按领域切分，问题在 `pages/*` 里仍有大量业务逻辑（Home 3.5k 行、TournamentDetail 863 行）；
- 建议：每个 page 只做「取数 + 布局」，业务组件下沉到 feature；
- 表格/表单/Dialog 已有 `components/ui`，但 admin 与前台各有一套表格样式，建议抽 `components/data-table`；
- 类型层：`lib/types.ts` 已 560 行，建议按领域拆成 `types/{tournament,team,player,admin}.ts` 再统一 re-export。

### 3.3 构建与部署

- Dockerfile 已是多阶段 + 静态压缩（53 个 .gz，省 70%），保持；
- 建议加 BuildKit cache mount（`--mount=type=cache,target=/root/.cache/go-build`）把 CI 构建从分钟级降到十几秒；
- compose 可拆 `docker-compose.override.yml` 放本地端口/调试参数，生产只保留基础文件。

## 4. 下一 sprint 建议（按投入产出排序）

| 优先级 | 事项 | 预计投入 | 收益 |
| --- | --- | --- | --- |
| P0 | 后台赛事列表去 N+1 | 0.5 天 | 后台首屏 SQL 从 ~100 条降到 2 条 |
| P0 | 验证码/限流/日配额迁 Redis | 1 天 | 支持多实例，重启不丢状态 |
| P1 | 选手卡片 ETag + `match_results(team_id)` 索引 | 0.5 天 | P95 再降 30%，带宽降 60% |
| P1 | AdminApp 路由级 lazy + Home 分块懒加载 | 1 天 | 后台首屏 JS 减少 ~45% |
| P1 | SSE 连接配额 | 0.5 天 | 抗单 IP 连接耗尽 |
| P2 | pprof + Prometheus 指标 | 1.5 天 | 可观测性从 0 到 1 |
| P2 | `service` 拆包（第 1 步：抽纯规则） | 3 天 | 单测覆盖提升，改动面收敛 |

## 5. 复现方式

```powershell
# 全栈（避开本机常用端口）
$env:API_PORT="49880"; $env:WEB_PORT="49773"; $env:POSTGRES_PORT="49532"; $env:REDIS_PORT="49379"
docker compose up -d --build

# 接口基准（8 次/端点，输出 avg/p95）
powershell -ExecutionPolicy Bypass -File .tmp/bench.ps1 -Runs 8
```

> 说明：`.tmp/` 是本地脚本目录（已 gitignore），基准脚本依赖 curl.exe 与本机 psql 客户端；
> 生产压测建议用 `frontend/scripts/load-test.mjs`（纯 Node，无额外依赖）。
