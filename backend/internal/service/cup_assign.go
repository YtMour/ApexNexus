package service

// 合作赛事分场（波 P122）。
//
// 分场不建新表：**一次分配 = 一条 confirmed 报名**。registrations 本来就是
// 「这支队在这场赛事里」的唯一事实，总积分榜、ComputeStandings、杯页报名
// 全读它——分场再立一张表就是第二事实源，迟早对不上。
//
// 三块：
//   · CupAssignments —— 池子（已开通的名单单 + 各自分到场次）× 场次列
//     （每场 20 队容量 + 已分名单），后台一页看全。
//   · AssignCupTeams / UnassignCupTeams —— 批量分场/撤场，容量校验。
//   · GenerateCupQualifiers —— 「生成 80 队名单」：每场海选前 4 标 top4，
//     总积分榜前 16 里没保送过的标 wildcard16（补位）。

import (
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/YtMour/ApexNexus/backend/internal/model"
)

// CupAssignTeam 是场次列里的一支队。
type CupAssignTeam struct {
	EntryID  string `json:"entryId"`
	TeamID   string `json:"teamId"`
	Name     string `json:"name"`
	Tag      string `json:"tag"`
	Rank     int    `json:"rank"`
	Advance  string `json:"advanceStage"`
	Captain  string `json:"captain"`
	CaptainU string `json:"captainUsername"`
}

// CupAssignTournament 是一个场次列。
type CupAssignTournament struct {
	ID       string          `json:"id"`
	Title    string          `json:"title"`
	Stage    string          `json:"stage"`
	Status   string          `json:"status"`
	Capacity int             `json:"capacity"`
	Teams    []CupAssignTeam `json:"teams"`
}

// CupPoolEntry 是池子里的一条名单单。
type CupPoolEntry struct {
	EntryID      string   `json:"entryId"`
	TeamID       string   `json:"teamId"`
	TeamName     string   `json:"teamName"`
	Tag          string   `json:"tag"`
	Status       string   `json:"entryStatus"`
	AdvanceStage string   `json:"advanceStage"`
	Captain      string   `json:"captainNick"`
	CaptainUser  string   `json:"captainUsername"`
	// Assigned 是这条名单单当前所在的场次数列标题（跨场都算已分）。
	Assigned []string `json:"assigned"`
}

// CupAssignView 是分场面板响应。
type CupAssignView struct {
	EventKey    string                `json:"eventKey"`
	Tournaments []CupAssignTournament `json:"tournaments"`
	Pool        []CupPoolEntry        `json:"pool"`
}

// CupAssignments 读分场面板：池子 = eventKey 下所有已开通（built_team_id 非空）
// 的名单单；场次列 = 系列里每场的 confirmed 报名。
func (s *Service) CupAssignments(eventKey string) (*CupAssignView, error) {
	eventKey = strings.TrimSpace(eventKey)
	if eventKey == "" {
		eventKey = s.CupActiveEventKey()
	}

	var ts []model.Tournament
	if err := s.DB.Where("series = ?", eventKey).
		Order("starts_at ASC").Find(&ts).Error; err != nil {
		return nil, ErrFromDB(err, "读取系列赛事失败")
	}
	tIDs := make([]string, 0, len(ts))
	titleOf := map[string]string{}
	for _, t := range ts {
		tIDs = append(tIDs, t.ID)
		titleOf[t.ID] = t.Title
	}

	// 池子：名单单 + 队长账号用户名（导出分发清单同源）。
	var entries []model.CupEntry
	if err := s.DB.Where("event_key = ? AND built_team_id <> ''", eventKey).
		Order("team_name ASC").Find(&entries).Error; err != nil {
		return nil, ErrFromDB(err, "读取名单单失败")
	}
	captainUser := map[string]string{}
	if len(entries) > 0 {
		teamIDs := make([]string, 0, len(entries))
		for _, e := range entries {
			teamIDs = append(teamIDs, e.BuiltTeamID)
		}
		var members []model.TeamMember
		if err := s.DB.Preload("User").
			Where("team_id IN ? AND role = ?", teamIDs, model.MemberCaptain).
			Find(&members).Error; err != nil {
			return nil, ErrFromDB(err, "读取队长失败")
		}
		for _, m := range members {
			if m.User != nil {
				captainUser[m.TeamID] = m.User.Username
			}
		}
	}

	// 每场的 confirmed 报名 + 名次（名次来自系列总榜，复用一遍）。
	standings, err := s.CupSeriesStandings(eventKey)
	if err != nil {
		return nil, err
	}
	rankOf := map[string]map[string]int{} // tournamentID → teamID → rank
	for _, tb := range standings.Tournaments {
		for _, r := range tb.Rows {
			if rankOf[tb.ID] == nil {
				rankOf[tb.ID] = map[string]int{}
			}
			rankOf[tb.ID][r.TeamID] = r.Rank
		}
	}
	entryStage := map[string]string{} // entryID → advanceStage
	for _, r := range standings.Rows {
		if r.EntryID != "" {
			entryStage[r.EntryID] = r.AdvanceStage
		}
	}

	type regRow struct {
		TournamentID string
		TeamID       string
	}
	var regs []regRow
	if len(tIDs) > 0 {
		if err := s.DB.Model(&model.Registration{}).
			Select("tournament_id", "team_id").
			Where("tournament_id IN ? AND status = ?", tIDs, model.RegConfirmed).
			Find(&regs).Error; err != nil {
			return nil, ErrFromDB(err, "读取报名失败")
		}
	}
	regByTournament := map[string][]regRow{}
	assignedByTeam := map[string][]string{}
	for _, r := range regs {
		regByTournament[r.TournamentID] = append(regByTournament[r.TournamentID], r)
		assignedByTeam[r.TeamID] = append(assignedByTeam[r.TeamID], titleOf[r.TournamentID])
	}

	entryByTeam := map[string]*model.CupEntry{}
	for i := range entries {
		entryByTeam[entries[i].BuiltTeamID] = &entries[i]
	}

	view := &CupAssignView{EventKey: eventKey}
	for _, t := range ts {
		col := CupAssignTournament{
			ID: t.ID, Title: t.Title, Stage: t.Stage,
			Status: string(t.Status), Capacity: t.MaxTeams,
			Teams: []CupAssignTeam{},
			}
		for _, r := range regByTournament[t.ID] {
			e := entryByTeam[r.TeamID]
			row := CupAssignTeam{TeamID: r.TeamID, Rank: rankOf[t.ID][r.TeamID]}
			if e != nil {
				row.EntryID = e.ID
				row.Name, row.Tag = e.TeamName, e.TeamTag
				row.Advance = e.AdvanceStage
				row.Captain = e.CaptainNick
				row.CaptainU = captainUser[e.BuiltTeamID]
			}
			col.Teams = append(col.Teams, row)
		}
		view.Tournaments = append(view.Tournaments, col)
	}

	for _, e := range entries {
		pool := CupPoolEntry{
			EntryID: e.ID, TeamID: e.BuiltTeamID, TeamName: e.TeamName, Tag: e.TeamTag,
			Status: string(e.Status), AdvanceStage: e.AdvanceStage, Captain: e.CaptainNick,
			CaptainUser: captainUser[e.BuiltTeamID],
		}
		if titles := assignedByTeam[e.BuiltTeamID]; len(titles) > 0 {
			pool.Assigned = titles
		} else {
			pool.Assigned = []string{}
		}
		view.Pool = append(view.Pool, pool)
	}
	return view, nil
}

