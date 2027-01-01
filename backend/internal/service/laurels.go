package service

import (
	"fmt"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/YtMour/ApexNexus/backend/internal/model"
	"github.com/google/uuid"
	"gorm.io/gorm/clause"
)

type Laurel struct {
	TournamentID    string    `json:"tournamentId"`
	TournamentTitle string    `json:"tournamentTitle"`
	TeamName        string    `json:"teamName"`
	AwardedAt       time.Time `json:"awardedAt"`
}

func (r laurelResult) publicAward() Laurel {
	return Laurel{TournamentID: r.TournamentID, TournamentTitle: r.TournamentTitle, TeamName: r.TeamName, AwardedAt: r.AwardedAt}
}

type LaurelPlayer struct {
	UserID      string `json:"userId"`
	Username    string `json:"username"`
	Automatic   bool   `json:"automatic"`
	Decision    string `json:"decision"`
	Note        string `json:"note,omitempty"`
	MatchNumber int    `json:"matchNumber,omitempty"`
}

type LaurelReview struct {
	Laurel
	TeamID     string         `json:"teamId"`
	MatchPoint bool           `json:"matchPoint"` // 赛点制（逐日金翼）场，勋章管理分栏用
	Players    []LaurelPlayer `json:"players"`
}

func (s *Service) laurelOverrides(results []laurelResult, userID string) (map[string]map[string]model.LaurelOverride, error) {
	byEvent := make(map[string]map[string]model.LaurelOverride)
	ids := make([]string, 0, len(results))
	winners := map[string]string{}
	for _, r := range results {
		// 波 P146：逐日金翼也吃人工调整——读侧不再跳过赛点制结果，
		// 否则 LaurelPanel 的补录写进库却在 PlayerLaurels 读不回来。
		ids = append(ids, r.TournamentID)
		winners[r.TournamentID] = r.TeamID
		byEvent[r.TournamentID] = map[string]model.LaurelOverride{}
	}
	if len(ids) == 0 {
		return byEvent, nil
	}
	q := s.DB.Where("tournament_id IN ?", ids)
	if userID != "" {
		q = q.Where("user_id = ?", userID)
	}
	var corrections []model.LaurelOverride
	if err := q.Find(&corrections).Error; err != nil {
		return nil, ErrFromDB(err, "读取桂冠调整记录失败")
	}
	for _, c := range corrections {
		if winners[c.TournamentID] == c.TeamID {
			byEvent[c.TournamentID][c.UserID] = c
		}
	}
	return byEvent, nil
}

type PlayerLaurelAwards struct {
	Items            []Laurel `json:"items"`                      // 桂冠
	MatchPoint       []Laurel `json:"matchPoint"`                 // 逐日金翼
	MatchPointHidden int      `json:"matchPointHidden,omitempty"` // 密码赛只计夺冠次数
}

// PlayerLaurels 从当场成绩读取，不能从选手当前的战队关系或最近十场推断。
func (s *Service) PlayerLaurels(userID string) (*PlayerLaurelAwards, error) {
	if _, err := uuid.Parse(userID); err != nil {
		return nil, BadRequest("选手编号无效")
	}
	results, err := s.laurelResults("", userID)
	if err != nil {
		return nil, err
	}
	overrides, err := s.laurelOverrides(results, userID)
	if err != nil {
		return nil, err
	}
	awards := &PlayerLaurelAwards{Items: []Laurel{}, MatchPoint: []Laurel{}}
	sort.SliceStable(results, func(i, j int) bool { return results[i].AwardedAt.After(results[j].AwardedAt) })
	for _, r := range results {
		earned := r.Participants[userID]
		if c, ok := overrides[r.TournamentID][userID]; ok {
			earned = c.Granted
		}
		if !earned {
			continue
		}
		_, hasOverride := overrides[r.TournamentID][userID]
		switch {
		case r.Format != model.FormatMatchPoint:
			awards.Items = append(awards.Items, r.publicAward())
		case r.Locked && !hasOverride:
			awards.MatchPointHidden++ // 密码赛只计次数；人工调整过才露脸
		default:
			awards.MatchPoint = append(awards.MatchPoint, r.publicAward())
		}
	}
	return awards, nil
}

