# docs/ 文档索引

> 波 P33 文档审计（2026-12-23）后整理。现行文档随代码同步；带「归档」横幅的是
> 历史工作快照，按原样保留，计数以现行文档为准。

## 现行（随代码同步）

| 文档 | 内容 | 更新节奏 |
| --- | --- | --- |
| [PROJECT_SPEC.md](PROJECT_SPEC.md) | 立项与技术规格书（总纲） | 每个大波次 |
| [API.md](API.md) | API 契约（主体 + 版本增量日志） | 每个新接口 |
| [EP-API.md](EP-API.md) · [SHOP-API.md](SHOP-API.md) · [EP商城.md](EP商城.md) | EP 结算 / 商城接口 / 商城产品口径 | 契约变更时 |
| [PERMISSIONS.md](PERMISSIONS.md) | 权限矩阵审计（v12 快照 + 波 P33 补记） | 权限键变化时 |
| [SECURITY.md](SECURITY.md) | 威胁模型 / 限流 / 部署安全（v10 快照 + 补记） | 安全机制变化时 |
| [AUTO_UPDATE.md](AUTO_UPDATE.md) | 自更新运维手册（配 plans/AUTO_UPDATE_CONTRACT.md 冻结契约） | 协议变更时 |
| [DEPLOY.md](DEPLOY.md) | 部署指南（源码构建 / 镜像拉取双模式） | 部署形态变化时 |
| [CAPACITY.md](CAPACITY.md) | 容量规划与压测报告（2026-12-22 实测） | 压测时 |
| [APEX_FORMATS.md](APEX_FORMATS.md) | Apex 赛制与段位参考（设计依据） | 规则参数变化时 |
| [APEX_LIVEAPI.md](APEX_LIVEAPI.md) | 管理员连接 Apex、核对站内选点、按局推送与演练 | 房间操作变更时 |
| [APEX_LIVEAPI_DEPLOY.md](APEX_LIVEAPI_DEPLOY.md) | 维护者和部署助手的上线、验收与回退步骤 | 部署方式变更时 |
| [FONTS.md](FONTS.md) | 字体说明（阿里巴巴普惠体 3.0） | 字体变化时 |
| [PERFORMANCE.md](PERFORMANCE.md) | 性能基线与优化记录（2026-12-11 采集） | 基线重采时 |
| [VERSIONING.md](VERSIONING.md) | 版本节奏三条闸（波 P114 立）——patch 硬帽 .9 / minor 自动 / major 爸爸地盘，配 `tools/version-gate.mjs` | 改规矩时 |
| [CUP_FLOW.md](CUP_FLOW.md) | 杯赛全流程（报名 → 审核 → 抽签 → 一轨一轨到决赛）+ 缺口清单 + 十屏巡屏图 | 杯赛链路变更时 |
| [CUP_AUDIT.md](CUP_AUDIT.md) | 杯赛管线审计报告（`tools/cup-audit.mjs` 九组断言的输出） | 每次跑审计时覆盖 |
| `tools/cup-prod-audit.mjs` | 杯赛线上验收：不登录扒 chunk 对账演示串（波 P143.1）——杯页过 CupGate 白名单，访客 404 进不去 | 发版后 |
| [ROUTE.md](ROUTE.md) | 后续路线（活文档）——P115+ 候选波、每个 MINOR 的主题包、翻 MAJOR 36 的触发条件 | 每波滚动 |

## 归档（历史工作快照，头部带归档横幅）

| 文档 | 时点 | 内容 |
| --- | --- | --- |
| [ROADMAP.md](ROADMAP.md) | v3 | 产品路线图（五角色任务拆解） |
| [NEXT_ROUND.md](NEXT_ROUND.md) | v33 | 下一轮建议 14 项 |
| [ADMIN_ROADMAP.md](ADMIN_ROADMAP.md) | v12 | 后台管理评审与演进 |
| [PRODUCT_REVIEW.md](PRODUCT_REVIEW.md) | v10 | 产品体验双视角评审 |
| [PERF_V12.md](PERF_V12.md) | v12 | 性能与模块化评审 |
| [plans/](plans/) | 各波次 | 工作档：EVO 合并 / 主题恢复 / 体验路线 / 成绩布局（AUTO_UPDATE_CONTRACT.md 除外——它是活契约） |

## 站内内容

| 文档 | 内容 |
| --- | --- |
| [announcement-newcomer-guide.md](announcement-newcomer-guide.md) | 新手指南公告原文（已发布到站内） |
