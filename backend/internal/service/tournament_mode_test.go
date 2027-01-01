package service

import (
	"net/http"
	"testing"

	"github.com/YtMour/ApexNexus/backend/internal/model"
)

// 赛事分离（官方 / 社区）与模式（大逃杀 / 娱乐 / 竞技场）的规则全部落在纯函数上，
// 这里不启数据库：几毫秒就能跑完，改模式口径时不会漏测。
// 命名统一带 TestTournament 前缀，便于 go test -run TestTournament 一把捞全。

func TestTournamentKindDefaults(t *testing.T) {
	valid := map[string]model.TournamentKind{
		"":            model.KindOfficial,
		" official ":  model.KindOfficial,
		"COMMUNITY":   model.KindCommunity,
		" community ": model.KindCommunity,
	}
	for raw, want := range valid {
		got, err := normalizeTournamentKind(raw)
		if err != nil {
			t.Fatalf("%q 应合法：%v", raw, err)
		}
		if got != want {
			t.Fatalf("%q → %q，期望 %q", raw, got, want)
		}
	}
	// 历史脏数据 / 拼错的来源一律 400，不能悄悄落成官方赛。
	if _, err := normalizeTournamentKind("partner"); err == nil {
		t.Fatal("未知来源应被拒绝")
	} else {
		wantStatus(t, "未知来源", err, http.StatusBadRequest)
	}
}

func TestTournamentModeDefaults(t *testing.T) {
	valid := map[string]model.TournamentMode{
		"":               model.ModeBattleRoyale,
		" BATTLE_ROYALE": model.ModeBattleRoyale,
		"casual":         model.ModeCasual,
		"Arena":          model.ModeArena,
	}
	for raw, want := range valid {
		got, err := normalizeTournamentMode(raw)
		if err != nil {
			t.Fatalf("%q 应合法：%v", raw, err)
		}
		if got != want {
			t.Fatalf("%q → %q，期望 %q", raw, got, want)
		}
	}
	if _, err := normalizeTournamentMode("duo"); err == nil {
		t.Fatal("未知模式应被拒绝")
	} else {
		wantStatus(t, "未知模式", err, http.StatusBadRequest)
	}
}

func TestTournamentMaxTeamsLimits(t *testing.T) {
	cases := []struct {
		name   string
		raw    int
		mode   model.TournamentMode
		want   int
		status int
	}{
		{"大逃杀默认 20 队", 0, model.ModeBattleRoyale, 20, 0},
		{"娱乐默认 4 队", 0, model.ModeCasual, 4, 0},
		{"竞技场默认 2 队", 0, model.ModeArena, 2, 0},
		{"大逃杀 20 队", 20, model.ModeBattleRoyale, 20, 0},
		{"娱乐 4 队", 4, model.ModeCasual, 4, 0},
		{"竞技场 2 队", 2, model.ModeArena, 2, 0},
		// 波 P145：大逃杀的上限放到 400——20 是单房容量，杯赛 320 队走海选分房。
		{"1 队", 1, model.ModeBattleRoyale, 0, http.StatusBadRequest},
		{"大逃杀 400 队", 400, model.ModeBattleRoyale, 400, 0},
		{"大逃杀不许 401 队", 401, model.ModeBattleRoyale, 0, http.StatusBadRequest},
		// 娱乐与竞技场的上限是模式本身：20 队排不进 4 队混战，更排不进 2 队 3v3。
		{"娱乐不许 5 队", 5, model.ModeCasual, 0, http.StatusBadRequest},
		{"娱乐不许 21 队", 21, model.ModeCasual, 0, http.StatusBadRequest},
		{"竞技场不许 3 队", 3, model.ModeArena, 0, http.StatusBadRequest},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := normalizeTournamentMaxTeams(tc.raw, tc.mode)
			if tc.status == 0 {
				if err != nil {
					t.Fatalf("%s：应合法，实际 %v", tc.name, err)
				}
				if got != tc.want {
					t.Fatalf("%s：got %d，want %d", tc.name, got, tc.want)
				}
				return
			}
			wantStatus(t, tc.name, err, tc.status)
		})
	}
}

func TestTournamentTeamSizeLimits(t *testing.T) {
	cases := []struct {
		name   string
		raw    int
		mode   model.TournamentMode
		want   int
		status int
	}{
		{"缺省固定 3 人", 0, model.ModeArena, 3, 0},
		{"大逃杀 3 人", 3, model.ModeBattleRoyale, 3, 0},
		{"娱乐 3 人", 3, model.ModeCasual, 3, 0},
		{"竞技场 3 人", 3, model.ModeArena, 3, 0},
		{"0 是缺省", 0, model.ModeBattleRoyale, 3, 0},
		{"负数", -1, model.ModeBattleRoyale, 0, http.StatusBadRequest},
		{"大逃杀不许 2 人", 2, model.ModeBattleRoyale, 0, http.StatusBadRequest},
		{"娱乐不许 4 人", 4, model.ModeCasual, 0, http.StatusBadRequest},
		{"竞技场不许 2 人", 2, model.ModeArena, 0, http.StatusBadRequest},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := normalizeTournamentTeamSize(tc.raw, tc.mode)
			if tc.status == 0 {
				if err != nil {
					t.Fatalf("%s：应合法，实际 %v", tc.name, err)
				}
				if got != tc.want {
					t.Fatalf("%s：got %d，want %d", tc.name, got, tc.want)
				}
				return
			}
			wantStatus(t, tc.name, err, tc.status)
		})
	}
}

