# ApexNexus API 契约（v34）

后端地址：`http://localhost:48880`（生产 `evo.apexcup.xyz/api`，冷门高位端口）
统一响应：成功 `{ "data": ... }`；失败 `{ "error": { "code": "...", "message": "..." } }`
鉴权：`Authorization: Bearer <jwt>`
结构：§0–§7 是稳定契约主体；「v22 新增」起是版本增量日志，最新增量在文末。

## 0. 健康检查

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | `{status, time}` |

## 1. 账号

| 方法 | 路径 | 鉴权 | 请求体 |
| --- | --- | --- | --- |
| GET | `/api/auth/captcha` | - | `{id, image(data:image/svg+xml;base64,...), width, height, expiresIn}`；一次性、5 分钟有效 |
| POST | `/api/auth/register` | - | `{username, email, password, captchaId, captchaCode}` → `{token, user}`；验证码答错/过期 400，同 IP 日配额超限 429 |
| POST | `/api/auth/login` | - | `{login, password}`（login 可填用户名或邮箱）→ `{token, user}` |
| GET | `/api/auth/me` | 需 | `user` |
| PATCH | `/api/me` | 需 | `{eaId?, steamId?, preferredRoles?, rankTier?, rankScreenshotUrl?, avatarUrl?, bio?}`；段位为 8 档枚举，RP 已移除 |
| POST | `/api/uploads?kind=avatar|team-logo|news-cover` | 需 | multipart `file`（JPEG/PNG，≤2MB）→ `{url,width,height,bytes}` |

`user` 字段：`id, username, email, role(player|admin), eaId, steamId, preferredRoles[], rankTier, rankRp, rankScreenshotUrl, avatarUrl, bio, createdAt, updatedAt`

`preferredRoles` 取值：`assault`(突击) `skirmisher`(游击) `recon`(侦察) `controller`(控制) `support`(支援)

## 2. 战队

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| POST | `/api/teams` | 需 | `{name, tag, logoUrl?, description?}` → TeamView |
| GET | `/api/me/teams` | 需 | `{items: TeamView[]}`（含自己的邀请码） |
| GET | `/api/teams/:id` | 可选 | TeamView（非队员看不到 inviteCode），多带 `elo{average,rank,teams}`：平均 ELO、社区排名（0 = 没有排名）、有排名的战队数 |
| GET | `/api/teams/:id/record` | 公开 | 参赛记录 `{events,championships,games,wins,kills,items[{tournamentId,title,status,startsAt,champion,rank,teams,kills,points,matches[]}]}`，`items` 是最近 10 场 |
| GET | `/api/invite-codes/:code` | - | 按邀请码预览战队 |
| POST | `/api/teams/join` | 需 | `{code}` → TeamView |
| PATCH | `/api/teams/:id/members/:userId` | 需（队长） | `{role: captain|member|sub}` |
| DELETE | `/api/teams/:id/members/:userId` | 需（队长或本人） | 204 |
| PATCH | `/api/teams/:id` | 需（队长） | `{name?, tag?, logoUrl?, description?}` → TeamView |

TeamView：`{id, name, tag, logoUrl, description, captainId, inviteCode?, memberCount, members: [{userId, username, eaId, avatarUrl, rankTier, rankRp, preferredRoles[], role, joinedAt}], createdAt}`

规则：每队最多 3 主力 + 1 替补；满 3 主力才能报名赛事。

## 3. 自由人 LFT

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/lft?role=&tier=` | - | `{items: LFTView[]}` |
| GET | `/api/me/lft` | 需 | LFTView 或 `null` |
| PUT | `/api/me/lft` | 需 | `{note, preferredRoles[], rankTier}` |
| DELETE | `/api/me/lft` | 需 | 204 |
| POST | `/api/lft/invites` | 需（队长） | `{teamId, userId}` → InviteView |
| GET | `/api/me/invites` | 需 | `{items: InviteView[]}` |
| POST | `/api/invites/:id/accept` | 需 | → TeamView |
| POST | `/api/invites/:id/decline` | 需 | 204 |

## 4. 赛事

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/tournaments?status=&kind=&mode=` | - | `{items: TournamentView[]}` |
| GET | `/api/tournaments/:id` | 可选 | `{tournament, registrations}` |
| GET | `/api/tournaments/:id/registrations` | - | `{items: RegistrationView[]}` |
| GET | `/api/tournaments/:id/standings` | - | StandingsView |
| GET | `/api/tournaments/:id/matches` | - | `{items: MatchView[]}` |
| GET | `/api/tournaments/:id/stream` | - | **SSE**：`event: standings` / `event: tournament` / `event: registration` / `event: match`，`data:` 为对应 JSON |
| POST | `/api/tournaments/:id/register` | 需（队长） | `{teamId}` → RegistrationView |
| POST | `/api/tournaments/:id/withdraw` | 需（队长） | 204，自动递补候补 |
| GET | `/api/tournaments/:id/room-code` | 需 | `{roomCode}`，仅 CONFIRMED 队员可见，开赛前 5 分钟解锁（2026-12-15 起取消签到，`/checkin` 接口已删除） |

参赛门槛 `minAverageElo`：报名时上场名单（含雇佣兵）的平均 ELO 至少多少，0-9999 的整数，0 = 无限制；没有分数的选手按起始分 2400 算。2026-12-16 起代替组别 `division`（数据库列已删）。

TournamentView：`{id, slug, title, description, coverUrl, startsAt, registrationClosesAt(开赛前 3 小时), maxTeams, mercenaryEnabled, format(points|match_point), minAverageElo, matchPointThreshold, killsCapPerMatch, totalMatches, status(draft|registering|checkin=报名已截止|ongoing|finished|cancelled), confirmedCount, waitlistCount, registeredCount, roundsPlayed, champion?, roomCodeUnlocked, myRegistration?, createdAt}`

RegistrationView：`{id, status(pending|confirmed|waitlist|disqualified), waitlistPos, isCheckedIn, createdAt, team{id,name,tag,logoUrl}, teamSize, totalPoints, rank}`

StandingsView：`{tournamentId, status, format, roundsPlayed, matchPointThreshold, totalMatches, frozen, updatedAt, champion?, rows[]}`

Row：`{rank, teamId, name, tag, logoUrl, totalPoints, totalKills, rounds, bestMatchPoints, bestMatchKills, lastPlacement, matchPointEligible, champion, matches[{matchNumber, mapName, placement, kills, points}]}`

