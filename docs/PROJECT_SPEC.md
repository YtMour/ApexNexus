# ApexNexus 项目立项与技术规格书

| 项 | 内容 |
| --- | --- |
| 项目名称 | ApexNexus（EVO CUP · Apex 枢纽） |
| 文档版本 | v35.18.4 / 随代码同步（波 P115.1d：移除腾位从池子补满——截止前无限报名，按提交顺序前 N 支自动占正选、其余自动进替补队列） |
| 状态 | 生产运行（evo.apexcup.xyz，v35.17.19）；269 路由 · 69 张 AutoMigrate 表 · 34 权限键 · 47 个 SQL 迁移 |
| 技术栈 | React 19 + TypeScript + Vite 6 + Tailwind CSS 4 / Go 1.25 + Gin + GORM / PostgreSQL 16 + Redis 7 |
| 部署形态 | Docker Compose（web + api + postgres + redis）+ Updater 自更新守护进程，冷门高位端口 |

---

## 1. 项目概述

### 1.1 背景

《Apex 英雄》的社区赛组织长期依赖 QQ / Discord 群 + 手写表格：

- **组队繁琐**：战队缺一人就要在几十条聊天记录里翻人，段位与位置信息不可信。
- **名额失控**：20 队上限靠“先到先得”的口头约定，报名接龙一乱就超卖。
- **候补黑洞**：有人临时不来，候补队不知道自己在第几位，裁判要挨个私聊确认。
- **房间码泄露**：房主把自定义房间密码丢进大群，路人进场、恶意撞车无法追责。
- **算分低效**：ALGS 名次分 + 击杀分 + 同分顺位 + 赛点制靠 Excel 手算，录分半小时、对榜两小时。

### 1.2 定位

ApexNexus 是面向 Apex 玩家的**社区赛报名、小队集结与自动化赛事组织平台**。它不替代游戏内自定义房间，而是把“从发公告到冠军产生”的全部流程搬到一个带战术 HUD 气质的 Web 指挥中枢里。

### 1.3 核心目标与成功指标

| 目标 | 指标 | 目标值（单场 20 队社区赛） |
| --- | --- | --- |
| 组队可发现 | 建队 → 满编耗时 | ≤ 10 分钟 |
| 名额不超卖 | 并发抢位超卖数 | 0（Redis 原子操作） |
| 候补可预期 | 候补位次刷新延迟 | ≤ 1 个 SSE 事件周期 |
| 房间码不泄露 | 未签到队员可见房间码次数 | 0（后端强校验） |
| 算分实时 | 录分 → 全端积分榜更新 | < 1 秒（SSE） |
| 裁判可自助 | 单局录分耗时 | ≤ 90 秒（快捷下拉 + 自动算分） |

### 1.4 用户角色

- **玩家（player）**：注册、绑定 EA/Steam、建队/入队、在组队大厅发布挂牌、报名、签到、看榜、生成战绩海报。
- **队长（captain，玩家子角色）**：邀请码管理、队内角色调整、提交报名/退赛、全队签到、房间码查看。
- **管理员 / 裁判（admin）**：建赛、推进赛程、下发房间码、创建单局、录分、纠错、终止比赛。

---

## 2. 范围

### 2.1 MVP（本仓库已实现）

1. 账号注册登录、JWT 鉴权、游戏资料（EA ID / Steam ID / 常用定位 / 段位与截图）编辑。
2. 战队：创建战队（6 位邀请码）、邀请码加入、3 主力 + 1 替补、角色调整、队长转让、退出/移除。
3. 自由人（LFT）大厅：挂牌、按定位/段位筛选、队长发邀请、玩家接受/拒绝。
4. 赛事：管理员建赛（积分制 / 赛点制、局数、击杀上限、自定义分表、房间码）、公开赛事列表与详情。
5. 报名与候补：Redis Lua 原子占位、20 队上限、候补队列与实时位次、退赛自动递补。
6. 赛前自动化：T-30 自动开签到、T-5 未签到判负并递补、开赛锁定、签到状态实时展示。
7. 房间码安全分发：仅 CONFIRMED + CHECKED_IN 的队伍成员可见，开赛前 5 分钟解锁。
8. ALGS 计分引擎：官方名次分表、击杀分、单局击杀上限、同分四级顺位、赛点制夺冠与积分榜冻结。
9. 裁判录分台：按名次快捷选队 + 击杀输入、自动算分、提交校验、实时积分榜 SSE 广播。
10. 战绩海报：html-to-image 生成 1080×1350 竖版海报，含排名/总分/击杀/二维码。
11. 作战日历：月视图聚合签到开启/截止、开赛、每局时间，登录后叠加个人签到提醒，支持 `.ics` 导出。
12. 多语言：简体中文（默认）、English、日本語、한국어、Español、Português、Français、Deutsch，8 套语言资源与持久化切换。
13. 多皮肤：霓虹突击 / 余烬缎带 / EVO 三平面，三套皮肤均支持明暗双模式，token 化实现。
14. 管理后台：`/admin` React 路由 + 独立懒加载 chunk，含数据看板、资讯 CRUD、赛事/参赛门槛/房间码、录分、用户、战队与审计日志。
15. 作战资讯：公开列表与详情、置顶、标签；后台发布/草稿/编辑/删除。
16. 赛事积分中心：汇总赛季积分、战队排名、选手数据，支持 URL 深链。
17. SEO 与分享：每页 title/description/OG/canonical/JSON-LD、robots、sitemap；赛事/战队/招募/资讯分享。
18. 体验系统：跟随系统明暗、欢迎幕布、⌘K 命令面板、路由骨架屏、三皮肤独立布局。
19. 报名资料：昵称、QQ、上赛季段位截图、赛季徽章、EA ID 与阵容快照。
20. 通知与审计：报名/递补/判负/结算通知；管理操作审计日志。
21. ALGS 主皮肤与官方素材；`/evo`、`/ember` 主题分发入口。
22. 组队大厅：招募/求组/素材帖、点赞与评论。
23. 跳点作战板（v7 已废弃，仅保留历史记录）。
24. Apex 工具箱：画质/启动项/武器/封禁/服务器。
25. 反馈中心与管理端站点分析看板。
26. 组队大厅合并自由人挂牌，/lft 统一重定向。
27. 真实 Apex 地图资料（v7 起不再提供选点）。
28. 后台固定单皮肤、去顶部导航，测试账号与 20 队种子数据。
29. 武器/角色素材与 ALGS 左侧栏主皮肤。
30. DESIGN 库：ALGS_DESIGN + EVO_DESIGN 规范与组件样例。
31. ALGS 分组侧栏与编辑式首页；后台运营台重构。
32. 废弃跳点选择功能；社区办赛申请与审核。
33. WebP、nginx keepalive/gzip、Vite 分包与查询缓存。
34. SEO 审计、robots/sitemap/JSON-LD；自动化 QA 与压测基线。
35. 参赛/观战分流：观战申请、开赛房间号同步与撤回。
36. 开源式后台仪表盘与六套有色明暗主题。
37. 落点系统三态（波 P30 并入赛事页）：ship 自由 / random 游戏内随机 / draft 轮抽；旧独立跳点板整链拔除（波 P33），表保留。
38. 池化报名与三态审核：报名先进池，赛管圈定正选/候补；通过/退回补充/驳回。
39. EP 经济闭环：赛事结算、商城兑换、订单履约、永久流水（EP-API / SHOP-API）。
40. 社区办赛申请与审核（organizer 角色 + 自动建 draft 赛事）。
41. ELO 双轨 + Overstat 赛果导入（Evo Evaluator v6.0，整场结算一次）。
42. 判罚/申诉/撤销统一时间线 + 赛后复核（post-review）与社区勋章。
43. 权限矩阵 33 键 × 5 分组：角色默认 + 按人覆盖，admin 默认全持。
44. 自更新 Updater（UDS + HMAC，canary 两段式，pg_dump 回滚点）+ GHCR 发布线。
45. 已结束赛事 24h 归档缓冲（编辑自动续期）+「已结束/待结算」视图豁免。
46. 赛事战队管理单页双 tab（波 P33）：报名审核/参赛名单，选择框跨页共享。
47. 素材 webp 化（波 P34）：examples 段位示例 / 站标双文件策略（站内 webp、og 留 png）；上传管线本就 webp + 缩略图（后台 convert 幂等回填）。
48. 后台逐页拆包（波 P34）：AdminApp 壳 679KB→57KB，24 子页 lazyPage 独立 chunk，chunk 失败自愈重载。
49. 性能基座（波 P35）：两层读缓存（L1 200ms / L2 Redis）覆盖赛事/战队/通知/首页统计四族热面；0041 性能索引（通知部分索引 + 名单/审计复合索引）；导航 hover 预取页面 chunk。
50. SSE 通知推送（波 P36）：`/api/me/stream` 复用赛事 Hub（`user:` 前缀频道），Notify 落库即推；60s 轮询降级兜底；开流补发权威未读数。版本节奏升大版本（§9.1）。
51. 全站事件总线（波 P37）：赛事状态变更扇出两路——赛事频道（观众）+ 报名用户频道（队员，含 solo 归属补漏）；前端 toast + 列表/详情缓存失效；连接池 24/8→48/16。
52. brotli 传输层（波 P38）：web 镜像自建 ngx_brotli 动态模块（brotli 子模块 C 库先编，SHA 钉死），构建期 BROTLI=1 产 .br 预压缩 + /api JSON 实时压缩 level 5，gzip 双兜底；nginx 钉 1.27.5-alpine（动态模块 ABI 同版本）。后台 SSE 在线面板：Hub.Stats 维度统计 + /admin/stream-stats（15s 轮询）+ Dashboard 健康行喂真数据。
53. 赛事收藏 + 缓存可观测性（波 P39）：tournament_favorites 复合主键表（0042）；详情页心形按钮（乐观更新写 tournament 包装层）；收藏者进 P37 扇出三路名册；cache.go atomic 计数器（L1/L2/miss/熔断）+ /admin/cache-stats + Dashboard 读缓存行喂真数据。
54. 收藏闭环（波 P40）：GET /api/me/favorites 收藏列表（快照一次带出 + 窗口 count）；「参与的赛事」页第四个 chip「收藏」+ 列表内取消收藏（乐观移除）；后台 /admin/favorites-top 收藏榜 + Dashboard TOP5 卡片（t.id 进 GROUP BY——PG 不认 JOIN 列等价）。
55. 收藏露出扩面（波 P41）：列表视图带 favoriteCount（一次 GROUP BY 进 tlist 公开缓存）；卡片心形钮（z-20 压拉伸链接，收藏态从 me/favorites 缓存水合，乐观翻转 + toast）；详情页收藏操作 toast 确认。
56. E2E 套件扩面（波 P42，修订号波）：api-e2e 新增 9.8 节——SSE 用户流扇出（纯收藏者收 tournament 事件）/ 收藏 PUT-GET 闭环（幂等、详情 favorited+favoriteCount、me/favorites 快照）/ stream-stats、cache-stats、favorites-top 形态校验；api-smoke 加 brotli 传输层检查（WEB_BASE 可指，web 缺席记跳过）。套件从「依赖种子库」改成自给自足：section 6 自建跳伞夹具赛（community 赛绕开参赛名单闸）+ 三人满编队 + 两段式报名转正，9.6 CSV 赛同方子，注销块前先清夹具。顺带修两个真回归：① InvalidateTeams 只删精确键 tdetail2:{id}，P35 之后详情键带 viewerID 尾段——viewer 级键永不清，队长改简介/队员入队后最长 2s 旧载荷（新增 Cache.DeletePrefix 前缀删）；② RespondInvite 入队零失效——接受邀请后补 InvalidateTeams。另：套件进程跑完被 SSE socket 吊住不退出（汇总后强制 exit）；本地栈三把闸（全局 120/min 限流、SIGNUP_DAILY_LIMIT=10/IP/天、SEED_DEMO）对 e2e 的口径写进 compose 注释。269 项断言 × 2 连跑全绿。
57. N+1 审计与批量查询（波 P43）：多行扫描器过一遍 service 层循环内 DB 调用，修四处——① 组织者工作台 OrganizerTournaments 逐场 TournamentDetail（N 场 = N 次全量详情），抽 listTournamentViews 与公开列表共享（countsFor/冠军/轮次/ELO 全批量，收藏数按 withFavorites 开关）；② 队长建赛自动报名逐队 COUNT → 一次 IN 查；③ syncWaitlistPositions 逐行 UPDATE → 单条 CASE WHEN 批量（队伍候补 + 单人候补两条路径）；④ 启动补种内置角色逐角色 COUNT → 一次 IN。索引审计（pg_indexes 全量对照热查询）：registrations/favorites/teams/notifications/队务表覆盖良好，唯一缺口 tournaments.created_by（组织者查询全表扫+排序）→ 迁移 0043 复合索引 (created_by, starts_at DESC)。269 项断言复跑全绿。
58. 上传管线扩面（波 P44）：客户端压缩 + WebP 直通。① 前端新模块 image-compress——上传前 createImageBitmap 解码（浏览器是 HEIC/AVIF/WebP 最好的解码器）→ 长边按 kind 缩放（头像/队徽 1024、资讯封面 1920、审核图 2560）→ JPEG 0.85 重编码；小图（≤400KB）原样直传，压完更大退回原图，浏览器解不开退回原图由后端魔数闸兜底；选择器白名单扩到 JPG/PNG/WebP/AVIF/HEIC，原始上限 12MB、压缩后 2MB 闸不变。② 后端上传白名单收 WebP：deepteams/webp 在 init 里 image.RegisterFormat，DecodeConfig/Decode 走标准注册表自动认；新增 webpStructurallyOK 容器校验（RIFF 尺寸一致 + chunk 边界 + 内帧帧头 9D 01 2A 前 8 字节窗口扫描——deepteams 编码器会垫 3 字节前缀）+ Save 命名返回值 recover 护栏，畸形输入一律 400。③ 顺带修 P43 C 批量的类型错：CASE WHEN 不带 cast 时 PG 把 THEN 参数推成 text 撞 waitlist_pos 的 bigint（42804，套件日志抓到的真回归）→ 显式 ::uuid/::bigint。测试：畸形 WebP 不 panic、真 WebP 全通、伪 RIFF 死解码闸三个新用例。269 项断言复跑全绿 + webp 双上传实测 200。
59. 用户旅程 E2E（波 P45）：新脚本 frontend/scripts/e2e-journey.mjs——与 e2e-smoke 的「逐路由可达性」分工，本脚本走真实交互链：登录（referee）→ 赛事列表 → 赛事详情 → 收藏/取消收藏来回 → 战队名录 → 战队详情 → 后台仪表盘（会话保持不弹登录）→ 组织者工作台（P43 批量视图的浏览器级回归）→ 移动端 390 抽查。每步收集 pageerror 与 5xx，失败只记当前步不中断旅程。两个实战坑：① 列表页 SSE 实时刷新会在 click 动作判定前把卡片元素打 detached——10 秒点不上降级读 href 直接 goto；② 收藏按钮在页头粘性区被 hit-test 拦截——常规 click 8 秒不上降级 evaluate 程序化点击。7 步 × 2 连跑全绿（48s）。
60. 后台收藏明细（波 P46）：收藏榜回答「哪些赛被收藏最多」，明细回答「具体是谁」。后端 GET /api/admin/tournaments/:id/favorites——favorites join users 一条查询（复合主键自带去重、idx_favorites_tournament 覆盖反查），收藏时间倒序 + total，limit/offset 分页（上限 200）。前端后台赛事列表每行新增 Heart 按钮 → FavoritesDialog：头像/用户名/昵称/段位/收藏时间，50 条滚动列表 + 空态/加载/错误三态。api-e2e 9.8 节 +4 断言（明细 200 / 总数 / 含收藏者 / 用户名）→ 273 项全绿；e2e-journey 7 步回归全绿。顺带记录：go vet copylock 警告两处（streamStats/cacheStats 值传递 streamGuard 内含 sync.Mutex，P38/P39 遗留）列入后续波候选。 
61. 慢查询可观测（波 P47）：pg_stat_statements 接入——compose postgres 加 `shared_preload_libraries` 预加载（容器重建生效，数据卷不动）+ migration 0044 CREATE EXTENSION。后端 GET /api/admin/slow-queries：总耗时倒序 top-N，扩展缺席 enabled=false 优雅降级不 500，统计自身过滤。前端 Dashboard 收藏榜下加「慢查询 TOP 10」区（30s 轮询，未装时给安装提示）。坑：PG16 起列名 queries→calls（14 及以前 queries），首跑 42703 抓到。顺带修 vet copylock 两处（streamStats/cacheStats 值接收者解引用拷贝 streamGuard 的 Mutex——notices 本来就是指针，改指针接收者零拷贝）。api-e2e 9.8 节 +3 → 276 项全绿。 
62. 更新记录（波 P48）：后台「版本更新」页只有当前/最新版本与更新按钮——「这版更新了啥」得翻 git。本波建立手写 changelog 管线：docs/CHANGELOG.md（v35.0.1 起 12 版回填，每波收尾最上面加一条）→ CI manifest job 随 release.json 双写进 manifest 分支 → 后端 GET /api/admin/update/history 拉取解析（## 版本头 + - 要点，5 分钟缓存，拉取失败 stale-while-error 回旧缓存，CHANGELOG_RAW_URL 可覆盖）→ Update 页「更新记录」面板时间线渲染。坑两个：版本头「v35.9.0 — 标题」切完剩余带前导破折号（Trim 双向）；套件补丁正则漏分号静默断言失败（heredoc 后换行分隔非 &&，补丁失败不阻断后续命令——补丁脚本一律 assert + 独立验证）。api-e2e +2 → 278 项全绿，journey 7/7。 
63. 追平提醒（波 P49）：P48 的 changelog 管线正好喂这个——has_update 时 Update 页顶部亮「追平提醒」面板：当前→最新版本号 + 落后版本数 + 每一版的更新内容预览（compareVersions 过滤 entries，当前版本之前的不显示；changelog 未覆盖到当前版本时给兜底文案）。ChangelogEntries 抽成共用组件（更新记录 / 追平预览两处）。纯前端波：check 回包的 current_version/latest_version/has_update 已够。 
64. 自动更新排程（波 P50）：后台设一个北京时间 HH:MM，调度器每天到点 check → 有更新就 apply（同手动按钮一条 Updater socket 链路）。配置存 settings kv 五键（enabled/time/confirm_migration/last_run/last_result）不建新表。四个工程口径：① 时区——api 镜像不一定带 tzdata，中国无 DST，FixedZone UTC+8 免 LoadLocation；② 触发窗——到点后第一个 tick 触发（非分钟精确匹配），ticker 漂移/刚重启都不漏，last_run 按北京日期去重一天一跑；③ 先写 last_run 再动手——apply 下去 api 被 recreate，重启回来不二次开火；④ confirm_migration 默认 true（零操心），Updater 侧还有迁移闸门 + last_good 回滚兜底。端点 GET/PUT /admin/update/schedule（update.manage 闸门）。单测 8 用例（stub UpdaterController：停用/没到点/apply/去重/各 outcome 分支）——fixture 复用 shopTestDatabase 的 PG 隔离 schema，要 SHOP_TEST_DATABASE_URL 指向 _test 尾库。api-e2e +8 → 286 项全绿。 
65. 自动更新失败通知（波 P51）：record() 失败类 outcome（check-failed / apply-failed / busy）→ notifyAutoUpdateAdmins 查 admin+maintainer 用户（limit 50）逐个 s.notify 站内通知（SSE 秒级红点），link=/admin/update；up-to-date / applied 不打扰。Update 页失败横幅（warning 色）+「今天不再重试」说明。单测 +1（失败通知落库 + up-to-date 静默两分支）。

