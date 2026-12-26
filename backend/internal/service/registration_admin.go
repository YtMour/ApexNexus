package service

import (
	"errors"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/YtMour/ApexNexus/backend/internal/lobby"
	"github.com/YtMour/ApexNexus/backend/internal/model"
	"github.com/YtMour/ApexNexus/backend/internal/scoring"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

// 本文件是后台「报名管理」的服务层：把人工调整报名状态（取消资格 / 移出报名 / 恢复）
// 收成一个入口，并保证它与选手侧退赛共用同一套名额规则。
//
// 为什么把状态迁移单独抽成纯函数 planRegistrationTransition：
//   - 「状态怎么变、要不要重新查名额」是这条业务里唯一的真规则，
//     抽出来就能用表驱动单测钉死全部组合，不需要为了跑测试起一个 Postgres；
//   - 名额副作用（分配器、候补重排、通知）留在用例里，纯函数既不读库也不碰 Redis。

// RegistrationAction 是后台对一条报名可执行的动作。
type RegistrationAction string

const (
	// ActionDisqualify 取消资格：违规、代打、弃赛等人工判罚，队伍失去名额且不再候补。
	ActionDisqualify RegistrationAction = "disqualify"
	// ActionWithdraw 移出报名：等价于管理员代队长退赛，同样释放名额。
	ActionWithdraw RegistrationAction = "withdraw"
	// ActionRestore 恢复报名：未公布的战队名单或审核未通过的报名，恢复后回到待选。
	ActionRestore RegistrationAction = "restore"
	// ActionPromoteSubstitute 替补顶上：替补赛位晋升为正赛，向分配器要一个空位；
	// 正队没来（被取消资格 / 移出 / 没到）腾出位置后用它把替补扶上位。
	ActionPromoteSubstitute RegistrationAction = "promote-substitute"
	// 以下三个是审核动作（波 L）：低段位赛要人工过队长的报名材料。
	// 审核维度独立于名额口径：approve 才占位、reject 释放占位、request-info 不动占位。
	// 旧客户端的 review-reject 统一按退回修改处理，历史 rejected 记录保留。
	// 需手动确定名单的赛事中，审核通过只获得入选资格。
	ActionReviewApprove     RegistrationAction = "review-approve"
	ActionReviewReject      RegistrationAction = "review-reject"
	ActionReviewRequestInfo RegistrationAction = "review-request-info"
	// 以下两个是圈定动作（波 P23 池化报名）：报名先进池子（pending），
	// 管理员事后圈名单——select 进名单（分配器判位，满了落候补）、
	// bench 移回池子（释放名额，候补自动递补）。防炸鱼就是「先别选那支高分队」。
	ActionSelect RegistrationAction = "select"
	ActionBench  RegistrationAction = "bench"
)

// 后台报名操作的通知类型。
//
// 为什么不直接在 notification.go 的常量表里加：那份清单归别处维护，这里只声明本文件用到的两个新值。
// 取值沿用 "registration_*" 前缀，前端通知铃铛对未知类型会原样回显（不会错标成别的类型），
// 后续在铃铛的类型字典里补两条中文即可。
const (
	notifyRegistrationDisqualified = "registration_disqualified"        // 后台取消资格
	notifyRegistrationWithdrawn    = "registration_withdrawn"           // 后台移出报名
	notifyRegistrationReviewAppr   = "registration_review_approved"     // 审核通过
	notifyRegistrationReviewInfo   = "registration_review_info_request" // 退回修改
	notifyRegistrationSelected     = "registration_selected"            // 圈进名单（波 P23）
	notifyRegistrationBenched      = "registration_benched"             // 移回池子（波 P23）
)

// registrationActionNoteMax 是备注的字符上限。
//
// 备注会原样拼进站内通知正文（notificationBodyMax = 280 字），这里先收窄：
// 让「工作人员的说明」整段可见，而不是被截断成半句话。
const registrationActionNoteMax = 120

// normalizeRegistrationAction 校验动作取值，容忍大小写与首尾空白。
// 返回中文错误：这句话会直接回给后台前端，运营看得懂才有意义。
func normalizeRegistrationAction(raw string) (RegistrationAction, error) {
	action := RegistrationAction(strings.ToLower(strings.TrimSpace(raw)))
	switch action {
	case ActionReviewReject:
		return ActionReviewRequestInfo, nil
	case ActionDisqualify, ActionWithdraw, ActionRestore, ActionPromoteSubstitute,
		ActionReviewApprove, ActionReviewRequestInfo,
		ActionSelect, ActionBench:
		return action, nil
	default:
		return "", BadRequest("未知的报名操作：%s（可选 disqualify / withdraw / restore / promote-substitute / review-approve / review-reject / review-request-info / select / bench）", strings.TrimSpace(raw))
	}
}

// RegistrationActionLabel 返回动作的中文名。
// handler 拼审计摘要、前端提示都复用它，避免同一个动作在两处写成不同的中文。
func RegistrationActionLabel(action RegistrationAction) string {
	switch action {
	case ActionDisqualify:
		return "取消资格"
	case ActionWithdraw:
		return "移出报名"
	case ActionRestore:
		return "恢复报名"
	case ActionPromoteSubstitute:
		return "替补顶上"
	case ActionReviewApprove:
		return "审核通过"
	case ActionReviewReject, ActionReviewRequestInfo:
		return "退回修改"
	case ActionSelect:
		return "入选名单"
	case ActionBench:
		return "移回池子"
	default:
		return string(action)
	}
}

func validateRegistrationNote(action RegistrationAction, note string) error {
	if len([]rune(note)) > registrationActionNoteMax {
		return BadRequest("备注最多 %d 个字符", registrationActionNoteMax)
	}
	if strings.TrimSpace(note) == "" {
		switch action {
		case ActionReviewRequestInfo, ActionReviewReject:
			return BadRequest("请填写退回原因，说明需要修改的内容")
		case ActionDisqualify:
			return BadRequest("请填写取消资格的原因")
		}
	}
	return nil
}

// registrationStatusLabel 把报名状态翻成中文，只用于错误与提示文案。
func registrationStatusLabel(status model.RegistrationStatus) string {
	switch status {
	case model.RegPending:
		// 波 P23：池化报名后 pending 的语义是「在池子等圈定」，
		// 审核闸赛事的 pending 也在池子里（审核只是附加维度）。
		return "在池子"
	case model.RegConfirmed:
		return "已确认"
	case model.RegWaitlist:
		return "候补中"
	case model.RegDisqualified:
		return "已取消资格"
	case model.RegWithdrawn:
		return "已退赛"
	default:
		return string(status)
	}
}

// planRegistrationTransition 计算一次状态迁移的落点。
//
// 返回值：
//   - next：迁移后的目标状态；
//   - needSlotCheck：这次迁移是否需要重新向名额系统要位置（只有 restore 需要）；
//   - err：业务错误，直接映射 HTTP 状态码。
//
// 三条规则刻意写得很直白：
//  1. disqualify / withdraw 是「单向」动作，除了已经处在目标状态（409，避免误点两次）以外都放行；
//  2. restore 只接 withdrawn / disqualified：pending 还没审、confirmed 本来就占着名额、
//     waitlist 还在队列里，恢复它们都没有语义，一律 409；
//  3. restore 的目标取决于名额：capacity > 0 且已满则进候补，否则回正选。
//     capacity <= 0 按「不限名额」处理 —— 历史数据里 MaxTeams 可能是 0，
//     那种情况下把人卡进候补比放进来更糟。
func planRegistrationTransition(
	current model.RegistrationStatus,
	action RegistrationAction,
	confirmedCount, capacity int,
) (next model.RegistrationStatus, needSlotCheck bool, err error) {
	switch action {
	case ActionDisqualify:
		if current == model.RegDisqualified {
			return current, false, Conflict("该报名已经是「已取消资格」状态，无需重复操作")
		}
		return model.RegDisqualified, false, nil

	case ActionWithdraw:
		if current == model.RegWithdrawn {
			return current, false, Conflict("该报名已经是「已退赛」状态，无需重复操作")
		}
		return model.RegWithdrawn, false, nil

	case ActionRestore:
		switch current {
		case model.RegWithdrawn, model.RegDisqualified:
			// 合法起点，落到下面按名额决定去向。
		default:
			return current, false, Conflict(
				"只有已退赛或已取消资格的报名可以恢复（当前状态：%s）",
				registrationStatusLabel(current),
			)
		}
		if capacity > 0 && confirmedCount >= capacity {
			return model.RegWaitlist, true, nil
		}
		return model.RegConfirmed, true, nil

	case ActionPromoteSubstitute:
		// 替补本身必须在「报名有效」的三种状态里；已退赛 / 已取消资格的替补没有顶上的语义。
		switch current {
		case model.RegPending, model.RegConfirmed, model.RegWaitlist:
		default:
			return current, false, Conflict(
				"只有待审核 / 已确认 / 候补中的替补可以顶上（当前状态：%s）",
				registrationStatusLabel(current),
			)
		}
		// 名额交给分配器实时判：正队没腾出位置就是满的，Reserve 会回 waitlist / 满。
		return current, true, nil

	case ActionSelect:
		// 波 P23 圈定：池子里 / 候补里的队进最终名单。名额同样交给分配器实时判
		// （满了落候补），plan 只负责把非法起点拦在门外。
		switch current {
		case model.RegPending, model.RegWaitlist:
		default:
			return current, false, Conflict(
				"只有池子里或候补中的报名可以入选名单（当前状态：%s）",
				registrationStatusLabel(current),
			)
		}
		return model.RegConfirmed, true, nil

	case ActionBench:
		// 波 P23 圈定：正选 / 候补移回池子。释放名额走 removing 分支
		// （正选被移会触发候补自动递补），plan 这里不碰分配器。
		switch current {
		case model.RegConfirmed, model.RegWaitlist:
		default:
			return current, false, Conflict(
				"只有已确认或候补中的报名可以移回池子（当前状态：%s）",
				registrationStatusLabel(current),
			)
		}
		return model.RegPending, false, nil

	default:
		return current, false, BadRequest("未知的报名操作")
	}
}

// countConfirmedRegistrations 统计某场赛事当前的已确认队伍数。
// 波 P24 起只数非单人：单人报名抢 SoloCap、队伍报名抢公开队伍名额，
// 两套名额各数各的——不然单人满员后队伍圈定会被单人正选顶死进候补。
// 用 COUNT 而不是读分配器快照：判定的基准必须是「数据库里真实的状态」，
// 分配器只是它的运行期镜像，服务重启后还要靠数据库重建。
func (s *Service) countConfirmedRegistrations(tournamentID string) (int, error) {
	var count int64
	err := s.DB.Model(&model.Registration{}).
		Where("tournament_id = ? AND status = ? AND solo = ?", tournamentID, model.RegConfirmed, false).
		Count(&count).Error
	return int(count), err
}

// AdminRegistrationAction 是后台对单条报名的状态调整（取消资格 / 移出报名 / 恢复）。
//
// 时序与选手侧 WithdrawFromTournament 保持一致：先动名额系统、再落数据库、最后补通知与广播。
// 这样做的原因是名额系统（Redis Lua）才是容量的唯一裁判，
// 如果先改数据库再发现名额系统不可用，就会留下「库里说移出、Redis 里还占着位置」的脏状态。
func (s *Service) AdminRegistrationAction(actor *model.User, registrationID, action, note string) (*AdminRegistrationView, error) {
	if err := s.RequireAdminAccess(actor); err != nil {
		return nil, err
	}
	return s.adminRegistrationAction(actor, registrationID, action, note)
}

// adminRegistrationAction 是去掉后台闸的核：/api/organizer/* 的队长通道在
// 路由层用「赛事归属 + captain.tournaments.manage」把过关后才进这里（波 P7）。
func (s *Service) adminRegistrationAction(actor *model.User, registrationID, action, note string) (*AdminRegistrationView, error) {
	normalized, err := normalizeRegistrationAction(action)
	if err != nil {
		return nil, err
	}
	note = strings.TrimSpace(note)
	if err := validateRegistrationNote(normalized, note); err != nil {
		return nil, err
	}

	registrationID = strings.TrimSpace(registrationID)
	if registrationID == "" {
		return nil, NotFound("报名不存在")
	}
	var reg model.Registration
	err = s.DB.Preload("Team").First(&reg, "id = ?", registrationID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, NotFound("报名不存在")
	}
	if err != nil {
		return nil, err
	}

	t, err := s.loadTournament(reg.TournamentID)
	if err != nil {
		return nil, err
	}
	// 赛事结束后名次与积分已经封存，再改报名只会让榜单和名单对不上。
	if t.Status == model.TStatusFinished {
		return nil, Conflict("已结束的赛事不能再调整报名")
	}
	if reg.Status == model.RegDisqualified {
		if normalized != ActionRestore {
			return nil, Conflict("该队已被取消本场资格，仅可由管理员恢复报名")
		}
		if err := s.RequirePermissionForUser(actor, PermRegistrationsManage); err != nil {
			return nil, err
		}
	}

	// 单条、批量和主办人通道共用这条审核与入选校验路径。
	if isReviewRegistrationAction(normalized) {
		return s.applyRegistrationReview(actor, t, &reg, normalized, note)
	}
	if err := checkRegistrationSeatAction(t, &reg, normalized); err != nil {
		return nil, err
	}

	// 审核动作（波 L）不走 planRegistrationTransition：名额后果由审核语义自己定
	// （approve 占位 / reject 释放 / request-info 不动），单独一条路径更清楚。
	if isReviewRegistrationAction(normalized) {
		return s.applyRegistrationReview(actor, t, &reg, normalized, note)
	}

	confirmedCount, err := s.countConfirmedRegistrations(t.ID)
	if err != nil {
		return nil, err
	}
	next, needSlotCheck, err := planRegistrationTransition(reg.Status, normalized, confirmedCount, publicTeamCapacity(t))
	if err != nil {
		return nil, err
	}

	// 资格未通过的报名恢复后必须先审核。战队名单尚未公布时，恢复只回到待选区。
	if normalized == ActionRestore && ((usesTeamRoster(t) && t.RosterPublishedAt == nil) || !registrationEligibleForSelection(t, &reg)) {
		next, needSlotCheck = model.RegPending, false
	}

	// 波 P25：solo / mixed 形态的 select / restore 不走分配器——单人不进分配器，
	// 混合形态队伍与单人共用总人数池，容量按数据库数实时判：
	// 队伍占 3 人、单人占 1 人，塞得下进正选、塞不下落候补。
	if needSlotCheck && (normalized == ActionSelect || normalized == ActionRestore) && entryModeOf(t) != EntryTeams {
		teamConfirmed, soloConfirmed, err := confirmedEntryBreakdown(s, t.ID)
		if err != nil {
			return nil, err
		}
		cost := 1
		if !reg.Solo {
			cost = 3
		}
		used := usedEntryCapacity(t, teamConfirmed, soloConfirmed)
		if used+cost <= entryPublicCapacity(t) {
			next = model.RegConfirmed
		} else {
			next = model.RegWaitlist
		}
		needSlotCheck = false
	}

	previous := reg.Status
	// 波 P23 select：候补队列里的队先摘出队列再要位——Reserve 对已注册的队伍
	// 是幂等返回既有状态，不先摘掉，名额空出来它也升不上正选。
	if normalized == ActionSelect && previous == model.RegWaitlist && !reg.Solo && s.Alloc != nil {
		if _, allocErr := s.Alloc.Remove(s.ctx(), t.ID, reg.TeamID); allocErr != nil && !errors.Is(allocErr, lobby.ErrNotRegistered) {
			return nil, E(500, "allocator_error", "名额系统繁忙，请稍后重试")
		}
	}

	// restore / select 是「把队伍重新塞回名额系统」的动作。
	// 先让分配器原子判位，再用它的结论覆盖 plan 的结果：
	// plan 看的是数据库快照，分配器看的是实时容量，两者冲突时以能真正防止超卖的一方为准。
	slotReserved := false
	if needSlotCheck && s.Alloc != nil {
		outcome, allocErr := s.Alloc.Reserve(s.ctx(), t.ID, reg.TeamID, publicTeamCapacity(t))
		if allocErr != nil {
			return nil, E(500, "allocator_error", "名额系统繁忙，请稍后重试")
		}
		slotReserved = true
		if outcome.Status == lobby.StatusWaitlist {
			next = model.RegWaitlist
		} else {
			next = model.RegConfirmed
		}
	}

	// 原来占着位置的队伍被移出时必须通知名额系统：
	// 正选被移出会触发候补自动递补，候补被移出则只是从队列里摘掉（不会递补）。
	// 波 P25：mixed 形态的队位也不走分配器（总人数池），释放走统一递补。
	promoted := ""
	allocReleased := false
	occupiedSlot := previous == model.RegConfirmed || previous == model.RegWaitlist
	// bench（移回池子）与判罚移出同一性质：正选被移同样触发候补自动递补。
	releasing := next == model.RegDisqualified || next == model.RegWithdrawn || normalized == ActionBench
	if occupiedSlot && releasing && !reg.Solo && entryModeOf(t) == EntryTeams && s.Alloc != nil {
		teamID, allocErr := s.Alloc.Remove(s.ctx(), t.ID, reg.TeamID)
		if allocErr != nil && !errors.Is(allocErr, lobby.ErrNotRegistered) {
			return nil, E(500, "allocator_error", "名额系统繁忙，请稍后重试")
		}
		promoted = teamID
		allocReleased = true
	}
	// 位释放（波 P24/P25）：单人位与 mixed 队位不走分配器，候补队列统一递补
	// （按提交顺序，塞得下谁算谁）。
	if (reg.Solo || entryModeOf(t) == EntryMixed) && occupiedSlot && releasing {
		if promotedID := s.promoteNextRegistration(t, reg.ID); promotedID != "" {
			promoted = promotedID
		}
	}

	// 候补位次先置 0，事务提交后统一重排。
	updates := map[string]any{"status": next, "waitlist_pos": 0}
	// 工作人员备注（波 M5）：移出 / 取消资格 / 恢复这类非审核动作也允许带备注，
	// 写进 review_note 让队长面板能显示「移出说明」；通知与判罚账本各自还会再带一份。
	if note != "" || normalized == ActionWithdraw || normalized == ActionRestore {
		updates["review_note"] = note
	}
	// 替补顶上同时把赛位翻回正赛：名额已经向分配器要到，slot 留在 substitute
	// 会让列表继续显示「替补」且下次 promote 再白要一次位置。
	if normalized == ActionPromoteSubstitute {
		updates["slot"] = model.RegSlotMain
	}

	if err := s.DB.Transaction(func(tx *gorm.DB) error {
		result := tx.Model(&model.Registration{}).Where("id = ? AND status = ? AND updated_at = ?", reg.ID, previous, reg.UpdatedAt).Updates(updates)
		if result.Error == nil && result.RowsAffected == 0 {
			return Conflict("报名已变更，请刷新后重新操作")
		}
		return result.Error
	}); err != nil {
		// 事务失败就把刚才对名额系统做的改动倒回去，尽量不留半截状态。
		// 补偿本身也只尽力而为：真正的一致性由下次 HydrateFromDB 兜底。
		if s.Alloc != nil {
			if slotReserved {
				_, _ = s.Alloc.Remove(s.ctx(), t.ID, reg.TeamID)
			} else if occupiedSlot && releasing {
				_, _ = s.Alloc.Reserve(s.ctx(), t.ID, reg.TeamID, publicTeamCapacity(t))
			}
		}
		return nil, ErrFromDB(err, "更新报名状态失败")
	}

	reg.Status = next
	reg.WaitlistPos = 0

	// 事务提交后再补副作用：递补、候补重排、缓存失效、通知、SSE 广播。
	// 任何一项失败都不该把已经落库的状态回滚，所以全部走「尽力而为 + 内部记日志」。
	if promoted != "" {
		s.markPromoted(t.ID, promoted, time.Now().UTC())
	}
	// 波 P115.1d 填池：Alloc.Remove 只补候补队列那一位，腾出的空位还按提交顺序
	// 从池子里补满——否则踢 4 支只补得回 1 支（候补队列只有 1 个人），剩下 3 席
	// 干等赛管回名单页手勾。名单已公布时 fillRegistrationPool 自己会退让。
	if allocReleased {
		s.fillRegistrationPool(t)
	}
	// 候补位次是队列的镜面：只要这次操作动了队列（恢复进候补、从候补里摘人、
	// bench 正选触发递补），就要按分配器的真实顺序重排一次，
	// 否则列表里会出现两个「第 2 位」。
	if next == model.RegWaitlist || (previous == model.RegWaitlist && releasing) || promoted != "" || reg.Solo {
		s.syncWaitlistPositions(t.ID)
	}
	s.InvalidateTournaments(t.ID)
	s.notifyRegistrationAction(t, &reg, normalized, next, note)
	s.publishTournament(t.ID)

	// 判罚总账：取消资格 / 移出报名是「对这支队发生过的惩罚」，记进统一时间线。
	// 为什么不在这里处理 restore：撤销判罚必须留下「谁撤的、什么时候撤」，
	// 那是后台的显式动作（AdminRevokePenalty），不能由一次恢复报名自动抹掉事实。
	// 写账失败只记日志，绝不回滚上面已经提交的报名状态 —— 名额系统也已经动过了。
	switch normalized {
	case ActionDisqualify, ActionWithdraw:
		penaltyType := model.PenaltyWithdraw
		if normalized == ActionDisqualify {
			penaltyType = model.PenaltyDisqualify
		}
		_ = s.recordPenalty(actor, PenaltyInput{
			Type:         penaltyType,
			TournamentID: t.ID,
			TeamID:       reg.TeamID,
			Reason:       note,
		})
	}

	return s.adminRegistrationView(t, &reg), nil
}

// adminRegistrationView 取回调整后的最新视图。
//
// 优先复用 AdminRegistrations 里那一条：它与后台列表用的是同一个组装函数
// （含阵容、QQ、积分名次），前端拿到后可以直接替换列表行，不会出现两套字段。
func (s *Service) adminRegistrationView(t *model.Tournament, reg *model.Registration) *AdminRegistrationView {
	views, err := s.AdminRegistrations(t.ID)
	if err == nil {
		for _, view := range views {
			if view.ID == reg.ID {
				return view
			}
		}
	}
	// 兜底：列表刚写成功就查不到属于异常情况，这时按相同结构手工拼一条，
	// 至少让前端能正常关闭对话框，而不是白屏等一个 500。
	rv := s.registrationView(reg, true)
	return &AdminRegistrationView{
		RegistrationView:    *rv,
		TournamentID:        t.ID,
		TournamentTitle:     t.Title,
		RosterVerifications: s.rosterVerifyBriefs(rv.Roster),
	}
}

// BulkFailure 是批量动作里单条失败的记录。
//
// 只带 id 与一句人话：批量操作的失败原因千差万别（已结束、状态冲突、名额系统繁忙），
// 前端要做的只是把它们列进「以下 N 条没处理成功」的清单，不需要错误码分级。
type BulkFailure struct {
	ID      string `json:"id"`
	Message string `json:"message"`
}

// registrationBulkMax 是一次批量动作能处理的最大条数。
//
// 为什么设上限：每条都要动一次名额系统（Redis）并各自重排候补、写通知、广播 SSE，
// 100 条大约是一次运营自查的合理批量；再大就会把一次 HTTP 请求拖成十几秒，
// 前端超时后重试又会对同一批数据重复施压。
const registrationBulkMax = 100

// normalizeRegistrationIDs 清洗批量动作的 id 列表：去空、去重、查上限。
//
// 为什么先去重再判上限：运营从列表里勾选时很难避免重复（翻页后重新勾、Ctrl+A 再补选），
// 去重后的条数才是「真正要处理几支队伍」，用它判上限才不会误伤。
func normalizeRegistrationIDs(ids []string) ([]string, error) {
	unique := make([]string, 0, len(ids))
	seen := make(map[string]bool, len(ids))
	for _, raw := range ids {
		id := strings.TrimSpace(raw)
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		unique = append(unique, id)
	}
	if len(unique) == 0 {
		return nil, BadRequest("请至少选择一条报名")
	}
	if len(unique) > registrationBulkMax {
		return nil, BadRequest("一次最多处理 %d 条", registrationBulkMax)
	}
	return unique, nil
}

// bulkFailureMessage 把单条失败的错误翻成可以直接展示的文案。
//
// 业务错误（*AppError）自带中文原因，原样透出；
// 其它错误一律换成通用话术 —— 数据库/驱动层的原始报错既看不懂，也不该出现在运营界面。
func bulkFailureMessage(err error) string {
	if err == nil {
		return ""
	}
	var appErr *AppError
	if errors.As(err, &appErr) && appErr.Message != "" {
		return appErr.Message
	}
	return "处理失败，请稍后重试"
}

// AdminRegistrationBulkAction 对多条报名执行同一个动作（取消资格 / 移出报名 / 恢复）。
//
// 为什么逐条复用 AdminRegistrationAction，而不是拼一条 UPDATE ... WHERE id IN (...)：
// 每条报名背后都有名额系统的原子判位、候补自动递补、队列重排、站内通知与 SSE 广播。
// 批量 UPDATE 会把这些副作用全部跳过，留下「库里说移出了、Redis 里还占着位置」的脏状态，
// 比分 100 次快几秒重要得多。
//
// 失败语义：单条失败不中断整批（运营最怕「处理到第 7 条报错，前 6 条到底改没改」），
// 失败条目以 {id, message} 回传；全部失败时依然返回 nil error + 非空 failed，
// 由 handler 决定回 200 还是 409 之外的文案 —— 服务层不替前端做这个决定。
func (s *Service) AdminRegistrationBulkAction(
	actor *model.User,
	ids []string,
	action, note string,
) (applied []*AdminRegistrationView, failed []BulkFailure, err error) {
	if err := s.RequireAdminAccess(actor); err != nil {
		return nil, nil, err
	}
	return s.adminRegistrationBulkAction(actor, ids, action, note)
}

// adminRegistrationBulkAction 是去掉后台闸的核，队长通道逐条归属校验后进这里。
func (s *Service) adminRegistrationBulkAction(
	actor *model.User,
	ids []string,
	action, note string,
) (applied []*AdminRegistrationView, failed []BulkFailure, err error) {
	unique, err := normalizeRegistrationIDs(ids)
	if err != nil {
		return nil, nil, err
	}
	// 动作与备注先整体校验一次。
	// 否则 100 条都带同一条超长备注时，要跑到最后一条才炸 —— 那时前 99 条已经落库，
	// 「整批失败但数据改了」是最难跟运营解释的状态。
	normalized, err := normalizeRegistrationAction(action)
	if err != nil {
		return nil, nil, err
	}
	note = strings.TrimSpace(note)
	if err := validateRegistrationNote(normalized, note); err != nil {
		return nil, nil, err
	}

	applied = make([]*AdminRegistrationView, 0, len(unique))
	failed = make([]BulkFailure, 0)
	for _, id := range unique {
		view, itemErr := s.adminRegistrationAction(actor, id, action, note)
		if itemErr != nil {
			failed = append(failed, BulkFailure{ID: id, Message: bulkFailureMessage(itemErr)})
			continue
		}
		applied = append(applied, view)
	}
	return applied, failed, nil
}

// notifyRegistrationAction 给队长写一条站内通知，说明「谁的报名被怎么处理了、为什么」。
//
// 通知失败只记日志（notify 的语义），绝不影响已经落库的状态。
// 报名被取消/移出、队伍被恢复，都必须让队长第一时间知道：
// 否则选手只会在比赛开始前才发现自己「不见了」。
func (s *Service) notifyRegistrationAction(
	t *model.Tournament,
	reg *model.Registration,
	action RegistrationAction,
	next model.RegistrationStatus,
	note string,
) {
	if t == nil || reg == nil {
		return
	}
	captainID := s.teamCaptainID(reg.TeamID)
	if captainID == "" {
		return
	}
	// 波 P：取消资格 / 移出报名是「通知全隊」——队长可能不在，队里队员也得知道
	// 自己的报名被动了，否则比赛开始前才会发现人不见了；
	// 波 P23：bench（移回池子）同性质，也发全隊；
	// 替补顶上 / 恢复 / 入选是好事，队长知道就够。
	recipients := []string{captainID}
	if action == ActionDisqualify || action == ActionWithdraw || action == ActionBench {
		recipients = s.teamMemberUserIDs(reg.TeamID)
	}
	link := "/tournaments/" + t.ID
	prefix := "「" + t.Title + "」"

	var notifType, title, body string
	switch {
	case action == ActionDisqualify:
		notifType = notifyRegistrationDisqualified
		title = "报名资格已取消"
		body = prefix + "的参赛资格已被取消，本队无法重新报名本场赛事。"
	case action == ActionWithdraw:
		notifType = notifyRegistrationWithdrawn
		title = "报名已被移出"
		body = prefix + "的报名已被工作人员移出。报名期间，队长可重新提交报名。"
	case action == ActionSelect:
		if next == model.RegConfirmed {
			notifType = notifyRegistrationSelected
			title = "已入选参赛名单"
			body = prefix + "的报名已被工作人员圈进参赛名单，开赛前 5 分钟可在赛事页查看房间码。"
		} else {
			notifType = NotifyWaitlist
			title = "已进候补"
			body = prefix + "的报名已入选，当前名额已满，队伍进入候补队列，有正选退出时自动递补。"
		}
	case action == ActionBench:
		notifType = notifyRegistrationBenched
		title = "报名已移回池子"
		body = prefix + "的报名已被工作人员移回报名池，等待重新圈定；有说明见下。"
	case action == ActionPromoteSubstitute:
		notifType = NotifyPromoted
		title = "替补已顶上"
		body = prefix + "的替补赛位已晋升为正赛，队伍接管正赛名额。"
	case next == model.RegPending:
		notifType = NotifyRegistration
		title = "报名已恢复"
		body = prefix + "的报名已恢复，参赛资格及最终名单以赛事组确认为准。"
	case next == model.RegWaitlist:
		notifType = NotifyWaitlist
		title = "报名已恢复（候补）"
		body = prefix + "的报名已恢复，当前名额已满，队伍进入候补队列。"
	default:
		notifType = NotifyPromoted
		title = "报名已恢复"
		body = prefix + "的报名已恢复为正选，开赛前 5 分钟可在赛事页查看房间码。"
	}
	if note != "" {
		body += "工作人员说明：" + note
	}
	for _, userID := range recipients {
		s.notify(userID, notifType, title, body, link)
	}
}

// isReviewRegistrationAction 判断是不是波 L 的三个审核动作。
func isReviewRegistrationAction(action RegistrationAction) bool {
	switch action {
	case ActionReviewApprove, ActionReviewRequestInfo:
		return true
	default:
		return false
	}
}

// registrationEligibleForSelection 只判断审核资格，报名状态、赛位类型和容量由入选操作另行校验。
// 开了审核的赛事不能跳过空状态的历史记录，关掉审核也不能把已驳回的报名直接转正。
func registrationEligibleForSelection(t *model.Tournament, reg *model.Registration) bool {
	return reg.ReviewStatus == model.RegReviewApproved || (!t.ReviewRequired && reg.ReviewStatus == "")
}

func checkRegistrationSeatAction(t *model.Tournament, reg *model.Registration, action RegistrationAction) error {
	switch action {
	case ActionSelect, ActionBench, ActionPromoteSubstitute:
		if usesTeamRoster(t) && t.RosterPublishedAt == nil {
			return Conflict("请在参赛名单中勾选正选战队，保存后统一公布")
		}
		if action != ActionBench && !registrationEligibleForSelection(t, reg) {
			return Conflict("该报名尚未通过审核，不能入选")
		}
	}
	return nil
}

// applyRegistrationReview 手动定名单的战队赛事只更新审核结果，已入选的正选、候补补交材料时保留原席位。
func (s *Service) applyRegistrationReview(
	actor *model.User,
	t *model.Tournament,
	reg *model.Registration,
	action RegistrationAction,
	note string,
) (*AdminRegistrationView, error) {
	switch reg.Status {
	case model.RegPending, model.RegConfirmed, model.RegWaitlist:
	default:
		return nil, Conflict("只有有效报名可以审核，请先恢复报名")
	}
	var reviewStatus string
	switch action {
	case ActionReviewApprove:
		reviewStatus = model.RegReviewApproved
	case ActionReviewRequestInfo:
		reviewStatus = model.RegReviewInfoRequests
	default:
		return nil, BadRequest("未知的审核操作")
	}

	if action == ActionReviewRequestInfo && strings.TrimSpace(note) == "" {
		return nil, BadRequest("退回修改必须写备注，告诉队长改什么")
	}

	// 若队长同时退赛或重交材料，不要把旧材料的审核结果写到新报名上。
	now := time.Now().UTC()
	updates := map[string]any{
		"reviewed_by":            actor.ID,
		"reviewed_at":            now,
		"review_note":            note,
		"review_status":          reviewStatus,
		"metal_auto_approved":    false,
		"green_auto_approved":    false,
		"manual_review_required": action == ActionReviewRequestInfo,
	}
	// 波 P115.1 两半都要：
	//   · 官方战队赛（usesTeamRoster）——原来被 !usesTeamRoster 整个排除在外，于是
	//     正选只能靠赛管在参赛名单页手勾；现在审核通过也判位，用 seatFormEligible
	//     卡形态（名单已公布就不判，那之后是后台那排手动动作的活）。
	//   · 社区赛 / 单人 / 混合——沿用老规则，审核通过直接向分配器要位。
	//     api-e2e 9.6 那场 CSV 夹具赛是 kind=community，正踩这一半。
	// 用 seatFormEligible 而不是 seatEligible：这次动作正在写 approved，
	// reg.ReviewStatus 此刻还是 pending，材料这一半由动作自己保证。
	// 容量口径统一走 publicTeamCapacity，跟名单页的 Capacity、restore 的
	// planRegistrationTransition 一致，不再各数各的 MaxTeams。
	reserve := action == ActionReviewApprove && reg.Status == model.RegPending && s.Alloc != nil &&
		(!usesTeamRoster(t) || seatFormEligible(t, reg))
	next, position := reg.Status, reg.WaitlistPos
	if reserve {
		outcome, err := s.Alloc.Reserve(s.ctx(), t.ID, reg.TeamID, publicTeamCapacity(t))
		if err != nil {
			return nil, E(500, "allocator_error", "名额系统繁忙，请稍后重试")
		}
		next, position = model.RegConfirmed, 0
		if outcome.Status == lobby.StatusWaitlist {
			next, position = model.RegWaitlist, outcome.WaitlistPos
		}
		updates["status"], updates["waitlist_pos"] = next, position
	}
	result := s.DB.Model(&model.Registration{}).
		Where("id = ? AND status = ? AND updated_at = ?", reg.ID, reg.Status, reg.UpdatedAt).
		Updates(updates)
	if result.Error != nil {
		if reserve {
			_, _ = s.Alloc.Remove(s.ctx(), t.ID, reg.TeamID)
		}
		return nil, ErrFromDB(result.Error, "更新审核状态失败")
	}
	if result.RowsAffected == 0 {
		if reserve {
			// 可能已被其他审核员占位，按数据库的最新名单恢复，不能直接移除。
			s.rebuildAllocator(s.ctx(), t.ID)
		}
		return nil, Conflict("报名记录已变更，请刷新后重新核对")
	}

	reg.ReviewStatus, reg.ReviewNote = reviewStatus, note
	reg.MetalAutoApproved, reg.GreenAutoApproved, reg.ManualReviewRequired = false, false, action == ActionReviewRequestInfo
	reg.ReviewedBy, reg.ReviewedAt = actor.ID, &now
	if reserve {
		reg.Status, reg.WaitlistPos = next, position
		s.syncWaitlistPositions(t.ID)
		s.maybeCloseRegistrationFull(t)
	}
	s.InvalidateTournaments(t.ID)
	s.publishTournament(t.ID)
	s.notifyRegistrationReview(t, reg, action, note)
	return s.adminRegistrationView(t, reg), nil
}

// notifyRegistrationReview 把审核结果通知队长：通过 / 退回修改。
func (s *Service) notifyRegistrationReview(
	t *model.Tournament,
	reg *model.Registration,
	action RegistrationAction,
	note string,
) {
	if t == nil || reg == nil {
		return
	}
	captainID := s.teamCaptainID(reg.TeamID)
	if captainID == "" {
		return
	}
	// 波 P：审核驳回通知全隊（同移出报名的理由——队员也要知道自己被驳了）；
	// 通过 / 要求补充材料是队长经手的材料流，队长知道就够。
	recipients := []string{captainID}
	if action == ActionReviewReject {
		recipients = s.teamMemberUserIDs(reg.TeamID)
	}
	link := "/tournaments/" + t.ID
	prefix := "「" + t.Title + "」"

	var notifType, title, body string
	switch action {
	case ActionReviewApprove:
		notifType = notifyRegistrationReviewAppr
		title = "报名审核通过"
		body = prefix + "的报名材料已通过审核。"
		if reg.Status == model.RegPending || (usesTeamRoster(t) && t.RosterPublishedAt == nil) {
			body += "请等待赛事组确定正选及候补名单。"
		} else if reg.Status == model.RegWaitlist {
			body += "当前为候补，递补后另行通知。"
		} else if reg.Status == model.RegConfirmed && reg.Slot != model.RegSlotSubstitute {
			body += "队伍已在正选名单中。"
		}
	default:
		notifType = notifyRegistrationReviewInfo
		title = "报名已退回修改"
		body = prefix + "的报名已退回，请队长在报名截止前按说明修改后重新提交。"
	}
	if note != "" {
		body += "工作人员说明：" + note
	}
	for _, userID := range recipients {
		s.notify(userID, notifType, title, body, link)
	}
}

// teamMemberUserIDs 返回一支战队的全部成员用户 id（队长在前、队员在后、去重）。
//
// 取消资格 / 移出报名的通知发全队，队长可能不在，
// 队里队员不知道自己的报名被动了，就会在比赛开始前到房间码才发现人不见了。
// 查成员失败时退化成只带队长，调用方按「空列表短路」兜底。
func (s *Service) teamMemberUserIDs(teamID string) []string {
	ids := make([]string, 0, 8)
	seen := map[string]bool{}
	if captainID := s.teamCaptainID(teamID); captainID != "" {
		ids = append(ids, captainID)
		seen[captainID] = true
	}
	var rows []model.TeamMember
	if err := s.DB.Where("team_id = ?", teamID).Find(&rows).Error; err != nil {
		return ids
	}
	for _, row := range rows {
		if row.UserID != "" && !seen[row.UserID] {
			seen[row.UserID] = true
			ids = append(ids, row.UserID)
		}
	}
	return ids
}

// normalizeRegistrationSlot 清洗赛位类型：空串按正赛处理（老调用方不传 slot）。
func normalizeRegistrationSlot(raw string) (string, error) {
	slot := strings.ToLower(strings.TrimSpace(raw))
	if slot == "" {
		return model.RegSlotMain, nil
	}
	switch slot {
	case model.RegSlotMain, model.RegSlotSubstitute:
		return slot, nil
	default:
		return "", BadRequest("未知赛位类型：%s（可选 main / substitute）", strings.TrimSpace(raw))
	}
}

// AdminRegisterTeam 是后台手动添加战队。需手动确认战队名单的赛事在公布前只添加到待选区。
// 其他场景直接判位，替补赛位仍然单列。
func (s *Service) AdminRegisterTeam(actor *model.User, tournamentID, teamID, slot string) (*AdminRegistrationView, error) {
	if err := s.RequirePermissionForUser(actor, PermRegistrationsManage); err != nil {
		return nil, err
	}
	return s.adminRegisterTeam(actor, tournamentID, teamID, slot)
}

// adminRegisterTeam 是去掉权限闸的核：队长通道用赛事归属校验换掉
// registrations.manage（波 P7），名额闸 / 复活分支 / 通知副作用全走同一条路。
func (s *Service) adminRegisterTeam(actor *model.User, tournamentID, teamID, slot string) (*AdminRegistrationView, error) {
	if actor == nil || strings.TrimSpace(actor.ID) == "" {
		return nil, Unauthorized("请先登录")
	}
	t, err := s.loadTournament(tournamentID)
	if err != nil {
		return nil, err
	}
	teamID = strings.TrimSpace(teamID)
	if teamID == "" {
		return nil, BadRequest("请选择要添加的战队")
	}
	slotName, slotErr := normalizeRegistrationSlot(slot)
	if slotErr != nil {
		return nil, slotErr
	}
	var team model.Team
	if err := s.DB.Preload("Members.User").First(&team, "id = ?", teamID).Error; err != nil {
		return nil, NotFound("战队不存在")
	}

	ids := make([]string, 0, len(team.Members))
	for _, member := range team.Members {
		ids = append(ids, member.UserID)
	}
	// 波 P16：开了雇佣兵的赛事，后台添加 / 受邀 / 自动报名三条路也要把本队生效中的
	// 雇佣兵（最多 2 名）并进初始阵容——以前这里只拿队员建 roster，队长临时加的
	// 雇佣兵全丢在名单外。按 UserID 排序取，保证每次加进来的是同一批人。
	var mercMap map[string]*model.User
	if t.MercenaryEnabled {
		if mercMap, err = s.activeMercenaryUsers(team.ID); err != nil {
			mercMap = nil
		}
	}
	ids = append(ids, sortedMercenaryIDs(mercMap, maxMercenariesPerRoster)...)
	roster, rosterErr := rosterFromPlayers(&team, ids, mercMap)
	if rosterErr != nil {
		// 人数闸是运营判断：不够也先收进名单，roster 按队员原样快照。
		roster = make([]model.RosterEntry, 0, len(team.Members))
		for i := range team.Members {
			roster = append(roster, rosterEntryOf(&team.Members[i]))
		}
	}

	// 联系 QQ 与段位截图取队长个人资料，和选手侧同口径；没填就留空。
	captainQQ, captainShot := "", ""
	for _, member := range team.Members {
		if member.UserID != team.CaptainID || member.User == nil {
			continue
		}
		captainQQ = member.User.QQ
		captainShot = member.User.RankScreenshotURL
	}
	contactQQ, qqErr := normalizeContactQQ(captainQQ)
	if qqErr != nil {
		contactQQ = ""
	}
	screenshotURL, shotErr := normalizeRankScreenshotURL(captainShot, "上赛季排位截图")
	if shotErr != nil {
		screenshotURL = ""
	}

	// 先查重再分配，重复添加已有待选队伍时不能在分配器里留下幽灵席位。
	var reg model.Registration
	err = s.DB.Where("tournament_id = ? AND team_id = ?", t.ID, team.ID).First(&reg).Error
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrFromDB(err, "查询报名记录失败")
	}
	if reg.Status == model.RegDisqualified {
		return nil, Conflict("该队已被取消本场资格，请先由管理员恢复报名")
	}
	if reg.Status == model.RegPending || reg.Status == model.RegConfirmed || reg.Status == model.RegWaitlist {
		return nil, Conflict("该战队已有本赛事的报名记录（%s），先移出再添加", registrationStatusLabel(reg.Status))
	}

	// 赛位判位：只有正赛向分配器要位置；替补不占名额，直接 confirmed。
	// 波 P25：solo/mixed 形态不走分配器——总人数池按数据库数判（队伍占 3 人）。
	status := model.RegConfirmed
	waitlistPos := 0
	if slotName == model.RegSlotMain && usesTeamRoster(t) && t.RosterPublishedAt == nil {
		status = model.RegPending
	} else if slotName == model.RegSlotMain {
		if entryModeOf(t) == EntryTeams {
			outcome, allocErr := s.Alloc.Reserve(s.ctx(), t.ID, team.ID, t.MaxTeams)
			if allocErr != nil {
				return nil, E(500, "allocator_error", "名额系统繁忙，请稍后重试")
			}
			if outcome.Status == lobby.StatusWaitlist {
				status = model.RegWaitlist
			}
			waitlistPos = outcome.WaitlistPos
		} else {
			teamConfirmed, soloConfirmed, err := confirmedEntryBreakdown(s, t.ID)
			if err != nil {
				return nil, err
			}
			used := usedEntryCapacity(t, teamConfirmed, soloConfirmed)
			if used+3 > entryPublicCapacity(t) {
				status = model.RegWaitlist
			}
		}
	}

	// 审核闸（波 L）：后台手动添加 = 运营拍板，开了闸的赛事也直接记审核通过，
	// 不再走「先审后占位」的队列——运营自己就是审核。
	adminReviewStatus := ""
	if t.ReviewRequired {
		adminReviewStatus = model.RegReviewApproved
	}

	if reg.ID != "" {
		reg.Status = status
		reg.Slot = slotName
		reg.Roster = roster
		reg.ContactQQ = contactQQ
		reg.LastRankScreenshotURL = screenshotURL
		reg.WaitlistPos = waitlistPos
		reg.ReviewStatus = adminReviewStatus
		reg.MetalAutoApproved, reg.GreenAutoApproved, reg.ManualReviewRequired = false, false, false
		reg.ReviewNote, reg.ReviewedBy, reg.ReviewedAt = "", "", nil
		reg.CreatedAt = time.Now().UTC()
		result := s.DB.Model(&reg).Where("status = ? AND updated_at = ?", model.RegWithdrawn, reg.UpdatedAt).
			Select("status", "slot", "roster", "contact_qq", "last_rank_screenshot_url", "waitlist_pos", "review_status", "review_note", "reviewed_by", "reviewed_at", "created_at", "metal_auto_approved", "green_auto_approved", "manual_review_required").
			Updates(&reg)
		if result.Error != nil || result.RowsAffected == 0 {
			if status != model.RegPending && slotName == model.RegSlotMain && entryModeOf(t) == EntryTeams {
				s.rebuildAllocator(s.ctx(), t.ID)
			}
			if result.Error != nil {
				return nil, ErrFromDB(result.Error, "重新添加战队失败")
			}
			return nil, Conflict("报名已变更，请刷新后重试")
		}
	} else {
		reg = model.Registration{
			ID:                    uuid.NewString(),
			TournamentID:          t.ID,
			TeamID:                team.ID,
			Status:                status,
			Slot:                  slotName,
			WaitlistPos:           waitlistPos,
			ContactQQ:             contactQQ,
			LastRankScreenshotURL: screenshotURL,
			Roster:                roster,
			ReviewStatus:          adminReviewStatus,
		}
		if err := s.DB.Create(&reg).Error; err != nil {
			return nil, err
		}
	}
	// 波 P16：后台路径也和选手侧报名同口径，给阵容里的雇佣兵登记「在借」。
	s.registerMercenaryLoans(t, &team, roster)
	// 波 P25：后台添加改变了占用（usedSlots 上卡片），列表/详情缓存必须立刻失效——
	// 选手侧报名路径一直有这道，后台路径此前漏了，卡片会挂着旧占用。
	s.InvalidateTournaments(t.ID)
	s.publishTournament(t.ID)
	if status != model.RegPending {
		s.maybeCloseRegistrationFull(t)
	}
	return s.adminRegistrationView(t, &reg), nil
}