func (s *Service) AdminLaurels(actor *model.User) ([]LaurelReview, error) {
	if err := s.RequirePermissionForUser(actor, PermUsersManage); err != nil {
		return nil, err
	}
	results, err := s.laurelResults("", "")
	if err != nil {
		return nil, err
	}
	overrides, err := s.laurelOverrides(results, "")
	if err != nil {
		return nil, err
	}
	var ids []string
	for _, r := range results {
		for id := range r.Participants {
			ids = append(ids, id)
		}
		for id := range overrides[r.TournamentID] {
			ids = append(ids, id)
		}
	}
	names := map[string]string{}
	if len(ids) > 0 {
		var users []model.User
		if err := s.DB.Select("id", "username").Where("id IN ?", ids).Find(&users).Error; err != nil {
			return nil, ErrFromDB(err, "读取冠军选手失败")
		}
		for _, u := range users {
			names[u.ID] = u.Username
		}
	}
	events := make([]LaurelReview, 0, len(results))
	for _, r := range results {
		players := map[string]LaurelPlayer{}
		for id, played := range r.Participants {
			if played {
				players[id] = LaurelPlayer{UserID: id, Username: names[id], Automatic: true, Decision: "auto"}
			}
		}
		for id, c := range overrides[r.TournamentID] {
			decision := "revoke"
			if c.Granted {
				decision = "grant"
			}
			players[id] = LaurelPlayer{UserID: id, Username: names[id], Automatic: r.Participants[id], Decision: decision, Note: c.Note, MatchNumber: c.MatchNumber}
		}
		event := LaurelReview{Laurel: r.publicAward(), TeamID: r.TeamID, MatchPoint: r.Format == model.FormatMatchPoint, Players: make([]LaurelPlayer, 0, len(players))}
		for _, p := range players {
			if p.Username != "" {
				event.Players = append(event.Players, p)
			}
		}
		sort.Slice(event.Players, func(i, j int) bool { return event.Players[i].Username < event.Players[j].Username })
		events = append(events, event)
	}
	sort.SliceStable(events, func(i, j int) bool { return events[i].AwardedAt.After(events[j].AwardedAt) })
	return events, nil
}

type LaurelAdjustment struct {
	TeamID      string `json:"teamId"`
	UserID      string `json:"userId"`
	Action      string `json:"action"`
	MatchNumber int    `json:"matchNumber"`
	Note        string `json:"note"`
}

func (in LaurelAdjustment) validate() error {
	if _, err := uuid.Parse(in.UserID); err != nil {
		return BadRequest("请选择选手")
	}
	if in.Note == "" || utf8.RuneCountInString(in.Note) > 300 {
		return BadRequest("请填写 1 至 300 字调整原因")
	}
	switch in.Action {
	case "grant":
		if in.MatchNumber < 1 || in.MatchNumber > 6 {
			return BadRequest("请确认实际出场局次")
		}
	case "revoke", "reset":
	default:
		return BadRequest("无效的桂冠操作")
	}
	return nil
}

func (s *Service) AdjustLaurel(actor *model.User, tournamentID string, in LaurelAdjustment) error {
	if err := s.RequirePermissionForUser(actor, PermUsersManage); err != nil {
		return err
	}
	in.Note = strings.TrimSpace(in.Note)
	if err := in.validate(); err != nil {
		return err
	}
	events, err := s.laurelResults(tournamentID, "")
	if err != nil {
		return err
	}
	if len(events) != 1 || events[0].TeamID != in.TeamID {
		return Conflict("本场没有符合条件的冠军或赛果已变更，请刷新")
	}
	var users int64
	if err := s.DB.Model(&model.User{}).Where("id = ?", in.UserID).Count(&users).Error; err != nil {
		return ErrFromDB(err, "读取选手失败")
	}
	if users == 0 {
		return NotFound("选手不存在")
	}
	if in.Action == "grant" {
		var count int64
		err := s.DB.Table("matches m").Joins("JOIN match_results r ON r.match_id=m.id").
			Where("m.tournament_id=? AND m.match_number=? AND m.status=? AND r.team_id=?", tournamentID, in.MatchNumber, model.MatchCompleted, in.TeamID).Count(&count).Error
		if err != nil {
			return ErrFromDB(err, "读取出场局次失败")
		}
		if count != 1 {
			return BadRequest("该局没有冠军队的有效成绩")
		}
	} else {
		in.MatchNumber = 0
	}
	change := model.LaurelOverride{TournamentID: tournamentID, TeamID: in.TeamID, UserID: in.UserID, Granted: in.Action == "grant", MatchNumber: in.MatchNumber, ReviewerID: actor.ID, Note: in.Note}
	if in.Action == "reset" {
		err = s.DB.Where("tournament_id=? AND team_id=? AND user_id=?", tournamentID, in.TeamID, in.UserID).Delete(&model.LaurelOverride{}).Error
	} else {
		err = s.DB.Clauses(clause.OnConflict{UpdateAll: true}).Create(&change).Error
	}
	if err != nil {
		return ErrFromDB(err, "保存桂冠调整失败")
	}
	s.RecordAudit(actor, "laurel."+in.Action, "tournament", tournamentID, fmt.Sprintf("桂冠 %s，冠军队 %s，选手 %s，局次 %d，%s", in.Action, in.TeamID, in.UserID, in.MatchNumber, in.Note))
	return nil
}
