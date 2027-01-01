package service

// 海选分房抽签（波 P145.7）。
//
// 病：「系列赛事 · 队长报名」把 16 个海选房全摊开，队长自己挑一间进去。
// 挑房 = 强队扎堆、弱队抱团，房与房之间的实力差全凭队长手气；而且 320 队
// 里只要有队长挑了「第 1 天 A 房」，那一房就必超卖，别的房空着。
//
// 改法：**队长只报一次池子，房由报名顺序 + 随机决定。**
//
//	队列  = 名单单（甲方导入）∪ 母赛事报名，按报名时刻升序
//	切块  = 按天切：一天 4 房 × 20 队 = 80 队一块，报名早的先进前面几天
//	洗牌  = 块内 shuffle 再依次填房——同一天里 A/B/C/D 纯随机，
//	        既不按报名顺序硬排（前 4 名不会全塞 A 房），也不至于失衡（房差 ≤ 1）
//	落库  = 一次分配 = 一条 confirmed 报名（沿用波 P122 的「不分新表」口径），
//	        名单单上回写 DrawRoom / DrawnAt，杯页据此显示「你在第 1 天 B 房」
//
// 人工闸两条：DryRun 只出预览不写库；Reset 先撤掉自动分的再抽——
// 打过的场有赛果就拦下来，跟 UnassignCupTeams 一个道理。

import (
	"math/rand"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"gorm.io/gorm"

	"github.com/YtMour/ApexNexus/backend/internal/model"
)

// cupDrawRoomCapacity 是认不出 MaxTeams 时的兜底房容量（大逃杀单房 20 队）。
const cupDrawRoomCapacity = 20

// cupDrawRoom 是一个可填的房（= 一条海选子赛事）。
type cupDrawRoom struct {
	TournamentID string `json:"tournamentId"`
	Title        string `json:"title"`
	Stage        string `json:"stage"`
	// Day 是同一天几房共用的键（startsAt 的 UTC 日期）——切块按它走。
	Day      string `json:"day"`
	Capacity int    `json:"capacity"`
}

// cupDrawItem 是队列里的一支队。
type cupDrawItem struct {
	EntryID  string    `json:"entryId"`
	TeamID   string    `json:"teamId"`
	TeamName string    `json:"teamName"`
	Tag      string    `json:"tag"`
	At       time.Time `json:"at"`
	// Source 记它是从哪来的：entry=甲方名单，reg=母赛事站内报名。
	Source string `json:"source"`
	// PoolSeat / PoolReview（波 P148）：这支队在**报名池**里的名额态与审核态。
	// 抽签队列看审核态决定进不进，名单公布那道闸（参赛名单勾正选）是另一条线——
	// 两条线在界面上得能同时看见，不然运营会以为「公布名单」是抽签前置。
	PoolSeat   string `json:"poolSeat"`
	PoolReview string `json:"poolReview"`
}

// cupDrawPlace 是一条落位。
type cupDrawPlace struct {
	Room  cupDrawRoom `json:"room"`
	Item  cupDrawItem `json:"item"`
	Queue int         `json:"queue"` // 报名顺序位次（1 起）
}

