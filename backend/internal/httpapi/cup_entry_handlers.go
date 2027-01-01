package httpapi

import (
	"net/http"
	"strings"

	"github.com/YtMour/ApexNexus/backend/internal/service"
	"github.com/gin-gonic/gin"
)

// cupEntryHandler 是杯赛名单管线的 HTTP 面（波 P119）：
//
//	管理侧（/api/admin/cup-entries/*）：列表 / 导入 / 模板 / 开通 / 导出 / 维护
//	玩家侧（/api/cup/me）：杯页汇总——我的队、采集单、报名、系列赛事
type cupEntryHandler struct{ svc *service.Service }

func (h *cupEntryHandler) list(c *gin.Context) {
	entries, total, err := h.svc.ListCupEntries(
		c.Query("status"),
		c.Query("source"),
		queryInt(c, "page", 1),
		queryInt(c, "size", 50),
	)
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, gin.H{"items": entries, "total": total})
}

func (h *cupEntryHandler) importCSV(c *gin.Context) {
	fh, err := c.FormFile("file")
	if err != nil {
		respondError(c, service.BadRequest("请选择 CSV 文件（字段名 file）"))
		return
	}
	f, err := fh.Open()
	if err != nil {
		respondError(c, err)
		return
	}
	defer f.Close()
	eventKey := strings.TrimSpace(c.PostForm("eventKey"))
	result, err := h.svc.ImportCupEntries(currentUser(c), eventKey, f)
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, result)
}

func (h *cupEntryHandler) template(c *gin.Context) {
	data := h.svc.TemplateCupEntriesCSV()
	c.Header("Content-Disposition", "attachment; filename=cup-entries-template.csv")
	c.Data(http.StatusOK, "text/csv; charset=utf-8", data)
}

func (h *cupEntryHandler) exportCSV(c *gin.Context) {
	data, err := h.svc.ExportCupEntriesCSV(c.Query("eventKey"))
	if err != nil {
		respondError(c, err)
		return
	}
	c.Header("Content-Disposition", "attachment; filename=cup-entries-credentials.csv")
	c.Data(http.StatusOK, "text/csv; charset=utf-8", data)
}

func (h *cupEntryHandler) provision(c *gin.Context) {
	var in service.ProvisionCupEntriesInput
	if err := c.ShouldBindJSON(&in); err != nil {
		respondError(c, service.BadRequest("参数不合法"))
		return
	}
	if len(in.IDs) == 0 {
		respondError(c, service.BadRequest("至少选一条采集单"))
		return
	}
	if len(in.IDs) > 400 {
		respondError(c, service.BadRequest("单次最多开通 400 条"))
		return
	}
	result, err := h.svc.ProvisionCupEntries(currentUser(c), in)
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, result)
}

func (h *cupEntryHandler) update(c *gin.Context) {
	var in service.CupEntryUpdateInput
	if err := c.ShouldBindJSON(&in); err != nil {
		respondError(c, service.BadRequest("参数不合法"))
		return
	}
	if err := h.svc.UpdateCupEntry(c.Param("id"), in); err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, gin.H{"ok": true})
}

func (h *cupEntryHandler) remove(c *gin.Context) {
	if err := h.svc.DeleteCupEntry(c.Param("id")); err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, gin.H{"ok": true})
}

// me 是杯页的玩家视角汇总（GET /api/cup/me）。
func (h *cupEntryHandler) me(c *gin.Context) {
	user := currentUser(c)
	view, err := h.svc.CupMe(user)
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, view)
}

// standings 是系列总积分榜（波 P121）：?eventKey= 缺省 worlds-edge。
func (h *cupEntryHandler) standings(c *gin.Context) {
	view, err := h.svc.CupSeriesStandings(c.Query("eventKey"))
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, view)
}

// advance 是批量晋级：{ids[], stage}，stage 空串 = 清除。
func (h *cupEntryHandler) advance(c *gin.Context) {
	var in service.CupAdvanceInput
	if err := c.ShouldBindJSON(&in); err != nil {
		respondError(c, service.BadRequest("参数格式不对"))
		return
	}
	n, err := h.svc.AdvanceCupEntries(in)
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, gin.H{"updated": n})
}

// assignments 是分场面板（波 P122）：池子 × 场次列。
func (h *cupEntryHandler) assignments(c *gin.Context) {
	view, err := h.svc.CupAssignments(c.Query("eventKey"))
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, view)
}

// assign 是批量分场：{tournamentId, ids[]} → 逐条建 confirmed 报名。
func (h *cupEntryHandler) assign(c *gin.Context) {
	var in service.CupAssignInput
	if err := c.ShouldBindJSON(&in); err != nil {
		respondError(c, service.BadRequest("参数格式不对"))
		return
	}
	res, err := h.svc.AssignCupTeams(in)
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, res)
}

// unassign 是批量撤场。
func (h *cupEntryHandler) unassign(c *gin.Context) {
	var in service.CupAssignInput
	if err := c.ShouldBindJSON(&in); err != nil {
		respondError(c, service.BadRequest("参数格式不对"))
		return
	}
	n, err := h.svc.UnassignCupTeams(in)
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, gin.H{"removed": n})
}

