package httpapi

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/YtMour/ApexNexus/backend/internal/events"
	"github.com/YtMour/ApexNexus/backend/internal/service"
)

type tournamentHandler struct {
	svc *service.Service
	// streamGuard 是 SSE 连接配额（进程内）。零值可用：router 里
	// &tournamentHandler{svc: svc} 不带它，方法内部惰性建 map。
	streamGuard streamGuard
}

func viewerOf(c *gin.Context) string {
	if user := currentUser(c); user != nil {
		return user.ID
	}
	return ""
}

func (h *tournamentHandler) list(c *gin.Context) {
	// limit/offset 可选：不传时等价于旧行为（第一页 50 条），旧前端无需改动。
	// kind / mode 同理：不传等价于不筛，非法值由 service 返回 400。
	//
	// 波 P103：多回一个 total——同 scope（status/kind/mode）的赛事总数，
	// 前端 Tournaments.tsx 据此接 Pagination 组件（offset=(page-1)*limit）。
	items, total, err := h.svc.ListTournamentsPage(
		c.Query("status"), c.Query("kind"), c.Query("mode"),
		queryInt(c, "limit", 0), queryInt(c, "offset", 0))
	if err != nil {
		respondError(c, err)
		return
	}
	respondPublicJSON(c, http.StatusOK, gin.H{"items": items, "total": total})
}

func (h *tournamentHandler) detail(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	viewer := ""
	if user := currentUser(c); user != nil {
		viewer = user.ID
	}
	tournament, regs, err := h.svc.TournamentDetailFor(id, viewer, c.GetHeader(service.UnlockHeader()))
	if err != nil {
		respondError(c, err)
		return
	}
	// locked 标记给前端门禁弹窗用：锁桩的 regs 恒为 nil（真详情至少是空数组）。
	respondOK(c, http.StatusOK, gin.H{"tournament": tournament, "registrations": regs, "locked": tournament.Locked && regs == nil})
}

// unlockTournament POST /api/tournaments/:id/unlock —— 社区专属赛事验密码发 token（波 P138）。
func (h *tournamentHandler) unlockTournament(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	var in struct {
		Password string `json:"password"`
	}
	if !bindJSON(c, &in) {
		return
	}
	token, view, regs, err := h.svc.UnlockTournament(id, in.Password)
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, gin.H{"token": token, "tournament": view, "registrations": regs})
}

// register 接收完整报名资料：{teamId, contactQq, lastRankScreenshotUrl, seasonBadges[], roster[]}。
func (h *tournamentHandler) register(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	var in service.RegistrationInput
	if !bindJSON(c, &in) {
		return
	}
	user := currentUser(c)
	reg, err := h.svc.RegisterForTournamentWithDetails(user, id, in)
	if err != nil {
		respondError(c, err)
		return
	}
	// 波 P148：杯赛报名池顺手补一条名单单——不补的话队长从杯页报进来的队
	// 进了抽签池、抽到了房，名单台账与导出清单里却没有它。
	// 判断在 service 里（series 非空 + 这条是池子），handler 只负责给两个 id。
	if reg != nil && reg.Team != nil {
		h.svc.CupEnsurePoolEntry(user, id, reg.Team.ID)
	}
	respondOK(c, http.StatusCreated, reg)
}

func (h *tournamentHandler) withdraw(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.WithdrawFromTournament(currentUser(c), id); err != nil {
		respondError(c, err)
		return
	}
	noContent(c)
}

func (h *tournamentHandler) captainQQGroups(c *gin.Context) {
	c.Header("Cache-Control", "private, no-store")
	groups, err := h.svc.CaptainQQGroups(currentUser(c))
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, gin.H{"groups": groups})
}

func (h *tournamentHandler) roomCode(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	code, err := h.svc.RoomCode(currentUser(c), id)
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, gin.H{"roomCode": code})
}

