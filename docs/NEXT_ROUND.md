# ApexNexus v33 · 下一轮建议（全量 14 项 + 提交节奏）

> 输入：上一轮 5 条遗留（补充材料清单 / 反馈未读角标 / 模板 base / 备份预估缓存 / 审计敏感列）
> \+ 本轮补充 9 条（权限矩阵整合进角色、矩阵重设计、申请页联动 bug、改密提权、用户界面、管理员页面、站点分析、切号残留、EVO 去背景图）。
> 基线：`main` @ v32（`5dc3971`）。每条先给**根因/现状（带 file:line 证据）**，再给设计与实现，最后给验收。
> 提交节奏与回滚设计见 Part G；实施批次见 Part H。
> **归档（波 P33 文档审计 · 2026-12-23）**：本文是 vv33 时点的工作快照，按原样保留不再维护——
> 路由数、权限键数、页面清单等计数与当时的实现绑定，以现值为准（波 P114 复核）：269 路由 · 69 张 AutoMigrate 表 ·
> 34 权限键 · 24 后台页 · 18 公开页。现行规格看 [PROJECT_SPEC.md](PROJECT_SPEC.md)，
> 接口契约看 [API.md](API.md)，权限矩阵看 [PERMISSIONS.md](PERMISSIONS.md)。
>

## 0. 总表

| # | 条目 | 类型 | 优先级 | 主要落点 |
| --- | --- | --- | --- | --- |
| 1 | 权限矩阵整合进角色（角色为中心编辑） | 重构 | P0 | `admin/pages/Permissions.tsx`、`role_admin.go`、`permission.go` |
| 2 | 权限矩阵界面与逻辑重设计 | 重构 | P0 | 同上 |
| 3 | 取消 applications.review 后办赛申请页仍可见 | BUG | P0 | `admin/AdminApp.tsx:76` |
| 4 | 维护员可改超管密码（提权链） | BUG/安全 | P0 | `service/admin.go:352` |
| 5 | 用户端界面完善 + 新功能 | 功能 | P1 | `pages/Profile.tsx`、全局壳 |
| 6 | 管理员用户页面 | 功能 | P1 | 新 `/admin/admins`、`users` 表加列 |
| 7 | 站点分析重做（IP 去重 / direct / 原始 IP） | 重构+BUG | P0/P1 | `service/analytics.go`、`AnalyticsTracker.tsx:20` |
| 8 | 切号后显示残留测试账号 | BUG | P0 | `store/auth.ts`、`lib/api.ts`、`pages/Auth.tsx:136` |
| 9 | EVO 皮肤去除卡片内容背景图 | 样式 | P1 | `index.css`、`TournamentCard.tsx`、`Home.tsx`、`MapServerPanel.tsx` |
| 10 | 审核补充材料清单（缺哪几张图） | 功能 | P1 | `admin_verify.go`（已半就绪）、`Profile.tsx` |
| 11 | 反馈未读角标 | 功能 | P1 | `feedback.go`（时间线已就绪）、反馈入口 |
| 12 | 角色模板带 base 建议 | 功能 | P2 | `role_admin.go:92`、`Permissions.tsx` RoleDialog |
| 13 | 备份预估缓存 5 分钟 | 性能 | P2 | `backup.go` estimate |
| 14 | 审计导出 sensitive 列 | 功能 | P2 | `audit_summary.go:446`（前端筛选已就绪） |

四个 BUG 的根因全部定位到行号，见 Part A / C / D 的证据链。

---

# Part A · 权限体系（条目 1–4）

## A-3 联动 BUG：取消了「办赛申请审核」，页面还在

### 根因（已定位）

菜单显隐和接口闸门用的是**两个不同的权限键**：

- 侧栏入口 `frontend/src/admin/AdminApp.tsx:76`：

  ```ts
  { to: "/admin/applications", label: "办赛申请", …, perm: "tournaments.manage" }
  ```

  挂的是**旧粗粒度键** `tournaments.manage`。
- 审核接口 `PATCH /api/admin/tournament-applications/:id` 走 `applications.review`（`service/permission.go:39`）。
- 维护员默认矩阵里 `tournaments.manage` 恒为 true（`permission.go:228` maintainerPermissions 同时含新旧两把键），而且别名展开（`resolvePermissionAliases`）还会把 `tournaments.manage` 展开成 create/update/delete/registrations.manage——唯独**不含** `applications.review`。

于是在矩阵里把 `applications.review` 关掉，只影响「审核按钮 403」，侧栏那格永远读 `tournaments.manage`，页面照常显示。点进去审核才吃 403——入口与闸门脱钩。

同一类错位还有几处（同一张表里一次修完）：

| 页面 | 现在挂的键 | 应挂的键（perms 任一命中即显示） |
| --- | --- | --- |
| 赛事 | `tournaments.manage` | `tournaments.create` / `tournaments.update` / `tournaments.delete` / `registrations.manage` |
| 报名 | `tournaments.manage` | `registrations.manage` / `tournaments.manage` |
| **办赛申请** | `tournaments.manage` | **`applications.review`** |
| 站点分析 | `analytics.read` | ✓ 已对齐，保留 |
| 资讯 | `news.manage` | `news.publish` / `news.manage` |
| 战队 | `teams.manage` | `teams.members` / `teams.manage` |
| 聊天治理 | `chat.manage` | `chat.delete` / `chat.manage` |
| 用户 | `users.manage` | `users.manage` / `users.password`（中期加新键 `users.read`） |
| 反馈队列 | `feedback.manage` | `feedback.read` / `feedback.manage`（read⊂manage 别名已含，写这里为对称） |
| 申诉队列 | `appeals.manage` | `appeals.read` / `appeals.review` / `appeals.manage` |
| 判罚记录 | `appeals.manage` | 中期加新键 `penalties.read`；短期沿用三键 perms |

### 设计

1. **NavItem 权限映射表收敛为唯一常量**：`AdminApp.tsx` 里 `NAV_GROUPS` 的 `perm/perms` 全部按上表改为细分键；`NavItem.perms`（任一命中）语义已存在（`AdminApp.tsx:59-60,116-118`），不用改机制。
2. **路由级守卫补洞**：现在只有 settings 有 `<Navigate>` 兜底（`AdminApp.tsx:456-465`）。抽一个 `<PermGate perm={…} perms={…}>` 包住每个受控 `<Route>` 的 element：权限集合里没命中就 `Navigate` 到 `lastAllowed`。手输 URL 也弹回去，菜单与路由同一份判定。
3. **自建角色的 `allow` 陷阱一起修**：`allow: ["admin"]` / `allow: STAFF_ROLES`（backup / permissions / settings / users 四项）用 `normalizeRole` 归一，自建 staff 角色（base=admin/maintainer）会落回 `player` 被挡——尽管 `/api/me/permissions` 已经给了它 `settings.manage`。改为**只用 perms 判定**，`allow` 仅作兜底（角色表读不到时的降级）。`AdminApp.tsx:331` 的 staffGate 已经用「权限非空」放行自建角色，口径对齐即可。
4. **回归测试**：`httpapi/routes_guard_test.go` 已有只读巡检骨架，加一组「撤键巡检」：对每个 nav 键，构造只关掉该键的角色矩阵（测试内 stub `PermissionsForRole`），断言映射表里对应条目消失——映射表抽成纯数据后直接在单测里断言「nav 键 ⊆ 目录键」且「每个后台页面至少有一个读接口守卫同一把键」。

