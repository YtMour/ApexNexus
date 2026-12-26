package service

import (
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/YtMour/ApexNexus/backend/internal/lobby"
	"github.com/YtMour/ApexNexus/backend/internal/model"
	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"
)

// 本文件是后台的三个「批量 / 代建」入口：
//
//	BulkDelete          —— 一次删多条用户 / 战队 / 赛事 / 报名 / 资讯 / 反馈（逐条复用现有删除路径）
//	BulkRevokePenalties —— 一次撤销多条判罚（逐条复用 AdminRevokePenalty）
//	CreateUserByAdmin   —— 运营代建账号（线下报名表收上来的选手）
//
// 为什么逐条调用现有的删除 / 撤销函数，而不是拼 DELETE ... WHERE id IN (...)：
// 这几类资源的删除各有一堆副作用（用户要清外键、战队要清报名与成绩、赛事要清名额系统
// 与 SSE 广播、报名要还名额并递补候补），批量 SQL 会把这些副作用全部跳过，
// 留下「库里删了、Redis 还占着」的脏状态。100 条逐条删多花的几秒，
// 比事后手工修数据便宜得多。

const (
	// bulkDeleteMax 是「批量动作」一次允许的最大条数（批量删除与批量撤销共用）。
	//
	// 与报名批量动作（registrationBulkMax）取同一个数量级：运维一次自查的合理批量；
	// 再大就会把一次 HTTP 请求拖成几十秒，前端超时重试又会对同一批数据重复施压。
	// 撤销与删除共用一个上限，是因为它们走同一条「逐条串行 + 逐条出结果」的路径，
	// 单条成本完全一样，分开两个常量只会在将来各自漂移。
	bulkDeleteMax = 100

	// 代建账号的校验口径与注册流程逐条对齐（见 RegisterUser）：
	// 用户名 3-20、密码至少 8 位、邮箱含 @ 且不超过 160。
	adminCreatePasswordMin = 8
	adminCreateEmailMax    = 160
	adminCreateEAIDMax     = 64
)

// 批量删除支持的资源名。用常量而不是散在 switch 里的字面量，
// 是为了让 handler 的审计文案与这里的校验共用同一份取值。
const (
	BulkResourceUsers         = "users"
	BulkResourceTeams         = "teams"
	BulkResourceTournaments   = "tournaments"
	BulkResourceRegistrations = "registrations"
	BulkResourceNews          = "news"
	BulkResourceFeedback      = "feedback"
)

// 批量撤销目前只支持「判罚」。
//
// 判罚是只增不改的总账（撤销 = 写 revoked_at / revoked_by，见 AdminRevokePenalty），
// 所以它可以安全地成批做；用户 / 战队 / 赛事的批量动作是「删除」而不是撤销，
// 把两者塞进同一个 resource 取值里，一次误传就会把「撤销 3 条判罚」变成「删 3 个账号」。
// 因此这里单独一个常量 + 单独的归一函数，而不是复用 normalizeBulkResource。
const BulkRevokeResourcePenalties = "penalties"

// BulkResourceLabel 返回资源的中文名，审计与前端提示共用。
//
// 先归一一次再 switch：审计里存的可能是前端传来的 "user" / "用户"，
// 直接按原值 switch 会一律落到「记录」，事后看不出删的到底是哪类资源。
func BulkResourceLabel(resource string) string {
	normalized, err := normalizeBulkResource(resource)
	if err != nil {
		return "记录"
	}
	switch normalized {
	case BulkResourceUsers:
		return "用户"
	case BulkResourceTeams:
		return "战队"
	case BulkResourceTournaments:
		return "赛事"
	case BulkResourceRegistrations:
		return "报名"
	case BulkResourceNews:
		return "资讯"
	case BulkResourceFeedback:
		return "反馈"
	default:
		return "记录"
	}
}

// BulkResourceName 返回归一后的资源名（users / teams / tournaments / registrations / news / feedback），
// 供审计的 targetType 使用：审计按 targetType 筛选，存 "user" 和 "users" 会被拆成两个维度。
// 非法值原样返回（去空白后），至少能看出运营传了什么。
func BulkResourceName(raw string) string {
	if normalized, err := normalizeBulkResource(raw); err == nil {
		return normalized
	}
	return strings.TrimSpace(raw)
}

// BulkRevokeResourceLabel 返回批量撤销资源的中文名（审计文案与前端提示共用）。
//
// 归一失败时回「记录」而不是空串：非法值反正到不了这里（BulkRevokePenalties
// 先归一、非法就 400），但审计文案与前端提示是两条独立路径，
// 回一个能读的名词总比在「批量撤销：成功 0 条」里留一段空白好。
func BulkRevokeResourceLabel(raw string) string {
	if _, err := normalizeBulkRevokeResource(raw); err == nil {
		return "判罚"
	}
	return "记录"
}

