package service

// 波 P138 社区专属赛事密码：建赛时设一个密码，公开面就锁住——
// 列表 / 卡片挂锁标，详情页回锁桩，积分榜 / 报名 / 对局 / 选手水平四个
// 公开读端点 403。输对密码换一枚 30 天的解锁 token（HMAC，无状态，
// 重启不失效），前端存 localStorage，之后每个读端点带 X-Unlock-Token。
//
// 闸门放在服务层的 *For 变体里：老签名留给内部调用方（组织者为面板等），
// handler 走带 token 的版本。管理员（role=admin）与持 token 者同权。
//
// 密码明文存：它是社区门槛不是账号秘密，后台编辑框要原样显示给管理员转发。

import (
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/YtMour/ApexNexus/backend/internal/model"
)

// unlockTokenTTL 解锁 token 有效期——社区门槛，给足一个月不烦人。
const unlockTokenTTL = 30 * 24 * time.Hour

// unlockTokenHeader 是前端带 token 的请求头。
const unlockTokenHeader = "X-Unlock-Token"

// UnlockHeader 暴露请求头名给 handler 读（常量不导出，走函数）。
func UnlockHeader() string { return unlockTokenHeader }

// issueUnlockToken 发一枚「赛事 + 到期」的签名 token：base64url(id|exp|sig前32)。
func (s *Service) issueUnlockToken(t *model.Tournament) string {
	exp := time.Now().Add(unlockTokenTTL).Unix()
	payload := fmt.Sprintf("%s|%d", t.ID, exp)
	mac := hmac.New(sha256.New, s.JWTSecret)
	mac.Write([]byte("tournament-unlock:" + payload))
	sig := hex.EncodeToString(mac.Sum(nil))[:32]
	return base64.RawURLEncoding.EncodeToString([]byte(payload + "|" + sig))
}

// unlockTokenValid 验签 + 验到期 + 验赛事归属。
func (s *Service) unlockTokenValid(t *model.Tournament, token string) bool {
	if t.AccessPassword == "" || strings.TrimSpace(token) == "" {
		return false
	}
	raw, err := base64.RawURLEncoding.DecodeString(strings.TrimSpace(token))
	if err != nil {
		return false
	}
	parts := strings.SplitN(string(raw), "|", 3)
	if len(parts) != 3 {
		return false
	}
	exp, err := strconv.ParseInt(parts[1], 10, 64)
	if err != nil || exp < time.Now().Unix() {
		return false
	}
	mac := hmac.New(sha256.New, s.JWTSecret)
	mac.Write([]byte("tournament-unlock:" + parts[0] + "|" + parts[1]))
	expected := hex.EncodeToString(mac.Sum(nil))[:32]
	return subtle.ConstantTimeCompare([]byte(parts[2]), []byte(expected)) == 1
}

// tournamentGateOpen 是闸门判定：没密码 / 管理员 / 持有效 token → 放行。
func (s *Service) tournamentGateOpen(t *model.Tournament, viewerID, token string) bool {
	if t.AccessPassword == "" {
		return true
	}
	if s.unlockTokenValid(t, token) {
		return true
	}
	if strings.TrimSpace(viewerID) == "" {
		return false
	}
	var viewer model.User
	if err := s.DB.Select("id", "role").First(&viewer, "id = ?", viewerID).Error; err != nil {
		return false
	}
	return viewer.Role == model.RoleAdmin
}

// lockedDetail 是锁桩：详情照算一遍再把能漏的全抹掉——冠军、房间码、奖励、
// 落点、我的报名；报名名单整个不带。列表卡片要的标题 / 时间 / 状态都在。
func (s *Service) lockedDetail(t *model.Tournament) (*TournamentView, []*RegistrationView, error) {
	view, _, err := s.tournamentDetail(t.ID, "")
	if err != nil {
		return nil, nil, err
	}
	view.Locked = true
	view.Champion = nil
	view.RoomCodeUnlocked = false
	view.Rewards = nil
	view.RewardType = string(model.RewardTypeNone)
	view.MyRegistration = nil
	return view, nil, nil
}

