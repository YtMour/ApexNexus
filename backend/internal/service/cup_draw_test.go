package service

// 波 P145.7：海选分房抽签。发牌逻辑是纯函数，随机源注入。

import (
	"fmt"
	"math/rand"
	"testing"
	"time"
)

func cupDrawFixture(n int) []cupDrawItem {
	base := time.Date(2027, 1, 1, 12, 0, 0, 0, time.UTC)
	out := make([]cupDrawItem, 0, n)
	for i := 0; i < n; i++ {
		out = append(out, cupDrawItem{
			EntryID:  fmt.Sprintf("e%03d", i),
			TeamID:   fmt.Sprintf("t%03d", i),
			TeamName: fmt.Sprintf("队%03d", i),
			At:       base.Add(time.Duration(i) * time.Minute), // 报名顺序 = i
		})
	}
	return out
}

// cupDrawRooms 造一天 4 房 / 两天 8 房，每房 20 队。
func cupDrawRooms(days, perDay, cap int) []cupDrawRoom {
	out := []cupDrawRoom{}
	for d := 0; d < days; d++ {
		for r := 0; r < perDay; r++ {
			out = append(out, cupDrawRoom{
				TournamentID: fmt.Sprintf("day%d-room%d", d, r),
				Title:        fmt.Sprintf("海选 第%d天 %c房", d+1, 'A'+r),
				Stage:        fmt.Sprintf("海选 · 第%d天 · %c房", d+1, 'A'+r),
				Day:          fmt.Sprintf("2027-01-%02d", 8+d),
				Capacity:     cap,
			})
		}
	}
	return out
}

func TestCupDealRooms按天切块均衡落房(t *testing.T) {
	items := cupDrawFixture(160)
	rooms := cupDrawRooms(2, 4, 20) // 8 房 × 20 = 160
	places, overflow := cupDealRooms(items, rooms, rand.New(rand.NewSource(7)))
	if len(overflow) != 0 {
		t.Errorf("超员 %d 支，160 队正好填满 8 房", len(overflow))
	}
	if len(places) != 160 {
		t.Fatalf("落位 %d，要 160", len(places))
	}
	perRoom := map[string]int{}
	for _, p := range places {
		perRoom[p.Room.TournamentID]++
	}
	for id, n := range perRoom {
		if n != 20 {
			t.Errorf("房 %s 落了 %d 队，要 20", id, n)
		}
	}
}

func TestCupDealRooms报名顺序决定进哪天(t *testing.T) {
	items := cupDrawFixture(160)
	rooms := cupDrawRooms(2, 4, 20)
	places, _ := cupDealRooms(items, rooms, rand.New(rand.NewSource(7)))
	day1 := map[string]bool{}
	for _, p := range places {
		if p.Room.Day == "2027-01-08" {
			day1[p.Item.TeamID] = true
		}
	}
	if len(day1) != 80 {
		t.Fatalf("第 1 天 %d 支，要 80", len(day1))
	}
	// 前 80 报名的必须全在第 1 天——洗牌只在块内发生，跨天不串。
	for i := 0; i < 80; i++ {
		id := fmt.Sprintf("t%03d", i)
		if !day1[id] {
			t.Errorf("%s 报名第 %d 位，却不在第 1 天", id, i+1)
		}
	}
}

func TestCupDealRooms块内确实洗了牌(t *testing.T) {
	items := cupDrawFixture(80)
	rooms := cupDrawRooms(1, 4, 20)
	places, _ := cupDealRooms(items, rooms, rand.New(rand.NewSource(42)))
	// 不洗牌的话 A 房就是报名前 20 名；洗了就该有前 20 之外的队进来。
	aRoom := map[string]bool{}
	for _, p := range places {
		if p.Room.TournamentID == "day0-room0" { // 第 1 天 A 房
			aRoom[p.Item.TeamID] = true
		}
	}
	if len(aRoom) != 20 {
		t.Fatalf("A 房 %d 支，要 20", len(aRoom))
	}
	inFirst20 := 0
	for i := 0; i < 20; i++ {
		if aRoom[fmt.Sprintf("t%03d", i)] {
			inFirst20++
		}
	}
	if inFirst20 == 20 {
		t.Error("A 房正好是报名前 20——牌没洗，还是按报名顺序硬排")
	}
}

