package service

import (
	"bytes"
	crand "crypto/rand"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"math/rand"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/YtMour/ApexNexus/backend/internal/model"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

// 杯赛系列名单管线（波 P119）——合作赛事的第一公里。
//
// 整条链路：
//
//	甲方收集名单（我们的模板 CSV）→ 甲方回填交回 → 后台导入 cup_entries
//	→ 批量开通（账号 + 战队 + 分配，前缀手动设置）→ 导出分发清单发回甲方
//	→ 玩家登录杯页完善资料 → 队长报名（复用 Registration 全套）。
//
// CSV 列名 v1 写死在 cupEntryColumns（甲方格式反馈回来改这张映射即可，
// 解析层不动）。队员列按「队员1..队员N」前缀匹配，数量不封顶、至少 0 人。

// CupEventKey 是世界尽头杯当前的系列键：tournaments.series 也打这个值，
// 杯页「我的报名」按它圈系列赛事。将来通用化成 series 表时这个常量搬家。
const CupEventKey = "worlds-edge"

// cupImportMax 一次导入的行数上限：320 队一批绰绰有余，
// 再大就是甲方分批给，不该把一次 HTTP 请求拖成分钟级。
const cupImportMax = 2000

// cupEntryColumns 是导入模板的列定义（表头中文名 → 字段）。
// 键顺序即模板列顺序；alias 是接受的别名表头。
type cupColumn struct {
	Header string
	Field  string
	Alias  []string
}

var cupEntryColumns = []cupColumn{
	{Header: "队名", Field: "teamName"},
	{Header: "队标", Field: "teamTag", Alias: []string{"tag", "队伍tag", "缩写"}},
	{Header: "队长昵称", Field: "captainNick", Alias: []string{"队长", "captain"}},
	{Header: "队长联系", Field: "captainContact", Alias: []string{"联系方式", "contact", "QQ"}},
	{Header: "队员1", Field: "player1"},
	{Header: "队员2", Field: "player2"},
	{Header: "队员3", Field: "player3"},
}

// ---- 导入 ----

type CupImportResult struct {
	Total    int      `json:"total"`
	Imported int      `json:"imported"`
	Skipped  int      `json:"skipped"`
	BatchID  string   `json:"batchId"`
	Errors   []string `json:"errors"`
}

// ImportCupEntries 解析甲方回填的 CSV 写入采集单。
//
// 幂等口径：同 eventKey 下队名已存在（不论状态）即跳过——甲方重复回传
// 同一份表不会炸出重复行；改名单重传时旧行要先在后台删掉。
func (s *Service) ImportCupEntries(actor *model.User, eventKey string, r io.Reader) (*CupImportResult, error) {
	if strings.TrimSpace(eventKey) == "" {
		eventKey = CupEventKey
	}
	rows, err := csv.NewReader(r).ReadAll()
	if err != nil {
		return nil, BadRequest("CSV 解析失败：%s", err.Error())
	}
	if len(rows) < 2 {
		return nil, BadRequest("CSV 至少要有表头和一行数据")
	}
	if len(rows) > cupImportMax+1 {
		return nil, BadRequest("单次导入最多 %d 行，请分批", cupImportMax)
	}

	// 表头映射：中文列名（或别名）→ 字段。大小写与全角空格宽容。
	colIdx := map[string]int{}
	for i, cell := range rows[0] {
		h := strings.TrimSpace(strings.ToLower(cell))
		for _, col := range cupEntryColumns {
			if h == strings.ToLower(col.Header) {
				colIdx[col.Field] = i
				break
			}
			for _, a := range col.Alias {
				if h == strings.ToLower(a) {
					colIdx[col.Field] = i
					break
				}
			}
		}
	}
	if _, ok := colIdx["teamName"]; !ok {
		return nil, BadRequest("找不到「队名」列——用模板下载按钮取最新模板")
	}
	cell := func(row []string, field string) string {
		i, ok := colIdx[field]
		if !ok || i >= len(row) {
			return ""
		}
		return strings.TrimSpace(row[i])
	}

	batchID := time.Now().Format("20060102-150405")
	result := &CupImportResult{BatchID: batchID}

	// 已有队名集合：跳过判重一次查完。
	var existing []string
	s.DB.Model(&model.CupEntry{}).
		Where("event_key = ?", eventKey).
		Pluck("team_name", &existing)
	seen := make(map[string]bool, len(existing))
	for _, n := range existing {
		seen[strings.TrimSpace(n)] = true
	}

	for i, row := range rows[1:] {
		result.Total++
		teamName := cell(row, "teamName")
		if teamName == "" {
			result.Errors = append(result.Errors, fmt.Sprintf("第 %d 行：队名为空", i+2))
			result.Skipped++
			continue
		}
		if len([]rune(teamName)) > 48 {
			teamName = string([]rune(teamName)[:48])
		}
		captain := cell(row, "captainNick")
		if captain == "" {
			result.Errors = append(result.Errors, fmt.Sprintf("「%s」：队长昵称为空", teamName))
			result.Skipped++
			continue
		}
		if seen[teamName] {
			result.Skipped++
			continue
		}
		seen[teamName] = true

		tag := strings.ToUpper(cell(row, "teamTag"))
		if len([]rune(tag)) > 8 {
			tag = string([]rune(tag)[:8])
		}
		players := []model.CupPlayer{}
		for _, f := range []string{"player1", "player2", "player3"} {
			if nick := cell(row, f); nick != "" {
				if len([]rune(nick)) > 24 {
					nick = string([]rune(nick)[:24])
				}
				players = append(players, model.CupPlayer{Nick: nick})
			}
		}
		entry := model.CupEntry{
			ID:             uuid.NewString(),
			EventKey:       eventKey,
			BatchID:        batchID,
			TeamName:       teamName,
			TeamTag:        tag,
			CaptainNick:    truncateRunes(captain, 24),
			CaptainContact: truncateRunes(cell(row, "captainContact"), 64),
			Players:        players,
			Status:         model.CupEntryCollected,
			ImportedBy:     actor.ID,
		}
		if err := s.DB.Create(&entry).Error; err != nil {
			return nil, err
		}
		result.Imported++
	}
	return result, nil
}

func truncateRunes(s string, n int) string {
	if len([]rune(s)) <= n {
		return s
	}
	return string([]rune(s)[:n])
}

// ---- 列表与维护 ----

func (s *Service) ListCupEntries(status, source string, page, size int) ([]model.CupEntry, int64, error) {
	if page < 1 {
		page = 1
	}
	if size < 1 || size > 200 {
		size = 50
	}
	q := s.DB.Model(&model.CupEntry{})
	if st := model.CupEntryStatus(strings.TrimSpace(status)); st != "" {
		q = q.Where("status = ?", st)
	}
	if src := strings.TrimSpace(source); src != "" {
		q = q.Where("source = ?", src)
	}
	var total int64
	q.Count(&total)
	var entries []model.CupEntry
	if err := q.Order("created_at DESC").Offset((page - 1) * size).Limit(size).Find(&entries).Error; err != nil {
		return nil, 0, err
	}
	return entries, total, nil
}

type CupEntryUpdateInput struct {
	Status    string `json:"status"`
	AdminNote string `json:"adminNote"`
}

func (s *Service) UpdateCupEntry(id string, in CupEntryUpdateInput) error {
	// 波 P120b：改之前先留一份旧照——状态/备注变没变、退回时通知谁，都靠它。
	var before model.CupEntry
	_ = s.DB.Select("id", "team_name", "status", "admin_note", "built_team_id", "built_user_ids").
		First(&before, "id = ?", id).Error

	updates := map[string]any{}
	if note := strings.TrimSpace(in.AdminNote); note != "" || in.AdminNote == "" {
		updates["admin_note"] = truncateRunes(strings.TrimSpace(in.AdminNote), 300)
	}
	if st := model.CupEntryStatus(strings.TrimSpace(in.Status)); st != "" {
		if !st.Valid() {
			return BadRequest("未知状态：%s", in.Status)
		}
		updates["status"] = st
	}
	if len(updates) == 0 {
		return nil
	}
	res := s.DB.Model(&model.CupEntry{}).Where("id = ?", id).Updates(updates)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return model.ErrNotFound
	}
	s.notifyCupEntryUpdate(&before, in)
	return nil
}

