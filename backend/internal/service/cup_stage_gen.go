package service

// 杯赛阶段赛事的按需生成与届次通用化（波 P146）。
//
// 两个病：
//
//  1. **一次生成 27 条**。旧口径是「建好母赛事，点一次生成整届系列」——
//     海选 16 + 复赛 4 + 分组 2 + 淘汰 3 + 决赛 1 全建出来，1 月 8 日开打之前
//     26 条子赛事就躺在库里。赛制一改（房数、天数、保送名额）就得删了重建，
//     而删的时候报名与赛果已经挂上去了。
//     改成**按轨生成**：报名池先建，海选几房几房点出来，海选打完抽完签、
//     晋级名单出来，再点复赛 4 房；分组、淘汰、决赛同理。一轨一轨长出来，
//     杯赛管理的阶段轨道面板正好一轨一个按钮。
//
//  2. **生成器长在前端**。`planSeries()` 在 CupSeasons.tsx 里，用浏览器本地
//     时间拼 startsAt —— P145.8 那个 8 小时时区坑就是这么来的（TZ=UTC 的
//     环境里 setHours(19,30) 变成 19:30Z）。现在生成挪到后端，时间一律 UTC，
//     前端只传参数。
//
// 届次通用化：`CupEventKey` 那个常量原来是「世界尽头杯」写死的。一届杯赛一个
// series key，后台设 `cup.eventKey` 指出**当前届**，杯页与所有杯赛端点的
// eventKey 缺省都读它——第二届时改一个设置就行，不用改代码。

import (
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/YtMour/ApexNexus/backend/internal/model"
)

// 一轨的默认房容量与开赛钟点（UTC）。大逃杀一张图 20 队。
const (
	cupDefaultRoomCap  = 20
	cupDefaultUTCHour  = 11 // 北京 19:00 / 19:30 那两场都在这个钟点附近
	cupDefaultUTCMin   = 30
	cupLosersRounds    = 2 // 败者组固定两轮
	cupWinnersTrackKey = CupStageWinners
)

const (
	// SettingCupEventKey 是「当前届」的 series key（空 = CupEventKey 常量）。
	SettingCupEventKey = "cup.eventKey"
)

const roomLetters = "ABCDEFGH"

// roomLetter 取第 i 个房号字母，超出字母表就退成数字。
func roomLetter(i int) string {
	if i < 0 || i >= len(roomLetters) {
		return fmt.Sprintf("%d", i+1)
	}
	return string(roomLetters[i])
}

// CupStageGenerateInput 是「生成一轨」的入参。
type CupStageGenerateInput struct {
	EventKey string `json:"eventKey"`
	// Track 是轨道键：qual / rep / group / winners / losers / final。
	Track string `json:"track"`
	// Days / Rooms：海选是「几天 × 每天几房」；复赛与分组是「几个房 / 几组」；
	// 淘汰与决赛忽略这两个。
	Days  int `json:"days"`
	Rooms int `json:"rooms"`
	// StartsAt 是该轨**首场**开赛时间（UTC）。零值 = 报名池开赛时间。
	StartsAt time.Time `json:"startsAt"`
	// Hour / Minute 是开赛钟点（UTC），零值走默认。
	Hour   int `json:"hour"`
	Minute int `json:"minute"`
	// MaxTeams 是单场容量，0 = 20。
	MaxTeams int `json:"maxTeams"`
	// Format / Map 落到每条子赛事上。
	Format string `json:"format"`
	Map    string `json:"map"`
	// Advance 是「每房前 N 名直晋」，只写进描述给运营看。
	Advance int `json:"advance"`
	// Force 带上就覆盖已存在同 stage 的场次（改时间 / 改地图用）。
	Force bool `json:"force"`
}

// CupStageCreated 是生成出来的一条。
type CupStageCreated struct {
	Title    string    `json:"title"`
	Stage    string    `json:"stage"`
	StartsAt time.Time `json:"startsAt"`
	ID       string    `json:"id"`
}

// CupStageGenerateResult 是结果。
type CupStageGenerateResult struct {
	EventKey string            `json:"eventKey"`
	Track    string            `json:"track"`
	Created  []CupStageCreated `json:"created"`
	// Skipped 是同 stage 已存在的（幂等：不重建，只报给你看）。
	Skipped []string         `json:"skipped"`
	Pool    *CupStageCreated `json:"pool,omitempty"`
	// Updated 是「覆盖已存在」就地改掉的场次（不是新建）。
	Updated []CupStageCreated `json:"updated,omitempty"`
}

