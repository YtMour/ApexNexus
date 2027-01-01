package httpapi

import (
	"fmt"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/YtMour/ApexNexus/backend/internal/service"
)

// adminTeamHandler 是后台的战队 CRUD 与入队申请队列。
//
// 路由清单（router.go admin 组，全部 authRequired + adminOnly）：
//
//	POST   /api/admin/teams             代建战队（初始 approved）
//	GET    /api/admin/teams             战队列表
//	PATCH  /api/admin/teams/:id         改资料 / 审核结论
//	DELETE /api/admin/teams/:id         硬删战队
//	POST   /api/admin/teams/:id/suspend 停用战队（冻结对外动作）
//	POST   /api/admin/teams/:id/resume  恢复战队
//
// 为什么和 teamHandler 分开：两边权限来源完全不同 —— 队长侧认 captain_id，
// 后台侧认 staff（路由上统一 authRequired + adminOnly）。放在一个 struct 里
// 很容易在新增方法时忘了加 adminOnly，结果一个普通玩家就能删战队。
type adminTeamHandler struct {
	svc *service.Service
}

// create 代建一支战队（初始 approved），用于线下报名表收上来的队伍。
func (h *adminTeamHandler) create(c *gin.Context) {
	var in service.AdminTeamCreateInput
	if !bindJSON(c, &in) {
		return
	}
	actor := currentUser(c)
	team, err := h.svc.CreateTeamByAdmin(actor, in)
	if err != nil {
		respondError(c, err)
		return
	}
	h.svc.RecordAudit(actor, "team.create", "team", team.ID,
		"后台代建战队："+team.Name+"（队长 "+in.CaptainID+"）")
	respondOK(c, http.StatusCreated, team)
}

// update 改战队资料 / 审核结论（staff）。
func (h *adminTeamHandler) update(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	var in service.AdminTeamPatch
	if !bindJSON(c, &in) {
		return
	}
	actor := currentUser(c)
	team, err := h.svc.UpdateTeamByAdmin(actor, id, in)
	if err != nil {
		respondError(c, err)
		return
	}
	h.svc.RecordAudit(actor, "team.admin_update", "team", team.ID, describeAdminTeamPatch(in, team))
	respondOK(c, http.StatusOK, team)
}

// describeAdminTeamPatch 生成后台改队摘要，供审计 Detail 使用。
//
// 只写字段名与审核结论，不抄队名/简介原文：审计流水是给运营复查用的，
// 不是第二个内容展示口（自由文本抄进去只会占体积）。
func describeAdminTeamPatch(in service.AdminTeamPatch, saved *service.TeamView) string {
	fields := make([]string, 0, 6)
	if in.Name != nil {
		fields = append(fields, "队名")
	}
	if in.Tag != nil {
		fields = append(fields, "缩写")
	}
	if in.LogoURL != nil {
		fields = append(fields, "队徽")
	}
	if in.Description != nil {
		fields = append(fields, "简介")
	}
	if in.VerifyNote != nil {
		fields = append(fields, "审核备注")
	}
	detail := "后台更新战队"
	if len(fields) > 0 {
		detail += "：" + strings.Join(fields, "、")
	}
	if in.VerifyStatus != nil && saved != nil {
		detail += "；审核结论改为 " + string(saved.VerifyStatus)
	}
	return detail
}

// remove 硬删一支战队（staff），关联的成员 / 报名 / 跳点 / 申请 / 转会一并清理。
func (h *adminTeamHandler) remove(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	actor := currentUser(c)
	if err := h.svc.DeleteTeamByAdmin(actor, id); err != nil {
		respondError(c, err)
		return
	}
	h.svc.RecordAudit(actor, "team.delete", "team", id, "后台删除战队："+id)
	noContent(c)
}

// suspendTeam 停用一支战队：POST /api/admin/teams/:id/suspend。
// 停用即冻结语义：申请 / 码入 / 邀请 / 审批通过一律 409「战队已停用」，
// 后台管理不受限；权限闸在 service 层（PermTeamsManage），审计在这里写。
func (h *adminTeamHandler) suspendTeam(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	actor := currentUser(c)
	team, err := h.svc.AdminTeamSetStatus(actor, id, true)
	if err != nil {
		respondError(c, err)
		return
	}
	h.svc.RecordAudit(actor, "team.suspend", "team", team.ID, "后台停用战队："+team.Name)
	respondOK(c, http.StatusOK, team)
}

// resumeTeam 恢复一支战队：POST /api/admin/teams/:id/resume（清 suspended_at）。
func (h *adminTeamHandler) resumeTeam(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	actor := currentUser(c)
	team, err := h.svc.AdminTeamSetStatus(actor, id, false)
	if err != nil {
		respondError(c, err)
		return
	}
	h.svc.RecordAudit(actor, "team.resume", "team", team.ID, "后台恢复战队："+team.Name)
	respondOK(c, http.StatusOK, team)
}

// teamVerifyInput 是 POST /api/admin/teams/verify 的入参（波 P148 批量认证）。
type teamVerifyInput struct {
	IDs    []string `json:"ids"`
	Teams  []string `json:"teams"`
	Status string   `json:"verifyStatus"`
	Note   string   `json:"verifyNote"`
}

// verify 批量出战队认证结论（staff）。
//
// 为什么要这个端点：原来战队页的批量认证是**前端 for 循环**逐条 PATCH
// `/admin/teams/:id`——21 支队 21 个请求，中间失败只能逐条列，没有事务、
// 没有一条审计。杯赛一届 320 支，运营点一次「全部通过」得看着浏览器发 320 个包。
// 端点侧一个事务落库、一条审计、回逐条结果（失败的不影响其它条）。
func (h *adminTeamHandler) verify(c *gin.Context) {
	var in teamVerifyInput
	if !bindJSON(c, &in) {
		return
	}
	ids := append(append([]string{}, in.IDs...), in.Teams...)
	seen := map[string]bool{}
	uniq := make([]string, 0, len(ids))
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		uniq = append(uniq, id)
	}
	if len(uniq) == 0 {
		respondError(c, service.BadRequest("要审哪些战队？"))
		return
	}
	if len(uniq) > 400 {
		respondError(c, service.BadRequest("单次最多审 400 支"))
		return
	}
	actor := currentUser(c)
	res, err := h.svc.AdminVerifyTeams(actor, uniq, in.Status, in.Note)
	if err != nil {
		respondError(c, err)
		return
	}
	h.svc.RecordAudit(actor, "team.verify_bulk", "team", res.IDs[0],
		fmt.Sprintf("批量战队认证：%s × %d 支（成功 %d）", res.Status, len(uniq), res.Updated))
	respondOK(c, http.StatusOK, res)
}
