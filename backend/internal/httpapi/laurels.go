package httpapi

import (
	"net/http"

	"github.com/YtMour/ApexNexus/backend/internal/service"
	"github.com/gin-gonic/gin"
)

func (h *playerHandler) laurels(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	awards, err := h.svc.PlayerLaurels(id)
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, awards)
}

func (h *playerHandler) laurelReview(c *gin.Context) {
	items, err := h.svc.AdminLaurels(currentUser(c))
	if err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, gin.H{"items": items})
}

func (h *playerHandler) adjustLaurel(c *gin.Context) {
	id, ok := pathID(c, "id")
	if !ok {
		return
	}
	var input service.LaurelAdjustment
	if !bindJSON(c, &input) {
		return
	}
	if err := h.svc.AdjustLaurel(currentUser(c), id, input); err != nil {
		respondError(c, err)
		return
	}
	respondOK(c, http.StatusOK, gin.H{"ok": true})
}