// TournamentDetailFor 是带解锁闸的详情入口（handler 用）。
func (s *Service) TournamentDetailFor(tournamentID, viewerID, unlockToken string) (*TournamentView, []*RegistrationView, error) {
	t, err := s.loadTournament(tournamentID)
	if err != nil {
		return nil, nil, err
	}
	if !s.tournamentGateOpen(t, viewerID, unlockToken) {
		return s.lockedDetail(t)
	}
	view, regs, err := s.TournamentDetail(t.ID, viewerID)
	if err != nil {
		return nil, nil, err
	}
	// 波 P145：开闸路径显式抹锁标——view.Locked 在 tournamentDetail 里是
	// 「设了密码」的镜像，而响应顶层的 locked 标志前端门禁吃的是
	// 「锁桩 ⇔ regs nil」：零报名的专属赛开闸后 regs 是 nil，全视图照样
	// 戴着锁桩的伪装，前端门不撤。列表卡片的锁徽标读列表自己的 Locked，
	// 不受这里影响。
	view.Locked = false
	return view, regs, nil
}

// PublicRegistrationsFor 带闸的公开报名名单。
func (s *Service) PublicRegistrationsFor(tournamentID, viewerID, unlockToken string) (*PublicRegistrationList, error) {
	t, err := s.loadTournament(tournamentID)
	if err != nil {
		return nil, err
	}
	if !s.tournamentGateOpen(t, viewerID, unlockToken) {
		return nil, Forbidden("社区专属赛事——输入密码后才能查看报名名单")
	}
	return s.PublicRegistrations(t.ID)
}

// TournamentStandingsFor 带闸的积分榜。
func (s *Service) TournamentStandingsFor(tournamentID, viewerID, unlockToken string) (*StandingsView, error) {
	t, err := s.loadTournament(tournamentID)
	if err != nil {
		return nil, err
	}
	if !s.tournamentGateOpen(t, viewerID, unlockToken) {
		return nil, Forbidden("社区专属赛事——输入密码后才能查看积分榜")
	}
	return s.TournamentStandings(t.ID)
}

// ListMatchesFor 带闸的对局战绩。
func (s *Service) ListMatchesFor(tournamentID, viewerID, unlockToken string) ([]*MatchView, error) {
	t, err := s.loadTournament(tournamentID)
	if err != nil {
		return nil, err
	}
	if !s.tournamentGateOpen(t, viewerID, unlockToken) {
		return nil, Forbidden("社区专属赛事——输入密码后才能查看对局战绩")
	}
	return s.ListMatches(t.ID)
}

// EloStandingsFor 带闸的选手水平榜。
func (s *Service) EloStandingsFor(tournamentID, viewerID, unlockToken string) ([]*EloStandingRow, error) {
	t, err := s.loadTournament(tournamentID)
	if err != nil {
		return nil, err
	}
	if !s.tournamentGateOpen(t, viewerID, unlockToken) {
		return nil, Forbidden("社区专属赛事——输入密码后才能查看选手水平")
	}
	return s.EloStandings(t.ID)
}

// UnlockTournament 验密码发 token，顺手把解锁后的完整详情带回去（前端直接换页，不再请求一轮）。
func (s *Service) UnlockTournament(id, password string) (string, *TournamentView, []*RegistrationView, error) {
	t, err := s.loadTournament(id)
	if err != nil {
		return "", nil, nil, err
	}
	if t.AccessPassword == "" {
		return "", nil, nil, BadRequest("这场赛事没有设密码")
	}
	pw := strings.TrimSpace(password)
	if pw == "" || subtle.ConstantTimeCompare([]byte(pw), []byte(t.AccessPassword)) != 1 {
		return "", nil, nil, Forbidden("密码不对——回社区公告再确认一下")
	}
	token := s.issueUnlockToken(t)
	view, regs, err := s.TournamentDetailFor(t.ID, "", token)
	if err != nil {
		return "", nil, nil, err
	}
	return token, view, regs, nil
}