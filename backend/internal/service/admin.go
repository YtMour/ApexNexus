package service

import (
	"errors"
	"fmt"
	"math"
	"net/http"
	"strings"
	"time"

	"github.com/YtMour/ApexNexus/backend/internal/model"
	"github.com/YtMour/ApexNexus/backend/internal/scoring"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"
)

const (
	adminListDefault = 100
	adminListMax     = 500
	adminRecentLimit = 8
	adminRecentTours = 10
)

// UserStatusActive / UserStatusSuspended 是 model.User.Status 的两个取值：
// 停用即踢出——下一次请求 403 account_suspended；空串按 active 兜底（历史数据）。
const (
	UserStatusActive    = "active"
	UserStatusSuspended = "suspended"
)

// AdminRecentRegistration 是后台总览里的“最近报名”条目。
type AdminRecentRegistration struct {
	TeamName        string    `json:"teamName"`
	TournamentTitle string    `json:"tournamentTitle"`
	Status          string    `json:"status"`
	CreatedAt       time.Time `json:"createdAt"`
}

// AdminStatusCount 是报名状态分布的一行。
type AdminStatusCount struct {
	Status string `json:"status"`
	Count  int64  `json:"count"`
}

// AdminStats 是管理后台首页的数据看板。
type AdminStats struct {
	Users         int64 `json:"users"`
	Teams         int64 `json:"teams"`
	Tournaments   int64 `json:"tournaments"`
	Registrations int64 `json:"registrations"`
	News          int64 `json:"news"`
	Ongoing       int64 `json:"ongoing"`
	Waitlist      int64 `json:"waitlist"`
	// MercenaryOpen 佣兵市场开放人数（波 P19）：赛事/战队域数据栏用——
	// 那几页不该看用户域的超管/维护者计数，看的是「有多少自由雇佣兵可挖」。
	MercenaryOpen       int64                     `json:"mercenaryOpen"`
	RecentRegistrations []AdminRecentRegistration `json:"recentRegistrations"`
	StatusBreakdown     []AdminStatusCount        `json:"statusBreakdown"`
	// TeamPending 波 P113：verify_status=pending 的战队数——战队管理页数据栏
	// 「待审核」专用口径，与「战队审核」tab（/admin/teams?verify=pending）同源。
	// 老口径是报名状态分布里 status=pending 的计数，跟战队审核两码事，误导。
	TeamPending int64 `json:"teamPending"`
}

// AdminRegistrationView 在 RegistrationView 之上补上赛事归属，方便后台跨赛事查看。
// 嵌入结构体在 JSON 里会被摊平，因此字段与 RegistrationView 完全兼容。
type AdminRegistrationView struct {
	MetalExemptionEnabled bool `json:"metalExemptionEnabled,omitempty"`
	GreenExemptionEnabled bool `json:"greenExemptionEnabled,omitempty"`
	RegistrationView
	TournamentID    string `json:"tournamentId"`
	TournamentTitle string `json:"tournamentTitle"`
	// RosterVerifications 是报名审核的材料源（波 L2）：上场阵容里每人一份
	// 验证资料快照，按阵容顺序排。审核弹窗与战队档案从这里取两张截图
	// （上赛季排位 + 历史段位）、缺项与资料审核状态，不再看队长报名时报的附件。
	RosterVerifications []*RosterVerifyBrief `json:"rosterVerifications"`
	// TeamAvgElo 是队均 ELO（波 P23）：报名阵容上场队员的平均分（0 分回落 2400），
	// 后台圈名单时按它防炸鱼——分高得离谱的队先按住，别让公开摘要的平均分被一支鱼队拉爆。
	TeamAvgElo int `json:"teamAvgElo"`
	// ActiveBan 是战队生效中的处罚（波 P130.4）：警告 / 禁赛，审核员圈名单时一眼看见。
	ActiveBan *TeamBanBrief `json:"activeBan,omitempty"`
}

// RosterVerifyBrief 是审核材料源的单人快照：资料面字段 + 两张截图 + 缺项。
// 没有 userId 的条目（旧报名 / 手填阵容）截图与缺项留空，昵称 EA ID 用阵容快照兜底。
type RosterVerifyBrief struct {
	MetalExempt              bool     `json:"metalExempt,omitempty"`
	GreenExempt              bool     `json:"greenExempt,omitempty"`
	UserID                   string   `json:"userId"`
	Username                 string   `json:"username"`
	Nickname                 string   `json:"nickname"`
	QQ                       string   `json:"qq"`
	EAID                     string   `json:"eaId"`
	AvatarURL                string   `json:"avatarUrl"`
	RankTier                 string   `json:"rankTier"`
	RankTierLabel            string   `json:"rankTierLabel"`
	RankScreenshotURL        string   `json:"rankScreenshotUrl"`
	HistoryRankScreenshotURL string   `json:"historyRankScreenshotUrl"`
	VerifyStatus             string   `json:"verifyStatus"`
	VerifyNote               string   `json:"verifyNote"`
	MissingFields            []string `json:"missingFields"`
	// Mercenary 波 P18：这名选手是本场报名的雇佣兵临时补位（不占本队固定名额）。
	// 审核弹窗与战队档案据此把雇佣兵和固定队员分开标，不再混着显示成「队员」。
	Mercenary bool `json:"mercenary"`
}

