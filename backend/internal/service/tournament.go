package service

import (
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/rand"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/YtMour/ApexNexus/backend/internal/lobby"
	"github.com/YtMour/ApexNexus/backend/internal/model"
	"github.com/YtMour/ApexNexus/backend/internal/scoring"
	"github.com/google/uuid"
	"gorm.io/gorm"
)

// 2026-12-15 起取消签到（维护者定的）：
//   - 报名在开赛前 3 小时截止（以前是开赛前 30 分钟进入签到、同时停止报名）；
//   - 房间码在开赛前 5 分钟对已确认的队伍解锁（不再要求签到）；
//   - 不再有「未签到判负」，候补只在有队退赛 / 被裁判移出时递补。
//
// 赛事状态 checkin 沿用旧值，现在表示「报名已截止、等开赛」（见 model.TStatusCheckin）。
const (
	registrationCloseLead = 3 * time.Hour
	roomCodeLead          = 5 * time.Minute
	// minStartLead：建赛事 / 复制赛事时开赛时间至少在这么久之后，
	// 否则报名一建出来就已经截止了。
	minStartLead    = registrationCloseLead + 10*time.Minute
	promotionCutoff = 1 * time.Minute
)

// minStartLeadMessage 是开赛时间太近时的提示。
const minStartLeadMessage = "开赛时间至少需在 3 小时 10 分钟之后"

// registrationCloseTime 是报名截止时间：开赛前 3 小时。
func registrationCloseTime(startsAt time.Time) time.Time {
	return startsAt.Add(-registrationCloseLead)
}

// 报名关闭方式（波 P16）：fill = 报满自动截止（波 P11 老行为）；
// deadline = 只在截止时间关，报满转候补，审核剔除释放席位后还能继续补。
const (
	RegModeFill     = "fill"
	RegModeDeadline = "deadline"
)

// effectiveRegistrationClose 是「报名截止」的唯一口径（波 P16）：设了显式截止时间
// 就读它，没设按开赛前 3 小时。报名闸、定时闸、落点抽签、选点推进全走这里。
func effectiveRegistrationClose(t *model.Tournament) time.Time {
	if t != nil && t.RegistrationDeadline != nil {
		return *t.RegistrationDeadline
	}
	return registrationCloseTime(t.StartsAt)
}

// regModeOf 兜底老行：registration_mode 列加进来之前的赛事是空串，按 fill 算
// （波 P16 审查补：视图不兜底的话前端单选两个都不亮）。
func regModeOf(raw string) string {
	if raw == RegModeDeadline {
		return RegModeDeadline
	}
	return RegModeFill
}

// normalizeRegistrationMode 校验报名关闭方式（波 P16），缺省 fill。
func normalizeRegistrationMode(raw *string) (string, error) {
	mode := RegModeFill
	if raw != nil && strings.TrimSpace(*raw) != "" {
		mode = strings.TrimSpace(*raw)
	}
	if mode != RegModeFill && mode != RegModeDeadline {
		return "", BadRequest("报名关闭方式只能是「报满截止」或「截止时间」")
	}
	return mode, nil
}

type CreateTournamentInput struct {
	Title       string    `json:"title"`
	Description string    `json:"description"`
	CoverURL    string    `json:"coverUrl"`
	StartsAt    time.Time `json:"startsAt"`
	// Kind / Mode / TeamSize：赛事来源、比赛模式与每队人数。
	// 三个字段都可缺省：official / battle_royale / 3 人，与模型默认值一致。
	Kind     string `json:"kind"`
	Mode     string `json:"mode"`
	TeamSize int    `json:"teamSize"`
	// MercenaryEnabled 缺省 false：雇佣兵是「要申请才开」的例外通道，
	// 默认开启会让社区赛的阵容悄悄混进非本队选手。
	MercenaryEnabled bool `json:"mercenaryEnabled"`
	// ReviewRequired 报名审核闸：开了之后新报名先审后占位（波 L）。
	ReviewRequired        bool `json:"reviewRequired"`
	MetalExemptionEnabled bool `json:"metalExemptionEnabled"`
	GreenExemptionEnabled bool `json:"greenExemptionEnabled"`
	// RegistrationMode 报名关闭方式（波 P16）：fill 报满截止（缺省）/ deadline 截止时间。
	RegistrationMode *string `json:"registrationMode"`
	// RegistrationDeadline 显式报名截止时间（波 P16）：nil = 开赛前 3 小时。
	RegistrationDeadline *time.Time `json:"registrationDeadline"`
	MaxTeams             int        `json:"maxTeams"`
	// PublicTeamSlots 公开报名名额（波 P24）：0 = 不限（跟 MaxTeams 一样）；
	// 例：总 20 队、公开 15，剩 5 格留给后台直接添加的自己人。
	// 波 P25：solo/mixed 形态下单位是「人」。
	PublicTeamSlots int `json:"publicTeamSlots"`
	// SoloEnabled 单人报名（波 P24）：开了之后没有队的玩家也能以个人身份报名。
	SoloEnabled bool `json:"soloEnabled"`
	// SoloCap 单人名额（波 P24）：单人正选上限，满了落单人候补，缺省 60。
	SoloCap int `json:"soloCap"`
	// EntryMode 报名形态（波 P25）：teams 只战队 / solo 只单人 / mixed 混合。
	EntryMode string `json:"entryMode"`
	// TotalSlots 混合形态总人数（波 P25）：队伍占 3 人、单人占 1 人的总池子。
	TotalSlots int `json:"totalSlots"`
	// RevealLeadHours 名额公开时机（波 P26）：开赛前 N 小时公开已确认数据，0 = 全程公开。
	// 指针：nil = 没传（走缺省 24）、&0 = 显式全程公开——int 零值分不开这两种。
	RevealLeadHours *int   `json:"revealLeadHours"`
	Format          string `json:"format"`
	// ScoringMode 是历史字段（algs / elo），仅为兼容旧客户端保留：
	// ELO 归位后任何赛事录分都会结算个人 Elo，这个字段不再影响结算、
	// 也不再写库；新前端不再提交它。
	ScoringMode string `json:"scoringMode"`
	// MinAverageElo 参赛门槛：上场名单的平均 ELO，0 = 无限制。
	MinAverageElo       int    `json:"minAverageElo"`
	MatchPointThreshold int    `json:"matchPointThreshold"`
	KillsCapPerMatch    int    `json:"killsCapPerMatch"`
	TotalMatches        int    `json:"totalMatches"`
	CustomPoints        []int  `json:"customPoints"`
	RoomCode            string `json:"roomCode"`
	CaptainQQGroup      string `json:"captainQqGroup"`
	// Map 是本场地图（波 P10）：模式白名单里的 id，空串 = 没选。
	Map string `json:"map"`
	// 落点设置，空的按默认（跳伞）。
	LandingMode    string   `json:"landingMode"`
	LandingMaps    []string `json:"landingMaps"`
	LandingOrder   string   `json:"landingOrder"`
	LandingLead    int      `json:"landingLead"`
	LandingSeconds int      `json:"landingSeconds"`
	// EloEnabled 计不计入 ELO（不传按默认）；EloWeight 是系数 0.5-2.0，不传是 1。
	EloEnabled *bool   `json:"eloEnabled"`
	EloWeight  float64 `json:"eloWeight"`
	// RewardType 缺省 none；Rewards 只有 custom（奖品或现金）才需要。
	RewardType string             `json:"rewardType"`
	Rewards    []model.RewardItem `json:"rewards"`
	// Series / Stage（波 P120 · 合作赛事管线）：Series 把一届杯赛的一串
	// 海选/分组/决赛挂到同一个 key（如 worlds-edge），杯页 /api/cup/me 按它
	// 找系列赛事；Stage 是「海选第1天 · A组 / 败者组二 / 决赛」这类人读阶段名。
	Series string `json:"series"`
	Stage  string `json:"stage"`
}

// TournamentPatch 是后台 PATCH 赛事的入参：全部字段可选，只改传了的。
type TournamentPatch struct {
	Title       *string    `json:"title"`
	Description *string    `json:"description"`
	CoverURL    *string    `json:"coverUrl"`
	StartsAt    *time.Time `json:"startsAt"`
	// Kind 只有 staff 能改：服务层拿不到 actor 角色，因此由 handler 按角色拦截。
	Kind     *string `json:"kind"`
	Mode     *string `json:"mode"`
	TeamSize *int    `json:"teamSize"`
	// MercenaryEnabled 用 *bool：false 是「关掉雇佣兵」这个明确动作，
	// 值语义会把「没传」和「传了 false」压成同一件事，运营就永远关不掉。
	MercenaryEnabled      *bool `json:"mercenaryEnabled"`
	ReviewRequired        *bool `json:"reviewRequired"`
	MetalExemptionEnabled *bool `json:"metalExemptionEnabled"`
	GreenExemptionEnabled *bool `json:"greenExemptionEnabled"`
	// RegistrationMode / RegistrationDeadline 报名关闭方式（波 P16）：传了才改。
	RegistrationMode     *string    `json:"registrationMode"`
	RegistrationDeadline *time.Time `json:"registrationDeadline"`
	MaxTeams             *int       `json:"maxTeams"`
	// PublicTeamSlots / SoloEnabled / SoloCap 波 P24：传了才改。
	PublicTeamSlots *int  `json:"publicTeamSlots"`
	SoloEnabled     *bool `json:"soloEnabled"`
	SoloCap         *int  `json:"soloCap"`
	// EntryMode / TotalSlots 波 P25：报名形态（teams/solo/mixed）与混合总人数。
	// 传 entryMode 会同步派生 soloEnabled（solo/mixed=true）。
	EntryMode  *string `json:"entryMode"`
	TotalSlots *int    `json:"totalSlots"`
	// RevealLeadHours 波 P26：名额公开时机（开赛前 N 小时公开已确认数据，0 = 全程公开）。
	RevealLeadHours *int    `json:"revealLeadHours"`
	Format          *string `json:"format"`
	// ScoringMode 是历史字段，仅为兼容旧客户端保留：ELO 结算已经不再
	// 依赖它（见 service/elo.go 的 eloApplies），这里既不校验也不写库。
	ScoringMode    *string `json:"scoringMode"`
	Status         *string `json:"status"`
	MinAverageElo  *int    `json:"minAverageElo"`
	RoomCode       *string `json:"roomCode"`
	CaptainQQGroup *string `json:"captainQqGroup"`
	// AccessPassword 社区专属赛事密码（波 P138）：nil 不动、空串清除、非空设 / 换。
	AccessPassword      *string `json:"accessPassword"`
	TotalMatches        *int    `json:"totalMatches"`
	KillsCapPerMatch    *int    `json:"killsCapPerMatch"`
	MatchPointThreshold *int    `json:"matchPointThreshold"`
	// 落点设置，报名截止后不能再改。
	LandingMode    *string   `json:"landingMode"`
	LandingMaps    *[]string `json:"landingMaps"`
	LandingOrder   *string   `json:"landingOrder"`
	LandingLead    *int      `json:"landingLead"`
	LandingSeconds *int      `json:"landingSeconds"`
	// Map 是本场地图（波 P10）：模式白名单里的 id，空串 = 没选。
	Map *string `json:"map"`
	// EloEnabled / EloWeight 和奖励一样，开赛后锁定。
	EloEnabled *bool    `json:"eloEnabled"`
	EloWeight  *float64 `json:"eloWeight"`
	// RewardType / Rewards 开赛前可以改，开赛后锁定（见 rewards.go）。
	RewardType *string             `json:"rewardType"`
	Rewards    *[]model.RewardItem `json:"rewards"`
	// Series / Stage（波 P120）：传了才改；空串 = 清掉。
	Series *string `json:"series"`
	Stage  *string `json:"stage"`
}

// PATCH 不传截止时间时保留原值，编辑器显式传 null 时恢复默认抽签时间。
func (p *TournamentPatch) UnmarshalJSON(raw []byte) error {
	type fields TournamentPatch
	var in struct {
		fields
		Deadline json.RawMessage `json:"registrationDeadline"`
	}
	if err := json.Unmarshal(raw, &in); err != nil {
		return err
	}
	if in.Deadline != nil {
		var deadline time.Time // JSON null 保留零值，UpdateTournament 用零值清空该列。
		if err := json.Unmarshal(in.Deadline, &deadline); err != nil {
			return err
		}
		in.RegistrationDeadline = &deadline
	}
	*p = TournamentPatch(in.fields)
	return nil
}

// RegistrationView 是报名名单的一行。
// contactQq / lastRankScreenshotUrl / seasonBadges / roster 属于报名资料，
// 只有提交者本人的 myRegistration 与后台接口会填充，公开列表一律为空值。
type RegistrationView struct {
	ID     string `json:"id"`
	Status string `json:"status"`
	Slot   string `json:"slot"`
	// Solo 单人报名（波 P24）：team 是报名者专属的单人队（tag=SOLO）。
	Solo                  bool                `json:"solo"`
	WaitlistPos           int                 `json:"waitlistPos"`
	CreatedAt             time.Time           `json:"createdAt"`
	Team                  *TeamBrief          `json:"team"`
	TeamSize              int                 `json:"teamSize"`
	TotalPoints           int                 `json:"totalPoints"`
	Rank                  int                 `json:"rank"`
	ContactQQ             string              `json:"contactQq"`
	LastRankScreenshotURL string              `json:"lastRankScreenshotUrl"`
	SeasonBadges          []string            `json:"seasonBadges"`
	Roster                []model.RosterEntry `json:"roster"`
	// 审核维度（波 L）：后台与本人可见，公开列表一律空值。
	ReviewStatus         string     `json:"reviewStatus"`
	MetalAutoApproved    bool       `json:"metalAutoApproved,omitempty"`
	GreenAutoApproved    bool       `json:"greenAutoApproved,omitempty"`
	ManualReviewRequired bool       `json:"manualReviewRequired,omitempty"`
	ReviewNote           string     `json:"reviewNote"`
	ReviewedBy           string     `json:"reviewedBy"`
	ReviewedAt           *time.Time `json:"reviewedAt"`
}

// RegistrationInput 是报名表单提交的完整资料（POST /tournaments/:id/register 的 body）。
// PlayerIDs 是这次上场的队员（现在的报名表只传它）；PlayerIDs 和 Roster 都为空时
// 后端回落到队伍成员快照，因此旧客户端只传 teamId 依然能被正确校验。
type RegistrationInput struct {
	TeamID string `json:"teamId"`
	// Solo 单人报名（波 P24）：true 且 TeamID 为空 = 以个人身份报名，
	// 后端查找 / 创建该玩家专属的单人队。
	Solo                  bool                `json:"solo"`
	ContactQQ             string              `json:"contactQq"`
	LastRankScreenshotURL string              `json:"lastRankScreenshotUrl"`
	SeasonBadges          []string            `json:"seasonBadges"`
	Roster                []model.RosterEntry `json:"roster"`
	PlayerIDs             []string            `json:"playerIds"`
}

type TournamentView struct {
	PostReviewSettled bool   `json:"postReviewSettled,omitempty"`
	ID                string `json:"id"`
	Slug              string `json:"slug"`
	Title             string `json:"title"`
	Description       string `json:"description"`
	CoverURL          string `json:"coverUrl"`
	// Viewers 是当前正在观战该赛事的 SSE 订阅者数（波 P80；无人挂流为 0）。
	Viewers  int       `json:"viewers"`
	StartsAt time.Time `json:"startsAt"`
	// RegistrationClosesAt 报名截止时间（波 P16：设了显式截止时间读它，否则开赛前 3 小时）。
	RegistrationClosesAt time.Time `json:"registrationClosesAt"`
	// RegistrationMode / RegistrationDeadline 报名关闭方式（波 P16）。
	RegistrationMode     string     `json:"registrationMode"`
	RegistrationDeadline *time.Time `json:"registrationDeadline"`
	MaxTeams             int        `json:"maxTeams"`
	// Series / Stage（波 P120 · 合作赛事管线）：系列标识与阶段名。
	Series    string `json:"series"`
	Stage     string `json:"stage"`
	Kind      string `json:"kind"`
	KindLabel string `json:"kindLabel"`
	Mode      string `json:"mode"`
	ModeLabel string `json:"modeLabel"`
	TeamSize  int    `json:"teamSize"`
	// MercenaryEnabled 决定本场赛事接不接受雇佣兵报名（阵容条目带 mercenary=true）。
	MercenaryEnabled bool   `json:"mercenaryEnabled"`
	Format           string `json:"format"`
	// ScoringMode 已从对外视图移除：ELO 不再是「赛事计分模式」，
	// 锦标赛页面不再需要按它决定展示什么（个人 Elo 在选手数据里）。
	// MinAverageElo 参赛门槛：上场名单的平均 ELO，0 = 无限制。
	MinAverageElo int `json:"minAverageElo"`
	// UpdatedAt 最后一次改动时间（波 P32 归档缓冲的基准：结束且 24h 无改动
	// 才沉入「已结束」视图；缓冲期内改过资料就自动续期）。
	UpdatedAt time.Time `json:"updatedAt"`
	// ReviewRequired 本场开了报名审核闸（波 L）：新报名先审后占位。
	ReviewRequired        bool `json:"reviewRequired"`
	MetalExemptionEnabled bool `json:"metalExemptionEnabled"`
	GreenExemptionEnabled bool `json:"greenExemptionEnabled"`
	// EloEnabled 计不计入 ELO；EloWeight 是系数。
	EloEnabled          bool    `json:"eloEnabled"`
	EloWeight           float64 `json:"eloWeight"`
	MatchPointThreshold int     `json:"matchPointThreshold"`
	KillsCapPerMatch    int     `json:"killsCapPerMatch"`
	TotalMatches        int     `json:"totalMatches"`
	// RewardType：none / evo_points / custom；Rewards 永远是数组，只有 custom 才有内容。
	RewardType string             `json:"rewardType"`
	Rewards    []model.RewardItem `json:"rewards"`
	// 落点设置：ship 跳伞 / random 随机跳点 / draft 选点。
	LandingMode    string   `json:"landingMode"`
	LandingMaps    []string `json:"landingMaps"`
	LandingOrder   string   `json:"landingOrder"`
	LandingLead    int      `json:"landingLead"`
	LandingSeconds int      `json:"landingSeconds"`
	// Map 是本场地图（波 P10）：模式白名单里的 id，空串 = 没选。
	Map string `json:"map"`

	Status          string `json:"status"`
	ConfirmedCount  int    `json:"confirmedCount"`
	WaitlistCount   int    `json:"waitlistCount"`
	RegisteredCount int    `json:"registeredCount"`
	// PoolCount 池子里的队数（波 P23）：pending + confirmed + waitlist，
	// 公开侧「N 队已报名」的读数；RegisteredCount 仍按老口径（正选+候补）。
	PoolCount int `json:"poolCount"`
	// RosterPublished 名单是否已公布（波 P23）：false 时公开侧只露摘要
	// （队数 + 平均 ELO），名单与候补不公开。
	RosterPublished bool `json:"rosterPublished"`
	// 仅后台编辑列表设置。公开详情还用于共享缓存和 SSE，不能写入私人群号。
	CaptainQQGroup string `json:"captainQqGroup,omitempty"`
	// Locked 社区专属赛事（波 P138）：设了密码且没解锁 token 时详情回锁桩、
	// 列表 / 卡片挂锁标。token 有效期 30 天。
	Locked bool `json:"locked"`
	// AccessPassword 只有 AdminTournaments 填——公开视图永远是空串，
	// 后台编辑框靠它回显现有密码。
	AccessPassword string `json:"accessPassword,omitempty"`
	// RegistrationAvgElo 报名平均 ELO（波 P23，四舍五入取整）：
	// 各队「队均 ELO」的平均，公开侧摘要卡显示。
	RegistrationAvgElo int `json:"registrationAvgElo"`
	// PublicTeamSlots / SoloEnabled / SoloCap 波 P24：公开队伍名额与单人报名。
	PublicTeamSlots int  `json:"publicTeamSlots"`
	SoloEnabled     bool `json:"soloEnabled"`
	SoloCap         int  `json:"soloCap"`
	// EntryMode / TotalSlots 波 P25：报名形态与混合总人数（见 model.Tournament）。
	EntryMode  string `json:"entryMode"`
	TotalSlots int    `json:"totalSlots"`
	// RevealLeadHours 波 P26：名额公开时机，缺省 24（开赛前 24 小时公开已确认数据）。
	RevealLeadHours int `json:"revealLeadHours"`
	// UsedSlots 波 P25：按形态单位算的当前占用（前端卡片「已确认 x / N」的 x）。
	UsedSlots        int               `json:"usedSlots"`
	RoundsPlayed     int               `json:"roundsPlayed"`
	Champion         *TeamBrief        `json:"champion,omitempty"`
	RoomCodeUnlocked bool              `json:"roomCodeUnlocked"`
	MyRegistration   *RegistrationView `json:"myRegistration,omitempty"`
	// 波 P39 收藏：FavoriteCount 公开口径（进缓存无妨），Favorited 按
	// viewerID 填充——登录路径本就绕过 tdetail 共享缓存（同 myRegistration）。
	FavoriteCount int  `json:"favoriteCount"`
	Favorited     bool `json:"favorited,omitempty"`
	// CreatedBy 建赛人（波 P11）：队长记分面板按它判定「我是创建者」。
	CreatedBy string    `json:"createdBy"`
	CreatedAt time.Time `json:"createdAt"`
}

