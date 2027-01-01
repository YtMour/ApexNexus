package service

// 杯赛阶段轨道（波 P145.7）。
//
// 病：一届杯赛 27 条 tournament 一次全铺到杯页——「系列赛事 · 队长报名」列出
// 26 条子赛事让队长自己挑，「赛程安排」按 stage 关键词分组一次性画满 7 张卡。
// 1 月 8 日开打之前，队长在 1 月的页面上看见 1 月 17 日的总决赛，还被告知
// 「从这里进赛事报名」——16 个海选房摆在他面前任选。
//
// 两件事一起改：
//
//  1. **轨道归一**：stage 文案是给人看的（「海选 · 第1天 · A房」），拿它做
//     strings.Contains 分组迟早撞车——「海选复赛」同时含「海选」，旧前端那句
//     t.stage.includes("海选") 就会把它塞进海选卡，靠一个 assigned 集合去重补洞。
//     现在按**有序规则**归一成 stageKey（pool/qual/rep/group/winners/losers/final），
//     一条赛事只归一轨，分组不再靠猜。
//  2. **渐进解锁**：轨道带 state——开赛前 72 小时开闸（open）、整轨打完转 done、
//     没到就是 locked。杯页只展开 open + done，locked 里紧跟 open 的那一轨画成
//     「即将开始」的收起卡，再往后不画。运营还能用 cup.stageUnlock 强行放到第 N 轨。
//
// 解锁不建新表也不给 tournament 加列：轨道是从 stage 文案推的，
// 时间是从 startsAt 推的，人工闸就一个 setting 键。

import (
	"sort"
	"strings"
	"time"

	"github.com/YtMour/ApexNexus/backend/internal/model"
)

// CupStageUnlock 是「解锁到第几轨」的人工闸键值：空或 "auto" = 按时间自动。
const (
	CupStageUnlockAuto    = "auto"
	CupStageUnlockSetting = "cup.stageUnlock"
)

// cupStageOpenLead 是轨道开闸提前量：开赛前三天，赛程卡先亮出来。
const cupStageOpenLead = 72 * time.Hour

// 阶段键。字符串即前端契约，别改。
const (
	CupStagePool    = "pool"    // 报名池（母赛事）
	CupStageQual    = "qual"    // 海选初赛
	CupStageRep     = "rep"     // 海选复赛
	CupStageGroup   = "group"   // 胜败分组
	CupStageWinners = "winners" // 胜者组
	CupStageLosers  = "losers"  // 败者组
	CupStageFinal   = "final"   // 总决赛
)

// CupStageDef 是一条轨道的定义。
type CupStageDef struct {
	Key   string `json:"key"`
	Label string `json:"label"`
	Note  string `json:"note"`
	// Order 是赛道次序，解锁闸与「下一轨」判定都按它排。
	Order int `json:"order"`
}

// cupStageOrder 是七条轨道的固定次序。数组下标即 order，别再另立常量。
var cupStageOrder = []CupStageDef{
	{Key: CupStagePool, Label: "海选报名", Note: "报进报名池——按报名时间随机分进海选房，队长不挑房", Order: 0},
	{Key: CupStageQual, Label: "海选初赛", Note: "分 4 天 × 4 房，每房 20 队，前 4 名直晋", Order: 1},
	{Key: CupStageRep, Label: "海选复赛", Note: "保送 + 总榜外卡合成 80 队分房，每房取前 10", Order: 2},
	{Key: CupStageGroup, Label: "胜败分组", Note: "A / B 两组各 20 队，前 10 名进胜者组", Order: 3},
	{Key: CupStageWinners, Label: "胜者组", Note: "组内前 10 名汇一场，直进总决赛", Order: 4},
	{Key: CupStageLosers, Label: "败者组", Note: "两轮双败，逐轮捞回决赛席位", Order: 5},
	{Key: CupStageFinal, Label: "总决赛", Note: "20 队从零起分，先到赛点即夺冠", Order: 6},
}

// cupStageDef 按下标取轨道定义（越界回 nil）。
func cupStageDef(order int) *CupStageDef {
	if order < 0 || order >= len(cupStageOrder) {
		return nil
	}
	d := cupStageOrder[order]
	return &d
}

// cupStageIndexOf 返回轨道键的次序，找不到回 -1。
func cupStageIndexOf(key string) int {
	for _, d := range cupStageOrder {
		if d.Key == key {
			return d.Order
		}
	}
	return -1
}