// sortedMercenaryIDs 把雇佣兵 map 的 UserID 排序后取前 limit 个。
// 波 P16：后台建 roster 用；map 遍历是随机的，不排序每次加进来的雇佣兵都不一样。
func sortedMercenaryIDs(merc map[string]*model.User, limit int) []string {
	ids := make([]string, 0, len(merc))
	for id := range merc {
		ids = append(ids, id)
	}
	sort.Slice(ids, func(i, j int) bool { return ids[i] < ids[j] })
	if len(ids) > limit {
		ids = ids[:limit]
	}
	return ids
}

/* -------------------------------------------------------------------------- */
/* 波 P23：池化报名 —— 公开摘要、公布名单、公开列表闸                            */
/* -------------------------------------------------------------------------- */

// RegistrationSummary 是报名的公开摘要：名单公布前，公开侧只露
// 「N 队已报名 + 报名平均 ELO」两个数，不露名单也不露候补——
// 「1/20 名额占用」的压迫感会劝退队伍，池子先收人，
// 管理员事后圈定名单与候补，圈完再公布。
type RegistrationSummary struct {
	// Count 是池子里的队数：pending + confirmed + waitlist（不含已退赛 / 已取消资格）。
	Count int `json:"count"`
	// AvgElo 是报名平均 ELO（四舍五入取整）：各队「队均 ELO」的平均，
	// 队均按报名阵容的上场队员算（没阵容回落整队成员），与 ELO 榜同口径。
	AvgElo int `json:"avgElo"`
}