// notifyCupEntryUpdate 波 P120b：名单单被赛事组动了之后告诉玩家。
// 规则对齐报名审核那套：退回 → 全隊都该知道（同「移出报名」的理由）；
// 只加/改备注 → 只发队长（BuiltUserIDs[0] 是开通时的第一个账号 = 队长）。
// 未开通的名单单队长还不在平台上，解析不出收件人就安静跳过。
func (s *Service) notifyCupEntryUpdate(before *model.CupEntry, in CupEntryUpdateInput) {
	if before == nil || before.ID == "" {
		return
	}
	note := strings.TrimSpace(in.AdminNote)
	newStatus := model.CupEntryStatus(strings.TrimSpace(in.Status))
	noteChanged := note != before.AdminNote
	statusChanged := newStatus != "" && newStatus != before.Status
	if !noteChanged && !statusChanged {
		return
	}
	rejected := newStatus == model.CupEntryRejected
	if !rejected && !noteChanged {
		return // 只是 collected↔provisioned 状态翻动、没有新备注——不打扰人
	}

	var recipients []string
	if rejected && before.BuiltTeamID != "" {
		recipients = s.teamMemberUserIDs(before.BuiltTeamID)
	} else if len(before.BuiltUserIDs) > 0 {
		recipients = []string{before.BuiltUserIDs[0]}
	}
	if len(recipients) == 0 {
		return
	}

	title := "合作赛事名单 · " + before.TeamName
	body := "赛事组更新了名单单的处理结果。"
	if rejected {
		body = "名单单被赛事组退回，请联系赛事组确认原因。"
	}
	if note != "" {
		body += " 赛事组备注：" + note
	}
	for _, uid := range recipients {
		_ = s.Notify(uid, NotifyCupEntry, title, body, "/worlds-edge-cup")
	}
}

func (s *Service) DeleteCupEntry(id string) error {
	res := s.DB.Where("id = ?", id).Delete(&model.CupEntry{})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return model.ErrNotFound
	}
	return nil
}

// ---- 模板与导出 ----

func (s *Service) TemplateCupEntriesCSV() []byte {
	var sb strings.Builder
	cw := csv.NewWriter(&sb)
	header := []string{}
	for _, col := range cupEntryColumns {
		header = append(header, col.Header)
	}
	_ = cw.Write(header)
	_ = cw.Write([]string{"霜火小队", "FF", "霜火", "QQ 10001", "橘子", "雪线", ""})
	_ = cw.Write([]string{"星轨列车", "ST", "星轨", "QQ 10002", "晴空", "队员二", "队员三"})
	cw.Flush()
	return []byte("\xef\xbb\xbf" + sb.String()) // BOM：甲方用 Excel 打开不乱码
}

type CupExportRow struct {
	TeamName string
	TeamTag  string
	Role     string // captain / member
	Nick     string
	Username string
	Password string
}

// ExportCupEntriesCSV 把已开通条目的账号密码导出成分发清单。
// 明文只在 BuiltCreds 留档里有，hash 反推不出来——这就是分发闭环的落点。
func (s *Service) ExportCupEntriesCSV(eventKey string) ([]byte, error) {
	// 波 P124.1：分发清单发回甲方，站内 self 单没有开通凭据，混进去是空行。
	q := s.DB.Where("status = ? AND source = ?", model.CupEntryProvisioned, model.CupEntrySourceRoster)
	if ek := strings.TrimSpace(eventKey); ek != "" {
		q = q.Where("event_key = ?", ek)
	}
	var entries []model.CupEntry
	if err := q.Order("created_at").Find(&entries).Error; err != nil {
		return nil, err
	}
	var sb strings.Builder
	cw := csv.NewWriter(&sb)
	_ = cw.Write([]string{"队名", "队标", "角色", "昵称", "用户名", "密码"})
	for _, e := range entries {
		for i, pair := range strings.Split(e.BuiltCreds, ",") {
			u, p, ok := strings.Cut(pair, ":")
			if !ok {
				continue
			}
			role, nick := "member", ""
			if i == 0 {
				role, nick = "captain", e.CaptainNick
			} else if i-1 < len(e.Players) {
				nick = e.Players[i-1].Nick
			}
			_ = cw.Write([]string{e.TeamName, e.TeamTag, role, nick, u, p})
		}
	}
	cw.Flush()
	if err := cw.Error(); err != nil {
		return nil, err
	}
	return []byte("\xef\xbb\xbf" + sb.String()), nil
}

// ---- 批量开通 ----

type ProvisionCupEntriesInput struct {
	IDs      []string `json:"ids"`
	Prefix   string   `json:"prefix"`   // 用户名前缀（手动设置，2-10 位字母数字）
	Password string   `json:"password"` // 空 = 每账号随机 9 位数字；手填须 ≥8 位
	Role     string   `json:"role"`     // 账号角色，默认 player
}

type CupCredential struct {
	Username string `json:"username"`
	Password string `json:"password"`
	Nick     string `json:"nick"`
	Role     string `json:"role"` // captain / member
}

type ProvisionEntryOutcome struct {
	EntryID     string          `json:"entryId"`
	TeamName    string          `json:"teamName"`
	Status      string          `json:"status"` // provisioned / skipped
	Reason      string          `json:"reason,omitempty"`
	Credentials []CupCredential `json:"credentials,omitempty"`
}

type ProvisionResult struct {
	Total   int                     `json:"total"`
	Done    int                     `json:"done"`
	Skipped int                     `json:"skipped"`
	Results []ProvisionEntryOutcome `json:"results"`
}

