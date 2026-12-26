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
// 读代码能读出结论，但「重开之后 20 席还判不判」只有真跑一遍才算验过。
//
// 钉三件事：
//  1. 报名闸只有两道：状态是 registering、时间没到 effectiveRegistrationClose。
//     满员不是闸——波 P23 池化报名，新报名一律 pending、不向分配器要位。
//  2. 队伍名额只在「圈定」动作生效：select / bench / restore / 赛管添加
//     → Alloc.Reserve，满了落候补队列，分配器永不返 error。
//  3. maybeCloseRegistrationFull 只对 fill 生效，且 used 只数 confirmed
//     ——所以 fill 的关闸时机是「赛管圈满 20 个正选」，不是「报满 20 队」；
//     手动重开只吞掉一次报名动作，第二支就被状态闸拦死。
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

// roster 读「参赛名单」页那份视图：Version 是乐观锁，Capacity 就是队伍名额。
func (a *quotaArena) roster(t *testing.T) *TeamRosterView {
	t.Helper()
	v, err := a.svc.TeamRoster(a.admin, a.tid)
	checkT(t, err)
	return v
}

// saveDraft 赛管勾正选后点「保存草稿」——队伍名额在这一步硬拦。
func (a *quotaArena) saveDraft(t *testing.T, version string, ids []string) (*TeamRosterView, error) {
	t.Helper()
	return a.svc.SaveTeamRoster(a.admin, a.tid, version, ids)
}

// publishDraft 点「公布名单」：勾中的转 confirmed，其余合格报名转 waitlist。
func (a *quotaArena) publishDraft(t *testing.T, version string) error {
	t.Helper()
	return a.svc.PublishTeamRoster(a.admin, a.tid, version, nil)
}