func (h *tournamentHandler) registrations(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	out, err := h.svc.PublicRegistrationsFor(id, viewerOf(c), c.GetHeader(service.UnlockHeader()))
	if err != nil {
		respondError(c, err)
		return
	}
	// 公开报名名单（波 P23）：名单未公布时 items 为空、只带摘要（队数 + 平均 ELO）；
	// 公布后 items 才是完整列表。摘要两种状态都带，前端圈定前后都要显示。
	// QQ / 段位截图 / 徽章 / 阵容一律是空值，可安全地做 ETag 复用。
	respondPublicJSON(c, http.StatusOK, gin.H{
		"items":     out.Items,
		"count":     out.Count,
		"avgElo":    out.AvgElo,
		"published": out.Published,
	})
}

// myRegistrations 处理 GET /api/me/registrations（波 P29）：
// 「参与的赛事」页——我的全部报名 + 赛事快照，分组在前端算。
func (h *tournamentHandler) myRegistrations(c *gin.Context) {
	user := currentUser(c)
	if user == nil {
		respondError(c, service.Unauthorized("请先登录"))
		return
	}
	items, err := h.svc.MyRegistrations(user.ID)
	if err != nil {
		respondError(c, err)
		return
	}
	respondPublicJSON(c, http.StatusOK, gin.H{"items": items})
}

// resubmitRegistration 重交的队长侧通道：POST /api/me/registrations/:id/resubmit。
//
// 「参与的赛事」页的「重新提交审核」按钮走这里：被退回 / 驳回的报名一键回队。
// 资料以服务端当前存的为准——所以按钮的对话框先引导「去改档案」再确认重交，
// 治的就是「改完档案点保存以为已经重交」那批反馈。授权 / 状态闸全在服务层。
func (h *tournamentHandler) resubmitRegistration(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	user := currentUser(c)
	if user == nil {
		respondError(c, service.Unauthorized("请先登录"))
		return
	}
	view, err := h.svc.ResubmitRegistration(user, id)
	if err != nil {
		respondError(c, err)
		return
	}
	respondPublicJSON(c, http.StatusOK, view)
}

// teamStats 是后台「赛事战队管理 / 审核」弹窗里的选手战绩（波 P16）：
// 逐局整队成绩 + 每位队员的出场 / 传奇 / Overstat 个人累计。
func (h *tournamentHandler) teamStats(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	view, err := h.svc.TournamentTeamStats(id, c.Query("teamId"))
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, view)
}

func (h *tournamentHandler) standings(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	standings, err := h.svc.TournamentStandingsFor(id, viewerOf(c), c.GetHeader(service.UnlockHeader()))
	if err != nil {
		respondError(c, err)
		return
	}
	if standings == nil {
		respondPublicJSON(c, http.StatusOK, nil)
		return
	}
	respondPublicJSON(c, http.StatusOK, standings)
}

// eloStandings 是「选手水平」榜：GET /api/tournaments/:id/elo-standings
//
// 公开只读，与 ALGS 积分榜同一口径：榜上的分数、队名与选手昵称在报名名单里
// 早已可见，不额外暴露 QQ / 段位截图。
//
// 不再按赛事模式回 400：ELO 归位后任何赛事都结算个人 Elo（见 service/elo.go），
// 这张榜恒可读；空列表只表示「还没录分 / 没有主力」，不是「模式不对」。
// label 一并返回，前端不必再维护一份「选手水平」的本地文案。
func (h *tournamentHandler) eloStandings(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	rows, err := h.svc.EloStandingsFor(id, viewerOf(c), c.GetHeader(service.UnlockHeader()))
	if err != nil {
		respondError(c, err)
		return
	}
	respondPublicJSON(c, http.StatusOK, gin.H{
		"label": "选手水平",
		"items": rows,
	})
}

func (h *tournamentHandler) matches(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	items, err := h.svc.ListMatchesFor(id, viewerOf(c), c.GetHeader(service.UnlockHeader()))
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, gin.H{"items": items})
}