func TestTournamentModeSwitchCapacity(t *testing.T) {
	wantStatus(t, "2 队切竞技场", tournamentModeCapacityError(2, 2), 0)
	wantStatus(t, "3 队切竞技场", tournamentModeCapacityError(3, 2), http.StatusConflict)
	wantStatus(t, "4 队切娱乐", tournamentModeCapacityError(4, 4), 0)
	wantStatus(t, "5 队切娱乐", tournamentModeCapacityError(5, 4), http.StatusConflict)

	// 文案要给出两个数字：运营得知道差多少队才能切。
	err := tournamentModeCapacityError(3, 2)
	if err == nil {
		t.Fatal("超编切模式应被拒绝")
	}
	if got := AsAppError(err).Message; got != "已有 3 支队伍报名，不能切到最多 2 队的模式" {
		t.Fatalf("容量守卫文案不对：%q", got)
	}
}

func TestTournamentKindFilters(t *testing.T) {
	if _, has, err := kindFilter(""); err != nil || has {
		t.Fatalf("空 kind 应表示不筛选，got has=%v err=%v", has, err)
	}
	if _, has, err := kindFilter(" ALL "); err != nil || has {
		t.Fatalf("all 应表示不筛选，got has=%v err=%v", has, err)
	}
	if kind, has, err := kindFilter(" community "); err != nil || !has || kind != model.KindCommunity {
		t.Fatalf("community 过滤解析错误：%v %v %v", kind, has, err)
	}
	if _, _, err := kindFilter("partner"); err == nil {
		t.Fatal("未知 kind 应 400")
	} else {
		wantStatus(t, "未知 kind", err, http.StatusBadRequest)
	}
}

func TestTournamentModeFilters(t *testing.T) {
	if _, has, err := modeFilter(""); err != nil || has {
		t.Fatalf("空 mode 应表示不筛选，got has=%v err=%v", has, err)
	}
	if _, has, err := modeFilter("all"); err != nil || has {
		t.Fatalf("all 应表示不筛选，got has=%v err=%v", has, err)
	}
	if mode, has, err := modeFilter(" ARENA "); err != nil || !has || mode != model.ModeArena {
		t.Fatalf("arena 过滤解析错误：%v %v %v", mode, has, err)
	}
	if _, _, err := modeFilter("duo"); err == nil {
		t.Fatal("未知 mode 应 400")
	} else {
		wantStatus(t, "未知 mode", err, http.StatusBadRequest)
	}
}

func TestTournamentKindIsStaffOnlyPatchField(t *testing.T) {
	// 组织者只能办社区赛：来源若能被自助 PATCH，就等于允许自己把赛事「转正」成官方赛，
	// 列表分组与筛选口径会立刻失真，因此 kind 必须留在后台专属字段里。
	kind := "official"
	fields := staffOnlyPatchFields(TournamentPatch{Kind: &kind})
	if len(fields) != 1 || fields[0] != "kind" {
		t.Fatalf("kind 应属于后台专属字段，got %v", fields)
	}
	// 前台字段不受影响：组织者仍可改标题这类内容字段。
	title := "周末社区赛"
	if fields := staffOnlyPatchFields(TournamentPatch{Title: &title}); len(fields) != 0 {
		t.Fatalf("标题不该被拦截：%v", fields)
	}
}

func TestTournamentViewDefaults(t *testing.T) {
	// 三列都是后加的：老数据 / 测试夹具可能是空串与 0，视图必须兜底成 official / battle_royale / 3。
	if got := kindOrDefault(""); got != model.KindOfficial {
		t.Fatalf("空来源应兜底官方赛，got %q", got)
	}
	if got := modeOrDefault(""); got != model.ModeBattleRoyale {
		t.Fatalf("空模式应兜底大逃杀，got %q", got)
	}
	if got := teamSizeOrDefault(0); got != model.ModeBattleRoyale.TeamSize() {
		t.Fatalf("空人数应兜底 3 人，got %d", got)
	}
	if got := modeOrDefault(model.ModeArena).Label(); got != "竞技场 3v3" {
		t.Fatalf("竞技场文案不对：%q", got)
	}
	if got := kindOrDefault(model.KindCommunity).Label(); got != "社区赛事" {
		t.Fatalf("社区赛文案不对：%q", got)
	}
}

func TestTournamentApplicationModeDefaults(t *testing.T) {
	// 申请侧与建赛侧共用同一套模式校验：缺省大逃杀，上限跟随模式默认值。
	mode, err := normalizeTournamentMode("")
	if err != nil || mode != model.ModeBattleRoyale {
		t.Fatalf("申请缺省模式应为大逃杀：%v %v", mode, err)
	}
	if max, err := normalizeTournamentMaxTeams(0, mode); err != nil || max != 20 {
		t.Fatalf("大逃杀申请默认上限应为 20：%d %v", max, err)
	}
	if _, err := normalizeTournamentMaxTeams(5, model.ModeCasual); err == nil {
		t.Fatal("娱乐申请不允许 5 队")
	}
	if _, err := normalizeTournamentMaxTeams(3, model.ModeArena); err == nil {
		t.Fatal("竞技场申请不允许 3 队")
	}
}