// normalizeBulkRevokeResource 归一「批量撤销」的资源名：只接受判罚，其余一律 400。
//
// 为什么容错到中文「判罚 / 处罚」：后台判罚页的按钮文案是中文，前端拼参数时
// 写成中文的情况和批量删除那边一样真实存在；在这里兜住比逐页改前端便宜。
// 但不会把 users / teams 之类的删除资源放进来 —— 那是另一种动作，必须拒绝。
func normalizeBulkRevokeResource(raw string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "penalties", "penalty", "判罚", "处罚":
		return BulkRevokeResourcePenalties, nil
	default:
		return "", BadRequest("resource 只能是 penalties（批量撤销目前只支持判罚）")
	}
}

// BulkResult 是批量动作（删除 / 撤销）里一条记录的处理结果。
//
// 失败的条目必须带上中文原因（来自 bulkFailureMessage）：运营看到
// 「7 条成功、3 条失败」时，下一步动作取决于失败原因（权限？外键？已不存在？已撤销？），
// 只给 id 等于让运营自己去猜。
type BulkResult struct {
	ID    string `json:"id"`
	OK    bool   `json:"ok"`
	Error string `json:"error,omitempty"`
}

// normalizeBulkResource 归一资源名：接受单数、常见中文别名，其余一律 400。
//
// 为什么容错到中文：后台的批量删除按钮文案是中文，前端拼参数时写成「用户」的
// 情况真的发生过；在这里兜住比在前端逐个页面改更省事，也不会放过真正的非法值。
func normalizeBulkResource(raw string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "users", "user", "用户":
		return BulkResourceUsers, nil
	case "teams", "team", "战队", "队伍":
		return BulkResourceTeams, nil
	case "tournaments", "tournament", "赛事", "比赛":
		return BulkResourceTournaments, nil
	// 报名与赛事分开：它要清的是报名自己的关联（跳点、雇佣兵占位、名额），
	// 而不是整场赛事；两者混在一个取值里会让「删 3 条报名」变成「删 3 场赛事」。
	case "registrations", "registration", "报名", "报名记录":
		return BulkResourceRegistrations, nil
	// 资讯与反馈都只是「删掉一行内容」：不牵涉名额系统、队伍关系与赛事状态，
	// 因此不需要像上面三类那样再走一遍复杂的清理链。
	case "news", "news_posts", "newspost", "资讯", "公告":
		return BulkResourceNews, nil
	case "feedback", "feedbacks", "反馈", "意见反馈":
		return BulkResourceFeedback, nil
	default:
		return "", BadRequest("resource 只能是 users / teams / tournaments / registrations / news / feedback")
	}
}

// normalizeBulkIDs 清洗批量删除的 id 列表：去空、去重、查上限。
//
// 与 normalizeRegistrationIDs 同一套顺序：先去重再判上限。
// 运营从列表里勾选时很难避免重复（翻页后重新勾、Ctrl+A 再补选），
// 去重后的条数才是「真正要删几条」，用它判上限才不会误伤。
func normalizeBulkIDs(ids []string) ([]string, error) {
	return normalizeBulkIDsFor(ids, "删除")
}

// normalizeBulkIDsFor 是 normalizeBulkIDs 的可配置版本：批量撤销的报错文案要用「撤销」。
//
// 为什么带一个动作词：同一个上限被两种动作共用时，撤销的请求如果回一句
// 「一次最多删除 100 条」，运营会以为按钮点错了、甚至去找「删除」按钮再试一次。
func normalizeBulkIDsFor(ids []string, verb string) ([]string, error) {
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
		return nil, BadRequest("请至少选择一条记录")
	}
	if len(unique) > bulkDeleteMax {
		return nil, BadRequest("一次最多%s %d 条，请分批处理", verb, bulkDeleteMax)
	}
	return unique, nil
}

// runBulkAction 逐条调用 act，把「成功 / 失败」折算成结果行，单条失败不中断整批。
//
// 为什么单独抽成纯函数：批量动作的语义（失败不中断、每条都出结果、错误翻成人话）
// 是这次改动里最容易被写错的部分，而它其实不需要数据库。
// 用假的 act 就能覆盖「成功 + 失败混在一起」，比为了测这段去起 Postgres 便宜得多。
func runBulkAction(ids []string, act func(id string) error) []BulkResult {
	results := make([]BulkResult, 0, len(ids))
	for _, id := range ids {
		if err := act(id); err != nil {
			results = append(results, BulkResult{ID: id, OK: false, Error: bulkFailureMessage(err)})
			continue
		}
		results = append(results, BulkResult{ID: id, OK: true})
	}
	return results
}

// runBulkDelete 保留旧名字，转发到 runBulkAction。
//
// 批量删除与批量撤销是同一套聚合语义（逐条、失败不中断、错误翻人话）；
// 各写一份实现，将来只会在其中一边修 bug，另一边的行为慢慢漂移。
func runBulkDelete(ids []string, remove func(id string) error) []BulkResult {
	return runBulkAction(ids, remove)
}