// CreateTournament 管理员建赛。
func (s *Service) CreateTournament(adminID string, in CreateTournamentInput) (*TournamentView, error) {
	group, err := normalizeCaptainQQGroup(in.CaptainQQGroup)
	if err != nil {
		return nil, err
	}
	title := strings.TrimSpace(in.Title)
	if len([]rune(title)) < 4 || len([]rune(title)) > 60 {
		return nil, BadRequest("赛事标题需为 4-60 个字符")
	}
	startsAt := in.StartsAt.UTC()
	if startsAt.IsZero() {
		return nil, BadRequest("请选择开赛时间")
	}
	if startsAt.Before(time.Now().UTC().Add(minStartLead)) {
		return nil, BadRequest(minStartLeadMessage)
	}
	// 来源 / 模式 / 每队人数：模式决定队伍默认上限与人数口径，
	// 所以必须先解析模式，再校验依赖它的 maxTeams 与 teamSize。
	kind, err := normalizeTournamentKind(in.Kind)
	if err != nil {
		return nil, err
	}
	mode, err := normalizeTournamentMode(in.Mode)
	if err != nil {
		return nil, err
	}
	teamSize, err := normalizeTournamentTeamSize(in.TeamSize, mode)
	if err != nil {
		return nil, err
	}
	maxTeams, err := normalizeTournamentMaxTeams(in.MaxTeams, mode)
	if err != nil {
		return nil, err
	}
	// 波 P24：公开名额（0 = 不限）不能大于形态总名额；单人名额缺省 60。
	// 波 P25：配额按报名形态校验——teams 按队数、solo/mixed 按人数。
	publicTeamSlots := in.PublicTeamSlots
	if publicTeamSlots < 0 {
		publicTeamSlots = 0
	}
	soloCap := in.SoloCap
	if soloCap <= 0 {
		soloCap = 60
	}
	if soloCap < 1 || soloCap > 500 {
		return nil, BadRequest("单人名额需在 1-500 之间")
	}
	entryMode := normalizeEntryMode(in.EntryMode)
	if in.MetalExemptionEnabled && !metalEventAllowed(kind, entryMode, in.ReviewRequired) {
		return nil, BadRequest(metalEventError)
	}
	totalSlots := in.TotalSlots
	if totalSlots < 0 {
		totalSlots = 0
	}
	switch entryMode {
	case EntrySolo:
		if publicTeamSlots > soloCap {
			return nil, BadRequest("公开报名名额不能大于单人名额")
		}
	case EntryMixed:
		if totalSlots < 6 || totalSlots > 600 {
			return nil, BadRequest("总人数需在 6-600 之间（至少 2 队）")
		}
		if publicTeamSlots > totalSlots {
			return nil, BadRequest("公开报名名额不能大于总人数")
		}
	default:
		if publicTeamSlots > maxTeams {
			return nil, BadRequest("公开报名名额不能大于队伍名额")
		}
	}
	// 波 P26：名额公开时机 —— 开赛前 N 小时公开已确认数据；缺省 24，显式 0 = 全程公开。
	revealLeadHours := 24
	if in.RevealLeadHours != nil {
		revealLeadHours = *in.RevealLeadHours
		if revealLeadHours < 0 || revealLeadHours > 168 {
			return nil, BadRequest("名额公开时机需在 0-168 小时之间")
		}
	}
	regMode, err := normalizeRegistrationMode(in.RegistrationMode)
	if err != nil {
		return nil, err
	}
	if in.GreenExemptionEnabled && !greenEventAllowed(kind, entryMode, in.ReviewRequired, in.MinAverageElo, in.MetalExemptionEnabled) {
		return nil, BadRequest(greenEventError)
	}
	format := model.Format(in.Format)
	if in.Format == "" {
		format = model.FormatPoints
	}
	if format != model.FormatPoints && format != model.FormatMatchPoint {
		return nil, BadRequest("未知赛制")
	}
	// 计分模式（in.ScoringMode）是历史字段：ELO 归位后不再参与建赛校验，
	// 也不再写入 scoring_mode；旧客户端传 elo 只当没传，任何赛事都结算 Elo。
	totalMatches := in.TotalMatches
	if totalMatches == 0 {
		totalMatches = 6
	}
	if totalMatches < 1 || totalMatches > 20 {
		return nil, BadRequest("总局数需在 1-20 之间")
	}
	if err := validateMinAverageElo(in.MinAverageElo); err != nil {
		return nil, err
	}
	// 没说就按默认：官方大逃杀计入 ELO，别的不计。
	eloEnabled := kind == model.KindOfficial && mode == model.ModeBattleRoyale
	if in.EloEnabled != nil {
		eloEnabled = *in.EloEnabled
	}
	eloWeight, err := normalizeEloWeight(in.EloWeight)
	if err != nil {
		return nil, err
	}
	landing, err := normalizeLanding(landingInput{Mode: in.LandingMode, Maps: in.LandingMaps, Order: in.LandingOrder,
		Lead: in.LandingLead, Seconds: in.LandingSeconds})
	if err != nil {
		return nil, err
	}
	threshold := in.MatchPointThreshold
	if format == model.FormatMatchPoint {
		if threshold == 0 {
			threshold = 50
		}
		if threshold < 10 || threshold > 200 {
			return nil, BadRequest("赛点门槛需在 10-200 之间")
		}
	}
	if in.KillsCapPerMatch < 0 || in.KillsCapPerMatch > 30 {
		return nil, BadRequest("单局击杀上限需在 0-30 之间（0 表示不封顶）")
	}
	custom := model.IntList(nil)
	if len(in.CustomPoints) > 0 {
		if len(in.CustomPoints) != 20 {
			return nil, BadRequest("自定义分表需要恰好 20 个名次分")
		}
		for _, p := range in.CustomPoints {
			if p < 0 || p > 100 {
				return nil, BadRequest("自定义名次分需在 0-100 之间")
			}
		}
		custom = model.IntList(in.CustomPoints)
	}
	rewardType, rewards, err := normalizeRewards(defaultRewardType(in.RewardType, mode), in.Rewards, maxTeams)
	if err != nil {
		return nil, err
	}
	if err := validateRewardMode(mode, rewardType); err != nil {
		return nil, err
	}
	// 波 P14：地图恢复多选（大逃杀轮转池最多 3 张、竞技场 1 张），逗号串存库。
	mapIDs, err := normalizeTournamentMaps(mode, in.Map)
	if err != nil {
		return nil, err
	}
	mapID := strings.Join(mapIDs, ",")

	// 波 P11：娱乐 / 竞技场只有常规积分制（爸爸口径），赛点制只属于大逃杀。
	// 前端把赛制选择锁死，这里再闸一道，旧客户端塞 match_point 也落 points。
	if mode == model.ModeCasual || mode == model.ModeArena {
		format = model.FormatPoints
		threshold = 0
	}

	tournament := &model.Tournament{
		ID:              uuid.NewString(),
		Slug:            s.uniqueSlug(title),
		Title:           title,
		Description:     strings.TrimSpace(in.Description),
		CoverURL:        strings.TrimSpace(in.CoverURL),
		StartsAt:        startsAt,
		CheckinOpensAt:  registrationCloseTime(startsAt), // 旧列名：现在存报名截止时间
		CheckinClosesAt: startsAt.Add(-roomCodeLead),     // 旧列名：现在存房间码解锁时间
		MaxTeams:        maxTeams,
		PublicTeamSlots: publicTeamSlots,
		// 波 P25：SoloEnabled 由形态派生；totalSlots 只在 mixed 落值。
		SoloEnabled: entryMode == EntrySolo || entryMode == EntryMixed,
		SoloCap:     soloCap,
		EntryMode:   entryMode,
		TotalSlots:  map[bool]int{true: totalSlots, false: 0}[entryMode == EntryMixed],
		// 波 P26：名额公开时机（缺省 24，显式 0 = 全程公开）。
		RevealLeadHours: revealLeadHours,
		Kind:            kind,
		Mode:            mode,
		TeamSize:        teamSize,
		// 是否接受雇佣兵由建赛人显式勾选，缺省关闭（见 CreateTournamentInput 的说明）。
		MercenaryEnabled:      in.MercenaryEnabled,
		ReviewRequired:        in.ReviewRequired,
		MetalExemptionEnabled: in.MetalExemptionEnabled,
		GreenExemptionEnabled: in.GreenExemptionEnabled,
		RegistrationMode:      regMode,
		RegistrationDeadline:  in.RegistrationDeadline,
		Format:                format,
		MinAverageElo:         in.MinAverageElo,
		EloEnabled:            eloEnabled,
		EloWeight:             eloWeight,
		MatchPointThreshold:   threshold,
		KillsCapPerMatch:      in.KillsCapPerMatch,
		TotalMatches:          totalMatches,
		CustomPoints:          custom,
		RewardType:            rewardType,
		Rewards:               rewards,
		RoomCode:              strings.TrimSpace(in.RoomCode),
		CaptainQQGroup:        group,
		Map:                   mapID,
		Series:                strings.TrimSpace(in.Series),
		Stage:                 strings.TrimSpace(in.Stage),

		LandingMode:    landing.Mode,
		LandingMaps:    landing.Maps,
		LandingOrder:   landing.Order,
		LandingLead:    landing.Lead,
		LandingSeconds: landing.Seconds,
		// 波 P11：社区娱乐 / 竞技场由队长直接拉起，不经过「筹备中」——
		// 建完即报名中，满了自动截止、到点自动开赛；官方赛和后台建赛仍先筹备。
		Status:    initialTournamentStatus(kind, mode),
		CreatedBy: adminID,
	}
	if err := s.DB.Create(tournament).Error; err != nil {
		return nil, err
	}
	// 波 P11：队长建赛默认把自己战队加进去，不用自己邀请自己。
	// 波 P16：挪去 CreateOrganizerTournament 的队长申办分支——管理员 / 维护员在后台
	// 建赛时创建者往往只是工作人员，自己的队不该被静默塞进参赛名单。
	s.InvalidateTournaments(tournament.ID)
	view, _, err := s.TournamentDetail(tournament.ID, "")
	return view, err
}

func (s *Service) uniqueSlug(title string) string {
	base := slugify(title)
	if base == "" {
		base = "cup"
	}
	if len(base) > 48 {
		base = base[:48]
	}
	for i := 0; i < 8; i++ {
		var count int64
		candidate := fmt.Sprintf("%s-%04d", base, rand.Intn(9000)+1000)
		if err := s.DB.Model(&model.Tournament{}).Where("slug = ?", candidate).Count(&count).Error; err != nil {
			return candidate
		}
		if count == 0 {
			return candidate
		}
	}
	return fmt.Sprintf("%s-%d", base, time.Now().Unix())
}

