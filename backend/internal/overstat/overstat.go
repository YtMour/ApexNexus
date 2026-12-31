// Package overstat 读 Overstat 导出的 CSV：认出每份是什么、互相核对、整理成算 ELO 和更新积分榜要的数据。
//
// 核对的规矩照 graphics/data.py（赛果图用的就是它）：缺东西、对不上就停下说清楚，不猜、不补数。
// 这里只处理文件内容，不碰数据库。
package overstat

import (
	"encoding/csv"
	"fmt"
	"io"
	"sort"
	"strconv"
	"strings"
)

const (
	// TeamSize 是一局上场几个人。
	TeamSize = 3
	// MaxTeams 是一个房间最多几队。
	MaxTeams = 20
	// shortSeconds：队里有 0 分局时，存活时间比队友少这么多秒，就当作那一局可能不在。
	shortSeconds = 60
)

// placementPoints 是 ALGS 名次分，只用来核对总分。
var placementPoints = [MaxTeams]int{12, 9, 7, 5, 4, 3, 3, 2, 2, 2, 1, 1, 1, 1, 1}

// File 是一份 CSV：名字只用在提示里，内容是解码后的文本。
type File struct {
	Name string `json:"name"`
	Text string `json:"text"`
}

// Team 是一支队的总成绩；Places 是各局名次（Overstat 从小到大排，没写是哪一局）。
type Team struct {
	Name   string `json:"name"`
	Score  int    `json:"score"`
	Kills  int    `json:"kills"`
	Places []int  `json:"places"`
	// ZeroGame：有没有哪一局 0 分，判断谁没打满时用。
	ZeroGame bool `json:"zeroGame"`
}

// Stats 是一名选手的数据：总表里是全场合计，单局里是那一局的。
type Stats struct {
	Score    int `json:"score"`
	Kills    int `json:"kills"`
	Damage   int `json:"damage"`
	Knocks   int `json:"knocks"`
	Assists  int `json:"assists"`
	Survival int `json:"survival"` // 秒
	Revives  int `json:"revives"`
	// DamageTaken 承受伤害、DmgDiff 净伤害（Overstat 的「Damage Taken」「Dmg. Diff」两列）。
	// 导出的 Dmg. Diff 列常常整列是 "-"，nil 就是没有。DmgDiff 缺了按
	// Damage − DamageTaken 反算（Evo Evaluator v6.0.1 的 fill_dmg_diff）；
	// 两列都没有时净伤害分位按中性算。承伤只覆盖部分局时反算会偏大，那是数据面的事。
	DamageTaken *int `json:"damageTaken,omitempty"`
	DmgDiff     *int `json:"dmgDiff,omitempty"`
}

// Player 是一名选手的全场数据。Games、Place、TeamKills 只算他上场的那几局。
type Player struct {
	ID   string `json:"id"` // Overstat 的选手编号，改名也不变
	Name string `json:"name"`
	Team string `json:"team"`
	Stats
	Games     int     `json:"games"`
	Place     float64 `json:"place"`
	TeamKills int     `json:"teamKills"`
}

// GamePlayer 是一名选手在一局里的数据。
type GamePlayer struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Team   string `json:"team"`
	Legend string `json:"legend"`
	Stats
}

// GameTeam 是一支队在一局里的名次和击杀。
type GameTeam struct {
	Name      string `json:"name"`
	Placement int    `json:"placement"`
	Kills     int    `json:"kills"`
}

// Game 是一局。
type Game struct {
	Number  int          `json:"number"`
	Teams   []GameTeam   `json:"teams"`
	Players []GamePlayer `json:"players"`
}

// Match 是整理好的一场比赛；Teams 按名次排，Games 没有每一局的 CSV 时为空。
type Match struct {
	Teams   []Team   `json:"teams"`
	Players []Player `json:"players"`
	Games   []Game   `json:"games"`
	Played  int      `json:"played"`
}

// Problem 是「导不了」的原因，直接给管理员看。
type Problem struct {
	Title string   `json:"title"`
	Items []string `json:"items"`
	// NeedGames：缺每一局的 CSV；拿不到时可以勾「按打满算」再试。
	NeedGames bool `json:"needGames"`
}