// cupDealRooms 把队列发进房：纯函数，随机源注入好测。
//
// 规则——按天切块、块内洗牌、依次填房：
//
//	for 每一天:
//	    取该天全部房容量之和 = 本块人数
//	    从队列头切出这么多支队 → shuffle → 按房顺序各填各的
//
// 于是「报名顺序」决定进第几天（早报的打前面），「随机」决定同一天进哪个房。
// 尾巴填不完的落 overflow：报名超了池子，等赛事组人工放外卡。
func cupDealRooms(items []cupDrawItem, rooms []cupDrawRoom, rnd *rand.Rand) ([]cupDrawPlace, []cupDrawItem) {
	places := make([]cupDrawPlace, 0, len(items))
	if len(rooms) == 0 || len(items) == 0 {
		return places, items
	}

	// 天的出现顺序 = 房顺序里第一次出现的顺序（rooms 调用方已按开赛时间排好）。
	dayOrder := make([]string, 0, 4)
	roomsOfDay := map[string][]int{}
	for i, r := range rooms {
		if _, ok := roomsOfDay[r.Day]; !ok {
			dayOrder = append(dayOrder, r.Day)
		}
		roomsOfDay[r.Day] = append(roomsOfDay[r.Day], i)
	}

	cursor := 0
	for _, day := range dayOrder {
		idxs := roomsOfDay[day]
		dayCap := 0
		for _, i := range idxs {
			dayCap += rooms[i].Capacity
		}
		if dayCap <= 0 {
			continue
		}
		end := cursor + dayCap
		if end > len(items) {
			end = len(items)
		}
		block := make([]cupDrawItem, end-cursor)
		copy(block, items[cursor:end])
		cursor = end
		if rnd != nil {
			rnd.Shuffle(len(block), func(i, j int) { block[i], block[j] = block[j], block[i] })
		}
		// 天内发牌：**剩容量最多的房优先**，不是顺着房挨个填满。
		// 顺着填的后果是 21 队进来变成 20 / 1 / 0 / 0——A 房塞满、后面全空；
		// 抢最多的那间就是 6 / 5 / 5 / 5。哪支队落哪间仍然由上面的洗牌决定。
		remaining := make(map[int]int, len(idxs))
		for _, i := range idxs {
			remaining[i] = rooms[i].Capacity
		}
		for _, it := range block {
			best := -1
			for _, i := range idxs {
				if remaining[i] <= 0 {
					continue
				}
				if best < 0 || remaining[i] > remaining[best] {
					best = i
				}
			}
			if best < 0 {
				break
			}
			remaining[best]--
			places = append(places, cupDrawPlace{Room: rooms[best], Item: it, Queue: 0})
		}
	}
	// 队列尾巴没发完的就是超员——报得比池子多，落 overflow 等外卡。
	if cursor < len(items) {
		return places, items[cursor:]
	}
	return places, nil
}

// CupDrawInput 是分房抽签入参。
type CupDrawInput struct {
	EventKey string `json:"eventKey"`
	// DryRun 只算不写：返回每房名单预览。
	DryRun bool `json:"dryRun"`
	// Reset 先撤掉海选轨里自动分过的报名再抽（有赛果的房拦住）。
	Reset bool `json:"reset"`
	// Seed 固定随机源，复现同一份分房结果用（运营对账）。
	Seed int64 `json:"seed"`
	// Track 是抽哪一轨的房（波 P146）：缺省 qual（海选）。复赛以后同样按
	// 报名顺序 + 随机分房，只是队列换成晋级名单——cupDealRooms 只认
	// 「一批可填的场次」，不关心那些场叫什么。
	Track string `json:"track"`
}

// CupDrawRoomResult 是一个房抽完的样子。
type CupDrawRoomResult struct {
	TournamentID string        `json:"tournamentId"`
	Title        string        `json:"title"`
	Stage        string        `json:"stage"`
	Day          string        `json:"day"`
	Capacity     int           `json:"capacity"`
	Teams        []cupDrawTeam `json:"teams"`
}

type cupDrawTeam struct {
	Queue    int    `json:"queue"`
	EntryID  string `json:"entryId"`
	TeamID   string `json:"teamId"`
	TeamName string `json:"teamName"`
	Tag      string `json:"tag"`
	At       string `json:"at"`
	// PoolSeat / PoolReview（波 P148）：在报名池里的名额态与审核态。
	PoolSeat   string `json:"poolSeat"`
	PoolReview string `json:"poolReview"`
}