// scheduleICS 导出单赛事赛程节点为 iCalendar（波 P79）：报名截止 + 开赛 +
// 有开赛时间的对局。赛程 tab 的「日历 .ics」按钮走这里。
func (h *tournamentHandler) scheduleICS(c *gin.Context) {
	body, err := h.svc.TournamentScheduleICS(c.Param("id"))
	if err != nil {
		respondError(c, err)
		return
	}
	c.Header("Content-Type", "text/calendar; charset=utf-8")
	c.Header("Content-Disposition", `attachment; filename="schedule.ics"`)
	c.String(http.StatusOK, body)
}

func (h *tournamentHandler) create(c *gin.Context) {
	var in service.CreateTournamentInput
	if !bindJSON(c, &in) {
		return
	}
	if in.CaptainQQGroup != "" || in.MetalExemptionEnabled || in.GreenExemptionEnabled {
		if err := h.svc.RequirePermissionForUser(currentUser(c), service.PermTournamentsCreate); err != nil {
			respondError(c, err)
			return
		}
	}
	tournament, err := h.svc.CreateTournament(currentUser(c).ID, in)
	if err != nil {
		respondError(c, err)
		return
	}
	h.svc.RecordAudit(currentUser(c), "tournament.create", "tournament", tournament.ID,
		"创建赛事："+tournament.Title+"（"+tournament.Status+"）")
	respondOK(c, http.StatusCreated, tournament)
}

func (h *tournamentHandler) update(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	var in service.TournamentPatch
	if !bindJSON(c, &in) {
		return
	}
	// Kind 决定「官方 / 社区」的展示与筛选口径，只在后台开放。
	// service.UpdateTournament 只拿得到 actorID、拿不到角色，所以这一层必须按角色挡；
	// 路由当前挂在 adminOnly（staff）下，这里是防路由被误挂或权限口径变化的兜底。
	if in.Kind != nil && !service.IsStaff(currentUser(c)) {
		respondError(c, service.Forbidden("只有管理员可以修改赛事来源（官方 / 社区）"))
		return
	}
	if in.CaptainQQGroup != nil || in.MetalExemptionEnabled != nil || in.GreenExemptionEnabled != nil {
		if err := h.svc.RequirePermissionForUser(currentUser(c), service.PermTournamentsUpdate); err != nil {
			respondError(c, err)
			return
		}
	}
	tournament, err := h.svc.UpdateTournament(currentUser(c).ID, id, in)
	if err != nil {
		respondError(c, err)
		return
	}
	changes := describeTournamentPatch(in)
	if changes == "" {
		changes = "无字段变更"
	}
	h.svc.RecordAudit(currentUser(c), "tournament.update", "tournament", tournament.ID,
		"更新赛事："+tournament.Title+"；"+changes)
	if in.RoomCode != nil {
		h.svc.RecordAudit(currentUser(c), "tournament.room_code", "tournament", tournament.ID,
			"房间码改为「"+strings.TrimSpace(*in.RoomCode)+"」")
	}
	respondOK(c, http.StatusOK, tournament)
}

type createMatchInput struct {
	MapName string `json:"mapName"`
}

func (h *tournamentHandler) createMatch(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	var in createMatchInput
	if !bindJSON(c, &in) {
		return
	}
	match, err := h.svc.CreateMatch(currentUser(c).ID, id, in.MapName)
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusCreated, match)
}

type submitResultsInput struct {
	Results []service.ResultInput `json:"results"`
}

func (h *tournamentHandler) submitResults(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	var in submitResultsInput
	if !bindJSON(c, &in) {
		return
	}
	standings, err := h.svc.SubmitResults(currentUser(c).ID, id, in.Results)
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, standings)
}