// RegistrationSummaryFor 按赛事 ID 取报名摘要（后台公布按钮旁的读数用）。
func (s *Service) RegistrationSummaryFor(tournamentID string) (*RegistrationSummary, error) {
	t, err := s.loadTournament(tournamentID)
	if err != nil {
		return nil, err
	}
	return s.registrationSummary(t)
}

// registrationSummary 计算池子报名的摘要。
func (s *Service) registrationSummary(t *model.Tournament) (*RegistrationSummary, error) {
	var regs []model.Registration
	if err := s.DB.Preload("Team.Members.User").
		Where("tournament_id = ? AND status IN ?", t.ID,
			[]model.RegistrationStatus{model.RegPending, model.RegConfirmed, model.RegWaitlist}).
		Find(&regs).Error; err != nil {
		return nil, err
	}
	summary := &RegistrationSummary{Count: len(regs)}
	var total float64
	teams := 0
	for i := range regs {
		elo, ok := teamEloOf(&regs[i])
		if !ok {
			continue
		}
		total += elo
		teams++
	}
	if teams > 0 {
		summary.AvgElo = int(math.Round(total / float64(teams)))
	}
	return summary, nil
}

// avgEloByTournament 是 registrationSummary 的批量版（波 P29b）：
// 一次把多场赛事的平均 ELO 全算出来，给列表卡片露「平均 ELO」用。
// 口径与单场完全一致：同一批状态、同一个 teamEloOf。
func (s *Service) avgEloByTournament(ids []string) (map[string]int, error) {
	out := map[string]int{}
	if len(ids) == 0 {
		return out, nil
	}
	var regs []model.Registration
	if err := s.DB.Preload("Team.Members.User").
		Where("tournament_id IN ? AND status IN ?", ids,
			[]model.RegistrationStatus{model.RegPending, model.RegConfirmed, model.RegWaitlist}).
		Find(&regs).Error; err != nil {
		return nil, err
	}
	sums := map[string]float64{}
	counts := map[string]int{}
	for i := range regs {
		elo, ok := teamEloOf(&regs[i])
		if !ok {
			continue
		}
		tid := regs[i].TournamentID
		sums[tid] += elo
		counts[tid]++
	}
	for tid, n := range counts {
		out[tid] = int(math.Round(sums[tid] / float64(n)))
	}
	return out, nil
}