func (a *quotaArena) slot(t *testing.T, i int) string {
	t.Helper()
	var slot string
	checkT(t, a.tx.Model(&model.Registration{}).Where("id = ?", a.regs[i]).
		Select("slot").Scan(&slot).Error)
	return slot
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

func TestQuotaReopenMatrixPostgres(t *testing.T) {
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

	newArena := func(t *testing.T, mode string, maxTeams int) *quotaArena {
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
			ReviewRequired: false, PublicTeamSlots: 0, RegistrationMode: mode,
		}
		checkT(t, tx.Create(&event).Error)
		t.Cleanup(func() { checkT(t, tx.Rollback().Error) })
		return &quotaArena{
			svc: &Service{DB: tx, Alloc: lobby.NewMemory()},
			tx:  tx, admin: &model.User{ID: adminID, Role: model.RoleAdmin}, tid: event.ID,
		}
	}

	// ── 场景 1：deadline 模式 + 2 席 + 6 支队 ─────────────────────────────
	t.Run("deadline 模式报满不关闸", func(t *testing.T) {
		a := newArena(t, RegModeDeadline, 2)
		for i := 0; i < 5; i++ {
			id, err := a.register(t, string(rune('A'+i)))
			if err != nil {
				t.Fatalf("第 %d 支队报名被拒（名额只有 2）：%v", i+1, err)
			}
			if id == "" {
				t.Fatalf("第 %d 支队没拿到报名 id", i+1)
			}
		}
		for i := range a.regs {
			var status string
			checkT(t, a.tx.Model(&model.Registration{}).Where("id = ?", a.regs[i]).
				Select("status").Scan(&status).Error)
			if status != string(model.RegPending) {
				t.Fatalf("第 %d 条应进池子 pending，实得 %s", i+1, status)
			}
		}
		if got := a.countStatus(t, string(model.RegPending)); got != 5 {
			t.Fatalf("池子里应 5 条，实得 %d", got)
		}
		if a.status(t) != model.TStatusRegistering {
			t.Fatalf("deadline 模式不该因报满截止，状态实为 %s", a.status(t))
		}
		t.Logf("[1] 5 支队挤 2 席：全部进池子，状态仍 %s —— 满员不是报名闸", a.status(t))

		// 参赛名单页：Capacity 就是队伍名额，勾超了在保存那一刻硬拦。
		v := a.roster(t)
		if v.Capacity != 2 {
			t.Fatalf("名单页 Capacity 应为 2，实得 %d", v.Capacity)
		}
		if len(v.EligibleIDs) != 5 {
			t.Fatalf("合格报名应 5 条，实得 %d", len(v.EligibleIDs))
		}
		if _, err := a.saveDraft(t, v.Version, v.EligibleIDs[:3]); err == nil {
			t.Fatal("勾 3 支挤 2 席竟然保存成功，名额闸失效")
		} else {
			t.Logf("[2] 勾 3 支挤 2 席 → %v —— 队伍名额在保存草稿这一刻拦", err)
		}
		saved, err := a.saveDraft(t, v.Version, v.EligibleIDs[:2])
		checkT(t, err)
		if len(saved.SelectedIDs) != 2 {
			t.Fatalf("草稿应存下 2 支，实得 %d", len(saved.SelectedIDs))
		}
		t.Logf("[3] 勾 2 支保存 → 草稿 %d 支，状态仍 %s", len(saved.SelectedIDs), a.status(t))

		checkT(t, a.publishDraft(t, saved.Version))
		if got := a.countStatus(t, string(model.RegConfirmed)); got != 2 {
			t.Fatalf("公布后正选应 2，实得 %d", got)
		}
		if got := a.countStatus(t, string(model.RegWaitlist)); got != 3 {
			t.Fatalf("没勾中的 3 支应自动落候补，实得 %d", got)
		}
		t.Logf("[4] 公布：正选 2 · 候补 3 —— 没勾的合格报名自动进候补队列")

		// 公布之后还能继续报——deadline 不看 confirmed 数。
		if _, err := a.register(t, "late"); err != nil {
			t.Fatalf("公布后第 6 支队报名被拒：%v", err)
		}
		if a.status(t) != model.TStatusRegistering {
			t.Fatalf("公布后 deadline 模式仍不该截止，状态实为 %s", a.status(t))
		}
		t.Logf("[5] 公布后再报一支：收进来，状态仍 %s（池子 %d / 正选 %d / 候补 %d）",
			a.status(t), a.countStatus(t, string(model.RegPending)),
			a.countStatus(t, string(model.RegConfirmed)),
			a.countStatus(t, string(model.RegWaitlist)))
	})

	// ── 场景 2：fill 模式，关闸时机到底在哪 + 手动重开 ───────────────────
	t.Run("fill 模式关闸时机与手动重开", func(t *testing.T) {
		a := newArena(t, RegModeFill, 2)
		for i := 0; i < 5; i++ {
			if _, err := a.register(t, string(rune('A'+i))); err != nil {
				t.Fatalf("fill 模式第 %d 支队报名被拒：%v", i+1, err)
			}
		}
		if a.status(t) != model.TStatusRegistering {
			t.Fatalf("fill 模式在没人圈定时不该截止，状态实为 %s", a.status(t))
		}
		t.Logf("[6] fill + 2 席 + 5 支队全进池子，状态仍 %s —— 满员闸只数 confirmed", a.status(t))

		// 公布名单：勾 2 支，其余 3 支落候补。
		v := a.roster(t)
		saved, err := a.saveDraft(t, v.Version, v.EligibleIDs[:2])
		checkT(t, err)
		checkT(t, a.publishDraft(t, saved.Version))
		if got := a.countStatus(t, string(model.RegConfirmed)); got != 2 {
			t.Fatalf("公布后正选应 2，实得 %d", got)
		}
		if got := a.countStatus(t, string(model.RegWaitlist)); got != 3 {
			t.Fatalf("没勾中的 3 支应落候补，实得 %d", got)
		}
		t.Logf("[7] 公布：正选 2 · 候补 3，状态 %s —— 公布本身不触发满员闸", a.status(t))

		if _, err := a.register(t, "after-publish"); err != nil {
			t.Fatalf("公布后报名被拒：%v", err)
		}
		if a.status(t) != model.TStatusCheckin {
			t.Fatalf("公布后再报一支应触发报满截止，状态实为 %s", a.status(t))
		}
		t.Logf("[8] 公布后再报一支：收进来，这一次报名顺手把状态关成 %s —— 单向门落在这", a.status(t))

		if _, err := a.register(t, "after-close"); err == nil {
			t.Fatal("已截止后还能报进来，状态闸失效")
		} else {
			t.Logf("[9] 截止后报名被拦：%v", err)
		}

		// ── 宝宝踩的那一步：后台手动把状态改回「报名中」 ────────────────
		a.reopen(t)
		if a.status(t) != model.TStatusRegistering {
			t.Fatalf("重开失败，状态实为 %s", a.status(t))
		}
		if _, err := a.register(t, "reopened"); err != nil {
			t.Fatalf("重开后第一支队报名被拒——重开无效：%v", err)
		}
		if a.status(t) != model.TStatusCheckin {
			t.Fatalf("重开后应被满员闸立刻关回 checkin，状态实为 %s", a.status(t))
		}
		t.Logf("[10] 重开后吞掉一支队，状态立刻回到 %s", a.status(t))

		if _, err := a.register(t, "second-after-reopen"); err == nil {
			t.Fatal("关回之后还能报进来，预期状态闸拦死")
		} else {
			t.Logf("[11] 第二支被拦：%v —— fill 的重开只能撑一次报名动作", err)
		}

		// 单向门的另一半：退赛腾出空位也不回开。
		checkT(t, a.tx.Model(&model.Registration{}).Where("id = ?", a.regs[0]).
			Update("status", model.RegWithdrawn).Error)
		teamConfirmed, soloConfirmed, breakdownErr := confirmedEntryBreakdown(a.svc, a.tid)
		checkT(t, breakdownErr)
		t.Logf("[9] 移出一支正选后：confirmed 队 %d · 单人 %d · 状态仍 %s —— 腾位不重开",
			teamConfirmed, soloConfirmed, a.status(t))
		if a.status(t) != model.TStatusCheckin {
			t.Fatalf("腾出空位不该自动回开，状态实为 %s", a.status(t))
		}
	})

	// ── 场景 3：时间闸（两种模式共用的那道） ──────────────────────────────
	t.Run("时间闸先于满员闸", func(t *testing.T) {
		a := newArena(t, RegModeDeadline, 2)
		checkT(t, a.tx.Model(&model.Tournament{}).Where("id = ?", a.tid).
			Update("starts_at", time.Now().Add(1*time.Hour)).Error)
		if _, err := a.register(t, "late-window"); err == nil {
			t.Fatal("开赛 3 小时内报名应被时间闸拦死")
		} else {
			var ev model.Tournament
			checkT(t, a.tx.First(&ev, "id = ?", a.tid).Error)
			t.Logf("[12] %s 开赛 → %s 截止，与名额无关；拒绝原因：%v",
				ev.StartsAt.Format("15:04"), effectiveRegistrationClose(&ev).Format("15:04"), err)
		}
	})
}
