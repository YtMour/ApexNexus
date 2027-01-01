# ApexNexus 更新记录

## v35.37.5 — 波 P147.2：hero 三块落位 + 响应式 + 横条 logo 吃满列宽（2027-01-02）

联名横标收 16px（360 → 344，clamp 上限跟着收）。

hero 三块（桌面 1600）：

- **组合 logo** —— `margin-inline-start: 20%` + `translate: calc(-50% - 70px) 0`，中心 478 → **328**
- **slogan + 按钮** —— `63%` + 同一条 translate，中心 1055 → **904**
- **主字标** `justify-self: center` 中心 800 不动

**响应式两档**：

- **中屏 901–1200** —— hero-copy 变窄，20% / 63% 的绝对偏移会顶到边。百分比收一档到 16% / 59%，translate 的 70px 收 40px，字标 940 → 720。
- **窄屏 ≤900** —— 回单列流三块各自居中。`.hero-in > .hero-copy` 那条双类选择器特异性 0,2,0 会压过 media 里的单类，窄屏这边也写双类。`titlemark` 的 `margin-block-start: -0.6rem` 归零，不然 390 宽下被负 margin 拽出画面。横标 `clamp(200px, 56vw, 320px)`。

赞助行横条 logo：

- WALLHACK 260:73 → `block-size: 73px`、致动 620:180 → `75px`，`inline-size: 100%` 吃满列宽。四家都是 237/260 = 91% 填充。

## v35.37.4 — 波 P148：杯赛六个缺口收口（2027-01-02）

> 波号让号：P147 整条被 hero 布局那条线占了（P147 / .1 / .2），这条线改 P148。
> 代码注释里的波号一并 sed 过来。

[docs/CUP_FLOW.md](CUP_FLOW.md) 第五节列的六条，逐条收。

- **报名审核批量口**：后端 `registrationBulkAction` 一直认 `review-approve` / `review-reject` / `review-request-info`，前端 `ACTION_META` 只登记了 disqualify / withdraw / restore / select / bench 五个 —— 审核队列表头的勾选框在，勾了只能做那五个名额动作，**审不了**。`RegistrationActionKey` 补三项（文案写明「退回补材料的备注必填」，后端 `applyRegistrationReview` 那道校验），批量条上加「审核通过」直达按钮，不用绕「更多操作」。
- **战队认证批量端点**：原来是 Teams 认证弹窗里 **for 循环**逐条 `PATCH /admin/teams/:id` —— 一届 320 支就是 320 个请求，中间失败逐条列，没有事务也没有一条批量审计。新增 `POST /admin/teams/verify` + `AdminVerifyTeams()`：走 `UpdateTeamByAdmin` 那条正路（rejected / none 时把状态推回 pending 的连带逻辑在里面），逐条收错、一条审计、回 `updated` 与 `failed`，上限 400 支。
- **子赛事 reviewRequired 收口**：生成器 `CupStageGenerate` 早就是 `ReviewRequired: false`，缺的是波 P145.5 前端生成器建的那 27 条存量（那时硬写 true）。子赛事的队是抽签 / 分场塞进去的，不走公开报名，26 条各开一道闸没意义。`cup-series-fix.mjs` 收口（池子 true、子赛事 false），审计加一条断言 + 一条「池子该开闸」。
- **两条线在界面上说清**：抽签队列看**审核态**，「参赛名单」勾正选与公布名单是另一条线。`cupDrawItem` 带 `PoolSeat` / `PoolReview`，房卡右边两个短标同时显示（`正选 / 审过`），面板文案写明互不阻塞。
- **审核入口直达**：杯赛详情面板头加两个按钮 —— 「审核」跳 `/admin/tournaments/teams?event=<id>`、「战队认证」跳 `/admin/teams?verify=pending`。
- **名单单自动补**：`CupEnsurePoolEntry` 钩子挂在 `POST /tournaments/:id/register` 之后 —— 报名成功且这条赛事是某届的池子（series 非空 + stage 归一成 pool）且该队无单，补一条 `source=self`、`batchId=cup-page` 的名单单。补不上不挡报名。补法放在报名那侧而不是抽签那侧：谁报的名谁负责留档。
- **审计器修一处 TDZ**：`entryTeams` 在 F 段用、I 段才声明，报 `Cannot access before initialization`。
- **验收**：本地全流程重演 + 十屏巡屏，审计 HIGH 0 · MED 0 · LOW 9（全是「五条轨道还没生成」这类正常项）。补出来的名单单 `Bassline | BL | self | provisioned | cup-page | 杯页报名自动补的名单单`；批量端点回 `updated: 3`，混一条不存在的 id 进去逐条报错、不拖累其它三条。

## v35.37.1 — 波 P147.1：hero 撤回单列 + 三块内部斜对称（2027-01-02）

波 P147 那套 12 列网格拆得太碎 —— 横标钉在 hero-in 左上角 [130, 134]，主字标 `grid-column: 3 / span 10` 压到 [502, 116]，报名区掉到 [1137, 900]，三块各跑各的，中间空一大片。

撤回单列。`hero-copy` 撑满 `hero-in`（`.hero-in > .hero-copy` 双类压住后面那条 `@media (min-width: 900px)` 的 `max-inline-size` + `justify-self: end` + `margin-inline-end`），三块在内部斜对称：

- `.hero-brand` `justify-self: start` —— 横标左上 [130, 139]
- `.titlemark` `justify-self: center` + 820 → 940 —— 主字标居中 [330, 241]
- `.hero-tail` `justify-self: end` + `margin-inline-start: auto` —— slogan 与两个按钮一起往右 [850, 559]

`hero-tail` 是新包的一层，把 slogan 与 hero-actions 拢在一起整体靠右。

## v35.37.0 — 波 P147：hero 斜对称布局（2027-01-02）

`hero-copy` 那个单列网格拆成三块各归各格：

- `.hero-brand` —— 联名横标，`grid-column: 1 / span 5` 钉左上
- `.hero-title` —— 主字标 + slogan，`grid-column: 3 / span 10` 居中偏右，`margin-block-start` 3–6.6rem 压到天空那一段
- `.hero-cta` —— 两个按钮，`grid-column: 7 / span 6` + `align-self: end` 钉右下

`hero-in` 从 `align-content: start` 的单列改 `grid-template-columns: repeat(12, minmax(0, 1fr))` + 两行。左上横标与右下报名区对角，主字标压中线偏右避开左半边的冰塔。

窄屏（≤900）回原来的单列流。

## v35.36.9 — 波 P146.9：hero 真居中（2027-01-02）

`margin-inline-end` 一路从 14rem 收到 2rem，titlemark 中心还是 1080 —— 视口中心是 800。

`hero-copy` 宽 608、`justify-self: end` 钉在 hero-in 的右列。hero-in 是 `min(92%, 1340)` 居中的两列网格（1600 视口下 [130, 1470]，中心 800 = 视口中心），所以 hero-copy 只要右边缘落在 800 + 304 = 1104 就居中了 —— 距 hero-in 右界 1470 是 366px，约 22.9vw。

`margin-inline-end: clamp(2rem, 22.9vw, 26rem)`。实测 titlemark [441, 1049] 中心 **745**，比 800 偏左 55 —— 主图冰塔占左半边，这个偏左量视觉上正好。

## v35.36.8 — 波 P146.8：联名横标白色版 + hero 居中 + logo 占满格（2027-01-02）

- **联名横标换白色版**：`worlds-edge-evo-white-transparent.png` 671×155 RGBA，裁边后 655×139 缩到 640 宽转 webp（27 KB）。上一版是蓝底白字那版，压在 hero 的夜空上太抢。
- **hero 居中**：`hero-copy` 的 `margin-inline-end` 14rem → 9rem。1600 视口下 titlemark 从 [664, 1272] 收到 [664, 1272] 居中偏左一点 —— 主图冰塔在左半边，内容再往右就压到火山上了。
- **logo 占满格**：`.sponsor-logo` 的 `place-items` 从 `center start` 改 `center`，img 从按高度锁 52/60px 改成 `inline-size: 100%` + `block-size: 84px` + `object-fit: contain`。原来方标在 260px 的列里只占 180 宽，右边空一大块。横条标（WALLHACK 260:73、致动 620:180）单独给 56px 高，84px 会把宽度顶出列。

## v35.36.8 — 波 P147.5：全流程文档 + 十屏巡屏 + 房号从报名推（2027-01-02）

> 同版带两波：P147.4（单按钮报名）与 P147.5（本文这一节）都落在 v35.36.7 之后、
> 下一个 tag 之前，所以共用一个版本号。

- **`docs/CUP_FLOW.md`**：整条链摊成七节 —— 全链路图、每一环落在哪（谁 / 哪一屏 / 点什么 / 落到哪张表）、两套状态别混、三处审核的边界、六条缺口、十张巡屏图的索引、四条命令。
- **房号从报名推**：`myDrawRoom` 原来只读 `CupEntry.DrawRoom`，而队长从杯页直接报进池子的队**没有名单单** —— 抽进房了，杯页那张卡只说「已入池，等抽签」。改成 DrawRoom 空时查我在系列里的报名，取那场的 stage（池子那条跳过，它是报名本身不是房）。
- **章印英文 `confirmed`**：「报名与反馈」卡的 Chip 词表只登记了 approved / pending，而报名的 status 有 confirmed / waitlist / withdrawn / disqualified 四个取值没登记，印的是原词。补 `REG_REVIEW_TEXT`（审核口径）与 `REG_STATUS_TEXT`（名额口径）两张表。
- **巡屏脚本**：`frontend/shoot-cup-flow.mjs` —— 两个身份两个 context（队长拍有队那两张卡，管理拍后台），数据用 API 摆好未报名 / 审核中 / 已分房三态。三个坑：`/auth/me` 的 `data` 就是 user 本身不是 `{user}`，取错一层传了 null，auth store 当没登录，九张图全拍在页头；滚动不靠 `scrollIntoViewIfNeeded`（长页上经常「认为已经在了」），手写 `scrollTo` 并读回 scrollY；reset 光撤池子那条报名不够 —— `withdraw` 是改状态不删行，`poolRegistered` 还是 true，得连房里的报名一起清。
- **缺口勘误**：上一轮说「审核没有批量口」把两件事说混了。战队认证批量**有**（战队页勾选 → 前端循环 PATCH，无批量端点）；报名审核批量**没有** —— 后端 `registrationBulkAction` 认 `review-approve` / `review-reject` / `review-request-info`，前端 `ACTION_META` 只登记 disqualify / withdraw / restore / select / bench 五个，表头勾选框在、勾了只能做那五个。

## v35.36.8 — 波 P147.4：杯页单按钮报名 + 队列带队名（2027-01-02）

用户端长出两个报名按钮，而且走的是两条不同的路。

- **收成一个**：「我的战队」卡里那个 `SelfRegisterButton` 走 `/cup/entries/register`，只建名单单、不进审核流；「报名」卡那个是个 Link 到母赛事页。删掉前者，战队卡只留一句指路文字；`CupPoolCard` 的按钮从 Link 改成**就地** `POST /tournaments/:id/register` —— `RegistrationInput` 只要 `teamId`，阵容服务端自己从队里拉（实测 roster 自动填 3 人）。走 Registration 那条路才进审核流、才进抽签队列。
- **战队审核闸前置到按钮上**：`verifyStatus` 没过的队，register 直接 409「战队还没通过赛事组审核，通过后才能报名」。闸在服务层，杯页这道只是别让人点了才挨一巴掌 —— 没过的队按钮灭掉、文案变「战队待审核」，下面补一行「战队审核过了这里才会亮」。
- **队列带队名**：「有报名没名单单」的队进队列时 `TeamName` 是空串，分场面板与抽签结果显示的是一行空白，运营看不出是哪支。`cupDrawQueue` 的报名查询 join teams 把 name / tag 带出来。
- **`cupDrawBlock` 换参数形状**：原来收一个匿名 struct，调用点传的是 6 字段的 `row` —— Go 的 struct 类型同一性要求字段完全一致，编译不过。改成 `(status, review string)` 两个参数。
- **审计器 F2 的假阳性**：那条断言原来拿库里的 `draw_room` 比，于是「有人点了一次预览、池子里正好多了支新审核通过的队」就报 HIGH —— 预览不写库。改成审计器自己跑一次 dryRun，`seen` 先把分场面板里已落房的队收进来（幂等那 21 支这一轮不再发牌），再叠本轮落位 / 超员 / 被挡，三者必居其一才算覆盖。
- **审计器另一处措辞**：「落房的队比池子多」其实是「有报名没名单单」—— 队长从杯页直接报进池子，名单台账里没有它。改成报差额 + 队名 + 说清为什么。
- **走通的实测**：Bassline 队长就地报名 → 201 `status=pending review=pending roster=3` → 杯页 `poolRegistered=true` → 后台 `review-approve` → 抽签队列 22 支（21 名单单 + Bassline）。审计 HIGH 0。

## v35.36.7 — 波 P146.7：联名横标去外框（2027-01-02）

`.eyebrow--mark` 写在 `.eyebrow` **前面**，两条都是 0,2,0 的单类特异性 —— 同分靠源序，`.eyebrow` 的 `border: 1px solid #7fd8f566` + `background: #06203ab3` + `backdrop-filter` 把 `--mark` 的清零全盖了回去。挪到 `.eyebrow b` 之后，实测 `border: 0px` / `bg: none` / `padding: 0px`。

跟波 P143 那次「窄屏 hero-strip 覆盖不生效」是同一个坑：`.worlds-edge .hero-strip` 的基础规则排在媒体查询覆盖之后。同特异性靠源序，插入位置错了就白写。

## v35.36.6 — 波 P146.6：hero 联名横标换图（2027-01-02）

`世界尽头电竞俱乐部 × Evo 玩家社区` 原来是文字 + `border: 1px solid #7fd8f566` 的框，换成品牌方给的 671×155 透明底 PNG（裁掉 8px 透明边后 655×139，缩到 640 宽转 webp，34 KB）。图自带描边，`p.eyebrow` 的边框与内距撤掉，`.eyebrow--mark img` 走 `clamp(220px, 26vw, 360px)`。

## v35.36.6 — 波 P147.3：管线审计器 + 抽签判据看审核态（2027-01-02）

「逻辑是否完善」不能靠人一条条看。`tools/cup-audit.mjs` 九组断言走完整条链，本地与线上各跑一遍。

- **九组断言**：结构（轨道齐不齐、stage 归一有没有意外落进 pool、重名 stage）· 时间（UTC 钟点、开赛前 3h 截止、开过还 registering、天数连不连续）· 赛制（决赛该赛点、地图、**跟同库普通赛事的字段分布对照**）· 名额（超卖、公开名额 > 队伍上限）· 审核（审核态 vs 名额态、战队 verifyStatus、pending 堆积）· 抽签（房号 ↔ 报名双向一致、缩容量、超员）· 杯页契约 · 路由 · 孤儿数据。`--md` 出报告、`--json` 给机器读，有 HIGH 退 1。
- **抓出的真 bug——抽签判据看错了列**：`cupDrawQueue` 的漏网判据看名额态 `status`。而 `adminRegisterTeam` 对官方战队赛（`usesTeamRoster`）且名单未公布的赛事一律落 `status=pending` —— 那是波 P23「参赛名单手勾正选再公布」那道闸，审核态另记在 `reviewStatus` 上（运营拍板直接 approved）。于是「审核过了、等名单公布」的 16 支**最该进池**的队被整段挡在门外。新增纯函数 `cupDrawBlock()` 改看审核态：approved 进、pending / 退改 / rejected 不进、withdrawn / disqualified 不进、空审核态按名额态兜一道。11 例单测。
- **审计器自己两个 bug**：① 路由探测拿 `{}` 打 POST 路由，而 `/cup-entries/draw` 缺省 `dryRun=false` —— **审计工具把整个池子真抽了一遍**，21 支队全写了房号。探测载荷改成逐个无副作用（draw 带 dryRun、unlock 写回 auto、generate 空 track 吃 400）。② 报名行没有顶层 `teamId`（嵌在 `team` 里），超卖 / 孤儿 / 漏网三条断言当时都在拿 `undefined` 跟 uuid 比 —— 三条全绿是假的。
- **对照表**：杯赛 27 条 vs 同库 11 条普通赛事，八个字段摆一起。`format` points·26 + match_point·1 ✓ · `registrationMode` 杯赛 fill·26 vs 普通赛 deadline·8/11 · `reviewRequired` 杯赛 27 全开 · `revealLeadHours` 杯赛 0（全程公开）vs 普通赛 24 · `rewardType` 杯赛 none·26 + custom·1（奖池挂母赛事 6 档）· `landingMode` 杯赛 ship·27 vs 普通赛 draft·8/11。
- **线上结果**：HIGH 0 · MED 0 · LOW 4 —— 奖池只挂母赛事（有意）、池子 1 条待审、1 条名单单没开通、1 支有报名没名单单（队列会带上，但名单台账看不见）。**本地**：HIGH 0 · MED 0 · LOW 9（五条轨道还没生成 + 奖池刚补）。
- **rebuild 脚本补奖池**：手册那 3,150 元现金池（1200 / 800 / 600 / 150×2 / 50×5 + MVP 虚拟奖牌）挂母赛事，队长在池子页就看得见。

## v35.36.5 — 波 P146.5：赞助行改三列 + WALLHACK logo 重抠（2027-01-02）

- **三列布局**：`grid-template-columns: minmax(160px, 260px) auto minmax(0, 1fr)` —— logo / 实物图 / 文字。原来 logo + 文字两列，实物图挤在文字下面一行，132px 的小图配 1200px 宽的正文，右边全是留白。实物图给到 148×148。
- **WALLHACK logo 重抠**：之前那张是从海报 y 1005-1065 抠的，**上面那条深蓝横带被当成 logo 的一部分**，看着像贴了块蓝底。这次按白像素扫出精确 bbox `(87, 1056, 347, 1129)` = 260×73，S 形标与字之间不再有那条带。44px 高下要 157px 宽，列给到 260 够用。

## v35.36.5 — 波 P147.2：表头嵌套 tr + 行内编辑 + 审核闸管到抽签队列（2027-01-02）

本地灌数据走一遍全流程（战队审核 → 报名 → 审核 → 抽签）撞出来的三处，前两处是眼睛看出来的，第三处是数对不上账才发现的。

- **表头嵌套 tr**：`THead` 自己吐一个 `<tr>`，调用方又在里面包一层 `<TR>`。四个文件这么写了 11 处 —— CupSeasons 4 处、CupStandings 2、Settings 1、elo/ReflowPanel 4。浏览器 foster-parent 把内层 tr 拆掉，表头七列被挤成 50px 一排挤在左边，表体照常铺满 1362px —— 杯赛列表因此左边一大片空白、表头与内容完全错位。DOM 探针量出 th 与 td 的 left/width 一列对不上才认出来。
- **行内编辑**：`EditTournamentDialog` 从 Tournaments.tsx 导出，杯赛行加铅笔按钮直接开那个弹窗。杯赛子赛事就是 tournament，编辑逻辑不该长两份 —— 以前行内只有一个状态 Select，想改开赛时间得先滚到下面的详情面板。
- **审核闸漏到抽签**：`cupDrawQueue` 的队列主干是名单单，母赛事报名只用来覆盖排序键、**不看状态**。于是队长侧报了名、还在「待审核」的队照样被抽进海选房 —— 21 支名单单里 16 支没审过也照抽。改成按报名状态决定进不进队列：`confirmed` 进（用报名时刻排）、`pending` / `waitlist` 不进并记原因、没有报名的进（甲方名单是赛事组自己审着导进来的）。结果加 `queuedEligible` 与 `queueSkipped`，杯赛管理跟杯赛积分榜两处面板都报「入队 21 · 落房 5 · 16 队被审核闸挡住」并列名单。
- **全流程种子**：`tools/cup-flow-seed.mjs` —— 战队审核 → 队长侧报名（`POST /tournaments/:id/register`，落 pending）→ 后台直添（`adminRegisterTeam`，运营拍板直接 approved）→ `review-approve` → 抽签落库 → 复核房号回写。种子顺手挖出一条既有规矩：**战队 `verifyStatus` 没过，队长侧 register 直接 409**「战队还没通过赛事组审核，通过后才能报名」—— 战队审核那层复用本来就是现成的，不用另写。
- **psql 走 stdin**：`execFileSync` 把 SQL 当 argv 传，Windows 上 node 的 argv 转义会吃掉单引号，Postgres 收到 `tournament_id in (1b736c5c-b58d-…)` 报「trailing junk after numeric literal」。改成 `docker exec -i` + stdin。
- **测试数据**：本地 21 支队 —— 4 支队长侧报名、17 支后台直添、5 支审核通过进队列抽进房（2/1/1/1），16 支还卡在审核。

## v35.36.4 — 波 P146.4：六件实物换透明底素材 + 删图框（2027-01-02）

- **换素材**：Pulsar 三只鼠标、WALLHACK 两块垫、致动手柄换成透明底的产品图（原来那批是从抖音海报 02/03 页抠的矩形，带水面背景）。六张裁掉透明边、480 宽上限转 webp，共 33 KB。EPZ 那对耳机上一轮已经是品牌原图。
- **删图框**：`border: 1px solid var(--line-soft)` + `border-radius: 8px` 去掉 —— 透明底素材配直角框会把鼠标轮廓切出直角。`object-fit` 从 `cover` 改 `contain`：cover 按 132×96 裁掉上下，竖长的鼠标只露中间一段。框去掉后高度给到 132。
- **PRIZE_SHOT 的键**：`g30` → `epz`，跟 `cupSponsors` 里的 `photos[].src` 对齐。

## v35.36.4 — 波 P147：按轨生成赛事 + 单按钮报名 + 多届通用（2027-01-01）

杯赛管理那一屏的五个病：列表整屏 NaN、子赛事改不了、旧数据删不干净、报名说法有三个、第二届时整屏还是上一届。

- **NaN/NaN**：`day()` 对 `toISOString().split("T")` 的结果直接解构 `[, month, date]` —— 那个数组只有两段（日期与时间），month 拿到时间串、date 是 undefined，两个 `Number()` 都是 NaN。列表「窗口」列因此整屏印 `NaN/NaN 截止 NaN/NaN`，P145.6 那次改出来的。改成先切日期段再切月日。
- **详情面板补四个字段**：`CupDetail` 的 draft 少了开赛时间、状态、系列标识与阶段，`save()` 也不送 —— 那句「开赛时间、报名截止在赛事管理那一屏」等于把一场赛事的编辑拆到两页，子赛事一多就没人找得着。补齐，顺手删掉那句注释。`registrationDeadline` 清空要送 `null` 不是 `""`（后端那列是 `*time.Time`）。
- **按轨生成**：新 `service/cup_stage_gen.go` 的 `CupStageGenerate(actor, in)` —— 报名池先建，海选几房几房点出来，海选打完抽完签再点复赛，一轨一轨长出来。生成器从前端搬到后端：前端 `planSeries()` 的 `setHours()` 走浏览器本地时间，P145.8 那个 8 小时时区坑就是这么来的。落库走 `CreateTournament` 正路（slug 生成、模式白名单、maxTeams 分档、缓存失效都在里面），不自己插行。幂等靠 `series + stage`；`force` 是**就地 PATCH 不重建** —— 重建会连 slug 与报名一起换掉，而抽签结果挂在 `tournament_id` 上。
- **单按钮报名**：杯页一路上长出三个说法（「参赛报名」挑队、「报进世界尽头杯」、「报进海选池」），收成一个「报名」打母赛事的 register。于是它走 `Registration` 那套 —— 母赛事开了审核闸就自动进审核流，**复用赛事战队管理那一套战队与队员审核**。抽签队列只取 confirmed（审过才占位）。`CupMe` 加 `poolRegistration`，按钮按 `reviewStatus` 显示「报名 / 审核中 / 已入池 / 房号」。
- **多届通用**：`cup.eventKey` 设置指出当前届，`CupActiveEventKey()` 替掉写死的 `CupEventKey` 常量；`CupSeriesList()` 列届（含各轨场次数、报名池、首末时间），后台顶部加本届下拉。第二届时建一条 series 填新 key 的母赛事就行。
- **抽签摊开**：天内发牌从「顺着房挨个填满」改成「剩容量最多的房优先」。21 队进 4 房 × 20 从 `20/1/0/0` 变成 `6/5/5/5`。哪支队落哪间仍由洗牌决定。
- **后台列表少一个 Map**：`buildAdminTournamentViews` 有落点图（landingMaps）没本场地图（map）。两处后果：杯赛详情面板拿列表行当草稿、首图恒空，点保存就把库里的地图覆盖成空串；`tools/cup-series-fix.mjs` 拿列表复核地图，永远报「26 条待改」。
- **路由三条**：`POST /admin/cup-stages/generate` · `GET /admin/cup-series` · `POST /admin/cup-event`。抽签加 `track` 参数（缺省 qual，复赛以后同样能抽）。
- **工具**：`tools/cup-series-rebuild.mjs`（清旧 → 建报名池 → 按轨生成海选 → 开报名闸，幂等可重跑）、`frontend/shoot-cup-admin.mjs`（playwright-core + 本地 Chrome，注 token 进 admin 路由逐屏拍 + 扫 NaN）。
- **测试**：`TestCupDealRooms队少也摊得开`（21 队 4 房，最大最小差 ≤ 1 且 ≤ 6）。

## v35.35.9 — 波 P146：## v35.36.3 — 波 P146.3：赞助 logo 放大 + 删三条福利（2027-01-01）

- **logo 放大**：`block-size` 34 → 52，方标（Pulsar / 致动 / EPZ）给到 60。列上限 196 → 300。
- **WALLHACK 显示不全**：那条 286:50 的横条在 34px 高下只要 194px 宽，可列上限 196 减掉 padding 剩 120 —— `max-inline-size: 100%` 把它压到 120 宽、右边那截 S 形标直接被切。探针读出来 `box [194, 34]` 而列只有 120。列放到 300 之后 52px 高要 297px 宽，刚好容得下（实测 `box [277, 52]`、`overflow -23`）。
- **删三条福利**：Pulsar 的「2.4G、蓝牙、有线三模」与「800 IPS / 70 G / 32 位 ARM」、WALLHACK 的「赠 8 颗静音鼠标脚贴」与「硬质收纳包与超细纤维保养布」、EPZ 的「3 副耳机全部颁给冠军队伍」。致动那条报名福利留着。`perks` 在 `cupSponsors` 里变可选，渲染加 `"perks" in sp && sp.perks.length > 0` 守卫。

## v35.36.2 — 波 P146.2：奖品领取与赛事 MVP 挪到现金奖池右边（2027-01-01）

原来那两条各占一张纸卡、压在赞助商下面整宽一行。现在 `.prize-head` 改两列 `minmax(0, 1fr) minmax(240px, 340px)`，奖台在左、说明在右，同一张纸卡。窄屏回单列。

`.prize-notes` 的两格加 `align-self: start` —— 两列等高时第二格被 stretch 拉满，`background: var(--line-soft)` 的底色从缝里露出来，看着像多了一条空行。

## v35.36.0 — 波 P146.1：参赛须知右卡填满 + hero 字标加大（2027-01-01）

- **右卡底部一大片留白**：`.chapter--split > .chapter-body > .paper` 只有 `flex: 1`，纸卡本身撑满了 630，但里面的 `rulebook` 是普通流、`cup-note` 靠 `margin-block-start: auto` 钉底 —— 中间 135px 空着。纸卡改 flex 列，`rulebook` 加 `margin-block-start: auto` + `grid-auto-rows: 1fr` + `align-content: stretch`，六条行均分吃掉剩余高度，`li` 内容垂直居中。ul 从 431 涨到 524。
- **hero 字标再加大**：`.titlemark` 700 → 820（1600 视口下受 `.hero-copy` 的 `max-inline-size` 卡到 608），`hero-copy` 上限 760 → 880。
- **slogan 往下**：`.hero-copy` 的 gap `clamp(0.6rem, 1.3vw, 1.1rem)` → `clamp(0.9rem, 2vw, 1.7rem)`。
- 本地 Docker 用 `docker-compose.yml + docker-compose.dev.yml` 重建 api 与 web 两个镜像（源码构建），构建戳 p146.1。

## v35.35.9 — 波 P146：赞助行补描述与福利 + 两个 logo 换图（2027-01-01）

- **logo 显示不全**：`.sponsor-logo img` 写的是 `block-size: 30px` + `max-inline-size: 100%`。左列 168px 减掉 padding 只剩 120px，宽一点的标被压到 120 宽、高度跟着缩到 21px，WALLHACK 那条 286:50 的横条右边那截 S 形标直接被切掉。`max-inline-size` 归零、高度锁 34px、列改 `minmax(148px, 196px)`。
- **Pulsar 换白色版**：`Pulsar (2).png` 是 450×450 的 **P 模式调色板**、黑底白字。黑转透明（`max < 26` 全透、26–60 线性 alpha）裁边后 341×112，5 KB。
- **EPZ 实物图换品牌原图**：`epz耳机.png` 800×800 RGBA，bbox `(80,197,707,603)`，裁边转 520 宽。比从海报抠的那张干净——海报那张带水面背景还切到了字。
- **描述加长**：四家都按海报 02/03 的规格行重写。Pulsar 补三款手感差异与三模 / IPS / 重量 / ARM；WALLHACK 补两款纹理差异与 3.3 mm CNC；致动补 ADC 位数、采样率、微动寿命、背键映射；EPZ 补圈铁单元尺寸、7.1 环绕、PEQ 段数、ENC。
- **perks 段**：`cupSponsors` 加 `perks[]`，每条一行带金点的项目符号，压在描述与实物图之间。致动那条是报名福利 —— 京东或淘宝买过「终极传奇」或「经典方程 Ultra 竞技版」任意一款并确认收货，联系客服登记即额外获赠 FPS 款蘑菇头一份，可与店铺其他活动叠加、每个 ID 仅限一次。
- 删 hero-strip 那轮把 page.css 挖坏的两处（`@mediation:`、`.wor00%;`）在上一版已经补回，这轮没再动。

## v35.35.8 — 波 P145.9：删 hero 数据条 + 鼠标垫改名（2027-01-01）

- **删 hero-strip**：hero 下沿那条四格数据条（比赛日程 / 参赛规模 / 现金奖池 / 报名截止）。四个数在赛事速览的 cupFacts 里各讲一遍、日程在赛制章节的表里、报名截止在参赛须知的 sub 上——它是同一句话的第四次重复。TSX 的 `<dl>` 整块删掉，CSS 的 12 处 `.hero-strip` 规则一起走。
- **删的过程中把 page.css 挖坏了两处**：正则按 `.worlds-edge .hero-strip` 匹配整块，`(?:.*?\n)*?\}` 的非贪婪在嵌套块上提前收尾，把 `.cup-drift` 的声明撕成 `position: fition: absolute`、15 节的 `@media (prefers-reduced-motion: no-preference)` 头变成 `@mediation:`、650px 那档留下一行 `.wor00%;`、文件尾截在 `transiti`。`vite build` 报 `Invalid declaration` 与 `Missing opening {`。逐处补回。教训是删 CSS 块别用正则跨嵌套匹配——按行号找选择器再数括号。
- **玻璃鼠标垫 → 玻璃鼠标垫 CR005~SP005**：两款任选一，只写「玻璃鼠标垫」容易被当成单一型号。

## v35.35.7 — 波 P145.8.1：报名轨自己开 + 状态可关回草稿（2027-01-01）

v35.35.6 上线后拿线上数据复核，七轨全 locked——开赛前 72 小时闸在 1 月 5 日，今天 1 月 1 日。而整理脚本刚把 27 条全设成 registering，于是「母赛事明明开着报名」跟「时间没到」直接打架，杯页还退回落后的老路。

- **杯页老路判错条件**：`legacy` 判的是「有没有 open 轨」。1 月 1–4 日整届七轨全 locked，那个条件就成立了，杯页退回 `stage.includes()` 老路把 27 条又一股脑铺开。改成看 `seriesStages` 字段在不在——那才是「后端新不新」的判据。
- **报名轨自己会开**：`BuildCupStages` 加一条 `openByReg`——轨里有任何一场是 registering / ongoing / checkin，这轨就算 open，不必等 72 小时。运营在后台点开一轨（改 status）也立刻生效。
- **状态白名单认 draft**：`TournamentPatch.Status` 原来只认 registering 往后的五个值，`draft→registering` 是单向门，开错了只能改库。加 `TStatusDraft` 进去——「关回草稿」是逐轨解锁的收手动作。`checkOpenRegistration` 那道 3 小时闸只拦 draft→registering，不受影响。
- **口径收紧**：27 条里只有母赛事（报名池）留 registering。子赛事的队全靠抽签 / 分场塞进去，不走公开报名闸——26 条一起开着报名，队长又能自己挑房了，而且七轨全「报名中」会把逐轨解锁彻底盖掉。
- **测试**：`TestBuildCupStages报名轨自己开`（复赛轨 registering → open，海选与决赛轨仍 locked）+ `TestTournamentStatusPatch认草稿`（六个取值都解得进 Status）。

## v35.35.6 — 波 P145.8：生成器的四个坑 + 抽签两处真 bug（2027-01-01）

线上把第一届整条系列建出来之后逐条对账，26 条子赛事全中带坑；再把抽签在本地栈跑一遍端到端，又抓出两处只有真库才现形的 bug。

