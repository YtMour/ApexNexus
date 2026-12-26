package service

import (
	"fmt"
	"log"
	"strconv"
	"strings"
	"time"

	"github.com/YtMour/ApexNexus/backend/internal/model"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

// 通知类型：前端按 type 选图标/配色，取值一旦上线就不要再改。
const (
	NotifyRegistration        = "registration"          // 报名成功（正选）
	NotifyWaitlist            = "registration_waitlist" // 报名进入候补
	NotifyPromoted            = "registration_promoted" // 候补转正
	NotifyCheckinDisqualified = "checkin_disqualified"  // 未签到判负（2026-12-15 取消签到后不再发，只认以前的通知）
	NotifyMatchSettled        = "match_settled"         // 单局结算
	NotifyTeamInvite          = "team_invite"           // 战队邀请（战队页直接邀请）
	NotifyTeamJoined          = "team_joined"           // 被邀请人接受入队，发给队长（波 P6）
	NotifyTournamentInvite    = "tournament_invite"     // 赛事邀请：主办人把队放进参赛名单（波 P7）
	NotifyFavoritePublished   = "favorite_published"    // 收藏的赛事发布了（波 P52）
	NotifyFavoriteTimeChanged = "favorite_time_changed" // 收藏的赛事时间变了（波 P54）
	NotifyFavoriteCancelled   = "favorite_cancelled"    // 收藏的赛事取消了（波 P56）
	// 选手资料审核结果：赛事组通过 / 驳回后各发一条，玩家从通知中心点进个人资料页。
	NotifyPlayerVerified       = "player_verified"        // 选手资料审核通过
	NotifyPlayerVerifyRejected = "player_verify_rejected" // 选手资料审核未通过
	// 选手自己填的 Overstat 账号：管理员确认 / 驳回后各发一条。
	NotifyOverstatBound    = "overstat_bound"
	NotifyOverstatRejected = "overstat_rejected"
	// 落点抽好了（随机跳点的结果，或选点的顺序），发给队长。
	NotifyLanding = "landing"
)

const (
	notificationDefaultLimit = 20
	notificationMaxLimit     = 100
	auditDefaultLimit        = 50
	auditMaxLimit            = 200

	notificationTitleMax = 120
	notificationBodyMax  = 280
	notificationLinkMax  = 256
	notificationTypeMax  = 32
	auditActionMax       = 64
	auditTargetTypeMax   = 32
	auditTargetIDMax     = 64
	auditDetailMax       = 500
	auditActorNameMax    = 64
)

// NotificationList 是通知列表响应：items 为当前页，unread 为全部未读数（不是本页未读），
// total 为全部条数（不含已停用的入队申请类型）。波 P27 补 total：前端铃铛只拿
// limit 条，没有总数就分不清「就这些」和「后面还有」，也没法告诉用户历史有多深。
type NotificationList struct {
	Items  []model.Notification `json:"items"`
	Unread int64                `json:"unread"`
	Total  int64                `json:"total"`
}

// Notify 给指定用户写一条站内通知。超长字段按字符数截断，避免入库报错。
func (s *Service) Notify(userID, notifType, title, body, link string) error {
	return s.notifyEntry(userID, notifType, title, body, link, "")
}

// NotifyTournament（波 P63）：带赛事 id 的 Notify——收藏三档触达
// （发布/改期/取消）挂上赛事，组织者端触达历史按 tournament_id 列查。
func (s *Service) NotifyTournament(userID, notifType, title, body, link, tournamentID string) error {
	return s.notifyEntry(userID, notifType, title, body, link, tournamentID)
}

func (s *Service) notifyEntry(userID, notifType, title, body, link, tournamentID string) error {
	userID = strings.TrimSpace(userID)
	if userID == "" {
		return nil
	}
	entry := &model.Notification{
		ID:           uuid.NewString(),
		UserID:       userID,
		Type:         clipRunes(strings.TrimSpace(notifType), notificationTypeMax),
		Title:        clipRunes(strings.TrimSpace(title), notificationTitleMax),
		Body:         clipRunes(strings.TrimSpace(body), notificationBodyMax),
		Link:         clipRunes(strings.TrimSpace(link), notificationLinkMax),
		TournamentID: strings.TrimSpace(tournamentID),
	}
	if err := s.DB.Create(entry).Error; err != nil {
		return err
	}
	// 波 P35：新通知落库即失效未读数/列表缓存。
	s.InvalidateNotifications(userID)
	// 波 P36：SSE 实时推送——挂着 /api/me/stream 的浏览器秒级收到红点，
	// 60s 轮询退化为兜底（SSE 断开时 EventSource 自动重连）。
	s.publishUser(userID, "notification", entry)
	return nil
}

// notify 是 Notify 的静默版本：通知失败只记日志，绝不影响报名/判负/结算等主流程。
func (s *Service) notify(userID, notifType, title, body, link string) {
	if err := s.Notify(userID, notifType, title, body, link); err != nil {
		log.Printf("notify: user=%s type=%s: %v", userID, notifType, err)
	}
}

// notifyT（波 P63）是 NotifyTournament 的静默版本：收藏三档触达专用，
// 失败只记日志——触达失败绝不影响发布/改期/取消主流程。
func (s *Service) notifyT(userID, notifType, title, body, link, tournamentID string) {
	if err := s.notifyEntry(userID, notifType, title, body, link, tournamentID); err != nil {
		log.Printf("notifyT: user=%s type=%s: %v", userID, notifType, err)
	}
}

// Notifications 返回用户最近的 limit 条通知与全部未读数。
func (s *Service) Notifications(userID string, limit int) (*NotificationList, error) {
	if limit <= 0 {
		limit = notificationDefaultLimit
	}
	if limit > notificationMaxLimit {
		limit = notificationMaxLimit
	}
	items := make([]model.Notification, 0, limit)
	out := &NotificationList{Items: items}
	userID = strings.TrimSpace(userID)
	if userID == "" {
		return out, nil
	}
	// 波 P35：列表整体缓存 5s（挡多标签/双击），未读数单独缓存 10s——
	// 每登录用户 30s 轮询一次，count 占响应一半成本；写路径（Notify/MarkRead）
	// 精确 DEL，TTL 只是兜底。
	listKey := ""
	unreadKey := ""
	if s.cacheOn() {
		listKey = notifNSList + ":" + userID + ":" + strconv.Itoa(limit)
		unreadKey = notifNSUnread + ":" + userID
		var cached NotificationList
		if s.Cache.GetJSON(s.ctx(), listKey, &cached) {
			return &cached, nil
		}
	}
	// 入队申请 2026-12-15 整套删掉了，它以前发的通知（「新的入队申请」等）不再显示，
	// 也不算进未读数；数据留着不删。
	if err := s.DB.Where("user_id = ? AND type <> ?", userID, NotifyTeamApplication).
		Order("created_at DESC").Limit(limit).Find(&items).Error; err != nil {
		return nil, err
	}
	var unread int64
	if unreadKey != "" && s.Cache.GetJSON(s.ctx(), unreadKey, &unread) {
		out.Unread = unread
		out.Items = items
		return out, nil
	}
	if err := s.DB.Model(&model.Notification{}).
		Where("user_id = ? AND is_read = ? AND type <> ?", userID, false, NotifyTeamApplication).
		Count(&unread).Error; err != nil {
		return nil, err
	}
	if unreadKey != "" {
		_ = s.Cache.SetJSON(s.ctx(), unreadKey, unread, notifUnreadTTL)
	}
	var total int64
	if err := s.DB.Model(&model.Notification{}).
		Where("user_id = ? AND type <> ?", userID, NotifyTeamApplication).
		Count(&total).Error; err != nil {
		return nil, err
	}
	out.Items = items
	out.Unread = unread
	out.Total = total
	if listKey != "" {
		_ = s.Cache.SetJSON(s.ctx(), listKey, out, notifListTTL)
	}
	return out, nil
}

// MarkNotificationRead 把一条通知标记为已读；通知必须属于该用户。
func (s *Service) MarkNotificationRead(userID, notificationID string) error {
	// 波 P35：写后失效（无论成败都清——读侧 TTL 兜底）。
	defer s.InvalidateNotifications(userID)
	notificationID = strings.TrimSpace(notificationID)
	if userID == "" || notificationID == "" {
		return NotFound("通知不存在")
	}
	res := s.DB.Model(&model.Notification{}).
		Where("id = ? AND user_id = ?", notificationID, userID).
		Update("is_read", true)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return NotFound("通知不存在")
	}
	return nil
}