// cupPlan 是一轨要生成的 (stage 文案, 标题后缀, 第几天) 清单。
type cupPlan struct {
	stage  string
	suffix string
	day    int
}

// cupTrackPlan 按轨道键摊开要生成哪些场次。纯函数——测试直接喂轨道键。
func cupTrackPlan(track string, p CupStageGenerateInput) []cupPlan {
	days, rooms := p.Days, p.Rooms
	if rooms <= 0 {
		rooms = 4
	}
	if days <= 0 {
		days = 1
	}
	out := []cupPlan{}
	switch track {
	case CupStageQual:
		for d := 0; d < days; d++ {
			for r := 0; r < rooms; r++ {
				letter := roomLetter(r)
				out = append(out, cupPlan{
					stage:  fmt.Sprintf("海选 · 第%d天 · %s房", d+1, letter),
					suffix: fmt.Sprintf("海选 第%d天 %s房", d+1, letter),
					day:    d,
				})
			}
		}
	case CupStageRep:
		for r := 0; r < rooms; r++ {
			letter := roomLetter(r)
			out = append(out, cupPlan{
				stage:  fmt.Sprintf("海选复赛 · %s房", letter),
				suffix: fmt.Sprintf("海选复赛 %s房", letter),
				day:    0,
			})
		}
	case CupStageGroup:
		for r := 0; r < rooms; r++ {
			letter := roomLetter(r)
			out = append(out, cupPlan{
				stage:  fmt.Sprintf("胜败分组 · %s组", letter),
				suffix: fmt.Sprintf("胜败分组 %s组", letter),
				day:    0,
			})
		}
	case CupStageWinners:
		out = append(out, cupPlan{stage: "淘汰赛 · 胜者组", suffix: "淘汰赛 胜者组", day: 0})
	case CupStageLosers:
		rounds := cupLosersRounds
		for r := 0; r < rounds; r++ {
			name := "首轮"
			if r == 1 {
				name = "次轮"
			}
			out = append(out, cupPlan{
				stage:  fmt.Sprintf("淘汰赛 · 败者组%s", name),
				suffix: fmt.Sprintf("淘汰赛 败者组%s", name),
				day:    r,
			})
		}
	case CupStageFinal:
		out = append(out, cupPlan{stage: "总决赛", suffix: "总决赛", day: 0})
	}
	return out
}

// cupTrackNote 是写进描述的那句话（运营看的就是它）。
func cupTrackNote(track string, p CupStageGenerateInput, rooms int) string {
	advance := p.Advance
	switch track {
	case CupStageQual:
		if advance <= 0 {
			advance = 4
		}
		return fmt.Sprintf("共 %d 天 × %d 房 = %d 房，每房 %d 队，每房前 %d 名直晋",
			p.Days, rooms, p.Days*rooms, cupDefaultRoomCap, advance)
	case CupStageRep:
		return fmt.Sprintf("共 %d 房 × %d 队，每房取前 10 名晋级", rooms, cupDefaultRoomCap)
	case CupStageGroup:
		return fmt.Sprintf("共 %d 组，前 10 名进胜者组", rooms)
	case CupStageWinners:
		return "胜者组一场，前 10 名直进总决赛"
	case CupStageLosers:
		return "败者组两轮，逐轮捞回决赛席位"
	case CupStageFinal:
		return "20 队从零起分，先到赛点即夺冠"
	}
	return ""
}

