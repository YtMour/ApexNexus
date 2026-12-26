package service

import (
	"os"
	"strings"
	"testing"
	"time"

	"github.com/YtMour/ApexNexus/backend/internal/database"
	"github.com/YtMour/ApexNexus/backend/internal/lobby"
	"github.com/YtMour/ApexNexus/backend/internal/model"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

// 波 P115.1：报名配额语义的本地复现台。
//
// 起因：正式服务上一场赛事报满自动截止后，宝宝在后台手动把状态改回「报名中」，
// 然后问「截止时间之内是不是可以随便报名，不限制 20 队，多的走替补」。
// 先读代码定了结论，再把结论落成测试，最后按他给的需求把缺的那一环补上——
// 波 P23 池化报名把新报名一律丢进池子等赛管手勾，正选/替补因此不会自己产生。
//
// 定下来的需求：
//   - 截止时间之前无限报名，报满不停（deadline 模式）；
//   - 按提交顺序前 N 支自动占正选，第 N+1 支起自动进替补队列；
//   - 正选有队退赛 / 被取消资格，替补队列第一名自动顶上。
//
// 钉四件事：
//  1. 报名闸只有两道：状态是 registering、时间没到 effectiveRegistrationClose。
//     满员不是闸。
//  2. 判位在报名落库那一刻发生（seatRegistration → Alloc.Reserve），
//     公开侧不受影响——RegistrationSummary 的队数数的是三态之和。
//  3. 名单页无草稿时默认勾选就是 confirmed 那批，正好是提交顺序的前 N 支；
//     赛管仍可以改勾，勾超过 Capacity 在保存草稿时被硬拦。
//  4. maybeCloseRegistrationFull 只对 fill 生效、只数 confirmed：判位落地之后
//     fill 才真正变成「报满即停」；deadline 模式靠时间闸，重开无限次有效。
//
// 跑法（要一个真 Postgres；场景数据全在事务里，跑完回滚）：
//
//	docker exec apexnexus-postgres psql -U apex -d apexnexus \
//	  -c "CREATE DATABASE apexnexus_quota_test OWNER apex"
//	ROSTER_TEST_DATABASE_URL="postgres://apex:apex@127.0.0.1:48532/apexnexus_quota_test?sslmode=disable" \
//	  go test ./internal/service/ -run Quota -v
//
// 没给 DSN 就 skip（与 registration_return_test.go 的 DB 用例同规矩）。
type quotaArena struct {
	svc   *Service
	tx    *gorm.DB
	admin *model.User
	tid   string
	regs  []string // 报名 id，按提交顺序
}

// register 造一支满编队（报名要 3 人）并用它队长的身份报一次名；返回 (报名 id, error)。
func (a *quotaArena) register(t *testing.T, label string) (string, error) {
	t.Helper()
	capID := uuid.NewString()
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	check(a.tx.Create(&model.User{
		ID: capID, Username: "cap-" + capID[:8], Email: capID + "@example.invalid",
		PasswordHash: "disabled", Role: model.RolePlayer,
	}).Error)
	team := model.Team{
		ID: uuid.NewString(), Name: label + "-" + uuid.NewString()[:6],
		// tag 是全表唯一索引（idx_teams_tag_unique），每队得错开。
		Tag:          "Q" + strings.ToUpper(uuid.NewString()[:3]),
		CaptainID:    capID,
		InviteCode:   uuid.NewString()[:8],
		VerifyStatus: model.VerifyApproved,
	}
	check(a.tx.Create(&team).Error)
	memberIDs := []string{capID}
	for i := 0; i < 2; i++ {
		id := uuid.NewString()
		check(a.tx.Create(&model.User{
			ID: id, Username: "p" + uuid.NewString()[:6], Email: id + "@example.invalid",
			PasswordHash: "disabled", Role: model.RolePlayer,
		}).Error)
		memberIDs = append(memberIDs, id)
		check(a.tx.Create(&model.TeamMember{ID: uuid.NewString(), TeamID: team.ID, UserID: id}).Error)
	}
	check(a.tx.Create(&model.TeamMember{ID: uuid.NewString(), TeamID: team.ID, UserID: capID}).Error)

	captain := &model.User{ID: capID}
	view, err := a.svc.RegisterForTournamentWithDetails(captain, a.tid, RegistrationInput{
		TeamID: team.ID, PlayerIDs: memberIDs,
	})
	if err != nil {
		return "", err
	}
	a.regs = append(a.regs, view.ID)
	return view.ID, nil
}

func (a *quotaArena) status(t *testing.T) model.TournamentStatus {
	t.Helper()
	var ev model.Tournament
	checkT(t, a.tx.First(&ev, "id = ?", a.tid).Error)
	return ev.Status
}

func (a *quotaArena) countStatus(t *testing.T, want string) int {
	t.Helper()
	var n int64
	checkT(t, a.tx.Model(&model.Registration{}).
		Where("tournament_id = ? AND status = ?", a.tid, want).Count(&n).Error)
	return int(n)
}

// regStatus 取第 i 支报名的状态（按提交顺序）。
func (a *quotaArena) regStatus(t *testing.T, i int) string {
	t.Helper()
	var status string
	checkT(t, a.tx.Model(&model.Registration{}).Where("id = ?", a.regs[i]).
		Select("status").Scan(&status).Error)
	return status
}

// posOf 取第 i 支报名的候补位次（1 起，0 表示不在队列里）。
func (a *quotaArena) posOf(t *testing.T, i int) int {
	t.Helper()
	var pos int
	checkT(t, a.tx.Model(&model.Registration{}).Where("id = ?", a.regs[i]).
		Select("waitlist_pos").Scan(&pos).Error)
	return pos
}

// roster 读「参赛名单」页那份视图：Version 是乐观锁，Capacity 就是队伍名额。
func (a *quotaArena) roster(t *testing.T) *TeamRosterView {
	t.Helper()
	v, err := a.svc.TeamRoster(a.admin, a.tid)
	checkT(t, err)
	return v
}

// saveDraft 赛管勾正选后点「保存草稿」——勾超过 Capacity 在这一步硬拦。
func (a *quotaArena) saveDraft(t *testing.T, version string, ids []string) (*TeamRosterView, error) {
	t.Helper()
	return a.svc.SaveTeamRoster(a.admin, a.tid, version, ids)
}

// publishDraft 点「公布名单」：勾中的转 confirmed，其余合格报名转 waitlist。
func (a *quotaArena) publishDraft(t *testing.T, version string) error {
	t.Helper()
	return a.svc.PublishTeamRoster(a.admin, a.tid, version, nil)
}

// action 走后台单条动作（withdraw / review-approve / restore …）。
func (a *quotaArena) action(t *testing.T, i int, action string) error {
	t.Helper()
	_, err := a.svc.AdminRegistrationAction(a.admin, a.regs[i], action, "")
	return err
}

// disqualify 取消资格并写原因（disqualify 强制要求原因，空串会被 plan 挡下）。
func (a *quotaArena) disqualify(t *testing.T, i int) error {
	t.Helper()
	_, err := a.svc.AdminRegistrationAction(a.admin, a.regs[i], "disqualify", "复现台判罚")
	return err
}

// reopen 模拟后台「手动打开报名」：赛事编辑保存把状态列改回报名中。
func (a *quotaArena) reopen(t *testing.T) {
	t.Helper()
	checkT(t, a.tx.Model(&model.Tournament{}).Where("id = ?", a.tid).
		Update("status", model.TStatusRegistering).Error)
}

func checkT(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func TestQuotaSeatMatrixPostgres(t *testing.T) {
	dsn := os.Getenv("ROSTER_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("未指定 ROSTER_TEST_DATABASE_URL")
	}
	db, err := database.Open(dsn)
	checkT(t, err)
	checkT(t, database.Migrate(db)) // 一次性建表；场景数据在事务里，回滚即净
	pool, err := db.DB()
	checkT(t, err)
	defer pool.Close()

	newArena := func(t *testing.T, mode string, maxTeams int, reviewRequired bool) *quotaArena {
		t.Helper()
		tx := db.Begin()
		checkT(t, tx.Error)
		adminID := uuid.NewString()
		checkT(t, tx.Create(&model.User{
			ID: adminID, Username: "admin-" + adminID[:8], Email: adminID + "@example.invalid",
			PasswordHash: "disabled", Role: model.RoleAdmin,
		}).Error)
		event := model.Tournament{
			ID: uuid.NewString(), Slug: uuid.NewString(), Title: "配额台-" + uuid.NewString()[:6],
			StartsAt: time.Now().Add(24 * time.Hour), CreatedBy: adminID,
			Kind: model.KindOfficial, Mode: model.ModeBattleRoyale, Format: model.FormatPoints,
			Status: model.TStatusRegistering, MaxTeams: maxTeams, EntryMode: EntryTeams,
			ReviewRequired: reviewRequired, PublicTeamSlots: 0, RegistrationMode: mode,
		}
		checkT(t, tx.Create(&event).Error)
		t.Cleanup(func() { checkT(t, tx.Rollback().Error) })
		return &quotaArena{
			svc: &Service{DB: tx, Alloc: lobby.NewMemory()},
			tx:  tx, admin: &model.User{ID: adminID, Role: model.RoleAdmin}, tid: event.ID,
		}
	}

	// ── 场景 1：deadline + 2 席 + 5 支队 —— 自动判位、名单页默认勾选、自动递补 ──
	t.Run("deadline 自动判位与自动递补", func(t *testing.T) {
		a := newArena(t, RegModeDeadline, 2, false)
		for i := 0; i < 5; i++ {
			if _, err := a.register(t, string(rune('A'+i))); err != nil {
				t.Fatalf("第 %d 支队报名被拒（名额只有 2）：%v", i+1, err)
			}
		}
		// 前 2 支自动正选、后 3 支自动替补，替补位次 1/2/3 按提交顺序。
		if got := a.countStatus(t, string(model.RegConfirmed)); got != 2 {
			t.Fatalf("正选应 2，实得 %d", got)
		}
		if got := a.countStatus(t, string(model.RegWaitlist)); got != 3 {
			t.Fatalf("替补应 3，实得 %d", got)
		}
		for i, want := range []string{"confirmed", "confirmed", "waitlist", "waitlist", "waitlist"} {
			if got := a.regStatus(t, i); got != want {
				t.Fatalf("第 %d 支应为 %s，实得 %s", i+1, want, got)
			}
		}
		for i, want := range []int{0, 0, 1, 2, 3} {
			if got := a.posOf(t, i); got != want {
				t.Fatalf("第 %d 支替补位次应为 %d，实得 %d", i+1, want, got)
			}
		}
		if a.status(t) != model.TStatusRegistering {
			t.Fatalf("deadline 模式不该因报满截止，状态实为 %s", a.status(t))
		}
		t.Logf("[1] 5 支队挤 2 席 → 正选 2 · 替补 3（位次 1/2/3），状态仍 %s —— 报名即判位，赛管不用勾", a.status(t))

		// 名单页无草稿时默认勾选 = confirmed 那批 = 提交顺序前 2 支。
		v := a.roster(t)
		if v.Capacity != 2 {
			t.Fatalf("名单页 Capacity 应为 2，实得 %d", v.Capacity)
		}
		if len(v.SelectedIDs) != 2 {
			t.Fatalf("默认勾选应 2 支，实得 %d", len(v.SelectedIDs))
		}
		if v.SelectedIDs[0] != a.regs[0] || v.SelectedIDs[1] != a.regs[1] {
			t.Fatalf("默认勾选不是提交顺序前 2 支：%v", v.SelectedIDs)
		}
		t.Logf("[2] 名单页默认勾选 = 提交顺序前 2 支，赛管可直接点公布")

		// 勾超过 Capacity 仍然硬拦（赛管想改勾也行，改不超就行）。
		if _, err := a.saveDraft(t, v.Version, v.EligibleIDs[:3]); err == nil {
			t.Fatal("勾 3 支挤 2 席竟然保存成功，名额闸失效")
		} else {
			t.Logf("[3] 手勾 3 支挤 2 席 → %v —— 名额闸在保存草稿这一刻", err)
		}

		// 无草稿时 Saved=false 不能直接公布，先按默认勾选存一次。
		saved, err := a.saveDraft(t, v.Version, v.SelectedIDs)
		checkT(t, err)
		checkT(t, a.publishDraft(t, saved.Version))
		if got := a.countStatus(t, string(model.RegConfirmed)); got != 2 {
			t.Fatalf("公布后正选应 2，实得 %d", got)
		}
		if got := a.countStatus(t, string(model.RegWaitlist)); got != 3 {
			t.Fatalf("公布后替补应 3，实得 %d", got)
		}
		t.Logf("[4] 公布：正选 2 · 替补 3 —— 默认勾选直接公布，分布不变")

		// 公布之后还能继续报：名单已公布，判位交给后台那排手动动作，新报名留池子。
		if _, err := a.register(t, "late"); err != nil {
			t.Fatalf("公布后第 6 支队报名被拒：%v", err)
		}
		if a.status(t) != model.TStatusRegistering {
			t.Fatalf("公布后 deadline 模式仍不该截止，状态实为 %s", a.status(t))
		}
		if got := a.regStatus(t, 5); got != string(model.RegPending) {
			t.Fatalf("公布后进报名池（后台手动处理），第 6 支应 pending，实得 %s", got)
		}
		t.Logf("[5] 公布后再报一支 → 进报名池（名单已公布，判位交给后台动作），状态仍 %s", a.status(t))

		// 递补：1 号正选退赛，替补第 1 顺位自动顶上。
		checkT(t, a.action(t, 0, "withdraw"))
		if got := a.regStatus(t, 0); got != string(model.RegWithdrawn) {
			t.Fatalf("1 号正选应已退赛，实得 %s", got)
		}
		if got := a.regStatus(t, 2); got != string(model.RegConfirmed) {
			t.Fatalf("替补第 1 顺位应自动顶上，实得 %s", got)
		}
		if got := a.countStatus(t, string(model.RegConfirmed)); got != 2 {
			t.Fatalf("递补后正选仍应 2，实得 %d", got)
		}
		t.Logf("[6] 1 号正选退赛 → 替补第 1 顺位自动顶上，正选仍 %d 支（腾位不重开报名）",
			a.countStatus(t, string(model.RegConfirmed)))
	})

	// ── 场景 2：fill + 2 席 —— 报满即停真的生效 + 手动重开 ────────────────
	t.Run("fill 模式报满即停与手动重开", func(t *testing.T) {
		a := newArena(t, RegModeFill, 2, false)
		if _, err := a.register(t, "first"); err != nil {
			t.Fatalf("第 1 支队报名被拒：%v", err)
		}
		if got := a.regStatus(t, 0); got != string(model.RegConfirmed) {
			t.Fatalf("第 1 支应自动正选，实得 %s", got)
		}
		if a.status(t) != model.TStatusRegistering {
			t.Fatalf("1 个正选没满 2 席，状态应为 registering，实为 %s", a.status(t))
		}
		t.Logf("[7] 第 1 支报进来 → 自动正选，状态仍 %s", a.status(t))

		if _, err := a.register(t, "second"); err != nil {
			t.Fatalf("第 2 支队报名被拒：%v", err)
		}
		if a.status(t) != model.TStatusCheckin {
			t.Fatalf("正选满 2 席应触发报满截止，状态实为 %s", a.status(t))
		}
		t.Logf("[8] 第 2 支报进来 → 正选满 2，报满即停生效，状态 %s", a.status(t))

		if _, err := a.register(t, "third"); err == nil {
			t.Fatal("报满之后还能报进来，状态闸失效")
		} else {
			t.Logf("[9] 第 3 支被拦：%v", err)
		}

		// ── 宝宝踩的那一步：后台手动把状态改回「报名中」 ────────────────
		a.reopen(t)
		if _, err := a.register(t, "reopened"); err != nil {
			t.Fatalf("重开后报名被拒——重开无效：%v", err)
		}
		if got := a.regStatus(t, 2); got != string(model.RegWaitlist) {
			t.Fatalf("重开后挤进来的队应落替补，实得 %s", got)
		}
		if a.status(t) != model.TStatusCheckin {
			t.Fatalf("重开后应被满员闸立刻关回 checkin，状态实为 %s", a.status(t))
		}
		t.Logf("[10] 重开后吞掉一支 → 落替补第 1 顺位，状态立刻关回 %s", a.status(t))

		if _, err := a.register(t, "second-after-reopen"); err == nil {
			t.Fatal("关回之后还能报进来，预期状态闸拦死")
		} else {
			t.Logf("[11] 第二支被拦：%v —— fill 的重开只能撑一次报名动作", err)
		}

		// 单向门的另一半：退赛腾出空位也不回开。
		checkT(t, a.action(t, 0, "withdraw"))
		teamConfirmed, _, breakdownErr := confirmedEntryBreakdown(a.svc, a.tid)
		checkT(t, breakdownErr)
		t.Logf("[12] 移出一支正选：confirmed 队 %d · 状态仍 %s —— 腾位递补但不重开",
			teamConfirmed, a.status(t))
		if a.status(t) != model.TStatusCheckin {
			t.Fatalf("腾出空位不该自动回开，状态实为 %s", a.status(t))
		}
		if got := a.regStatus(t, 2); got != string(model.RegConfirmed) {
			t.Fatalf("替补第 1 顺位应顶上，实得 %s", got)
		}
	})

	// ── 场景 3：开了审核闸 —— 材料通过才占位，「前 20 队」按合格报名算 ─────
	t.Run("审核闸开启时材料通过才判位", func(t *testing.T) {
		a := newArena(t, RegModeDeadline, 2, true)
		for i := 0; i < 3; i++ {
			if _, err := a.register(t, string(rune('A'+i))); err != nil {
				t.Fatalf("第 %d 支队报名被拒：%v", i+1, err)
			}
		}
		for i := range []int{0, 1, 2} {
			if got := a.regStatus(t, i); got != string(model.RegPending) {
				t.Fatalf("材料没过应留池子，第 %d 支实得 %s", i+1, got)
			}
		}
		if got := a.countStatus(t, string(model.RegConfirmed)); got != 0 {
			t.Fatalf("审核前不该有正选，实得 %d", got)
		}
		t.Logf("[13] 审核闸开启：3 支全留池子（正选 0），材料没过不占位")

		checkT(t, a.action(t, 0, "review-approve"))
		checkT(t, a.action(t, 1, "review-approve"))
		if got := a.countStatus(t, string(model.RegConfirmed)); got != 2 {
			t.Fatalf("审核通过 2 支后正选应 2，实得 %d", got)
		}
		if got := a.regStatus(t, 2); got != string(model.RegPending) {
			t.Fatalf("第 3 支材料没过应仍留池子，实得 %s", got)
		}
		t.Logf("[14] 审核通过前 2 支 → 正选 2；第 3 支还在池子等审")

		// 第 3 支补审通过：2 席已满，落替补。
		checkT(t, a.action(t, 2, "review-approve"))
		if got := a.regStatus(t, 2); got != string(model.RegWaitlist) {
			t.Fatalf("第 3 支补审通过应落替补，实得 %s", got)
		}
		if got := a.posOf(t, 2); got != 1 {
			t.Fatalf("第 3 支应为替补第 1 顺位，实得 %d", got)
		}
		t.Logf("[15] 第 3 支补审通过 → 替补第 1 顺位（正选 2 席已满）")

		// 存量赛事：判位上线之前进来的报名全躺在池子里，赛管打开参赛名单页
		// 就该看见前 Capacity 支按提交顺序预勾好，点保存 + 公布即落位。
		checkT(t, a.tx.Model(&model.Registration{}).Where("tournament_id = ?", a.tid).
			Update("status", model.RegPending).Error)
		legacy := a.roster(t)
		if len(legacy.SelectedIDs) != 2 || legacy.SelectedIDs[0] != a.regs[0] || legacy.SelectedIDs[1] != a.regs[1] {
			t.Fatalf("存量报名应预勾提交顺序前 2 支，实得 %v", legacy.SelectedIDs)
		}
		t.Logf("[16] 存量 3 条报名打回池子（模拟判位上线前的老数据）→ 名单页预勾前 2 支，赛管点两下即落位")
	})

	// ── 场景 5：社区赛那一半 —— 审核通过直接向分配器要位，不走名单闸 ───────
	// api-e2e 9.6 的 CSV 夹具赛就是 kind=community，波 P115.1 把 reserve 条件换成
	// seatFormEligible 之后它被整个排除（usesTeamRoster 为 false），于是 0 支正选、
	// 导入成绩报「还没有已确认的队伍」。两半都要在：官方战队赛看形态，其余沿用老规则。
	t.Run("社区赛审核通过即占位", func(t *testing.T) {
		a := newArena(t, RegModeDeadline, 2, true)
		checkT(t, a.tx.Model(&model.Tournament{}).Where("id = ?", a.tid).
			Update("kind", model.KindCommunity).Error)
		for i := 0; i < 3; i++ {
			if _, err := a.register(t, string(rune('A'+i))); err != nil {
				t.Fatalf("第 %d 支社区赛报名被拒：%v", i+1, err)
			}
		}
		if got := a.countStatus(t, string(model.RegPending)); got != 3 {
			t.Fatalf("审核前应 3 条 pending，实得 %d", got)
		}
		checkT(t, a.action(t, 0, "review-approve"))
		checkT(t, a.action(t, 1, "review-approve"))
		if got := a.countStatus(t, string(model.RegConfirmed)); got != 2 {
			t.Fatalf("社区赛审核通过 2 支应占 2 席，实得 %d", got)
		}
		t.Logf("[17] 社区赛（usesTeamRoster=false）审核通过 2 支 → 正选 2，走分配器不走名单闸")

		checkT(t, a.action(t, 2, "review-approve"))
		if got := a.regStatus(t, 2); got != string(model.RegWaitlist) {
			t.Fatalf("第 3 支应落替补，实得 %s", got)
		}
		if got := a.posOf(t, 2); got != 1 {
			t.Fatalf("第 3 支应为替补第 1 顺位，实得 %d", got)
		}
		t.Logf("[18] 第 3 支 → 替补第 1 顺位（2 席已满）")
	})

	// ── 场景 7：移除腾位后从池子补满 ───────────────────────────────────────
	// 宝宝的场景：20 队 + 替补，手动审核踢掉几支，再从池子补到 20。
	// 移除只走 Alloc.Remove（返回候补队列那一位递补），候补队列空着的时候
	// 位置就空在那儿。补上来的必须是「材料已过审、只是没占到位」的队——
	// 材料还挂着的（reviewStatus=pending）不该自动进正选，那是审核闸的活。
	t.Run("移除腾位后从池子补满", func(t *testing.T) {
		a := newArena(t, RegModeDeadline, 2, true)
		for i := 0; i < 3; i++ {
			if _, err := a.register(t, string(rune('A'+i))); err != nil {
				t.Fatalf("第 %d 支报名被拒：%v", i+1, err)
			}
		}
		// 审核闸开着，3 支全在池子里。
		checkT(t, a.action(t, 0, "review-approve"))
		checkT(t, a.action(t, 1, "review-approve"))
		if got := a.countStatus(t, string(model.RegConfirmed)); got != 2 {
			t.Fatalf("2 席应占满，实得 %d", got)
		}
		// 第 3 支只把材料审过、不占位（席已满，走 Reserve 会落替补；
		// 生产上那种「过审但还在池子里」的队就是这个状态——
		// Evo 赛点制常规赛 #1 的 FirecomeNight：status pending / review approved）。
		checkT(t, a.tx.Model(&model.Registration{}).Where("id = ?", a.regs[2]).
			Update("review_status", model.RegReviewApproved).Error)
		if got := a.regStatus(t, 2); got != string(model.RegPending) {
			t.Fatalf("第 3 支过审但没占位应留在池子，实得 %s", got)
		}
		t.Logf("[20] 2 席占满 + 第 3 支材料过审但没占位（留在池子里）")

		// 取消资格踢掉正选第 1 支：Alloc.Remove 递补，可候补队列是空的（没人可补），
		// 紧接着 fillRegistrationPool 从池子补第 3 支——两步在同一个动作里跑完。
		checkT(t, a.disqualify(t, 0))
		if got := a.regStatus(t, 2); got != string(model.RegConfirmed) {
			t.Fatalf("空出 1 席应从池子补第 3 支进正选，实得 %s", got)
		}
		if got := a.countStatus(t, string(model.RegConfirmed)); got != 2 {
			t.Fatalf("补位后应回到满席 2，实得 %d", got)
		}
		t.Logf("[21] 取消资格 → Alloc.Remove 无候补可补 → fillRegistrationPool 补第 3 支 → 回到 2 席满")

		// 连踢第二支：这次候补队列是空的，全靠 fillRegistrationPool。
		// 池子里已经没有别的队了（3 支全判完位），所以补不上来、停在 1 席。
		checkT(t, a.disqualify(t, 1))
		if got := a.countStatus(t, string(model.RegConfirmed)); got != 1 {
			t.Fatalf("池子空了应停在 1 席，实得 %d", got)
		}
		t.Logf("[22] 连踢第二支 → 候补空 + 池子空，停在 1 席（不超卖、不回填假位）")
	})

	// ── 场景 8：名单已公布也要填池 ──────────────────────────────────────────
	// 公布名单该约束的是「新报名自动抢位」（seatFormEligible 那半），不该约束
	// 「腾位之后补谁」——那支队的材料早就过审了，不是新来的。Alloc.Remove 那条
	// 递补本来就不看 RosterPublishedAt，填池作为它的延续也不该看。
	t.Run("名单已公布仍从池子补满", func(t *testing.T) {
		a := newArena(t, RegModeDeadline, 2, true)
		for i := 0; i < 3; i++ {
			if _, err := a.register(t, string(rune('A'+i))); err != nil {
				t.Fatalf("第 %d 支报名被拒：%v", i+1, err)
			}
		}
		checkT(t, a.action(t, 0, "review-approve"))
		checkT(t, a.action(t, 1, "review-approve"))
		checkT(t, a.tx.Model(&model.Registration{}).Where("id = ?", a.regs[2]).
			Update("review_status", model.RegReviewApproved).Error)
		// 公布名单：之后新报名不再自动抢位，但填池照做。
		checkT(t, a.tx.Model(&model.Tournament{}).Where("id = ?", a.tid).
			Update("roster_published_at", time.Now().UTC()).Error)
		t.Logf("[24] 名单公布（roster_published_at 已设）+ 第 3 支材料过审但没占位")

		checkT(t, a.disqualify(t, 0))
		if got := a.regStatus(t, 2); got != string(model.RegConfirmed) {
			t.Fatalf("公布后移除仍应从池子补第 3 支，实得 %s", got)
		}
		if got := a.countStatus(t, string(model.RegConfirmed)); got != 2 {
			t.Fatalf("补位后应满席 2，实得 %d", got)
		}
		t.Logf("[25] 公布后取消资格 → 照样从池子补第 3 支 → 回到 2 席满")
	})

	// ── 场景 9：时间闸（两种模式共用的那道） ──────────────────────────────
	t.Run("时间闸先于满员闸", func(t *testing.T) {
		a := newArena(t, RegModeDeadline, 2, false)
		checkT(t, a.tx.Model(&model.Tournament{}).Where("id = ?", a.tid).
			Update("starts_at", time.Now().Add(1*time.Hour)).Error)
		if _, err := a.register(t, "late-window"); err == nil {
			t.Fatal("开赛 3 小时内报名应被时间闸拦死")
		} else {
			var ev model.Tournament
			checkT(t, a.tx.First(&ev, "id = ?", a.tid).Error)
			t.Logf("[26] %s 开赛 → %s 截止，与名额无关；拒绝原因：%v",
				ev.StartsAt.Format("15:04"), effectiveRegistrationClose(&ev).Format("15:04"), err)
		}
	})
}