func TestCupDealRooms同种子可复现(t *testing.T) {
	items := cupDrawFixture(160)
	rooms := cupDrawRooms(2, 4, 20)
	a, _ := cupDealRooms(items, rooms, rand.New(rand.NewSource(11)))
	b, _ := cupDealRooms(items, rooms, rand.New(rand.NewSource(11)))
	if len(a) != len(b) {
		t.Fatalf("两次落位数不同：%d vs %d", len(a), len(b))
	}
	for i := range a {
		if a[i].Room.TournamentID != b[i].Room.TournamentID || a[i].Item.TeamID != b[i].Item.TeamID {
			t.Fatalf("第 %d 位分房不同——同种子没复现", i)
		}
	}
	c, _ := cupDealRooms(items, rooms, rand.New(rand.NewSource(12)))
	same := 0
	for i := range a {
		if a[i].Item.TeamID == c[i].Item.TeamID && a[i].Room.TournamentID == c[i].Room.TournamentID {
			same++
		}
	}
	if same > len(a)/2 {
		t.Errorf("换种子后还有 %d 位没变——随机源没生效", same)
	}
}

func TestCupDealRooms超员落overflow(t *testing.T) {
	items := cupDrawFixture(90)
	rooms := cupDrawRooms(1, 4, 20) // 80 个位置
	places, overflow := cupDealRooms(items, rooms, rand.New(rand.NewSource(3)))
	if len(places) != 80 {
		t.Errorf("落位 %d，要 80", len(places))
	}
	if len(overflow) != 10 {
		t.Fatalf("超员 %d 支，要 10", len(overflow))
	}
	// 超员必须是报名最晚的那 10 支（t080–t089）。
	seen := map[string]bool{}
	for _, it := range overflow {
		seen[it.TeamID] = true
		if it.TeamID < "t080" {
			t.Errorf("超员里混进 %s——该是报名最晚的 10 支", it.TeamID)
		}
	}
	if len(seen) != 10 {
		t.Errorf("超员去重后 %d 支，要 10", len(seen))
	}
}

func TestCupDealRooms空房空队列不炸(t *testing.T) {
	if p, o := cupDealRooms(nil, nil, nil); len(p) != 0 || len(o) != 0 {
		t.Error("全空该回空")
	}
	rooms := cupDrawRooms(1, 4, 20)
	p, o := cupDealRooms(cupDrawFixture(5), rooms, nil)
	if len(p) != 5 || len(o) != 0 {
		t.Errorf("5 队进 4 房：落位 %d 超员 %d，要 5 / 0", len(p), len(o))
	}
	p2, o2 := cupDealRooms(cupDrawFixture(5), nil, nil)
	if len(p2) != 0 || len(o2) != 5 {
		t.Errorf("没房可发：落位 %d 超员 %d，要 0 / 5", len(p2), len(o2))
	}
}

func TestCupDealRooms房容量不齐也填得满(t *testing.T) {
	rooms := []cupDrawRoom{
		{TournamentID: "r1", Day: "2027-01-08", Capacity: 20},
		{TournamentID: "r2", Day: "2027-01-08", Capacity: 15}, // 有一房没满编
	}
	places, overflow := cupDealRooms(cupDrawFixture(40), rooms, rand.New(rand.NewSource(5)))
	if len(places) != 35 {
		t.Errorf("落位 %d，要 35", len(places))
	}
	if len(overflow) != 5 {
		t.Errorf("超员 %d，要 5", len(overflow))
	}
}