func (p *Problem) Error() string {
	return strings.Join(append([]string{p.Title}, p.Items...), "；")
}

type table struct {
	file   string
	column map[string]int
	rows   [][]string
}

// Parse 认出并核对一场比赛的全部 CSV。每一局的 CSV 按 files 里的先后当第 1、2、3…局。
// assumeFull：没有每一局的 CSV 时，把所有人都按打满算。返回的文字是要留意的事，不影响导入。
func Parse(files []File, assumeFull bool) (*Match, []string, error) {
	var teams, players *table
	var games []*table
	for _, file := range files {
		t, err := read(file)
		if err != nil {
			return nil, nil, err
		}
		switch {
		case t.has("placementArray"):
			if teams != nil {
				return nil, nil, &Problem{Title: "有两份队伍总表", Items: []string{teams.file, t.file}}
			}
			teams = t
		case t.has("Player Id") && t.has("Legends"):
			if players != nil {
				return nil, nil, &Problem{Title: "有两份选手总表", Items: []string{players.file, t.file}}
			}
			players = t
		case t.has("Player Id") && t.has("Legend"):
			games = append(games, t)
		default:
			return nil, nil, &Problem{Title: "认不出这份 CSV：" + t.file, Items: []string{"请用 Overstat 导出的原文件，导出时所有列都勾上"}}
		}
	}
	var missing []string
	if teams == nil {
		missing = append(missing, "队伍总表：Overall 旁边的 Export CSV，选 Team，所有列都勾上")
	}
	if players == nil {
		missing = append(missing, "选手总表：Overall 旁边的 Export CSV，选 Player，所有列都勾上")
	}
	if len(missing) > 0 {
		return nil, nil, &Problem{Title: "还缺文件", Items: missing}
	}

	match, notes, err := readTotals(teams, players)
	if err != nil {
		return nil, nil, err
	}
	more, err := fillGames(match, games, assumeFull)
	if err != nil {
		return nil, nil, err
	}
	return match, append(notes, more...), nil
}

func read(file File) (*table, error) {
	reader := csv.NewReader(strings.NewReader(strings.TrimPrefix(file.Text, "\ufeff")))
	reader.FieldsPerRecord = -1
	reader.LazyQuotes = true
	t := &table{file: file.Name}
	for {
		record, err := reader.Read()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, &Problem{Title: "读不了这份 CSV：" + file.Name, Items: []string{"请用 Overstat 导出的原文件"}}
		}
		if t.column == nil {
			t.column = make(map[string]int, len(record))
			for i, name := range record {
				t.column[strings.TrimSpace(name)] = i
			}
			continue
		}
		if len(record) == 1 && strings.TrimSpace(record[0]) == "" {
			continue
		}
		t.rows = append(t.rows, record)
	}
	if len(t.rows) == 0 {
		return nil, &Problem{Title: "这份 CSV 是空的：" + file.Name}
	}
	return t, nil
}

func (t *table) has(column string) bool { _, ok := t.column[column]; return ok }

func (t *table) need(columns ...string) error {
	var lost []string
	for _, column := range columns {
		if !t.has(column) {
			lost = append(lost, column)
		}
	}
	if len(lost) > 0 {
		return &Problem{Title: fmt.Sprintf("%s 少了这些列：%s", t.file, strings.Join(lost, "、")), Items: []string{"导出时把所有列都勾上"}}
	}
	return nil
}

func (t *table) text(row []string, column string) string {
	if i, ok := t.column[column]; ok && i < len(row) {
		return strings.TrimSpace(row[i])
	}
	return ""
}

func (t *table) number(row []string, column string) (int, error) {
	raw := t.text(row, column)
	value, err := strconv.Atoi(raw)
	if err != nil {
		who := t.text(row, "Player Name")
		if who == "" {
			who = t.text(row, "Team Name")
		}
		return 0, &Problem{Title: fmt.Sprintf("%s 里 %s 的「%s」不是数字：%q", t.file, who, column, raw)}
	}
	return value, nil
}