### 验收

- 维护员关掉 `applications.review` → 侧栏「办赛申请」消失；手输 `/admin/applications` → 弹回上一个可见页；`PATCH` 接口 403。
- 只开 `feedback.read` 不开 `feedback.manage` → 反馈队列可见、只读，处置按钮隐藏。
- 自建角色 base=maintainer + `settings.manage` → 能看到「设置」入口（当前被 `allow:["admin"]` 挡）。

---

## A-4 提权 BUG：给了 users.password，维护员就能改超管密码

### 根因（已定位）

`backend/internal/service/admin.go:352 AdminSetPassword`：

```go
func (s *Service) AdminSetPassword(actor, userID, password string) error {
    if err := s.RequirePermission(roleString(actor), PermUsersPassword); …
```

全程只问「actor 有没有 `users.password`」，**从不看目标是谁**。维护员默认矩阵含 `users.password`（`permission.go:231`），于是：维护员 → 重置超管密码 → 用新密码登录超管 → 顺手改角色删用户。`users.manage → users.password` 的别名展开（`permission.go:187`）还保证旧覆盖也带着这把键。同一形状的洞：`AdminUpdateUser` 的角色字段、批量接口 `bulk-delete / bulk-revoke` 对目标身份也没有等级判定（删用户单独有 `AuthorizeSuperAdmin`，改密和改角色没有）。

### 设计：目标等级闸门（target rank gate）

**原则：「动别人身份」的操作，目标的等级必须严格低于操作者；超管豁免；自己走 `/me/password`（要当前密码）。**

```go
// service/authz.go 追加
// RoleRank 返回角色的等级分：内置五档 + 自建角色按 base 折算。
// admin=50 maintainer=40 organizer=30 captain=20 player=10；未知角色=10。
func (s *Service) RoleRank(role string) int

// AuthorizeTargetRank 是「身份级操作」的统一闸门：
// 改密 / 改角色 / 停用 / 删除都先过它。
// 规则：actor 是超管 → 放行；否则 rank(actor) 必须严格大于 rank(target)。
// 同级互改也拒：两个维护员互相改密 = 谁都能顶着对方的号进后台。
func AuthorizeTargetRank(actorRank, targetRank int, actorIsSuper bool) error
```

接入点（全部在服务层，内部脚本同路）：

| 操作 | 现状 | 加闸后 |
| --- | --- | --- |
| `AdminSetPassword` | 只查 `users.password` | + `AuthorizeTargetRank`；目标是自己 → 400「请走个人设置改密」 |
| `AdminUpdateUser` 的 role 字段 | 查 `IsSuperAdmin`（部分路径） | 目标 rank ≥ actor rank 时要求超管；新角色 rank 同样校验（防止维护员把兄弟升成 maintainer 绕过） |
| `AdminDeleteUser` | `AuthorizeSuperAdmin` 已最严 | 保留（超管专属），rank 闸门作为批量接口的统一口径 |
| `bulk-delete` / `bulk-revoke` | `BulkManagePermission` 粗键 | 遍历时**跳过** rank ≥ actor 的目标，回包里列 `skipped: [{id, reason}]` |
| 新增 `停用/启用`（条目 6） | —— | 直接挂 rank 闸门 |

前端配合（`admin/pages/Users.tsx`）：

- `RoleView` 加 `rank` 字段（`role_admin.go:53`），`/admin/roles` 与用户列表回包都带上；
- 用户行按 `targetRank >= actorRank` 判定：重置密码 / 改角色 / 停用按钮禁用，title 写明「对方等级不低于你（超管可管全部）」；
- 等级从 `/admin/roles` 的 rank 字段直接读，不前端硬编码。

**审计加固**：`user.password` 的 detail 从「重置用户密码：xxx」升级为带等级信息「重置用户密码：xxx（40 → 10）」；`password_reset` 通知文案保持。

### 测试（`admin_test.go` / `authz_test.go`）

- maintainer → admin 目标：403；
- maintainer → maintainer 目标：403（同级）；
- admin → maintainer 目标：200；
- 任意 → 自己：400；
- bulk-delete 混入一个超管目标：删其余、skipped 列超管。

---

## A-1 权限矩阵整合进角色（角色为中心）

### 现状

`Permissions.tsx`（1481 行）是两块独立面板：上面「角色」表（只有改名/删除/新建），下面「权限矩阵」（角色做列、权限做行、逐格勾）。给一个角色配权限要横向扫 N 列；角色与权限之间没有「点进去」的通路。后端数据其实早就齐了：`RoleMatrix()` 一次回 `{roles, permissions, matrix}`（`permission_handlers.go:57-61`）。

### 设计：角色列表为主视图，矩阵降为第二视图

页面改成两个 tab：**「角色」（默认）** 和 **「矩阵总览」**。

**角色 tab（新主视图）**

1. 左：角色卡片列表（label / key / base 徽章 / 用户数 / 已开启格数 `12/28`）。
2. 右：选中角色的**权限编辑抽屉**——按 catalog 分组（备份/审计/社区治理/运营/站点）渲染该角色的权限行：
   - 每行一个开关 + 状态徽章：`默认`（继承 base，无覆盖行）/ `覆盖·开` / `覆盖·关`（`role_permissions` 有显式行）；
   - 行尾「恢复默认」小按钮：DELETE 该键覆盖行（后端新增，见下）；
   - 顶部三块汇总：已开启 / 覆盖数 / 继承自谁；「全部恢复默认」= 清掉该角色全部覆盖行（二次确认，走 ConfirmDangerDialog）。
3. 新建角色对话框保留，加**模板 base 联动**（条目 12）。

**矩阵总览 tab（现有表格保留）**：作为超管的「全局对照视图」，加 A-2 的改进。

### 后端增量

| 端点 | 说明 |
| --- | --- |
| `GET /api/admin/roles/:key` | 单角色详情：`{role, defaults, effective, overrides}`——defaults 是 base 默认矩阵（`defaultPermissionsForRole(base)`），overrides 是显式行，前端据此画三态 |
| `PUT /api/admin/roles/:key/permissions` | **批量写**：`{permissions: {"backup.read": true, …}}`，一个事务 UPSERT + 删除传了 null 的键（=恢复默认），一条审计 `role.permissions_update`（detail 列改动清单）。抽屉里「整组勾/一键恢复」不再逐格 PATCH |
| `DELETE /api/admin/roles/:key/permissions/:perm` | 单键恢复默认（删覆盖行），审计 `permission.reset` |