// BulkDelete 批量删除 users / teams / tournaments / registrations / news / feedback，
// 逐条复用现有删除路径。
//
// 权限：
//   - 入口统一要求 staff（admin / maintainer）；
//   - 删用户是超管专属（AdminDeleteUser 自己也会拦），这里提前整体拦一次 ——
//     否则 maintainer 会拿到 100 条「仅超级管理员」的失败行，看起来像系统坏了；
//   - 报名 / 资讯 / 反馈只要求 staff：它们各自都是「删一行内容」，
//     与单条接口的权限口径一致（见 AdminDeleteRegistration 等）。
//
// 返回：results 与 ids 一一对应（顺序一致），单条失败不中断整批，也不返回 error。
// 只有「参数非法 / 没有权限」这类整批都无法执行的情况才回 error。
func (s *Service) BulkDelete(actor *model.User, resource string, ids []string) ([]BulkResult, error) {
	if err := s.RequireAdminAccess(actor); err != nil {
		return nil, err
	}
	return s.bulkDelete(actor, resource, ids)
}

// bulkDelete 是去掉后台闸的核：队长通道（波 P7）先逐条校验报名归属，
// 再带着 resource=registrations 进这里，删除路径与后台批量完全同源。
func (s *Service) bulkDelete(actor *model.User, resource string, ids []string) ([]BulkResult, error) {
	normalized, err := normalizeBulkResource(resource)
	if err != nil {
		return nil, err
	}
	unique, err := normalizeBulkIDs(ids)
	if err != nil {
		return nil, err
	}
	if normalized == BulkResourceUsers {
		if err := AuthorizeSuperAdmin(actor); err != nil {
			return nil, err
		}
	}

	remove := func(id string) error {
		switch normalized {
		case BulkResourceUsers:
			return s.AdminDeleteUser(actor, id)
		case BulkResourceTeams:
			return s.DeleteTeamByAdmin(actor, id)
		case BulkResourceTournaments:
			return s.DeleteTournament(actor, id)
		// 报名要还名额并递补候补，资讯 / 反馈只是删内容：
		// 三者都各自复用一条单条删除路径，批量才不会与此后的单条接口长出两套规则。
		case BulkResourceRegistrations:
			return s.adminDeleteRegistrationCore(actor, id)
		case BulkResourceNews:
			return s.AdminDeleteNews(actor, id)
		case BulkResourceFeedback:
			return s.AdminDeleteFeedback(actor, id)
		default:
			// 归一之后理论上到不了这里：走到说明上面漏了一个 case，
			// 返回一条明确原因，比「悄悄删了别的资源」安全。
			return BadRequest("不支持批量删除该资源")
		}
	}
	return runBulkDelete(unique, remove), nil
}

// BulkRevokePenalties 批量撤销判罚：逐条复用 AdminRevokePenalty。
//
// 为什么不是一条 UPDATE ... WHERE id IN (...)：
//  1. 撤销要逐条写 revoked_at / revoked_by，一条批量 UPDATE 无法把「谁撤的」
//     落到每一行（写同一个值倒可以，但它会连「已撤销」的行一起改掉）；
//  2. 真正的问题是「已经撤销」的那几条 —— 批量 UPDATE 的 RowsAffected 只告诉你
//     改了几行，不告诉你是哪几行；逐条走 AdminRevokePenalty 才能让已撤销的条目
//     各自拿到 409，并被折成 failed 里的中文原因（与批量删除同一套结果模型）。
//
// 权限：入口要求 staff，单条撤销本身也是 staff 权限（见 AdminRevokePenalty）；
// 这里再兜一层，是因为这个方法也可能被内部脚本直接调用。
//
// 返回：results 与 ids 一一对应（顺序一致），单条失败（含「已经撤销」）不中断整批。
// 只有「参数非法 / 没有权限」这类整批都无法执行的情况才回 error。
func (s *Service) BulkRevokePenalties(actor *model.User, resource string, ids []string) ([]BulkResult, error) {
	if err := s.RequireAdminAccess(actor); err != nil {
		return nil, err
	}
	normalized, err := normalizeBulkRevokeResource(resource)
	if err != nil {
		return nil, err
	}
	unique, err := normalizeBulkIDsFor(ids, "撤销")
	if err != nil {
		return nil, err
	}

	revoke := func(id string) error {
		switch normalized {
		case BulkRevokeResourcePenalties:
			_, err := s.AdminRevokePenalty(actor, id)
			return err
		default:
			// 归一之后理论上到不了这里：走到说明上面漏了一个 case。
			// 回一条明确原因，比「悄悄撤销了别的资源」安全。
			return BadRequest("不支持批量撤销该资源")
		}
	}
	return runBulkAction(unique, revoke), nil
}