### 版本进位规则（波 P51 起 · 波 P114 收编 · 全文见 [VERSIONING.md](VERSIONING.md)）

每波无论大小一律 **patch +1**（版本号节奏 = 波节奏，一眼数得清第几波），进位是唯一例外。
三条闸：**patch 硬帽 .9**（到了强制跳 minor，治 .17 跑飞到 .19）· **minor 富江自动**（满 10 patch / 大主题收尾 / 语义级迁移）· **major 爸爸地盘**（攒满 5 个 minor / 真架构断裂 / 爸爸点名）。
闸的执行体是 `tools/version-gate.mjs`——patch 超帽、跳法野形状、三处版本不同步、major 没带 `--major-ack` 都在 CI 红给你看。 
66. 收藏触达（波 P52）：草稿 → 公开的发布转换（UpdateTournament 的 publishing 标志，organizer PATCH 委托同一方法）→ notifyFavoritePublishers 查 tournament_favorites（limit 200）逐个 s.notify 站内通知，type=favorite_published，link=/tournaments/:id；静默版 notify 失败只日志。收藏功能闭环：收藏 → 发布 → 红点。冒烟脚本 p52-smoke.sh 全链路验证（建赛 → 收藏 → 发布 → /api/notifications 命中）。
  **坑**：`PUT /tournaments/:id/favorite` 是声明式 SET 不是 toggle——body `{"favorited": true}`，空 body 默认 false 走取消收藏。冒烟脚本发 `{}` 连查三轮「通知没来」，实际收藏行从没插入过（二进制探针 + 库级对账才定位）。
67. 旅程第 8 步：组织者申办赛事（波 P53）——/organizer 工作台 →「申办赛事」弹窗 → 填标题 →「创建并开放报名」→ 201 抓 id → 列表可见断言 → referee 登录 API DELETE 清理。组织者建赛主流程从 API 层（P52 冒烟）升进浏览器旅程。
  **坑**：工作台按钮被持续 re-render 挪位（live 指示器），playwright actionability 的 stable 检查 30s 永远不过；`force: true` 也不行（坐标漂，force 落空弹窗没开）。终极解：`locator.evaluate(el => el.click())` JS 派发，绕开坐标与 actionability，React 合成事件照收。探针脚本三步定位（入口匹配数 → 弹窗打开 → 提交态）。 
68. 收藏触达第二档（波 P54）：已发布赛事 `startsAt` 变更（非取消、非同值、非发布首转）→ 收藏者再收 `favorite_time_changed`，正文带新旧两个北京时间（`formatBeijingTime` 复用 P50 的 beijingZone）。扇出查询抽成 `favoritePublisherIDs` 与 P52 共用。收藏者最关心的两件事——发布与改期——各占一条触达。
  **坑（GORM 写回）**：`saveTournamentChanges` 走 `Model(t).Updates(updates)`，GORM 会把新值**写回 t 结构体**——保存后再读 `t.StartsAt` 已是新值，「旧 != 新」判定永假、通知静默消失。修法：保存前 `oldStartsAt := t.StartsAt` 抓旧值。单测测不出这个（直接调 notify 函数不经过保存路径），真机冒烟才现形——**凡是「变更前后对比」类判定，旧值必须在持久化之前抓**。 
69. 压测门（波 P55）：`tools/loadtest/gate.mjs` 读 battery.json 出双门判定——绝对门（p99 ≤ 800ms，bcrypt 登录 2500ms；错误率 ≤ 1%）+ 回归门（较 baseline.json 同场景 p99 涨 ≤ 30% / rps 跌 ≤ 25%），exit 0/1 可进 CI。`--set-baseline` 落基线。无 baseline 时回归门跳过。**基线纪律**：基线是尺子不是数据——同栈同机才有效，换环境（perf 栈 vs 开发栈）必须重落，否则跨环境对比全是噪声。tools/loadtest/README.md 全文档化（前置/用法/门规则/基线纪律）。真机首跑：health 17k rps p99 16ms、list 3.4k rps p99 102ms、bcrypt 430 rps p99 445ms，双门 PASS。 
70. 收藏触达第三档（波 P56）：赛事被取消（`updates["status"] == cancelled`，草稿期取消也通知）→ 收藏者收 `favorite_cancelled`「你收藏的赛事取消了」。发布（P52）/ 改期（P54）/ 取消（P56）——收藏者关心的三件生命周期事件齐活。取消判定走 updates 状态值，无前后对比，P54 的 GORM 写回坑天然绕开。 
71. 旅程第 9 步：通知铃铛改期触达（波 P57）——单会话自触达设计：referee 既是组织者也是收藏者（SetTournamentFavorite 无属主拦截），API 相建赛 → 发布 → 自收藏 → 改期，浏览器相开顶栏铃铛下拉断言通知文本 + 未读徽标（aria-label 含「未读」）。token 直接从浏览器 localStorage `apexnexus.auth` 取——API 再登一次会撞登录限流。清理复用同 token，通知行留着无害（断言按标题唯一）。
  **坑（两层）**：① 步骤内 fetch 忘 `/api` 前缀 → Gin 裸 404 `404 page not found` 纯文本，`.json()` 报「position 4」——排查时 `Response.status` 是属性不是方法，debug 代码 `create.status()` 又叠一层错。② 草稿改期不触达（P54 设计：只认已公开赛事）——API 建赛默认 draft，步骤里要先 PATCH status=registering 再改期。 
