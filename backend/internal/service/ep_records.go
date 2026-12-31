package service

// 波 P141 EP 记录：后台「EP 记录」子页的数据面——全站流水翻查 + 发放量审计。
//
// 审计的动机是维护者的直觉：「发的 EP 很多，比赛没打几场」。流水只有两路
// kind：settlement（赛事结算，key event:赛事:版本:账号）和 manual（手动补发）。
// 审计把每场赛事的结算次数、人数、净发、倍率摆出来，再跟全站局数比一个
// 「每局发了多少 EP」——数字不对一眼能看见是哪场、哪个人、哪一路。

import (
	"strings"
	"time"

	"github.com/YtMour/ApexNexus/backend/internal/model"
	"gorm.io/gorm"
)

// EPRecordRow 是流水翻查的一行。
type EPRecordRow struct {
	ID              string    `json:"id"`
	UserID          string    `json:"userId"`
	UserName        string    `json:"userName"`
	Kind            string    `json:"kind"`
	Reference       string    `json:"reference"`
	TournamentTitle string    `json:"tournamentTitle"`
	SourceLabel     string    `json:"sourceLabel"`
	Reason          string    `json:"reason"`
	AvailableDelta  int64     `json:"availableDelta"`
	AvailableBefore int64     `json:"availableBefore"`
	AvailableAfter  int64     `json:"availableAfter"`
	ActorName       string    `json:"actorName"`
	CreatedAt       time.Time `json:"createdAt"`
}

type EPRecordsPage struct {
	Items []EPRecordRow `json:"items"`
	Total int64         `json:"total"`
}

// EPRecords 全站流水翻查：搜索（玩家名 / 原因 / 赛事名）、按赛事或账号过滤、分页。
func (s *Service) EPRecords(actor *model.User, q, tournamentID, userID string, limit, offset int) (*EPRecordsPage, error) {
	if !s.CanManageEP(actor) {
		return nil, Forbidden("无权管理 EP")
	}
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	build := func() *gorm.DB {
		return s.DB.Table("ep_entries AS e").
			Joins("LEFT JOIN users AS u ON u.id = e.user_id").
			Joins("LEFT JOIN users AS a ON a.id = e.actor_id").
			Joins("LEFT JOIN tournaments AS t ON t.id::text = e.reference AND e.kind = 'settlement'")
	}
	where := ""
	args := []any{}
	add := func(clause string, extra ...any) {
		if where == "" {
			where = " WHERE " + clause
		} else {
			where += " AND " + clause
		}
		args = append(args, extra...)
	}
	if tournamentID != "" {
		add("e.reference = ?", tournamentID)
	}
	if userID != "" {
		add("e.user_id = ?", userID)
	}
	if q != "" {
		add("(u.username ILIKE ? OR u.nickname ILIKE ? OR e.reason ILIKE ? OR t.title ILIKE ?)",
			"%"+q+"%", "%"+q+"%", "%"+q+"%", "%"+q+"%")
	}
	var total int64
	if err := build().Where(where, args...).Count(&total).Error; err != nil {
		return nil, err
	}
	var rows []EPRecordRow
	if err := build().Select(`e.id, e.user_id, COALESCE(NULLIF(u.nickname, ''), u.username) AS user_name,
		e.kind, e.reference, COALESCE(t.title, '') AS tournament_title, e.reason,
		e.available_delta, e.available_before, e.available_after,
		COALESCE(NULLIF(a.nickname, ''), a.username) AS actor_name, e.created_at`).
		Where(where, args...).Order("e.created_at DESC, e.id DESC").Limit(limit).Offset(offset).
		Scan(&rows).Error; err != nil {
		return nil, err
	}
	// 手动发放的 reference 是客户端生成的请求编号（幂等 key），赛事名只活在
	// 原因文本的「赛事名」前缀里——tournaments 那个 join 认不出来，从原因里补。
	// 来源列的语义按 kind 分：结算吃赛事名，手动吃操作人。
	for i := range rows {
		row := &rows[i]
		if row.Kind == "manual" && row.TournamentTitle == "" {
			if title, ok := grantTitleFromReason(row.Reason); ok {
				row.TournamentTitle = title
			}
		}
		if row.Kind == "manual" {
			if row.ActorName != "" {
				row.SourceLabel = row.ActorName
			} else {
				row.SourceLabel = "手动发放"
			}
		} else {
			row.SourceLabel = row.TournamentTitle
			if row.SourceLabel == "" {
				row.SourceLabel = row.Reference
			}
		}
	}
	return &EPRecordsPage{Items: rows, Total: total}, nil
}

// grantTitleFromReason 从「赛事名」手动发放：… 的原因前缀里取赛事名。
// 「 是 U+300C、三字节——按字节切 reason[1:] 会把半个字漏进去（◆◆ 就是这么来的）。
func grantTitleFromReason(reason string) (string, bool) {
	const marker = "」手动发放："
	if !strings.HasPrefix(reason, "「") {
		return "", false
	}
	tail := reason[3:]
	if end := strings.Index(tail, marker); end > 0 {
		return tail[:end], true
	}
	if end := strings.Index(tail, "」"); end > 0 {
		return tail[:end], true
	}
	return "", false
}

// EPAuditTournament 一场赛事的发放账。
type EPAuditTournament struct {
	TournamentID string    `json:"tournamentId"`
	Title        string    `json:"title"`
	Revisions    int       `json:"revisions"`
	Entries      int       `json:"entries"`
	Net          int64     `json:"net"`
	Abs          int64     `json:"abs"`
	ManualNet    int64     `json:"manualNet"`
	LastMultiplier float64 `json:"lastMultiplier"`
	LastAt       time.Time `json:"lastAt"`
}