// matchLegends：录分面板选传奇用的名单、各队可选的人和本局已记下的传奇。
// 波 P89 起也挂公开路由（赛程卡展开面板）：公开路径参数是 matchId，
// admin 是 id——matchId 优先探（公开路由两个参数都在，先读 id 会拿到赛事 ID）。
func (h *tournamentHandler) matchLegends(c *gin.Context) {
	id, ok := pathID(c, "matchId")
	if !ok {
		id, ok = pathID(c, "id")
	}
	if !ok {
		return
	}
	view, err := h.svc.MatchLegends(id)
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, view)
}

func (h *tournamentHandler) deleteMatch(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	if err := h.svc.DeleteMatch(currentUser(c).ID, id); err != nil {
		respondError(c, err)
		return
	}
	noContent(c)
}

// remove 删除赛事（DELETE /api/admin/tournaments/:id）。
//
// 只允许 draft / registering：报名截止之后就要开打了，硬删会让积分榜历史断档，
// 那种情况必须走「取消」。具体判定在 service.DeleteTournament 里，这里只做转发与审计。
func (h *tournamentHandler) remove(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	tournament, _, detailErr := h.svc.TournamentDetail(id, "")
	if err := h.svc.DeleteTournament(currentUser(c), id); err != nil {
		respondError(c, err)
		return
	}
	title := id
	if detailErr == nil && tournament != nil {
		title = tournament.Title
	}
	h.svc.RecordAudit(currentUser(c), "tournament.delete", "tournament", id,
		"删除赛事："+title)
	noContent(c)
}

// ---------------------------------------------------------------------------
// 赛事运营闭环三件套：复制赛事 / 成绩 CSV 导出导入 / 单队判负置零
//
// 鉴权是两层：路由组已挂 authRequired + adminOnly（由 lead 统一装配），
// 服务层每个方法再走一次 AuthorizeTournamentAdmin —— 服务层被内部脚本单独调用时也不会漏判。
// 写操作的审计统一在这层写：服务层不知道「谁点的按钮」之外的信息（IP / UA），
// 而审计的价值恰恰在于运营能对着时间点复盘。
// ---------------------------------------------------------------------------

// clone 复制赛事：POST /api/admin/tournaments/:id/clone
//
// 回 201 + 新赛事视图（状态固定 draft）。源赛事可以是任意状态：
// 复制的意义就是把一场跑通的配置原样再来一遍。
func (h *tournamentHandler) clone(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	var in service.CloneTournamentInput
	if !bindJSON(c, &in) {
		return
	}
	view, err := h.svc.CloneTournament(currentUser(c), id, in)
	if err != nil {
		respondError(c, err)
		return
	}
	h.svc.RecordAudit(currentUser(c), "tournament.clone", "tournament", view.ID,
		"复制赛事：源 "+id+" → 「"+view.Title+"」（"+view.Slug+"）")
	respondOK(c, http.StatusCreated, view)
}

// pathMatchID 读取单局 ID：优先 matchId，回落 id。
//
// 为什么要两个名字都认：后台已有的 POST /api/admin/matches/:id/results 把同一段
// 绑定成了 :id，而新接口按语义写的是 :matchId。同一个 HTTP 方法下两条路由如果
// 通配符名字不一致，gin 在注册时就会冲突并 panic；让 handler 兼容两种名字后，
// 接线那边无论沿用 :id 还是新写 :matchId 都能跑，不会变成启动失败或空 ID 的 500。
func pathMatchID(c *gin.Context) (string, bool) {
	for _, name := range []string{"matchId", "id"} {
		if value := strings.TrimSpace(c.Param(name)); value != "" {
			return value, true
		}
	}
	respondError(c, service.BadRequest("缺少路径参数 matchId"))
	return "", false
}

