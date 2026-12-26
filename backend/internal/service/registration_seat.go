package service

import (
	"time"

	"github.com/YtMour/ApexNexus/backend/internal/lobby"
	"github.com/YtMour/ApexNexus/backend/internal/model"
)

// 波 P115.1 自动判位：报名进来就排位，不再等赛管在参赛名单页手勾。
//
// 需求（宝宝定的）：截止时间之前无限报名，按提交顺序前 N 支自动占正选，
// 第 N+1 支起自动进替补队列；正选有队退赛或被取消资格，替补队列第一名自动顶上
// （递补本来就有：Alloc.Remove 返回递补队伍 ID，markPromoted 落库转 confirmed）。
//
// 波 P23 池化报名去掉的是「名额压迫感」，不是「自动判位」。
// 公开侧的 RegistrationSummary 只露「N 队已报名 + 报名平均 ELO」，
// N 数的是 pending + confirmed + waitlist 三态之和 —— 所以报名判成 confirmed
// 还是 waitlist，对公开显示毫无影响，「1/20 名额占用」的劝退效应照样不存在。
// 判位只改赛管侧的默认勾选：名单页无草稿时 SelectedIDs 取的就是 confirmed 那批
// （loadRosterState），正好是提交顺序的前 N 支。
//
// 为什么不自己数数据库判：syncWaitlistPositions 是从分配器快照镜像候补位次的，
// 判位不写分配器，替补队列的位次会全是 0，前台就没法显示「第 3 顺位」。
func seatEligible(t *model.Tournament, reg *model.Registration) bool {
	return seatFormEligible(t, reg) && registrationEligibleForSelection(t, reg)
}

// seatFormEligible 只看赛事形态与队伍槽位，不看材料。
//
// 单独拆出来的原因是审核闸：applyRegistrationReview 跑在「正在写 approved」的当口，
// 那时 reg.ReviewStatus 还是 pending，拿 seatEligible 去判会永远 false。
// 审核路径的「材料已过」由动作本身保证，只需要形态这一半。
func seatFormEligible(t *model.Tournament, reg *model.Registration) bool {
	if t == nil || reg == nil {
		return false
	}
	if !usesTeamRoster(t) { // 社区赛 / 混合 / 单人各有自己的名额口径
		return false
	}
	if t.RosterPublishedAt != nil { // 名单已公布：后台那排手动动作接管
		return false
	}
	if reg.Solo || reg.Slot != model.RegSlotMain {
		return false
	}
	return true
}

// seatRegistration 向分配器要一个位：正选没满就是正选，满了落替补队列。
//
// 第二个返回值 false 表示「没判」——分配器不可用、形态不对、或 Reserve 报错。
// 这时调用方把报名留在池子里，安全降级到波 P23 的老行为，赛管事后在参赛名单页
// 勾一样，不会丢队。
func (s *Service) seatRegistration(t *model.Tournament, reg *model.Registration) (model.RegistrationStatus, bool) {
	if s.Alloc == nil || !seatEligible(t, reg) {
		return reg.Status, false
	}
	// 口径跟名单页的 Capacity、restore 的 planRegistrationTransition 保持一致：
	// 设了公开名额按它，没设按队伍名额。
	outcome, err := s.Alloc.Reserve(s.ctx(), t.ID, reg.TeamID, publicTeamCapacity(t))
	if err != nil {
		return reg.Status, false
	}
	if outcome.Status == lobby.StatusConfirmed {
		return model.RegConfirmed, true
	}
	return model.RegWaitlist, true
}

// fillRegistrationPool 波 P115.1d 填池：移除腾出的空位，按提交顺序从池子里的
// pending 补满。返回补进正选的支数。
//
// 移除路径原来只走 Alloc.Remove——它返回候补队列那一位递补（markPromoted 落库），
// 候补队列空着的时候位置就空在那儿，池子里的队一支都上不来，赛管得回参赛名单页
// 手动勾。宝宝那条链正是断在这里：20 队 + 替补 → 手动审核踢掉几支 → 补到 20 队，
// 踢 4 支只补得回 1 支（候补队列只有 1 个人），剩下 3 席干等着。
//
// 边界**故意不看名单是否公布**（跟 seatFormEligible 那道 RosterPublishedAt 边界不同）：
// 填池是 Alloc.Remove 那条递补的延续，而递补本来就不看 RosterPublishedAt——移除分支
// 的条件是 occupiedSlot && releasing && !reg.Solo && entryMode == EntryTeams。同一个
// 移除动作的两种补位，一个看公布一个不看才是真不一致。公布名单该约束的是「新报名
// 自动抢位」（seatFormEligible 那半：公布后新来的等赛管决定），不该约束「腾位之后补谁」
// ——那支队的材料早就过审了，不是新来的。
func (s *Service) fillRegistrationPool(t *model.Tournament) int {
	if s.Alloc == nil || t == nil {
		return 0
	}
	if !usesTeamRoster(t) {
		return 0
	}
	capacity := publicTeamCapacity(t)
	if capacity <= 0 {
		return 0
	}
	snap, err := s.Alloc.Snapshot(s.ctx(), t.ID)
	if err != nil {
		return 0
	}
	room := capacity - snap.ConfirmedCount
	if room <= 0 {
		return 0
	}
	var pool []model.Registration
	if err := s.DB.Where("tournament_id = ? AND status = ? AND solo = ? AND slot <> ?",
		t.ID, model.RegPending, false, model.RegSlotSubstitute).
		Order("created_at ASC, id ASC").Find(&pool).Error; err != nil {
		return 0
	}
	now := time.Now().UTC()
	filled := 0
	for i := range pool {
		if room <= 0 {
			break
		}
		reg := &pool[i]
		if !registrationEligibleForSelection(t, reg) {
			continue
		}
		outcome, allocErr := s.Alloc.Reserve(s.ctx(), t.ID, reg.TeamID, capacity)
		if allocErr != nil {
			break
		}
		updates := map[string]any{"status": model.RegConfirmed, "waitlist_pos": 0, "promoted_at": now}
		room--
		filled++
		if outcome.Status != lobby.StatusConfirmed {
			// 后脚有人先占掉了这个位子：这支落候补，不占正选。
			updates["status"] = model.RegWaitlist
			delete(updates, "promoted_at")
			room++
			filled--
		}
		// 乐观锁：并发下这支可能刚被赛管手动改过，只动仍在池子里的。
		if err := s.DB.Model(&model.Registration{}).
			Where("id = ? AND status = ?", reg.ID, model.RegPending).
			Updates(updates).Error; err != nil {
			break
		}
	}
	if filled > 0 {
		s.syncWaitlistPositions(t.ID)
	}
	return filled
}