// CupDrawResult 是抽签结果。
type CupDrawResult struct {
	EventKey string `json:"eventKey"`
	// Track 是抽的那一轨（波 P146）。
	Track  string `json:"track"`
	DryRun bool   `json:"dryRun"`
	Reset  bool   `json:"reset"`
	Seed   int64  `json:"seed"`
	// Queued 是入队总数，Placed 是落进房的，Overflow 是超员没位置等的。
	Queued int `json:"queued"`
	// QueuedEligible / QueueSkipped（波 P147.2）：名单单 ∪ 母赛事报名的总数，
	// 以及其中因为「报名还没 confirmed」没进队列的那几支——审核还没过的
	// 得让运营看见，不然「21 支名单单只抽了 17 支」这个数对不上账。
	QueuedEligible int                 `json:"queuedEligible"`
	QueueSkipped   []cupDrawSkip       `json:"queueSkipped"`
	Placed         int                 `json:"placed"`
	Overflow       []cupDrawTeam       `json:"overflow"`
	Rooms          []CupDrawRoomResult `json:"rooms"`
	// Removed 是 Reset 撤掉的旧报名条数。
	Removed int64 `json:"removed"`
}

// cupDrawSkip 是一支没进队列的队与原因。
type cupDrawSkip struct {
	TeamName string `json:"teamName"`
	Reason   string `json:"reason"`
}

