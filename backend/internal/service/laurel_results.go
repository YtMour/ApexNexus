package service

import (
	"time"

	"github.com/YtMour/ApexNexus/backend/internal/model"
	"github.com/YtMour/ApexNexus/backend/internal/scoring"
)

const laurelRounds = 6

type laurelResult struct {
	TournamentID    string
	TournamentTitle string
	Format          model.Format
	TeamID          string
	TeamName        string
	AwardedAt       time.Time
	Participants    map[string]bool
	Locked          bool
}

type laurelRound struct {
	TournamentID string
	MatchID      string
	MatchNumber  int
	FinishedAt   *time.Time
	TeamID       string
	TeamName     string
	Placement    int
	Kills        int
}

// laurelResults 按批读取赛果、出场记录和当前账号绑定，导入撤销或重新绑定后不沿用过期的授予结果。
// 选手展柜同时展示逐日金翼，后台桂冠复核只处理官方六局积分赛。
func (s *Service) laurelResults(tournamentID, userID string) ([]laurelResult, error) {
	var events []struct {
		model.Tournament
		Locked bool
	}
	// 波 P146：赛点制无条件进 OR——AdminLaurels 传 userID="" 时旧写法把逐日金翼
	// 的场全漏掉，勋章管理的面板里永远找不到手动颁发的入口。
	formats := s.DB.Where("kind = ? AND mode = ? AND format = ? AND total_matches = ?",
		model.KindOfficial, model.ModeBattleRoyale, model.FormatPoints, laurelRounds).
		Or("format = ?", model.FormatMatchPoint)
	q := s.DB.Model(&model.Tournament{}).
		Select("id, title, starts_at, format, match_point_threshold, champion_team_id, kills_cap_per_match, custom_points, access_password <> '' AS locked").
		Where("status = ?", model.TStatusFinished).Where(formats)
	if tournamentID != "" {
		q = q.Where("id = ?", tournamentID)
	}
	if userID != "" {
		q = q.Where(`id IN (
      SELECT tournament_id FROM laurel_overrides WHERE user_id = ?
      UNION ALL SELECT tournament_id FROM match_legend_picks WHERE user_id = ?
      UNION ALL SELECT i.tournament_id FROM overstat_players p
        JOIN overstat_imports i ON i.data->'players' @> jsonb_build_array(jsonb_build_object('id',p.overstat_id))
        WHERE p.user_id = ? AND i.final
    )`, userID, userID, userID)
	}
	if err := q.Order("starts_at DESC, id").Find(&events).Error; err != nil {
		return nil, ErrFromDB(err, "读取桂冠赛事失败")
	}
	if len(events) == 0 {
		return []laurelResult{}, nil
	}
	ids := make([]string, 0, len(events))
	for _, event := range events {
		ids = append(ids, event.ID)
	}

	// 和 ComputeStandings 使用相同的已确认战队与逐局名次。
	var rounds []laurelRound
	if err := s.DB.Table("matches m").
		Select("m.tournament_id, m.id AS match_id, m.match_number, m.finished_at, t.id AS team_id, t.name AS team_name, mr.placement, mr.kills").
		Joins("LEFT JOIN match_results mr ON mr.match_id=m.id AND mr.tournament_id=m.tournament_id").
		Joins("LEFT JOIN registrations r ON r.tournament_id=m.tournament_id AND r.team_id=mr.team_id AND r.status=?", model.RegConfirmed).
		Joins("LEFT JOIN teams t ON t.id=r.team_id").
		Where("m.tournament_id IN ? AND m.status = ?", ids, model.MatchCompleted).
		Scan(&rounds).Error; err != nil {
		return nil, ErrFromDB(err, "读取桂冠逐局成绩失败")
	}
	byEvent := make(map[string][]laurelRound)
	for _, r := range rounds {
		byEvent[r.TournamentID] = append(byEvent[r.TournamentID], r)
	}

	var imports []model.OverstatImport
	if err := s.DB.Select("tournament_id, final, played_at, data, teams").Where("tournament_id IN ?", ids).Find(&imports).Error; err != nil {
		return nil, ErrFromDB(err, "读取桂冠导入记录失败")
	}
	imported := make(map[string]*model.OverstatImport)
	external := make([]string, 0)
	for i := range imports {
		imp := &imports[i]
		imported[imp.TournamentID] = imp
		if imp.Data != nil {
			for _, p := range imp.Data.Players {
				external = append(external, p.ID)
			}
		}
	}
	bindings := map[string]string{}
	if len(external) > 0 {
		var players []model.OverstatPlayer
		if err := s.DB.Select("overstat_id, user_id").Where("overstat_id IN ? AND user_id IS NOT NULL", external).Find(&players).Error; err != nil {
			return nil, ErrFromDB(err, "读取桂冠选手绑定失败")
		}
		for _, p := range players {
			bindings[p.OverstatID] = p.UserID
		}
	}

	var picks []model.MatchLegendPick
	if err := s.DB.Select("tournament_id, match_id, team_id, user_id").Where("tournament_id IN ?", ids).Find(&picks).Error; err != nil {
		return nil, ErrFromDB(err, "读取桂冠出场记录失败")
	}
	byMatch := make(map[string][]model.MatchLegendPick)
	for _, p := range picks {
		byMatch[p.MatchID] = append(byMatch[p.MatchID], p)
	}

	results := make([]laurelResult, 0, len(events))
	for _, event := range events {
		if result, ok := laurelWinner(event.Tournament, byEvent[event.ID], imported[event.ID], bindings, byMatch); ok {
			result.Locked = event.Locked
			results = append(results, result)
		}
	}
	return results, nil
}

