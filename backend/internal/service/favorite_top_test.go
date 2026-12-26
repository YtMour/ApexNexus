package service

// 波 P102：P100 生产事故回归——favorite.go TopFavoriteTournaments
// `var rows []FavoriteRankRow` 空表留 nil slice → JSON `null` →
// 前端 `data?.items.length` 炸穿后台（evo.apexcup.xyz /admin 实锤）。
// 修复是 `make([]FavoriteRankRow, 0)`；本用例钉死契约：
// 空 tournament_favorites 表 → 非 nil 空 slice + Marshal 出 `[]` 不是 `null`。
//
// 复用 shop_integration_test 的隔离 schema 引导（同包函数），
// 再补 Tournament / TournamentFavorite 两张表。
import (
	"encoding/json"
	"testing"

	"github.com/YtMour/ApexNexus/backend/internal/events"
	"github.com/YtMour/ApexNexus/backend/internal/model"
	"gorm.io/gorm"
)

func favoriteTopTestService(t *testing.T) (*Service, *gorm.DB) {
	t.Helper()
	db := shopTestDatabase(t, false)
	if err := db.AutoMigrate(&model.Tournament{}, &model.TournamentFavorite{}); err != nil {
		t.Fatalf("AutoMigrate: %v", err)
	}
	svc := New(db, nil, events.NewHub(), "favtop-test-secret")
	return svc, db
}

// TestTopFavoriteTournamentsEmptyIsNotNull 空表回归：非 nil、长度 0、
// json.Marshal 必须是 `[]`（P100 炸的就是 null）。
func TestTopFavoriteTournamentsEmptyIsNotNull(t *testing.T) {
	svc, _ := favoriteTopTestService(t)
	rows, err := svc.TopFavoriteTournaments(10)
	if err != nil {
		t.Fatalf("TopFavoriteTournaments: %v", err)
	}
	if rows == nil {
		t.Fatal("空表返回 nil slice——Marshal 会出 null（P100 根因复发）")
	}
	if len(rows) != 0 {
		t.Fatalf("空表应 0 行，实际 %d 行", len(rows))
	}
	raw, err := json.Marshal(rows)
	if err != nil {
		t.Fatalf("json.Marshal: %v", err)
	}
	if string(raw) != "[]" {
		t.Fatalf("空榜 Marshal 应为 []，实际 %s", raw)
	}
}

// TestTopFavoriteTournamentsWithRows 对照组：有收藏时照常出行、
// 字段进 JSON——保证上面的 make 修复没有把正常路径改坏。
func TestTopFavoriteTournamentsWithRows(t *testing.T) {
	svc, db := favoriteTopTestService(t)
	tour := model.Tournament{
		ID:     "11111111-1111-1111-1111-111111111111",
		Slug:   "favtop-wave-p102",
		Title:  "收藏榜测试赛",
		Status: model.TStatusRegistering,
		Mode:   model.ModeBattleRoyale,
		Format: model.FormatPoints,
		// created_by 是 uuid 列，空串会被 PG 拒（calendar_ics_test 同款教训）。
		CreatedBy: "33333333-3333-3333-3333-333333333333",
	}
	if err := db.Create(&tour).Error; err != nil {
		t.Fatalf("创建赛事: %v", err)
	}
	fav := model.TournamentFavorite{
		UserID:       "22222222-2222-2222-2222-222222222222",
		TournamentID: tour.ID,
	}
	if err := db.Create(&fav).Error; err != nil {
		t.Fatalf("创建收藏: %v", err)
	}
	rows, err := svc.TopFavoriteTournaments(10)
	if err != nil {
		t.Fatalf("TopFavoriteTournaments: %v", err)
	}
	if len(rows) != 1 {
		t.Fatalf("应 1 行，实际 %d 行", len(rows))
	}
	if rows[0].TournamentID != tour.ID || rows[0].Count != 1 {
		t.Fatalf("行内容不对: %+v", rows[0])
	}
	raw, err := json.Marshal(rows)
	if err != nil {
		t.Fatalf("json.Marshal: %v", err)
	}
	var back []map[string]any
	if err := json.Unmarshal(raw, &back); err != nil {
		t.Fatalf("回读: %v", err)
	}
	if back[0]["tournamentId"] != tour.ID || back[0]["count"] != float64(1) {
		t.Fatalf("JSON 字段不对: %s", raw)
	}
}