三个端点都挂 `permissions.manage`（与 PATCH 同闸）。`RoleView` 增加 `rank int` 与 `overrideCount int`（`roleUserCounts` 同一次 GROUP BY 顺手算覆盖行数）。

### 内置角色可改可删（条目 1 的后半句）

现在 `UpdateRole` / `DeleteRole` 对 `builtin=true` 一律 400（`role_admin.go:564,644`），前端 `isLockedRole` 锁 admin 列。放开分两层：

**① 内置角色的名称/说明/权限格开放**

- 权限格：`SetRolePermission` 本来就不拒内置角色（只拒未知 key），锁在前端——把 `isLockedRole` 收窄为唯一一条保留规则：**超管列永久全开**（防止把自己锁在门外，`Permissions.tsx:193-198` 的既有取舍保留）。maintainer / organizer / captain 列全开放。
- 名称/说明：`UpdateRole` 放宽——内置角色允许改 `label` / `description`，落库方式是 **roles 表种子行**：迁移把五个内置角色 upsert 进 roles 表（`builtin=true` 保留，标记「代码定义 + 可覆盖展示字段」）。`roleDefinition` 读库优先、代码兜底：库里行存在且 label 非空 → 用库里的；否则用 `builtinRoleDefinitions()` 的代码常量。base **不开放**给 admin/player（结构键），maintainer/organizer/captain 可改 base（改的是默认能力起点，覆盖行不受影响）。

**② 内置角色删除**

- 规则：`userCount = 0` 且 key ∉ {`admin`, `player`} 才允许删——`admin` 是 `IsSuperAdmin` 的判定锚，`player` 是未登记角色的兜底（`permission.go:427` 返回全 false 的形状契约），动任何一根都会让代码判定悬空。
- 删除语义是**归档**而不是硬删：roles 行打 `archived=true`（矩阵与角色列表隐藏，权限覆盖行保留），重建同 key 角色时原样复活。理由与「模板不预置成行」的注释同构（`role_admin.go:86-91`）：覆盖行留着，复活时能力不丢；删净则下次是全新默认。
- 前端：删除对话框对内置角色显示「归档」文案 + 用户数 409 原话。

### 验收

- 点角色卡 → 抽屉只列该角色 28 格，三态徽章正确（继承/覆盖开/覆盖关）；勾一格 → PATCH 落库、徽章变「覆盖·开」、审计出现 `permission.update`；恢复默认 → 覆盖行删除、徽章回「默认」。
- 批量端点一次写 5 格 → 一条审计。
- 改名 maintainer → 侧栏底部、用户表角色列、审计文案全部显示新名（都读 `RoleView.label`）。
- 删掉 0 用户的 organizer → 消失；重建 → 覆盖行复活；删 admin/player → 400「结构角色」。

---

## A-2 权限矩阵界面与逻辑重设计

在 A-1 的双 tab 结构上，矩阵总览 tab 做这些：

1. **三态格子**：现在只有 true/false 两态（`PermCell`），继承自 base 的和显式覆盖的长得一样。加视觉第三态：`默认·开`（实心+淡色底）、`默认·关`（空心）、`覆盖` 角标（hover 显示「显式覆盖，来自 role_permissions」）。数据来源是 A-1 的 `defaults` vs `effective` 逐格 diff，`PermissionMatrix` 响应加 `defaults map[string]map[string]bool`（每角色 base 的默认矩阵）。
2. **列头角色卡**：列头显示 `已开启 n/m`、用户数、base 徽章、「只看此列」按钮（其余列淡化）；点列头弹角色速览（description + 编辑入口，跳 A-1 抽屉）。
3. **差异模式**：工具栏加「只看与 base 不同的格子」开关——角色一多，运营真正要 review 的就是覆盖差异，28×N 的全表大部分是噪音。
4. **影响面提示**：每行权限挂 `pages: string[]` 元数据（`applications.review → ["办赛申请页", "审核接口"]`），行 hover 显示「勾上它，后台多出这些入口」。这份映射与 A-3 的 nav 表**同源**：`navPerms` 常量导出到 `lib/permPages.ts`，单一事实源在前端 nav 表。
5. **批量操作**：勾选多行 →「对选中角色批量开/关」；复制列「以 maintainer 为底复制到 referee」——都走 A-1 批量端点。
6. **危险格标记**：catalog 加 `danger: true`（backup.restore / users.password / permissions.manage / settings.manage / roles.manage / tournaments.delete / user 删除类），行首红点 + 勾选时单格二次确认（只确认危险格，普通格保持「勾选即保存」手感）。
7. **审计 detail 带前后值**：`SetRolePermission` 的 detail 升级为 `Y: 允许 ← 禁止（base 默认=禁止）`，把 base 默认值写进去——排障时能回答「这格是继承的还是谁改的」。
8. **锁定规则收敛为一条文案**：唯一保留的锁定是 admin 列，其余列头不再画锁；页顶提示条（`Permissions.tsx:1131-1144` 那段）按新交互重写。

---

# Part B · 用户与管理员（条目 5–6）

## B-1 管理员用户页面（/admin/admins）

### 定义与数据

「管理员」= `AdminAccess(role) == true` 的用户：内置 admin / maintainer + base=admin/maintainer 的自建角色（`role_admin.go:401-409`）。

users 表补三列（AutoMigrate 直接加）：

```go
LastLoginAt   *time.Time `json:"lastLoginAt,omitempty"` // LoginUser 成功时写入
Status        string     `gorm:"size:16;not null;default:active"` // active | suspended
SuspendedAt   *time.Time `json:"suspendedAt,omitempty"`
```

- `LoginUser`（`auth.go:118`）成功分支 UPDATE `last_login_at = now()`；
- `Authenticate` 解析 JWT 后查 `status`：suspended → 403 `account_suspended`（`Service.Cache` 按 user id 记 30s；停用/启用时清）；
- 这两个字段同时喂给前台「账号安全」卡片（条目 5）与用户表列。

### 页面设计

导航入口「管理员」放系统组（`perms: ["roles.manage", "users.manage"]`，仅超管默认可见）。

- **顶部计数卡**：超管数 / 维护员数（按内置）/ 自建 staff 角色数 / **30 天未登录的 admin 账号数**（安全信号，红色）。
- **列表列**：用户（头像+昵称+用户名）/ 邮箱 / 角色（+base 徽章 + rank）/ 权限摘要（`n/28` 格，点开抽屉列 keys，标注哪些来自覆盖）/ 最近登录（相对时间 + 首次出现标红）/ 状态 / 创建时间。
- **筛选**：角色多选、状态、关键词；服务端分页沿用 `qk.admin(resource, params)` 契约。
- **行操作**（全部受 A-4 rank 闸门保护）：
  - 改角色（下拉全角色，rank ≥ 自己时禁选）；
  - 重置密码（复用 Users 页对话框组件）；
  - 停用 / 启用（二次确认；停用即踢出语义：下一次请求 403 + 前端 `apexnexus:unauthorized` 同款处理回登录页）；
  - 权限抽屉（只读，链到 A-1 编辑）。