// 批量通过目前只支持「申诉」。
//
// 与批量撤销同一个取舍：申诉是「逐条写状态 + 通过时撤销判罚」的动作，
// 它与删除 / 撤销是三种不同语义；单独一个常量 + 单独的归一函数，
// 一次误传 users 就会在「通过」入口被 400 挡住，而不是走进别的资源路径。
const BulkApproveResourceAppeals = "appeals"

// normalizeBulkApproveResource 归一「批量通过」的资源名：只接受申诉，其余一律 400。
//
// 容错到英文单数与中文「申诉」：后台申诉页的按钮文案是中文，前端拼参数时
// 写成中文的情况与批量撤销那边一样真实存在；在这里兜住比逐页改前端便宜。
func normalizeBulkApproveResource(raw string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "appeals", "appeal", "申诉":
		return BulkApproveResourceAppeals, nil
	default:
		return "", BadRequest("resource 只能是 appeals（批量通过目前只支持申诉）")
	}
}

// BulkApproveResourceLabel 返回批量通过资源的中文名（审计文案与前端提示共用）。
//
// 归一失败时回「记录」而不是空串：非法值反正到不了这里（BulkApprove
// 先归一、非法就 400），但审计文案是另一条独立路径，回一个能读的名词
// 总比在「批量通过：成功 0 条」里留一段空白好。
func BulkApproveResourceLabel(raw string) string {
	if _, err := normalizeBulkApproveResource(raw); err == nil {
		return "申诉"
	}
	return "记录"
}

// BulkApprove 批量通过申诉：逐条复用 AdminReviewAppeal。
//
// 为什么不是一条 UPDATE ... WHERE id IN (...)：通过申诉不只是改状态，
// 每一条都要在同一个事务里撤销对应的判罚（见 AdminReviewAppeal）；
// 批量 SQL 会把「判罚已撤销」「申诉已处理」的条目也一起改掉，
// 而真正需要的是让它们各自拿到 409 并折成 failed 里的中文原因。
//
// 权限：入口要求 staff；单条审核本身也是 staff 权限（见 AdminReviewAppeal）。
//
// 返回：results 与 ids 一一对应（顺序一致），单条失败不中断整批。
// 只有「参数非法 / 没有权限」这类整批都无法执行的情况才回 error。
func (s *Service) BulkApprove(actor *model.User, resource string, ids []string) ([]BulkResult, error) {
	if err := s.RequireAdminAccess(actor); err != nil {
		return nil, err
	}
	normalized, err := normalizeBulkApproveResource(resource)
	if err != nil {
		return nil, err
	}
	unique, err := normalizeBulkIDsFor(ids, "通过")
	if err != nil {
		return nil, err
	}

	approve := func(id string) error {
		switch normalized {
		case BulkApproveResourceAppeals:
			_, err := s.AdminReviewAppeal(actor, id, "approve", "")
			return err
		default:
			// 归一之后理论上到不了这里：走到说明上面漏了一个 case。
			// 回一条明确原因，比「悄悄通过了别的资源」安全。
			return BadRequest("不支持批量通过该资源")
		}
	}
	return runBulkAction(unique, approve), nil
}

// ---------------------------------------------------------------------------
// 扩展的批量删除资源：报名 / 资讯 / 反馈
// ---------------------------------------------------------------------------

// notifyRegistrationDeleted 是「报名被后台硬删」的通知类型。
//
// 就近定义在本文件而不是 notification.go 的常量块：那个文件属于通知模块，
// 这个类型只被本文件写入（与 registration_admin.go 的两个 registration_* 同一约定）。
// 前端铃铛对未知类型会原样回显，不会错标成其它语义。
const notifyRegistrationDeleted = "registration_deleted"

// bulkIDIsUUID 判断一个 id 是不是 uuid 形状（含无连字符的 32 位写法）。
//
// 为什么要在删之前判：这几张表的主键是 uuid 列，拿 "abc" 去拼
// WHERE id = 'abc' 会被 Postgres 以 22P02 顶回来，运营看到的是一句「服务器开小差」；
// 先判一下就能给出「记录不存在」这种能看懂、也能在批量结果里逐条展示的原因。
func bulkIDIsUUID(id string) bool {
	_, err := uuid.Parse(id)
	return err == nil
}

// bulkTournamentStatusLabel 把赛事状态翻成中文，只用在「这条报名不能硬删」的文案里。
//
// 为什么不复用别处：service 里没有赛事状态的中文映射，而「赛事已进入 checkin 阶段」
// 这种英文枚举运营既看不懂，也不知道下一步该改成哪个动作。
func bulkTournamentStatusLabel(status model.TournamentStatus) string {
	switch status {
	case model.TStatusDraft:
		return "草稿"
	case model.TStatusRegistering:
		return "报名中"
	case model.TStatusCheckin:
		return "报名已截止"
	case model.TStatusOngoing:
		return "进行中"
	case model.TStatusFinished:
		return "已结束"
	case model.TStatusCancelled:
		return "已取消"
	default:
		return string(status)
	}
}

