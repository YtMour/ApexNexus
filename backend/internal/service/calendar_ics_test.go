package service

// 波 P83：P79-P81 三波的 service 测试补强——
// buildICS 纯拼装 / TournamentScheduleICS 节点导出（draft 也导）/
// TournamentDetail viewers（SSE 观战人数）。
//
// 复用 shop_integration_test 的隔离 schema 引导（同包函数），
// 再补 Tournament/Match 系表。
import (
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"gorm.io/gorm"

	"github.com/YtMour/ApexNexus/backend/internal/events"
	"github.com/YtMour/ApexNexus/backend/internal/model"
)

func icsTestService(t *testing.T) (*Service, *gorm.DB) {
	t.Helper()
	db := shopTestDatabase(t, false)
	if err := db.AutoMigrate(
		&model.Tournament{}, &model.Match{}, &model.MatchResult{},
		&model.MatchLegendPick{}, &model.Team{}, &model.Registration{},
	); err != nil {
		t.Fatalf("AutoMigrate: %v", err)
	}
	svc := New(db, nil, events.NewHub(), "ics-test-secret")
	return svc, db
}

func seedICSTournament(t *testing.T, db *gorm.DB, startsAt time.Time) model.Tournament {
	t.Helper()
	tour := model.Tournament{
		ID:        uuid.NewString(),
		Slug:      "ics-" + uuid.NewString()[:8],
		Title:     "ICS 测试赛",
		Status:    model.TStatusDraft, // 故意 draft：波 P79 的教训就是窗口查询把 draft 滤掉
		Format:    model.FormatPoints,
		Mode:      model.ModeBattleRoyale,
		MaxTeams:  8,
		TeamSize:  3,
		StartsAt:  startsAt,
		CreatedBy: uuid.NewString(), // uuid 列，空串会被 PG 拒
	}
	if err := db.Create(&tour).Error; err != nil {
		t.Fatalf("创建赛事: %v", err)
	}
	return tour
}

// TestBuildICS 纯拼装：结构、CRLF、转义、空列表。
func TestBuildICS(t *testing.T) {
	empty := buildICS(nil, "空日历")
	if !strings.HasPrefix(empty, "BEGIN:VCALENDAR\r\n") || !strings.HasSuffix(empty, "END:VCALENDAR\r\n") {
		t.Fatalf("空日历结构不对:\n%q", empty)
	}
	if !strings.Contains(empty, "X-WR-CALNAME:空日历\r\n") {
		t.Fatal("缺 X-WR-CALNAME")
	}
	if strings.Contains(empty, "VEVENT") {
		t.Fatal("空列表不该有 VEVENT")
	}

	start := time.Date(2026, 12, 27, 20, 0, 0, 0, time.UTC)
	items := []CalendarEvent{{
		ID:              "t1:registration_close",
		Type:            "registration_close",
		Title:           "报名截止",
		Subtitle:        "逗号, 分号; 与反斜 \\",
		StartsAt:        start,
		TournamentID:    "t1",
		TournamentSlug:  "ics-test",
		TournamentTitle: "ICS 测试赛",
	}}
	out := buildICS(items, "ICS 测试赛 · 赛程")
	if !strings.Contains(out, "X-WR-CALNAME:ICS 测试赛 · 赛程\r\n") {
		t.Fatal("CALNAME 不对")
	}
	if !strings.Contains(out, "BEGIN:VEVENT\r\n") {
		t.Fatal("缺 VEVENT")
	}
	if !strings.Contains(out, "UID:t1:registration_close@apexnexus\r\n") {
		t.Fatal("UID 不对")
	}
	if !strings.Contains(out, "DTSTART:20261227T200000Z\r\n") {
		t.Fatal("DTSTART 格式不对")
	}
	// icsEscape：逗号分号反斜杠都要转义。
	if !strings.Contains(out, `逗号\, 分号\; 与反斜 \\`) {
		t.Fatalf("转义不对:\n%s", out)
	}
}