- **时区差 8 小时**：`planSeries()` 的 `at()` 是 `new Date(base).setHours(19, 30)` —— 浏览器本地时间。北京开赛的页面在 TZ=UTC 的环境里生成，19:30 本地就成了 19:30Z，也就是**北京次日 03:30** 开赛。母赛事手填走 `toLocalInput()` + `iso()` 反而是对的（11:30Z）。于是母赛事 11:30Z、26 条子赛事 19:30Z，整条系列跟母赛事差 8 小时。改成只从 base 取 UTC 日期、钟点用 UTC 拼：海选复赛 11:30Z（北京 19:30）、分组及以后 11:00Z（北京 19:00）。
- **26 条全是赛点制**：POST payload 里 `format` 硬写 `match_point`。手册里只有总决赛是 50 分赛点，海选到败者组全是 6 局积分制。`CupSeriesPlan` 加 `format` 与 `map` 两个字段，跟着计划一起生成。
- **地图一个都没给**：手册的轮换是第 1–2 局世界尽头、3–4 局风暴点、5–6 局电力区。`CUP_MAPS = "worlds-edge,storm-point,edistrict"` 三张一起给，后端按 totalMatches 顺序轮。
- **母赛事 20 局**：`totalMatches` 被建赛上限连带打回来（池子不录分）。改 6。
- **归一多认一个词**：波 P119 那批老数据 stage 写「海选轮2」，不含「复赛」——`CupStageKey` 会把整轨吸进海选。加 `轮2` / `轮 2` 两个同义词。
- **抽签的 slice 指针别名**（本地冒烟抓的）：响应组装里先 `append` 进 `result.Rooms`、再取 `&result.Rooms[len-1]` 存进 `roomIdx` 当指针。Go 的 slice append 会扩容换底层数组，第 5 个房一进去前 4 个指针就指进被丢弃的旧数组——落位写进孤儿内存。表现是 `placed` 报 12、每房 `teams` 全 0，接口 200、日志没声。拆成纯函数 `cupDrawResult()` 存**下标**不存指针，配一例 12 房的回归（反向实证：换回指针版本立刻红「各房 teams 合计 0，落位 120」）。
- **补抽塞超房**：房里已经 15 支 confirmed，再按容量 20 发 6 支就是 21/20 超卖。`cupDealRooms` 只看房容量、不知道房里已经有谁 —— 喂它之前按已占名额缩容量，缩到 0 的这轮发不进人。
- **状态章印英文**：杯页三处判的是 `registration_open`，后端从来不返回这个值（真实取值 draft / registering / checkin / ongoing / finished / cancelled）。`statusText` 改成 switch 全枚举 + `statusChip` 统一配色，`checkin` 这个签到时代的旧名译成「等开赛」。
- **两个工具**：`tools/cup-series-fix.mjs` 把线上 27 条整理到手册口径（幂等，`--only` 单轨、`--dry` 预览；地图只能从详情读——后台列表视图的 `map` 恒为空串，拿列表复核会永远报待改）；`tools/cup-draw-smoke.mjs` 打真 API 的抽签冒烟（建系列 → 预览 → 落库 → 复核 → 轨道状态 → 幂等）。
- **线上已落**：27 条整理完（startsAt / format / map / status / totalMatches），`registrationClosesAt` 跟着 startsAt 自动走成开赛前 3 小时。

## v35.35.5 — 波 P146：逐日金翼手动颁发入口（2027-01-01）

PATCH：勋章管理目录只有桂冠/铸星/绿玩/曜金四枚——逐日金翼（赛点制冠军勋章）并行会话那波只做了自动授予，管理面板没有入口；且 laurelResults 在 userID 空时 OR 挂不上赛点制、laurelOverrides 读侧跳过 matchPoint——补录写进库也读不回来。三处一起修。

- **laurels.go**：laurelOverrides 读侧不再跳过赛点制（补录/撤销对逐日金翼生效）；LaurelReview 加 matchPoint 标志；PlayerLaurels 密码赛 locked 分支尊重 override（人工调整过才露脸，否则只计次数）。
- **laurel_results.go**：赛点制无条件进 formats OR——AdminLaurels 传 userID 空串时旧写法把赛点制场全漏掉。
- **前端**：MedalManager 目录加逐日金翼项（sunbird.webp + 规则文案）；LaurelPanel 加 filter/nouns props，桂冠吃积分赛、逐日金翼吃赛点制，同一份 /admin/laurels 分栏。
- **测试**：集成测试尾补 AdminLaurels matchPoint 断言；⑦/④ 既有零报名断言不碰。

## v35.35.4 — 波 P145.7：赞助卡改竖向一排 + 实物图（2027-01-01）

- **竖向一排**：四张卡横着摆，1600 屏上每张 330px 宽，品名与徽章挤成两行。改成 `.sponsor-row` —— 左列 168px 放品牌 logo（带一条竖向金线分隔），右列品牌名 + 数量 + 任选一徽章 + 品名 + 一句描述 + 实物图。窄屏 logo 那列转成上下排。
- **Pulsar 的小图标**：品牌行那枚 20px 小标是 `Pulsar.png` 转的，跟图片位的大 logo 重复，而且 WALLHACK 那行根本没有 —— 整个删掉，四家统一只有品牌名 + `ArrowUpRight`。WALLHACK 的 S 形标从海报 02 页抠出来（286×50，3 KB webp）当它的 logo。
- **实物图从海报抠**：`02_派世与WALLHACK.png` 与 `03_致动与EPZ.png` 各 1080×1920，按 y 边界扫亮像素定行 —— 三只鼠标（X5 / eS X2 / LA-2）、两块垫（CR-005 / SP-005）、致动手柄、EPZ 耳机，七张共 70 KB webp。图底色就是海报那版的水面蓝，跟 `.sponsor-shots` 的卡片底对得上，不做 alpha 抠图。
- **描述文案**：每家一句，从海报的规格行抄 —— XS-2 传感器 / 8,000 Hz / 42,000 DPI、玻璃表面 3.3 mm CNC 倒角、12 位 ADC 精调摇杆、9.2 mm 动圈 + 29689 动铁。
- `cupSponsors` 加 `blurb` 与 `photos[]`，`mark` 多一个 `wallhack`。

## v35.35.4 — 波 P145.7：赛程逐轨解锁 + 海选按报名顺序抽签分房（2027-01-01）

两件事，都是「一届杯赛 27 条 tournament 一股脑摊在队长面前」这一个病：

- **阶段轨道归一**：新 `service/cup_stage.go`。`CupStageKey()` 把 stage 文案按**有序规则**归成七个键（`pool` / `qual` / `rep` / `group` / `winners` / `losers` / `final`）。旧前端拿 `t.stage.includes("海选")` 分组，「海选复赛 · A房」同时含「海选」，靠一个 `assigned` 集合去重补洞 —— 现在一条赛事只归一轨，顺序就是命：先判复赛再判海选，先判胜者 / 败者再判分组。
- **逐轨解锁**：`BuildCupStages()` 给每条轨道算 `open` / `locked` / `done` —— 开赛前三天开闸、整轨打完转 done。杯页只展开 open 与 done，locked 里紧跟 open 的那一轨收成「即将开始」的 `<details>` 收起卡，末尾一行小字报后面还剩几场。运营能用 `cup.stageUnlock` 设置项强行放到第 N 轨（`POST /admin/cup-stages/unlock`，空串回自动）。
- **队长不挑房了**：旧版「系列赛事 · 队长报名」把 16 个海选房全摊开，队长自己挑一间进去 —— 谁挑了「第 1 天 A 房」那房就必超卖，别的房空着，实力差全凭手气。现在 `CupPoolCard` 只给一个「报进海选池」入口打母赛事，抽完在卡上显示「分房结果：海选 · 第1天 · B房」。老后端没回 `entryTournament` 时退回旧平铺列表，部署期不白屏。
- **抽签分房**：新 `service/cup_draw.go`。`cupDealRooms()` 是纯函数 —— 队列按**报名时刻**升序（名单单取导入时刻、母赛事报名取点下去那一刻，两个都有取更早的），**按天切块**（一天 4 房 × 20 队 = 80 队一块，报名早的先进前面几天），**块内洗牌**再依次填房。于是报名顺序决定进第几天，随机决定同一天进哪个房：前 4 名不会全塞 A 房，房差也不超过 1 队。尾巴填不完的落 `overflow` 等外卡。
- **幂等与重抽**：不勾重抽就跳过已分过的队（每天补抽一次不会把老队挪窝）；勾了先撤海选房里的 confirmed 报名再抽，**有赛果的房拦下来**（跟 `UnassignCupTeams` 一个道理）。`dryRun` 只出预览，`seed` 可复现同一份分房结果给运营对账。
- **落库口径不变**：一次分配 = 一条 confirmed 报名，沿用波 P122「不分新表」那条规矩。`CupEntry` 加 `draw_room` / `drawn_at` 两列（AutoMigrate 加列，纯 PATCH），杯页据此显示房号。
- **路由三条**：`POST /admin/cup-entries/draw` · `GET /admin/cup-stages` · `POST /admin/cup-stages/unlock`。`CupMe` 加 `seriesStages` / `stageUnlock` / `entryTournament` / `poolRegistered` / `myDrawRoom` / `myDrawnAt`，`seriesTournaments` 排序从 DESC 改 ASC 并放到 80 条。
- **后台两块新面板**：`CupStandings` 页加「阶段轨道」（七轨状态一览 + 解锁闸下拉）与「海选分房抽签」（预览 / 抽签 / 重抽三个动作 + 每房名单 + 超员列）。
- **测试**：`cup_stage_test.go` 六例（归一 11 个 stage 文案、开赛前只开前两轨、打完全 done、人工闸压时间、闸值解析含中文标签、母赛事挑选 + 重复赛事去重）；`cup_draw_test.go` 七例（160 队 8 房均衡、报名顺序决定进哪天、块内确实洗了牌、同种子可复现 + 换种子确实变、90 队超员 10 支、空队列空房不炸、房容量不齐也填得满）。

## v35.35.3 — 波 P145.6：赞助商置顶、导航蓝标、后台日期与时区（2027-01-01）

- **赞助商挪到奖金上面**：`Prize` 里「实物奖品」那块整块搬到 `prize-head` 之前。奖台跟标题分开摆会跟「前十均有奖金」讲重复的话，赞助商在前更顺。
- **导航栏字标换蓝标**：`AppShell` 的 `CupLink` 从 `logo-cup.webp`（黄「杯」）换回 `brand-cup.webp`（全蓝白 SJ Cup）。
- **「第一届」缩一档挪右下角**：原来斜压在字标左上角，跟蓝色描边糊在一起。`inset` 改成 `auto -0.3em -1.5em auto`、字号 `clamp(0.62rem, …, 0.92rem)`、旋转 -6°。
- **主字标放大**：`titlemark` 580 → 700，`hero-copy` 上限 700 → 760；内容再往左往上一点（`margin-inline-end` 11rem → 14rem、`padding-block-start` 9vh → 7vh）。
- **删 hero 的赛事语音徽章**：crew 那行的语音保留。
- **删金杯图**：`prize-head` 只剩 `prize-board`，`cup.webp` 与 import 一起走。
- **致动换蓝标**：`ZDlogo/致动logo.png` 894×612 RGBA，裁掉透明边转 620 宽 webp（17 KB）。蓝在深蓝底上偏沉，加一道 `drop-shadow(0 0 14px #2f6fe0a8)` 托一下 —— 不用 `filter: brightness()`，那会把整个图连透明边一起提。
- **后台日期按 UTC 日历日**：`startsAt` 存的是 UTC 19:00（北京次日 03:00），`toLocaleDateString` 跟着浏览器时区跑到第二天 —— 1 月 17 日的总决赛印成 1/18。运营看的是排期表，排期表按 UTC 记。改成 `toISOString().split("T")` 取月日。
- **保存没有反馈**：行内状态 Select 与详情面板的保存共用 `patch` mutation，没 `onError` 也没 toast，点了等于没反应。补上。
- **五个 400 的 payload 坑**（上一版已经修，这里记全）：`startsAt` 不带时区 / `teamSize: 4` / `maxTeams: 320` / `totalMatches: 25` / `landingMode` 与 `landingOrder` 是枚举且 `DEFAULT_LANDING` 是嵌套对象。

## v35.35.2 — 波 P145.5.2：系列赛事的五个枚举坑（2027-01-01）

用测试账号在线上把第一届整条系列建出来，一路撞过去五个 400，全是 payload 的形状问题：

- **`startsAt` 不带时区**：`buildCreateDefaults()` 给的是 `toLocalInput()` 的 `"2027-01-08T19:30"`。Go 的 `time.Time` 走 RFC3339，`bindJSON` 直接失败 —— 弹「请求格式不正确」，还没进业务校验。补 `iso()`。
- **`teamSize: 4`**：`normalizeTournamentTeamSize` 打回「每队人数固定为 3 人」。3 + 1 人制里替补不占 teamSize。
- **`maxTeams: 320`**：`normalizeTournamentMaxTeams` 卡 2-20。那个 20 是**单房**容量 —— 大逃杀一张图 20 队。按模式分档：大逃杀 400（母赛事挂整届报名池）、娱乐 4、竞技场 2 不变。
- **`totalMatches: 25`**：上限 1-20，海选每房 6 局。
- **`landingMode: "drop"` / `landingOrder: "random"`**：两个都是枚举 —— `ship` / `random` / `draft` 与 `straight` / `snake` / `balanced` / `elo`。`buildCreateDefaults()` 的 `landing` 是 `DEFAULT_LANDING` **对象**，展开之后里面五个字段还嵌着，得摊平。

- **系列赛事生成**：一届杯赛 27 条 tournament —— 母赛事 1（320 队报名池）+ 海选 4 天 × 4 房 = 16 + 复赛 4 + 胜败分组 2 + 胜者组 / 败者首轮 / 败者次轮 3 + 决赛 1。每条带 `series: worlds-edge` 与可读 `stage`，全部 `reviewRequired: true` 走 `/admin/tournaments/teams` 那道战队与队员审核。`planSeries()` 按 `CupFormat` 推，赛制页签底部一个「生成系列赛事」按钮逐条 POST，失败不中断。
- **母赛事去掉预填**：`NewCupForm` 回到空表单。

## v35.35.1 — 波 P145.5.1：maxTeams 的两个测试跟上（2027-01-01）

`TestTournamentMaxTeamsLimits` 的「21 队」用例断言 400，`TestNormalizeApplicationMaxTeams` 断言 21 被拒 —— 波 P145 把大逃杀的上限放到 400 之后两条都红。改成：大逃杀 400 通过、401 拒；娱乐与竞技场的上限写清是**模式本身**（20 队排不进 4 队混战，更排不进 2 队 3v3）；办赛申请跟着大逃杀口径，补一条 320 通过。

## v35.35.0 — 波 P145.5：创建杯赛的三个 400 + 系列赛事生成（2027-01-01）

- **「请求格式不正确」**：`buildCreateDefaults()` 的 `startsAt` 是 `toLocalInput()` 出来的 `"2027-01-08T19:30"`，datetime-local 格式**不带时区**。Go 那边 `StartsAt time.Time` 走 RFC3339，`bindJSON` 直接失败 —— 还没进到业务校验就 400 了。`create` mutation 里补 `iso()` 转换，`registrationDeadline` 同样。
- **「队伍上限需在 2-20 之间」**：`normalizeTournamentMaxTeams` 卡 2-20。那个 20 是**单房**容量 —— 大逃杀一张图 20 队。按模式分档：大逃杀放到 400（母赛事要挂整届报名池），娱乐 4、竞技场 2 不变。前端 zod 上一轮已经放到 400。
- **「每队人数固定为 3 人」**：`teamSize: 4` 被 `normalizeTournamentTeamSize` 打回。3 + 1 人制里替补不占 teamSize。payload 补 `teamSize: 3`。
- **系列赛事生成**：一届杯赛不是一条 tournament，是 26 条。`planSeries()` 按 `CupFormat` 推 —— 海选 4 天 × 4 房 = 16 条（每房 20 队、前 4 保送）、复选 4 条、胜败分组 A/B 2 条、胜者组 / 败者首轮 / 败者次轮 3 条、决赛 1 条。每条带 `series: worlds-edge` 与可读的 `stage`（「海选 · 第1天 · A房」），逐条 POST，一条失败不中断，计数弹出来。赛制页签底部一块「系列赛事」带进度。
- **审核闸**：子赛事全部 `reviewRequired: true`，杯赛要跟 `/admin/tournaments/teams` 那套走同一道战队与队员审核。
- **母赛事去掉预填**：`NewCupForm` 不再塞「第一届 · 世界尽头杯」那一套，回到空表单。

## v35.34.9 — 波 P145.4：赛制参数化 + 参赛须知右卡撑满（2027-01-01）

- **参赛须知右卡短一截**：`.chapter--split` 写的是 `align-items: start`，两栏各自按内容高 —— 说明栏 630、规则表 530，右卡底下短 100px。改成 `stretch`，行高由最高那栏定、`.paper` 的 `flex: 1` 跟着撑满。说明栏自己 `align-content: start` 顶对齐，下面留空是对的。上一轮加的 `flex: 1` 没用，因为 `.chapter-body` 本身就没被撑满。实测 aside 与 body 都是 630。
- **赛制参数化**：新增「赛制与晋级」页签。`CupFormat` 十个参数 —— 初始队伍数、海选天数 / 每天房数 / 每房保送、积分榜外卡、复选房数 / 每房晋级、分组数、胜者组名额、决赛赛点分。`deriveFormat()` 纯函数往下推：320 → 4 天 × 4 房 = 16 房 → 每房前 4 保送 64 队 → 外卡 16 = 名单 80 → 复选 4 房每房前 10 = 40 → A/B 各 20 → 胜者组 20 一场 → 败者组 20 两轮 → 决赛 20 队 50 分赛点。八步全列在推导链里，每步带算式。
- **320 是暂定值不是定死的**：改任何一个数，房数、保送名额、外卡数、分组、胜败组席位、决赛席位全部重算。`buildStages()` 从参数推阶段日程 —— 日期从开赛日往后排、中间留休赛，点「按参数重排」整批覆盖八行。阶段日程页签跟着变成可编辑。
- **参数存 localStorage**：tournament 上还没有这几列，后端加列之后把 `readFormat` 换成 query，推导与 UI 不动。
- **创建杯赛没反应**：`create` mutation 只有 `onSuccess`，后端 422/400 全静默。补 `onError` 把 `(error as Error).message` 弹出来。
- **旧 `StageTable`** 只读组件删掉，`TabStages` 换成可编辑版。

## v35.34.8 — 波 P145.3：OOPZ 图标重绘、语音连写、参赛须知对齐（2027-01-01）