// teamEloOf 算一条报名的队均 ELO：报名阵容的上场队员（没阵容回落整队现任队员，
// 与 EloStandings 同口径），0 分回落起评分 2400。一个可用队员都没有时返回 false
// （空阵容拉低平均比跳过更糟）。

/* --------------------------------------------------------------------------
 * 波 P29：参与的赛事（GET /api/me/registrations）
 *
 * 「我的赛事」页改成「参与的赛事」：把我报名过的场次（战队赛 + 单人赛）连赛事
 * 快照一起吐给前端，分组（审核中 / 待开始 / 已结束）由前端按状态算。
 * 赛事快照优先复用列表口径（ListTournamentsPage 的公开视图），列表里没有的
 * （草稿 / 已取消的历史场）才回落 tournamentDetail 单查——正常用户每个分组
 * 最多几场，单查成本可控。
 * ------------------------------------------------------------------------ */

// MyRegistrationRow 是「参与的赛事」里的一条：我的报名 + 赛事卡片快照。
type MyRegistrationRow struct {
	MetalAutoApproved    bool            `json:"metalAutoApproved,omitempty"`
	GreenAutoApproved    bool            `json:"greenAutoApproved,omitempty"`
	ManualReviewRequired bool            `json:"manualReviewRequired,omitempty"`
	ID                   string          `json:"id"`
	Status               string          `json:"status"`
	ReviewStatus         string          `json:"reviewStatus"`
	ReviewNote           string          `json:"reviewNote"`
	Slot                 string          `json:"slot"`
	WaitlistPos          int             `json:"waitlistPos"`
	Solo                 bool            `json:"solo"`
	TeamName             string          `json:"teamName"`
	TeamTag              string          `json:"teamTag"`
	CreatedAt            time.Time       `json:"createdAt"`
	Tournament           *TournamentView `json:"tournament"`
}