- **保护规则**：最后一名启用状态的超管 → 停用/降级 409（`countSuperAdmins` 已有，加 status 条件）；停用自己 → 400。
- 后端：`GET /api/admin/admins`（复用 `AdminUserView` + rank + overrideCount + lastLoginAt）、`POST /api/admin/users/:id/suspend`、`POST /api/admin/users/:id/resume`；审计 `user.suspend` / `user.resume`，通知当事人。
- Users 页联动：用户表加「管理员」筛选 chip + 行内「在管理员页查看」链接。

## B-2 用户端界面完善与更多功能（条目 5）

按投入产出排：

1. **个人中心重构为五 tab**：总览（ELO、参赛场次、签到率、报名数、最近登录）/ 我的战队 / 我的申请（办赛、观战、入队、转会四队列合并时间线）/ 我的反馈（含条目 11 未读角标）/ 账号与安全（改密表单、最近登录时间、avatar 上传、危险区）。
2. **反馈入口未读角标**（与条目 11 同一机制）：个人中心「我的反馈」入口 `unread > 0` 显示红点。
3. **通知中心升级**：按类型分组（赛事/战队/判罚/系统）、全部已读、点击跳目标页（notification 已有 link 字段，补跳转兜底）。
4. **命令面板复用到后台**：前台 CommandPalette 已有（`components/ux/CommandPalette.tsx`），AdminApp 挂同一组件，`⌘K` 搜后台页面与赛事。
5. **列表密度切换**：后台表格（users/registrations/audit）舒适/紧凑两档，偏好存 `preferences` store。
6. **选手卡片分享图**：html-to-image 依赖已在，PlayerCardDialog 加「生成分享图」。
7. **前台空态引导文案**：EmptyState 已统一，逐页补「下一步做什么」具体链接（ROADMAP §4 遗留项）。
8. **键盘流**：`g d` 回总览、`/` 聚焦搜索（后台），Esc 关弹层已有。

---

# Part C · 站点分析重做（条目 7）

## C-2 先修「大量 direct」（根因最硬的一条）

### 根因（已定位，两处）

1. **前端塞了字面量**：`components/analytics/AnalyticsTracker.tsx:20`

   ```ts
   referrer: document.referrer || "direct",
   ```

   无 referrer 时把字符串 `"direct"` 当来源发上去。后端 `TrackAnalytics` 原样落 `referrer` 列（`analytics.go:229-236`），`referrerHostOf("direct")` 因无点号被丢成空 host（`analytics.go:418-422`，这半边是对的），但 **`analyticsTopReferrers` 按原始 `referrer` 列分组、只滤空串**（`analytics.go:627-639`）——于是 `"direct"` 以来源身份冲进 Top 来源榜。站内跳转越多的部署，这条越霸榜。
2. **SPA 路由不更新 document.referrer**：`useEffect([location.pathname, location.search])` 每次路由变化都上报，但 `document.referrer` 只在**整页加载**时是入口来源——一次会话里第 2..N 个 PV 全部重复记同一个 referrer（或同一个 "direct"），来源结构被入口页绑架。

### 修复

**前端**：

```ts
// AnalyticsTracker.tsx
const entryRef = useRef(document.referrer);           // 会话入口来源，只取一次
const payload = {
  path: location.pathname + location.search,
  referrer: document.referrer || "",                   // 不再塞 "direct"
  entryReferrer: entryRef.current,                     // 新增：会话入口
  sessionId: sessionId(),
};
```

**后端**（`analytics.go` + 模型）：

- `AnalyticsTrackInput` 加 `EntryReferrer`；`AnalyticsEvent` 加列 `SourceType string`（`size:16;index`）；
- 写入时分类（纯函数 `classifySource(host, selfHosts) string`）：

  | 条件 | source_type |
  | --- | --- |
  | host 空 | `direct` |
  | host ∈ 本站域名集合（配置 `SiteOrigins` / 请求 Host） | `internal` |
  | host ∈ 搜索引擎表（baidu / google / bing / so / sogou / sm / duckduckgo …） | `search` |
  | host ∈ 社媒表（bilibili / douyin / weibo / zhihu / qq / x / twitter / t.co / discord …） | `social` |
  | 其余 | `referral` |

- 事件级 referrer 用于「来源明细」，**会话级归因用 entryReferrer**：会话第一个事件（session_id 首次出现）的 entry 分类才计入来源分布——同会话后续 PV 记 `internal`，来源榜不再被站内浏览灌水；
- **历史回填**（一次幂等 SQL）：

  ```sql
  UPDATE analytics_events SET source_type = CASE
    WHEN referrer = 'direct' OR referrer_host = '' THEN 'direct'
    WHEN referrer_host LIKE '%apexnexus%' THEN 'internal'
    ELSE 'referral' END
  WHERE source_type = '';
  -- 再按 search/social 域名表二次 UPDATE 细分
  ```

- 看板改造：「来源」卡改为 **source_type 五桶环形图**（直接访问 / 搜索引擎 / 社交 / 外链 / 站内）+ 点击桶下钻 Top host；旧「Top 来源」保留为外链明细（过滤 `source_type='referral'`）。前端 `Analytics.tsx:660-671` 的 `label: host || "（直接访问）"` 兜底文案随之下线——空 host 不再出现在 host 榜里。

## C-1 IP 去重：PV 与 UV 的口径

### 现状口径

- `Pageviews = COUNT(*)`（`analytics.go:451`）——每次路由变化一行，**按设计就是浏览量**；
- `Sessions = DISTINCT session_id`；
- `Visitors = DISTINCT COALESCE(user_id, session_id)`（`analytics.go:460-461`）——**匿名访客按 sessionId 去重，而 sessionId 存 localStorage 终身不变**：同一个人换浏览器/清缓存就换一个「访客」，同一台机器开两个标签页永远算 1 个。看板标签写着「去重后的独立访客」，实际既不是按人也不是按 IP。

「同 IP 大量累计进 PV」的本质：PV 是浏览数，一个 IP 看 50 页就是 50——要「一个 IP 只算一次」的是 **UV**。修法是把 UV 做实、把 PV 挤水分，而不是给 PV 去重。

### 修复

1. **新增 UV（按 IP）指标**：
   - `AnalyticsTotals` 加 `UniqueVisitors int64`＝`COUNT(DISTINCT NULLIF(ip_raw,''))`（依赖 C-3 的原始 IP 列；没有 ip_raw 前先用脱敏 /16 段去重，语义标注「按 IP 段」）；
   - `AnalyticsDaily` 加 `Uv int64`（每日 `COUNT(DISTINCT ip_raw)`），趋势图 PV/UV 双线（复用 AreaTrend/MiniTrend 组件）；
   - 计数卡调整：PV（浏览）/ **UV（独立 IP）** / 会话 / 访客（账号口径）四张卡，每张 hint 写清口径——三个「人话指标」并存，各答各的问题；
   - 漏斗改四段：UV → PV → 会话 → 注册。
