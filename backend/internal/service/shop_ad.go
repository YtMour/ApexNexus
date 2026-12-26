package service

import (
	"strings"
	"time"

	"github.com/YtMour/ApexNexus/backend/internal/model"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// 波 P111：站点小广告。与宣传位（shop_campaign.go）同构的三件套——validate +
// 品牌锁 + Save（乐观锁 + 审计）；读取按位置过滤，公开侧带品牌合约期传播。
// 曝光 beacon 复用品牌日聚合（RecordAdStat → RecordBrandStat），广告粒度
// 拆分留给 P112 品牌方自助再看。

func validateShopAd(c *model.ShopAd) error {
	c.Title = strings.TrimSpace(c.Title)
	c.ImageURL = strings.TrimSpace(c.ImageURL)
	c.LinkURL = strings.TrimSpace(c.LinkURL)
	c.Position = strings.TrimSpace(c.Position)
	if !shopSlug.MatchString(c.ID) || !shopSlug.MatchString(c.BrandID) {
		return BadRequest("请检查广告代号和品牌代号")
	}
	if !shopText(c.Title, 100) {
		return BadRequest("请填写广告标题（最多 100 字）")
	}
	if !shopURL(c.ImageURL, true) || !shopURL(c.LinkURL, false) {
		return BadRequest("请检查广告图和 HTTPS 跳转链接")
	}
	// Position 开放枚举：后端只校验非空 + 长度，前端 AdSlot 按已知位置渲染。
	if c.Position == "" || len(c.Position) > 32 {
		return BadRequest("请检查广告位置")
	}
	if c.StartsAt != nil && c.EndsAt != nil && !c.EndsAt.Truncate(time.Microsecond).After(c.StartsAt.Truncate(time.Microsecond)) {
		return BadRequest("广告结束时间必须晚于开始时间")
	}
	return nil
}

// checkShopAdBrand 锁关联品牌行：品牌被删/代号写错时广告保存失败。
func checkShopAdBrand(tx *gorm.DB, c *model.ShopAd) error {
	var b model.ShopBrand
	q := tx.Select("id").Clauses(clause.Locking{Strength: "SHARE"}).
		Where("id=?", c.BrandID).Limit(1).Find(&b)
	if q.Error != nil {
		return q.Error
	}
	if q.RowsAffected == 0 {
		return NotFound("请先创建该品牌")
	}
	return nil
}

func (s *Service) SaveShopAd(actor *model.User, in model.ShopAd) (*model.ShopAd, error) {
	if err := s.shopManager(actor); err != nil {
		return nil, err
	}
	if err := validateShopAd(&in); err != nil {
		return nil, err
	}
	err := s.DB.Transaction(func(tx *gorm.DB) error {
		var last model.ShopAd
		q := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id=?", in.ID).Limit(1).Find(&last)
		if q.Error != nil {
			return q.Error
		}
		if q.RowsAffected > 0 && !last.UpdatedAt.Equal(in.UpdatedAt.Truncate(time.Microsecond)) {
			return Conflict("广告刚刚更新，请刷新后再修改")
		}
		if err := checkShopAdBrand(tx, &in); err != nil {
			return err
		}
		in.CreatedAt = last.CreatedAt
		if q.RowsAffected == 0 {
			in.UpdatedAt = time.Time{}
			result := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&in)
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected == 0 {
				return Conflict("广告代号已被使用，请刷新")
			}
		} else if err := tx.Save(&in).Error; err != nil {
			return err
		}
		state := "停用"
		if in.Active {
			state = "启用"
		}
		return shopAudit(tx, actor, "ad.save", "ad", in.ID, state+" · "+in.Position+" · "+in.Title)
	})
	return &in, err
}

func (s *Service) DeleteShopAd(actor *model.User, id string) error {
	if err := s.shopManager(actor); err != nil {
		return err
	}
	id = strings.TrimSpace(id)
	if !shopSlug.MatchString(id) {
		return BadRequest("广告代号无效")
	}
	return s.DB.Transaction(func(tx *gorm.DB) error {
		var locked model.ShopAd
		q := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id=?", id).Limit(1).Find(&locked)
		if q.Error != nil {
			return q.Error
		}
		if q.RowsAffected == 0 {
			return NotFound("广告不存在")
		}
		if err := tx.Delete(&model.ShopAd{}, "id=?", id).Error; err != nil {
			return err
		}
		return shopAudit(tx, actor, "ad.delete", "ad", id, locked.Title)
	})
}

// ShopAds 公开读取广告位列表（?position= 过滤；空 position 返回全部）。
func (s *Service) ShopAds(position string) ([]model.ShopAd, error) {
	return shopAds(s.DB, false, shopNow(), position)
}

// shopAds 读取广告列表——includeHidden=false 时带品牌合约期传播 + 自身
// 合约期 + active 过滤（与 shopCampaigns 同构）；admin 侧 includeHidden 全量。
func shopAds(db *gorm.DB, includeHidden bool, now time.Time, position string) ([]model.ShopAd, error) {
	rows := []model.ShopAd{}
	q := db.Table("shop_ads a").Select("a.*").Order("a.position, a.sort, a.id")
	if position != "" {
		q = q.Where("a.position = ?", position)
	}
	if !includeHidden {
		q = q.Joins("JOIN shop_brands b ON b.id=a.brand_id AND b.active AND (b.starts_at IS NULL OR b.starts_at<=?) AND (b.ends_at IS NULL OR b.ends_at>?)", now, now).
			Where("a.active AND (a.starts_at IS NULL OR a.starts_at<=?) AND (a.ends_at IS NULL OR a.ends_at>?)", now, now)
	}
	err := q.Scan(&rows).Error
	return rows, err
}

// RecordAdStat 广告 beacon（波 P111）：view/click 计入关联品牌的日聚合——
// 复用 shop_brand_stat_dailies，品牌方只看品牌总量；广告粒度拆分 P112 再说。
func (s *Service) RecordAdStat(adID, kind string) error {
	if kind != "view" && kind != "click" {
		return BadRequest("曝光类型只能是 view 或 click")
	}
	var ad model.ShopAd
	q := s.DB.Select("id", "brand_id").Where("id=?", adID).Limit(1).Find(&ad)
	if q.Error != nil {
		return q.Error
	}
	if q.RowsAffected == 0 {
		return BadRequest("广告不存在")
	}
	return s.RecordBrandStat(ad.BrandID, kind)
}