// AdminStats 汇总后台看板所需的计数。
func (s *Service) AdminStats() (*AdminStats, error) {
	stats := &AdminStats{
		RecentRegistrations: make([]AdminRecentRegistration, 0, adminRecentLimit),
		StatusBreakdown:     make([]AdminStatusCount, 0, 5),
	}

	counts := []struct {
		target *int64
		model  any
		where  string
		args   []any
	}{
		{&stats.Users, &model.User{}, "", nil},
		{&stats.Teams, &model.Team{}, "", nil},
		{&stats.Tournaments, &model.Tournament{}, "", nil},
		{&stats.Registrations, &model.Registration{}, "", nil},
		{&stats.News, &model.NewsPost{}, "", nil},
		{&stats.Ongoing, &model.Tournament{}, "status = ?", []any{model.TStatusOngoing}},
		{&stats.Waitlist, &model.Registration{}, "status = ?", []any{model.RegWaitlist}},
	}
	for _, item := range counts {
		query := s.DB.Model(item.model)
		if item.where != "" {
			query = query.Where(item.where, item.args...)
		}
		if err := query.Count(item.target).Error; err != nil {
			return nil, err
		}
	}

	var recent []AdminRecentRegistration
	if err := s.DB.Table("registrations").
		Select("teams.name AS team_name, tournaments.title AS tournament_title, registrations.status AS status, registrations.created_at AS created_at").
		Joins("LEFT JOIN teams ON teams.id = registrations.team_id").
		Joins("LEFT JOIN tournaments ON tournaments.id = registrations.tournament_id").
		Order("registrations.created_at DESC").
		Limit(adminRecentLimit).
		Scan(&recent).Error; err != nil {
		return nil, err
	}
	if recent != nil {
		stats.RecentRegistrations = recent
	}

	var breakdown []AdminStatusCount
	if err := s.DB.Model(&model.Registration{}).
		Select("status AS status, COUNT(*) AS count").
		Group("status").
		Order("count DESC, status ASC").
		Scan(&breakdown).Error; err != nil {
		return nil, err
	}
	if breakdown != nil {
		stats.StatusBreakdown = breakdown
	}
	// 波 P113：战队待审口径——verify_status=pending 的战队数。战队管理页数据栏
	// 的「待审核」原本读报名状态分布（跟战队审核 tab 两码事），改用这个同源字段。
	if err := s.DB.Model(&model.Team{}).Where("verify_status = ?", model.VerifyPending).Count(&stats.TeamPending).Error; err != nil {
		return nil, err
	}
	// 波 P19：佣兵市场开放人数进同一份回包，赛事/战队域数据栏不用再多打一次用户接口。
	if mercOpen, err := s.MercenaryOpenCount(); err == nil {
		stats.MercenaryOpen = mercOpen
	}
	return stats, nil
}

// AdminUserView 是后台用户列表/编辑返回的字段集。
// 全部是运营需要看的资料字段，密码哈希与内部字段一律不出现在这里。
type AdminUserView struct {
	ID        string `json:"id"`
	Username  string `json:"username"`
	Email     string `json:"email"`
	Role      string `json:"role"`
	RoleLabel string `json:"roleLabel"`
	// Rank 是角色等级分（v33 · C9，与等级闸门同一张表）：
	// 由 service 层填充（buildAdminUserView 是纯函数，解析不到自定义角色的 base）。
	Rank          int    `json:"rank"`
	EAID          string `json:"eaId"`
	RankTier      string `json:"rankTier"`
	RankTierLabel string `json:"rankTierLabel"`
	// BestRankTier 是历史上到过的最高段位（勋章墙口径）：
	// 后台 dossier 弹窗跟当前段位并排展示，空串 = 老用户没补填。
	BestRankTier      string   `json:"bestRankTier"`
	BestRankTierLabel string   `json:"bestRankTierLabel"`
	PreferredRoles    []string `json:"preferredRoles"`
	FavoriteLegends   []string `json:"favoriteLegends"`
	AvatarURL         string   `json:"avatarUrl"`
	Bio               string   `json:"bio"`
	// LastLoginAt / Status / SuspendedAt 是 v33 · C9 的账号状态三件套：
	// 管理员页、Users 页列与前台「账号与安全」卡片都读它们。
	LastLoginAt *time.Time `json:"lastLoginAt,omitempty"`
	Status      string     `json:"status"`
	SuspendedAt *time.Time `json:"suspendedAt,omitempty"`
	CreatedAt   time.Time  `json:"createdAt"`
	// PageAdmins 是「管理员页」开放态（v33 页面级开放）：
	// nil = 没有覆盖行（默认开放），false = 显式关闭。
	// AdminAdmins 一次批量带出；Users 页不读它，保持 omitempty。
	PageAdmins *bool `json:"pageAdmins,omitempty"`
}

func buildAdminUserView(user *model.User) *AdminUserView {
	if user == nil {
		return nil
	}
	roles := make([]string, 0, len(user.PreferredRoles))
	roles = append(roles, user.PreferredRoles...)
	legends := make([]string, 0, len(user.FavoriteLegends))
	legends = append(legends, user.FavoriteLegends...)
	status := user.Status
	if status == "" {
		status = UserStatusActive
	}
	return &AdminUserView{
		ID:              user.ID,
		Username:        user.Username,
		Email:           user.Email,
		Role:            string(user.Role),
		RoleLabel:       user.Role.Label(),
		EAID:            user.EAID,
		RankTier:        string(user.RankTier),
		RankTierLabel:   user.RankTier.Label(),
		PreferredRoles:  roles,
		FavoriteLegends: legends,
		AvatarURL:       user.AvatarURL,
		Bio:             user.Bio,
		LastLoginAt:     user.LastLoginAt,
		Status:          status,
		SuspendedAt:     user.SuspendedAt,
		CreatedAt:       user.CreatedAt,
	}
}

// bestRankByUser 现算每人最高段位：RosterEntry.BestRankTier 散在各场报名的
// 阵容 jsonb 里，User 表上没有这一列；报名表不大，一次捞全在 Go 里取最大。
func (s *Service) bestRankByUser() map[string]model.RankTier {
	out := make(map[string]model.RankTier)
	order := make(map[model.RankTier]int, 8)
	for i, tier := range model.RankTiers() {
		order[tier] = i
	}
	regs := make([]model.Registration, 0, 64)
	if err := s.DB.Model(&model.Registration{}).Select("roster").Find(&regs).Error; err != nil {
		return out
	}
	for _, reg := range regs {
		for _, entry := range reg.Roster {
			if entry.UserID == "" || entry.BestRankTier == "" {
				continue
			}
			cur := out[entry.UserID]
			if cur == "" || order[entry.BestRankTier] > order[cur] {
				out[entry.UserID] = entry.BestRankTier
			}
		}
	}
	return out
}