// statColumns 是总表和单局表都必须在的七列。「Damage Taken」「Dmg. Diff」不在这里：
// 老导出没有这两列，stats() 里宽容地读，缺了不报错。
var statColumns = []string{"Score", "Kills", "Damage", "Downs", "Assists", "Time", "Revives"}

// optionalInt 读可缺的列：列不存在、空、"-" 都算没有。
func (t *table) optionalInt(row []string, column string) *int {
	raw := t.text(row, column)
	if raw == "" || raw == "-" {
		return nil
	}
	value, err := strconv.Atoi(raw)
	if err != nil {
		return nil
	}
	return &value
}

func (t *table) stats(row []string) (Stats, error) {
	var values [7]int
	for i, column := range statColumns {
		value, err := t.number(row, column)
		if err != nil {
			return Stats{}, err
		}
		values[i] = value
	}
	s := Stats{Score: values[0], Kills: values[1], Damage: values[2], Knocks: values[3],
		Assists: values[4], Survival: values[5], Revives: values[6]}
	s.DamageTaken = t.optionalInt(row, "Damage Taken")
	s.DmgDiff = t.optionalInt(row, "Dmg. Diff")
	return s, nil
}

func (s Stats) plus(o Stats) Stats {
	out := Stats{Score: s.Score + o.Score, Kills: s.Kills + o.Kills, Damage: s.Damage + o.Damage,
		Knocks: s.Knocks + o.Knocks, Assists: s.Assists + o.Assists, Survival: s.Survival + o.Survival,
		Revives: s.Revives + o.Revives}
	out.DamageTaken = sumOptional(s.DamageTaken, o.DamageTaken)
	out.DmgDiff = sumOptional(s.DmgDiff, o.DmgDiff)
	return out
}

// sumOptional 把可缺的两列加起来：缺 + 有 = 有，都有 = 和。
func sumOptional(a, b *int) *int {
	if a == nil {
		return b
	}
	if b == nil {
		return a
	}
	sum := *a + *b
	return &sum
}

// String 定住 Stats 的 %v 输出：overstatFingerprint 用 %v 拼指纹，
// 不定住的话加字段、乃至指针地址都会改指纹。两个可缺列都没有时
// 和加字段之前的格式一字不差，导过的比赛不会被误判成新数据。
func (s Stats) String() string {
	core := fmt.Sprintf("%d %d %d %d %d %d %d", s.Score, s.Kills, s.Damage, s.Knocks, s.Assists, s.Survival, s.Revives)
	if s.DamageTaken == nil && s.DmgDiff == nil {
		return "{" + core + "}"
	}
	optional := func(v *int) string {
		if v == nil {
			return "-"
		}
		return strconv.Itoa(*v)
	}
	return "{" + core + " " + optional(s.DamageTaken) + " " + optional(s.DmgDiff) + "}"
}

// statsEqual 按值比两份 Stats：结构体的 != 对指针字段比的是地址，
// 逐局加出来的 totals 和总表那份地址永远不同，得逐列拆开后比。
func statsEqual(a, b Stats) bool {
	return a.Score == b.Score && a.Kills == b.Kills && a.Damage == b.Damage && a.Knocks == b.Knocks &&
		a.Assists == b.Assists && a.Survival == b.Survival && a.Revives == b.Revives &&
		optionalEqual(a.DamageTaken, b.DamageTaken) && optionalEqual(a.DmgDiff, b.DmgDiff)
}

func optionalEqual(a, b *int) bool {
	// 波 P141.3：nil（逐局表的 "-"）和 0 是一回事——总表把没人挨打的列聚合
	// 成 0，逐局表写 "-"。23732 金属杯 #1 就卡在这：五个人的逐局 Damage Taken
	// 全 "-"、总表 0，旧实现 nil ≠ ptr(0) 判成对不上，整场导入被拒。
	if a == nil || b == nil {
		return (a == nil || *a == 0) && (b == nil || *b == 0)
	}
	return *a == *b
}