// cupInviteCode 生成 8 位邀请码（大小写字母数字），撞库重试。
func (s *Service) cupInviteCode() (string, error) {
	const letters = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"
	rnd := rand.New(rand.NewSource(time.Now().UnixNano()))
	for attempt := 0; attempt < 10; attempt++ {
		b := make([]byte, 8)
		for i := range b {
			b[i] = letters[rnd.Intn(len(letters))]
		}
		code := string(b)
		var taken int64
		if err := s.DB.Model(&model.Team{}).Where("invite_code = ?", code).Count(&taken).Error; err != nil {
			return "", err
		}
		if taken == 0 {
			return code, nil
		}
	}
	return "", BadRequest("邀请码撞号过多，重试一次")
}

// cupNextSeq 从现有用户名里推前缀的下一个序号：wc007 存在 → 从 008 起。
func (s *Service) cupNextSeq(prefix string) (int, error) {
	var names []string
	if err := s.DB.Model(&model.User{}).
		Where("username LIKE ?", prefix+"%").
		Pluck("username", &names).Error; err != nil {
		return 0, err
	}
	max := 0
	for _, n := range names {
		rest, ok := strings.CutPrefix(strings.ToLower(n), prefix)
		if !ok {
			continue
		}
		if v, err := strconv.Atoi(rest); err == nil && v > max {
			max = v
		}
	}
	return max, nil
}

// ProvisionCupEntries 批量开通：逐条采集单建账号（队长+队员）→ 建队 →
// 分配 → 回链。每条一个事务边界内的「尽量原子」：账号创建走现成的
// CreateUserByAdmin（唯一性/角色校验/bcrypt 全复用它），队与成员在最后落，
// 建队失败（队名撞车）时账号已建——记入 reason 让运营手工处置，不静默吞。
func (s *Service) ProvisionCupEntries(actor *model.User, in ProvisionCupEntriesInput) (*ProvisionResult, error) {
	if err := s.RequireAdminAccess(actor); err != nil {
		return nil, err
	}
	prefix := strings.ToLower(strings.TrimSpace(in.Prefix))
	if len(prefix) < 2 || len(prefix) > 10 {
		return nil, BadRequest("用户名前缀需为 2-10 位字母或数字")
	}
	for _, r := range prefix {
		if (r < 'a' || r > 'z') && (r < '0' || r > '9') {
			return nil, BadRequest("用户名前缀只能是小写字母或数字")
		}
	}
	password := strings.TrimSpace(in.Password)
	if password == "" {
		// 波 P126.5：9 位数字、首位 1-9 防前导零;crypto/rand 出数。
		password = randomDigits9()
	} else if len(password) < adminCreatePasswordMin {
		return nil, BadRequest("密码至少 %d 位（bcrypt 与注册口径一致）", adminCreatePasswordMin)
	}

	seq, err := s.cupNextSeq(prefix)
	if err != nil {
		return nil, err
	}

	result := &ProvisionResult{}
	for _, id := range in.IDs {
		var entry model.CupEntry
		out := ProvisionEntryOutcome{EntryID: id, Status: "skipped"}
		if err := s.DB.Where("id = ?", id).First(&entry).Error; err != nil {
			out.Reason = "采集单不存在"
			result.Results = append(result.Results, out)
			result.Skipped++
			continue
		}
		out.TeamName = entry.TeamName
		if entry.Status == model.CupEntryProvisioned {
			out.Reason = "已开通"
			result.Results = append(result.Results, out)
			result.Skipped++
			continue
		}
		result.Total++

		// 队名撞车先判（Team.Name 唯一索引）：撞了就不建号，运营改名重开。
		var dup int64
		if err := s.DB.Model(&model.Team{}).Where("name = ?", entry.TeamName).Count(&dup).Error; err != nil {
			return nil, err
		}
		if dup > 0 {
			out.Reason = "队名已被占用"
			result.Results = append(result.Results, out)
			result.Skipped++
			continue
		}

		// 账号：队长 + 队员。CreateUserByAdmin 每账号查一次重名，
		// 序号推进时同步进 taken 集合，避免同批内自撞。
		taken := map[string]bool{}
		var used []string
		s.DB.Model(&model.User{}).Where("username LIKE ?", prefix+"%").Pluck("username", &used)
		for _, u := range used {
			taken[strings.ToLower(u)] = true
		}
		newUsername := func() string {
			for {
				seq++
				name := fmt.Sprintf("%s%03d", prefix, seq)
				if !taken[strings.ToLower(name)] {
					taken[strings.ToLower(name)] = true
					return name
				}
			}
		}

		creds := make([]CupCredential, 0, 1+len(entry.Players))
		createdUserIDs := []string{}
		crew := append([]model.CupPlayer{{Nick: entry.CaptainNick}}, entry.Players...)
		roles := append([]model.MemberRole{model.MemberCaptain}, repeatMember(len(entry.Players))...)
		var captain *model.User
		failedAt := -1
		for i, person := range crew {
			username := newUsername()
			// 波 P126：队长自己填的账号优先——撞名退回随机。
			if i == 0 && entry.CaptainUsername != "" && !taken[strings.ToLower(entry.CaptainUsername)] {
				username = entry.CaptainUsername
				taken[strings.ToLower(username)] = true
			}
			// 波 P126.3：队员行自带账号——撞名同样退回随机。
			if i > 0 && person.Username != "" && !taken[strings.ToLower(person.Username)] {
				username = person.Username
				taken[strings.ToLower(username)] = true
			}
			nick := person.Nick
			if nick == "" {
				nick = username
			}
			view, err := s.CreateUserByAdmin(actor, AdminCreateUserInput{
				Username: username,
				Email:    username + "@cup.local",
				Password: password,
				Role:     in.Role,
				Nickname: nick,
			})
			if err != nil {
				failedAt = i
				out.Reason = fmt.Sprintf("建号失败（%s）：%s", username, err.Error())
				break
			}
			_ = view
			var u model.User
			if err := s.DB.Where("username = ?", username).First(&u).Error; err != nil { // P126.3
				failedAt = i
				out.Reason = "建号后回查失败：" + err.Error()
				break
			}
			createdUserIDs = append(createdUserIDs, u.ID)
			creds = append(creds, CupCredential{
				Username: username, Password: password, Nick: nick,
				Role: string(roles[i]),
			})
			if i == 0 {
				cop := u
				captain = &cop
			}
			// 波 P126.3：队员行的头像 / 排位 / 历史段位 → 各自账号落位。
			if i > 0 {
				ups := map[string]any{}
				if person.Avatar != "" {
					ups["avatar_url"] = person.Avatar
				}
				if person.RankShot != "" {
					ups["rank_screenshot_url"] = person.RankShot
				}
				if person.HistRank != "" {
					ups["history_rank_screenshot_url"] = person.HistRank
				}
				if len(ups) > 0 {
					s.DB.Model(&u).Updates(ups)
				}
			}
		}
		if failedAt >= 0 {
			// 账号建了一半失败：留 createdUserIDs 进 note 方便运营清理，条目不推进。
			if len(createdUserIDs) > 0 {
				out.Reason += fmt.Sprintf("（已建 %d 个账号待处理）", len(createdUserIDs))
			}
			result.Results = append(result.Results, out)
			result.Skipped++
			continue
		}

		// 战队 + 成员。
		tag := entry.TeamTag
		if tag == "" {
			tag = fallbackTag(entry.TeamName)
		}
		code, err := s.cupInviteCode()
		if err != nil {
			out.Reason = err.Error()
			result.Results = append(result.Results, out)
			result.Skipped++
			continue
		}
		// 波 P126：队长的头像 / 排位 / 历史段位截图落位到账号上
		// （AdminCreateUserInput 不收这三样,建完直接补列）。
		if captain != nil {
			ups := map[string]any{}
			if entry.CaptainAvatar != "" {
				ups["avatar_url"] = entry.CaptainAvatar
			}
			if entry.RankShotURL != "" {
				ups["rank_screenshot_url"] = entry.RankShotURL
			}
			if entry.HistoryRankShotURL != "" {
				ups["history_rank_screenshot_url"] = entry.HistoryRankShotURL
			}
			if len(ups) > 0 {
				s.DB.Model(&captain).Updates(ups)
			}
		}
		team := model.Team{
			ID:          uuid.NewString(),
			Name:        entry.TeamName,
			Tag:         tag,
			CaptainID:   captain.ID,
			InviteCode:  code,
			Status:      "active",
			Description: "由杯赛名单批量开通",
			// 波 P126：收集表单带了队徽就直接落位（roster 单为空不碍事）。
			LogoURL: entry.TeamLogoURL,
		}
		if err := s.DB.Create(&team).Error; err != nil {
			out.Reason = "建队失败：" + err.Error()
			result.Results = append(result.Results, out)
			result.Skipped++
			continue
		}
		for i, uid := range createdUserIDs {
			m := model.TeamMember{
				ID:     uuid.NewString(),
				TeamID: team.ID,
				UserID: uid,
				Role:   roles[i],
			}
			if err := s.DB.Create(&m).Error; err != nil {
				out.Reason = "分配失败：" + err.Error()
				result.Results = append(result.Results, out)
				result.Skipped++
				continue
			}
		}

		pairs := make([]string, 0, len(creds))
		for _, cr := range creds {
			pairs = append(pairs, cr.Username+":"+cr.Password)
		}
		entry.Status = model.CupEntryProvisioned
		entry.BuiltTeamID = team.ID
		entry.BuiltUserIDs = model.StringList(createdUserIDs)
		entry.BuiltCreds = truncateRunes(strings.Join(pairs, ","), 512)
		if err := s.DB.Save(&entry).Error; err != nil {
			return nil, err
		}
		out.Status = "provisioned"
		out.Credentials = creds
		result.Results = append(result.Results, out)
		result.Done++
	}
	return result, nil
}