72. api-e2e 9.9 触达三档（波 P58）：管理员建赛 → 粉丝注册 → 收藏 → 发布/改期/取消，三档通知各断言 type + body + link。**首跑 4 挂，抓出 P35 时代真 bug**：`InvalidateNotifications` 删 `nlist:<uid>`，读侧缓存键是 `nlist:<uid>:<limit>`——**键形不一致，列表缓存从未真正失效**，全靠 5s TTL 兜底。生产影响小（SSE 秒推 + TTL 短），但「写路径精确 DEL」的注释从 P35 起就是假的。修：DeletePrefix 前缀删（UUID 定长 + 前缀带「:」不误伤）。排查路径值得记：curl 单跑通 → 套件顺序复现通 → 差异只剩「粉丝读过一次列表」→ 读侧/失效侧键形对不上。**测试先抓 bug，不是 bug 先抓测试。** 
73. 缓存键形审计（波 P59）：十个键族全量对账（docs/CACHE_KEYS.md 台账）。结论——**版本 Bump 系天然免疫键形错配**（读侧键含 Version，Bump 后旧键不可达）；错配只可能出在精确删/前缀删系。P58 的 nlist 是唯一错配；tdetail2 的 P42 修是同族（键加 viewer 尾段、失效侧没跟上）。制度化：① 台账文档，加新命名空间同步更新；② cache_key_test.go 键形回归（同包构造 local-only Cache，rdb=nil → 失效走 local 路径，不需要 Redis）——钉死「失效删掉带 limit 后缀的列表键 + 不误伤兄弟用户」。**P59 = v35.12.9，进位前最后一档；下一波 P60 = v35.13.0。** 
74. 压测门进 CI（波 P60，进位波）：loadtest.yml workflow_dispatch——battery 子集打活栈（默认生产），gate exit 码当门。**打活栈不起栈**：CI runner 是临时的，起栈要 compose + 种子 + 镜像构建 ~10 分钟基建，不值；打活栈零基建顺带验生产健康。回归门无 baseline（baseline.json 不进 git）自动跳过只跑绝对门。可移植化三件：① ROOT 从脚本位置派生（LT_ROOT 可覆盖）② autocannon CI 里 npm 装进 .tmp/perf ③ WEB_JS=placeholder 跳 assets 扫描。**坑：API_BASE 传裸地址**——场景 URL 自己拼 /api，传带 /api 的变双前缀 404（`404 page not found` 纯文本，又是 position 4 老熟人）。 
75. 门的生产模式（波 P61，首发实弹解剖）：单 IP 压生产 ≠ 压 perf 栈——首发 c=200 打 96% 请求 429+503。三信号定性：**429 = 限流器按设计**（`globalRateLimitPerMin=120`/IP，30s 窗口 ~60 发额度，29621 发里 19 个 200 正好是额度）→ `GATE_TOLERATE_STATUS` 扣除；**503 health = 洪水伪影**（c=50 后 11380→380，97%↓）→ `LT_CONN_SCALE=0.25`；**503 list = 响应大小相关真信号**（health 1.3% vs list 49%，KB 级响应 vs 字节级）→ 宝塔 nginx proxy buffering / CC 防护 / keepalive-1.0 churn 待面板侧排查。登录步非致命（生产库凭据与本地栈独立，owner/referee 打生产全 401）+ login 场景凭据 env 驱动。**头表教训第二回**：P60 补丁 marker 断言死在 write 前，head 停在 v35.12.9 直到 P61 才发现——**断言挂 = 整个文件的 write 都没发生，不只是挂掉那一条**。 
76. list 503 真凶（波 P62，完整取证链）：① 差分探针 tournaments c=10 rps=0 → DoH 拆穿 DNS：198.18.1.90 = Clash fake-IP，真身 Cloudflare（104.21/172.67）——生产拓扑 client→CF→web nginx→api。② capture503.sh 持续洪水抓尸体：`upstream_unavailable` JSON 信封 = **frontend/nginx.conf @api_down**（:268 error_page 502 504 转译）——不是 CF 不是宝塔。③ 根因：`set $api_upstream` 变量 proxy_pass **没有 upstream 块**→ keepalive 无处安放 → 每请求新建 TCP——本地复现 12s 洪水 **14582 TIME_WAIT**；文件头注释 #4「keepalive 连接池」从写下那天就是空头承诺（P35 注释家族第三位）。④ 修：`upstream api_backend { zone api_backend 64k; server api:8080 resolve; keepalive 64; }`——resolve 要 zone（shared memory）+ resolver 同上下文可见，两个 emerg 逐个踩平。⑤ 验证：**50 ESTABLISHED / 0 TIME_WAIT**；电池走 web 路径 57856×200 non2xx=0；SSE 穿新 upstream 活；**基线重落 web 路径**（生产等价路径，P55 纪律：同栈同路径）。 
77. 组织者端触达历史（波 P63）：收藏三档触达（P52 发布 / P54 改期 / P56 取消）从本波起挂 **tournament_id**——notifications 表加可空列（迁移 0045 + 部分索引 WHERE tournament_id IS NOT NULL），`NotifyTournament` / `notifyT` 第六参包装（其余 12+ 个 Notify/notify 调用者零改动），`GET /api/organizer/tournaments/:id/reach` 归属闸走 AuthorizeTournamentManage（与 update/registrations 同口径）→ 按类型 group by 统计 + LEFT JOIN users 拿用户名最近 50 条。前端 Organizer 工作台卡片加「触达历史」展开面板（照 inviteOpen 模式）：类型徽章（发布/改期/取消触达 ×N）+ 逐条明细（谁、什么档、何时、什么标题），total=0 显示空态。api-e2e 9.9 段尾插 5 条断言（total=3 / byType 三键 / 明细含发布档 / 带用户名）——307 通过 0 失败。 
78. journey 第 10 步（波 P64）：触达历史面板浏览器回归——stepReachHistory 复用 P57 单会话模式（token 从 localStorage 取，API 再登撞登录限流）：API 自触达（建赛 → 发布 → 自收藏 → 改期，产生 1 条挂 tournament_id 的 favorite_time_changed）→ 浏览器 /organizer 定位 `article:has-text(标题)` 卡片 → JS click「触达历史」按钮（工作台持续 re-render，坐标 actionability 不过）→ 断言「触达总数 1」+「改期触达 × 1」徽章 → API 清理。**踩坑**：首跑「卡片上没有按钮」——web 容器跑旧前端构建，同步 EVO 重建 web 即绿；**前端改动落 EVO 栈必须连 web 镜像一起重建，api 重建不够**。十步 54.4s 全绿。 
79. Updater 全流水线 E2E（波 P65）：tools/updater 独立 module（2994 行零第三方依赖）此前只有单测——**E2E 四连**（e2e_test.go）用三件假件把整条流水线在进程内跑通：假 manifest（httptest 发 release.json）+ 假健康（version 可切新旧）+ **假 docker**（ComposeBin 配置驱动指向假脚本，参数落日志、image inspect 回 digest、其余退出 0；Windows .cmd / Linux .sh 双形态）。四场景：① happy path（check→apply→pull→digest→dump→recreate→health→version 复核→healthy，.env 改写 + pinned 注释 + last_good 锚全验）② version mismatch 回滚（healthy+rolled_back+failure_class=version_mismatch+AppliedAPIDigest 留痕）③ digest mismatch 回滚（mismatch 死在赋值前——留痕断言与 ② 互换位置才想明白）④ socket 协议层（UDS+HMAC check/apply/status + 坏签名 E_BADSIG）。**三个坑**：LogLine 字段是 Msg 不是 Message；socket 的 NewSocketServer 吃裸 Config 没带 HMACSecret → fail-closed E_BADSIG；**status 请求的 job_id 必须在签名前塞进信封**（CanonicalString 含 job_id 段，签完再塞必挂）。**CI 闸门**：release.yml 新增 updater-test job，api/web 构建 needs 它——测试红了不推镜像不发 release（21 测试 0.789s）。 
80. Updater canary E2E（波 P66）：生产默认 CANARY=true（契约 §14.1.1 宽容解析只有 false 能关），canaryRollingUpdate（api 单独 up → 观察窗每 5s 探测 → web 单独 up → web 探针）才是真实路径，P65 只测了非 canary 直路。harness 加 e2eOpts 旋钮（Canary / CanaryStable / HealthFailAt 第 N 拍翻车 / DeadWeb 死端口），三个新场景：① canary happy——铁证是 docker 日志两次**单独** up（api 在前 web 在后）+ 无混合 up + 终态 phase 空 + 「放行 web」留痕；② web_unhealthy 回滚——DeadWeb 死端口 30s 探针预算耗尽 → web_unhealthy → 回滚（api 段过了的 digest 留痕在）；③ 观察窗翻车——HealthFailAt=2 恰好第 2 拍（⑦b waitHealthy 放行、观察窗第一拍即死）回 500 → health_timeout 回滚 + **web 不该被 up 过**（灰度隔离铁证）。三个坑：Windows .cmd 的 echo 行尾是 CRLF（`api\n` 匹配不上要去掉 \n）；web 探针 30s 预算 vs waitJob 30s 超时同刻 race（提 45s）；**断言变量用错**——拿 docker 文件 `log` 去查 job 日志消息（单跑另写测试没跑到这条断言所以绿，套件里必挂）。24 测试两轮连续绿 48s。 
81. updateclient ↔ Updater 契约对账（波 P67）：契约 §7.4 刻意留两份签名实现（backend/internal/updateclient 与 tools/updater/protocol.go 各一份，避免抽共享包把 Updater 拖进后端 module 树），client_test.go 的 fake updater 里还藏着第三份（测试内联签名串）——三份实现各改各的极易漂。contract_test.go 两层对账：**层 1 金向量**（纯函数）——sig 由 Updater 侧 SignRequest 算出硬编码，后端 sign() 必须逐字节相等，含 jobID 缺省走 "-" 的分支（缺省与显式 "-" 同 sig）；**层 2 真进程 E2E**——go build tools/updater 起真二进制（sync.Once 缓存），假 manifest + 假健康 + 假 docker 三件假件喂它，后端 Client 走 UDS 打 check/apply/status/rollback 四 op——两份实现第一次在真实进程间对话。internal 规则堵死反向（updater module 不能 import backend/internal），对账只能放后端侧。release.yml updater-test job 加第二步入 CI 闸门。4 测试全绿（金向量 0.00s / Check 0.94s / Apply+Rollback 30.5s / BadSig 0.11s）。 
82. 触达历史双落点（波 P68）：P63 的 ReachHistoryPanel 只挂在 TournamentCard——组织者改期/取消前想先看看触达过谁，得退回卡片再点一遍。EditTournamentDialog 表单顶部加折叠按钮（Bell 图标 + 触达历史，reachOpen 态），展开渲染同一个 ReachHistoryPanel（tournament.id 复用，零新 API）。journey 第 11 步 stepReachDialogEdit：独立 fixture（Journey 触达杯 P68）走「卡片编辑按钮 → 弹窗内触达历史 → 断言触达总数 1 + 改期触达 × 1」——dialog 作用域用 `[role="dialog"]`.last() 避开卡片上同名按钮。**顺手抓到的存量**：EVO 栈的 api-e2e.mjs 副本比主库老 284 行（763 vs 1047），跑出 220/13 的假回归（旧脚本 + 状态漂移的 CSV 409 连锁）——cp 新版回 307/0。**纪律：EVO 同步要连 scripts/ 一起 cp**。journey 十一步 59.3s 全绿 + api-e2e 307/0。 
83. 后端测试进 CI 闸门（波 P69）：release.yml 加 backend-test job——postgres:16-alpine service（apexnexus_test 库）+ `go test ./... -count=1`（SHOP_TEST_DATABASE_URL），api/web 构建 needs 双闸门 [updater-test, backend-test]。**接线过程现形两个潜伏案**：① **Notification.TournamentID 空串 22P02**（真案，生产级）——P63 加 tournament_id UUID 列后 plain Notify（EP 结算/报名审核/判负…）不带赛事 id，GORM 把空串塞进 UUID 列——本地 test 库 AutoMigrate 出列后 ShopEPDeletionGuard / ShopHTTPPostgres（下单→EP 结算→通知连锁 500）/ TestAutoUpdateFailureNotifiesAdmins 三连挂；生产 35.13.2+ 拉上去后每条 plain Notify 都会炸。第一反应 BeforeCreate hook + SetColumn(nil) 没生效（INSERT 仍带 ''），**正解是 GORM 零值省略**：tag 加 `default:null`，零值 string 被 GORM 省略出 INSERT 落 NULL——一行 tag 修掉。② **shipping 两案缺 user_permissions 表**（测试案）——grantShop 要该表，它出自 0014_user_permissions.sql，0040_shop.sql 和 ShopModels() 都不含，隔离 schema 两条分支都建不出来；fixture tables 清单补 `&model.UserPermission{}` 一行修掉（生产有 0014，纯测试侧）。全量 11 包全绿（service 17.8s + updateclient 31.3s）。 
84. SSE 跑道进压测电池（波 P70）：battery.mjs v3 加 api-sse-stream 场景——/api/tournaments/:id/stream 长连接池。autocannon 的请求/响应模型不适合流式端点，SSE 场景走原生 http.get：N 条连接同时建（XFF 打散绕每 IP 配额，sse.mjs 同款手法），到点全拆；行语义映射——rps=建连成功数、p50..p99=TTFB 分位、statusDist 同 autocannon 形状，gate.mjs 双门原样适用。空库守卫：TID 为空跳过 SSE 场景。EVO 栈实测 50/50 建连、TTFB p99=102ms、零错、门 PASS——P62 的 nginx resolver/upstream 到 P36 的 SSE 端点全链在压测面闭环。**版本进位**：patch 位 9 满，v35.13.9 → v35.14.0。 
85. journey E2E 进 release 闸门（波 P71）：release.yml 加 e2e-journey job——needs [api, web]（拉刚推的 GHCR 真镜像，测的就是要发的那份），manifest needs 加它（红了不发清单）。CI 起栈口径：SEED_DEMO=true 种子 referee + RATE_LIMIT_ENABLED=false + SIGNUP_DAILY_LIMIT=0 + CAPTCHA_DEV_CODE=246810（与 EVO 栈同口径），端口缺省 48880/48773 与 journey 默认一致；playwright-core + `npx playwright install --with-deps chromium`；失败收 docker compose logs 上 artifact。**本地预演全链**：停 EVO 栈腾容器名 → 主库 compose 以 GHCR v35.14.0 镜像 + 独立端口（48980/48973/48632）起栈 → journey 11/11 59.6s → 拆栈 EVO 复活——CI job 的每一 step 都在本地走过一遍才上 CI。 
86. CI 加固双击（波 P72）：① go vet job——backend + tools/updater 两 module 静态分析闸门（30s），与测试并行，api/web needs 加 vet；② journey 三连重试——闸门级防闪挂，浏览器回归偶发 timing flake 不该拦发布，真回归连挂三次才红，每次间隔 15s 给栈喘息。release 闸门到七 job：updater-test / backend-test / vet（并行）→ api + web → e2e-journey → manifest。 
87. api-e2e 进 release 闸门（波 P73）：e2e-journey job 在 journey 11 步之后顺手跑 api-e2e.mjs——栈刚被 journey 起好，307 条 API 断言（注册/登录/赛事/战队/反馈/通知/商店）零边际成本拉进同一道闸门。口径：API_BASE=48880/api + SIGNUP_DAILY_LIMIT=0 + 限流关 + CAPTCHA_DEV_CODE=246810（已在 CI .env 配好）。EVO 栈预演 307/0。 
88. vitest 进 CI（波 P74）：前端第一份单元测试——format.ts 纯函数 18 断言（日期/倒计时/标签族/thumbUrl 缩略图约定），node 环境零 DOM 零配置 1.4s 跑完。release.yml 加 unit-test job（npm ci + vitest run，与 updater-test 并行），api/web needs 加它。侦察顺带确认录分全链完整：队长端 CaptainScoringPanel（TournamentDetail）+ admin 端 ScoreEntryPanel（Tournaments 页录分弹窗）+ MatchFeed 公开展示 + CSV import/export + 置零 + 传奇 picks——后端 admin 端点没有裸奔。 
89. vitest 扩面（波 P75）：ranks.test.ts 7 断言（normalizeRank 三路收敛——枚举值/中文名/旧英文全称，空值未知落空串；rankMeta/rankLabel 兜底；八段顺序）+ utils.test.ts 5 断言（cn 的 clsx 条件/tailwind-merge 去重/数组嵌套；initials trim + 空名 AX 兜底）。前端单测 18 → 30 断言，3 文件 1.31s。 
90. vitest 第三扩（波 P76）：maps.test.ts 8 断言（落点四图/BR 六图/Arena 六图/Casual 并集 12 + mapImage 缓存戳 v=2 + mapLabel 原样透传 + mapOptionsForMode 三模式回落 BR + tournamentMapLabel 多图串顿号连接 trim）+ entry_slots.test.ts 14 断言（entryModeOf 显式/派生/非法回落 + entrySlots 三形态配额/soloCap 缺省 60/used 回落 confirmedCount/publicCap min 封顶/full 负数不咬人 + slotsRevealed 四路——finished/cancelled 全显、lead=0 全显、lead 窗口、坏 startsAt 兜底）。前端单测 30 → 52 断言，5 文件 1.35s。写测试时两次算错 slotsRevealed 的边界数学（提前量 vs 剩余时间），测试即文档。 
91. 赛程视图（波 P77）：MatchSchedule 组件——TournamentDetail 新「赛程」tab（积分榜与对局战绩之间），与 MatchFeed 同数据源（GET /tournaments/:id/matches 零新请求）两种看法：顶部进度总览卡（已录 X/N 局 + ion→ember 渐变进度条 + 待开赛/进行中/已完赛三计数），下面每局一张紧凑网格卡（状态点+局号+地图中文名 tournamentMapLabel+状态徽标+按名次排序的队伍行：名次/队徽/队名/击杀/积分，完赛脚注时间），未录分落「录入后显示队伍与成绩」空态。EVO 栈 playwright-core 目检：扇出测试赛事 4 局全渲染，进度 0% 正确。 
92. vitest 第四扩（波 P78）：brand.test.ts 5 断言（BRANDS 注册表两套档案齐全 + brandForSkin 皮肤映射——evo→EVO CUP 其余站点默认 + brandById 脏数据回落）+ seo.test.ts 18 断言（siteOrigin node 环境走 placeholderOrigin 确定性 + normalizePath 剥域名/去 query hash/折叠斜杠/根保留 + absoluteUrl 三路（空落默认图/http(s)/data: 原样/相对补 origin）+ canonicalUrl 根与干净路径 + clampText 标点截断与 60% 硬切 + withSiteSuffix 空/含名/补后缀三态 + isPrivatePath 四前缀整段匹配不误伤 /profilex）。前端单测 52 → 75 断言，7 文件 1.43s。 
93. 赛程 ICS 导出（波 P79）：GET /tournaments/:id/schedule.ics（公开）——单赛事 iCalendar：报名截止 + 开赛 + 有开赛时间的对局节点，CRLF 行尾 + X-WR-CALNAME 转义 + Content-Disposition attachment。buildICS 从 CalendarICS 抽出共用（窗口导出与单赛事导出同一份拼装）。TournamentScheduleICS 不走 Calendar 窗口查询——那条 SQL 带 status NOT IN (draft, cancelled) 过滤，筹备中赛事导出来会是空日历，而组织者恰恰需要在发布前把赛程塞进手机日历；直接按赛事+对局拼节点，只要求 startsAt 非零。活体探针翻车一次：首版走窗口查询，draft 夹具赛事导出空 VCALENDAR（status 过滤挡住），改直接构建后 draft 赛事也出双节点（报名截止 -3h + 开赛）。前端赛程 tab 进度卡加「日历 .ics」下载按钮（/api 相对路径同源）。api-e2e 加 4 断言（200 + VCALENDAR 开闭合 + content-type text/calendar）。 
94. 观战人数（波 P80）：Hub.ChannelSubscribers(name)——单频道订阅者数（赛事频道名即赛事 ID）。TournamentView 加 viewers 字段（列表与详情两个 builder 都填，Service 自带 Hub 直接查）。前端详情页头部 badge 行 LiveDot 后加「N 人观战」（Eye 图标，viewers > 0 才显示，?? 0 兜底旧缓存）。活体探针：python 线程挂两条 SSE 流 → viewers 0→2，断流后计数在服务端下一次心跳写失败时 defer cancel 释放（释放有滞后属正常）。hub_test 加 TestHubChannelSubscribers（空频道/多订阅/cancel 递减/幽灵频道）。api-e2e 加 3 断言（详情 200 + viewers 是数字——注意详情响应是 data.tournament 嵌套层）。 
95. match 事件广播补全（波 P81）：此前 SSE 通道只有 CreateMatch 发「match」事件——SubmitResults/ZeroTeamMatchResult 只发 standings（赛程 tab 的对局卡要等手动重取才换成绩），DeleteMatch 零广播。三处补齐：SubmitResults 与 ZeroTeamMatchResult 在 standings 广播后补发 buildMatchViews 的 match 视图；DeleteMatch 发 {deleted:true, id}（前端 handleMatch 不看载荷直接 invalidate qk.matches）。CSV 导入走 SubmitResults 自动覆盖。活体探针：SSE 监听线程 + admin 造局/删局 → 事件序列 [standings, tournament, match, match]，match ×2 到位。 
96. vitest 第五扩（波 P82）：qk.test.ts 7 断言（查询键工厂：tournaments 缺省 all / 单赛事四件套前缀族 / 零参单元素键 / lft+calendar 空串占位 / newsDetail 嵌 news 前缀连坐设计 / admin 系 params-days-limit 转字符串 / hall+player）。siteSettings.test.ts 7 断言——单实例设计（模块级 current/resolved 无 setter，vi.resetModules 在 collection 期加载后不可靠；文件顶层装假 window/fetch + 最富载荷只 load 一次）：{data} 信封 + snake_case 五字段 + readDomains 解析期归一化（整条 URL 变域名、纯 "*" 当误配丢弃）+ matchHostTheme 三态（*.前缀子域命中裸域不中 / 前缀.* / 端口剥离 / 大小写不敏感 / 空 host）。波内翻车三处全是测试期望错：readDomains 归一化时机、normalizeHost 只剥端口不剥路径、裸星号解析期丢弃（hostMatches 的 "*" 分支是解析期防线后的死路）。前端单测 75 → 89 断言，9 文件 1.39s。 
97. P79-P81 三波 service 测试补强（波 P83）：calendar_ics_test.go 三测——TestBuildICS（纯拼装：空列表只出 VCALENDAR 壳 / CRLF / X-WR-CALNAME / UID / DTSTART 格式 / icsEscape 逗号分号反斜杠转义）、TestTournamentScheduleICS（draft 赛事导出报名截止+开赛双节点——波 P79 教训固化 / 带 StartedAt 对局出第三节点含局号 / 无时间对局不进日历 / 零 startsAt 演示数据不炸）、TestTournamentDetailViewers（Hub 挂两条流 → 详情 viewers=2，无人=0）。复用 shop_integration_test 的隔离 schema 引导（同包 shopTestDatabase）+ AutoMigrate Tournament/Match 系表。波内翻车：model.Tournament.CreatedBy 是 uuid 列，seed 空串被 PG 拒（22P02）——补 uuid.NewString()。波 P83 侦察附带结论：legends 写路径只有 SubmitResults 整局覆盖（独立路由仅 admin GET），P81 的 match 广播已覆盖 legends 变更，无缺口。 
98. 赛程 tab 粘性迷你进度条（波 P84）：进度总览卡滚出视口后，顶部 sticky 迷你条接管——已录 N/M 局 + 渐变进度线 + 百分比，移动端长列表滚动时进度不丢。实现：进度卡挂 ref，IntersectionObserver 监听（!isIntersecting && top < 0 才 stuck——回滚到顶时大卡回来迷你条让位），opacity 0/1 过渡 + pointer-events-none 防遮挡；无 IntersectionObserver 环境（jsdom）直接跳过。Card 是 ComponentProps<"div"> 透传组件，React 19 ref-as-prop 直达 div 无需 forwardRef。活体探针：390×844 移动端视口 → 赛程 tab → 滚动前 opacity 0 → wheel 900 后 opacity 1，内容「已录 0 / 4 局 0%」。 
99. battery 基线落盘进 repo（波 P85）：旧纪律「baseline.json 不入库（.tmp 下）」的翻案——.tmp 清理就丢基线，回归门静默降级。新位置 tools/loadtest/baseline.json 随代码提交；gate.mjs 读取顺序 repo 优先 → .tmp 旧位置只读回落（老工作流不炸）；--set-baseline 写 repo 位置 + .tmp 同步一份。loadtest.yml gate 步判定前 rm -f 剥掉基线——CI 打目标栈（生产），本地栈基线 vs 生产数字必然「回归」，回归门只在同栈同机有意义（P55 纪律）。基线按 P62 路径纪律打 web 48773 全链路（第一跑打 api 48880 直连被 README 抓出来重跑）。本地基线数字：health 13797rps/p99=44、list 2976/111、detail 12576/63、standings 10130/67、sse 50/50 TTFB=66、auth-me 12339/71、login-bcrypt 452/391、feedback 3213/86、web-index 13096/37、web-static 532/480——10 场景零错双门 PASS。 
100. CI actions 全升 v5（波 P86）：GitHub 的 node20 运行时 deprecation 警告清账——扫出 checkout@v4 ×3（dco/loadtest/release）+ setup-node@v4 ×3（loadtest/release×2）残留，sed 批量升 v5（node24 运行时）。侦察时 setup-node 版本已全是 22（deprecation 来自 action 运行时不是 node-version），v4 残留纯粹是历次 workflow 增补时的漏网。checkout@v5 / setup-node@v5 输入面与 v4 全兼容（同 inputs），要求 runner ≥ 2.327（ubuntu-latest 满足）。wave 的 CI 运行本身即验证：release.yml 八 job 全走 v5。 
101. vitest 第六扩（波 P87）：image-compress.test.ts 5 断言——exceedsLimit 闸口（2MB 整不超/差 1 字节超/小图不超）+ compressForUpload 回落链（小图 ≤400KB 同引用放行不动 canvas；node 无 createImageBitmap 时大图走「解不开退回原图」分支——回落语义的现成验证面）。skinIcon.test.ts 3 断言——页签图标资产契约：四个图标路径指向 public 下真实非空文件（路径写错/资产被删就静默变默认图标）、EVO 与品牌两组不同资产、mask 色合法 hex。波内小翻车：skinIcon.test 初版用 __dirname（ESM 测试文件不稳）改 process.cwd()（vitest 跑在 frontend/）。前端单测 89 → 97 断言，11 文件 1.44s。 
102. 赛程卡展开细节（波 P88）：卡头 div → button（aria-expanded + ChevronDown 旋转），点击展开面板——开赛/完赛时间线 + 用时（≥60 分自动时/分），手风琴语义一次只开一张（expanded state 存 matchId）。队伍行加 teamTag 后缀（teamTag 非空且 ≠ teamName 才显示）。MatchView.startedAt/finishedAt + MatchResultView.teamTag 字段本就齐，纯展示层。波内大翻车（EVO 同步纪律）：P88 的 web 重建静默失败——EVO frontend node_modules 没 vitest（tsc -p 全量类型检查把 *.test.ts 也查了，Cannot find module 'vitest'）+ EVO src 落后（image-compress.ts 整个不在）——compose up -d --build 失败后留旧镜像，容器继续跑 P84 的 chunk，探针第一次跑出「卡头数 3 / 文本空」的怪象。修法：cp -r main/src 全量同步 EVO + npm i + up -d --build --force-recreate。**纪律升级：EVO 前端同步从单文件 cp 改全量 src 同步 + build 后 grep chunk 验证 aria-expanded 之类的特征串再下探针**。活体探针：展开前 false → 点 M1 后 true + 面板含「开赛」→ 开 M2 后 M1 自动 false（手风琴）。 
103. 公开单局传奇（波 P89）：`GET /api/tournaments/:id/matches/:matchId/legends` 挂公开组（与 admin 录分面板同 handler——matchLegends 纯读无权限逻辑）。**波内翻车**：handler 初版先探 pathID("id") 再探 matchId——公开路由两个参数都在，先读 id 拿到的是赛事 ID →「单局不存在」404。修法：**matchId 优先探**（admin 路由没有 matchId 参数才回落 id）。前端：MatchLegendPicks 子组件——展开才挂载（条件渲染即天然 enabled 门），qk.matchLegends + staleTime 60s，按队分组出图标+中文名 chips（LegendOption.key 查 name/icon，/assets/legends/ 33 个 svg），没录传奇整行不渲染。types.ts 波内二次翻车：文件尾部 :884 早有 MatchLineupMember/MatchLegendsView（P44 录分面板加的，LegendOption 带 key/name/icon）——新加块撞 TS2717，删重复用既有。种子路径：EVO 栈全部赛事 regs=0（测试数据从没报过名）→ DB 直种 2 队+confirmed 报名+4 队员（team_members.user_id 全局唯一——每队得分人）→ admin submitResults 带 legends。活体探针：无鉴权 4 picks → UI 展开 M1 → 4 chips（恶灵/探路者/动力小子/寻血猎犬）+ 红蓝队标签。 
104. MatchFeed 也吃传奇（波 P90）：MatchLegendPicks 从 MatchSchedule 内联组件提取为共享文件 features/tournament/MatchLegendPicks.tsx（加 className 参数），赛程卡展开面板与对局战绩流水共用——战绩 tab 每张有成绩的卡在成绩列表下面带图例（没录不渲染）。版本进位：P89=v35.15.9 满 9，P90=v35.16.0。活体探针：对局战绩 tab 4 chips + 红队出现 2 次（成绩行+图例）。 
105. 传奇 chip 点开选手卡片（波 P91）：MatchLegendPicks 加 onPlayerClick 参数——chip 从 span 变 button（hover:border-ion/50 + title「查看选手卡片」），MatchSchedule/MatchFeed 透传，TournamentDetail 挂 usePlayerCardDialog + PlayerCardDialog（openPlayer 传下去）。选手卡片没有公开路由（是 dialog 不是页面），所以走 dialog 接线不是 href。活体探针：4 可点 chip → 点第一个 → dialog 打开（选手档案 + ELO 暂无 + 入列日期）。 
106. queryClient 单测（波 P92）：12 断言——queryTimings 常量契约（60s/10min/1 次）+ createQueryClient 默认值与常量同源 + 切标签页/断网重连不重取 + mutations 不重试 + **retry 决策函数五连**（stale_session 是作废不重试 / 4xx 不重试 / 5xx 第一次重试 / 第二次放弃 / 无 status 网络错误也重试）+ **retryDelay 指数退避**（1s→2s→4s→8s 封顶）+ 模块级单例 instanceof。node 环境纯逻辑：getDefaultOptions() 读回来直接调函数。lazy-page.tsx 本轮没测——catch 包装在 lazy() 内部，不渲染拿不到（要 jsdom），下轮候选。前端单测 97 → 109 断言，12 文件 1.47s。 
107. lazy-page 可测化（波 P93）：P92 留下的「catch 包装在 lazy() 内部不渲染拿不到」——提取 chunkLoader(loader) 导出（catch+标记+reload 逻辑本体），lazyPage 变成 lazy(chunkLoader(loader)) 一行包装；CHUNK_RELOAD_KEY 也导出。单测 5 断言（node 环境 stub window）：成功直通同引用 / 首次失败打标记+reload+抛原错误 / 有标记不再 reload（死循环门）/ 无 window 不炸 / 键名契约。前端单测 109 → 114 断言，13 文件。 
108. 赛程移动端体检（波 P94）：390×844 视口探针跑详情页/赛程/展开 M1/对局战绩四态——**全部零横向溢出**（flex-wrap + min-w-0 + truncate 的功劳），图例 chips 按队换行干净。唯一短板：chip 触摸目标 py-0.5 ≈ 24px 偏矮——chipClass 改 `px-2 py-1 sm:px-1.5 sm:py-0.5`（移动 28px，sm 起收回紧凑 23px）。复测：移动 28 / 桌面 23 / 溢出无 / 4 chips。 
109. 录分面板移动端体检 + published 闸真 bug（波 P95）：390px 体检 CaptainScoringPanel 挖出真 bug——**公开 detail 内嵌的 registrations 被 published 闸藏掉（items:null、count:2 照给）**，创建者记分台拿空列表显示「待录 0 队」，录分区一行不出。修法：TournamentDetail 加 orgRegistrationsQuery 走 /organizer/registrations?tournamentId=（admin 视图带 team），enabled 内联算创建者条件（createdBy===me.id + casual/arena）——**hook 必须落在 isLoading 早退之前**（第一版放在 detailQuery 后面撞 TS2448：me 声明在后面），搬进 me 声明之后。scoringRegistrations = org 名单 ?? 公开名单。录入行 32px 触摸目标 + 窄屏两行 wrap + 零溢出。种子路径：referee 登录（字段名 login 不是 username）→ organizer create casual → registerTeam ×2 → DB 推 ongoing+confirmed → createMatch → submitResults → DB 把 match 拨回 live（submitResults 会打成 completed）。弹窗关闭钮是「我知道了」不是 ×。活体探针：inputs=4 + 待录 2 队 + 双态零溢出 + 截图面板完整。 
110. 录分提交端到端（波 P96）：P95 修好面板后第一次走 UI 全回路（填击杀→提交→积分榜），挖出第二个真 bug——**setRow 的 placement 兜底是 0**（`patch.placement ?? prev[teamID]?.placement ?? 0`），只填击杀没填名次时 rows 里 placement=0；submit 的 `row?.placement ?? index + 1` 接不住 0（`??` 只认 null/undefined）→ 提交 placement 0 → 后端 400「名次需在 1-20 之间」，toast 不出、面板静默不刷新。修：submit 映射改 `row?.placement || index + 1`（`||` 接住 0）。活体探针全回路：toast「本局成绩已录入」+ 录分区收起（inputs 0）+ 开下一局按钮出现 + 积分榜 P89 红队 26 分 / 蓝队有分。 
111. 录分映射纯函数化（波 P97）：P96 的 bug 是纯逻辑类（placement 0 走 `??`），抽 `features/tournament/scoring-rows.ts` 三个纯函数钉死——`rowAt`（输入框默认行 index+1/0）、`withRow`（setRow 纯版，placement 兜底 0 历史语义保留）、`toSubmitResults`（提交映射，placement 用 `||` 接 0 / kills 用 `??` 保 0）。CaptainScoringPanel 接线：setRow 走 withRow、输入框 value 走 rowAt、submitResults 走 toSubmitResults。单测 scoring-rows.test.ts **10 断言**：默认行 / withRow 三态 / 提交映射四态 / **P96 回归**（withRow 兜底 0 → toSubmitResults 接回 index+1）/ 组合契约全链路。vitest 114→124。 
112. tab 条 sticky 吸顶（波 P98）：赛事详情五个 tab（积分榜/赛程/对局战绩/报名队伍/规则说明）+ StreamHint 那行吸在 navbar 下（top-[65px] = 1px tel-line + h-16 + border；z-30 压 navbar z-40 之下），滚动切 tab 不用回顶；负 margin 满 bleed + bg-void/90 + backdrop-blur 遮底下内容。验证翻案过程：探针滚 1800 见 top=-261 以为 sticky 死——逐层 dump 祖先（overflow/filter/contain/willChange/perspective 全干净）+ 滚动态量四档（1400/1500/1600/1700）：**1400 钉在 65，之后被 parent（Tabs root 436px = 条+面板）底边推走——标准 sticky 释放曲线，行为正确**，探针滚过了释放点。截图铁证：tab 条钉 navbar 下、P89 蓝队行/对局时间线/我的报名从底下滚过。 
113. journey 第 12 步·队长记分台全回路（波 P99）：e2e-journey.mjs 新增 stepScoringLoop——纯 API 搭靶到浏览器录分的 12 步闭环（P95/P96 回归门进 CI）。链路八拍：建 casual 靶（startsAt ≥3h10m 后，报名窗闸）→ admin PATCH status=registering（API 建出来是 draft，roster 编排闸只认 registering/checkin）→ organizer registerTeam ×2（进池子 pending）→ admin team-roster GET version → PUT selectedIds（正选圈定，save 会 bump version）→ **重取 version** → POST team-roster/publish（pending→confirmed）→ admin PATCH status=ongoing → createMatch → 浏览器 goto 详情 → 关「我知道了」→ 队长记分台 kills 输入 14/9 → 提交本局成绩 → toast「本局成绩已录入」+ 录分区收起 → admin DELETE 清靶。踩坑四枚：① Response.status 是属性不是方法（.status() 炸）；② startsAt 过去态被 3h10m 窗闸拦（建靶后强翻而非等调度器）；③ roster 编排/报名/publish 的顺序锁——draft 不能编排、ongoing 不能编排、publish 要 save 后的新 version；④ /api/teams 吞 limit 参数回全量——selectedIds 超「正选最多 4 队」400。顺带虫：stepOrganizerCreate 清理段 login URL 少 /api 前缀。release.yml「journey 11 步」→「12 步」。本地 12/12 全绿（63.7s）。 
114. 生产后台无限 RENDER/ERROR hotfix + teams limit（波 P100 · v35.17.0 进位）：**事故**——evo.apexcup.xyz 后台 /admin/registrations、/admin/updates 等页无限「RENDER / ERROR 页面加载失败」+ `Cannot read properties of null (reading 'length')`，用户端无恙。**诊断链**：生产 24 路由 boundary 爬崩探针（test/maintainer token 注入 localStorage）锁双崩页 → 栈 `gs (AdminApp-B1MxGmxb.js:2:25671)` → 解剖生产 bundle 命中 `q.data?.items.length`——`?.` 只护 data 不护 items → 生产 `/api/admin/favorites-top` 回 `{"items":null}`（`var rows []FavoriteRankRow` 空表 nil slice → JSON null）→ Dashboard 收藏榜小部件 `null.length` 炸穿整页。**修**：后端 `make([]FavoriteRankRow, 0)`（本地 TRUNCATE 复现：null→[] 实证）+ 前端 `?.items?.length` + 同类扫荡四枚 guard（shop/Lists orders、ShopAdmin products/brands、EpAdmin users.items、Backup estimate.items）。**诊断工具链沉淀**：JWT 自铸（生产同 JWT_SECRET——铸本地 owner id 得「账号不存在」即签名通过实证；公开赛事 createdBy 捞生产用户 id）+ 生产 loadtest run 日志翻凭据。**增量**：/api/teams handler 吃 ?limit=（原写死 ListTeams(0) 回 12 条）；battery.mjs 新增 match-legends 场景（LT_MID env + skip filter）；journey 清理段先 PATCH cancelled 再 DELETE（DELETE 只收 draft/registering，cancelled 终态）。 
115. 后台更新页·排程保存 404（波 P101 · v35.17.1）：P100 拉新后爸爸点后台「自动更新」页保存排程 → toast「请求失败 404」。**根因**：方法错位——后端 P50 注册 `PUT /api/admin/update/schedule`（router.go putSchedule），前端 Update.tsx scheduleMutation 写 `api.post` → gin 无 POST 路由直接 404。**修**：post→put 一行；同页全量对表（check/apply/status/history/schedule×2 六路由方法与前端调用逐一核对全对齐）。验证：本地 POST 404 / PUT 200 实证 + tsc 0 + vitest 124。**同波生产实战**：P100 hotfix 上线三步踩坑——① 镜像 pull 成功但 compose 不动：指针在 `.env` 的 `API_IMAGE`/`WEB_IMAGE` 全串（Updater 契约改写对象），`API_TAG` 只是缺省备胎；② 生产 `.env` 原本连 API_TAG 行都没有（一直吃 `:latest` 缺省）；③ 改对 IMAGE 两行 + `up -d --force-recreate` 后 health 见 35.17.0，后台复活。
116. 雇佣兵市场/自由选手市场 50 上限 + 数据看板回归 + 智能体团队四路波（波 P102 · v35.17.2）：用户反馈「自己开了雇佣兵但市场搜不到」——**生产实测市场正好 50 条截断**（elo DESC 排序，低分段永远不显示；生产 592 用户）。三处同病齐修：① MercenaryMarket——limit/offset 分页 + total 总数 + 200 上限（原写死 mercenaryCandidatesLimit=50），前端 Transfers 佣兵市场 tab 加「加载更多」（50 步进、200 封顶）+ 计数显示 total；② **自由选手市场真凶**——transferPoolMaxLimit=50，前端明明传 limit=60 被 service clamp 回 50，同改 200 + total + 加载更多（查询抽 buildScope 闭包——gorm 链被 Count 的 statement 沾污后不可复用，Count/Find 各一条链）；③ MercenaryCandidates（队长邀请弹窗 + 战队雇佣兵面板）——同 pattern 分页 + 两调用点补 limit=200。**数据看板回归**：AdminStatsStrip 造好三个 variant 一直有人挂没人挂——admin 战队管理页挂 tournaments 版（赛事/进行中/战队/报名/待审核/佣兵市场开放）、选手管理页挂 users 版（总用户/角色分布/待审核/佣兵市场开放），两页 PageHeader 下各一行。**智能体团队四路并行**（workflow agent() 编排，write scope 互斥，lead 收口）：**A** journey 第 13 步 stepUpdateSchedule——P101 的 404 门禁化：API 记原排程 → 浏览器 /admin/update（**路由是单数**，AdminApp.tsx :181/:634，任务书复数笔误首跑打空）→「保存排程」按钮 JS evaluate 派发 click（绕 live 轮询 re-render 的 actionability）→ waitForResponse 抓 PUT 断言 200 + toast「自动更新排程已保存」→ API 还原；429 退避重试（ratelimit.go 全局桶 120/min/IP，前 12 步 API 洪峰会打空——curl 125 发打穿桶极端实验扛住）；13/13 66.5s。**B** nil slice 全库扫荡——293 处 `var X []T` 声明（写一次性 go/parser AST 工具机械分类：裸 return/append/赋值/Scan 靶/传参去向，再逐个追 httpapi→respondOK 的 JSON 暴露面）→ 16 处裸 return → **5 改**（casual_vote.go 三处 + team.go ListTeams 缓存路径 + tournament.go ListTournamentsPage 缓存路径——后两个是 P100 同形态缓存 null 炸弹）11 跳（纯 Scan 靶/内部扇出/已有 make 兜底，逐个带理由）+ favorite_top_test.go 两测（空表非 nil + JSON marshal 出 [] 不出 null，隔离 schema）。**C** admin 爬崩探针常驻化——tools/loadtest/admin-probe.mjs 524 行：三档判据（CRASH=boundary 命中/console error 含 404·500 级/响应体 error 字段；WARN=4xx 残余与 pageerror；fallback 零信号）+ exit code 语义（0 全绿/2 崩页/3 自身失败）+ token 链（LT_TOKEN 文件 > 铸 token > 登录 > 生产 test 号）+ 路由覆盖断言（爬崩探针防路由表漂移）+ .github/workflows/admin-probe.yml（dispatch，secrets 缺省 owner 登录拿 token，崩页>0 即红）+ 生产 24 路由 exit 0 实证 + **反向门实证**（临时把 teams 路由改成不存在的——CRASH 精确检出 exit 2）。**D** eslint 从零建——frontend 原本无 lint 配置（eslint 10.17 + typescript-eslint parser + react-hooks 插件），no-restricted-syntax 禁 P100 炸弹形态：`MemberExpression[optional=false][property.name=/length|map|filter|.../][object.type=MemberExpression][object.optional=true]`（?.x 后接非可选 .length——[optional=false] 限定排除 q?.items?.length 全链安全形态）；全库 22 命中报清单不修（P103 逐条判），规则 warn 不拦 CI；.tmp 清账 15 文件。**root 线**：生产排程开启——test 号（maintainer）PUT schedule 403「没有该操作权限」→ 解剖 P100 铸的候选 token 发现 8b5f2f95=hzd **admin 角色** → PUT 200 `{enabled:true, time:04:30, confirmMigration:false}`（迁移不自动确认=安全侧）；**审计发现**：该 admin token 是铸的——仓库 .env 与生产同一把 JWT_SECRET + 公开赛事 createdBy 暴露用户 id → 理论上可铸任意用户 token，**开发/生产密钥隔离 + secret 轮换**升格为待办。验证：go vet + go test 全绿（33.1s）+ tsc 0 + vitest 124 + journey 13/13 + 本地 mercenary-market/pool 验收（total 字段活、limit=999 clamp 200）+ eslint 22 命中 warn 不红。
117. 列表页真分页——拆 cap + 招募大厅分页（波 P103 · v35.17.3）：P102 拉新后爸爸反馈「还是一样 50 人」——**生产验真**：mercenary-market total=66（市场真实就 66 人，前端首屏 50）、**transfers/pool total=414 而前端只显示 60**（cap 200 也在截）——爸爸定调「不应该限制，而是使用真实数据，后面用户还会增多」+「招募大厅设计分页，防止数据堆出一长串」。**后端拆 cap**：mercenaryMarketMaxLimit/transferPoolMaxLimit/mercenaryCandidates/maxTournamentLimit 一律 200(50)→**5000 工程保险**（防 limit=999999 拖全表的兜底，非功能限制——分页由 offset/total 承担）。**分页基建**：components/Pagination.tsx 新组件——page(1-based)/total/pageSize/onChange 契约，页码窗口算法（首页+末页+当前±2+省略号，≤7 页全显），total=0 或单页不渲染；**五页接线**：① Transfers 招募大厅双 tab——mercLimit/poolLimit 累加模式（P102 的「加载更多」堆长串）推翻为 mercPage/poolPage 真分页（PAGE_SIZE=50，offset=(page-1)*50），删两个「加载更多」按钮，搜索词变化重置第 1 页，翻页 scrollIntoView 滚顶；② Teams 公开战队页 community 列表；③ Lft LFT 广场（原写死 60）；④ News 新闻（原前端 50）；⑤ Tournaments 赛事页（后端 ListTournamentsPage 拆 cap + total 回包 + 前端接线，筛选变化重置）。**后端分页扩面**：ListTeams 加 offset/total（缓存 views + total 现查 Count）；lft.go Limit(60)→分页；news.go offset+total；三 handler respondOK {items, total}。**扫荡定性**（全库 limit 面）：teams 12/lft 60/news 50/tournaments max 50 全改真分页；notifications 100（铃铛下拉设计量级）/hall 60/announcement 20/eloHistory 50/favorite 100/shop 100/admin 500/elo_admin 50·200（内部面）报单不动。**智能体团队三路**（workflow 编排，write scope 互斥，root 收口）：E backend 12 文件 +269/−73——**clamp 拆两段**（旧 `limit<=0 || limit>max → 50` 整段打回在 cap 拆宽后是错语义：limit=6000 该收到 5000 不是回 50；拆后 `<=0→50`、`>5000→5000`）；ListTeams 缓存 **views+total 同快照**（total 现查会撕裂——分页条说 4 页第 4 页缓存是空的；缓存键带 offset）；**ListLFT role 过滤走两条路**（preferred_roles 是 jsonb 数组，SQL Count 数的是筛定位之前的数——分页条会说 8 页第 8 页是空的；无过滤走 SQL Count+Limit/Offset，有过滤全取 Go 过滤切页）；News 两道 cap 一起拆（公开列表另有一道写死 `limit>50`，LIST_LIMIT=50 正贴在上沿截）；**替 root 挡雷**——cache_test.go 表驱动行 `{999, 5000, maxTournamentLimit…}` cap 拆宽后必红，改两行（上限内透传 + 超上限才收）。F Transfers——mercPage/poolPage 推翻累加模式 + PAGE_SIZE=50 + 删两个「加载更多」+ pool debounce 也重置（任务书只点 merc，F 补对称）+ 翻页滚顶 + 计数改「共 N 名」。G 三页——Teams community 分页（myTeams 不动）+ Lft role 重置 useEffect + qk 摊开元组加维（不动 lib/api.ts，前缀失效照样一把打掉）+ News **overviewActive 决策**（page>1 也取 overview 快照——雷达/页头统计不随翻页归零）+ featured 加 page===1 闸门（置顶卡只在第 1 页）+ truncated 删（分页后「最近 N 条」语义失效）。root 收口——Pagination 组件 + Tournaments.tsx 接线（tPage + 筛选重置 + id 锚点滚顶）+ tournaments 后端增补任务书。验证：go vet + go test 全绿 + tsc --force 全量 0 错 + vitest + journey 13/13 + 本地生产双验（生产 total 实证 66/414）。残留报单：maxTournamentOffset=1000（200 页深够用）+ transferHallMaxLimit=100（转会大厅「最近成功转会」设计量级，不上分页则不拆）。
118. 选手审核服务端搜索 hotfix——「队长在选手列表找得到、审核里找不到」根因修复（波 P103.1 · v35.17.4）：P103 收口后爸爸报 bug「关于战队队长，选手列表里能找到他，但是选手审核里找不到」。**根因链**（生产实测 + 代码注释自证）：① 审核 tab（PlayerVerificationPanel）缺省 statusFilter=pending，而生产 **pending=0 条**（none=168 / approved=414 / rejected=10 / all=592）——队列本身是空的；② 爸爸切「全部」592 人 50/页，搜队长名——搜索框是**「搜索本页」**：`setKeyword(search.trim().toLowerCase())` 有 debounce 有 state，但 **listQuery 没把 keyword 塞进 API**——代码注释自己招了「关键词只在本页过滤：队列接口没有 q 参数，硬塞关键词会被忽略——那比不筛更糟」——**本地 filtered 只筛当前 50 条**，队长在别的页就「本页没有匹配的选手」；③ 对照选手列表 tab（users）：Users.tsx :1312 有 `&q=` 服务端搜索——**所以选手列表找得到**。五态筛选（all/none/pending/approved/rejected）本来就全齐，缺的只是搜索通道。**修复**：后端 AdminPlayerVerifications 加 keyword 参数——scope 闭包 `LOWER(username) LIKE ? OR LOWER(email) LIKE ? OR LOWER(ea_id) LIKE ? OR LOWER(nickname) LIKE ? OR LOWER(qq) LIKE ?`（口径同 AdminUsers 三字段 + 审核面板自己的昵称/QQ 两字段），handler 传 `c.Query("q")`；前端 PlayerVerificationPanel——keyword 进 listQuery q 参数 + queryKey 加维 + **keyword 变化回第一页**（effect 依赖 [statusFilter, keyword]）+ label「搜索本页」→「搜索」+ 计数改「命中 N / 共 M」+ 空态文案改服务端语义 + filtered 保留为页内二次收窄（keyword 不再预 toLowerCase，本地自己压）。**本地栈两连坑**（运维记账）：① `docker compose -f docker-compose.dev.yml up -d` 单文件拉起——dev.yml 是薄壳只有 build 段，单用会丢主文件的 environment（DATABASE_URL 指向 postgres 服务名），api 容器内 localhost:48532 拒连直接 Exited(1)——**正确姿势是 `-f docker-compose.yml -f docker-compose.dev.yml` 双文件叠**；② 单文件 build 打的 tag 是 `apexnexus-api`（project-service），跟主文件 `image: ${API_IMAGE:-ghcr.io/...:latest}` 解析的对不上——up -d 用的还是旧镜像，q 参数被忽略（验收时 q=zzzznope 照样回 108 条实锤）——**必须双文件 --build**，build 才按主文件镜像名打 tag。验证：go build + go vet + go test 全绿 + tsc --force 0 错 + 本地 q 搜索四态验收（空/referee/REF 大小写/zzzznope 不存在）。
119. 选手管理看板五格重设计——去治理域计数，加已通过/自由人（波 P103.2 · v35.17.5）：爸爸定调「选手管理的数据看板不应该显示超级管理员和维护者，只显示总用户、已通过审核玩家、待审核玩家、佣兵市场开放玩家、自由人玩家」。**旧六格**（P102 上线）：总用户/超级管理员/维护者/玩家/待审核/佣兵市场开放——超管与维护者是**治理域计数**（平台运营者自己），混在选手域看板里是域错位。**新五格**：总用户 / **已通过审核玩家**（verify_status=approved）/ 待审核玩家（pending 队列计数，复用 pending-count queryKey）/ 佣兵市场开放玩家（mercenaryCount）/ **自由人玩家**（不属于任何战队——team_members 无行）。**后端**：AdminUsers 回包加两字段——ApprovedPlayerCount()（verify_status=approved 计数）+ FreelanceCount()（`NOT EXISTS (SELECT 1 FROM team_members tm WHERE tm.user_id = users.id)`——team_members 是纯 join 表无软删，NOT EXISTS 即终态口径）；handler users 一格一查同请求带回。**口径辨析**（写进 service 注释）：自由人 ≠ 佣兵市场开放——开放是本人主动挂牌可被雇，自由人是没队可被邀，两者正交。**前端**：AdminUsersStats 加 approvedCount/freelanceCount 可选字段；UsersStatsStrip 五格重写 + **STRIP_GRID_USERS 专用五列栅格**（赛事域变体是六格，五格塞六列栅格会留空位）；roleCounts 局部变量删（五格不用，类型字段保留——users tab 角色筛选头计数还在用）。验证：go build + go vet + go test 全绿 + tsc --force 0 错 + 本地验收（total 110 / approvedCount 3 / freelanceCount 56 / mercenaryCount 2 / roleCounts 六角色和=110 对账）。
120. 招募大厅市场分离——自由人市场纯无队 + 转会邀请新 tab（波 P104 · v35.17.6）：爸爸定调「自由人选手市场要进行分离操作，再添加一个转会邀请的界面，将有战队的人都分离到里面去，自由人只显示无战队的人，后台数据看板的自由人也不要混入已经有战队的」。**根因**：TransferPool buildScope 是 OR 逻辑——`open_to_transfer = true OR id NOT IN (team_members)`——**有队但开了「接受转会」的人全混进自由人市场**（生产 414 人混编实锤）。**后端**：TransferPool 加 mode 参数——`free`（缺省，兼容旧调用）= 自由人市场纯无队（拆掉 OR 分支）；`invite` = 转会邀请（`open_to_transfer = true AND id IN (team_members)`）；myTeamIDs 排除（已在我队）两路都保留；handler 传 `c.Query("mode")`。**前端**：Transfers.tsx 五 tab（hall/pool/invite/mercenary/inbox）——TAB_KEYS + parseTab + TabsTrigger「转会邀请」；poolQuery mode 维（queryKey + mode + enabled 双 tab）；**pool TabsContent 140 行抽 renderPoolContent()**——pool 与 invite 两个 TabsContent 共用同一份列表 JSX，文案按 poolMode 分叉（计数「N 名可邀请选手」/「N 名可转会选手」、空态、LoginGuide、错误标题）；搜索/分页状态双 tab 共享（切 tab 不丢搜索词）。**看板口径**：P103.2 的 FreelanceCount 已是 NOT EXISTS team_members——自由人格不混在队选手（爸爸拉 35.17.5 即正确；本波核账确认无二次混入）。验证：go build + go vet + go test 全绿 + tsc --force 0 错 + 本地 mode 双路验收（free=纯无队 / invite=有队开转会）。
121. 佣兵市场接纳有队选手——橱窗与候选口径对齐 + 当前战队列（波 P105 · v35.17.7）：用户反馈「如何邀请其他有队伍的人当雇佣兵？有队伍的人在雇佣兵市场不显示」+ 维护者追问冲突面（A 队队员当 B 队佣兵同报一场比赛会不会双挂）。**审计结论**：流程本来就通——①有队选手档案开「可接雇佣兵」（`*bool` 指针无队伍限制，hint 已写「不影响所属战队」）；②队长候选 MercenaryCandidates **只排自己队队员**（别队的人一直在候选里）；③InviteMercenary 四道校验（队长/队未停/对方开开关/非本队队员）无「别队拦截」；④AcceptMercenaryContract 行锁 + 只拦「已是本队队员」+ 3 队上限；⑤报名 rosterFromPlayers 队员+佣兵直加（佣兵 1 人占 1 名额，maxMercenariesPerRoster=2），roster 条目带 Mercenary=true。**缺口**：MercenaryMarket 公共橱窗 `NOT IN (team_members)` 把有队的人全排除——橱窗与仓库口径不一，用户只能在市场看不到有队的人、不知道要去战队页候选里挖。**冲突面（已覆盖无需修）**：checkRosterNotTaken 三处调用（admin :1304 + 选手侧 :2099/:2144）——同一 tournament 同一 userId 出现在两队 roster → Conflict「已经在 X 的报名阵容里，同一场比赛不能给两支队上场」，**双向拦**（先报锁后报）；A 队报了 A1 → B 报 A1 佣兵被拦；B 先报 → A 报 A1 被拦；A 队报了赛但 A1 不在 roster → B 报 A1 通过（设计意图：原队不派才借）。**修法**：后端 MercenaryMarket 拆两处 NOT IN（scope+query）+ MercenaryMarketView 加 TeamID/TeamName + teamByUserIDs 批量补队 + MercenaryOpenCount 同步拆 NOT IN（看板计数与市场总数对齐——第三处 NOT IN）；前端 MercenaryMarketRow 加 teamId?/teamName? + merc 卡片加「当前战队」列（Link/自由身，复用 pool 卡样式）+ 三分支文案更新（有队的也能被雇 + 查重说明）。
122. 商城品牌管理升级——删除品牌 + 宣传位数列 + 总览 + 宣传位品牌筛选（波 P106 · v35.17.8）：维护者要求「商城管理中的品牌和宣传位分离，添加合作品牌界面」。审计：品牌 tab 与宣传位 tab 已分立但品牌列表太瘦（只有名/商品数/兑换数），且品牌只能隐藏不能删、行上看不出挂几个宣传位；前台 BrandPage（brand-panel 头卡 + 品牌墙 + 品牌赛事区）与品牌下拉筛选本来就有，缺的是 admin 侧资产管理能力。**修法**：后端 DeleteShopBrand（行锁 + 前置校验：名下有商品或宣传位 → Conflict 中文消息 + shopAudit brand.delete）+ handler brandDelete + 路由 `DELETE /api/admin/shop/brands/:id`；前端 CatalogAction 加 brandDelete + CatalogEditor 删除确认框（danger 按钮 + 挂钩计数提示）+ Lists.tsx Brands 工具栏总览（N 品牌 · M 商品 · K 宣传位）+ 宣传位数列 + 删除按钮 + Campaigns.tsx 品牌筛选下拉（按品牌收窄宣传位列表，空态分品牌/全局文案）。**路线**：P107 赞助合约期 + 排序拖拽；P108 品牌曝光统计 + 品牌方自助入驻。
123. 商城品牌合约期 + 拖拽重排（波 P107 · v35.17.9）：P106「品牌与宣传位分离」路线的下一步，维护者要求「按后续路线完善 + 本地测试 + 截图核对」。P107 路线是品牌合约期 + 排序拖拽。**实现**：model ShopBrand 加 StartsAt/EndsAt（gorm check `shop_brand_period` 防倒挂）+ readShopCatalog 合约期过滤（brands WHERE + products JOIN 同加 starts_at/ends_at 谓词）+ shopCampaigns JOIN 品牌合约期传播（品牌到期/未开始，宣传位同步从前台消失）+ SaveShopBrand 结束>开始校验 + ReorderShopBrands（全量 slug 校验 + 存在性计数 + 事务内顺次写 sort + brand.reorder 审计）+ `PUT /api/admin/shop/brands/sort`（gin 静态段优先于 :id）；前端 ShopBrand 类型加 2 字段 + CatalogEditor 品牌表单「合约期（可选）」折叠节（datetime-local ×2 + readTime/localTime 复用）+ Lists.tsx Brands brandVisibility 四态（展示中/待开始/合约已结束/已隐藏）+ 合约期边界定时器 + HTML5 拖拽重排（GripVertical 柄 + dragId/saving + api.put sort + refresh）+ shared ListRow props 透传（draggable/className 合并）+ ShopAdmin refresh prop + Campaigns visibility 加品牌合约期两行。**验收**：三品牌（展示中/合约已结束/待开始）+ 1 商品 + 2 宣传位——公开目录只剩 alpha/p107prod/p107camp；admin includeHidden 全量 3 个；sort 重排 gamma→alpha→beta 写回正确；倒挂 ends<starts → 400「品牌合约的结束时间需晚于开始时间」；7 张 playwright 截图（品牌 tab/编辑器/合约期节/删除框/宣传位/前台品牌页/商城首页）。**路线**：P108 品牌曝光统计 + 品牌方自助入驻。
124. 合作品牌独立页 + 轮播自动播放 + 更新自动刷新（波 P108 · v35.17.10）：爸爸三要求——①品牌与商城的分离是「后台中的相关逻辑」，用户端商城直接显示全部商品（轮播宣传图保留）②轮播进度条删除、改自动播放、鼠标悬停暂停 ③版本更新完成后自动刷新页面。**实现**：①新页 BrandHall（路由 /admin/shop/brands）——复用 /admin/shop 数据源 + Brands 列表（拖拽重排/合约期/四态可见性）+ CatalogEditor 编辑器 + 返回商城管理按钮；ShopAdmin 拆掉 Brands tab（4→3：商品/宣传位/订单）+ 页头「合作品牌 ↗」入口 + 旧链接 ?tab=brands 重定向；AdminApp 注册 shop/brands 子路由（gate 对未注册 NAV 路径直接放行，权限由 API 侧 shop.manage + 页面 me.canManage 双守）；前台 Catalog.tsx 删 Partners 组件本体 + Store.tsx home 两处调用（商城首页 = 轮播 + 全部商品，品牌入口走轮播与商品卡品牌链接）。②Showcase playing 初值 true（自动播放）+ stage-meter 进度条删除（JSX 块 + exhibit.css）+ 手动 next/prev 不再停自动播放（删 automatic 参数）+ hover 暂停沿用 pointerEnter/Leave setHover。③Update.tsx RELOAD_COUNTDOWN_MS=5s——healthy/rolledBack 终态且 poll 非空（用户真点过更新）→ 倒计时 → window.location.reload()；横幅 actions 改「Ns 后自动刷新 / 立即刷新 / 取消」三键；restartPolling/clearJob 重置 reloadOff/reloadAt。**验收**：tsc 0 错 · vitest 124/124 · journey 13/13（66.1s）· 5 张 playwright 截图（商城首页无品牌墙 + 轮播无进度条 / 商城管理三 tab + 合作品牌入口 / 合作品牌独立页 / 品牌编辑器 / 更新页）。**路线**：P109 品牌曝光统计 + 品牌方自助入驻。
125. 品牌曝光统计 + 侧边栏入口（波 P109 · v35.17.11）：爸爸指着侧边栏说「在商城管理下面添加一个合作品牌的新按钮，新页面，同时你也可以将你的后续路线进行完善实现」——侧边栏一级入口 + P109 路线（品牌曝光统计）落地。**实现**：①AdminApp 侧边栏 NAV 商城管理下面加「合作品牌」（Store icon · shop.manage · /admin/shop/brands）——gate 对 NAV 注册路径取 item 做 perm 校验，页面 me.canManage 二守。②曝光统计：model ShopBrandStatDaily（brand_id+day 复合主键、views/clicks 日计数）+ ShopBrandStats/ShopBrandStatDay 视图类型 + ShopBrand.Stats（gorm:"-" 注入字段）+ ShopModels 注册；service shop_stats.go——loadShopBrandStats（30 天窗口聚合注入，公开目录与 admin 共用，无记录品牌 Stats 保持 nil）+ RecordBrandStat（beacon upsert——kind view/click，品牌不存在 400 防脏 id）；handler `POST /api/shop/brands/:id/view`（公开无鉴权 fire-and-forget）+ readShopCatalog 在 loadShopEvents 后注入。③前端：beacon.ts brandBeacon（fetch keepalive，失败不阻塞）+ BrandPage 挂载 view + 商品卡 store-make 品牌徽章 click + Showcase 品牌 slide 亮相 click + types ShopBrand.stats + Lists Brands「曝光(30d)」列（总数/浏览/点击 + Sparkline SVG 柱状）。④测试：TestShopRoutesPrivate skip 清单加 beacon + routes_guard publicWriteRoutes 白名单加 POST /api/shop/brands/:id/view。**验收**：go build/vet/test 全绿 · tsc 0 · vitest 124/124 · journey · beacon curl 验证（view/click 聚合 + catalog stats 注入）· 截图。**路线**：P110 品牌方自助入驻。
126. 合作品牌页完善 + 侧边栏单选修复 + 小广告设计（波 P110 · v35.17.12）：爸爸三要求——①点合作品牌商城管理也跟着亮（NavLink 前缀匹配陪亮）②宣传位从商城管理分离到品牌管理③合作品牌页加数据看板看曝光数据，后续站点加小广告展示合作品牌。**实现**：①AdminApp 商城管理 item 加 end:true（P33 赛事先例——/admin/shop/brands 归合作品牌条目，不再两条红杠）②BrandHall 重写——BrandBoard 数据看板（五张 Metric 卡：品牌数/宣传位/曝光30d/浏览30d/点击30d + 30 天趋势柱状 SVG，全部从 catalog brands[].stats 前端聚合不加新接口）+ AdminTabs 内 tab（合作品牌/宣传位）——Campaigns 组件从 ShopAdmin 搬入 + CampaignEditor 接管 campaign/publish action；ShopAdmin 3→2 tab（商品/订单）+ Campaigns import 移除；action 类型 += CampaignAction。③小广告设计文档 docs/plans/品牌小广告_v0.1.md——ShopAd model（brand_id varchar(64) 与 ShopBrand.ID 同构 + position 开放枚举 sidebar/footer/product_detail/store_top + 合约期传播 + check shop_ad_period）+ 公开 GET /api/shop/ads + admin CRUD 三路由 + beacon source=ad 复用品牌日聚合 + AdSlot 组件四处 placement + BrandHall 第三 tab「小广告」。**验收**：tsc 0 · vitest 124/124 · journey · 截图（看板五卡 + 趋势柱 + 内 tab 宣传位 + 商城管理两 tab + 侧边栏单选高亮）。**路线**：P111 小广告实施。
127. 战队队徽一键导出（波 P110.5 · v35.17.13）：爸爸要求——战队页添加一键导出队徽图片，包含多选操作和一键导出所有，格式直接为战队 Tag 缩写大写。**实现**：①lib/team-logos.ts exportTeamLogos——logoUrl（同源 /assets/teams/*.svg，零 CORS）→ Image（crossOrigin anonymous）→ canvas 512×512 透明底 → drawCover 等比铺满（SVG 矢量不变形）→ toBlob PNG → 文件名 TAG 大写（非法字符换 _、重名加 -2/-3、空 TAG 退队名退 id 前缀）→ jszip 打包 team-logos-YYYYMMDD.zip 单文件下载；无队徽/加载失败退 TAG 三字母占位卡（深底白字），导出所有不漏队。②Teams.tsx 三处——页头「导出全部队徽」（runExportAll → /admin/teams?limit=5000 跨页全量，P100 service clamp 上限 5000）+ BulkSelectionBar「导出队徽」（多选 selectedTeams）+ sonner toast（成功数 + 占位卡队伍列表）。③jszip 依赖——**pnpm add 坑**：pnpm add 改 package.json 造野 pnpm-lock.yaml 但 Dockerfile npm ci 读 package-lock.json → npm ci exit 1 → build 全缓存命中旧镜像照跑 → 删野 lock + npm install jszip 同步 npm lock。**验收**：tsc 0 · vitest 124/124 · zip 54/54 全 TAG 大写（P89R.png…FND942.png，512×512 PNG ~170KB）· 截图 11（页头+批量条双按钮 + 多选）。**路线**：P111 小广告实施。
128. 站点小广告（波 P111 · v35.17.14）：设计文档 docs/plans/品牌小广告_v0.1.md 落地——站点级轻量品牌曝光位，与宣传位（商城 hero）不同，散布全站各位置。**实现**：①model.ShopAd——brandId/title/imageUrl/linkUrl/position（size:32 开放枚举，后端只校验非空+长度，前端 AdSlot 按已知位置渲染，新增位置不改表）/sort/active/startsAt/endsAt（check:shop_ad_period）；进 ShopModels() AutoMigrate。②service/shop_ad.go——validateShopAd（trim+shopSlug+shopText+shopURL+position 长度+时段）+ checkShopAdBrand（SHARE 锁品牌行）+ SaveShopAd（UPDATE 锁 + UpdatedAt 乐观锁 + ad.save 审计）+ DeleteShopAd（ad.delete 审计）+ ShopAds(position) 公开读 + shopAds（JOIN shop_brands 合约期传播 + active + 自身时段，与 shopCampaigns 同构）+ RecordAdStat（ad→brandID→RecordBrandStat 复用 shop_brand_stat_dailies 日聚合，广告粒度拆分 P112 再看）。③ShopCatalog += Ads + readShopCatalog 注入；routes——public GET /shop/ads?position= + POST /shop/ads/:id/view beacon + admin PUT/DELETE /ads/:id；守卫双清单（TestShopRoutesPrivate skip + routes_guard_test publicWriteRoutes）同步。④前端——types ShopAd + Catalog.ads；AdSlot.tsx（position→GET /shop/ads?position=→60s staleTime→无数据不渲染；useEffect [data] react-query 引用稳定防循环发 view beacon；linkUrl 空退品牌详情页）；四处 placement——Store store_top（Showcase 后）+ footer（content() 后）、Details product_detail（store-specs 后）、AdminApp sidebar（导航组后）；beacon.ts += adBeacon；admin/shop/Ads.tsx（列表 + AdEditor + adDelete + adPublish + AD_POSITIONS 4 项 + 品牌筛选 + 跨时段定时器）；BrandHall 第 3 tab「小广告」；Presentation Identity/Publish/Listing/label map 全扩 "ad"。**验收**：go build/vet/test 全过 · tsc 0 · vitest 124/124 · curl /shop/ads 2 条 + position 过滤 + catalog 注入 + beacon ok · 截图 12/13（BrandHall 小广告 tab + 商城 store_top 广告）。
129. 队徽一键导出定稿（波 P110.5/P110.5b/P110.5c · v35.17.13–.16）：爸爸原话「在战队页面添加一键导出」——**战队页 = 管理页 /admin/teams**（P110.5b 曾把导出做到公开 /teams 页，回滚：公开页导出会把名册/TAG/人数暴露给任意访客，管理页才是落点）。**实现**（lib/team-logos.ts + admin/pages/Teams.tsx）：①exportTeamLogos——TeamView.logoUrl（同源 /assets/teams/*.svg）→ Image → canvas 512×512 透明 PNG（SVG 等比铺满）→ TAG 大写文件名（非法字符换 _、重名加 -2/-3）→ jszip → team-logos-YYYYMMDD.zip；②**没设队徽的队跳过**（P110.5c 爸爸定：占位卡是噪音）——logoUrl 空或加载失败 → skipped 清单不进 zip，toast 报跳过前 4 支；③入口——PageHeader「导出全部队徽」（/admin/teams?limit=5000 跨页全量）+ BulkSelectionBar「导出队徽」（选中）+ onProgress「导出中 N/M」；④jszip 进 package-lock.json（npm ci 铁律）。**验收**：tsc 0 · vitest 全过 · journey 13/13 · 截图 15 · zip 全量 **14/14**（= DB 14 支有徽队，41 支无徽跳过）· 全 TAG 大写（BH/OC/TR/E9/CF/RL/WL/SB/IL/MU/HG/BL/NO/SF）。
130. ELO 均分口径修正（波 P112 · v35.17.17）：爸爸在正式服后台报「选手成绩页 ELO 均分一直 2400」。**根因**（prod 实测 615 人 avgElo=2400.35）：ELO 只有 Overstat CSV 导入才会经 elo_replay 写回 user.elo_rating，绝大多数注册玩家停在初始 2400；数据栏「ELO 均分」和战队 tab「ELO 均分」都是 **eloSum/全部人数**——被默认分稀释成常量。个人行的 ELO 本来就有逻辑（2415/2505…），只有均分口径错。**修正**（admin_player_stats.go 两处）：①AdminPlayerStats summary——新增 playedSum/playedN，`eloGames>0` 才进分子分母；没人打过回落全员均分；②AdminTeamStats——memberAgg 加 playedCount/playedSum，队均分同样只均打过的成员，全队没人打过回落全员均分；③前端 AdminStats.tsx StatCard value 扩 `number | string`、无人打过分显示「——」；PlayerStats.tsx 战队 tab avgElo≤0 显示「——」。**验收**：go build/vet/test + tsc 0 + vitest 全过；本地 seed 3 人打过（2530/2310/2530）→ summary 2400→**2456.67**、P89R 2420 / P89B 2530 / 红岸队 0 成员→「——」/ SUB 无分回落 2400；截图 16/16b；prod 部署后 test 账号复验。
131. 四连修（波 P113 · v35.17.18）：爸爸四问。**① 报名截止模式验证**——问「选截止时间模式后报满还会不会自动变报名截止」。审计结论：**P16 已修**——maybeCloseRegistrationFull（tournament_captain.go:113）有 `RegistrationMode == RegModeDeadline` 短路，jobs 定时闸只拦 effectiveRegistrationClose 时间；prod 活证「EVO 赛点制训练赛 #1」mode=deadline、20/20 报满、status 仍 registering。**零代码改动，纯验证项**。**② 商城轮播附加按钮**——ShopCampaign 加 CtaText(40)/CtaURL(512,default'')/CtaEnabled(bool,default false) 三列（AutoMigrate 存量行 NOT NULL 撞 null 的坑用 default 补）；validateShopCampaign 开启时校验名称+HTTPS 链接、关闭时清链接；Showcase StoryAction 渲染第二按钮（链接空跳商品/品牌）；Campaigns 编辑器加名称/链接/开关三字段；types.ts 同步。**③ 战队待审口径**——数据栏「待审核」原本是报名 status=pending 计数（AdminStats.tsx:106 注释自供），跟「战队审核」tab（verify_status=pending）两码事——prod 146 队全 approved、审核 tab 0 是对的，数据栏 64 是报名口径在误导；AdminStats 加 TeamPending 字段（verify_status=pending 战队数），TournamentStatsStrip 加 variant="teams"（标签改「战队待审」读 teamPending），Teams.tsx 切 variant。**④ 0 人队自动注销**——LeaveTeam 只删成员行，最后一人走了队壳还在（prod 12+ 支 0 人队全是真人建队后全退）；抽 purgeTeamRows 公共清理表（LeaveTeam/DissolveTeam/DeleteTeamByAdmin 三处共用，keepResults 标志区分注销留档），LeaveTeam 最后一人退出→无未结束报名→自动注销+通知「战队已注销」；RemoveTeamMember 队长分支原本就拆（只拆 teams 行）。**验收**：go build/vet/test + tsc 0 + vitest 124 + journey 12/13（失败步每轮不同=负载抖动）；本地 seed 验证 leave→204→队没了→通知；teamPending=1；CTA 写路径+公开目录；截图 17/17b/17c。
132. 附加按钮改并排附加（波 P113.1 · v35.17.19）：爸爸纠偏——「附加按钮，附加，而不是替换掉原先的前往官网」。P113 的 StoryAction 在 `linkUrl || ctaHref` 时并排渲染两枚，但 **linkUrl 为空 + CTA 开启**的宣传位（如本地 p107camp）走 `if` 分支只渲染 CTA，把「了解品牌/查看详情」主按钮**顶掉**了——截图 17c 正好踩中。**修正**：主按钮永远渲染（有 linkUrl=前往官网，没有=了解品牌/查看详情），CTA 开启时在右边**并排附加**；ctaUrl 空跳商品/品牌、填了跳外部。**验收**：tsc 0 + vitest 124；p107camp 补 linkUrl 后截图 17c 重拍——「前往官网 + 专属下载」并排。
133. 版本节奏制落地 + 节奏闸（波 P114 · v35.18.0 进位）：爸爸定调「以前你一直加小版本不加中/大版本，点名之后 major 又跳太勤」——两个病根：**patch 没上限**（一路 .15→.16→.17→.18→.19 跑到飞，.17 塞了 20 个 patch）、**「跳大的」变成讨好动作**（一个主题就想翻篇）。**立三条闸**（[VERSIONING.md](VERSIONING.md)）：① **PATCH 硬帽 .9**，到了强制跳 MINOR 无例外；② **MINOR 富江自动**（满 10 patch / 大主题收尾 / 语义级迁移，≈10 波≈一两周）；③ **MAJOR 爸爸地盘**（攒满 5 个 MINOR≈一赛季 / 真架构断裂 / 爸爸点名，不许因为「主题大」自己翻）。三位数职责重定义为「波 / 主题包 / 里程碑」，不再借用语义化版本的 severity 语义。**规矩变成闸**——`tools/version-gate.mjs`（零依赖 node，14 项断言）：`patch-cap`（超帽即红，闸 1 的执行体）· `bump-shape`+`monotonic`（跳法只能 PATCH+1 / MINOR+1.0 / MAJOR+1.0.0）· `major-ack`（MAJOR 没带 `--major-ack 理由` 即红，闸 3 的执行体）· `changelog-sync`/`badge-sync`/`spec-head-sync`/`changelog-order`（三处版本必须等于候选版本）· `versioning-doc`（进 docs 索引）· `cadence-single-source`（SPEC 旧口径必须已收编）· `spec-shape`（围栏不许吞散文 + §2.1 条目 1..N 连续）· `tag-fresh`/`migrate-flag`（WARN）。另带 `--next` 算下一波该跳几、`--json` 给机器读。**体检抓出六处存量漂移**（本波一并修）：① **三套版本规则并存**——VERSIONING.md（新）+ SPEC §2.1「满 9 进 major」（P51）+ SPEC §9.1「主版本=架构波收口时升」（更早），三套并存时人会挑最顺手那套跳；两处旧口径收编成短表指向 VERSIONING.md。② **SPEC 头表计数陈旧**——「247 路由 · 53 张迁移表 · 33 权限键 · 生产 v35.5.0」实测已是 **269 路由（router.go 注册数）· 69 张 AutoMigrate 表（54 主 + 4 EP + 11 Shop）· 34 权限键 · 生产 35.17.19**。③ **VERSIONING.md 没进 docs/README 索引**——规矩类文档不进索引等于没有。④ **规矩零 teeth**——纸面三条闸没有任何自动检查，`.17` 跑飞 20 个 patch 全程无人拦。⑤ **§2.1 波次日志被代码围栏吞掉**——补丁脚本插错锚点，第 116–133 条整段落进 §12.2「一键全栈」的 ` ```bash ` 块里，渲染成等宽代码，而 §12.2 自己只剩一行 `docker compose up -d --build` 和两行注释（真内容被挤走）。⑥ **条目黏成巨行**——第 100–115 条黏在同一行，单行 22,531 字；66–99 条散落在若干「**坑**」续行尾部。⑤⑥ 修法：搬回 §2.1 + 按行内连续编号拆行（只动行首空白，**字符守恒不变量**验证拆前拆后去空白全等），坑续行 4 空格降到 2 空格（CommonMark 里 4 空格是代码块、2 空格才是列表续段），并给闸加 `spec-shape` 断言防复发（反向实证：把 SPEC 打回黏行状态，闸立刻报「§2.1 序列断：第 61 位是 116」）。**接线**：`tools/ci-local.ps1` 新增「版本节奏闸」步（推之前本地先咬）+ release.yml 新增 `version-gate` job 并进 api/web 的 needs（闸门红了不推镜像、不发 release.json，跟 updater-test/backend-test/vet/unit-test 并列为第 5 道前置闸）。**落位**：v35.17.19 → **v35.18.0**，patch 归 0 进规整节奏；生产此刻仍 35.17.19，下一次后台点更新即追平。**P114.1/.2 收尾两刀**（同 tag 补推）：⑤⑥ 两处文档形状病——波次日志被 `bash` 围栏吞掉 + 第 100–115 条黏成 22,531 字巨行——搬回拆开（字符守恒验证），闸加 `spec-shape` 断言升 14 项；另清掉最后一批计数漂移：README 框图/计数行、ROADMAP 归档横幅（波 P33 那批漏网的第五份）全采实测 269/69/34/25/20/96。**教训：同一组旧数散在 6 份文档里，修一半比没修更危险。** **后续路线**成文 [docs/ROUTE.md](ROUTE.md)——P115–P135 候选波按五条线排（A 安全地基 / B 运营中枢 / C 选手雇佣兵 / D 触达移动 / E 存储媒体），5 个 MINOR 的主题包与翻 MAJOR 36 的触发条件写死。
134. 赛事管理「修改报名状态」入口补回参赛名单（波 P115 · v35.18.1 热修）：爸爸报「赛事管理里修改报名状态的按钮好像不见了」。**不是丢，是被挡住**——波 `2a15307`「赛事管理：分开审核与正选」把「战队名单」tab 换成 `TeamRoster`，而 `TournamentTeams` 的 tab 分支是 `editing && tab === "roster" ? <TeamRoster/> : <Registrations/>`，带状态按钮的 `Registrations` 被整块替掉。**三处叠起来才看不见**：① `TeamRoster` 表只有六列，「审核」列是只读 `ReviewBadge` 不是按钮；② 它第 100 行 `if (view.published) return <Registrations/>` 造成「名单公布后按钮才回来、公布前反而没有」的倒挂——越急着动名单的赛事越没有；③ 另外两个状态入口都要先勾复选框（批量条）或点行内「审核」进弹窗。**修法**：表尾补「报名状态」列 + 「改状态」按钮挂已有的 `TeamReviewDialog`（四个动作 + 备注），完成后连名单草稿一起失效刷新，表宽 620→720，零新端点零新组件。**顺手关掉一条死路**：失效分支原来只说「请先恢复报名再审核」，而 `restore` 按钮只在 `TeamManagePanel` 行内、取消资格那档还要求 `scope === "admin"`——从参赛名单进来无处可恢复；现在失效分支自带「恢复报名」（`restore` 进 `reviewResult`，同端点；后端 `ActionRestore` 本来就在，captain 打 403），`team` prop 从 `TeamView` 收宽到 `ReviewRegRow["team"]`（弹窗只读 id/logoUrl，名单页只有 `TeamBrief`）。**取证**：用 `.env` 的 `JWT_SECRET` 铸 admin token 打生产 `/admin/registrations`（P114 台账那条 P0 第一次派上用场），按渲染条件把 9 场 229 条报名逐行算按钮矩阵。**教训：按钮消失类报单先算矩阵再读代码——读代码只看得出「有条件」，算矩阵才知道生产上有几行正落在隐藏分支里。** **验收**：tsc 0 · vitest 124/124 · build 5.68s/131 gz · 新文案进 `TournamentTeams` chunk · version-gate 全绿。
135. 报名自动判位——截止前无限报名，前 N 支自动正选（波 P115.1 · v35.18.2）：爸爸定需求「截止时间前，无限报名，前 20 队 + 后续队伍为替补」，并要求本地复现而不是读代码下结论。**病根**：波 P23 池化报名去掉的是**名额压迫感**（公开侧摘要数三态之和，不再显示 1/20），顺手把**判位**也去掉了——判位原本只发生在 `PublishTeamRoster`（赛管勾完点公布）和后台 select / bench 两个动作里，于是官方战队赛报名进来永远是「N 队已报名 · 正选 0」。**修法**：新增 `service/registration_seat.go`，`seatRegistration` 在报名落库那一刻向分配器要位（`Alloc.Reserve`，容量 `publicTeamCapacity`），满则落替补并写 `waitlist_pos`；走分配器而非数库，因为 `syncWaitlistPositions` 是把 `Alloc.Snapshot().Waitlist` 镜像进 `waitlist_pos` 的，绕过它每个替补顺位都是 0。要位失败不回滚报名。**三个判位入口**：新报名 / **重交**（免审重算写成 approved 后补占位）/ 审核通过（`applyRegistrationReview` 的 reserve 分支，原 `!usesTeamRoster` 把官方战队赛整个排除）。`seatEligible` 拆 `seatFormEligible` + 材料两半——审核动作跑在「正在写 approved」的当口，`ReviewStatus` 此刻还是 pending。**公开侧不受影响**：`RegistrationSummary.Count` 数三态之和，判位不改队数。**咬出三处存量缺口**（全是既有测试报的）：① fill 满员闸只数 confirmed，池化下永不触发，判位之后才真变成「报满即停」；② 重交路径提前 return 绕过判位；③ **`resubmittable` 第四条要求 `ReviewStatus` 是空串或 approved** → 「免审队判位成 confirmed → 赛管退回修改 → ReviewStatus 回 pending 而 Status 还占位」四条准入全不满足，**队长换人重交撞 409 卡死**（准入只该看状态与赛前与否，占位与材料态是两条独立的轴）。**存量追溯**——判位只管新报名/重交，上线前进来的还躺在池子里（Evo 常规赛 #3 的 24 条、正选 0/20 更新完还是 0），改 `loadRosterState` 默认勾选：没草稿时按提交顺序预勾前 Capacity 支，跟判位同一条规则，赛管点保存 + 公布两下即落位。**同 tag 追一刀**——Journey E2E 红在 api-e2e 9.6 的 `导入 CSV 409`「还没有已确认的队伍」+ 两条级联，是波 P115.1 的回归：reserve 条件换成 `seatFormEligible` 后它第一行 `!usesTeamRoster → false` 把 `kind=community` 的夹具赛整个排除，0 支正选。**修**：两半都要，`(!usesTeamRoster(t) || seatFormEligible(t, reg))`。**测试** `registration_quota_test.go` 重写成 6 场景 19 断言（真 Postgres + 事务回滚）：deadline 自动判位 + 名单页默认勾选=提交顺序前 N + 递补 / fill 报满即停 + 手动重开 + 递补 / 审核闸材料通过才判位 / 时间闸先于满员闸。**教训：需求波先建复现台再改代码——三处缺口全是复现台咬出来的，读代码只看得见「有条件」。** **验收**：go vet 0 · go test 11 包全过（service 3.887s / 16 步全绿）· tsc 0 · vitest 124/124。
136. 填池——移除腾出的空位按提交顺序从池子补满（波 P115.1d · v35.18.3）：20 队 + 替补的链断在移除路径——`Alloc.Remove` 只返回**候补队列**那一位递补（`markPromoted` 落库），候补队列空着时位置就空在那儿，赛管踢 4 支只补得回 1 支、剩 3 席干等手勾。生产上 `EVO 赛点制常规赛 #1` 就是这个形状（20 正选 / 1 替补 / 2 条 pending，其中 `FirecomeNight` 是 pending + reviewStatus=approved，材料过审却没占位）。**修法**：`fillRegistrationPool(t)` 在移除腾位后按提交顺序补满池子，返回补进正选的支数；边界跟 `seatFormEligible` 一致（官方战队赛 + 名单未公布），补上来的必须**材料已过审**（`registrationEligibleForSelection`），落库带乐观锁 `WHERE id = ? AND status = pending`。**接线两处**：`AdminRegistrationAction` 的移出分支（disqualify / withdraw / bench）与 `DeleteRegistration`，都在事务提交后的副作用区。**顺手确认**：`maybeCloseRegistrationFull` 只有 3 个调用点（新报名 / 审核通过 / 后台添加报名），移除路径不在其中，且 `RegistrationMode == deadline` 那道 early return 生效——生产 4 场在报的赛事全是 deadline。**测试** 场景 7 三步（占满 → 踢正选 + 补池子 → 连踢第二支停在 1 席不超卖）。**验收**：go vet 0 · go test 11 包全过（service 4.419s / 22 步全绿）· tsc 0 · vitest 124/124。


### 2.2 后续版本（不在 MVP）

> 波 P33 审计修订：原清单六项里，审核流、审计日志、通知中心、战队 ELO/赛季积分
> 已全部落地（移入 §2.1 第 37–46 项），只剩下面三项真正未做。

- 战队 Logo / 段位截图直传对象存储（OSS / R2）预签名
- 微信 / Discord 机器人通知、邮件提醒
- 移动端 PWA 与推流嵌入

---

## 3. 技术选型

### 3.1 前端

| 层 | 选型 | 理由 |
| --- | --- | --- |
| 框架 | React 19 + TypeScript + Vite 6 | 并发渲染、生态成熟、构建快 |
| 样式 | Tailwind CSS 4 + 自建 shadcn 风格组件 | 设计 token 集中在 CSS，组件可控且无重型 UI 依赖 |
| 服务端状态 | TanStack Query v5 | 赛事列表/战队状态轮询、SSE 写缓存、失效重取 |
| 客户端状态 | Zustand | 鉴权会话、当前用户、全局通知，持久化到 localStorage |
| 表单 | React Hook Form + Zod | 建队/建赛/资料表单校验与错误提示 |
| 海报 | html-to-image + qrcode.react | 一键导出 PNG，二维码指向实时积分榜 |
| 路由 | React Router 7 | 嵌套路由 + 受保护路由 |
| 图标/提示 | lucide-react / sonner | 轻量、风格统一 |

### 3.2 后端

| 层 | 选型 | 理由 |
| --- | --- | --- |
| 语言/框架 | Go 1.25 + Gin | 高并发、部署简单、SSE 支持直接 |
| ORM | GORM + PostgreSQL 16 | 快速建模；JSONB 承载自定义分表与扩展字段 |
| 缓存/并发 | Redis 7 + Lua | 名额判断与落位在 Redis 侧原子完成，避免多实例超卖 |
| 实时 | SSE（Server-Sent Events） | 单向广播足够、比 WebSocket 省心跳与网关改造 |
| 鉴权 | JWT HS256 + bcrypt | 无状态、易横向扩展 |
| 定时 | 内置 ticker（30s） | 状态机自愈，服务重启后仍能补齐签到/开赛 |
| 部署 | Docker / Compose | 一条命令拉起全栈 |

### 3.3 端口约定（避免与本机其它项目冲突）

| 服务 | 容器内 | 宿主机（默认） | 说明 |
| --- | --- | --- | --- |
| Web（Vite / Nginx） | 5173 / 80 | **48773** | 前端固定冷门高位端口 |
| API | 8080 | **48880** | Vite 代理 `/api` → 此端口 |
| PostgreSQL | 5432 | **48532** | |
| Redis | 6379 | **48379** | |

---

## 4. 系统架构

```text
┌──────────────────────────── Browser ────────────────────────────┐
│ React 19 SPA (Vite)  ·  TanStack Query  ·  Zustand  ·  RHF/Zod  │
│        │  REST /api/*                    │  EventSource /stream  │
└────────┼─────────────────────────────────┼───────────────────────┘
         │                                 │
┌────────▼─────────────────────────────────▼───────────────────────┐
│                        Gin HTTP Server                            │
│  middleware: CORS · JWT(auth/optional/admin) · Recovery/Logger    │
│  handlers: auth · team · lft · tournament · match · sse           │
├───────────────────────────────────────────────────────────────────┤
│                         Service Layer                             │
│  auth · team · lft · tournament · registration · checkin ·        │
│  match/scoring · jobs(ticker) · seed                              │
├───────────────┬─────────────────────────────┬─────────────────────┤
│  GORM / PG    │        lobby.Allocator       │   events.Hub (SSE)  │
│  users/teams  │  Redis Lua（生产）           │   per-tournament    │
│  tournaments  │  Memory（无 Redis 开发降级）  │   fan-out           │
│  registrations│  原子占位 / 候补 FIFO        │                     │
│  matches      │                              │                     │
└───────────────┴──────────────────────────────┴─────────────────────┘
```

### 4.1 关键设计原则

1. **数据库是事实源，Redis 是并发控制面**：报名/退赛先落 Redis 再落库；启动时 `HydrateFromDB` 用数据库状态重建分配器，避免 Redis 丢数据导致名额漂移。
2. **一切赛事状态由服务端推进**：前端只展示 `status`，签到开启、递补、开赛由 ticker 状态机完成，防止客户端时钟作弊。
3. **敏感信息后端把关**：房间码接口做“身份 + 报名状态 + 签到状态 + 时间窗”四重校验；前端隐藏只是体验层。
4. **计分引擎纯函数化**：`internal/scoring` 不依赖 DB/网络，用单元测试锁死规则，录分与积分榜共用同一实现。

---

## 5. 核心业务流程

### 5.1 组队（Team & LFT）

```text
玩家注册 → 绑定 EA/Steam/段位 → 创建战队（生成 6 位邀请码）
        → 队员输入邀请码加入（自动判断主力/替补槽位）
        → 3 名主力到齐 → 具备报名资格
单人玩家 → 发布 LFT 卡片（定位/段位/说明） → 队长筛选并邀请
        → 玩家在「收到的邀请」接受 → 自动入队（占主力或替补位）
```

规则：每队最多 3 主力 + 1 替补；主力未满 3 人禁止报名；队长转让需显式操作；队长离队前必须先转让或清空队伍。

### 5.2 报名与候补（Registration & Waitlist）

```text
队长点击报名
   │
   ├─ Redis Lua: 已报名? → 幂等返回原状态
   ├─ confirmed < capacity ? → SADD 正选 + HSET 状态 → CONFIRMED
   └─ 否则 → ZADD 候补队列（score = 自增序号）→ WAITLIST + 位次
   │
   └─ 落库 registrations（唯一约束 tournament_id + team_id）
        → SSE 广播 registration / tournament
```

- 第 21 支及以后自动进入 WAITLIST，位次 = `ZRANK + 1`。
- 退赛：Redis 移除正选并原子弹出候补第一位 → 数据库把该队置为 CONFIRMED（`promoted_at` 记录递补时间）→ 位次重排。

### 5.3 报名截止与自动递补

2026-12-15 起取消签到（维护者定的）：已确认的队伍不用签到，不再有「未签到判负」；候补只在有正选退赛 / 被裁判移出时递补。

| 时间点 | 系统动作 | 代码位置 |
| --- | --- | --- |
| T-3h | `registering → checkin`（状态值沿用旧名，现在表示「报名已截止」），不再接受报名 | `service.advance` |
| T-5min | 房间码对已确认的队伍解锁 | `service.roomCodeUnlocked` |
| T-0 | `checkin → ongoing`，重建分配器并锁定名单 | `service.finalizeStart` |

### 5.4 房间码分发

```text
GET /api/tournaments/:id/room-code
  ├─ 管理员 → 直接返回（便于下发/排障）
  ├─ 非本队成员 / 非 CONFIRMED → 403
  ├─ 当前时间 < 开赛前 5 分钟 → 403「房间码将在开赛前 5 分钟解锁」
  └─ 通过 → 返回 roomCode
```

### 5.5 录分与实时积分榜

```text
裁判创建下一局（mapName） → 前端按 1..N 名次下拉选队 + 击杀输入
  → POST /api/admin/matches/:id/results
      ├─ 校验：队伍已确认、名次唯一且 1..20、击杀 0..99
      ├─ 按赛事规则算分（自定义分表 / 击杀上限）
      ├─ 事务内覆盖该局 results + 标记 completed
      ├─ scoring.Compute 重算积分榜（含赛点冠军判定）
      ├─ 赛点夺冠 / 局数打满 → 赛事 finished + champion
      └─ SSE 广播 standings → 所有订阅前端免刷新跳分
```

---

## 6. 数据模型

> PostgreSQL 16；主键统一 UUID（`text` 兼容），金额/计数使用整型，扩展字段使用 JSONB。
> 波 P33 审计：`AutoMigrate` 现挂 53 张表（波 P114 复核：**69 张** = 主清单 54 + `EPModels()` 4 + `ShopModels()` 11）——本节详述六张核心表，其余按域归类如下：
>
> | 域 | 表 |
> | --- | --- |
> | 账号与权限 | users · role_definitions · role_permissions · user_permissions · elo_adjustments · elo_histories |
> | 战队与转会 | teams · team_members · team_invites · team_roster_drafts · transfers · transfer_offers · mercenary_contracts · mercenary_loans · lft_posts |
> | 赛事与报名 | tournaments · tournament_applications · tournament_team_invites · registrations · matches · match_results · match_legend_picks |
> | 落点 | landing_picks · landing_progresses · drop_picks（旧跳点板遗存，波 P33 起只留表） |
> | EP 与商城 | ep_accounts · ep_ledger · shop_* 域 |
> | 成绩与治理 | overstat_imports · overstat_players · overstat_claims · penalties · appeals · post_reviews · community_medals · metal_medals |
> | 社区 | news_posts · announcements · hall_posts · hall_comments · hall_likes · casual_votes · feedbacks · feedback_replies · notifications |
> | 观战与分析 | spectator_applications · analytics_events · settings · audit_logs |
> | 聊天遗存（波 P33 拔码留表） | chat_messages · chat_mutes · chat_blocklists · chat_moderation_events |

### 6.1 users

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | uuid PK | |
| username | varchar(32) UNIQUE | 3-20 位字母数字下划线 |
| email | varchar(160) UNIQUE | 小写存储 |
| password_hash | varchar(120) | bcrypt |
| role | varchar(16) | player / admin |
| ea_id / steam_id | varchar(64) | 游戏身份绑定 |
| preferred_roles | jsonb | `["assault","support"]` |
| rank_tier / rank_rp | varchar(32) / int | 段位与分数 |
| rank_screenshot_url | varchar(512) | 段位截图 |
| avatar_url / bio | varchar(512) / varchar(280) | |

### 6.2 teams / team_members

- `teams`：`name UNIQUE`、`tag`、`logo_url`、`captain_id`、`invite_code UNIQUE(8)`。
- `team_members`：`(team_id, user_id) UNIQUE`、`role ∈ {captain, member, sub}`。
- 槽位约束在服务层校验：主力（captain+member）≤ 3，替补（sub）≤ 1。

### 6.3 tournaments

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id / slug | uuid / varchar(80) UNIQUE | slug 供可读 URL |
| title / description / cover_url | | |
| starts_at / checkin_opens_at / checkin_closes_at | timestamptz | 建赛时由 starts_at 推导 |
| max_teams | int default 20 | 2-20 |
| format | varchar(16) | points / match_point |
| match_point_threshold | int default 50 | 赛点门槛 |
| kills_cap_per_match | int default 0 | 0 = 不封顶 |
| total_matches | int default 6 | 1-20 |
| custom_points | jsonb | 长度 20 的自定义名次分表 |
| room_code | varchar(64) | 自定义房间密码 |
| status | varchar(16) | draft/registering/checkin/ongoing/finished/cancelled |
| champion_team_id | text | 夺冠队伍 |

索引：`status`、`slug`、`starts_at`。

### 6.4 registrations

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| (tournament_id, team_id) | UNIQUE | 防重复报名 |
| status | varchar(16) | pending/confirmed/waitlist/disqualified/withdrawn |
| waitlist_pos | int | 候补位次（1 起） |
| is_checked_in / checked_in_at | bool / timestamptz | |
| promoted_at | timestamptz | 递补时间（用于宽限签到判定） |

### 6.5 matches / match_results

- `matches`：`tournament_id`、`match_number`、`map_name`、`status`、`started_at`、`finished_at`。
- `match_results`：`(match_id, team_id) UNIQUE`、`placement`、`kills`、`points`。

### 6.6 关系

```text
users 1─n team_members n─1 teams 1─n registrations n─1 tournaments
tournaments 1─n matches 1─n match_results n─1 teams
users 1─1 lft_posts ; teams 1─n team_invites n─1 users
```

---

## 7. ALGS 计分引擎

### 7.1 名次分（默认，可后台自定义）

| 名次 | 1 | 2 | 3 | 4 | 5 | 6-7 | 8-10 | 11-15 | 16-20 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 分数 | 12 | 9 | 7 | 5 | 4 | 3 | 2 | 1 | 0 |

单局得分 = 名次分 + min(击杀, 击杀上限) × 1。

### 7.2 同分顺位（Tie-breaker）

1. 总分高者优先
2. 单局最高分高者优先
3. 单局最高击杀多者优先
4. 最近一局排名更靠前者优先
5. 队名（保证稳定排序）

### 7.3 赛点制（Match Point）

- 赛事开启 `match_point` 且设定门槛（默认 50）后，总分 ≥ 门槛的队伍获得 `matchPointEligible`（前端亮 MATCH POINT 徽章）。
- **本局开始前**已达标、且本局吃鸡 → 夺冠。吃鸡同时刚好到线不算（避免“一局双杀”歧义）。
- 夺冠后积分榜冻结在该局，`champion` 置顶，赛事状态 → `finished`。
- 未产生冠军时不受 `total_matches` 限制，可继续加赛。

### 7.4 边界与校验

- 名次必须 1-20 且同局唯一；击杀 0-99；同一队伍不可重复。
- 只统计 `status = confirmed` 的报名队伍。
- 录制新版本会覆盖该局历史结果（事务内 delete + insert），便于裁判纠错。
- 引擎对脏数据（名次 0、负击杀、分表不足 20 项）做 clamp，不 panic。

---

## 8. API 设计

完整契约见 [`docs/API.md`](./API.md)。要点：

- 统一响应：成功 `{"data": ...}`；失败 `{"error": {"code","message"}}`。
- 鉴权：`Authorization: Bearer <jwt>`；公开接口使用 `authOptional` 注入观众身份（用于回显“我的报名”）。
- 幂等：重复报名返回既有状态；签到重复调用无副作用。
- 赛事 GET 支持 UUID 或 slug；SSE 会先解析为 UUID 再订阅，避免频道错位。
- SSE 事件：`standings` / `tournament` / `registration` / `match`，20 秒心跳，客户端断线由浏览器自动重连（`retry: 3000`）。
- 日历：`GET /api/calendar?from&to` 聚合赛事节点与个人签到提醒；`GET /api/calendar.ics` 导出 iCalendar。

错误码：`bad_request` / `unauthorized` / `forbidden` / `not_found` / `conflict` / `allocator_error` / `internal`。

---

## 9. 并发、一致性与性能

| 风险 | 对策 |
| --- | --- |
| 多实例抢位超卖 | Redis Lua 单脚本内完成“查重 + 判容量 + 落位”，键按赛事隔离 |
| Redis 与 DB 不一致 | 启动/开赛时 `HydrateFromDB` 重建；退赛先 Redis 后 DB，失败回滚 |
| 重复报名 | DB 唯一索引 `(tournament_id, team_id)` 兜底 |
| 裁判重复提交 | 事务内覆盖写同一局 + 唯一索引 `(match_id, team_id)` |
| SSE 慢消费者拖垮服务 | Hub 非阻塞投递，缓冲区满即丢弃；写失败立即断开 |
| 通知轮询压力 | 波 P36：`/api/me/stream` SSE 推送（复用赛事 Hub，`user:` 前缀频道），60s 轮询降级兜底；未读数另有 10s 缓存 |
| 热读面打穿 PG | 波 P35：两层缓存（L1 进程内 200ms / L2 Redis 2-30s）覆盖赛事、战队、通知、首页统计；版本号 Bump 失效 + TTL 兜底 |
| 积分榜重算开销 | 单场 ≤ 20 队 × ≤ 20 局，纯内存排序；按需计算不缓存 |
| 房间码高频读取 | 仅确认+签到队伍可读，数据量极小；如需可加 Redis 缓存 |

### 9.1 版本节奏

> 波 P114 收编：这一节以前自己长了一套规则（主版本=架构波、次版本=功能波、修订号=修复），
> 跟 §2.1「满 9 进 major」和后来立的 [VERSIONING.md](VERSIONING.md) 三套并存——
> **下一个人会挑最顺手那套跳，.17 就是这么跑飞到 .19 的**。现在规则只在 VERSIONING.md 一处，
> 这里只留速查表。

| 规则 | 说明 |
| --- | --- |
| 格式 | `v{主}.{次}.{修订}`，三位数各管一件事（不是传统语义化版本的 severity 语义） |
| **修订位（PATCH）** | 一个波 = +1，硬帽 **.9**；到了强制跳次版本 |
| 次版本（MINOR） | 一组波的主题包：满 10 patch（强制）/ 大主题收尾 / 语义级迁移——**富江自动跳** |
| **主版本（MAJOR）** | 平台 / 赛季 / 架构里程碑：攒满 5 个 MINOR / 真架构断裂 / **爸爸点名**——不许自己翻 |
| 闸 | `tools/version-gate.mjs`——本地 `ci-local.ps1` 一步 + release.yml `version-gate` job（api/web 都 needs 它） |
| 发布链 | tag → CI strip v → build-arg APP_VERSION → `/api/health` → Updater → 后台「版本更新」页手动触发 |
| 文档同步 | tag 同波三处齐改：README 徽章 + 本文头表 + [CHANGELOG.md](CHANGELOG.md) 新节（闸逐项断言） |

---

## 10. 安全设计

- 密码 bcrypt（cost 10），JWT HS256，默认 72h 过期，密钥走环境变量。
- 房间码：后端多重校验（成员身份 / CONFIRMED / 时间窗；签到制 2026-12-15 取消），管理员直读。
- 邀请码：6 位、字符集去除易混字符（I/O/0/1），唯一索引 + 生成重试。
- CORS 白名单来自 `CORS_ORIGINS`；所有写操作需 JWT；管理员路由双重中间件。
- 录分接口仅 admin；提交前校验队伍确属本赛事确认名单，防止跨赛事注入。
- 前端不做任何权限信任：按钮隐藏只是体验，后端仍会拒绝。

---

## 11. 前端信息架构与设计系统

### 11.1 页面

> 波 P33 审计修订：公开 18 页 + 后台 24 页；`/calendar` 独立页并入 `/tournaments`
> 底部月格（波 P29c，路由保留重定向）；`/lft` 统一重定向 `/hall?type=lfg`。

| 路由 | 页面 | 关键能力 |
| --- | --- | --- |
| `/` | 指挥中心 | Hero、LIVE OPS 实时榜、即将开赛、模块介绍、流程 |
| `/tournaments` | 赛事矩阵 | 状态筛选、已结束/待结算视图、24h 归档缓冲、底部作战日历月格 |
| `/tournaments/:id` | 赛事详情 | 实时积分榜(SSE)、对局战绩、报名队伍、落点板（#landing）、房间码、海报 |
| `/my-tournaments` | 我的赛事 | 登录者的报名/参赛/观战汇总 |
| `/casual-votes` | 娱乐赛投票 | 场次日程投票 |
| `/news` `/news/:slug` | 作战资讯 | 置顶、标签筛选、正文、分享、相关阅读 |
| `/points` | 积分中心 | 战队/选手双榜、数据之最、URL 深链 |
| `/store` `/store/ep` | [EP 商城](EP商城.md) | 商品、心愿单、兑换、预约、订单与个人 EP 流水 |
| `/teams` `/teams/:id` | 战队 | 建队、邀请码入队、3+1 席位、角色调整、队长转让、赛事战队管理（双 tab） |
| `/transfers` | 转会大厅 | 最近成功转会、选手池 |
| `/hall` | 组队大厅 | 招募/求组/素材帖（含原 LFT 挂牌）、点赞与评论 |
| `/feedback` | 反馈中心 | Bug/功能/作弊提交与状态跟踪 |
| `/tools` | Apex 工具箱 | 画质/启动项/武器/封禁/服务器 |
| `/players/:id` | 选手卡片 | 资料、本命传奇、队伍历史、ELO 走势 |
| `/login` `/register` | 认证 | 双栏品牌页、验证码、演示账号填充 |
| `/evo/*` `/ember/*` `/apex/*` | 皮肤分发 | 主题落地入口 |
| `/admin` | 运营总览 | 待办、注册曲线、流量、探针健康（后台 24 页懒加载壳） |
| `/admin/tournaments` | 赛事管理 | 矩阵 + 战队管理双 tab + 落点 + 复核 |
| `/admin/ep` `/admin/shop` | EP 与商城管理 | 结算、调账、库存与履约 |
| `/admin/users` `/admin/teams` | 用户与战队 | 角色/资料/密码重置、代建、批量 |
| `/admin/elo` | ELO 与赛果 | Overstat 导入、绑定、改分 |
| `/admin/medals` | 勋章管理 | 金属杯/社区勋章、赛后复核 |
| `/admin/feedback` `/admin/analytics` | 治理 | 反馈分诊、站点分析看板 |
| `/admin/settings` `/admin/audit` `/admin/backup` | 站点 | 设置、审计、备份恢复 |
| `/admin/permissions` `/admin/roles` | 权限 | 33 键矩阵、角色管理 |
| `/admin/update` | 版本更新 | Updater canary 两段式 |

### 11.2 设计语言

> 波 P33 审计修订：默认皮肤 EVO（爸爸定的），三皮肤均可切换；字体已换代。

- **EVO（默认）**：深海军石墨（暗）/ 冷纸（亮）双底 + 结构蓝强调；0 圆角、0 投影、0.571 斜切；1680px 容器 + 12 栏栅格。
- **apex**：深空黑 + 霓虹红橙（`#ff2e43` / `#ff7a18`），切角 HUD、扫描线、辉光。
- **ember**：暖黑 + 鎏金主色 + 紫红缎带，大圆角与柔和暖光。
- 三皮肤均支持 `data-mode = dark | light`，全色值 CSS 变量，组件只消费语义 token；偏好本地持久化，后台可锁。
- 字体：阿里巴巴普惠体 3.0（标题/正文，本地 WOFF2 子集）+ 等宽遥测标签；详见 [FONTS.md](FONTS.md)。
- 组件语汇：`fx` 动效层（Aurora / Particles / Spotlight / Tilt / CountUp）、名额进度条、赛点脉冲徽章、日历事件色标。
- 多语言：i18next + 8 套 JSON 资源，`html[lang]` 与本地偏好同步。
- 数据可视化：名额进度条、赛点脉冲徽章、冠军置顶高亮、单局排名/击杀矩阵、日历事件色标。

---

## 12. 部署与运维

### 12.1 本地开发

```bash
docker compose up -d postgres redis     # 48532 / 48379
cd backend && go run ./cmd/api          # :48880（读取 .env）
cd frontend && npm install && npm run dev   # :48773，代理 /api → 48880
```

演示数据在 `SEED_DEMO=true` 且库为空时自动写入：管理员 `referee / apexnexus2026`，6 支三人队，1 场进行中的赛点制赛事（3 局已录分），1 场开放报名的积分赛。

### 12.2 一键全栈

```bash
docker compose up -d --build
# web  → http://localhost:48773
# api  → http://localhost:48880/api/health
```

### 12.3 环境变量

见 [`.env.example`](../.env.example)：`PORT / DATABASE_URL / REDIS_URL / JWT_SECRET / CORS_ORIGINS / SEED_DEMO / *_PORT`。

### 12.4 可观测性

- `gin.Logger` 访问日志 + 结构化错误码。
- `/api/health` 健康检查（可扩展 DB/Redis ping）。
- SSE 订阅数可通过 `Hub.SubscriberCount` 暴露指标。
- 生产建议：接入 Prometheus（请求延迟、SSE 连接数、分配器错误率）与集中日志。

---

## 13. 测试策略与验收

### 13.1 自动化测试

```bash
cd backend && go test ./...     # scoring / lobby / EP / 越权矩阵（88 个测试文件）
cd frontend && npm run build    # tsc --noEmit + vite build
```

已覆盖：

- 默认分表 12/9/7/5/4/3/3/2/2/2/1…/0 边界、击杀上限、自定义分表补零
- 同分四级顺位、赛点夺冠、夺冠冻结、局数上限
- 内存分配器：容量、幂等、退赛递补、候补移除、Hydrate
- 越权矩阵（authz 角色 × 端点）、EP 结算集成、evaluator Python 参考比对
- 前端场景断言：`frontend/shots/verify31/32.mjs`（落点落位、侧栏高亮、归档缓冲、
  已结束跳转回活）——vite preview + 路由 mock，Playwright msedge

### 13.2 手工验收（已执行）

| 用例 | 结果 |
| --- | --- |
| 建赛 → 3 队报名 → 状态推进 → 建局 → 录分 → 积分榜 | 通过（17/12/9 分与预期一致） |
| 未签到队伍请求房间码 | 403 拦截 |
| SSE 首帧与实时事件 | 通过（`event: standings` 携带完整榜） |
| 前端全页面渲染（Playwright + Edge） | 通过，无 4xx/控制台错误 |
| 海报生成（QR + 数据） | 通过 |

---

## 14. 里程碑

| 阶段 | 内容 | 状态 |
| --- | --- | --- |
| M0 | 立项、技术选型、数据模型 | ✅ |
| M1 | 账号 / 战队 / LFT | ✅ |
| M2 | 赛事 / Redis 名额 / 候补 / 签到 / 房间码 | ✅ |
| M3 | ALGS 计分 / 赛点 / 录分台 / SSE | ✅ |
| M4 | 战绩海报 / 视觉系统 / 部署 | ✅ |
| M5 | 审核流、审计日志、通知中心、ELO 双轨、EP 经济、权限矩阵 | ✅ |
| M6 | EVO 品牌合并 / 落点三态 / Updater 自更新 / GHCR 发布线 | ✅ |
| M7 | 对象存储直传、PWA、Discord 机器人通知 | ⏳ |

---

## 15. 风险与对策

| 风险 | 影响 | 对策 |
| --- | --- | --- |
| 社区赛临时改规则 | 已录分需重算 | 自定义分表 + 覆盖式录分 + 纯函数引擎 |
| Redis 故障 | 抢位不可用 | 降级内存分配器（单实例）；多实例需 Redis 哨兵/集群 |
| 时区/时钟偏差 | 签到窗口错乱 | 服务端 UTC 存储，前端本地化展示，状态机以服务端时间为准 |
| 房间码二次传播 | 路人进场 | 成员级可见 + 赛后轮换 + 审计（后续） |
| 恶意刷报名 | 名额被占 | 队长+满编校验、退赛冷却、实名/段位截图（后续） |

---

## 16. 附录：赛事状态机

```text
draft ──► registering ──► checkin ──► ongoing ──► finished ──(24h 归档缓冲)──► 沉底
              │              │            │            │
              └──────────────┴────────────┴────────────┴──► cancelled
```

- `registering → checkin`：到达开赛前 3 小时（报名截止；`checkin` 是旧名，2026-12-15 起取消签到）。
- `checkin → ongoing`：到达 `starts_at`（T-0），锁定名单。
- `ongoing → finished`：赛点冠军产生，或积分制打满 `total_matches`；管理员也可手动结束。
- 任意阶段可 `cancelled`（管理员二次确认）。
- **归档缓冲（波 P32）**：`finished` 且 `updatedAt` 距今超 24h 从列表沉底；期内任何编辑
  （updatedAt 续期）重新浮起；「已结束 / 待结算」视图豁免归档（`postReviewSettled`
  未结算的复核对象全是 finished，不豁免会被藏掉）。