2. **PV 挤水分（爬虫与脚本过滤）**：
   - 事件加 `Bot bool`：TrackAnalytics 入口按 UA 特征判（`bot|crawl|spider|slurp|headless|preview|facebookexternalhit|telegrambot|discordbot|python-requests|curl`），命中打标；
   - 短窗去重：同 `(ip, path)` 30 秒内的重复上报只记第一条（进程内 LRU 或 Redis `SET key EX 30 NX`，命中即跳过入库）——刷页脚本与双击造成的 PV 洪峰直接消掉；开关走 Settings（`analytics.dedup`，默认开）；
   - 报表默认 `WHERE bot = false`，卡片角标显示被滤掉的量（`botCount`），可信度可见。
3. **索引与保留**：`analytics_events` 加 `ip_raw` 索引、`source_type` 索引；90 天保留任务（jobs.go 挂 cron）：过期行先 `UPDATE … SET ip_raw = NULL`（配合 C-3 的 PII 收缩）再按批次 DELETE。

## C-3 原始 IP 不脱敏，仅超管可见

### 现状

`maskIP`（`analytics.go:261-287`）把 IPv4 折成 `1.2.*.*` 落库——**原始 IP 从头到尾没有落过盘**，看板 IP 榜（`analyticsTopGroups(start, "ip")`）只能给脱敏段。

### 设计

1. `AnalyticsEvent` 加列 `IPRaw string \`gorm:"size:45;index"\``：XFF 第一跳、去端口、`net.ParseIP` 校验后原样存（v4/v6 都收，45 字符够 IPv6 全写）；`ip` 脱敏列保留（分组聚合继续吃它，索引小）。
2. `AnalyticsReport` 加参数 `actor *model.User`（handler 从 `currentUser(c)` 传入）：
   - 回包加 `IpRawVisible bool`；
   - `IPs` 榜单：超管 → 按 `ip_raw` 分组，回 `{ip, pv, uv, lastSeenAt, region}` 前 20；非超管 → 维持脱敏 `ip` 分组（现有行为原样）；
   - 新增 `IpDetail []AnalyticsIPDetail`（仅超管）：单 IP 的 PV/UV/首末 seen/地区/设备/来源分布，供「这个 IP 是不是刷子」排查。
3. 前端 IP 卡：
   - 超管：标题「来访 IP（完整）」，行内复制按钮 + 「在审计中检索」（链到审计页过滤）；
   - 非超管 maintainer：标题「来访 IP 段（脱敏）」，维持现状——同一张卡两种数据源，由 `ipRawVisible` 决定文案与列。
4. **合规收缩**：C-1 第 3 条的 90 天保留任务把过期行 `ip_raw` 置空——原始 IP 只活在最近 90 天，脱敏段与聚合数永久保留。

## C-4 分析增强（追加项）

- **入口/退出页**：`entry_path`（会话首事件 path）与退出页两张 Top 榜；
- **地区 × 设备交叉表**（现有两张单维榜拼不出来的问题）；
- **来源 → 注册转化**：按 source_type 分桶的注册数（`users.created_at` join 会话首事件来源），回答「哪个渠道带来注册」；
- **实时在线**：最近 5 分钟 UV（`created_at > now()-5m` 的 DISTINCT ip_raw），30s 轮询卡片；
- **CSV 导出**：报表四张榜一次导出（复用 audit export 的 text/csv 通道）。

---

# Part D · 切号残留：显示的还是测试账号（条目 8）

## 现象

登录测试账号 → 切回自己账号 → toast「登录成功 · 自己」正确，但界面上账号相关显示仍是测试账号。

## 根因链（四层，从硬到软）

1. **在途响应回写竞态（主因）**：`lib/api.ts` 的 token 是模块级变量，请求发出后**响应回来时不校验 token 是否还是发时那个**。切号瞬间，旧 token 发出去的轮询（NotificationBell 60s、useUnread 轮询、myTeams、后台各页 query）还在途；`setAuth` 之后它们陆续 resolve，react-query **无论中途是否被 invalidate 都会把结果写进缓存**——测试账号的通知/战队/资料落进 `qk.notifications`、`qk.myTeams` 等键，红点、队列表、甚至依赖这些数据的头部区块全部显示测试账号。`Auth.tsx:136` 那句 `invalidateQueries({queryKey: qk.me()})` 挡不住：invalidate 只标记 stale + 触发重取，**不取消在途 promise**。
2. **`qk.me()` 是条死契约**：全仓 grep 只有 4 处 invalidate、**没有任何组件 useQuery(qk.me())**——`/api/auth/me` 从未被前端拉取过，显示层全读 zustand store。契约断裂的代价：切号时没有任何一处「以服务端为准」的校验把 store 拉齐，全靠 `result.user` 单点写入。
3. **useUnread 进程级单例**（`features/chat/useUnread.ts:120-177`）：`state` / `teamCache` / `lastMarkAt` 都是模块级。它有 auth 订阅（121-122 行注释「登录/换号后立刻重新统计」），但 `teamCache` 带 30s TTL——reset 路径不清 teamCache 的话，换号后第一轮仍拿**测试账号的战队 id** 统计未读。
4. **跨标签页无同步**：`store/auth.ts` 只在模块加载时 `readStored()` 一次，localStorage 没有 `storage` 事件监听。A 标签页挂着测试账号、B 标签页切回自己 → A 的 store 还是测试账号；且 A 上任何 `setUser` 会把旧 user 写回 localStorage，把 B 的写入盖掉。AdminApp 的 `/api/me/permissions` 是裸 fetch、依赖 `[token]`（`AdminApp.tsx:306-327`），没进 react-query，缓存不随 queryClient 失效。

## 修复（五处，一次切干净）

**① api.ts 在途守卫（单点掐断竞态）**：

```ts
async function request<T>(path, init) {
  const sentWith = authToken;                    // 发时快照
  …fetch…
  if (authToken !== sentWith && !isAuthPath(path)) {
    throw new ApiError("会话已切换，丢弃过期响应", 0, "stale_session");
  }
```

`stale_session` 在 queryClient 全局 retry 里识别该 code 直接丢弃（不重试不弹错）。旧 token 的迟到响应全部作废，缓存不可能再被回写。

**② auth store 加换号广播 + 缓存清洗**：

```ts
setAuth: (token, user) => {
  const prev = get().user;
  setAuthToken(token);
  localStorage.setItem(…);
  set({ token, user });
  if (!prev || prev.id !== user.id) {
    window.dispatchEvent(new CustomEvent("apexnexus:auth-changed", { detail: { id: user.id } }));
  }
},
```

监听方（各挂一个 useEffect）：
- 根组件：`queryClient.cancelQueries()` + `removeQueries({ predicate: isIdentityKey })`——身份类键集中登记（me / my-teams / my-lft / invites / notifications / player / chat-unread / admin:*），一个 `Set` 前缀表即可；
- `useUnread`：新增 `resetUnread()`——清 `teamCache`、`lastMarkAt`、`state` 归零后重启轮询；
- 聊天 SSE / presence：断开重连（换 token 重订阅）。