// registrationDeleteBlocked 判断「这条报名能不能硬删」，不能删时给出中文原因。
//
// 为什么单独抽成纯函数：这是本次新增里唯一一条「会删掉别人历史」的规则，
// 用表驱动单测就能钉死全部组合（见 admin_bulk_test.go），不必为它起一个 Postgres。
//
// 两条规则：
//  1. 队伍在本场已有单局成绩时一律不删 —— 成绩没有报名就不再有任何归属主体，
//     积分榜会算出一支幽灵队。哪怕赛事状态被回滚成了 registering，这一条也先拦住。
//  2. 只有 draft / registering 可以硬删。报名截止之后队伍已经选过点、甚至打过局，
//     删掉报名会让积分榜、房间码与跳点板各说各话；那个阶段的正确动作是
//     「移出报名」（保留行与历史，见 AdminRegistrationAction 的 withdraw）。
func registrationDeleteBlocked(status model.TournamentStatus, matchResults int64) error {
	if matchResults > 0 {
		return Conflict("该队伍在本场已有 %d 条单局成绩，只能改用「移出报名」保留积分与历史", matchResults)
	}
	switch status {
	case model.TStatusDraft, model.TStatusRegistering:
		return nil
	default:
		return Conflict("赛事已进入「%s」阶段，只能改用「移出报名」保留历史",
			bulkTournamentStatusLabel(status))
	}
}

// AdminDeleteRegistration 后台硬删一条报名（维护员+）。
//
// 与 AdminRegistrationAction 的 withdraw 有什么区别：
// withdraw 把报名改成「已退赛」，行与历史都留下；这里是「这条报名本来就不该存在」
// （运营误批、测试数据、队伍重复提交），连行带关联一起清掉。
// 因此只允许在 draft / registering 阶段、且该队没有任何单局成绩时执行
// （见 registrationDeleteBlocked），其它阶段一律引导去用「移出报名」。
//
// 时序与 WithdrawFromTournament / AdminRegistrationAction 一致：
// 先动名额系统、再落数据库、最后补副作用 —— 名额系统（Redis Lua）才是容量的唯一裁判，
// 如果先改数据库再发现名额系统不可用，就会留下「库里说删了、Redis 里还占着」的脏状态。
func (s *Service) AdminDeleteRegistration(actor *model.User, registrationID string) error {
	if err := s.RequireAdminAccess(actor); err != nil {
		return err
	}
	return s.adminDeleteRegistrationCore(actor, registrationID)
}

