package service

import (
	"os"
	"testing"
	"time"

	"github.com/YtMour/ApexNexus/backend/internal/database"
	"github.com/YtMour/ApexNexus/backend/internal/events"
	"github.com/YtMour/ApexNexus/backend/internal/lobby"
	"github.com/YtMour/ApexNexus/backend/internal/model"
	"github.com/google/uuid"
)

func TestMetalExemptionPostgres(t *testing.T) { testMedalExemption(t, false) }
func TestGreenExemptionPostgres(t *testing.T) { testMedalExemption(t, true) }

// 两类免审共用同一条报名流程，分别覆盖报名、换人、撤销、公布与人工复核。
func testMedalExemption(t *testing.T, green bool) {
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
	// 队长不出场，第三人是本队的雇佣兵，老队员和未报名替补不参与判断。
	a, b, c, d := user(model.RolePlayer), user(model.RolePlayer), user(model.RolePlayer), user(model.RolePlayer)
	for _, u := range []*model.User{captain, a, b, d, user(model.RolePlayer)} {
		check(tx.Create(&model.TeamMember{ID: uuid.NewString(), TeamID: team.ID, UserID: u.ID}).Error)
	}
	check(tx.Create(&model.MercenaryContract{ID: uuid.NewString(), TeamID: team.ID, UserID: c.ID, InvitedBy: captain.ID, Status: MercenaryContractActive}).Error)
	event := func(enabled bool) string {
		e := model.Tournament{ID: uuid.NewString(), Slug: uuid.NewString(), Title: "免审流程测试", StartsAt: time.Now().Add(24 * time.Hour), CreatedBy: admin.ID, Kind: model.KindOfficial, Mode: model.ModeBattleRoyale, Format: model.FormatPoints, Status: model.TStatusRegistering, MaxTeams: 20, EntryMode: EntryTeams, ReviewRequired: true, MercenaryEnabled: true, MetalExemptionEnabled: enabled && !green, GreenExemptionEnabled: enabled && green}
		check(tx.Create(&e).Error)
		return e.ID
	}
	adjust := func(u *model.User, action string) {
		t.Helper()
		in := MetalMedalAdjustment{Action: action, Note: "内部备注"}
		if green {
			check(svc.AdjustCommunityMedal(admin, greenMedal, u.ID, in))
		} else {
			check(svc.AdjustMetalMedal(admin, u.ID, in))
		}
	}
	register := func(tid string, players ...*model.User) string {
		t.Helper()
		in := RegistrationInput{TeamID: team.ID}
		for _, u := range players {
			in.PlayerIDs = append(in.PlayerIDs, u.ID)
		}
		v, err := svc.RegisterForTournamentWithDetails(captain, tid, in)
		if err != nil {
			t.Fatalf("register(tid=%s 人数=%d) 失败：%v", tid[:8], len(in.PlayerIDs), err)
		}
		// 波 P115.1 自动判位：材料过了审核闸（免审通过 = ReviewStatus 已是 approved）
		// 的报名在落库那一刻按提交顺序占正选。反过来不能推——重交路径的 Select
		// 不含 status，原本占着位的队换了名单重交仍留在原位，所以只钉单向不变式：
		// 过审的队不该躺在池子里（名额 20 席，这个测试从没满过）。
		if v.ReviewStatus == string(model.RegReviewApproved) && v.Status == string(model.RegPending) {
			t.Fatalf("免审通过却仍留在池子（审核态 %s）", v.ReviewStatus)
		}
		return v.ID
	}
	verify := func(id, status string, auto bool) {
		t.Helper()
		var row model.Registration
		check(tx.First(&row, "id = ?", id).Error)
		if row.ReviewStatus != status || row.MetalAutoApproved != (auto && !green) || row.GreenAutoApproved != (auto && green) {
			t.Fatalf("期望 %s auto=%t，实际 %s metal=%t green=%t", status, auto, row.ReviewStatus, row.MetalAutoApproved, row.GreenAutoApproved)
		}
	}
	if green {
		// 预置曾经结算又撤销过的勋章。MVP 和金属杯不影响绿玩免审。
		for _, u := range []*model.User{a, b, c, d} {
			check(tx.Create(&model.CommunityMedal{UserID: u.ID, Kind: greenMedal, Active: false, AwardedAt: time.Now(), ReviewerID: admin.ID}).Error)
		}
		check(svc.AdjustCommunityMedal(admin, mvpMedal, d.ID, MetalMedalAdjustment{Action: "grant"}))
		check(svc.AdjustMetalMedal(admin, d.ID, MetalMedalAdjustment{Action: "grant"}))
	}
	for _, u := range []*model.User{a, b, c} {
		adjust(u, "grant")
	}
	four := event(true)
	mixed := register(four, a, b, c, d)
	verify(mixed, model.RegReviewPending, false)
	rows, err := svc.AdminRegistrations(four)
	check(err)
	if len(rows) != 1 || rows[0].MetalExemptionEnabled == green || rows[0].GreenExemptionEnabled != green || len(rows[0].RosterVerifications) != 4 {
		t.Fatal("免审阵容缺失")
	}
	for _, m := range rows[0].RosterVerifications {
		if m.MetalExempt != (!green && m.UserID != d.ID) || m.GreenExempt != (green && m.UserID != d.ID) {
			t.Fatalf("资格与本次名单不符 %+v", m)
		}
	}
	off := event(false)
	ordinary := register(off, a, b, c)
	verify(ordinary, model.RegReviewPending, false)
	enabled := true
	patch := TournamentPatch{MetalExemptionEnabled: &enabled}
	if green {
		patch = TournamentPatch{GreenExemptionEnabled: &enabled}
		// 加门槛后必须撤回尚未公布的自动结果，再取消门槛也不会自动重新启用。
		open := event(true)
		accepted := register(open, a, b, c)
		verify(accepted, model.RegReviewApproved, true)
		minElo := 1000
		updated, err := svc.UpdateTournament(admin.ID, open, TournamentPatch{MinAverageElo: &minElo})
		check(err)
		if updated.GreenExemptionEnabled {
			t.Fatal("加门槛后仍开启免审")
		}
		verify(accepted, model.RegReviewPending, false)
		if _, err = svc.UpdateTournament(admin.ID, open, patch); err == nil {
			t.Fatal("有门槛的赛事不能开启绿玩免审")
		}
		minElo = 0
		updated, err = svc.UpdateTournament(admin.ID, open, TournamentPatch{MinAverageElo: &minElo})
		check(err)
		if updated.GreenExemptionEnabled {
			t.Fatal("取消门槛后不能自动重开免审")
		}
	}
	_, err = svc.UpdateTournament(admin.ID, off, patch)
	check(err)
	verify(ordinary, model.RegReviewPending, false)
	autoEvent := event(true)
	auto := register(autoEvent, a, b, c)
	verify(auto, model.RegReviewApproved, true)
	v, err := svc.TeamRoster(admin, autoEvent)
	check(err)
	draft, err := svc.SaveTeamRoster(admin, autoEvent, v.Version, []string{auto})
	check(err)
	manual := register(event(true), a, b, c)
	_, err = svc.AdminRegistrationAction(admin, manual, "review-approve", "")
	check(err)
	publishedEvent := event(true)
	published := register(publishedEvent, a, b, c)
	check(tx.Model(&model.Tournament{}).Where("id = ?", publishedEvent).Update("roster_published_at", time.Now()).Error)
	svc.Hub = events.NewHub()
	updates, cancel := svc.Hub.Subscribe(autoEvent)
	defer cancel()
	adjust(c, "revoke")
	select {
	case update := <-updates:
		if update.Type != "registration" || string(update.Data) != "null" {
			t.Fatalf("应仅通知报名刷新，收到 %+v", update)
		}
	default:
		t.Fatal("未通知队长刷新被退回的报名")
	}
	verify(auto, model.RegReviewPending, false)
	verify(manual, model.RegReviewApproved, false)
	verify(published, model.RegReviewApproved, true)
	if svc.PublishTeamRoster(admin, autoEvent, draft.Version, nil) == nil {
		t.Fatal("取消免审后旧草稿不能公布")
	}
	adjust(c, "grant")
	adjust(d, "grant")
	verify(mixed, model.RegReviewPending, false)
	verify(auto, model.RegReviewPending, false)
	register(four, b, a, c, d)
	verify(mixed, model.RegReviewPending, false)
	register(four, b, a, d)
	verify(mixed, model.RegReviewApproved, true)
	register(four, a, b, c, d)
	verify(mixed, model.RegReviewApproved, true)
	_, err = svc.AdminRegistrationAction(admin, mixed, "review-request-info", "需要二次检查")
	check(err)
	register(four, a, b, c)
	verify(mixed, model.RegReviewPending, false)
	register(four, a, b, d)
	verify(mixed, model.RegReviewPending, false)
	check(svc.WithdrawFromTournament(captain, four))
	register(four, a, b, c, d)
	verify(mixed, model.RegReviewPending, false)
	_, err = svc.AdminRegistrationAction(admin, mixed, "review-approve", "")
	check(err)
	verify(mixed, model.RegReviewApproved, false)
}