## 4.5 赛程日历

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/calendar?from=2026-12-01&to=2026-12-31` | 可选 | `CalendarView`，窗口内赛事节点与“我的计划” |
| GET | `/api/calendar.ics?from=&to=` | 可选 | `text/calendar` 文件，可直接导入系统日历 |

`CalendarView`：`{from, to, items: CalendarEvent[], counts: Record<type, number>}`

`CalendarEvent`：
`{id, type(registration_close|start|match), title, subtitle, startsAt, endsAt?, allDay, tournamentId, tournamentSlug, tournamentTitle, status, format, coverUrl, myStatus?, teamName?, matchNumber?, mapName?, roomCodeReady}`

- 未登录也可读取公共赛程；登录后额外附带本人报名状态（`myStatus` / `teamName`）。
- 窗口默认当前月 ~ 两个月后；最大跨度 120 天。

## 4.6 资讯

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/news?limit=&tag=` | - | `{items: NewsView[], total}`，只返回已发布 |
| GET | `/api/news/:slug` | - | NewsView，只返回已发布；草稿与不存在都按 404 处理 |

`NewsView`：`{id, slug, title, summary, body, coverUrl, tags[], pinned, status(draft|published), authorId, authorName, publishedAt, createdAt, updatedAt}`

- `limit` 默认 10、上限 50；`total` 是过滤后的全量条数，不受 `limit` 影响。
- `tag` 命中 tags 数组里任意一个标签即返回（大小写与空格按原样匹配）。
- 排序：`pinned` 为 true 的在前，其次 `publishedAt` 倒序。
- `authorName` 取自 `users.username`。

## 4.7 积分中心

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/points/teams?limit=50` | - | 战队榜，按全部队员的平均 ELO 排 |
| GET | `/api/points/players?limit=50` | - | 选手榜，按个人 ELO 排 |

`limit` 默认 50、上限 200。两个接口都返回 `{total, rows, leaders}`；`leaders` 是「数据之最」：`[{key, items: [{id, name, note, imageUrl, value}]}]`，每项最多三个。

战队榜 `rows`：`{rank, teamId, name, tag, logoUrl, members, elo, topPlayer{userId,username,elo}, events, championships, games, wins, kills}`。`rank` 和战队详情的 `elo.rank` 是同一个，0 表示打过比赛但还没有排名（满 3 名队员、有人有过 ELO 变动才排）。

选手榜 `rows`：`{rank, userId, username, avatarUrl, team, elo, eloGames, lastDelta, bestDelta, events, games, kills, assists, damage, bestKills}`。击杀、助攻、伤害是个人数据，从导入的 Overstat 数据里加总；没注册网站的选手不上榜。

计算口径：

- 只统计状态非 `draft` / `cancelled` 的赛事；每场赛事的成绩完全由既有 `ComputeStandings`（`scoring.Compute`）算出后再跨赛事累加，不新增任何计分规则。
- **队伍**：`points` / `kills` 是各场赛事的求和；`tournaments` = 该队**至少打过一局**的赛事数；`wins` = 在这些赛事里最终名次第 1 的次数；`bestRank` = 历史最佳名次；`lastEventAt` = 最近一场有成绩赛事的开赛时间。
- **选手**：现有数据模型只有队伍级战绩，因此选手数据按“所在战队”归属——`kills` / `matches` / `points` / `wins` / `bestPlacement` 全部等于该选手所在战队的对应累计值，`matches` 即战队打完的总局数（局数之和），同队成员的这几项完全相同。选手若同时属于多支战队，取累计积分更高的那一支。
- 排序：战队榜按 `points` 降序 → `wins` 降序 → `kills` 降序 → 队名升序；选手榜按 `kills` 降序 → `points` 降序 → `username` 升序。
- 没有数据时返回空数组（`{"rows": []}`），不报错。


## 4.8 组队大厅

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/hall?type=&role=&rank=&q=&limit=30` | 可选 | `{items: HallPostView[]}` |
| GET | `/api/hall/:id` | 可选 | `{post, comments}` |
| POST | `/api/hall` | 需 | `{type, title, body, rankTier, positions[], region, contact, mediaUrl, coverUrl, slots}` |
| POST | `/api/hall/:id/like` | 需 | 点赞/取消，返回 `{liked, likes}` |
| POST | `/api/hall/:id/comments` | 需 | `{body}` |
| DELETE | `/api/hall/:id` | 需 | 作者或管理员 |

`HallPostView`：`{id, type(recruit|lfg|clip), title, body, authorId, authorName, authorAvatar, teamId, teamName, teamTag, rankTier, positions[], region, contact, mediaUrl, coverUrl, slots, status, likes, commentCount, liked, createdAt}`

## 4.9 落点系统（三态）