// qualifiers 是「生成 80 队名单」：每场前 4 保送 + 总榜前 16 补位。
func (h *cupEntryHandler) qualifiers(c *gin.Context) {
	res, err := h.svc.GenerateCupQualifiers(c.Query("eventKey"))
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, res)
}

// draw 是海选分房抽签（波 P145.7）：{eventKey, dryRun, reset, seed}。
//
// 队长不再挑房——报进报名池，按报名顺序随机落进海选 A/B/C/D。
// dryRun 只出预览，reset 先撤掉抽过的再抽。
func (h *cupEntryHandler) draw(c *gin.Context) {
	var in service.CupDrawInput
	in.EventKey = c.Query("eventKey")
	// 无 body 的 POST 是合法调用（「就点一下抽签」），ShouldBindJSON 那时直接
	// EOF——所以先看 ContentLength，别把它当成参数错误。
	if c.Request.ContentLength > 0 {
		if err := c.ShouldBindJSON(&in); err != nil {
			respondError(c, service.BadRequest("参数格式不对"))
			return
		}
	}
	res, err := h.svc.DrawCupQualifiers(in)
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, res)
}

// cupStageGenerate 是「生成一轨」（波 P146）：报名池先建，海选几房几房点出来，
// 打完再点复赛——一轨一轨长，不再一次铺 27 条。
func (h *cupEntryHandler) cupStageGenerate(c *gin.Context) {
	var in service.CupStageGenerateInput
	if c.Request.ContentLength > 0 {
		if err := c.ShouldBindJSON(&in); err != nil {
			respondError(c, service.BadRequest("参数格式不对"))
			return
		}
	}
	if in.EventKey == "" {
		in.EventKey = c.Query("eventKey")
	}
	if in.Track == "" {
		in.Track = c.Query("track")
	}
	user := currentUser(c)
	adminID := ""
	if user != nil {
		adminID = user.ID
	}
	res, err := h.svc.CupStageGenerate(adminID, in)
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, res)
}

// cupSeries 是「有哪几届」（波 P146）：tournaments.series 去重 + 各轨场次数。
func (h *cupEntryHandler) cupSeries(c *gin.Context) {
	items, err := h.svc.CupSeriesList()
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, gin.H{"items": items, "current": h.svc.CupActiveEventKey()})
}

// cupEvent 是切当前届：{eventKey}。
func (h *cupEntryHandler) cupEvent(c *gin.Context) {
	var in struct {
		EventKey string `json:"eventKey"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		respondError(c, service.BadRequest("参数格式不对"))
		return
	}
	key, err := h.svc.SetCupActiveEventKey(in.EventKey)
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, gin.H{"eventKey": key})
}

// cupStages 是阶段轨道视图（波 P145.7）：后台预览杯页会展开到哪一轨。
func (h *cupEntryHandler) cupStages(c *gin.Context) {
	view, err := h.svc.CupSeriesStageView(c.Query("eventKey"))
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, view)
}

// cupStageUnlock 是解锁闸：{unlock} 空串 = 回到按时间自动。
func (h *cupEntryHandler) cupStageUnlock(c *gin.Context) {
	var in struct {
		Unlock string `json:"unlock"`
	}
	if err := c.ShouldBindJSON(&in); err != nil {
		respondError(c, service.BadRequest("参数格式不对"))
		return
	}
	u, err := h.svc.SetCupStageUnlock(in.Unlock)
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, gin.H{"unlock": u})
}

// register 是站内报名（波 P124）：{teamId} → self 采集单。
func (h *cupEntryHandler) register(c *gin.Context) {
	user := currentUser(c)
	var in service.CupRegisterInput
	if err := c.ShouldBindJSON(&in); err != nil {
		respondError(c, service.BadRequest("参数格式不对"))
		return
	}
	entry, err := h.svc.RegisterCupEntry(user, in)
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, entry)
}

// ---- 公开收集页（波 P126）----

// checkinCreate 是队长的提交入口——无鉴权，路径即门禁。
func (h *cupEntryHandler) checkinCreate(c *gin.Context) {
	var in service.CupCheckinInput
	if err := c.ShouldBindJSON(&in); err != nil {
		respondError(c, service.BadRequest("表单格式不对"))
		return
	}
	entry, err := h.svc.SubmitCupCheckin(in)
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, entry)
}

// checkinList 是审核页数据源——同样路径即门禁。
func (h *cupEntryHandler) checkinList(c *gin.Context) {
	entries, err := h.svc.ListCupCheckins()
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, gin.H{"items": entries, "total": len(entries)})
}

// checkinExportCSV 审核页导出。
func (h *cupEntryHandler) checkinExportCSV(c *gin.Context) {
	data, err := h.svc.ExportCupCheckinsCSV()
	if err != nil {
		respondError(c, err)
		return
	}
	c.Header("Content-Type", "text/csv; charset=utf-8")
	c.Header("Content-Disposition", "attachment; filename=cup-checkins.csv")
	c.Data(200, "text/csv; charset=utf-8", append([]byte{0xEF, 0xBB, 0xBF}, data...))
}

// checkinLookup 是队长按队标查账号密码（波 P126.3）。
func (h *cupEntryHandler) checkinLookup(c *gin.Context) {
	out, err := h.svc.LookupCupCheckin(c.Query("q"))
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, out)
}