func laurelWinner(event model.Tournament, rounds []laurelRound, imp *model.OverstatImport, bindings map[string]string, picks map[string][]model.MatchLegendPick) (laurelResult, bool) {
	matchPoint := event.Format == model.FormatMatchPoint
	games := make(map[int]laurelRound)
	var finished time.Time
	var histories []scoring.TeamHistory
	index := map[string]int{}
	for _, r := range rounds {
		n := r.MatchNumber
		if n < 1 || (!matchPoint && n > laurelRounds) {
			return laurelResult{}, false
		}
		if r.TeamID == "" || r.Placement < 1 || r.Placement > 20 {
			continue
		}
		if game, ok := games[n]; ok && game.MatchID != r.MatchID {
			return laurelResult{}, false
		}
		games[n] = r
		if r.FinishedAt != nil && r.FinishedAt.After(finished) {
			finished = *r.FinishedAt
		}
		i, ok := index[r.TeamID]
		if !ok {
			i = len(histories)
			index[r.TeamID] = i
			histories = append(histories, scoring.TeamHistory{TeamID: r.TeamID, Name: r.TeamName})
		}
		histories[i].Matches = append(histories[i].Matches, scoring.TeamMatch{MatchNumber: n, Placement: r.Placement, Kills: r.Kills})
	}
	// 赛点制以实际局数计算。保留积分榜的定冠冻结，后续收工局不追加获奖选手。
	opts := scoring.Options{Rules: tournamentRules(&event), Format: scoring.FormatPoints, MaxMatches: laurelRounds}
	if matchPoint {
		opts.Format = scoring.FormatMatchPoint
		opts.MaxMatches = 0
		opts.MatchPointThreshold = event.MatchPointThreshold
	} else if len(games) != laurelRounds {
		return laurelResult{}, false
	}
	ranking := scoring.Compute(histories, opts)
	if matchPoint {
		// 手动结束或导入结算可能把总分第一记为冠军，不能据此跳过赛点判定。
		if ranking.ChampionID == "" {
			return laurelResult{}, false
		}
		finished = event.StartsAt
		if end := games[ranking.RoundsPlayed].FinishedAt; end != nil {
			finished = *end
		}
	}
	first := ranking.Rows[0]
	if event.ChampionTeamID != "" && event.ChampionTeamID != first.TeamID {
		return laurelResult{}, false
	}
	if finished.IsZero() {
		finished = event.StartsAt
	}
	winner := laurelResult{
		TournamentID: event.ID, TournamentTitle: event.Title, Format: event.Format,
		TeamID: first.TeamID, TeamName: first.Name, AwardedAt: finished, Participants: map[string]bool{},
	}

	if imp != nil {
		// 赛点冠军可以不是 Overstat 总分第一，导入数据要覆盖到夺冠局。
		data := imp.Data
		if !imp.Final || data == nil || data.Played < ranking.RoundsPlayed || len(data.Teams) == 0 {
			return laurelResult{}, false
		}
		if !matchPoint && (data.Played != laurelRounds || imp.Teams[data.Teams[0].Name] != first.TeamID) {
			return laurelResult{}, false
		}
		// 导入会把逐局结束时间写成导入时间，重导后仍应使用比赛日期。
		if !imp.PlayedAt.IsZero() {
			winner.AwardedAt = imp.PlayedAt
		}
		if len(data.Games) > 0 {
			if len(data.Games) != data.Played {
				return laurelResult{}, false
			}
			played := make(map[int]bool, len(first.Matches))
			for _, m := range first.Matches {
				played[m.MatchNumber] = true
			}
			for _, game := range data.Games {
				if matchPoint && !played[game.Number] {
					continue
				}
				for _, p := range game.Players {
					if uid := bindings[p.ID]; uid != "" && imp.Teams[p.Team] == first.TeamID {
						winner.Participants[uid] = true
					}
				}
			}
		} else {
			// 只有总表时，出场次数超过收工局数才可确认选手在定冠前或定冠局上过场。
			afterChampion := data.Played - ranking.RoundsPlayed
			for _, p := range data.Players {
				if uid := bindings[p.ID]; uid != "" && p.Games > afterChampion && imp.Teams[p.Team] == first.TeamID {
					winner.Participants[uid] = true
				}
			}
		}
	} else {
		// 手动录分只认该队有成绩的一局中裁判记录的选手，不能从报名阵容或现队籍推断。
		for _, game := range first.Matches {
			for _, p := range picks[games[game.MatchNumber].MatchID] {
				if p.TournamentID == event.ID && p.TeamID == first.TeamID && p.UserID != "" {
					winner.Participants[p.UserID] = true
				}
			}
		}
	}
	return winner, true
}