// exportMatchResultsCSV 导出单局成绩：GET /api/admin/tournaments/:id/matches/:matchId/results.csv
//
// 直接回 text/csv 而不是 JSON 包一层：裁判要的是能双击打开的表格文件。
// 该局还没成绩时导出的是「已确认队伍 + 空 placement/kills」的录入模板（见服务层）。
func (h *tournamentHandler) exportMatchResultsCSV(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	matchID, ok := pathMatchID(c)
	if !ok {
		return
	}
	csvText, filename, err := h.svc.ExportMatchResultsCSV(currentUser(c), id, matchID)
	if err != nil {
		respondError(c, err)
		return
	}
	header := c.Writer.Header()
	header.Set("Content-Type", "text/csv; charset=utf-8")
	// filename 只由 slug + 局号拼装（服务层 resultsCSVFilename），不含用户输入，
	// 因此这里直接拼接不会引入响应头注入。
	header.Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, filename))
	// 成绩随时可能被改判：导出结果不进浏览器 / 代理缓存。
	header.Set("Cache-Control", "no-store")
	c.Data(http.StatusOK, "text/csv; charset=utf-8", []byte(csvText))
}

// importResultsCSVInput 是成绩导入的入参：csv 字段直接放整份 CSV 文本。
//
// 为什么不收 multipart 文件：前端已经在浏览器里读到文本了，多一层文件上传只增加
// 体积上限与临时文件清理的坑；bodyLimit（1MB）对 20 行成绩表足够宽裕。
type importResultsCSVInput struct {
	CSV string `json:"csv"`
}

// importMatchResults 用 CSV 整局替换某局成绩：POST /api/admin/tournaments/:id/matches/:matchId/results/import
//
// 回最新积分榜（与录分接口同一个 StandingsView），前端拿到就能直接刷新榜单。
// 任何一行非法都是 400 且带物理行号，整批不落库。
func (h *tournamentHandler) importMatchResults(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	matchID, ok := pathMatchID(c)
	if !ok {
		return
	}
	var in importResultsCSVInput
	if !bindJSON(c, &in) {
		return
	}
	standings, err := h.svc.ImportMatchResultsCSV(currentUser(c), id, matchID, in.CSV)
	if err != nil {
		respondError(c, err)
		return
	}
	// 审计只记「对哪一局做了什么 + 事后积分榜规模」：CSV 全文可达 1MB，
	// 塞进 detail（500 字）既存不下也会把审计表刷成噪声。
	h.svc.RecordAudit(currentUser(c), "match.results.import", "match", matchID,
		fmt.Sprintf("CSV 导入单局成绩：赛事 %s，导入后积分榜 %d 行", id, len(standings.Rows)))
	respondOK(c, http.StatusOK, standings)
}

// zeroTeamResult 单队判负置零：POST /api/admin/matches/:matchId/results/:teamId/zero
//
// 注意这里没有赛事路径段：matchId 是全局 UUID，服务层按单局反查赛事，
// 再校验队伍属于该赛事的已确认名单 —— 少一段路径也就少一处「两段不匹配」的可能。
func (h *tournamentHandler) zeroTeamResult(c *gin.Context) {
	matchID, ok := pathMatchID(c)
	if !ok {
		return
	}
	teamID, ok := pathID(c, "teamId")
	if !ok {
		return
	}
	standings, err := h.svc.ZeroTeamMatchResult(currentUser(c), matchID, teamID)
	if err != nil {
		respondError(c, err)
		return
	}
	h.svc.RecordAudit(currentUser(c), "match.result.zero", "match", matchID,
		"单队判负置零：队伍 "+teamID+"（赛事 "+standings.TournamentID+"）")
	respondOK(c, http.StatusOK, standings)
}