func slugify(raw string) string {
	var b strings.Builder
	lastDash := false
	for _, r := range strings.ToLower(raw) {
		switch {
		case (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9'):
			b.WriteRune(r)
			lastDash = false
		case r == '-' || r == '_' || r == ' ':
			if !lastDash && b.Len() > 0 {
				b.WriteByte('-')
				lastDash = true
			}
		}
	}
	return strings.Trim(b.String(), "-")
}

// normalizeTournamentKind 校验赛事来源：空值回落官方赛，只接受 official / community。
func normalizeTournamentKind(raw string) (model.TournamentKind, error) {
	value := strings.ToLower(strings.TrimSpace(raw))
	if value == "" {
		return model.KindOfficial, nil
	}
	kind := model.TournamentKind(value)
	if !kind.Valid() {
		return "", BadRequest("未知赛事来源：%s（可选 %s / %s）",
			raw, model.KindOfficial, model.KindCommunity)
	}
	return kind, nil
}

// normalizeTournamentMode 校验比赛模式：空值回落大逃杀（20 队标准房）。
func normalizeTournamentMode(raw string) (model.TournamentMode, error) {
	value := strings.ToLower(strings.TrimSpace(raw))
	if value == "" {
		return model.ModeBattleRoyale, nil
	}
	mode := model.TournamentMode(value)
	if !mode.Valid() {
		return "", BadRequest("未知比赛模式：%s（可选 %s / %s / %s）",
			raw, model.ModeBattleRoyale, model.ModeCasual, model.ModeArena)
	}
	return mode, nil
}

// normalizeTournamentTeamSize 校验每队人数。
//
// 缺省跟随模式（本产品三种模式都是 3 人小队）；允许 1-4 是为了让社区赛能跑
// 单人 / 双人 / 四人娱乐局，而竞技场是标准 3v3，人数固定 3 —— 改了就变成另一种模式了。
func normalizeTournamentTeamSize(raw int, mode model.TournamentMode) (int, error) {
	// 本产品所有模式都是 3 人小队（大逃杀 20 队、娱乐 4 队、竞技场 2 队 3v3），
	// 每队人数不再做成可配项：前端已经没有这个输入框，后端也不接受其它值，
	// 避免历史客户端传 2/4 人把赛事配成排不进同一张图的队形。
	if raw != 0 && raw != mode.TeamSize() {
		return 0, BadRequest("每队人数固定为 3 人")
	}
	return mode.TeamSize(), nil
}

// normalizeTournamentMaxTeams 校验队伍上限。
//
// 缺省按模式给默认值（大逃杀 20 / 娱乐 4 / 竞技场 2）；竞技场与娱乐模式各自
// 还有模式上限：竞技场是固定 2 队 3v3，娱乐局是 4 队混战，超出之后多出来的
// 队伍根本排不进同一张图。
//
// 波 P145：大逃杀的上限从 20 放到 400。20 是**单房**容量——杯赛 320 队走的是
// 海选分房（4 天 × 4 房 × 20 队），母赛事要挂得住整届的报名池，
// 子赛事各自再按 20 队开。2-20 那档只对娱乐与竞技场还成立。
func normalizeTournamentMaxTeams(raw int, mode model.TournamentMode) (int, error) {
	if raw == 0 {
		return mode.DefaultMaxTeams(), nil
	}
	limit := 20
	switch mode {
	case model.ModeArena:
		limit = model.ModeArena.DefaultMaxTeams()
	case model.ModeCasual:
		limit = model.ModeCasual.DefaultMaxTeams()
	case model.ModeBattleRoyale:
		// 大逃杀可以挂整届报名池
		limit = 400
	}
	if raw < 2 || raw > limit {
		return 0, BadRequest("队伍上限需在 2-%d 之间", limit)
	}
	return raw, nil
}

// kindOrDefault / modeOrDefault / teamSizeOrDefault 给历史空值兜底。
//
// kind / mode / team_size 是后加的三列，AutoMigrate 会按 GORM 的 default 回填，
// 但测试数据、手工 SQL 与迁移中途的数据仍可能是空串 / 0；直接透出会让前端拿到
// 空值，筛选与文案都会裂开，所以视图层统一走这三个兜底函数。
func kindOrDefault(k model.TournamentKind) model.TournamentKind {
	if !k.Valid() {
		return model.KindOfficial
	}
	return k
}

func modeOrDefault(m model.TournamentMode) model.TournamentMode {
	if !m.Valid() {
		return model.ModeBattleRoyale
	}
	return m
}

func teamSizeOrDefault(size int) int {
	if size <= 0 {
		return model.ModeBattleRoyale.TeamSize()
	}
	return size
}

// kindFilter 解析查询串里的赛事来源过滤：空或 all 表示不筛选。
func kindFilter(raw string) (model.TournamentKind, bool, error) {
	value := strings.ToLower(strings.TrimSpace(raw))
	if value == "" || value == "all" {
		return "", false, nil
	}
	kind := model.TournamentKind(value)
	if !kind.Valid() {
		return "", false, BadRequest("未知赛事来源：%s（可选 all / %s / %s）",
			raw, model.KindOfficial, model.KindCommunity)
	}
	return kind, true, nil
}

// modeFilter 解析查询串里的比赛模式过滤：空或 all 表示不筛选。
func modeFilter(raw string) (model.TournamentMode, bool, error) {
	value := strings.ToLower(strings.TrimSpace(raw))
	if value == "" || value == "all" {
		return "", false, nil
	}
	mode := model.TournamentMode(value)
	if !mode.Valid() {
		return "", false, BadRequest("未知比赛模式：%s（可选 all / %s / %s / %s）",
			raw, model.ModeBattleRoyale, model.ModeCasual, model.ModeArena)
	}
	return mode, true, nil
}

// tournamentModeCapacityError 是「切模式」的容量守卫。
//
// 切模式会改变默认能装多少队（竞技场 2 / 娱乐 4 / 大逃杀 20）：已确认的队伍
// 不能被一纸切换挤掉，所以 confirmed 超过目标上限时直接 409。
// 抽成纯函数，单测不必起 Postgres。
func tournamentModeCapacityError(confirmed, maxTeams int) error {
	if confirmed > maxTeams {
		return Conflict("已有 %d 支队伍报名，不能切到最多 %d 队的模式", confirmed, maxTeams)
	}
	return nil
}

// TournamentMercenaries 返回某场赛事名下的雇佣兵租借（公开只读）。
//
// 视图与排序都在 mercenary.go（mercenaryTournamentViews）：这里只负责
// 「找出该说的行、批量补齐队名与人名」，把那部分逻辑留在租借模块里，
// 避免同一套折叠规则在本文件长出一个第二版。
//
// 为什么公开：报名名单本身就是公开的，名单上的「雇佣兵」标记也是，
// 队名与选手昵称在公开报名列表里早已可见 —— 这个接口只是把「本场谁在补位」
// 从阵容里拼好的快照整理成一张表，不额外暴露 QQ、段位截图或邮箱。
//
// 赛事不存在时 404（与 TournamentDetail 同一口径：slug 也能命中）。
func (s *Service) TournamentMercenaries(tournamentID string) ([]*TournamentMercenaryView, error) {
	t, err := s.loadTournament(tournamentID)
	if err != nil {
		return nil, err
	}
	// 赛事已到终点却还没归还过：先按「赛事已结束」这条事实补偿一次再读。
	//
	// 为什么在一个公开只读接口里写库：租借不归还的后果是「雇佣兵永远挂在
	// 别人的队里」，而赛事详情是唯一会有人来看这一幕的地方；
	// ReleaseMercenaryLoans 幂等（只更新 released_at IS NULL 的行），
	// 第二次调用一条都影响不到，也不会重复发通知。
	if shouldReleaseMercenaryLoans(t.Status) {
		s.ReleaseMercenaryLoans(t.ID)
	}

	var loans []model.MercenaryLoan
	if err := s.DB.
		Select("id, tournament_id, team_id, user_id, created_at, released_at").
		Where("tournament_id = ?", t.ID).
		// SQL 里先按「在借优先」取前 N 条：最终顺序（按队伍分组、组内按补位先后）
		// 在纯函数里定 —— 队名在另一张表上，想在这里排开就得先 JOIN 再回内存排一次，
		// 两头都排反而会给「取哪 200 条」和「怎么排」留下两份规则。
		// 但截断的优先级必须留在 SQL：一条赛事被反复退赛重报时会有上百条历史，
		// 按纯 created_at 截断会把「现在还在借的那 40 条」挤出窗口。
		Order("CASE WHEN released_at IS NULL THEN 0 ELSE 1 END, created_at ASC").
		Limit(mercenaryTournamentLimit).
		Find(&loans).Error; err != nil {
		return nil, err
	}
	if len(loans) == 0 {
		// 空列表不查队伍与用户：赛事刚建时这两趟空 IN 查询是纯浪费。
		return []*TournamentMercenaryView{}, nil
	}

	teamIDs := make([]string, 0, len(loans))
	userIDs := make([]string, 0, len(loans))
	for i := range loans {
		teamIDs = append(teamIDs, loans[i].TeamID)
		userIDs = append(userIDs, loans[i].UserID)
	}
	// 只取 id / name / tag 三列：loadTeamsByIDs 会把每支队的全部成员与用户
	// 一并预载，而这个公开列表只要队名与队标 —— 多载 20 支队的成员名单
	// 等于把一次公开查询放大成几十次关联查询。
	var teams []model.Team
	if err := s.DB.Select("id, name, tag").Where("id IN ?", teamIDs).Find(&teams).Error; err != nil {
		return nil, err
	}
	teamByID := make(map[string]*model.Team, len(teams))
	for i := range teams {
		teamByID[teams[i].ID] = &teams[i]
	}

	// 同样只取展示需要的四列：邮箱、QQ、段位截图这类私人资料不能进公开响应。
	var users []model.User
	if err := s.DB.Select("id, username, nickname, ea_id").Where("id IN ?", userIDs).Find(&users).Error; err != nil {
		return nil, err
	}
	userByID := make(map[string]*model.User, len(users))
	for i := range users {
		userByID[users[i].ID] = &users[i]
	}
	return mercenaryTournamentViews(loans, teamByID, userByID), nil
}

// UpdateTournament 管理员更新赛事：状态 / 参赛门槛 / 局数 / 房间码 / 基本信息 / 跳点参数。
//
// 所有字段都是可选的，只有出现了才写库；startsAt 变化会顺带重算旧列里存的
// 报名截止 / 房间码解锁时间（定时任务按 startsAt 现算，不读这两列，这里只为数据一致）。
func (s *Service) UpdateTournament(adminID, tournamentID string, patch TournamentPatch) (*TournamentView, error) {
	var t model.Tournament
	if err := s.DB.First(&t, "id = ?", tournamentID).Error; err != nil {
		return nil, NotFound("赛事不存在")
	}
	updates := map[string]any{}

	// 先确定「目标模式」：模式决定队伍默认上限与人数口径，后面的 maxTeams / teamSize
	// 校验都必须按目标模式来，否则 arena→casual 会拿旧模式的口径去卡新值。
	effectiveMode := modeOrDefault(t.Mode)
	modeChanged := false
	if patch.Mode != nil {
		mode, err := normalizeTournamentMode(*patch.Mode)
		if err != nil {
			return nil, err
		}
		modeChanged = mode != effectiveMode
		effectiveMode = mode
		updates["mode"] = mode
	}
	if patch.Kind != nil {
		// 服务层只校验取值合法性；「谁能改来源」由 handler 按角色拦截
		// （UpdateTournament 只拿得到 actorID，拿不到角色）。
		kind, err := normalizeTournamentKind(*patch.Kind)
		if err != nil {
			return nil, err
		}
		updates["kind"] = kind
	}
	if patch.Status != nil {
		next := model.TournamentStatus(*patch.Status)
		switch next {
		// draft 也在白名单里（波 P145.8.1）：它是「关回草稿」这个动作的目标值。
		// 杯赛逐轨解锁靠它——子赛事的队全靠抽签 / 分场塞进去，不该开公开报名闸；
		// 运营点开一轨改 registering，收回去就得能改回 draft。原来白名单里只有
		// registering 往后的五个值，draft→registering 单向门，开错了只能改库。
		// checkOpenRegistration 那道 3 小时闸只拦 draft→registering，不受影响。
		case model.TStatusDraft, model.TStatusRegistering, model.TStatusCheckin, model.TStatusOngoing, model.TStatusFinished, model.TStatusCancelled:
		default:
			return nil, BadRequest("未知赛事状态")
		}
		startsAt := t.StartsAt
		if patch.StartsAt != nil {
			startsAt = patch.StartsAt.UTC()
		}
		if err := checkOpenRegistration(t.Status, next, startsAt, time.Now().UTC()); err != nil {
			return nil, err
		}
		updates["status"] = next
		if next == model.TStatusCancelled {
			updates["champion_team_id"] = ""
		}
	}
	if patch.RoomCode != nil {
		updates["room_code"] = strings.TrimSpace(*patch.RoomCode)
	}
	if patch.CaptainQQGroup != nil {
		group, err := normalizeCaptainQQGroup(*patch.CaptainQQGroup)
		if err != nil {
			return nil, err
		}
		updates["captain_qq_group"] = group
	}
	if patch.AccessPassword != nil {
		// 波 P138：空串清除密码（解锁），非空设 / 换；上限 64 字。
		password := strings.TrimSpace(*patch.AccessPassword)
		if utf8.RuneCountInString(password) > 64 {
			return nil, BadRequest("赛事密码最多 64 字")
		}
		updates["access_password"] = password
	}
	if patch.Series != nil {
		updates["series"] = strings.TrimSpace(*patch.Series)
	}
	if patch.Stage != nil {
		updates["stage"] = strings.TrimSpace(*patch.Stage)
	}
	if patch.Map != nil {
		// 地图按「目标模式」验白名单：arena→casual 换图时旧 arena id 也在并集里，
		// 反过来 casual→arena 留大图 id 会当场被拦。
		mapIDs, err := normalizeTournamentMaps(effectiveMode, *patch.Map)
		if err != nil {
			return nil, err
		}
		updates["map"] = strings.Join(mapIDs, ",")
	}
	if patch.EloEnabled != nil || patch.EloWeight != nil {
		enabled, weight := t.EloEnabled, eloWeightOrDefault(t.EloWeight)
		if patch.EloEnabled != nil {
			enabled = *patch.EloEnabled
		}
		if patch.EloWeight != nil {
			var err error
			if weight, err = normalizeEloWeight(*patch.EloWeight); err != nil {
				return nil, err
			}
		}
		if enabled != t.EloEnabled || weight != eloWeightOrDefault(t.EloWeight) {
			// 波 P137：ELO 设置不再锁死——开赛后的系数改动走下面的导入同步。
			updates["elo_enabled"], updates["elo_weight"] = enabled, weight
			if patch.EloWeight != nil && weight != eloWeightOrDefault(t.EloWeight) {
				// 波 P5：赛事级系数改动同步已导的单局——系数住在 Overstat 导入
				// 记录上（导入时继承赛事），不回填的话开赛前导过的局留旧系数。
				// final=true 不动：分已经按旧系数加减过，改记录会让下次重放
				// 悄悄改写历史；那些局的权重以导入时刻为准。
				if err := s.DB.Model(&model.OverstatImport{}).
					Where("tournament_id = ? AND final = ?", t.ID, false).
					Update("elo_weight", weight).Error; err != nil {
					return nil, ErrFromDB(err, "同步单局 ELO 系数失败")
				}
			}
		}
	}
	if patch.MinAverageElo != nil {
		// 报名资格不追溯重算。新增门槛会关闭绿玩免审，未公布的自动审批需复核。
		if err := validateMinAverageElo(*patch.MinAverageElo); err != nil {
			return nil, err
		}
		updates["min_average_elo"] = *patch.MinAverageElo
	}
	if patch.ReviewRequired != nil {
		// 审核闸开关：关掉只影响「此后的新报名」，已进审核队列的不动。
		updates["review_required"] = *patch.ReviewRequired
	}
	if patch.MercenaryEnabled != nil {
		// 直接写布尔列：已经提交过、带 mercenary=true 的阵容不做回收，
		// 关掉只是「此后新报名 / 改报名不再接受」，历史报名资料属于已发生的事实。
		updates["mercenary_enabled"] = *patch.MercenaryEnabled
	}
	if patch.RegistrationMode != nil {
		mode, modeErr := normalizeRegistrationMode(patch.RegistrationMode)
		if modeErr != nil {
			return nil, modeErr
		}
		updates["registration_mode"] = mode
	}
	if patch.RegistrationDeadline != nil {
		// 波 P16：JSON null / 零值时间 = 清除显式截止时间（回到开赛前 3 小时）。
		if patch.RegistrationDeadline.IsZero() {
			updates["registration_deadline"] = nil
		} else {
			updates["registration_deadline"] = patch.RegistrationDeadline.UTC()
		}
	}
	if patch.TotalMatches != nil {
		if *patch.TotalMatches < 1 || *patch.TotalMatches > 20 {
			return nil, BadRequest("总局数需在 1-20 之间")
		}
		updates["total_matches"] = *patch.TotalMatches
	}
	if patch.MatchPointThreshold != nil {
		if *patch.MatchPointThreshold < 10 || *patch.MatchPointThreshold > 200 {
			return nil, BadRequest("赛点门槛需在 10-200 之间")
		}
		updates["match_point_threshold"] = *patch.MatchPointThreshold
	}
	if patch.Title != nil {
		title := strings.TrimSpace(*patch.Title)
		if len([]rune(title)) < 4 || len([]rune(title)) > 60 {
			return nil, BadRequest("赛事标题需为 4-60 个字符")
		}
		updates["title"] = title
	}
	if patch.Description != nil {
		updates["description"] = strings.TrimSpace(*patch.Description)
	}
	if patch.CoverURL != nil {
		updates["cover_url"] = strings.TrimSpace(*patch.CoverURL)
	}
	if patch.StartsAt != nil {
		startsAt := patch.StartsAt.UTC()
		if startsAt.IsZero() {
			return nil, BadRequest("请选择开赛时间")
		}
		updates["starts_at"] = startsAt
		updates["checkin_opens_at"] = registrationCloseTime(startsAt)
		updates["checkin_closes_at"] = startsAt.Add(-roomCodeLead)
	}
	// normalizedMaxTeams 记下显式上限的归一化结果，切模式时容量守卫要用同一个值判定。
	normalizedMaxTeams := 0
	if patch.MaxTeams != nil {
		maxTeams, err := normalizeTournamentMaxTeams(*patch.MaxTeams, effectiveMode)
		if err != nil {
			return nil, err
		}
		normalizedMaxTeams = maxTeams
		updates["max_teams"] = maxTeams
	}
	if patch.PublicTeamSlots != nil || patch.SoloEnabled != nil || patch.SoloCap != nil ||
		patch.EntryMode != nil || patch.TotalSlots != nil || patch.MaxTeams != nil ||
		patch.RevealLeadHours != nil {
		// 波 P24/P25：名额按形态校验（按本次改动后的目标值判定）。
		// 形态 = patch 里的 entryMode 优先，其次当前库值（派生 SoloEnabled）。
		mode := entryModeOf(&t)
		if patch.EntryMode != nil {
			mode = normalizeEntryMode(*patch.EntryMode)
			updates["entry_mode"] = mode
		}
		maxTeamsCap := t.MaxTeams
		if v, ok := updates["max_teams"].(int); ok {
			maxTeamsCap = v
		}
		soloCapVal := soloCapOrDefault(t.SoloCap)
		if patch.SoloCap != nil {
			if *patch.SoloCap < 1 || *patch.SoloCap > 500 {
				return nil, BadRequest("单人名额需在 1-500 之间")
			}
			soloCapVal = *patch.SoloCap
			updates["solo_cap"] = *patch.SoloCap
		}
		totalSlotsVal := t.TotalSlots
		if patch.TotalSlots != nil {
			if *patch.TotalSlots < 0 {
				totalSlotsVal = 0
			} else {
				totalSlotsVal = *patch.TotalSlots
			}
			updates["total_slots"] = totalSlotsVal
		}
		if totalSlotsVal == 0 {
			totalSlotsVal = maxTeamsCap*3 + soloCapVal
		}
		// 公开名额闸：teams 按队数、solo/mixed 按人数。
		publicCap := maxTeamsCap
		switch mode {
		case EntrySolo:
			publicCap = soloCapVal
		case EntryMixed:
			publicCap = totalSlotsVal
		}
		if patch.PublicTeamSlots != nil {
			next := *patch.PublicTeamSlots
			if next < 0 {
				next = 0
			}
			if next > publicCap {
				if mode == EntryTeams {
					return nil, BadRequest("公开报名名额不能大于队伍名额")
				}
				return nil, BadRequest("公开报名名额不能大于总人数")
			}
			updates["public_team_slots"] = next
		}
		if patch.EntryMode != nil || patch.SoloEnabled != nil {
			// SoloEnabled 跟形态走：solo/mixed = true。显式 soloEnabled 只在没传
			// entryMode 时兜底（老客户端）：true 当 mixed、false 当 teams。
			effective := mode
			if patch.EntryMode == nil && patch.SoloEnabled != nil {
				if *patch.SoloEnabled {
					effective = EntryMixed
				} else {
					effective = EntryTeams
				}
			}
			updates["entry_mode"] = effective
			updates["solo_enabled"] = effective == EntrySolo || effective == EntryMixed
			if effective == EntryMixed && totalSlotsVal == 0 {
				updates["total_slots"] = maxTeamsCap*3 + soloCapVal
			}
		}
		// 波 P26：名额公开时机 —— 开赛前 N 小时公开已确认数据，0-168，0 = 全程公开。
		if patch.RevealLeadHours != nil {
			next := *patch.RevealLeadHours
			if next < 0 || next > 168 {
				return nil, BadRequest("名额公开时机需在 0-168 小时之间")
			}
			updates["reveal_lead_hours"] = next
		}
	}
	if patch.TeamSize != nil {
		teamSize, err := normalizeTournamentTeamSize(*patch.TeamSize, effectiveMode)
		if err != nil {
			return nil, err
		}
		updates["team_size"] = teamSize
	} else if modeChanged && effectiveMode == model.ModeArena {
		// 竞技场固定 3v3：没显式传人数时把历史自定义人数拉回 3，
		// 避免出现「4 人竞技场」这种自相矛盾的配置。
		updates["team_size"] = effectiveMode.TeamSize()
	}
	if patch.Format != nil {
		format := model.Format(strings.ToLower(strings.TrimSpace(*patch.Format)))
		if format != model.FormatPoints && format != model.FormatMatchPoint {
			return nil, BadRequest("未知赛制（可选 points / match_point）")
		}
		// 波 P11：娱乐 / 竞技场只有常规积分制——改成赛点制当场拦。
		if format == model.FormatMatchPoint &&
			(effectiveMode == model.ModeCasual || effectiveMode == model.ModeArena) {
			return nil, BadRequest("娱乐 / 竞技场只有常规积分制，赛点制只属于大逃杀")
		}
		updates["format"] = format
		updates["match_point_threshold"] = 0
	} else if modeChanged && (effectiveMode == model.ModeCasual || effectiveMode == model.ModeArena) {
		// 模式切到娱乐 / 竞技场但没显式传赛制：历史赛点制配置一并拉回积分制。
		updates["format"] = model.FormatPoints
		updates["match_point_threshold"] = 0
	}
	if patch.KillsCapPerMatch != nil {
		if *patch.KillsCapPerMatch < 0 || *patch.KillsCapPerMatch > 30 {
			return nil, BadRequest("单局击杀上限需在 0-30 之间（0 表示不封顶）")
		}
		updates["kills_cap_per_match"] = *patch.KillsCapPerMatch
	}
	landing, err := landingPatch(&t, patch, time.Now())
	if err != nil {
		return nil, err
	}
	for column, value := range landing {
		updates[column] = value
	}
	// 切模式会改变「默认能装多少队」：已确认的队伍不能被一纸切换挤掉。
	// 有显式 maxTeams 时按显式值判定，否则按新模式默认值判定并同步写入 max_teams。
	if modeChanged {
		var confirmed int64
		if err := s.DB.Model(&model.Registration{}).
			Where("tournament_id = ? AND status = ?", t.ID, model.RegConfirmed).
			Count(&confirmed).Error; err != nil {
			return nil, err
		}
		nextMax := effectiveMode.DefaultMaxTeams()
		if normalizedMaxTeams != 0 {
			nextMax = normalizedMaxTeams
		}
		if err := tournamentModeCapacityError(int(confirmed), nextMax); err != nil {
			return nil, err
		}
		if patch.MaxTeams == nil {
			updates["max_teams"] = nextMax
		}
	}
	// 奖励放在队伍上限之后算：名次不能超过改完以后的上限。
	nextMaxTeams := t.MaxTeams
	if v, ok := updates["max_teams"].(int); ok {
		nextMaxTeams = v
	}
	rewardChanges, err := rewardUpdates(&t, patch, nextMaxTeams, time.Now().UTC())
	if err != nil {
		return nil, err
	}
	for column, value := range rewardChanges {
		updates[column] = value
	}
	// 校验修改后的组合，允许同时改模式和奖励。旧赛事仍可编辑其他信息或取消。（PR#13）
	nextReward, rewardChanged := rewardChanges["reward_type"].(model.RewardType)
	if !rewardChanged {
		nextReward = t.RewardType
	}
	publishing := t.Status == model.TStatusDraft && patch.Status != nil && updates["status"] != model.TStatusCancelled
	if modeChanged || rewardChanged || publishing {
		if err := validateRewardMode(effectiveMode, nextReward); err != nil {
			return nil, err
		}
	}
	// 保存走 PR#12 抽出的助手：绿玩/金属免审联动清理 + 勋章事件 hook；
	// EP guard 与模式/奖励乐观锁已并入助理事务（见 metal_exemption.go）。
	// 波 P54：保存前抓旧开赛时间——saveTournamentChanges 走 Model(t).Updates，
	// GORM 会把新值写回 t 结构体，保存后再读 t.StartsAt 已是新值（旧 == 新）。
	oldStartsAt := t.StartsAt
	if err := s.saveTournamentChanges(&t, patch, updates); err != nil {
		return nil, err
	}
	// 赛事进入终点（finished / cancelled）：归还本场全部雇佣兵租借并发通知。
	//
	// 放在 Updates 之后：状态已经落库，这里失败不能把状态改回去，
	// 归还失败只会在 ReleaseMercenaryLoans 里记日志 —— 由列表接口的补扫
	// （见 sweepEndedMercenaryLoans）按「赛事已结束」这条事实补齐，不会永久漏掉。
	if status, ok := updates["status"].(model.TournamentStatus); ok && shouldReleaseMercenaryLoans(status) {
		s.ReleaseMercenaryLoans(t.ID)
	}
	// 波 P52：草稿 → 公开，收藏这场赛事的人逐个收站内通知。
	// 静默版 notify：失败只日志，不把发布主流程带下去。
	if publishing {
		s.notifyFavoritePublishers(&t)
	}
	// 波 P54：已发布赛事开赛时间变更 → 收藏者再收一档。发布触达由上面的
	// publishing 块负责，这里只补「已经公开之后的时间改动」；取消与同值不算。
	if newAt, ok := updates["starts_at"].(time.Time); ok && !publishing &&
		t.Status != model.TStatusDraft && t.Status != model.TStatusCancelled &&
		!newAt.Equal(oldStartsAt) {
		s.notifyFavoriteTimeChanged(&t, oldStartsAt, newAt)
	}
	// 波 P56：赛事被取消 → 收藏者收最后一档触达。
	if st, ok := updates["status"].(model.TournamentStatus); ok && st == model.TStatusCancelled {
		s.notifyFavoriteCancelled(&t)
	}
	// 状态 / 参赛门槛 / 局数 / 房间码都会改变列表与详情，创建与取消同走这一条失效路径。
	s.InvalidateTournaments(tournamentID)
	view, _, err := s.TournamentDetail(tournamentID, adminID)
	if err != nil {
		return nil, err
	}
	s.publishTournamentEvent(tournamentID, "tournament", view)
	return view, nil
}

// checkOpenRegistration 拦住「一开放报名就已经截止」：筹备中的赛事可能放了很久，
// 开放以后又不能改回筹备中，所以离开赛不到 3 小时要先改开赛时间。
func checkOpenRegistration(from, to model.TournamentStatus, startsAt, now time.Time) error {
	if from == model.TStatusDraft && to == model.TStatusRegistering && !now.Before(registrationCloseTime(startsAt)) {
		return BadRequest("离开赛不到 3 小时，报名已经截止，请先改开赛时间再开放报名")
	}
	return nil
}

// deletableTournamentStatus 判断赛事是否允许硬删除。
// 只有 draft / registering 可以删：这两种状态还没有比赛记录与房间码，
// 删掉不会丢成绩；报名截止（checkin）之后就必须走 cancelled，保留历史。
func deletableTournamentStatus(status model.TournamentStatus) bool {
	return status == model.TStatusDraft || status == model.TStatusRegistering
}

// DeleteTournament 硬删除赛事（admin / maintainer）。
//
// 之所以只允许 draft / registering：这两种状态下没有任何成绩，
// 事务里把报名、选点、观战一并清掉即可；报名截止之后删会连成绩一起抹掉，
// 积分榜的历史就断了，因此一律 409 并提示改用取消。
func (s *Service) DeleteTournament(actor *model.User, tournamentID string) error {
	if err := s.RequireAdminAccess(actor); err != nil {
		return err
	}
	// 细分键闸门（体检修补）：tournaments.delete——删赛事是不可逆的硬删除，
	// 枚举守卫之外再认一把能力键；内置 admin / maintainer 默认都有，
	// 自建 staff 跟 base 默认，个人覆盖可单独开。
	if err := s.RequirePermissionForUser(actor, PermTournamentsDelete); err != nil {
		return err
	}
	t, err := s.loadTournament(tournamentID)
	if err != nil {
		return err
	}
	if !deletableTournamentStatus(t.Status) {
		return Conflict("只有 draft / registering 状态的赛事可以删除（当前 %s），其它状态请改为取消", t.Status)
	}

	// 先记下报名队伍，事务提交后同步名额系统。
	var teamIDs []string
	if err := s.DB.Model(&model.Registration{}).
		Where("tournament_id = ?", t.ID).Pluck("team_id", &teamIDs).Error; err != nil {
		return err
	}

	err = s.DB.Transaction(func(tx *gorm.DB) error {
		locked, settled, err := lockEPEvent(tx, t.ID)
		if err != nil {
			return err
		}
		if settled {
			return Conflict(epSourceLocked)
		}
		if !deletableTournamentStatus(locked.Status) {
			return Conflict("赛事状态已变更，无法删除，请刷新后核对")
		}
		if err := tx.Where("tournament_id = ?", t.ID).Delete(&model.MatchResult{}).Error; err != nil {
			return err
		}
		if err := tx.Where("tournament_id = ?", t.ID).Delete(&model.MatchLegendPick{}).Error; err != nil {
			return err
		}
		if err := tx.Where("tournament_id = ?", t.ID).Delete(&model.Match{}).Error; err != nil {
			return err
		}
		if err := tx.Where("tournament_id = ?", t.ID).Delete(&model.Registration{}).Error; err != nil {
			return err
		}
		if err := deleteLanding(tx, t.ID); err != nil {
			return err
		}
		if err := tx.Where("tournament_id = ?", t.ID).Delete(&model.SpectatorApplication{}).Error; err != nil {
			return err
		}
		return tx.Where("id = ?", t.ID).Delete(&model.Tournament{}).Error
	})
	if err != nil {
		return ErrFromDB(err, "删除赛事失败")
	}

	for _, teamID := range teamIDs {
		_, _ = s.Alloc.Remove(s.ctx(), t.ID, teamID)
	}
	s.InvalidateTournaments(t.ID)
	s.publishTournamentEvent(t.ID, "tournament", map[string]any{"tournamentId": t.ID, "deleted": true})
	return nil
}

type countResult struct {
	TournamentID string
	Status       model.RegistrationStatus
	Total        int
}

func (s *Service) countsFor(tournamentIDs []string) (map[string][3]int, error) {
	out := map[string][3]int{}
	if len(tournamentIDs) == 0 {
		return out, nil
	}
	var rows []countResult
	err := s.DB.Model(&model.Registration{}).
		Select("tournament_id, status, COUNT(*) AS total").
		Where("tournament_id IN ?", tournamentIDs).
		Group("tournament_id, status").
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		entry := out[row.TournamentID]
		switch row.Status {
		case model.RegConfirmed:
			entry[0] += row.Total
		case model.RegWaitlist:
			entry[1] += row.Total
		case model.RegPending:
			entry[2] += row.Total
		}
		out[row.TournamentID] = entry
	}
	return out, nil
}

// confirmedSoloByTournament 波 P25：一场赛事一批的正选单人数（列表 UsedSlots 用）。
// countsFor 只按状态分组不拆 solo，这里单独数一把 solo=true 的确认数。
func (s *Service) confirmedSoloByTournament(tournamentIDs []string) (map[string]int, error) {
	out := map[string]int{}
	if len(tournamentIDs) == 0 {
		return out, nil
	}
	var rows []countResult
	err := s.DB.Model(&model.Registration{}).
		Select("tournament_id, COUNT(*) AS total").
		Where("tournament_id IN ? AND status = ? AND solo = ?", tournamentIDs, model.RegConfirmed, true).
		Group("tournament_id").
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		out[row.TournamentID] = row.Total
	}
	return out, nil
}

// soloConfirmedOf 从 confirmedSoloByTournament 的结果取一场的单人正选数（缺 0）。
func soloConfirmedOf(solos map[string]int, tournamentID string) int {
	return solos[tournamentID]
}

// 赛事列表分页：默认 limit=50 / offset=0，与历史行为一致（旧前端不传参数）。
const (
	defaultTournamentLimit = 50
	// maxTournamentLimit 波 P103：50→5000 拆 cap。50 既是缺省也是上限，
	// 于是「每页 50」和「最多 50」是同一个数字——第 2 页起只能靠 offset，
	// 而 cap 一旦落进可见数据量中间就是功能限制。分页组件接上后这里只留
	// 「挡住 limit=999999 拖全表」的工程保险职责；缺省仍是 50。
	maxTournamentLimit  = 5000
	maxTournamentOffset = 1000
)

// tournamentListPage 是赛事列表缓存条目：一页 views 连同**同一次快照**的总数。
//
// 波 P103：同 teamListPage 的理由——total 与 items 必须来自同一时刻，否则
// 「Count 说 3 页、第 3 页缓存里是空的」会直接变成前端分页条上的空白页。
// 旧缓存条目存的是裸数组，反序列化进结构体失败 → 视为未命中重算，5s TTL 自愈。
type tournamentListPage struct {
	Items []*TournamentView `json:"items"`
	Total int               `json:"total"`
}

// normalizeTournamentPage 归一化分页参数：limit 缺省/非法按 50，上限 50；offset 夹到 0-1000。
func normalizeTournamentPage(limit, offset int) (int, int) {
	if limit <= 0 {
		limit = defaultTournamentLimit
	}
	if limit > maxTournamentLimit {
		limit = maxTournamentLimit
	}
	if offset < 0 {
		offset = 0
	}
	if offset > maxTournamentOffset {
		offset = maxTournamentOffset
	}
	return limit, offset
}

// ListTournaments 按状态 / 来源 / 模式列出赛事。
//
// 空状态 = 全部非草稿赛事；kind、mode 传空或 all 表示该维度不筛选。
// 等价于分页的第一页，保留给不需要分页的调用方（total 用不上，丢掉）。
func (s *Service) ListTournaments(status, kind, mode string) ([]*TournamentView, error) {
	views, _, err := s.ListTournamentsPage(status, kind, mode, 0, 0)
	return views, err
}