// CupAssignInput 是批量分场/撤场入参。
type CupAssignInput struct {
	TournamentID string   `json:"tournamentId"`
	IDs          []string `json:"ids"`
}

type CupAssignResult struct {
	Requested int              `json:"requested"`
	Assigned  int              `json:"assigned"`
	Skipped   []CupAssignSkip  `json:"skipped"`
}

type CupAssignSkip struct {
	TeamName string `json:"teamName"`
	Reason   string `json:"reason"`
}

// AssignCupTeams 把名单单批量分进场次：逐条建 confirmed 报名，
// 满了容量就跳过记原因；已在场里（唯一索引）算已分。
func (s *Service) AssignCupTeams(in CupAssignInput) (*CupAssignResult, error) {
	t, err := s.loadTournament(in.TournamentID)
	if err != nil {
		return nil, err
	}
	ids := dedupeIDs(in.IDs)
	if len(ids) == 0 {
		return nil, BadRequest("要分配哪些名单单？")
	}
	var entries []model.CupEntry
	if err := s.DB.Where("id IN ?", ids).Find(&entries).Error; err != nil {
		return nil, ErrFromDB(err, "读取名单单失败")
	}
	entryByID := map[string]*model.CupEntry{}
	for i := range entries {
		entryByID[entries[i].ID] = &entries[i]
	}

	var confirmed int64
	if err := s.DB.Model(&model.Registration{}).
		Where("tournament_id = ? AND status = ?", t.ID, model.RegConfirmed).
		Count(&confirmed).Error; err != nil {
		return nil, ErrFromDB(err, "读取已分人数失败")
	}

	result := &CupAssignResult{Requested: len(ids)}
	for _, id := range ids {
		e := entryByID[id]
		if e == nil {
			result.Skipped = append(result.Skipped, CupAssignSkip{Reason: "名单单不存在"})
			continue
		}
		if e.BuiltTeamID == "" {
			result.Skipped = append(result.Skipped, CupAssignSkip{TeamName: e.TeamName, Reason: "还没开通"})
			continue
		}
		if int(confirmed) >= t.MaxTeams {
			result.Skipped = append(result.Skipped, CupAssignSkip{TeamName: e.TeamName, Reason: "场次已满"})
			continue
		}
		res := s.DB.Exec(`INSERT INTO registrations
			(id, tournament_id, team_id, status, slot, created_at, updated_at)
			VALUES (?, ?, ?, 'confirmed', 'main', now(), now())
			ON CONFLICT (tournament_id, team_id) DO NOTHING`,
			uuid.NewString(), t.ID, e.BuiltTeamID)
		if res.Error != nil {
			result.Skipped = append(result.Skipped, CupAssignSkip{TeamName: e.TeamName, Reason: "写库失败"})
			continue
		}
		if res.RowsAffected == 0 {
			result.Assigned++ // 已在场里，算已分
			continue
		}
		confirmed++
		result.Assigned++
	}
	s.InvalidateTournaments(t.ID)
	s.publishTournament(t.ID)
	return result, nil
}

