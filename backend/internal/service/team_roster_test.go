package service

import (
	"errors"
	"os"
	"slices"
	"testing"
	"time"

	"github.com/YtMour/ApexNexus/backend/internal/database"
	"github.com/YtMour/ApexNexus/backend/internal/events"
	"github.com/YtMour/ApexNexus/backend/internal/lobby"
	"github.com/YtMour/ApexNexus/backend/internal/model"
	"github.com/google/uuid"
)

// TestTeamRosterPostgres 只用已迁移的测试库。报名、名单、通知等全部随外层事务回滚。
func TestTeamRosterPostgres(t *testing.T) {
	dsn := os.Getenv("ROSTER_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("未指定 ROSTER_TEST_DATABASE_URL")
	}
	db, err := database.Open(dsn)
	if err != nil {
		t.Fatal(err)
	}
	pool, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	tx := db.Begin()
	if tx.Error != nil {
		t.Fatal(tx.Error)
	}
	defer func() {
		if err := tx.Rollback().Error; err != nil {
			t.Error(err)
		}
	}()
	if err := tx.AutoMigrate(&model.TeamRosterDraft{}); err != nil {
		t.Fatal(err)
	}
	svc := New(tx, lobby.NewMemory(), events.NewHub(), "test")
	create := func(row any) {
		t.Helper()
		if err := tx.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	user := func(role model.Role) *model.User {
		id := uuid.NewString()
		u := &model.User{ID: id, Username: "roster-" + id[:12], Email: id + "@example.invalid", Role: role, PasswordHash: "disabled"}
		create(u)
		return u
	}
	admin := user(model.RoleAdmin)
	now := time.Now().UTC()
	tournament := func() string {
		id := uuid.NewString()
		create(&model.Tournament{
			ID: id, Slug: "roster-" + id, Title: "名单测试", CreatedBy: admin.ID, StartsAt: now.Add(24 * time.Hour),
			Kind: model.KindOfficial, Format: model.FormatPoints, TotalMatches: 6,
			Mode: model.ModeBattleRoyale, Status: model.TStatusRegistering, MaxTeams: 2, EntryMode: EntryTeams, ReviewRequired: true,
		})
		return id
	}
	register := func(tid, review string, minutesAgo int) string {
		teamID := uuid.NewString()
		create(&model.Team{ID: teamID, Name: "测试-" + teamID, Tag: teamID[:8], CaptainID: user(model.RolePlayer).ID, InviteCode: teamID[:8]})
		id := uuid.NewString()
		create(&model.Registration{
			ID: id, TeamID: teamID, TournamentID: tid, Status: model.RegPending, Slot: model.RegSlotMain,
			ReviewStatus: review, CreatedAt: now.Add(-time.Duration(minutesAgo) * time.Minute),
		})
		return id
	}
	tid := tournament()
	// 故意逆序写入两支候补，最早报名但尚待审核的战队不能排进候补。
	later := register(tid, model.RegReviewApproved, 1)
	earlier := register(tid, model.RegReviewApproved, 2)
	chosen := register(tid, model.RegReviewPending, 3)
	pending := register(tid, model.RegReviewPending, 4)
	foreign := register(tournament(), model.RegReviewApproved, 5)

	view := func() *TeamRosterView {
		t.Helper()
		v, err := svc.TeamRoster(admin, tid)
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	rejected := func(step string, err error) {
		t.Helper()
		var app *AppError
		if !errors.As(err, &app) || app.Status < 400 || app.Status >= 500 {
			t.Fatalf("%s 应被拒绝，实际返回 %v", step, err)
		}
	}
	checkSeat := func(id string, status model.RegistrationStatus, pos int) {
		t.Helper()
		var row model.Registration
		if err := tx.First(&row, "id = ?", id).Error; err != nil {
			t.Fatal(err)
		}
		if row.Status != status || row.WaitlistPos != pos {
			t.Fatalf("报名 %s 的状态和候补序号为 %s/%d，应为 %s/%d", id, row.Status, row.WaitlistPos, status, pos)
		}
	}
	checkUnassigned := func() {
		t.Helper()
		// 波 P115.1：官方战队赛审核通过即占位，chosen 第一次过审就自动进了正选；
		// 其余四条（未过审的 pending、另一场赛事的 foreign）仍留在池子里。
		for _, id := range []string{earlier, later, pending, foreign} {
			checkSeat(id, model.RegPending, 0)
		}
		checkSeat(chosen, model.RegConfirmed, 0)
		snapshot, err := svc.Alloc.Snapshot(t.Context(), tid)
		if err != nil || snapshot.ConfirmedCount != 1 || len(snapshot.Waitlist) != 0 {
			t.Fatalf("公布前应只占 1 个正选、不进候补队列 %+v, err=%v", snapshot, err)
		}
	}
	if _, err := svc.AdminRegistrationAction(admin, chosen, string(ActionReviewApprove), "材料齐全"); err != nil {
		t.Fatal(err)
	}
	checkUnassigned()
	checkNotices := func(want int64) {
		t.Helper()
		var count int64
		err := tx.Model(&model.Notification{}).Where("link = ? AND title = ?", "/tournaments/"+tid, "参赛名单已公布").Count(&count).Error
		if err != nil || count != want {
			t.Fatalf("名单通知期望 %d 条，实际 %d，err=%v", want, count, err)
		}
	}
	checkNotices(0)
	initial := view()
	// 波 P115.1：无草稿时默认勾选按提交顺序预勾前 Capacity 支。注意变量名的 minutesAgo
	// 指的是审核队列顺序，created_at 上最早的是 chosen（3 分钟前），later 反而是最晚的。
	if initial.Capacity != 2 || initial.Saved || initial.Published || initial.Version == "" ||
		!slices.Equal(initial.SelectedIDs, []string{chosen, earlier}) {
		t.Fatalf("初始名单异常 %+v", initial)
	}
	if len(initial.EligibleIDs) != 3 || !slices.Contains(initial.EligibleIDs, chosen) || slices.Contains(initial.EligibleIDs, pending) {
		t.Fatalf("审核后可选范围异常 %+v", initial.EligibleIDs)
	}
	rejected("未保存即公布", svc.PublishTeamRoster(admin, tid, initial.Version, nil))
	for step, ids := range map[string][]string{
		"选择待审报名": {chosen, pending},
		"重复选择":   {chosen, chosen},
		"跨场选择":   {chosen, foreign},
		"超额选择":   {chosen, earlier, later},
	} {
		_, err := svc.SaveTeamRoster(admin, tid, initial.Version, ids)
		rejected(step, err)
	}
	empty, err := svc.SaveTeamRoster(admin, tid, initial.Version, nil)
	if err != nil {
		t.Fatal(err)
	}
	rejected("公布空草稿", svc.PublishTeamRoster(admin, tid, empty.Version, nil))
	draft, err := svc.SaveTeamRoster(admin, tid, empty.Version, []string{chosen, later})
	if err != nil {
		t.Fatal(err)
	}
	if !draft.Saved || draft.Published || draft.Version == empty.Version || len(draft.SelectedIDs) != 2 {
		t.Fatalf("保存草稿失败 %+v", draft)
	}
	// 第二位管理者改为只选一支，旧页面既不能覆盖新草稿，也不能将其直接公布。
	if _, err := svc.SaveTeamRoster(admin, tid, draft.Version, []string{chosen}); err != nil {
		t.Fatal(err)
	}
	_, err = svc.SaveTeamRoster(admin, tid, draft.Version, []string{earlier})
	rejected("过期版本保存", err)
	rejected("过期版本公布", svc.PublishTeamRoster(admin, tid, draft.Version, nil))
	current := view()
	if !current.Saved || current.Published || !slices.Equal(current.SelectedIDs, []string{chosen}) {
		t.Fatalf("草稿未保留最新选择 %+v", current)
	}
	checkUnassigned()
	checkNotices(0)
	rejected("错误群号", svc.PublishTeamRoster(admin, tid, current.Version, &RosterGroupChange{Number: "123x"}))
	rejected("其他管理员修改群号", svc.PublishTeamRoster(admin, tid, current.Version, &RosterGroupChange{Previous: "123456", Number: "987654"}))
	checkNotices(0)
	checkUnassigned()
	if err := svc.PublishTeamRoster(admin, tid, current.Version, &RosterGroupChange{Number: " 123456789 "}); err != nil {
		t.Fatal(err)
	}
	published := view()
	if !published.Published {
		t.Fatal("公布后未记录已公布状态")
	}
	rejected("重复公布", svc.PublishTeamRoster(admin, tid, published.Version, nil))
	var groupEvent model.Tournament
	if err := tx.First(&groupEvent, "id = ?", tid).Error; err != nil || groupEvent.CaptainQQGroup != "123456789" {
		t.Fatalf("群号未随名单保存，err=%v", err)
	}
	t.Run("队长群可见范围", func(t *testing.T) {
		testCaptainGroup(t, svc, tid, chosen, earlier)
	})
	checkNotices(3)
	public, err := svc.PublicRegistrations(tid)
	if err != nil || len(public.Items) != 3 {
		t.Fatalf("公开名单只应有正选与候补，实际 %+v, err=%v", public, err)
	}
	checkSeat(chosen, model.RegConfirmed, 0)
	checkSeat(earlier, model.RegWaitlist, 1)
	checkSeat(later, model.RegWaitlist, 2)
	checkSeat(pending, model.RegPending, 0)
	checkSeat(foreign, model.RegPending, 0)
}