// readTotals 读两份总表并互相核对。
func readTotals(teams, players *table) (*Match, []string, error) {
	if err := teams.need("Team Name", "Score", "Kills", "scoreArray", "placementArray"); err != nil {
		return nil, nil, err
	}
	if err := players.need(append([]string{"Player Name", "Player Id", "Team Name"}, statColumns...)...); err != nil {
		return nil, nil, err
	}
	match := &Match{}
	var wrong, notes []string
	known := map[string]bool{}
	for _, row := range teams.rows {
		team := Team{Name: teams.text(row, "Team Name")}
		var err error
		if team.Score, err = teams.number(row, "Score"); err != nil {
			return nil, nil, err
		}
		if team.Kills, err = teams.number(row, "Kills"); err != nil {
			return nil, nil, err
		}
		for _, raw := range strings.Split(teams.text(row, "placementArray"), ",") {
			if raw = strings.TrimSpace(raw); raw == "" {
				continue
			}
			place, err := strconv.Atoi(raw)
			if err != nil || place < 1 || place > MaxTeams {
				return nil, nil, &Problem{Title: fmt.Sprintf("%s 里 %s 的名次不对：%q", teams.file, team.Name, raw)}
			}
			team.Places = append(team.Places, place)
		}
		for _, raw := range strings.Split(teams.text(row, "scoreArray"), ",") {
			team.ZeroGame = team.ZeroGame || strings.TrimSpace(raw) == "0"
		}
		if known[team.Name] {
			wrong = append(wrong, fmt.Sprintf("队伍总表里有两支「%s」", team.Name))
		}
		known[team.Name] = true
		match.Played = max(match.Played, len(team.Places))
		match.Teams = append(match.Teams, team)
	}
	if len(match.Teams) < 2 || len(match.Teams) > MaxTeams {
		wrong = append(wrong, fmt.Sprintf("有 %d 队，要在 2 到 %d 队之间", len(match.Teams), MaxTeams))
	}

	ids := map[string]bool{}
	kills := map[string]int{}
	members := map[string]int{}
	for _, row := range players.rows {
		player := Player{ID: players.text(row, "Player Id"), Name: players.text(row, "Player Name"), Team: players.text(row, "Team Name")}
		var err error
		if player.Stats, err = players.stats(row); err != nil {
			return nil, nil, err
		}
		switch {
		case player.ID == "":
			wrong = append(wrong, fmt.Sprintf("%s 没有选手编号（Player Id）", player.Name))
		case ids[player.ID]:
			wrong = append(wrong, fmt.Sprintf("选手编号 %s（%s）出现了两次", player.ID, player.Name))
		case !known[player.Team]:
			wrong = append(wrong, fmt.Sprintf("%s 的战队「%s」不在队伍总表里：两份是不是同一场？", player.Name, player.Team))
		}
		ids[player.ID] = true
		kills[player.Team] += player.Kills
		members[player.Team]++
		match.Players = append(match.Players, player)
	}
	for i, team := range match.Teams {
		if i > 0 && match.Teams[i-1].Score < team.Score {
			wrong = append(wrong, "队伍总表不是按总分从高到低排的，请用 Overstat 导出的原文件")
		}
		if members[team.Name] > 0 && len(team.Places) == 0 {
			wrong = append(wrong, fmt.Sprintf("%s 有队员数据，却没有名次", team.Name))
		}
		if members[team.Name] == 0 && len(team.Places) > 0 {
			wrong = append(wrong, fmt.Sprintf("%s 有名次，选手总表里却没有他们的人", team.Name))
		}
		if kills[team.Name] != team.Kills {
			wrong = append(wrong, fmt.Sprintf("%s：队伍击杀 %d，队员加起来 %d，两份是不是同一次导出的？", team.Name, team.Kills, kills[team.Name]))
		}
		points := team.Kills
		for _, place := range team.Places {
			points += placementPoints[place-1]
		}
		if points != team.Score {
			notes = append(notes, fmt.Sprintf("%s 在 Overstat 上是 %d 分，按名次分加击杀算是 %d 分，可能有罚分", team.Name, team.Score, points))
		}
	}
	if len(wrong) > 0 {
		return nil, nil, &Problem{Title: "两份总表对不上", Items: wrong}
	}
	return match, notes, nil
}