// stream 是 SSE 实时积分榜通道：裁判录分后前端免刷新跳分。
func (h *tournamentHandler) stream(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	view, _, err := h.svc.TournamentDetail(id, "")
	if err != nil {
		respondError(c, err)
		return
	}
	canonicalID := view.ID

	// SSE 连接配额：先占位再开流。超限直接 429，不订阅、不写头、不占配额。
	// IP 取 c.ClientIP()：与限流中间件同源，是否采信 X-Forwarded-For 取决于
	// gin 的可信代理配置；即使被伪造，最多绕过「单 IP 5 条」，绕不过「单赛事 200 条」。
	token, ok := h.streamGuard.acquire(canonicalID, c.ClientIP())
	if !ok {
		respondError(c, service.E(http.StatusTooManyRequests, "sse_quota",
			"该赛事实时流连接数已达上限（单赛事最多 %d 条、单 IP 最多 %d 条），请稍后再试",
			streamMaxPerTournament, streamMaxPerIP))
		return
	}
	// defer 覆盖所有退出路径（客户端断开 / 写失败 / 心跳失败）；release 幂等，
	// 重复调用不会把计数减成负数。
	defer h.streamGuard.release(token)

	flusher, ok := c.Writer.(http.Flusher)
	if !ok {
		respondError(c, service.E(http.StatusInternalServerError, "sse_unsupported", "当前环境不支持 SSE"))
		return
	}

	header := c.Writer.Header()
	header.Set("Content-Type", "text/event-stream; charset=utf-8")
	header.Set("Cache-Control", "no-cache")
	header.Set("Connection", "keep-alive")
	header.Set("X-Accel-Buffering", "no")
	c.Writer.WriteHeader(http.StatusOK)
	_, _ = c.Writer.WriteString("retry: 3000\n\n")

	ch, cancel := h.svc.Hub.Subscribe(canonicalID)
	defer cancel()

	send := func(event events.Event) bool {
		payload, err := json.Marshal(event.Data)
		if err != nil {
			return true
		}
		if _, err := c.Writer.WriteString("event: " + event.Type + "\n"); err != nil {
			return false
		}
		if _, err := c.Writer.WriteString("data: " + string(payload) + "\n\n"); err != nil {
			return false
		}
		flusher.Flush()
		return true
	}

	if standings, err := h.svc.ComputeStandings(canonicalID); err == nil && standings != nil {
		if !send(events.Event{Type: "standings", TournamentID: canonicalID, At: time.Now().UTC(), Data: mustJSON(standings)}) {
			return
		}
	}
	if view, _, err := h.svc.TournamentDetail(canonicalID, ""); err == nil {
		if !send(events.Event{Type: "tournament", TournamentID: canonicalID, At: time.Now().UTC(), Data: mustJSON(view)}) {
			return
		}
	}

	heartbeat := time.NewTicker(20 * time.Second)
	defer heartbeat.Stop()
	for {
		select {
		case <-c.Request.Context().Done():
			return
		case event, ok := <-ch:
			if !ok {
				return
			}
			if !send(event) {
				return
			}
		case <-heartbeat.C:
			if _, err := c.Writer.WriteString(": ping\n\n"); err != nil {
				return
			}
			flusher.Flush()
		}
	}
}

func mustJSON(v any) json.RawMessage {
	raw, err := json.Marshal(v)
	if err != nil {
		return json.RawMessage("null")
	}
	return raw
}