// UnassignCupTeams 撤场：删掉这些名单单在该场次的 confirmed 报名。
func (s *Service) UnassignCupTeams(in CupAssignInput) (int64, error) {
	t, err := s.loadTournament(in.TournamentID)
	if err != nil {
		return 0, err
	}
	ids := dedupeIDs(in.IDs)
	if len(ids) == 0 {
		return 0, BadRequest("要撤哪些名单单？")
	}
	var entries []model.CupEntry
	if err := s.DB.Where("id IN ?", ids).Find(&entries).Error; err != nil {
		return 0, ErrFromDB(err, "读取名单单失败")
	}
	teamIDs := make([]string, 0, len(entries))
	for _, e := range entries {
		if e.BuiltTeamID != "" {
			teamIDs = append(teamIDs, e.BuiltTeamID)
		}
	}
	if len(teamIDs) == 0 {
		return 0, nil
	}
	// 波 P124.2：撤场是硬删 Registration——打过比赛再撤,比赛结果悬空,
	// 总榜重算时队凭空消失。有赛果的场先拦住,要撤先清赛果。
	var played int64
	if err := s.DB.Model(&model.MatchResult{}).
		Where("tournament_id = ? AND team_id IN ?", t.ID, teamIDs).
		Count(&played).Error; err != nil {
		return 0, ErrFromDB(err, "检查赛果失败")
	}
	if played > 0 {
		return 0, BadRequest("这支队在「%s」已经有赛果了——撤单前先清掉比赛结果", t.Title)
	}
	res := s.DB.Where("tournament_id = ? AND team_id IN ? AND status = ?",
		t.ID, teamIDs, model.RegConfirmed).Delete(&model.Registration{})
	if res.Error != nil {
		return 0, ErrFromDB(res.Error, "撤场失败")
	}
	s.InvalidateTournaments(t.ID)
	s.publishTournament(t.ID)
	return res.RowsAffected, nil
}

// CupQualifierResult 是生成晋级名单的结果。
type CupQualifierResult struct {
	Top4     int `json:"top4"`
	Wildcard int `json:"wildcard16"`
}

// GenerateCupQualifiers 生成晋级名单（80 队口径的前两步）：
// 每场海选前 4 标 top4（覆盖旧值）；总积分榜前 16 里没被 top4 覆盖、
// 也没手动设过阶段的标 wildcard16 补位。手动阶段优先级最高，不碰。
func (s *Service) GenerateCupQualifiers(eventKey string) (*CupQualifierResult, error) {
	sv, err := s.CupSeriesStandings(eventKey)
	if err != nil {
		return nil, err
	}
	entryOf := map[string]string{} // teamID → entryID
	stageOf := map[string]string{} // entryID → 当前阶段
	for _, r := range sv.Rows {
		if r.EntryID != "" {
			entryOf[r.TeamID] = r.EntryID
			stageOf[r.EntryID] = r.AdvanceStage
		}
	}

	// 每场前 4（只数有成绩的）。
	top4Team := map[string]bool{}
	top4IDs := []string{}
	for _, tb := range sv.Tournaments {
		count := 0
		for _, r := range tb.Rows {
			if count >= 4 {
				break
			}
			if r.Rounds <= 0 {
				continue
			}
			count++
			top4Team[r.TeamID] = true
			if eid := entryOf[r.TeamID]; eid != "" {
				top4IDs = append(top4IDs, eid)
			}
		}
	}

	// 总榜前 16 补位：跳过 top4 过的、跳过手动设过阶段的。
	wildIDs := []string{}
	picked := 0
	for _, r := range sv.Rows {
		if picked >= 16 || r.EntryID == "" || r.Points <= 0 {
			continue
		}
		picked++
		if top4Team[r.TeamID] {
			continue
		}
		if st := stageOf[r.EntryID]; st != "" {
			continue
		}
		wildIDs = append(wildIDs, r.EntryID)
	}

	now := time.Now().UTC()
	if len(top4IDs) > 0 {
		if err := s.DB.Model(&model.CupEntry{}).Where("id IN ?", top4IDs).
			Updates(map[string]any{"advance_stage": "top4", "advanced_at": now}).Error; err != nil {
			return nil, ErrFromDB(err, "标记海选前四失败")
		}
	}
	if len(wildIDs) > 0 {
		if err := s.DB.Model(&model.CupEntry{}).Where("id IN ?", wildIDs).
			Updates(map[string]any{"advance_stage": "wildcard16", "advanced_at": now}).Error; err != nil {
			return nil, ErrFromDB(err, "标记总榜补位失败")
		}
	}
	return &CupQualifierResult{Top4: len(top4IDs), Wildcard: len(wildIDs)}, nil
}