// MarkAllNotificationsRead 把该用户的未读通知一次性清空。
func (s *Service) MarkAllNotificationsRead(userID string) error {
	// 波 P35：同上。
	defer s.InvalidateNotifications(userID)
	userID = strings.TrimSpace(userID)
	if userID == "" {
		return Unauthorized("请先登录")
	}
	return s.DB.Model(&model.Notification{}).
		Where("user_id = ? AND is_read = ?", userID, false).
		Update("is_read", true).Error
}

// RecordAudit 写一条管理操作审计。
// 审计是旁路能力：写失败只记日志，绝不影响主流程的返回结果。
func (s *Service) RecordAudit(actor *model.User, action, targetType, targetID, detail string) {
	entry := &model.AuditLog{
		ID:         uuid.NewString(),
		Action:     clipRunes(strings.TrimSpace(action), auditActionMax),
		TargetType: clipRunes(strings.TrimSpace(targetType), auditTargetTypeMax),
		TargetID:   clipRunes(strings.TrimSpace(targetID), auditTargetIDMax),
		Detail:     clipRunes(strings.TrimSpace(detail), auditDetailMax),
	}
	if actor != nil {
		entry.ActorID = actor.ID
		entry.ActorName = clipRunes(strings.TrimSpace(actor.Username), auditActorNameMax)
	}
	if err := s.DB.Create(entry).Error; err != nil {
		log.Printf("audit: %s %s/%s by %s: %v", entry.Action, entry.TargetType, entry.TargetID, entry.ActorName, err)
	}
}

