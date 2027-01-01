package service

import (
	"testing"
	"time"

	"github.com/YtMour/ApexNexus/backend/internal/model"
)

// 办赛申请侧同样只测纯校验逻辑，不碰数据库。

func TestNormalizeApplicationTitle(t *testing.T) {
	if _, err := normalizeApplicationTitle("   "); err == nil {
		t.Fatal("blank title should be rejected")
	}
	if _, err := normalizeApplicationTitle("abc"); err == nil {
		t.Fatal("3 characters should be rejected")
	}
	got, err := normalizeApplicationTitle("  Nexus 周末社区赛  ")
	if err != nil {
		t.Fatalf("valid title rejected: %v", err)
	}
	if got != "Nexus 周末社区赛" {
		t.Fatalf("title not trimmed: %q", got)
	}
	long := make([]rune, applicationTitleMax+1)
	for i := range long {
		long[i] = '赛'
	}
	if _, err := normalizeApplicationTitle(string(long)); err == nil {
		t.Fatal("over-long title should be rejected")
	}
}

func TestNormalizeApplicationFormat(t *testing.T) {
	cases := map[string]model.Format{
		"":               model.FormatPoints,
		"points":         model.FormatPoints,
		"  MATCH_POINT ": model.FormatMatchPoint,
		"match_point":    model.FormatMatchPoint,
	}
	for raw, want := range cases {
		got, err := normalizeApplicationFormat(raw)
		if err != nil {
			t.Fatalf("%q rejected: %v", raw, err)
		}
		if got != want {
			t.Fatalf("%q → %q, want %q", raw, got, want)
		}
	}
	if _, err := normalizeApplicationFormat("battle_royale"); err == nil {
		t.Fatal("unknown format should be rejected")
	}
}

func TestNormalizeApplicationMaxTeams(t *testing.T) {
	if got, err := normalizeApplicationMaxTeams(0); err != nil || got != applicationMaxTeamsDefault {
		t.Fatalf("zero should fall back to default, got %d err %v", got, err)
	}
	if _, err := normalizeApplicationMaxTeams(1); err == nil {
		t.Fatal("1 team should be rejected")
	}
	// 波 P145：办赛申请也走大逃杀口径，上限跟着放到 400。
	if _, err := normalizeApplicationMaxTeams(401); err == nil {
		t.Fatal("401 teams should be rejected")
	}
	if got, err := normalizeApplicationMaxTeams(20); err != nil || got != 20 {
		t.Fatalf("20 should pass, got %d err %v", got, err)
	}
	if got, err := normalizeApplicationMaxTeams(320); err != nil || got != 320 {
		t.Fatalf("320 should pass, got %d err %v", got, err)
	}
}

func TestNormalizeApplicationScheduledAt(t *testing.T) {
	if _, err := normalizeApplicationScheduledAt(time.Time{}); err == nil {
		t.Fatal("zero time should be rejected")
	}
	if _, err := normalizeApplicationScheduledAt(time.Now().Add(time.Minute)); err == nil {
		t.Fatal("time within lead window should be rejected")
	}
	at := time.Now().Add(48 * time.Hour)
	got, err := normalizeApplicationScheduledAt(at)
	if err != nil {
		t.Fatalf("future time rejected: %v", err)
	}
	if got.Location() != time.UTC {
		t.Fatalf("scheduled_at should be normalized to UTC, got %s", got.Location())
	}
}

func TestApplicationStatusFilters(t *testing.T) {
	for _, raw := range []string{"approved", "REJECTED", " approved "} {
		if _, err := normalizeApplicationReviewResult(raw); err != nil {
			t.Fatalf("%q should be a valid review result: %v", raw, err)
		}
	}
	if _, err := normalizeApplicationReviewResult("pending"); err == nil {
		t.Fatal("pending is not a review result")
	}
	if _, err := normalizeApplicationReviewResult(""); err == nil {
		t.Fatal("empty review result should be rejected")
	}

	if _, has, err := applicationStatusFilter("all"); err != nil || has {
		t.Fatalf("all should mean no filter, got has=%v err=%v", has, err)
	}
	if status, has, err := applicationStatusFilter("pending"); err != nil || !has || status != model.ApplicationPending {
		t.Fatalf("pending filter broken: %v %v %v", status, has, err)
	}
	if _, _, err := applicationStatusFilter("archived"); err == nil {
		t.Fatal("unknown status should be rejected")
	}
}
