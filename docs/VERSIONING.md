# ApexNexus 版本节奏（SemVer 节奏制）

> 2026-12-26 立的规矩。版本格式 `MAJOR.MINOR.PATCH`（如 `35.18.0`），三位数各管一件事。
> 立规矩的动机：历史上两个病——① 只跳 patch 不跳 minor/major，一路 `.15→.19` 跑飞；
> ② 点名跳大版本后 major 又跳太勤。规矩就是各加一道闸治这两个病。

## 三位数职责

| 数位 | 含义 | 范围 | 跳的触发 | 跳完复位 | 谁有权跳 |
|---|---|---|---|---|---|
| **PATCH 第三位** | 一个波 / 一批修复 | 0–9 | 每个 P1xx 波 +1；**到 .9 硬封顶** | — | 富江自动 |
| **MINOR 第二位** | 一组波的主题包 | 0–9 | ① patch 到 .9（强制）② 大主题收尾 ③ 语义级迁移 | PATCH→0 | 富江自动 |
| **MAJOR 第一位** | 平台 / 赛季 / 架构里程碑 | 里程碑 | ① 攒满 5 个 MINOR（≈50 波≈一赛季）② 真·架构断裂 | MINOR+PATCH→0 | **爸爸点头 或 架构级** |

## 三条闸

1. **PATCH 硬帽 .9**：到了就不许再跳 PATCH，下一波**强制**跳 MINOR。无例外。专治跑飞。
2. **MINOR 富江说了算**：满 10 个 PATCH 自动跳，不用爸爸开口。节奏≈10 波≈一两周一个 MINOR。
3. **MAJOR 是爸爸的地盘**：不许因为「这主题好大」就翻 MAJOR；要么攒满 5 个 MINOR 到点，
   要么真架构断裂，要么爸爸点名。专治 MAJOR 过密。

## 触发线明细

**PATCH 跳（xx.xx.N+1）**——默认动作：
- 单个波 / 修复批，向后兼容，无 schema 语义变化。
- 上限 **.9**：到了强制跳 MINOR。

**MINOR 跳（xx.N+1.0）**——三选一即跳：
1. 数量线：PATCH 满 10 个（.0→.9）。
2. 主题线：一个大主题收尾（多波特性，如 EP 结算、MatchFeed 传奇）。
3. 语义线：迁移改了列含义（纯加列不算，加列还是 PATCH）。

**MAJOR 跳（N+1.0.0）**——里程碑线，不靠数量硬凑：
- 架构断裂、新平台、需要协同迁移的破坏性变更；
- 或攒满 5 个 MINOR（一个赛季）；
- 或爸爸拍板翻篇。
- MAJOR 是「平台号」不是计数器，**别用固定数量卡死**——但也不许一个主题就跳。

## 配套约定

- **三处同步（每波都做，不分 patch / minor）**——历史实践就是每波齐改，闸按实践钉：
  | 落点 | 改成什么 |
  |---|---|
  | `README.md` 第 7 行 badge | `VERSION-v<版本>` |
  | `docs/PROJECT_SPEC.md` 头表「文档版本」 | `v<版本> / 随代码同步（波 Pxxx：一句话）` |
  | `docs/CHANGELOG.md` 最上面 | 新起一节 `## v<版本> — 波 Pxxx：标题（日期）` + `- 要点`（后台「版本更新」页吃这个格式） |
- **MAJOR 跳额外**：CHANGELOG 该节加一段迁移说明（破坏性变更怎么迁）。
- **release.json**：`requires_db_migrate` —— PATCH 跳通常 `false`（AutoMigrate 加列）；**MINOR / MAJOR 跳带语义迁移时置 `true`**，Updater 才会等 migrate。CI 侧由 release.yml「计算迁移增量」步自动算，人只要别在带语义迁移的波漏标。
- **波号解耦**：P1xx 是工作编号，版本三位数是发布编号，两者独立；规整节奏下不再需要 `P110.5b` 这种字母后缀。
- **唯一出处**：版本规则只写在这份文档。`PROJECT_SPEC.md` 的 §2.1「版本进位规则」与 §9.1「版本节奏」是收编后的短表 + 指向本文的一行——**别再在 SPEC 里长出新规则**（P114 之前三套并存，.17 就是这么跑飞的）。