func TestMetalExemptionLimits(t *testing.T) {
	if metalEventAllowed(model.KindCommunity, EntryTeams, true) || metalEventAllowed(model.KindOfficial, EntryTeams, false) || metalEventAllowed(model.KindOfficial, EntrySolo, true) || metalEventAllowed(model.KindOfficial, EntryMixed, true) {
		t.Fatal("不适用的比赛不能启用金属杯免审")
	}
	for _, ids := range [][]string{{"a", "b", ""}, {"a", "b", "a"}, {"a", "b"}, {"a", "b", "c", "d", "e"}} {
		var roster []model.RosterEntry
		for _, id := range ids {
			roster = append(roster, model.RosterEntry{UserID: id})
		}
		if metalRosterIDs(roster) != nil {
			t.Fatalf("不应以不完整或重复的阵容免审 %v", ids)
		}
	}
}

func TestGreenExemptionLimits(t *testing.T) {
	tour := model.Tournament{Kind: model.KindOfficial, EntryMode: EntryTeams, ReviewRequired: true, GreenExemptionEnabled: true}
	if !greenReviewEnabled(&tour) {
		t.Fatal("符合条件的常规赛应允许开启免审")
	}
	for _, changes := range []map[string]any{
		{"kind": model.KindCommunity}, {"review_required": false},
		{"entry_mode": EntryMixed}, {"entry_mode": EntrySolo}, {"min_average_elo": 1}, {"metal_exemption_enabled": true},
	} {
		on := true
		if updateMedalEvent(&tour, TournamentPatch{GreenExemptionEnabled: &on}, changes) == nil {
			t.Fatalf("不得显式启用绿玩免审 %v", changes)
		}
		if err := updateMedalEvent(&tour, TournamentPatch{}, changes); err != nil || changes["green_exemption_enabled"] != false {
			t.Fatalf("条件失效时应自动关闭 %v %v", changes, err)
		}
	}
}
