package service

// 合作赛事总积分榜 + 晋级操作（波 P121）。
//
// 口径：一个系列（tournaments.series = eventKey）下所有赛事各跑一遍
// ComputeStandings（它只认 confirmed 报名 + match_results），按队跨场累计
// 积分/击杀/局数/最佳名次；再和 cup_entries（甲方名单单）按 BuiltTeamID 对齐，
// 名单单上的队伍即使一场没打也占一行（0 分），方便看「谁还没上场」。
//
// 晋级不建新表——阶段就写在名单单上（cup_entries.advance_stage），
// 名单单本来就是 320 队的旅程台账：collected → provisioned → 各晋级阶段。

import (
	"sort"
	"strings"
	"time"

	"github.com/YtMour/ApexNexus/backend/internal/model"
)

// CupAdvanceStages 是后台可选的晋级阶段（顺序即展示顺序）。
var CupAdvanceStages = []struct{ Value, Label string }{
	{"top4", "海选前4保送"},
	{"wildcard16", "总榜前16补位"},
	{"round2", "海选轮2"},
	{"final40", "40强"},
	{"groupAB", "A/B 分组"},
	{"final20", "决赛20强"},
}

// CupTRow 是单场赛事积分榜的一行（从 scoring.Row 裁掉逐局明细——
// 系列榜要展示 25 场，逐局明细太重）。
type CupTRow struct {
	Rank    int    `json:"rank"`
	TeamID  string `json:"teamId"`
	Name    string `json:"name"`
	Tag     string `json:"tag"`
	LogoURL string `json:"logoUrl"`
	Points  int    `json:"points"`
	Kills   int    `json:"kills"`
	Rounds  int    `json:"rounds"`
}

// CupTournamentStanding 是系列里一场赛事的积分榜块。
type CupTournamentStanding struct {
	ID       string    `json:"id"`
	Title    string    `json:"title"`
	Stage    string    `json:"stage"`
	Status   string    `json:"status"`
	StartsAt time.Time `json:"startsAt"`
	Rounds   int       `json:"rounds"`
	Rows     []CupTRow `json:"rows"`
}

// CupPerTournament 是总榜一行里某场的名次快照。
type CupPerTournament struct {
	TournamentID string `json:"tournamentId"`
	Title        string `json:"title"`
	Rank         int    `json:"rank"`
	Points       int    `json:"points"`
	Kills        int    `json:"kills"`
}

// CupSeriesRow 是总积分榜的一行（按队跨场累计）。
type CupSeriesRow struct {
	Rank    int    `json:"rank"`
	TeamID  string `json:"teamId"`
	Name    string `json:"name"`
	Tag     string `json:"tag"`
	LogoURL string `json:"logoUrl"`
	Points  int    `json:"points"`
	Kills   int    `json:"kills"`
	Rounds  int    `json:"rounds"`
	// Tournaments 是有成绩的场次数；BestRank 是各场名次的最好值（0 = 没打过）。
	Tournaments int `json:"tournaments"`
	BestRank    int `json:"bestRank"`
	// PerTournament 只收有成绩的场次（Rounds > 0），按赛事时间序。
	PerTournament []CupPerTournament `json:"perTournament"`
	// Entry* 来自名单单对齐：没开通过/不在名单的为空。
	EntryID      string     `json:"entryId"`
	EntryStatus  string     `json:"entryStatus"`
	AdvanceStage string     `json:"advanceStage"`
	AdvancedAt   *time.Time `json:"advancedAt"`
}

// CupSeriesStandingsView 是总积分榜响应。
type CupSeriesStandingsView struct {
	EventKey    string                  `json:"eventKey"`
	Tournaments []CupTournamentStanding `json:"tournaments"`
	Rows        []CupSeriesRow          `json:"rows"`
	EntryTotal  int                     `json:"entryTotal"`
	ScoredTeams int                     `json:"scoredTeams"`
}

type cupAgg struct {
	TeamID      string
	Name        string
	Tag         string
	LogoURL     string
	Points      int
	Kills       int
	Rounds      int
	Tournaments int
	BestRank    int
	Per         []CupPerTournament
}