> 波 P30 起落点板并入赛事页；波 P32 起 `random` 改为游戏内随机（网站不抽签）；
> 波 P33 拔除旧独立跳点板整链（`/api/tournaments/:id/drop-board*` 路由删除，
> `drop_picks` 表与 `tournaments.drop_map/drop_mode` 列保留），本节的 `/landing*`
> 路由是唯一在役入口。

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/tournaments/:id/landing` | 可选 | `LandingView`，谁都能看；登录后带 `myTeamId / canPick / canReturn / canManage` |
| POST | `/api/tournaments/:id/landing/pick` | 正在选的队的队长 / 主办人 / staff | `{map, spot, expectedTeam?, turnEnds?}`，代选页面一起传当前队 ID 和截止时间，轮次变化返回 409 |
| POST | `/api/tournaments/:id/landing/return` | 被标成离开的队的队长 | 回来，等正在选的队选完就补选 |
| POST | `/api/tournaments/:id/landing/reset` | 主办人 / staff | 仅 `canReset` 为真时可用，清空本场所有地图的落点并重抽 |

赛事的 `landingMaps` 按打图先后选取 `worlds-edge | olympus | edistrict | storm-point`，不重复。`landingLead` 可在开赛前 30、60、90、120 分钟开选，`landingSeconds` 每队 30、40、60 或 90 秒。报名截止后不能再改（409）。

`landingMode` 默认使用 `ship`，三种模式分别为

- `ship`：自由跳伞——不出落点板，各队自己找点；tickLanding 不推进。
- `random`：落点由**游戏内随机**决定——网站不抽签、不分点；前端横幅提示「落点由游戏内随机，网站不抽签、不分点」，无重新抽签按钮，`fillRandom` 仅 draft 草稿态可用；抽签通知与轮次推进跳过。
- `draft` 由队长轮流选点。`landingOrder` 支持 `straight` 首轮抽签后每轮同序，`snake` 奇数轮正序偶数轮倒序（默认），`balanced` 三轮均衡（须恰好三张图），`elo` 按上场名单平均 ELO 从高到低，每轮同序。

`LandingView`：`{mode, phase, maps:[{id, name, spots:[{id, name, x, y}]}], order, seconds, drawAt, startAt, now, teams:[{teamId, name, tag, logoUrl, away, picks:{地图: 落点}, random:[地图]}], current, makeup, turnEnds, upcoming, myTeamId, canPick, canReturn, canManage}`。`phase` = `ship | open(还在报名) | scheduled(顺序已抽) | picking | done`。

`rounds?: string[][]` 是抽签时每轮的队伍 ID 顺序。历史队列或中途递补后可能没有这张表。`current` 和 `upcoming` 是实际轮次，包含超时顺延和补选。`canReset` 表示当前账号能否重抽。`rosterHidden` 为真时隐藏其他队的身份和选点，本队的顺位列表以空字符串代替其他队伍。广播 `landing` 只发更新提醒，登录端收到后按当前身份重新请求选点板。

开选时刻取 `startsAt - landingLead` 和 `registrationClosesAt` 的较晚值。编辑赛事时省略 `registrationDeadline` 则保留原值，显式传 `null` 恢复默认截止。复制赛事保留报名截止相对开赛的提前量。

打几张图选几轮，每轮每队选一个点，地图先后由队长决定。超时顺延，队长可以回来补选。开赛前 10 分钟或轮次耗尽时，未选的从剩下的点里随机分。落点板由 PostgreSQL advisory lock 保护，每 30 秒推进一次，页面请求也能推进。

### Apex 房间管理

管理接口共用前缀 `/api/admin/liveapi`，要求后台访问权及 `liveapi.manage`。管理员可管理站内各场配置，只能操作本人签发的客户端。游戏通过 `/liveapi/v1/<credential>` 建立 WebSocket 连接，完整地址只在签发响应中返回。

| 方法 | 相对路径 | 作用 |
| --- | --- | --- |
| GET | 根路径 | 模式、公开连接域名、地图、英雄和可选赛事 |
| GET / POST | `/clients` | 列出自己的地址状态，或提交 `{label}` 签发新地址 |
| POST | `/clients/:id/rotate` 或 `/clients/:id/revoke` | 换发或撤销，原连接立即断开 |
| GET | `/events/:id` | 赛事 UUID 对应的正选名单、站内选点、版本、配置和禁用建议 |
| PUT | `/events/:id` | 提交计划 `{revision,source,slots,rounds}`。版本或来源不匹配会拒绝保存 |
| POST | `/clients/:id/room` | `{action,ticket,event}`，操作取 `read / bind / unbind / apply / restore / stop / announce` |

`lineup` 同步先 GET 赛事并核对 `landing.done` 和 `landing.slots`，按队伍 ID 调整队号与短名，用当前 `source` 保存，收到新版本后再读回。房间绑定成功后，以最新会话票据提交 `{action:"apply",scope:"lineup",event,ticket,playlist,source,revision}`。`playlist` 必须与当前房间及赛事选点图一致。服务端重查正选和落点，从已保存的版本生成命令。HTTP 200 表示任务已接受，轮询 `/clients` 中相同 `session.job.id` 的 `state`，以 `done` 和大厅读回为准。停止操作另传 `jobId`。完整控房与恢复条件见 [裁判说明](APEX_LIVEAPI.md)。

每批读回还会重查赛事状态、已保存版本及名单来源。手动切图后，若已关联队位留有其他已知地图的越界旧编号，先列出队号与原编号。裁判明确同意后仅该次 `lineup` 请求增加 `replaceStale: true`，本次不提供还原。未确认、没有越界旧编号却传了确认，或编号超出所有已知地图时均拒绝。

## 4.10 选手卡片

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/players/:id` | 可选 | `PlayerProfile`：公开资料 + 本命传奇 + 队伍历史 + 统计 + 最近战绩 |
| GET | `/api/pro-cards/:image` | - | 公开的城市背景或选手展示图，缺图返回 404 |

选手档案可带 `proMatch{games,values,candidates[]}`。只统计已绑定且个人和队伍数据都能唯一对应的完整 Overstat 对局。未安装模板、没有有效对局或合计队伍击杀为零时省略。少于 18 局标记为试算。生涯统计仍按原口径计算。

- `values` 依次是局均伤害、前五率、局均击杀、局均助攻、击杀参与率。两项百分数范围为 0–100，击杀参与率按个人击杀与助攻之和除以队伍总击杀计算。
- 每个候选人含 `athlete,name,tag,city,games,hasPortrait,values,yours,percentiles,score`。`yours` 和 `percentiles` 分别是本站选手和职业选手在该站五项指标中的分位（0–1）。相似度等于 100 乘以一减去五项分位差的均方根。同一选手只保留最接近的一站，最多返回五人。

`PlayerProfile`：`{userId, username, avatarUrl, eaId, rankTier, rankRp, bio, favoriteLegends, preferredRoles, createdAt, team, teamHistory[{teamId,name,tag,logoUrl,role,joinedAt,current}], mercenaryTeams[{id,name,tag,logoUrl}], stats{events,games,kills,assists,damage,bestKills}, recentMatches[{key,tournamentId,tournamentTitle,games,placement,kills,points,eloDelta,playedAt}]}`

只暴露公开字段：邮箱、Steam ID、密码哈希、段位截图都不出网。`stats` 是个人数据，从导入的 Overstat 数据里加总；`recentMatches` 是当前所在战队的成绩。

## 4.11 组织者工作台（主播 / 爱好者）

