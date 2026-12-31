package service

import (
	"math"
	"testing"

	"github.com/YtMour/ApexNexus/backend/internal/model"
	"github.com/YtMour/ApexNexus/backend/internal/overstat"
	"github.com/YtMour/ApexNexus/backend/internal/scoring"
)

func TestEPRatesAndAwards(t *testing.T) {
	for profile, want := range map[string]float64{"regular": 1, "match_point": 1, "metal": 1, "metal_match_point": 1} {
		got, err := epRate(DefaultEPSetting().Multipliers[profile], 0, nil)
		if err != nil || got != want {
			t.Fatalf("%s: got %g, %v", profile, got, err)
		}
	}
	if got, err := epRate(1.5, 1.25, nil); err != nil || got != 1.25 {
		t.Fatalf("更正必须沿用先前的倍率：%g, %v", got, err)
	}
	for _, bad := range []float64{-1, 0, 0.125, 101, math.NaN(), math.Inf(1)} {
		if _, err := epRate(1, 0, &bad); err == nil {
			t.Fatalf("接受了无效倍率 %g", bad)
		}
	}
	// 波 P128：四个 profile 各一张表，命中哪张查哪张；满场满倍率时每人领的就是表里的数。
	setting := DefaultEPSetting()
	for profile, want := range map[string]int64{
		"regular":           240,
		"match_point":       360,
		"metal":             192,
		"metal_match_point": 230,
	} {
		if got := epEffectiveBases(setting, profile)[0]; got != int(want) {
			t.Fatalf("%s 第 1 名基础分应领 %d，实际 %d", profile, want, got)
		}
	}
	if old := epEffectiveBases(setting, "nope")[0]; old != 240 {
		t.Fatalf("认不出的 profile 应回常规赛表，实际 %d", old)
	}
	bases := setting.Bases
	for i, want := range []int64{240, 200, 174, 146, 134, 120, 120, 106, 106, 106, 94, 94, 94, 94, 94, 80, 80, 80, 80, 80} {
		r := model.EPResult{Rank: i + 1, Games: 6}
		epAward(&r, 6, 1, bases)
		if r.Points != want {
			t.Fatalf("第 %d 名应领 %d，实际 %d", r.Rank, want, r.Points)
		}
	}
	for _, tc := range []struct {
		rank, games int
		want        int64
	}{{1, 8, 360}, {1, 6, 270}, {1, 2, 90}, {2, 4, 150}, {10, 2, 40}} {
		r := model.EPResult{Rank: tc.rank, Games: tc.games}
		epAward(&r, 8, 1.5, bases)
		if r.Points != tc.want {
			t.Fatalf("%+v 计算得 %d", tc, r.Points)
		}
	}
}

func TestEPBalanceBoundaries(t *testing.T) {
	a := model.EPAccount{Available: 20, Frozen: 5}
	for _, d := range []EPChange{{AvailableDelta: -21}, {FrozenDelta: -6}, {AvailableDelta: math.MaxInt64}, {AvailableDelta: math.MinInt64}, {FrozenDelta: maxEP - 24}} {
		if _, _, err := epBalances(a, d); err == nil {
			t.Fatalf("错误放行 %+v", d)
		}
	}
	if x, y, err := epBalances(a, EPChange{AvailableDelta: -20, FrozenDelta: 20}); err != nil || x != 0 || y != 25 {
		t.Fatalf("错误冻结 %d/%d, %v", x, y, err)
	}
}

func TestEPMissingOrAmbiguousParticipation(t *testing.T) {
	roster := []model.Registration{{TeamID: "a", Roster: []model.RosterEntry{{UserID: "u"}, {UserID: "v"}}}}
	standings := []scoring.Row{{TeamID: "a", Rank: 1, Rounds: 1}}
	player := overstat.Player{ID: "001", Team: "A", Name: "P", Games: 1}
	member := overstat.GamePlayer{ID: "001", Team: "A", Name: "P"}
	valid := epBinding{OverstatID: "001", UserID: "u", Name: "U"}
	for _, tc := range []struct {
		name    string
		players []overstat.Player
		game    []overstat.GamePlayer
		bind    []epBinding
	}{
		{"未绑定", []overstat.Player{player}, []overstat.GamePlayer{member}, nil},
		{"阵容不符", []overstat.Player{player}, []overstat.GamePlayer{member}, []epBinding{{OverstatID: "001", UserID: "w"}}},
		{"重复出场", []overstat.Player{player}, []overstat.GamePlayer{member, member}, []epBinding{valid}},
		{"局数不符", []overstat.Player{player}, nil, []epBinding{valid}},
		{"同一账号多绑", []overstat.Player{player, {ID: "002", Team: "A", Games: 1}}, []overstat.GamePlayer{member, {ID: "002", Team: "A"}}, []epBinding{valid, {OverstatID: "002", UserID: "u"}}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			imp := model.OverstatImport{Teams: map[string]string{"A": "a"}, Data: &overstat.Match{
				Played: 1, Players: tc.players, Games: []overstat.Game{{Number: 1, Players: tc.game}},
			}}
			p := EPPreview{EPSettlement: model.EPSettlement{Played: 1, Multiplier: 1}}
			p.fillRows(imp, roster, tc.bind, standings, nil, nil)
			if len(p.Issues) == 0 || p.CanConfirm {
				t.Fatalf("应阻止发放 %+v", p)
			}
		})
	}
	// 波 P128：勾了跳过的未绑定玩家不再拦全场，同队绑定的人照发。
	t.Run("跳过未绑定", func(t *testing.T) {
		imp := model.OverstatImport{Teams: map[string]string{"A": "a"}, Data: &overstat.Match{
			Played: 1, Players: []overstat.Player{player, {ID: "002", Team: "A", Games: 1}},
			Games: []overstat.Game{{Number: 1, Players: []overstat.GamePlayer{member, {ID: "002", Team: "A"}}}},
		}}
		p := EPPreview{EPSettlement: model.EPSettlement{Played: 1, Multiplier: 1}}
		p.fillRows(imp, roster, []epBinding{valid}, standings, map[string]bool{"bind:002": true}, nil)
		if len(p.Issues) != 0 || len(p.Rows) != 1 || p.Rows[0].UserID != "u" {
			t.Fatalf("跳过未绑定后应只剩一行：%+v", p)
		}
	})
	// 波 P128：队伍没匹配到最终排名时，手工补的名次直接进发放。
	t.Run("手工补排名", func(t *testing.T) {
		imp := model.OverstatImport{Teams: map[string]string{"A": "a"}, Data: &overstat.Match{
			Played: 1, Players: []overstat.Player{player}, Games: []overstat.Game{{Number: 1, Players: []overstat.GamePlayer{member}}},
		}}
		p := EPPreview{EPSettlement: model.EPSettlement{Played: 1, Multiplier: 1}}
		p.fillRows(imp, roster, []epBinding{valid}, nil, map[string]bool{}, map[string]int{"a": 16})
		if len(p.Issues) != 0 || len(p.Rows) != 1 || p.Rows[0].Rank != 16 || p.Rows[0].Points != 80 {
			t.Fatalf("补排名后应发 16-20+ 档：%+v", p)
		}
	})
}