// AdminUsers 返回用户列表；q 同时匹配用户名、邮箱与 EA ID。
func (s *Service) AdminUsers(q string, limit, offset int, role string) ([]*AdminUserView, int, map[string]int, error) {
	base := s.DB.Model(&model.User{})
	if keyword := strings.TrimSpace(q); keyword != "" {
		like := "%" + strings.ToLower(keyword) + "%"
		base = base.Where("LOWER(username) LIKE ? OR LOWER(email) LIKE ? OR LOWER(ea_id) LIKE ?", like, like, like)
	}
	// total 与角色分布的口径：roleCounts 走「关键词过滤后的全量」（头计数不随
	// 翻页 / 角色筛选变）；total 走「关键词 + 角色过滤后」的分页全集，
	// Pager 的页码数才对得上筛选后的行数。
	var roleRows []struct {
		Role string `gorm:"column:role"`
		N    int64  `gorm:"column:n"`
	}
	if err := base.Session(&gorm.Session{}).Select("role, COUNT(*) AS n").Group("role").Scan(&roleRows).Error; err != nil {
		return nil, 0, nil, err
	}
	roleCounts := make(map[string]int, len(roleRows))
	for _, row := range roleRows {
		roleCounts[row.Role] = int(row.N)
	}

	scoped := base.Session(&gorm.Session{})
	if r := strings.TrimSpace(role); r != "" && !strings.EqualFold(r, "all") {
		scoped = scoped.Where("role = ?", r)
	}
	var total int64
	if err := scoped.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return nil, 0, nil, err
	}
	if offset < 0 {
		offset = 0
	}
	var users []model.User
	if err := scoped.Session(&gorm.Session{}).Order("created_at DESC").Offset(offset).Limit(normalizeAdminLimit(limit)).Find(&users).Error; err != nil {
		return nil, 0, nil, err
	}
	out := make([]*AdminUserView, 0, len(users))
	bests := s.bestRankByUser()
	for i := range users {
		view := buildAdminUserView(&users[i])
		view.Rank = s.RoleRank(view.Role)
		if tier, ok := bests[view.ID]; ok && tier != "" {
			view.BestRankTier = string(tier)
			view.BestRankTierLabel = tier.Label()
		}
		out = append(out, view)
	}
	return out, int(total), roleCounts, nil
}

// ApprovedPlayerCount 已通过资料审核的玩家数（verify_status=approved）——
// 选手管理数据看板的一格（波 P103.2）：爸爸定调看板只留「总用户 / 已通过
// 审核玩家 / 待审核玩家 / 佣兵市场开放玩家 / 自由人玩家」五格，超管与维护者
// 是治理域计数不进看板。
func (s *Service) ApprovedPlayerCount() (int64, error) {
	var n int64
	err := s.DB.Model(&model.User{}).Where("verify_status = ?", model.VerifyApproved).Count(&n).Error
	return n, err
}

// FreelanceCount 自由人玩家数：不属于任何战队（team_members 无行）的用户。
// team_members 是纯 join 表没有软删，NOT EXISTS 子查询即终态口径；
// 与「佣兵市场开放」不同——开放是本人主动挂牌可被雇，自由人是没队可被邀。
func (s *Service) FreelanceCount() (int64, error) {
	var n int64
	err := s.DB.Model(&model.User{}).
		Where("NOT EXISTS (SELECT 1 FROM team_members tm WHERE tm.user_id = users.id)").
		Count(&n).Error
	return n, err
}

// AdminUserPatch 是后台用户编辑的入参：全部字段可选，只改传了的。
//
// 全部用指针而不是空值判断，是为了区分「没传这个字段」和「传了但内容为空」：
// 前者必须保持原值不动，后者在资料字段上等价于「跳过」，但审计摘要要能说清到底传了什么。
type AdminUserPatch struct {
	Username *string `json:"username"`
	Email    *string `json:"email"`
	Role     *string `json:"role"`
	RankTier *string `json:"rankTier"`
	EAID     *string `json:"eaId"`
}

// adminRoleConflict 是「最后一个管理员」的统一文案。
const adminRoleConflict = "系统至少需要保留一名超级管理员"

// countSuperAdmins 统计超级管理员数量（排除 excludeID 时用于「删/降后是否还有」的判断）。
func (s *Service) countSuperAdmins(excludeID string) (int64, error) {
	query := s.DB.Model(&model.User{}).Where("role = ?", model.RoleAdmin)
	if excludeID != "" {
		query = query.Where("id <> ?", excludeID)
	}
	var count int64
	err := query.Count(&count).Error
	return count, err
}

// AdminUpdateUser 是后台用户编辑：资料字段 + 角色。
//
// 权限分界：
//   - admin / maintainer 都能改 username / email / eaId / rankTier；
//   - 只有 admin（超管）能改 role；maintainer 传 role 直接 403。
//
// 另外两条硬规则：不能改自己的角色（避免自己把自己踢出后台），
// 不能把最后一名超级管理员降级。
func (s *Service) AdminUpdateUser(actor *model.User, userID string, in AdminUserPatch) (*AdminUserView, error) {
	if err := s.RequireAdminAccess(actor); err != nil {
		return nil, err
	}

	var user model.User
	err := s.DB.First(&user, "id = ?", userID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, NotFound("用户不存在")
	}
	if err != nil {
		return nil, err
	}

	updates := map[string]any{}

	// Username / Email 用指针区分「没传」与「传了空串」：
	// 只在前端确实提交了该字段时才校验并写库，避免保存段位时把用户名清空。
	if in.Username != nil {
		username := strings.TrimSpace(*in.Username)
		if username != "" && username != user.Username {
			if !usernamePattern.MatchString(username) {
				return nil, BadRequest("用户名需为 3-20 位字母、数字或下划线")
			}
			var taken int64
			if err := s.DB.Model(&model.User{}).
				Where("LOWER(username) = ? AND id <> ?", strings.ToLower(username), user.ID).
				Count(&taken).Error; err != nil {
				return nil, err
			}
			if taken > 0 {
				return nil, Conflict("用户名已被占用")
			}
			updates["username"] = username
		}
	}

	if in.Email != nil {
		email := strings.ToLower(strings.TrimSpace(*in.Email))
		if email != "" && email != strings.ToLower(user.Email) {
			if !strings.Contains(email, "@") || len(email) > 160 {
				return nil, BadRequest("请输入有效邮箱")
			}
			var taken int64
			if err := s.DB.Model(&model.User{}).
				Where("LOWER(email) = ? AND id <> ?", email, user.ID).
				Count(&taken).Error; err != nil {
				return nil, err
			}
			if taken > 0 {
				return nil, Conflict("邮箱已被占用")
			}
			updates["email"] = email
		}
	}

	if in.EAID != nil {
		eaID := strings.TrimSpace(*in.EAID)
		if len([]rune(eaID)) > 64 {
			return nil, BadRequest("EA ID 最多 64 个字符")
		}
		updates["ea_id"] = eaID
	}
	if in.RankTier != nil {
		// 后台也走同一套归一化：允许大小写与中文别名，非法值统一回 400「未知段位」。
		tier, err := normalizeRankTier(*in.RankTier)
		if err != nil {
			return nil, err
		}
		updates["rank_tier"] = string(tier)
	}

	if in.Role != nil {
		if !IsSuperAdmin(actor) {
			return nil, Forbidden("仅超级管理员可修改用户角色")
		}
		next, err := s.ValidateRoleAssignment(*in.Role)
		if err != nil {
			return nil, err
		}
		if actor.ID == user.ID {
			return nil, BadRequest("不能修改自己的角色")
		}
		if next != string(user.Role) {
			if user.Role == model.RoleAdmin {
				remaining, err := s.countSuperAdmins(user.ID)
				if err != nil {
					return nil, err
				}
				if remaining == 0 {
					return nil, Conflict(adminRoleConflict)
				}
			}
			updates["role"] = next
		}
	}

	if len(updates) > 0 {
		if err := s.DB.Model(&user).Updates(updates).Error; err != nil {
			return nil, ErrFromDB(err, "更新用户资料失败")
		}
		if err := s.DB.First(&user, "id = ?", user.ID).Error; err != nil {
			return nil, err
		}
	}
	return buildAdminUserView(&user), nil
}