func repeatMember(n int) []model.MemberRole {
	out := make([]model.MemberRole, n)
	for i := range out {
		out[i] = model.MemberMember
	}
	return out
}

// fallbackTag 队名没给 tag 时从队名推：取队名里的拉丁字母，没有就 TEAM。
func fallbackTag(name string) string {
	var b strings.Builder
	for _, r := range strings.ToUpper(name) {
		if r >= 'A' && r <= 'Z' && b.Len() < 3 {
			b.WriteRune(r)
		}
	}
	if b.Len() == 0 {
		return "TEAM"
	}
	return b.String()
}

// ---- 玩家侧（杯页）----

type CupMeView struct {
	EventKey string `json:"eventKey"`
	// Entry 是我所在战队的采集单（开通后才有）：状态与备注进反馈面板。
	Entry *model.CupEntry `json:"entry"`
	// Team 是我所在的队（取第一支）；MemberRole / IsCaptain 决定杯页权限。
	Team          *model.Team          `json:"team"`
	MemberRole    string               `json:"memberRole"`
	IsCaptain     bool                 `json:"isCaptain"`
	Registrations []model.Registration `json:"registrations"`
	// SeriesTournaments 是系列下已建的全部赛事：杯页列出，报名开放与否前端判。
	SeriesTournaments []model.Tournament `json:"seriesTournaments"`
	// Members（波 P124）是我这支队的成员名单——杯页「我的战队」列人用。
	Members []CupMemberView `json:"members"`

	// 波 P145.7：渐进式赛程 + 报名分房。
	// SeriesStages 把系列赛事归成七条轨道并算好状态（open / locked / done），
	// 杯页只展开 open 与 done——1 月 8 日开打前不再把 1 月 17 日的总决赛
	// 跟 16 个海选房一起摊在队长面前。
	SeriesStages []CupSeriesStage `json:"seriesStages"`
	// StageUnlock 是生效的解锁闸（auto = 按时间）。
	StageUnlock string `json:"stageUnlock"`
	// EntryTournament 是母赛事（整届报名池）：队长的「报名海选」打它，
	// 不再从 16 个海选房里挑一间。
	EntryTournament *model.Tournament `json:"entryTournament"`
	// PoolRegistered 是我这支队已经报进池子了（母赛事有报名）。
	PoolRegistered bool `json:"poolRegistered"`
	// PoolRegistration 是我这支队在母赛事（报名池）的报名行：
	// status 是名额口径、reviewStatus 是审核口径（波 P146）。
	PoolRegistration *model.Registration `json:"poolRegistration"`
	// MyDrawRoom 是我这支队的海选房（stage 文案），空 = 还没抽。
	MyDrawRoom string `json:"myDrawRoom"`
	// MyDrawnAt 是分房时刻。
	MyDrawnAt *time.Time `json:"myDrawnAt"`
}

// CupMemberView 是杯页战队卡的成员行。
type CupMemberView struct {
	UserID    string `json:"userId"`
	Nickname  string `json:"nickname"`
	Username  string `json:"username"`
	AvatarURL string `json:"avatarUrl"`
	Role      string `json:"role"`
	RankTier  string `json:"rankTier"`
}

