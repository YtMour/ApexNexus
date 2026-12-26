package service

import (
	"testing"
	"time"

	"github.com/google/uuid"
)

/* 波 P59：通知缓存键形回归。

   P58 抓到的 bug：读侧键是 nlist:<uid>:<limit>（带 limit 后缀），
   失效侧删的是 nlist:<uid>——键形不一致，列表缓存从未真正失效，
   全靠 5s TTL 兜底。本测试把键形钉死：

   1. 失效必须删掉带 limit 后缀的列表键（前缀删）。
   2. 前缀删不得误伤兄弟用户（UUID 定长 + 前缀带冒号）。

   同包构造 Cache（rdb = nil → Enabled() false → 失效走 local 路径），
   不需要 Redis。 */

func TestNotificationCacheKeyShape(t *testing.T) {
	c := &Cache{
		prefix:    cacheKeyPrefix,
		opTimeout: cacheOpTimeout,
		local:     newLocalCache(time.Minute),
		now:       time.Now,
	}
	svc := &Service{Cache: c}
	uid := uuid.NewString()
	brother := uuid.NewString()
	now := time.Now()

	// 读侧键形：列表带 limit 后缀，未读不带。
	c.local.put(notifNSList+":"+uid+":20", []byte(`[1]`), now)
	c.local.put(notifNSUnread+":"+uid, []byte(`1`), now)
	// 兄弟用户——前缀删不能越界。
	c.local.put(notifNSList+":"+brother+":20", []byte(`[2]`), now)

	svc.InvalidateNotifications(uid)

	if _, ok := c.local.get(notifNSList+":"+uid+":20", now); ok {
		t.Fatal("nlist:<uid>:20 仍在——读侧带 limit 后缀，失效侧删的是别的键（P58 同款错配回归）")
	}
	if _, ok := c.local.get(notifNSUnread+":"+uid, now); ok {
		t.Fatal("nunread:<uid> 仍在")
	}
	if _, ok := c.local.get(notifNSList+":"+brother+":20", now); !ok {
		t.Fatal("兄弟用户的列表键被误删——前缀越界")
	}
}