// AdminUpdateUserRole 是旧的「只改角色」入口，保留给现有调用方；语义等同 AdminUpdateUser。
func (s *Service) AdminUpdateUserRole(actor *model.User, userID, role string) (*AdminUserView, error) {
	role = strings.TrimSpace(role)
	return s.AdminUpdateUser(actor, userID, AdminUserPatch{Role: &role})
}

// 后台改密：审计动作名与通知类型。
//
// 这两个字符串是「跨端契约」：审计页按 action 精确筛选（用户资料那两行是
// user.update / user.delete），通知中心按 type 选图标与文案。
// 通知类型没有登记进 notification.go 的常量区（那里是通知域自己的清单），
// 所以在这里显式声明，避免调用点写裸字符串、两处拼写漂移。
const (
	// AuditActionUserPassword 是「后台重置了某人的登录密码」的审计动作名。
	AuditActionUserPassword = "user.password"
	// notifyPasswordReset 是「密码被管理员重置」的通知类型。
	notifyPasswordReset = "password_reset"
)

// AdminSetPassword 是后台「替用户重置登录密码」：PATCH /api/admin/users/:id/password。
//
// 与自助改密的区别：这里不要求当前密码（后台本来就不知道它），
// 因此单独挂在 users.password 这一格权限上 —— 能改资料 ≠ 能接管账号。
// 默认矩阵里 admin / maintainer 都有它；organizer / player 没有。
//
// 审计与通知都在服务层完成（而不是 handler）：
//  1. 审计写 user.password，是「谁在什么时候把谁的登录凭据换掉了」的唯一线索，
//     内部脚本直接调这个函数时也必须有同一条线索；
//  2. 通知本人不是可选项而是义务：账号的登录密码被换掉而本人不知道，
//     等于把「有人接管了这个号」这件事藏起来 —— 本人至少能在通知中心看到。
//
// 这里不改 token、也不假装「把对方踢下线」：本仓库的 JWT 是无状态的
// （见 docs/SECURITY.md 的已知取舍），改密码不会让已签发的 token 失效；
// 真要立刻断开某个账号，用的是封号 / 降级，而不是改密。
func (s *Service) AdminSetPassword(actor *model.User, userID, password string) error {
	// user 感知闸门：个人覆盖给某人单开 users.password 时这里也要放行
	// （按钮亮着、接口 403 的半残）；超管走 ForUser 的短路，不查覆盖行。
	if err := s.RequirePermissionForUser(actor, PermUsersPassword); err != nil {
		return err
	}
	// 长度校验在查库之前：一个 3 位密码不该先花一次数据库往返再被拒。
	if err := validatePasswordStrength(password, "密码"); err != nil {
		return err
	}
	if s.DB == nil {
		return databaseUnavailable()
	}
	userID = strings.TrimSpace(userID)
	if userID == "" {
		return NotFound("用户不存在")
	}
	var user model.User
	err := s.DB.First(&user, "id = ?", userID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return NotFound("用户不存在")
	}
	if err != nil {
		return err
	}

	// v33 · C2 身份等级闸门：RequirePermission 回答「能不能碰用户面板」，
	// 这一道回答「能不能碰这一个账号」。历史上只有前者 ——
	// 维护员默认带 users.password，于是能重置超管密码再登录接管后台。
	// 规则见 AuthorizeTargetRank：超管豁免，其余目标等级必须严格更低。
	// 自己走个人设置的自助改密（那里要求当前密码），这里直接拒。
	actorRank := s.RoleRank(roleString(actor))
	targetRank := s.RoleRank(roleString(&user))
	if actor.ID == user.ID {
		return BadRequest("不能重置自己的密码，请到个人设置自助修改（需要当前密码）")
	}
	if err := AuthorizeTargetRank(actorRank, targetRank, IsSuperAdmin(actor)); err != nil {
		return err
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return E(http.StatusInternalServerError, "hash_error", "生成密码哈希失败")
	}
	if err := s.DB.Model(&model.User{}).Where("id = ?", user.ID).
		Update("password_hash", string(hash)).Error; err != nil {
		return ErrFromDB(err, "保存新密码失败")
	}

	s.RecordAudit(actor, AuditActionUserPassword, "user", user.ID,
		fmt.Sprintf("重置用户密码：%s（目标等级 %d / 操作者等级 %d）", user.Username, targetRank, actorRank))
	// 静默失败：通知写失败不该让「密码已经改好了」变成一次 500。
	s.notify(user.ID, notifyPasswordReset, "登录密码已被重置",
		"赛事组在后台重置了你的登录密码，请用新密码登录；如非本人操作，请立即联系赛事组。",
		"/profile")
	return nil
}

// ErrUserDeleteBlocked 是删除用户时的「有关联数据」冲突。
func userDeleteBlocked(format string, args ...any) *AppError {
	return E(http.StatusConflict, "conflict", format, args...)
}

