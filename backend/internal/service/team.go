package service

import (
	"crypto/rand"
	"errors"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/YtMour/ApexNexus/backend/internal/model"
	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// minMembersToRegister 是报名一场赛事要求的最少队员数。
//
// 2026-12-15 起战队不限人数、不分主力替补（维护者定的）：队里满 3 人就能报名，
// 报名时队长从队员里选 3～4 人上场（见 tournament.go 的 buildRegistrationRoster）。
const minMembersToRegister = 3

// 战队状态取值：status 列只有这两个合法值（与 User.Status 同一套口径）。
const (
	// TeamStatusActive 是正常战队（迁移默认值）。
	TeamStatusActive = "active"
	// TeamStatusSuspended 是被停用的战队：对外动作（发邀请 / 发转会邀请 /
	// 接受入队 / 报名）一律 409「战队已停用」，后台管理不受限。
	TeamStatusSuspended = "suspended"
)

var (
	teamTagPattern = regexp.MustCompile(`^[A-Z0-9]{2,5}$`)
	// teamNamePattern 是 v22 起的建队队名口径：3-24 位纯英文字母。
	//
	// 为什么收紧成 ASCII 字母：队名与缩写会原样进赛事记分表、直播字幕和
	// 对外公布的对阵图，中文与 emoji 在这三处都会糊成方块；而且纯字母让
	// 「重名判定」不必再处理全角/半角、繁简、变体选择符这些归一化黑洞。
	teamNamePattern = regexp.MustCompile(`^[A-Za-z]{3,24}$`)
)

// teamNameLettersMessage 是队名不合规时给用户的原话，handler / 前端都直接展示，
// 不要再拼裸正则：玩家看不懂 ^[A-Za-z]{3,24}$。
const teamNameLettersMessage = "战队名只能包含英文字母，3-24 位"

type CreateTeamInput struct {
	Name        string `json:"name"`
	Tag         string `json:"tag"`
	LogoURL     string `json:"logoUrl"`
	Description string `json:"description"`
}

type TeamMemberView struct {
	UserID         string    `json:"userId"`
	Username       string    `json:"username"`
	Nickname       string    `json:"nickname"` // 个人资料里的昵称（报名阵容用），没填时为空串
	EAID           string    `json:"eaId"`
	AvatarURL      string    `json:"avatarUrl"`
	RankTier       string    `json:"rankTier"`
	RankTierLabel  string    `json:"rankTierLabel"`
	PreferredRoles []string  `json:"preferredRoles"`
	EloRating      float64   `json:"eloRating"` // 和选手卡片同一个读数，报名时算平均 ELO 用
	EloGames       int       `json:"eloGames"`
	Role           string    `json:"role"`
	JoinedAt       time.Time `json:"joinedAt"`
}

type TeamView struct {
	ID          string           `json:"id"`
	Name        string           `json:"name"`
	Tag         string           `json:"tag"`
	LogoURL     string           `json:"logoUrl"`
	Description string           `json:"description"`
	CaptainID   string           `json:"captainId"`
	InviteCode  string           `json:"inviteCode,omitempty"`
	MemberCount int              `json:"memberCount"`
	Members     []TeamMemberView `json:"members"`
	// MercenaryCount 是本队生效中的雇佣兵人数（2026-12-15 起报名时最多算 2 人进人数）。
	MercenaryCount int `json:"mercenaryCount"`
	// Elo 是平均 ELO 和社区排名，只有战队详情带。
	Elo *TeamEloView `json:"elo,omitempty"`
	// VerifyStatus / VerifyNote 是赛事组对战队资料（队名/缩写/队徽）的审核结论。
	// 前端据此决定「能不能报名」以及给队长显示哪一句驳回理由。
	VerifyStatus model.VerifyStatus `json:"verifyStatus"`
	VerifyNote   string             `json:"verifyNote"`
	// Status / SuspendedAt 是战队启用状态（active / suspended）与最近一次停用时间：
	// suspended 冻结对外动作（申请 / 码入 / 邀请 / 审批通过一律 409），
	// 后台管理不受限。后台战队页据此画停用徽章与停用/恢复按钮。
	Status      string     `json:"status"`
	SuspendedAt *time.Time `json:"suspendedAt,omitempty"`
	CreatedAt   time.Time  `json:"createdAt"`
}

func buildTeamView(team *model.Team, includeInvite bool) *TeamView {
	view := &TeamView{
		ID:           team.ID,
		Name:         team.Name,
		Tag:          team.Tag,
		LogoURL:      team.LogoURL,
		Description:  team.Description,
		CaptainID:    team.CaptainID,
		MemberCount:  len(team.Members),
		VerifyStatus: team.VerifyStatus,
		VerifyNote:   team.VerifyNote,
		Status:       teamStatusOf(team),
		SuspendedAt:  team.SuspendedAt,
		CreatedAt:    team.CreatedAt,
		Members:      make([]TeamMemberView, 0, len(team.Members)),
	}
	if includeInvite {
		view.InviteCode = team.InviteCode
	}
	for _, member := range team.Members {
		item := TeamMemberView{
			UserID:   member.UserID,
			Role:     string(member.Role),
			JoinedAt: member.JoinedAt,
		}
		if member.User != nil {
			item.Username = member.User.Username
			item.Nickname = member.User.Nickname
			item.EAID = member.User.EAID
			item.AvatarURL = member.User.AvatarURL
			item.RankTier = string(member.User.RankTier)
			item.RankTierLabel = member.User.RankTier.Label()
			item.PreferredRoles = member.User.PreferredRoles
			item.EloRating, item.EloGames = playerEloSnapshot(member.User)
		}
		view.Members = append(view.Members, item)
	}
	return view
}

func isTeamMember(team *model.Team, userID string) bool {
	for _, member := range team.Members {
		if member.UserID == userID {
			return true
		}
	}
	return false
}

func isTeamCaptain(team *model.Team, userID string) bool {
	return team.CaptainID == userID
}

// isTeamApproved 判断战队是否已通过赛事组审核。
//
// 抽成函数而不是到处写 team.VerifyStatus == approved：
// 「能不能建队 / 能不能被申请 / 能不能报名」三处都读同一个结论，
// 以后要加「临时冻结」之类的状态，只需要改这里。
func isTeamApproved(team *model.Team) bool {
	return team != nil && team.VerifyStatus == model.VerifyApproved
}

// teamStatusOf 读战队启用状态：空串按 active 算。
//
// 空串不是非法值而是「迁移前的老行还没回填」的形态（手工库 / 早期数据），
// 统一在这里归一，四处闸门就不必各自写一遍 team.Status == "" 的兜底。
func teamStatusOf(team *model.Team) string {
	if team == nil || team.Status == "" {
		return TeamStatusActive
	}
	return team.Status
}

// isTeamSuspended 判断战队是否被停用。
//
// 停用 = 冻结「对外动作」：发邀请（战队页、自由人）/ 发转会邀请 / 接受入队 / 报名都读这一个结论；
// 后台管理（代建 / 改资料 / 审队 / 删队 / 停用恢复本身）不受限 ——
// 停用中的队恰恰要能改资料，否则停用就成了单向门。
// 抽成与 isTeamApproved 同款的纯函数，各个强制点读同一口径，不再各自写 == "suspended"。
func isTeamSuspended(team *model.Team) bool {
	return team != nil && teamStatusOf(team) == TeamStatusSuspended
}

// CreateTeam 创建战队，并把创建者设为队长。
//
// v22 起建队有三道硬闸门，顺序就是用户会依次撞上的顺序：
//  1. 必须登录 —— 没有身份，队长归属无从写起；
//  2. 选手资料必须已通过赛事组审核 —— 社区赛先核对 EA ID / 段位截图，
//     没核对过的人建出来的队不能进报名池，不如在创建这一步就挡住；
//  3. 队名 3-24 位纯英文字母、缩写 2-5 位大写字母或数字 —— 见 teamNamePattern。
//
// 新队一律落 pending（待赛事组审核）：队名/缩写本身就是审核项，
// 只有 approved 的战队才能被申请加入、才能报名。
func (s *Service) CreateTeam(user *model.User, in CreateTeamInput) (*TeamView, error) {
	if user == nil || strings.TrimSpace(user.ID) == "" {
		return nil, Unauthorized("请先登录")
	}
	if user.VerifyStatus != model.VerifyApproved {
		return nil, Forbidden("请先完成选手资料审核")
	}
	name, err := normalizeTeamName(in.Name)
	if err != nil {
		return nil, err
	}
	tag, err := normalizeTeamTag(in.Tag)
	if err != nil {
		return nil, err
	}
	// 队徽在建队时就走和 PATCH 同一套白名单：它最终会进 <img src>，
	// 建队口子不校验等于给伪协议开一条绕过路径。
	logo, err := normalizeTeamLogoURL(in.LogoURL)
	if err != nil {
		return nil, err
	}
	description, err := normalizeTeamDescription(in.Description)
	if err != nil {
		return nil, err
	}
	// 一人一队：已经在队里的人再建一支，会让报名归属、观战互斥、队长判定
	// 全部变成「看他当时点的哪个页面」。这里直接拦住，比事后合并数据便宜得多。
	if current, err := s.userTeamOf(user.ID); err != nil {
		return nil, err
	} else if current != nil {
		return nil, Conflict("你已加入「%s」，请先退出原战队再建队", current.Name)
	}

	var count int64
	if err := s.DB.Model(&model.Team{}).Where("LOWER(name) = ?", strings.ToLower(name)).Count(&count).Error; err != nil {
		return nil, err
	}
	if count > 0 {
		return nil, Conflict("战队名称已被占用")
	}

	team := &model.Team{
		ID:           uuid.NewString(),
		Name:         name,
		Tag:          tag,
		LogoURL:      logo,
		Description:  description,
		CaptainID:    user.ID,
		VerifyStatus: model.VerifyPending,
	}
	err = s.DB.Transaction(func(tx *gorm.DB) error {
		code, err := s.generateInviteCode(tx)
		if err != nil {
			return err
		}
		// InviteCode 列仍是 not null + unique：入队流程已改成申请制，
		// 但历史数据与旧接口（JoinTeamByCode）还要能查到它，所以照旧生成。
		team.InviteCode = code
		if err := tx.Create(team).Error; err != nil {
			return err
		}
		if err := tx.Create(&model.TeamMember{
			ID:       uuid.NewString(),
			TeamID:   team.ID,
			UserID:   user.ID,
			Role:     model.MemberCaptain,
			JoinedAt: time.Now().UTC(),
		}).Error; err != nil {
			return err
		}
		// 建队即队长：角色列同步升 captain（player → captain）。
		return s.syncCaptainRole(tx, user.ID)
	})
	if err != nil {
		return nil, ErrFromDB(err, "创建战队失败")
	}
	// 波 P35：写路径失效（列表 Bump + 详情 DEL）。
	s.InvalidateTeams(team.ID)
	return s.TeamDetail(team.ID, user.ID)
}

// purgeTeamRows 删除一支战队及其全部关系行（波 P113 抽公共）。
//
// LeaveTeam（最后一人退出自动注销）、DissolveTeam（队长注销）、
// DeleteTeamByAdmin（后台删队）三处共用同一张清理表：这些外键在 model 里
// 都没挂级联删除（models.go 不归本文件所有），漏删任何一张都会让
// DELETE teams 被数据库以外键冲突顶回来。调用方须已锁住 teams 行。
// keepResults=true 时保留单局成绩——DissolveTeam 的老行为（队长解散留档，
// 查得到「这支队当年打成什么样」）；退队自动注销与后台删队传 false。
// 判罚与审计三处都留着——它们是「对这支队的处置记录」。
func purgeTeamRows(tx *gorm.DB, teamID string, keepResults bool) error {
	cleanups := []struct {
		label string
		model any
		where string
		args  []any
	}{
		// 成员 / 申请 / 邀请 / 跳点 / 租借都只以 team_id 关联。
		{"战队成员", &model.TeamMember{}, "team_id = ?", []any{teamID}},
		{"入队申请", &model.TeamApplication{}, "team_id = ?", []any{teamID}},
		{"战队邀请", &model.TeamInvite{}, "team_id = ?", []any{teamID}},
		{"落点", &model.LandingPick{}, "team_id = ?", []any{teamID}},
		{"雇佣兵租借", &model.MercenaryLoan{}, "team_id = ?", []any{teamID}},
		{"雇佣兵关系", &model.MercenaryContract{}, "team_id = ?", []any{teamID}},
		// 赛事战队邀请（波 P10）：队级邀请也挂 team_id 外键，波 P26 修 bug ②
		// 时发现它没进清理表——注销闸门放行后删队就撞这张表的 FK。
		{"赛事战队邀请", &model.TournamentTeamInvite{}, "team_id = ?", []any{teamID}},
		// 转会报价与转会记录同时挂「从哪来」和「到哪去」两列，两个方向都要清。
		{"转会报价", &model.TransferOffer{}, "from_team_id = ? OR to_team_id = ?", []any{teamID, teamID}},
		{"转会记录", &model.Transfer{}, "from_team_id = ? OR to_team_id = ?", []any{teamID, teamID}},
		// 单局成绩：match_results.team_id 也是外键（DeleteTeamByAdmin 一直在清）。
		// keepResults=true 的注销路径跳过——队长解散留档老行为。
		{"单局成绩", &model.MatchResult{}, "team_id = ?", []any{teamID}},
		// 报名必须删：registrations.team_id 是 NOT NULL 外键，留着这张表就删不掉队伍。
		// 未结束的报名由调用方的闸门挡住（注销 409 / 退队自动注销只在没人报名的
		// 空队上触发），走到这里的每一行都是「已经出局」的历史记录。
		{"赛事报名", &model.Registration{}, "team_id = ?", []any{teamID}},
	}
	for _, item := range cleanups {
		if item.label == "单局成绩" && keepResults {
			continue
		}
		if err := tx.Where(item.where, item.args...).Delete(item.model).Error; err != nil {
			return E(500, "internal", "清理%s失败：%v", item.label, err)
		}
	}
	if err := tx.Where("id = ?", teamID).Delete(&model.Team{}).Error; err != nil {
		return err
	}
	return nil
}

func ErrFromDB(err error, fallback string) error {
	if err == nil {
		return nil
	}
	if appErr, ok := err.(*AppError); ok {
		return appErr
	}
	return E(500, "internal", "%s：%v", fallback, err)
}

func (s *Service) generateInviteCode(tx *gorm.DB) (string, error) {
	const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	for attempt := 0; attempt < 12; attempt++ {
		buf := make([]byte, 6)
		if _, err := rand.Read(buf); err != nil {
			return "", err
		}
		var b strings.Builder
		for _, v := range buf {
			b.WriteByte(alphabet[int(v)%len(alphabet)])
		}
		code := b.String()
		var count int64
		if err := tx.Model(&model.Team{}).Where("invite_code = ?", code).Count(&count).Error; err != nil {
			return "", err
		}
		if count == 0 {
			return code, nil
		}
	}
	return "", E(500, "internal", "邀请码生成失败，请重试")
}

// MyTeams 返回当前用户所在战队。
func (s *Service) MyTeams(userID string) ([]*TeamView, error) {
	var teams []model.Team
	err := s.DB.
		Preload("Members.User").
		Joins("JOIN team_members ON team_members.team_id = teams.id").
		Where("team_members.user_id = ?", userID).
		Order("teams.created_at ASC").
		Find(&teams).Error
	if err != nil {
		return nil, err
	}
	views := make([]*TeamView, 0, len(teams))
	for i := range teams {
		views = append(views, buildTeamView(&teams[i], true))
	}
	return views, s.fillMercenaryCounts(views)
}

// TeamDetail 返回战队详情；邀请码仅对队内成员可见。
func (s *Service) TeamDetail(teamID, viewerID string) (*TeamView, error) {
	// 波 P35：详情缓存 2s，viewerID 进 key（成员视角与普通视角的成员标记不同）。
	cacheKey := ""
	if s.cacheOn() {
		cacheKey = cacheNSTeamDetail + ":" + teamID + ":" + viewerID
		var cached TeamView
		if s.Cache.GetJSON(s.ctx(), cacheKey, &cached) {
			return &cached, nil
		}
	}
	var team model.Team
	if err := s.DB.Preload("Members.User").First(&team, "id = ?", teamID).Error; err != nil {
		return nil, NotFound("战队不存在")
	}
	view := buildTeamView(&team, isTeamMember(&team, viewerID))
	elo, err := s.teamElo(&team)
	if err != nil {
		return nil, err
	}
	view.Elo = elo
	if err := s.fillMercenaryCounts([]*TeamView{view}); err != nil {
		return nil, err
	}
	if cacheKey != "" {
		_ = s.Cache.SetJSON(s.ctx(), cacheKey, view, teamDetailTTL)
	}
	return view, nil
}

// FindTeamByInviteCode 按邀请码查战队。
//
// Deprecated: 邀请码入队已由「申请 → 队长审批」取代（见 team_apply.go），
// 路由 /api/invite-codes/:code 不再挂载。函数与下方 JoinTeamByCode 保留，
// 是因为历史数据、旧客户端与既有单测还在引用它们；新代码请走 ApplyToTeam。
//
// 返回的是「预览视图」：只有队名/标签/简介/人数，不带成员名单。
// 这个接口不需要登录，如果连阵容一起返回，就等于把 6 位邀请码变成了
// 「枚举全站战队 + 拿到每个队员 EA ID」的入口。
func (s *Service) FindTeamByInviteCode(code string) (*TeamView, error) {
	code = normalizeInviteCode(code)
	if code == "" {
		return nil, BadRequest("请输入邀请码")
	}
	var team model.Team
	if err := s.DB.Preload("Members.User").Where("invite_code = ?", code).First(&team).Error; err != nil {
		return nil, NotFound("邀请码无效或战队已解散")
	}
	view := buildTeamView(&team, false)
	// 人数照算，名单清空（frontend/src/features/team/dialogs.tsx 只用到 memberCount）。
	view.Members = make([]TeamMemberView, 0)
	return view, nil
}

// normalizeInviteCode 统一邀请码口径：去空白、转大写、只保留字母数字。
//
// 邀请码是人手抄写的，粘贴时常带空格或全角字符；统一在这里清洗，
// 避免「看起来一样但查不到」的入队失败。
func normalizeInviteCode(raw string) string {
	var b strings.Builder
	for _, r := range strings.ToUpper(strings.TrimSpace(raw)) {
		if (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		}
	}
	return b.String()
}

// userTeamOf 返回用户当前所在战队；没有队伍时返回 (nil, nil)。
//
// 一人一队是产品硬口径：报名归属、观战互斥、队长判定都建立在
// 「一个 user 只对应一支队」上，跨队会让这些判定全部含糊。
func (s *Service) userTeamOf(userID string) (*model.Team, error) {
	if strings.TrimSpace(userID) == "" {
		return nil, nil
	}
	var teams []model.Team
	err := s.DB.
		Joins("JOIN team_members ON team_members.team_id = teams.id").
		Where("team_members.user_id = ?", userID).
		Order("team_members.joined_at ASC").
		Limit(1).
		Find(&teams).Error
	if err != nil {
		return nil, err
	}
	if len(teams) == 0 {
		return nil, nil
	}
	return &teams[0], nil
}

// JoinTeamByCode 用邀请码加入战队。
//
// Deprecated: 这是 v16 之前的「队长发码、队员输码」流程，已被申请制
// （team_apply.go 的 ApplyToTeam / ReviewTeamApplication）取代，路由
// /api/teams/join 不再挂载。函数保留只为不破坏既有单测与历史调用，
// 它的语义也不再跟随新规则演进（例如不做「战队必须已审核」的检查）。
//
// 三层校验缺一不可：
//  1. 业务层：已在本队 / 已在别的队 / 战队满员，各给一句能直接照做的中文提示；
//  2. 事务层：锁住 teams 行再重数成员，避免两队并发抢最后一个空位；
//  3. 数据层：team_members(user_id) 唯一索引（见 database.Migrate），
//     即使前两层被绕过也不会出现一人多队。
func (s *Service) JoinTeamByCode(userID, code string) (*TeamView, error) {
	if strings.TrimSpace(userID) == "" {
		return nil, Unauthorized("请先登录")
	}
	inviteCode := normalizeInviteCode(code)
	if inviteCode == "" {
		return nil, BadRequest("请输入邀请码")
	}

	var team model.Team
	if err := s.DB.Preload("Members").Where("invite_code = ?", inviteCode).First(&team).Error; err != nil {
		return nil, NotFound("邀请码无效或战队已解散")
	}
	// 停用闸门：码入是对外的入队口子之一，停用队必须和申请制一样 409 ——
	// 只拦申请不拦码入，队长把旧邀请码发到群里就能绕过停用。
	if isTeamSuspended(&team) {
		return nil, Conflict("战队已停用，暂不接受入队")
	}
	if isTeamMember(&team, userID) {
		return nil, Conflict("你已在「%s」战队中，不需要重复加入", team.Name)
	}
	other, err := s.userTeamOf(userID)
	if err != nil {
		return nil, err
	}
	if other != nil {
		return nil, Conflict("你已加入「%s」，请先退出原战队再加入新队", other.Name)
	}

	err = s.DB.Transaction(func(tx *gorm.DB) error {
		var locked model.Team
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			First(&locked, "id = ?", team.ID).Error; err != nil {
			return NotFound("战队不存在")
		}
		if err := tx.Create(&model.TeamMember{
			ID:       uuid.NewString(),
			TeamID:   locked.ID,
			UserID:   userID,
			Role:     model.MemberMember,
			JoinedAt: time.Now().UTC(),
		}).Error; err != nil {
			return err
		}
		return endMercenaryContractsOnJoin(tx, locked.ID, userID)
	})
	if err != nil {
		if appErr, ok := err.(*AppError); ok {
			return nil, appErr
		}
		// 唯一索引冲突（并发下同一个人被两队同时加入）走这里。
		return nil, Conflict("加入失败：你已经在其它战队中，或该战队名额刚被占满")
	}
	s.InvalidateTeams(team.ID)
	return s.TeamDetail(team.ID, userID)
}

// UpdateMemberRole 队长调整队员定位/队长转移。
func (s *Service) UpdateMemberRole(actorID, teamID, targetUserID, role string) (*TeamView, error) {
	var team model.Team
	if err := s.DB.Preload("Members").First(&team, "id = ?", teamID).Error; err != nil {
		return nil, NotFound("战队不存在")
	}
	if err := AuthorizeTeamRoleChange(&team, actorID); err != nil {
		return nil, err
	}
	memberRole := model.MemberRole(role)
	switch memberRole {
	case model.MemberCaptain, model.MemberMember:
	case model.MemberSub:
		// 2026-12-15 起不分主力替补：只剩「队长转让」和「设为普通队员」两种调整。
		return nil, BadRequest("战队已不分主力和替补")
	default:
		return nil, BadRequest("未知的队内角色")
	}

	var target *model.TeamMember
	for i := range team.Members {
		if team.Members[i].UserID == targetUserID {
			target = &team.Members[i]
			break
		}
	}
	if target == nil {
		return nil, NotFound("该玩家不在战队中")
	}

	err := s.DB.Transaction(func(tx *gorm.DB) error {
		if memberRole == model.MemberCaptain {
			// 队长转让：原队长降为普通队员，目标升为队长。
			if err := tx.Model(&model.TeamMember{}).
				Where("team_id = ? AND user_id = ?", teamID, actorID).
				Update("role", model.MemberMember).Error; err != nil {
				return err
			}
			if err := tx.Model(&model.TeamMember{}).
				Where("team_id = ? AND user_id = ?", teamID, targetUserID).
				Update("role", model.MemberCaptain).Error; err != nil {
				return err
			}
			if err := tx.Model(&model.Team{}).Where("id = ?", teamID).
				Update("captain_id", targetUserID).Error; err != nil {
				return err
			}
			// 队长身份对齐角色列：目标升 captain；原队长没有别的队就降回 player。
			if err := s.syncCaptainRole(tx, targetUserID); err != nil {
				return err
			}
			return s.syncCaptainRole(tx, actorID)
		}
		if err := tx.Model(&model.TeamMember{}).
			Where("team_id = ? AND user_id = ?", teamID, targetUserID).
			Update("role", memberRole).Error; err != nil {
			return err
		}
		return s.syncCaptainRole(tx, targetUserID)
	})
	if err != nil {
		return nil, ErrFromDB(err, "调整队内角色失败")
	}
	s.InvalidateTeams(teamID)
	return s.TeamDetail(teamID, actorID)
}

// RemoveTeamMember 队长移除成员，或成员自行退出。
func (s *Service) RemoveTeamMember(actorID, teamID, targetUserID string) error {
	var team model.Team
	if err := s.DB.Preload("Members").First(&team, "id = ?", teamID).Error; err != nil {
		return NotFound("战队不存在")
	}
	if err := AuthorizeTeamMemberRemoval(&team, actorID, targetUserID); err != nil {
		return err
	}
	if targetUserID == team.CaptainID && len(team.Members) > 1 {
		return BadRequest("队长请先转让队长身份，或让所有队员先离队")
	}

	return s.DB.Transaction(func(tx *gorm.DB) error {
		if targetUserID == team.CaptainID {
			locked, err := lockTeamForDeletion(tx, team.ID)
			if err != nil {
				return err
			}
			var others int64
			if err := tx.Model(&model.TeamMember{}).Where("team_id=? AND user_id<>?", locked.ID, targetUserID).Count(&others).Error; err != nil {
				return err
			}
			if locked.CaptainID != targetUserID || others > 0 {
				return Conflict("队长或成员刚刚变动，请刷新后重试")
			}
			if err := guardEPTeamDeletion(tx, locked.ID); err != nil {
				return err
			}
		}
		if err := tx.Where("team_id = ? AND user_id = ?", teamID, targetUserID).
			Delete(&model.TeamMember{}).Error; err != nil {
			return err
		}
		if targetUserID == team.CaptainID {
			// 队长是最后一名成员，移除即解散：队没了，角色列降回 player。
			if err := tx.Where("id = ?", teamID).Delete(&model.Team{}).Error; err != nil {
				return err
			}
			return s.syncCaptainRole(tx, targetUserID)
		}
		return nil
	})
}

// ---------------------------------------------------------------------------
// 退出 / 注销战队：一人一队的两个出口
// ---------------------------------------------------------------------------
//
// 退出与注销方向不同，别混成同一件事：
//
//   - 退出（leave）：普通队员自己走。队长必须先转让 —— 队长走了，这支队的
//     报名、通知、名额就都没有归属了；而队员走只是少一个人。
//   - 注销（dissolve）：队长把整支队解散。确认队名 + 先退赛两道闸门，
//     因为它是不可撤销的：成员、申请、转会、邀请、跳点、租借一起清掉。
//
// 资格判定同样抽成纯函数（authorizeTeamLeave / authorizeTeamDissolve），
// 这样「非成员 / 队长 / 队名不符 / 有报名」这张矩阵能在几毫秒内断言完，
// 不必为一次权限回归起一套 Postgres（见 team_edit_test.go）。

// registrationStatusOpen 判断一条报名是否「还没结束」。
//
// pending / confirmed / waitlist 是「还在这场比赛里」的三种状态
// （与报名状态机同款口径）；withdrawn / disqualified
// 已经出局，只剩一条历史记录，不再挡注销。
func registrationStatusOpen(status model.RegistrationStatus) bool {
	switch status {
	case model.RegPending, model.RegConfirmed, model.RegWaitlist:
		return true
	default:
		return false
	}
}

// openRegistrationCount 数某支队「未结束的报名」。
//
// 为什么在事务里重查一次而不是用事务外读到的数：注销与报名可以同时到达，
// 事务外读到 0 之后、真删之前，队长完全可能刚提交了一场赛事；
// 判据必须和删库发生在同一个事务里，才谈得上「先退赛」这条闸门。
//
// 波 P26 修：还得看赛事本身有没有结束——已打完 / 已取消的赛事里，
// 报名永远停在 confirmed 不动，老口径把它也数成「未结束的报名」，
// 队长打完一场想注销战队就被 409 挡住，退出报名按钮又只挂在报名中的赛事上，
// 等于永远退不干净。已结束 / 已取消的赛事不再计入未结束报名。
// 已完赛的 EP 赛事另由 guardEPTeamDeletion 提示保留数据，不能让队长去退一场已结束的比赛。
func openRegistrationCount(tx *gorm.DB, teamID string) (int64, error) {
	var count int64
	err := tx.Model(&model.Registration{}).
		Where("team_id = ? AND status IN ?", teamID, []model.RegistrationStatus{
			model.RegPending, model.RegConfirmed, model.RegWaitlist,
		}).
		Where(
			"tournament_id IN (SELECT id FROM tournaments WHERE status NOT IN ?)",
			[]model.TournamentStatus{model.TStatusFinished, model.TStatusCancelled},
		).
		Count(&count).Error
	return count, err
}

// teamLeaveFacts 是「能不能退出」需要的全部事实。
type teamLeaveFacts struct {
	Team    *model.Team // 含 Members
	ActorID string
}

// authorizeTeamLeave 判定退出资格：队员可以退，队长必须先转让。
//
// 顺序是先判队长再判成员：队长一定是成员，先判队长才能给出
// 「请先转让」这句能照做的提示，而不是泛泛的「你不在该战队中」。
func authorizeTeamLeave(f teamLeaveFacts) error {
	if f.Team == nil {
		return NotFound("战队不存在")
	}
	if strings.TrimSpace(f.ActorID) == "" {
		return Unauthorized("请先登录")
	}
	if isTeamCaptain(f.Team, f.ActorID) {
		return Conflict("队长请先转让队长身份，或直接注销战队")
	}
	if !isTeamMember(f.Team, f.ActorID) {
		return Forbidden("你不在该战队中")
	}
	return nil
}

// teamNameConfirmed 判定注销确认名是否与队名一致。
//
// 比较前只去首尾空白：队长是从页面上复制队名来粘贴的，多带一个空格
// 不该被判成「输错了」；除此之外必须一字不差 —— 大小写不敏感或前缀匹配
// 都会把「防误点」这道闸门重新放开，而注销是不可撤销的。
func teamNameConfirmed(name, confirm string) bool {
	return name != "" && strings.TrimSpace(confirm) == name
}

// teamDissolveFacts 是「能不能注销」需要的全部事实。
type teamDissolveFacts struct {
	Team              *model.Team
	ActorID           string
	ConfirmName       string
	OpenRegistrations int64
}

// authorizeTeamDissolve 判定注销资格，顺序就是用户会依次撞上的顺序：
//
//  1. 战队存在 / 已登录 / 必须是队长 —— 注销会删掉整支队，不能放给队员；
//  2. 仍有未结束的报名 → 409「请先退赛」：报名把队伍名额、赛程、对阵图
//     都算进去了，先删队伍会让这三处同时悬空；
//  3. confirmName 必须与队名完全一致 —— 防误点的最后一道。
func authorizeTeamDissolve(f teamDissolveFacts) error {
	if f.Team == nil {
		return NotFound("战队不存在")
	}
	if strings.TrimSpace(f.ActorID) == "" {
		return Unauthorized("请先登录")
	}
	if !isTeamCaptain(f.Team, f.ActorID) {
		return Forbidden("仅队长可注销战队")
	}
	if f.OpenRegistrations > 0 {
		return Conflict("队伍仍有未结束的报名，请先退赛再注销战队")
	}
	if !teamNameConfirmed(f.Team.Name, f.ConfirmName) {
		return BadRequest("请输入完整队名「%s」确认注销", f.Team.Name)
	}
	return nil
}

// LeaveTeam 队员主动退出战队。
//
// 三步缺一不可：
//  1. 事务外快失败（不存在 / 不是队员 / 是队长）—— 大部分请求在这里就回去；
//  2. 事务内锁住 teams 行、重读成员再判一次：进事务前队长可能刚把身份转给了
//     这个人（转队长与退出同时点，不重判就会有唯一队长走掉）；
//  3. 删成员行 + 把这个人的待审申请一并作废。
//
// 第 3 步里「作废」而不是删除：申请是「谁申请过」的留痕，队长可能刚在
// 审批队列里看到这一条，删掉会让他的队列凭空少一行；而且玩家自己
// 在「我的申请」里也还能看到「因为退队而作废」的理由。
func (s *Service) LeaveTeam(actor *model.User, teamID string) error {
	if actor == nil || strings.TrimSpace(actor.ID) == "" {
		return Unauthorized("请先登录")
	}
	id := strings.TrimSpace(teamID)
	if id == "" {
		return NotFound("战队不存在")
	}
	var team model.Team
	if err := s.DB.Preload("Members").First(&team, "id = ?", id).Error; err != nil {
		return NotFound("战队不存在")
	}
	if err := authorizeTeamLeave(teamLeaveFacts{Team: &team, ActorID: actor.ID}); err != nil {
		return err
	}

	// dissolved 由事务内回传：最后一人退出 = 战队自动注销（波 P113）。
	dissolved := false
	teamName := team.Name
	err := s.DB.Transaction(func(tx *gorm.DB) error {
		var locked model.Team
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			First(&locked, "id = ?", team.ID).Error; err != nil {
			return NotFound("战队不存在")
		}
		var members []model.TeamMember
		if err := tx.Where("team_id = ?", locked.ID).Find(&members).Error; err != nil {
			return err
		}
		locked.Members = members
		if err := authorizeTeamLeave(teamLeaveFacts{Team: &locked, ActorID: actor.ID}); err != nil {
			return err
		}
		if err := tx.Where("team_id = ? AND user_id = ?", locked.ID, actor.ID).
			Delete(&model.TeamMember{}).Error; err != nil {
			return err
		}
		// 波 P113：最后一人退出 → 战队自动注销。老行为只删成员行，队壳留在
		// 列表里（0 人 · 未指派）越积越多——真人建队、全员退完、队还在。
		// 注销前最后一道闸：还有未结束的报名就不拆，留壳给人看，后台能删。
		var remaining int64
		if err := tx.Model(&model.TeamMember{}).Where("team_id = ?", locked.ID).Count(&remaining).Error; err != nil {
			return err
		}
		if remaining == 0 {
			open, err := openRegistrationCount(tx, locked.ID)
			if err != nil {
				return err
			}
			if open > 0 {
				// 还有未结束的报名：留壳（registrations.team_id 外键还挂着），
				// 报名结束后的下一次退出或后台删队再收走。
				return s.syncCaptainRole(tx, actor.ID)
			}
			if err := purgeTeamRows(tx, locked.ID, false); err != nil {
				return err
			}
			dissolved = true
			teamName = locked.Name
			return s.syncCaptainRole(tx, actor.ID)
		}
		// 退队的多半是队员（队长得先转让）；万一 captain_id 还指着他就维持队长，
		// 对齐函数按真身份算，不会误降。
		return s.syncCaptainRole(tx, actor.ID)
	})
	if err != nil {
		if _, ok := err.(*AppError); ok {
			return err
		}
		return ErrFromDB(err, "退出战队失败")
	}
	s.InvalidateTeams(teamID)
	if dissolved {
		// 最后一人给自己一句准信：队是他退掉的，不给通知只会看到「我的战队」变空。
		s.notify(actor.ID, NotifyTeamVerify, "战队已注销",
			"你是「"+teamName+"」的最后一名成员，退出后战队已自动注销。", "/teams")
	}
	return nil
}

// DissolveTeam 队长注销（解散）自己的战队。
//
// 与 DeleteTeamByAdmin 的区别：后台是运营清理，这里是队长解散，
// 所以多两道用户侧闸门（确认队名 / 先退赛），清的是「用户看得见的关系行」。
//
// 为什么要在事务里逐张删：这些外键在 model 里都没挂级联删除
// （models.go 不归本文件所有），漏删任何一张都会让 DELETE teams 被数据库
// 以外键冲突顶回来，队长看到的只是「服务器开小差」。顺序与
// DeleteTeamByAdmin 一致：先子表，最后删队伍。
func (s *Service) DissolveTeam(actor *model.User, teamID, confirmName string) error {
	if actor == nil || strings.TrimSpace(actor.ID) == "" {
		return Unauthorized("请先登录")
	}
	id := strings.TrimSpace(teamID)
	if id == "" {
		return NotFound("战队不存在")
	}
	var team model.Team
	if err := s.DB.Preload("Members").First(&team, "id = ?", id).Error; err != nil {
		return NotFound("战队不存在")
	}
	open, err := openRegistrationCount(s.DB, team.ID)
	if err != nil {
		return ErrFromDB(err, "查询战队报名失败")
	}
	if err := authorizeTeamDissolve(teamDissolveFacts{
		Team:              &team,
		ActorID:           actor.ID,
		ConfirmName:       confirmName,
		OpenRegistrations: open,
	}); err != nil {
		return err
	}

	// 通知对象由事务内重读的结果填充（见下）：删完库就查不到该通知谁了，
	// 而事务外这份 team.Members 可能已经过期（并发加入的人不在里面）。
	memberIDs := make([]string, 0, len(team.Members))

	err = s.DB.Transaction(func(tx *gorm.DB) error {
		locked, err := lockTeamForDeletion(tx, team.ID)
		if err != nil {
			return err
		}
		// 锁内重判：进事务前队长可能刚把身份转走，也可能刚报上一场赛事。
		open, err := openRegistrationCount(tx, locked.ID)
		if err != nil {
			return err
		}
		if err := authorizeTeamDissolve(teamDissolveFacts{
			Team:              locked,
			ActorID:           actor.ID,
			ConfirmName:       confirmName,
			OpenRegistrations: open,
		}); err != nil {
			return err
		}
		if err := guardEPTeamDeletion(tx, locked.ID); err != nil {
			return err
		}

		var members []model.TeamMember
		if err := tx.Where("team_id = ?", locked.ID).Find(&members).Error; err != nil {
			return err
		}
		memberIDs = memberIDs[:0]
		for i := range members {
			memberIDs = append(memberIDs, members[i].UserID)
		}

		// 波 P113：清理表与退队自动注销 / 后台删队共用 purgeTeamRows；
		// keepResults=true 保留单局成绩（队长解散留档老行为）。
		// 判罚与审计留着：它们是「对这支队的处置记录」，队伍没了也要能查
		// 「当时为什么罚它、谁批的」。
		if err := purgeTeamRows(tx, locked.ID, true); err != nil {
			return err
		}
		// 队没了：队长的角色列降回 player（他还带着别的队的话对齐函数会留住）。
		return s.syncCaptainRole(tx, actor.ID)
	})
	if err != nil {
		if _, ok := err.(*AppError); ok {
			return err
		}
		return ErrFromDB(err, "注销战队失败")
	}

	// 通知放在事务之后：事务回滚时通知不能先发出去；而 notify 是静默的，
	// 通知写失败也不会把「队伍已经删掉」这个事实回滚回去。
	for _, userID := range memberIDs {
		s.notify(userID, NotifyTeamVerify, "战队已注销",
			"「"+team.Name+"」已被队长注销，战队页与队内频道已关闭。", "/teams")
	}
	return nil
}

// 战队列表分页常量（波 P103）。
//
// teamListDefaultLimit 保留 P100/P102 的缺省 12：不传 limit 的调用方（首页
// 推荐位、老前端）行为不变。teamListMaxLimit 从 50 拆到 5000——50 是「cap
// 落进可见数据量」的老毛病（战队一多，第 2 页起就取不到），分页组件接上后
// cap 只留「挡住 limit=999999 拖全表」的工程保险职责。
const (
	teamListDefaultLimit = 12
	teamListMaxLimit     = 5000
)

// teamListPage 是战队列表缓存条目：一页 views 连同**同一次快照**的总数。
//
// 波 P103：为什么 total 跟 views 一起缓存、而不是每次现查 Count——
// total 与 items 必须来自同一时刻，否则「Count 说 4 页、第 4 页缓存里是空的」
// 这种撕裂会直接变成前端分页条上的空白页；同快照一起写、一起 5s 过期，
// 分页条页数与实际条目数永远自洽。缓存键带 limit+offset，每页各一条。
type teamListPage struct {
	Items []*TeamView `json:"items"`
	Total int         `json:"total"`
}

// ListTeams 返回社区战队名册（公开信息，不含邀请码）。
//
// 波 P103：加 offset + total——第二个返回值是**同 scope 总数**（战队全量，
// 不受 limit/offset 影响），前端分页组件拿它算页数。
func (s *Service) ListTeams(limit, offset int) ([]*TeamView, int, error) {
	if limit <= 0 {
		limit = teamListDefaultLimit
	}
	if limit > teamListMaxLimit {
		limit = teamListMaxLimit
	}
	if offset < 0 {
		offset = 0
	}
	// 波 P35：战队列表是首页与战队页共享的热读面——版本号缓存 5s，
	// 写路径（建队/入队/退队/改资料）Bump 后新请求才见新阵容。
	// 波 P103：键必须带 offset，否则第 2 页会命中第 1 页的缓存。
	cacheKey := ""
	if s.cacheOn() {
		cacheKey = cacheNSTeams + ":" + s.Cache.Version(s.ctx(), cacheNSTeams) +
			":" + strconv.Itoa(limit) + ":" + strconv.Itoa(offset)
		// 波 P102：make 而不是 var——缓存命中反序列化出来的 nil slice
		// 会原样当 {"items": null} 回给前端（P100 收藏榜同形态）。
		cached := teamListPage{Items: make([]*TeamView, 0)}
		if s.Cache.GetJSON(s.ctx(), cacheKey, &cached) {
			return cached.Items, cached.Total, nil
		}
	}
	// 波 P103：total 是战队总数，不带 limit/offset——分页条要的是「一共几支队」。
	// 表规模小（几百行）且跟着 5s 缓存走，不是热查询。
	var total int64
	if err := s.DB.Model(&model.Team{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var teams []model.Team
	if err := s.DB.Preload("Members.User").
		Order("created_at ASC").Limit(limit).Offset(offset).Find(&teams).Error; err != nil {
		return nil, 0, err
	}
	views := make([]*TeamView, 0, len(teams))
	for i := range teams {
		views = append(views, buildTeamView(&teams[i], false))
	}
	if err := s.fillMercenaryCounts(views); err != nil {
		return nil, 0, err
	}
	page := teamListPage{Items: views, Total: int(total)}
	if cacheKey != "" {
		_ = s.Cache.SetJSON(s.ctx(), cacheKey, page, teamListTTL)
	}
	return views, page.Total, nil
}

// TeamMembersByIDs 批量读取团队用于赛事展示。
func (s *Service) loadTeamsByIDs(ids []string) (map[string]*model.Team, error) {
	out := map[string]*model.Team{}
	if len(ids) == 0 {
		return out, nil
	}
	var teams []model.Team
	if err := s.DB.Preload("Members.User").Where("id IN ?", ids).Find(&teams).Error; err != nil {
		return nil, err
	}
	for i := range teams {
		out[teams[i].ID] = &teams[i]
	}
	return out, nil
}

// ---------------------------------------------------------------------------
// 战队资料编辑（队长改队名 / 标签 / 简介 / 队徽）
// ---------------------------------------------------------------------------

const (
	teamDescMaxRunes = 280
	teamLogoMaxRunes = 512
	// teamUploadPrefix 必须与 upload.Store 的 publicPrefix 保持一致
	// （internal/upload/store.go 的 defaultPublicPrefix），
	// 否则「刚上传成功的队徽」会被自己的白名单挡下来。
	teamUploadPrefix = "/uploads/"
	// teamAssetPrefix 是 web 镜像内的一级静态队徽目录（波 P124.1）。
	teamAssetPrefix = "/assets/"
)

// UpdateTeamInput 是 PATCH /api/teams/:id 的入参。
//
// 全部字段用指针是 PATCH 语义的硬要求：值语义会让「没传这个字段」和
// 「传了空字符串」变成同一件事。前者不该动数据，后者是队长主动清空简介 /
// 队徽，必须真的落库 —— 用指针才能区分这两种意图。
type UpdateTeamInput struct {
	Name        *string `json:"name"`
	Tag         *string `json:"tag"`
	LogoURL     *string `json:"logoUrl"`
	Description *string `json:"description"`
}

// authorizeTeamEdit 判定「谁能改战队资料」：只有该队队长。
//
// 抽成纯函数是为了能脱离数据库断言这条口径（见 team_edit_test.go）：
// 它是战队资料唯一的写入口，一旦放宽，任何人都能改别人的队名与队徽。
func authorizeTeamEdit(team *model.Team, actorID string) error {
	if team == nil {
		return NotFound("战队不存在")
	}
	if strings.TrimSpace(actorID) == "" {
		return Unauthorized("请先登录")
	}
	if !isTeamCaptain(team, actorID) {
		return Forbidden("仅队长可修改战队资料")
	}
	return nil
}

// normalizeTeamName 校验并归一队名：去首尾空白，3-24 位纯英文字母。
//
// 为什么必须是 ASCII 字母：队名与缩写会原样进赛事记分表、直播字幕与
// 对外公布的对阵图，中文与 emoji 在这三处都会糊成方块；纯字母也让
// 「重名判定」不必再处理全角/半角、繁简、变体选择符这些归一化黑洞。
//
// 为什么建队与改名共用这一个口径：只拦建队的话，「先随便建一支、
// 再 PATCH 改成中文」就是一条现成的绕过路径 —— 同一个字段只留一条规则。
// 历史队名（种子里有带空格的 "Neon Wraiths"）仍可正常使用，
// 只要队长不动队名就不会被这条校验挡住。
func normalizeTeamName(raw string) (string, error) {
	name := strings.TrimSpace(raw)
	if !teamNamePattern.MatchString(name) {
		return "", BadRequest(teamNameLettersMessage)
	}
	return name, nil
}

// normalizeTeamTag 校验并归一战队标签：去空白、转大写，2-5 位大写字母或数字。
//
// 统一转大写是为了让「唯一性」可判定：不归一的话 apx / APX 会成为两个
// 视觉上完全相同的标签，观众在赛事列表里根本分不出是两支队。
func normalizeTeamTag(raw string) (string, error) {
	tag := strings.ToUpper(strings.TrimSpace(raw))
	if !teamTagPattern.MatchString(tag) {
		return "", BadRequest("战队标签需为 2-5 位大写字母或数字")
	}
	return tag, nil
}

// normalizeTeamLogoURL 校验队徽地址，只放行两类值：
//  1. 站内上传路径（/uploads/ 开头）；
//  2. http(s) 绝对地址且带主机名。
//
// 白名单而不是黑名单：队徽最终会进 <img src>，放开任意字符串等于把
// javascript: / data: 这类伪协议直接送进前端渲染路径。
// 空字符串是合法的 —— 它表示「清空队徽」。
func normalizeTeamLogoURL(raw string) (string, error) {
	logo := strings.TrimSpace(raw)
	if logo == "" {
		return "", nil
	}
	if len([]rune(logo)) > teamLogoMaxRunes {
		return "", BadRequest("队徽地址最多 %d 个字符", teamLogoMaxRunes)
	}
	// 波 P124.1：/assets/ 是前端打包进 web 镜像的一级队徽（杯赛 15 队），
	// 和 /uploads/ 一样是站内可信路径——不开这个口子,杯赛队队长在编辑
	// 框里看到自己的 /assets 队徽、原样保存反而 400。
	if strings.HasPrefix(logo, teamUploadPrefix) || strings.HasPrefix(logo, teamAssetPrefix) {
		// 站内路径不允许出现上跳段：静态目录只服务这两个前缀下的子目录，
		// 放行 ".." 等于给出一个探测服务器任意文件的字符串入口。
		if strings.Contains(logo, "..") {
			return "", BadRequest("队徽地址不合法")
		}
		return logo, nil
	}
	parsed, err := url.Parse(logo)
	if err == nil && (parsed.Scheme == "http" || parsed.Scheme == "https") && parsed.Host != "" {
		return logo, nil
	}
	return "", BadRequest("队徽需为 %s 开头的站内图片或 http(s) 图片地址", teamUploadPrefix)
}

// normalizeTeamDescription 校验并归一简介：去首尾空白，最多 280 个字符。
func normalizeTeamDescription(raw string) (string, error) {
	desc := strings.TrimSpace(raw)
	if len([]rune(desc)) > teamDescMaxRunes {
		return "", BadRequest("战队简介最多 %d 字", teamDescMaxRunes)
	}
	return desc, nil
}

// teamUpdateColumns 把 patch 折叠成「真正要写的列」。
//
// 三件事合在一个纯函数里，是为了不起数据库就能断言全部校验规则：
//  1. 对出现的字段做归一化 + 校验，不合法直接 400；
//  2. 丢掉与库里现值相同的字段 —— 空 patch 和「原值提交」都不产生写入，
//     也顺带避免了「自己的队名当然已被占用」这种假冲突；
//  3. 返回 gorm 的 map 载荷（map 而不是 struct，才能把字段写成空字符串，
//     struct 更新会跳过零值，队长就永远清不掉简介）。
//
// 返回空（nil）map 表示无事可做，UpdateTeam 会跳过事务直接回当前视图。
func teamUpdateColumns(team *model.Team, in UpdateTeamInput) (map[string]any, error) {
	if team == nil {
		return nil, NotFound("战队不存在")
	}
	columns := make(map[string]any, 4)

	if in.Name != nil {
		// 波 P124.1：队名没动就跳过校验——开通链建的中文队名（曙光列车）
		// 本来就不符合 ^[A-Za-z]{3,24}$，队长改个队徽不该被队名校验连坐。
		// 改名时才要求合规（新名字进记分表/字幕，口径不变）。
		if strings.TrimSpace(*in.Name) != team.Name {
			name, err := normalizeTeamName(*in.Name)
			if err != nil {
				return nil, err
			}
			if name != team.Name {
				columns["name"] = name
			}
		}
	}
	if in.Tag != nil {
		tag, err := normalizeTeamTag(*in.Tag)
		if err != nil {
			return nil, err
		}
		if tag != team.Tag {
			columns["tag"] = tag
		}
	}
	if in.LogoURL != nil {
		logo, err := normalizeTeamLogoURL(*in.LogoURL)
		if err != nil {
			return nil, err
		}
		if logo != team.LogoURL {
			columns["logo_url"] = logo
		}
	}
	if in.Description != nil {
		desc, err := normalizeTeamDescription(*in.Description)
		if err != nil {
			return nil, err
		}
		if desc != team.Description {
			columns["description"] = desc
		}
	}
	// 驳回或要求补充后，队长实际修改资料才重新送审。普通未提交和已通过的战队保持原状态。
	if len(columns) > 0 && (team.VerifyStatus == model.VerifyRejected ||
		(team.VerifyStatus == model.VerifyNone && strings.TrimSpace(team.VerifyNote) != "")) {
		columns["verify_status"] = string(model.VerifyPending)
		columns["verify_note"] = ""
		columns["verified_at"] = nil
		columns["verified_by"] = nil
	}
	if len(columns) == 0 {
		return nil, nil
	}
	return columns, nil
}

// teamNameTaken 判断队名是否已被「别的战队」占用（大小写不敏感，排除自己）。
//
// 用 LOWER(name) 而不是 name = ?：Postgres 的唯一索引区分大小写，
// 「Apex」和「apex」在库里是两行，但产品口径是同一支队名。
func teamNameTaken(tx *gorm.DB, name, excludeID string) (bool, error) {
	var count int64
	err := tx.Model(&model.Team{}).
		Where("id <> ? AND LOWER(name) = ?", excludeID, strings.ToLower(name)).
		Count(&count).Error
	if err != nil {
		return false, err
	}
	return count > 0, nil
}

// teamTagTaken 判断标签是否已被别的战队占用（同样排除自己）。
func teamTagTaken(tx *gorm.DB, tag, excludeID string) (bool, error) {
	var count int64
	err := tx.Model(&model.Team{}).
		Where("id <> ? AND UPPER(tag) = ?", excludeID, tag).
		Count(&count).Error
	if err != nil {
		return false, err
	}
	return count > 0, nil
}

// isTeamUniqueViolation 把数据库层的唯一索引冲突翻译成 409。
//
// 应用层已经先查过重名，但两个人同时改名时两边都能通过检查，
// 最后由 teams.name 的唯一索引兜住。这一层如果不翻译，
// 用户看到的会是「服务器开小差了」而不是「这个名字被占了」。
func isTeamUniqueViolation(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "duplicate key") ||
		strings.Contains(msg, "unique constraint") ||
		strings.Contains(msg, "unique violation") ||
		strings.Contains(msg, "23505")
}

// UpdateTeam 队长修改战队资料（队名 / 标签 / 队徽 / 简介）。
//
// 流程分两段，顺序有讲究：
//  1. 事务外先读一次，做「战队不存在 404 / 不是队长 403」的快失败，
//     顺便算出空 patch —— 没有实际改动就不必开事务；
//  2. 事务内用 SELECT ... FOR UPDATE 锁住该行，再重新判权、重新算列。
//     因为读锁到写库之间，队长可能刚把身份转给别人，队名也可能被另一支队抢走。
func (s *Service) UpdateTeam(actor *model.User, teamID string, in UpdateTeamInput) (*TeamView, error) {
	if actor == nil || strings.TrimSpace(actor.ID) == "" {
		return nil, Unauthorized("请先登录")
	}
	teamID = strings.TrimSpace(teamID)
	if teamID == "" {
		return nil, NotFound("战队不存在")
	}

	var team model.Team
	if err := s.DB.First(&team, "id = ?", teamID).Error; err != nil {
		return nil, NotFound("战队不存在")
	}
	if err := authorizeTeamEdit(&team, actor.ID); err != nil {
		return nil, err
	}
	// 空 patch / 全是原值：连事务都不必开，直接回当前视图。
	resubmitted := false
	if columns, err := teamUpdateColumns(&team, in); err != nil {
		return nil, err
	} else if len(columns) == 0 {
		return s.TeamDetail(team.ID, actor.ID)
	}

	err := s.DB.Transaction(func(tx *gorm.DB) error {
		var locked model.Team
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			First(&locked, "id = ?", team.ID).Error; err != nil {
			return NotFound("战队不存在")
		}
		// 锁内重新判权：进事务前队长可能刚把身份转给了别人。
		if err := authorizeTeamEdit(&locked, actor.ID); err != nil {
			return err
		}
		columns, err := teamUpdateColumns(&locked, in)
		if err != nil {
			return err
		}
		resubmitted = columns["verify_status"] == string(model.VerifyPending)
		if len(columns) == 0 {
			return nil
		}
		if name, ok := columns["name"].(string); ok {
			taken, err := teamNameTaken(tx, name, locked.ID)
			if err != nil {
				return err
			}
			if taken {
				return Conflict("战队名称已被占用")
			}
		}
		if tag, ok := columns["tag"].(string); ok {
			taken, err := teamTagTaken(tx, tag, locked.ID)
			if err != nil {
				return err
			}
			if taken {
				return Conflict("战队标签已被占用")
			}
		}
		return tx.Model(&model.Team{}).Where("id = ?", locked.ID).Updates(columns).Error
	})
	if err != nil {
		if isTeamUniqueViolation(err) {
			return nil, Conflict("战队名称或标签已被占用")
		}
		return nil, ErrFromDB(err, "更新战队资料失败")
	}
	// 波 P27：驳回 → 整改 → 重提这条链路要给队长一句准信。复用审核通知的
	// pending 分支（「资料已重新进入待审核队列」），事务后发：回滚时不响。
	if resubmitted {
		var fresh model.Team
		if err := s.DB.First(&fresh, "id = ?", team.ID).Error; err == nil {
			s.notifyTeamVerify(&fresh)
		}
	}
	s.InvalidateTeams(team.ID)
	return s.TeamDetail(team.ID, actor.ID)
}

// InviteToTeam 是「从战队页直接邀请某人入队」，不要求对方挂着求组队（LFT）。
//
// 与 InviteLFT 的区别只有一条：去掉「必须有 open 的 LFT 挂牌」。
// 战队页看到一个人打得不错就能拉，这是组队闭环的关键一步；
// 反过来说，被邀请方仍然要自己点接受（/api/invites/:id/accept），不存在被动入队。
func (s *Service) InviteToTeam(actor *model.User, teamID, userID string) (*InviteView, error) {
	if actor == nil || strings.TrimSpace(actor.ID) == "" {
		return nil, Unauthorized("请先登录")
	}
	target := strings.TrimSpace(userID)
	if target == "" {
		return nil, BadRequest("请选择要邀请的玩家")
	}
	if target == actor.ID {
		return nil, BadRequest("不能邀请自己")
	}

	var team model.Team
	if err := s.DB.Preload("Members").First(&team, "id = ?", teamID).Error; err != nil {
		return nil, NotFound("战队不存在")
	}
	if !isTeamCaptain(&team, actor.ID) {
		return nil, Forbidden("仅队长可发送邀请")
	}
	// 停用闸门：邀请是对外拉人的口子，停用队发出去的邀请对方一接受就入队，
	// 等于绕过停用 —— 邀请这一头必须先断（接受那头在 RespondInvite 里也拦）。
	if isTeamSuspended(&team) {
		return nil, Conflict("战队已停用，暂停发送邀请")
	}
	if isTeamMember(&team, target) {
		return nil, Conflict("该玩家已在队中")
	}

	var user model.User
	if err := s.DB.First(&user, "id = ?", target).Error; err != nil {
		return nil, NotFound("玩家不存在")
	}
	// 一人一队：对方已有队伍时直接说清楚，而不是让他点接受后再失败。
	if other, err := s.userTeamOf(target); err != nil {
		return nil, err
	} else if other != nil {
		return nil, Conflict("该玩家已在「%s」战队中", other.Name)
	}

	var pending int64
	if err := s.DB.Model(&model.TeamInvite{}).
		Where("team_id = ? AND user_id = ? AND status = ?", team.ID, target, model.InvitePending).
		Count(&pending).Error; err != nil {
		return nil, err
	}
	if pending > 0 {
		return nil, Conflict("已发送过邀请，等待对方处理")
	}

	invite := model.TeamInvite{
		ID:        uuid.NewString(),
		TeamID:    team.ID,
		UserID:    target,
		Status:    model.InvitePending,
		CreatedAt: time.Now().UTC(),
	}
	if err := s.DB.Create(&invite).Error; err != nil {
		return nil, ErrFromDB(err, "发送邀请失败")
	}
	s.notify(target, NotifyTeamInvite, "战队邀请",
		actor.Username+" 邀请你加入「"+team.Name+"」", "/teams/"+team.ID)
	return &InviteView{
		ID:        invite.ID,
		Status:    string(invite.Status),
		CreatedAt: invite.CreatedAt,
		Team:      briefFromTeam(&team),
		User:      &TeamBrief{ID: user.ID, Name: user.Username, Tag: user.Username, LogoURL: user.AvatarURL},
	}, nil
}

// ---------------------------------------------------------------------------
// 停用 / 恢复战队（后台）
// ---------------------------------------------------------------------------

// AdminTeamSetStatus 停用 / 恢复一支战队（POST /api/admin/teams/:id/suspend|resume）。
//
// 停用冻结的是「对外动作」：发邀请 / 发转会邀请 / 接受入队 / 报名一律 409
// 「战队已停用」（见 isTeamSuspended 的各个强制点）；后台路径不拦 ——
// 停用中的队仍要能改资料，最后还能被恢复或删掉。
//
// 三处实现口径：
//  1. 闸门用 RequirePermissionForUser(actor, PermTeamsManage)，与批量删除
//     （BulkResourceTeams）同一条键；不走 AuthorizeTournamentAdmin，
//     因为这是「有没有这个能力」的闸门，服务层对内部脚本调用也要兜得住；
//     ForUser 版同时吃个人覆盖——单独给某人开 teams.manage，停队/恢复就跟着通；
//  2. 幂等可重入：再停已停用的队 / 恢复已启用的队不报 409，直接回当前视图 ——
//     后台按钮可能连击、脚本可能重放，重复请求不该变成失败；
//  3. suspended_at 停用写 now、恢复清 nil：运营要在列表里看到「停用于何时」。
func (s *Service) AdminTeamSetStatus(actor *model.User, teamID string, suspend bool) (*TeamView, error) {
	if err := s.RequirePermissionForUser(actor, PermTeamsManage); err != nil {
		return nil, err
	}
	if s.DB == nil {
		return nil, databaseUnavailable()
	}
	id := strings.TrimSpace(teamID)
	if id == "" {
		return nil, NotFound("战队不存在")
	}
	var team model.Team
	if err := s.DB.Preload("Members").First(&team, "id = ?", id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, NotFound("战队不存在")
		}
		return nil, err
	}

	// 幂等分支：目标状态已经是现值就不写库，直接回视图。
	// 走 TeamDetail 回包（而不是内存对象拼）：连击第二次与第一次返回同一份完整视图。
	if (suspend && isTeamSuspended(&team)) || (!suspend && !isTeamSuspended(&team)) {
		return s.TeamDetail(team.ID, actor.ID)
	}

	now := time.Now().UTC()
	updates := map[string]any{"status": TeamStatusActive, "suspended_at": nil}
	if suspend {
		updates["status"] = TeamStatusSuspended
		updates["suspended_at"] = now
	}
	if err := s.DB.Model(&model.Team{}).Where("id = ?", team.ID).Updates(updates).Error; err != nil {
		return nil, ErrFromDB(err, "更新战队状态失败")
	}
	team.Status = updates["status"].(string)
	team.SuspendedAt = nil
	if suspend {
		team.SuspendedAt = &now
	}
	return buildTeamView(&team, true), nil
}

// AdminTeamVerifyResult 是批量战队认证的回包。
type AdminTeamVerifyResult struct {
	Status  string   `json:"verifyStatus"`
	Updated int      `json:"updated"`
	IDs     []string `json:"ids"`
	Failed  []struct {
		ID      string `json:"id"`
		Message string `json:"message"`
	} `json:"failed"`
}

// AdminVerifyTeams 批量出战队认证结论（波 P148）。
//
// 走的是 UpdateTeamByAdmin 那条正路（审核结论、备注、rejected/none 时把
// 状态推回 pending 的连带逻辑都在里面），只是外面套一个事务与逐条错误收集：
// 一支失败不拖垮其余，跟报名批量动作同一个口径。
func (s *Service) AdminVerifyTeams(actor *model.User, ids []string, status, note string) (*AdminTeamVerifyResult, error) {
	next := model.VerifyStatus(strings.TrimSpace(status))
	switch next {
	case model.VerifyNone, model.VerifyPending, model.VerifyApproved, model.VerifyRejected:
	default:
		return nil, BadRequest("未知的审核结论：%s", status)
	}
	if len([]rune(note)) > 300 {
		return nil, BadRequest("审核备注最多 300 字")
	}
	statusStr := string(next)
	res := &AdminTeamVerifyResult{Status: statusStr, IDs: []string{}}
	for _, id := range ids {
		patch := AdminTeamPatch{VerifyStatus: &statusStr}
		if note != "" {
			patch.VerifyNote = &note
		}
		saved, err := s.UpdateTeamByAdmin(actor, id, patch)
		if err != nil {
			res.Failed = append(res.Failed, struct {
				ID      string `json:"id"`
				Message string `json:"message"`
			}{ID: id, Message: err.Error()})
			continue
		}
		res.Updated++
		// IDs 回全部成功的：审计要一个锚点，前端要「哪几条成了」——
		// 只回第一个的话字段名就骗人了。
		res.IDs = append(res.IDs, saved.ID)
	}
	if len(res.IDs) == 0 {
		res.IDs = []string{}
	}
	return res, nil
}