// CupMe 汇总当前登录玩家的杯赛视角：我的队、采集单、报名、系列赛事。
// 未在任何队 / 队没有采集单时对应字段为 null，前端各板块自行降级。
func (s *Service) CupMe(user *model.User) (*CupMeView, error) {
	// 两个 slice 在这里就落成空值：早退路径（没队）也保证序列化成 [] 不是 null——
	// 前端 CupPanels 直接 .length，null 就是 RENDER/ERROR 那一屏。
	// 波 P146：当前届从设置读，不再钉死 CupEventKey 常量——第二届时改设置就行。
	eventKey := s.CupActiveEventKey()
	view := &CupMeView{
		EventKey:          eventKey,
		Registrations:     []model.Registration{},
		SeriesTournaments: []model.Tournament{},
		SeriesStages:      []CupSeriesStage{},
		StageUnlock:       CupStageUnlockAuto,
	}

	var memberships []model.TeamMember
	if err := s.DB.Where("user_id = ?", user.ID).Order("joined_at").Find(&memberships).Error; err != nil {
		return nil, err
	}
	seenTeam := map[string]bool{}
	teamIDs := []string{}
	for _, m := range memberships {
		if m.TeamID != "" && !seenTeam[m.TeamID] {
			seenTeam[m.TeamID] = true
			teamIDs = append(teamIDs, m.TeamID)
		}
	}
	// 波 P147：这里原来是一句 `if len(teamIDs) == 0 { return view, nil }`。
	// 没队的玩家因此连 seriesStages 都拿不到——杯页「赛程安排」整章退成
	// 「比赛时间待公布」的静态文案，可届次明明已经建好、轨道明明在库里。
	// 队伍那三段（我的队 / 名单单 / 我的报名）才是队级的，包起来跳过；
	// 系列与轨道是页级的，谁都得看。
	hasTeam := len(teamIDs) > 0
	if hasTeam {
		var myTeams []model.Team
		if err := s.DB.Where("id IN ?", teamIDs).Order("name").Find(&myTeams).Error; err != nil {
			return nil, err
		}
		if len(myTeams) > 0 {
			// 波 P124.1：玩家在多支队里时，优先挑有杯赛单的那支——
			// Order("name") 是字母序，杯赛队中文名排在后面就选错了。
			pick := myTeams[0]
			var entryTeams []string
			s.DB.Model(&model.CupEntry{}).Where("event_key = ? AND built_team_id IN ?", eventKey, teamIDs).
				Distinct().Pluck("built_team_id", &entryTeams)
			entrySet := map[string]bool{}
			for _, id := range entryTeams {
				entrySet[id] = true
			}
			for _, t := range myTeams {
				if entrySet[t.ID] {
					pick = t
					break
				}
			}
			view.Team = &pick
			for _, m := range memberships {
				if m.TeamID == pick.ID {
					view.MemberRole = string(m.Role)
					view.IsCaptain = m.Role == model.MemberCaptain
					break
				}
			}
			// 成员名单（波 P124）：杯页战队卡列人。
			var members []model.TeamMember
			if err := s.DB.Where("team_id = ?", pick.ID).Preload("User").
				Order("joined_at").Find(&members).Error; err != nil {
				return nil, err
			}
			view.Members = []CupMemberView{}
			for _, m := range members {
				row := CupMemberView{UserID: m.UserID, Role: string(m.Role)}
				if m.User != nil {
					row.Nickname = m.User.Nickname
					row.Username = m.User.Username
					row.AvatarURL = m.User.AvatarURL
					row.RankTier = string(m.User.RankTier)
				}
				view.Members = append(view.Members, row)
			}
		}
	}

	// 名单单与我的报名是队级的——没队就不用查。
	if hasTeam {
		var entries []model.CupEntry
		if err := s.DB.Where("built_team_id IN ?", teamIDs).
			Order("updated_at DESC").Find(&entries).Error; err != nil {
			return nil, err
		}
		if len(entries) > 0 {
			e := entries[0]
			// 波 P124.2：self 单报名后队员进进出出，单里的 players 是报名时刻
			// 的快照——杯页已经 live 拉 team_members,这里用同一份 live 数据
			// 重排,两个源不再对不上（captain 按当前队长排前）。
			if e.Source == model.CupEntrySourceSelf && view.Team != nil && len(view.Members) > 0 {
				live := make([]model.CupPlayer, 0, len(view.Members))
				capNick := ""
				for _, m := range view.Members {
					nick := m.Nickname
					if nick == "" {
						nick = m.Username
					}
					if m.Role == string(model.MemberCaptain) || (capNick == "" && m.UserID == view.Team.CaptainID) {
						capNick = nick
					}
					live = append(live, model.CupPlayer{Nick: nick})
				}
				// captain 排首位
				for i, p := range live {
					if p.Nick == capNick {
						live[0], live[i] = live[i], live[0]
						break
					}
				}
				e.Players = live
				if capNick != "" {
					e.CaptainNick = capNick
				}
				view.Entry = &e
			} else {
				view.Entry = &e
			}
		}

		var regs []model.Registration
		if err := s.DB.Where("team_id IN ?", teamIDs).
			Preload("Team").Preload("Tournament").
			Order("created_at DESC").Limit(30).Find(&regs).Error; err != nil {
			return nil, err
		}
		view.Registrations = regs
	}

	var ts []model.Tournament
	if err := s.DB.Where("series = ?", eventKey).
		Order("starts_at ASC").Limit(80).Find(&ts).Error; err != nil {
		return nil, err
	}
	view.SeriesTournaments = ts

	// 波 P145.7：归轨 + 算解锁态。杯页赛程安排吃 seriesStages，
	// seriesTournaments 留着给老前端与后台。
	stagesView, err := s.CupSeriesStageView(eventKey)
	if err != nil {
		return nil, err
	}
	view.SeriesStages = stagesView.Stages
	view.StageUnlock = stagesView.Unlock
	if parent := cupEntryTournament(ts); parent != nil {
		view.EntryTournament = parent
	}

	// 波 P145.7：我这支队报没报进池子、抽到哪个房。
	// 波 P146：顺带把**报名行**本身带出去——杯页那个唯一的报名按钮要按
	// reviewStatus 决定显示「报名 / 审核中 / 已入池」，前端不必再去
	// registrations 里翻（那份只有 30 条上限）。
	if len(teamIDs) > 0 {
		if view.EntryTournament != nil {
			var reg model.Registration
			err := s.DB.Where("tournament_id = ? AND team_id IN ?", view.EntryTournament.ID, teamIDs).
				Order("created_at ASC").First(&reg).Error
			if err == nil {
				view.PoolRegistered = true
				view.PoolRegistration = &reg
			}
		}
		var e model.CupEntry
		if err := s.DB.Where("event_key = ? AND built_team_id IN ? AND draw_room <> ''",
			eventKey, teamIDs).Order("drawn_at DESC").First(&e).Error; err == nil {
			view.MyDrawRoom = e.DrawRoom
			view.MyDrawnAt = e.DrawnAt
		}
		// 波 P147.5：**有报名没名单单**的队也要看得见自己抽到哪。
		// 房号原来只读 CupEntry.DrawRoom，而队长从杯页直接报进池子的队
		// 没有名单单——抽进房了，杯页那张卡却只说「已入池，等抽签」。
		// 报名本身就在海选场次里，那场的 stage 就是房号。
		if view.MyDrawRoom == "" && len(view.SeriesStages) > 0 {
			var mine []model.Registration
			if err := s.DB.Where("team_id IN ?", teamIDs).
				Order("created_at DESC").Limit(40).Find(&mine).Error; err == nil {
				roomOf := map[string]string{}
				for _, st := range stagesView.Stages {
					for _, t := range st.Rows {
						roomOf[t.ID] = st.Key
					}
				}
				poolID := ""
				if view.EntryTournament != nil {
					poolID = view.EntryTournament.ID
				}
				for _, r := range mine {
					if r.TournamentID == poolID {
						continue // 池子那条是报名本身，不是房
					}
					if roomOf[r.TournamentID] == "" {
						continue
					}
					var t model.Tournament
					if err := s.DB.Select("stage", "title").First(&t, "id = ?", r.TournamentID).Error; err == nil && t.Stage != "" {
						view.MyDrawRoom = t.Stage
						view.MyDrawnAt = &r.CreatedAt
						break
					}
				}
			}
		}
	}
	return view, nil
}