// AdminDeleteUser 删除用户（仅超管）。
//
// 删除前检查账号、队长身份和未完成权益，避免删出孤儿数据：
//  1. 不能删自己；
//  2. 不能删最后一名超级管理员；
//  3. 该用户是某支战队的队长且队里还有别人 —— 必须先转让队长或解散战队；
//     队长是唯一成员且无 EP 参赛依赖时连队带报名一起清掉。
//  4. 参赛、商城订单、EP 余额和流水需要关联原账号时，保留账号以便发放、退款或更正。
//
// 删除在一个事务里完成：通知 / 邀请 / 求组队 / 观战 / 大厅点赞与评论先清，
// 再清队内关系，最后删用户；大厅帖子随作者一起删（author_id NOT NULL，无法置空留档），
// 反馈与埋点保留内容但把 user_id 置空。
func (s *Service) AdminDeleteUser(actor *model.User, userID string) error {
	if err := AuthorizeSuperAdmin(actor); err != nil {
		return err
	}
	var user model.User
	err := s.DB.First(&user, "id = ?", userID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return NotFound("用户不存在")
	}
	if err != nil {
		return err
	}
	if actor.ID == user.ID {
		return BadRequest("不能删除自己")
	}
	if user.Role == model.RoleAdmin {
		remaining, err := s.countSuperAdmins(user.ID)
		if err != nil {
			return err
		}
		if remaining == 0 {
			return userDeleteBlocked(adminRoleConflict + "，请先把其他账号设为超级管理员")
		}
	}

	// 记录需要同步给名额系统的赛事，事务提交后尽力而为地清理。
	type allocEntry struct{ TournamentID, TeamID string }
	allocQueue := make([]allocEntry, 0)

	err = s.DB.Transaction(func(tx *gorm.DB) error {
		teamIDs, err := lockUserDeletionTeams(tx, user.ID)
		if err != nil {
			return err
		}
		if err := guardShopUserDeletion(tx, user.ID); err != nil {
			return err
		}
		if err := guardEPUserDeletion(tx, user.ID); err != nil {
			return err
		}
		if len(teamIDs) > 0 {
			var regs []model.Registration
			if err := tx.Where("team_id IN ?", teamIDs).Find(&regs).Error; err != nil {
				return err
			}
			for _, reg := range regs {
				allocQueue = append(allocQueue, allocEntry{TournamentID: reg.TournamentID, TeamID: reg.TeamID})
			}
			if err := tx.Where("team_id IN ?", teamIDs).Delete(&model.Registration{}).Error; err != nil {
				return err
			}
			if err := tx.Where("team_id IN ?", teamIDs).Delete(&model.LandingPick{}).Error; err != nil {
				return err
			}
			if err := tx.Where("team_id IN ?", teamIDs).Delete(&model.MatchResult{}).Error; err != nil {
				return err
			}
			if err := tx.Where("team_id IN ?", teamIDs).Delete(&model.MatchLegendPick{}).Error; err != nil {
				return err
			}
			if err := tx.Where("id IN ?", teamIDs).Delete(&model.Team{}).Error; err != nil {
				return err
			}
		}
		// 队内关系：自己的成员身份与他人战队里的残留都清掉。
		// 注意不能写成 team_id IN (append(teamIDs, "")...) —— 空串会被 Postgres 当成
		// 非法 uuid 直接报 22P02，所以没有队伍时只按 user_id 删。
		var memberErr error
		if len(teamIDs) > 0 {
			memberErr = tx.Where("user_id = ? OR team_id IN ?", user.ID, teamIDs).
				Delete(&model.TeamMember{}).Error
		} else {
			memberErr = tx.Where("user_id = ?", user.ID).Delete(&model.TeamMember{}).Error
		}
		if memberErr != nil {
			return memberErr
		}
		// 这个人在比赛里用过的传奇只用来给他自己的选手卡片做统计，人删了就一起删。
		if err := tx.Where("user_id = ?", user.ID).Delete(&model.MatchLegendPick{}).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ?", user.ID).Delete(&model.TeamInvite{}).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ?", user.ID).Delete(&model.LFTPost{}).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ?", user.ID).Delete(&model.Notification{}).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ?", user.ID).Delete(&model.SpectatorApplication{}).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ?", user.ID).Delete(&model.HallLike{}).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ?", user.ID).Delete(&model.HallComment{}).Error; err != nil {
			return err
		}
		// 转会与入队申请同样有外键：不先清掉，删用户会 23503。
		if err := tx.Where("user_id = ?", user.ID).Delete(&model.TeamApplication{}).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ?", user.ID).Delete(&model.TransferOffer{}).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ?", user.ID).Delete(&model.MercenaryContract{}).Error; err != nil {
			return err
		}
		// ELO 记在 Overstat 编号上：账号没了只解绑，分数还在，以后能绑到新账号。
		if err := tx.Model(&model.OverstatPlayer{}).Where("user_id = ?", user.ID).Update("user_id", nil).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ?", user.ID).Delete(&model.OverstatClaim{}).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ?", user.ID).Delete(&model.EloAdjustment{}).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ?", user.ID).Delete(&model.EloHistory{}).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ?", user.ID).Delete(&model.Transfer{}).Error; err != nil {
			return err
		}

		// 大厅帖子：hall_posts.author_id 是 NOT NULL，没法像反馈那样「置空留档」，
		// 所以连同楼中楼一起删掉（否则会留下没有作者的帖子，详情页 preload 空指针）。
		// 反馈与埋点这两张表的 user_id 可空，保留内容、只断开关联。
		var postIDs []string
		if err := tx.Model(&model.HallPost{}).Where("author_id = ?", user.ID).
			Pluck("id", &postIDs).Error; err != nil {
			return err
		}
		if len(postIDs) > 0 {
			if err := tx.Where("post_id IN ?", postIDs).Delete(&model.HallComment{}).Error; err != nil {
				return err
			}
			if err := tx.Where("post_id IN ?", postIDs).Delete(&model.HallLike{}).Error; err != nil {
				return err
			}
			if err := tx.Where("id IN ?", postIDs).Delete(&model.HallPost{}).Error; err != nil {
				return err
			}
		}
		if err := tx.Model(&model.Feedback{}).Where("user_id = ?", user.ID).
			Update("user_id", nil).Error; err != nil {
			return err
		}
		if err := tx.Model(&model.AnalyticsEvent{}).Where("user_id = ?", user.ID).
			Update("user_id", nil).Error; err != nil {
			return err
		}
		// 旧库的聊天记录可能引用该用户，先清理举报和关联记录再删除账号。
		if err := tx.Where("reporter_id = ?", user.ID).Delete(&model.ChatReport{}).Error; err != nil {
			return err
		}
		var chatMsgIDs []string
		if err := tx.Model(&model.ChatMessage{}).Where("user_id = ?", user.ID).
			Pluck("id", &chatMsgIDs).Error; err != nil {
			return err
		}
		if len(chatMsgIDs) > 0 {
			if err := tx.Where("message_id IN ?", chatMsgIDs).Delete(&model.ChatReport{}).Error; err != nil {
				return err
			}
		}
		if err := tx.Where("user_id = ?", user.ID).Delete(&model.ChatMessage{}).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ?", user.ID).Delete(&model.ChatModerationEvent{}).Error; err != nil {
			return err
		}
		if err := tx.Where("user_id = ?", user.ID).Delete(&model.ChatMute{}).Error; err != nil {
			return err
		}
		return tx.Where("id = ?", user.ID).Delete(&model.User{}).Error
	})
	if err != nil {
		return ErrFromDB(err, "删除用户失败")
	}

	// 名额系统与缓存是外部状态：事务成功后再尽力同步，失败不影响删除结果。
	for _, entry := range allocQueue {
		_, _ = s.Alloc.Remove(s.ctx(), entry.TournamentID, entry.TeamID)
		s.InvalidateTournaments(entry.TournamentID)
	}
	return nil
}

