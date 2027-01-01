# 杯赛全流程 · 从队长点报名到决赛出冠军

> 波 P147.5 整理。配 [shots-cup-flow/](../shots-cup-flow/) 十张巡屏图，
> 审计断言见 [tools/cup-audit.mjs](../tools/cup-audit.mjs) 与 [CUP_AUDIT.md](CUP_AUDIT.md)。

## 一、全链路

```
【筹备】运营
  杯赛管理 → 本届下拉选届 → 没有就新建母赛事（阶段留空、名额 320、审核闸开）
    ↓  cup_entries 台账（可选：甲方名单导入 + 开通账号战队）
  阶段轨道页签 → 生成海选（4 天 × 4 房）
    ↓  tournaments × N，stage=「海选 · 第1天 · A房」

【报名】队长
  杯页 §06 战队报名 → 「报名」一个按钮
    ↓  POST /tournaments/{池}/register → Registration
       战队 verifyStatus 闸 → reviewStatus=pending

【审核】运营
  赛事战队管理 → 选母赛事 → 报名审核页签 → 逐条「审核」
    ↓  review-approve → reviewStatus=approved（+ 判位）

【分房】运营
  杯赛积分榜 或 杯赛管理·阶段轨道 → 抽签分房
    ↓  队列 = 名单单 ∪ 池子里审核通过的报名
       按报名顺序切天 → 天内随机落房 → confirmed 报名 + 回写 draw_room

【队长看结果】
  杯页报名卡 → 「分房结果：海选 · 第1天 · B房」+ 那场的时间

【打完一轨】运营
  录分 → 杯赛积分榜录成绩 → 「生成 80 队名单」（top4 + 总榜外卡 16）
    ↓  阶段轨道 → 生成复赛 4 房 → 抽签（track=rep）→ 复打完生成胜败分组 …
       一轨一轨长到总决赛
```

## 二、每一环落在哪

| 环 | 谁 | 哪一屏 | 点什么 | 落到哪 |
| --- | --- | --- | --- | --- |
| 建届 | 运营 | 杯赛管理 `/admin/cup-seasons` | 本届下拉 · 新建杯赛 | `tournaments`（series + stage 空） |
| 名单台账 | 运营 | 杯赛积分榜的分场面板池子列 | 导入 CSV · 开通 | `cup_entries` |
| 生成一轨 | 运营 | 杯赛管理 → 阶段轨道 | 生成一轨 | `tournaments` × N |
| 报名 | 队长 | 杯页 §06 → 报名卡 | **报名**（唯一一个） | `registrations` |
| 战队认证 | 运营 | 战队 `/admin/teams?verify=pending` | 勾选 → 通过 | `teams.verify_status` |
| 报名审核 | 运营 | 赛事战队管理 → 报名审核 | 行内「审核」→ 审核通过 | `registrations.review_status` |
| 勾正选 / 公布 | 运营 | 赛事战队管理 → 参赛名单 | 勾选 → 公布名单 | `roster_published_at` |
| 抽签分房 | 运营 | 杯赛积分榜 或 杯赛管理·阶段轨道 | 预览 / 抽签分房 | 房里 `confirmed` + `cup_entries.draw_room` |
| 看房号 | 队长 | 杯页报名卡 | — | 读 `myDrawRoom` |
| 录分晋级 | 运营 / 裁判 | 逐场积分榜 | 前四一键保送 | `cup_entries.advance_stage` |
| 生成下一轨 | 运营 | 杯赛管理 → 阶段轨道 | 生成一轨（复赛 / 分组 / 淘汰 / 决赛） | `tournaments` |

## 三、两套状态别混

报名行上有两列，各管一件事：

| 列 | 口径 | 取值 | 谁写 |
| --- | --- | --- | --- |
| `review_status` | **审核** | `""` / `pending` / `approved` / `info_requested` / `rejected` | 运营在报名审核页签点 |
| `status` | **名额** | `pending` / `confirmed` / `waitlist` / `bench` / `withdrawn` / `disqualified` | 分配器与名单公布 |

它们会**不一致，而且应该不一致**：官方战队赛（`usesTeamRoster`）且名单未公布时，
`adminRegisterTeam` 一律落 `status=pending` —— 那是波 P23「参赛名单手勾正选再公布」
那道闸。审核态另记 `approved`。

**抽签队列看的是审核态，不是名额态。** 波 P147.3 修的正是这个：队列原来只看
`status=confirmed`，于是「审核过了、等名单公布」的 16 支最该进池的队被整段挡在门外。

## 四、三处审核的边界

| 审核 | 单条 | 批量 | 入口 | 备注 |
| --- | --- | --- | --- | --- |
| 战队认证 `verify_status` | ✓ 战队页弹窗 | ✓ 前端勾选循环 PATCH | 战队 `/admin/teams?verify=pending` | 没有批量端点，21 支就是 21 个请求 |
| 报名审核 `review_status` | ✓ `TeamReviewDialog` | ✗ **缺** | 赛事战队管理 → 报名审核 | 后端 `registrationBulkAction` 认 `review-approve`，前端 `ACTION_META` 只露 5 个动作 |
| 名单公布 | — | — | 参赛名单页签 | 跟抽签是两条独立线 |