// CupStageKey 把 tournament.stage 文案归一成阶段键。
//
// 有序规则，**顺序就是命**：先挑最窄的词。
// 「海选复赛 · A房」同时含「海选」与「复赛」，先判海选它就归错轨；
// 「淘汰赛 · 败者组首轮」含「败者」也含「组」，先判分组它又归错轨。
// 空 stage = 母赛事（整届报名池）。
func CupStageKey(stage string) string {
	s := strings.TrimSpace(stage)
	if s == "" {
		return CupStagePool
	}
	has := func(words ...string) bool {
		for _, w := range words {
			if strings.Contains(s, w) {
				return true
			}
		}
		return false
	}
	switch {
	// 「轮2」是波 P119 那批老数据的写法（stage「海选轮2」），
	// 新生成器写「海选复赛」——两个都认，否则老系列会被吸进海选轨。
	case has("复赛", "复选", "轮2", "轮 2"):
		return CupStageRep
	case has("胜者"):
		return CupStageWinners
	case has("败者"):
		return CupStageLosers
	case has("胜败", "分组"):
		return CupStageGroup
	case has("决赛"):
		return CupStageFinal
	case has("海选"):
		return CupStageQual
	}
	// 认不出来的 stage 落进池子轨：宁可跟母赛事挤一张卡，也不要凭空消失
	// ——消失了后台就再也点不开它。
	return CupStagePool
}

// CupStageState 是轨道状态。
const (
	CupStageStateOpen   = "open"   // 已开闸，杯页展开
	CupStageStateLocked = "locked" // 没到点，杯页收成一张卡
	CupStageStateDone   = "done"   // 整轨打完
)

// CupSeriesStage 是杯页赛程安排的一条轨道。
type CupSeriesStage struct {
	Key   string `json:"key"`
	Label string `json:"label"`
	Note  string `json:"note"`
	Order int    `json:"order"`
	State string `json:"state"`
	Teams int    `json:"teams"` // 该轨已 confirmed 的报名数（分场面板顺带算）
	// FirstAt / LastAt 是该轨首场与末场开赛时间。
	FirstAt time.Time          `json:"firstAt"`
	LastAt  time.Time          `json:"lastAt"`
	Rows    []model.Tournament `json:"rows"`
}

// CupStagesView 是整届的阶段轨道视图。
type CupStagesView struct {
	EventKey string `json:"eventKey"`
	// Unlock 是生效的闸值：空轨串 = auto。
	Unlock string `json:"unlock"`
	// Forced 是人工闸是否压过了时间推算。
	Forced bool             `json:"forced"`
	Stages []CupSeriesStage `json:"stages"`
}

// cupStageUnlockOrder 把闸值翻成次序：auto / 认不出 = -1（不压），认得出 = 该轨 order。
func cupStageUnlockOrder(unlock string) int {
	u := strings.TrimSpace(unlock)
	if u == "" || u == CupStageUnlockAuto {
		return -1
	}
	// 也接受中文标签与序号（1 起）——运营在后台里三种写法都手滑过。
	if idx := cupStageIndexOf(u); idx >= 0 {
		return idx
	}
	for i, d := range cupStageOrder {
		if d.Label == u {
			return i
		}
	}
	return -1
}