// CupStageGenerate 生成一轨的场次（幂等：同 series + 同 stage 已存在就跳过）。
// actor 是操作人 id，落到 tournament.created_by 上——组织者权限那条链要用。
func (s *Service) CupStageGenerate(actor string, in CupStageGenerateInput) (*CupStageGenerateResult, error) {
	eventKey := strings.TrimSpace(in.EventKey)
	if eventKey == "" {
		eventKey = s.CupActiveEventKey()
	}
	track := strings.TrimSpace(in.Track)
	if cupStageIndexOf(track) < 0 || track == CupStagePool {
		return nil, BadRequest("生成哪一轨？取值 qual / rep / group / winners / losers / final")
	}

	var ts []model.Tournament
	if err := s.DB.Where("series = ?", eventKey).Order("starts_at ASC").Find(&ts).Error; err != nil {
		return nil, ErrFromDB(err, "读取系列赛事失败")
	}
	pool := cupEntryTournament(ts)
	if pool == nil {
		return nil, BadRequest("这一届还没有报名池——先建母赛事（阶段留空、名额给整届规模）")
	}

	plans := cupTrackPlan(track, in)
	if len(plans) == 0 {
		return nil, BadRequest("这一轨没有可生成的场次——检查天数与房数")
	}

	// stage → 已存在的那条。幂等判定与「覆盖已存在」都看它。
	exists := map[string]*model.Tournament{}
	// touched 是本轮已经处理过的 stage（新建或覆盖），防止同轨重复。
	touched := map[string]bool{}
	for i := range ts {
		stage := strings.TrimSpace(ts[i].Stage)
		if stage == "" {
			continue
		}
		exists[stage] = &ts[i]
	}

	hour, minute := in.Hour, in.Minute
	if hour <= 0 {
		hour = cupDefaultUTCHour
	}
	if minute <= 0 {
		minute = cupDefaultUTCMin
	}
	cap := in.MaxTeams
	if cap <= 0 {
		cap = cupDefaultRoomCap
	}
	format := strings.TrimSpace(in.Format)
	if format == "" {
		format = string(model.FormatPoints)
	}
	// 起点：显式传了就用，否则跟母赛事同一天同钟点。
	start := in.StartsAt
	if start.IsZero() {
		start = pool.StartsAt.UTC()
		start = time.Date(start.Year(), start.Month(), start.Day(), hour, minute, 0, 0, time.UTC)
	}
	prefix := strings.TrimSpace(pool.Title)
	rooms := in.Rooms
	if rooms <= 0 {
		rooms = 4
	}
	days := in.Days
	if days <= 0 {
		days = 1
	}
	note := cupTrackNote(track, in, rooms)
	// 这两个在循环里用，提到外面免得每轮重建地址。
	mapPool := strings.TrimSpace(in.Map)
	sixMatches := 6

	result := &CupStageGenerateResult{
		EventKey: eventKey, Track: track,
		Created: []CupStageCreated{}, Skipped: []string{},
		Pool: &CupStageCreated{Title: pool.Title, Stage: pool.Stage, StartsAt: pool.StartsAt, ID: pool.ID},
	}

	for _, p := range plans {
		at := start.Add(time.Duration(p.day) * 24 * time.Hour)
		title := prefix
		if prefix != "" {
			title = prefix + " · " + p.suffix
		} else {
			title = p.suffix
		}
		if hit := exists[p.stage]; hit != nil {
			if !in.Force {
				result.Skipped = append(result.Skipped, p.stage)
				continue
			}
			// 覆盖 = 就地改，不重建。重建会连 slug 与报名一起换掉，
			// 而报名（抽签结果）挂在 tournament_id 上——重建等于把抽好的房清空。
			view, err := s.UpdateTournament(actor, hit.ID, TournamentPatch{
				Title:        &title,
				Description:  &note,
				StartsAt:     &at,
				MaxTeams:     &cap,
				Format:       &format,
				Map:          &mapPool,
				TotalMatches: &sixMatches,
			})
			if err != nil {
				return nil, err
			}
			result.Updated = append(result.Updated, CupStageCreated{
				Title: view.Title, Stage: p.stage, StartsAt: at, ID: view.ID,
			})
			continue
		}
		// 走 CreateTournament 那条正路，不自己插行：slug 生成、模式白名单、
		// maxTeams 分档、缓存失效全在里面。前端生成器时代那些 400（波 P145.5.2
		// 的五个枚举坑）本质就是绕过了这层校验。
		reveal := 0
		mode := RegModeDeadline
		view, err := s.CreateTournament(actor, CreateTournamentInput{
			Title:       title,
			Description: note,
			StartsAt:    at,
			Kind:        string(model.KindOfficial),
			Mode:        string(model.ModeBattleRoyale),
			TeamSize:    3,
			MaxTeams:    cap,
			// 子赛事不开放公开报名——队靠抽签 / 分场塞进去。名额给满是为了
			// 后台 adminRegisterTeam 那条路不受限。
			PublicTeamSlots:     cap,
			EntryMode:           EntryTeams,
			RevealLeadHours:     &reveal,
			Format:              format,
			TotalMatches:        6,
			MatchPointThreshold: 50,
			Map:                 strings.TrimSpace(in.Map),
			RegistrationMode:    &mode,
			// 子赛事的队靠抽签 / 分场塞进去，审核由母赛事那道负责
			// （波 P146：队报进池子时审一次战队与队员，后面复用结论）。
			ReviewRequired: false,
			RewardType:     string(model.RewardTypeNone),
			Series:         eventKey,
			Stage:          p.stage,
		})
		if err != nil {
			return nil, err
		}
		touched[p.stage] = true
		result.Created = append(result.Created, CupStageCreated{
			Title: title, Stage: p.stage, StartsAt: at, ID: view.ID,
		})
	}
	sort.Slice(result.Created, func(i, j int) bool {
		return result.Created[i].StartsAt.Before(result.Created[j].StartsAt)
	})
	return result, nil
}