func TestEPDifferencesIncludeReassignedPlayers(t *testing.T) {
	p := EPPreview{EPSettlement: model.EPSettlement{Rows: []model.EPResult{{UserID: "b", Points: 20}, {UserID: "c", Points: 40}}}}
	p.differences([]model.EPResult{{UserID: "a", Points: 40}, {UserID: "b", Points: 50}})
	if len(p.Rows) != 3 || !p.CanConfirm {
		t.Fatalf("更正不完整 %+v", p)
	}
	for i, delta := range []int64{-40, -30, 40} {
		if p.Rows[i].Delta != delta {
			t.Fatalf("第 %d 项差额应为 %d，实际 %+v", i, delta, p.Rows)
		}
	}
}

func TestEPAdminRights(t *testing.T) {
	s := &Service{}
	admin := &model.User{ID: "u", Role: model.RoleAdmin}
	player := &model.User{ID: "p", Role: model.RolePlayer}
	// 波 P31：admin 经角色矩阵默认持权、过闸进入查询（nil-DB 下是事务炸点，
	// 不再是 403 受试者）；未登录与玩家仍在闸门处 403。
	for _, u := range []*model.User{nil, player} {
		if _, err := s.AdjustEP(u, EPAdjustment{}); AsAppError(err).Status != 403 {
			t.Errorf("手动操作越权")
		}
		if _, err := s.PreviewEP(u, "", nil, nil, nil); AsAppError(err).Status != 403 {
			t.Errorf("结算预览越权")
		}
		if _, err := s.ConfirmEP(u, "", EPConfirmation{}); AsAppError(err).Status != 403 {
			t.Errorf("结算确认越权")
		}
	}
	if _, err := s.EPHistory(player, admin.ID, 1, 0); AsAppError(err).Status != 403 {
		t.Errorf("无 ep.manage 的用户查他人流水越权")
	}
}

// TestEpAwardDenominatorIsTeamGames 波 P140.1：分母是队打的局数。
// 冠军队第 5 把定冠收工——5/5 出场拿满 base；同队有人坐板凳（队打 6 局
// 他出场 5）才折 5/6。
func TestEpAwardDenominatorIsTeamGames(t *testing.T) {
	bases := DefaultEPSetting().Bases
	full := model.EPResult{Rank: 1, Games: 5}
	epAward(&full, 5, 1, bases)
	if full.Points != 240 {
		t.Fatalf("冠军队 5/5 应拿满 240，实际 %d", full.Points)
	}
	bench := model.EPResult{Rank: 1, Games: 5}
	epAward(&bench, 6, 1, bases)
	if bench.Points != 200 {
		t.Fatalf("板凳席 5/6 应折 200，实际 %d", bench.Points)
	}
}

// TestGrantTitleFromReason 波 P141.2：「 三字节，按字节切会漏半个字（◆◆）。
func TestGrantTitleFromReason(t *testing.T) {
	title, ok := grantTitleFromReason("「EVO 赛点制常规赛 #1」手动发放：第一名360ep奖励")
	if !ok || title != "EVO 赛点制常规赛 #1" {
		t.Fatalf("应取回赛事名：ok=%v title=%q", ok, title)
	}
	title, ok = grantTitleFromReason("「金属杯 #3」手动发放：补发缺席")
	if !ok || title != "金属杯 #3" {
		t.Fatalf("应取回赛事名：ok=%v title=%q", ok, title)
	}
	if _, ok = grantTitleFromReason("没有前缀的原因"); ok {
		t.Fatal("无前缀不该有赛事名")
	}
}
