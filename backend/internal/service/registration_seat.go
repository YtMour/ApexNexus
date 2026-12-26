package service

import (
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