`organizer` 角色（以及 staff）可以管理自己申请下来的赛事：审核通过时后台自动建 draft 赛事并把 `created_by` 指向申请人，因此这里只能看到/修改自己名下的场次。

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/organizer/tournaments` | 登录（organizer/staff） | `{items: TournamentView[]}`，只含自己创建的赛事 |
| PATCH | `/api/organizer/tournaments/:id` | 主办人 / staff | 可改 `title/description/coverUrl/startsAt/maxTeams/totalMatches/roomCode/landing*`；`status/minAverageElo/eloEnabled/eloWeight/matchPointThreshold/killsCapPerMatch/rewardType/rewards` 传了直接 403 |

越权判定在 `service.AuthorizeTournamentManage`：staff 放行全部，organizer 只放行 `CreatedBy == 自己` 的赛事，其它角色一律 403。


## 4.12 反馈中心

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| POST | `/api/feedback` | 可选 | `{type(bug|feature|cheat|other), title, body, contact?, page, target?}` |
| GET | `/api/admin/feedback?status=&limit=100` | 管理员 | `{items: Feedback[]}`（每条含 `adminNote`） |
| PATCH | `/api/admin/feedback/:id` | feedback.manage | `{status?(new|triaged|resolved), adminNote?(≤500)}`；至少给一个，备注有值才通知提交人 |

## 4.13 站点分析

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| POST | `/api/analytics/track` | 可选 | `{path, referrer?, sessionId?}`，前端 PV 上报 |
| GET | `/api/admin/analytics?days=14` | 管理员 | PV/会话/访客、每日趋势、Top 页面与来源 |

`AnalyticsSummary`：`{days, totals:{pageviews,sessions,visitors,registrations,users,hallPosts,feedback}, daily:[{date,pageviews,sessions}], topPages:[{path,views}], topReferrers:[{referrer,views}]}`

## 4.14 观战申请

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| POST | `/api/tournaments/:id/spectate` | 登录 | 申请观战；自动通过，每场上限 100；参赛队伍成员拒绝 |
| GET | `/api/tournaments/:id/spectate` | 登录 | `{status,spectatorCount,roomCodeUnlocked,roomCode,roomCodeMessage}` |
| DELETE | `/api/tournaments/:id/spectate` | 登录 | 撤回观战 |
| GET | `/api/admin/tournaments/:id/spectators` | 管理员 | 观战名单与人数 |

房间码只对 approved 观战者、且 `roomCodeUnlocked` 后返回；非 approved 一律不泄露。
## 5. 管理员

所有 `/api/admin/*` 都需要 `Authorization: Bearer <jwt>`，且角色为 `admin` 或 `maintainer`（未登录 401，其它角色 403）。两种身份的分界线：

- `maintainer`（管理维护员）：赛事、资讯、报名、用户资料维护；
- `admin`（超级管理员）：额外拥有**改用户角色**与**删用户**两项能力，其它写操作与维护员相同。

| 方法 | 路径 | 请求体 |
| --- | --- | --- |
| POST | `/api/admin/tournaments` | `{title, description?, coverUrl?, startsAt(ISO), maxTeams?, format?, minAverageElo?, eloEnabled?, eloWeight?(1.0-2.0), matchPointThreshold?, killsCapPerMatch?, totalMatches?, customPoints?[20], roomCode?, rewardType?, rewards?}`；奖励见下方说明。创建后是 `draft`（筹备中），用 PATCH `status: registering` 开放报名，离开赛不到 3 小时时返回 400，开放后不能改回 `draft` |
| PATCH | `/api/admin/tournaments/:id` | `{status?, minAverageElo?, eloEnabled?, eloWeight?, roomCode?, totalMatches?, matchPointThreshold?, landingMode?, landingMaps?, landingOrder?, landingLead?, landingSeconds?, title?, description?, startsAt?, maxTeams?, format?, killsCapPerMatch?, rewardType?, rewards?}`；开赛后改奖励 409 |
| POST | `/api/admin/tournaments/:id/clone` | `{title, startsAt?}` → 201 新 draft 赛事（复制模式/参赛门槛/奖励/局数/跳点等，不复制报名与成绩） |
| DELETE | `/api/admin/tournaments/:id` | 204；只有 `draft / registering` 可硬删，其余 409（避免成绩断档，请改用取消） |
| GET | `/api/admin/tournaments/:id/matches/:matchId/results.csv` | text/csv，表头 `teamId,teamName,placement,kills`；无结果时导出录入模板 |
| POST | `/api/admin/tournaments/:id/matches/:matchId/results/import` | `{csv}` → StandingsView；整局替换，任一行非法 400 带行号 |
| POST | `/api/admin/matches/:matchId/results/:teamId/zero` | 判负置零（删除该队该局成绩）→ StandingsView |
| POST | `/api/admin/tournaments/:id/matches` | `{mapName}` → MatchView |
| POST | `/api/admin/matches/:id/results` | `{results: [{teamId, placement(1-20), kills}]}` → StandingsView。手填备用，只更新积分榜，不算 ELO |
| DELETE | `/api/admin/matches/:id` | 204 |

**段位枚举**：`rookie(菜鸟) / bronze(青铜) / silver(白银) / gold(黄金) / platinum(铂金) / diamond(钻石) / master(大师) / predator(猎杀)`，空串表示未填写；RP 已从接口与数据库中移除。

**赛事来源与模式**：`kind` = `official(官方) | community(社区)`；`mode` = `battle_royale(大逃杀，默认 20 队) | casual(娱乐，默认 4 队) | arena(竞技场，固定 2 队 3v3)`；`teamSize` 默认 3。列表接口支持 `?kind=` 与 `?mode=` 过滤。

**赛事奖励**：`rewardType` = `none(无，默认) | evo_points(EP，仅大逃杀) | custom(奖品或现金)`；`custom` 时 `rewards` 写 1-20 行，其余两种会清空明细。每行 `{target, rankFrom, rankTo, kind, name, quantity, amount}`：`target` = `rank | mvp`；名次从 `rankFrom` 到 `rankTo`，`rankTo` 传 0 表示只有一个名次，不能超过 `maxTeams`；`kind` = `item`（用 `name` + `quantity`）或 `cash`（用 `amount`，单位元）。名次奖励按每支战队算，MVP 按个人算。奖品和现金可以混着写，同一名次可以写几行。自定义奖品和现金仅作展示。

EP 根据最终赛果和个人出场比例计算，由授权管理员确认发放。详见 [EP 账户与赛事结算](EP-API.md) 和 [商城与订单接口](SHOP-API.md)。


### 5.1 后台联动

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/admin/stats` | 数据看板 |
| GET | `/api/admin/tournaments` | 全量赛事（含 draft / cancelled），供后台列表使用 |
| GET | `/api/admin/users?q=&limit=100` | `{items: AdminUserView[]}`，`q` 匹配用户名/邮箱/EA ID |
| PATCH | `/api/admin/users/:id` | `{username?, email?, eaId?, rankTier?, role?}` → AdminUserView；字段全部可选（rankTier 为 8 档枚举，RP 已移除）。改 `role` 仅超管可做，且不能改自己、不能把最后一名超管降级 |
| DELETE | `/api/admin/users/:id` | 204；仅超管。不能删自己、不能删最后一名超管；是某队队长且队里还有别人时 409 |
| GET | `/api/admin/teams?q=&limit=100` | `{items: TeamView[]}`，含成员与邀请码 |
| GET | `/api/admin/registrations?tournamentId=` | `{items: AdminRegistrationView[]}` |
| POST | `/api/admin/registrations/:id/actions` | `{action: disqualify\|withdraw\|restore, note?}` → AdminRegistrationView；取消资格/移出会释放名额并递补，恢复按容量转正或进候补 |
| POST | `/api/admin/registrations/actions` | `{ids:[], action, note?}` → `{items, failed}`；批量动作，单条失败不中断整批 |
| GET | `/api/admin/audit/filtered?actor=&action=&targetType=&from=&to=&limit=&offset=` | `{items,total,limit,offset}`；action 支持逗号多选与 `news.*` 前缀 |
| GET | `/api/admin/todos` | `{todayTournaments, uncheckedTeams, matchesWithoutResults, tournaments}` |
| GET | `/api/admin/penalties?type=&tournamentId=&limit=&offset=` | 判罚总账（取消资格/移出/置零） |
| POST | `/api/admin/penalties/:id/revoke` | 撤销判罚（留痕，不删除） |

`AdminStats`：`{users, teams, tournaments, registrations, news, ongoing, waitlist, recentRegistrations: [{teamName, tournamentTitle, status, createdAt}], statusBreakdown: [{status, count}]}`

`AdminRegistrationView` = `RegistrationView` 的全部字段 + `{tournamentId, tournamentTitle}`。

- `recentRegistrations` 取最近 8 条报名；`statusBreakdown` 按报名状态分组计数。
- `GET /api/admin/registrations` 省略 `tournamentId` 时返回最近 10 场赛事的报名，传了则走与赛事报名详情同一套逻辑（赛事不存在返回 404）。
- 列表类接口 `limit` 默认 100、上限 200。

### 5.2 资讯管理

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/admin/news` | `{items: NewsView[], total}`，含草稿 |
| POST | `/api/admin/news` | `{title, summary?, body, coverUrl?, tags?[], pinned?, status?, slug?, publishedAt?}` → NewsView（201） |
| PATCH | `/api/admin/news/:id` | 局部更新，字段同上 |
| DELETE | `/api/admin/news/:id` | 204 |

- `title` 必填 4-80 字符；`body` 必填；`status` 取值 `draft|published`，默认 `draft`。
- `slug` 省略时按标题自动生成并保证唯一（标题无 ASCII 时回落为 `news`，冲突自动加后缀）。
- `status` 切到 `published` 且 `publishedAt` 为空时，服务端自动写入当前时间。
- `tags` 会去空格、去重并排序，最多 8 个、单个最长 24 字符。

## 5.3 注册防刷（v12）

| 机制 | 规则 | 失败表现 |
| --- | --- | --- |
| 图形验证码 | `GET /api/auth/captcha` 签发 5 位数字，一次性、5 分钟过期、最多答错 5 次 | 缺失/错误 → 400「验证码错误或已过期」 |
| 每 IP 日配额 | 默认 5 个/天（`SIGNUP_DAILY_LIMIT`，<=0 关闭） | 429「同一网络今天注册的账号已达上限」 |
| 接口限流 | 验证码 30/min，注册 5/min（按 IP + 路由） | 429 + `Retry-After` |
| 唯一性 | 用户名 / 邮箱大小写不敏感唯一 | 409 |

验证码实现见 `backend/internal/captcha`（SVG 由服务端渲染、无第三方依赖）。
本地联调可设 `CAPTCHA_DEV_CODE`：仍需先拿到有效 id，只是答案接受该固定值，方便端到端脚本；生产必须留空。

## 6. 计分规则（ALGS）

名次分：12 / 9 / 7 / 5 / 4 / 3 / 3 / 2 / 2 / 2 / 1 / 1 / 1 / 1 / 1 / 0 … 0（第 16-20 名 0 分）
击杀分：1 击杀 = 1 分（可设单局击杀上限）
同分顺位：总分 → 单局最高分 → 单局最高击杀 → 最近一局排名 → 队名
赛点制：某队在本局**开始前**已达门槛且本局吃鸡即夺冠，积分榜冻结。

## 7. 演示账号

| 账号 | 密码 | 角色 |
| --- | --- | --- |
| `referee` | `apexnexus2026` | 超级管理员（裁判） |
| `ops` / `ops2` | `apexnexus2026` | 管理维护员（能维护赛事/内容/用户资料，不能改角色、不能删用户） |
| `caster` | `apexnexus2026` | 主播 / 爱好者（organizer，管理自己名下的赛事） |
| `wraith_king` | `apexnexus2026` | 玩家（Neon Wraiths 队长） |
| `catalyst_main` | `apexnexus2026` | 玩家（Iron Protocol 队长） |

角色优先级：`admin` > `maintainer` > `organizer` > `captain` > `player`。`captain` 是身份标记，队伍实权仍由 `teams.captain_id` 决定。

---

## v22 新增接口（审核 / 申请制 / 转会 / 雇佣兵）

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| POST | `/api/me/verify` | 登录 | 提交选手审核 `{note?}`；必填昵称/QQ/EA ID/段位/两张截图 |
| GET | `/api/admin/player-verifications?status=&limit=&offset=` | staff | 选手审核队列（pending 优先） |
| PATCH | `/api/admin/player-verifications/:id` | staff | `{status: approved\|rejected, note?}` 或 `{action: "request_info", note}`（保持 pending、必填备注、通知本人） |
| POST | `/api/teams/:id/applications` | 登录 | 申请入队 `{message?}` |
| GET | `/api/teams/:id/applications` | 队长 | 待审申请列表 |
| PATCH | `/api/teams/:id/applications/:appId` | 队长 | `{action: approve\|reject, note?}` |
| GET | `/api/me/team-applications` | 登录 | 我的入队申请 |
| GET | `/api/admin/team-applications?status=&limit=` | staff | 全量入队申请 |
| POST | `/api/admin/teams` | staff | 代建战队（指定 captainId，初始 approved） |
| PATCH | `/api/admin/teams/:id` | staff | 改资料/审核状态/审核备注 |
| DELETE | `/api/admin/teams/:id` | staff | 删队（级联清关联数据） |
| GET | `/api/transfers?limit=` | 公开 | 转会大厅（最近成功转会） |
| GET | `/api/transfers/pool?q=&limit=` | 登录 | 接受转会的选手池 |
| POST | `/api/transfers/offers` | 队长 | `{userId, message?}` 发起转会邀请 |
| GET | `/api/me/transfers` | 登录 | 我的转会收件箱 |
| POST | `/api/transfers/offers/:id/accept` | 登录 | 接受转会（事务换队 + 写记录） |
| POST | `/api/transfers/offers/:id/decline` | 登录 | 拒绝转会 |
| GET | `/api/admin/transfers?limit=` | staff | 后台转会流水 |

赛事创建/更新：`teamSize` 不再作为可配项（固定 3 人）；`mercenaryEnabled` 控制雇佣兵。
反馈：`type=cheat` 时 `target` 必填。

---

## v23 新增接口（直播资料 / 雇佣兵 / 转会冷却 / 分析扩展 / 后台批量）

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| PATCH | `/api/me` | 登录 | 新增 `livePlatform`（douyin/bilibili/douyu/空）与 `liveUrl`（http(s)，≤512） |
| GET | `/api/teams/:id/mercenary-loans` | 队长、staff | 本队雇佣兵租借记录 |
| GET | `/api/me/mercenary-loans` | 登录 | 我的雇佣兵租借 |
| GET | `/api/admin/mercenary-loans` | staff | 后台租借流水 |
| POST | `/api/admin/bulk-delete` | staff | `{resource: users\|teams\|tournaments, ids[]}`（≤100）→ `{results,deleted,failed}` |
| POST | `/api/admin/users` | 维护员+ | 后台代建用户（默认 approved，建 admin 需超管） |

- 转会冷却：同一用户 30 天内最多 2 次成功转会，第 3 次 409。
- 雇佣兵生命周期：报名/签到成功后为「非本队成员的雇佣兵」建租借；赛事 finished/cancelled 时自动释放并通知；租借不写成员表、不占主力名额。
- 分析：track 采集脱敏 IP、地区码、设备、来源 host、UA；后台 report 增加 `regions/devices/referrers/ips`。

## v24 新增

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/tournaments/:id/mercenaries` | 公开 | 本场雇佣兵租借名单（在借优先、按队伍分组）；赛事不存在 404 |
| POST | `/api/admin/bulk-delete` | staff | `resource` 扩到 `registrations` / `news` / `feedback`（报名仅 draft/registering 且无成绩可硬删） |
| GET | `/api/admin/analytics?days=` | staff | 新增 `funnel{pageviews,sessions,registrations,rate}` 与 `regionPages[{region,path,count}]` |

- 快速冒烟：`cd frontend && API_BASE=http://127.0.0.1:48880/api npm run test:smoke`（只读 12 项，发布后先跑它）。

## v25 新增

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| POST | `/api/teams/:id/leave` | 登录 | 队员退出战队（204；队长需先转让 409） |
| POST | `/api/teams/:id/dissolve` | 队长 | `{confirmName}` 注销战队（204；有任何未结束报名 409；会清成员/申请/邀请/跳点/租借/转会） |
| POST | `/api/admin/bulk-revoke` | staff | `{resource:"penalties", ids[]}` → `{results,revoked,failed}`（≤100） |
| GET | `/api/admin/audit/summary?days=&limit=` | staff | `{actors,actions,targets,total}` |
| GET | `/api/admin/audit/export.csv?days=` | staff | CSV 附件（超 2 万行带 `X-Audit-Export-Truncated: 1`） |
| GET | `/api/admin/feedback/:id` | staff | 反馈详情（含提交人 username/email） |
| GET | `/api/admin/backup` | staff | 裸 JSON 备份（九表；users 不含密码哈希） |
| POST | `/api/admin/restore` | 超管 | `{mode:"merge", data}` → `{inserted,skipped,note}`；单事务、只补缺失 |
| GET | `/api/admin/analytics?days=` | staff | 新增 `retention:{d1,d7}` 与 `regionRetention[{region,d1,d7,visitors}]` |

- 恢复请求体上限单独放宽到 20MB（其它 JSON 仍 1MB）。
- 备份/恢复不包含审计日志、判罚、通知与大厅/埋点：这些是事实流水，重放会搞乱「谁撤了什么」。
- 「我的办赛申请」入口已从赛事页移除（接口保留）。

## v26 新增（申诉 / ELO / 备份筛选）

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| POST | `/api/penalties/:id/appeals` | 登录 | `{reason,evidenceUrl?}` 申诉判罚；本人或该队队长，同一判罚重复申诉 409 |
| GET | `/api/me/appeals` | 登录 | 我的申诉 |
| GET | `/api/admin/appeals?status=&limit=&offset=` | staff | 申诉队列 |
| PATCH | `/api/admin/appeals/:id` | staff | `{action: approve\|reject, note?}`；通过会撤销原判罚 |
| POST | `/api/admin/bulk-approve` | staff | `{resource:"appeals", ids[]}` → `{results,approved,failed}` |
| GET | `/api/tournaments/:id/elo-standings` | 公开 | 各队上场名单的平均 ELO |
| GET/POST | `/api/admin/backup` | staff | 可带 `tables`（逗号分隔、白名单十四张表）；旧的 `tournamentId` / `from` / `to` 保留兼容；裁剪时顶层平铺表数组 |
| POST | `/api/admin/restore` | 超管 | `dryRun:true` 只报差异（differences），否则 merge |
| POST/PATCH | `/api/admin/tournaments` | staff | 新增 `scoringMode`（algs/elo） |

- 审计 summary/CSV 用现查用户名（actorUsername），用户已删才回落 ID 前 8 位。
- ELO 怎么算见「ELO 和赛果导入」一节（2026-12-16 起整场结算一次，数据来自 Overstat 的 CSV）。
- 备份不含审计/判罚/通知/大厅/埋点与 elo 历史；恢复 merge 只补缺失、恢复用户生成随机密码。

## v27 新增（权限 / 站点设置）

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/me/permissions` | 登录 | 当前角色生效权限键（player 返回空数组） |
| GET | `/api/admin/settings` | settings.manage | `{backupDaily, backupKeep}` |
| PATCH | `/api/admin/settings` | settings.manage | `{backupDaily?:bool, backupKeep?:int}`；`backupKeep` 1-30 |

> **EVO 剥除**：矩阵管理面 `GET/PATCH /api/admin/permissions` 随「权限矩阵」页（`/admin/permissions`）与「管理员」页（`/admin/admins`）下线；`/api/me/permissions` 读面保留，后台导航显隐与按钮闸门不变。按人覆盖（`GET/PUT/DELETE /api/admin/users/:id/permissions`）一并移除，库里遗留的覆盖行仍参与 `/me/permissions` 解析。

- 默认矩阵：admin 全开；maintainer 无 backup.* / audit.export / settings / permissions；organizer 仅赛事+分析；captain/player 无。
- 权限键（v27 时点 13 键；波 P33 审计现值 **33 键 × 5 分组**，全清单见 [PERMISSIONS.md](PERMISSIONS.md)）：backup.read/restore、audit.read/export、feedback.manage、appeals.manage、users/teams/tournaments/news.manage、analytics.read、settings.manage、permissions.manage，及 v29 细分键。
- 后端闸门：备份导出/恢复、审计查看/导出、反馈详情、批量操作按权限 403「没有该操作权限」。

## v28 新增（玩家判罚 / 自动备份）

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/me/penalties` | 登录 | 本人（或本人任队长的战队）判罚 + 最新申诉状态（none/pending/approved/rejected） |

- 后台菜单按 `/api/me/permissions` 显隐：没有对应权限的入口不出现；设置页 staff 可进，缺权限时只读并给出原因；
- 自动备份：开启后每小时检查，今天未备份才写 `uploads/backup/YYYY-MM-DD.json`（原子 rename），保留 N 天，写系统审计 `backup.auto`；
- 「我的判罚」在个人中心展示，可对未撤销、未申诉的判罚提交申诉。

## v29 新增（改密 / 自定义角色 / 全站备份 / ELO 归位）

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| PATCH | `/api/me/password` | 登录 | `{currentPassword,newPassword}`；校验当前密码、≥8 位、不能与旧密码相同 |
| PATCH | `/api/admin/users/:id/password` | users.password | 后台重置任意用户密码，写审计与通知 |
| GET | `/api/admin/roles` | staff | 角色列表（内置 + 自建）：用户页角色下拉的数据源 |

> **EVO 剥除**：自建角色写面（`POST /api/admin/roles`、`PATCH/DELETE /api/admin/roles/:key`、角色详情、`GET /api/admin/role-templates` 预设、`PUT/DELETE /api/admin/roles/:key/permissions` 整矩阵保存/重置）随「权限矩阵」页下线，只留 `GET /api/admin/roles` 列表读面。库里已有的自建角色照常参与 AdminAccess 判定与用户页角色下拉。

- 权限细分：applications.review、registrations.manage、users.password、tournaments.create/update/delete、teams.members、news.publish、feedback.read、appeals.read/review、roles.manage 等；旧键作别名整族展开（旧覆盖不失效）。
- 全站备份：14 张表、users 含 passwordHash（version 2）；恢复原样写回密码，恢复后可直接登录；旧 v1 备份回落随机密码。
- ELO 归位：不再作为赛事计分模式；选手卡片与积分选手榜显示 ELO；积分中心忽略 division 合并统计。
- 自建角色：base ∈ 五级内置，key 2-32 小写字母数字下划线；backend admin 准入走 AdminAccess（base=admin/maintainer 可进后台）。

## v30 新增

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/players/:id/elo-history?limit=20` | 最近 ELO 走势（默认 20、上限 50，升序，含 tournamentTitle） |

- 选手卡片显示 132×40 走势；上升 ember、下降 muted；无数据/请求失败不显示。
- 后台代建用户支持自建角色：key 形状校验 → 落库前查角色存在。

## v31 新增（审核要求补充 / 反馈备注 / 按表备份）

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| PATCH | `/api/admin/player-verifications/:id` | staff | 新增 `{action:"request_info", note}`：保持 pending、写 `verifyNote`（必填 ≤300）、通知本人（`player_verify_request`）；已通过/已驳回 409 |
| PATCH | `/api/admin/feedback/:id` | feedback.manage | `{status?, adminNote?}`（至少一个）；`adminNote` ≤500、写库、有值才通知提交人（`feedback_note`） |
| GET | `/api/admin/feedback/:id` | feedback.manage | 详情回包新增 `adminNote` |
| GET | `/api/admin/backup?tables=teams,users` | backup.read | 只导选中表（逗号分隔、白名单十四张表；空=全站；未选中的表回 `[]`，恢复时跳过）；`tournamentId` / `from` / `to` 保留兼容，前端不再用 |

- 审核「要求补充」不动 `verifiedAt` / `verifiedBy`（那不是审核结论），条目留在待审队列；选手重新提交（`POST /api/me/verify`）会清空 `verifyNote`，`GET /api/auth/me` 一直能读到它，个人资料页据此提示要补什么。
- 玩家自填的 `note` 不再落库：`verifyNote` 现在是「赛事组 → 选手」的单向通道，玩家写进同一列会覆盖审核员刚提的要求。
- 反馈列表直接回 `model.Feedback`（含 `adminNote`）、详情 `AdminFeedbackView` 也带 `adminNote`：列表与详情各序列化一次，两处都没 `omitempty`（空备注输出 `""`，与「没留过」一致）。
- 按表备份的恢复 merge 兼容部分文件：文件里出现哪几张表就恢复哪几张，缺的表跳过、`inserted/skipped` 里保持 0；只导报名/成员却没带父表时整份 409 并提示改用完整备份（父表缺失不做逐条重试）。
- 备份仍默认全站（十四张表），`tables` 只缩小范围、不放大权限：下载仍要 `backup.read`、恢复仍要 `backup.restore`。

## ELO 和赛果导入（2026-12-16）

比赛数据用 Overstat 追踪，管理员把它导出的 CSV 拖进后台「ELO 和赛果」，网站更新积分榜、每局战绩、冠军和选手 ELO。都要 `elo.manage` 权限（默认 admin、maintainer）。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/admin/elo/imports` | 已导入的比赛 |
| POST | `/api/admin/elo/imports/preview` | 只算不写：核对文件、认队认人、每个人的加减分 |
| POST | `/api/admin/elo/imports` | 同样的内容再交一次，写入。同一场再导就是覆盖；同一份数据导两次 409 |
| GET | `/api/admin/elo/imports/:id` | `{import, players}`，每个人的加减分 |
| DELETE | `/api/admin/elo/imports/:id` | 撤销：ELO 退回，它写的积分榜、战绩、冠军清空 |
| GET | `/api/admin/elo/ledger.csv?import=&when=before` | 分数表；格式和 `graphics/` 的 `ELO_赛后.csv` 一样，可以当它的 `赛前ELO.csv` |
| GET | `/api/admin/elo/players?q=&unbound=1` | 选手分数；搜索时也列出没打过比赛的网站账号 |
| PATCH | `/api/admin/elo/players/:overstatId` | `{userId}` 绑定网站账号，空字符串是解绑 |
| GET / POST | `/api/admin/elo/adjustments` | 手动改分：`{userId 或 overstatId, delta, reason}` |
| DELETE | `/api/admin/elo/adjustments/:id` | 撤销一次改分 |
| GET | `/api/admin/elo/claims` | elo.manage | 选手自己填的、等确认的 Overstat 账号 |
| PATCH | `/api/admin/elo/claims/:id` | elo.manage | `{approve, note?}`：通过就绑定并重算 ELO，驳回时 `note` 会发给选手 |
| GET | `/api/me/overstat` | 登录 | 我的 Overstat 账号 `{items[{id,overstatId,name,status,note,events,games,lastEvent}],limit}`，`status` 是 bound / pending / rejected |
| POST | `/api/me/overstat` | 登录 | `{link}`：主页网址或编号；绑定的和待确认的加起来最多 3 个 |
| DELETE | `/api/me/overstat/:id` | 登录 | 撤回待确认的、删掉没通过的；已经绑定的不能自己解除 |

导入的 body：`{tournamentId, final, files: [{name, text}], assumeFull, teams: {Overstat 队名: 战队 ID 或 "-"}, players: {Overstat 编号: 账号 ID 或 ""}}`。网站上没有的比赛不传 `tournamentId`，改传 `{title, playedAt, eloWeight, importId?}`，只算 ELO。

- **文件**：Overall 旁边的 Export CSV 选 Team、Player 各一份，每一局旁边的 Export CSV 选 Player 一局一份，所有列都勾上。文件靠表头认，每一局按 `files` 里的先后算第几局。没有每一局的 CSV 时积分榜不更新；有人没打满时必须有，拿不到才传 `assumeFull`。
- **`final`**：`false` 是边打边导，只更新积分榜；`true` 结算 ELO、定冠军、赛事变成已结束。
- **算法**：Evo Evaluator v6.0，整场结算一次，和赛果图（`graphics/`）同一套，代码在 `internal/scoring/evaluator.go`，测试拿 Python 参考实现逐人比对。
- **重算**：选手分数永远是把全部导入和手动改分按时间从头算一遍的结果（`internal/service/elo_replay.go`），所以补导、重导、撤销前面的比赛都不会弄丢后面的。`users.elo_*`、`elo_histories` 不要手改。
- **认人**：按 Overstat 的选手编号记，第一次按名字对账号（EA ID 优先），管理员确认后记住。没注册的人分数先存着，以后绑定就归到账号上。

---

## v32–v34 新增（落点三态 / 归档 / 勋章复核 / 跳点板拔除）

> 波 P32–P33 无新增路由面，是**语义与生命周期**变更 + 旧链拔除；勋章/复核接口
> 在早期已挂线，这里补记在役状态。

| 方法 | 路径 | 权限 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/players/:id/laurels` | 公开 | `items` 为六局常规赛桂冠，`matchPoint` 为公开赛点制比赛的「逐日金翼」记录。两组分别按夺冠时间倒序，均含 `tournamentId`、`tournamentTitle`、`teamName`、`awardedAt`。设有密码的赛点制比赛只计入 `matchPointHidden` 场数，缺省为 0 |
| GET | `/api/players/:id/metal-medal` | 公开 | 选手金属杯 |
| GET | `/api/players/:id/community-medals` | 公开 | 选手社区勋章展柜 |
| GET | `/api/admin/metal-medals` | staff | 金属杯总表 |
| PATCH | `/api/admin/metal-medals/:id` | staff | 手动调整金属杯 |
| GET | `/api/admin/community-medals/:kind` | staff | 社区勋章列表 |
| PATCH | `/api/admin/community-medals/:kind/:id` | staff | 调整社区勋章 |
| GET | `/api/admin/post-review/:id?medal=` | staff | 赛后复核详情（结算前草稿，结算后冻结出场名单与发放结果）。`medal` 为 `green`（绿玩，默认）或 `metal`（金属杯），两种各结算一次 |
| PATCH | `/api/admin/post-review/:id` | staff | 标记或撤销本场违规，两种勋章共用。已结算的勋章不受影响 |
| POST | `/api/admin/post-review/:id/settle` | staff | 结算并一次发放 `medal` 指定的勋章，返回新增人数 |

「逐日金翼」按已结束的赛点制赛事计算，不限赛事类别和预设局数。选手须在定冠局或此前代表冠军队出场。手动录分使用逐局选手记录，Overstat 最终导入使用当前绑定账号的出场记录。只有汇总表时，选手出场次数须超过定冠后的局数，才能确认其参与夺冠。赛果撤回或账号改绑后，展柜按最新记录重新计算。

变更清单：

- **落点 random 语义（波 P32）**：网站抽签 → 游戏内随机；tickLanding 跳过 ship、
  notifyLandingDrawn 与轮次推进只在 draft 生效；前端横幅「网站不抽签、不分点」。
- **归档缓冲（波 P32）**：`finished` 赛事 `updatedAt` 距今 > 24h 从列表沉底，
  编辑自动续期；纯前端过滤（`ARCHIVE_BUFFER_MS`），无新接口——`TournamentView`
  补 `updatedAt` 字段。
- **赛事战队管理（波 P33）**：`/admin/tournament-teams` 独立页并入
  `/admin/tournaments` 双 tab（报名审核/参赛名单）；纯前端路由重组，复用
  `/api/admin/tournaments` + `/api/admin/registrations`。
- **旧跳点板拔除（波 P33）**：`GET/POST /api/tournaments/:id/drop-board*`、
  `POST /api/admin/tournaments/:id/drop-board/reset`、`AuthorizeDropPick`、
  `service/drop.go`、`httpapi/drop_handlers.go` 整链删除；前端 `DropMap.tsx` +
  `features/drop/` 删除；`/tournaments/:id/drop` 前端重定向 `#landing`。
  **表与列保留**：`drop_picks`、`tournaments.drop_map / drop_mode`——历史选点
  数据零迁移可回查。
- **post-review 豁免归档（波 P33 补）**：列表过滤 `showFinished = finished ||
  post-review` 视图——未结算复核对象全是 finished，不豁免会被归档藏掉。

## v35.19–v35.20 新增（预审 / 杯赛管线）

### 预审（波 P117 · v35.19.0–v35.19.9）

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/admin/preaudit` | staff | 队列（四档过滤 + 分页） |
| GET | `/api/admin/preaudit/summary` | staff | 队列摘要 |
| GET | `/api/admin/preaudit/stats` | staff | 分档统计 |
| GET | `/api/admin/preaudit/:userId` | staff | 单人详情（高亮框 / 判决 / 重算历史） |
| GET / PUT | `/api/admin/preaudit/settings` | staff | 35 键配置（`model.Setting` KV，`preaudit.*`） |
| POST | `/api/admin/preaudit/run` | staff | 跑批；`force` + 无过滤 + 无 limit → 异步返 `{job}` |
| GET | `/api/admin/preaudit/run/:jobId` | staff | job 进度轮询 |
| POST | `/api/admin/preaudit/:userId/recompute` | staff | 单人重算 |
| POST | `/api/admin/preaudit/:userId/verdict` | staff | 人工判决（approved / rejected） |
| GET / POST | `/api/admin/preaudit/keys` | staff | 训练拉取令牌 |
| POST | `/api/admin/preaudit/keys/:id/revoke` | staff | 吊销令牌 |
| GET | `/api/v1/preaudit/training/export` | token | 训练导出（keys 表鉴权） |

### 杯赛管线（波 P119–P123 · v35.20.0）

| 方法 | 路径 | 鉴权 | 请求体 / 查询 | 说明 |
| --- | --- | --- | --- | --- |
| GET | `/api/cup/me` | 登录 | — | 杯页玩家汇总：我的队（含成员名单）/ 采集单 / 名单单 / 系列赛事 |
| POST | `/api/cup/entries/register` | 登录 | `{teamId}` | 站内报名（波 P124）：把自己已有的队报进杯赛；名单队占坑时 400，同队幂等 |
| GET | `/api/admin/cup-entries` | staff | `?status&page&size` | 名单单台账 |
| POST | `/api/admin/cup-entries/import` | staff | multipart `file` | 甲方 CSV 导入 |
| GET | `/api/admin/cup-entries/template.csv` | staff | — | 模板下载 |
| POST | `/api/admin/cup-entries/provision` | staff | `{ids, prefix, password?}` | 开通：建账号 + 建队 + 分配 |
| GET | `/api/admin/cup-entries/export.csv` | staff | `?eventKey` | 凭据清单导出 |
| PATCH | `/api/admin/cup-entries/:id` | staff | `{status, adminNote, ...}` | 状态 / 备注维护（带通知） |
| DELETE | `/api/admin/cup-entries/:id` | staff | — | 删除 |
| GET | `/api/admin/cup-standings` | staff | `?eventKey` | 系列总积分榜（跨场累计） |
| POST | `/api/admin/cup-entries/advance` | staff | `{ids, stage}` | 晋级阶段，空串清除 |
| GET | `/api/admin/cup-assignments` | staff | `?eventKey` | 分场面板：池子 × 场次列 |
| POST | `/api/admin/cup-entries/assign` | staff | `{tournamentId, ids}` | 分场（= confirmed 报名，容量校验） |
| POST | `/api/admin/cup-entries/unassign` | staff | `{tournamentId, ids}` | 撤场 |
| POST | `/api/admin/cup-entries/qualifiers` | staff | `?eventKey` | 生成 80 队名单：每场前 4 + 总榜前 16 补位 |