**③ 登录收尾做实**（`Auth.tsx useAuthenticated`）：

```ts
setAuth(result.token, result.user);
queryClient.setQueryData(qk.me(), result.user);      // me 缓存落第一笔真数据
void queryClient.invalidateQueries({ queryKey: qk.me() });
```

同时给 `/api/auth/me` 一个真实消费者（B-2 个人中心总览 tab 用 `qk.me()` 拉「服务端视角的我」，store 与服务端不一致时以服务端为准并 `setUser` 校正）——死契约复活。

**④ 跨标签页同步**：`store/auth.ts` 模块底部：

```ts
window.addEventListener("storage", (e) => {
  if (e.key !== STORAGE_KEY) return;
  const { token, user } = readStored();
  set({ token, user });                 // 不落回 localStorage，只同步内存
  setAuthToken(token);
  if (user?.id !== get().user?.id) window.dispatchEvent(new CustomEvent("apexnexus:auth-changed", …));
});
```

**⑤ AdminApp 权限拉取进 react-query**：裸 fetch 换 `useQuery({ queryKey: qk.admin("me-permissions", userId), … })`，key 带 user.id——换号天然取新键，旧缓存随 ② 的清洗一起走。

### 验收

- 登录测试账号 → 逛 3 个页面（让轮询都发一轮）→ 立刻切自己账号 → 红点/战队/通知/页头全部是自己账号；DevTools Network 里旧 token 的迟到响应全部标 `stale_session` 丢弃；
- 双标签页：A 挂测试号、B 切自己号 → A 在 1 秒内同步（或 A 上任意操作后不再把旧号写回）；
- 单测：store 层 `prev.id !== user.id` 才广播；api 层快照不等抛 stale。

---

# Part E · 上一轮遗留 5 条（v31/v32 已垫了一截，标注真实缺口）

## E-1 审核补充材料清单（缺哪几张图）——【半就绪】

**已就绪**：`admin_verify.go:53 missingPlayerVerifyFields` 已能算「还缺哪些必填项」，`:288/:322` 的审核视图带 `MissingFields`，`Users.tsx:1197` 后台已展示；`Profile.tsx:801,976` 有「待补齐」文案。
**缺口**：驳回时**勾选缺项并落库**、用户端**按清单补传**的闭环。

- 后端：users 加 `missing_items jsonb`（`[]string`）；`PATCH /api/admin/player-verifications/:id` 驳回时带 `missingItems: […]`（缺省回落 `missingPlayerVerifyFields` 现算值）；`POST /api/me/verify` 重提交逐项核对：全补齐才把 `verify_status` 拨回 `pending`，部分补齐原地更新 missing_items 子集。
- 后台：驳回对话框加复选清单（对应六个必填项），勾选写入；审核历史显示当时缺的项。
- 用户端：Profile 审核卡片 `rejected` 且 missing_items 非空时渲染「待补清单」：每项一行 + 对应上传控件就地补传，全齐后按钮变「重新提交审核」。
- 验收：驳回勾 2 项 → 用户端只见 2 个待补项 → 补 1 项重提仍显示 1 项 → 补第 2 项 → 回 pending。

## E-2 反馈未读角标——【半就绪】

**已就绪**：v32 的 `FeedbackReply` 时间线 + 运营回复（`models.go:1192-1201`，`authorType` 区分 user/admin）。
**缺口**：「用户读到哪」的水位与红点。

- 后端：feedbacks 加 `user_last_seen_at timestamptz null`；新增 `POST /api/me/feedback/:id/seen`（本人标记已读）；`GET /api/me/feedback` 每行带 `unread: bool`（存在 `authorType='admin'` 且 `created_at > user_last_seen_at` 的回复）；运营回复分支顺发 `feedback_reply` 通知（feedback.go 补 `s.notify`，静默失败）。
- 前端：反馈入口（个人中心）未读计数红点；进详情自动调 seen。
- 验收：运营回复 → 角标 1 → 点开归零 → 再回复再亮。

## E-3 角色模板带 base 建议——【未做】

`roleTemplateSpecs`（`role_admin.go:92-111`）现在只有 Key/Label/Description/Grants。加 `Base string`：`partner → maintainer`、`caster → organizer`、`referee → organizer`；`RoleTemplates()` 回包加 `base`；`RoleDialog` 选中模板时 `setValue("base", tpl.base)` 并提示「模板建议继承：管理维护员（可改）」；前端 `FALLBACK_ROLE_TEMPLATES`（`Permissions.tsx:237`）同步加 base 字段保持两份一致。

## E-4 备份预估缓存——【未做】

`/api/admin/backup/estimate` 每次对大表 `COUNT(*)`。加 **5 分钟 TTL 缓存**：优先 `Service.Cache`（Redis 两层），key `backup:estimate:<table>`，miss 才 COUNT 回填；无 Redis 退进程内 TTL map（复用 `rolePermissionCacheStore` 同款形状）；备份/恢复完成后主动 drop 全部 estimate 键；前端 Backup.tsx estimate query 加 `staleTime: 60_000`（633 行已有按表组合 key，不动）。

## E-5 审计导出 sensitive 列——【半就绪】

**已就绪**：v32 的 `Audit.tsx:471-1057` 已有 `sensitiveOnly` 本地过滤（自注「本地过滤，不改服务端分页」）。
**缺口**：CSV 列与服务端口径。

- `encodeAuditCSV`（`audit_summary.go:440-472`）表头追加第 7 列 `sensitive`；新增纯函数 `auditActionSensitive(action) bool`，标记集：`user.password`、`user.delete`、`user.suspend`、`role.*`、`permission.*`、`backup.restore`、`settings.update`、`theme.*`、`chat.mute`、`tournaments.delete`、`registration.bulk_action`、`user.update`（detail 含角色变化时）；
- `AuditExport` 回包带 `sensitiveCount`；敏感集合导出到 `admin/components/sensitiveActions.ts`，前后端各留一份但单测锁死清单一致；
- 审计页「只看敏感」从本地过滤升级为服务端参数（`?sensitive=1` 走 filtered 导出/查询），本地过滤保留为降级；
- 验收：CSV 第 7 列 true/false；筛「只看敏感」行数 = sensitiveCount。

---

# Part F · EVO 皮肤：卡片内容背景图全部去除（条目 9）

## F-1 现状盘点（EVO 下的背景图来源，逐处列全）