// MyRegistrations 返回一个用户的全部报名（含单人专属队）+ 赛事快照，新到旧。
func (s *Service) MyRegistrations(userID string) ([]MyRegistrationRow, error) {
	teamIDs, err := s.userTeamIDs(userID)
	if err != nil {
		return nil, err
	}
	// 单人队不建 team_members 行——按 solo_owner_id 补进来（与详情 myRegistration 同口径）。
	var solo model.Team
	if s.DB.Select("id").First(&solo, "solo_owner_id = ?", userID).Error == nil {
		teamIDs = append(teamIDs, solo.ID)
	}
	if len(teamIDs) == 0 {
		return []MyRegistrationRow{}, nil
	}
	var regs []model.Registration
	if err := s.DB.Preload("Team").
		Where("team_id IN ?", teamIDs).
		Order("created_at DESC").
		Find(&regs).Error; err != nil {
		return nil, err
	}
	if len(regs) == 0 {
		return []MyRegistrationRow{}, nil
	}

	// 赛事快照：先拿公开列表建索引，缺的（draft / cancelled）再单查。
	// 波 P103：ListTournamentsPage 多回一个 total，这里只要 views，丢掉。
	list, _, err := s.ListTournamentsPage("", "", "", 0, 0)
	if err != nil {
		return nil, err
	}
	byID := make(map[string]*TournamentView, len(list))
	for _, view := range list {
		byID[view.ID] = view
	}

	rows := make([]MyRegistrationRow, 0, len(regs))
	for i := range regs {
		reg := &regs[i]
		view, ok := byID[reg.TournamentID]
		if !ok {
			detail, _, derr := s.tournamentDetail(reg.TournamentID, "")
			if derr != nil {
				continue
			}
			view = detail
		}
		row := MyRegistrationRow{
			MetalAutoApproved:    reg.MetalAutoApproved,
			GreenAutoApproved:    reg.GreenAutoApproved,
			ManualReviewRequired: reg.ManualReviewRequired,
			ID:                   reg.ID,
			Status:               string(reg.Status),
			ReviewStatus:         reg.ReviewStatus,
			ReviewNote:           reg.ReviewNote,
			Slot:                 reg.Slot,
			WaitlistPos:          reg.WaitlistPos,
			Solo:                 reg.Solo,
			CreatedAt:            reg.CreatedAt,
			Tournament:           view,
		}
		if reg.Team != nil {
			row.TeamName = reg.Team.Name
			row.TeamTag = reg.Team.Tag
		}
		rows = append(rows, row)
	}
	return rows, nil
}

