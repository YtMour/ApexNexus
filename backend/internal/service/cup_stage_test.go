package service

// 波 P145.7：阶段轨道归一 + 解锁态。全是纯函数，不碰库。

import (
	"encoding/json"
	"fmt"
	"testing"
	"time"

	"github.com/YtMour/ApexNexus/backend/internal/model"
)

// 第一届的 27 条 stage 文案照 planSeries 抄下来（波 P145.5 生成器那套）。
func cupSeriesFixture() []model.Tournament {
	base := time.Date(2027, 1, 8, 19, 30, 0, 0, time.FixedZone("CST", 8*3600))
	out := []model.Tournament{}
	add := func(title, stage string, day, maxTeams int) {
		out = append(out, model.Tournament{
			ID: title, Title: title, Stage: stage, MaxTeams: maxTeams,
			StartsAt: base.Add(time.Duration(day) * 24 * time.Hour),
		})
	}
	add("世界尽头杯", "", 0, 320) // 母赛事 = 报名池，stage 空
	room := 0
	for day := 0; day < 4; day++ {
		for _, letter := range "ABCD" {
			add(fmt.Sprintf("qual-%d-%c", day, letter),
				fmt.Sprintf("海选 · 第%d天 · %c房", day+1, letter), day, 20)
			room++
		}
	}
	if room != 16 {
		panic("fixture 海选房数不对")
	}
	for _, letter := range "ABCD" {
		add(fmt.Sprintf("rep-%c", letter), fmt.Sprintf("海选复赛 · %c房", letter), 4, 20)
	}
	add("grpA", "胜败分组 · A组", 6, 20)
	add("grpB", "胜败分组 · B组", 6, 20)
	add("win", "淘汰赛 · 胜者组", 7, 20)
	add("lose1", "淘汰赛 · 败者组首轮", 7, 20)
	add("lose2", "淘汰赛 · 败者组次轮", 8, 20)
	add("final", "总决赛", 9, 20)
	return out
}

func TestCupStageKey归一(t *testing.T) {
	cases := map[string]string{
		"":              CupStagePool,
		"海选 · 第1天 · A房": CupStageQual,
		"海选 · 第4天 · D房": CupStageQual,
		"海选复赛 · A房":     CupStageRep, // 同时含「海选」，必须先判复赛
		"海选轮2":          CupStageRep, // 波 P119 那批老数据的写法
		"胜败分组 · A组":     CupStageGroup,
		"淘汰赛 · 胜者组":     CupStageWinners,
		"淘汰赛 · 败者组首轮":   CupStageLosers,
		"淘汰赛 · 败者组次轮":   CupStageLosers,
		"总决赛":           CupStageFinal,
		"海选 第1天":        CupStageQual,
		"认不出来的阶段":       CupStagePool,
		"  海选复赛 · B房  ": CupStageRep,
	}
	for stage, want := range cases {
		if got := CupStageKey(stage); got != want {
			t.Errorf("CupStageKey(%q) = %q，要 %q", stage, got, want)
		}
	}
}

func TestBuildCupStages开赛前只开前两轨(t *testing.T) {
	now := time.Date(2027, 1, 6, 12, 0, 0, 0, time.FixedZone("CST", 8*3600))
	v := BuildCupStages(CupEventKey, CupStageUnlockAuto, cupSeriesFixture(), now)
	if len(v.Stages) != 7 {
		t.Fatalf("轨道数 = %d，要 7", len(v.Stages))
	}
	state := map[string]string{}
	count := map[string]int{}
	for _, s := range v.Stages {
		state[s.Key] = s.State
		count[s.Key] = len(s.Rows)
	}
	for key, want := range map[string]string{
		CupStagePool:  CupStageStateOpen, // 母赛事 01-08，提前 72h 开闸
		CupStageQual:  CupStageStateOpen,
		CupStageRep:   CupStageStateLocked,
		CupStageFinal: CupStageStateLocked,
	} {
		if state[key] != want {
			t.Errorf("%s 轨状态 = %s，要 %s", key, state[key], want)
		}
	}
	if count[CupStageQual] != 16 {
		t.Errorf("海选轨 %d 场，要 16", count[CupStageQual])
	}
	if count[CupStagePool] != 1 {
		t.Errorf("池子轨 %d 场，要 1", count[CupStagePool])
	}
}

func TestBuildCupStages打完后转done(t *testing.T) {
	now := time.Date(2027, 1, 20, 12, 0, 0, 0, time.FixedZone("CST", 8*3600))
	v := BuildCupStages(CupEventKey, CupStageUnlockAuto, cupSeriesFixture(), now)
	for _, s := range v.Stages {
		if s.State != CupStageStateDone {
			t.Errorf("%s 轨 = %s，全打完了该全是 done", s.Key, s.State)
		}
	}
}