// fillGames 给每个人算出打了几局、那几局的平均名次和全队击杀。
//
// 人人都打满时看总表就够了；有人没打满，要每一局的 CSV 才知道他打了哪几局。
// 没打满的人总分比全队少，但缺的那局全队 0 分时看不出来，只能看存活时间：宁可多问。
func fillGames(match *Match, games []*table, assumeFull bool) ([]string, error) {
	index := make(map[string]*Team, len(match.Teams))
	for i := range match.Teams {
		index[match.Teams[i].Name] = &match.Teams[i]
	}
	var unsure []string
	for i := range match.Teams {
		team := &match.Teams[i]
		var mine []*Player
		longest := 0
		for j := range match.Players {
			if p := &match.Players[j]; p.Team == team.Name {
				p.Games, p.TeamKills = len(team.Places), team.Kills
				for _, place := range team.Places {
					p.Place += float64(place)
				}
				p.Place /= float64(max(len(team.Places), 1))
				longest = max(longest, p.Survival)
				mine = append(mine, p)
			}
		}
		var less, maybe []string
		for _, p := range mine {
			if p.Score < team.Score {
				less = append(less, p.Name)
			} else if team.ZeroGame && p.Survival+shortSeconds <= longest {
				maybe = append(maybe, p.Name)
			}
		}
		if len(less) > 0 || len(mine) > TeamSize {
			text := fmt.Sprintf("%s 有 %d 个人上过场", team.Name, len(mine))
			if len(less) > 0 {
				text += "，" + strings.Join(less, "、") + " 没打满"
			}
			unsure = append(unsure, text)
		}
		if len(maybe) > 0 {
			unsure = append(unsure, fmt.Sprintf("%s 有一局全队 0 分，%s 的存活时间比队友少，看不出那一局在不在", team.Name, strings.Join(maybe, "、")))
		}
	}

	if len(games) == 0 {
		if len(unsure) == 0 {
			return nil, nil
		}
		if assumeFull {
			return []string{"没有每一局的 CSV，所有人都按打满算，这几队的 ELO 可能有偏差：" + strings.Join(unsure, "；")}, nil
		}
		return nil, &Problem{Title: "有人没打满，还要每一局的 CSV", NeedGames: true,
			Items: append(unsure, "每一局旁边也有 Export CSV，选 Player，所有列都勾上，一局一份")}
	}
	if len(games) != match.Played {
		return nil, &Problem{Title: fmt.Sprintf("每一局的 CSV 有 %d 份，总表里打了 %d 局", len(games), match.Played),
			Items: []string{"要么每一局都给，要么一份都不给；刚打完新的一局，两份总表也要重新导出"}}
	}

	type standing struct{ place, game int }
	ranks := map[string][]standing{}
	teamKills := map[string][]int{}
	played := map[string][]int{} // 选手编号 → 打了哪几局（从 0 数）
	totals := map[string]Stats{}
	elsewhere := map[string]bool{}
	for n, t := range games {
		if err := t.need(append([]string{"Player Name", "Player Id", "Team Name", "Legend"}, statColumns...)...); err != nil {
			return nil, err
		}
		game := Game{Number: n + 1}
		type sum struct{ kills, score, survival int }
		lobby := map[string]*sum{}
		var order []string
		for _, row := range t.rows {
			p := GamePlayer{ID: t.text(row, "Player Id"), Name: t.text(row, "Player Name"), Team: t.text(row, "Team Name"),
				Legend: strings.ToLower(t.text(row, "Legend"))}
			var err error
			if p.Stats, err = t.stats(row); err != nil {
				return nil, err
			}
			if index[p.Team] == nil {
				return nil, &Problem{Title: fmt.Sprintf("%s 里的战队「%s」不在队伍总表里", t.file, p.Team), Items: []string{"这一局是不是别场比赛的？"}}
			}
			s := lobby[p.Team]
			if s == nil {
				s = &sum{}
				lobby[p.Team] = s
				order = append(order, p.Team)
			}
			s.kills += p.Kills
			s.score = max(s.score, p.Score)
			s.survival = max(s.survival, p.Survival)
			if count := len(played[p.ID]); count > 0 && played[p.ID][count-1] == n {
				return nil, &Problem{Title: fmt.Sprintf("%s 里 %s 出现了两次", t.file, p.Name)}
			}
			played[p.ID] = append(played[p.ID], n)
			totals[p.ID] = totals[p.ID].plus(p.Stats)
			game.Players = append(game.Players, p)
		}
		// CSV 里没有名次：得分减击杀是名次分，名次分一样的看谁活得久。
		sort.SliceStable(order, func(i, j int) bool {
			a, b := lobby[order[i]], lobby[order[j]]
			if pa, pb := a.score-a.kills, b.score-b.kills; pa != pb {
				return pa > pb
			}
			return a.survival > b.survival
		})
		for i, name := range order {
			ranks[name] = append(ranks[name], standing{i + 1, n})
			if teamKills[name] == nil {
				teamKills[name] = make([]int, len(games))
			}
			teamKills[name][n] = lobby[name].kills
		}
		match.Games = append(match.Games, game)
	}

	var wrong []string
	for _, team := range match.Teams {
		if len(ranks[team.Name]) != len(team.Places) {
			wrong = append(wrong, team.Name)
		}
	}
	for _, p := range match.Players {
		if !statsEqual(totals[p.ID], p.Stats) {
			wrong = append(wrong, p.Name)
		}
		for _, n := range played[p.ID] {
			for _, g := range match.Games[n].Players {
				if g.ID == p.ID && g.Team != p.Team && !elsewhere[p.ID] {
					elsewhere[p.ID] = true
					wrong = append(wrong, p.Name)
				}
			}
		}
		delete(totals, p.ID)
	}
	for id := range totals {
		wrong = append(wrong, "选手编号 "+id)
	}
	if len(wrong) > 0 {
		sort.Strings(wrong)
		names := strings.Join(wrong[:min(len(wrong), 8)], "、")
		if len(wrong) > 8 {
			names += "……"
		}
		return nil, &Problem{Title: "每一局加起来，和两份总表对不上", Items: []string{
			fmt.Sprintf("对不上的有 %d 个：%s", len(wrong), names),
			"有没有混进别场的、同一局导了两次，或者导出总表以后又改过成绩？请重新导出"}}
	}

	// 名次以逐局行为准：总表的 placementArray 是逐局之后的累计 standings，不是该局名次，
	// 对进去之前先排序凑多重集合是旧版的猜法，猜出来 S 和平均名次全错（Last Bus 被对成
	// 11,2,7,15,12,5）。逐局名次上面已经按「得分减击杀、活得久为先」排好了，直接用。
	at := map[string]map[int]int{}
	for team, list := range ranks {
		at[team] = make(map[int]int, len(list))
		for _, s := range list {
			at[team][s.game] = s.place
		}
	}
	for i := range match.Players {
		p := &match.Players[i]
		p.Games, p.Place, p.TeamKills = len(played[p.ID]), 0, 0
		for _, n := range played[p.ID] {
			p.Place += float64(at[p.Team][n])
			p.TeamKills += teamKills[p.Team][n]
		}
		p.Place /= float64(max(p.Games, 1))
	}
	var notes []string
	for n := range match.Games {
		seen := map[int]string{}
		for _, team := range match.Teams {
			place, ok := at[team.Name][n]
			if !ok {
				continue
			}
			if other := seen[place]; other != "" {
				notes = append(notes, fmt.Sprintf("第 %d 局的第 %d 名有两支队（%s、%s），请核对", n+1, place, other, team.Name))
			}
			seen[place] = team.Name
			match.Games[n].Teams = append(match.Games[n].Teams, GameTeam{Name: team.Name, Placement: place, Kills: teamKills[team.Name][n]})
		}
		sort.SliceStable(match.Games[n].Teams, func(i, j int) bool {
			return match.Games[n].Teams[i].Placement < match.Games[n].Teams[j].Placement
		})
	}
	return notes, nil
}
