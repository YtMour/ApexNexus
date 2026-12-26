package service

import (
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/YtMour/ApexNexus/backend/internal/database"
	"github.com/YtMour/ApexNexus/backend/internal/lobby"
	"github.com/YtMour/ApexNexus/backend/internal/model"
	"github.com/google/uuid"
)

func TestRegistrationReturnReason(t *testing.T) {
	svc := &Service{}
	for _, action := range []string{"review-request-info", "review-reject", "disqualify"} {
		_, err := svc.adminRegistrationAction(nil, uuid.NewString(), action, "  ")
		assertAppErrorStatus(t, err, http.StatusBadRequest)
		_, _, err = svc.adminRegistrationBulkAction(nil, []string{uuid.NewString()}, action, "\t")
		assertAppErrorStatus(t, err, http.StatusBadRequest)
	}
	if action, err := normalizeRegistrationAction("review-reject"); err != nil || action != ActionReviewRequestInfo {
		t.Fatalf("旧驳回动作应兼容退回修改，得到 %s %v", action, err)
	}
}

// 通过测试库走真实的队长、管理员和批量入口，测试报名、判罚和通知都在事务中回滚。
func TestRegistrationReturnPostgres(t *testing.T) {
	dsn := os.Getenv("ROSTER_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("未指定 ROSTER_TEST_DATABASE_URL")
	}
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	db, err := database.Open(dsn)
	check(err)
	pool, err := db.DB()
	check(err)
	defer pool.Close()
	tx := db.Begin()
	check(tx.Error)
	defer func() { check(tx.Rollback().Error) }()
	svc := &Service{DB: tx, Alloc: lobby.NewMemory()}
	user := func(role model.Role) *model.User {
		id := uuid.NewString()
		u := &model.User{ID: id, Username: "reg-" + id[:10], Email: id + "@example.invalid", PasswordHash: "disabled", Role: role}
		check(tx.Create(u).Error)
		return u
	}
	admin, captain := user(model.RoleAdmin), user(model.RolePlayer)
	team := model.Team{ID: uuid.NewString(), Name: "战队-" + uuid.NewString(), Tag: "TEST", CaptainID: captain.ID, InviteCode: uuid.NewString()[:8], VerifyStatus: model.VerifyApproved}
	check(tx.Create(&team).Error)
	for _, u := range []*model.User{captain, user(model.RolePlayer), user(model.RolePlayer)} {
		check(tx.Create(&model.TeamMember{ID: uuid.NewString(), TeamID: team.ID, UserID: u.ID}).Error)
	}
	event := model.Tournament{ID: uuid.NewString(), Slug: uuid.NewString(), Title: "退回与重报", StartsAt: time.Now().Add(24 * time.Hour), CreatedBy: admin.ID, Kind: model.KindOfficial, Mode: model.ModeBattleRoyale, Format: model.FormatPoints, Status: model.TStatusRegistering, MaxTeams: 20, EntryMode: EntryTeams, ReviewRequired: true}
	check(tx.Create(&event).Error)
	register := func() (*RegistrationView, error) { return svc.RegisterForTournament(captain, event.ID, team.ID) }
	first, err := register()
	check(err)
	act := func(action, note string) (*AdminRegistrationView, error) {
		return svc.AdminRegistrationAction(admin, first.ID, action, note)
	}
	ret, err := act("review-reject", "请核实阵容")
	check(err)
	if ret.ReviewStatus != model.RegReviewInfoRequests || ret.ReviewNote != "请核实阵容" {
		t.Fatalf("退回状态异常 %+v", ret)
	}
	var notification model.Notification
	check(tx.Where("user_id = ? AND type = ?", captain.ID, notifyRegistrationReviewInfo).First(&notification).Error)
	if !strings.Contains(notification.Body, "请核实阵容") {
		t.Fatalf("退回缺少原因 %s", notification.Body)
	}
	again, err := register()
	check(err)
	if again.ReviewStatus != model.RegReviewPending || again.ReviewNote != "" || again.ReviewedAt != nil {
		t.Fatalf("重交审核信息未清理 %+v", again)
	}
	check(tx.Model(&model.Registration{}).Where("id = ?", first.ID).Update("review_status", model.RegReviewRejected).Error)
	_, err = act("disqualify", "取消资格测试")
	check(err)
	_, err = register()
	assertAppErrorStatus(t, err, http.StatusConflict)
	assertAppErrorStatus(t, svc.WithdrawFromTournament(captain, event.ID), http.StatusConflict)
	assertAppErrorStatus(t, svc.adminDeleteRegistrationCore(admin, first.ID), http.StatusConflict)
	_, err = act("withdraw", "")
	assertAppErrorStatus(t, err, http.StatusConflict)
	_, err = svc.AdminRegisterTeam(admin, event.ID, team.ID, "main")
	assertAppErrorStatus(t, err, http.StatusConflict)
	_, err = svc.adminRegistrationAction(captain, first.ID, "restore", "")
	assertAppErrorStatus(t, err, http.StatusForbidden)
	_, err = act("restore", "")
	check(err)
	for _, required := range []bool{true, false} {
		check(tx.Model(&event).Update("review_required", required).Error)
		_, err = act("review-request-info", "请修改")
		check(err)
		removed, err := act("withdraw", "")
		check(err)
		if removed.ReviewNote != "" {
			t.Fatal("移出报名残留退回说明")
		}
		assertAppErrorStatus(t, svc.WithdrawFromTournament(captain, event.ID), http.StatusConflict)
		assertAppErrorStatus(t, svc.adminDeleteRegistrationCore(admin, first.ID), http.StatusConflict)
		_, err = svc.RegisterForTournamentWithDetails(captain, event.ID, RegistrationInput{TeamID: team.ID, PlayerIDs: []string{captain.ID}})
		assertAppErrorStatus(t, err, http.StatusBadRequest)
		rejoined, err := register()
		check(err)
		want := ""
		if required {
			want = model.RegReviewPending
		}
		// 波 P115.1 自动判位：没开审核闸的官方战队赛报名即占位，重交后直接回正选；
		// 开了审核闸的仍先落池子，材料通过才由 applyRegistrationReview 判位。
		wantStatus := model.RegPending
		if !required {
			wantStatus = model.RegConfirmed
		}
		if rejoined.ID != first.ID || rejoined.ReviewNote != "" || rejoined.ReviewStatus != want || rejoined.Status != string(wantStatus) {
			t.Fatalf("重新报名异常（期望状态 %s）%+v", wantStatus, rejoined)
		}
	}
	var count int64
	check(tx.Model(&model.Penalty{}).Where("team_id = ? AND tournament_id = ? AND type = ?", team.ID, event.ID, model.PenaltyDisqualify).Count(&count).Error)
	if count != 1 {
		t.Fatal("历史取消资格判罚丢失")
	}
	_, err = act("withdraw", "")
	check(err)
	check(tx.Model(&event).Update("status", model.TStatusCheckin).Error)
	_, err = register()
	assertAppErrorStatus(t, err, http.StatusConflict)
}
