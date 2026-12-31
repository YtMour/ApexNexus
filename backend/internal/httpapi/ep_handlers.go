package httpapi

import (
	"net/http"
	"strconv"
	"strings"

	"github.com/YtMour/ApexNexus/backend/internal/service"
	"github.com/gin-gonic/gin"
)

func splitCSV(raw string) []string {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	out := make([]string, 0, 4)
	for _, part := range strings.Split(raw, ",") {
		if s := strings.TrimSpace(part); s != "" {
			out = append(out, s)
		}
	}
	return out
}

func registerEPRoutes(api *gin.RouterGroup, svc *service.Service) {
	private := api.Group("", authRequired(svc), func(c *gin.Context) {
		c.Header("Cache-Control", "private, no-store")
		c.Next()
	})
	admin := private.Group("/admin/ep", func(c *gin.Context) {
		if !svc.CanManageEP(currentUser(c)) {
			respondError(c, service.Forbidden("无权管理 EP"))
			return
		}
		c.Next()
	})
	history := func(c *gin.Context) {
		actor := currentUser(c)
		userID := c.Param("id")
		if userID == "" {
			userID = actor.ID
		}
		w, err := svc.EPHistory(actor, userID, queryInt(c, "limit", 30), queryInt(c, "offset", 0))
		if err != nil {
			respondError(c, err)
			return
		}
		respondOK(c, http.StatusOK, w)
	}
	private.GET("/me/ep", history)
	private.GET("/me/ep/balance", func(c *gin.Context) {
		balance, err := svc.EPBalance(currentUser(c))
		if err != nil {
			respondError(c, err)
			return
		}
		respondOK(c, http.StatusOK, balance)
	})
	// 结算参数（波 P126）：名次段基础分 + 四个倍率 profile。bands / profiles
	// 一并返回，后台设置页不用自己抄一份标签和键名。
	admin.GET("/settings", func(c *gin.Context) {
		respondOK(c, http.StatusOK, gin.H{
			"setting":  svc.EPSettings(),
			"bands":    service.EPBandLabels,
			"profiles": service.EPMultiplierProfiles,
		})
	})
	admin.PUT("/settings", func(c *gin.Context) {
		var in service.EPSettingsInput
		if !bindJSON(c, &in) {
			return
		}
		row, err := svc.SaveEPSettings(currentUser(c), in)
		if err != nil {
			respondError(c, err)
			return
		}
		respondOK(c, http.StatusOK, gin.H{"setting": row})
	})
	admin.GET("/stats", func(c *gin.Context) {
		stats, err := svc.EPStats(currentUser(c))
		if err != nil {
			respondError(c, err)
			return
		}
		respondOK(c, http.StatusOK, stats)
	})
	// 波 P141：EP 记录子页——全站流水翻查 + 发放量审计。
	admin.GET("/records", func(c *gin.Context) {
		page, err := svc.EPRecords(currentUser(c), c.Query("q"), c.Query("tournamentId"), c.Query("userId"),
			queryInt(c, "limit", 50), queryInt(c, "offset", 0))
		if err != nil {
			respondError(c, err)
			return
		}
		respondOK(c, http.StatusOK, page)
	})
	admin.GET("/audit", func(c *gin.Context) {
		audit, err := svc.EPAudit(currentUser(c))
		if err != nil {
			respondError(c, err)
			return
		}
		respondOK(c, http.StatusOK, audit)
	})
	admin.GET("/users", func(c *gin.Context) {
		items, err := svc.FindEPUsers(currentUser(c), c.Query("q"))
		if err != nil {
			respondError(c, err)
			return
		}
		respondOK(c, http.StatusOK, gin.H{"items": items})
	})
	admin.GET("/users/:id", history)
	admin.POST("/adjust", func(c *gin.Context) {
		var in service.EPAdjustment
		if !bindJSON(c, &in) {
			return
		}
		w, err := svc.AdjustEP(currentUser(c), in)
		if err != nil {
			respondError(c, err)
			return
		}
		respondOK(c, http.StatusOK, w)
	})
	admin.GET("/tournaments", func(c *gin.Context) {
		items, err := svc.EPEvents(currentUser(c))
		if err != nil {
			respondError(c, err)
			return
		}
		respondOK(c, http.StatusOK, gin.H{"items": items})
	})
	admin.GET("/tournaments/:id/preview", func(c *gin.Context) {
		var rate *float64
		if raw, ok := c.GetQuery("multiplier"); ok {
			n, err := strconv.ParseFloat(raw, 64)
			if err != nil {
				respondError(c, service.BadRequest("请填写正确的 EP 倍率"))
				return
			}
			rate = &n
		}
		// 波 P128：waive=games:xx,rank:yy 跳过出场问题；ranks=队伍ID:名次 手工补排名。
		waive := splitCSV(c.Query("waive"))
		ranks := map[string]int{}
		for _, pair := range splitCSV(c.Query("ranks")) {
			team, raw, ok := strings.Cut(pair, ":")
			if !ok || team == "" {
				continue
			}
			n, err := strconv.Atoi(raw)
			if err != nil {
				respondError(c, service.BadRequest("手工补的最终排名要是整数"))
				return
			}
			ranks[team] = n
		}
		p, err := svc.PreviewEP(currentUser(c), c.Param("id"), rate, waive, ranks)
		if err != nil {
			respondError(c, err)
			return
		}
		respondOK(c, http.StatusOK, p)
	})
	admin.POST("/tournaments/:id/confirm", func(c *gin.Context) {
		var in service.EPConfirmation
		if !bindJSON(c, &in) {
			return
		}
		p, err := svc.ConfirmEP(currentUser(c), c.Param("id"), in)
		if err != nil {
			respondError(c, err)
			return
		}
		respondOK(c, http.StatusOK, p)
	})
}