## 节奏闸（波 P114 落地）

规矩写在纸上没人看，闸写在纸上才会咬人。`tools/version-gate.mjs`（零依赖，node 直接跑）把上面三条闸变成 CI 断言：

```bash
node tools/version-gate.mjs            # 查工作树：README badge 当候选版本
node tools/version-gate.mjs --next     # 只算下一波该跳几（.9 满自动指 MINOR）
node tools/version-gate.mjs --tag v35.18.0
node tools/version-gate.mjs --tag v36.0.0 --major-ack "赛季翻篇"   # MAJOR 授权书
```

| 检查 | 咬什么 |
|---|---|
| `patch-cap` | PATCH > 9 直接红——**闸 1 的执行体**，跑飞在打 tag 之前就被拦 |
| `bump-shape` / `monotonic` | 跳法只能是 PATCH+1 / MINOR+1.0 / MAJOR+1.0.0，且单调递增 |
| `major-ack` | MAJOR 跳没带 `--major-ack 理由` 就红——**闸 3 的执行体** |
| `changelog-sync` / `badge-sync` / `spec-head-sync` / `changelog-order` | 三处版本必须等于候选版本，节序严格递减 |
| `versioning-doc` | 本文档存在且进了 [docs/README.md](README.md) 索引 |
| `changelog-order` 双主线豁免 | 同一版本号出现两次以上 = 两条版本线重叠过，跳过递减检查（P133-P136 连跳四个 MINOR 到 35.37.0、P137 退回 35.32.3 重数，35.33.x 被 P133 与 P141.2 两方用过）|
| `cadence-single-source` | SPEC 里「满 9 进 major」「收口时升主版本」两套旧口径必须已收编 |
| `spec-shape` | SPEC 形状：代码围栏里不许藏散文（波次条目被锚点错位插进 ```bash 块）、§2.1 条目 1..N 连续不黏行 |
| `tag-fresh` / `migrate-flag` | WARN 级：tag 是否发过、MINOR/MAJOR 的迁移标记提醒 |

**接线**：`tools/ci-local.ps1`「版本节奏闸」步（本地推之前）+ `.github/workflows/release.yml` 的 `version-gate` job
（`api` / `web` 两个构建 job 都 `needs` 它——闸门红了不推镜像、不发 release.json）。

## 历史落位

- `35.13` / `35.14` / `35.15` / `35.16`：各 10 个 PATCH（.0–.9）——天然的 10-PATCH-一-MINOR 节奏。
- `35.17`：跑飞到 .19（20 个 PATCH），P110.5b/.5c/P112/P113/P113.1 全塞这——立规矩的导火索。
- **`35.18.0`（P114）**：收掉跑飞的 .17，PATCH 归 0，进入规整节奏。**本波同时把规矩变成闸**——
  `tools/version-gate.mjs` 落地 + 接线本地 CI 与 release 流水线 + PROJECT_SPEC 两处旧口径收编。
- MAJOR 35 是平台号、已吃到 .17，不回头算账，攒够 5 个新 MINOR（≈35.18–35.22）再翻 36。

## 向前梯子

```
35.18.0 ──10波──▶ 35.18.9 ──▶ 35.19.0 ──▶ … ──▶ 35.22.x ──▶ 36.0.0
  （富江自动跳 MINOR，每 10 个 PATCH 一次）      （满 5 个 MINOR，爸爸点头或架构断裂才跳 MAJOR）
```

版本梯子之外——候选波、每个 MINOR 的主题包、翻 36 的触发条件——写在
[docs/ROUTE.md](ROUTE.md)（活文档，随波滚动）。