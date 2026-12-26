package service

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"time"

	"github.com/YtMour/ApexNexus/backend/internal/model"
	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func usesTeamRoster(t *model.Tournament) bool {
	return entryModeOf(t) == EntryTeams && t.Kind != model.KindCommunity
}

type TeamRosterView struct {
	Version     string   `json:"version"`
	SelectedIDs []string `json:"selectedIds"`
	EligibleIDs []string `json:"eligibleIds"`
	Capacity    int      `json:"capacity"`
	Saved       bool     `json:"saved"`
	Stale       bool     `json:"stale"`
	Published   bool     `json:"published"`
}

type rosterState struct {
	event    model.Tournament
	rows     []model.Registration
	snapshot string
	view     TeamRosterView
}

// 写操作先锁赛事再锁报名。按提交时间和报名 ID 固定候补次序，避免同秒报名刷新后交换位置。
func loadRosterState(tx *gorm.DB, id string, lock bool) (*rosterState, error) {
	st := &rosterState{}
	t := &st.event
	q := tx
	if lock {
		q = tx.Clauses(clause.Locking{Strength: "UPDATE"})
	}
	if err := q.Session(&gorm.Session{}).First(t, "id = ?", id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, NotFound("赛事不存在")
		}
		return nil, err
	}
	if !usesTeamRoster(t) {
		return nil, BadRequest("该赛事不使用战队正选名单")
	}
	if lock && (t.RosterPublishedAt != nil || (t.Status != model.TStatusRegistering && t.Status != model.TStatusCheckin)) {
		return nil, Conflict("仅报名中或已截止、尚未公布的赛事可编排正选")
	}
	if err := q.Session(&gorm.Session{}).Where("tournament_id = ? AND status IN ? AND solo = ? AND slot <> ?", id, []model.RegistrationStatus{model.RegPending, model.RegConfirmed, model.RegWaitlist}, false, model.RegSlotSubstitute).
		Order("created_at ASC, id ASC").Find(&st.rows).Error; err != nil {
		return nil, err
	}
	var draft model.TeamRosterDraft
	if err := tx.Where("tournament_id = ?", id).Limit(1).Find(&draft).Error; err != nil {
		return nil, err
	}
	v := &st.view
	v.Capacity = entryPublicCapacity(t)
	v.Published = t.RosterPublishedAt != nil
	v.SelectedIDs = []string{}
	v.EligibleIDs = []string{}
	selected := map[string]bool{}
	for _, rid := range draft.SelectedIDs {
		selected[rid] = true
	}
	// 一并检测报名重交、审核和配额变化。草稿过期后保留仍合格的勾选，但必须重新核对并保存。
	h := sha256.New()
	fmt.Fprintf(h, "%s/%d/%t/%s", t.ID, v.Capacity, t.ReviewRequired, t.Status)
	for i := range st.rows {
		r := &st.rows[i]
		if !registrationEligibleForSelection(t, r) {
			continue
		}
		fmt.Fprintf(h, "/%s/%s/%s/%d", r.ID, r.TeamID, r.Status, r.UpdatedAt.UnixNano())
		v.EligibleIDs = append(v.EligibleIDs, r.ID)
		// 波 P115.1 默认勾选：没草稿时按提交顺序预勾前 Capacity 支，跟自动判位
		// 用的是同一条规则（rows 已按 created_at ASC 排序）。新报名在落库那刻就判过位、
		// 本来就在里面；判位上线之前进来的老报名还躺在池子里——按同一条规则预勾上，
		// 赛管点一次「保存草稿」再「公布名单」就落位，不必逐条勾。
		// 有草稿时仍以草稿为准（可能只勾了三五支，或故意留空重排）。
		if draft.Revision == "" {
			if len(v.SelectedIDs) < v.Capacity {
				v.SelectedIDs = append(v.SelectedIDs, r.ID)
			}
			continue
		}
		if selected[r.ID] {
			v.SelectedIDs = append(v.SelectedIDs, r.ID)
		}
	}
	st.snapshot = fmt.Sprintf("%x", h.Sum(nil))
	v.Version = st.snapshot + "." + draft.Revision
	v.Saved = draft.Revision != "" && st.snapshot == draft.Snapshot
	v.Stale = draft.Revision != "" && !v.Saved
	return st, nil
}

func (s *Service) TeamRoster(actor *model.User, tournamentID string) (*TeamRosterView, error) {
	if err := s.RequirePermissionForUser(actor, PermRegistrationsManage); err != nil {
		return nil, err
	}
	st, err := loadRosterState(s.DB, tournamentID, false)
	if err != nil {
		return nil, ErrFromDB(err, "读取名单失败")
	}
	return &st.view, nil
}

func (v TeamRosterView) validateSelection(ids []string) error {
	if len(ids) > v.Capacity {
		return BadRequest("正选最多 %d 队", v.Capacity)
	}
	eligible := make(map[string]bool, len(v.EligibleIDs))
	for _, id := range v.EligibleIDs {
		eligible[id] = true
	}
	for _, id := range ids {
		if !eligible[id] {
			return BadRequest("所选报名不属于本场、未通过审核或勾选重复")
		}
		delete(eligible, id)
	}
	return nil
}