// AdminTeams 返回战队列表（含成员与邀请码）；q 匹配队名或缩写；
// verify 为空或 all 时不过滤，否则只回该审核状态的队（波 P27：与
// 前端「审核状态」筛选共用同一口径，队多起来后不再依赖单页取全再筛）。
func (s *Service) AdminTeams(q string, verify string, limit, offset int) ([]*TeamView, int64, error) {
	query := s.DB.Model(&model.Team{}).Preload("Members.User")
	if keyword := strings.TrimSpace(q); keyword != "" {
		like := "%" + strings.ToLower(keyword) + "%"
		query = query.Where("LOWER(name) LIKE ? OR LOWER(tag) LIKE ?", like, like)
	}
	if v := strings.ToLower(strings.TrimSpace(verify)); v != "" && v != "all" {
		status := model.VerifyStatus(v)
		if !status.Valid() {
			return nil, 0, E(400, "bad_request", "未知审核状态：%s（可选 all / none / pending / approved / rejected）", verify)
		}
		if v == "none" {
			query = query.Where("verify_status IS NULL OR verify_status = '' OR verify_status = ?", model.VerifyNone)
		} else {
			query = query.Where("verify_status = ?", status)
		}
	}
	var total int64
	if err := query.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var teams []model.Team
	// 波 P27：pending 永远排最前（与选手审核队列同一口径，admin_verify.go 的
	// CASE 排序）。运营进战队页第一眼就是没审的队；整改重提的队也会立刻
	// 顶到最上面，而不是沉在一堆 created_at 相近的老队中间。
	if err := query.Order("CASE WHEN verify_status = 'pending' THEN 0 ELSE 1 END ASC, updated_at DESC, id").
		Offset(max(offset, 0)).Limit(normalizeAdminLimit(limit)).Find(&teams).Error; err != nil {
		return nil, 0, err
	}
	views := make([]*TeamView, 0, len(teams))
	for i := range teams {
		views = append(views, buildTeamView(&teams[i], true))
	}
	return views, total, nil
}

// AdminRegistrations 返回报名列表：给定赛事时复用现有 Registrations，
// 否则取最近 10 场赛事的报名并补上赛事归属。
func (s *Service) AdminRegistrations(tournamentID string) ([]*AdminRegistrationView, error) {
	out := make([]*AdminRegistrationView, 0)
	if strings.TrimSpace(tournamentID) != "" {
		t, err := s.loadTournament(tournamentID)
		if err != nil {
			return nil, err
		}
		items, err := s.registrations(t.ID, true)
		if err != nil {
			return nil, err
		}
		for _, item := range items {
			view := &AdminRegistrationView{
				MetalExemptionEnabled: t.MetalExemptionEnabled,
				GreenExemptionEnabled: greenReviewEnabled(t),
				RegistrationView:      *item,
				TournamentID:          t.ID,
				TournamentTitle:       t.Title,
			}
			view.RosterVerifications = s.rosterVerifyBriefs(item.Roster)
			out = append(out, view)
		}
		s.attachTeamAvgElo(out)
		if err := s.AttachActiveTeamBans(out); err != nil {
			return nil, err
		}
		return out, s.attachMedalExemptions(out)
	}

	var tournaments []model.Tournament
	if err := s.DB.Model(&model.Tournament{}).
		Order("starts_at DESC").Limit(adminRecentTours).Find(&tournaments).Error; err != nil {
		return nil, err
	}
	for i := range tournaments {
		t := &tournaments[i]
		items, err := s.registrations(t.ID, true)
		if err != nil {
			return nil, err
		}
		for _, item := range items {
			view := &AdminRegistrationView{
				MetalExemptionEnabled: t.MetalExemptionEnabled,
				GreenExemptionEnabled: greenReviewEnabled(t),
				RegistrationView:      *item,
				TournamentID:          t.ID,
				TournamentTitle:       t.Title,
			}
			view.RosterVerifications = s.rosterVerifyBriefs(item.Roster)
			out = append(out, view)
		}
	}
	s.attachTeamAvgElo(out)
	if err := s.AttachActiveTeamBans(out); err != nil {
		return nil, err
	}
	return out, s.attachMedalExemptions(out)
}

// attachTeamAvgElo 给后台报名行补队均 ELO（波 P23）：把所有行的阵容 userId
// 收齐后一次 IN 查询取分，圈名单时按它识别炸鱼队，不是一行一条查询。
// 查不到分（旧阵容没账号 ID）的行留 0，前端显示「——」。
func (s *Service) attachTeamAvgElo(views []*AdminRegistrationView) {
	if len(views) == 0 {
		return
	}
	ids := make([]string, 0, len(views)*4)
	seen := map[string]bool{}
	for _, view := range views {
		for _, entry := range view.Roster {
			id := strings.TrimSpace(entry.UserID)
			if id != "" && !seen[id] {
				seen[id] = true
				ids = append(ids, id)
			}
		}
	}
	ratings := make(map[string]float64, len(ids))
	if len(ids) > 0 {
		var rows []model.User
		if err := s.DB.Select("id", "elo_rating").Where("id IN ?", ids).Find(&rows).Error; err == nil {
			for i := range rows {
				rating := rows[i].EloRating
				if rating <= 0 {
					rating = scoring.EloInitRating
				}
				ratings[rows[i].ID] = rating
			}
		}
	}
	for _, view := range views {
		total, count := 0.0, 0
		for _, entry := range view.Roster {
			if rating, ok := ratings[strings.TrimSpace(entry.UserID)]; ok {
				total += rating
				count++
			}
		}
		if count > 0 {
			view.TeamAvgElo = int(math.Round(total / float64(count)))
		}
	}
}