// adminDeleteRegistrationCore 是去掉后台闸的核：名额归还 / 递补 / 通知副作用
// 都在核里，队长通道与后台批量删除共用。
func (s *Service) adminDeleteRegistrationCore(actor *model.User, registrationID string) error {
	id := strings.TrimSpace(registrationID)
	if id == "" {
		return NotFound("报名不存在")
	}
	if !bulkIDIsUUID(id) {
		return NotFound("报名不存在")
	}
	var reg model.Registration
	err := s.DB.Select("id, tournament_id, team_id, status").First(&reg, "id = ?", id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return NotFound("报名不存在")
	}
	if err != nil {
		return err
	}
	// 老版批量删除入口不能抹掉退赛记录或解除本场的资格限制。
	if reg.Status == model.RegWithdrawn || reg.Status == model.RegDisqualified {
		return Conflict("已移出或取消资格的报名需要保留记录，不能删除")
	}
	t, err := s.loadTournament(reg.TournamentID)
	if err != nil {
		return err
	}

	// 已有成绩的在 registrationDeleteBlocked 里被拦下：这条查询同时兜住
	// 「赛事状态被手工回滚成 registering、但成绩已经录了指」的历史脏数据。
	var matchResults int64
	if err := s.DB.Model(&model.MatchResult{}).
		Where("tournament_id = ? AND team_id = ?", t.ID, reg.TeamID).
		Count(&matchResults).Error; err != nil {
		return err
	}
	if err := registrationDeleteBlocked(t.Status, matchResults); err != nil {
		return err
	}

	// 正选与候补都占着分配器里的位置：删行之前必须先还回去，
	// 否则库里删了、Redis 还占着，下一支队永远递补不上来。
	occupied := reg.Status == model.RegConfirmed || reg.Status == model.RegWaitlist
	promoted := ""
	if occupied && s.Alloc != nil {
		teamID, allocErr := s.Alloc.Remove(s.ctx(), t.ID, reg.TeamID)
		if allocErr != nil && !errors.Is(allocErr, lobby.ErrNotRegistered) {
			return E(500, "allocator_error", "名额系统繁忙，请稍后重试")
		}
		promoted = teamID
	}

	// 这条报名可能带着雇佣兵占位（阵容里 mercenary=true 的条目，见 registerMercenaryLoans）。
	// 报名没了这些占位就没有主体：留着的话，雇佣兵在「我的租借」里会一直看到一条在借，
	// 而那个「借」对应的报名早已不存在 —— 只有赛事结束才会被归还。
	// 先读出要通知谁，事务里把占位一并删掉。
	var loanUserIDs []string
	if err := s.DB.Model(&model.MercenaryLoan{}).
		Where("tournament_id = ? AND team_id = ?", t.ID, reg.TeamID).
		Pluck("user_id", &loanUserIDs).Error; err != nil {
		return err
	}

	err = s.DB.Transaction(func(tx *gorm.DB) error {
		// 跳点：这支队为本场选定的点位属于这条报名的产物，一起删。
		// 不删的话，跳点板上会留下一个「没有报名」的占位，下一支补位进来的队伍
		// 反而会看到点位已被选走。
		if err := tx.Where("tournament_id = ? AND team_id = ?", t.ID, reg.TeamID).
			Delete(&model.LandingPick{}).Error; err != nil {
			return err
		}
		if err := tx.Where("tournament_id = ? AND team_id = ?", t.ID, reg.TeamID).
			Delete(&model.MercenaryLoan{}).Error; err != nil {
			return err
		}
		result := tx.Where("id = ? AND status = ?", reg.ID, reg.Status).Delete(&model.Registration{})
		if result.Error != nil {
			return result.Error
		}
		if result.RowsAffected == 0 {
			return Conflict("报名状态已变更，请刷新后重试")
		}
		return nil
	})
	if err != nil {
		// 事务失败就把刚才对名额系统的改动倒回去，尽量不留半截状态。
		// 补偿本身也只尽力而为：真正的一致性由下次 HydrateFromDB 兜底。
		if occupied && s.Alloc != nil {
			_, _ = s.Alloc.Reserve(s.ctx(), t.ID, reg.TeamID, t.MaxTeams)
		}
		return ErrFromDB(err, "删除报名失败")
	}

	// 事务提交后再补副作用：递补、候补重排、缓存失效、通知、SSE 广播。
	// 任何一项失败都不该把已经落库的删除回滚，所以全部走「尽力而为 + 内部记日志」。
	if promoted != "" {
		s.markPromoted(t.ID, promoted, time.Now().UTC())
	}
	// 波 P115.1d 填池：删掉的这条腾出的空位，跟 AdminRegistrationAction 同一取舍——
	// Alloc.Remove 只补候补队列那一位，剩下的按提交顺序从池子里补满。
	if occupied {
		s.fillRegistrationPool(t)
	}
	// 候补位次是队列的镜面：删掉的不管是正选还是候补，队列都动过，
	// 不重排就会出现两个「第 2 位」（与 AdminRegistrationAction 同一取舍）。
	// syncWaitlistPositions 自己没有判空 Alloc，这里补一层。
	if occupied && s.Alloc != nil {
		s.syncWaitlistPositions(t.ID)
	}
	s.InvalidateTournaments(t.ID)

	var team model.Team
	// 读队伍只为了通知里的队名与队长：读失败（队伍在删报名之后又被解散）
	// 不该把已经成功的删除变成失败，空模型会让通知回落到「原队伍」这段文案。
	if err := s.DB.Select("id, name, captain_id").First(&team, "id = ?", reg.TeamID).Error; err != nil {
		team = model.Team{}
	}
	s.notifyRegistrationHardDeleted(t, &team, loanUserIDs)
	s.publishTournament(t.ID)
	return nil
}

// notifyRegistrationHardDeleted 给队长与随报名一起解除的雇佣兵各发一条站内通知。
//
// 为什么不复用 registration_admin.go 的 notifyRegistrationAction：那是「状态迁移」
// 的通知（取消资格 / 移出 / 恢复），文案都在讲「你的报名变成了什么」；
// 这一条讲的是「这行报名已经不存在了」，混进去会让一个 switch 同时管两件事。
//
// 为什么硬删也要通知：报名是队长提交的，队伍从公开名单里消失而一句都不说，
// 队长只会在开赛前才发现自己不见了；雇佣兵同理 ——「我的租借」里那条在借
// 被悄悄清掉，他们只会以为是系统坏了。
//
// 失败只记日志（notify 的语义），绝不影响已经提交的删除。
func (s *Service) notifyRegistrationHardDeleted(
	t *model.Tournament,
	team *model.Team,
	loanUserIDs []string,
) {
	if t == nil {
		return
	}
	teamName := "原队伍"
	captainID := ""
	if team != nil && strings.TrimSpace(team.ID) != "" {
		if strings.TrimSpace(team.Name) != "" {
			teamName = team.Name
		}
		captainID = team.CaptainID
	}
	link := "/tournaments/" + t.ID
	if captainID != "" {
		s.notify(captainID, notifyRegistrationDeleted, "报名已被删除",
			fmt.Sprintf("「%s」中「%s」的报名已被工作人员删除，名额已释放，候补队伍将依次递补。",
				t.Title, teamName),
			link)
	}
	for _, userID := range loanUserIDs {
		// 队长就是雇佣兵本人时只发一条：同一个人不需要收到两条同义通知
		// （与 ReleaseMercenaryLoans 的同一取舍）。
		if userID == "" || userID == captainID {
			continue
		}
		s.notify(userID, notifyRegistrationDeleted, "雇佣兵补位已解除",
			fmt.Sprintf("「%s」中你在「%s」的临时补位随该队报名一起被删除。", t.Title, teamName),
			link)
	}
}