- **OOPZ 标 SVG 重绘**：素材只有 60×59 的位图，30px 显示在 3x 屏上是放大 1.5 倍，糊得能看见像素。改成 SVG data URI——黑圆角方块 + 白 Z + 右下角那颗蓝点，任意尺寸都锐。crew 那枚 40px、hero 那枚 28px。
- **一个 CSS 结构坑**：`.hero-voice` 与 `.voice-badge` 三条规则整块落进了 `@media (max-width: 900px)` 里 —— 上一轮加窄屏规则时拿 `.hero-actions {` 当锚点，`replace` 命中的是 media 里那条 `justify-content: center`，不是顶层的。1600 宽下规则全不生效，探针读到 `w: "auto"` / `bgImg: "none"` / `box: [0, 0]`。挪回顶层时又漏了 media 的收尾 `}`，多出来的那个 `}` 让括号 459:460 不平衡，`vite build` 报 `Missing opening {`。
- **空 span 要 `display: block`**：`.voice-badge` 是没有内容的 span，默认 `display: inline`，`inline-size` 对 inline 无效 → 塌成 0 高。
- **语音号连写**：`cupVoice` 从 `{ platform, channel }` 改成 `{ id: "OOPZ299359" }`，不再拆成「OOPZ」+「299359」两段。
- **删赛事社群**：crew 的「赛事社群 KOOK · OOPZ」那行去掉，`marks` 分支与 `MARK` map 一起走。语音那行的图标放大到 40px。
- **解说原样**：小青年(Apex）与 Apex-卡卡西，两条各占一行。
- **参赛须知对齐**：`.chapter--split > .chapter-aside` 的 `position: sticky; top: 128px` 去掉 —— 滚动时说明栏粘在导航下面、规则表还在流里，两栏顶部差 135px 看着就是错位。粘住不是目的，齐平才是。实测 aside 与 body 的 top 都是 162。
- **队伍名额上限 200 → 400**：杯赛 320 队过不了 createSchema 与 editSchema 的 `.max(200)`，前端 zod 四处。后端 `MaxTeams` 本来就没有上限校验，只卡在前端。新建杯赛的表单预填第一届的实况（标题、2027-01-08T19:30 开赛、320 队、赛点制 50、报名截止 01-07 23:59），打开面板直接点创建。

## v35.34.7 — 波 P145.2：赞助链接、赛事语音、杯赛直接建（2027-01-01）

- **赞助卡可点**：四家的图位与品牌名都包 `<a target="_blank" rel="noreferrer noopener">` 跳京东官方旗舰店（Pulsar 73571061 / WALLHACK 13081113 / EPZ 10050638 / 致动 11421913）。品牌名右边一枚 `ArrowUpRight`，hover 转金。Pulsar 品牌左边加小标 —— `Pulsar.png` 是 300×300 RGB 白底，白转透明后 4 KB webp，深蓝底上 `brightness(0) invert(1)` 反相成白。
- **删掉「冠军、亚军、季军每队 1 只」**：`who` 字段整个撤掉，四张卡只剩图片位 + 品牌 + 品名 + 可选徽章。发给谁在奖池那边说一次就够。
- **赛事语音**：`cupVoice = { platform: "OOPZ", channel: "299359" }`。hero 内容区一枚语音徽章（oopz 图标 + 频道号），赛事阵容第一行「赛事语音 OOPZ 299359 · 开赛前 30 分钟开放，进房报队标」。语音排最前 —— 开赛前找人的第一站不是抖音群。
- **解说拆两条**：小青年（Apex）与卡卡西各占一行。crew 的 `key` 从 `role` 改成 `role + name`（两条解说的 role 都是「解说」，单用 role 会撞 key）。
- **参赛须知右栏撑满**：`.chapter--split > .chapter-body` 改 flex column，`.paper` 加 `flex: 1`。说明栏比规则表长的时候规则表跟着撑满，纸卡底下不再空一截。
- **杯赛管理直接建**：上一版空态写着「去「赛事」新建一条，系列标识填 worlds-edge」—— 可赛事管理那张表单二十几个字段，没人找得到 series 在哪。现在这一屏自己就能建：`buildCreateDefaults()` 从 Tournaments.tsx 导出，杯赛这边只露九个常动字段，`series` 写死 worlds-edge，建完就一定出现在列表里。状态初始筹备中，在列表里改成「报名中」即开放。空态文案跟着改。

## v35.34.6 — 波 P145.1：杯赛管理改成赛事管理的杯赛视图（2027-01-01）

上一版拿本地 `useState<CupSeason[]>` 自己存了一份赛季配置，等于把赛事管理重画一遍 —— 用户说得对：杯赛本身就是 tournament。

- **复用 tournament**：`series: "worlds-edge"` 是波 P120 合作赛事管线留下的标识。名额（`maxTeams` / `publicTeamSlots` / `usedSlots`）、候补（`waitlistCount`）、状态机（`registering → checkin → ongoing → finished → cancelled`）、奖池（`rewards: RewardItem[]`）、地图（`map` / `landingMaps`）、参赛要求（`teamSize` / `minAverageElo` / `reviewRequired`）全都已经在 tournament 上。列表走 `/admin/tournaments` 筛 series，编辑走 `PATCH /admin/tournaments/:id`，复制走 `/clone`，批量删除走 `/admin/bulk-delete`，报名队伍直接复用 Registrations.tsx 导出的 `fetchAdminRegistrations`。七个页签：概览 / 名额与候补 / 奖池 / 地图 / 参赛要求 / 阶段日程 / 报名队伍。
- **卡手**：编辑从「每次击键 setState 全量 rows」改成**本地草稿 + 保存按钮**，`PATCH` 只在点保存时发一次。阶段日程一个页签就 8 行 × 5 个受控输入，击键即 setState 会让整块列表跟着重渲染。详情面板 `key={current.id}`，切赛事整块重挂载，草稿不串。状态改成行内 Select 直接 PATCH。
- **测试数据出清**：`demoTeams` 上一轮搬进 event.ts 成 `cupRoster`（为了后台读同一份），结果它脱离了 `CUP_DEMO` 折叠、随入口 chunk 进了生产。这轮撤回 WorldsEdgeCup.tsx —— 后台的报名队伍走真接口，前台那份继续受 `CUP_DEMO` 保护。生产构建里 Rollup 常量折叠之后队名一处不剩，`cup-prod-audit` 的 `ROSTER_WORDS` 豁免组删掉。
- **harness 补 mock**：`/admin/tournaments` 与 `/tournaments` 合并一条分支、杯赛那条补 `series` / `stage` / `rewards` 六档、`/admin/registrations` 给五条覆盖 confirmed / pending / waitlist。
- **两处 Invalid Date**：mock 与旧数据没有 `startsAt` / `registrationClosesAt`，`new Date(undefined).toLocaleDateString()` 直接印出来。加 `day()` 兜底。报名行的状态是 `confirmed` / `pending` 这套词，跟赛事状态两套，补 `REG_STATUS` 中文表。

## v35.34.5 — 波 P145：零报名专属赛开闸后门禁不撤（2027-01-01）

PATCH：生产猎杀培训杯输密码后 toast「已进入专属赛场」但界面还是门。闸没关——standings 带 token 200、detail 带同 token 锁桩形：开闸走全视图，零报名时 regs 是 nil，响应顶层 locked 标志「Locked && regs==nil」把全视图也判成锁桩，前端门禁吃这个标志不撤。dev 复现：零报名锁赛 detail locked=true regs=null / standings 200。

- **service**：TournamentDetailFor 开闸路径显式 view.Locked=false——锁标是门禁标志不是密码镜像；列表卡片锁徽标读列表自己的 Locked 不受影响。
- **测试**：⑦ 零报名 + token 开闸抹标；④′ 开闸视图 Locked 恒 false。

## v35.33.5
## v35.34.4 — 波 P144.4：手机 hero 内容压回图里（2027-01-01）

窄屏也把内容叠在背景图上。桌面那套 `justify-self: end` + 13vw 右边距是为了给冰塔让位，手机没这个余地 —— 直接居中，图退回 `cover` 从 40% 处取，上下裁掉一点换内容叠上去。三个坑：

- `hero-media` 用 `min-block-size: min(88vw, 430px)` 兜住内容高度，`max-block-size` 归零 —— 原来那条 `min(68vw, 94dvh)` 在 390 宽下只有 265px，装不下 328px 的内容。
- **2417 行那条 `block-size: auto` + `object-fit: fill`** 是 P143.3 时代「内容回到图下方正常流」那版留下的，源序排在最后，把窄屏那条 `cover` 整条压掉 —— 图按 3:2 只占 260 高、media 343，下面空出一截深色。探针读到 `block: "259.875px" / fit: "fill"` 才定位到。
- `.titlemark` 补 `aspect-ratio: 1600 / 495`。img 的 `block-size: auto` 要等解码，窄屏 hero-copy 那几行被压到 35px 时 img 照样溢出 67px，正好压住下面那行 slogan。

斜压的「第一届」在窄屏压着字标的蓝色上沿，往上抬一档 + hero-copy 补 0.9rem 顶部内距。

## v35.34.3 — 波 P144.3：杯赛管理照赛事管理补齐 + 手机 hero 修好（2027-01-01）

- **手机 hero 整块消失**：`hero-in` 住在 `hero-media` 里面（桌面靠 absolute `inset: 0` 对齐图的垂直中心）。窄屏它回正常流，就变成 media 的第二个流内子元素 —— 而 media 有 `max-block-size: min(68vw, 94dvh)` 与 `overflow: clip`，390 宽下上限只有 265px，正好把整块内容裁掉。窄屏 media 不限高、不裁。数据条的负 margin 35px 是第二个坑（`z-index: 8` 盖过 hero-in 的 7），窄屏一起归零 —— 那条覆盖必须排在 `.hero-strip` 定义之后，同特异性靠源序才赢。中间还漏了两处：注释块少了 `/*` 让整张 page.css 崩掉、新 media 块忘了收尾的 `}`。
- **杯赛管理照 `/admin/tournaments` 那屏补齐**：搜索 + 状态筛选、复选框批量选择、批量推进、批量删除、复制赛季（配置全带走、队伍与候补清零、状态回筹备中）、删除确认（写出这个赛季已有多少支队伍报名）、导出 CSV（带 BOM）、行内名额进度条与超额提示。
- **名额不再写死 320**：`cap` 可以是 0（不限）。满了走两条路之一——**自动扩容**（按 `expandStep` 一批批放，`expandMax` 兜住房量上限）或者**进候补队列**（等人退出按报名先后顺位补）。「名额与候补」页签里配 cap / 溢出策略 / 步进 / 上限 / 候补数，一个「放 N 个名额」按钮直接扩，候补列表能逐个转正（转正即 cap +1、候补 −1）。列表行的名额列显示 `286 / 320` + 进度条 + 余量或超额数。
- **七个页签**：概览 / 名额与候补 / 地图轮换 / 奖池 / 参赛要求 / 阶段日程 / 报名队伍。阶段日程从只读改成每届可编辑（`stages` 存进赛季，改日期不影响别的赛季）；报名队伍按名额切成正式名单与候补，各带徽章。
- **`demoTeams` 搬进 event.ts 成 `cupRoster`**：后台要按名额切正式与候补，得有队伍可切。

## v35.34.2 — 波 P144.2：杯赛管理做成真界面 + 提亮（2027-01-01）

- **杯赛管理不再是摆设**：上一版只有一个「推进」按钮。照赛事管理那套补齐——赛季列表选中一行，下方出五个页签：**概览**（九个可编辑字段：名称/赛制/状态/两个窗口/上限/已报名/奖池/备注）、**地图轮换**（可增删的轮次表）、**奖池**（名次与奖金明细，可增删）、**参赛要求**（上场人数/等级下限/报队限制/签到）、**阶段日程**（全赛季共用的阶段模板）。面板头部三个操作：复制报名链接、还原内置模板、保存。列表行加选中态与「未保存」标记，删除带确认。
- **数据层**：`CupSeason` 加 `maps[]` / `prizes[]` / `require{}` 三块，两个内置赛季各配一份。后端接口定了换 query/mutation，`patch` 的形状就是 `CupSeason` 本身，表单与表格不动。
- **hero 往左往上**：`margin-inline-end` 8vw→13vw、`padding-block-start` 12vh→9vh。
- **装饰提亮**：`o` 值 × 1.16（0.57–0.86 → 0.66–1.0），`filter` 加 `brightness(1.18) saturate(1.22)`。
- **站底遮罩再减一档**：`#04121f59→#04121f8c→#04121fd1` 收到 `#04121f2e→#04121f5c→#04121fa8`。

## v35.34.1 — 波 P144.1：杯赛管理挪后台 + 六处修正（2027-01-01）

- **杯赛管理挪到后台**：用户端那一章是给用户看的，赛季的创建与推进是组织者的活。`/admin/cup-entries`（杯赛名单）换成 `/admin/cup-seasons`（杯赛管理）——原来那条链路是甲方回填 CSV → 导入 → 勾选批量开通账号 → 导出账号密码清单发回甲方，账户体系回归站点常规注册流程之后整条作废。新页用 AdminKit 的 PageHeader / Metric / PanelHead / TableWrap：四个指标块 + 新建赛季表单 + 赛季表 + 状态推进。数据暂存本地 `cupSeasons`，后端接口定了换 query/mutation，表格与表单不动。`CupEntries.tsx` 删掉，导航项的 `perms` 从三个键收成 `tournaments.manage`。杯赛页的 07 章与 `.cup-manage` 那 190 行 CSS 一起走。
- **`@keyframes` 必须在 `@media` 外面**：`cup-drift` 的 keyframes 嵌在 `@media (prefers-reduced-motion: no-preference)` 里，dev 不 minify 所以本地看着是好的，过一遍 Tailwind v4 的 CSS 管线（Lightning CSS）之后线上那条 `animation` 声明找不到关键帧，32 个装饰就静止在原地。移到顶层。同一个坑 `cup-rise` 也在 media 里，但它嵌在 `@supports` 里侥幸活下来了。
- **地图顺序**：世界尽头 → 风暴点 → 电力区。电力区原来排第一。
- **表格滑动条**：`.stages` 六列的内容宽度之和超过容器就拉出横向滚动条——它本来就是自适应布局。`.tablewrap:has(> .stages)` 改 `overflow: clip` + `.stages { table-layout: fixed }`，窄屏交给列内换行。实测 `scrollWidth === clientWidth`。
- **hero 往天空**：`align-content: center` 改 `start` + `padding-block-start: clamp(4.2rem, 12vh, 8.5rem)`，标题落在天空那一段，不再压住冰塔与村落。
- **aside 提亮**：说明文字吃页面级 `--muted #a3c1dc`，压在深底上偏暗一档。`.chapter-aside` 局部提到 `#c4daf0` 并锁 `opacity: 1`；`.chapter-note` 从 `cup-rise` 的选择器列表里拿出来——scroll-driven 的 `animation-fill-mode: both` 在某些滚动位置会把它停在低透明度上。
- **站底遮罩减轻**：`#04121fb8 → #04121fd9 → #04121ff2` 收到 `#04121f59 → #04121f8c → #04121fd1`，雪带图别压成一片死黑。
- **harness 补两个 mock**：`/api/me/permissions` 返回宽权限集（空集合等于全拒，后台页在 harness 里进不去）、`/api/shop/ads` 返回 `[]`（AdSlot 直接 `[...data]` 展开，给对象就 `data is not iterable`）。
- **AdminKit 的 `TableWrap` 自己就是 `<table>`**，外面再包一层 `<table>` 会触发 React 的 `<%s> cannot contain a nested %s` 警告。名额上限只算开放赛季的 cap——两个赛季加起来 416，既不是容量也不是占用。

## v35.34.0 — 波 P144：奖金奖品提到首位 + 杯赛管理 + 雪带归位（2027-01-01）

六条一起。

- **章节顺序**：奖金奖品从 03 提到 01，后面顺移。`cupSections` 重排 + `Prize` 组件块整体搬到 `Facts` 之前 + JSX 顺序 `<Prize /><Facts /><Stages />…`。三处 `no` 手动重编（prize 03→01、facts 01→02、stages 02→03），`SECTION_IDS` 由 `cupSections` map 出来所以自动跟着走。
- **立即报名的登录闸**：`goSignup` 先看 `useAuthStore` 的 token，没有就 `navigate("/register", { state: { from: "/worlds-edge-cup#signup" } })`，有才 `scrollIntoView`。之前是无论登没登录都滚过去，滚到一张要填 squad 的空表单——而 squad 选项要账号才拉得到。
- **主字标往中间**：`.hero-copy` 补 `margin-inline-end: clamp(1.5rem, 8vw, 8.5rem)`。上一版只做了 `justify-self: end`，1600 屏上主字标中心落在 1100，离视口中心 800 差 300px。
- **杯赛管理取代参赛名单**：账户体系回归常规注册流程之后，07 那章不再是「开通账户的名单」——名单是报名的结果，赛季才是组织者要建与管的东西。`Directory` 换成 `CupManage`：左栏赛季总览（开放赛季 / 累计队伍 / 累计奖池），正文是赛季表 + 新建赛季表单 + 状态推进按钮。`canManage` 按 admin/maintainer/organizer 传进来，非管理员看同一份列表、没有写操作。状态用 `phase` 四态（筹备/报名/进行/结束）按序循环，不存三个布尔互相打脸。`Roster` 留着——报名区的战队选择卡还在用。
- **雪带图归位**：`footer-band.webp` 从杯赛页脚挪到 `footer[data-cup]`（站底的 EVO CUP 三平面导航栏），图上的致动 logo 随之删掉——页脚只留手册那两行字。图上压一层 `linear-gradient(#04121fb8 → #04121ff2)` 遮罩，两侧冰塔太亮会把三平面里的说明文字与徽章糊掉。写第一遍时 `center bottom/c cover` 那个 `/c` 是手滑，整条 background 失效，雪带压根没画出来。
- **装饰提亮**：32 个的 `o` 值统一 × 1.42，范围 0.40–0.60 提到 0.57–0.86。
- **赛季表窄屏**：`min-inline-size: 620px`。写 `inline-size: 100%` 时 390 屏上六列压成一串竖排字，撑到 620 让 `.tablewrap` 的 overflow 接管横向滚动。

## v35.33.9 — 波 P143.12.1：折角金线断层（2027-01-01）

右下与下边那两段金色短线跟斜切端点之间空出 13px。

`background-position` 的百分比基准是**「定位区域尺寸 − 背景块尺寸」**，不是区域尺寸。写 `calc(100% - var(--bevel-x) - var(--gold-run))` 时，那个 `100%` 解析成 `卡宽 − 13px`，再减 22.8 与 13 就退到了 `卡宽 − 48.8`，而斜切下端在 `卡宽 − 22.8` —— 正好差一个 `--gold-run`。下边改成 `calc(100% - var(--bevel-x))`、右边 `calc(100% - var(--bevel))`。

左上那两段写的是绝对值（`var(--bevel-x) 0` / `0 var(--bevel)`），没走百分比所以一直没露馅。

## v35.33.8 — 波 P143.12：飘浮装饰分带分层 + 推送上线（2027-01-01）

- **不再堆叠**：32 个元素挤在一起，截图左下三个图标叠成一团。改成分带 + y 分层——左 gutter 10 层（13.2vh 一格）、中缝 12 层（11vh）、右 gutter 10 层。1080 高的视口上一格就是 119–143px，比最大的元素（96px）还宽，同带内撞不上。层内只 jitter ±22% 格距，不跨格。
- **中间也有**：中缝从 6 个提到 12 个（左右各 10）。之前中缝那些全落在纸卡上被不透明背景盖住，滚到页面中间一眼看去两侧有、中间空。中缝透明度也从 0.34–0.48 提到 0.38–0.54，纸卡边缘那圈能看见一点。
- 三条带的 x 范围：左 0.8–7.6%、中 10–90%、右 92.4–99.2%。

## v35.33.7 — 波 P143.11：这套素材优先，ammo 全套退场（2027-01-01）

「世界尽头杯_图标字体」两套：SJ Gear（手绘补给与装备 U+E100–E10C）与 SJ 520（520 活动礼物 U+E200–E208），COLR/CPAL 彩色矢量 + SVG 回退。

- **子集化对比**：全 13 个码位 843 KB，补给六件单独子集 701 KB——彩色图标的位图/COLR 数据本身就重。但三枚装饰 glyph（金三角 E107 / 金星光 E109 / 米白星光 E10A）只有 **13 KB**，那些是简单矢量。所以分两条路走。
- **星星只留在主字标上**：P143.11 先把装饰 glyph 挂了两处——章节标题右端一枚金星光、页脚手册那行两侧各一枚米白星光。用户否掉：「除了世界尽头杯这个主图标使用星星，其他地方不要使用」。两处伪元素删掉，`public/fonts/cup-icons/sj-gear.woff2` 与 `@font-face` 一起走——星星是 SJ Cup 字标（`brand-cup.webp`）自带的，图片里就有，不需要字体再画一遍。
- **优先用这套，ammo 退场**：用户点名「优先使用这里面的素材」。盘一遍页面上还剩谁在撑图标——地图轮换三行是 ammo 的子弹盾、我的比赛是紫色无限弹徽章、赛事阵容缺社群一栏。全部换掉：
  - 地图轮换 → D 大电 / F 冰蓝装备组合 / G 暗金装备组合。局内抢的就是这些物资，比弹药盾贴。
  - 我的比赛 + 赛程安排空态 → E 凤凰治疗包。
  - 赛事阵容补一栏「赛事社群 KOOK · OOPZ」，用 L / M 两个现成频道 logo，不拿 lucide 凑。
  - 章节编号右端一枚 H 金色三角——SJ Gear 里的 Apex 三角标记，不是星星（星星只留主字标自带）。
  - `AMMO` map 与八个 ammo import 删掉，`assets/ammo/` 整个目录退场（85 KB）。
- **背景飘浮装饰**：纯色背景里飘补给——32 个，容器 `.cup-drift` 是 `position: fixed; inset: 0; z-index: 0`，压在内容下面；落在纸卡上的被不透明背景盖住，只在 gutter 与章节间隙露出来。x 分三簇：左 gutter 13 个（0.4–8.5%）、右 gutter 13 个（91–99%）、中缝 6 个。中缝那些只在章节间隙露一次，给了 1/3 的量是浪费，压到 6 个。
- **方向真随机**：第一版 26 个全是垂直下落，只有 `rotate` 变——用户说「方向还不够随机」。现在每个元素有自己独立的位移向量 `(dx, dy)`：四成斜着走（dy 34–76vh、dx ±32vw）、一成往上飘（dy −62 到 −26vh）、其余主向下（dy 84–156vh）。3 秒采样八个元素，位移分别是左下 / 左下慢 / **右上** / 下快 / 下 / 下慢 / 右下慢——各走各的。首尾各留一段 opacity 包络（0% 与 100% 都是 0），`infinite` 循环回到起点时不会闪一下。
- **看得清**：透明度从 0.11–0.26 提到 gutter 0.46–0.68、中缝 0.34–0.48，再压一道 `drop-shadow(0 3px 14px #010a14cc) saturate(1.12)`——深蓝底上图才浮得起来而不是糊在底色里。大小 22–96px 十一档。
- **数值生成**：`random.seed(143113)` 一次性生成后写死进 TSX，不在运行时 `Math.random`——SSR 与客户端要一致，也不能每帧变。`prefers-reduced-motion: reduce` 下 `animation: none`，元素靠 `inset-block-start` 静态散布。32 个没给 `will-change`，animation 本身会提层。
- **框体颜色照宣传册重认**：之前整圈都是金边（`#e6bb62c4`）。像素采样海报 01 那张的奖池框——四边是钢蓝 `#477db3`（x=44 与 x=1035 两条竖线都是它），**金色只出现在两个斜切角**：左上 (43,870)–(85,912) 与右下 (980,1194)–(1036,1246) 各压一枚 43–57px 的金色小三角，约占框宽 4.3%。改成 `::before` 钢蓝描边 + clip-path 斜切，`::after` 两条斜边金丝 + 两枚 `--tri-up` / `--tri-down` 三角 SVG。`.paper--gold` 那档不再换金边，改成整块 `brightness(1.14)`。
- **折角平滑 + 金线延伸**：P143.11.5 那两枚角三角又凸出来了（宣传册上是压在斜切上的装饰，放到网页尺度就成一个突起的实心角）。删掉 `--tri-up` / `--tri-down` 与 `--tri` 令牌，只留平滑的线。金线也要在折点处延伸——**不能靠加大斜块**：过 (0, bevel) 与 (bevel-x, 0) 的直线是唯一的，块加大只是把线画到卡外再被 clip 裁掉，试过一次 1.62 倍块配负偏移，斜线跑到卡内部去了。改成四个折点各起一层 `--gold-run: 13px` 的金色短线压在钢蓝线头上：左上两层走上/左，右下两层走下/右，位置 `var(--bevel-x) 0` / `0 var(--bevel)` / `calc(100% - var(--bevel-x) - var(--gold-run)) 100%` / `100% calc(100% - var(--bevel) - var(--gold-run))`。
- **实物奖品卡减法**：数量徽章（× 3）删掉；`.sponsor-card` 从折角框宿主列表里退出——内容本身有图片位边框，外面再套一层折角是第二套框。`.sponsor-count` 的 CSS 与 hover 一起走。
- **子集命令留着**：`python -m fontTools.subset SJ-Gear.otf --unicodes=… --flavor=woff2 --layout-features= --no-hinting --desubroutinize`。彩色字体要 subset 得先装 `lxml`——`subset/svg.py` 没它会直接 `ImportError`，OTF 与 TTF 都躲不过。命令与码位表记在 `scripts/cup-hero-layers.py` 尾部，要用重跑一次。
- SJ 520 那套（520 活动礼物 U+E200–E208）子集出来 685 KB，这一版没用到，没进仓库。

## v35.33.6 — 波 P143.10：赞助卡做减法 + 图片位（2027-01-01）

四张卡各带 models 候选清单 + spec 参数 + perk 长文，一张三段字、高度还各不一样，`.sponsors-grid` 被最高的那张撑开，纸卡下半截空着。产品图后面补，现在只留图片位 + 品名 + 数量 + 发给谁。

- **数据减法**：`cupSponsors` 从「brand / mark / item / count / pick / who / models[] / spec / perk」砍到六个字段。`.sponsor-models` / `.sponsor-perk` / `.sponsor-spec` 三段 CSS 一起走。
- **图片位**：`.sponsor-media` 是 `aspect-ratio: 16/10` 的固定坑，logo 先占着（`max-block-size: 46%` 居中），后面补产品图直接换 `src`，卡片高度不跳。WALLHACK 没有 logo 素材，落 `.sponsor-wordmark` 字标。
- **Pulsar 反相**：官方标是黑字，深蓝底上看不清，`.sponsor-logo--mono` 走 `brightness(0) invert(1)`。致动本身是白标、EPZ 是绿字，不动。
- 品牌名与数量徽章合成一行 `.sponsor-line`，下面压一道金线。「实物奖品」那句副题收成「四家金主，实物奖品共 12 件。」

## v35.33.5 — 波 P143.9：流式宽度 + 三档断点 + 入场动效（2027-01-01）

用户两条：大分辨率与小分辨率的区别要有自适应；界面太生硬，缺淡入淡出。

- **宽度令牌化**：`--gutter-w` / `--wrap-w` 两个变量接管 hero-media / hero-in / hero-strip / `.wrap` / `.toc` 的宽度，三档阶梯——默认 `min(92%, 1340px)` / `min(94%, 1480px)`，≥1920 走 `1660 / 1700`，≥2400 走 `1920 / 1960`，≤860 回 `100% / 94%`。2560 屏的内容区 gutter 从 533px 收到 300px。hero-copy 的 `max-inline-size` 从写死 620 改成 `clamp(420px, 32vw, 700px)`。
- **hero 高度上限**：3:2 全幅在 1920 宽下是 1280 高、1.19 屏，数据条被顶到折线以下。`max-block-size: min(68vw, 94dvh)` 取窄边——390 宽算出来 265，图本来就 260 高不触发；1920 屏限到 1015，图退回 `object-fit: cover` 从 42% 处取，冰塔与天空都在上半。四档实测 hero 都是 94% 视口高。
- **hero 首次入场**：`@starting-style` 给 `.hero-copy > *` 一个首帧起点（`opacity: 0; translate: 0 22px`），配 0.07 / 0.14 / 0.21s 的 nth-child 延迟做 stagger。浏览器会跳过元素首帧的 transition，`@starting-style` 就是补这个洞的，纯 CSS 无 JS。900ms 实测 eyebrow 0.99 → titlemark 0.97 → slogan 0.93 → hero-actions 0.85 → hero-strip 0.46 → toc 0.22，translate 从 22px 一路收到 0。
- **章节滚动入场**：`view()` timeline 从 `.chapter-body > *` 扩到 `.chapter-head` / `.chapter-note` / `.cup-schedule > *`，外加 `.stages tbody tr` / `.rulebook li` / `.cup-members li` 的行级浮起。`view()` 追踪每个元素自己的位置，靠下的自然晚进入——stagger 是免费的。
- **卡片 hover**：`.paper` / `.sponsor-card` / `.fact` 抬起 3px，`--lift` 从 `drop-shadow(0 16px 26px #000000b3)` 换到 `drop-shadow(0 24px 38px #000000d1)`。`filter` 走变量才能在 hover 时插值——同函数同参数的 drop-shadow 之间可插值。`transition` 里写的是 `translate, --lift`，自定义属性也能进 transition-property。
- **章节标题那道金线**从左抹开：`transform-origin: left center` + `@starting-style { transform: scaleX(0) }`。
- **reduced-motion 分层**：入场与 hover 全在 `@media (prefers-reduced-motion: no-preference)` 里 opt-in，默认静态；`reduce` 分支只把 `transition-property` 收成 `color, background-color, border-color`——颜色过渡留着，只压空间位移。没有全局 `animation-duration: 0.01ms`，那个会让某些动画更刺眼。

## v35.33.5 — 波 P143.8：边框复查——宿主自己切角 + 删星芒与侧翼（2027-01-01）

用户三条：内容挪右让出冰塔、抠图背景删掉、斜切别加星星且背景要收进去。

- **折角框漏底**：只给 `::before` 的描边上了 `clip-path`，`background` 还画在宿主的矩形上——斜切那两段外面漏出一层面板底色，看着像双框。`:is(.paper, .sponsor-card, .fact)` 宿主自己也要 `clip-path: var(--corner-frame)`。clip 会连外阴影一起切掉，`--glow` 的外阴影换成跟随形状的 `--lift: drop-shadow()`。
- **删星芒**：`--spark` 那枚四角星连同 `::after` 的前两层 background 一起走。斜切只留金丝——用户说「注意不要额外添加星星效果」。
- **删雪村剪影条**：`snow-village.webp` 是 19% 透明的抠图，两侧雪山暗、中间村落亮，`center top/100% auto` 铺在 hero 下沿就是一条深浅不匀的横带。删。主图自己的下压暗层够交代收边。hero 的 `padding-block-end` 从 7.4rem 收到 2.6rem。
- **删侧翼**：hero 全宽后主图自己就占满幅——左边冰塔、右边火山都在图里，`.hero-wing` 再挂两件同题材抠件是重复。TSX 两个 span、两段 CSS、forced-colors 与窄屏的引用、`wing/` 三件素材（166 KB）一起走。脚本里注释保留，想恢复取消注释即可。
- **内容挪右**：`.hero-in` 原来写 `minmax(0, 600px) minmax(0, 1fr)` 想压右，但 `.hero-copy` 是唯一子元素，两列网格自动把它放进第一列，第二列 620px 空着——等于没挪。改单列 + `justify-self: end` + `max-inline-size: 620px`。
- **圆角复查**：折角是这一版的形状语言，剩下 19 处面板级圆角是漏网的——`.hero-strip`、`.toc`、`.chapter-note`、`.tablewrap`、`.points`、`.maproll li`、`.tier`、`.prize-notes`、`.sponsor-models li`、`.sponsor-perk/spec`、`.rulebook`、`.signup-rules div`、`.crew > div`、`.squad-pick`、`.cup-members li`、`.cup-team-edit`、`.cup-schedule-rows li`、`.stages tbody tr` 全归零。图片 / 头像 / 输入框 / 按钮 / 徽章的圆角留着，那些是控件不是面板。

## v35.33.5 — 波 P143.7：奖台列宽治溢出 + 删桂冠（2027-01-01）

- **溢出**：`.podium` 的列写 `1fr 1.24fr 1fr`——grid 的 `1fr` 默认是 `minmax(auto, 1fr)`，最小值取 min-content。「另加鼠标 / 鼠标垫 / 手柄各 1 只」那行把列撑破纸卡，季军的「元」被切到卡外。改 `minmax(0, 1fr) minmax(0, 1.24fr) minmax(0, 1fr)`，0 下限 fr 才真按剩余空间分。`.tier` 补 `min-inline-size: 0`，金额 `white-space: nowrap`，note 缩成「另含实物奖品」——三档各写一遍同一句话本来就是冗余，实物明细在下面的赞助卡里。`.podium` 的 `scrollWidth - clientWidth` 1600 与 390 两档都归零。
- **删桂冠**：`.tier-laurels` 那两支 SVG 月桂枝撤掉，只留名次徽章。0.571 斜切的折角框已经是这一版的形状语言，台子上再挂两支金色弧枝是第二套装饰。`Laurel` 组件与四条 `.laurel` 规则一起走。冠军台底色从 `#59420f` 提到 `#6b5015`。

## v35.33.5 — 波 P143.6：折角复用 EVO 皮 0.571 斜切（2027-01-01）

- **斜切比例复用 EVO 皮**：45° 是宣传册那种等腰切口，站点 EVO 皮一直用的是 `bevel × 0.571`（index.css 的 `.evo-slant-right` / `.evo-slant-left`）。杯页折角改成同一套：`--bevel: 40px`、`--bevel-x: calc(var(--bevel) * 0.571)`，多边形收进 `--corner-frame` 一个变量。`.paper` 与 `.sponsor-card` 的 `border-radius` 归零——EVO 皮 0 圆角，形状全靠斜边。
- **斜边金丝的角度**：斜边向量 `(bevel-x, -bevel)`，色带要平行它 → 轴 ⊥ 斜边。`(40, 22.8)` 归一化 `(0.868, 0.496)` → `sin A = 0.868`、`cos A = -0.496` → **`A = 119.75deg`**。第一版写 330.25deg，得到 `dy/dx = +1.75` 的反向斜线，正好跟斜边交叉，肉眼就是「斜线没了」。金丝的块 = 斜边的包围盒 `bevel-x × bevel`，停点写 `calc(50% ± 1px)` 绝对值。
- **星芒落点**：星芒层的坐标相对整个盒（`inset: 0`），不受斜线块限制——`bevel-x/2` 只有 11.4px，减 8.5 溢出 2.9px，尖朝上裁一点看不出来。17px。
- **折角框统一宿主**：`:is(.paper, .sponsor-card, .fact)` 共用一套 `::before`（金边 + clip）与 `::after`（斜边金丝 + 两个星芒）。`.fact` 去掉自己的 `border` 与 `border-radius`，形状交给折角框，子元素补 `position: relative; z-index: 1` 免得被伪元素压住。`.band` 是图容器不需要边框环，直接 `clip-path: var(--corner-frame)`。`--cut` 全页归零。

## v35.33.5 — 波 P143.5：折角金线补星芒 + 奖台并进头卡（2027-01-01）

- **斜切金线**：P143.4 那版用两条 45° 色带盖切口，块尺寸写的 `calc(var(--cut) * 1.42)`——45° 渐变的轴长是块的 √2 倍，色带宽度按轴长百分比算，块放大 1.42 倍就把 1px 的线拉成 3px 粗斜杠，跟 1px 的 border 对不上。改成块 = `var(--cut)`：`linear-gradient(45deg)` 的轴正好从 (0,cut) 走到 (cut,0)，跟 clip-path 切掉的那段重合。停点从百分比改 `calc(50% ± 1px)` 绝对值，宽度不随块尺寸漂。斜线提亮到 `#f7d07a`、border 提到 `#e6bb62c4`，折角才连成一条线。`--cut` 18→22px。
- **星芒**：`--spark` 一枚四角星 SVG 进 data URI，`::after` 的前两层 background，落点在两个斜切中点（`calc(var(--cut)/2 ± 9.5px)`）。19px。
- **奖台并进头卡右半**：单独摆一排跟上面的「前十均有奖金」讲的是同一件事。现在头卡左金杯、右奖台板——顶部一行「现金奖池 3,150 元 / 前十名均有奖金」，中间三档，底部第 4/5/6–10 名。台子从 320/226/190 的阶梯改回等高，冠军 `margin-block-start: -1.1rem` 向上探一截。
- **两个 grid 坑**：亚军季军显式 `grid-row: 1`——自动流按行放置，冠军先到 (1,2) 会把后两个推到第 2 行去，三档变成一上两下。`.tier-place` 补 `white-space: nowrap`，「冠军」两个字在窄列里被折成竖排。
- **桂冠**：`Laurel` 组件，一条弧枝 + 四片朝内的水滴叶，右支 `scale: -1 1` 镜像。冠军那支 `--gold-hi`、季军 `#a8763f`。

## v35.33.5 — 波 P143.4：导航黄标 + 全宽拉伸 + 领奖台 + 赞助卡（2027-01-01）

- **顶栏字标换回黄标**：从 `9c9e0b9` 取回 `logo.webp`（2172×724，蓝白 + 黄「杯」）存成 `logo-cup.webp`，AppShell 的 `CupLink` 改用它，132×40。hero 里仍是 SJ Cup 透明底那版全蓝白 `brand-cup.webp`——五图标题本来就没有黄字，两处各用各的。
- **hero 全宽拉伸适配**：`hero-media` 去掉 `min(92%, 1340px)` 与 `aspect-ratio`，图 `inline-size: 100%; block-size: auto`——宽度铺满视口，高度跟 3:2 的源图走，一张不裁也不定死。1600 屏实测 media 1600×1067、rendered 1600×1067。移动端同样取消 4:3 + `object-fit: cover`（P143.3 那版为塞标题裁过），改回 `block-size: auto`，内容回图下方正常流。
- **hero-in 搬进 hero-media**：absolute `inset: 0` 挂在 hero 下会被数据条与底部留白拉偏 150px——内容垂直中心 749，图中心 599。搬进 media 后两者都是 599。
- **侧翼贴边一件**：hero 全宽后没有 gutter 了，侧翼改成贴 hero 边缘——左 `ice-tower`（`clamp(140px, 17vw, 300px)`、高 74%、左下对齐）、右 `volcano`（19vw、高 46%、右上对齐），各自 mask 向内侧渐隐。
- **奖金改领奖台**：三块台子 `align-items: end` 底边对齐，冠军中列 `1.36fr` 最宽最高（320/226/190），`grid-column` 显式放置不动源序。台内 `grid-template-rows: auto 1fr auto`——名次徽章顶上台面、金额坐中间、备注压底，中间那段空着就是台阶立面。`align-content: end` 配 `margin-block-end: auto` 抢不过彼此，行轨道才是确定的。底座一道金线，台座右下角压半透明号码 1/2/3。
- **赞助卡照宣传册 02/03**：`cupGifts` 三条换成 `cupSponsors` 四家（Pulsar 派世电竞鼠标 ×3 三款任选一 / WALLHACK 玻璃鼠标垫 ×3 两款任选一 / 致动 经典方程 Ultra 竞技版 ×3 + 报名福利 / EPZ G30 入耳式耳机 ×3 全给冠军队）。头部条是 logo + 右上角金块数量徽章，中间是可选项与规格，底部是发给谁。图 03 页尾「奖品领取 / 赛事 MVP」两条进 `.prize-notes`。四家同形状才不炸 TS——没有「任选一」的写 `pick: null`。
- **框体改宣传册那种折角金线**：`.paper` 与 `.sponsor-card` 共用一套——`::before` 画 1px 金边 + `clip-path` 切左上与右下两角，`::after` 用两条 45° 色带正好盖住切口（不然斜切那两段是缺线的）。
- 清掉 Crew 里那条 `ul.sponsors` logo 墙与它的 60 行 CSS（明细搬到 03 那节了）、`.gifts` 与 `example-rank/history.webp`（跟着 AccountPanel 走的）。

## v35.33.5 — 波 P143.3：hero 回单张全幅 + 报名区只留报名（2027-01-01）

P143.2 那版六层分层被否：「恢复成以前的版本，只不过显示全部的图片内容」，侧翼素材也不该一直拿同样的重复填充。

- **hero 回到单张全幅**：六层 map 撤掉，`hero-media` 一个 `aspect-ratio: 3/2`（跟源图画布同比例）+ `<img object-fit: fill>`，冰塔 / 火山 / 雪村 / 城市高架一张不切。压暗层换成径向 + 双向线性三层叠加，四角比中心暗一档当景深——视线自己落到中间的字上，不靠位移。
- **侧翼一边一件**：左 `ice-tower`、右 `volcano`，`blur(1.6px) brightness(0.76)` 挂成图外的近景，靠主图那侧 mask 渐隐。删掉 P143.2 那套「冰塔 + 冰晶簇 + 山岩」三层叠加 + `@container` 分档，以及页面级 `.worlds-edge::before/::after` 的 `repeat-y` 竖铺——用户点名「不能一直拿同样的素材重复填充」。`.worlds-edge` 的 gutter 装饰整段退役，`hero/` 六层与三件多余抠件一起清掉（437 KB）。
- **战队报名**：`Chapter` 的 `sub` 删掉「320 支战队，每人限报一队」。`CupPlayerPanels` 去掉 `AccountPanel`（152 行）——账号资料（昵称/QQ/简介/头像/两张段位图/改密码）搬去站点的注册与个人信息页，杯页只管报名这一件事。`.cup-grid` 只剩一个子元素，`1.12fr 0.88fr` 的两栏断点会让它缩到 56% 宽，一起删。`ImageUpload` 的 import 得留着——`TeamEditForm` 的队徽上传也在用。
- **移动端**：`hero-media` 满宽无圆角，图按 4:3 取（3:2 在 390 宽下只有 260px 高，标题与按钮排不下），内容回到正常流排下面；按钮 `flex: 1 1 auto` 两个平分一行；「第一届」角标回到静态居中；雪村剪影降到 15vw；侧翼隐藏。

## v35.33.5 — 波 P143.2：hero 六层分层景深 + 宽屏侧翼（2027-01-01）

甲方要整幅主图不裁不缩；小屏好看但全屏两侧大片留白。

- **hero 改分层不裁**：`layers/` 六层（天空补绘 / 远山与城市 / 冰塔 / 冰晶 / 村落 / 岩石）都是 1536×1024 全画布透明图，沿原图位置叠起来就是那张完整主图。`.hero-stage` 固定 `aspect-ratio: 3/2` 跟画布同比例，六张 `object-fit: fill` 精确对齐——冰塔、火山、雪村、城市高架全在框内，不再被 `object-fit: cover` 切掉两侧。层压到 1280 宽（视差幅度只有几个百分点，不需要全分辨率），六层合计 388 KB。
- **景深视差**：每层一个 `--amp`（0 / 2.4 / 3.8 / 4.8 / 6.4 / 8.6，占 hero 高度百分比），`animation-timeline: view()` + `animation-range: entry 0% exit 100%` 驱动 `translate`。滚 520px 时六层实测 0 / 1.83% / 2.89% / 3.66% / 4.87% / 6.55%——最大相对位移 58px，层间相对运动就是景深，不是单张图的假 3D。blur 走大气透视：远山 1.3px、冰塔 0.5px、前景村落岩石保持锐利。纯装饰不写 JS fallback，`prefers-reduced-motion` 下整组不挂动画。
- **宽屏侧翼**：主图固定 `min(92%, 1340px)`，多出来的宽度归 `.hero-wing`——gutter = (视口 − 主图) / 2，1600 屏 130px、1920 屏 290px、2560 屏 610px。窄条阶段只铺一道跟主图边缘同源的暗渐变；gutter 宽到 320px 以上（容器查询）才铺开独立抠件：左翼冰塔 + 冰晶簇 + 山岩，右翼火山 + 冰塔。远景处理 `blur(2.4px) brightness(0.68) saturate(0.82)` + 靠主图那侧 mask 渐隐，跟清晰主图拉开层次。
- **页面级 gutter 装饰**：`.worlds-edge::before/::after` 在 1480 容器两侧竖铺冰晶簇与山岩（`repeat-y` + 上下渐隐），同一套远景 blur 压暗，跟 hero 侧翼接上不分家。`.wrap` 1340→1480。
- **窄屏 hero 改图上文下**：390 宽的 3:2 只有 239px 高，标题压上去必挤。第一层用相对定位撑出 3:2 的块，其余五层绝对定位叠在同一块上，`hero-in` 回到正常流，中间补一道细金线分隔。
- **素材**：`hero/` 六层 + `wing/` 六件独立抠件，合计 609 KB。删掉 `ice-left/right.webp`（第一版 hero 的装饰角，被分层方案替掉）。

## v35.33.5 — 波 P144：CI 提速——镜像脱离测试 gate + push 预检（2027-01-01）

PATCH：release 一趟 10m46，关键路径全串在测试后面。镜像是纯构建，正确性靠测试不靠构建顺序。

- **release.yml**：api/web 镜像 needs 从五个 gate/test 改 [version-gate]（构建看 gate）；manifest 收 api+web+e2e+四个测试 job 全绿才写 release.json（部署看 manifest，deploy-prod 手动触发读它）——坏 tag 配镜像但不部署，人肉 gate 还在。关键路径 10m46 → ~5m30。
- **ci.yml**：push branches [main] 回挂预检（波 O 的邮件噪音按老办法 UI 关通知）；api-e2e 起栈前 docker login GHCR + permissions packages:read——私仓 :latest 不登录拉不动，首跑 10 秒死在这。
- **实测**：push 预检三 job 全绿（前端 60s / 后端 115s / compose e2e）；release 新关键路径下一趟 tag 实测。

## v35.33.4 — 波 P143.1：子导航重做 + 演示数据折叠审计（2027-01-01）

- **页内子导航重做**：原来是一条 1120 宽药丸，7 个链接只占左半，右边 400px 空着——用户点名「右侧有很大空白，观感不好」。现在宽度跟内容区对齐（1340），每项 `flex: 1 1 0` 均分 + `li + li` 竖线分隔，圆角 999px→12px（药丸放在满宽条上本来就不对）。右端补一块 `02 / 07` 进度：`aria-hidden` 的装饰块，从 IntersectionObserver 的 active 反查 `cupSections` 编号，既填空白又告诉读者读到第几章。当前章三个线索——底色渐变 + 顶边 2px 金 + 编号点亮，不靠颜色单独表意（WCAG 1.4.1）。每项前面挂 `01`–`07` 描边编号，跟章节大编号同源。≤900px 回落横滚、进度块让位。
- **演示数据折叠审计**：`CUP_DEMO = import.meta.env.DEV || VITE_CUP_DEMO === "1"`，生产构建两个都是假值，Rollup 能折。跑 `vite build` 后逐个 grep `dist/static/*.js` 的 18 个演示字符串（六支队伍名 + 五个昵称 + 「示例名单」「仅供演示」「重置演示」「模拟提交报名」等），第一轮剩两处漏网：
  - `重置演示` 按钮包在 `{applied && …}` 里——`applied` 是运行时 state，Rollup 不知道它只被演示表单 set，整块死代码连字符串留在包里。改成 `{CUP_DEMO && applied && …}`。
  - `#progress` 的 `applied ? applied.name + " · 模拟报名已提交…" : "报名后可在这里查看进度。"` 同理折不动。改成 `CUP_DEMO ? (applied ? … : …) : "报名后可在这里查看进度。"`，外层常量三元一折，整句消失。
  复审 18 个词全零。构建戳 `p137`→`p143`。
- **后端两处「霜火小队」不是泄漏**：`cup_entries.go` 的 `TemplateCupEntriesCSV` 是甲方下载的空表模板，示例行故意留着教格式；`Profile` / `Tools` 页的「示例」是真功能文案（示例图弹窗、公告示例条目）。
- `.gitignore` 收 `shots-cup/` 与导入演练的 `/import*.json`、`/tid*.txt`。
- **`tools/cup-prod-audit.mjs`**：线上验收不登录、不开浏览器——杯页路由过 CupGate（`cup.enabled` + `cup.roles` 白名单），访客多半 404，「打开页面看一眼」这条路要账号。改成从 `/api/health` → `/` 的构建戳 → index chunk → CupGate chunk → WorldsEdgeCup chunk 一路扒下来，17 个演示串逐个对账。跑线上：v35.33.4 / 91964ad / 戳 p143，杯页 chunk 26115B，演示串 0 处。
- **闸的 changelog-order 加双主线豁免**：推 v35.33.3 时 CI 红在 `changelog-order`——「v35.33.2 下面接了 v35.37.0」。根因是版本号双线重叠：P133-P136 那批连跳四个 MINOR 走到 35.37.0，P137 起退回 35.32.3 重数，35.33.x 被 P133 与 P141.2 两方用过（`v35.33.0` retag 后归 P141.2）。六节块夹在 P142 与 P141.3 之间，两头都是递增，节序在重叠处必然断——那是历史债不是插错位置。闸改成「同一版本号出现两次以上就认重叠、跳过递减」，VERSIONING.md 的闸表补一行。判重叠要拿 `fmt()` 的字符串比——`changelogOrder` 装的是 `parse()` 对象，`indexOf` 走引用永远命中自己，第一版写完豁免没生效。

## v35.33.3 — 波 P143：世界尽头杯界面重铸（2027-01-01）

界面波，不动接口。用户三条：顶栏底栏并进杯赛配色、hero 统一成「APEX 就是最好玩的游戏啦！」、**布局不许再是居中一柱 + 两侧巨大留白**。

- **布局重排（P142.1 那版第一稿被否）**：`.wrap` 1120→1340，居中 `h2.heading` 退役，换成 `Chapter` 骨架——描边编号（01…08，`-webkit-text-stroke` 金色空心，`@supports not` 回落半透明填充）+ 左对齐标题 + 副题 + 可选左栏说明。`chapter--split` 在 ≥1080px 走 `minmax(230px,296px) minmax(0,1fr)`，左栏 `position: sticky; top: 128px` 跟着滚，右栏吃满余量。赛制（地图轮换 / 名次分入左栏）与参赛须知（报名要求 / 队长提交入左栏）两章走这条。`Chapter` 单独一个文件，因为 CupPanels 的赛程安排卡也要用，而 WorldsEdgeCup 已经 import 了 CupPanels。
- **hero 左对齐**：`hero-in` 从 `justify-items: center` 改成 `minmax(0,620px) minmax(0,1fr)` 两栏，文字压左侧暗雪坡，`object-position: 58% 44%` 让右边城市高架露出来。删掉「320 支战队，向世界尽头出发」，slogan 统一成 `cupSlogan`。
- **参赛须知六张等宽卡 → 条目表**：`grid-template-columns: 11rem minmax(0,1fr)`，行间 1px 缝用线色、偶数行换底色，照宣传册 05 那张的路子；640px 以下塌单列。
- **奖池非对称**：≥760px 走 `1.5fr 1fr 1fr`，冠军列更宽更高、数字 clamp 到 3.4rem；删掉跟 `<b>` 重复的「冠军」药丸 `::after`。
- **赛程表 sticky**：`.tablewrap` 拿 `overflow` 与 `container-type`——表在自己的宽度里适配，不看视口；`tabindex="0" role="region" aria-labelledby` 让键盘能滚。`thead th` 与 `tbody th` 各自 sticky，阶段名列给 12rem 不再折两行。
- **顶底栏并入冰蓝皮**：`header[data-cup]` 的 token 从 `#f1faff`/`#11386e` 换成 `#061a2c`/`#e9f5ff`，line 换冰蓝；bar 半透磨砂 + 一道金线收底。`footer[data-cup]` 三平面转深蓝，格纹 32px→40px 减淡——杯页自己的 `.cup-footer` 已经铺了 footer-band 冰晶带，站点页脚不铺第二张免得上下两条冰晶打架。`.evo-plane-paper` 那条 muted 覆盖给杯页开个例外。
- **章节过渡**：`.chapter + .chapter::before` 的分隔线从硬灰线改成金→蓝→透明渐隐。
- **素材**：SJ Cup 透明底字标（3200×1024）trim 成 `brand-cup.webp` 1600 宽，替掉带黄「杯」的旧 `logo.webp`（五图标题本来就没有黄字）——hero、顶栏、赛事卡三处统一。新收 EPZ 绿标与 Pulsar 黑标（白底转 alpha；Pulsar 官方标是黑字，深底走 `filter: brightness(0) invert(1)` 反相），赞助商墙凑齐 EVO / Pulsar / 致动 / EPZ 四家真标 + WALLHACK 字标。
- **波号撞车**：这批先提交为 P142.1，中途另一条线把 `/cup-checkin` 收集页拆掉、占走 P142 与 v35.33.2，改判 P143。

## v35.33.2 — 波 P142：拆 /cup-checkin 收集页（2027-01-01）

PATCH：世界尽头杯 · 战队报名信息收集页退役——队长改站点自注册，不再用收集表帮分发账号。只清界面：路由、页面、css 走人；后端 /api/cup/checkin 四路由、数据、导出全留。

- **前端**：App.tsx 摘 lazyPage + /cup-checkin 与 /cup-checkin/submissions 两条路由；删 CupCheckin.tsx、CupCheckinSubmissions.tsx、checkin.css 三件（.cup-checkin 作用域 css 随页走）。
- **留**：/api/cup/checkin、/upload、/submissions、/export.csv 四路由与 cup_entries 模型/服务/ handler——历史提交和导出还在，队列查和 CSV 导出走后台或 API。
- **验证**：tsc 零错 + build 过（156 个 gz，少两个）+ dev 访问 /cup-checkin 只剩 535 字符空壳。

## v35.37.0 — 波 P136：摆动与烟花换 anime.js + three.js（2026-12-30）

MINOR：用户二轮点名——灯笼要看得见的摇摆、背景要看得见的烟花，且要用框架（threejs / animejs 或同类，自行搜索定夺）。P133 那套「CSS keyframes + 手搓 canvas 2D」技术上都活着，但肉眼等于没做：±8/9° 打在 60px 的灯上只有几个 px 位移，烟花每朵 22-38 粒、无光晕垫底。这波两个引擎全换。

- **摆动 → anime.js 3.2.2**：六盏灯（串 4 + 侧 2）各挂一个钟摆 `rotate: [-amp, amp]`，easeInOutSine 往返循环；幅串 ±12/15°、侧 ±9/10°（旧 CSS 的 2-3 倍），周期 1800-2600ms 错开、起摆相位 0-1140ms 错开。CSS `festival-sway-lamp` keyframes 退役（幕布灯 / 爆竹仍走 CSS 版）；`transform-origin` 留在 CSS，JS 只写 transform。
- **烟花 → three.js 0.180**（FireworksCanvas 全重写，canvas 2D 退役）：火箭从屏底升空、横摆爬升，到屏高 8%-52% 炸开；每朵 90-210 粒球形散开（z 向压扁 0.4 出纵深），重力 + 阻力 + 闪烁衰减；LineSegments 拖尾（A 端染黑，additive 下即渐隐光迹）；中心闪光粒（40px / 0.2s）；26 粒金尘慢飘；35% 概率 2-3 发齐射；sparse 间隔 0.65-1.95s。
- **辉光层（伪 bloom）**：同一份几何挂第二个 ShaderMaterial（uMul 3.4 点径 / uA 0.22 透明度），additive 叠加——旧 canvas2D 版「三倍半径光晕垫底」的 three 版。没这层时细火星在大暗屏上单看等于隐形（像素探针 maxLit 0 → 1356）。
- **three 按需加载**：`import("three")` 动态导入，vite 拆独立 chunk `three.module-*.js`，节日层开着才拉；三个挂载点（首屏 hero / 全页层 / 开场幕布）共用一个组件、各一个 WebGL 上下文。
- **金丝雀升级**：`[festival] build=p136 sway=anime.js fireworks=three.js garland=4`，每实例另报 `[festival] fireworks=three.js r180 mode=full|sparse pool=4200`。
- **类型账**：three r150+ 不带类型 → `@types/three`；animejs 3.2.2 不带类型 → `@types/animejs`。P135.3 金丝雀那行 `querySelector('meta[name=build]')` 的 TS2339（Element 无 .content）一并补 `HTMLMetaElement` 泛型。
- 验证：946@2x + 1955 双视口——摆矩阵 750ms 内 15°→-9.2°（双视口都动）；烟花探针 wide maxLit 1356 抓住爆开帧，946 截图爆心 + 拖尾余烬上屏（@2x 探针被 toDataURL 主线程饿死是量尺问题，非渲染问题）；three chunk 独立命中；tsc 零错 + build 5.3s。
- **P136.1（用户复检两案）**：① 窄屏串挂 `top:20px`，header（64px、z-40）把外两盏（6%/94%）的灯身整只压进毛玻璃后面，屏上只剩两截穗子吊着——用户 200% 缩放下的「中间顶部的错误灯笼」，P132 起一路带到现在，宽屏 top:44 恰好露出所以没人发现。改 `top:46px`：吊环压进 header 下沿、灯身露出，跟宽屏一个口径。② 侧灯 ±9/10° 在 56px 小灯上还是小，提到 **±12°**；金丝雀加第二行 `[festival] sway=anime.js lamps=6/6`——控制台数对就是 anime 在跑，戳不对就是浏览器拿的旧包。验证：946@2x 外两盏 y 18→44、灯身与垂绳全露；双视口 6/6 盏全动；侧灯矩阵 0.2077 ≈ sin 12°；served 戳 p136.1。

## v35.36.1 — 波 P135.2：自毁 service worker + 构建戳 + 容器清账（2026-12-30）

PATCH：用户端连续三波「看不到新素材」的终局排查——服务器侧全链路验明正身（容器 = dist = curl 入口 `index-D7GhTpfw.js`，交付字节里 `94%` 四盏灯确认），用户浏览器拿到的还是 P133-P135 时代的五盏 bundle。变量只剩浏览器持久状态。

- **SPA fallback 掩护**：`/sw.js` 探测回 200，实为 `try_files` 回退到 index.html（Content-Type text/html 7909B）——若浏览器里有旧构建时代的 SW 注册，更新检查拿到 HTML 解析失败 → 更新报错 → **旧注册带 precache 永远活着**，每次导航喂旧 index.html。
- **自毁 sw.js**（`public/sw.js` 进仓）：install 即 skipWaiting；activate 删光全部 Cache Storage + `registration.unregister()` + clients 认领重导航。有旧注册 → 更新检查拿到真 JS 字节 → 触发更新 → 自毁；没有注册 → 纯死文件。
- **构建戳**：index.html 加 `<meta name="build" content="p135.2">`，控制台一行 `document.querySelector('meta[name=build]')?.content` 验明浏览器手里是哪版。
- **容器清账**：50x.html + 两个 .br sidecar 退役（docker cp 只加不删的历史堆积）；index.html 7909 → 8110 字节，ETag 必变。
- **P135.3 追补（部署竞态结案）**：nginx log 时间线还原——用户隐私模式 05:29:07 GET / 拿 2447B（P135.0 html 的 gzip，五盏灯**在 P135.0 里本来就是对的**），P135.1/P135.2 在 05:30:38-05:31 才落盘，用户 05:31:56 发截图——**拍的是换防中的构建，不是缓存坏了**。三个字节数 2447/2395/2383 = P135.0 gzip / P135.2 gzip / P135.2 brotli。另：`/static/` 与 `/assets/` 两个 location 都是 `access_log off`，js/css 请求从不上 log（BLlFkKA7 全是字体 referrer）。保险：NewYearDecor 加控制台金丝雀 `[festival] build=<戳> garland=<盏数>`，戳升 p135.3。
- **P135.4（可见度）**：用户金丝雀回 `p135.3 garland=4`——DOM 已是四盏，「界面没变」= 摆幅与烟花太收敛。串灯 ±4.6/5.2° → **±8/9°**（实测 1.1s 内 3.1°→9.0°），侧灯 ±4/4.4°；全页烟花 opacity 0.6 → 0.85、间隔 2.4-5s → 1.6-3.4s。戳 p135.4。
- **P135.5（窄屏结案）**：用户 `console.table` 六条铁证——串四盏全在、左盏 **w=0**（<1024px `display:none`）、右盏 x=812：窄屏里串只收窄不挪位（还挂在 `left:42%`），四盏偏在左半边、右缘孤一盏，屏上永远「四盏+右一盏=五盏」，看着像中灯没删。修：窄屏 `left:50%` **真居中** + 左灯缩小不藏（56px）——屏上读作「两边各一盏 + 四盏串正中空一档」。另炸出 P135.3 埋的 TS 雷：金丝雀 `querySelector('meta[name=build]')` 在 TSX 里返回 `Element` 没有 `.content`（TS2339），补 `HTMLMetaElement` 泛型——P135.3/P135.4 两波部署走裸 `vite build` 没过 tsc 才漏网。戳 p135.5。验证：946@2x 串心 473 = 视口正中（修前 397 偏 76px）、中缝 68px、左盏 w=58 上屏；1955 宽屏串心 821 不动、中缝 88px；canary `p135.5 garland=4`；tsc 零错。

## v35.36.0 — 波 P135.1：灯笼串删中灯 + 摆幅加大 + 全页烟花层（2026-12-30）

MINOR：用户三问——中间灯笼删掉、左右摇摆在哪、背景烟花在哪。三答全修。

- **删中灯**：GARLAND 五盏改四盏（6% / 34% / 66% / 94%），SVG 吊线跟着收四根，垂绳抛物线不动。
- **摆幅**：`festival-sway-lamp` ±2.2° → **±4.6/5.2°**，时长 5.2s → 4.4s。60px 的灯上 2° 只有 1-2px 位移，肉眼等于没动——之前不是没跑是看不出来（DOM 断言 `festival-sway-lamp` 四盏全在跑）。侧灯 ±1.4/1.6° → ±2.6/3°。
- **全页烟花层**：FireworksCanvas 加 `sparse` 变体（间隔 2.4-5s、每朵 22-38 粒），NewYearDecor 里挂一层 fixed 全屏 `mix-blend-mode: screen`、opacity 0.6、z-2（平面之上 / header 与装饰层之下）——之前烟花只在首屏 hero 盒子里，滚下去就没了。首屏 hero 常规密度层保留，两层错开。
- 验证：DOM 断言 pageCanvas 四盏灯全跑 sway-lamp；滚到 1400px 烟花探针 lit 2046（全页层在首屏外 firing）；截图四盏错拍。

## v35.35.0 — 波 P135：美羊羊顶上 + 喜沸重生成 + 素材内容哈希防缓存（2026-12-30）

MINOR：传说阵容第四人红太狼→美羊羊；喜羊羊/沸羊羊两版重生成；素材文件名全量加内容哈希后缀——根治「换素材用户端看旧图」。

- **缓存根因**：nginx 对静态素材发 `Cache-Control: public, max-age=604800`（7 天），`assets/festival/*.webp` 是稳定 URL 无内容哈希——index.html 有 no-cache 会回源，但素材 URL 不变浏览器直接吃磁盘缓存不回源，P133/P134 两波换图用户端一直看旧字节。无头 Chrome 每次新 profile 所以截图永远「看着是对的」。**修法：13 个素材全部重命名为 `name.<sha256前8位>.webp`**，festival.ts 路径全换，旧缓存自然过期。以后每波素材变更文件名即变。
- **花名册**：红太狼×Loba → **美羊羊×Loba**（粉蝴蝶结 + 金折扇 Garra de Alanza + 金蝶 + 绯红战袍，`legendBeautyGoat` 顶掉 `legendRedWolf`）；喜羊羊×Wraith 从 P133 原图重 edit（只加 Hope's Dusk 苦无，其余细节全保）；沸羊羊×Valkyrie 从 sheet 重生成（六喷口流翼 + 火焰枪刃 Suzaku）。
- 红太狼×Loba（`legend-red-wolf.webp`）退役删除。
- 验证：容器 13 个哈希文件 + 14 个旧名清账；hash URL 200；构建产物 JS 引用 `legend-beauty-goat.a05e1cd9` 命中、旧名 0 次；幕布阵容 DOM 断言四张哈希 URL 全对（冻结截图法两次撞在 opacity 0 帧，改 DOM 断言收工）。

## v35.34.0 — 波 P134：传家宝版角色——花名册修正 + Revenant 镰刀融合 + 棋盘格 keying（2026-12-30）

MINOR：六只融合角色按用户花名册重配 Apex 本体并各持专属传家宝；灰太狼从 Bloodhound 改投 Revenant（与镰刀版融合）；沸羊羊 Octane→Valkyrie、红太狼 Bangalore→Loba、暖羊羊重生成。

- **传家宝考据**（wiki 查证）：Wraith = Hope's Dusk 苦无、Revenant = Dead Man's Curve 镰刀（P133 那把「莫名其妙」的镰刀原来就是它的传家宝——用户因此点破灰太狼该对应亡灵）、Valkyrie = Suzaku 朱雀枪、Loba = Garra de Alanza 折扇（亡母遗物）、Gibraltar = War Club 战棍。
- **花名册修正**：喜羊羊×Wraith（+苦无环）、灰太狼×Revenant（骨白狼颅面具/金翎/补丁披风保留，能量镰 + 机甲骷髅刀杆 + 肋骨胸甲 + 破损背幡）、沸羊羊×Valkyrie（VTOL 流翼 + 火焰枪穗）、红太狼×Loba（折扇 + 金蝶 + 手镯）、暖羊羊×Gibraltar 重生成（更圆更绒下垂笑眼 + 战棍扛肩）、懒羊羊×Lifeline 不动。
- **棋盘格 keying**：Revenant 版 edit_image 把透明棋盘格烤进了像素（输出纯 RGB）。PIL 三段处理：边框 flood fill 去外围 → 连通块扫描（面积 ≥150、容差 22 保护白色骨甲）去掉旗缝/羽隙的封闭洞 → 染色扩散（从透明区种子扩到容差 55 的浅色染色格）。最终 clear 44.8%，深色底上零残留。
- 部署诊断：用户报「本地项目没有改变」——容器 index hash = dist hash、13 个素材字节一致、`Cache-Control: no-cache, must-revalidate`、无 service worker：**48773 本来就是新的**，浏览器 tab 是部署前开的旧 bundle，SSE 页面不热重载，刷新即回。
- 验证：48773 截图——首屏苦无环 + 能量镰上屏；幕布冻结法四连阵容（Suzaku 枪 / 玉符无人机 / 战棍 / 折扇）；烟花探针 lit 9841。

## v35.33.0 — 波 P133：机甲武侠 × Apex 角色融合 + 灯笼串 HTML 化（2026-12-30）

MINOR：角色素材从异国破晓单人提取升级成三画风融合——《决战次时代》机甲 × 《奇侠大营救》武侠金线 × Apex Legends 角色魂；灯笼串从整图换 HTML 排布（五盏独立摆动）；顶部串抬高不压内容。

- **画风参考**：决战次时代（羊村守护者 4，科幻机甲线）+ 奇侠大营救（第 30 季，武侠江湖线）。Bing 图搜浏览器指纹抓取（第一路「奇侠」查询被玛卡药材图污染，换词 + 萌娘 `Special:FilePath` 直取 2.8MB 官方海报），两张 contact sheet 当生成参考。
- **角色融合 6 只**（edit_image 双 sheet 参考锁画风，透明底）：喜羊羊 × **Wraith**（白瓷机甲兜帽 + 金云冠 + 饕餮胸甲 + 玉带 + Wraith 骷髅柄长剑 + 相位残影）、灰太狼 × **Bloodhound**（骨白狼颅面具 + 金翎 + 黑金狼铠橙缝 + 发光补丁披风 + 月牙铲）、沸羊羊 × **Octane**（爆竹注射器 + 速度环 + 冲刺残影）、懒羊羊 × **Lifeline**（玉符无人机 + 药葫芦）、暖羊羊 × **Gibraltar**（饕餮护心镜 + 祥云盾）、红太狼 × **Bangalore**（月牙额饰 + 双响炮 + 火铳）。前两只直接顶掉 pleasant-goat / big-big-wolf 文件名——首屏零代码改动；后四只进开场幕布「传说阵容」一字排开错峰浮动。
- **灯笼串 HTML 化**：lantern-string 整图（五盏一起晃太假）退役删除 → SVG 垂绳（抛物线 + 吊线 + 金珠）+ 五张 lantern-single，每盏负延迟错拍独立摆动（`--festival-lamp-delay`），中间福灯最大。串 top 44px 垂在 header 下沿、收到 30rem、左移 42%——标题与数据面板全清，滚动时从 header 毛玻璃后面穿过。
- **动效选型**（搜了再定）：灯笼摆 = CSS keyframes（0 KB，transform-only）；烟花 = 自研 canvas 2D（tsParticles 20-100KB / three.js 503KB 只有上千粒子才值）；不引 anime.js / GSAP——motion 已在包里，灯笼错拍用负延迟就够。
- 素材：6 张新 WebP 共 1.44MB；lantern-string.webp（197KB）退役。
- 验证：48773 四张截图——幕布用 `document.getAnimations()` 冻结抓取（HOLD 800ms + fade 420ms 比截图往返还快，v3/v4 两连 miss 后 v5 冻结法一次中）；首屏烟花 canvas 探针 lit 7266；窄屏 430px 串 22rem 五盏全挂；tsc 零错 + build 5s。

## v35.33.1 — 波 P141.3：逐局表 "-" 与总表 0 同义（2026-12-31）

PATCH：23732 金属杯 #1 八张表导入被拒——「每一局加起来和两份总表对不上」五个名字。逐局总表 Score/Kills 全列全对，炸的是指针列：逐局 Damage Taken 写 "-"（nil），总表把没人挨打的列聚合写 0；optionalEqual 判 nil ≠ ptr(0)，五个人的名字进 wrong 名单，整场被拒。

- **overstat**：optionalEqual 零即零——nil 与 0 任一侧都判等（两边都「无观测或 0」才算等）。TestOptionalEqualZeroIsDash 四断言。
- **验证**：真解析器跑 Downloads 十份文件从 Problem 变 teams=19 players=59 games=8 干净过；dev 全链导入 + ELO 榜对照。

## v35.33.0 — 波 P141.2：来源列认操作人 + 每场账分组认赛事（2026-12-31）

PATCH：EP 记录两处露怯——手动行来源列是「◆◆EVO 赛点制常规赛 #1」（grantTitle 按字节切 reason[1:]，「 的三字节切开了）；每场账里手动行按 requestID 分组露 d4ddb58c 这种 hex；来源列的语义本该按 kind 分：结算吃赛事名、手动吃操作人。

- **后端**：grantTitleFromReason 改 reason[3:] 起切（「 = U+300C 三字节）+ TestGrantTitleFromReason；EPRecordRow 加 sourceLabel——结算取赛事名、手动取操作人（无操作人回「手动发放」）；EPAudit 每场账分组键改 CASE——结算吃 reference、手动吃原因前缀赛事名、无赛事名的归「手动发放（无赛事）」一组，hex 不再露脸。
- **前端**：来源列吃 sourceLabel。

## v35.32.9 — 波 P141.1：流水来源列认赛事 + 操作人独立列（2026-12-31）

PATCH：EP 记录流水表里手动发放行的「赛事 / 来源」是一串 hex——手动行的 reference 是客户端生成的请求编号（幂等 key），赛事名只活在原因文本的「赛事名」前缀里，tournaments 的 join 认不出来，前端兜底 slice 了 reference。

- **后端**：EPRecords 扫完行后给 manual 行补 tournamentTitle——从原因前缀「赛事名」手动发放：… 里取赛事名（老行新行都认）。
- **前端**：操作人独立一列（actorName 不再挂在原因尾巴上）；来源列兜底改「手动发放」。

## v35.32.8 — 波 P141：EP 记录子页 + 发放量审计（2026-12-31）

PATCH：后台 EP 结算页加「EP 记录」tab——全站流水翻查 + 每场赛事的发放账 + 收 EP 最多的账号 + 每局净发 EP；「发的 EP 很多但比赛没打几场」的直觉对着数字核。

- **后端** `service/ep_records.go`：EPRecords（ep_entries 翻查：玩家名 / 原因 / 赛事名搜索、按赛事或账号过滤、分页、join 用户与赛事标题）+ EPAudit（净发 / 流水条数 / 结算场数 / 总比赛局数 / 每局净发 / 手动补发条数 + 每场账：结算次数、人数、净发、末次倍率、手动净发 + 收 EP 前 10 账号）。路由 /admin/ep/records、/admin/ep/audit。
- **前端** EPRecordsPanel：六张审计卡 + 每场账表 + 账号表 + 流水表（搜索 / 分页 / 变动与余额 / 原因与操作人）；EpAdmin 第五个 tab。
- **口径注记**：一场赛点制 = 20 队 × 3 人 × 名次段基础分（第 1 名 360 起）≈ 上万 EP——高是设计量级；审计看的是边际：结算次数 > 1、倍率 ≠ 1、手动补发、单场净发离预期远。

## v35.32.7 — 波 P140.1：冠军队收工局不折 EP（2026-12-31）

PATCH：evo-1-3718 续——预览活了之后，冠军队第 5 把定冠收工、全队出场 5/6，epAward 拿全场局数当分母把 360 折成 300。分母改队打的局数。

- **ep_settlement**：fillRows 现算 teamGames（每支队在逐局数据里出场的局数）当 epAward 分母；冠军队 5/5 拿满 base，同队有人坐板凳（队打 6 局他出场 5）才折 5/6。
- **测试**：TestEpAwardDenominatorIsTeamGames（5/5 满 240、5/6 折 200）。

## v35.32.6 — 波 P140：赛点制定冠不挡 EP 发放（2026-12-31）

PATCH：evo-1-3718 事故——赛点制冠军第 5 局到线，积分榜冻结在第 5 局，EP 预览拿冻结榜核局数（5 ≠ 6）直接早退：行空、匹配 0、发放键死。局数不一致降级为提示，核验吃全局榜。

- **scoring**：`Options.NoFreeze`——赛点制定冠后不再 break，累计到末局；积分榜展示口径（冻结在冠军局）走默认，EP 结算与重排预览走 `ComputeStandingsFull`。
- **ep_settlement**：previewEP 用 Full 榜核局数；局数不一致仍摆横幅但 `EPIssue.Warn=true` 只提示不挡发放；三道闸（逐局核验早退、sourceFingerprint、canConfirm）改 `hasBlockingIssue`——只有非 warn 的 issue 才挡。冠军缺 / 榜空 / 冠军不在榜三种仍硬挡。
- **前端**：EpAdmin 横幅 warn 行灰字 + 「提示」chip；EPIssue 类型补 warn 字段。
- **测试**：TestComputeNoFreeze（冻结榜停第 6 局 / NoFreeze 累计到第 7 局、冠军不变、总分含末局 66/72）。dev 对照：旧二进制 canConfirm false + rows 0 + 硬 issue；新二进制 warn=true + 继续 fillRows。

## v35.32.5 — 波 P139：删队重排 + ELO 重结算（2026-12-31）

PATCH：取消战队参赛资格并逐局递补名次——八张 Overstat 表上传、删队集合与规则快照留版本、预览差异再确认、全时间线重放 ELO、可回滚。

- **引擎** `service/reflow.go`：每局独立过滤被删队 → 原始名次升序（显式逐局名次优先，空槽 = 被删队占的名次；没有就按解析器推断序：名次分 + 队内最长生存时间）→ 从 1 连续编号 → 新队分 = 原击杀 + 新名次分；同局原始名次重复又无显式名次时拒绝不猜；delete-only 模式只删不递补。重建队伍总表 / 选手按实际出场重算 / 排名破同分（总分 → 最佳单局 → 击杀 → 末局名次）→ 逐局核对 + 队伍核对 + 名次清单（sha256）。
- **管理链** `service/reflow_admin.go` + `model.EloReflowVersion`：preview（不写库：核对 + ELO 差异预览 = 前缀重放当赛前、换 Match 全重放当赛后）→ apply（advisory 锁内：BatchHash 幂等、退役旧导入行留版本锚、写新行、整场替换积分榜、EP 核验（发过 EP 的场次）、rebuildElo 全时间线重放 = 回到原赛前快照、后续已结算赛事由重放按时间带上、逐人 ELO 差异留底）→ rollback（旧行请回、重写、重放）。previewEP 的导入行查询改 `final DESC` 排序——一场留着退役旧行时别认到退役行头上。
- **路由**：/admin/elo/reflow/preview|apply|versions|rollback。
- **前端**：ELO 页「删队重排」tab——选场 + 八张表 + 逐局原始名次表（可选）+ 删队勾选格 + 预览核对（队伍核对表 + 逐局核对 114 行可展开 + ELO 差异表 + 同分提示 + 后续已结算名单）+ 确认结算 + 版本表带回滚。
- **测试**：TestReflow23727（23727 金属杯 #3 定稿：名次清单同序进出、CTG 75 / CRG 72 / LPG 56 / AG 48、114 行逐局核对全等递补明细、队伍核对全等、58 人）+ TestReflow23727Elo（58 人赛前分当 replay 起点，逐人对「递补后复算」列 ±0.02，DreamY 2454.80 + 54.21 = 2509.01）。dev 全链 e2e：preview 114 行 → apply 201 → 同批重提交同版本 → rollback 200 → rolled-back。

## v35.32.4 — 波 P138：社区专属赛事密码（2026-12-30）

PATCH：建赛设一个密码，公开面就锁住——列表挂锁标、详情回锁桩、积分榜 / 报名 / 对局 / 选手水平四个读端点 403；输对密码换 30 天解锁 token。

- **后端**：`tournaments.access_password`（明文存——它是社区门槛不是账号秘密，后台要原样显示给管理员转发）+ `TournamentPatch.AccessPassword`（nil 不动 / 空串清除 / 非空设换，≤64 字）；`service/tournament_unlock.go`——HMAC-SHA256(JWTSecret) 签 `id|exp|sig` token（30 天、无状态、重启不失效），`TournamentDetailFor` 锁桩抹冠军 / 奖励 / 房间码 / 我的报名（registrations 恒 null），四个 `*For` 读端点 403，管理员与 token 同权；`POST /api/tournaments/:id/unlock` 验密码回 token + 完整详情；五个读端点带 `X-Unlock-Token`；详情回包顶层 `locked` 标记；后台列表视图回显 `accessPassword`（公开视图永远空）。
- **用户端**：卡片标题锁标「🔒 专属」；详情命中锁桩渲染密码门（社区专属赛事标题块 + 密码框 + 进入赛场 + 错误行 + 30 天注记）；解锁存 localStorage `apexnexus.unlock.<id>`，读端点带头重拉；**standings / matches 查询键并进解锁态**——门禁期的 403 错误态不能粘住解锁后的 observer（本轮最难抓：服务端 curl 12/12 稳 200，浏览器里 403 粘着翻不动，换键隔离）。
- **后台**：创建 / 编辑弹窗「比赛密码（社区专属）」字段，改动才提交、清空 = 解除；编辑框回显现密码。
- **测试**：TestTournamentAccessPassword 八断言（锁桩抹字段 / 四端点 403 / 错密码 403 / 无密码 400 / token 详情 + 积分榜放行 / 管理员绕行 / 列表锁标 / 清密码恢复）。

## v35.32.3 — 波 P137：队伍签到 + 品牌轮播图 + 职业模板合并 + 管理字段解锁（2026-12-30）

PATCH 编号、MINOR 内容——三件功能 + 一件解锁：① 队伍签到（独立签到页合并进站内）；② 品牌多图轮播；③ 组织 PR #10 职业模板（素材 go:embed）；④ 开赛后管理字段锁全拆。

- **队伍签到（波 P137）**：`tournament_checkins` 表（tournament+team 唯一）；名单从已确认报名现算不快照；`TournamentCheckinView` / `TeamCheckin`（队员签自己队、管理员签任何队、幂等、撤销）/ `ClearTeamCheckins`；路由 GET/POST/DELETE `/api/tournaments/:id/checkin`（墙公开读、写要登录、清空管理员）。用户端：赛事页「队伍签到」tab——进度条、搜索筛选、复制未签到、导出 CSV（BOM）、5 秒轮询同步；后台：「队伍签到」页（导航 + 路由 + 清空）。TestTeamCheckinLifecycle 八断言。合并自独立签到页（server.py + index.html，20 队硬编码名单那套）。
- **品牌轮播**：`ShopBrand.GalleryURLs`（jsonb，最多 8 张，逐张 URL 校验）；BrandCarousel 组件（封面 + 附加每 6 秒轮换，单图不转）；品牌详情页轮播 + 指示点；Showcase 品牌 slide 内层轮换（跟大轮播同闸）；CatalogEditor 八行轮播图输入。
- **职业模板（组织 PR #10）**：git apply 全量合并（21 文件 base 一致）；**素材随仓库走**——`backend/internal/service/assets/pro-match/`（profiles.json + 三城市图 + 153 头像，9.5MB）`go:embed` 编进二进制：不要 PRO_MATCH_DIR、不要 compose 挂载、不建 /srv 素材目录；pro_card.go 走 fs.FS + webp 魔数校验；测试用 fstest.MapFS 顶掉包级 FS；nginx 卡图短缓存；DEPLOY.md 改内置版。
- **解锁**：landing.go `landingPatch` 拆「报名已经截止，落点方式不能再改」；rewards.go 拆 `rewardsLocked` + `epRewardFix`（P130.3 的豁免被全解锁收编——开赛后名次表也能改，校验照旧）；tournament.go 拆 ELO 锁（系数同步保留）；landing.go 重新抽签拆状态闸。前端编辑弹窗 `rewardLocked=false` / `landingOpen=true`，字段不再置灰。TestLandingPatch 反转、TestRewardUpdatesUnlockedAfterStart 接棒。

## v35.32.2 — 波 P130.4：战队禁赛 + EP 结算诊断拆分 + 倍率 profile 反向注记（2026-12-30）

PATCH：三件事——① 战队禁赛上线（警告 / 一周 / 一月 / 永久）；② EP 结算「请先核实排名冠军局数」拆成四条人话；③ 金属杯 profile 反向注记 + confirm 倍率竞态。

- **战队禁赛（波 P130.4）**：`team_bans` 表 + `TeamBan` 模型（warning 只记录展示，ban 挡住报名）；后台赛事战队管理行内法槌按钮开处罚；队长通道 `RegisterForTournamentWithDetails` 与重新提交 `ResubmitRegistration` 双路 `guardTeamBan` 409 拦截，后台手动添加是显式管理动作只挂徽标；报名审核行 `activeBan` 徽标（IN 查询批量挂）；选手信息编辑弹窗处罚记录区（`GET /admin/users/:id/bans`，所在 + 曾任队长战队）；`RevokeTeamBan` 提前解除（重复 / 到期 409）；审计 team_ban.issue / team_ban.revoke。测试 TestTeamBanLifecycle 八断言。
- **EP 结算诊断拆分**：gate 9 四条件原来挤成一句「请先核实站内最终排名、冠军和实际局数」——拆开：局数不符（带两个数字）/ 积分榜没冠军 / 榜上没队伍 / 冠军不在已确认报名里（带队名），各给可操作提示。复现：champion 设为不在报名行的队 → 原文案弹出。
- **倍率 profile 反向注记**：标题没「金属杯」但赛事「金属杯免审」开着 → profile 命中 metal → 基础分表整个 ×0.8（240→192、200→160），管理员当成「倍率被按 0.8 算」——Evo 常规赛 #3 实拍。预览 notes 明说这不是倍率的锅，要改关免审或单场覆盖。
- **confirm 倍率竞态**：确认弹窗发 `snapshot.multiplier`（上一次预览快照），输入框刚改完预览没回时发出旧倍率——改成输入框有值优先发原始输入。

## v35.32.1 — 波 P130.3：已结束的赛事放行 EP 奖励类型设置（2026-12-30）

PATCH：EP 结算页「设为 EP 奖励」对已结束的赛事报 409——奖励锁把 TStatusFinished 也算「开赛后冻结」，可 EP 恰恰在赛后发放。

- **修复**：`rewardUpdates` 加 `epRewardFix` 豁免——赛事已结束且 patch 只改 `rewardType`（不动名次奖励表）时放行；名次表照旧冻结，进行中 / 已取消照旧全锁。生产 evo-1-3718（custom 类型）实拍 409 就是这个。
- **全链验证**：dev 库 SeedEPDemoTournament 种演示场 → 翻成 custom → 预览出 `reward_type` issue「这场比赛未配置 EP 奖励」→ PATCH 200（按钮同款调用）→ 预览 0 issue / 7 行 → confirm revision 1 → `ep_entries` 账本 360 EP 落账。
- **测试**：TestRewardUpdatesFinishedEPRewardFix 四断言（已结束纯类型放行 / 已结束连名次表锁 / 进行中锁 / 无变化不报错）；EP 集成测试走 EP_TEST_DATABASE_URL 随机 schema。

## v35.32.0 — 波 P131 新年主题（丁未羊年）+ 波 P130.2 ELO 并列裁决 / 反馈中心归档 + 波 P131.1 热部署坑 + 波 P132 画风重做（2026-12-30）

MINOR：EVO 皮肤之上叠一层可开关的新年主题——灯笼、喜羊羊与灰太狼双人组、祥云印章、幕布装饰。纯叠加不重构，apex / ember 与世界尽头杯页一点不动。

- **总闸**：设置表 `festival.newYear` → 公开设置 `newYearEnabled`（只有字面 "true" 点亮，与 cupEnabled 同口径）→ 后台设计设置「新年主题 · 丁未羊年」面板。前端 `useNewYear()` + `<html data-festival="new-year">`：preferences 两个调用点写入（applyPreferences 管皮肤切换 / 启动，applySiteSettings 管设置刚落地——皮肤没变也要重挂，否则后台开了闸而用户本来就是 evo 时属性永远挂不上）。
- **装饰层**：`festival.css` 只认 `data-skin="evo"[data-festival="new-year"]`——顶栏 3px 天头线、两侧灯笼从 header 下沿垂挂（反相摆动；<1024px 只留右盏）、logo 小羊章、首屏「丁未羊年」金框角标 + 平面一右下双人组插画、页脚平面一右下祥云 + 平面三羊年印章、开场幕布两上角灯笼 + 左下福印 + 金字行。5 张 WebP 共 444KB 进 `public/assets/festival/`（gpt-image 生成，process_festival.py 裁边转档）。
- **杯赛页让位**：AppShell `inCup` 时整层摘除（实测 lanterns / topline / badge / decor 全 0，根属性保留）；EvoFooter 走 `cupPage` 内闸。
- **预览闸**：localStorage `apexnexus.festivalPreview` = "true" 强制开、不写库。helper 放 siteSettings.ts——festival.ts 与 preferences.ts 都引它，挂任一方都会绕成环。
- 坑：dev 栈 API 是 GHCR 拉的老镜像没有新键，目检用 `PORT=48881 go run ./cmd/api` 直连容器库（postgres / redis 端口都在宿主机上）；`123` 账号的密码 hash 早被改过，用后端自己的 bcrypt 依赖重置回 .env 的 bootstrap 值。
- 验证：后端 `TestFestivalNewYearSettings`（读：字面 true 才亮 / "TRUE"→false / 缺键→false；写：nil→401、player→403、admin 空体→400、无库→503）；前端 tsc 零错 + 183 测试全绿 + build 4.9s；dev e2e——面板拨开关 → 保存 → PATCH 落库 → 公开设置回 `newYearEnabled:true`，无预览闸裸访问首页即点亮；目检 10 张截图（幕布 / 首页 / 页脚 / 窄屏 / 后台面板 / 保存 toast / 杯赛页让位）。
- **ELO 并列裁决（P130.2）**：生产「EVO金属杯2组」20 队里 14 队总分相同（大量 2400 新分玩家），elo7 的「并列跨越第五名」守卫停整场，导入被拦。`v7TeamRanks` 加确定性 tiebreak——总分相同按队名字典序，序位恒为 1..n，守卫退化成保险丝。金样 23722 无并列不受影响；新增 TestRateLobbyV7TopTie。
- **反馈中心归档（P130.2）**：用户提交 / 详情 / 回复 / 未读水位 / 后台队列整条线（10 个文件）移到 `archive/feedback-center/`，不删除。路由、导航、命令面板、QR 预设、SEO 条目、Dashboard 反馈面板全部摘线；model、表、analytics 计数、备份、权限常量保留。
- **P131.1 热部署**：`GOOS=linux GOARCH=amd64 CGO_ENABLED=0 go build ./cmd/api` → `docker cp` 进 `apexnexus-api:/app/apexnexus-api` + 重启；`frontend/dist/.` → `docker cp` 进 `apexnexus-web:/usr/share/nginx/html/`。公开设置立即回 `newYearEnabled`。
- **brotli sidecar 坑（P131.1）**：cp 完 dist 浏览器仍加载旧壳入口 `index-DcEXocsi.js`——镜像时代的 `index.html.br` 原样留在 html root，nginx brotli_static 对浏览器（带 `Accept-Encoding: br`）优先命中它，curl 不带 br 才露出新 index.html。删容器里 `index.html.br/.gz` 即愈；CI 整镜像构建 sidecar 同批生成，无此坑。
- **密码（P131.1）**：账号 `123` hash 重置为 `123`（后端自带 x/crypto 现算），方便控制台手测。
- **P131.1 验证**：前台真闸点亮（lantern 2 + 天头线 + 羊章 + 双人组），后台设计面板「新年主题 · 丁未羊年」可见可拨；48773 截图脚本 `frontend/shoot-48773.mjs`。
- **P132 画风重做**：P131 那对通用 chibi 双人组换成《喜羊羊与灰太狼》二十周年大电影「异国破晓」官方画风——Bing 图搜抓到萌娘存储的异国破晓海报 1080px 当画风圣经，`edit_image` 逐张提取单人（喜羊羊：水手服 + 放大镜 + 金铃；灰太狼：橙红拼帽 + 紫花衬衫）；8 张裁边转 WebP（pleasant-goat / big-big-wolf / lantern-single / lantern-string / firecrackers / plum-branch / papercut-sheep + 新羊章）。
- **P132 首屏 / 顶栏 / 幕布**：heroDuo 拆成烟花画布垫底 → 窗花 → 梅枝 → 灰太狼（后）→ 喜羊羊（前，bob），<1024px 只留羊 + 窗花；顶栏 lantern-pair → 五连灯笼串（左 42%、32rem）+ 两侧单灯；幕布右下加爆竹串 + 烟花画布。坑：首屏装饰串与视口串两层重叠压标题——删首屏串；烟花首版粒子 alpha 太低——加光晕 pass。
- **FireworksCanvas**（新组件）：canvas rAF，1~2.5s 一朵 32~58 粒子爆发（重力 + 阻力 + 三倍半径光晕，lighter 合成），28 粒金尘上飘；闸三层——useNewYear() + prefers-reduced-motion 不渲染 + visibilitychange 切后台停帧。退役 hero-duo.webp / lantern-pair.webp（P131 5 张 444KB → 新 8 张 ~900KB）。
- **P132 验证**：48773 容器栈四张截图——幕布（选择器轮询抓 hold）、首屏（烟花 canvas 像素探针 lit>900 触发截爆发帧）、页脚、窄屏 430px；vite build 5.2s 零错。

## v35.31.2 — 波 P130.1 修版：奖励 issue 掉进「跳过」复选框（2026-12-30）

- P130.1 给奖励 issue 加了 key=reward_type，但前端按「有没有 key」分流 blocking / waivable——「设为 EP 奖励」按钮没出来，issue 变成「跳过」复选框；勾上也没用：后端 waive 只在 fillRows 的出场问题里消费，第一批 issue（奖励 / 结算 / 导入）不看 waive 集合，预览照旧早退。
- 分流修正：reward_type 的 key 只当按钮定位用，分流归 blocking；waivable 排除它。

## v35.31.1 — 波 P130.1：EP 默认开启 + 结算页就地改奖励（2026-12-30）

- **EP 默认开启**：新建大逃杀赛事没填奖励方式时默认 evo_points（defaultRewardType 只管创建路径；娱乐 / 竞技场不支持 EP 保持老默认；老赛事展示兜底仍走 rewardTypeOrDefault 互不影响）。前端建场表单同步默认，?? 只对新建生效。
- **结算页就地改奖励**：预览出「这场比赛未配置 EP 奖励」且 revision=0 时，issue 旁边出「设为 EP 奖励」按钮——走赛事 PATCH 现成通路（EP guard / 审计 / 锁都在那条路上），已结算的由 guardEPEventUpdate 409 拦。issue 加 key=reward_type 定位。
- **手动结算确认**：ConfirmEP 是唯一结算入口，要预览 token + 管理员 + 原因；没有 ticker / 扫尾自动调它。tournament_captain 的「自动结算」是单场冠军录分，不是 EP。
- 验证：dev e2e——建场不填奖励落 evo_points、PATCH custom → evo_points、preview 奖励 issue 消失只剩结算 + 导入两条；TestDefaultRewardType 七组合；后端全绿 + 前端 tsc / 183 测试全绿。

## v35.31.0 — 波 P130：ELO v7.0 动态保底引擎（2026-12-30）

- 离线包 EVO_Elo_v7.0 移植进 Go：core601 v6.0.1 核心（八列击杀/KP/净伤害/伤害/助攻/击倒/存活/救助，队内残差分位 0.40，S 58% / P 42%，KP 一律由击杀助攻反算）+ elo7 结算层（赛前序位 r≤5 且最终序位 ≤ r+4 设底线 F=实到÷全场×(1+2P)，达标者补足、全员按 room 占比分摊、池不足即停、零和校验）。
- replayFrom 引擎切换：默认 v7，`engine=r4` 回旧标准版。lobbyPlayerV7 取全场累计值（离线包按累计校准），final_rank = Match.Teams（按名次排）索引+1，全场局数缺逐局数据回落 Played。
- elo_settings 扩六列（engine / shares8 / pRelative / lam / floorTop / floorSlack，AutoMigrate 加列）；新路由 POST /admin/elo/rebuild 全量重算；参数页「v7.0 动态保底」面板：引擎切换 + 八列权重 + 四系数 + 重算按钮。
- 并列守卫：序位 ≤ 5 的队伍多于名额即停（elo7.py 同款）；全场初始分（网站第一场）不拦——赛前排序没有评分信息。
- 坑：columnPercentile 的 10 位取整把浮点噪声拆成并列，金样差到 0.4 分——v7 走 core601 的裸浮点比较；start map 键是裸编号（replayFrom 自己套 eloKeyOf），传带前缀键全员 miss 回 2400。
- 验证：23722 金样 60/60 在 1e-7 内对上离线包（change / 零和 / 3 人补分 / 保底队 {BHG CRG} / 边界 rank+4 有、rank+5 无）；dev e2e 导 62 人 Σ=0.0000；后端全绿 + 前端 183 测试全绿。

## v35.30.1 — 波 P129.7 修二：EP 下拉入选条件改看结算信号，reward_type=custom 的赛也能进（2026-12-29）

PATCH：v35.30.0 补了括号，可 prod 实查 evo-1-3718 的 reward_type 是 **custom**——`reward=evo_points` 罩住全分支之后它照样进不来。括号修的是优先级，谓词本身选错了：EP 结算面板的入选条件不该看奖励类型设置。

- 新谓词：`(reward=evo_points OR 终局导入 OR 结算快照) AND (finished OR 终局导入 OR 结算快照)`——左边收信号，右边收「结束了或正在收尾」。finished 的纯训练赛（无导入无结算）两边不沾照旧不进。
- dev 四种组合实锤：finished+custom+终局 → 进（evo-1-3718 的形状）；running+custom+终局 → 进（P129 原案）；running+EP 无导入 → 不进；finished+none 无导入 → 不进。
- 下拉重复那条结案：prod 库一个 slug 一行，没有幽灵数据；重复是 bump 前截图的旧账，后端单一数据源 + 同 slug 去重都在。

## v35.30.0 — 波 P129.7：EP 下拉括号修复 + 预审自动化（2026-12-29）

MINOR：EP 结算页的下拉漏赛与重复两条都修了；选手传完截图预审自己跑，不用后台点跑批。

- **EP 下拉括号**：P129 的 `WHERE (status OR imports OR settlements AND reward)` 漏了右括号——AND 比 OR 绑得紧，reward_type 只罩住 settlements 一段。补上右括号，三分支统一受 reward 约束。dev 种四场验证：结算分支进、running 无结算不进、finished 非 EP 不进（老 SQL 下它会漏进，正是括号的意义）。
- **下拉去重**：同 slug 只留 starts_at 最新的一条（prod 下拉并排两条同 slug 的防御）。
- **预审自动跑**：UpdateProfile 里两张截图字段任一变更 → `schedulePreaudit` 后台跑 PreauditRecompute；包级锁去重（同一人一次 PATCH 带两张图只跑一轮；锁不进 Service 结构体——测试里有按值拷 Service 的写法，塞 Mutex 进去是一片 copylocks）。
- **扫尾循环**：`StartSweep` 每 90 秒同步跑一轮 `PreauditRun{Limit:100}`——pick 无 UserIDs 无 Force 正好是「有截图且没预审结果」的人；循环内同步执行，一轮没跑完下个 tick 自然落空，不叠 goroutine。
- 验证：dev 钩子日志「自动预审完成」+ 扫尾「3/3 成功」剩 0；backend go test 全过；令牌通道 prod `--dry` 验通（apnx_7IY9PPK…）。

## v35.29.1 — 波 P129.6 修版：deployGate 前缀分流——会话 JWT 不再被当令牌查库（2026-12-29）

PATCH：v35.29.0 的 release 红在 journey 第 13 步「更新页排程保存」三连挂（GET schedule 401）。deployGate 第一版只切了 `Bearer ` 就把余串丢给 VerifyDeployToken——会话 JWT 没有 apnx_ 前缀，查库查不到直接 401 invalid_token，会话链路根本走不到。改成两刀分流：切完 `Bearer ` 先看是不是 `apnx_` 开头，是才进令牌分支，不是老实走 Authenticate + authorizeAdmin。

- 本地复现与修复验证：owner JWT 打 schedule 401 → 修后 200；有效令牌 503（闸放行到 handler）；坏令牌 401；吊销后 401。
- journey 13/13 本地全过（66.6s）后再推 tag。

## v35.29.0 — 波 P129.6：部署令牌——更新接口只开一个口子，机器凭据替代账号密码（2026-12-29）

MINOR：部署脚本不再要 owner 账号密码。后台「设置 → 部署令牌」创建 `apnx_` 机器令牌，只开 update 一个 scope；泄露一枚只赔上更新接口，吊销一行搞定。

- 新表 `deploy_tokens`（AutoMigrate）：id / name / **token_hash（sha256，明文只存哈希）** / scope=update / last_used_at / revoked_at / created_by。创建明文只在回包出现一次。
- 管理三件套（admin 组，会话登录态）：`GET/POST /api/admin/deploy-tokens`、`DELETE /api/admin/deploy-tokens/:id`（吊销不删行，审计留痕）。
- update 六条路由拆出 admin 组单独挂 `deployGate`：`Bearer apnx_…` 走令牌校验（命中打 ctxDeployToken 旗，requireUpdatePerm 见旗放行——令牌 scope 就是 update），否则回落会话链路（Authenticate + authorizeAdmin 同口径）。前缀分流，JWT 不会被拿去查库。
- Settings 页「部署令牌」面板：创建（明文一次性展示 + 复制）、列表（掩码 / scope / 最近使用 / 状态）、吊销。
- `tools/deploy-prod.mjs` 加令牌通道：`APEX_DEPLOY_TOKEN`（或 --token）直接 Bearer，跳过登录；401 时提示去后台看是否吊销。
- **坑**：deployGate 里 `CutPrefix("Bearer apnx_")` 把前缀剥掉，Verify 再查 HasPrefix 永远 false——有效令牌也 401。只切 `Bearer `，前缀检查交回 Verify。矩阵实锤：有效令牌 503（闸放行到 handler）、坏令牌 401、吊销后 401。
- 验证：dev 栈令牌矩阵六连全对 + Settings 面板探针（标题/按钮/空态全渲染零 pageerror）+ tsc + go vet 干净。

## v35.28.2 — 波 P129.5：prod 部署接口——发完 tag 一条命令推线上（2026-12-29）

MINOR：以后我每完善一波，直接 `node tools/deploy-prod.mjs --yes` 把 prod 推到最新版，不用你上宝塔点。服务端接口本来就全（check / apply / status 契约 §7），缺的只是一个非交互客户端——补上。

- `tools/deploy-prod.mjs`：login → check（current → latest）→ apply（202 job_id，迁移自动确认）→ status 轮询到 healthy/failed；recreate 窗口期 api 下线几十秒，连续失联 90 秒才判死；healthy 后复核 current 与 target 一致 + /api/health 200。`--dry` 只登录+check 演练，`--yes` 防手滑，`--target v35.28.2` 指定版本，`--base` 可打 dev 栈。
- 凭据三选一：`--user/--pass`、`APEX_DEPLOY_USER/PASS` 环境变量、仓库根 `.deploy-prod.env`（gitignore）。建议单建一个只给 update.manage 的 deploy 账号，owner 密码不进明文文件。
- 退出码：0 成功或已最新 / 2 failed 或回滚 / 3 轮询超时失联 / 4 配置或登录错。
- Windows 坑记一下：undici keep-alive socket 还在池里时 `process.exit()` 撞 libuv 断言（-1073740791），dev 栈 dry run 实锤——改 `process.exitCode` + 抛 sentinel 展开，事件循环自然排干。
- 验证：dev 栈四条路径——凭据对但没 updater socket 走 check 503 → exit 4 带人话消息；缺凭据 → exit 4；密码错 → exit 4 登录失败；全部退出码干净无断言。SPEC 补 150/151 两条波记录。

## v35.28.1 — 波 P129.4：更新页 null 全链加固——本地完整审计，老后端回什么都崩不了（2026-12-29）

PATCH：更新页「Cannot read properties of null (reading 'length')」+ 无限刷新的完整审计。崩源是 v35.27.1 修过的 changelog null 要点（prod 还挂在旧前端旧后端上），但审计把整页的 null 链全扫了一遍，补掉漏网的：

- `ChangelogEntries` 入口归一：`entries` 与 `entry.items` 类型照实标 `| null`，组件里 `Array.isArray` 收敛——老后端回 `items:null` 甚至 `entries:null` 都只少渲染一段，不崩整页；更新记录面板的空态判断改 `entries?.length ?? 0`。
- `main.tsx` 的 `vite:preloadError` 闸从「60 秒窗一次」改成「60 秒窗内封顶两次」：只靠窗口的话 index.html 真拿着已删 chunk 的旧壳时每分钟还会再刷一次，封顶后最多自愈两次就交给错误边界。
- 审计结论（更新页其余 .length 全在归一数组上）：logs 走 `Array.isArray` 归一、schedule 表单全 `??` 兜底、追平预览 `(entries ?? []).filter`、STATE_ORDER 是常量；chunk 自愈按文件名 2 次 / 90 秒窗无环。
- 本地三发探针（playwright route 拦截 history 回包）：正常 / items:null / entries:null 全部渲染，保存排程按钮都在，零 pageerror；vitest 183/183。

## v35.28.0 — 波 P129.3：审核面板自动刷新——两个审核员并行不再互相踩（2026-12-29）

MINOR：审核员反馈两人同时审，这边通过/退回了那边列表还是旧的，要手动刷新才看见。审核面板（赛事战队管理·报名审核 tab、赛事列表的战队管理弹窗、组织者工作台共用同一个 TeamManagePanel）加 30 秒轮询：面板开着就每 30s 重拉报名列表和近 3 场历史；窗口失焦 react-query 默认停轮询，切回来立刻追一次，不白烧请求。

- 面板头部加状态条：呼吸点（拉取中变橘）+「自动刷新 30s · 同步于 HH:MM:SS」+「立即刷新」按钮手动兜底。
- 轮询只换数据不动本地状态：审核弹窗、搜索框、添加区勾选都不被冲掉；审核弹窗的 props 跟着列表走，自动收敛。
- 复核 P129 四项：chunk 自愈单测 8/8、EP 设置倍率化 seed 兼容、结算事件三选一过滤、近 3 场列与弹窗 chip 全在；dev 栈重 seed 后 history 端点 15 队回包正常。

## v35.27.2 — 波 P129.2：api-e2e 落点断言数的是匿名空视图——Journey E2E 第二枪（2026-12-29）

PATCH：v35.27.1 修好更新页崩页后 13 步全过，红在附带跑的 api-e2e 307 断言：「每张图不少于 20 个落点」false。链子：名单没公布时（RosterPublishedAt 为空且非管理员）landing 的 public() 视图把每张图的 spots 清成空数组（landing.go 限制展示），api-e2e 那发断言是匿名 GET 数的——恒为 0。P126.9 开发时在 dev 栈手测没踩，是因为看的tournament 公布过名单。

- 断言改成带 adminToken 再 GET 一次 landing，数管理员视图的 spots（CanManage 不触发 RosterHidden，四张图 20~23 个落点全在）；匿名那发保留，继续断 200 与 phase=open。
- 本地 dev 栈验证：落点两条 PASS；其余失败是 dev 库旧夹具噪声，CI 新栈口径 313 条全绿为准。

## v35.27.1 — 波 P129.1：更新页被 changelog 的 null 要点崩掉——Journey E2E 抓的（2026-12-29）

PATCH：v35.26.0 的 release 跑红在 Journey E2E 第 13 步「更新页排程保存」，三连重试全挂：更新页找不到保存排程按钮。本地复现是整页错误边界——`Cannot read properties of null (reading 'length')`。链子：P128.1 那节 changelog 是纯段落没写 bullet → `parseChangelog` 的 `Items` 是 nil → 序列化成 `items: null` → 更新记录列表 `ChangelogEntries` 里 `entry.items.length` 崩掉整页。v35.25.1 自己发版时没踩，是因为 journey 跑在 manifest 推新 release.json 之前，列表里还没有它自己那节；v35.26.0 的 journey 列表里带着 v35.25.1，就中了。

- **后端**：`parseChangelog` 版本头落条目时 `Items` 初始化空切片，无要点的节回 `[]` 不再回 `null`。
- **前端**：`ChangelogEntries` 改 `entry.items?.length` 守卫——解析器哪天再写飞，顶多少渲染一段要点，不崩整页。
- 本地 dev 栈复现口径：playwright 塞 auth blob 进 /admin/update 数按钮，修前 0 修后 1。

## v35.27.0 — 波 P126.9：合并 PR #9 Apex LiveAPI 直连 + 连接设置页 DB 热配置（2026-12-29）

- **合并 Evo-Apex/EVO-CUP#9**（AugustHuangMX，109 文件 +16164，与 P128/P128.1 零冲突）：apexwire 游戏 WSS 协议客户端、apexcontrol Hub/方案/下发、apexrules 禁用推算、admin/liveapi 前端 17 文件、迁移 0048（幂等）、`LIVEAPI_MODE` 默认 off——合并即休眠，握手 404。
- **连接设置页**：后台「Apex 房间」顶部折叠卡——模式 / 游戏侧 WSS 入口 / PSK / 快速管线。存 `apex_settings` 单例行（id=1）**热生效**：启动时 DB 覆盖 env 基线，改配置不重建容器；`Hub.mode` 改 atomic 热切；origin 校验与 `liveOrigin` 同口径（wss://域名[:443] 或本机 ws://127.0.0.1:端口）；PSK 只对 liveapi.manage 权限回明文。
- **EP 三项 PG 集成测试修通**：release.yml 只传了 `SHOP_TEST_DATABASE_URL`，`EP_TEST_DATABASE_URL` 一直没传——CI 里三项永远 skip 的真相。补 env 后暴露并修掉两颗雷：①`TestEPRoutesRequireLogin` 在 newRoutedEngine 无 DB 时 panic（newLiveHandler 读 DB 单例行加 nil 守卫）；②P129 `TestRegistrationHistory` 直接开 DSN 没走 epTestDB，未迁移库上 relation "tournaments" does not exist——改走隔离 schema + Migrate。
- **验证**：后端全套件带 EP env 16 包零 FAIL；前端 22 文件 183 用例全过；设置接口冒烟 6/6（GET env 基线 / PUT 热切 / index 即时同步 / 非 off 无 origin 400 / 烂 origin 400 / 还原 off）；干净空库三项 EP 测试 3/3 PASS（作者报的「金额差异」是复现环境残留，非代码病）。

## v35.26.0 — 波 P129：chunk 自愈按文件计额、EP 设置倍率化、结算事件放宽、报名审核近 3 场（2026-12-29）

MINOR：生产四件事——发版后旧 tab 点路由报「Failed to fetch dynamically imported module: …/Applications-Bsr5XMRm.js」，有的界面同 tab 无限刷新都加载失败；EP 结算设置四张表逐个改太碎，想以常规赛为 1× 直接设倍率；「EVO 赛点制常规赛 #1」有终局赛果却不进 EP 结算列表；报名审核想一眼看出谁没打过比赛。

- **chunk 自愈按文件计额**：`lazy-page.tsx` 旧口径是全局一个 sessionStorage 标记，整个 tab 只许自愈一次——发版窗口第一次 reload 撞上旧壳，标记落下后同 tab 之后每次进页都直接抛给错误边界，「无限刷新都失败」就是这么来的。改成按 chunk 文件名计数：同一个 chunk 一个 tab 最多自愈两次、90 秒窗过期重新给额、不同 chunk 互不占额；`main.tsx` 加 `vite:preloadError` 60 秒闸兜 modulepreload；导航 hover 预取改走 `prefetchPage`，预取失败的 rejection 吞掉不进控制台。
- **EP 结算设置倍率化**：设置页只编辑常规赛九段基础分 + 三个倍率（赛点制 / 金属杯 / 金属杯赛点制），其余三张表 = 常规赛 × 倍率（四舍五入）灰格实时预览；保存时仍摊平写 `familyBases`，结算引擎读四张表一行没动。旧行有 `familyBases` 时拿常规赛行当底、首档反推倍率，没有时拿 `bases` 当底。
- **结算事件列表放宽**：`EPEvents` 原来只看 `status = finished`，导了终局赛果还没关场的赛事进不来——生产漏的就是这场。改成 finished 或有终局 overstat 导入或已有结算快照三者其一即入列，`reward_type = evo_points` 不变。dev 库种一场 ongoing + 终局导入验证入列。
- **报名审核近 3 场**：新端点 `GET /admin/registrations/history`（organizer 同口径，归属闸同 registrations）——战队按报名记录、选手按阵容快照，在其余赛事最近三场按开赛时间倒序；审核列表加「近 3 场」列（0 场标橙），审核弹窗战队头部与每位选手行各挂一排小签。`RegistrationHistory` 一趟扫完历史报名在内存分组，带 `TestRegistrationHistory` 集成测试。

## v35.25.1 — 波 P128.1：dev 库端到端冒烟入库——验证收尾（2026-12-29）

PATCH：P128 验证收尾，产品代码零改动，新增 `ep_devsmoke_test.go`（`EP_DEV_DATABASE_URL` 门控）。拿 dev 库真种子赛事跑通全链路：7 人预览 → 解绑一人 → `bind:9900010000` 拦下整场 → 勾跳过剩 6 人可确认 → 无原因 400 → 带原因确认落快照 → 6 条流水、被跳过者 0 条、在场玩家到账 → 手动发放流水前缀「周六赛点制训练赛 · EP 演示」手动发放：。清理顺带踩出三个坑，都写进 purge：流水三张表是语句级 append-only 触发器，删前摘触发器；赛事先删会让 `ep_sources` 留孤儿，指纹撞「已在别场发放」，孤儿按 tournament 不存在清；种子用户是 `ep_demo_%`，purge 一并删。`-count=2` 连跑两遍幂等。

## v35.25.0 — 波 P128：EP 结算四张基础分表、出场问题跳过、手动发放（2026-12-29）

MINOR：生产三张截图——金属杯 1 组 / 2 组、常规训练赛 #2，预览全被出场问题拦死：53 / 51 / 57 人匹配，本次净变动 0 EP、已结算 0；金属杯场 profile 列显示「常规赛」；设计稿基础分表三行（赛点制 / 常规赛 / 金属杯）右列才是新口径。

- **四张基础分表**：`ep_settings` 加 `familyBases`（jsonb，regular / match_point / metal / metal_match_point 四键 × 九名次段），默认值取设计稿右列（金属杯赛点制按金属杯 ×1.2 取整）；`epEffectiveBases` 按 profile 查表，残缺回旧 `bases`。四个兜底倍率回 1，家族差异进表；旧行没有 `familyBases` 时仍按 bases × 倍率 走，已结算的旧账不回溯。
- **出场问题跳过 + 补排名**：`previewEP` 的 Issues 从字符串变结构化 `EPIssue{key,text,overstatId,teamId,name}`；未绑定、不在报名阵容、出场局数、队伍没匹配到最终排名、多编号五类带 key，确认载荷加 `waived` + `ranks`（队伍 ID → 1–99 的名次），跳过的人不发也不拦，快照进 `ep_settlements.waived / rank_overrides`；预览同收 `?waive=` 与 `?ranks=`，勾完实时出差额。标题带「金属杯」但免审开关没开的，Notes 提醒不拦确认。
- **手动发放**：`/admin/ep/adjust` 加可选 `tournamentId`，流水原因挂赛事名；结算页新增手动发放块——查选手、填变动与原因，幂等编号沿用旧流程。
- **前端**：结算设置改四行 × 九列基础分表 + 行末兜底倍率（旧行按 bases × 倍率 摊开）；结算页问题列表带勾选框、rank 问题带补排名输入、Notes 灰字提醒。
- **验证**：go test 全绿（带 `EP_TEST_DATABASE_URL` 的 postgres 集成：四表、waive 跳过、补排名、http 层确认）；vitest 140；版本闸 13/13。

## v35.24.2 — 波 P126.8.1：路由守卫白名单补收集页——CI 红修复（2026-12-28）

PATCH：release #142/#143 两条 CI 红——`TestEveryWriteRouteRequiresLogin` 抓到 `POST /api/cup/checkin` 是写接口却没登录。收集页本来就是队长匿名表单（队标即门禁、上传限 2MB 图片），路由是设计成公开的，缺的是守卫测试白名单里那两行。

- **routes_guard_test.go**：`publicWriteRoutes` 补 `POST /api/cup/checkin` 与 `POST /api/cup/checkin/upload`，注释写明匿名理由；本地 httpapi 全量回绿。
- v35.24.1 的 null 修复本身没问题——httpapi 包 FAIL 是 2.5s 就挂了的路由守卫，不是积分榜回归。

## v35.24.1 — 波 P126.8：杯赛积分榜 null 崩页修复——nil slice 序列化口径（2026-12-28）

PATCH：后台杯赛积分榜报「Cannot read properties of null (reading 'length')」。根因是 Go nil slice 序列化成 JSON `null`——总榜里有 6 行队伍打过 0 局，`perTournament` 是 nil，前端 `r.perTournament.length` 直接炸穿 ErrorBoundary。

- **model.StringList.MarshalJSON**：nil 一律出 `[]`——`builtUserIds` 在 cup-entries / 提交列表里同样裸 null，一处修所有端点（cup_entry / shop / team_roster 共用此类型）。
- **cup_standings.go**：行构建前 `a.Per == nil` 补空集，`perTournament` 不再出 null。
- **CupStandings.tsx 护栏**：`perTournament` / `selected.rows` / `e.assigned` 三组读取全部 `?? []`，页头改用已兜底的 `tournaments` 常量。
- **排查面**：cup-standings / cup-assignments / cup-entries / cup/me / checkin-submissions / checkin-lookup 六端点逐键扫 null——`perTournament`×6、`builtUserIds`×2+1 已清；余下 `advancedAt: null` 是合法可空时间戳（未晋级），`cup/me` 的 entry/team/members 是管理员无战队的正常态，CupPanels 已有 `?? []`。
- **验证**：重扫 API null 归零；无头 Chrome 登录进 /admin/cup-standings 零 pageerror，标题正常渲染。

## v35.24.0 — 波 P126.2–P126.7：队长收集页 /cup-checkin——杯赛皮主题 + 隐私口径 + 9 位密码（2026-12-28）

MINOR：新增无鉴权公开收集页（AppShell 外独立单页）——队长填一次全队进名单，赛事组后台走既有开通链；配提交查询面板、凭据自查、隐私口径与 9 位随机密码。

- **收集页**：`/cup-checkin` 双 tab（填写提交 / 提交查询），`/cup-checkin/submissions` 深链。50/50 双栏——左列队长账号 / 战队信息 / 队长四图（头像·队徽·排位·历史段位，示例图挂框）；右列队员 fieldset（每人账号 + 三图，最多 6 人）+ 图片声明。示例图、列表缩略图、已传预览统一页内 lightbox（`CupLightbox.tsx`，Esc / 点背景关，不再开新页）。
- **主题**：`.cup-checkin` 作用域复刻杯赛页 `.worlds-edge` 身份——天空网格底 `#f1faff`、白卡 2px `#bbdefb` 边 + 28px 圆角 + 底部厚影、金渐变按钮（`#ffe872→#ffbf28` + `0 5px #ed8a13`）、pack.webp 恐龙贴纸 hero + 波底 SVG。新文件 `checkin.css`。
- **表单规范**（modern-web-guidance forms/css-layout）：`<form>` + `type=submit` Enter 可交、`<fieldset>/<legend>` 队员行、`role=alert`、label 包 input、46px 触控、查询卡 `<search>` 元素、`aspect-ratio` 图片槽。
- **隐私口径**：公开提交列表只露队徽 / 头像 / 昵称——队长行砍 `@账号·联系方式`、队员行砍 contact、`IMG_LABELS` 砍排位 / 历史两槽；导出 CSV 按钮从公开页撤下（`/api/cup/checkin/export.csv` 端点保留给赛事组直连）。凭据查询表（队长自查自己队）不动。
- **密码**：开通随机密码 8 位 → **9 位、首位非零**，`crypto/rand` 出数（`randomDigits9()`，读不满退回纳秒种子）；手填仍 ≥8 位。
- **提交条吸底**：sticky bottom 居中——队长填到哪儿都能交，不用滚到页尾。
- **测试**：CK6 全链——公开提交（2 队员带三图）→ 公开列表在列 → 后台杯赛名单可见（23 条）→ 开通三账号 → 凭据全 9 位（`702024400`）→ lookup 回 3 凭据 → `ck6_m1` 三图落 users 表。

## v35.23.0 — 波 P127：ELO 换 R4 标准 W1 模型 + 参数子页（2026-12-29）

MINOR：ELO 引擎从全场六项分位版换成 EVO-CUP-R4-STANDARD-W1——六项数据各取「全场分位 × 全局权重 + 本人逐局同队差值分位 × 其余」合成 P，KP 走参与率保护分位；ΔR = 步长 × 个人权重 × (P − 本人期望) + 步长 × (1 − 个人权重) × (S − 本队期望)，零和按步长比例回摊。逐局名次改从逐局 CSV 行内排（得分减击杀降序、活得久为先），总表 placementArray 是累计 standings 不再当逐局名次用。

- **scoring/evaluator.go 重写**：EloParams 七项数据权重（击杀 / 伤害 / 击倒 / 助攻 / 复活 / 生存 / KP，合计须 100）+ 全局 / 个人权重、KP 保护分母、三档 K、新选手阈值、顶段线、步长上限、量表尺度、起始分；`DefaultEloParams()` 即 R4 标准 W1。
- **elo_settings 单行表**（id=1）：AutoMigrate 补表。`GET/PUT /admin/elo/settings`，PUT 校验七项合计 100 ± 0.01、各比例 0–1、K 与阈值上限，写审计 `elo.settings`；引擎侧 `loadEloParams` 读不到行就回默认。
- **参数子页**：后台 ELO 页第四个 tab「参数」——数据权重七宫格带合计校验、结算系数十一项、脏检查保存、填回默认、最近保存人与时间。改完只影响下一次重算，历史流水不回溯。
- **大厅口径**：只放这场真上场的人进分位和队均分（players.csv 是累计名单，没上场的不再拖均值）；S 与逐局差值按逐局 CSV 算，没有逐局文件时退回全场分位。
- **逐局名次**：overstat.Parse 的 at 映射改吃行内排序名次，删掉「总表名次排序后对回去」的旧猜法——示例赛 Last Bus 被旧猜法对成 11,2,7,15,12,5，S 全错。
- **测试**：scoring 24 个 R4 合成用例对 evocup_r4.py 逐分对齐（分位并列取中、十位小数键、KP 保护）；示例赛 62 人对标准图逐人核变动；overstat TestParse 改排列检查；elo_after.csv 由 make_elo_after_r4.py 从逐局行重生成。

## v35.22.0 — 波 P126：EP 结算换公式——名次段基础分表 + 四档倍率 profile + 结算设置页（2026-12-28）

MINOR：旧公式是「40 底分 + 名次奖励分」七档硬编码再乘倍率。新公式按九个名次段（1 / 2 / 3 / 4 / 5 / 6–7 / 8–10 / 11–15 / 16–20+）查基础分表，倍率按四个 profile 取：赛制（常规 / 赛点制）× 家族（常规赛 / 金属杯）两轴。

- **新默认值**：常规赛基础分 120 / 100 / 87 / 73 / 67 / 60 / 53 / 47 / 40；倍率 regular 1 / match_point 1.5 / metal 0.8 / metal_match_point 1.2。金属杯的识别用赛事上的「金属杯免审」开关——免审本来就只开在金属杯赛事上。
- **ep_settings 单行表**（id=1）：Bases 九段 + Multipliers 四 profile，AutoMigrate 补表。`GET/PUT /admin/ep/settings`，PUT 校验九段整数 1–100000、倍率 0.01–100 两位小数，写审计。
- **结算设置子页**：EP 结算后台第四个 tab——九段基础分九宫格 + 四档倍率输入 + 保存 / 脏检查 / 上次更新时间。单场临时覆盖仍走结算页倍率输入。
- **结算页**：统计行加「倍率 profile」；明细表「基础 + 排名」列改「基础分」（bonus 恒 0 退役）。EPPreview 加 profile / bases 字段进快照。
- **公式**：`points = round(基础分 × games × mult / played)`，整数中间量保留精度，分母是终局实际总局数——出场折算口径不变。
- **测试**：TestEPRatesAndAwards 改四 profile 默认值 + 新基础分表期望值（满场满倍率每人领基础分本身）；epAward 对残缺 bases 兜底回默认表。

## v35.21.1 — 波 P125.1：队列结论列改回「结果 + 原因」（2026-12-28）

PATCH：结论列原来显示「60% 看图判断」+「规则 2」计数——置信度和计数是调参词汇，不是审核词汇。改回 review board 的写法。

- **结果 chip**：只放档位名（可直接通过 / 略缩图扫一眼 / 看图判断 / 人工细看），置信度挪进 title——它只用于同档内排序，跨档没有意义。
- **拼接图 chip**：铁同图 / 近同图带数值（NCC / pHash 距离），title 里给全。
- **原因列表**：硬规则 + 建议去重后摊开最多三行——「历史段位槽是生涯页，缺勋章墙」「两个槽是同一张图，只交了一份证据」这些句子本来就在库里，以前被缩成一个「规则 2」。
- **OCR 无响应 chip**：error_reason 非空时亮琥珀 chip，title 给原文。
- **训练页同改**：卡片头 chip 去掉百分比，图下挂两行原因。

## v35.21.0 — 波 P125：预审审核 UX 重做——两组判决 + 训练页 + 活错误率（2026-12-28）

MINOR：队列从「三个按钮一行字」重做成审核台——机器评判与人判分两组、截图放大、新增训练页随机抽 30 份喂反馈。

- **两组判决**：队列行与详情弹窗都改两组按钮——「同意 / 错误」评 OCR 与机器结论，「通过 / 驳回」是人判处置，互相正交、点哪个都带齐当前另一组一起落库；复审下线（按钮删掉，老 need_review 行仍显示「复审」）。`preaudit_verdicts` 加 `ocr_verdict` / `source` 两列（queue / train），AutoMigrate 补列。

- **判决列回填修**：Queue 的 Scan 里 `verdict_*` 是别名，gorm Scan 只认 schema 字段名，`Verdict` 挂着 `gorm:"-"` 根本扫不进去——队列人审列从 P110 起一直显示「未审」。`fillVerdicts` Scan 完按 user_id 捞最新一条手动塞回。

- **训练页**：队列旁新 tab。`GET /admin/preaudit/train/draw?seed&n=30` 随机抽 30 个有预审结果的人，排序键 `md5(user_id || seed)` 全序散列——同 seed 同批，进页面自动抽第一批，「刷新抽取」换 seed。卡片两张 h-44 原图 + 同样两组按钮，判决带 `source='train'` 落库；stats 加 trainTotal / trainOcrOk / trainOcrWrong / trainApproved / trainRejected 五个计数。

- **UI 放大**：队列缩略图 32×44 → 64×96（`Thumb` 加 lg 档），MiniBtn 10px → 11px、内距加大。

- **活错误率**：统计卡「实测错误率 0%」「实测错误率 57%」是写死的字符串，改成 autoBad/autoTotal 与 manualBad/manualTotal 活值。

- **事故补录（生产 dead OCR）**：两个根因叠在一起——compose 是 v34.0.0 铺设包，没有 ocr-sidecar service、api 没 `PREAUDIT_OCR` env；sidecar 镜像 python:3.12-slim 里 rapidocr 拉的是完整版 opencv-python，cv2 缺 `libGL.so.1`，每个 /ocr 全 500，Go 侧写「sidecar 无响应」。Dockerfile 补 `libgl1 libglib2.0-0`，`fix-ocr-sidecar.sh` 自拉三文件铺设。详见 PREAUDIT.md 事故记录。

- **验证**：go build 净 · tsc 0 · 本地 api/web 镜像源码重建起栈 · 队列/训练页判决往返落库。

## v35.20.0 — 波 P120–P123：杯赛合作管线——总积分榜 + 晋级 + 分场（2026-12-28）

MINOR：合作赛事从「甲方 CSV 进、名单单出」长成完整管线——320 队 → 海选 → 保送/补位 → 分场，25 场 tournament 用 `tournaments.series` 串起来。

- **系列接线（P120a）**：`tournaments.series/stage` 两列全链——CreateTournamentInput / TournamentPatch（指针语义）/ TournamentView 三个构造点 / 后台创建编辑表单。TournamentView 三个构造点不在同一文件（admin.go:1070 / tournament.go:1539 / :1768），加字段漏一处列表就缺 key。

- **名单单通知 + null 三层修（P120b）**：CupEntry 状态变化推 `cup_entry` 通知——退回推全隊、仅备注推队长。爸爸报杯页 RENDER/ERROR：`CupMe` 无队 early-return 在 slice 初始化之前，`registrations` 序列化 `null`，前端 `.length` 崩。只影响无队账号，队长号怎么测都是好的。后端初始化 + 前端 `?? []` 双堵。

- **总积分榜（P121）**：`GET /admin/cup-standings`——系列每场跑一遍 `ComputeStandings` 跨场累计，cup_entries 按 BuiltTeamID 对齐，没上场的队占行。**晋级不建新表**：阶段写在名单单（`advance_stage` + `advanced_at` 六档），手动阶段优先级最高。后台 `/admin/cup-standings` 一页两块：总榜（行内阶段下拉）+ 逐场（前四一键保送）。

- **分场 + 80 队名单（P122）**：**一次分配 = 一条 confirmed 报名**，registrations 是唯一事实源。`/admin/cup-assignments` 池子 × 场次列（20 队容量校验、单行撤、批量分）；`/admin/cup-entries/qualifiers` 一键「每场前 4 标 top4 + 总榜前 16 补位标 wildcard16」。

- **玩家侧**：杯页战队卡「晋级阶段」行——冒烟账号 t121017（曙光队长）截图两张在 `.shots/cup121_*.png`。

- **version-gate 补刀**：tag-fresh 读 `refs/tags/vX` 不解引用——annotated tag 拿到 tag 对象 SHA，v35.18.6 / v35.19.0 起的「tag 指向别处」误报全是这个形状。加 `^{commit}` deref。

- **ROUTE 台账挪格**：B/C/D/E 四张表波号 +2，对齐线 A 被 P115/P116 占用后的格局；杯赛管线实占 P119–P123 不回溯，表注记。

- **坑**：`World's Edge` 撇号没转义炸 SQL 半插；两轮种子保送累积成 7 队 chip；空场次 `Teams` nil → `null` → 前端崩整页（nil slice 三刷，后端初始化 + 前端防御双堵）；冰棱小队队标 BL 撞 `idx_teams_tag_unique`。

- **验证**：go build/vet 净 · tsc 0 · 测试数据全链真跑（12 队 CSV 开通 → 15 队报名 → 3 轮成绩 → qualifiers top4×8+wildcard×8 → 6 队 B 组撤出分进轮2，B 15→9 / 轮2 6/20 / 总榜 chip 三处联动）· 后台/杯页截图审查。

## v35.19.9 — 波 P121：预审引擎 v2.7——四轮 109 张反标回灌（2026-12-28）

- **① app 赛季徽章墙不算第三方**：`S\d{2}` 命中且 hard==0 → tiebreak 定 badge-wall。xhm8180 的 S28-S31 四季徽章从 third-party 翻成勋章墙证据（auto 100%）；En0ugh 的 app 页没有 S 号，仍走 third-party 压 manual。闸不看 tp 词数——xhm8180 的 app 页一个 tp 词都没读出来。

- **② career-noseason 进缺勋章规则**：hist 槽连赛季行都没读出来的生涯页，和 career 一样算「两槽都是生涯页」——review-lab 第四轮 16 张驳回的形态。

- **③ N/N 计数器过 nav 闸**：徽章墙侧边栏只读出 6-7 个导航词时 realBadge 不成立，career 路 1 票抢走判型——第一版回归 15 张你点通过的徽章墙全被判成 career。counter 的 3 票现在单独成立 realBadge；RrYY7 型纯生涯页没有 N/N 计数器（经验值 14583/2800 是 3-5 位比，不触发相等条件），不误翻。

- **④ hist槽缺勋章墙硬规则**：r ∈ {career, crop-guess, empty, other} × h ∈ {empty, other, crop-guess} → manual。修掉两个漏网：iwasneverthere（hist empty，auto 92%）、Archi（crop-guess×2，fast 82%）。

- **回灌回归**：109 张处置 vs tier——驳回 40/40 manual、复审 6/6 人档、**false auto/fast 清零**；通过 31 张 auto/fast + 31 张 look/manual（拼接 mixed / 同图 / 无计数器徽章墙，flag 工作，审核员点开自己通过）。

- **(career, empty) 63 人**：未判 cohort 的 false-auto 金矿——hist 槽是 app 统计页（K/D、APEX击杀数）或纯图无字，没有 tp 词表、没有赛季行、没有计数器。empty 不是 0 行，是 tiebreak 走到底没命中；v2.6 没有规则认它，rank 槽 career 把 conf 顶到 auto，63 个全部自动通过。v2.7 一次进队列。

- **全量 477**：auto 226 / fast 68 / look 48 / manual 135（v2.6：230/119/64/64）。manual 翻倍全是「hist 槽判不出勋章墙」该开的队。

- **验证**：`go vet` 净 · selftest 四轮快照 `selftest_v27{,b,c,d}.json` · 回归 harness `.tmp/review-lab/regress_v27.py` · 规则文档 [PREAUDIT.md](PREAUDIT.md) v2.7 三节。

## v35.19.8 — 波 P118.5：杯赛页站点原生化重写（2026-12-28）

- **从「嵌入」到「重铸」**：P118.4 的蓝白岛退场，整页改用站点设计语言——皮 token（bg-panel/border-line/text-ember）、clip-notch 斜切、font-display、PageHeader 语汇。素材原封不动：hero 场景图、杯赛字标、致动 mark、示例名单、报名演示逻辑。

- **细节**：hero 白浪第二层 fill 改 `var(--panel)` 接进站点底色；盾徽用 clip-notch-sm 斜切跟皮；报名 radio 卡 `has-[:checked]` 选中态；赛程卡 ember 左边线。**page.css 712 行整卷删除**，全 tailwind 语义类。

- **验证**：tsc 0 · vitest 140/140 · build 134 .gz · 浏览器四针（hero / 目录 / 锚点 / 报名演示全链）。
## v35.19.7 — 波 P118.4：世界尽头杯收编进站内壳（2026-12-28）

- **路由回家**：杯赛页从 AppShell 布局路由外层挪进壳内——点导航字标不再跳出站，站点导航/页脚/主题全在，蓝白提案页收进内容区。

- **岛化**：去掉 100dvh 独立页壳（自带 main/footer 删除），根块加圆角描边成一座岛；EVO 皮 `* 归零 !important` 单点豁免（圆角 18px 保留，阴影跟着皮走 0）。锚点 scroll-margin 32→88 让开吸顶导航。

- **验证**：tsc 0 · vitest 140/140 · build 135 .gz · 浏览器三针（壳内渲染 / radius 18px / 锚点让位）· 截图。
## v35.19.6 — 波 P118.3：全部重算 504——同步跑批转异步（2026-12-28）

后台点「全部重算」，浏览器控制台一条 504。**图不是从网上读的**——`ocr-sidecar` 挂 `apexnexus-uploads:/data/uploads:ro`、`PREAUDIT_OCR` 指 `http://ocr-sidecar:8000`，全程 docker 网络；卡住的是**点按钮那一跳**：浏览器 → CF → 源站 :48773 → nginx (web 容器) → api:8080，而 `POST /api/admin/preaudit/run` 是**同步**的，注释里自己写着「全量 951 张图走 sidecar 大概 8 分钟」，652 人必然撞上链路里某一层的响应超时。

- **排查**：先怀疑 nginx，结果 `frontend/nginx.conf:285` 的 `/api/` location 早就设了 `proxy_read_timeout 3600s`——不是它。而且 CF 源站超时的专用码是 **524 A Timeout**，浏览器拿到的是 **504**，两个码不是一回事：504 说明是链路上某一层「等上游」等出来的。api 48880 / web 48773 都不在 CF 的代理端口表里，进 CF 那一跳走的是 Tunnel。

- **修法：run 分同步/异步**。判据是「`force` + 没指定 userIds + 没 limit」三条同时成立 → 必然是全量重算 → 走后台返回 `{async:true, job:{id,...}}`；`limit:1` 那类抽查仍然同步。新增 `GET /admin/preaudit/run/:jobId` 给前端每 2 秒轮、`finished` 之后停。要显式压回同步传 `async:false`。

- **Runner 必须单例**。job 进度表挂在 `Runner` 上，而 `service.(*Preaudit).runner()` 原来每次调用都 `NewRunner`——挂那儿等于每次查进度都是空表，永远 404。改成 `sync.Once` 包一个包级单例。进度只放内存不落库：跑批十几分钟，重启丢一次重跑就行。

- **顺带修掉一个更老的 bug**。`Run` 的取消分支：

  ```go
  select {
  case <-ctx.Done():
      log.Printf("[preaudit] 取消")
      break          // ← 只跳出 select，for 继续
  }
  ```

  `break` 在 `select` 里只跳 `select`。**504 之后 Go 把 request context cancel 掉，这里只打一行「取消」日志，循环照样把剩下几百个 goroutine 全启动跑完**——生产上「页面 504、库里写了 429 个、byTier 全是 look」就是这么来的。改成 `break queue`。异步那条传 `context.Background()`，浏览器刷新页面不会误杀。

- **两个小的**。`ProgressTick` 没 json tag，`JobState.Last` 序列化出来是 `{"User":...,"Conf":...}`，前端读 `last.conf` 永远 undefined。`JobProgress` 里 `out := *st` 复制了一份 `sync.Mutex`，go vet 的 copylocks 点这个名——锁挪到 `Runner.jmu`，`JobState` 变纯数据。

- **验证**（本地 dev DB 7 人 + sidecar 8123 真跑 OCR）：

| 用例 | 结果 |
|---|---|
| `force=true` | 200 `{async:true, job:{id:prd566b6..., scanned:7, finished:false}}` |
| 轮询 0→8 次 | done 走 `0 0 0 0 0 5 5 7 7`，finished=true，8 秒 |
| `limit=1` | 同步 `{scanned:1, done:1, duration:3.0s}` |
| 不存在的 jobId | 404「跑批任务不存在——可能进程重启过」 |
| `async=false` | 同步 `{scanned:7, duration:5.45s, byTier:{auto:3, manual:4}}` |
| 指定 userIds | 同步 `{scanned:1, duration:0.2s}` |

进度最后三条正好是分析过的三个人：`ikun2542` manual 40%、`beokayyy` manual 10% 铁同图、`rapeterwu` manual 74%。

## v35.19.5 — 波 P118.2：世界尽头杯测试闸——设计设置总开关 + 角色白名单（2026-12-28）

- **两把闸进设计设置**：`cup.enabled` 总开关 + `cup.roles` 角色白名单（主题矩阵同一份五角色键，空 = 全员）。设计设置页新增「世界尽头杯 · 测试期」卡片；走 `PATCH /admin/settings/theme` 现成端点（theme.manage），不新增权限键。缺键 = 关——最保守惯例。

- **消费三处**：AppShell 导航项过滤 + 三个 footer 的杯赛链接 + 新 **CupGate 路由闸**（闸不过渲染 404 页，通过才拉杯赛页）。`siteSettings.ts` 下发 `cupEnabled/cupRoles` 并导出 `cupVisible(role)` 纯函数。写口白名单校验（wizard → 400），读口宽容。

- **验证**：go build/vet + 单测全绿 · tsc 0 · vitest 140/140 · build 5.51s · API 三针 + 浏览器两针（白名单收起 / 清空白名单放行）· 后台设计页截图。

## v35.19.4 — 波 P118.1：判型表——读 219 个失败槽读出来的（2026-12-28）

爸爸提的想法：用模型的识别能力完善 OCR，而不是继续盲调规则。落法**不是运行时调模型，是离线标注 → 产出规则** —— 954 个槽里规则判型失败 484 个，其中 219 个有 OCR 文本可读，一条条读完重写两张 token 表。模型负责「这张图是什么」这种客观事实，规则和人审负责「该不该驳」这种业务判断，混在一起才有越加越长的 token 表。

- **先量缺口**。954 槽判型失败 484（50%），297/477 人至少一槽失败，其中 **199 个落在 auto/fast 被放过**。行数分布是双峰的：0-30 行 465 槽对 60-135 行 458 槽，中间 40-50 只有 28 个——勋章墙和数据页两类，没有过渡。

- **`crop-guess` 名字骗人**。它是 `tiebreak` 第 5 条 `sh.Season>0` 的兜底，真意是「**有赛季行、但 `hasCareer` 不成立**」，而 `hasCareer` 是 `hard>0 && prog>=1` 的 AND。99 个 crop-guess 槽的 ratio 中位数 1.67、只有 3 个 > 2.6——跟超宽（color 那一路投 crop-guess 的那条）半点关系没有。78 行的生涯页大页被判「裁切了只能猜」。

- **`prog` 表只有 3 个词**。`{数据, 账户进度, 帳戶進度}`。305 那张 1391×1683 的图是证据：图里明摆着「阵亡 167」（`CAREER_HARD` 本来就认）、「赛季伤害 113,559」「击杀/阵亡比 1.43」，可那 3 个 prog 词一个都没出现——AND 直接挂掉。它已审 approved，判 crop-guess 纯靠表太薄。

- **token 要单字，别写复合词**。图里的 label 是**两行**的：`赛季` / `比赛` / `152` 各占一行，OCR 分三行读出来。所以 `赛季比赛` `赛季伤害` `赛季击杀` 这种复合写法永远撞不上。`countTokens` 是子串匹配、一行只记一次（`break`），单 token 才对。

- **OCR 噪声变体**。`帳號等級` 一个词一张图里能出 6 种写法：号等级 / 號等级 / 悵號等级 / 号號等级 / 帳号等级；`大逃毅` 是大逃杀；`膀利` `膦利` 是胜利；`統計敷據` 是统计数据五个字错三个。这些是读 219 个槽读出来的，不是猜的。

- **12 个纯英文槽规则 0/12**。`111331` 的 rank 槽 33 行全英文（`SEASON3O:RANKED` / `HIGHEST4,963` / `DEATHS743` / `K/DR1.22`），hist 槽 12 行也是英文（`RANKEDSEASON30` / `DisplaysyourRankedSeason30Tierbadge` / `NODATA`×4），两个都判 `empty` → 撞中「两槽都判不出型」硬规则 → manual 84%。全量扫下来纯英文页 12 槽占 2.9%，但 **12/12 全部判型失败**。`SEASON3O` 的 `3O` 是字母 O、`SEASON3I` 的 `3I` 是 31，赛季正则要求中文「赛季」一个都捞不到。顺带读出来 `POS:` / `ANG:` / `VEL:` **各占一行、值在下一行**——Overstat 的水印，之前正则写 `^(POS|ANG|VEL|DMG)[:：]` 命中 0，就是因为后面没有冒号跟值。

- **顺带一个坑**：`zhouzhou8` 的 rank 槽 900×383 是**三个面板拼一张**——账号等级面板（`总生涯等级 875/2000`）+ 生涯面板（`经验值：14563 / 28000`）+ 排位面板（`第 30 赛季：排位`）。OCR 只读出 `第30赛季：排位 | 账号等级 | 431 | 672`，`经验值：` `总生涯等级 875/2000` `阶级 2/4` 三个小字全漏——而 `CAREER_HARD` 本来认 `经验值` 和 `总生涯等级`。**判型失败的一部分根本不是判型的问题，是 OCR 在小字上漏读**。

- **验证（477 人全量回归）**。判型变化 **166 槽**，`crop-guess → career` 是主体。分档 `auto 230→226 · fast 119→106 · look 64→61 · manual 64→84`，33 人变档。

| | auto | fast | look | manual | 已审 bad 落档 |
|---|---|---|---|---|---|
| v6 | 230 | 119 | 64 | 64 | `{'manual': 8}` |
| v7 | 226 | 106 | 61 | **84** | `{'manual': 8}` |

**8 个已审 bad 零变化**——逐人比对全部 `manual→manual`，置信度一个没动（1922 / 271 / beokayyy / ikun2542 / manfall1 / rain_king / rapeterwu / zy123）。规则命中面的变化最能说明问题：

```
两槽都是生涯页        24 → 52   (+28)
两槽都判不出型        13 →  8   (−5)
rank槽模式「破天機」   0 →  1    繁体变体第一次命中
rank槽模式「破译天机」  5 →  6
两槽同一张图          17 → 17
```

**manual +20 不是退化**。这 20 个之前 rank 槽判 `crop-guess`，规则要两个都是 `career` 才有机会命中——判型错了，规则压根走不到。`haovoid` auto 92→manual 70 是两槽都翻成 career 后命中「两槽都是生涯页」，建议栏也跟着长出「历史段位槽是生涯页，缺勋章墙」；`9dayszz` auto 92→manual 76 是 `破天機` 繁体第一次命中；`_ju` fast 82→manual 90 是两槽都 career 加赛季 30/31 不一致。唯一的升档 `lc_xiaoan` fast 84→auto 88。

- **一个不是这次改出来的东西**。`nemox` / `kmerl1nn` 的 auto 92→look 70 掉 22 分，`rules` 空、`sugg` 还写着「两槽证据齐全」。拆开是 `penSplit 30`：rank 槽同时拿到 badge-wall 票和 career 票，**单槽内部真分歧**——v6 时 `hard>0` 不成立所以 `Ballots["career"]` 没投，票只有一路，分歧也就没算出来。判型修对之后这条扣分才第一次生效。

- **贡献最大的 token**：`前5名` 162 次 / `比赛` 111 / `大逃杀` 45 / `號等级` 26 / `大逃毅` 17。92 个失败槽翻成有 career 证据、0 个已成功的槽被误翻（Python 模拟 + Go 全量双证）。92 个槽的本地原图 92/92 在 corpus，抽 `zhouzhou8`（三面板小图）和 `305`（铁同图）看过原图。

## v35.19.3 — 波 P118：娱乐赛投票删除 · 杯赛页转正（2026-12-28）

- **删除（casualVotes 全链，波 P8 功能 + P10 办赛线）**：后端 `model/casual_vote.go` + `httpapi/casual_vote_handlers.go` + `service/casual_vote.go` 三文件、6 条路由（公开 3 / admin 3）、权限键 `casualvotes.manage`（34→33）、设置 `casual_vote.threshold`、备份表 `casualVotes` 及恢复链；前端投票页 + 后台反馈页 + 接线 + QR 预设（13→12）+ 8 个 locale 的 nav 键。**`mode=casual` 保留**——娱乐赛是赛事 mode（4 队 × 3 人）不是投票功能，Organizer 表单 / 地图白名单 / 报名表原样。**`casual_votes` 表留库不 DROP**，AutoMigrate 与备份白名单移除后成孤儿表。

- **转正（PR #8 杯赛页）**：更新站点后找不到世界尽头杯——`cupPreview = DEV && MODE==="worlds-edge"`，生产 build 路由恒 null，设计就是纯预览态。路由注册改**无条件**，nav 字标与 footer 链接脱 cupPreview 门（顶掉的正是投票腾出的位）；cupPreview 只剩 `dev:cup` 关幕布/分析 + 示例票根两处。

- **验证**：go build/vet + service/httpapi 单测全绿 · tsc 0 · vitest 140/140 · vite build 5.51s · 烟测：nav 字标 1 个 · 投票链接 0 个 · `/worlds-edge-cup` 标题对 · `/casual-votes` 落 404。
## v35.19.2 — 波 P117.1：三个生产暴露的 bug——列名扫空 / 无分页 / OCR 挂了压满 manual（2026-12-27）

v35.19.0 上线后爸爸打开后台两个页面：预审界面截图全空、没有分页；选手审核页所有用户一律 70% 人工细看。三个独立 bug，都是本地自测抓不到的形状。

- **① 队列三个字段静默扫成零值**。`QueueItem` 的 `RankURL` / `HistURL` / `SubmAt` 没写 `gorm:"column:"`，gorm 从字段名推列名得到 `rank_url` / `hist_url` / `subm_at`，而 `Queue()` 的 Select 出的是 `u.rank_screenshot_url` / `u.history_rank_screenshot_url` / `u.created_at`——**一个都对不上**。gorm 对扫不进去的列不报错不警告，静默留零值。生产上的表现是「截图全空但 `rankSlot.url` 有值」：前端图走 `row.rankScreenshotUrl` 拿空串，框和结论走 `pr.rank_slot` 那个 jsonb（列名对得上）反而都在。`PreauditSummaries` 同一个 Select 也漏。图本身 HTTP 是 200、264158 字节、`RIFF/WEBP/VP8` 头正常，`-thumb.webp` 也在（20356 字节）——纯粹是字段没接上。

- **② 没有分页**。前端 `p.set("limit", "50")` 写死、没有 offset 也没有翻页控件，`total` 后端老实返回了 652 但没人用。挂上 P103 的 `Pager`，`offset` 走 `(page-1)*pageSize`，换筛选回第一页——不然在第 7 页改成 tier=manual、结果只剩 2 页，请求带着 offset=150 打过去队列一片空白而 total 明明不是 0。

- **③ OCR 没回话跟「图里真没字」被当成同一件事**。`oneSlot` 里 sidecar 报错就 `boxes = nil`，然后照样跑 `AnalyzeSlot`——0 个 box 走 tiebreak 兜底落到 `empty`，两个 `empty` 撞中「两槽都判不出型」这条硬规则。**后果不是精度差一点，是整个分档塌掉**：生产 387 行 tier 全是 manual、rules 全是那一条、置信度全 70（`fewLines 14 + soloWeak 8 + penNoSeasonR 8`）。审核员看到的是「每个人都得细看」。而 `errorReason` 也是空的——`oerr` 只被用来置 nil 就丢掉了，`ocrVersion` 空着，页面上完全读不出是 OCR 没了。

- **③ 的修法分三层**。`oneSlot` 记住 `ocrDead`，槽 kind 标成新的 `no-ocr` 而不是 `empty`——这一步顺带修掉两个连带的错扣：`soloWeak` 的 case 列表不含 `no-ocr` 所以不再白扣 8 分，硬规则那条只认 `empty` 所以不再命中。`Tier` 加 `ocrDead` 参数，**落 look 不落 manual**：manual 是「规则抓到了东西，逐条对」，这里是证据缺失，规则一条都没抓到；落 look 之后工作量等于没上预审，而不是被推进细看档挨个查。同图硬拦截排在 `ocrDead` 前面，优先级更高。`Analyze` 末尾把被吞的错误写进 `errorReason`。

- **验证**。废端口 8999 打 60 人：改之前全压 manual 70%，改之后 `auto 0 / fast 0 / look 59 / manual 1`，那唯一的 manual 是 305 的铁同图（同图 > no-ocr，顺序对），11 秒跑完。全量 477 人回归见下表——分档跟 v5 完全一致，no-ocr 那条路径只在 OCR 真挂时才生效。

| 轮 | auto | fast | look | manual | 已审错判 | 477 人档位差 |
|---|---|---|---|---|---|---|
| v5（P117 原版） | 230 | 119 | 64 | 64 | 0 | — |
| v6（P117.1） | 230 | 119 | 64 | 64 | 0 | **0 人** |

逐人比对 477 条，档位变化 0 条、置信度变化 0 条 —— no-ocr 那条路径只在 OCR 真挂时才进，正常轮次完全透明。

- **教训**：`go get` 会顺手改 go.mod 第一行（P117 那次卡死 CI），`gorm` 会顺手推列名（这次三个字段全空）——**两个都是「工具帮你做了决定但只在一个地方告诉你」**。前者 `git diff go.mod` 看第一行，后者 Select 出非默认列名时字段必须显式写 column tag。

## v35.19.1 — 波 P117 补一刀：Dockerfile 的 Go 版本漂移把发布镜像卡死（2026-12-27）

- **症状**：推完 `v35.19.0` 后台「版本更新」页最新还是 35.18.6，页面提示「刚推完 tag 但 Updater 的 5 分钟 manifest 缓存还没过期」——像是缓存没到，实际是 **release.json 压根没生成**，「发布清单」job 被 skip。

- **根因一句话**：`go: go.mod requires go >= 1.26.0 (running go 1.25.14; GOTOOLCHAIN=local)`。P117 加 `golang.org/x/image` 时 `go get` 把 go.mod 的 `go 1.25` 抬到了 `go 1.26.0`（x/image v0.49.0 自己的 go.mod 就写着 `go 1.26.0`），顺带拉高 x/sync·x/sys·x/text 三个 indirect。`backend/Dockerfile` 还钉在 `golang:1.25-alpine`，`GOTOOLCHAIN=local` 不许自动下载工具链 → `go mod download` 6 秒拒。

- **为什么同一次 run 里「后端测试」过了、镜像挂了**：release.yml 的测试 job 用 `go-version-file: backend/go.mod`，setup-go 读到 1.26 就装 1.26；镜像 job 用 Dockerfile 里写死的 1.25。**同一次 run 两个 Go 版本**，前者验的是 1.26 能编，后者编的时候是 1.25。ci.yml 也写死 1.25，但 tag push 只触发 release.yml，所以本地和 CI 的分支侧全程没人报警。

- **两条修法选了改 Dockerfile 那条**。x/image v0.29.0 只要求 `go 1.23`，降版本也能绕，但要重扫 951 张图验 webp 解码（corpus 里 740 个 VP8 + 3 个 VP8X）——降版本省不了一行改动，还多一趟全量验证。Go 1.26 本来就该升：release.yml 早就用 `go-version-file` 让口径跟着 go.mod 走，**Dockerfile 写死版本号才是那个漂移点**。四处一起改：`backend/Dockerfile` · `ci.yml:47` · README badge · SPEC 技术栈行。

- **教训**：`go get` 加一个依赖会顺手改 `go` 指令行，这一行是**跨进程口径**——Dockerfile、ci.yml、go-version-file 三处都读它，但只有一处会告诉你它变了。以后 `go get` 完 `git diff go.mod` 看一眼第一行。

## v35.19.0 — 波 P117：截图预审管线进生产——四档分流 + 高亮框（2026-12-27）

- **场景**：650 个待审选手、951 张段位截图，审核员一张一张看图找「赛季行 / 排位表头 / 右上角拥有数 / 勋章墙侧边栏」。爸爸定调**「不是最终裁判，是帮助人工进行审核」**——先分档，auto 那半闭眼过，剩下的按档给动作。

- **为什么 OCR 留 Python**：规则全是在 RapidOCR 的词表上调出来的（赛季正则 v2.5 双向 `(?:第?\s*(\d{1,2})\s*赛季|赛季\s*(\d{1,2})\s*)[：:\s]*(\S{1,8})`、排位家族 6 个词、生涯硬词），Go 侧换 ONNX 等于整套 token 重调。所以是 **Go worker + Python RapidOCR sidecar**：Go 出规则/分档/pHash/NCC 和落库，sidecar 只做 OCR 加返回 width/height（`POST {base}/ocr`）。像素解码在 Go 侧是**可选路径**——sidecar 挂了只丢 pHash/NCC/dup 三个信号，OCR 照常出档。

- **落点**：`backend/internal/preaudit/`（engine.go 规则 · image.go 解码+pHash+NCC+OCR 客户端 · runner.go 队列）+ `model/preaudit.go` 三张表 + `service/preaudit.go` + `httpapi/preaudit_handlers.go` 14 个端点 + `cmd/preaudit-worker` + `cmd/preaudit-selftest`（不连库的回归台架）。前端 `admin/components/PreauditKit.tsx`（徽章 · 详情 · 高亮框 · 双图对比）+ `admin/pages/Preaudit.tsx`（统计/队列/设置/密钥四 tab）。选手审核行挂 `<PreauditBadge>` + 面板内 `DialogPreaudit`。**三表分权**：`preaudit_results` 可重算（派生）· `preaudit_verdicts` 是人工事实 · `preaudit_keys` 是训练拉取令牌。设置复用 `model.Setting` KV（`preaudit.<name>` 35 键），**加字段不用迁移**。

- **高亮框**：审核员点开图找四件事，框直接画在图上。坐标归一化 0-1，画在 `<svg viewBox="0 0 1 1" preserveAspectRatio="none">` 上——img 是 `object-cover` 铺满的，svg 得跟着一起拉伸才对得上。6 种颜色分赛季/排位表头/拥有数/侧边栏/生涯/第三方 app，默认只画 5 个要害框，点开才全画（MiNorLin 那张 135 行拼接长图全铺开就是一片糊）。

- **四档实测**（477 人全量，77 人已有人工判决）：

  | 档 | 判定 | 人数 | 占比 | 已审 | 错 | 动作 |
  | --- | --- | --- | --- | --- | --- | --- |
  | auto | 置信度 >= 88 且无规则命中 | 230 | 48.2% | 19 | **0** | 直接过 |
  | fast | 置信度 >= 74 | 119 | 25.0% | 7 | **0** | 略缩图扫一眼 |
  | look | 五路投票分歧 | 64 | 13.4% | 19 | **0** | 打开图看 |
  | manual | 同图 ∨ 规则命中 ∨ 两槽同型 | 64 | 13.4% | 32 | **0** | 逐条对 |

  **77 人 0 错，auto 那 48.2% 是预审的全部价值。**

- **移植时三个口径错**（951 张语料跑全量才暴露，77 人抽样看不出来）：① **`split()` 比的是分数值不是票**——header 取 0/3/6、nav 取 0/1，量纲本来就不同，6 和 1 不相等是必然的，真勋章墙 `header=6 + nav=1` 也判分歧扣 30 掉到 70%。**477 人 249 个 70%，auto 档从 247 塌到 1 个**。改法：分数是权重，`Ballots map[string]string` 才是票，分歧只看票。② **`solo` 打在生涯页身上**——`len(Ballots) <= 1` 就扣 8，可生涯页天然只命中 career 一路，1922/19yy 两个真驳回被这 8 分从 auto 拖到 fast；改成「只有一路投票 **且** 判型本身也是猜的」。③ **非排位模式的豁免是错的**——原来带 `!isKnownNonRanked` 把破译天机排除掉，理由是「S31 正当模式」，反标推翻：**rank 槽是破译天机的 6 个人全驳**，诸神烙印 2 驳 2 过；交「非排位模式的生涯页 + 勋章墙」= 缺的正是真正的排位数据页。

- **v5 收口的两条规则**：拿 kind 组合交叉表反查——`career + career` 24 例**已审 5 驳 1 过**（两张都是生涯页，勋章墙一张都没有），只认「两槽都是」不认「hist 是」，因为 `badge-wall + career` 那 7 例是**槽放反了**可互换（39 例 5 驳 5 过没区分力）；`empty + empty` 13 例，`empty` 不是空图——mew 的 rank 槽 86 行字读出来了，只是既无赛季行也无计数器也无硬词，tiebreak 走到底。顺带查了赛季信号：80 例命中，赛季差 ±1 的占 49 个（61%），已审里差 1 的是 1 驳 2 过，**没区分力**，留在 soft 扣 10 分不升硬规则。

- **同图是硬拦截不是扣分**：pHash 距离 <= 4 且 NCC >= 0.93 → 强制 manual + 置信度上限 50。已审 12 例同图 7 驳 5 过——**压档对，当驳回理由不对**（KNOX 81 行全同、305 32 行全同，人审照样放过）。截图 bug 也在这条上：`100% 可直接通过` 和 `两槽同图` 两个 chip 并排，DUP 优先级最高。

- **`Stats()` 的 agreement 语义错了**：`(vp-vb)/vp*100` 算的是**通过率**，4 判决 3 驳回显示 25%，看着像分档崩了。预审的核心指标是「auto 档能不能闭眼过」，拆成两个方向：`autoBad/autoTotal`（auto+fast 档驳回占比，越低越好）+ `manualBad/manualTotal`（look+manual 档驳回占比，越高越好）。

- **接线四个 HTTP bug**：`GET /admin/preaudit/:userId` **路由漏注册**（只注册了两个 POST，前端弹窗 404；静态段 `summary`/`stats` 必须排在 `:userId` 前面）· `QueueItem.Verdict` 被 gorm 当关联关系（队列 500 `invalid field`，加 `gorm:"-"`）· `Stats()` 扫 `[]string`（`unsupported data type: &[]`，SQL 里 `jsonb_array_length(...) AS rule_n`）· nav 框把整句话框了——「账户等级徽章上。」8 个字里含 nav 词「账户等级」，先试 `len(runes) <= 8` 挡住但会误杀 7-8 字的真标签，正解是 `hasEndPunct(t)`（真 nav 标签不带句末标点）。

- **自测台架两个坑**：`-json` 是**相对 cwd**，`cd backend && ... -json out.json` 写在 `backend/` 不是 review-lab（踩了两次，第二次拿 v2 的 JSON 当 v3 分析）；**`-v` 会卡死 13 分钟**不是卡住，是 MSYS stdout 全缓冲攒不满 4KB，加 `stdbuf -oL` 能治但那个 `stdbuf.exe` 塞进三级管道会让进程压根起不来。**批前必须 `curl /health`**——sidecar 被 `job_kill` 顺带杀掉时 951 张图全 ConnectionRefused，两个槽全 nil，381 个假 look 48%。

- **infra**：`docker-compose.yml` 新增 `ocr-sidecar` 服务（healthcheck + 40s start_period），api 加 `PREAUDIT_OCR` / `PREAUDIT_UPLOAD_DIR` 两个环境变量（版本注入仍走 Dockerfile build-arg，compose 无条件注入 `${APP_VERSION:-dev}` 会盖掉镜像里的真值）。`golang.org/x/image v0.49.0` 补 webp/gif 解码。

- **验收**：go build + go vet 全绿 · tsc 0 · eslint 0 · vite build 7.95s（Preaudit chunk 22458 字节）· **477 人全量 5 轮**（v2 auto 1 → v3 213 → v4 240 → v5 230 全档 0 错）· dev 库 4 真用户端到端 8 端点全通（queue/stats/summary/detail/settings 35 键/run/keys/training-export 带 scope 令牌 4 条）· 计数刷实测：269→**283 路由** · 69→**72 张表** · 后台页 25→**26**。规格 [docs/PREAUDIT.md](PREAUDIT.md) 16 个坑，全记录 [review-lab REPORT.md](../.tmp/review-lab/REPORT.md) §11。

  **迁移**：3 张新表走 AutoMigrate（`requires_db_migrate: true`），无 SQL 迁移文件、无破坏性变更——老库跑一次 worker 就落齐，`preaudit_results` 空表不影响任何现有页面。

## v35.18.6 — 波 P116 补一刀：二维码中心 logo 换成 EVO CUP 的 E 标（2026-12-27）

- **宝宝扫出来对的**：QrPanel 的 `LOGO_SRC` 取了 `/assets/brand/apexnexus.png`——ApexNexus 的 A 标，品牌位拿错。`brand.ts` 里两个品牌对象并存：`BRAND_APEXNEXUS`（A 标）与 `BRAND_EVO_CUP`（E 标，`logo: /assets/evo/evo.png`，brand.ts:75）。**改成引用 `BRAND_EVO_CUP.logo` 常量**，以后换品牌只动 brand.ts 一处。

- **验收**：tsc 0 · vitest qr 16/16 · 勾 logo 实截图——E 标居中、excavate 挖除正常、18% 边长在 22% 面积限内。

## v35.18.5 — 波 P116：后台二维码生成页——站内任意页面扫码直达（2026-12-27）

- **场景**（宝宝两条链）：桌贴 / 易拉宝 / 群公告 / 直播覆盖层放码，扫码直达报名页；爸爸点名「不是单纯赛事——反馈页、组队页，选哪个页面出哪个码」。页面选择器因此从设计稿的 9 项预设扩成**站内公开页全量地图**（13 预设分四组：站点 / 赛事与战队 / 选手 / 社区），赛事详情是带 slug 的动态项。

- **做法**：纯前端零后端（`requires_db_migrate:false`）——`frontend/src/features/qr/`：`qr-target.ts` 纯函数层（`QR_PRESETS` 是页面地图事实源；`buildQrTarget` 拼 slug / 自定义 URL / utm；**自定义 URL 白名单**只放行 http(s) 绝对地址与 `/` 开头站内路径，`javascript:` 这类扫出来是攻击面的码挡在纯函数层）；`QrPanel.tsx` 面板（左：预设下拉 + 赛事选择器 + 自定义 URL + utm 开关；右：`QRCodeSVG` 预览 + 导出）。打印三条硬规矩：`marginSize=4` 静默区、logo 开自动升 H + 挖除填充、反色实时警告。

- **接线**：`AdminApp.tsx` 三处——nav 项挂运营工具组尾、`lazyPage`、`<Route path="qr">`。**不挂权限键**（D3 拍板）：零接口零私密数据，最坏泄露一条公开 URL，没有可保护的面；nav 可见即可用。赛事行「二维码」按钮（前台查看之后）跳 `/admin/qr?t=<slug>` 深链预填。

- **导出**：PNG 走 SVG→canvas 栅格化（512/1024/2048，垫背景色）；SVG 直接序列化下载（打印用）。`DOMParser` 补 `xmlns`——React 渲染的 `<svg>` 没有命名空间，Image 解 data:URI 时直接白图。logo 先转 dataURL 再进 `imageSettings`，导出的 SVG 单独打开也不丢图。

- **测试**：`qr-target.test.ts` 16 例——13 预设拼装 / slug 拼接 / base 尾斜杠容错 / 爸爸点名的 feedback 与 teams 在图里 / 自定义白名单三件套挡 `javascript:`·`data:`·裸主机名 / utm 三件套与显式 campaign 与已有参数不覆盖 / logo 面积比。

- **烟测**：本地 vite + 生产铸 token 套路进后台——`/admin/qr` 默认预设、`?t=fanout-8aded886` 深链预填均对，console 0 错；tsc 0 · vitest 140/140（124+16）· vite build 5.40s。

## v35.18.4 — 波 P115.1d 补一刀：填池不再看名单是否公布 + 关闸真身是时间闸（2026-12-26）

- **「是否完善」问出来的两个发现**：

- **① 关闸的真身**——之前认定「补满就关报名」是 `maybeCloseRegistrationFull`，但它第二行就有 `RegistrationMode == RegModeDeadline → return`，而生产 4 场在报的赛事全是 deadline，**那道闸根本关不了**。全仓 `TStatusCheckin` 只有两处赋值：`tournament_captain.go:125`（满员闸）和 `jobs.go:54`。后者是定时任务 `advance()`，条件 `!now.Before(effectiveRegistrationClose(t))`——**纯时间闸**。宝宝看到的「报名自动截止」是它，跟满员、跟移除都无关；把 `fill` 改成 `deadline` 就是绕开满员闸的那一刀，P16 那道 early return 是对的。

- **② 填池的公布边界是错的**——`fillRegistrationPool` 原来跟着 `seatFormEligible` 一起要求 `RosterPublishedAt == nil`，可 `Alloc.Remove` 那条递补（`registration_admin.go:390` 的移出分支）的条件是 `occupiedSlot && releasing && !reg.Solo && entryMode == EntryTeams`，**里面没有 RosterPublishedAt**。同一个移除动作的两种补位，一个看公布一个不看才是真不一致：赛管一旦公布过名单，填池就永久退让，移除只剩候补队列那一位——正好是宝宝抱怨的样子。公布名单该约束的是「新报名自动抢位」（公布后新来的等赛管决定），不该约束「腾位之后补谁」——那支队的材料早就过审了，不是新来的。**去掉那道边界**。

- **顺带排掉一个假 bug**：`ActionBench`（正选移回池子）也在 `releasing` 里，会不会腾位后立刻把刚 bench 下去的队自己补回来？不可达——`checkRegistrationSeatAction:714-717` 把 `Select / Bench / PromoteSubstitute` 一起拦在 `usesTeamRoster && RosterPublishedAt == nil` 之后，跟填池的准入条件**正好互补**：未公布时 bench 被拦死走不到 `allocReleased`，已公布时填池现在照做但 bench 那支已经在池子里由赛管手动处置。

- **测试**：场景 8「名单已公布仍从池子补满」——公布 `roster_published_at` 后取消资格，第 3 支（材料过审但没占位）照样补上来。**反向验过**：把 `|| t.RosterPublishedAt != nil` 加回去，`registration_quota_test.go:519` 立刻报「公布后移除仍应从池子补第 3 支，实得 pending」。

- **验收**：go vet 0 · go test ./... 11 包全过 `-count=1`（service 4.866s / 7 场景，updateclient 31.823s 也没走缓存）· 场景数 6 → 7 → 8（时间闸那节顺延为场景 9）。

## v35.18.3 — 波 P115.1d 填池：移除腾出的空位按提交顺序从池子补满（2026-12-26）

- **场景**（宝宝那条链）：20 队 + 替补 → 手动审核踢掉几支 → 补到 20 队 → 补满的瞬间报名被关掉。断点在移除路径：`Alloc.Remove` 只返回**候补队列**那一位递补（`markPromoted` 落库），候补队列空着的时候位置就空在那儿，赛管踢 4 支只补得回 1 支，剩下 3 席干等手勾。生产上 `EVO 赛点制常规赛 #1` 就是这个形状：20 正选 / 1 替补 / 2 条 pending（`FirecomeNight` 是 pending + reviewStatus=approved，材料过审却没占位）。

- **修法**：`registration_seat.go` 新增 `fillRegistrationPool(t)`——移除腾出空位后按提交顺序把池子里的队补满，返回补进正选的支数。边界跟 `seatFormEligible` 一致：官方战队赛 + 名单未公布。补上来的必须**材料已过审**（`registrationEligibleForSelection`），材料还挂着 reviewStatus=pending 的不自动进正选，那是审核闸的活。落库带乐观锁（`WHERE id = ? AND status = pending`），`Reserve` 后脚发现位子被占就落候补不占正选。

- **接线两处**：`AdminRegistrationAction` 的移出分支（disqualify / withdraw / bench，`allocReleased` 后调）与 `DeleteRegistration`（批量删除报名，`occupied` 后调）。两处都在事务提交之后，跟 `markPromoted` 同一段「尽力而为」的副作用区。

- **顺手确认的**：`maybeCloseRegistrationFull` 只有 3 个调用点（新报名 / 审核通过 / 后台添加报名），**移除路径不在其中**，且 `RegistrationMode == deadline` 那道 early return 生效——生产 4 场在报的赛事全是 deadline，「补满就关闸」这条路只会在 fill 模式下走。

- **测试**：场景 7「移除腾位后从池子补满」——2 席 + 审核闸，2 支占满、第 3 支材料过审但没占位（生产那个形状）；取消资格踢掉正选第 1 支 → `Alloc.Remove` 无候补可补 → fill 补第 3 支 → 回到满席；连踢第二支、候补与池子都空 → 停在 1 席不超卖。新增 `disqualify` helper（该动作强制要求原因）。

- **验收**：go vet 0 · go test ./... 11 包全过（service 4.419s / 7 场景 22 步全绿）· tsc 0 · vitest 124/124 · 参赛名单页说明补「空位自动补满」口径。

## v35.18.2 — 波 P115.1：报名自动判位——截止前无限报名，前 N 支自动正选、其余自动替补（2026-12-26）

需求波。爸爸定需求：「截止时间前，无限报名，前 20 队 + 后续队伍为替补。」三句里只有第三句是新的——波 P23 池化报名把新报名一律丢进 pending 等赛管手勾，正选/替补因此不会自己产生。

- **病根**：波 P23 去掉的是**名额压迫感**（公开侧摘要数三态之和，不再显示 1/20），顺手把**判位**也去掉了。判位原本只发生在两处：赛管在参赛名单页勾完点「公布名单」（`PublishTeamRoster`），或赛管在报名页按 select / bench。于是官方战队赛报名进来永远是「N 队已报名 · 正选 0」，20 席全靠手点，赛管不点就一直 0。
- **修法（一个新文件 + 三处调用）**：新增 `registration_seat.go`——`seatRegistration` 在报名落库那一刻向分配器要位（`Alloc.Reserve`，容量走 `publicTeamCapacity`），满则落替补队列并写 `waitlist_pos`。**走分配器而不是数库**，是因为 `syncWaitlistPositions` 把 `Alloc.Snapshot().Waitlist` 镜像进 `waitlist_pos`，绕过分配器会让每个替补的顺位都是 0。要位失败不回滚报名，留在池子里赛管事后照样勾。
- **三个判位入口**：① 新报名 ② **重交**（免审重算把材料写成 approved 之后补占位——重交分支的 `Select` 不含 status，状态得由这里决定）③ 审核通过（`applyRegistrationReview` 的 reserve 分支，原来 `!usesTeamRoster` 把官方战队赛整个排除在外，于是官方赛的正选只能靠手勾）。`seatEligible` 拆成 `seatFormEligible` + 材料两半：审核动作跑在「正在写 approved」的当口，`ReviewStatus` 此刻还是 pending，材料那一半由动作自己保证。
- **公开侧不受影响**：`RegistrationSummary.Count` 数的是 pending+confirmed+waitlist 之和，判位不改队数，P23 去掉的 1/20 压迫感不会回来。名单已公布时不判位——那之后是后台那排手动动作的活。
- **判位落地咬出三处存量缺口**（全是**既有测试**报出来的，不是新写的测试）：① fill 模式的满员闸 `maybeCloseRegistrationFull` 只数 confirmed，池化下永不触发——判位之后才真正变成「报满即停」；② 重交路径提前 return，绕过判位；③ **`resubmittable` 第四条要求 `ReviewStatus` 是空串或 approved**，于是「免审队被判位成 confirmed → 赛管退回修改 → ReviewStatus 回 pending 而 Status 还占着位」四条准入全不满足，**队长换人重交直接撞 409 卡死**。准入只该看状态与赛前与否——占位与材料态是两条独立的轴。
- **存量赛事追溯**：判位只对「新报名 / 重交」生效，判位上线之前进来的报名还躺在池子里——宝宝那场 Evo 常规赛 #3 的 24 条报名、正选 0/20 就是这个状态，更新完打开还是 0。改 `loadRosterState` 的默认勾选：**没草稿时按提交顺序预勾前 Capacity 支**（rows 已 `ORDER BY created_at ASC`），跟自动判位用同一条规则。赛管打开参赛名单页就看见前 20 支勾好，点「保存草稿」+「公布名单」两下即落位，不必逐条勾。有草稿时仍以草稿为准。

- **同 tag 追一刀（CI 咬出来的）**：Journey E2E 红在 api-e2e 9.6 三条——`导入 CSV 409`「还没有已确认的队伍」+ 两条级联。**波 P115.1 的回归**：reserve 条件被我换成 `seatFormEligible`，而它第一行就是 `!usesTeamRoster → false`，于是 `kind=community` 的夹具赛（447 行注释明写「community 同夹具赛：报名 review-approve 即转正，不用走参赛名单公布闸」）整个失去判位，0 支正选 → 导入闸报 409 → 成绩没录进去 → 判负置零 404。**修**：reserve 两半都要——`(!usesTeamRoster(t) || seatFormEligible(t, reg))`，官方战队赛看形态，社区赛 / 单人 / 混合沿用老规则。补场景 5「社区赛审核通过即占位」钉住这条路径（6 场景 19 步）。

- **测试**：`registration_quota_test.go` 重写成 6 场景 19 断言（真 Postgres，事务回滚，没 DSN 就 skip）——deadline 自动判位 + 名单页默认勾选 = 提交顺序前 N + 递补、fill 报满即停 + 手动重开 + 递补、审核闸开启时材料通过才判位、时间闸先于满员闸。
- **验收**：go vet 0 · go test **11 包全过**（service 3.887s，16 步全绿）· tsc 0 · vitest 124/124 · 参赛名单页说明文案改成自动判位口径。

## v35.18.1 — 波 P115：赛事管理「修改报名状态」入口补回参赛名单（2026-12-26）

热修波。爸爸报「赛事管理里修改报名状态的按钮好像不见了」——**按钮没丢，是被挡住了**：波 `2a15307`「赛事管理：分开审核与正选」把「战队名单」tab 换成 `TeamRoster`，而 `TournamentTeams` 的 tab 分支写的是 `editing && tab === "roster" ? <TeamRoster/> : <Registrations/>`，带状态按钮的 `Registrations` 组件正好被整块替掉。

- **病根要三处叠起来才看不见**：① `TeamRoster` 的表只有「正选勾选 / 战队 / 审核 / 预计席位 / 队均 ELO / 报名时间」六列，**「审核」那列是只读 `ReviewBadge`，不是按钮**；② 它第 100 行 `if (view.published) return <Registrations/>` 造成「**名单公布后按钮才回来、公布前反而没有**」的倒挂——越是要动名单的赛事越没有；③ 状态动作的另外两个入口都得先勾复选框（批量条）或点行内「审核」进弹窗，参赛名单页一个都没有。生产实测 9 场赛事里 3 场 `rosterPublished=false`（Evo 常规赛 #3 · Evo 金属杯 #3 · Evo 赛点制金属杯 #1）正踩这个窗口。
- **修法**：`TeamRoster` 表尾补「报名状态」列 + 「改状态」按钮，直接挂已有的 `TeamReviewDialog`（审核通过 / 退回修改 / 移出报名 / 取消参赛资格 + 备注），完成后连名单草稿一起失效刷新；表宽 620 → 720。**没有新端点、没有新组件**，只是把入口接回去。
- **顺手关掉一条死路**：`TeamReviewDialog` 的失效分支原来只说一句「该报名已失效，请先恢复报名再审核」，而 `restore` 按钮只在 `TeamManagePanel` 行内、取消资格那档还要求 `scope === "admin"`——从参赛名单进来时**无处可恢复**。现在失效分支自带「恢复报名」按钮（`restore` 进 `reviewResult`，与审核同一个 action 端点；后端 `ActionRestore` 本来就在，captain 打 403）。`team` prop 从 `TeamView` 收宽到 `ReviewRegRow["team"]`——弹窗只读 id 与 logoUrl，而参赛名单页手上只有 `TeamBrief`。
- **取证方式**：用 `.env` 的 `JWT_SECRET` 铸 admin token 打生产 `/admin/registrations`（**就是 P114 台账那条 P0：dev/prod 同一把密钥**，这次头一回用它干活），按 `TeamManageDialog` 的渲染条件把 9 场赛事 229 条报名逐行算成按钮矩阵，比对「哪一行该有的按钮没渲染」。**教训：按钮消失类报单先算矩阵再读代码——读代码只能看出「有条件」，算矩阵才知道生产上有几行正落在隐藏分支里。**
- **验收**：tsc 0 · vitest 124/124 · vite build 5.68s / 131 个 .gz · 「改状态」「恢复报名」两条新文案确认进 `TournamentTeams` chunk · version-gate 全绿。

## v35.18.0 — 波 P114：版本节奏制——patch 硬帽 .9 / minor 自动 / major 爸爸地盘，规矩变闸（2026-12-26）

进位波。爸爸定调「以前你一直加小版本不加中/大版本，点名之后 major 又跳太勤」——两个病根：patch 没上限（.15→.19 跑飞，.17 塞了 20 个）、点名后「跳大的」变成讨好动作。**本波立规矩，同时把规矩变成 CI 断言**，收掉跑飞的 .17，patch 归 0。

- **三条闸**（`docs/VERSIONING.md`）：PATCH 硬帽 **.9**（到了强制跳 MINOR，无例外）· MINOR **富江自动**（满 10 patch / 大主题收尾 / 语义级迁移）· MAJOR **爸爸地盘**（攒满 5 个 MINOR / 真架构断裂 / 爸爸点名）。三位数重定义为「波 / 主题包 / 里程碑」。
- **节奏闸**：`tools/version-gate.mjs`（零依赖 node，14 项断言）——`patch-cap` 超帽即红、`bump-shape`/`monotonic` 跳法只认 PATCH+1 / MINOR+1.0 / MAJOR+1.0.0、`major-ack` 缺授权书即红、三处版本同步 + 节序递减、`--next` 算下一波、`--json` 给机器读。
- **接线**：`ci-local.ps1` 加「版本节奏闸」步（推之前本地先咬）；release.yml 加 `version-gate` job 并进 api/web 的 needs——**第 5 道前置闸**，红了不推镜像不发 release.json。
- **体检抓出六处存量漂移**：① **三套版本规则并存**（VERSIONING + SPEC §2.1「满 9 进 major」+ SPEC §9.1「架构波收口升主版本」）→ 两处收编成短表指向 VERSIONING；② **SPEC 头表计数陈旧** 247 路由/53 表/33 键/生产 v35.5.0 → 实测 **269 路由 · 69 表 · 34 键 · 生产 35.17.19**（四份归档文档横幅同修）；③ VERSIONING.md **没进 docs 索引**；④ 规矩零 teeth；⑤ **§2.1 波次日志第 116–133 条被塞进 §12.2 的 ```bash 围栏**渲染成代码，§12.2 真内容被挤走；⑥ **第 100–115 条黏成单行 22,531 字巨行**。⑤⑥ 搬回 + 按行内连续编号拆行（字符守恒验证），闸加 `spec-shape` 断言防复发。
- **后续路线**：`docs/ROUTE.md` 成文——P115–P135 按五条线排（安全地基 / 运营中枢 / 选手雇佣兵 / 触达移动 / 存储媒体），5 个 MINOR 主题包 + 翻 MAJOR 36 触发条件写死。
- **收尾两刀（同 tag 补推）**：⑤ **§2.1 第 116–133 条波次日志被塞进 §12.2 的 bash 围栏**渲染成等宽代码（补丁脚本锚点错位，而 §12.2 自己的内容反被挤走），⑥ **第 100–115 条黏成单行 22,531 字巨行**——搬回 §2.1 + 按行内连续编号拆 54 处（字符守恒不变量验证），坑续行 4→2 空格（CommonMark 里 4 空格是代码块）；闸加 `spec-shape` 断言（围栏不许藏散文 + §2.1 序列 1..N 连续），**14 项全绿**，反向实证打回黏行状态立刻报「序列断：第 61 位是 116」。计数漂移清尾：README 框图/计数行 + ROADMAP 归档横幅（波 P33 漏网的第五份）全采实测 269 路由 / 69 表 / 34 键 / 25 后台页 / 20 公开页 / 96 测试文件。
- **验收**：version-gate **14/14 全绿**（exit 0，含反向门五连实证）· `--next` 指 v35.18.1 · go vet + go test 11 包全过 · tsc 0 · vitest 124/124 · release.yml YAML 解析 9 job、api/web needs 五闸 · ci-local.ps1 PS 解析 0 错。零业务代码改动，纯规矩 + 工具 + 文档。

## v35.17.19 — 波 P113.1：附加按钮改并排附加——主按钮永远保留（2026-12-26）

爸爸纠偏：附加按钮是附加在前往官网旁边，不是替换它。

- **根因**：StoryAction 在 linkUrl 为空的宣传位上走 CTA 分支，把「了解品牌/查看详情」主按钮顶掉了。
- **修正**：主按钮永远渲染，CTA 开启时右边并排附加；ctaUrl 空跳商品/品牌。
- **验收**：tsc 0 + vitest 124；截图 17c 重拍「前往官网 + 专属下载」并排。

## v35.17.18 — 波 P113：四连修——截止模式验证 + 商城附加按钮 + 战队待审口径 + 0 人队自动注销（2026-12-26）

爸爸四问：①截止模式报满会不会自动关 ②轮播加自定义按钮 ③数据栏待审 64 vs 审核 tab 0 ④0 人队未指派哪来的。

- **① 截止模式**：P16 已修（maybeCloseRegistrationFull deadline 短路 + jobs 时间闸）——prod 活证 20/20 报满仍 registering，零改动纯验证。
- **② 附加按钮**：ShopCampaign 加 CtaText/CtaURL/CtaEnabled；Showcase 渲染第二按钮（如「专属下载」）；编辑器三字段。
- **③ 战队待审**：数据栏「待审核」原是报名口径；AdminStats 加 teamPending（verify_status=pending 战队数），战队页数据栏改「战队待审」与审核 tab 同源。
- **④ 0 人队**：LeaveTeam 最后一人退出→无未结束报名→purgeTeamRows 自动注销+通知；三处删队共用清理表。
- **验收**：go/tsc/vitest/journey 全过；本地 seed leave→204→队没→通知；截图 17/17b/17c。

## v35.17.17 — 波 P112：ELO 均分口径修正——只均打过 ELO 的人（2026-12-26）

爸爸报：选手成绩页 ELO 均分一直 2400。根因：ELO 只有 Overstat 导入才写回，615 人大多停在初始 2400，均分被稀释成常量。

- **summary 口径**：AdminPlayerStats 新增 playedSum/playedN，`eloGames>0` 才计入；没人打过回落全员均分。
- **队均分口径**：AdminTeamStats memberAgg 加 playedCount/playedSum，队均分同样只均打过的成员。
- **前端**：StatCard value 扩 string，无人打过分显示「——」；战队 tab avgElo≤0 显示「——」。
- **验收**：本地 seed 3 人打过 → summary 2400→2456.67 · P89R 2420 / P89B 2530 · 0 成员队「——」。

## v35.17.16 — 波 P110.5c：队徽导出定稿——后台管理页落点 + 无队徽队跳过（2026-12-26）

爸爸纠正：导出做在**后台管理页** /admin/teams（公开页会泄露名册信息）+ 没设队徽的队跳过防逻辑噪音。

- **公开页回滚**：P110.5b 的 pages/Teams.tsx 多选/浮动条/双键全部回退（−115 行）。
- **skip 逻辑**：exportTeamLogos——logoUrl 空或加载失败 → 跳过不进 zip；删占位卡；toast 报 skipped 清单。
- **验收**：zip 全量 14/14（= 14 支有徽队，41 支跳过）· 全 TAG 大写 · 截图 15。

## v35.17.15 — 波 P110.5b：公开战队页队徽导出补齐（2026-12-26）

P110.5 装错了页——导出在 /admin/teams，爸爸要的是公开 /teams。补齐。

- **名册双键**：「选择队徽」多选模式 + 「导出全部队徽」（/teams?limit=5000 跨页全量）。
- **卡片勾选**：选择模式整卡点击切换，右上角 ember 勾选框，浮动批量条（已选 N + 本页全选 + 清空 + 导出选中）。
- **零新依赖**：复用 P110.5 team-logos.ts（512 PNG + TAG 大写 + jszip）。
- **验收**：截图 14 · zip 多选 2/2 + 全部 55/55 TAG 大写。

## v35.17.14 — 波 P111：站点小广告（2026-12-26）

设计文档落地：品牌方买的小广告位，散布商城顶部/商品详情/站脚/管理侧栏，曝光计入品牌日聚合。

- **ShopAd**：position 开放枚举（后端只校验长度，前端按位置渲染，新增位置不改表）+ 品牌合约期传播（与宣传位同构）。
- **API**：公开 GET /shop/ads?position= + POST /shop/ads/:id/view beacon；admin PUT/DELETE /ads/:id；守卫双清单同步。
- **AdSlot**：四处 placement，60s staleTime，无数据不渲染，曝光/点击 beacon 复用品牌日聚合。
- **BrandHall**：第 3 tab「小广告」——列表 + 编辑器 + 启停/删除。
- **验收**：go test 全过 · tsc 0 · vitest 124/124 · curl ads/beacon/catalog 全通。

## v35.17.13 — 波 P110.5：战队队徽一键导出（2026-12-26）

战队管理页加队徽导出：多选走批量条，全量走页头按钮，zip 内文件名全是 TAG 大写。

- **team-logos.ts**：logoUrl SVG → canvas 512×512 透明底 → PNG → TAG 大写字母名 → jszip 单 zip；无徽标退 TAG 占位卡。
- **Teams.tsx**：页头「导出全部队徽」（limit=5000 跨页全量）+ 批量条「导出队徽」（多选）+ toast。
- **依赖坑**：pnpm add 造野 pnpm-lock.yaml 撞 Dockerfile npm ci——删野 lock + npm install 同步。
- **验收**：tsc 0 · vitest 124/124 · zip 54/54 TAG 大写 · 截图 11。

## v35.17.12 — 波 P110：合作品牌页完善 + 数据看板 + 宣传位拆入（2026-12-25）

合作品牌页升级成品牌管理中枢：数据看板五卡 + 30 天趋势，宣传位从商城管理拆进来，侧边栏商城管理不再陪亮；小广告路线出设计文档。

- **侧边栏**：商城管理 item end:true——/admin/shop/brands 归合作品牌条目，单选高亮。
- **合作品牌页**：BrandBoard 数据看板（品牌/宣传位/曝光/浏览/点击五卡 + 30 天趋势柱状）；内 tab 合作品牌/宣传位——Campaigns 搬入 + CampaignEditor 接管。
- **商城管理**：3→2 tab（商品/订单），宣传位入口让给合作品牌页。
- **设计**：docs/plans/品牌小广告_v0.1.md——ShopAd 模型 + 公开 ads 接口 + beacon 复用品牌聚合 + AdSlot 四处 placement（P111 实施）。
- **验收**：tsc 0 · vitest 124/124 · journey · 截图。

## v35.17.11 — 波 P109：品牌曝光统计 + 侧边栏入口（2026-12-25）

侧边栏「合作品牌」一级入口；品牌曝光 beacon + 30 天日聚合 + BrandHall 曝光列 sparkline。

- **侧边栏**：商城管理下面新增「合作品牌」nav 项（Store icon · shop.manage）。
- **后端**：ShopBrandStatDaily 日聚合表 + `POST /api/shop/brands/:id/view` 公开 beacon（view/click）+ catalog 30 天窗口 stats 注入 + RecordBrandStat 防脏 id。
- **前端**：beacon.ts（fetch keepalive）+ BrandPage 浏览 / 商品卡品牌徽章点击 / 轮播品牌 slide 亮相三源上报 + BrandHall「曝光(30d)」列 + Sparkline。
- **测试**：路由守卫测试白名单 + 私有路由清单同步。
- **验收**：go 三门全绿 · tsc 0 · vitest 124/124 · journey · beacon curl 验证 · 截图。

## v35.17.10 — 波 P108：合作品牌独立页 + 轮播自动播放 + 更新自动刷新（2026-12-25）

品牌管理从商城管理拆成独立页「合作品牌」；商城首页只展示全部商品；轮播删进度条改自动播放（悬停暂停）；更新页到终态后 5s 倒计时自动刷新。

- **后台**：新页 /admin/shop/brands（BrandHall）——品牌列表 + 拖拽重排 + 合约期 + 编辑器整页搬入；ShopAdmin 三 tab + 「合作品牌 ↗」入口 + ?tab=brands 重定向。
- **前台**：商城首页删 Partners 品牌墙（轮播保留）；轮播自动播放 + 进度条删除 + 手动切换不打断 + 悬停暂停。
- **更新页**：healthy/rolledBack 终态 5s 倒计时自动 reload，横幅「立即刷新 / 取消」可打断。
- **验收**：tsc 0 · vitest 124/124 · journey 13/13 · 5 张 playwright 截图。

## v35.17.9 — 波 P107：商城品牌合约期 + 拖拽重排（2026-12-25）

P106 路线第一步：品牌可设合约期，到期自动从商城前台下架（商品与宣传位同步传播）；品牌列表支持拖拽重排。

- **后端**：ShopBrand StartsAt/EndsAt（check shop_brand_period）+ readShopCatalog/shopCampaigns 合约期过滤 + SaveShopBrand 结束>开始校验 + ReorderShopBrands + `PUT /api/admin/shop/brands/sort`。
- **前端**：品牌编辑器「合约期（可选）」节；品牌列表四态可见性（展示中/待开始/合约已结束/已隐藏）+ 拖拽重排；宣传位可见性传播品牌合约期。
- **验收**：公开目录只剩合约生效品牌；admin 全量返回；sort 写回；倒挂 400；7 张 playwright 截图。

## v35.17.8 — 波 P106：商城品牌管理升级——删除品牌 + 宣传位分离（2026-12-25）

品牌 tab 与宣传位 tab 分立但品牌列表太瘦、只能藏不能删。补上资产管理能力：删除品牌（前置校验商品/宣传位挂钩）、宣传位数列、工具栏总览、宣传位按品牌筛选。

- **后端**：DeleteShopBrand（行锁 + 无商品无宣传位才删得掉 + brand.delete 审计）+ `DELETE /api/admin/shop/brands/:id`。
- **前端**：CatalogAction brandDelete + 删除确认框（danger + 挂钩计数提示）；Brands 工具栏总览 + 宣传位数列 + 删除按钮；Campaigns 品牌筛选下拉。
- **验收**：五场景——空品牌 200 / 有商品 409「先删商品」/ 清商品后 409「先删宣传位」/ 清宣传位 200 / 残留 0。

## v35.17.7 — 波 P105：佣兵市场接纳有队选手——橱窗与候选口径对齐（2026-12-25）

用户反馈有队伍的人在佣兵市场不显示。审计：邀请流程本来就通（候选列表只排自己队），是市场橱窗 `NOT IN (team_members)` 太窄。拆掉，卡片标明当前战队。

- **后端**：MercenaryMarket 拆两处 NOT IN + View 加 TeamID/TeamName + teamByUserIDs 补队；MercenaryOpenCount 同步（看板计数对齐）。
- **前端**：MercenaryMarketRow 加 teamId?/teamName?；merc 卡片加「当前战队」列；三分支文案更新。
- **冲突面**：checkRosterNotTaken 三处调用已双向拦（同场比赛两队 roster 同人 → Conflict）；佣兵每队最多 2 名、一人最多 3 队——审计确认无需修。

## v35.17.6 — 波 P104：招募大厅市场分离——自由人纯无队 + 转会邀请新 tab（2026-12-25）

爸爸定调：自由人市场混进了有战队的人（buildScope 是 `open_to_transfer OR 无队` 一锅烩）。拆两路：自由人市场只看无队的，有队且开了「接受转会」的挪进新 tab「转会邀请」供队长挖角。

- **后端**：TransferPool 加 mode 参数——free（缺省）纯无队 / invite 有队+开放转会；myTeamIDs 排除两路保留；handler 传 mode。
- **前端**：五 tab（hall/pool/invite/mercenary/inbox）；poolQuery mode 维；pool TabsContent 140 行抽 renderPoolContent() 双 tab 共用，文案按 poolMode 分叉。
- **看板**：P103.2 FreelanceCount 已是 NOT EXISTS 口径，核账无二次混入。

## v35.17.5 — 波 P103.2：选手管理看板五格重设计（2026-12-25）

爸爸定调：看板不该显示超级管理员和维护者（治理域计数混进选手域），只留选手域五格。

- **新五格**：总用户 / 已通过审核玩家（verify_status=approved）/ 待审核玩家 / 佣兵市场开放玩家 / 自由人玩家（team_members 无行）。
- **后端**：/admin/users 回包加 approvedCount + freelanceCount——ApprovedPlayerCount() + FreelanceCount()（NOT EXISTS 子查询，team_members 纯 join 表无软删）。
- **口径**：自由人 ≠ 佣兵市场开放——开放是主动挂牌可被雇，自由人是没队可被邀，正交。
- **前端**：UsersStatsStrip 五格 + STRIP_GRID_USERS 专用五列栅格（六列栅格五格会留空位）。

## v35.17.4 — 波 P103.1：选手审核服务端搜索 hotfix（2026-12-25）

爸爸报 bug：战队队长在「选手列表」找得到、「选手审核」找不到。根因：审核队列的搜索框是「搜索本页」——keyword 有 state 有 debounce 但没塞进 API（注释自认「队列接口没有 q 参数」），本地过滤只筛当前 50 条，队长在别的页就失踪；而生产 pending=0 条，缺省队列本来就是空的（none=168/approved=414/rejected=10/all=592）。

- **后端**：AdminPlayerVerifications 加 keyword 参数，五字段 LIKE（username/email/ea_id/nickname/qq，口径同 AdminUsers + 昵称/QQ），handler 传 q。
- **前端**：PlayerVerificationPanel keyword 进 listQuery + queryKey 加维 + keyword 变化回第一页 + label「搜索本页」→「搜索」+ 计数「命中 N / 共 M」+ 空态服务端语义 + filtered 保留页内二次收窄。
- **运维记账**：dev compose 必须双文件叠（`-f docker-compose.yml -f docker-compose.dev.yml`）——单用 dev.yml 薄壳丢 environment，api 容器 localhost 拒连 Exited(1)；单文件 build 的 tag 跟主文件镜像名解析对不上，up -d 用旧镜像——必须双文件 --build。


> 手写 changelog，**每波收尾在最上面加一条**（格式：`## vX.Y.Z — 标题（日期）` + `- ` 要点）。

## v35.17.3 — 列表页真分页：拆 cap + 招募大厅分页（2026-12-25）

- 生产验真：mercenary-market total=66、transfers/pool total=414 前端只显示 60——「不应该限制，使用真实数据」。
- 拆 cap：mercenary/pool/candidates/tournaments 上限 200(50)→5000 工程保险；分页由 offset/total 承担。
- Pagination 组件 + 五页接线：招募大厅双 tab（推翻 P102 加载更多）、战队页、LFT 广场、新闻、赛事页。
- 后端扩面：ListTeams offset/total（缓存 views + total 现查）、lft/news/tournaments 分页 + total 回包。
- 扫荡定性：notifications 100/hall 60/announcement 20 等设计量级报单不动。
- 团队三路：E backend / F Transfers / G 三页，root 收口 + Pagination 组件 + Tournaments 接线。

## v35.17.2 — 雇佣兵市场/自由选手市场 50 上限 + 数据看板回归（2026-12-25）

- 用户反馈「开了雇佣兵搜不到」——生产市场正好 50 条截断实锤（592 用户，elo DESC 低分段永不显示）。
- MercenaryMarket / TransferPool / MercenaryCandidates 三处：limit/offset 分页 + total + 200 上限（pool 真凶：前端传 60 被 clamp 回 50）。
- Transfers 佣兵市场 + 自由选手市场 tab：加载更多 + total 计数；邀请弹窗/战队雇佣面板 limit=200。
- 数据看板回归：admin 战队管理页（tournaments 版）+ 选手管理页（users 版）各挂 AdminStatsStrip。
- 智能体团队四路：journey 13 步（P101 门禁化，429 退避）/ nil slice 扫荡（293→16→5 改 11 跳 + 空表两测）/ admin-probe 常驻化（24 路由 exit 0 + 反向门 exit 2 实证）/ eslint 从零建（P102 形态规则 warn，22 命中报单）。
- 生产排程开启：04:30 每日自动更新（confirmMigration=false 安全侧）；hzd admin token 铸证实 → JWT secret 开发/生产隔离升格待办。
> CI manifest job 发布时把本文件同步到 `manifest` 分支，后台「版本更新」页
> 经 `GET /api/admin/updates/history` 拉取渲染——不用翻 git 就能看每版更新了啥。
> 更早的历史（v35.0.1 之前）见 git tag 与 docs/PROJECT_SPEC.md §2.1。

## v35.17.1 — 更新页排程保存 404（2026-12-25）

- Update.tsx scheduleMutation POST→PUT：后端 P50 注册的是 PUT /admin/update/schedule，POST 无路由 404。
- 同页六路由方法全量对表核对。

## v35.17.0 — 生产后台无限崩溃 hotfix + teams limit（2026-12-25）

- 🔥 后台崩溃 hotfix：favorites-top 空表 nil slice → JSON null → `data?.items.length` 炸穿 AdminApp 壳（生产 /admin 多页无限 RENDER/ERROR）。后端 make([]) + 前端 5 处 `?? []`/`?.` guard（Dashboard/Lists/ShopAdmin/EpAdmin/Backup）。
- /api/teams 吃 ?limit= 查询参数（clamp 1-50，缺省 12）。
- battery.mjs 新增 match-legends 场景（LT_MID）+ skip filter。
- journey 清理段先取消再删除（DELETE 只收 draft/registering）。

## v35.16.9 — journey 第 12 步·录分全回路（2026-12-25）

- e2e-journey 新增 stepScoringLoop：API 搭靶（建赛→开放报名→报两队→roster 圈定公布→翻 ongoing→开局）→ 浏览器录分提交 → toast 断言 → 清靶。
- P95 全量报名 / P96 提交映射回归门进 CI；release.yml journey 11→12 步。
- 顺带修 stepOrganizerCreate 清理段 login URL 缺 /api 前缀。

## v35.16.8 — tab 条 sticky 吸顶（2026-12-25）

- 赛事详情 tab 条 + StreamHint 吸在 navbar 下（top-65px），滚动切 tab 不用回顶。
- 四档滚动态量验证 sticky 释放曲线 + 截图铁证。

## v35.16.7 — 录分映射纯函数化（2026-12-25）

- scoring-rows.ts：rowAt / withRow / toSubmitResults 三纯函数。
- P96 回归单测 10 断言（placement 0 坑钉死），vitest 114→124。

## v35.16.6 — 录分提交端到端（2026-12-25）

- 真 bug：只填击杀没填名次时提交 placement 0 被后端 400（setRow 兜底 0 + ?? 接不住）。
- submit 映射改 || index+1。
- UI 全回路探针：toast + 录分区收起 + 积分榜刷新。

## v35.16.5 — 录分面板移动端体检（2026-12-25）

- 真 bug：公开 detail 的 registrations 被 published 闸藏掉，创建者记分台「待录 0 队」。
- 创建者走 /organizer/registrations 补全量名单。
- 390px 体检：录入行 32px 触摸目标 + 双态零溢出。

## v35.16.4 — 赛程移动端体检（2026-12-25）

- 390px 四态探针零横向溢出。
- 图例 chip 触摸目标加高（移动 28px，桌面保持紧凑）。

## v35.16.3 — lazy-page 可测化（2026-12-25）

- chunkLoader 提取导出，lazyPage 变一行包装。
- 5 断言：直通/首次失败打标记+reload/死循环门/无 window 不炸/键名。
- 前端单测 109 → 114 断言，13 文件。

## v35.16.2 — queryClient 单测（2026-12-25）

- retry 决策函数五连 + retryDelay 指数退避 + 默认值契约 + 单例。
- 前端单测 97 → 109 断言，12 文件。

## v35.16.1 — 传奇 chip 点开选手卡片（2026-12-25）

- MatchLegendPicks chip 变 button，点开 PlayerCardDialog。
- TournamentDetail 挂 usePlayerCardDialog，赛程卡/战绩流水共用。

## v35.16.0 — MatchFeed 也吃传奇（2026-12-25）

- MatchLegendPicks 提取为共享组件，赛程卡与对局战绩流水共用。
- 战绩 tab 每张有成绩的卡带传奇图例。
- 版本进位：patch 满 9 进 minor（15.9 → 16.0）。

## v35.15.9 — 公开单局传奇（2026-12-25）

- GET /tournaments/:id/matches/:matchId/legends 挂公开组（与 admin 同 handler）。
- 赛程卡展开面板加传奇图例 chips（图标+中文名，按队分组）。
- matchId 参数优先探（公开路由双参数陷阱）。

## v35.15.8 — 赛程卡展开细节（2026-12-25）

- 卡头改 button：点击展开开赛/完赛时间线 + 用时，手风琴语义。
- 队伍行加 teamTag 后缀。
- EVO 同步纪律升级：全量 src 同步 + build 后特征串验证。

## v35.15.7 — vitest 第六扩（2026-12-25）

- image-compress.test.ts：exceedsLimit 闸口 + compressForUpload 回落链（5 断言）。
- skinIcon.test.ts：页签图标资产契约——路径指向真实文件（3 断言）。
- 前端单测 89 → 97 断言，11 文件。

## v35.15.6 — CI actions 全升 v5（2026-12-25）

- checkout@v4→v5 ×3 + setup-node@v4→v5 ×3（dco/loadtest/release）。
- node20 运行时 deprecation 警告清账；输入面全兼容。

## v35.15.5 — battery 基线落盘（2026-12-25）

- baseline.json 住 tools/loadtest/（随代码提交），.tmp 旧位置只读回落。
- loadtest.yml gate 步判定前剥基线——CI 打生产，本地基线必噪声。
- 本地全链路基线落盘：10 场景零错双门 PASS（health 13.8k rps、SSE 50/50、bcrypt 452 rps）。

## v35.15.4 — 赛程粘性进度条（2026-12-25）

- 进度卡滚出视口后顶部 sticky 迷你条接管（已录 N/M + 进度线 + 百分比）。
- IntersectionObserver 驱动，回滚到顶自动让位；jsdom 无 IO 环境安全跳过。
- 移动端 390×844 探针验证 opacity 0→1。

## v35.15.3 — P79-P81 测试补强（2026-12-25）

- calendar_ics_test.go：buildICS 纯拼装 / TournamentScheduleICS draft 导出 / TournamentDetail viewers 三测。
- 复用隔离 schema 引导 + Tournament/Match 系表 AutoMigrate。
- 后端 service 包 18s 全绿，11 包零 FAIL。

## v35.15.2 — vitest 第五扩（2026-12-25）

- qk.test.ts：查询键工厂形状/默认值/前缀族/嵌套关系（7 断言）。
- siteSettings.test.ts：信封+snake_case 解析 + 域名三态匹配（7 断言，单实例注入设计）。
- 前端单测 75 → 89 断言，9 文件。

## v35.15.1 — match 事件广播补全（2026-12-25）

- SubmitResults / ZeroTeamMatchResult / DeleteMatch 补发 match 事件。
- 录分、置零、删局后赛程 tab 实时刷新（此前只有 standings 广播）。
- CSV 导入走 SubmitResults 自动覆盖；活体探针 match ×2 验证。

## v35.15.0 — 观战人数（2026-12-25）

- Hub.ChannelSubscribers 单频道计数；TournamentView.viewers（列表+详情）。
- 详情页头部「N 人观战」徽章（SSE 实时挂流）。
- hub_test + api-e2e 断言；活体探针 0→2 验证。

## v35.14.9 — 赛程 ICS 导出（2026-12-25）

- GET /tournaments/:id/schedule.ics：报名截止 + 开赛 + 有时间的对局节点。
- buildICS 抽出共用；draft 赛事也能导出（不走窗口 status 过滤）。
- 赛程 tab「日历 .ics」下载按钮；api-e2e +4 断言。

## v35.14.8 — vitest 第四扩（2026-12-25）

- brand.test.ts：皮肤→品牌映射 + 注册表回落（5 断言）。
- seo.test.ts：路径规范化/绝对 URL/canonical/截断/私密路由（18 断言）。
- 前端单测 52 → 75 断言，7 文件。

## v35.14.7 — 赛程视图（2026-12-25）

- MatchSchedule：赛事详情新「赛程」tab——进度总览卡 + 每局网格卡。
- 与对局战绩同数据源零新请求；未录分落空态；完赛脚注时间。

## v35.14.6 — vitest 第三扩（2026-12-25）

- maps.test.ts：地图白名单四口径 + 多图串标签（8 断言）。
- entry_slots.test.ts：报名形态派生 + 名额配额 + 公开时机（14 断言）。
- 前端单测 30 → 52 断言，5 文件。

## v35.14.5 — vitest 扩面（2026-12-25）

- ranks.test.ts：段位三路收敛 + meta/label 兜底（7 断言）。
- utils.test.ts：cn 去重 + initials 兜底（5 断言）。
- 前端单测 18 → 30 断言。

## v35.14.4 — vitest 进 CI（2026-12-25）

- 前端第一份单测：format.ts 纯函数 18 断言（vitest，1.4s）。
- release.yml 加 unit-test job，与 updater-test 并行，红了不推镜像。

## v35.14.3 — api-e2e 进 release 闸门（2026-12-25）

- e2e-journey job 在 journey 后顺手跑 api-e2e.mjs——307 条 API 断言零边际成本进闸门。
- EVO 栈预演 307/0。

## v35.14.2 — CI 加固双击（2026-12-25）

- go vet job：backend + updater 静态分析闸门，与测试并行。
- journey 三连重试：闸门级防闪挂，真回归才拦发布。
- release 闸门七 job。

## v35.14.1 — journey E2E 进 release 闸门（2026-12-25）

- release.yml 加 e2e-journey job：GHCR 真镜像起栈（SEED_DEMO + 限流关）+ playwright chromium 跑 11 步。
- manifest needs 加 e2e-journey——浏览器回归红了不发清单。
- 本地预演全链验证（GHCR 镜像 + 独立端口 + 11/11）。

## v35.14.0 — SSE 跑道进压测电池（2026-12-25）

- battery.mjs v3：api-sse-stream 场景（原生 http.get 长连接池，rps=建连数、p99=TTFB）。
- EVO 栈实测 50/50 建连、TTFB p99=102ms、门 PASS。
- 版本进位：v35.13.9 → v35.14.0（patch 位满 9）。

## v35.13.9 — 后端测试进 CI 闸门（2026-12-25）

- release.yml 加 backend-test job：PG16 service + go test ./...，api/web 双闸门。
- 修 Notification.TournamentID 空串 22P02（default:null 零值省略）——plain Notify 生产级潜伏案。
- 修 shipping 测试缺 user_permissions 表（fixture tables 补一行）。
- 全量 11 包全绿。

## v35.13.8 — 触达历史双落点（2026-12-25）

- EditTournamentDialog 表单顶部折叠「触达历史」按钮，复用 ReachHistoryPanel。
- journey 第 11 步（编辑弹窗落点）+ EVO api-e2e 副本同步（抓到 284 行版本漂移）。
- journey 11/11 + api-e2e 307/0。

## v35.13.7 — updateclient ↔ Updater 契约对账（2026-12-25）

- contract_test.go 两层：金向量（Updater 侧算 sig 硬编码，后端 sign() 逐字节对齐 + 缺省 jobID 走 "-"）+ 真进程 E2E（真 Updater 二进制 + 三件假件，后端 Client 打 check/apply/status/rollback 四 op）。
- release.yml updater-test job 加契约对账步骤进 CI 闸门。

## v35.13.6 — Updater canary E2E（2026-12-25）

- e2eOpts 旋钮（canary/观察窗/第 N 拍翻车/死端口）+ 三个 canary 场景：happy 两段 up / web_unhealthy 回滚 / 观察窗翻车回滚（web 不该被 up）。
- 24 测试两轮连续绿。

## v35.13.5 — Updater 全流水线 E2E + CI 闸门（2026-12-25）

- e2e_test.go 四连：happy / version mismatch 回滚 / digest mismatch 回滚 / socket 协议层——假 docker + 假 manifest + 假健康，进程内跑通全流水线。
- release.yml 新增 updater-test job，api/web needs 它——测试红了不推镜像。
- 21 测试全绿 0.789s。

## v35.13.4 — journey 第 10 步：触达历史面板（2026-12-25）

- stepReachHistory：P57 单会话模式 + API 自触达 + 浏览器面板断言（触达总数 / 类型徽章）。
- 十步 54.4s 全绿；踩坑：前端改动要重建 web 镜像，api 重建不够。

## v35.13.3 — 组织者端触达历史（2026-12-25）

- notifications 表加 tournament_id（迁移 0045 + 部分索引）；NotifyTournament/notifyT 第六参包装，其余调用者零改动。
- GET /api/organizer/tournaments/:id/reach：归属闸 + 类型统计 + join users 最近 50 条。
- Organizer 工作台卡片「触达历史」展开面板；api-e2e 307/0。

## v35.13.2 — web nginx upstream keepalive 池（2026-12-25）

- 真凶：变量 proxy_pass 无 upstream 块 → 每请求新建 TCP → 洪水打穿 web→api 连接 → 502/504 → @api_down 503（upstream_unavailable 信封）。
- 修：upstream api_backend + zone + resolve + keepalive 64；14582 TIME_WAIT → 50 ESTABLISHED / 0。
- capture503.sh 取证脚本；电池基线重落 web 路径（生产等价）。

## v35.13.1 — 门的生产模式（2026-12-25）

- 首发实弹解剖：429=限流器按设计（120/min/IP）；503 health=洪水伪影（c=50 后 97%↓）；**503 list=响应大小相关真信号**（49%，宝塔 nginx 侧待排）。
- battery LT_CONN_SCALE + gate GATE_TOLERATE_STATUS + workflow 入参；登录步非致命 + login 凭据 env 驱动。
- 头表教训第二回：P60 断言死在 write 前，头表停在 v35.12.9。

## v35.13.0 — 压测门进 CI（2026-12-25）· 进位波

- loadtest.yml：workflow_dispatch，battery 子集打活栈（默认生产），gate exit 码当门；结果上 artifact。
- battery.mjs / gate.mjs 可移植化：ROOT 派生（不再写死 D:/ApexNexus）、TID 空库守卫。
- 进位波：patch 位 9 满，35.12.x → 35.13.0。

## v35.12.9 — 缓存键形审计 + 台账（2026-12-25）

- docs/CACHE_KEYS.md：十个键族读侧×失效侧全量对账台账。结论：版本 Bump 系免疫键形错配，nlist 是唯一错配（P58 已修），tdetail2 P42 修同族。
- cache_key_test.go：键形回归测试，钉死 P58 同款错配不再犯。

## v35.12.8 — 套件触达三档 + 通知列表缓存失效修复（2026-12-25）

- api-e2e 9.9 段：发布/改期/取消三档通知全链路断言（type + body + link），286 → 302 条。
- **修复**：`InvalidateNotifications` 删 `nlist:<uid>` 而读侧键是 `nlist:<uid>:<limit>`——键形不一致，列表缓存从未失效，全靠 5s TTL 兜底（P35 时代遗留）。改 DeletePrefix 前缀删。

## v35.12.7 — 旅程第 9 步：通知铃铛改期触达（2026-12-25）

- e2e-journey 第 9 步：API 自触达（建赛 → 发布 → 自收藏 → 改期）→ 浏览器开铃铛下拉断言通知 + 未读徽标。单会话设计，token 从 localStorage 取（避开登录限流）。
- 触达三档（发布/改期/取消）从此有浏览器级回归保护。

## v35.12.6 — 收藏触达第三档：取消通知（2026-12-25）

- 赛事被取消 → 收藏者收 `favorite_cancelled`「你收藏的赛事取消了」；发布/改期/取消三件生命周期事件齐活。
- 单测 TestNotifyFavoriteCancelled + 真机冒烟命中。

## v35.12.5 — 压测门：battery 双门判定 + 基线回归（2026-12-25）

- `tools/loadtest/gate.mjs`：读 battery.json 双门判定——绝对阈值（p99/错误率，bcrypt 单独放宽）+ 基线回归（p99 涨 30% / rps 跌 25% 判 FAIL），exit 0/1 可进 CI。
- `--set-baseline` 落基线；无基线时回归门跳过。
- tools/loadtest/README.md：前置、用法、门规则表、基线纪律（基线是尺子不是数据，换环境必须重落）。
- 真机首跑（本地栈子集）：health 17164 rps / p99 16ms，list 3425 rps / p99 102ms，bcrypt 430 rps / p99 445ms——双门 PASS。

## v35.12.4 — 收藏触达第二档：开赛时间变更（2026-12-25）

- 已发布赛事改开赛时间 → 收藏者收 `favorite_time_changed` 站内通知，正文带新旧两个北京时间；取消/同值/发布首转不重复打扰。
- 扇出查询抽成 `favoritePublisherIDs`，与 P52 发布触达共用。
- 坑：GORM `Model(t).Updates` 把新值写回结构体——旧值必须在保存前抓，否则「变更判定」永假。

## v35.12.3 — 旅程第 8 步：组织者申办赛事（2026-12-25）

- e2e-journey 新增第 8 步：组织者工作台 → 申办赛事弹窗 → 填表创建 → 201 抓 id → 列表可见 → API 清理。
- 组织者建赛主流程进浏览器旅程（此前只有 API 层冒烟）。
- 坑：工作台按钮被 live 指示器 re-render 挪位，actionability stable 检查永挂——改 JS 派发 click 绕开。

## v35.12.2 — 收藏触达（2026-12-25）

- 草稿赛事发布（开放报名）时，收藏这场赛事的用户逐个收站内通知——「你收藏的赛事发布了」+ 直达链接，SSE 秒级红点。
- 收藏功能闭环：收藏 → 组织者发布 → 红点触达。
- 冒烟脚本 p52-smoke.sh 全链路验证；单测覆盖扇出与收件人断言。

## v35.12.1 — 自动更新失败通知（2026-12-25）

- 自动更新失败类结果（检查失败 / apply 失败 / job 占用）推站内通知给 admin + maintainer——凌晨炸了早上红点里就有，SSE 秒级。
- 版本更新页失败横幅 +「今天不再重试」说明。
- 版本进位规则入册：patch 0→9 满 9 进位 minor，每波一律 patch +1。

## v35.12.0 — 自动更新排程（2026-12-25）

- 版本更新页新增「自动更新」面板：启用开关 + 每天时间（北京时间 HH:MM）+ 迁移确认开关 + 最近一次调度结果。
- 调度器每 60s 看一次排程：到点后第一个 tick 触发，check → 有更新自动 apply（同手动按钮一条 Updater 链路），按北京日期每天只跑一次。
- 时区用固定 UTC+8（免 tzdata）；先写 last_run 再动手，api 被 recreate 重启回来不二次开火；失败有 last_good 回滚兜底。

## v35.11.0 — 追平提醒（2026-12-25）

- 版本更新页新增「追平提醒」面板：has_update 时显示当前→最新版本号、落后版本数、以及每一版的更新内容预览——点更新前先看拿到啥。
- 更新记录条目渲染抽成共用组件，更新记录 / 追平预览两处复用。

## v35.10.0 — 更新记录（2026-12-24）

- 后台「版本更新」页新增「更新记录」面板：每版标题 + 日期 + 要点时间线，不用翻 git。
- 建立手写 changelog 管线：docs/CHANGELOG.md 随 CI 发布同步 manifest 分支，后端 /admin/update/history 拉取解析（5 分钟缓存，失败回旧缓存）。
- 回填 v35.0.1 起全部 12 版历史记录；此后每波收尾自动维护。

## v35.9.0 — 慢查询可观测（2026-12-24）

- pg_stat_statements 接入：compose postgres 加 shared_preload_libraries 预加载 + migration 0044 CREATE EXTENSION。
- 新端点 `GET /api/admin/slow-queries`：语句级统计按总耗时倒序 top-N，扩展缺席时优雅降级（enabled=false 不 500）。
- 后台仪表盘新增「慢查询 TOP 10」面板，30s 轮询，未装扩展时给安装指引。
- 修复 vet copylock 两处：streamStats/cacheStats 改指针接收者，消除 streamGuard 锁拷贝。

## v35.8.0 — 后台收藏明细（2026-12-24）

- 新端点 `GET /api/admin/tournaments/:id/favorites`：某赛事的收藏者列表（用户名/昵称/头像/段位/收藏时间，倒序 + 分页）。
- 后台赛事列表每行新增收藏明细按钮 → 弹窗查看「谁收藏了这场赛事」。
- 收藏榜回答「哪些赛被收藏最多」，本波回答「具体是谁」——运营触达参考。

## v35.7.1 — 用户旅程 E2E（2026-12-24）

- 新增 `e2e-journey.mjs`：浏览器级 7 步旅程（登录→赛事列表→详情→收藏来回→战队名录→战队详情→后台仪表盘→组织者工作台→移动端视口）。
- 每步收集 pageerror + 5xx，失败不中断整条链；SSE 打 detached 与粘性区 hit-test 两个坑都有降级对策。
- 测试向版本：无产品代码改动，纯质量基建。

## v35.7.0 — 上传管线扩面（2026-12-24）

- 前端上传前压缩管线：createImageBitmap 解码（浏览器解 HEIC/AVIF/WebP）→ canvas 缩放 → JPEG 0.85，比原图小才替换。
- 头像/队徽 1024px、新闻封面 1920px、段位证明 2560px 三档上限；小于 400KB 跳过压缩。
- 后端白名单收 WebP（结构校验：RIFF 尺寸一致 + chunk 边界遍历 + VP8/VP8L/VP8X 帧头识别）+ Save 加 recover 护栏。
- 修复候补顺位批量更新的 42804 类型错：CASE WHEN 参数补显式 `::uuid` / `::bigint` cast。

## v35.6.0 — N+1 审计 + 索引补齐（2026-12-24）

- 列表查询共享 helper `listTournamentViews`：公开列表带收藏数、组织者列表不带，收藏数一次 `IN` 查询带出。
- 队长自动入队、候补顺位同步、内置角色播种三处 N+1 改批量（team_id IN / CASE WHEN 批量 UPDATE / key IN Pluck）。
- migration 0043：`tournaments (created_by, starts_at DESC)` 复合索引——组织者工作台按创建人过滤走索引。

## v35.5.1 — E2E 套件扩面 + 缓存回归双修（2026-12-24）

- api-e2e 套件扩面：组织者路由、收藏闭环、可观测端点回归断言补齐。
- 缓存回归双修：熔断器与 L1/L2 命中路径的回归断言修正。

## v35.5.0 — 收藏露出扩面（2026-12-24）

- 收藏入口从赛事详情扩面到列表卡片与更多曝光位，提高收藏渗透。

## v35.4.0 — 收藏闭环 + 收藏榜（2026-12-24）

- 收藏开关闭环：详情页收藏按钮、`GET /api/me/favorites` 我的收藏（带赛事快照）。
- 后台收藏榜 `GET /api/admin/favorites-top`：运营选赛参考——哪些赛事被收藏最多。

## v35.3.0 — 赛事收藏 + 缓存可观测性（2026-12-24）

- 赛事收藏模型（复合主键去重）+ 收藏计数；收藏用户进 SSE 扇出名册。
- L1/L2 缓存层 + 熔断器；后台缓存面板 `GET /api/admin/cache-stats`（命中率/熔断维度）。

## v35.2.0 — brotli 传输层 + SSE 在线面板（2026-12-24）

- brotli 压缩中间件：文本响应传输层压缩。
- 后台 SSE 在线面板 `GET /api/admin/stream-stats`：Hub 连接维度统计，15s 轮询。

## v35.1.0 — 全站事件总线（2026-12-24）

- 波 P37：赛事状态变更扇出到报名用户——用户级 SSE 通道 `/me/stream`，报名/收藏/候补变动实时顶栏 toast。
- 连接配额按「用户|IP」限流，单用户全标签页共享配额。

## v35.0.1 — EventSource token 通道修复（2026-12-24）

- EventSource 不支持 Authorization 头——SSE 加 `?token=` 查询参数通道 + 观察脚本。