// AuditFilter 是审计检索的过滤条件，全体字段都是「可选 + 已归一化」的语义：
//
//	Actor      模糊匹配操作人用户名（大小写不敏感）
//	Action     精确匹配动作，逗号分隔可多选（如 "user.update,user.delete"）
//	TargetType 精确匹配对象类型（user / registration / tournament ...）
//	From / To  按 created_at 的闭区间过滤，nil 表示该侧无界
//	Limit      默认 50、上限 200
//	Offset     默认 0
//
// 为什么用值而不是指针接收参数：过滤条件是「一次查询的全部输入」，
// 值语义让调用方（handler / 脚本）不需要为了「不传某字段」去构造 nil 指针。
type AuditFilter struct {
	Actor      string
	Action     string
	TargetType string
	From, To   *time.Time
	Limit      int
	Offset     int
}

// auditFilterMaxActions 是一次筛选能同时选中的动作个数上限。
//
// 这个限制纯粹是给 SQL 的 IN 列表兜底：前端只是多选下拉，正常不超过几项；
// 真有人手拼 200 个动作值，也不该让一条 GET 请求把它变成全表扫描的负担。
const auditFilterMaxActions = 10

// splitAuditActions 把 "a, b ,,A" 这类输入拆成去空、去重、小写化的动作列表。
func splitAuditActions(raw string) []string {
	out := make([]string, 0, 4)
	seen := make(map[string]bool, 4)
	for _, part := range strings.Split(raw, ",") {
		action := strings.ToLower(strings.TrimSpace(part))
		if action == "" || seen[action] {
			continue
		}
		seen[action] = true
		out = append(out, action)
		if len(out) >= auditFilterMaxActions {
			break
		}
	}
	return out
}

// auditActionScope 把动作列表拼成「精确 OR 前缀」的条件：
//
// 以 ".*" 结尾的值视为前缀（news.* → action LIKE 'news.%'），
// 其余精确匹配。为什么不用 IN：IN 在 gin/gorm 里与 OR 组合时容易被拼成
// 「action IN (...) OR action LIKE ...」，需要额外括号；逐个 = 拼接最不容易出错。
func auditActionScope(db *gorm.DB, actions []string) *gorm.DB {
	parts := make([]string, 0, len(actions))
	args := make([]any, 0, len(actions))
	for _, action := range actions {
		if strings.HasSuffix(action, ".*") {
			parts = append(parts, "action LIKE ?")
			args = append(args, strings.TrimSuffix(action, "*")+"%")
			continue
		}
		parts = append(parts, "action = ?")
		args = append(args, action)
	}
	if len(parts) == 0 {
		return db
	}
	return db.Where("("+strings.Join(parts, " OR ")+")", args...)
}