// ---- 站内报名（波 P124）----

// CupRegisterInput 是站内用户报杯赛的入参：报哪支队。
type CupRegisterInput struct {
	TeamID string `json:"teamId"`
}

// RegisterCupEntry 让站内用户把自己已有的队报进杯赛——不再只走甲方名单。
// 与开通单的区别：队已经在站内存在，报名那一刻就是 provisioned，
// 不需要建号建队；players 从队成员现拉。幂等：同队同 eventKey 已有
// self 单直接返回；已有 roster 单（甲方名单占着）拒绝，让赛事组在后台处理。
func (s *Service) RegisterCupEntry(user *model.User, in CupRegisterInput) (*model.CupEntry, error) {
	teamID := strings.TrimSpace(in.TeamID)
	if teamID == "" {
		return nil, BadRequest("选一支要参赛的战队")
	}
	var team model.Team
	if err := s.DB.First(&team, "id = ?", teamID).Error; err != nil {
		return nil, BadRequest("战队不存在")
	}
	var member model.TeamMember
	if err := s.DB.Where("team_id = ? AND user_id = ?", team.ID, user.ID).
		First(&member).Error; err != nil {
		return nil, Forbidden("你不在这一支队里")
	}

	var existing model.CupEntry
	err := s.DB.Where("event_key = ? AND built_team_id = ?", CupEventKey, team.ID).
		Order("updated_at DESC").First(&existing).Error
	if err == nil {
		if existing.Source == model.CupEntrySourceSelf {
			return &existing, nil
		}
		return nil, BadRequest("这支队在赛事组名单里——报名的事找赛事组确认")
	}
	// 波 P124.1：名单单可能还没开通（collected 单 built_team_id 是空的），
	// 上面的查法漏掉——同队名再堵一层，否则甲方名单和站内报名各拿一行单。
	var nameClash model.CupEntry
	err = s.DB.Where("event_key = ? AND team_name = ?", CupEventKey, team.Name).
		Order("updated_at DESC").First(&nameClash).Error
	if err == nil && nameClash.Source != model.CupEntrySourceSelf {
		return nil, BadRequest("名单里有一支同名的队——报名的事找赛事组确认")
	}

	// 队员现拉：队长排第一，其余进 players。
	var members []model.TeamMember
	if err := s.DB.Where("team_id = ?", team.ID).Preload("User").
		Order("joined_at").Find(&members).Error; err != nil {
		return nil, ErrFromDB(err, "读取队员失败")
	}
	captainNick, captainID := team.Name, ""
	players := []model.CupPlayer{}
	userIDs := model.StringList{}
	for _, m := range members {
		userIDs = append(userIDs, m.UserID)
		if m.User == nil {
			continue
		}
		nick := strings.TrimSpace(m.User.Nickname)
		if nick == "" {
			nick = m.User.Username
		}
		if m.Role == model.MemberCaptain {
			captainNick, captainID = nick, m.UserID
			continue
		}
		players = append(players, model.CupPlayer{Nick: nick})
	}
	if captainID == "" {
		captainNick, captainID = user.Username, user.ID
	}

	entry := &model.CupEntry{
		ID:           uuid.NewString(),
		EventKey:     CupEventKey,
		BatchID:      "self-" + team.ID[:8],
		TeamName:     team.Name,
		TeamTag:      team.Tag,
		CaptainNick:  captainNick,
		Players:      players,
		Status:       model.CupEntryProvisioned,
		Source:       model.CupEntrySourceSelf,
		BuiltTeamID:  team.ID,
		BuiltUserIDs: userIDs,
	}
	if err := s.DB.Create(entry).Error; err != nil {
		return nil, ErrFromDB(err, "报名写入失败")
	}
	// 波 P124.2：站内报名通知管理员——名单流有 P120b,站内流不能没人知道。
	s.notifySelfRegistration(entry)
	return entry, nil
}

// notifySelfRegistration 波 P124.2：站内 self 单落库后踢一脚所有 admin。
// 通知失败不拦报名——人已经报上了,通知是锦上添花。
func (s *Service) notifySelfRegistration(entry *model.CupEntry) {
	var admins []model.User
	if err := s.DB.Model(&model.User{}).
		Where("role = ?", model.RoleAdmin).
		Limit(50).Find(&admins).Error; err != nil {
		return
	}
	title := "站内报名 · " + entry.TeamName
	body := entry.TeamName + "（" + entry.TeamTag + "）从杯页自己报了进来,共 " +
		fmt.Sprint(len(entry.Players)) + " 人——去杯赛名单看看。"
	for _, a := range admins {
		_ = s.Notify(a.ID, NotifyCupEntry, title, body, "/admin/cup-entries")
	}
}

// ---- 公开收集页（波 P126）----

// CupCheckinInput 是队长收集表单的提交体：账号 + 名称 + 战队信息 + 队员分配。
type CupCheckinInput struct {
	CaptainUsername string             `json:"captainUsername"`
	CaptainNick     string             `json:"captainNick"`
	CaptainContact  string             `json:"captainContact"`
	TeamName        string             `json:"teamName"`
	TeamTag         string             `json:"teamTag"`
	Members         []CupCheckinMember `json:"members"`
	// 波 P126 可选图片：匿名上传端点回的路径（/uploads/...）。
	AvatarURL          string `json:"avatarUrl"`
	RankShotURL        string `json:"rankShotUrl"`
	HistoryRankShotURL string `json:"historyRankShotUrl"`
	TeamLogoURL        string `json:"teamLogoUrl"`
}

// checkinImagePath 只认上传端点自己的产物：/uploads/ 前缀 + 无 ..。
func checkinImagePath(v string) (string, bool) {
	v = strings.TrimSpace(v)
	if v == "" {
		return "", true
	}
	if !strings.HasPrefix(v, "/uploads/") || strings.Contains(v, "..") || len(v) > 512 {
		return "", false
	}
	return v, true
}

// CupCheckinMember 是一条队员分配行（波 P126.3：账号 + 头像齐上）。
type CupCheckinMember struct {
	Username    string `json:"username"`
	Nick        string `json:"nick"`
	Contact     string `json:"contact"`
	AvatarUrl   string `json:"avatarUrl"`
	RankShotUrl string `json:"rankShotUrl"`
	HistRankUrl string `json:"histRankUrl"`
}

var (
	checkinUsernameRe = regexp.MustCompile(`^[A-Za-z0-9_]{3,24}$`)
	checkinTagRe      = regexp.MustCompile(`^[A-Za-z0-9]{1,8}$`)
)

