package service

// 波 P138 社区专属赛事密码：锁桩 / 403 / 错密码 / 对密码发 token /
// token 读详情 / 管理员绕行 / 列表锁标 / 清密码恢复——全走公开方法。

import (
	"testing"
	"time"

	"github.com/YtMour/ApexNexus/backend/internal/model"
	"github.com/google/uuid"
)

func TestTournamentAccessPassword(t *testing.T) {
	f := epDeletionFixture(t)
	id := uuid.NewString()
	published := time.Now().UTC()
	tour := model.Tournament{
		ID: id, Slug: "community-gate", Title: "社区专属测试赛", CreatedBy: f.admin.ID,
		Format: model.FormatPoints, Mode: model.ModeBattleRoyale, Status: model.TStatusRegistering,
		StartsAt: time.Now().Add(72 * time.Hour), MaxTeams: 20,
		// P23 名单公布闸：不公布时公开详情 views 恒 nil——解锁测试拿它当锚。
		RosterPublishedAt: &published,
	}
	f.must(f.DB.Create(&tour).Error)
	f.must(f.DB.Model(&tour).Update("access_password", "apex2026").Error)
	// 一支已确认报名的队——解锁后的「完整详情」拿它当锚：regs 非空，
	// 锁桩的 regs 恒 nil，两个形态不会混。
	captain := f.user(0)
	team := model.Team{ID: uuid.NewString(), Name: "专属测试队", Tag: "GATE", CaptainID: captain.ID}
	f.must(f.DB.Create(&team).Error)
	f.must(f.DB.Create(&model.Registration{ID: uuid.NewString(), TournamentID: id, TeamID: team.ID,
		Roster: []model.RosterEntry{{UserID: captain.ID}}, Status: model.RegConfirmed}).Error)

	// ① 无 token：锁桩——Locked + regs nil + 冠军 / 奖励 / 房间码抹掉。
	view, regs, err := f.TournamentDetailFor(id, "", "")
	f.must(err)
	if !view.Locked || regs != nil {
		t.Fatalf("应回锁桩：locked=%v regs=%v", view.Locked, regs)
	}
	if view.Champion != nil || view.Rewards != nil || view.RoomCodeUnlocked || view.MyRegistration != nil {
		t.Fatal("锁桩应抹掉冠军 / 奖励 / 房间码 / 我的报名")
	}

	// ② 读端点 403。
	if _, err := f.TournamentStandingsFor(id, "", ""); AsAppError(err).Status != 403 {
		t.Fatalf("积分榜应 403，got %v", err)
	}
	if _, err := f.PublicRegistrationsFor(id, "", ""); AsAppError(err).Status != 403 {
		t.Fatalf("报名应 403，got %v", err)
	}
	if _, err := f.ListMatchesFor(id, "", ""); AsAppError(err).Status != 403 {
		t.Fatalf("对局应 403，got %v", err)
	}
	if _, err := f.EloStandingsFor(id, "", ""); AsAppError(err).Status != 403 {
		t.Fatalf("选手水平应 403，got %v", err)
	}

	// ③ 错密码 403，没设密码的赛 400。
	if _, _, _, err := f.UnlockTournament(id, "apex2027"); AsAppError(err).Status != 403 {
		t.Fatalf("错密码应 403，got %v", err)
	}
	plain := uuid.NewString()
	f.must(f.DB.Create(&model.Tournament{ID: plain, Slug: "plain-gate", Title: "无密码赛", CreatedBy: f.admin.ID,
		Format: model.FormatPoints, Mode: model.ModeBattleRoyale, Status: model.TStatusRegistering,
		StartsAt: time.Now().Add(72 * time.Hour), MaxTeams: 20}).Error)
	if _, _, _, err := f.UnlockTournament(plain, "x"); AsAppError(err).Status != 400 {
		t.Fatalf("没设密码应 400，got %v", err)
	}

	// ④ 对密码：token + 完整详情（regs 带着那支已确认的队）。
token, unlocked, unregs, err := f.UnlockTournament(id, " apex2026 ")
	f.must(err)
	// ④′ 波 P145：开闸视图的 Locked 是门禁标志——开闸后恒 false。
	if token == "" || unlocked.Locked || len(unregs) != 1 {
		t.Fatalf("解锁应回 token + 开闸视图：token=%q locked=%v regs=%v", token, unlocked.Locked, unregs)
	}

	// ⑤ token 读详情 / 读端点放行。
	view2, regs2, err := f.TournamentDetailFor(id, "", token)
	f.must(err)
	if len(regs2) != 1 {
		t.Fatal("token 详情应带那支已确认的队")
	}
	if _, err := f.TournamentStandingsFor(id, "", token); err != nil {
		t.Fatalf("token 积分榜应放行：%v", err)
	}

	// ⑥ 管理员绕行（无 token）。
	view3, regs3, err := f.TournamentDetailFor(id, f.admin.ID, "")
	f.must(err)
	if regs3 == nil {
		t.Fatal("管理员应直接看到完整详情")
	}
	_ = view2
	_ = view3

	// ⑦ 列表锁标。
	items, _, err := f.ListTournamentsPage("", "", "", 0, 0)
	f.must(err)
	locked := 0
	for _, item := range items {
		if item.ID == id {
			if !item.Locked {
				t.Fatal("列表应带锁标")
			}
			locked++
		}
	}
	if locked != 1 {
		t.Fatalf("列表应含一场锁定赛，got %d", locked)
	}

	// ⑦ 零报名 + token（波 P145）：开闸路径显式抹锁标——零报名时全视图
	// regs 是 nil，不抹标就和锁桩同形，前端门禁不撤（生产猎杀培训杯）。
	gate7 := uuid.NewString()
	f.must(f.DB.Create(&model.Tournament{ID: gate7, Slug: "empty-gate", Title: "零报名专属杯", CreatedBy: f.admin.ID,
		Format: model.FormatPoints, Mode: model.ModeBattleRoyale, Status: model.TStatusRegistering,
		StartsAt: time.Now().Add(72 * time.Hour), MaxTeams: 20, RosterPublishedAt: &published}).Error)
	f.must(f.DB.Model(&model.Tournament{}).Where("id = ?", gate7).Update("access_password", "apex2026").Error)
	tok7, _, _, err7 := f.UnlockTournament(gate7, "apex2026")
	f.must(err7)
	v7, r7, e7 := f.TournamentDetailFor(gate7, "", tok7)
	f.must(e7)
	if len(r7) != 0 {
		t.Fatalf("零报名 regs 应空，got %v", r7)
	}
	if v7.Locked {
		t.Fatal("开闸 + 零报名应抹锁标：前端门禁吃 locked 标志")
	}
	// ⑧ 清密码恢复公开。
	empty := ""
	if _, err := f.UpdateTournament(f.admin.ID, id, TournamentPatch{AccessPassword: &empty}); err != nil {
		t.Fatal(err)
	}
	view4, regs4, err := f.TournamentDetailFor(id, "", "")
	f.must(err)
	if regs4 == nil || view4.Locked {
		t.Fatal("清密码后应回完整详情且无锁标")
	}
}