// AdminDeleteNews 后台删除一条资讯（维护员+）。
//
// 为什么还要在这里判一次 staff：批量删除的入口只判了一次，而这条路径
// 也可能被将来的单条接口复用（与 AdminDeleteUser / DeleteTeamByAdmin 同一约定）。
// 真正的删除仍走 DeleteNews：它是资讯模块里唯一的删除实现，
// 在这里另写一条 DELETE 只会让「slug 被占用了怎么办」这类规则长出两版。
func (s *Service) AdminDeleteNews(actor *model.User, newsID string) error {
	if err := s.RequireAdminAccess(actor); err != nil {
		return err
	}
	id := strings.TrimSpace(newsID)
	if id == "" || !bulkIDIsUUID(id) {
		return NotFound("资讯不存在")
	}
	return s.DeleteNews(actor, id)
}

// AdminDeleteFeedback 后台删除一条反馈（维护员+）。
//
// 反馈在模型层没有独立的删除用例（后台此前只能改状态），所以这里直接落一条 DELETE：
// 它只是一行内容，没有名额、没有队伍关系、也没有 SSE 广播要补，
// 抽一条服务方法比让 handler 自己拼 SQL 更容易被复用与审计。
func (s *Service) AdminDeleteFeedback(actor *model.User, feedbackID string) error {
	if err := s.RequireAdminAccess(actor); err != nil {
		return err
	}
	id := strings.TrimSpace(feedbackID)
	if id == "" || !bulkIDIsUUID(id) {
		return NotFound("反馈不存在")
	}
	res := s.DB.Where("id = ?", id).Delete(&model.Feedback{})
	if res.Error != nil {
		return ErrFromDB(res.Error, "删除反馈失败")
	}
	if res.RowsAffected == 0 {
		return NotFound("反馈不存在")
	}
	return nil
}

// AdminCreateUserInput 是 POST /api/admin/users 的入参：staff 代建账号。
//
// 为什么要有「代建」：线下报名表收上来的选手，往往只有一个 QQ / EA ID，
// 让运营拿着对方的密码登录去注册既不现实也不安全。
// 代建出来的账号直接 approved（见下），因为身份已经由运营在现场核对过。
type AdminCreateUserInput struct {
	Username     string `json:"username"`
	Email        string `json:"email"`
	Password     string `json:"password"`
	Role         string `json:"role"`
	EAID         string `json:"eaId"`
	Nickname     string `json:"nickname"`
	VerifyStatus string `json:"verifyStatus"`
}

// adminCreateUserPlan 是通过校验之后、可以直接落库的参数（全部已归一化）。
type adminCreateUserPlan struct {
	Username     string
	Email        string
	Password     string
	Role         model.Role
	EAID         string
	Nickname     string
	VerifyStatus model.VerifyStatus
}

// normalizeAdminCreateUser 校验并归一化代建账号的入参（纯函数，不碰数据库）。
//
// 校验口径逐条照搬 RegisterUser，只有三处「代建」带来的差异：
//  1. 不走验证码与每 IP 日配额 —— 代建是运营在后台点的，不是匿名注册；
//  2. role 可以由运营指定（注册永远是 player），空值仍默认 player；
//  3. verifyStatus 默认 approved —— 代建账号不该还卡在审核队列里，
//     否则运营建完还得自己再去点一次通过。
func normalizeAdminCreateUser(in AdminCreateUserInput) (adminCreateUserPlan, error) {
	var plan adminCreateUserPlan

	username := strings.TrimSpace(in.Username)
	if !usernamePattern.MatchString(username) {
		return plan, BadRequest("用户名需为 3-20 位字母、数字或下划线")
	}
	email := strings.ToLower(strings.TrimSpace(in.Email))
	if !strings.Contains(email, "@") || len(email) > adminCreateEmailMax {
		return plan, BadRequest("请输入有效邮箱")
	}
	// 密码先判长度再交给 bcrypt：bcrypt 对超长输入会直接报错，
	// 而「密码太短」是运营最常犯的错，应该在花一次昂贵哈希之前就说清楚。
	if len(in.Password) < adminCreatePasswordMin {
		return plan, BadRequest("密码至少 %d 位", adminCreatePasswordMin)
	}

	role := model.Role(strings.ToLower(strings.TrimSpace(in.Role)))
	if role == "" {
		role = model.RolePlayer
	}
	// 自建角色也允许：这里只校验 key 形状（2-32 小写字母数字下划线），
	// 角色是否真实存在交给 CreateUserByAdmin 查 roles 表，纯函数不碰库。
	if !validCustomRoleKey(string(role)) {
		return plan, BadRequest("未知角色：%s（可选内置角色或自建角色）", in.Role)
	}

	eaID := strings.TrimSpace(in.EAID)
	if len([]rune(eaID)) > adminCreateEAIDMax {
		return plan, BadRequest("EA ID 最多 %d 个字符", adminCreateEAIDMax)
	}

	nickname, err := normalizePlayerNickname(in.Nickname)
	if err != nil {
		return plan, err
	}
	// 昵称留空时用用户名兜底：报名名单读的是 nickname，空着会显示成一条无名的报名。
	// 用户名是 3-20 位字母数字下划线，天然满足昵称 2-24 字符的规则。
	if nickname == "" {
		nickname = username
	}

	status := model.VerifyStatus(strings.ToLower(strings.TrimSpace(in.VerifyStatus)))
	if status == "" {
		status = model.VerifyApproved
	}
	if !status.Valid() {
		return plan, BadRequest("未知审核状态：%s（可选 none / pending / approved / rejected）", in.VerifyStatus)
	}

	plan = adminCreateUserPlan{
		Username:     username,
		Email:        email,
		Password:     in.Password,
		Role:         role,
		EAID:         eaID,
		Nickname:     nickname,
		VerifyStatus: status,
	}
	return plan, nil
}