// SubmitCupCheckin 收一纸队长报名表（波 P126）。落 cup_entries：
// source=form、status=collected，走 P119 既有开通链——表单只是第三种
// 入口（甲方 CSV / 站内 self / 公开表单），下游一条链。
//
// 幂等口径：同 eventKey 同队标——
//   - 已有 form 单 → 覆盖更新（队长改名单重交；已开通的只改数据不回炉）
//   - 撞 roster/self 单 → 400，找赛事组
func (s *Service) SubmitCupCheckin(in CupCheckinInput) (*model.CupEntry, error) {
	in.CaptainUsername = strings.TrimSpace(in.CaptainUsername)
	in.CaptainNick = strings.TrimSpace(in.CaptainNick)
	in.TeamName = strings.TrimSpace(in.TeamName)
	in.TeamTag = strings.ToUpper(strings.TrimSpace(in.TeamTag))
	if !checkinUsernameRe.MatchString(in.CaptainUsername) {
		return nil, BadRequest("账号需为 3-24 位字母、数字或下划线")
	}
	if in.CaptainNick == "" || len([]rune(in.CaptainNick)) > 24 {
		return nil, BadRequest("名称（队长昵称）必填，最多 24 字")
	}
	if len([]rune(in.TeamName)) < 2 || len([]rune(in.TeamName)) > 48 {
		return nil, BadRequest("战队名称需 2-48 字")
	}
	if !checkinTagRe.MatchString(in.TeamTag) {
		return nil, BadRequest("战队缩写需 1-8 位字母或数字")
	}
	if len(in.Members) > 6 {
		return nil, BadRequest("队员最多 6 人")
	}
	avatar, ok1 := checkinImagePath(in.AvatarURL)
	rankShot, ok2 := checkinImagePath(in.RankShotURL)
	histShot, ok3 := checkinImagePath(in.HistoryRankShotURL)
	logo, ok4 := checkinImagePath(in.TeamLogoURL)
	if !ok1 || !ok2 || !ok3 || !ok4 {
		return nil, BadRequest("图片地址不合法——用页面上的上传入口")
	}

	players := make([]model.CupPlayer, 0, len(in.Members))
	seenUsernames := map[string]bool{strings.ToLower(in.CaptainUsername): true}
	for i, m := range in.Members {
		m.Username = strings.ToLower(strings.TrimSpace(m.Username))
		m.Nick = strings.TrimSpace(m.Nick)
		m.Contact = strings.TrimSpace(m.Contact)
		if m.Nick == "" {
			return nil, BadRequest("第 %d 行队员昵称为空——填昵称或删掉这行", i+1)
		}
		if m.Username != "" && !checkinUsernameRe.MatchString(m.Username) {
			return nil, BadRequest("第 %d 行队员账号需为 3-24 位字母、数字或下划线", i+1)
		}
		if m.Username != "" && seenUsernames[strings.ToLower(m.Username)] {
			return nil, BadRequest("账号 %s 重复了——队员之间不能撞", m.Username)
		}
		seenUsernames[strings.ToLower(m.Username)] = true
		av, okAv := checkinImagePath(m.AvatarUrl)
		rk, okRk := checkinImagePath(m.RankShotUrl)
		hh, okHh := checkinImagePath(m.HistRankUrl)
		if !okAv || !okRk || !okHh {
			return nil, BadRequest("第 %d 行队员图片地址不合法", i+1)
		}
		players = append(players, model.CupPlayer{Nick: m.Nick, Contact: m.Contact, Username: m.Username, Avatar: av, RankShot: rk, HistRank: hh})
	}

	var existing model.CupEntry
	err := s.DB.Where("event_key = ? AND team_tag = ?", CupEventKey, in.TeamTag).
		Order("updated_at DESC").First(&existing).Error
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrFromDB(err, "查队标失败")
	}
	if err == nil && existing.Source != model.CupEntrySourceForm {
		return nil, BadRequest("缩写 %s 已经在赛事名单里——报名的事找赛事组确认", in.TeamTag)
	}
	if err == nil {
		// 覆盖更新 form 单——struct Save 而不是 map Updates:players 是
		// serializer:json 的 jsonb 列,map 路径不走 serializer 直接
		// 类型炸 42804 (record vs jsonb)。
		existing.TeamName = in.TeamName
		existing.CaptainNick = in.CaptainNick
		existing.CaptainContact = strings.TrimSpace(in.CaptainContact)
		existing.CaptainUsername = in.CaptainUsername
		existing.Players = players
		existing.CaptainAvatar = avatar
		existing.RankShotURL = rankShot
		existing.HistoryRankShotURL = histShot
		existing.TeamLogoURL = logo
		if existing.Status != model.CupEntryProvisioned {
			existing.Status = model.CupEntryCollected
		}
		if err := s.DB.Save(&existing).Error; err != nil {
			return nil, ErrFromDB(err, "更新报名表单失败")
		}
		return &existing, nil
	}
	entry := &model.CupEntry{
		ID:                 uuid.New().String(),
		EventKey:           CupEventKey,
		BatchID:            "checkin-" + in.TeamTag,
		TeamName:           in.TeamName,
		TeamTag:            in.TeamTag,
		CaptainNick:        in.CaptainNick,
		CaptainContact:     strings.TrimSpace(in.CaptainContact),
		CaptainUsername:    in.CaptainUsername,
		CaptainAvatar:      avatar,
		RankShotURL:        rankShot,
		HistoryRankShotURL: histShot,
		TeamLogoURL:        logo,
		Players:            players,
		Status:             model.CupEntryCollected,
		Source:             model.CupEntrySourceForm,
	}
	if err := s.DB.Create(entry).Error; err != nil {
		return nil, ErrFromDB(err, "报名表单写入失败")
	}
	return entry, nil
}

// ListCupCheckins 是审核页的数据源：全部 form 单，新 submission 在前。
func (s *Service) ListCupCheckins() ([]model.CupEntry, error) {
	var entries []model.CupEntry
	if err := s.DB.Where("event_key = ? AND source = ?", CupEventKey, model.CupEntrySourceForm).
		Order("created_at DESC").Limit(500).Find(&entries).Error; err != nil {
		return nil, ErrFromDB(err, "读取表单提交失败")
	}
	return entries, nil
}

// ExportCupCheckinsCSV 审核页导出：与分发清单同列（队名/队标/角色/昵称/用户名/密码）。
func (s *Service) ExportCupCheckinsCSV() ([]byte, error) {
	entries, err := s.ListCupCheckins()
	if err != nil {
		return nil, err
	}
	var buf bytes.Buffer
	cw := csv.NewWriter(&buf)
	_ = cw.Write([]string{"队名", "队标", "角色", "昵称", "联系方式", "账号", "状态"})
	for _, e := range entries {
		_ = cw.Write([]string{e.TeamName, e.TeamTag, "captain", e.CaptainNick, e.CaptainContact, e.CaptainUsername, string(e.Status)})
		for _, p := range e.Players {
			_ = cw.Write([]string{e.TeamName, e.TeamTag, "member", p.Nick, p.Contact, "", string(e.Status)})
		}
	}
	cw.Flush()
	return buf.Bytes(), cw.Error()
}

