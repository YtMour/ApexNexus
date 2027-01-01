package service

import (
	"errors"
	"os"
	"testing"
	"time"

	"github.com/YtMour/ApexNexus/backend/internal/database"
	"github.com/YtMour/ApexNexus/backend/internal/model"
	"github.com/YtMour/ApexNexus/backend/internal/overstat"
	"github.com/google/uuid"
)

// TestLaurelsPostgres 用已迁移的测试库，所有写入（包括审计记录）始终回滚。
func TestLaurelsPostgres(t *testing.T) {
	dsn := os.Getenv("LAUREL_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("未指定 LAUREL_TEST_DATABASE_URL")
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
	svc := &Service{DB: tx}
	create := func(row any) {
		t.Helper()
		if err := tx.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	user := func(role model.Role) *model.User {
		id := uuid.NewString()
		u := &model.User{ID: id, Username: "laurel-" + id[:12], Email: id + "@example.invalid", Role: role, PasswordHash: "disabled"}
		create(u)
		return u
	}
	admin, star, bench := user(model.RoleAdmin), user(model.RolePlayer), user(model.RolePlayer)
	teamID := uuid.NewString()
	team := model.Team{ID: teamID, Name: "桂冠-" + teamID, Tag: "TEST", CaptainID: star.ID, InviteCode: teamID[:8]}
	create(&team)
	event := model.Tournament{ID: uuid.NewString(), Slug: "laurel-" + teamID, Title: "桂冠测试", CreatedBy: admin.ID, StartsAt: time.Now().UTC().Add(-time.Hour), Format: model.FormatPoints, TotalMatches: 6, Mode: model.ModeBattleRoyale, Status: model.TStatusFinished}
	create(&event)
	create(&model.Registration{ID: uuid.NewString(), TeamID: teamID, TournamentID: event.ID, Status: model.RegConfirmed, Roster: []model.RosterEntry{{UserID: star.ID}, {UserID: bench.ID}}})
	for i := 1; i <= 6; i++ {
		end := event.StartsAt.Add(time.Duration(i) * time.Minute)
		match := model.Match{ID: uuid.NewString(), TournamentID: event.ID, MatchNumber: i, Status: model.MatchCompleted, FinishedAt: &end}
		create(&match)
		create(&model.MatchResult{ID: uuid.NewString(), TeamID: teamID, TournamentID: event.ID, MatchID: match.ID, Placement: 1, Points: 12})
		if i == 1 {
			create(&model.MatchLegendPick{ID: uuid.NewString(), TeamID: teamID, TournamentID: event.ID, MatchID: match.ID, UserID: star.ID, Legend: "wraith"})
		}
	}

	assertAward := func(u *model.User, want bool) {
		t.Helper()
		awards, err := svc.PlayerLaurels(u.ID)
		if err != nil {
			t.Fatal(err)
		}
		got := awards.Items
		if want && len(got) == 1 && got[0].TournamentID == event.ID && got[0].TeamName == team.Name {
			return
		}
		if !want && len(got) == 0 {
			return
		}
		t.Fatalf("%s 应有桂冠=%t，实际 %+v", u.Username, want, got)
	}
	checkAdmin := func(want map[string]string) {
		t.Helper()
		list, err := svc.AdminLaurels(admin)
		if err != nil {
			t.Fatal(err)
		}
		for _, r := range list {
			if r.TournamentID != event.ID {
				continue
			}
			if r.TeamID != teamID || len(r.Players) != len(want) {
				t.Fatalf("后台冠军人数或队伍不符：%+v", r)
			}
			for _, p := range r.Players {
				if want[p.UserID] != p.Decision || p.Automatic != (p.UserID == star.ID) || p.Decision == "grant" && p.MatchNumber != 2 {
					t.Fatalf("后台调整状态错误：%+v", p)
				}
			}
			return
		}
		t.Fatal("未查到本场赛事")
	}
	status := func(err error, code int) {
		t.Helper()
		var app *AppError
		if !errors.As(err, &app) || app.Status != code {
			t.Fatalf("期望状态 %d，实际 %v", code, err)
		}
	}
	adjust := func(u *model.User, action string) {
		t.Helper()
		if err := svc.AdjustLaurel(admin, event.ID, LaurelAdjustment{TeamID: teamID, UserID: u.ID, Action: action, MatchNumber: 2, Note: "裁判核对单局记录"}); err != nil {
			t.Fatal(err)
		}
	}
	assertAward(star, true)
	assertAward(bench, false)
	checkAdmin(map[string]string{star.ID: "auto"})
	// 桂冠只发给官方赛事，社区赛同样打满六局也不算。
	setKind := func(kind model.TournamentKind) {
		t.Helper()
		if err := tx.Model(&event).Update("kind", kind).Error; err != nil {
			t.Fatal(err)
		}
	}
	setKind(model.KindCommunity)
	assertAward(star, false)
	setKind(model.KindOfficial)
	assertAward(star, true)
	_, err = svc.AdminLaurels(bench)
	status(err, 403)
	input := LaurelAdjustment{TeamID: teamID, UserID: bench.ID, Action: "grant", MatchNumber: 2, Note: "核实材料"}
	status(svc.AdjustLaurel(bench, event.ID, input), 403)
	input.MatchNumber = 0
	status(svc.AdjustLaurel(admin, event.ID, input), 400)
	input.MatchNumber = 2
	input.TeamID = uuid.NewString()
	status(svc.AdjustLaurel(admin, event.ID, input), 409)
	adjust(star, "revoke")
	adjust(bench, "grant")
	assertAward(star, false)
	assertAward(bench, true)
	checkAdmin(map[string]string{star.ID: "revoke", bench.ID: "grant"})
	adjust(star, "reset")
	adjust(bench, "reset")
	assertAward(star, true)
	assertAward(bench, false)
	checkAdmin(map[string]string{star.ID: "auto"})
	// 导入赛果优先于旧的手动记录，且不要求实际替补仍在现有阵容中。
	externalID := uuid.NewString()[:24]
	create(&model.OverstatPlayer{OverstatID: externalID, UserID: bench.ID})
	create(&model.OverstatImport{
		ID: uuid.NewString(), TournamentID: event.ID, Final: true, PlayedAt: event.StartsAt,
		Teams: map[string]string{"champion": teamID},
		Data: &overstat.Match{
			Played:  6,
			Teams:   []overstat.Team{{Name: "champion"}},
			Players: []overstat.Player{{ID: externalID, Team: "champion", Games: 1}},
		},
	})
	assertAward(star, false)
	assertAward(bench, true)
	if err := tx.Model(&event).Update("format", model.FormatMatchPoint).Error; err != nil {
		t.Fatal(err)
	}
	assertAward(star, false)
	assertAward(bench, false)
	assertMatchPoint := func(u *model.User, ids ...string) {
		t.Helper()
		awards, err := svc.PlayerLaurels(u.ID)
		if err != nil {
			t.Fatal(err)
		}
		if awards.Items == nil || len(awards.Items) != 0 || awards.MatchPoint == nil || len(awards.MatchPoint) != len(ids) || awards.MatchPointHidden != 0 {
			t.Fatalf("赛点制与桂冠应分开展示，期望赛点冠军 %v，实际 %+v", ids, awards)
		}
		for i, id := range ids {
			if awards.MatchPoint[i].TournamentID != id {
				t.Fatalf("逐日金翼记录或排列顺序错误：%+v", awards.MatchPoint)
			}
		}
	}
	assertMatchPoint(bench, event.ID)
	assertMatchPoint(star)
	if err := tx.Model(&model.OverstatPlayer{}).Where("overstat_id = ?", externalID).Update("user_id", star.ID).Error; err != nil {
		t.Fatal(err)
	}
	assertMatchPoint(bench)
	assertMatchPoint(star, event.ID)

	// 社区赛两局定冠，报名替补没有出场；改回进行中后自动收回这一场。
	cup := model.Tournament{ID: uuid.NewString(), Slug: "sunbird-" + teamID, Title: "赛点测试", CreatedBy: admin.ID,
		StartsAt: event.StartsAt.Add(time.Hour), Kind: model.KindCommunity, Format: model.FormatMatchPoint,
		MatchPointThreshold: 12, TotalMatches: 8, Status: model.TStatusFinished, ChampionTeamID: teamID}
	create(&cup)
	create(&model.Registration{ID: uuid.NewString(), TeamID: teamID, TournamentID: cup.ID, Status: model.RegConfirmed,
		Roster: []model.RosterEntry{{UserID: star.ID}, {UserID: bench.ID}}})
	for n := 1; n <= 2; n++ {
		m := model.Match{ID: uuid.NewString(), TournamentID: cup.ID, MatchNumber: n, Status: model.MatchCompleted}
		create(&m)
		create(&model.MatchResult{ID: uuid.NewString(), TeamID: teamID, TournamentID: cup.ID, MatchID: m.ID, Placement: 1, Points: 12})
		create(&model.MatchLegendPick{ID: uuid.NewString(), TeamID: teamID, TournamentID: cup.ID, MatchID: m.ID, UserID: star.ID, Legend: "wraith"})
	}
	assertMatchPoint(star, cup.ID, event.ID)
	assertMatchPoint(bench)
	input.TeamID = teamID
	status(svc.AdjustLaurel(admin, cup.ID, input), 409)
	if err := tx.Model(&cup).Update("access_password", "test-only").Error; err != nil {
		t.Fatal(err)
	}
	awards, err := svc.PlayerLaurels(star.ID)
	if err != nil {
		t.Fatal(err)
	}
	if awards.MatchPointHidden != 1 || len(awards.MatchPoint) != 1 || awards.MatchPoint[0].TournamentID != event.ID {
		t.Fatalf("公开展柜只能展示密码赛夺冠次数：%+v", awards)
	}
	if err := tx.Model(&cup).Update("status", model.TStatusOngoing).Error; err != nil {
		t.Fatal(err)
	}
	assertMatchPoint(star, event.ID)

	// 波 P146：AdminLaurels 的列表必须含赛点制场——勋章管理面板按 matchPoint 分栏，
	// 旧写法 userID="" 时 OR 挂不上，逐日金翼在管理面板里永远没有手动颁发入口。
	reviews, err := svc.AdminLaurels(admin)
	if err != nil {
		t.Fatal(err)
	}
	var mpRow *LaurelReview
	for i := range reviews {
		if reviews[i].TournamentID == event.ID {
			mpRow = &reviews[i]
		}
	}
	if mpRow == nil {
		t.Fatal("后台桂冠列表漏了赛点制场")
	}
	if !mpRow.MatchPoint {
		t.Fatal("赛点制场应带 matchPoint 标志")
	}
}
