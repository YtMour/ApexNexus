package service

import (
	"fmt"
	"time"

	"github.com/YtMour/ApexNexus/backend/internal/model"
)

// ---------------- 组织者端触达历史（波 P63） ----------------
//
// 收藏三档触达（发布 P52 / 改期 P54 / 取消 P56）从波 P63 起挂 tournament_id，
// 组织者在工作台能看到「这场赛事触达了谁、发了什么、什么时候发的」。
// 只读最近 50 条 + 按类型统计总数——触达历史是复盘工具，不是审计系统。

// ReachEntry 触达历史明细一行。
type ReachEntry struct {
	ID        string    `json:"id"`
	UserID    string    `json:"userId"`
	Username  string    `json:"username"`
	Type      string    `json:"type"`
	Title     string    `json:"title"`
	Body      string    `json:"body"`
	CreatedAt time.Time `json:"createdAt"`
}

// ReachResult 触达历史响应：总数 + 按类型统计 + 最近明细。
type ReachResult struct {
	TournamentID string           `json:"tournamentId"`
	Title        string           `json:"title"`
	Total        int64            `json:"total"`
	ByType       map[string]int64 `json:"byType"`
	Items        []ReachEntry     `json:"items"`
}

// TournamentReach 触达历史：归属闸（AuthorizeTournamentManage，与 update /
// registrations 同口径）→ 按 tournament_id 查通知 → join users 拿用户名。
// limit 收口 1-200，默认 50。
func (s *Service) TournamentReach(actor *model.User, tournamentID string, limit int) (*ReachResult, error) {
	var t model.Tournament
	if err := s.DB.Select("id", "title", "created_by").
		Where("id = ?", tournamentID).First(&t).Error; err != nil {
		return nil, fmt.Errorf("触达历史: 赛事不存在: %w", err)
	}
	if err := AuthorizeTournamentManage(actor, &t); err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 200 {
		limit = 50
	}

	res := &ReachResult{TournamentID: t.ID, Title: t.Title, ByType: map[string]int64{}}

	// 总数 + 按类型统计（一条 group by 搞定）。
	var typeRows []struct {
		Type string
		Cnt  int64
	}
	if err := s.DB.Model(&model.Notification{}).
		Select("type, count(*) as cnt").
		Where("tournament_id = ?", tournamentID).
		Group("type").Scan(&typeRows).Error; err != nil {
		return nil, fmt.Errorf("触达历史: 统计: %w", err)
	}
	for _, r := range typeRows {
		res.ByType[r.Type] = r.Cnt
		res.Total += r.Cnt
	}

	// 最近明细：join users 拿用户名（通知可能被删用户？LEFT JOIN 兜住）。
	var rows []struct {
		ID        string
		UserID    string
		Type      string
		Title     string
		Body      string
		CreatedAt time.Time
		Username  string
	}
	if err := s.DB.Table("notifications").
		Select("notifications.id, notifications.user_id, notifications.type, notifications.title, notifications.body, notifications.created_at, users.username as username").
		Joins("LEFT JOIN users ON users.id = notifications.user_id").
		Where("notifications.tournament_id = ?", tournamentID).
		Order("notifications.created_at DESC").
		Limit(limit).Scan(&rows).Error; err != nil {
		return nil, fmt.Errorf("触达历史: 明细: %w", err)
	}
	for _, r := range rows {
		res.Items = append(res.Items, ReachEntry{
			ID: r.ID, UserID: r.UserID, Username: r.Username,
			Type: r.Type, Title: r.Title, Body: r.Body, CreatedAt: r.CreatedAt,
		})
	}
	return res, nil
}