// CupCheckinCredential 是查询结果里的一条账号。
type CupCheckinCredential struct {
	Username string `json:"username"`
	Password string `json:"password"`
	Role     string `json:"role"`
	Nick     string `json:"nick"`
	Avatar   string `json:"avatar,omitempty"`
	RankShot string `json:"rankShot,omitempty"`
}

// CupCheckinLookup 是队长按队标/账号查自己的开通结果。
type CupCheckinLookup struct {
	TeamName    string                 `json:"teamName"`
	TeamTag     string                 `json:"teamTag"`
	Status      string                 `json:"status"`
	Credentials []CupCheckinCredential `json:"credentials"`
}

// LookupCupCheckin 队长按队标（或队长账号）查自己那单。
// 命中 form 单才给查——roster/self 单是甲方与站内来源,不在这条通道里。
// 密码从 BuiltCreds 拆（user:pass 逗号分,crew 顺序 = 队长在前）。
func (s *Service) LookupCupCheckin(q string) (*CupCheckinLookup, error) {
	q = strings.TrimSpace(q)
	if q == "" {
		return nil, BadRequest("输入队标或队长账号")
	}
	var entry model.CupEntry
	err := s.DB.Where("event_key = ? AND source = ? AND (UPPER(team_tag) = UPPER(?) OR captain_username = ?)",
		CupEventKey, model.CupEntrySourceForm, strings.ToUpper(q), strings.ToLower(q)).
		First(&entry).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, BadRequest("没查到「%s」——检查队标或找赛事组", q)
	}
	if err != nil {
		return nil, ErrFromDB(err, "查询失败")
	}
	out := &CupCheckinLookup{TeamName: entry.TeamName, TeamTag: entry.TeamTag, Status: string(entry.Status)}
	if entry.Status == model.CupEntryProvisioned && entry.BuiltCreds != "" {
		crew := append([]model.CupPlayer{{Nick: entry.CaptainNick, Avatar: entry.CaptainAvatar}}, entry.Players...)
		pairs := strings.Split(entry.BuiltCreds, ",")
		for i, pair := range pairs {
			parts := strings.SplitN(pair, ":", 2)
			if len(parts) != 2 {
				continue
			}
			role, nick, avatar := "member", "", ""
			if i < len(crew) {
				nick = crew[i].Nick
				avatar = crew[i].Avatar
			}
			if i == 0 {
				role = "captain"
			}
			out.Credentials = append(out.Credentials, CupCheckinCredential{
				Username: parts[0], Password: parts[1], Role: role, Nick: nick, Avatar: avatar,
			})
		}
	}
	return out, nil
}

// randomDigits9 返回 9 位数字密码(首位 1-9)。crypto/rand 读不满时退回纳秒种子。
func randomDigits9() string {
	buf := make([]byte, 9)
	if _, err := crand.Read(buf); err != nil {
		rnd := rand.New(rand.NewSource(time.Now().UnixNano()))
		for i := range buf {
			buf[i] = byte(rnd.Intn(10))
		}
	}
	for i, b := range buf {
		buf[i] = byte('0' + b%10)
	}
	if buf[0] == '0' {
		buf[0] = '1'
	}
	return string(buf)
}

// CupEnsurePoolEntry 给「报了名但没有名单单」的队补一条 self 单（波 P148）。
//
// 病：杯页那个唯一的报名按钮打的是 `POST /tournaments/{池}/register`
// ——Registration 那条路（进审核流、进抽签队列）。名单单 `cup_entries`
// 是另一张表，只有走 `/cup/entries/register` 才有。于是队长从杯页直接报名的队
// **进了抽签池、抽到了房，名单台账与导出分发清单里却没有它**，
// 运营点「导出账号密码清单发回甲方」会少人。
//
// 审计器把它报成 MED（「落房的队比名单单多」）。补法放在报名这一侧而不是
// 抽签那一侧：谁报的名谁负责留档，抽签只管发房。
//
// 只在**报名池**上生效（series 非空且这条赛事是池子：stage 归一成 pool），
// 子赛事的报名不补——那些是抽签 / 分场塞进去的，不是队自己报的。
func (s *Service) CupEnsurePoolEntry(user *model.User, tournamentID, teamID string) *model.CupEntry {
	if strings.TrimSpace(tournamentID) == "" || strings.TrimSpace(teamID) == "" {
		return nil
	}
	var t model.Tournament
	if err := s.DB.First(&t, "id = ?", tournamentID).Error; err != nil {
		return nil
	}
	var team model.Team
	if err := s.DB.Preload("Members.User").First(&team, "id = ?", teamID).Error; err != nil {
		return nil
	}
	eventKey := strings.TrimSpace(t.Series)
	if eventKey == "" || CupStageKey(t.Stage) != CupStagePool {
		return nil
	}
	var existing model.CupEntry
	err := s.DB.Where("event_key = ? AND built_team_id = ?", eventKey, team.ID).First(&existing).Error
	if err == nil {
		return &existing
	}
	captainNick, captainUsername := "", ""
	for _, m := range team.Members {
		if m.UserID != team.CaptainID {
			continue
		}
		if m.User != nil {
			captainNick = m.User.Nickname
			captainUsername = m.User.Username
		}
	}
	if captainNick == "" {
		captainNick = team.Name
	}
	entry := &model.CupEntry{
		ID:              uuid.NewString(),
		EventKey:        eventKey,
		BatchID:         "cup-page",
		TeamName:        team.Name,
		TeamTag:         team.Tag,
		CaptainNick:     captainNick,
		CaptainUsername: captainUsername,
		Status:          model.CupEntryProvisioned,
		Source:          model.CupEntrySourceSelf,
		BuiltTeamID:     team.ID,
		Players:         rosterEntryToCupPlayers(&team),
		AdminNote:       "杯页报名自动补的名单单",
		ImportedBy:      user.ID,
		CreatedAt:       time.Now().UTC(),
		UpdatedAt:       time.Now().UTC(),
	}
	if err := s.DB.Create(entry).Error; err != nil {
		// 补不上不影响报名本身——队已经在池子里、审核照走、抽签照抽。
		return nil
	}
	return entry
}

// rosterEntryToCupPlayers 把队成员摊成采集单的 players（队长排首位）。
func rosterEntryToCupPlayers(team *model.Team) []model.CupPlayer {
	out := make([]model.CupPlayer, 0, len(team.Members))
	capNick := ""
	for _, m := range team.Members {
		nick := ""
		if m.User != nil {
			nick = m.User.Nickname
			if nick == "" {
				nick = m.User.Username
			}
		}
		if m.UserID == team.CaptainID {
			capNick = nick
		}
		out = append(out, model.CupPlayer{Nick: nick})
	}
	for i, p := range out {
		if p.Nick == capNick && capNick != "" {
			out[0], out[i] = out[i], out[0]
			break
		}
	}
	return out
}