// cupDrawQueue 组队列：名单单为主干，母赛事报名时刻并进来取更早的那个。
//
// 波 P147.2 补的闸：**在母赛事有报名的队，按报名状态决定进不进队列**。
// 原来只拿报名时刻覆盖排序键、不看状态——队列主干是名单单，名单单不看
// 报名状态，于是报了名还在「待审核」的队照样被抽进海选房。
//
// 波 P147.3 把判据从**名额态**换成**审核态**，这一步是审计器抓出来的：
// `adminRegisterTeam` 对官方战队赛（usesTeamRoster）且名单未公布的赛事
// 一律落 status=pending——那是波 P23「参赛名单手勾正选再公布」那道闸，
// 跟审核是两回事；审核态另记在 reviewStatus 上（运营拍板直接 approved）。
// 于是「审核过了、等名单公布」的 16 支队被名额态的判据整段挡在门外，
// 而它们恰恰是最该进抽签池的。判据因此是：
//
//	reviewStatus = approved            → 进（审过了，名单公布与否都进）
//	reviewStatus 空 且 赛事没开审核闸   → 进（报了就算）
//	reviewStatus = pending / 退改       → 不进，还在审
//	reviewStatus = rejected            → 不进，被退回补材料
//	status ∈ withdrawn / disqualified  → 不进（上面两条都过了也白发房）
//	没有报名                            → 进（名单单，赛事组审着导进来的）
//
// 「报名顺序」到底以什么时刻算——两条来源不同：甲方名单是导入时刻，
// 站内报名是队长点下去那一刻。取**更早**的：甲方名单里已经自己报过名的队，
// 按它站内报名的时刻排，不然导入批次会把顺序整段抹平。
func (s *Service) cupDrawQueue(eventKey string) ([]cupDrawItem, []cupDrawSkip, error) {
	var entries []model.CupEntry
	if err := s.DB.Where("event_key = ? AND built_team_id <> ''", eventKey).
		Order("created_at ASC").Find(&entries).Error; err != nil {
		return nil, nil, ErrFromDB(err, "读取名单单失败")
	}
	byTeam := map[string]*cupDrawItem{}
	order := make([]string, 0, len(entries))
	for i := range entries {
		e := &entries[i]
		byTeam[e.BuiltTeamID] = &cupDrawItem{
			EntryID: e.ID, TeamID: e.BuiltTeamID, TeamName: e.TeamName,
			Tag: e.TeamTag, At: e.CreatedAt, Source: "entry",
		}
		order = append(order, e.BuiltTeamID)
	}

	// 母赛事（报名池）的报名时刻。
	var poolIDs []string
	var ts []model.Tournament
	if err := s.DB.Where("series = ?", eventKey).Order("starts_at ASC").Find(&ts).Error; err != nil {
		return nil, nil, ErrFromDB(err, "读取系列赛事失败")
	}
	for i := range ts {
		if CupStageKey(ts[i].Stage) == CupStagePool {
			poolIDs = append(poolIDs, ts[i].ID)
		}
	}
	skipped := []cupDrawSkip{}
	if len(poolIDs) > 0 {
		type row struct {
			TeamID       string
			TeamName     string
			TeamTag      string
			CreatedAt    time.Time
			Status       string
			ReviewStatus string
		}
		var rows []row
		// join teams 是为了**有报名没名单单**的队也能带出队名——
		// 原来那种队进队列时 TeamName 是空串，分场面板与抽签结果里
		// 显示的是一行空白，运营看不出是哪支。
		if err := s.DB.Table("registrations AS r").
			Select(`r.team_id AS team_id,
			        min(r.created_at) AS created_at,
			        min(r.status::text) AS status,
			        min(r.review_status::text) AS review_status,
			        min(t.name) AS team_name,
			        min(t.tag) AS team_tag`).
			Joins("LEFT JOIN teams AS t ON t.id = r.team_id").
			Where("r.tournament_id IN ?", poolIDs).
			Group("r.team_id").Scan(&rows).Error; err != nil {
			return nil, nil, ErrFromDB(err, "读取报名时间失败")
		}
		// 审核闸开没开：按第一条报名所属的赛事判（一轨的池子通常只有一条母赛事）。
		reviewRequired := map[string]bool{}
		if len(poolIDs) > 0 {
			var flags []struct {
				ID   string
				Flag bool
			}
			s.DB.Model(&model.Tournament{}).Select("id", "review_required").
				Where("id IN ?", poolIDs).Scan(&flags)
			for _, f := range flags {
				reviewRequired[f.ID] = f.Flag
			}
		}
		for _, r := range rows {
			it := byTeam[r.TeamID]
			name := r.TeamID
			if it != nil {
				name = it.TeamName
			}
			if reason, blocked := cupDrawBlock(r.Status, r.ReviewStatus); blocked {
				skipped = append(skipped, cupDrawSkip{TeamName: name, Reason: reason})
				if it != nil {
					delete(byTeam, r.TeamID)
				}
				continue
			}
			// 名额态与审核态一起带上：抽签看审核态，公布名单是另一条线。
			if it != nil {
				it.PoolSeat = r.Status
				it.PoolReview = r.ReviewStatus
			}
			if it == nil {
				// 报名了但没有名单单（理论上 register 会建单，兜一层）——
				// 也进队列，EntryID 空着，后台看得见队伍就行。
				it = &cupDrawItem{
					TeamID: r.TeamID, TeamName: r.TeamName, Tag: r.TeamTag,
					At: r.CreatedAt, Source: "reg",
				}
				byTeam[r.TeamID] = it
				order = append(order, r.TeamID)
				continue
			}
			if r.CreatedAt.Before(it.At) {
				it.At = r.CreatedAt
				it.Source = "reg"
			}
		}
	}

	out := make([]cupDrawItem, 0, len(order))
	for _, id := range order {
		if it, ok := byTeam[id]; ok {
			out = append(out, *it)
		}
	}
	// 报名时刻相同的（同一次导入 / 同一秒）按队名兜一道序——
	// 不然每次抽签的边界都不一样，运营对不上账。
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].At.Equal(out[j].At) {
			return out[i].TeamName < out[j].TeamName
		}
		return out[i].At.Before(out[j].At)
	})
	return out, skipped, nil
}