// ListTournamentsPage 是带可选分页与筛选的赛事列表。
// 结果按「状态 + 来源 + 模式 + limit + offset」缓存 5s；
// 写操作通过 InvalidateTournaments 让版本号 +1。
//
// 波 P103：第二个返回值是**同 scope 总数**（status/kind/mode 过滤口径与
// 列表一致，不受 limit/offset 影响），前端分页组件拿它算页数。total 与
// views 同快照进缓存，见 tournamentListPage。
func (s *Service) ListTournamentsPage(status, kind, mode string, limit, offset int) ([]*TournamentView, int, error) {
	limit, offset = normalizeTournamentPage(limit, offset)
	// 先 trim 再拼 key：key 与 SQL 必须用同一个值，否则 " registering " 和 "registering"
	// 会落到同一个 key 上（一个查不到数据、一个有数据），等于缓存投毒。
	status = strings.TrimSpace(status)
	kindValue, hasKind, err := kindFilter(kind)
	if err != nil {
		return nil, 0, err
	}
	modeValue, hasMode, err := modeFilter(mode)
	if err != nil {
		return nil, 0, err
	}

	// kind / mode 也是筛选维度，必须进缓存 key，不同组合才不会共用同一份缓存。
	kindKey := "all"
	if hasKind {
		kindKey = string(kindValue)
	}
	modeKey := "all"
	if hasMode {
		modeKey = string(modeValue)
	}
	cacheScope := kindKey + "|" + modeKey

	// 波 P103：buildScope——Count 与 Find 各用一条链（gorm 的链式 statement
	// 被 Count 沾污后不可复用，同 transfer.go 的 buildScope 教训）。
	buildScope := func() *gorm.DB {
		query := s.DB.Model(&model.Tournament{})
		if status == "" {
			query = query.Where("status NOT IN ?",
				[]model.TournamentStatus{model.TStatusDraft, model.TStatusCancelled})
		} else {
			query = query.Where("status = ?", status)
		}
		if hasKind {
			query = query.Where("kind = ?", kindValue)
		}
		if hasMode {
			query = query.Where("mode = ?", modeValue)
		}
		return query
	}

	cacheKey := ""
	if s.cacheOn() {
		cacheKey = s.listCacheKey(status, cacheScope, limit, offset)
		// 波 P102：结构体字面量给初值——缓存命中反序列化出来的 nil slice
		// 会原样当 {"items": null} 回给前端（P100 收藏榜同形态）。
		cached := tournamentListPage{Items: make([]*TournamentView, 0)}
		if s.Cache.GetJSON(s.ctx(), cacheKey, &cached) {
			return cached.Items, cached.Total, nil
		}
	}

	var total int64
	if err := buildScope().Count(&total).Error; err != nil {
		return nil, 0, err
	}

	var tournaments []model.Tournament
	// 波 P12：官方赛事排前面、社区赛排后面（各自仍按开赛时间升序）。
	if err := buildScope().
		Order("CASE WHEN kind = 'official' THEN 0 ELSE 1 END").
		Order("starts_at ASC").
		Limit(limit).Offset(offset).Find(&tournaments).Error; err != nil {
		return nil, 0, err
	}
	// 波 P43：视图构建抽给 listTournamentViews（组织者列表共享，不再逐场详情）。
	views, err := s.listTournamentViews(tournaments, true)
	if err != nil {
		return nil, 0, err
	}
	page := tournamentListPage{Items: views, Total: int(total)}
	if cacheKey != "" {
		// 失败静默：缓存写不进去不影响本次响应。
		// 收藏数已在 listTournamentViews(withFavorites) 里一次 GROUP BY 带上。
		_ = s.Cache.SetJSON(s.ctx(), cacheKey, page, tournamentListTTL)
	}
	return views, page.Total, nil
}

// listTournamentViews 批量构建列表视图——公开列表（withFavorites=true，
// 波 P41 收藏数）与组织者列表（false）共享。波 P43 之前组织者列表逐场
// TournamentDetail，N 场 = N 次全量详情（报名/候补/冠军/ELO 全算一遍）。
func (s *Service) listTournamentViews(tournaments []model.Tournament, withFavorites bool) ([]*TournamentView, error) {
	ids := make([]string, 0, len(tournaments))
	for i := range tournaments {
		ids = append(ids, tournaments[i].ID)
	}
	counts, err := s.countsFor(ids)
	if err != nil {
		return nil, err
	}
	soloConfirmed, err := s.confirmedSoloByTournament(ids)
	if err != nil {
		return nil, err
	}
	champions, err := s.championBriefs(tournaments)
	if err != nil {
		return nil, err
	}
	rounds, err := s.roundsFor(ids)
	if err != nil {
		return nil, err
	}
	// 波 P29b：列表卡片「共 N 队伍」左边要露平均 ELO——批量算一次，
	// 口径与 registrationSummary / teamEloOf 完全一致（上场队员、0 分回落 2400）。
	avgEloMap, err := s.avgEloByTournament(ids)
	if err != nil {
		return nil, err
	}
	views := make([]*TournamentView, 0, len(tournaments))
	for i := range tournaments {
		t := &tournaments[i]
		c := counts[t.ID]
		views = append(views, &TournamentView{
			ID:                    t.ID,
			Slug:                  t.Slug,
			Title:                 t.Title,
			Locked:                t.AccessPassword != "",
			Series:                t.Series,
			Stage:                 t.Stage,
			Description:           t.Description,
			CoverURL:              t.CoverURL,
			Viewers:               s.Hub.ChannelSubscribers(t.ID),
			StartsAt:              t.StartsAt,
			RegistrationClosesAt:  effectiveRegistrationClose(t),
			RegistrationMode:      regModeOf(t.RegistrationMode),
			RegistrationDeadline:  t.RegistrationDeadline,
			MaxTeams:              t.MaxTeams,
			Kind:                  string(kindOrDefault(t.Kind)),
			KindLabel:             kindOrDefault(t.Kind).Label(),
			Mode:                  string(modeOrDefault(t.Mode)),
			ModeLabel:             modeOrDefault(t.Mode).Label(),
			TeamSize:              teamSizeOrDefault(t.TeamSize),
			MercenaryEnabled:      t.MercenaryEnabled,
			ReviewRequired:        t.ReviewRequired,
			MetalExemptionEnabled: t.MetalExemptionEnabled,
			GreenExemptionEnabled: greenReviewEnabled(t),
			Format:                string(t.Format),
			MinAverageElo:         t.MinAverageElo,
			EloEnabled:            t.EloEnabled,
			EloWeight:             eloWeightOrDefault(t.EloWeight),
			MatchPointThreshold:   t.MatchPointThreshold,
			KillsCapPerMatch:      t.KillsCapPerMatch,
			TotalMatches:          t.TotalMatches,
			RewardType:            string(rewardTypeOrDefault(t.RewardType)),
			Rewards:               rewardsOrEmpty(t.Rewards),
			LandingMode:           landingOf(t).Mode,
			LandingMaps:           landingOf(t).Maps,
			LandingOrder:          landingOf(t).Order,
			LandingLead:           landingOf(t).Lead,
			LandingSeconds:        landingOf(t).Seconds,
			Map:                   t.Map,

			Status:          string(t.Status),
			UpdatedAt:       t.UpdatedAt,
			ConfirmedCount:  c[0],
			WaitlistCount:   c[1],
			RegisteredCount: c[0] + c[1],
			// 波 P23/P24：列表视图跟 detail 同口径带名额设置——公开名额>0 时
			// 前端卡片分母用公开名额，单人开关控制列表/详情入口。
			// 波 P25：形态 + 总人数 + 按形态单位的占用。
			RosterPublished: t.RosterPublishedAt != nil,
			PublicTeamSlots: t.PublicTeamSlots,
			SoloEnabled:     t.SoloEnabled,
			SoloCap:         soloCapOrDefault(t.SoloCap),
			EntryMode:       entryModeOf(t),
			TotalSlots:      t.TotalSlots,
			RevealLeadHours: t.RevealLeadHours,
			UsedSlots:       usedSlotsOfView(t, c[0], soloConfirmedOf(soloConfirmed, t.ID)),
			RoundsPlayed:    rounds[t.ID],
			Champion:        champions[t.ID],
			// 波 P29b：列表视图也带平均 ELO（卡片名额行左侧露出）。
			RegistrationAvgElo: avgEloMap[t.ID],
			CreatedBy:          t.CreatedBy,
			CreatedAt:          t.CreatedAt,
		})
	}
	if withFavorites {
		favCounts := s.favoriteCountsFor(ids)
		for _, v := range views {
			v.FavoriteCount = favCounts[v.ID]
		}
	}
	return views, nil
}

func (s *Service) championBriefs(tournaments []model.Tournament) (map[string]*TeamBrief, error) {
	out := map[string]*TeamBrief{}
	ids := make([]string, 0)
	for i := range tournaments {
		if tournaments[i].ChampionTeamID != "" {
			ids = append(ids, tournaments[i].ChampionTeamID)
		}
	}
	if len(ids) == 0 {
		return out, nil
	}
	var teams []model.Team
	if err := s.DB.Where("id IN ?", ids).Find(&teams).Error; err != nil {
		return nil, err
	}
	// 键必须是「赛事 ID」：调用方按 champions[t.ID] 取，这里按队伍 ID 存的话
	// 公开列表的 champion 会永远是 nil（同一个 bug 在 v11 之前就存在，只是冠军场次少）。
	byTeam := make(map[string]*TeamBrief, len(teams))
	for i := range teams {
		byTeam[teams[i].ID] = briefFromTeam(&teams[i])
	}
	for i := range tournaments {
		item := tournaments[i]
		if item.ChampionTeamID == "" {
			continue
		}
		// 队伍被删过就给 nil，与 TournamentDetail 的行为保持一致。
		out[item.ID] = byTeam[item.ChampionTeamID]
	}
	return out, nil
}

func (s *Service) roundsFor(tournamentIDs []string) (map[string]int, error) {
	out := map[string]int{}
	if len(tournamentIDs) == 0 {
		return out, nil
	}
	type roundsRow struct {
		TournamentID string
		Rounds       int
	}
	var rows []roundsRow
	err := s.DB.Table("match_results").
		Select("tournament_id, COUNT(DISTINCT match_id) AS rounds").
		Where("tournament_id IN ?", tournamentIDs).
		Group("tournament_id").Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		out[row.TournamentID] = row.Rounds
	}
	return out, nil
}

// loadTournament 同时支持 UUID 与 slug 查询，便于前端使用可读 URL。
func (s *Service) loadTournament(identifier string) (*model.Tournament, error) {
	var t model.Tournament
	err := s.DB.Where("id::text = ? OR slug = ?", identifier, identifier).First(&t).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, NotFound("赛事不存在")
	}
	if err != nil {
		return nil, err
	}
	return &t, nil
}

// tournamentDetailCache 是赛事详情缓存的载荷：公开视图 + 公开报名列表。
type tournamentDetailCache struct {
	Tournament    *TournamentView     `json:"tournament"`
	Registrations []*RegistrationView `json:"registrations"`
}

// TournamentDetail 返回赛事详情与报名列表。
//
// 只有匿名视图（viewerID == ""）走 2s 缓存：该视图不含 QQ / 段位截图 / 徽章 / 阵容，
// 也不含 myRegistration，属于纯公开数据。登录用户一律直查数据库，避免把私人报名资料写进共享缓存。
func (s *Service) TournamentDetail(tournamentID, viewerID string) (*TournamentView, []*RegistrationView, error) {
	if viewerID != "" || !s.cacheOn() {
		return s.tournamentDetail(tournamentID, viewerID)
	}
	key := cacheNSDetail + ":" + tournamentID
	var cached tournamentDetailCache
	if s.Cache.GetJSON(s.ctx(), key, &cached) {
		return cached.Tournament, cached.Registrations, nil
	}
	view, regs, err := s.tournamentDetail(tournamentID, "")
	if err != nil {
		return nil, nil, err
	}
	_ = s.Cache.SetJSON(s.ctx(), key, tournamentDetailCache{Tournament: view, Registrations: regs}, tournamentDetailTTL)
	return view, regs, nil
}

// tournamentDetail 是 TournamentDetail 的直查实现。
func (s *Service) tournamentDetail(tournamentID, viewerID string) (*TournamentView, []*RegistrationView, error) {
	t, err := s.loadTournament(tournamentID)
	if err != nil {
		return nil, nil, err
	}
	tournamentID = t.ID
	counts, err := s.countsFor([]string{t.ID})
	if err != nil {
		return nil, nil, err
	}
	rounds, err := s.roundsFor([]string{t.ID})
	if err != nil {
		return nil, nil, err
	}

	var registrations []model.Registration
	if err := s.DB.Preload("Team").Preload("Team.Members").
		Where("tournament_id = ?", t.ID).
		Order("CASE status WHEN 'confirmed' THEN 0 WHEN 'waitlist' THEN 1 ELSE 2 END, waitlist_pos ASC, created_at ASC").
		Find(&registrations).Error; err != nil {
		return nil, nil, err
	}

	standings, err := s.ComputeStandings(t.ID)
	if err != nil {
		return nil, nil, err
	}
	scoreByTeam := map[string]int{}
	rankByTeam := map[string]int{}
	if standings != nil {
		for _, row := range standings.Rows {
			scoreByTeam[row.TeamID] = row.TotalPoints
			rankByTeam[row.TeamID] = row.Rank
		}
	}

	views := make([]*RegistrationView, 0, len(registrations))
	myTeamIDs := map[string]bool{}
	if viewerID != "" {
		ids, err := s.userTeamIDs(viewerID)
		if err != nil {
			return nil, nil, err
		}
		for _, id := range ids {
			myTeamIDs[id] = true
		}
		// 波 P24：单人队不建 team_members 行，成员关系里查不到——
		// 按 solo_owner_id 补进来看，否则详情页带不出 myRegistration。
		var soloTeam model.Team
		if err := s.DB.Select("id").First(&soloTeam, "solo_owner_id = ?", viewerID).Error; err == nil {
			myTeamIDs[soloTeam.ID] = true
		}
	}
	c := counts[t.ID]
	// 波 P25：详情的 UsedSlots 也要单人正选数。
	soloDetail, _ := s.confirmedSoloByTournament([]string{t.ID})
	// 波 P23：摘要每次详情都算——圈定前后公开侧都要显示「N 队已报名 · 平均 ELO」。
	summary, err := s.registrationSummary(t)
	if err != nil {
		return nil, nil, err
	}
	view := &TournamentView{
		ID:                    t.ID,
		Slug:                  t.Slug,
		Locked:                t.AccessPassword != "",
		Viewers:               s.Hub.ChannelSubscribers(t.ID),
		Title:                 t.Title,
		Description:           t.Description,
		CoverURL:              t.CoverURL,
		StartsAt:              t.StartsAt,
		RegistrationClosesAt:  effectiveRegistrationClose(t),
		RegistrationMode:      regModeOf(t.RegistrationMode),
		RegistrationDeadline:  t.RegistrationDeadline,
		MaxTeams:              t.MaxTeams,
		Series:                t.Series,
		Stage:                 t.Stage,
		Kind:                  string(kindOrDefault(t.Kind)),
		KindLabel:             kindOrDefault(t.Kind).Label(),
		Mode:                  string(modeOrDefault(t.Mode)),
		ModeLabel:             modeOrDefault(t.Mode).Label(),
		TeamSize:              teamSizeOrDefault(t.TeamSize),
		MercenaryEnabled:      t.MercenaryEnabled,
		ReviewRequired:        t.ReviewRequired,
		MetalExemptionEnabled: t.MetalExemptionEnabled,
		GreenExemptionEnabled: greenReviewEnabled(t),
		Format:                string(t.Format),
		MinAverageElo:         t.MinAverageElo,
		EloEnabled:            t.EloEnabled,
		EloWeight:             eloWeightOrDefault(t.EloWeight),
		MatchPointThreshold:   t.MatchPointThreshold,
		KillsCapPerMatch:      t.KillsCapPerMatch,
		TotalMatches:          t.TotalMatches,
		RewardType:            string(rewardTypeOrDefault(t.RewardType)),
		Rewards:               rewardsOrEmpty(t.Rewards),
		LandingMode:           landingOf(t).Mode,
		LandingMaps:           landingOf(t).Maps,
		LandingOrder:          landingOf(t).Order,
		LandingLead:           landingOf(t).Lead,
		LandingSeconds:        landingOf(t).Seconds,
		Map:                   t.Map,

		Status:             string(t.Status),
		UpdatedAt:          t.UpdatedAt,
		ConfirmedCount:     c[0],
		WaitlistCount:      c[1],
		RegisteredCount:    c[0] + c[1],
		PoolCount:          c[0] + c[1] + c[2],
		RosterPublished:    t.RosterPublishedAt != nil,
		RegistrationAvgElo: summary.AvgElo,
		PublicTeamSlots:    t.PublicTeamSlots,
		SoloEnabled:        t.SoloEnabled,
		SoloCap:            soloCapOrDefault(t.SoloCap),
		// 波 P25：形态 + 总人数 + 按形态单位的占用。
		EntryMode:        entryModeOf(t),
		TotalSlots:       t.TotalSlots,
		RevealLeadHours:  t.RevealLeadHours,
		UsedSlots:        usedSlotsOfView(t, c[0], soloConfirmedOf(soloDetail, t.ID)),
		RoundsPlayed:     rounds[t.ID],
		RoomCodeUnlocked: s.roomCodeUnlocked(t),
		CreatedBy:        t.CreatedBy,
		CreatedAt:        t.CreatedAt,
	}
	if t.ChampionTeamID != "" {
		var team model.Team
		if err := s.DB.First(&team, "id = ?", t.ChampionTeamID).Error; err == nil {
			view.Champion = briefFromTeam(&team)
		}
	}

	for i := range registrations {
		reg := &registrations[i]
		rv := s.registrationView(reg, false)
		rv.TotalPoints = scoreByTeam[reg.TeamID]
		rv.Rank = rankByTeam[reg.TeamID]
		if myTeamIDs[reg.TeamID] {
			// 自己的报名才带 QQ / 段位截图 / 徽章 / 阵容，公开列表始终是空值。
			mine := s.registrationView(reg, true)
			mine.TotalPoints = rv.TotalPoints
			mine.Rank = rv.Rank
			view.MyRegistration = mine
		}
		views = append(views, rv)
	}
	// 波 P23：名单未公布时公开列表一律不露——前端只拿摘要（队数 + 平均 ELO）。
	// myRegistration 挂在视图上不受影响，队长照常看到自己的报名。
	if t.RosterPublishedAt == nil {
		views = nil
	} else if usesTeamRoster(t) {
		views = publishedTeamRegistrations(views)
	}
	// 波 P39 收藏态：详情路径独有（列表不带），两次索引 COUNT 无 N+1。
	view.FavoriteCount = s.TournamentFavoriteCount(t.ID)
	view.Favorited = s.TournamentFavorited(viewerID, t.ID)
	return view, views, nil
}

func (s *Service) roomCodeUnlocked(t *model.Tournament) bool {
	now := time.Now().UTC()
	if t.Status == model.TStatusOngoing || t.Status == model.TStatusFinished {
		return true
	}
	if t.Status != model.TStatusCheckin {
		return false
	}
	return !now.Before(t.StartsAt.Add(-roomCodeLead))
}

func (s *Service) userTeamIDs(userID string) ([]string, error) {
	var ids []string
	err := s.DB.Model(&model.TeamMember{}).
		Where("user_id = ?", userID).
		Pluck("team_id", &ids).Error
	return ids, err
}

// registrationForUser 找到用户所在战队在某赛事的报名。
func (s *Service) registrationForUser(tournamentID, userID string) (*model.Registration, error) {
	teamIDs, err := s.userTeamIDs(userID)
	if err != nil {
		return nil, err
	}
	if len(teamIDs) == 0 {
		return s.soloRegistrationForUser(tournamentID, userID)
	}
	// 一人一队是产品口径，但历史数据可能残留「同一人在多队」的关系。
	// 这里不能直接 First()：没有排序时命中的是哪一条由数据库决定，
	// 可能拿到「自己不是队长」的那支队，退赛就会误判成 403。
	var regs []model.Registration
	if err := s.DB.Preload("Team").Preload("Team.Members").
		Where("tournament_id = ? AND team_id IN ?", tournamentID, teamIDs).
		Order("created_at ASC").
		Find(&regs).Error; err != nil {
		return nil, err
	}
	if len(regs) == 0 {
		// 波 P24：单人队没有 team_members 行，按队员关系搜不到——
		// 按 solo_owner_id 归属兜底再搜一次（退赛 / 房间码同吃这口）。
		return s.soloRegistrationForUser(tournamentID, userID)
	}
	pick := 0
	for i := range regs {
		if regs[i].Team != nil && regs[i].Team.CaptainID == userID {
			pick = i
			break
		}
	}
	return &regs[pick], nil
}

// soloRegistrationForUser 是 registrationForUser 的单人兜底（波 P24）：
// 单人队不建 team_members 行，按队伍归属搜不到——直接按
// teams.solo_owner_id = 用户 搜 solo 报名（一人一队跨赛事复用）。
func (s *Service) soloRegistrationForUser(tournamentID, userID string) (*model.Registration, error) {
	var reg model.Registration
	err := s.DB.Preload("Team").
		Joins("JOIN teams ON teams.id = registrations.team_id").
		Where("registrations.tournament_id = ? AND registrations.solo = ? AND teams.solo_owner_id = ?",
			tournamentID, true, userID).
		Order("registrations.created_at ASC").
		First(&reg).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, err
	}
	return &reg, nil
}

const (
	maxRosterEntries     = 4
	maxSeasonBadges      = 12
	maxScreenshotURLSize = 512
)

// contactQQPattern 限定 QQ 为 5-16 位数字，和个人资料里的 QQ（playerQQPattern）同一口径：
// 资料里能存的 QQ，报名时也必须能用。
var contactQQPattern = regexp.MustCompile(`^[0-9]{5,16}$`)

// RegisterForTournament 是旧版报名入口：只带队伍号，报名资料全部回落到队伍成员快照。
// 新前端请走 RegisterForTournamentWithDetails。
func (s *Service) RegisterForTournament(user *model.User, tournamentID, teamID string) (*RegistrationView, error) {
	return s.RegisterForTournamentWithDetails(user, tournamentID, RegistrationInput{TeamID: teamID})
}

