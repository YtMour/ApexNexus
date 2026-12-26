package service

import "fmt"

/* ------------------------------------------------------------------
 * 慢查询可观测（波 P47）
 *
 * pg_stat_statements 是 PG 自带的语句级统计：归一化指纹 + 调用次数 +
 * 总/平均耗时 + 返回行数。后台面板按 total_exec_time 倒序取 top-N，
 * 运营/开发一眼看到「这个库时间都花在哪」。
 *
 * 两个工程口径：
 *   1. 扩展要 shared_preload_libraries 预加载 + CREATE EXTENSION 才有
 *      视图——生产/开发没装时端点不能 500，回 enabled=false 优雅降级。
 *   2. 统计自身也进统计（查 pg_stat_statements 的语句会被记进去）——
 *      过滤掉，免得面板里全是面板自己的查询。
 * ------------------------------------------------------------------ */

// SlowQueryRow 慢查询面板一行。
type SlowQueryRow struct {
	QueryID     int64   `json:"queryId"`
	Calls       int64   `json:"calls"`
	TotalExecMs float64 `json:"totalExecMs"`
	MeanExecMs  float64 `json:"meanExecMs"`
	Rows        int64   `json:"rows"`
	Query       string  `json:"query"`
}

// TopSlowQueries pg_stat_statements top-N（总耗时倒序）。
// 第二个返回值 = 扩展是否可用；不可用时 items 为空、enabled=false。
func (s *Service) TopSlowQueries(limit int) ([]SlowQueryRow, bool, error) {
	var extCount int64
	if err := s.DB.Raw("SELECT count(*) FROM pg_extension WHERE extname = 'pg_stat_statements'").
		Scan(&extCount).Error; err != nil {
		return nil, false, fmt.Errorf("探测 pg_stat_statements: %w", err)
	}
	if extCount == 0 {
		return nil, false, nil
	}
	if limit <= 0 || limit > 100 {
		limit = 20
	}
	rows := make([]SlowQueryRow, 0, limit)
	// query 截 500 字符：归一化指纹一般不长，截断防个别巨句撑爆面板。
	// PG16 起 pg_stat_statements 列名 queries→calls（14 及以前是 queries）。
	if err := s.DB.Raw(`SELECT queryid, calls, total_exec_time, mean_exec_time, rows,
		left(query, 500) AS query
		FROM pg_stat_statements
		WHERE queryid IS NOT NULL
		  AND query NOT ILIKE '%pg_stat_statements%'
		ORDER BY total_exec_time DESC
		LIMIT ?`, limit).Scan(&rows).Error; err != nil {
		return nil, false, fmt.Errorf("慢查询 top-N: %w", err)
	}
	return rows, true, nil
}