| # | 来源 | 位置 | EVO 现状 | 处置 |
| --- | --- | --- | --- | --- |
| 1 | body 三层径向光晕 | `index.css:239-243` | `--glow-3` 已透明，1/2 还在 | token 层 `--glow-1/2` 置 transparent（`index.css:200-202`），渐变自然消失 |
| 2 | `.hud-noise` 噪点层 | `index.css:305-307`；挂点 `AppShell.tsx:678` | 前台全屏噪点 | EVO 隐藏 |
| 3 | `.hud-grid` 网格 | `index.css:298-303`，EVO 覆盖 `632-635`（64px / opacity .5） | 仍显示 | EVO 隐藏（网格线破坏三平面纯色观感） |
| 4 | `.fx-grain` 颗粒 | `index.css:511-517`；挂点 `Home.tsx:1090,1481` | hero 卡上叠颗粒 | EVO 隐藏 |
| 5 | `.fx-sweep::after` 扫光 | `index.css:520-542` | 面板周期性扫光 | EVO 隐藏 |
| 6 | `.panel-sheen` 面板高光 | `card.tsx:9`、`dialog.tsx:47` | **已 none**（`index.css:624-626`）✓ | 保持，不动 |
| 7 | 赛事卡封面 | `TournamentCard.tsx:24-92`（`coverUrl` + 三张 `/assets/covers/*.webp` 兜底） | 正常显示 | EVO 折叠整块封面，卡片收纯文本 |
| 8 | Home 三处 hero | `Home.tsx:289-311`（algs-hero 舞台）、`1077-1090`（ribbon-field + `hero-arena.webp` + fx-grain）、`1407,1472-1481` | hero 图照常渲染 | EVO 下装饰图隐藏，保留 wordmark 与平面底色 |
| 9 | WelcomeCurtain | `WelcomeCurtain.tsx:150-151`（hero-dark 幕布 + evo.svg mark） | 幕布带图 | 品牌 mark 是 logo 保留；背景图/滤镜层隐藏 |
| 10 | MapServerPanel 头图 | `MapServerPanel.tsx:49-50`（16/9 hero-dark 图） | 显示 | EVO 隐藏图块，塌成纯色 panel |
| 11 | 资讯卡封面 | News 列表/详情的 cover 字段 | 显示 | 同 #7 处置 |
| 12 | `.hero-dark img` 调色滤镜 | `index.css:723-725` | EVO 给 hero 图 saturate/hue-rotate | 图移除后该规则成死码，随 #8/#10 一并清理 |

## F-2 设计

**分类原则（一句话判据）**：拿掉之后卡片信息仍然完整的 = 装饰媒体，去掉；头像、队徽、段位截图、审核图、品牌 logo（含 evo.svg）、正文图 = 内容媒体，保留。

**实现：`skin-bg-media` 工具类 + EVO 集中规则块（CSS-first）**

- 每处装饰媒体（封面容器、hero 图、grain/noise/grid/sweep 挂点）加 `skin-bg-media` 类——加在**容器**上而不是 img 上：封面块是固定高度容器（aspect-*），只藏 img 会留空壳；
- `index.css` 皮肤覆盖段（608-635 一带）追加一个集中块：

```css
/* EVO：三平面纯色语言 —— 卡片内容里的背景图一律退场 */
[data-skin="evo"] .skin-bg-media { display: none !important; }
[data-skin="evo"] body { background-image: none; }   /* 与 token 置透明双保险 */
```

- **为什么 CSS-first 而不是组件里读 skin 条件渲染**：封面/hero 出现在列表、卡片、portal 多处，CSS 方案一次生效、零 JS 成本、规则集中一处可 review；组件方案要把 preferences store 接进每个组件，漏一个就残留。组件里只留类名，不留分支。
- token 层：EVO 的 `--glow-1/2/3` 全 transparent，body 渐变从源头消失；
- 塌缩细节：封面折叠后卡片首元素变标题，间距沿用现有 `space-y`/padding，不额外补距；
- 审计手段：改完跑一遍 `rg "background-image|<img|bg-\[url|fx-grain|hero-dark" frontend/src`，对 F-1 表逐处打勾；E2E 加一条：切 `skin=evo`（暗/亮两档）断言赛事卡内 `.skin-bg-media` 计算样式 `display: none`，且头像/队徽仍可见。

## F-3 验收

- EVO 暗色 + 亮色：卡片内容区零装饰背景图（devtools computed style 抽查 + rg 清单双确认）；
- 头像、队徽、段位/审核截图、品牌 logo 全部健在；
- apex / ember 两皮肤逐像素不变（改动只有类名 + 一个 CSS 块 + token，revert 单提交归零）；
- 折叠后的赛事卡/资讯卡在 320px 宽度下无空壳、无跳版。

---

# Part G · Git 提交节奏（防回滚设计）

## G-1 现状与约定

仓库既有风格（`git log`）：`feat(vNN): 中文描述`，按「后端 → 前端 → 接线/E2E → docs」分层拆提交，一个功能域一组（v29-v32 均如此）。本轮沿用，版本号从 **v33** 起。

## G-2 五条铁律

1. **每个提交独立可编译可回滚**：提交前过 `go build ./... && go test ./... && pnpm -C frontend build`；`git revert <sha>` 单独回滚任意一条不炸构建。
2. **Schema 只加不改**：本轮所有迁移只 ADD COLUMN / ADD INDEX / 种子 upsert，round 内零 rename 零 drop——回滚代码后残留列无害（GORM 按字段名映射，多出来的列不参与）。
3. **层序固定**：模型/迁移 → 服务层+handler → 路由接线 → 前端 → E2E → docs。后端先行：新列对旧代码透明，前端回滚不依赖后端回滚。
4. **一提交一主题**：两条建议共用一个文件才允许合并提交（如 C5 的 RoleView rank 同时服务 A-4 与条目 1）；否则各占一条。
5. **批次打 tag**：每批次末尾 `git tag v33.b1 … v33.b4`——回滚可以精确到「撤掉整个批次」，tag 之间互叠干净。

**回填/幂等规则**：所有数据回填 SQL 带 `WHERE source_type = ''` 之类的空值条件，重跑无害；roles 种子用 upsert（ON CONFLICT DO UPDATE 只补 label 空行），重复执行不覆盖运营改过的名字。

## G-3 提交计划（21 条）