// RegisterForTournamentWithDetails 队长提交报名资料并为满编 3 人小队抢位。
// body 需带 contactQq / lastRankScreenshotUrl / seasonBadges / roster（roster 可为空）。
func (s *Service) RegisterForTournamentWithDetails(user *model.User, tournamentID string, in RegistrationInput) (*RegistrationView, error) {
	t, err := s.loadTournament(tournamentID)
	if err != nil {
		return nil, err
	}
	if t.Status != model.TStatusRegistering {
		return nil, Conflict("当前不在报名阶段")
	}
	// 定时任务每 30 秒才把状态切到「报名已截止」，这里按时间再拦一道。
	// 波 P16：设了显式截止时间就读它；报满截止的模式不再被满员闸一刀切
	// （maybeCloseRegistrationFull 只对 fill 模式生效），所以这里只拦时间。
	if !time.Now().UTC().Before(effectiveRegistrationClose(t)) {
		return nil, Conflict("报名已截止（%s 截止）", effectiveRegistrationClose(t).Format("1 月 2 日 15:04"))
	}

	teamID := strings.TrimSpace(in.TeamID)
	// 波 P24 单人报名：solo=true 且没选队 = 以个人身份报名，
	// 后端查找 / 创建该玩家专属的单人队（一人一队、跨赛事复用）。
	solo := in.Solo && teamID == ""
	var team model.Team
	if solo {
		if !t.SoloEnabled {
			return nil, BadRequest("本场赛事没有开放单人报名")
		}
		soloTeam, soloErr := s.ensureSoloTeam(user)
		if soloErr != nil {
			return nil, soloErr
		}
		team = *soloTeam
		teamID = team.ID
	} else {
		if teamID == "" {
			return nil, BadRequest("请选择要报名的战队")
		}
		if err := s.DB.Preload("Members.User").First(&team, "id = ?", teamID).Error; err != nil {
			return nil, NotFound("战队不存在")
		}
	}
	if err := AuthorizeTournamentRegistration(&team, user); err != nil {
		return nil, err
	}
	// 波 P130.4 战队禁赛：禁赛期内队报不了名（警告只展示不拦，后台手动添加不经过这里）。
	if err := s.guardTeamBan(&team); err != nil {
		return nil, err
	}
	// 2026-12-15 起雇佣兵算进报名人数（维护者定的）：赛事允许雇佣兵时，
	// 本队雇佣兵（见 mercenary_contract.go）最多算 2 人，队员加雇佣兵凑够 3 人就能报名。
	var mercenaries map[string]*model.User
	if t.MercenaryEnabled {
		if mercenaries, err = s.activeMercenaryUsers(team.ID); err != nil {
			return nil, err
		}
	}
	if len(in.PlayerIDs) == 0 {
		// 没选人的旧客户端只能整队上，雇佣兵上不了场，所以只看队员。
		mercenaries = nil
	}
	if !solo {
		if n := registrablePlayers(len(team.Members), len(mercenaries)); n < minMembersToRegister {
			if len(mercenaries) > 0 {
				return nil, BadRequest("报名需要凑够 %d 人：现在队员 %d 人、雇佣兵 %d 人（雇佣兵最多算 %d 人）",
					minMembersToRegister, len(team.Members), len(mercenaries), maxMercenariesPerRoster)
			}
			return nil, BadRequest("报名需要队里至少 %d 人（当前 %d 人）", minMembersToRegister, len(team.Members))
		}
	}

	// 观战 / 参赛互斥（正向）：队里只要有一人已通过本场观战，就不允许整队再报名。
	spectatorCount, err := s.approvedSpectatorsForTeams(t.ID, team.ID)
	if err != nil {
		return nil, err
	}
	if err := AuthorizeRegisterAsParticipant(spectatorCount); err != nil {
		return nil, err
	}

	// 联系 QQ、段位截图不再要队长重填：没填就用队长审核过的个人资料。
	// 报名表里仍可以改（换个联系人、补一张新截图），填了就以填的为准。
	contactQQ, err := normalizeContactQQ(firstNonBlank(in.ContactQQ, user.QQ))
	if err != nil {
		return nil, err
	}
	screenshotURL, err := normalizeRankScreenshotURL(
		firstNonBlank(in.LastRankScreenshotURL, user.RankScreenshotURL), "上赛季排位段位截图")
	if err != nil {
		return nil, err
	}
	var roster []model.RosterEntry
	if solo {
		// 单人报名：阵容就是自己，资料取个人档案。
		roster = []model.RosterEntry{rosterEntryOfUser(user.ID, user)}
	} else if len(in.PlayerIDs) > 0 {
		// 赛事允许雇佣兵时，队长还能从本队的雇佣兵里挑人上场（上面已经读好）。
		roster, err = rosterFromPlayers(&team, in.PlayerIDs, mercenaries)
	} else {
		roster, err = buildRegistrationRoster(in.Roster, &team, t.MercenaryEnabled)
		// 2026-12-15 起雇佣兵要先和战队建立雇佣兵关系（一人最多 3 支队），
		// 手填阵容绕开了这条规矩，所以手填的雇佣兵一律不收。
		if err == nil && rosterHasMercenary(roster) {
			err = BadRequest("雇佣兵要先和战队建立雇佣兵关系，报名时在上场名单里勾选")
		}
	}
	if err != nil {
		return nil, err
	}

	var existing model.Registration
	hasExisting := false
	if err := s.DB.Preload("Team").
		Where("tournament_id = ? AND team_id = ?", t.ID, team.ID).
		First(&existing).Error; err == nil {
		hasExisting = true
	} else if !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	if existing.Status == model.RegDisqualified {
		return nil, Conflict("该队已被取消本场资格，不能重新报名")
	}
	if hasExisting && existing.Status != model.RegWithdrawn {
		// 重新提交路径（波 L）：开了审核闸的赛事，被驳回 / 要求补充的报名
		// 允许队长用新材料原地重交，回到待审核等下一轮；其余状态照旧报冲突。
		// 波 P12 加「换人重交」：审核已通过但队员有变（有人打不了），
		// 赛前（报名中 / 已截止未开赛）队长可改阵容重交，重新进审核队列；
		// 开赛打过之后名单冻结，不再收重交。
		// 波 P23：还在池子里的报名（pending 没被圈）也能直接重交换阵容。
		// 波 P26 修：免审核赛事 reviewStatus 是空串，老口径要求 ReviewRequired
		// 才放行重交——没开审核闸的赛事「换人重交」前后端双重隐身（前端没按钮、
		// 这里报 409「该战队已报名」）。空串视同 approved：赛前可换人重交。
		// 波 P115.1 补：波 P26 那条要求 ReviewStatus 是空串或 approved，于是留下一个缺口——
		// 免审队被自动判位成 confirmed 之后，赛管退回修改 → ReviewStatus 回到 pending、
		// Status 还占着位，四条准入全不满足，队长换人重交直接撞 409 卡死。
		// 判位之后「占着位」与「材料态」是两条独立的轴，准入只该看状态与赛前与否。
		resubmittable := existing.Status == model.RegPending ||
			existing.ReviewStatus == model.RegReviewRejected ||
			existing.ReviewStatus == model.RegReviewInfoRequests ||
			(existing.Status == model.RegConfirmed &&
				(t.Status == model.TStatusRegistering || t.Status == model.TStatusCheckin))
		if !resubmittable {
			return nil, Conflict("该战队已报名本赛事")
		}
		// 重交的阵容与首次报名同规格过闸：不能和别队撞人、平均 ELO 要达标
		// （波 P12 补——原先重交路径跳过这两道，换人重交后尤其要查）。
		if err := s.checkRosterNotTaken(t.ID, team.ID, roster); err != nil {
			return nil, err
		}
		if err := s.checkAverageElo(t.MinAverageElo, roster); err != nil {
			return nil, err
		}
		existing.ContactQQ = contactQQ
		existing.LastRankScreenshotURL = screenshotURL
		// 重交表单只带阵容不带徽章：空数组不覆盖旧徽章，免得重交一次把
		// 队长攒的赛季徽章清空（要清徽章去个人资料的报名资料改）。
		if len(in.SeasonBadges) > 0 {
			existing.SeasonBadges = normalizeSeasonBadges(in.SeasonBadges)
		}
		previousRoster := existing.Roster
		existing.ManualReviewRequired = needsManualReview(&existing)
		// 已自动通过的同一阵容重交仍核对当前资格；已有待审不能靠调换顺序触发免审。
		if existing.MetalAutoApproved || existing.GreenAutoApproved {
			previousRoster = nil
		}
		existing.MetalAutoApproved, existing.GreenAutoApproved = false, false
		existing.Roster = roster
		// 已退回修改的报名重交后需复审，包括历史 rejected；普通免审报名仍直接待选。
		if t.ReviewRequired || existing.ManualReviewRequired {
			existing.ReviewStatus = model.RegReviewPending
		}
		existing.ReviewNote, existing.ReviewedBy, existing.ReviewedAt = "", "", nil
		err = s.saveWithMedalReview(t, &existing, previousRoster, func(tx *gorm.DB) error {
			result := tx.Model(&existing).Where("status = ? AND updated_at = ?", existing.Status, existing.UpdatedAt).
				Select("contact_qq", "last_rank_screenshot_url", "season_badges", "roster", "review_status", "review_note", "reviewed_by", "reviewed_at", "metal_auto_approved", "green_auto_approved", "manual_review_required").
				Updates(&existing)
			if result.Error != nil {
				return ErrFromDB(result.Error, "重新提交报名失败")
			}
			if result.RowsAffected == 0 {
				return Conflict("报名已变更，请刷新后重新提交")
			}
			return nil
		})
		if err != nil {
			return nil, err
		}
		// 波 P115.1：重交也走同一套判位。免审重算会把材料写成 approved，
		// 而上面那句 Select 不含 status（重交不动状态），所以还留在池子里的队
		// 要由这里按提交顺序补占正选；原本占着位 / 已在候补的不动。
		if existing.Status == model.RegPending {
			if next, seated := s.seatRegistration(t, &existing); seated {
				if err := s.DB.Model(&model.Registration{}).Where("id = ?", existing.ID).
					Update("status", next).Error; err == nil {
					existing.Status = next
					s.syncWaitlistPositions(t.ID)
				}
			}
		}
		s.InvalidateTournaments(t.ID)
		s.publishTournament(t.ID)
		return s.registrationView(&existing, true), nil
	}
	if err := s.checkRosterNotTaken(t.ID, team.ID, roster); err != nil {
		return nil, err
	}
	if err := s.checkAverageElo(t.MinAverageElo, roster); err != nil {
		return nil, err
	}

	// 波 P23 池化报名：新报名一律先进池子（pending）、不向分配器要名额——
	// 公开侧在名单公布前只显示「N 队已报名 + 平均 ELO」，1/20 的名额压迫感
	// 不再劝退队伍；管理员事后从池子里圈定最终名单与候补（select / bench），
	// 圈中的队才由圈定动作向分配器要位。审核闸只决定带不带 reviewStatus
	// （材料流），不再决定占不占位。
	reviewStatus := ""
	if t.ReviewRequired {
		reviewStatus = model.RegReviewPending
	}
	reg := &model.Registration{
		ID:                    uuid.NewString(),
		TournamentID:          t.ID,
		TeamID:                team.ID,
		Status:                model.RegPending,
		Slot:                  model.RegSlotMain,
		Solo:                  solo,
		ReviewStatus:          reviewStatus,
		ContactQQ:             contactQQ,
		LastRankScreenshotURL: screenshotURL,
		SeasonBadges:          normalizeSeasonBadges(in.SeasonBadges),
		Roster:                roster,
	}
	if hasExisting && (t.MetalExemptionEnabled || t.GreenExemptionEnabled) && needsManualReview(&existing) {
		reg.ManualReviewRequired = true
	}
	err = s.saveWithMedalReview(t, reg, nil, func(tx *gorm.DB) error {
		if !hasExisting {
			if err := tx.Create(reg).Error; err != nil {
				return Conflict("报名失败：该战队可能已报名")
			}
			return nil
		}
		// 移出后重报复用原报名 ID，历史判罚和审计不变，按本次提交时间排候补。
		reg.ID = existing.ID
		reg.CreatedAt = time.Now().UTC()
		result := tx.Model(reg).Where("status = ? AND updated_at = ?", model.RegWithdrawn, existing.UpdatedAt).
			Select("*").Omit("id", "Team", "Tournament").Updates(reg)
		if result.Error != nil {
			return ErrFromDB(result.Error, "重新报名失败")
		}
		if result.RowsAffected == 0 {
			return Conflict("报名已变更，请刷新后重新提交")
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	// 波 P115.1 自动判位：截止前无限报名，按提交顺序前 N 支自动占正选、
	// 其余落替补队列。P23 池化去掉的是名额压迫感（公开侧只看摘要的队数，
	// 三态一起数），不是自动判位——判完位公开侧照样显示「N 队已报名」。
	// 开了审核闸的赛事材料没过时不判位，等审核通过走 applyRegistrationReview 的 reserve 分支。
	if next, seated := s.seatRegistration(t, reg); seated {
		updates := map[string]any{"status": next}
		if next == model.RegConfirmed {
			updates["waitlist_pos"] = 0
		}
		if err := s.DB.Model(&model.Registration{}).Where("id = ?", reg.ID).Updates(updates).Error; err == nil {
			reg.Status = next
		}
		// 要位失败不回滚报名：留在池子里，赛管事后在参赛名单页勾一样。
	}
	s.syncWaitlistPositions(t.ID)
	// 波 P11：报名满员自动截止（不用等开赛前 3 小时的定时闸）。
	s.maybeCloseRegistrationFull(t)
	reg.Team = &team
	// 报名改变了人数/候补位次，列表与详情都要立刻可见。
	s.InvalidateTournaments(t.ID)

	// 雇佣兵租借：阵容里 mercenary=true 且不是本队成员的人，各建一条「在借」。
	// 放在报名落库之后、通知之前：租借登记失败只记日志（见 registerMercenaryLoans），
	// 绝不能因为它把已经成功的报名回滚掉，也不能挡住后面的报名结果通知。
	s.registerMercenaryLoans(t, &team, reg.Roster)

	// 报名结果通知：池化报名——开了审核闸的告诉队长材料进了审核队列；
	// 没开闸的告诉他进了报名池，名单由工作人员事后圈定、确定后公布。
	if reg.MetalAutoApproved || reg.GreenAutoApproved {
		title := "金属杯报名免审通过"
		if reg.GreenAutoApproved {
			title = "绿玩报名免审通过"
		}
		s.notify(user.ID, NotifyRegistration, title,
			fmt.Sprintf("「%s」本次报名的选手均具备免审资格。请等待赛事组公布正选和候补名单。", t.Title), "/tournaments/"+t.ID)
	} else if reg.ReviewStatus == model.RegReviewPending {
		s.notify(user.ID, NotifyRegistration, "报名已提交，等待审核",
			fmt.Sprintf("「%s」的报名已提交，工作人员审核通过后会通知你。", t.Title),
			"/tournaments/"+t.ID)
	} else if reg.Status == model.RegConfirmed {
		s.notify(user.ID, NotifyRegistration, "报名已入选正选",
			fmt.Sprintf("「%s」正选名额尚未充满，你的队伍已按提交顺序自动进入正选名单。名单公布后生效。", t.Title),
			"/tournaments/"+t.ID)
	} else if reg.Status == model.RegWaitlist {
		s.notify(user.ID, NotifyRegistration, "报名已进替补队列",
			fmt.Sprintf("「%s」正选名额已满，你的队伍进入替补队列；正选有队退出时按顺位自动递补。", t.Title),
			"/tournaments/"+t.ID)
	} else {
		s.notify(user.ID, NotifyRegistration, "报名已提交",
			fmt.Sprintf("「%s」的报名已进报名池，工作人员会圈定参赛名单，名单与候补确定后公布。", t.Title),
			"/tournaments/"+t.ID)
	}

	s.publish(t.ID, "registration", s.registrationView(reg, false))
	if view, _, err := s.TournamentDetail(t.ID, user.ID); err == nil {
		s.publishTournamentEvent(t.ID, "tournament", view)
	}
	return s.registrationView(reg, true), nil
}

// firstNonBlank 返回第一个去空白后不为空的值；都为空时返回空串。
func firstNonBlank(values ...string) string {
	for _, value := range values {
		if trimmed := strings.TrimSpace(value); trimmed != "" {
			return trimmed
		}
	}
	return ""
}

// publicTeamCapacity 公开池子圈队的上限（波 P24）：设了 PublicTeamSlots 按它
// （剩下几格留给后台直接添加的自己人），没设按队伍总名额。
func publicTeamCapacity(t *model.Tournament) int {
	if t.PublicTeamSlots > 0 {
		return t.PublicTeamSlots
	}
	return t.MaxTeams
}

// soloCapOrDefault 单人名额归一：小于 1 按缺省 60。
func soloCapOrDefault(v int) int {
	if v < 1 {
		return 60
	}
	return v
}

// 波 P25 报名形态。
const (
	EntryTeams = "teams" // 只战队：配额按队数，卡片显示「x / N 支队伍」
	EntrySolo  = "solo"  // 只单人：配额按人数，显示「x / N 人」
	EntryMixed = "mixed" // 混合：总人数池子，队伍占 3 人、单人占 1 人
)

// normalizeEntryMode 形态归一：认 teams/solo/mixed，其余落默认（老客户端空串 → teams）。
func normalizeEntryMode(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case EntrySolo:
		return EntrySolo
	case EntryMixed:
		return EntryMixed
	default:
		return EntryTeams
	}
}

// entryModeOf 赛事的报名形态：EntryMode 空串按 SoloEnabled 派生（存量数据零迁移风险）。
func entryModeOf(t *model.Tournament) string {
	switch t.EntryMode {
	case EntryTeams, EntrySolo, EntryMixed:
		return t.EntryMode
	}
	if t.SoloEnabled {
		return EntryMixed
	}
	return EntryTeams
}

// entryCapacity 形态总配额（波 P25）：teams 按队数、solo 按 soloCap、
// mixed 按 TotalSlots（0 派生 maxTeams*3+soloCap）。
func entryCapacity(t *model.Tournament) int {
	switch entryModeOf(t) {
	case EntrySolo:
		return soloCapOrDefault(t.SoloCap)
	case EntryMixed:
		if t.TotalSlots > 0 {
			return t.TotalSlots
		}
		return t.MaxTeams*3 + soloCapOrDefault(t.SoloCap)
	default:
		return t.MaxTeams
	}
}

// entryPublicCapacity 公开池子上限（波 P25，单位跟形态）：没设公开名额 = 不限。
func entryPublicCapacity(t *model.Tournament) int {
	total := entryCapacity(t)
	if t.PublicTeamSlots > 0 && t.PublicTeamSlots < total {
		return t.PublicTeamSlots
	}
	return total
}

// usedEntryCapacity 当前占用（波 P25，单位跟形态）：teams 数正选队，
// solo 数正选单人，mixed 数 3×正选队 + 正选单人。
// teamConfirmed 与 soloConfirmed 分开传（confirmedEntryBreakdown 的口径）。
func usedEntryCapacity(t *model.Tournament, teamConfirmed, soloConfirmed int) int {
	switch entryModeOf(t) {
	case EntrySolo:
		return soloConfirmed
	case EntryMixed:
		return teamConfirmed*3 + soloConfirmed
	default:
		return teamConfirmed
	}
}

// usedSlotsOfView 列表/详情视图的占用（波 P25）：countsFor 的 c[0] 是
// 「全部正选（含单人）」，这里拆出队数再按形态算，避免单人行被双算。
func usedSlotsOfView(t *model.Tournament, allConfirmed, soloConfirmed int) int {
	team := allConfirmed - soloConfirmed
	if team < 0 {
		team = 0
	}
	return usedEntryCapacity(t, team, soloConfirmed)
}

// confirmedEntryBreakdown 数一场赛事的正选队 / 正选单人（波 P25 容量判定用）。
func confirmedEntryBreakdown(s *Service, tournamentID string) (teamConfirmed, soloConfirmed int, err error) {
	var teams, solos int64
	if err = s.DB.Model(&model.Registration{}).
		Where("tournament_id = ? AND status = ? AND solo = ?", tournamentID, model.RegConfirmed, false).
		Count(&teams).Error; err != nil {
		return 0, 0, err
	}
	if err = s.DB.Model(&model.Registration{}).
		Where("tournament_id = ? AND status = ? AND solo = ?", tournamentID, model.RegConfirmed, true).
		Count(&solos).Error; err != nil {
		return 0, 0, err
	}
	return int(teams), int(solos), nil
}

// promoteNextRegistration 形态感知递补（波 P25）：solo/mixed 释放一个位后，
// 从候补队列按提交顺序取第一个塞得下的确认（混合形态队伍与单人同队列，
//
//	papa 口径：替补数量本来就可控，不需要分队道）。
//
// 只战队形态候补里只有队伍，按队数占 1 席。
// 返回递补上的队伍 id（空 = 没有候补或都塞不下）。
func (s *Service) promoteNextRegistration(t *model.Tournament, excludeRegID string) string {
	mode := entryModeOf(t)
	capacity := entryPublicCapacity(t)
	teamConfirmed, soloConfirmed, err := confirmedEntryBreakdown(s, t.ID)
	if err != nil {
		return ""
	}
	used := usedEntryCapacity(t, teamConfirmed, soloConfirmed)
	var queue []model.Registration
	q := s.DB.Where("tournament_id = ? AND status = ? AND id <> ?",
		t.ID, model.RegWaitlist, excludeRegID)
	if mode == EntryTeams {
		q = q.Where("solo = ?", false)
	}
	if err := q.Order("created_at ASC").Limit(8).Find(&queue).Error; err != nil {
		return ""
	}
	for _, cand := range queue {
		cost := 1
		if mode != EntryTeams && !cand.Solo {
			cost = 3 // 混合形态：队伍进场占 3 人（游戏内固定三人一队）
		}
		if used+cost > capacity {
			continue
		}
		result := s.DB.Model(&model.Registration{}).Where("id = ? AND status = ?", cand.ID, model.RegWaitlist).
			Update("status", model.RegConfirmed)
		if result.Error != nil || result.RowsAffected == 0 {
			continue
		}
		return cand.TeamID
	}
	return ""
}

// isUniqueViolation 判断是不是唯一索引冲突（队名 / 邀请码 / 单人归属）。
func isUniqueViolation(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, gorm.ErrDuplicatedKey) {
		return true
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "duplicate key")
}

// ensureSoloTeam 是单人报名者的「家」（波 P24）——一人一队：
// 队名取玩家昵称（撞名加序号）、tag 固定 SOLO、CaptainID 是本人、
// 不建 team_members 行（team_members 对 user_id 有全局唯一索引，单人队
// 不占那个位——isTeamCaptain 看的是 CaptainID 列）。跨赛事复用同一支；
// idx_teams_solo_owner 部分唯一索引兜底，撞了唯一索引就加序号重试。
func (s *Service) ensureSoloTeam(user *model.User) (*model.Team, error) {
	var team model.Team
	err := s.DB.First(&team, "solo_owner_id = ?", user.ID).Error
	if err == nil {
		return &team, nil
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	base := firstNonBlank(user.Nickname, user.Username)
	if base == "" {
		base = "单人玩家"
	}
	if runes := []rune(base); len(runes) > 40 {
		base = string(runes[:40])
	}
	// 队 tag 全局唯一（idx_teams_tag_unique 上 upper(tag)）：单人队的 tag 从
	// 本人 ID 派生——「S」+ 4 位十六进制，重试时滑窗取段，天然错开。
	hexID := strings.ToUpper(strings.ReplaceAll(user.ID, "-", ""))
	for len(hexID) < 5 {
		hexID += "0"
	}
	for attempt := 0; attempt < 60; attempt++ {
		name := base
		if attempt > 0 {
			name = fmt.Sprintf("%s·%02d", base, attempt+1)
		}
		start := attempt % (len(hexID) - 4)
		inviteCode, codeErr := s.generateInviteCode(s.DB)
		if codeErr != nil {
			return nil, codeErr
		}
		team = model.Team{
			ID:           uuid.NewString(),
			Name:         name,
			Tag:          "S" + hexID[start:start+4],
			CaptainID:    user.ID,
			InviteCode:   inviteCode,
			SoloOwnerID:  user.ID,
			Status:       "active",
			VerifyStatus: model.VerifyApproved,
		}
		if createErr := s.DB.Create(&team).Error; createErr == nil {
			return &team, nil
		} else if !isUniqueViolation(createErr) {
			return nil, ErrFromDB(createErr, "创建单人战队失败")
		}
		// 队名 / 邀请码 / 单人归属撞了：加序号重试。
	}
	return nil, E(500, "solo_team_error", "单人战队创建失败，请重试")
}

// promoteNextSoloRegistration 单人位释放后（波 P24：bench / 判罚 / 退赛），
// 单人候补队首（按提交顺序）自动递补为正选。excludeRegID 是本次释放的报名，
// 排除它防止自己递补自己。返回递补上的队伍 id（空 = 没有单人候补）。
func (s *Service) promoteNextSoloRegistration(tournamentID, excludeRegID string) string {
	var next model.Registration
	err := s.DB.Where("tournament_id = ? AND solo = ? AND status = ? AND id <> ?",
		tournamentID, true, model.RegWaitlist, excludeRegID).
		Order("created_at ASC").First(&next).Error
	if err != nil {
		return ""
	}
	result := s.DB.Model(&model.Registration{}).Where("id = ? AND status = ?", next.ID, model.RegWaitlist).
		Update("status", model.RegConfirmed)
	if result.Error != nil || result.RowsAffected == 0 {
		return ""
	}
	return next.TeamID
}

// normalizeContactQQ 校验并归一化联系 QQ：选填（波 L2 报名是纯阵容声明，
// 审核弹窗的 QQ 从每位队员的验证资料里取）；填了就要 5-16 位数字。
func normalizeContactQQ(raw string) (string, error) {
	qq := strings.TrimSpace(raw)
	if qq == "" {
		return "", nil
	}
	if !contactQQPattern.MatchString(qq) {
		return "", BadRequest("QQ 号需为 5-16 位数字")
	}
	return qq, nil
}

// normalizeRankScreenshotURL 校验段位截图链接：选填（每位队员审核过的截图已在阵容里），
// 填了就要是 http(s) 或站内相对路径（上传后得到的 /uploads/...）。
func normalizeRankScreenshotURL(raw, label string) (string, error) {
	url := strings.TrimSpace(raw)
	if url == "" {
		return "", nil
	}
	if len(url) > maxScreenshotURLSize {
		return "", BadRequest("%s链接最多 %d 个字符", label, maxScreenshotURLSize)
	}
	lower := strings.ToLower(url)
	if !strings.HasPrefix(lower, "http://") && !strings.HasPrefix(lower, "https://") && !strings.HasPrefix(url, "/") {
		return "", BadRequest("%s需为 http(s) 开头的图片链接", label)
	}
	return url, nil
}

// normalizeSeasonBadges 清洗赛季徽章：去空白、去重、限制条数。
func normalizeSeasonBadges(raw []string) model.StringList {
	out := make(model.StringList, 0, len(raw))
	seen := make(map[string]bool, len(raw))
	for _, item := range raw {
		badge := strings.TrimSpace(item)
		if badge == "" || seen[badge] {
			continue
		}
		seen[badge] = true
		out = append(out, badge)
		if len(out) >= maxSeasonBadges {
			break
		}
	}
	return out
}

// maxMercenariesPerRoster 是每队阵容里允许的雇佣兵上限。
//
// 为什么是 2 而不是 3：3 人小队的全部首发都换成雇佣兵，这支队伍就不再是
// 「社区赛里某个玩家社群自己的队」，变成花钱拼的野队；留 1 个本队主力做锚点，
// 雇佣兵就只能补位、不能整队替代。
const maxMercenariesPerRoster = 2

// buildRegistrationRoster 校验提交的阵容；为空（或只有占位空行）时回落到队伍成员快照。
//
// 雇佣兵校验放在这里而不是写库前另跑一遍：阵容是唯一带 mercenary 标记的入口，
// 校验和清洗在同一处返回，才不会出现「校验用的一份阵容」和「落库的另一份」。
func buildRegistrationRoster(raw []model.RosterEntry, team *model.Team, mercenaryEnabled bool) ([]model.RosterEntry, error) {
	if len(raw) > maxRosterEntries {
		return nil, BadRequest("报名阵容最多 %d 人", maxRosterEntries)
	}
	roster := make([]model.RosterEntry, 0, maxRosterEntries)
	mercenaries := 0
	for _, item := range raw {
		entry := model.RosterEntry{
			Nickname: strings.TrimSpace(item.Nickname),
			EAID:     strings.TrimSpace(item.EAID),
			// 段位走 8 档枚举：非法值直接拒绝，避免「钻石 II」这类自由文本混进枚举列。
			RankTier:          "",
			RankScreenshotURL: strings.TrimSpace(item.RankScreenshotURL),
			Mercenary:         item.Mercenary,
		}
		// 勾了雇佣兵的空行不算占位行：前端未填的空行要静默丢掉，
		// 但「只勾了雇佣兵、没填人」是明确的填错，应当报缺少昵称而不是悄悄消失。
		if entry.Nickname == "" && entry.EAID == "" && entry.RankTier == "" &&
			entry.RankScreenshotURL == "" && !entry.Mercenary {
			continue // 前端未填的占位行
		}
		// 先判「这场赛事到底收不收雇佣兵」，再判其它必填项：
		// 赛事没开放的字段，纠结昵称填没填只会把一个明确的拒绝说成表单错误。
		if entry.Mercenary {
			if !mercenaryEnabled {
				return nil, BadRequest("本赛事未启用雇佣兵")
			}
			mercenaries++
			if mercenaries > maxMercenariesPerRoster {
				return nil, BadRequest("每队阵容最多 %d 名雇佣兵", maxMercenariesPerRoster)
			}
		}
		if entry.Nickname == "" {
			return nil, BadRequest("阵容第 %d 位缺少昵称", len(roster)+1)
		}
		rank, rankErr := normalizeRankTier(string(item.RankTier))
		if rankErr != nil {
			return nil, BadRequest("阵容第 %d 位段位不合法（可选 rookie/bronze/silver/gold/platinum/diamond/master/predator）", len(roster)+1)
		}
		entry.RankTier = rank
		if len(entry.Nickname) > 64 || len(entry.EAID) > 64 ||
			len(entry.RankScreenshotURL) > maxScreenshotURLSize {
			return nil, BadRequest("阵容第 %d 位的资料过长", len(roster)+1)
		}
		roster = append(roster, entry)
	}
	if len(roster) == 0 {
		// 没选人也没填阵容（旧客户端）：队里不超过 4 人就整队上，超过了必须让队长选。
		if team != nil && len(team.Members) > maxRosterEntries {
			return nil, BadRequest("队里超过 %d 人，请选出这次上场的 %d～%d 人", maxRosterEntries, minMembersToRegister, maxRosterEntries)
		}
		return rosterFromTeamMembers(team), nil
	}
	return roster, nil
}

// rosterFromPlayers 用队长选的上场队员生成报名阵容：3～4 人，队长排最前。
// 选的人要么是本队队员，要么是本队的雇佣兵（mercenaries，赛事不允许雇佣兵时传 nil），
// 雇佣兵最多 2 名、排在队员后面，阵容里标 mercenary=true。
func rosterFromPlayers(team *model.Team, playerIDs []string, mercenaries map[string]*model.User) ([]model.RosterEntry, error) {
	seen := make(map[string]bool, len(playerIDs))
	picked := make([]model.TeamMember, 0, len(playerIDs))
	hired := make([]*model.User, 0, maxMercenariesPerRoster)
	byID := make(map[string]model.TeamMember, len(team.Members))
	for _, member := range team.Members {
		byID[member.UserID] = member
	}
	for _, raw := range playerIDs {
		id := strings.TrimSpace(raw)
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		if member, ok := byID[id]; ok {
			picked = append(picked, member)
			continue
		}
		if user := mercenaries[id]; user != nil {
			hired = append(hired, user)
			continue
		}
		return nil, BadRequest("上场队员里有人不在这支战队，也不是本队的雇佣兵")
	}
	total := len(picked) + len(hired)
	if total < minMembersToRegister || total > maxRosterEntries {
		return nil, BadRequest("请选 %d～%d 名队员上场（当前选了 %d 人）", minMembersToRegister, maxRosterEntries, total)
	}
	if len(hired) > maxMercenariesPerRoster {
		return nil, BadRequest("每队阵容最多 %d 名雇佣兵", maxMercenariesPerRoster)
	}
	sort.SliceStable(picked, func(i, j int) bool {
		return memberRosterOrder(picked[i].Role) < memberRosterOrder(picked[j].Role)
	})
	roster := make([]model.RosterEntry, 0, total)
	for i := range picked {
		roster = append(roster, rosterEntryOf(&picked[i]))
	}
	for _, user := range hired {
		entry := rosterEntryOfUser(user.ID, user)
		entry.Mercenary = true
		roster = append(roster, entry)
	}
	return roster, nil
}

// registrablePlayers 是一支队报名时最多能凑出几个人：队员全算，雇佣兵最多算 2 人。
func registrablePlayers(members, mercenaries int) int {
	return members + min(mercenaries, maxMercenariesPerRoster)
}

// rosterHasMercenary 报告阵容里有没有雇佣兵。
func rosterHasMercenary(roster []model.RosterEntry) bool {
	for _, entry := range roster {
		if entry.Mercenary {
			return true
		}
	}
	return false
}

// rosterFromTeamMembers 用队伍成员快照（昵称 / EA ID / 段位截图）填充报名阵容。
// 只在没选人的旧客户端上用，调用方已保证队里不超过 4 人；顺序是队长在前。
func rosterFromTeamMembers(team *model.Team) []model.RosterEntry {
	roster := make([]model.RosterEntry, 0, maxRosterEntries)
	if team == nil {
		return roster
	}
	members := make([]model.TeamMember, len(team.Members))
	copy(members, team.Members)
	sort.SliceStable(members, func(i, j int) bool {
		return memberRosterOrder(members[i].Role) < memberRosterOrder(members[j].Role)
	})
	for i := range members {
		entry := rosterEntryOf(&members[i])
		if entry.Nickname == "" && entry.EAID == "" {
			continue
		}
		roster = append(roster, entry)
		if len(roster) >= maxRosterEntries {
			break
		}
	}
	return roster
}

// rosterEntryOf 把一名队员折成报名阵容的一行（带上账号 ID）。
func rosterEntryOf(member *model.TeamMember) model.RosterEntry {
	return rosterEntryOfUser(member.UserID, member.User)
}

// rosterEntryOfUser 用账号资料生成报名阵容的一行；队员和雇佣兵共用。
func rosterEntryOfUser(userID string, account *model.User) model.RosterEntry {
	entry := model.RosterEntry{UserID: userID}
	if account != nil {
		// 昵称用个人资料里审核过的「昵称」，没填才退回用户名。
		entry.Nickname = firstNonBlank(account.Nickname, account.Username)
		entry.EAID = account.EAID
		entry.RankTier = account.RankTier
		entry.RankScreenshotURL = account.RankScreenshotURL
	}
	return entry
}

// registrationPlayerIDs 返回报名时选的上场队员账号。
// 2026-12-15 之前的报名阵容没存账号 ID（那时一队最多 4 人、阵容就是整队），返回 nil，
// 调用方回落到整队成员。
func registrationPlayerIDs(reg *model.Registration) []string {
	if reg == nil {
		return nil
	}
	ids := make([]string, 0, len(reg.Roster))
	for _, entry := range reg.Roster {
		if id := strings.TrimSpace(entry.UserID); id != "" {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	return ids
}

// memberRosterOrder 决定阵容快照顺序：队长最前，其余队员在后。
func memberRosterOrder(role model.MemberRole) int {
	if role == model.MemberCaptain {
		return 0
	}
	return 1
}

// registrationView 组装报名视图。includePrivate 为 false 时隐去 QQ、段位截图、
// 赛季徽章与阵容等报名资料——公开名单与 SSE 广播都走这条路径。
func (s *Service) registrationView(reg *model.Registration, includePrivate bool) *RegistrationView {
	rv := &RegistrationView{
		ID:           reg.ID,
		Status:       string(reg.Status),
		Slot:         reg.Slot,
		Solo:         reg.Solo,
		WaitlistPos:  reg.WaitlistPos,
		CreatedAt:    reg.CreatedAt,
		Team:         briefFromTeam(reg.Team),
		SeasonBadges: []string{},
		Roster:       []model.RosterEntry{},
	}
	if reg.Team != nil {
		rv.TeamSize = len(reg.Team.Members)
	}
	if !includePrivate {
		return rv
	}
	rv.ContactQQ = reg.ContactQQ
	rv.LastRankScreenshotURL = reg.LastRankScreenshotURL
	if len(reg.SeasonBadges) > 0 {
		rv.SeasonBadges = append(rv.SeasonBadges, reg.SeasonBadges...)
	}
	if len(reg.Roster) > 0 {
		rv.Roster = append(rv.Roster, reg.Roster...)
	}
	rv.ReviewStatus = reg.ReviewStatus
	rv.MetalAutoApproved = reg.MetalAutoApproved
	rv.GreenAutoApproved = reg.GreenAutoApproved
	rv.ManualReviewRequired = reg.ManualReviewRequired
	rv.ReviewNote = reg.ReviewNote
	rv.ReviewedBy = reg.ReviewedBy
	rv.ReviewedAt = reg.ReviewedAt
	return rv
}

// WithdrawFromTournament 队长退赛，触发候补自动递补。
func (s *Service) WithdrawFromTournament(user *model.User, tournamentID string) error {
	t, err := s.loadTournament(tournamentID)
	if err != nil {
		return err
	}
	tournamentID = t.ID
	if t.Status == model.TStatusOngoing || t.Status == model.TStatusFinished {
		return Conflict("赛事已开始，无法退赛")
	}
	reg, err := s.registrationForUser(tournamentID, user.ID)
	if err != nil {
		return err
	}
	if reg == nil {
		return NotFound("你所在的战队没有报名本赛事")
	}
	if !isTeamCaptain(reg.Team, user.ID) {
		return Forbidden("仅队长可操作退赛")
	}
	if reg.Status == model.RegDisqualified || reg.Status == model.RegWithdrawn {
		return Conflict("报名已失效，无法退赛")
	}

	promoted, allocErr := s.Alloc.Remove(s.ctx(), t.ID, reg.TeamID)
	if allocErr != nil && !errors.Is(allocErr, lobby.ErrNotRegistered) {
		return E(500, "allocator_error", "名额系统繁忙，请稍后重试")
	}
	q := s.DB.Where("status = ? AND updated_at = ?", reg.Status, reg.UpdatedAt)
	var deleted *gorm.DB
	if (t.MetalExemptionEnabled || t.GreenExemptionEnabled) && needsManualReview(reg) {
		// 避免通过退赛再报名绕过人工复核。
		deleted = q.Model(&model.Registration{}).Where("id = ?", reg.ID).Updates(map[string]any{
			"status": model.RegWithdrawn, "manual_review_required": true, "review_note": "", "waitlist_pos": 0,
		})
	} else {
		deleted = q.Delete(reg)
	}
	if deleted.Error != nil || deleted.RowsAffected == 0 {
		s.rebuildAllocator(s.ctx(), t.ID)
		if deleted.Error != nil {
			return deleted.Error
		}
		return Conflict("报名已变更，请刷新后重试")
	}
	// 退赛了，这场的雇佣兵租借也跟着没了（和后台删报名一样，见 admin_bulk.go），
	// 雇佣兵和战队之间的关系也就能解除了（见 mercenaryLocks）。
	if err := s.DB.Where("tournament_id = ? AND team_id = ?", t.ID, reg.TeamID).
		Delete(&model.MercenaryLoan{}).Error; err != nil {
		return err
	}
	// 退赛释放（波 P24/P25）：单人位不走分配器（Remove 返回 NotRegistered 被吞）；
	// mixed 形态的队位同样不走分配器（人和队共用总人数池），释放后由
	// 候补队列统一递补（按提交顺序，塞得下谁算谁）。
	if (reg.Solo || entryModeOf(t) == EntryMixed) &&
		(reg.Status == model.RegConfirmed || reg.Status == model.RegWaitlist) {
		if promotedID := s.promoteNextRegistration(t, reg.ID); promotedID != "" {
			promoted = promotedID
		}
	}
	if promoted != "" {
		s.markPromoted(t.ID, promoted, time.Now().UTC())
	}
	s.syncWaitlistPositions(t.ID)
	s.InvalidateTournaments(t.ID)
	s.publish(t.ID, "registration", map[string]any{"tournamentId": t.ID, "withdrawnTeamId": reg.TeamID})
	if view, _, err := s.TournamentDetail(t.ID, user.ID); err == nil {
		s.publishTournamentEvent(t.ID, "tournament", view)
	}
	return nil
}

// RoomCode 返回自定义房间密码；仅已确认（CONFIRMED）的队伍成员可见，开赛前 5 分钟解锁。
func (s *Service) RoomCode(user *model.User, tournamentID string) (string, error) {
	t, err := s.loadTournament(tournamentID)
	if err != nil {
		return "", err
	}
	tournamentID = t.ID
	// 管理员（裁判）可直接查看房间码，便于下发与排障。
	if user.Role == model.RoleAdmin {
		if strings.TrimSpace(t.RoomCode) == "" {
			return "", NotFound("房主尚未填写房间码")
		}
		return t.RoomCode, nil
	}
	reg, err := s.registrationForUser(tournamentID, user.ID)
	if err != nil {
		return "", err
	}
	// 已确认 + 已解锁，两条同时满足才给码（2026-12-15 起不再要求签到）。
	if err := AuthorizeRoomCode(reg, user, s.roomCodeUnlocked(t)); err != nil {
		return "", err
	}
	if strings.TrimSpace(t.RoomCode) == "" {
		return "", NotFound("房主尚未填写房间码")
	}
	return t.RoomCode, nil
}

// Registrations 返回赛事报名列表（公开信息）：QQ、段位截图、徽章与阵容一律留空。
func (s *Service) Registrations(tournamentID string) ([]*RegistrationView, error) {
	return s.registrations(tournamentID, false)
}

// registrations 组装报名列表。includePrivate 为 true 时附带 QQ / 段位截图 / 徽章 / 阵容，
// 只给后台报名名单（/api/admin/registrations）用。
func (s *Service) registrations(tournamentID string, includePrivate bool) ([]*RegistrationView, error) {
	t, err := s.loadTournament(tournamentID)
	if err != nil {
		return nil, err
	}
	tournamentID = t.ID
	var regs []model.Registration
	if err := s.DB.Preload("Team").Preload("Team.Members").
		Where("tournament_id = ?", tournamentID).
		Order("CASE status WHEN 'confirmed' THEN 0 WHEN 'waitlist' THEN 1 ELSE 2 END, waitlist_pos ASC, created_at ASC").
		Find(&regs).Error; err != nil {
		return nil, err
	}
	views := make([]*RegistrationView, 0, len(regs))
	standings, err := s.ComputeStandings(t.ID)
	if err != nil {
		return nil, err
	}
	scoreByTeam := map[string]int{}
	rankByTeam := map[string]int{}
	if standings != nil {
		for _, row := range standings.Rows {
			scoreByTeam[row.TeamID] = row.TotalPoints
			rankByTeam[row.TeamID] = row.Rank
		}
	}
	for i := range regs {
		view := s.registrationView(&regs[i], includePrivate)
		view.TotalPoints = scoreByTeam[regs[i].TeamID]
		view.Rank = rankByTeam[regs[i].TeamID]
		views = append(views, view)
	}
	// 已确认队伍按积分榜名次排序，候补按位次排序，便于裁判一眼看清阵容。
	sort.SliceStable(views, func(i, j int) bool {
		a, b := views[i], views[j]
		pa, pb := regPriority(a.Status), regPriority(b.Status)
		if pa != pb {
			return pa < pb
		}
		if a.Status == string(model.RegConfirmed) && b.Status == string(model.RegConfirmed) {
			ra, rb := a.Rank, b.Rank
			if ra == 0 {
				ra = 999
			}
			if rb == 0 {
				rb = 999
			}
			if ra != rb {
				return ra < rb
			}
		}
		if a.Status == string(model.RegWaitlist) && b.Status == string(model.RegWaitlist) &&
			a.WaitlistPos != b.WaitlistPos {
			return a.WaitlistPos < b.WaitlistPos
		}
		return a.CreatedAt.Before(b.CreatedAt)
	})
	return views, nil
}

func regPriority(status string) int {
	switch status {
	case string(model.RegConfirmed):
		return 0
	case string(model.RegWaitlist):
		return 1
	default:
		return 2
	}
}

func (s *Service) markPromoted(tournamentID, teamID string, now time.Time) {
	var reg model.Registration
	if err := s.DB.Where("tournament_id = ? AND team_id = ?", tournamentID, teamID).First(&reg).Error; err != nil {
		return
	}
	if reg.Status != model.RegWaitlist {
		return
	}
	// 递补与取消资格可能并发，只更新仍在候补中的队伍。
	promoted := s.DB.Model(&reg).Where("status = ?", model.RegWaitlist).Updates(map[string]any{
		"status":       model.RegConfirmed,
		"waitlist_pos": 0,
		"promoted_at":  now,
	})
	if promoted.Error != nil || promoted.RowsAffected == 0 {
		return
	}
	reg.Status = model.RegConfirmed
	reg.WaitlistPos = 0
	reg.PromotedAt = &now
	// 候补转正改变报名状态与人数，列表/详情缓存需失效。
	s.InvalidateTournaments(tournamentID)
	if t, err := s.loadTournament(tournamentID); err != nil || (usesTeamRoster(t) && t.RosterPublishedAt == nil) {
		return
	}
	rv := s.registrationView(&reg, false)
	rv.Status = string(model.RegConfirmed)
	s.publish(tournamentID, "registration", rv)

	// 候补转正通知：递补成功后告诉队长。
	s.notify(s.teamCaptainID(teamID), NotifyPromoted, "候补转正",
		"有正选队伍退赛，你的队伍已自动递补进入正选，开赛前 5 分钟可在赛事页查看房间码。",
		"/tournaments/"+tournamentID)
}

func (s *Service) syncWaitlistPositions(tournamentID string) {
	// 波 P43：两条路径都从逐行 UPDATE 改成单条 CASE WHEN 批量 UPDATE
	// （报名变动是热路径，候补名单多时原来是 N 次往返）。
	// 队伍候补：按分配器的实时队列顺序镜像。
	if snap, err := s.Alloc.Snapshot(s.ctx(), tournamentID); err == nil && len(snap.Waitlist) > 0 {
		caseExpr := "CASE team_id"
		caseArgs := make([]interface{}, 0, len(snap.Waitlist)*2)
		for i, teamID := range snap.Waitlist {
			// 显式 cast：不带 cast 时 PG 把 THEN 参数推成 text，
			// CASE 结果类型 text 撞 waitlist_pos 的 bigint（42804）。
			caseExpr += " WHEN ?::uuid THEN ?::bigint"
			caseArgs = append(caseArgs, teamID, i+1)
		}
		caseExpr += " END"
		s.DB.Model(&model.Registration{}).
			Where("tournament_id = ? AND team_id IN ? AND status = ?", tournamentID, snap.Waitlist, model.RegWaitlist).
			Update("waitlist_pos", gorm.Expr(caseExpr, caseArgs...))
	}
	// 单人候补（波 P24）不走分配器：按提交顺序重排。
	var soloWaitlist []model.Registration
	s.DB.Where("tournament_id = ? AND solo = ? AND status = ?", tournamentID, true, model.RegWaitlist).
		Order("created_at ASC").Find(&soloWaitlist)
	if len(soloWaitlist) > 0 {
		caseExpr := "CASE id"
		caseArgs := make([]interface{}, 0, len(soloWaitlist)*2)
		ids := make([]string, 0, len(soloWaitlist))
		for i := range soloWaitlist {
			caseExpr += " WHEN ?::uuid THEN ?::bigint"
			caseArgs = append(caseArgs, soloWaitlist[i].ID, i+1)
			ids = append(ids, soloWaitlist[i].ID)
		}
		caseExpr += " END"
		s.DB.Model(&model.Registration{}).
			Where("id IN ?", ids).
			Update("waitlist_pos", gorm.Expr(caseExpr, caseArgs...))
	}
}

// tournamentRules 生成该赛事的算分规则。
func tournamentRules(t *model.Tournament) scoring.Rules {
	rules := scoring.DefaultRules()
	if len(t.CustomPoints) == 20 {
		rules.PlacePoints = append([]int{}, t.CustomPoints...)
	}
	if t.KillsCapPerMatch > 0 {
		rules.KillCap = t.KillsCapPerMatch
	}
	return rules
}

// StandingsView 是前端实时积分榜的数据结构。
type StandingsView struct {
	TournamentID        string        `json:"tournamentId"`
	Status              string        `json:"status"`
	Format              string        `json:"format"`
	RoundsPlayed        int           `json:"roundsPlayed"`
	MatchPointThreshold int           `json:"matchPointThreshold"`
	TotalMatches        int           `json:"totalMatches"`
	Frozen              bool          `json:"frozen"`
	UpdatedAt           time.Time     `json:"updatedAt"`
	Champion            *TeamBrief    `json:"champion,omitempty"`
	Rows                []scoring.Row `json:"rows"`
}

// ComputeStandings 从数据库重新计算积分榜。
func (s *Service) ComputeStandings(tournamentID string) (*StandingsView, error) {
	return s.computeStandings(tournamentID, false)
}

// ComputeStandingsFull 波 P140：赛点制定冠不冻结累计——EP 结算和重排预览
// 吃全局基础分；积分榜展示口径（冻结在冠军局）走不带 Full 的那个。
func (s *Service) ComputeStandingsFull(tournamentID string) (*StandingsView, error) {
	return s.computeStandings(tournamentID, true)
}

func (s *Service) computeStandings(tournamentID string, noFreeze bool) (*StandingsView, error) {
	t, err := s.loadTournament(tournamentID)
	if err != nil {
		return nil, err
	}
	tournamentID = t.ID

	var regs []model.Registration
	if err := s.DB.Preload("Team").
		Where("tournament_id = ? AND status = ?", tournamentID, model.RegConfirmed).
		Find(&regs).Error; err != nil {
		return nil, err
	}

	type resultRow struct {
		MatchNumber int
		MapName     string
		TeamID      string
		Placement   int
		Kills       int
	}
	var rows []resultRow
	if err := s.DB.Table("match_results").
		Select("matches.match_number AS match_number, matches.map_name AS map_name, match_results.team_id AS team_id, match_results.placement AS placement, match_results.kills AS kills").
		Joins("JOIN matches ON matches.id = match_results.match_id").
		Where("match_results.tournament_id = ?", tournamentID).
		Order("matches.match_number ASC").
		Scan(&rows).Error; err != nil {
		return nil, err
	}

	histories := make([]scoring.TeamHistory, 0, len(regs))
	indexByTeam := map[string]int{}
	for i := range regs {
		team := regs[i].Team
		if team == nil {
			continue
		}
		indexByTeam[team.ID] = len(histories)
		histories = append(histories, scoring.TeamHistory{
			TeamID:  team.ID,
			Name:    team.Name,
			Tag:     team.Tag,
			LogoURL: team.LogoURL,
		})
	}
	teamByID := map[string]*model.Team{}
	for i := range regs {
		if regs[i].Team != nil {
			teamByID[regs[i].TeamID] = regs[i].Team
		}
	}
	for _, row := range rows {
		idx, ok := indexByTeam[row.TeamID]
		if !ok {
			continue
		}
		histories[idx].Matches = append(histories[idx].Matches, scoring.TeamMatch{
			MatchNumber: row.MatchNumber,
			Placement:   row.Placement,
			Kills:       row.Kills,
			MapName:     mapDisplayName(row.MapName),
		})
	}

	maxMatches := t.TotalMatches
	if t.Format == model.FormatMatchPoint {
		maxMatches = 0
	}
	computed := scoring.Compute(histories, scoring.Options{
		Rules:               tournamentRules(t),
		Format:              scoring.Format(t.Format),
		MatchPointThreshold: t.MatchPointThreshold,
		MaxMatches:          maxMatches,
		NoFreeze:            noFreeze,
	})

	championID := t.ChampionTeamID
	if championID == "" {
		championID = computed.ChampionID
	}
	view := &StandingsView{
		TournamentID:        t.ID,
		Status:              string(t.Status),
		Format:              string(t.Format),
		RoundsPlayed:        computed.RoundsPlayed,
		MatchPointThreshold: t.MatchPointThreshold,
		TotalMatches:        t.TotalMatches,
		Frozen:              championID != "",
		UpdatedAt:           computed.UpdatedAt,
		Rows:                computed.Rows,
	}
	for i := range view.Rows {
		view.Rows[i].Champion = championID != "" && view.Rows[i].TeamID == championID
	}
	if championID != "" {
		for i := range view.Rows {
			if view.Rows[i].TeamID == championID {
				// 冠军强制置顶
				champ := view.Rows[i]
				view.Rows = append([]scoring.Row{champ}, append(view.Rows[:i], view.Rows[i+1:]...)...)
				break
			}
		}
		for i := range view.Rows {
			view.Rows[i].Rank = i + 1
		}
		if team := teamByID[championID]; team != nil {
			view.Champion = briefFromTeam(team)
		} else {
			var team model.Team
			if err := s.DB.First(&team, "id = ?", championID).Error; err == nil {
				view.Champion = briefFromTeam(&team)
			}
		}
	}
	return view, nil
}

// TournamentStandings 是单赛事积分榜的只读入口（缓存 2s）。
// ComputeStandings 保持无缓存：它也被录分、报名等写路径复用，必须是新鲜数据。
func (s *Service) TournamentStandings(tournamentID string) (*StandingsView, error) {
	if !s.cacheOn() {
		return s.ComputeStandings(tournamentID)
	}
	key := cacheNSStand + ":" + tournamentID
	var cached StandingsView
	if s.Cache.GetJSON(s.ctx(), key, &cached) {
		return &cached, nil
	}
	view, err := s.ComputeStandings(tournamentID)
	if err != nil {
		return nil, err
	}
	if view != nil {
		_ = s.Cache.SetJSON(s.ctx(), key, view, tournamentStandingsTTL)
	}
	return view, nil
}

// ---------------------------------------------------------------------------
// 赛事运营闭环三件套：复制赛事 / 成绩 CSV 导出导入 / 单队判负置零
//
// 为什么集中追加在本文件末尾：这三件事都围绕「赛事 + 单局 + 成绩」这一个聚合根，
// 复用 loadTournament / tournamentRules / ComputeStandings / SubmitResults。
// 计分必须只有一份实现（scoring.Compute 经 SubmitResults），运营侧的导入与置零
// 只是它的两张不同的输入脸 —— 任何一处单独重写，都会和录分页的数字慢慢漂移。
// ---------------------------------------------------------------------------

const (
	// 复制赛事的标题口径与 CreateTournament 完全一致（4-60 字）。
	cloneTitleMinRunes = 4
	cloneTitleMaxRunes = 60
	// cloneTitleSuffix 是缺省标题后缀（「原名 · 副本」），前后各留一个空格。
	cloneTitleSuffix = " · 副本"
	// cloneDefaultOffset 是缺省开赛时间：源赛事时间 +7 天，正好隔一周复跑一场。
	cloneDefaultOffset = 7 * 24 * time.Hour

	// importResultsMaxKills 是 CSV 导入的击杀硬顶。
	//
	// 比 SubmitResults 的 99 更紧：导入是批量写，一行填错就污染整局，
	// 而 30 已经远超 ALGS 单局任何一支队伍的实际击杀量级。
	importResultsMaxKills = 30
	// importResultsMaxPlacement 是名次硬顶：单局最多 20 队，与 scoring 的 20 档分表对齐。
	importResultsMaxPlacement = 20
	// resultsCSVFilenameFormat 是导出文件名：<slug>-match-<n>-results.csv。
	resultsCSVFilenameFormat = "%s-match-%d-results.csv"

	// notifyTypeResultZeroed 是「单局判负置零」的通知类型。
	//
	// 不塞进 notification.go 的常量表：那份清单归别处维护（同 registration_admin.go 的做法）。
	// 取值沿用 match_* 前缀，前端通知铃铛对未知类型原样回显，不会被错标成别的类型。
	notifyTypeResultZeroed = "match_result_zeroed"
)

// CloneTournamentInput 是 POST /api/admin/tournaments/:id/clone 的入参。
// 两个字段都可缺省：标题回落「原名 · 副本」，开赛时间回落源赛事 +7 天。
type CloneTournamentInput struct {
	Title    string     `json:"title"`
	StartsAt *time.Time `json:"startsAt"`
}

// CloneTournament 把一场现有赛事复制成一场全新的 draft。
//
// 复制范围只包含「配置」：来源 / 模式 / 人数 / 赛制 / 参赛门槛 / 队数 / 局数 / 赛点门槛 /
// 击杀上限 / 自定义分表 / 跳点地图与模式 / 简介 / 封面。
// 报名、比赛、成绩与选点一律不复制 —— 副本的意义是「同一套规则再来一场」，
// 把上一场的成绩带过去会让积分榜一开局就有分，等于历史数据串场。
func (s *Service) CloneTournament(actor *model.User, tournamentID string, in CloneTournamentInput) (*TournamentView, error) {
	if err := s.RequireAdminAccess(actor); err != nil {
		return nil, err
	}
	src, err := s.loadTournament(tournamentID)
	if err != nil {
		return nil, err
	}
	title, err := cloneTournamentTitle(src.Title, in.Title)
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	startsAt := defaultCloneStartsAt(src.StartsAt, now)
	if in.StartsAt != nil {
		picked := in.StartsAt.UTC()
		if picked.IsZero() {
			return nil, BadRequest("请选择开赛时间")
		}
		// 与 CreateTournament 同一口径：开赛时间至少在 3 小时 10 分钟之后，
		// 否则报名（开赛前 3 小时截止）一建出来就已经截止了。
		if picked.Before(now.Add(minStartLead)) {
			return nil, BadRequest(minStartLeadMessage)
		}
		startsAt = picked
	}

	clone := newTournamentClone(src, title, startsAt, actor.ID, s.uniqueSlug(title))
	if err := validateRewardMode(clone.Mode, clone.RewardType); err != nil {
		return nil, BadRequest("原赛事的 EP 奖励与模式不匹配，无法直接复制。请新建赛事并选择其他奖励")
	}
	if err := s.DB.Create(clone).Error; err != nil {
		return nil, ErrFromDB(err, "复制赛事失败")
	}
	// 新赛事会出现在列表的 draft 里（后台列表），列表缓存必须失效。
	s.InvalidateTournaments(clone.ID)
	view, _, err := s.TournamentDetail(clone.ID, actor.ID)
	if err != nil {
		return nil, err
	}
	return view, nil
}

// cloneTournamentTitle 决定副本标题：显式传了就用传的，否则「原名 · 副本」。
//
// 单独抽成纯函数是为了不启数据库就能测：标题规则是「复制」这个动作唯一的用户输入校验。
func cloneTournamentTitle(sourceTitle, raw string) (string, error) {
	title := strings.TrimSpace(raw)
	if title == "" {
		base := strings.TrimSpace(sourceTitle)
		if base == "" {
			base = "赛事"
		}
		// 源标题上限是 120 字，直接拼后缀会顶破 60 字上限；
		// 多出来的部分按字符裁掉，「复制」这个动作本身不能因为标题超长而失败。
		baseRunes := []rune(base)
		if limit := cloneTitleMaxRunes - len([]rune(cloneTitleSuffix)); len(baseRunes) > limit {
			baseRunes = baseRunes[:limit]
		}
		title = strings.TrimSpace(string(baseRunes)) + cloneTitleSuffix
	}
	if n := len([]rune(title)); n < cloneTitleMinRunes || n > cloneTitleMaxRunes {
		return "", BadRequest("赛事标题需为 %d-%d 个字符", cloneTitleMinRunes, cloneTitleMaxRunes)
	}
	return title, nil
}

// defaultCloneStartsAt 计算缺省开赛时间：源赛事 +7 天。
//
// 源赛事可能是上赛季的老场次：+7 天后仍在过去，克隆出来的 draft 一旦切到 registering
// 就会被「赛事已开始，无法报名」直接挡住。这种情况回落到「现在 +7 天」，保证副本可用。
func defaultCloneStartsAt(sourceStartsAt, now time.Time) time.Time {
	candidate := sourceStartsAt.UTC().Add(cloneDefaultOffset)
	if candidate.Before(now.Add(minStartLead)) {
		return now.Add(cloneDefaultOffset)
	}
	return candidate
}

// newTournamentClone 按源赛事组装副本实体（不落库，便于单测断言字段拷贝）。
//
// slug 由调用方传入：它需要查库去重（uniqueSlug），是这个纯函数唯一的外部依赖。
func newTournamentClone(src *model.Tournament, title string, startsAt time.Time, actorID, slug string) *model.Tournament {
	format := src.Format
	if format != model.FormatPoints && format != model.FormatMatchPoint {
		format = model.FormatPoints
	}
	mode := modeOrDefault(src.Mode)
	maxTeams := src.MaxTeams
	if maxTeams < 2 {
		// 老数据 / 测试夹具可能是 0：照抄会让副本一个队都装不下。
		maxTeams = mode.DefaultMaxTeams()
	}
	// 波 P24：参赛名额设置随副本走——公开名额不能大于副本总名额，
	// 单人名额小于 1 按缺省 60。波 P25：形态三件套也复制。
	publicSlots := src.PublicTeamSlots
	if publicSlots > maxTeams {
		publicSlots = maxTeams
	}
	soloCap := src.SoloCap
	if soloCap < 1 {
		soloCap = 60
	}
	entryMode := entryModeOf(src)
	totalSlots := src.TotalSlots
	if entryMode == EntryMixed && totalSlots <= 0 {
		totalSlots = maxTeams*3 + soloCap
	}
	totalMatches := src.TotalMatches
	if totalMatches <= 0 {
		totalMatches = 6
	}
	threshold := src.MatchPointThreshold
	if format == model.FormatMatchPoint && threshold <= 0 {
		threshold = 50
	}
	// 自定义分表必须是恰好 20 档才生效（scoring.Normalize 会补零），
	// 深拷贝一份，避免副本与源赛事共享同一段底层数组，改一边动到另一边。
	custom := model.IntList(nil)
	if len(src.CustomPoints) == 20 {
		custom = model.IntList(append([]int{}, src.CustomPoints...))
	}
	// 复制报名及抽签相对开赛的提前量，避免新赛事沿用过去的绝对时间。
	var deadline *time.Time
	if src.RegistrationDeadline != nil && !src.StartsAt.IsZero() {
		d := startsAt.Add(src.RegistrationDeadline.Sub(src.StartsAt))
		deadline = &d
	}
	return &model.Tournament{
		ID:    uuid.NewString(),
		Slug:  slug,
		Title: title,
		// 简介与封面属于内容字段：复制过来省得运营重填，改了也不影响历史赛事。
		Description:     src.Description,
		CoverURL:        src.CoverURL,
		StartsAt:        startsAt,
		CheckinOpensAt:  registrationCloseTime(startsAt), // 旧列名：现在存报名截止时间
		CheckinClosesAt: startsAt.Add(-roomCodeLead),     // 旧列名：现在存房间码解锁时间
		MaxTeams:        maxTeams,
		// 波 P24/P25：参赛名额 + 形态三件套随副本复制。
		PublicTeamSlots: publicSlots,
		SoloEnabled:     entryMode == EntrySolo || entryMode == EntryMixed,
		SoloCap:         soloCap,
		EntryMode:       entryMode,
		TotalSlots:      totalSlots,
		// 波 P26：名额公开时机随副本复制（缺省 24 兜底）。
		RevealLeadHours:      map[bool]int{true: src.RevealLeadHours, false: 24}[src.RevealLeadHours > 0],
		RegistrationMode:     src.RegistrationMode,
		RegistrationDeadline: deadline,
		Kind:                 kindOrDefault(src.Kind),
		Mode:                 mode,
		TeamSize:             teamSizeOrDefault(src.TeamSize),
		// 雇佣兵开关属于赛事规则（跟赛制一类），不是「已发生的事实」，
		// 因此要随副本一起复制；否则复刻一场雇佣兵赛会变回默认关闭。
		MercenaryEnabled: src.MercenaryEnabled,
		Format:           format,
		// ScoringMode 仅作为历史列原样复制：它不再影响结算，
		// 副本没必要把它重置成 algs，也不该丢掉源赛事的历史值。
		ScoringMode:         src.ScoringMode,
		MinAverageElo:       src.MinAverageElo,
		EloEnabled:          src.EloEnabled,
		EloWeight:           eloWeightOrDefault(src.EloWeight),
		MatchPointThreshold: threshold,
		KillsCapPerMatch:    src.KillsCapPerMatch,
		TotalMatches:        totalMatches,
		CustomPoints:        custom,
		// 奖励跟赛制一样属于赛事设置，随副本复制；副本开赛前还能改。
		RewardType: rewardTypeOrDefault(src.RewardType),
		Rewards:    append(model.RewardList{}, src.Rewards...),
		// 房间码 / 跳点顺序 / 报名 / 比赛 / 选点全部不复制：
		// 它们描述的是「这一场已经发生过什么」，带过去只会让副本看起来已经开赛。
		LandingMode:    src.LandingMode,
		LandingMaps:    src.LandingMaps,
		Map:            src.Map,
		LandingOrder:   src.LandingOrder,
		LandingLead:    src.LandingLead,
		LandingSeconds: src.LandingSeconds,
		Status:         model.TStatusDraft,
		CreatedBy:      actorID,
	}
}

// resultsCSVRow 是成绩 CSV 的一行（导出与导入共用）。
type resultsCSVRow struct {
	TeamID    string
	TeamName  string
	Placement int
	Kills     int
	// Template 为 true 表示这是「录入模板」行：placement / kills 留空等裁判填。
	Template bool
}

// loadTournamentMatch 按赛事（uuid / slug）+ 单局 ID 加载，并校验该局属于这场赛事。
//
// 归属校验不能省：matchId 是全局 UUID，只要路径里的赛事与单局上的赛事不一致，
// 「用 A 赛事的权限操作 B 赛事的成绩」就成立了 —— 这是最典型的越权写入口。
func (s *Service) loadTournamentMatch(tournamentRef, matchID string) (*model.Tournament, *model.Match, error) {
	t, err := s.loadTournament(tournamentRef)
	if err != nil {
		return nil, nil, err
	}
	var match model.Match
	if err := s.DB.First(&match, "id = ?", strings.TrimSpace(matchID)).Error; err != nil {
		return nil, nil, NotFound("单局不存在")
	}
	if match.TournamentID != t.ID {
		return nil, nil, NotFound("该单局不属于本赛事")
	}
	return t, &match, nil
}

// resultsCSVFilename 生成导出文件名：<slug>-match-<n>-results.csv。
// 只用 slug 与局号拼装，不含用户输入，因此可以直接放进 Content-Disposition。
func resultsCSVFilename(slug string, matchNumber int) string {
	if strings.TrimSpace(slug) == "" {
		slug = "tournament"
	}
	return fmt.Sprintf(resultsCSVFilenameFormat, slug, matchNumber)
}

// ExportMatchResultsCSV 导出某局的成绩 CSV（裁判在 Excel 里改完再导回来）。
//
// 该局已有成绩 → 导出真实成绩（按名次升序）；
// 该局还没成绩 → 导出「该赛事已确认队伍 + 空 placement/kills」的录入模板，
// 裁判只需要填两列，teamId 由系统填好，避免手工拼 UUID 拼错。
func (s *Service) ExportMatchResultsCSV(actor *model.User, tournamentRef, matchID string) (string, string, error) {
	if err := s.RequireAdminAccess(actor); err != nil {
		return "", "", err
	}
	t, match, err := s.loadTournamentMatch(tournamentRef, matchID)
	if err != nil {
		return "", "", err
	}
	rows, err := s.matchResultsCSVRows(t, match)
	if err != nil {
		return "", "", err
	}
	csvText, err := encodeMatchResultsCSV(rows)
	if err != nil {
		return "", "", E(500, "csv_encode", "导出成绩 CSV 失败")
	}
	return csvText, resultsCSVFilename(t.Slug, match.MatchNumber), nil
}

// matchResultsCSVRows 读出该局的导出行：优先真实成绩，没有成绩才回落录入模板。
func (s *Service) matchResultsCSVRows(t *model.Tournament, match *model.Match) ([]resultsCSVRow, error) {
	var results []model.MatchResult
	if err := s.DB.Where("match_id = ?", match.ID).Order("placement ASC").Find(&results).Error; err != nil {
		return nil, err
	}
	if len(results) > 0 {
		ids := make([]string, 0, len(results))
		for i := range results {
			ids = append(ids, results[i].TeamID)
		}
		teams, err := s.teamsByIDs(ids)
		if err != nil {
			return nil, err
		}
		rows := make([]resultsCSVRow, 0, len(results))
		for i := range results {
			row := resultsCSVRow{
				TeamID:    results[i].TeamID,
				Placement: results[i].Placement,
				Kills:     results[i].Kills,
			}
			if team := teams[results[i].TeamID]; team != nil {
				row.TeamName = team.Name
			}
			rows = append(rows, row)
		}
		sortResultsCSVRows(rows)
		return rows, nil
	}

	// 只导出 confirmed：候补还没进房间，导出来会让裁判以为他们要打。
	var regs []model.Registration
	if err := s.DB.Preload("Team").
		Where("tournament_id = ? AND status = ?", t.ID, model.RegConfirmed).
		Find(&regs).Error; err != nil {
		return nil, err
	}
	rows := make([]resultsCSVRow, 0, len(regs))
	for i := range regs {
		row := resultsCSVRow{TeamID: regs[i].TeamID, Template: true}
		if regs[i].Team != nil {
			row.TeamName = regs[i].Team.Name
		}
		rows = append(rows, row)
	}
	sortResultsCSVRows(rows)
	return rows, nil
}

// sortResultsCSVRows 按名次升序排列；没有名次的模板行统一排到最后。
//
// 稳定排序 + 队名兜底：名次相同的行（模板行都是 0）顺序固定，
// 同一份数据导出两次字节级一致，裁判 diff 时才不会满屏红绿。
func sortResultsCSVRows(rows []resultsCSVRow) {
	sort.SliceStable(rows, func(i, j int) bool {
		a, b := rows[i], rows[j]
		pa, pb := a.Placement, b.Placement
		if pa <= 0 {
			pa = importResultsMaxPlacement + 1
		}
		if pb <= 0 {
			pb = importResultsMaxPlacement + 1
		}
		if pa != pb {
			return pa < pb
		}
		if a.TeamName != b.TeamName {
			return a.TeamName < b.TeamName
		}
		return a.TeamID < b.TeamID
	})
}

// encodeMatchResultsCSV 把行编码成 CSV 文本：表头固定，行尾固定 \n。
//
// 为什么显式关掉 UseCRLF：Windows 的 Excel 存 CSV 喜欢写 \r\n，
// 但导出侧统一 \n 才能让 Linux/macOS 的 diff、脚本与 git 都干净可比。
func encodeMatchResultsCSV(rows []resultsCSVRow) (string, error) {
	var buf strings.Builder
	writer := csv.NewWriter(&buf)
	writer.UseCRLF = false
	if err := writer.Write([]string{"teamId", "teamName", "placement", "kills"}); err != nil {
		return "", err
	}
	for _, row := range rows {
		record := []string{row.TeamID, row.TeamName, "", ""}
		if !row.Template {
			record[2] = strconv.Itoa(row.Placement)
			record[3] = strconv.Itoa(row.Kills)
		}
		if err := writer.Write(record); err != nil {
			return "", err
		}
	}
	writer.Flush()
	if err := writer.Error(); err != nil {
		return "", err
	}
	return buf.String(), nil
}

// importConstraints 是 CSV 导入的校验口径。
type importConstraints struct {
	// MaxPlacement 是名次上限：取赛事的 maxTeams，缺省 / 超过 20 时按 20 处理。
	MaxPlacement int
	// KillsCap 是该赛事单局击杀计分上限（0 = 不封顶，但仍受 30 的硬顶约束）。
	KillsCap int
	// Confirmed 是该赛事已确认队伍的团队 ID 集合。
	Confirmed map[string]bool
}

// normalized 把口径夹到合法区间，避免调用方传 0 / 负数时校验被绕过。
func (c importConstraints) normalized() importConstraints {
	if c.MaxPlacement <= 0 || c.MaxPlacement > importResultsMaxPlacement {
		c.MaxPlacement = importResultsMaxPlacement
	}
	if c.KillsCap < 0 {
		c.KillsCap = 0
	}
	if c.Confirmed == nil {
		c.Confirmed = map[string]bool{}
	}
	return c
}

// parseMatchResultsCSV 解析并校验成绩 CSV，产出可直接交给 SubmitResults 的录入项。
//
// 为什么先全部解析完再返回：导入的契约是「任一行非法，整批不落库」。
// 解析阶段就把全部行验一遍，任何错误都带物理行号返回，库里一行都不动。
func parseMatchResultsCSV(csvText string, raw importConstraints) ([]ResultInput, error) {
	constraints := raw.normalized()

	// 去 BOM：Excel「另存为 CSV UTF-8」会在文件头写 EF BB BF，
	// 不清掉的话第一列表头会变成 "\ufeffteamId"，永远匹配不上。
	reader := csv.NewReader(strings.NewReader(strings.TrimPrefix(csvText, "\ufeff")))
	// FieldsPerRecord = -1：列数不齐时由我们自己给带行号的中文错误，
	// 而不是 csv 包那句 "wrong number of fields" 的英文。
	reader.FieldsPerRecord = -1
	reader.TrimLeadingSpace = true

	header, err := reader.Read()
	if err == io.EOF {
		return nil, BadRequest("CSV 内容为空：需要表头 teamId,teamName,placement,kills")
	}
	if err != nil {
		return nil, BadRequest("CSV 表头无法解析：%v", err)
	}
	// 表头归一化成小写去空白；重复列取第一个，多余列（备注 / 地图等）直接忽略，
	// 这样从别的表格模板复制粘贴过来也能用。
	columns := make(map[string]int, len(header))
	for i, name := range header {
		key := strings.ToLower(strings.TrimSpace(name))
		if key == "" {
			continue
		}
		if _, exists := columns[key]; exists {
			continue
		}
		columns[key] = i
	}
	required := []struct {
		key   string
		label string
	}{
		{"teamid", "teamId"},
		{"teamname", "teamName"},
		{"placement", "placement"},
		{"kills", "kills"},
	}
	missing := make([]string, 0, len(required))
	for _, col := range required {
		if _, ok := columns[col.key]; !ok {
			missing = append(missing, col.label)
		}
	}
	if len(missing) > 0 {
		return nil, BadRequest("CSV 缺少必需的列：%s（表头应为 teamId,teamName,placement,kills）",
			strings.Join(missing, " / "))
	}
	idxTeamID := columns["teamid"]
	idxPlacement := columns["placement"]
	idxKills := columns["kills"]

	inputs := make([]ResultInput, 0, importResultsMaxPlacement)
	teamSeen := make(map[string]bool, importResultsMaxPlacement)
	placements := make(map[int]bool, importResultsMaxPlacement)
	for {
		record, readErr := reader.Read()
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			return nil, BadRequest("CSV 内容无法解析（第 %d 行起）：%v", len(inputs)+2, readErr)
		}
		// 物理行号（1 起算，表头是第 1 行）：裁判是按 Excel 的行号去改的，
		// 只报「第几条数据」还要他心算一遍。
		// FieldPos 在字段越界时会 panic；csv 不会返回零字段记录，这里仍按长度兜一层。
		line := 0
		if len(record) > 0 {
			line, _ = reader.FieldPos(0)
		}
		// 空行（Excel 常在表尾留一行 ",,,"）跳过，不算错误。
		if isBlankCSVRecord(record) {
			continue
		}
		if len(inputs) >= importResultsMaxPlacement {
			return nil, csvRowBadRequest(line, "单局最多录入 %d 支队伍", importResultsMaxPlacement)
		}

		teamID := strings.TrimSpace(csvField(record, idxTeamID))
		if teamID == "" {
			return nil, csvRowBadRequest(line, "teamId 不能为空")
		}
		if !constraints.Confirmed[teamID] {
			return nil, csvRowBadRequest(line, "队伍 %s 不在本赛事的已确认名单中", teamID)
		}
		if teamSeen[teamID] {
			return nil, csvRowBadRequest(line, "队伍 %s 在本文件里重复出现", teamID)
		}
		teamSeen[teamID] = true

		rawPlacement := strings.TrimSpace(csvField(record, idxPlacement))
		placement, convErr := strconv.Atoi(rawPlacement)
		if convErr != nil {
			return nil, csvRowBadRequest(line, "placement 需为整数（当前 %q）", rawPlacement)
		}
		if placement < 1 || placement > constraints.MaxPlacement {
			return nil, csvRowBadRequest(line, "placement 需在 1-%d 之间（当前 %d）",
				constraints.MaxPlacement, placement)
		}
		if placements[placement] {
			return nil, csvRowBadRequest(line, "placement %d 重复", placement)
		}
		placements[placement] = true

		rawKills := strings.TrimSpace(csvField(record, idxKills))
		kills, convErr := strconv.Atoi(rawKills)
		if convErr != nil {
			return nil, csvRowBadRequest(line, "kills 需为整数（当前 %q）", rawKills)
		}
		if kills < 0 || kills > importResultsMaxKills {
			return nil, csvRowBadRequest(line, "kills 需在 0-%d 之间（当前 %d）",
				importResultsMaxKills, kills)
		}
		if constraints.KillsCap > 0 && kills > constraints.KillsCap {
			return nil, csvRowBadRequest(line, "kills 超过本赛事单局上限 %d（当前 %d）",
				constraints.KillsCap, kills)
		}

		inputs = append(inputs, ResultInput{TeamID: teamID, Placement: placement, Kills: kills})
	}
	return inputs, nil
}

// csvField 读取第 index 列；这一行列数比表头少时按空串处理（Excel 常省略尾部空单元格）。
func csvField(record []string, index int) string {
	if index < 0 || index >= len(record) {
		return ""
	}
	return record[index]
}

// isBlankCSVRecord 判断这一行是否整行空白。
func isBlankCSVRecord(record []string) bool {
	for _, field := range record {
		if strings.TrimSpace(field) != "" {
			return false
		}
	}
	return true
}

// csvRowBadRequest 把「物理行号 + 原因」拼成 400。
func csvRowBadRequest(line int, format string, args ...any) *AppError {
	reason := format
	if len(args) > 0 {
		reason = fmt.Sprintf(format, args...)
	}
	if line <= 0 {
		return BadRequest("CSV 行内容不合法：%s", reason)
	}
	return BadRequest("CSV 第 %d 行：%s", line, reason)
}

// ImportMatchResultsCSV 用 CSV 整局替换某局成绩，并返回最新积分榜。
//
// 入库与计分全部委托给 SubmitResults：整局删除 + 批量插入 + points 计算 + 赛点夺冠判定 +
// 缓存失效 + SSE 广播 + 结算通知，全都只有那一份实现。这里只做 CSV 这一层的解析与
// 更严的校验（名次 ≤ maxTeams、击杀 ≤ 30 / 不超过赛事上限、队伍必须已确认），
// 保证「任何一行非法 → 400 带行号，整批不落库」。
func (s *Service) ImportMatchResultsCSV(actor *model.User, tournamentRef, matchID, csvText string) (*StandingsView, error) {
	if err := s.RequireAdminAccess(actor); err != nil {
		return nil, err
	}
	t, match, err := s.loadTournamentMatch(tournamentRef, matchID)
	if err != nil {
		return nil, err
	}
	var teamIDs []string
	if err := s.DB.Model(&model.Registration{}).
		Where("tournament_id = ? AND status = ?", t.ID, model.RegConfirmed).
		Pluck("team_id", &teamIDs).Error; err != nil {
		return nil, err
	}
	if len(teamIDs) == 0 {
		return nil, Conflict("还没有已确认的队伍，无法导入成绩")
	}
	confirmed := make(map[string]bool, len(teamIDs))
	for _, teamID := range teamIDs {
		confirmed[teamID] = true
	}

	inputs, err := parseMatchResultsCSV(csvText, importConstraints{
		MaxPlacement: t.MaxTeams,
		KillsCap:     t.KillsCapPerMatch,
		Confirmed:    confirmed,
	})
	if err != nil {
		return nil, err
	}
	if len(inputs) == 0 {
		return nil, BadRequest("CSV 里没有成绩行：请至少填一行 teamId / placement / kills")
	}
	return s.SubmitResults(actor.ID, match.ID, inputs)
}

// ZeroTeamMatchResult 把某队在某局的成绩删掉（等价「该局 0 分」）并重算积分榜。
//
// 为什么不写一条 placement=0 的成绩：scoring.Compute 会跳过 placement < 1 的记录，
// 留着它只是脏数据；删掉才是「这局没有这支队」的唯一正确表达，重算结果等价 0 分。
func (s *Service) ZeroTeamMatchResult(actor *model.User, matchID, teamID string) (*StandingsView, error) {
	if err := s.RequireAdminAccess(actor); err != nil {
		return nil, err
	}
	teamID = strings.TrimSpace(teamID)
	if teamID == "" {
		return nil, BadRequest("缺少队伍 ID")
	}
	var match model.Match
	if err := s.DB.First(&match, "id = ?", strings.TrimSpace(matchID)).Error; err != nil {
		return nil, NotFound("单局不存在")
	}
	t, err := s.loadTournament(match.TournamentID)
	if err != nil {
		return nil, err
	}
	var team model.Team
	if err := s.DB.First(&team, "id = ?", teamID).Error; err != nil {
		return nil, NotFound("战队不存在")
	}
	// 只允许判本赛事已确认的队伍：判一支没参赛的队没有任何积分含义，
	// 却会在审计里留下一条像是真的判罚记录。
	var registered int64
	if err := s.DB.Model(&model.Registration{}).
		Where("tournament_id = ? AND team_id = ? AND status = ?", t.ID, team.ID, model.RegConfirmed).
		Count(&registered).Error; err != nil {
		return nil, err
	}
	if registered == 0 {
		return nil, NotFound("该战队不在本赛事的已确认名单中")
	}

	// 只动积分榜；ELO 从 Overstat 的 CSV 算，罚分不影响 ELO。
	removed := false
	err = s.DB.Transaction(func(tx *gorm.DB) error {
		res := tx.Where("match_id = ? AND team_id = ?", match.ID, team.ID).Delete(&model.MatchResult{})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			// 没有成绩可删，说明这一局本来就是 0 分：再判一次只会往审计里写一条假动作。
			return nil
		}
		removed = true
		return nil
	})
	if err != nil {
		return nil, ErrFromDB(err, "判负置零失败")
	}
	if !removed {
		return nil, NotFound("该战队本局没有成绩记录")
	}

	// 成绩变了：单赛事积分榜、积分中心与列表（RoundsPlayed）全部失效。
	s.InvalidateTournaments(t.ID)
	standings, err := s.ComputeStandings(t.ID)
	if err != nil {
		return nil, err
	}
	s.publish(t.ID, "standings", standings)
	// 波 P81：置零广播——对局卡分数实时归零（与录分同一口径）。
	if views, err := s.buildMatchViews([]model.Match{match}); err == nil && len(views) > 0 {
		s.publish(t.ID, "match", views[0])
	}

	// 判负通知只发给队长：队员看到的是积分榜，队长才需要知道「这是判罚，不是漏录」。
	// 通知失败由 notify 静默兜底，不能影响判罚本身。
	s.notify(s.teamCaptainID(team.ID), notifyTypeResultZeroed, "单局成绩被判负置零",
		fmt.Sprintf("「%s」第 %d 局，你队成绩被裁判判负置零，该局计 0 分。", t.Title, match.MatchNumber),
		"/tournaments/"+t.ID)

	// 判罚总账：删掉成绩等价「该局置零判负」，记进统一时间线。
	// 必须在积分榜重算之后写：写账失败只打日志（recordPenalty 内部），
	// 绝不能让一条账本记录把已经生效的判负回滚掉。
	_ = s.recordPenalty(actor, PenaltyInput{
		Type:         model.PenaltyZeroResult,
		TournamentID: t.ID,
		TeamID:       team.ID,
		Reason:       fmt.Sprintf("第 %d 局成绩被判负置零", match.MatchNumber),
	})
	return standings, nil
}

// ---- 回灌(2026-12-17):组别汇总 divisionOrDefault/DivisionCountView/TournamentDivisions ----
func divisionOrDefault(d model.Division) string {
	if d == "" {
		return string(model.DivisionChallenger)
	}
	return string(d)
}

// DivisionCountView 是「组别汇总」的一行：组别值 + 中文名 + 该组别下的赛事数。
//
// 三个字段一起返回而不是让前端自己映射 Label：
// 自定义组别（major / open-qualifier）没有中文名，前端得留一份「内置组别 → 中文」
// 的映射表，两处映射迟早会漂移（后端改了中文名，前端还显示旧名）。
type DivisionCountView struct {
	Division string `json:"division"`
	Label    string `json:"label"`
	Count    int64  `json:"count"`
}

// TournamentDivisions 统计各赛事组别的赛事数量，供列表页的组别筛选与首页汇总使用。
//
// 口径与 ListTournaments 的默认列表完全一致：draft（还没发布）与 cancelled
// 不计数 —— 组别汇总展示的是「观众能在列表里点进去的赛事」，
// 把草稿和取消的场次算进去，会出现「汇总说精英组 5 场、点进去只有 2 场」。
//
// 历史行的 division 可能是空串：按 divisionOrDefault 归到挑战者组，
// 否则会多出一个没有中文名、筛选也点不到的「空组别」。
func (s *Service) TournamentDivisions() ([]*DivisionCountView, error) {
	type divisionRow struct {
		Division string
		Total    int64
	}
	// 缺列容错：EVO 0021 把 tournaments.division 整列删了（改用参赛门槛），
	// 新 schema 上 group by division 会直接 500。没有这一列时组别只有
	// 「挑战者组」一个隐含值：同一条状态过滤数总数，归成一行返回。
	var hasDivisionColumn bool
	if err := s.DB.Raw(`SELECT EXISTS (
		SELECT 1 FROM information_schema.columns
		WHERE table_name = 'tournaments' AND column_name = 'division'
	)`).Scan(&hasDivisionColumn).Error; err != nil {
		return nil, err
	}
	if !hasDivisionColumn {
		var total int64
		if err := s.DB.Model(&model.Tournament{}).
			Where("status NOT IN ?", []model.TournamentStatus{model.TStatusDraft, model.TStatusCancelled}).
			Count(&total).Error; err != nil {
			return nil, err
		}
		if total <= 0 {
			return []*DivisionCountView{}, nil
		}
		division := model.DivisionChallenger
		return []*DivisionCountView{{Division: string(division), Label: division.Label(), Count: total}}, nil
	}
	var rows []divisionRow
	err := s.DB.Model(&model.Tournament{}).
		Select("division, COUNT(*) AS total").
		Where("status NOT IN ?", []model.TournamentStatus{model.TStatusDraft, model.TStatusCancelled}).
		Group("division").
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}

	// 归并空串与显式 challenger：两者是同一组，不归并会在汇总里出现两行「挑战者组」。
	counts := make(map[model.Division]int64, len(rows))
	for _, row := range rows {
		if row.Total <= 0 {
			continue
		}
		counts[model.Division(divisionOrDefault(model.Division(row.Division)))] += row.Total
	}
	views := make([]*DivisionCountView, 0, len(counts))
	for division, total := range counts {
		if total <= 0 {
			continue
		}
		views = append(views, &DivisionCountView{
			Division: string(division),
			Label:    division.Label(),
			Count:    total,
		})
	}
	// 按中文名排序：前端直接渲染成筛选列表，按 label 排才符合中文界面的阅读顺序；
	// 同名的两行（理论上不该出现）再按组别值兜底，保证每次响应顺序稳定。
	sort.SliceStable(views, func(i, j int) bool {
		if views[i].Label != views[j].Label {
			return views[i].Label < views[j].Label
		}
		return views[i].Division < views[j].Division
	})
	return views, nil
}

/* ------------------------------------------------- 后台收藏明细（波 P46） */

// FavoriteUserRow 后台收藏明细一行：谁收藏了这场赛事。
type FavoriteUserRow struct {
	UserID      string    `json:"userId"`
	Username    string    `json:"username"`
	Nickname    string    `json:"nickname"`
	AvatarURL   string    `json:"avatarUrl"`
	RankTier    string    `json:"rankTier"`
	FavoritedAt time.Time `json:"favoritedAt"`
}

// TournamentFavorites 后台收藏明细：某赛事的收藏者列表（收藏时间倒序）+ 总数。
// 复合主键 (user_id, tournament_id) 自带去重，idx_favorites_tournament
// 覆盖 tournament_id 反查——一条 join 就够，不用第二次往返。
// notifyFavoritePublishers（波 P52）：赛事发布时通知全部收藏者。
// 收藏上限 200 人一批——收藏功能本来就是小而美的触达，不是广播系统。
func (s *Service) notifyFavoritePublishers(t *model.Tournament) {
	link := "/tournaments/" + t.ID
	for _, id := range s.favoritePublisherIDs(t.ID) {
		s.notifyT(id, NotifyFavoritePublished, "你收藏的赛事发布了",
			t.Title+" 已进入开放报名，去看看阵容和时间。", link, t.ID)
	}
}

// favoritePublisherIDs：收藏者反查（上限 200 人一批）——波 P52 发布触达
// 与波 P54 时间变更触达共用。收藏上限本来就是小而美的触达，不是广播。
func (s *Service) favoritePublisherIDs(tournamentID string) []string {
	var ids []string
	s.DB.Model(&model.TournamentFavorite{}).
		Where("tournament_id = ?", tournamentID).
		Limit(200).Pluck("user_id", &ids)
	return ids
}

// notifyFavoriteTimeChanged（波 P54）：已发布赛事开赛时间变更 → 收藏者
// 再收一档。发布触达（P52）管「从草稿出来」，这一档管「出来后时间被改」——
// 收藏者最关心的两件事各占一条。时间用北京时区呈现（赛事时间全按北京时间读）。
func (s *Service) notifyFavoriteTimeChanged(t *model.Tournament, oldAt, newAt time.Time) {
	link := "/tournaments/" + t.ID
	body := fmt.Sprintf("%s 开赛时间从 %s 改到 %s（北京时间），记得重排训练。",
		t.Title, formatBeijingTime(oldAt), formatBeijingTime(newAt))
	for _, id := range s.favoritePublisherIDs(t.ID) {
		s.notifyT(id, NotifyFavoriteTimeChanged, "你收藏的赛事时间变了", body, link, t.ID)
	}
}

// notifyFavoriteCancelled（波 P56）：赛事被取消 → 收藏者最后一档触达。
// 发布（P52）、改期（P54）、取消（P56）——赛事生命周期里收藏者
// 真正关心的三件事各占一条。草稿期取消也通知（罕见但无害）。
func (s *Service) notifyFavoriteCancelled(t *model.Tournament) {
	link := "/tournaments/" + t.ID
	for _, id := range s.favoritePublisherIDs(t.ID) {
		s.notifyT(id, NotifyFavoriteCancelled, "你收藏的赛事取消了",
			t.Title+" 已被取消，不用再盯了。", link, t.ID)
	}
}

// formatBeijingTime：通知正文用的北京时间呈现（beijingZone 在 auto_update.go，同包）。
func formatBeijingTime(at time.Time) string {
	return at.In(beijingZone).Format("2006-01-02 15:04")
}

func (s *Service) TournamentFavorites(tournamentID string, limit, offset int) ([]FavoriteUserRow, int64, error) {
	var total int64
	if err := s.DB.Model(&model.TournamentFavorite{}).
		Where("tournament_id = ?", tournamentID).
		Count(&total).Error; err != nil {
		return nil, 0, fmt.Errorf("统计收藏数: %w", err)
	}
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	rows := make([]FavoriteUserRow, 0, limit)
	if err := s.DB.Table("tournament_favorites AS f").
		Select("f.user_id AS user_id, u.username AS username, u.nickname AS nickname, u.avatar_url AS avatar_url, u.rank_tier AS rank_tier, f.created_at AS favorited_at").
		Joins("JOIN users AS u ON u.id = f.user_id").
		Where("f.tournament_id = ?", tournamentID).
		Order("f.created_at DESC").
		Limit(limit).Offset(offset).
		Scan(&rows).Error; err != nil {
		return nil, 0, fmt.Errorf("收藏明细查询: %w", err)
	}
	return rows, total, nil
}