// CupSeriesInfo 是一届杯赛的概览（后台「本届」下拉与阶段轨道面板用）。
type CupSeriesInfo struct {
	EventKey string `json:"eventKey"`
	// Title 取报名池的标题；没有池子就退回场次最多的那条的标题前缀。
	Title string `json:"title"`
	// PoolID 是报名池（母赛事）。
	PoolID    string `json:"poolId"`
	PoolTitle string `json:"poolTitle"`
	// Capacity 是报名池名额（整届规模）。
	Capacity int `json:"capacity"`
	Total    int `json:"total"`
	// Current 是不是当前届。
	Current bool `json:"current"`
	// Tracks 是各轨场次数（key → 数量）。
	Tracks map[string]int `json:"tracks"`
	// FirstAt / LastAt 是整届首末开赛时间。
	FirstAt time.Time `json:"firstAt"`
	LastAt  time.Time `json:"lastAt"`
}

// CupSeriesList 列出库里所有届（tournaments.series 去重）+ 各自构成。
func (s *Service) CupSeriesList() ([]CupSeriesInfo, error) {
	var ts []model.Tournament
	if err := s.DB.Where("series <> ''").Order("starts_at ASC").Find(&ts).Error; err != nil {
		return nil, ErrFromDB(err, "读取系列赛事失败")
	}
	current := s.CupActiveEventKey()
	byKey := map[string]*CupSeriesInfo{}
	order := []string{}
	for _, t := range ts {
		key := strings.TrimSpace(t.Series)
		if key == "" {
			continue
		}
		info := byKey[key]
		if info == nil {
			info = &CupSeriesInfo{EventKey: key, Tracks: map[string]int{}, Current: key == current}
			byKey[key] = info
			order = append(order, key)
		}
		info.Total++
		info.Tracks[CupStageKey(t.Stage)]++
		if info.FirstAt.IsZero() || t.StartsAt.Before(info.FirstAt) {
			info.FirstAt = t.StartsAt
		}
		if t.StartsAt.After(info.LastAt) {
			info.LastAt = t.StartsAt
		}
		if CupStageKey(t.Stage) == CupStagePool && t.MaxTeams > info.Capacity {
			info.PoolID = t.ID
			info.PoolTitle = t.Title
			info.Capacity = t.MaxTeams
			info.Title = t.Title
		}
	}
	out := make([]CupSeriesInfo, 0, len(order))
	for _, key := range order {
		info := byKey[key]
		if info.Title == "" {
			// 没有池子：标题取第一条的（多半就是母赛事被填了阶段）。
			for _, t := range ts {
				if strings.TrimSpace(t.Series) == key {
					info.Title = t.Title
					break
				}
			}
		}
		out = append(out, *info)
	}
	return out, nil
}

// CupActiveEventKey 是当前届的 series key：设置里没设就落 CupEventKey 常量。
func (s *Service) CupActiveEventKey() string {
	var row model.Setting
	if err := s.DB.Where("key = ?", SettingCupEventKey).First(&row).Error; err != nil {
		return CupEventKey
	}
	if v := strings.TrimSpace(row.Value); v != "" {
		return v
	}
	return CupEventKey
}

// SetCupActiveEventKey 切当前届。
func (s *Service) SetCupActiveEventKey(eventKey string) (string, error) {
	key := strings.TrimSpace(eventKey)
	if key == "" {
		key = CupEventKey
	}
	if len(key) > 48 {
		return "", BadRequest("系列标识最长 48 字")
	}
	var row model.Setting
	err := s.DB.Where("key = ?", SettingCupEventKey).First(&row).Error
	if err != nil {
		row = model.Setting{Key: SettingCupEventKey, Value: key, UpdatedAt: time.Now().UTC()}
		if err := s.DB.Create(&row).Error; err != nil {
			return "", ErrFromDB(err, "写入当前届失败")
		}
		return key, nil
	}
	if err := s.DB.Model(&model.Setting{}).Where("key = ?", SettingCupEventKey).
		Update("value", key).Error; err != nil {
		return "", ErrFromDB(err, "写入当前届失败")
	}
	return key, nil
}