// AdminRegistrationMeta 返回后台报名页的赛事元信息（波 P23）：
// 名单是否公布 + 池子读数（队数 / 平均 ELO），公布开关旁边显示。
func (s *Service) AdminRegistrationMeta(tournamentID string) (published bool, count int, avgElo int, err error) {
	t, err := s.loadTournament(tournamentID)
	if err != nil {
		return false, 0, 0, err
	}
	summary, err := s.registrationSummary(t)
	if err != nil {
		return false, 0, 0, err
	}
	return t.RosterPublishedAt != nil, summary.Count, summary.AvgElo, nil
}

// rosterVerifyBriefs 给审核弹窗与战队档案按阵容顺序摆好验证资料：
// 一次 IN 查询捞齐 userId，捞不到的（旧报名 / 手填阵容）用阵容快照兜底昵称与 EA ID。
// 缺项与审核队列同一套算法（missingPlayerVerifyFields），两处口径不会打架。
func (s *Service) rosterVerifyBriefs(roster []model.RosterEntry) []*RosterVerifyBrief {
	out := make([]*RosterVerifyBrief, 0, len(roster))
	if len(roster) == 0 {
		return out
	}
	ids := make([]string, 0, len(roster))
	seen := make(map[string]bool, len(roster))
	for _, entry := range roster {
		uid := strings.TrimSpace(entry.UserID)
		if uid == "" || seen[uid] {
			continue
		}
		seen[uid] = true
		ids = append(ids, uid)
	}
	users := make(map[string]*model.User, len(ids))
	if len(ids) > 0 {
		var rows []model.User
		if err := s.DB.Where("id IN ?", ids).Find(&rows).Error; err != nil {
			return nil
		}
		for i := range rows {
			users[rows[i].ID] = &rows[i]
		}
	}
	for _, entry := range roster {
		brief := &RosterVerifyBrief{
			UserID:        entry.UserID,
			Nickname:      entry.Nickname,
			EAID:          entry.EAID,
			RankTier:      string(entry.RankTier),
			MissingFields: []string{},
			Mercenary:     entry.Mercenary,
		}
		if user := users[strings.TrimSpace(entry.UserID)]; user != nil {
			brief.Username = user.Username
			brief.QQ = user.QQ
			brief.EAID = user.EAID
			brief.AvatarURL = user.AvatarURL
			brief.RankTier = string(user.RankTier)
			brief.RankTierLabel = user.RankTier.Label()
			brief.RankScreenshotURL = user.RankScreenshotURL
			brief.HistoryRankScreenshotURL = user.HistoryRankScreenshotURL
			brief.VerifyStatus = string(user.VerifyStatus)
			brief.VerifyNote = user.VerifyNote
			brief.MissingFields = missingPlayerVerifyFields(user)
		}
		out = append(out, brief)
	}
	return out
}

// normalizeAdminLimit 统一后台列表条数：默认 100，上限 200。
func normalizeAdminLimit(limit int) int {
	if limit <= 0 {
		return adminListDefault
	}
	if limit > adminListMax {
		return adminListMax
	}
	return limit
}

// AdminTournaments 返回后台赛事列表（含 draft/cancelled），按开赛时间倒序取最近 200 场。
//
// 历史实现逐场调 TournamentDetail：每场 3~5 条 SQL（赛事、计数、局数、冠军、报名），
// 列表一长就是 N+1。现在固定 4 条聚合查询，再用纯函数 buildAdminTournamentViews 组装：
//
//	a. tournaments 一次取全（starts_at DESC，limit 200，后台列表只展示最近场次）；
//	b. registrations 按 (tournament_id, status) 聚合计数 —— 复用 countsFor 的口径；
//	c. match_results 按 tournament_id 聚合「有成绩的局」—— 复用 roundsFor，
//	   与 TournamentDetail 的 roundsPlayed 完全同口径（COUNT(DISTINCT match_id)）；
//	d. champion_team_id IN (...) 一次查冠军队伍 —— 复用 championBriefs（单条 SQL）。
func (s *Service) AdminTournaments() ([]*TournamentView, error) {
	var list []model.Tournament
	if err := s.DB.Model(&model.Tournament{}).
		Order("starts_at DESC").Limit(adminListMax).Find(&list).Error; err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(list))
	for i := range list {
		ids = append(ids, list[i].ID)
	}
	counts, err := s.countsFor(ids)
	if err != nil {
		return nil, err
	}
	soloConfirmed, err := s.confirmedSoloByTournament(ids)
	if err != nil {
		return nil, err
	}
	rounds, err := s.roundsFor(ids)
	if err != nil {
		return nil, err
	}
	champions, err := s.championBriefs(list)
	if err != nil {
		return nil, err
	}
	views := buildAdminTournamentViews(list, counts, soloConfirmed, rounds, champions)
	var settled []string
	if len(ids) > 0 {
		if err := s.DB.Model(&model.PostReview{}).Where("tournament_id IN ? AND settled_at IS NOT NULL", ids).
			Pluck("tournament_id", &settled).Error; err != nil {
			return nil, err
		}
	}
	done := make(map[string]bool, len(settled))
	for _, id := range settled {
		done[id] = true
	}
	for _, view := range views {
		view.PostReviewSettled = done[view.ID]
	}
	return views, nil
}