// 波 P145.8：响应组装的回归。
//
// 本地冒烟抓到的 bug——原来 roomIdx 存的是 &result.Rooms[i] 指针，
// append 扩容之后前几个指针指进被丢弃的旧数组，落位写进孤儿内存：
// Placed 报 12、每房 teams 全 0，接口 200 无声无息。
// 房数刻意开到 10 个（远超 slice 初始容量），扩容必然发生。
func TestCupDrawResult落位摊进对应房(t *testing.T) {
	rooms := cupDrawRooms(3, 4, 20) // 12 个房
	items := cupDrawFixture(120)
	places, overflow := cupDealRooms(items, rooms, rand.New(rand.NewSource(21)))
	rank := map[string]int{}
	for i, it := range items {
		rank[it.TeamID] = i + 1
	}
	res := cupDrawResult("worlds-edge", CupStageQual, rooms, places, overflow, rank,
		CupDrawInput{DryRun: true}, 21, len(items), 0)

	if res.Placed != len(places) {
		t.Errorf("Placed = %d，落位 %d", res.Placed, len(places))
	}
	sum := 0
	for _, r := range res.Rooms {
		sum += len(r.Teams)
	}
	if sum != len(places) {
		t.Fatalf("各房 teams 合计 %d，落位 %d——指针指进了被扩容丢弃的数组", sum, len(places))
	}
	if len(res.Rooms) != len(rooms) {
		t.Errorf("房数 %d，要 %d", len(res.Rooms), len(rooms))
	}
	// 每个落位都得落在同名的房里，且房不超容量。
	byID := map[string]int{}
	for i, r := range res.Rooms {
		byID[r.TournamentID] = i
		for _, team := range r.Teams {
			if team.Queue <= 0 {
				t.Errorf("房 %s 里的 %s 没带报名位次", r.TournamentID, team.TeamName)
			}
		}
		if len(r.Teams) > r.Capacity {
			t.Errorf("房 %s 落了 %d 队，超容量 %d", r.Title, len(r.Teams), r.Capacity)
		}
	}
	for _, p := range places {
		i, ok := byID[p.Room.TournamentID]
		if !ok {
			t.Fatalf("落位指向不存在的房 %s", p.Room.TournamentID)
		}
		_ = i
	}
	if sum+len(overflow) != len(items) {
		t.Errorf("落位 %d + 超员 %d ≠ 队列 %d", sum, len(overflow), len(items))
	}
}

// 波 P146：队少于一天容量时要摊开，不是顺着房挨个塞满。
//
// 21 队进 4 房 × 20：顺着填是 20 / 1 / 0 / 0，抢最多容量的是 6 / 5 / 5 / 5。
func TestCupDealRooms队少也摊得开(t *testing.T) {
	items := cupDrawFixture(21)
	rooms := cupDrawRooms(1, 4, 20)
	places, overflow := cupDealRooms(items, rooms, rand.New(rand.NewSource(31)))
	if len(places) != 21 || len(overflow) != 0 {
		t.Fatalf("落位 %d 超员 %d，要 21 / 0", len(places), len(overflow))
	}
	perRoom := map[string]int{}
	for _, p := range places {
		perRoom[p.Room.TournamentID]++
	}
	max, min := 0, 999
	for _, r := range rooms {
		n := perRoom[r.TournamentID]
		if n > max {
			max = n
		}
		if n < min {
			min = n
		}
	}
	if max-min > 1 {
		t.Errorf("房数分布最大 %d 最小 %d，差超过 1——没摊开", max, min)
	}
	if max > 6 {
		t.Errorf("最满的房 %d 队，21 队摊 4 房不该超过 6", max)
	}
}

// 波 P147.3：抽签队列的判据看**审核态**不看名额态。
//
// adminRegisterTeam 对官方战队赛且名单未公布的赛事一律落 status=pending
// （波 P23「参赛名单手勾正选再公布」那道闸），审核态另记 reviewStatus=approved。
// 按名额态判就把这 16 支审核过了的队整段挡在门外——审计器抓出来的就是这个。
func TestCupDrawBlock看审核态(t *testing.T) {
	type row = struct {
		TeamID       string
		CreatedAt    time.Time
		Status       string
		ReviewStatus string
	}
	mk := func(status, review string) row {
		return row{TeamID: "t1", Status: status, ReviewStatus: review}
	}
	cases := []struct {
		name  string
		r     row
		block bool
	}{
		{"审过且占了位", mk("confirmed", "approved"), false},
		{"审过但等名单公布", mk("pending", "approved"), false},
		{"审过但在候补", mk("waitlist", "approved"), false},
		{"还在审核中", mk("pending", "pending"), true},
		{"被退回补材料", mk("pending", "info_requested"), true},
		{"审核被退回", mk("pending", "rejected"), true},
		{"审过又退赛", mk("withdrawn", "approved"), true},
		{"审过又取消资格", mk("disqualified", "approved"), true},
		{"没开闸的历史数据已确认", mk("confirmed", ""), false},
		{"没开闸的历史数据在候补", mk("waitlist", ""), false},
		{"开了闸却没审核态且没占位", mk("pending", ""), true},
	}
	for _, c := range cases {
		_, blocked := cupDrawBlock(c.r)
		if blocked != c.block {
			t.Errorf("%s：blocked = %v，要 %v", c.name, blocked, c.block)
		}
	}
}