// isUniqueViolationError 判断是否唯一索引冲突。
//
// 按 duplicate key / 23505 / unique constraint 三种方言判断，与具体表无关。
// 后台代建用户并发重名时，只有它能保证回 409 而不是 500。
func isUniqueViolationError(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "duplicate key") ||
		strings.Contains(msg, "23505") ||
		strings.Contains(msg, "unique constraint")
}

// CreateUserByAdmin 由 staff 代建一个账号（POST /api/admin/users）。
//
// 权限：staff 可以代建普通账号；但建一个 admin 等于给权限升级，
// 与「改用户角色」同级，因此 role = admin 只留给超管。
func (s *Service) CreateUserByAdmin(actor *model.User, in AdminCreateUserInput) (*AdminUserView, error) {
	if err := s.RequireAdminAccess(actor); err != nil {
		return nil, err
	}
	plan, err := normalizeAdminCreateUser(in)
	if err != nil {
		return nil, err
	}
	// 角色存在性在这里查库：内置或自建都必须真实存在，否则用户会挂着一个空角色。
	roleKey, err := s.ValidateRoleAssignment(string(plan.Role))
	if err != nil {
		return nil, err
	}
	plan.Role = model.Role(roleKey)
	if plan.Role == model.RoleAdmin {
		if !IsSuperAdmin(actor) {
			return nil, Forbidden("仅超级管理员可创建超级管理员账号")
		}
	}

	var taken int64
	if err := s.DB.Model(&model.User{}).
		Where("LOWER(username) = ?", strings.ToLower(plan.Username)).
		Count(&taken).Error; err != nil {
		return nil, err
	}
	if taken > 0 {
		return nil, Conflict("用户名已被占用")
	}
	if err := s.DB.Model(&model.User{}).
		Where("LOWER(email) = ?", plan.Email).
		Count(&taken).Error; err != nil {
		return nil, err
	}
	if taken > 0 {
		return nil, Conflict("邮箱已被占用")
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(plan.Password), bcrypt.DefaultCost)
	if err != nil {
		return nil, err
	}

	now := time.Now().UTC()
	user := &model.User{
		ID:           uuid.NewString(),
		Username:     plan.Username,
		Email:        plan.Email,
		PasswordHash: string(hash),
		Role:         plan.Role,
		EAID:         plan.EAID,
		Nickname:     plan.Nickname,
		VerifyStatus: plan.VerifyStatus,
	}
	// 直接 approved 的账号要留下审核痕迹：没有 verified_by / verified_at 的话，
	// 后台审核队列里会出现「已通过但不知道谁批的」记录，事后无法追责。
	if plan.VerifyStatus == model.VerifyApproved {
		user.VerifiedAt = &now
		user.VerifiedBy = actor.ID
	}
	if err := s.DB.Create(user).Error; err != nil {
		// 上面的唯一性查询只是「提前给个好文案」，最终裁判仍是唯一索引：
		// 两个运营同时建同一个用户名时，这里必须是 409 而不是 500。
		if isUniqueViolationError(err) {
			return nil, Conflict("用户名或邮箱已被占用")
		}
		return nil, ErrFromDB(err, "创建用户失败")
	}
	return buildAdminUserView(user), nil
}

// validCustomRoleKey 只校验角色 key 的形状（与 role_admin.go 的规范一致），
// 供不连库的纯函数使用；存在性由 service.ValidateRoleAssignment 在落库前确认。
func validCustomRoleKey(key string) bool {
	if len(key) < 2 || len(key) > 32 {
		return false
	}
	for _, r := range key {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9', r == '_':
		default:
			return false
		}
	}
	return true
}