// TestTournamentScheduleICS draft 赛事导出 + 零 startsAt + 对局节点。
func TestTournamentScheduleICS(t *testing.T) {
	svc, db := icsTestService(t)

	// 1) draft + startsAt：报名截止 + 开赛两个节点。
	tour := seedICSTournament(t, db, time.Now().Add(48*time.Hour))
	ics, err := svc.TournamentScheduleICS(tour.ID)
	if err != nil {
		t.Fatalf("导出: %v", err)
	}
	if !strings.Contains(ics, "X-WR-CALNAME:ICS 测试赛 · 赛程\r\n") {
		t.Fatal("CALNAME 应含赛事标题")
	}
	if !strings.Contains(ics, ":registration_close@apexnexus") {
		t.Fatal("draft 赛事也应导出报名截止节点（波 P79 教训）")
	}
	if !strings.Contains(ics, ":start@apexnexus") {
		t.Fatal("缺开赛节点")
	}
	if strings.Count(ics, "BEGIN:VEVENT") != 2 {
		t.Fatalf("应恰好 2 个 VEVENT，实际 %d", strings.Count(ics, "BEGIN:VEVENT"))
	}

	// 2) 对局带 StartedAt → 第三个节点。
	now := time.Now().UTC()
	match := model.Match{
		ID:           uuid.NewString(),
		TournamentID: tour.ID,
		MatchNumber:  1,
		MapName:      "Storm Point",
		Status:       model.MatchLive,
		StartedAt:    &now,
	}
	if err := db.Create(&match).Error; err != nil {
		t.Fatalf("创建对局: %v", err)
	}
	ics, err = svc.TournamentScheduleICS(tour.ID)
	if err != nil {
		t.Fatalf("二次导出: %v", err)
	}
	if strings.Count(ics, "BEGIN:VEVENT") != 3 {
		t.Fatalf("应 3 个 VEVENT，实际 %d", strings.Count(ics, "BEGIN:VEVENT"))
	}
	if !strings.Contains(ics, "第 1 局") {
		t.Fatal("对局节点缺局号")
	}

	// 3) 没排时间的对局不进日历。
	noTime := model.Match{
		ID:           uuid.NewString(),
		TournamentID: tour.ID,
		MatchNumber:  2,
		MapName:      "World's Edge",
		Status:       model.MatchScheduled,
	}
	if err := db.Create(&noTime).Error; err != nil {
		t.Fatalf("创建无时间对局: %v", err)
	}
	ics, err = svc.TournamentScheduleICS(tour.ID)
	if err != nil {
		t.Fatalf("三次导出: %v", err)
	}
	if strings.Count(ics, "BEGIN:VEVENT") != 3 {
		t.Fatalf("无时间对局不该进日历，实际 %d", strings.Count(ics, "BEGIN:VEVENT"))
	}

	// 4) 零 startsAt（演示数据）：无报名截止/开赛节点，也不炸。
	zero := seedICSTournament(t, db, time.Time{})
	ics, err = svc.TournamentScheduleICS(zero.ID)
	if err != nil {
		t.Fatalf("零值导出: %v", err)
	}
	if strings.Contains(ics, "BEGIN:VEVENT") {
		t.Fatal("零 startsAt 且无对局 → 不该有 VEVENT")
	}
}

// TestTournamentDetailViewers SSE 观战人数进详情。
func TestTournamentDetailViewers(t *testing.T) {
	svc, db := icsTestService(t)
	tour := seedICSTournament(t, db, time.Now().Add(48*time.Hour))

	view, _, err := svc.TournamentDetail(tour.ID, "")
	if err != nil {
		t.Fatalf("详情: %v", err)
	}
	if view.Viewers != 0 {
		t.Fatalf("无人挂流应 0，实际 %d", view.Viewers)
	}

	_, cancel1 := svc.Hub.Subscribe(tour.ID)
	_, cancel2 := svc.Hub.Subscribe(tour.ID)
	defer cancel1()
	defer cancel2()

	view, _, err = svc.TournamentDetail(tour.ID, "")
	if err != nil {
		t.Fatalf("详情(挂流): %v", err)
	}
	if view.Viewers != 2 {
		t.Fatalf("两条流应 2，实际 %d", view.Viewers)
	}
}
