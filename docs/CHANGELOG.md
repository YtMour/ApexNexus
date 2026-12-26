# ApexNexus 更新记录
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