// CupSeriesStandings 聚合一个系列的总积分榜。
func (s *Service) CupSeriesStandings(eventKey string) (*CupSeriesStandingsView, error) {
	eventKey = strings.TrimSpace(eventKey)
	if eventKey == "" {
		eventKey = s.CupActiveEventKey()
	}

	var ts []model.Tournament
	if err := s.DB.Where("series = ?", eventKey).
		Order("starts_at ASC").Find(&ts).Error; err != nil {
		return nil, ErrFromDB(err, "读取系列赛事失败")
	}

	var entries []model.CupEntry
	if err := s.DB.Where("event_key = ? AND built_team_id <> ''", eventKey).
		Find(&entries).Error; err != nil {
		return nil, ErrFromDB(err, "读取名单单失败")
	}
	entryByTeam := make(map[string]*model.CupEntry, len(entries))
	for i := range entries {
		entryByTeam[entries[i].BuiltTeamID] = &entries[i]
	}

	view := &CupSeriesStandingsView{EventKey: eventKey, EntryTotal: len(entries)}
	aggByTeam := make(map[string]*cupAgg)
	// 名单单上的队先占位（哪怕一场没打），保证 320 队台账完整。
	for _, e := range entries {
		aggByTeam[e.BuiltTeamID] = &cupAgg{TeamID: e.BuiltTeamID}
	}

	for i := range ts {
		t := &ts[i]
		if t.Status == model.TStatusCancelled {
			continue
		}
		standings, err := s.ComputeStandings(t.ID)
		if err != nil {
			return nil, err
		}
		block := CupTournamentStanding{
			ID: t.ID, Title: t.Title, Stage: t.Stage,
			Status: string(t.Status), StartsAt: t.StartsAt,
		}
		if standings != nil {
			block.Rounds = standings.RoundsPlayed
			for _, r := range standings.Rows {
				block.Rows = append(block.Rows, CupTRow{
					Rank: r.Rank, TeamID: r.TeamID, Name: r.Name, Tag: r.Tag,
					LogoURL: r.LogoURL, Points: r.TotalPoints, Kills: r.TotalKills, Rounds: r.Rounds,
				})
				if r.Rounds <= 0 {
					continue // 没录分的队不产生成绩行（同 loadPointsSnapshot 的口径）
				}
				a := aggByTeam[r.TeamID]
				if a == nil {
					a = &cupAgg{TeamID: r.TeamID}
					aggByTeam[r.TeamID] = a
				}
				if a.Name == "" {
					a.Name, a.Tag, a.LogoURL = r.Name, r.Tag, r.LogoURL
				}
				a.Points += r.TotalPoints
				a.Kills += r.TotalKills
				a.Rounds += r.Rounds
				a.Tournaments++
				if a.BestRank == 0 || r.Rank < a.BestRank {
					a.BestRank = r.Rank
				}
				a.Per = append(a.Per, CupPerTournament{
					TournamentID: t.ID, Title: t.Title,
					Rank: r.Rank, Points: r.TotalPoints, Kills: r.TotalKills,
				})
			}
		}
		view.Tournaments = append(view.Tournaments, block)
	}

	rows := make([]CupSeriesRow, 0, len(aggByTeam))
	scored := 0
	for teamID, a := range aggByTeam {
		// 波 P126.8:nil slice 序列化是 null,前端 r.perTournament.length 直接炸页——空集也给 []。
		if a.Per == nil {
			a.Per = []CupPerTournament{}
		}
		row := CupSeriesRow{
			TeamID: teamID, Name: a.Name, Tag: a.Tag, LogoURL: a.LogoURL,
			Points: a.Points, Kills: a.Kills, Rounds: a.Rounds,
			Tournaments: a.Tournaments, BestRank: a.BestRank, PerTournament: a.Per,
		}
		if e := entryByTeam[teamID]; e != nil {
			row.EntryID, row.EntryStatus = e.ID, string(e.Status)
			row.AdvanceStage, row.AdvancedAt = e.AdvanceStage, e.AdvancedAt
		}
		if a.Tournaments > 0 {
			scored++
		}
		rows = append(rows, row)
	}
	sort.Slice(rows, func(i, j int) bool {
		if rows[i].Points != rows[j].Points {
			return rows[i].Points > rows[j].Points
		}
		if rows[i].BestRank != rows[j].BestRank {
			return rows[i].BestRank > 0 && (rows[j].BestRank == 0 || rows[i].BestRank < rows[j].BestRank)
		}
		return rows[i].Name < rows[j].Name
	})
	for i := range rows {
		rows[i].Rank = i + 1
	}
	view.Rows = rows
	view.ScoredTeams = scored
	return view, nil
}

// CupAdvanceInput 是批量晋级入参：stage 空串 = 清除晋级标记。
type CupAdvanceInput struct {
	IDs   []string `json:"ids"`
	Stage string   `json:"stage"`
}

// AdvanceCupEntries 批量设置名单单的晋级阶段。
func (s *Service) AdvanceCupEntries(in CupAdvanceInput) (int64, error) {
	seen := map[string]bool{}
	ids := make([]string, 0, len(in.IDs))
	for _, id := range in.IDs {
		id = strings.TrimSpace(id)
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		ids = append(ids, id)
	}
	if len(ids) == 0 {
		return 0, BadRequest("要晋级哪些名单单？")
	}
	stage := strings.TrimSpace(in.Stage)
	if stage != "" && len([]rune(stage)) > 24 {
		return 0, BadRequest("晋级阶段最多 24 字")
	}
	updates := map[string]any{"advance_stage": stage}
	if stage != "" {
		updates["advanced_at"] = time.Now().UTC()
	} else {
		updates["advanced_at"] = nil
	}
	res := s.DB.Model(&model.CupEntry{}).Where("id IN ?", ids).Updates(updates)
	if res.Error != nil {
		return 0, ErrFromDB(res.Error, "更新晋级状态失败")
	}
	return res.RowsAffected, nil
}