func (s *Service) SaveTeamRoster(actor *model.User, tournamentID, version string, selectedIDs []string) (*TeamRosterView, error) {
	if err := s.RequirePermissionForUser(actor, PermRegistrationsManage); err != nil {
		return nil, err
	}
	var result TeamRosterView
	err := s.DB.Transaction(func(tx *gorm.DB) error {
		st, err := loadRosterState(tx, tournamentID, true)
		if err != nil {
			return err
		}
		result = st.view
		if result.Version != version {
			return Conflict("报名或名单已变化，请刷新后重新核对")
		}
		if err := result.validateSelection(selectedIDs); err != nil {
			return err
		}
		draft := model.TeamRosterDraft{TournamentID: tournamentID, SelectedIDs: append(model.StringList{}, selectedIDs...), Snapshot: st.snapshot, Revision: uuid.NewString(), UpdatedBy: actor.ID}
		if err := tx.Clauses(clause.OnConflict{UpdateAll: true}).Create(&draft).Error; err != nil {
			return err
		}
		result.SelectedIDs = draft.SelectedIDs
		result.Version = st.snapshot + "." + draft.Revision
		result.Saved = true
		result.Stale = false
		return nil
	})
	if err != nil {
		return nil, ErrFromDB(err, "保存名单失败")
	}
	s.RecordAudit(actor, "tournament.roster_save", "tournament", tournamentID, fmt.Sprintf("保存正选草稿 %d 队", len(selectedIDs)))
	return &result, nil
}

type RosterGroupChange struct {
	Previous string `json:"previous"`
	Number   string `json:"number"`
}

// PublishTeamRoster 在同一事务中提交席位、候补顺序、队长群和通知。
func (s *Service) PublishTeamRoster(actor *model.User, tournamentID, version string, group *RosterGroupChange) error {
	if err := s.RequirePermissionForUser(actor, PermRegistrationsManage); err != nil {
		return err
	}
	var number string
	if group != nil {
		if err := s.RequirePermissionForUser(actor, PermTournamentsUpdate); err != nil {
			return err
		}
		var err error
		number, err = normalizeCaptainQQGroup(group.Number)
		if err != nil {
			return err
		}
	}
	var confirmed, waiting []string
	hydrated := false
	err := s.DB.Transaction(func(tx *gorm.DB) error {
		st, err := loadRosterState(tx, tournamentID, true)
		if err != nil {
			return err
		}
		v := st.view
		if !v.Saved || version != v.Version {
			return Conflict("名单尚未保存或报名已变化，请核对后重新保存")
		}
		if group != nil && group.Previous != st.event.CaptainQQGroup {
			return Conflict("队长 QQ 群号已被修改，请刷新后重新核对")
		}
		if len(v.SelectedIDs) == 0 {
			return BadRequest("请至少勾选一支正选战队")
		}
		if err := v.validateSelection(v.SelectedIDs); err != nil {
			return err
		}
		selected := map[string]bool{}
		for _, id := range v.SelectedIDs {
			selected[id] = true
		}
		var teamIDs []string
		for _, r := range st.rows {
			teamIDs = append(teamIDs, r.TeamID)
		}
		var teams []model.Team
		if err := tx.Select("id", "captain_id", "name").Preload("Members").Where("id IN ?", teamIDs).Find(&teams).Error; err != nil {
			return err
		}
		byID := map[string]*model.Team{}
		for i := range teams {
			byID[teams[i].ID] = &teams[i]
		}
		var notices []model.Notification
		for i := range st.rows {
			row := &st.rows[i]
			status, pos := model.RegPending, 0
			if registrationEligibleForSelection(&st.event, row) {
				team := byID[row.TeamID]
				if team == nil {
					return Conflict("参赛战队已变化，请重新核对")
				}
				message := "已入选正选名单"
				if selected[row.ID] {
					status = model.RegConfirmed
					confirmed = append(confirmed, row.TeamID)
				} else {
					status = model.RegWaitlist
					waiting = append(waiting, row.TeamID)
					pos = len(waiting)
					message = fmt.Sprintf("已列入候补，第 %d 顺位", pos)
				}
				recipients := map[string]bool{team.CaptainID: true}
				for _, player := range row.Roster {
					if player.UserID != "" {
						recipients[player.UserID] = true
					}
				}
				if len(row.Roster) == 0 {
					for _, member := range team.Members {
						recipients[member.UserID] = true
					}
				}
				for uid := range recipients {
					if uid == "" {
						continue
					}
					notices = append(notices, model.Notification{ID: uuid.NewString(), UserID: uid, Type: NotifyRegistration, Title: "参赛名单已公布", Body: clipRunes(fmt.Sprintf("「%s」%s %s。", st.event.Title, team.Name, message), notificationBodyMax), Link: "/tournaments/" + tournamentID})
				}
			}
			if row.Status != status || row.WaitlistPos != pos {
				if err := tx.Model(row).Updates(map[string]any{"status": status, "waitlist_pos": pos, "promoted_at": nil}).Error; err != nil {
					return err
				}
			}
		}
		if len(notices) > 0 {
			if err := tx.CreateInBatches(notices, 200).Error; err != nil {
				return err
			}
		}
		updates := map[string]any{"roster_published_at": time.Now().UTC()}
		if group != nil {
			updates["captain_qq_group"] = number
		}
		if err := tx.Model(&st.event).Updates(updates).Error; err != nil {
			return err
		}
		if err := tx.Where("tournament_id = ?", tournamentID).Delete(&model.TeamRosterDraft{}).Error; err != nil {
			return err
		}
		if s.Alloc != nil {
			hydrated = true
			if err := s.Alloc.Hydrate(s.ctx(), tournamentID, v.Capacity, confirmed, waiting); err != nil {
				return E(503, "allocator_error", "名额系统繁忙，未公布名单")
			}
		}
		return nil
	})
	if err != nil {
		if hydrated {
			s.rebuildAllocator(s.ctx(), tournamentID)
		}
		return ErrFromDB(err, "公布名单失败")
	}
	s.InvalidateTournaments(tournamentID)
	s.RecordAudit(actor, "tournament.roster_publish", "tournament", tournamentID, fmt.Sprintf("公布正选 %d 队，候补 %d 队", len(confirmed), len(waiting)))
	s.publishTournament(tournamentID)
	return nil
}