// AuditLogsFiltered 按条件检索审计流水：返回当前页 items 与「同一 where 下」的总数 total。
//
// 为什么要 Count + Find 用同一个 scope 闭包而不是复用同一个 *gorm.DB 实例：
// GORM 的链式调用会把 Select/Order 等状态挂在语句上，Count 之后再 Find 很容易
// 把 count(*) 的投影带进列表查询。闭包每次新开一条查询，两边条件必然一致。
//
// 分页参数在这里再归一化一次（而不是只信 handler）：服务层也可能被内部脚本直接调用，
// limit=10^9 或 offset=-5 这种输入不该把数据库拖死或直接报错。
func (s *Service) AuditLogsFiltered(filter AuditFilter) ([]model.AuditLog, int64, error) {
	actor := strings.TrimSpace(filter.Actor)
	targetType := strings.TrimSpace(filter.TargetType)
	actions := splitAuditActions(filter.Action)

	from, to := filter.From, filter.To
	if from != nil && to != nil && from.After(*to) {
		// 时间区间反了就别去查库：这是参数错（400），不是「没查到数据」。
		return nil, 0, BadRequest("开始时间不能晚于结束时间")
	}

	limit := filter.Limit
	if limit <= 0 {
		limit = auditDefaultLimit
	}
	if limit > auditMaxLimit {
		limit = auditMaxLimit
	}
	offset := filter.Offset
	if offset < 0 {
		offset = 0
	}

	scope := func(db *gorm.DB) *gorm.DB {
		if actor != "" {
			db = db.Where("LOWER(actor_name) LIKE ?", "%"+strings.ToLower(actor)+"%")
		}
		db = auditActionScope(db, actions)
		if targetType != "" {
			db = db.Where("target_type = ?", targetType)
		}
		if from != nil {
			db = db.Where("created_at >= ?", from.UTC())
		}
		if to != nil {
			db = db.Where("created_at <= ?", to.UTC())
		}
		return db
	}

	var total int64
	if err := scope(s.DB.Model(&model.AuditLog{})).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	items := make([]model.AuditLog, 0, limit)
	if err := scope(s.DB.Model(&model.AuditLog{})).
		Order("created_at DESC").Limit(limit).Offset(offset).Find(&items).Error; err != nil {
		return nil, 0, err
	}
	return items, total, nil
}

// AuditLogs 按时间倒序返回最近的管理操作审计。
//
// 保留旧签名只为兼容既有调用点（GET /api/admin/audit?limit=N），内部等价于
// 「只带 limit 的检索」——过滤逻辑只写一份，新旧两个入口不会各自演化。
func (s *Service) AuditLogs(limit int) ([]model.AuditLog, error) {
	items, _, err := s.AuditLogsFiltered(AuditFilter{Limit: limit})
	return items, err
}

// teamCaptainID 查战队队长；战队不存在或已解散时返回空串。
func (s *Service) teamCaptainID(teamID string) string {
	teamID = strings.TrimSpace(teamID)
	if teamID == "" {
		return ""
	}
	var team model.Team
	if err := s.DB.Select("id, captain_id").First(&team, "id = ?", teamID).Error; err != nil {
		return ""
	}
	return team.CaptainID
}

// teamCaptainIDs 批量查队长，避免逐队查询。
func (s *Service) teamCaptainIDs(teamIDs []string) map[string]string {
	out := map[string]string{}
	unique := make([]string, 0, len(teamIDs))
	seen := map[string]bool{}
	for _, id := range teamIDs {
		id = strings.TrimSpace(id)
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		unique = append(unique, id)
	}
	if len(unique) == 0 {
		return out
	}
	var teams []model.Team
	if err := s.DB.Select("id, captain_id").Where("id IN ?", unique).Find(&teams).Error; err != nil {
		log.Printf("notify: load captains: %v", err)
		return out
	}
	for i := range teams {
		out[teams[i].ID] = teams[i].CaptainID
	}
	return out
}

// notifyMatchSettled 给已确认队伍的队长发「第 N 局已结算」。
func (s *Service) notifyMatchSettled(t *model.Tournament, matchNumber int) {
	if t == nil {
		return
	}
	var teamIDs []string
	if err := s.DB.Model(&model.Registration{}).
		Where("tournament_id = ? AND status = ?", t.ID, model.RegConfirmed).
		Pluck("team_id", &teamIDs).Error; err != nil {
		log.Printf("notify: load confirmed teams %s: %v", t.ID, err)
		return
	}
	captains := s.teamCaptainIDs(teamIDs)
	title := fmt.Sprintf("第 %d 局已结算", matchNumber)
	body := fmt.Sprintf("「%s」第 %d 局成绩已录入，积分榜已同步更新。", t.Title, matchNumber)
	link := "/tournaments/" + t.ID
	for _, teamID := range teamIDs {
		s.notify(captains[teamID], NotifyMatchSettled, title, body, link)
	}
}

// clipRunes 按字符（而不是字节）截断，中文不会被截出半个字。
func clipRunes(raw string, max int) string {
	if max <= 0 {
		return ""
	}
	runes := []rune(raw)
	if len(runes) <= max {
		return raw
	}
	return string(runes[:max])
}