func TestBuildCupStages人工闸强行放轨(t *testing.T) {
	now := time.Date(2027, 1, 6, 12, 0, 0, 0, time.FixedZone("CST", 8*3600))
	v := BuildCupStages(CupEventKey, CupStageRep, cupSeriesFixture(), now)
	if !v.Forced {
		t.Error("闸值 rep 该把 Forced 点亮")
	}
	state := map[string]string{}
	for _, s := range v.Stages {
		state[s.Key] = s.State
	}
	if state[CupStageRep] != CupStageStateOpen {
		t.Errorf("闸放到 rep，rep = %s，要 open", state[CupStageRep])
	}
	if state[CupStageGroup] != CupStageStateLocked {
		t.Errorf("闸放到 rep，group = %s，要 locked", state[CupStageGroup])
	}
}

func TestCupStageUnlock闸值解析(t *testing.T) {
	cases := map[string]int{
		"":        -1,
		"auto":    -1,
		"  auto ": -1,
		"rep":     2,
		"海选复赛":    2,
		"总决赛":     6,
		"瞎写的":     -1,
	}
	for raw, want := range cases {
		if got := cupStageUnlockOrder(raw); got != want {
			t.Errorf("cupStageUnlockOrder(%q) = %d，要 %d", raw, got, want)
		}
	}
}

// 波 P145.8.1：报名轨自己会开。
//
// 纯时间闸的老毛病——1 月 8 日开赛、闸在 1 月 5 日，中间三天母赛事明明
// registering 开着报名，赛程卡却整屏 locked。运营点开一轨（改 status）
// 也该立刻算开，不必等 72 小时。
func TestBuildCupStages报名轨自己开(t *testing.T) {
	now := time.Date(2027, 1, 2, 12, 0, 0, 0, time.FixedZone("CST", 8*3600))

	rows := cupSeriesFixture()
	// 只有海选复赛那一轨开着报名，其余全 draft。
	for i := range rows {
		if CupStageKey(rows[i].Stage) == CupStageRep {
			rows[i].Status = model.TStatusRegistering
		}
	}
	v := BuildCupStages(CupEventKey, CupStageUnlockAuto, rows, now)
	state := map[string]string{}
	for _, s := range v.Stages {
		state[s.Key] = s.State
	}
	if state[CupStageRep] != CupStageStateOpen {
		t.Errorf("复赛轨 registering，状态 = %s，要 open", state[CupStageRep])
	}
	if state[CupStageQual] != CupStageStateLocked {
		t.Errorf("海选轨全 draft 且没到点，状态 = %s，要 locked", state[CupStageQual])
	}
	if state[CupStageFinal] != CupStageStateLocked {
		t.Errorf("决赛轨 = %s，要 locked", state[CupStageFinal])
	}
}

func TestCupEntryTournament挑母赛事(t *testing.T) {
	rows := cupSeriesFixture()
	pick := cupEntryTournament(rows)
	if pick == nil || pick.MaxTeams != 320 {
		t.Fatalf("挑中 %v，要 320 队那条母赛事", pick)
	}
	// 母赛事还没建：退回 MaxTeams 最大的那条（20 队海选房之一），别回 nil。
	only := rows[1:]
	if p := cupEntryTournament(only); p == nil {
		t.Error("没有母赛事时该退回一条，不要 nil")
	}
}

func TestBuildCupStages重复赛事只归一轨(t *testing.T) {
	rows := cupSeriesFixture()
	rows = append(rows, rows[5]) // 同一条 id 再来一遍
	v := BuildCupStages(CupEventKey, CupStageUnlockAuto, rows, time.Now())
	total := 0
	for _, s := range v.Stages {
		total += len(s.Rows)
	}
	if total != len(cupSeriesFixture()) {
		t.Errorf("归轨后 %d 条，要 %d（重复的没去重）", total, len(cupSeriesFixture()))
	}
}

// 波 P145.8.1：TournamentPatch 的状态白名单得认 draft——
// 「关回草稿」是逐轨解锁的收手动作，原来只有 registering 往后的五个值，
// draft→registering 单向门，开错了只能改库。
func TestTournamentStatusPatch认草稿(t *testing.T) {
	for _, s := range []string{"draft", "registering", "checkin", "ongoing", "finished", "cancelled"} {
		var p TournamentPatch
		if err := json.Unmarshal([]byte(`{"status":"`+s+`"}`), &p); err != nil {
			t.Fatalf("%s 解不出来：%v", s, err)
		}
		if p.Status == nil || *p.Status != s {
			t.Errorf("%s 没解进 Status", s)
		}
	}
}