// buildAdminTournamentViews 把「赛事行 + 聚合结果」组装成后台列表视图（纯函数，便于单测）。
//
// 字段与 TournamentDetail 的 JSON 完全兼容（前端 AdminTournaments 只读这些字段）：
// 计数口径照抄 countsFor（RegisteredCount = confirmed + waitlist，pending 不占名额不展示），
// 局数口径照抄 roundsFor（有成绩的局 = COUNT(DISTINCT match_id)），
// 冠军队伍缺失（队伍已删 / 未产生冠军）时为 nil，omitempty 后与详情行为一致。
//
// myRegistration 恒为 nil：列表没有登录视角，不存在个性化字段；
// RoomCodeUnlocked 只按状态粗略推导（进行中/已结束才为 true）—— 后台列表不展示房间码，
// 精确的解锁时间判定在 roomCodeUnlocked（依赖当前时间，放进来会破坏纯函数可测性），
// 管理员拿真值走 RoomCode 接口。
//
// champions 的键是「冠军队伍 ID」而不是赛事 ID（championBriefs 的契约，与
// TournamentDetail 按 championTeamID 查队伍一致）；用空串去查必然 miss，自然落到 nil。
func buildAdminTournamentViews(tournaments []model.Tournament, counts map[string][3]int, solos map[string]int, rounds map[string]int, champions map[string]*TeamBrief) []*TournamentView {
	views := make([]*TournamentView, 0, len(tournaments))
	for i := range tournaments {
		t := &tournaments[i]
		c := counts[t.ID]
		views = append(views, &TournamentView{
			ID:                   t.ID,
			Slug:                 t.Slug,
			Locked:               t.AccessPassword != "",
			AccessPassword:       t.AccessPassword,
			Title:                t.Title,
			Series:               t.Series,
			Stage:                t.Stage,
			Description:          t.Description,
			CoverURL:             t.CoverURL,
			StartsAt:             t.StartsAt,
			RegistrationClosesAt: effectiveRegistrationClose(t),
			RegistrationMode:     regModeOf(t.RegistrationMode),
			RegistrationDeadline: t.RegistrationDeadline,
			MaxTeams:             t.MaxTeams,
			// 来源与模式：后台列表要能筛选/展示「官方 vs 社区」「大逃杀/娱乐/竞技场」。
			Kind:                string(t.Kind),
			Mode:                string(t.Mode),
			TeamSize:            t.TeamSize,
			MercenaryEnabled:    t.MercenaryEnabled,
			Format:              string(t.Format),
			MinAverageElo:       t.MinAverageElo,
			EloEnabled:          t.EloEnabled,
			EloWeight:           eloWeightOrDefault(t.EloWeight),
			MatchPointThreshold: t.MatchPointThreshold,
			KillsCapPerMatch:    t.KillsCapPerMatch,
			TotalMatches:        t.TotalMatches,
			RewardType:          string(rewardTypeOrDefault(t.RewardType)),
			Rewards:             rewardsOrEmpty(t.Rewards),
			LandingMode:         landingOf(t).Mode,
			LandingMaps:         landingOf(t).Maps,
			LandingOrder:        landingOf(t).Order,
			LandingLead:         landingOf(t).Lead,
			LandingSeconds:      landingOf(t).Seconds,
			// Map（波 P146）：这个投影以前少了它——落点图有、本场地图没有。
			// 后果两处：① 杯赛管理的详情面板拿列表行当草稿，首图恒空，
			// 点保存就把库里的地图覆盖成空串；② tools/cup-series-fix.mjs
			// 拿列表复核地图，永远报「26 条待改」。
			Map:                   t.Map,
			Status:                string(t.Status),
			ConfirmedCount:        c[0],
			WaitlistCount:         c[1],
			RegisteredCount:       c[0] + c[1],
			PoolCount:             c[0] + c[1] + c[2],
			ReviewRequired:        t.ReviewRequired,
			MetalExemptionEnabled: t.MetalExemptionEnabled,
			GreenExemptionEnabled: greenReviewEnabled(t),
			// 波 P23/P24：后台列表也带名额设置（公开名额/单人开关/单人名额/公布态）。
			// 波 P25：形态 + 总人数 + 按形态单位的占用。
			RosterPublished: t.RosterPublishedAt != nil,
			CaptainQQGroup:  t.CaptainQQGroup,
			PublicTeamSlots: t.PublicTeamSlots,
			SoloEnabled:     t.SoloEnabled,
			SoloCap:         soloCapOrDefault(t.SoloCap),
			EntryMode:       entryModeOf(t),
			TotalSlots:      t.TotalSlots,
			RevealLeadHours: t.RevealLeadHours,
			UsedSlots:       usedSlotsOfView(t, c[0], soloConfirmedOf(solos, t.ID)),
			RoundsPlayed:    rounds[t.ID],
			// championBriefs 的键是「赛事 ID」（v13 修过：之前按队伍 ID 存导致永远是 nil）。
			Champion:         champions[t.ID],
			RoomCodeUnlocked: t.Status == model.TStatusOngoing || t.Status == model.TStatusFinished,
			CreatedAt:        t.CreatedAt,
		})
	}
	return views
}

// SetUserSuspended 停用 / 恢复账号：POST /api/admin/users/:id/suspend|resume（v33 · C9）。
//
// 停用即踢出语义：下一次请求由鉴权中间件按 Status=suspended 回 403
// account_suspended；恢复时把 SuspendedAt 一并清掉，不留陈旧停用时间。
// 自停守卫：管理员不该一键把自己锁在外面。目标侧闸门走 RequireAdminAccess
// （路由组已挂 admin 中间件，内部脚本直调 service 时过同一道门）。
func (s *Service) SetUserSuspended(actor *model.User, userID string, suspended bool) (*AdminUserView, error) {
	if actor == nil {
		return nil, Unauthorized("请先登录")
	}
	if s.DB == nil {
		return nil, databaseUnavailable()
	}
	id := strings.TrimSpace(userID)
	if id == "" {
		return nil, BadRequest("用户 ID 必填")
	}
	if err := s.RequireAdminAccess(actor); err != nil {
		return nil, err
	}
	var user model.User
	if err := s.DB.First(&user, "id = ?", id).Error; err != nil {
		return nil, ErrFromDB(err, "用户不存在")
	}
	if user.ID == actor.ID {
		return nil, BadRequest("不能停用 / 恢复自己的账号")
	}
	now := time.Now().UTC()
	newStatus := UserStatusActive
	if suspended {
		newStatus = UserStatusSuspended
	}
	updates := map[string]any{"status": newStatus}
	if suspended {
		updates["suspended_at"] = now
	} else {
		updates["suspended_at"] = nil
	}
	if err := s.DB.Model(&model.User{}).Where("id = ?", user.ID).Updates(updates).Error; err != nil {
		return nil, ErrFromDB(err, "更新账号状态失败")
	}
	user.Status = newStatus
	if suspended {
		user.SuspendedAt = &now
	} else {
		user.SuspendedAt = nil
	}
	action, detail := "user.resume", "恢复账号"
	if suspended {
		action, detail = "user.suspend", "停用账号"
	}
	s.RecordAudit(actor, action, "user", user.ID, detail+"："+user.Username)
	return buildAdminUserView(&user), nil
}