// ResubmitRegistration 是重交的队长侧通道：POST /api/me/registrations/:id/resubmit。
//
// 背景（2026-12-22 玩家反馈）：「退回修改」的通知告诉队长按说明修改后重新提交，
// 可旧的重交入口藏在赛事详情页的报名表单里——要重新找入口、选队、填一遍；
// 而审核材料（昵称 / 段位截图）本来就存在个人档案，于是大量队长改完档案
// 点了「保存」就以为重交完成了。这条通道把重交变成显式动作：队长改好档案 →
// 「参与的赛事」页点「重新提交审核」→ 按当前阵容与审核态原地回队。
// 过闸与 register 的旧重交路径同款（波 P12 的阵容不撞人 + 平均 ELO），
// 差别只在**不要求赛事还在报名期**——「退回修改」很多时候就是截止后退回的，
// 卡报名期会把最需要重交的那批人挡在门外。
func (s *Service) ResubmitRegistration(actor *model.User, registrationID string) (*AdminRegistrationView, error) {
	var reg model.Registration
	if err := s.DB.First(&reg, "id = ?", registrationID).Error; err != nil {
		return nil, NotFound("报名不存在")
	}
	var team model.Team
	if err := s.DB.Preload("Members.User").First(&team, "id = ?", reg.TeamID).Error; err != nil {
		return nil, NotFound("战队不存在")
	}
	// 授权与旧重交路径同闸：队长本人 + 战队未停用（单人队的 owner 也走这条路）。
	if err := AuthorizeTournamentRegistration(&team, actor); err != nil {
		return nil, err
	}
	t, err := s.loadTournament(reg.TournamentID)
	if err != nil {
		return nil, err
	}
	// 状态闸：只有被退回 / 驳回的报名才算「可重交」。其余状态要么在审、
	// 要么已过——重复点按在这里挡住，不靠前端按钮藏。
	switch reg.ReviewStatus {
	case model.RegReviewRejected, model.RegReviewInfoRequests:
	default:
		return nil, Conflict("这份报名不在退回状态，无需重新提交")
	}
	if t.Status == model.TStatusFinished || t.Status == model.TStatusCancelled {
		return nil, Conflict("赛事已结束，不能再重新提交")
	}
	if reg.Status == model.RegDisqualified || reg.Status == model.RegWithdrawn {
		return nil, Conflict("报名已不在有效状态，请先联系赛事组恢复")
	}
	if len(reg.Roster) == 0 {
		return nil, Conflict("报名阵容为空，请从赛事详情页重新报名")
	}
	// 与旧重交路径同款两道闸：阵容不与别队相撞 + 平均 ELO 达标。
	if err := s.checkRosterNotTaken(t.ID, team.ID, reg.Roster); err != nil {
		return nil, err
	}
	if err := s.checkAverageElo(t.MinAverageElo, reg.Roster); err != nil {
		return nil, err
	}
	// 审核态复位与 register 重交段同口径：需要人工复审 → 回 pending 队列；
	// 免审赛事退回过的 → 空串直接回池子。note / 审核人清账，队列里不带旧话。
	previousRoster := reg.Roster
	reg.ManualReviewRequired = needsManualReview(&reg)
	reg.MetalAutoApproved = false
	if t.ReviewRequired || reg.ManualReviewRequired {
		reg.ReviewStatus = model.RegReviewPending
	} else {
		reg.ReviewStatus = ""
	}
	reg.ReviewNote, reg.ReviewedBy, reg.ReviewedAt = "", "", nil
	err = s.saveWithMedalReview(t, &reg, previousRoster, func(tx *gorm.DB) error {
		result := tx.Model(&reg).
			Where("status = ? AND updated_at = ?", reg.Status, reg.UpdatedAt).
			Select("roster", "review_status", "review_note", "reviewed_by", "reviewed_at", "metal_auto_approved", "manual_review_required").
			Updates(&reg)
		if result.Error != nil {
			return ErrFromDB(result.Error, "重新提交报名失败")
		}
		if result.RowsAffected == 0 {
			return Conflict("报名已变更，请刷新后重新提交")
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	s.InvalidateTournaments(t.ID)
	s.publishTournament(t.ID)
	return s.adminRegistrationView(t, &reg), nil
}
func teamEloOf(reg *model.Registration) (float64, bool) {
	team := reg.Team
	if team == nil {
		return 0, false
	}
	// 波 P29b：单人专属队不建 team_members 行（成员只有 solo_owner_id 一人），
	// team.Members 是空的——没有阵容/回落成员可数时，直接把 solo owner 当队员
	// 算（与 P26 单人赛「名额按人数算」同口径）。teamEloOf 是包级函数拿不到 DB，
	// 这里就地用 reg 上已 Preload 的 Roster 判定 solo：Roster 有 userId 且与
	// SoloOwnerID 相同即视为 solo owner 本人——elo 从 roster entry 兜底拿不到，
	// 于是回落用 ELO 常量。更干净的做法是调用方 Preload Team.SoloOwner 后塞进
	// Members，但包级函数签名不动，这里用 Roster + 常量兜底：
	//   - Roster 空（老报名）→ 回落整队成员（下面原逻辑）
	//   - Roster 有且仅 1 人且是 solo owner → elo 无法就地查库，返回 2400 起评分
	// 这样空阵容不再把整场 ELO 拖成 0。
	if len(team.Members) == 0 && team.SoloOwnerID != "" {
		return scoring.EloInitRating, true
	}
	var chosen map[string]bool
	if ids := registrationPlayerIDs(reg); ids != nil {
		chosen = make(map[string]bool, len(ids))
		for _, id := range ids {
			chosen[id] = true
		}
	}
	var total float64
	count := 0
	for _, member := range team.Members {
		if member.User == nil || (chosen != nil && !chosen[member.UserID]) {
			continue
		}
		rating := member.User.EloRating
		if rating <= 0 {
			rating = scoring.EloInitRating
		}
		total += rating
		count++
	}
	if count == 0 {
		return 0, false
	}
	return total / float64(count), true
}

// mercenaryUserRows 批量取「报名阵容里的雇佣兵」的账号行（波 P29e）。
//
// 雇佣兵不写 team_members（MercenaryLoan 只记租借关系），所有按成员表数人的
// ELO 口径都漏他；调用方先收集 roster 里 mercenary:true 且有 userId 的人，
// 一次 IN 查询拿全（id/username/nickname/elo_rating），传给 teamEloOf 补算，
// EloStandings 也能拿它拼 Players 行。查不到的人不在 map 里，调用方按起评分兜底。
func (s *Service) mercenaryUserRows(regs []model.Registration) map[string]*model.User {
	ids := make([]string, 0, 8)
	seen := make(map[string]bool, 8)
	for i := range regs {
		for _, entry := range regs[i].Roster {
			if entry.Mercenary && entry.UserID != "" && !seen[entry.UserID] {
				seen[entry.UserID] = true
				ids = append(ids, entry.UserID)
			}
		}
	}
	out := make(map[string]*model.User, len(ids))
	if len(ids) == 0 {
		return out
	}
	var users []model.User
	if err := s.DB.Select("id, username, nickname, elo_rating").
		Where("id IN ?", ids).Find(&users).Error; err != nil {
		return out
	}
	for i := range users {
		out[users[i].ID] = &users[i]
	}
	return out
}

// PublicRegistrationList 是公开报名接口的回包（波 P23）：
// 名单未公布时 items 为空、只带摘要；公布后 items 才是完整列表。
// 摘要两个字段两种状态都带——前端圈定前后都要显示「N 队已报名 · 平均 ELO」。
type PublicRegistrationList struct {
	Items     []*RegistrationView `json:"items"`
	Count     int                 `json:"count"`
	AvgElo    int                 `json:"avgElo"`
	Published bool                `json:"published"`
}

// publishedTeamRegistrations 仅向公众展示已确定的参赛队伍与候补，保留原有名次及候补顺序。
func publishedTeamRegistrations(items []*RegistrationView) []*RegistrationView {
	visible := make([]*RegistrationView, 0, len(items))
	for _, item := range items {
		if item == nil || item.Slot == model.RegSlotSubstitute {
			continue
		}
		if item.Status == string(model.RegConfirmed) || item.Status == string(model.RegWaitlist) {
			visible = append(visible, item)
		}
	}
	return visible
}

// PublicRegistrations 返回公开报名列表（含公布闸）：
// RosterPublishedAt 为空时 items 一律清空，公开侧只剩摘要。
// 自己的报名不受影响——myRegistration 走 TournamentDetail，单独带。
func (s *Service) PublicRegistrations(tournamentID string) (*PublicRegistrationList, error) {
	t, err := s.loadTournament(tournamentID)
	if err != nil {
		return nil, err
	}
	items, err := s.registrations(t.ID, false)
	if err != nil {
		return nil, err
	}
	summary, err := s.registrationSummary(t)
	if err != nil {
		return nil, err
	}
	published := t.RosterPublishedAt != nil
	if !published {
		items = nil
	} else if usesTeamRoster(t) {
		items = publishedTeamRegistrations(items)
	}
	return &PublicRegistrationList{
		Items:     items,
		Count:     summary.Count,
		AvgElo:    summary.AvgElo,
		Published: published,
	}, nil
}

// SetRosterPublished 是后台「公布名单 / 撤回公布」开关（波 P23）：
// published=true 写时间戳（名单 + 候补对外可见），false 清空
// （重新回到只露摘要的池子状态，可以边圈边改）。
// 权限走后台闸；公开视图由调用方的 SSE 广播与缓存失效同步。
func (s *Service) SetRosterPublished(actor *model.User, tournamentID string, published bool) (*model.Tournament, error) {
	if err := s.RequireAdminAccess(actor); err != nil {
		return nil, err
	}
	t, err := s.loadTournament(tournamentID)
	if err != nil {
		return nil, err
	}
	if usesTeamRoster(t) && published {
		return nil, Conflict("请在参赛名单中确认已保存的正选与候补后公布")
	}
	var updErr error
	if published {
		updErr = s.DB.Model(&model.Tournament{}).Where("id = ?", t.ID).
			Update("roster_published_at", time.Now().UTC()).Error
	} else {
		updErr = s.DB.Model(&model.Tournament{}).Where("id = ?", t.ID).
			Update("roster_published_at", nil).Error
	}
	if updErr != nil {
		if published {
			return nil, ErrFromDB(updErr, "公布名单失败")
		}
		return nil, ErrFromDB(updErr, "撤回公布失败")
	}
	s.InvalidateTournaments(t.ID)
	s.publishTournament(t.ID)
	var fresh model.Tournament
	if err := s.DB.First(&fresh, "id = ?", t.ID).Error; err == nil {
		return &fresh, nil
	}
	return t, nil
}