// EPAuditPlayer 收 EP 最多的账号。
type EPAuditPlayer struct {
	UserID  string `json:"userId"`
	Name    string `json:"name"`
	Entries int    `json:"entries"`
	Net     int64  `json:"net"`
}

// EPAudit 全站审计快照。
type EPAudit struct {
	Entries     int64  `json:"entries"`
	Settlements int64  `json:"settlements"`
	Manual      int64  `json:"manual"`
	NetTotal    int64  `json:"netTotal"`
	AbsTotal    int64  `json:"absTotal"`
	Tournaments int    `json:"tournaments"`
	Matches     int    `json:"matches"`
	NetPerMatch float64 `json:"netPerMatch"`
	ByTournament []EPAuditTournament `json:"byTournament"`
	TopPlayers  []EPAuditPlayer      `json:"topPlayers"`
}

// EPAudit 发放量审计：流水总量对局数、每场赛事的结算账、收 EP 最多的账号。
func (s *Service) EPAudit(actor *model.User) (*EPAudit, error) {
	if !s.CanManageEP(actor) {
		return nil, Forbidden("无权管理 EP")
	}
	out := &EPAudit{ByTournament: []EPAuditTournament{}, TopPlayers: []EPAuditPlayer{}}
	var sums struct {
		Entries  int64
		NetTotal int64
		AbsTotal int64
	}
	if err := s.DB.Table("ep_entries").
		Select("count(*) AS entries, coalesce(sum(available_delta), 0) AS net_total, coalesce(sum(abs(available_delta)), 0) AS abs_total").
		Scan(&sums).Error; err != nil {
		return nil, err
	}
	out.Entries, out.NetTotal, out.AbsTotal = sums.Entries, sums.NetTotal, sums.AbsTotal
	s.DB.Table("ep_entries").Where("kind = ?", "settlement").Count(&out.Settlements)
	s.DB.Table("ep_entries").Where("kind = ?", "manual").Count(&out.Manual)
	var matchCount int64
	s.DB.Table("matches").Count(&matchCount)
	out.Matches = int(matchCount)
	if out.Matches > 0 {
		out.NetPerMatch = float64(out.NetTotal) / float64(out.Matches)
	}
	// 每场赛事的结算账：结算次数从 ep_settlements 拿（含倍率），流水从 ep_entries 聚合。
	type tourRow struct {
		TournamentID string
		Title        string
		Revisions    int
		Entries      int
		Net          int64
		Abs          int64
		ManualNet    int64
		LastMultiplier float64
		LastAt       time.Time
	}
	var tours []tourRow
	// 分组键：结算行吃 reference（赛事 ID）；手动行吃原因前缀里的赛事名；
	// 没赛事名的手动行归「手动发放（无赛事）」一组——别再让 requestID 露 hex。
	groupKey := `CASE WHEN e.kind = 'settlement' THEN e.reference
		WHEN e.reason LIKE '「%' AND position('」' in e.reason) > 2 THEN substring(e.reason from 2 for position('」' in e.reason) - 2)
		ELSE 'manual:' || e.reference END`
	s.DB.Table("(SELECT e.*, "+groupKey+" AS gk FROM ep_entries AS e) AS g").
		Select(`g.gk AS tournament_id,
			COALESCE((SELECT t.title FROM tournaments t WHERE t.id::text = g.gk),
				CASE WHEN g.gk LIKE 'manual:%' THEN '手动发放（无赛事）' ELSE g.gk END) AS title,
			COALESCE((SELECT max(s.revision) FROM ep_settlements s WHERE s.tournament_id::text = g.gk), 0) AS revisions,
			count(*) AS entries,
			coalesce(sum(g.available_delta), 0) AS net,
			coalesce(sum(abs(g.available_delta)), 0) AS abs,
			coalesce(sum(CASE WHEN g.kind = 'manual' THEN g.available_delta ELSE 0 END), 0) AS manual_net,
			COALESCE((SELECT s.multiplier FROM ep_settlements s WHERE s.tournament_id::text = g.gk ORDER BY s.revision DESC LIMIT 1), 1) AS last_multiplier,
			max(g.created_at) AS last_at`).
		Group("g.gk").Order("net DESC").Limit(20).Scan(&tours)
	for _, row := range tours {
		out.Tournaments++
		out.ByTournament = append(out.ByTournament, EPAuditTournament{
			TournamentID: row.TournamentID, Title: row.Title, Revisions: row.Revisions,
			Entries: row.Entries, Net: row.Net, Abs: row.Abs, ManualNet: row.ManualNet,
			LastMultiplier: row.LastMultiplier, LastAt: row.LastAt,
		})
	}
	var refCount int64
	s.DB.Table("ep_entries").Distinct("reference").Count(&refCount)
	out.Tournaments = int(refCount)
	var players []EPAuditPlayer
	s.DB.Table("ep_entries AS e").
		Select("e.user_id, COALESCE(NULLIF(u.nickname, ''), u.username) AS name, count(*) AS entries, coalesce(sum(e.available_delta), 0) AS net").
		Joins("LEFT JOIN users AS u ON u.id = e.user_id").
		Group("e.user_id, u.nickname, u.username").Order("net DESC").Limit(10).Scan(&players)
	out.TopPlayers = players
	return out, nil
}