// describeTournamentPatch 把 PATCH 请求里出现的字段拼成一句可读的审计摘要。
func describeTournamentPatch(in service.TournamentPatch) string {
	parts := make([]string, 0, 8)
	if in.Status != nil {
		parts = append(parts, "状态→"+*in.Status)
	}
	if in.MinAverageElo != nil {
		parts = append(parts, fmt.Sprintf("参赛门槛→平均 ELO %d", *in.MinAverageElo))
	}
	if in.Kind != nil {
		parts = append(parts, "来源→"+*in.Kind)
	}
	if in.Mode != nil {
		parts = append(parts, "模式→"+*in.Mode)
	}
	if in.TeamSize != nil {
		parts = append(parts, fmt.Sprintf("每队人数→%d", *in.TeamSize))
	}
	if in.MercenaryEnabled != nil {
		parts = append(parts, "雇佣兵→"+map[bool]string{true: "开启", false: "关闭"}[*in.MercenaryEnabled])
	}
	if in.ScoringMode != nil {
		// 切计分模式是「此后怎么算分」的分水岭，必须在审计里留一句：
		// 事后看到某个人的 elo 分变了，得能对上是哪一次切换开始的。
		parts = append(parts, "计分模式→"+*in.ScoringMode)
	}
	if in.RoomCode != nil {
		parts = append(parts, "房间码已更新")
	}
	if in.CaptainQQGroup != nil {
		parts = append(parts, "队长 QQ 群号已更新")
	}
	if in.GreenExemptionEnabled != nil {
		parts = append(parts, fmt.Sprintf("绿玩免审→%t", *in.GreenExemptionEnabled))
	}
	if in.MetalExemptionEnabled != nil {
		parts = append(parts, fmt.Sprintf("金属杯免审→%t", *in.MetalExemptionEnabled))
	}
	if in.TotalMatches != nil {
		parts = append(parts, fmt.Sprintf("总局数→%d", *in.TotalMatches))
	}
	if in.MatchPointThreshold != nil {
		parts = append(parts, fmt.Sprintf("赛点门槛→%d", *in.MatchPointThreshold))
	}
	if in.EloEnabled != nil || in.EloWeight != nil {
		parts = append(parts, "ELO 设置已更新")
	}
	if in.RewardType != nil || in.Rewards != nil {
		parts = append(parts, "奖励已更新")
	}
	return strings.Join(parts, "，")
}

// setFavorite 收藏 / 取消收藏（波 P39）：PUT 幂等语义——body 带目标态，
// 重复提交不炸。收藏态进详情视图（favorited/favoriteCount），前端
// 乐观更新后失效详情键即可。
func (h *tournamentHandler) setFavorite(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	var in struct {
		Favorited bool `json:"favorited"`
	}
	if !bindJSON(c, &in) {
		return
	}
	user := currentUser(c)
	if err := h.svc.SetTournamentFavorite(user.ID, id, in.Favorited); err != nil {
		respondError(c, err)
		return
	}
	h.svc.InvalidateTournaments(id)
	respondOK(c, http.StatusOK, gin.H{"favorited": in.Favorited, "tournamentId": id})
}

// myFavorites 我的收藏（波 P40）：GET /api/me/favorites——收藏时间
// 倒序，赛事快照一次带出，前端 chip 直接渲染。
func (h *tournamentHandler) myFavorites(c *gin.Context) {
	user := currentUser(c)
	rows, err := h.svc.ListMyFavorites(user.ID, 100)
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, gin.H{"items": rows})
}

// favoriteTop 后台收藏榜（波 P40）：GET /api/admin/favorites-top——
// 运营选赛参考：哪些赛事被收藏最多。挂 /admin 根避免与
// /admin/tournaments/:id 抢 gin 静态/参数段。
func (h *tournamentHandler) favoriteTop(c *gin.Context) {
	limit := 10
	if v := c.Query("limit"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			limit = n
		}
	}
	rows, err := h.svc.TopFavoriteTournaments(limit)
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, gin.H{"items": rows})
}

// favorites 后台收藏明细（波 P46）：GET /api/admin/tournaments/:id/favorites——
// 谁收藏了这场赛事（收藏时间倒序）+ 总数。收藏榜回答「哪些赛被收藏最多」，
// 这个回答「具体是谁」——运营触达与选赛参考。
func (h *tournamentHandler) favorites(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	limit := 50
	if v := c.Query("limit"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			limit = n
		}
	}
	offset := 0
	if v := c.Query("offset"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			offset = n
		}
	}
	rows, total, err := h.svc.TournamentFavorites(id, limit, offset)
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, gin.H{"items": rows, "total": total, "limit": limit, "offset": offset})
}