// cupDrawBlock 判一支有报名的队这轮发不发房：返回 (原因, 挡不挡)。
//
// 看的是**审核态**不是名额态——名额态那道 pending 属于「参赛名单手勾正选
// 再公布」（波 P23），跟抽不抽海选房无关。详见 cupDrawQueue 的注释。
func cupDrawBlock(status, review string) (string, bool) {
	switch status {
	case "withdrawn", "disqualified":
		return "报名" + regStatusText(status), true
	}
	switch review {
	case model.RegReviewApproved:
		return "", false
	case model.RegReviewPending:
		return "报名还在审核中", true
	case model.RegReviewInfoRequests:
		return "被退回补材料", true
	case model.RegReviewRejected:
		return "审核被退回", true
	case "":
		// 空审核态：没开闸的赛事报了就算（历史数据一律这个值）。
		// 开了闸还空着是脏数据——审核闸是波 L 之后每条报名都会写的，
		// 空值说明这行是手工塞进去的，按名额态兜一道。
		if status == string(model.RegConfirmed) || status == string(model.RegWaitlist) {
			return "", false
		}
		return "报名还在" + regStatusText(status), true
	default:
		return "报名审核态「" + review + "」", true
	}
}

// regStatusText 把报名状态翻成给运营看的一句话。
func regStatusText(status string) string {
	switch status {
	case string(model.RegPending):
		return "待审核"
	case string(model.RegWaitlist):
		return "候补"
	case string(model.RegConfirmed):
		return "已确认"
	case "withdrawn":
		return "已退出"
	case "disqualified":
		return "已取消资格"
	case "":
		return "空状态"
	default:
		return status
	}
}