| 提交 | message | 内容 | 回滚备注 |
| --- | --- | --- | --- |
| C0 | `docs(next): v33 下一轮建议全量计划（14 项 + EVO + 提交节奏）` | 本文件 + ROADMAP 链接 | 纯文档 |
| **批次 1 · 修 BUG** | | | |
| C1 | `fix(v33): 后台导航权限键对齐细分键，加 PermGate 路由守卫` | AdminApp nav 表 + PermGate + 映射常量抽 `lib/permPages.ts` | 纯前端 |
| C2 | `fix(v33): 身份级操作目标等级闸门（改密/改角色/bulk skipped）` | authz.go RoleRank/AuthorizeTargetRank + admin.go + bulk + 测试 | 纯后端，只会更严 |
| C3 | `fix(v33): 切号残留——在途响应守卫 + auth-changed 广播 + 缓存清洗 + 跨标签同步` | api.ts / store/auth.ts / Auth.tsx / useUnread / AdminApp 权限 query | 纯前端 |
| C4 | `fix(v33): 埋点来源分类——referrer 直传 + source_type 列 + 五桶看板 + 回填` | tracker + analytics.go classify + 模型列 + Analytics.tsx + SQL | 模型列先于看板 |
| — | `test(v33.b1): 撤键巡检 + rank 闸门 + 切号竞态 + 来源分类 E2E` → tag `v33.b1` | | |
| **批次 2 · 权限台** | | | |
| C5 | `feat(v33): 角色详情/批量写格/恢复默认三端点 + RoleView rank/overrideCount` | role_admin.go / permission.go / router | C7 依赖它（回滚成对撤） |
| C6 | `feat(v33): 内置角色种子行与放开（改名/说明/归档删除，超管列保护）` | 迁移种子 + UpdateRole/DeleteRole 放宽 | 种子 upsert 幂等 |
| C7 | `feat(v33): 权限页角色中心抽屉（三态勾选/恢复默认/批量保存）` | Permissions.tsx 重构上半 | 依赖 C5/C6 |
| C8 | `feat(v33): 矩阵总览重设计（三态/差异模式/危险格/复制列/影响面）` | Permissions.tsx 下半 | 依赖 C5 |
| C9 | `feat(v33): 管理员用户页 /admin/admins + users 加列 + 停用启用` | 模型三列 + LoginUser 写时间 + admins 端点 + 新页面 | 列 additive |
| — | `test(v33.b2): 角色抽屉/归档/E2E 扩项` → tag `v33.b2` | | |
| **批次 3 · 分析台** | | | |
| C10 | `feat(v33): analytics ip_raw/source_type/bot 列 + UV 指标 + 去重窗 + 报表扩展` | 模型 + analytics.go + handler actor 参数 | C11 依赖它 |
| C11 | `feat(v33): 分析台前端——PV/UV 双卡、来源五桶、超管完整 IP、新榜` | Analytics.tsx + AreaTrend 双线的 | 依赖 C10 |
| C12 | `feat(v33): 90 天保留任务（ip_raw 收缩 + 分批清理）` | jobs.go | 独立 |
| — | `test(v33.b3): 分析回归` → tag `v33.b3` | | |
| **批次 4 · 体验** | | | |
| C13 | `feat(v33): 选手审核补充材料清单（驳回勾选 + 用户端补传闭环）` | missing_items + verify 流程 + Profile | |
| C14 | `feat(v33): 反馈未读角标（seen 水位 + 入口红点 + 回复通知）` | feedbacks 列 + seen 端点 + 红点 | |
| C15 | `feat(v33): 角色模板 base 建议（partner→maintainer）` | roleTemplateSpecs.Base + RoleDialog | |
| C16 | `perf(v33): 备份预估 5 分钟缓存 + 恢复后失效` | backup.go | |
| C17 | `feat(v33): 审计导出 sensitive 列 + 服务端敏感筛选` | audit_summary.go + Audit.tsx 升级 | |
| C18 | `style(v33): EVO 皮肤去背景图——token 归零 + skin-bg-media 集中规则` | index.css + 各挂点类名 | 单提交归零 |
| C19 | `test(v33): E2E 扩项（撤键/切号/EVO 皮肤/补充清单）` | | |
| C20 | `docs(v33): ROADMAP / API.md / PERMISSIONS.md 同步` | | |

## G-4 回滚剧本

- **单条回滚**：`git revert <sha>`——G-2 铁律保证任意一条独立成立；
- **成对回滚**：C7/C8 依赖 C5（先撤页面再撤端点）、C11 依赖 C10（先撤前端再撤列），按表倒序撤；
- **整批回滚**：`git revert v33.b1..v33.b1`（range）或直接 reset 到上一个 tag；
- **schema 残留**：只加列的设计保证回滚后旧代码照常跑；真要清列，留到下一轮末尾单独一份 `DROP COLUMN` 迁移（届时确认无人读）；
- **回填重跑**：任何时刻重跑 C4 的回填 SQL 幂等。

---

# Part H · 实施顺序与总验收

## 批次（与 G-3 提交一一对应）

| 批次 | 提交 | 内容 | 理由 |
| --- | --- | --- | --- |
| **1 · 修 BUG** | C1-C4 | nav 键对齐 + PermGate、rank 闸门、切号四层、direct 修复 | 全是小改动、互不依赖，四个都是已撞见的 |
| **2 · 权限台** | C5-C9 | 角色抽屉 + 三新端点 + 内置放开 + 矩阵重设计 + 管理员页 | 依赖批次 1 的 rank/nav 常量 |
| **3 · 分析台** | C10-C12 | UV/爬虫标 + ip_raw 超管可见 + 保留任务 | 依赖迁移与回填完成 |
| **4 · 体验** | C13-C18 | E-1…E-5 + EVO 去背景图 + 用户端剩余 | 独立并行 |

## 迁移汇总（一次 AutoMigrate + 幂等 SQL）

```
users:            + last_login_at, status, suspended_at, missing_items(jsonb)
feedbacks:        + user_last_seen_at
analytics_events: + ip_raw(varchar45,index), source_type(varchar16,index), bot(bool)
roles:            种子 upsert 五个内置行（C6）
SQL 回填:          source_type（C4，WHERE source_type='' 幂等）
```

## 新端点汇总

```
GET    /api/admin/roles/:key                     角色详情（defaults/effective/overrides）
PUT    /api/admin/roles/:key/permissions          批量写格
DELETE /api/admin/roles/:key/permissions/:perm    单键恢复默认
GET    /api/admin/admins                          管理员列表（分页/筛选）
POST   /api/admin/users/:id/suspend | /resume     停用/启用
POST   /api/me/feedback/:id/seen                  反馈已读水位
（改造）PATCH /api/admin/player-verifications/:id  + missingItems[]
（改造）GET   /api/admin/analytics                 actor 参数 + uv/ipRawVisible/botCount/新榜
（改造）GET   /api/admin/roles                     RoleView + rank/overrideCount
```

## 总验收清单（逐条打勾）

1. 关 `applications.review` → 菜单消失 + 路由弹回 + 接口 403，三处同判；
2. maintainer 改超管密码 403、改同级 403、超管改维护员 200、bulk 混超管进 skipped；
3. 切号后四类残留（红点/战队/通知/页头）全部即时正确，双标签页同步；
4. 来源榜五桶（direct/search/social/referral/internal），"direct" 字面量不再作为来源；PV 卡带 botCount 角标；UV 卡按 IP 去重；
5. 超管看完整 IP + 复制/审计跳转，maintainer 看脱敏段；
6. 角色抽屉三态勾选、批量保存、恢复默认、内置改名/归档全通；
7. /admin/admins 五列 + 停用踢出 + 最后超管保护；
8. E-1…E-5 各自单场景验收（见 Part E）；
9. EVO 暗/亮双档：卡片内容零装饰背景图，头像/logo/截图健在，apex/ember 逐像素不变；
10. 每个批次末尾打 tag，任一提交单独 revert 后构建与 E2E 仍绿。
