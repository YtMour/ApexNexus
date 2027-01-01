package model

import "time"

// CupEntry 是杯赛系列名单的一行采集单（波 P119）。
//
// 合作赛事的第一公里：甲方（世界尽头电竞俱乐部）在他们那边收集队伍信息，
// 回填我们给的模板 CSV 交回来，我们后台导入这张表；随后批量开通——
// 建账号（前缀+序号）、建队、分配进队——导出账号密码清单发回甲方，
// 玩家登录杯页完善资料，队长报名。整条链路见 service/cup_entries.go。
//
// 与 TournamentApplication 的区别：那个是「我要办一场赛事」的申请（format/map/maxTeams），
// 这个是「这支队伍要参赛」的登记。形状不同，不复用。
type CupEntryStatus string

const (
	CupEntryCollected   CupEntryStatus = "collected"   // 已导入，等开通
	CupEntryProvisioned CupEntryStatus = "provisioned" // 已建号建队，账号已发回
	CupEntryRejected    CupEntryStatus = "rejected"    // 资料有问题，退回甲方
)

// CupEntrySource（波 P124）是采集单来源：甲方名单导入，或站内用户自己报名。
const (
	CupEntrySourceRoster = "roster" // 甲方 CSV 名单（默认）
	// CupEntrySourceForm（波 P126）：队长从公开收集页 /cup-checkin 填的。
	CupEntrySourceForm = "form"
	CupEntrySourceSelf = "self" // 站内用户杯页报名
)

// Valid 判断采集单状态取值是否合法。
func (s CupEntryStatus) Valid() bool {
	switch s {
	case CupEntryCollected, CupEntryProvisioned, CupEntryRejected:
		return true
	}
	return false
}

// CupPlayer 是采集单里的一名队员（队长之外的位置）。
type CupPlayer struct {
	Nick    string `json:"nick"`
	Contact string `json:"contact,omitempty"`
	// Username / Avatar（波 P126.3）：收集页队员行自带登录账号 + 头像。
	// roster 导入与旧单没有这两个字段,jsonb 反序列化为空串,开通退回随机账号。
	Username string `json:"username,omitempty"`
	Avatar   string `json:"avatar,omitempty"`
	// RankShot / HistRank（波 P126.3）：队员本人的排位数据页 + 历史勋章墙截图。
	RankShot string `json:"rankShot,omitempty"`
	HistRank string `json:"histRank,omitempty"`
}

type CupEntry struct {
	ID       string `gorm:"type:uuid;primaryKey" json:"id"`
	EventKey string `gorm:"size:64;not null;default:worlds-edge;index" json:"eventKey"`
	// BatchID 是导入批次号（导入时刻的时间串）：一次导入的所有行共享，
	// 出问题按批次整批排查。
	BatchID  string `gorm:"size:36;index" json:"batchId"`
	TeamName string `gorm:"size:48;not null" json:"teamName"`
	TeamTag  string `gorm:"size:8" json:"teamTag"`

	CaptainNick    string `gorm:"size:24;not null" json:"captainNick"`
	CaptainContact string `gorm:"size:64" json:"captainContact"`
	// CaptainUsername（波 P126）：收集表单里队长自己填的登录账号。
	// 开通时优先用它（撞名退回随机 newUsername）；roster 导入的单为空。
	CaptainUsername string `gorm:"size:32" json:"captainUsername"`

	// 波 P126 收集表单的可选图片（全部选填,路径 /uploads/...）：
	// 开通时落位——头像/排位/历史段位 → 队长账号,队徽 → 队伍。
	CaptainAvatar      string      `gorm:"size:512" json:"captainAvatar"`
	RankShotURL        string      `gorm:"size:512" json:"rankShotUrl"`
	HistoryRankShotURL string      `gorm:"size:512" json:"historyRankShotUrl"`
	TeamLogoURL        string      `gorm:"size:512" json:"teamLogoUrl"`
	Players            []CupPlayer `gorm:"serializer:json;type:jsonb" json:"players"`

	Status CupEntryStatus `gorm:"size:16;not null;default:collected;index" json:"status"`

	// Source（波 P124）：roster=甲方名单导入，self=站内用户自己报名。
	// self 单不用开通——队已经在站内存在，报名那一刻直接 provisioned。
	Source string `gorm:"size:16;not null;default:roster;index" json:"source"`

	// Built* 是开通产物回链：建了哪支队、哪些账号。幂等锚点——
	// BuiltTeamID 非空 = 这行开通过，重跑跳过。
	BuiltTeamID  string     `gorm:"size:36;index" json:"builtTeamId"`
	BuiltUserIDs StringList `gorm:"type:jsonb" json:"builtUserIds"`
	// BuiltCreds 是开通时的明文账号密码（user:pass,user:pass）——
	// 分发环节要把它导出发回甲方，hash 反推不出来，只能开通时留档。
	// 只经导出接口透出（json:"-"），列表与详情不露。
	BuiltCreds string `gorm:"size:512" json:"-"`

	AdminNote string `gorm:"size:300" json:"adminNote"`
	// AdvanceStage / AdvancedAt（波 P121）：晋级阶段。top4=海选每场前4保送、
	// wildcard16=总积分榜前16补位、round2=海选轮2、final40=40强、
	// groupAB=A/B 组、final20=决赛20强。空 = 未晋级；后台总积分榜页批量设。
	AdvanceStage string     `gorm:"size:24;index" json:"advanceStage"`
	AdvancedAt   *time.Time `json:"advancedAt"`
	// DrawRoom / DrawnAt（波 P145.7）：海选分房抽签的结果。
	// 队长不挑房——报进报名池，按报名顺序随机落进某一房，DrawRoom 存那场的
	// stage 文案（「海选 · 第1天 · B房」），杯页据此显示「你在第几房」。
	// 空 = 还没抽过。
	DrawRoom   string     `gorm:"size:64;index" json:"drawRoom"`
	DrawnAt    *time.Time `json:"drawnAt"`
	ImportedBy string     `gorm:"size:36" json:"importedBy"`
	CreatedAt  time.Time  `json:"createdAt"`
	UpdatedAt  time.Time  `json:"updatedAt"`
}

func (CupEntry) TableName() string { return "cup_entries" }