// BuildCupStages 把系列赛事归轨、排序、算状态。纯函数——测试直接喂切片。
//
// unlock 是 cup.stageUnlock 的值；非 auto 时，order ≤ 它的轨道强制 open。
func BuildCupStages(eventKey, unlock string, rows []model.Tournament, now time.Time) *CupStagesView {
	view := &CupStagesView{
		EventKey: eventKey,
		Unlock:   strings.TrimSpace(unlock),
		Stages:   []CupSeriesStage{},
	}
	forceOrder := cupStageUnlockOrder(view.Unlock)
	view.Forced = forceOrder >= 0

	buckets := map[string][]model.Tournament{}
	seen := map[string]bool{}
	for _, t := range rows {
		// 同一条赛事只归一轨；重复 id 只认第一条（分场面板与杯页两处拼过 list）。
		if seen[t.ID] {
			continue
		}
		seen[t.ID] = true
		key := CupStageKey(t.Stage)
		buckets[key] = append(buckets[key], t)
	}

	for _, def := range cupStageOrder {
		list := buckets[def.Key]
		if len(list) == 0 {
			continue
		}
		sort.SliceStable(list, func(i, j int) bool {
			if list[i].StartsAt.Equal(list[j].StartsAt) {
				return list[i].Title < list[j].Title
			}
			return list[i].StartsAt.Before(list[j].StartsAt)
		})
		first, last := list[0].StartsAt, list[0].StartsAt
		teams := 0
		for _, t := range list {
			if t.StartsAt.Before(first) {
				first = t.StartsAt
			}
			if t.StartsAt.After(last) {
				last = t.StartsAt
			}
			teams += t.MaxTeams
		}

		// 报名轨自己会开：母赛事（池子）常年 registering，运营点开一轨也立刻算开。
		// 纯时间闸不够——1 月 8 日开赛、闸在 1 月 5 日，中间三天池子明明开着报名，
		// 赛程卡却整屏 locked、杯页退回落后的老路。
		openByReg := false
		for _, t := range list {
			switch t.Status {
			case model.TStatusRegistering, model.TStatusOngoing, model.TStatusCheckin:
				openByReg = true
			}
		}

		state := CupStageStateLocked
		switch {
		case forceOrder >= def.Order:
			// 人工闸放到这轨了：还没打完就算 open，打完了转 done。
			if now.After(last) {
				state = CupStageStateDone
			} else {
				state = CupStageStateOpen
			}
		case now.After(last):
			state = CupStageStateDone
		case openByReg:
			state = CupStageStateOpen
		case !now.Before(first.Add(-cupStageOpenLead)):
			state = CupStageStateOpen
		}

		view.Stages = append(view.Stages, CupSeriesStage{
			Key: def.Key, Label: def.Label, Note: def.Note, Order: def.Order,
			State: state, Teams: teams, FirstAt: first, LastAt: last, Rows: list,
		})
	}
	return view
}

// CupStageUnlock 读人工闸（model.Setting 一行，读不到当 auto）。
func (s *Service) CupStageUnlock(eventKey string) string {
	var row model.Setting
	if err := s.DB.Where("key = ?", CupStageUnlockSetting).First(&row).Error; err != nil {
		return CupStageUnlockAuto
	}
	v := strings.TrimSpace(row.Value)
	if v == "" {
		return CupStageUnlockAuto
	}
	return v
}

// SetCupStageUnlock 写人工闸：空串 = 回到按时间自动。
func (s *Service) SetCupStageUnlock(unlock string) (string, error) {
	u := strings.TrimSpace(unlock)
	if u != "" && u != CupStageUnlockAuto && cupStageUnlockOrder(u) < 0 {
		return "", BadRequest("解锁到哪一轨？取值 auto 或 pool / qual / rep / group / winners / losers / final")
	}
	var row model.Setting
	err := s.DB.Where("key = ?", CupStageUnlockSetting).First(&row).Error
	if err != nil {
		row = model.Setting{Key: CupStageUnlockSetting, Value: u, UpdatedAt: time.Now().UTC()}
		if err := s.DB.Create(&row).Error; err != nil {
			return "", ErrFromDB(err, "写入阶段解锁失败")
		}
		return u, nil
	}
	if err := s.DB.Model(&model.Setting{}).Where("key = ?", CupStageUnlockSetting).
		Update("value", u).Error; err != nil {
		return "", ErrFromDB(err, "写入阶段解锁失败")
	}
	return u, nil
}

// CupSeriesStageView 读一届的全部阶段轨道（杯页与后台共用）。
func (s *Service) CupSeriesStageView(eventKey string) (*CupStagesView, error) {
	eventKey = strings.TrimSpace(eventKey)
	if eventKey == "" {
		eventKey = s.CupActiveEventKey()
	}
	var ts []model.Tournament
	if err := s.DB.Where("series = ?", eventKey).Order("starts_at ASC").Find(&ts).Error; err != nil {
		return nil, ErrFromDB(err, "读取系列赛事失败")
	}
	return BuildCupStages(eventKey, s.CupStageUnlock(eventKey), ts, time.Now().UTC()), nil
}

// cupEntryTournament 挑母赛事（整届报名池）：轨道 pool 里 MaxTeams 最大的那条。
// 母赛事没建就退回全系列 MaxTeams 最大的一条——320 队的池子一眼就能认出来。
func cupEntryTournament(rows []model.Tournament) *model.Tournament {
	var pick *model.Tournament
	for i := range rows {
		t := rows[i]
		if pick == nil || t.MaxTeams > pick.MaxTeams ||
			(t.MaxTeams == pick.MaxTeams && CupStageKey(t.Stage) == CupStagePool && CupStageKey(pick.Stage) != CupStagePool) {
			c := t
			pick = &c
		}
	}
	return pick
}