`verify_status` 是报名的**前置闸**：没过的队，队长点报名直接 409
「战队还没通过赛事组审核，通过后才能报名」。杯页那道按钮灭掉只是提示，闸在服务层。

## 五、缺口

1. **报名审核没有批量口**。后端 `/admin/registrations/actions` 认
   `review-approve` / `review-reject` / `review-request-info`，前端 `ACTION_META`
   只登记了 disqualify / withdraw / restore / select / bench 五个 —— 表头的勾选框
   在，勾了只能做那五个动作。补法：`ACTION_META` 加三项 + 一个批量审核确认框。
2. **战队认证批量是前端循环**。21 支 = 21 个 `PATCH /admin/teams/:id`，
   中间失败逐条列。能用，但没有事务、没有批量端点。
3. **子赛事也开着 `reviewRequired`**。27 条全开，可子赛事的队是抽签塞的、
   不走报名。无害，只是有人从子赛事页手动报名会多一道审。
4. **名单公布与抽签两条线**。池子公布不公布，抽签都照抽 —— 界面上写着
   「审核通过仅获得待选资格，请在参赛名单中勾选正选」，运营容易以为公布是抽签前置。
5. **杯赛那两屏没有审核入口**。审核要去赛事战队管理，战队认证要去战队页 ——
   运营在杯赛管理与那两屏之间来回跳。
6. **队名回写只到 `draw_room`**。有报名没名单单的队抽到房，`cup_entries`
   上没有它，名单台账与导出分发清单里看不见（波 P147.4 起队列会带队名，
   台账那侧还缺）。

## 六、巡屏图

| 图 | 屏 | 看什么 |
| --- | --- | --- |
| [01-用户-未报名](../shots-cup-flow/01-用户-未报名.png) | 杯页 §06 | 战队卡 + 报名卡的金按钮；战队没认证时按钮灭掉 |
| [02-用户-审核中](../shots-cup-flow/02-用户-审核中.png) | 杯页 §06 | 报名卡「已报名，审核中」；反馈卡「审核中」章 |
| [03-用户-已分房](../shots-cup-flow/03-用户-已分房.png) | 杯页 §06 | 「分房结果：海选 · 第1天 · B房」+ 那场时间 |
| [04-后台-杯赛管理](../shots-cup-flow/04-后台-杯赛管理.png) | `/admin/cup-seasons` | 本届下拉 + 系列列表 |
| [05-后台-编辑赛事](../shots-cup-flow/05-后台-编辑赛事.png) | 详情概览 | 开赛时间 / 状态 / 系列标识 / 阶段可编辑 |
| [06-后台-阶段轨道](../shots-cup-flow/06-后台-阶段轨道.png) | 阶段轨道页签 | 七轨状态 + 生成表单 + 这一轨抽签 + 解锁闸 |
| [07-后台-报名审核](../shots-cup-flow/07-后台-报名审核.png) | 赛事战队管理 | 审核队列（六个读数 + 表头勾选框） |
| [08-后台-杯赛积分榜](../shots-cup-flow/08-后台-杯赛积分榜.png) | `/admin/cup-standings` | 总榜 + 阶段轨道 + 抽签 + 「没进队列」卡 |
| [08-后台-参赛名单](../shots-cup-flow/08-后台-参赛名单.png) | 参赛名单页签 | 正选 22/320 · 复制正选名单 · 保存草稿 · 公布名单 |
| [09-后台-战队认证](../shots-cup-flow/09-后台-战队认证.png) | `/admin/teams?verify=pending` | 待认证战队 + 批量勾选 |
| [10-后台-审核弹窗](../shots-cup-flow/10-后台-审核弹窗.png) | 报名审核页签 | 审核通过 / 退回修改 / 要补材料 |

重拍：`node frontend/shoot-cup-flow.mjs`（两个身份两个 context，数据用 API 摆好三态）。

## 七、命令

```bash
# 一届从零重建（清旧 → 建池 → 生成海选 → 开报名闸）
node tools/cup-series-rebuild.mjs --base http://127.0.0.1:48880 --token <jwt> --apply

# 全流程种子（战队审核 → 报名 → 审核 → 抽签 → 复核）
node tools/cup-flow-seed.mjs --base http://127.0.0.1:48880 --token <jwt> \
  --captains 4 --admin 17 --approve 5 --draw --reset

# 九组断言审计（--md 出报告，有 HIGH 退 1）
node tools/cup-audit.mjs --base https://evo.apexcup.xyz --token <jwt> --md docs/CUP_AUDIT.md

# 巡屏
node frontend/shoot-cup-flow.mjs
```