// DrawCupQualifiers 按报名顺序把池子随机分进海选房。
func (s *Service) DrawCupQualifiers(in CupDrawInput) (*CupDrawResult, error) {
	eventKey := strings.TrimSpace(in.EventKey)
	if eventKey == "" {
		eventKey = s.CupActiveEventKey()
	}
	seed := in.Seed
	if seed == 0 {
		seed = time.Now().UnixNano()
	}

	queue, queueSkipped, err := s.cupDrawQueue(eventKey)
	if err != nil {
		return nil, err
	}
	track := strings.TrimSpace(in.Track)
	if track == "" {
		track = CupStageQual
	}
	if cupStageIndexOf(track) < 0 || track == CupStagePool {
		return nil, BadRequest("抽哪一轨的房？取值 qual / rep / group / winners / losers / final")
	}
	stages, err := s.CupSeriesStageView(eventKey)
	if err != nil {
		return nil, err
	}
	var qual *CupSeriesStage
	for i := range stages.Stages {
		if stages.Stages[i].Key == track {
			qual = &stages.Stages[i]
			break
		}
	}
	if qual == nil || len(qual.Rows) == 0 {
		return nil, BadRequest("这一轨还没有场次——先在杯赛管理的阶段轨道面板里生成")
	}
	rooms := make([]cupDrawRoom, 0, len(qual.Rows))
	for _, t := range qual.Rows {
		cap := t.MaxTeams
		if cap <= 0 {
			cap = cupDrawRoomCapacity
		}
		rooms = append(rooms, cupDrawRoom{
			TournamentID: t.ID, Title: t.Title, Stage: t.Stage,
			Day: t.StartsAt.UTC().Format("2006-01-02"), Capacity: cap,
		})
	}

	roomIDs := make([]string, 0, len(rooms))
	for _, r := range rooms {
		roomIDs = append(roomIDs, r.TournamentID)
	}

	// 不重抽时按已占名额缩容量（波 P145.8 冒烟抓的第二个坑）：
	// 房子里已经有 15 支 confirmed，再按容量 20 发 6 支就是 21/20 超卖。
	// cupDealRooms 只看房容量、不知道房里已经有谁——所以在喂它之前把
	// 容量减掉已占的。缩到 0 的房这轮发不进人，下一轮重抽才轮到它。
	if !in.Reset && len(roomIDs) > 0 {
		type occRow struct {
			TournamentID string
			N            int
		}
		var occRows []occRow
		if err := s.DB.Model(&model.Registration{}).
			Select("tournament_id, count(*) as n").
			Where("tournament_id IN ? AND status = ?", roomIDs, model.RegConfirmed).
			Group("tournament_id").Scan(&occRows).Error; err != nil {
			return nil, ErrFromDB(err, "读取已占名额失败")
		}
		occ := map[string]int{}
		for _, r := range occRows {
			occ[r.TournamentID] = r.N
		}
		for i := range rooms {
			rooms[i].Capacity -= occ[rooms[i].TournamentID]
			if rooms[i].Capacity < 0 {
				rooms[i].Capacity = 0
			}
		}
	}

	// 已分过的队：不 Reset 就跳过（幂等——每天补抽一次不会把老队挪窝）。
	// cupResetQualRooms 两种调法：Reset 真撤（返回撤掉的条数），
	// 不 Reset 只数不撤——那时它返回的是「已分条数」，不能当 removed 报出去。
	placedTeam := map[string]bool{}
	counted, err := s.cupResetQualRooms(roomIDs, in.Reset)
	if err != nil {
		return nil, err
	}
	removed := int64(0)
	if in.Reset {
		removed = counted
	}
	if !in.Reset {
		var done []string
		if err := s.DB.Model(&model.Registration{}).
			Select("distinct team_id").
			Where("tournament_id IN ? AND status = ?", roomIDs, model.RegConfirmed).
			Pluck("team_id", &done).Error; err != nil {
			return nil, ErrFromDB(err, "读取已分队伍失败")
		}
		for _, id := range done {
			placedTeam[id] = true
		}
	}

	pending := make([]cupDrawItem, 0, len(queue))
	for _, it := range queue {
		if !placedTeam[it.TeamID] {
			pending = append(pending, it)
		}
	}

	rnd := rand.New(rand.NewSource(seed))
	places, overflow := cupDealRooms(pending, rooms, rnd)

	// 位次按队列原始下标标（1 起）——cupDealRooms 洗牌后顺序变了，
	// 位次得回到洗之前那把尺子上量。
	rank := map[string]int{}
	for i, it := range pending {
		rank[it.TeamID] = i + 1
	}

	result := cupDrawResult(eventKey, track, rooms, places, overflow, rank, in, seed, len(queue), removed)
	// 没进队列的队也报给运营：审核还没过的那几支得看得见，
	// 不然「21 支名单单只抽了 17 支」这个数对不上账。
	result.QueueSkipped = queueSkipped
	result.QueuedEligible = len(queue) + len(queueSkipped)
	if in.DryRun {
		return result, nil
	}

	// 落库：报名 + 名单单回写房名，一个事务。
	now := time.Now().UTC()
	err = s.DB.Transaction(func(tx *gorm.DB) error {
		for _, p := range places {
			res := tx.Exec(`INSERT INTO registrations
				(id, tournament_id, team_id, status, slot, created_at, updated_at)
				VALUES (?, ?, ?, 'confirmed', 'main', ?, ?)
				ON CONFLICT (tournament_id, team_id) DO NOTHING`,
				uuid.NewString(), p.Room.TournamentID, p.Item.TeamID, now, now)
			if res.Error != nil {
				return res.Error
			}
		}
		roomOf := map[string]string{}
		for _, p := range places {
			roomOf[p.Item.TeamID] = p.Room.Stage
		}
		for teamID, room := range roomOf {
			if err := tx.Model(&model.CupEntry{}).
				Where("event_key = ? AND built_team_id = ?", eventKey, teamID).
				Updates(map[string]any{"draw_room": room, "drawn_at": now}).Error; err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, ErrFromDB(err, "写入分房结果失败")
	}
	for _, r := range result.Rooms {
		s.InvalidateTournaments(r.TournamentID)
		s.publishTournament(r.TournamentID)
	}
	return result, nil
}

// cupDrawResult 把落位摊成响应。纯函数——本地冒烟抓到过一个 bug 才拆出来：
//
// 原来这里先 `append` 进 result.Rooms，再取 `&result.Rooms[len-1]` 存进
// roomIdx 当指针用。Go 的 slice append 会扩容换底层数组，第 5 个房一进去，
// 前 4 个指针就指进被丢弃的旧数组——写是写了，写在孤儿内存里。
// 表现就是 Placed 报了 12、每房 teams 全是 0，接口 200、日志没声。
// 现在存**下标**不存指针：append 换数组也不影响。
func cupDrawResult(
	eventKey string,
	track string,
	rooms []cupDrawRoom,
	places []cupDrawPlace,
	overflow []cupDrawItem,
	rank map[string]int,
	in CupDrawInput,
	seed int64,
	queued int,
	removed int64,
) *CupDrawResult {
	result := &CupDrawResult{
		EventKey: eventKey, Track: track, DryRun: in.DryRun, Reset: in.Reset, Seed: seed,
		Queued: queued, Placed: len(places), Overflow: []cupDrawTeam{},
		Rooms: []CupDrawRoomResult{}, Removed: removed,
	}
	at := map[string]int{}
	for _, r := range rooms {
		result.Rooms = append(result.Rooms, CupDrawRoomResult{
			TournamentID: r.TournamentID, Title: r.Title, Stage: r.Stage,
			Day: r.Day, Capacity: r.Capacity, Teams: []cupDrawTeam{},
		})
		at[r.TournamentID] = len(result.Rooms) - 1
	}
	for _, p := range places {
		i, ok := at[p.Room.TournamentID]
		if !ok {
			continue
		}
		result.Rooms[i].Teams = append(result.Rooms[i].Teams, cupDrawTeam{
			Queue: rank[p.Item.TeamID], EntryID: p.Item.EntryID, TeamID: p.Item.TeamID,
			TeamName: p.Item.TeamName, Tag: p.Item.Tag, At: p.Item.At.UTC().Format(time.RFC3339),
			PoolSeat: p.Item.PoolSeat, PoolReview: p.Item.PoolReview,
		})
	}
	for _, it := range overflow {
		result.Overflow = append(result.Overflow, cupDrawTeam{
			Queue: rank[it.TeamID], EntryID: it.EntryID, TeamID: it.TeamID,
			TeamName: it.TeamName, Tag: it.Tag, At: it.At.UTC().Format(time.RFC3339),
		})
	}
	return result
}

// cupResetQualRooms 撤掉海选房里的自动报名：有赛果的房先拦下来。
// reset=false 时只数不撤——预览要知道「重抽会撤掉多少条」。
func (s *Service) cupResetQualRooms(roomIDs []string, reset bool) (int64, error) {
	if len(roomIDs) == 0 {
		return 0, nil
	}
	var already int64
	if err := s.DB.Model(&model.Registration{}).
		Where("tournament_id IN ? AND status = ?", roomIDs, model.RegConfirmed).
		Count(&already).Error; err != nil {
		return 0, ErrFromDB(err, "读取已分报名失败")
	}
	if !reset {
		return already, nil
	}
	var played int64
	if err := s.DB.Model(&model.MatchResult{}).
		Where("tournament_id IN ?", roomIDs).Count(&played).Error; err != nil {
		return 0, ErrFromDB(err, "检查赛果失败")
	}
	if played > 0 {
		return 0, BadRequest("海选房里有比赛结果了——重抽前先清掉那几场的赛果，或关掉重抽")
	}
	res := s.DB.Where("tournament_id IN ? AND status = ?", roomIDs, model.RegConfirmed).
		Delete(&model.Registration{})
	if res.Error != nil {
		return 0, ErrFromDB(res.Error, "撤销分房失败")
	}
	if err := s.DB.Model(&model.CupEntry{}).
		Where("event_key = ? AND drawn_at IS NOT NULL", CupEventKey).
		Update("draw_room", "").Error; err != nil {
		return res.RowsAffected, ErrFromDB(err, "清除房名失败")
	}
	return res.RowsAffected, nil
}
