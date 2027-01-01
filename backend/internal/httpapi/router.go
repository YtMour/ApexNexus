package httpapi

import (
	"net/http"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/YtMour/ApexNexus/backend/internal/config"
	"github.com/YtMour/ApexNexus/backend/internal/service"
	"github.com/YtMour/ApexNexus/backend/internal/updateclient"
	"github.com/YtMour/ApexNexus/backend/internal/upload"
)

// NewRouter 装配全部 HTTP 路由。
//
// 中间件顺序是安全语义的一部分，不要随手调换：
//  1. requestID        先发 ID，后面所有日志/错误都能带上它；
//  2. accessLog        包住整条链，才能记到最终状态码与耗时；
//  3. gin.Recovery     panic 后转 500，日志里仍有请求 ID；
//  4. hideServer       抹掉 Server / X-Powered-By；
//  5. securityHeaders  安全基线头（HSTS 只在 https 上下发）；
//  6. cors             严格放行配置内的 origin，预检直接 204，不进后续逻辑；
//  7. bodyLimit        JSON 1MB 上限，超限 413；
//  8. rateLimit        内存令牌桶，按 IP + 路由组记账，超限 429 + Retry-After。
//
// uploadStore 为 nil 时上传接口回 503（路由仍存在，避免前端 404 误判为「接口没上线」）。
func NewRouter(svc *service.Service, cfg config.Config, uploadStore *upload.Store) *gin.Engine {
	gin.SetMode(gin.ReleaseMode)
	router := gin.New()
	// 波 K：gin 自带的 c.ClientIP()（分析埋点在用）与自定义 resolver 对齐同一份
	// 可信网段——CF 边缘进列表后，gin 的 XFF 剥跳也才会跳过边缘取真实客户端。
	router.SetTrustedProxies(cfg.TrustedProxies)

	resolver := newIPResolver(cfg.TrustedProxies)
	limiter := newRateLimiter(resolver, cfg.RateLimitEnabled)
	// LiveAPI 专属路径带一次签发的凭据。单独注册，避免常规日志和恢复中间件记录握手地址。
	live := newLiveHandler(svc, cfg, limiter)
	router.GET("/liveapi/*credential", live.upgrade)

	router.Use(
		requestID(),
		accessLog(resolver),
		gin.Recovery(),
		hideServer(),
		securityHeaders(),
		cors(cfg.CORSOrigins),
		bodyLimit(maxJSONBody),
		limiter.middleware(),
	)

	auth := &authHandler{svc: svc, ip: resolver}
	teams := &teamHandler{svc: svc}
	lft := &lftHandler{svc: svc}
	tournaments := &tournamentHandler{svc: svc}
	calendar := &calendarHandler{svc: svc}
	news := &newsHandler{svc: svc}
	announcements := &announcementHandler{svc: svc}
	points := &pointsHandler{svc: svc}
	siteStats := &siteStatsHandler{svc: svc}
	adminMgr := &adminHandler{svc: svc}
	applications := &applicationHandler{svc: svc}
	notices := &notificationHandler{svc: svc}
	hall := &hallHandler{svc: svc}
	analytics := &analyticsHandler{svc: svc}
	spectators := &spectatorHandler{svc: svc}
	landing := &landingHandler{svc: svc}
	players := &playerHandler{svc: svc}
	organizers := &organizerHandler{svc: svc}
	teamInvites := &tournamentTeamInviteHandler{svc: svc}
	adminExtra := &adminExtraHandler{svc: svc}
	adminTeam := &adminTeamHandler{svc: svc}
	adminVerify := &adminVerifyHandler{svc: svc}
	preaudit := &preauditHandler{svc: svc}
	transfers := &transferHandler{svc: svc}
	cupEntries := &cupEntryHandler{svc: svc}
	elo := &eloHandler{svc: svc}
	merc := &mercenaryHandler{svc: svc}
	adminBulk := &adminBulkHandler{svc: svc}
	appeals := &appealHandler{svc: svc}
	penaltyView := &penaltyViewHandler{svc: svc}
	permissions := &permissionHandler{svc: svc}
	roles := &roleHandler{svc: svc}
	siteSettings := &settingsHandler{svc: svc}
	backups := &backupHandler{svc: svc}
	penalties := &penaltyHandler{svc: svc}
	uploads := &uploadHandler{svc: svc, store: uploadStore}
	// 版本更新三接口（契约 §7）：socket 路径与 HMAC secret 从 cfg 来，
	// client 无状态可并发，构造一次挂进 handler 复用。
	update := &updateHandler{
		svc:        svc,
		socketPath: cfg.UpdaterSocket,
		client:     updateclient.New(cfg.UpdaterSocket, cfg.UpdateHMACSecret),
	}
	deployTokens := &deployTokenHandler{svc: svc}

	router.GET("/api/health", func(c *gin.Context) {
		// version / git_sha 是给 Updater 的更新复核用的（契约 §1.4 / §6.3 第 9 步）：
		// Updater recreate 完 api 容器后 GET 这里，version 与 manifest 不符即判
		// version_mismatch 走回滚。值来自 cfg（ldflags 注入 > env，见 main.go）。
		c.JSON(http.StatusOK, gin.H{
			"data": gin.H{
				"status":  "ok",
				"time":    time.Now().UTC(),
				"version": cfg.Version,
				"git_sha": cfg.GitSHA,
			},
		})
	})

	api := router.Group("/api")
	_ = api // 波 P110 训练拉取路由在下方 admin 组之后单独注册（走密钥不走 JWT）
	registerEPRoutes(api, svc)
	registerShopRoutes(api, svc)

	// 公开：赛事与积分榜（列表类带 ETag，见 respondPublicJSON）
	api.GET("/tournaments", tournaments.list)
	api.GET("/tournaments/:id", authOptional(svc), tournaments.detail)
	api.GET("/tournaments/:id/registrations", tournaments.registrations)
	// 波 P138 社区专属赛事密码：验密码换 30 天解锁 token；读端点带 X-Unlock-Token。
	api.POST("/tournaments/:id/unlock", tournaments.unlockTournament)
	// 波 P137 队伍签到：签到墙公开读；写要登录（队员签自己队 / 管理员签任何队）；清空是管理员。
	api.GET("/tournaments/:id/checkin", authOptional(svc), tournaments.tournamentCheckin)
	api.POST("/tournaments/:id/checkin", authRequired(svc), tournaments.teamCheckin)
	api.DELETE("/tournaments/:id/checkin", authRequired(svc), tournaments.clearTeamCheckins)
	api.GET("/tournaments/:id/standings", tournaments.standings)
	api.GET("/tournaments/:id/matches", tournaments.matches)
	// 波 P89：公开单局传奇（赛程卡展开面板用）；handler 与 admin 录分面板共用，路径参数 matchId。
	api.GET("/tournaments/:id/matches/:matchId/legends", tournaments.matchLegends)
	api.GET("/tournaments/:id/schedule.ics", tournaments.scheduleICS)
	api.GET("/tournaments/:id/stream", tournaments.stream)
	api.GET("/calendar", authOptional(svc), calendar.list)
	api.GET("/calendar.ics", authOptional(svc), calendar.ics)
	api.GET("/lft", lft.list)
	api.GET("/invite-codes/:code", teams.lookup)
	// 回灌(2026-12-17)：组别汇总(公开只读,列表页组别筛选用)。
	api.GET("/tournaments/divisions", tournaments.divisions)
	// 选手卡片：公开只读（只暴露公开资料，邮箱/Steam/密码一律不出网）。
	// 站点设置公开投影：EVO 域名与锁定开关，前端首开据此决定皮肤
	api.GET("/public/settings", siteSettings.public)
	// 租借名单公开只读：战队页与赛事详情都要显示「本场雇佣兵」
	api.GET("/tournaments/:id/mercenaries", tournaments.mercenaries)
	api.GET("/tournaments/:id/elo-standings", tournaments.eloStandings)
	api.GET("/players/:id", players.profile)
	api.GET("/pro-cards/:image", proCardImage)
	api.GET("/players/:id/laurels", players.laurels)
	api.GET("/players/:id/metal-medal", players.metalMedal)
	api.GET("/players/:id/community-medals", players.communityMedals)
	api.GET("/players/:id/elo-history", players.eloHistory)

	// 转会：大厅公开只读，池子与报价需要登录
	api.GET("/transfers", transfers.hall)
	api.GET("/transfers/pool", authRequired(svc), transfers.pool)
	api.GET("/mercenary-market", merc.market)
	api.POST("/transfers/offers", authRequired(svc), transfers.createOffer)
	api.POST("/transfers/offers/:id/accept", authRequired(svc), transfers.accept)
	api.POST("/transfers/offers/:id/decline", authRequired(svc), transfers.decline)

	// 公开：资讯（只返回 published）
	api.GET("/news", news.list)
	api.GET("/news/:slug", news.detail)
	// 公告弹窗候选挂 /me 组（人群定向要按登录者审核状态过滤）：见上方 me.GET。

	// 公开：积分中心（跨赛事聚合，空组别返回空数组）
	api.GET("/points/teams", points.teams)
	// 回灌(2026-12-17)：积分中心总览与总榜(前端 PointsOverview/StandingsBoard 在用)。
	api.GET("/points/overview", points.overview)
	api.GET("/points/standings", points.standings)
	api.GET("/points/players", points.players)

	// 公开：首页「赛事统计」三个数字（战队、选手、已举办的比赛）
	api.GET("/site-stats", siteStats.get)

	// 社区大厅：列表/详情公开，写操作需登录
	api.GET("/hall", authOptional(svc), hall.list)
	api.GET("/hall/:id", authOptional(svc), hall.detail)
	api.POST("/hall", authRequired(svc), hall.create)
	api.POST("/hall/:id/like", authRequired(svc), hall.like)
	api.POST("/hall/:id/comments", authRequired(svc), hall.comment)
	api.DELETE("/hall/:id", authRequired(svc), hall.remove)

	// 社区办赛申请：提交需登录，个人列表在 /me 下，审核在 /admin 下
	api.POST("/tournament-applications", authRequired(svc), applications.create)

	// 反馈中心（波 P130.2 归档）：用户提交 / 详情 / 回复 / 未读水位 / 后台队列
	// 的路由与 handler 整体移到 archive/feedback-center/，表和数据保留。
	api.POST("/analytics/track", authOptional(svc), analytics.track)

	// 跳点板：查看公开，选点需队长登录，重置属管理员写操作（挂在下方 /admin 组）
	api.GET("/tournaments/:id/landing", authOptional(svc), landing.show)
	api.POST("/tournaments/:id/landing/pick", authRequired(svc), landing.pick)
	api.POST("/tournaments/:id/landing/return", authRequired(svc), landing.comeBack)
	api.POST("/tournaments/:id/landing/reset", authRequired(svc), landing.reset)

	// 图片上传：写接口需登录，读走下面的静态目录（生产由 nginx 直接反代 /uploads/）
	api.POST("/uploads", authRequired(svc), uploads.create)
	if uploadStore != nil {
		// 本地开发时由 API 直接托管；容器里 nginx 会先命中它自己的 /uploads/。
		router.Static("/uploads", uploadStore.UploadDir())
	}

	// 认证：验证码先行，注册接口一次一码
	api.GET("/auth/captcha", auth.captcha)
	api.POST("/auth/register", auth.register)
	api.POST("/auth/login", auth.login)
	api.GET("/auth/me", authRequired(svc), auth.me)

	// 当前用户
	me := api.Group("/me", authRequired(svc))
	me.GET("/announcements/active", announcements.active)
	me.PATCH("", auth.updateProfile)
	me.PATCH("/password", auth.changePassword)
	me.GET("/teams", teams.mine)
	me.GET("/captain-qq-groups", tournaments.captainQQGroups)
	me.GET("/registrations", tournaments.myRegistrations) // 波 P29：参与的赛事（我的报名 + 赛事快照）
	me.GET("/favorites", tournaments.myFavorites)         // 波 P40：我的收藏
	me.POST("/registrations/:id/resubmit", tournaments.resubmitRegistration)
	me.GET("/lft", lft.me)
	me.PUT("/lft", lft.upsert)
	me.DELETE("/lft", lft.close)
	me.GET("/invites", lft.invites)
	me.POST("/verify", adminVerify.submit)
	me.GET("/overstat", elo.myOverstat)
	me.GET("/transfers", transfers.mine)
	me.GET("/mercenary-loans", merc.mine)
	me.GET("/mercenary-contracts", merc.myContracts)
	me.GET("/appeals", appeals.mine)
	me.GET("/permissions", permissions.me)
	me.GET("/penalties", penaltyView.mine)
	me.GET("/tournament-applications", applications.mine) // 社区办赛申请（大版本功能）；入队申请 2026-12-15 已删

	// 战队
	api.GET("/teams", teams.list)
	api.POST("/teams", authRequired(svc), teams.create)
	api.GET("/teams/:id", authOptional(svc), teams.detail)
	api.GET("/teams/:id/record", teams.record)
	// /teams/join（凭邀请码入队）2026-12-15 关掉：入队只走队长发的邀请（转会邀请、战队页邀请）。
	api.PATCH("/teams/:id/members/:userId", authRequired(svc), teams.updateMemberRole)
	api.DELETE("/teams/:id/members/:userId", authRequired(svc), teams.removeMember)
	// 队长改战队资料 / 直接邀请某人入队（组队闭环）
	api.PATCH("/teams/:id", authRequired(svc), teams.update)
	// 入队申请（/teams/:id/applications、/me/team-applications、后台申请列表）2026-12-15 整套删掉：
	// 入队只走队长发的邀请。旧申请记录留在 team_applications 表里，删战队 / 删用户时照样清理。
	api.GET("/teams/:id/mercenary-loans", authRequired(svc), merc.teamLoans)
	// 雇佣兵关系（2026-12-15）：队长邀请、选手同意；一人最多 3 支队；双方都能解除。
	api.GET("/teams/:id/mercenaries", authOptional(svc), merc.teamContracts)
	api.GET("/teams/:id/mercenary-candidates", authRequired(svc), merc.candidates)
	api.POST("/teams/:id/mercenaries", authRequired(svc), merc.invite)
	api.POST("/mercenary-contracts/:id/accept", authRequired(svc), merc.accept)
	api.POST("/mercenary-contracts/:id/decline", authRequired(svc), merc.decline)
	api.POST("/mercenary-contracts/:id/end", authRequired(svc), merc.end)
	api.POST("/teams/:id/leave", authRequired(svc), teams.leave)
	api.POST("/penalties/:id/appeals", authRequired(svc), appeals.create)
	api.POST("/teams/:id/dissolve", authRequired(svc), teams.dissolve)
	api.POST("/teams/:id/invites", authRequired(svc), teams.invite)

	// 求组队邀请
	api.POST("/lft/invites", authRequired(svc), lft.invite)
	api.POST("/invites/:id/accept", authRequired(svc), lft.accept)
	api.POST("/invites/:id/decline", authRequired(svc), lft.decline)
	// 波 P10：战队级赛事邀请（队长回应）。
	api.GET("/me/tournament-invites", authRequired(svc), teamInvites.list)
	api.POST("/me/tournament-invites/:id/accept", authRequired(svc), teamInvites.accept)
	api.POST("/me/tournament-invites/:id/decline", authRequired(svc), teamInvites.decline)

	// 报名 / 房间码（签到 2026-12-15 取消，/tournaments/:id/checkin 一起删了）
	api.POST("/tournaments/:id/register", authRequired(svc), tournaments.register)
	api.PUT("/tournaments/:id/favorite", authRequired(svc), tournaments.setFavorite) // 波 P39
	api.POST("/tournaments/:id/withdraw", authRequired(svc), tournaments.withdraw)
	api.GET("/tournaments/:id/room-code", authRequired(svc), tournaments.roomCode)

	// 观战：与报名参赛分流；申请自动通过，房间码仅对已通过者下发
	api.POST("/tournaments/:id/spectate", authRequired(svc), spectators.apply)
	api.GET("/tournaments/:id/spectate", authRequired(svc), spectators.status)
	api.DELETE("/tournaments/:id/spectate", authRequired(svc), spectators.withdraw)

	// 杯赛系列（波 P119）：杯页玩家视角汇总——我的队 / 采集单 / 报名 / 系列赛事。
	api.GET("/cup/me", authRequired(svc), cupEntries.me)
	// 波 P126：队长收集页 /cup-checkin 与其审核页——无鉴权,路径即门禁。
	api.POST("/cup/checkin", cupEntries.checkinCreate)
	// 收集页的匿名图片上传——kind 白名单在 store.Save 里,复用同一个 handler。
	api.POST("/cup/checkin/upload", uploads.create)
	api.GET("/cup/checkin/submissions", cupEntries.checkinList)
	api.GET("/cup/checkin/export.csv", cupEntries.checkinExportCSV)
	api.GET("/cup/checkin/lookup", cupEntries.checkinLookup)
	api.POST("/cup/entries/register", authRequired(svc), cupEntries.register)

	// 通知中心（需登录）
	notifications := api.Group("/notifications", authRequired(svc))
	notifications.GET("", notices.list)
	// 波 P36：当前用户 SSE 通道（通知实时推送），60s 轮询降级为兜底。
	api.GET("/me/stream", authRequired(svc), notices.stream)
	notifications.POST("/read-all", notices.markAllRead)
	notifications.POST("/:id/read", notices.markRead)

	// 组织者工作台（主播 / 爱好者）：只能碰自己名下的赛事，
	// 具体归属由 service.AuthorizeTournamentManage 按 created_by 判定。
	org := api.Group("/organizer", authRequired(svc))
	org.GET("/tournaments", organizers.list)
	org.POST("/tournaments", organizers.create)
	org.PATCH("/tournaments/:id", organizers.update)
	// 波 P7：队长 / 组织者的队伍与报名通道，归属闸在 service 层按 CreatedBy +
	// captain.tournaments.manage 判，路由只要求登录（与 list / update 同口径）。
	org.GET("/registrations", organizers.registrations)
	org.GET("/registrations/history", organizers.registrationHistory) // 波 P129：同 admin 口径
	// 波 P63：组织者端触达历史——收藏三档通知统计 + 最近 50 条明细。
	org.GET("/tournaments/:id/reach", organizers.reach)
	org.POST("/tournaments/:id/registrations", organizers.registerTeam)
	org.POST("/registrations/bulk-delete", organizers.bulkDelete)
	org.POST("/registrations/actions", organizers.registrationBulkAction)
	org.POST("/registrations/:id/actions", organizers.registrationAction)
	// 波 P10：主办在「我的赛事」里邀请战队，对方队长回应。
	org.GET("/tournaments/:id/invites", teamInvites.listOrg)
	org.POST("/tournaments/:id/invites", teamInvites.create)
	// 队长通道（波 P11）：创建者对自建娱乐 / 竞技场赛事记分 + 手动收尾。
	captains := &captainHandler{svc: svc}
	org.POST("/tournaments/:id/matches", captains.createMatch)
	org.POST("/matches/:id/results", captains.submitResults)
	org.POST("/tournaments/:id/finish", captains.finish)

	// 管理员：所有 /api/admin/* 一律 authRequired + adminOnly，两者缺一不可
	admin := api.Group("/admin", authRequired(svc), adminOnly(svc))
	live.register(admin)
	admin.POST("/tournaments", tournaments.create)
	admin.PATCH("/tournaments/:id", tournaments.update)
	admin.DELETE("/tournaments/:id", tournaments.remove)
	admin.POST("/tournaments/:id/clone", tournaments.clone)
	// 杯赛名单管线（波 P119）：导入 / 模板 / 开通 / 导出分发 / 维护。
	admin.GET("/cup-entries", cupEntries.list)
	admin.POST("/cup-entries/import", cupEntries.importCSV)
	admin.GET("/cup-entries/template.csv", cupEntries.template)
	admin.POST("/cup-entries/provision", cupEntries.provision)
	admin.GET("/cup-standings", cupEntries.standings)
	admin.POST("/cup-entries/advance", cupEntries.advance)
	admin.GET("/cup-assignments", cupEntries.assignments)
	admin.POST("/cup-entries/assign", cupEntries.assign)
	admin.POST("/cup-entries/unassign", cupEntries.unassign)
	admin.POST("/cup-entries/qualifiers", cupEntries.qualifiers)
	// 波 P145.7：海选分房抽签（按报名顺序随机落房）+ 阶段轨道解锁闸。
	admin.POST("/cup-entries/draw", cupEntries.draw)
	admin.GET("/cup-stages", cupEntries.cupStages)
	admin.POST("/cup-stages/unlock", cupEntries.cupStageUnlock)
	// 波 P146：按轨生成阶段赛事 + 多届通用（有哪几届 / 切当前届）。
	admin.POST("/cup-stages/generate", cupEntries.cupStageGenerate)
	admin.GET("/cup-series", cupEntries.cupSeries)
	admin.POST("/cup-event", cupEntries.cupEvent)
	admin.GET("/cup-entries/export.csv", cupEntries.exportCSV)
	admin.PATCH("/cup-entries/:id", cupEntries.update)
	admin.DELETE("/cup-entries/:id", cupEntries.remove)
	admin.GET("/stream-stats", notices.streamStats)      // 波 P38：SSE 在线面板
	admin.GET("/cache-stats", notices.cacheStats)        // 波 P39：缓存面板
	admin.GET("/slow-queries", notices.slowQueries)      // 波 P47：慢查询面板
	admin.GET("/favorites-top", tournaments.favoriteTop) // 波 P40：收藏榜
	admin.GET("/tournaments/:id/team-stats", tournaments.teamStats)
	admin.GET("/tournaments/:id/favorites", tournaments.favorites) // 波 P46：收藏明细
	admin.POST("/tournaments/:id/matches", tournaments.createMatch)
	admin.POST("/matches/:id/results", tournaments.submitResults)
	admin.GET("/matches/:id/legends", tournaments.matchLegends)
	admin.DELETE("/matches/:id", tournaments.deleteMatch)
	// 成绩 CSV 导入导出与单队判负置零（:id 与既有 /matches/:id/results 的通配符同名，避免 gin 注册期 panic）
	admin.GET("/tournaments/:id/matches/:matchId/results.csv", tournaments.exportMatchResultsCSV)
	admin.POST("/tournaments/:id/matches/:matchId/results/import", tournaments.importMatchResults)
	admin.POST("/matches/:id/results/:teamId/zero", tournaments.zeroTeamResult)

	// ELO：导入 Overstat 的 CSV（赛果、积分榜、ELO 都从这里来）、绑定账号、手动改分
	admin.GET("/elo/settings", elo.settings)
	admin.PUT("/elo/settings", elo.saveSettings)
	admin.POST("/elo/rebuild", elo.rebuild)
	admin.GET("/elo/imports", elo.imports)
	admin.POST("/elo/imports/preview", elo.preview)
	admin.POST("/elo/imports", elo.confirm)
	admin.GET("/elo/imports/:id", elo.detail)
	admin.DELETE("/elo/imports/:id", elo.undo)
	// 波 P139：删队重排——预览 / 确认 / 版本 / 回滚。
	admin.GET("/elo/reflow/versions", elo.reflowVersions)
	admin.POST("/elo/reflow/preview", elo.reflowPreview)
	admin.POST("/elo/reflow/apply", elo.reflowApply)
	admin.POST("/elo/reflow/rollback", elo.reflowRollback)
	admin.GET("/elo/ledger.csv", elo.ledger)
	admin.GET("/elo/players", elo.players)
	admin.PATCH("/elo/players/:id", elo.bind)
	admin.GET("/elo/adjustments", elo.adjustments)
	admin.POST("/elo/adjustments", elo.adjust)
	admin.DELETE("/elo/adjustments/:id", elo.undoAdjust)
	admin.GET("/elo/claims", elo.claims)
	admin.PATCH("/elo/claims/:id", elo.reviewClaim)
	admin.POST("/elo/accounts", elo.adminSetOverstat)
	admin.GET("/elo/accounts/:id", elo.adminAccounts)
	admin.PATCH("/elo/accounts/:id", elo.replaceAccount)

	// 管理员：后台联动
	admin.GET("/tournaments", adminMgr.tournaments)
	admin.GET("/tournaments/:id/spectators", spectators.adminList)
	admin.GET("/stats", adminMgr.stats)
	admin.GET("/player-stats", adminMgr.playerStats)
	admin.GET("/match-results", adminMgr.matchResults)
	admin.PUT("/match-results/:id", adminMgr.updateMatchResult)
	admin.GET("/team-stats", adminMgr.teamStats)
	admin.GET("/legend-stats", adminMgr.legendStats)
	admin.GET("/users", adminMgr.users)
	admin.PATCH("/users/:id", adminMgr.updateUser)
	admin.DELETE("/users/:id", adminMgr.deleteUser)
	// 管理员名单与停用/恢复（v33 · C9）
	admin.GET("/admins", adminMgr.admins)
	admin.GET("/admins/stats", adminMgr.adminsStats)
	admin.POST("/users/:id/suspend", adminMgr.suspendUser)
	admin.POST("/users/:id/resume", adminMgr.resumeUser)
	admin.GET("/teams", adminMgr.teams)
	admin.POST("/teams", adminTeam.create)
	admin.PATCH("/teams/:id", adminTeam.update)
	admin.DELETE("/teams/:id", adminTeam.remove)
	// 战队停用 / 恢复（修补轮 II）：停用冻结对外动作（邀请、转会、报名等），
	// 后台管理不受限；服务层 AdminTeamSetStatus 幂等可重入。
	admin.POST("/teams/verify", adminTeam.verify) // 波 P148：批量战队认证（原来前端 for 循环逐条 PATCH）
	admin.POST("/teams/:id/suspend", adminTeam.suspendTeam)
	admin.POST("/teams/:id/resume", adminTeam.resumeTeam)
	admin.GET("/player-verifications", adminVerify.list)
	admin.GET("/laurels", players.laurelReview)
	admin.GET("/metal-medals", players.metalMedals)
	admin.PATCH("/metal-medals/:id", players.adjustMetalMedal)
	admin.GET("/community-medals/:kind", players.communityMedalList)
	admin.PATCH("/community-medals/:kind/:id", players.adjustCommunityMedal)
	admin.GET("/post-review/:id", players.postReview)
	admin.PATCH("/post-review/:id", players.updatePostReview)
	admin.POST("/post-review/:id/settle", players.settlePostReview)
	admin.PATCH("/laurels/:id", players.adjustLaurel)
	admin.PATCH("/player-verifications/:id", adminVerify.review)
	// 波 P110：选手截图预审。队列 / 设置 / 跑批 / 密钥四组。
	// 队列走 adminOnly 门禁（跟 player-verifications 同一组中间件）；
	// 下面的 training/* 走密钥，所以单独开一组不挂 authRequired。
	admin.GET("/preaudit", preaudit.queue)
	admin.GET("/preaudit/summary", preaudit.summaries)
	admin.GET("/preaudit/stats", preaudit.stats)
	admin.GET("/preaudit/train/draw", preaudit.trainDraw)
	// 单人详情放 stats 后面：gin 的静态段优先于 :userId 参数段，
	// 顺序反了 /summary /stats 会被 :userId 吃掉。
	admin.GET("/preaudit/:userId", preaudit.detail)
	admin.GET("/preaudit/settings", preaudit.getSettings)
	admin.PUT("/preaudit/settings", preaudit.saveSettings)
	admin.POST("/preaudit/run", preaudit.run)
	admin.GET("/preaudit/run/:jobId", preaudit.runStatus)
	admin.POST("/preaudit/:userId/recompute", preaudit.recompute)
	admin.POST("/preaudit/:userId/verdict", preaudit.recordVerdict)
	admin.GET("/preaudit/keys", preaudit.listKeys)
	admin.POST("/preaudit/keys", preaudit.createKey)
	admin.POST("/preaudit/keys/:id/revoke", preaudit.revokeKey)
	admin.GET("/transfers", transfers.adminList)
	admin.GET("/mercenary-loans", merc.adminList)
	// 后台批量删除与代建账号
	admin.POST("/bulk-delete", adminBulk.bulkDelete)
	admin.POST("/bulk-revoke", adminBulk.bulkRevoke)
	admin.POST("/bulk-approve", adminBulk.bulkApprove)
	admin.PATCH("/users/:id/password", adminMgr.setPassword)
	admin.GET("/settings", siteSettings.admin)
	admin.PATCH("/settings", siteSettings.update)
	admin.GET("/settings/theme", siteSettings.theme)
	admin.PATCH("/settings/theme", siteSettings.updateTheme)

	// 回灌(2026-12-17)：站点设置别名组——合作方/主播只拿 theme.manage 时
	// 也要能改域名与主题：/api/admin 组仍是 staff 门禁,这里单独开一条
	// 「登录即可进、权限在 handler 里判」的别名。
	site := api.Group("", authRequired(svc))
	site.GET("/site/settings", siteSettings.siteRead)
	site.PATCH("/site/settings", siteSettings.update)

	// 角色定义只读：内置五级 + 运营自建（用户页的角色选项靠它）。
	// EVO 剥除：建/改/删与角色抽屉随「权限矩阵」页一起下线，只留列表读面。
	admin.GET("/roles", roles.list)
	admin.GET("/role-templates", roles.templates)
	// 回灌(2026-12-17)：93ca3e8 合并丢的四条——权限页角色抽屉靠 GET/:key 拿
	// RoleDetailView（404 案根），建/改/删是自建角色的写面。
	admin.POST("/roles", roles.create)
	admin.GET("/roles/:key", roles.detail)
	admin.PATCH("/roles/:key", roles.update)
	admin.DELETE("/roles/:key", roles.remove)

	admin.GET("/appeals", appeals.adminList)
	admin.PATCH("/appeals/:id", appeals.review)
	admin.GET("/audit/summary", adminBulk.auditSummary)
	admin.GET("/audit/export.csv", adminBulk.auditExportCSV)
	admin.GET("/backup/estimate", backups.estimate)
	admin.GET("/backup", backups.export)
	admin.POST("/restore", backups.restore)
	// 管理后台「版本更新」六件套（契约 §7）：都是宿主 Updater Unix socket 的
	// HTTP 代理——api 容器内没有 docker / GH 凭据，只有 Updater 有（契约 §0 红线）。
	// 波 P129.6 拆出 admin 组单独挂 deployGate：会话登录态或 `Bearer apnx_…`
	// 部署令牌二选一进门（令牌只开 update 这一个口子，管理三件套仍在 admin 组）。
	upd := api.Group("/admin/update", update.deployGate)
	upd.GET("/check", update.check)
	upd.POST("/apply", update.apply)
	upd.GET("/status", update.status)
	upd.GET("/history", update.history)      // 波 P48：更新记录
	upd.GET("/schedule", update.schedule)    // 波 P50：自动更新排程
	upd.PUT("/schedule", update.putSchedule) // 波 P50：保存排程

	// 部署令牌管理（波 P129.6）：创建 / 列表 / 吊销要会话登录态，令牌只管消费侧。
	admin.GET("/deploy-tokens", deployTokens.list)
	admin.POST("/deploy-tokens", deployTokens.create)
	admin.DELETE("/deploy-tokens/:id", deployTokens.revoke)
	admin.POST("/users", adminBulk.createUser)
	admin.GET("/registrations", adminMgr.registrations)
	admin.GET("/registrations/history", adminMgr.registrationHistory) // 波 P129：审核页「近 3 场」
	admin.POST("/tournaments/:id/registrations", adminMgr.adminRegisterTeam)
	// 波 P130.4：战队禁赛——开处罚、查历史、提前解除，选手信息的处罚记录。
	admin.POST("/teams/:id/bans", adminMgr.issueTeamBan)
	admin.GET("/teams/:id/bans", adminMgr.teamBans)
	admin.POST("/bans/:id/revoke", adminMgr.revokeTeamBan)
	admin.GET("/users/:id/bans", adminMgr.userTeamBans)
	// 波 P23：圈完名单按「公布名单」，名单 + 候补对外可见；撤回回到只露摘要。
	admin.POST("/tournaments/:id/roster-publish", adminMgr.rosterPublish)
	admin.GET("/tournaments/:id/team-roster", adminMgr.teamRoster)
	admin.PUT("/tournaments/:id/team-roster", adminMgr.saveTeamRoster)
	admin.POST("/tournaments/:id/team-roster/publish", adminMgr.publishTeamRoster)
	// 批量判罚 / 审计检索 / 今日待办：后台运营三件套
	admin.POST("/registrations/actions", adminExtra.registrationBulkAction)
	admin.GET("/audit/filtered", adminExtra.auditFiltered)
	admin.GET("/todos", adminExtra.todos)
	// 报名判罚/移出/恢复：一个端点带 action，避免为每个动作各开一条路由
	admin.POST("/registrations/:id/actions", adminMgr.registrationAction)
	admin.GET("/audit", notices.audit)
	// 回填转化（波 M）：老图转 webp + 补缩略图 + 改写库引用，幂等可重复跑。
	admin.POST("/uploads/convert", uploads.convert)

	// 判罚总账
	admin.GET("/penalties", penalties.list)
	admin.POST("/penalties/:id/revoke", penalties.revoke)

	// 管理员：资讯增删改（含草稿）
	admin.GET("/news", news.adminList)
	admin.POST("/news", news.create)
	admin.PATCH("/news/:id", news.update)
	admin.DELETE("/news/:id", news.remove)

	// 管理员：公告增删改 + 发布开关。
	admin.GET("/announcements", announcements.adminList)
	admin.POST("/announcements", announcements.create)
	admin.PATCH("/announcements/:id", announcements.update)
	admin.DELETE("/announcements/:id", announcements.remove)

	// 管理员：流量看板（反馈处理队列随波 P130.2 归档）
	admin.GET("/analytics", analytics.report)

	// 管理员：社区办赛申请审核（通过即自动建 draft 赛事）
	admin.GET("/tournament-applications", applications.adminList)
	admin.PATCH("/tournament-applications/:id", applications.adminReview)
	admin.DELETE("/tournament-applications/:id", applications.adminDelete)
	admin.POST("/tournament-applications/bulk-review", applications.adminBulkReview)
	admin.POST("/tournament-applications/bulk-delete", applications.adminBulkDelete)

	// EVO 剥除记录：权限矩阵管理面（GET/PATCH /admin/permissions）、
	// 按人覆盖（GET/PUT/DELETE /admin/users/:id/permissions）与角色写面
	// （PUT/DELETE /admin/roles/:key/permissions）随「权限矩阵」「管理员」
	// 两页一起下线。/api/me/permissions 读面与 GET /api/admin/roles 保留。
	//
	// EVO 增量合并（2026-12-23）：10 条 /api/admin/chat/* 聊天治理路由随 PR#11
	// 下线（完整备份 legacy/chat-backup/）；权限矩阵管理面保留 main 的三组路由。
	//
	// 波 P34 修复（2026-12-24）：上面两行是 789980f「合并主线」时写下的意图，
	// 但七条注册行随 EVO 树取胜被吃掉——权限矩阵页 GET /admin/permissions 404、
	// 用户页按人覆盖抽屉与角色写面全部断线（handler 方法一直活着，死的只是
	// 路由）。7899f6b → 1521302 回灌过一次，这里第二次补齐：
	admin.GET("/permissions", permissions.matrix)
	admin.PATCH("/permissions", permissions.update)
	admin.GET("/users/:id/permissions", permissions.userPermsDetail)
	admin.PUT("/users/:id/permissions", permissions.userPermsSet)
	admin.DELETE("/users/:id/permissions", permissions.userPermsReset)
	admin.PUT("/roles/:key/permissions", roles.setPermissions)
	admin.DELETE("/roles/:key/permissions", roles.resetPermissions)

	// 波 P110：预审训练数据拉取。挂 /api/v1 而不是 /api/admin ——
	// 鉴权走 X-Preaudit-Key 不走 JWT，所以不能落进 admin 组（那里 authRequired
	// 会先一步 401）。manifest 自描述，脚本先打它知道该打哪些路。
	pa := api.Group("/v1/preaudit")
	pa.GET("/training/export", preaudit.trainingExport)
	pa.GET("/training/manifest", preaudit.trainingManifest)

	return router
}
