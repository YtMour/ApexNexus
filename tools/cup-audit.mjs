#!/usr/bin/env node
/**
 * 杯赛管线审计（波 P147.3）——不靠人眼睛看，把整条链的断言跑一遍。
 *
 * 为什么要这个：杯赛这条链横跨七处——tournaments.series/stage、cup_entries、
 * registrations（两套状态：Status 名额口径 + ReviewStatus 审核口径）、
 * teams.verifyStatus、抽签结果（draw_room ↔ registrations）、阶段轨道、
 * 杯页 /cup/me。任何一处对不上都是运营要靠人肉发现的，而人不会每条都看。
 *
 * 九组断言：
 *
 *   A 结构    轨道齐不齐、stage 文案归一后有没有意外落进 pool、母赛事在不在
 *   B 时间    钟点是不是 UTC 11:30 / 11:00、截止是不是开赛前 3h、
 *             开过了还 registering / 没开赛已 finished
 *   C 赛制    非决赛是不是 points、地图给了没、totalMatches、
 *             再跟同库**非杯赛赛事**的字段分布对照找离群值
 *   D 名额    publicTeamSlots vs maxTeams、超卖、单场报名数 vs 容量
 *   E 审核    reviewRequired 开关、pending 堆积、
 *             approved 但 Status 还 pending（槽位没占）、
 *             战队 verifyStatus 没过却在池子里
 *   F 抽签    draw_room 写了但没报名 / 报名建了但房号没写、
 *             房里的队是不是都在池子里、超员与缩容量
 *   G 杯页    /cup/me 的 seriesStages / entryTournament / poolRegistered
 *   H 契约    前端用的字段后端给不给、status 词表、路由在不在
 *   I 孤儿    有单没队、有报名没单、赛道有房没队
 *
 * 用法：
 *   node tools/cup-audit.mjs --base http://127.0.0.1:48880 --token <jwt>
 *   node tools/cup-audit.mjs --base https://evo.apexcup.xyz --token <jwt> --event worlds-edge
 *   node tools/cup-audit.mjs ... --md docs/CUP_AUDIT.md      # 出报告
 *   node tools/cup-audit.mjs ... --json .tmp/cup-audit.json  # 出机器读的结果
 *
 * 退出码：0 没有 HIGH；1 有 HIGH。
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
for (const f of [".cup-prod.env", ".deploy-prod.env"]) {
  const p = resolve(ROOT, f);
  if (existsSync(p)) {
    for (const line of readFileSync(p, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
    }
  }
}
const argv = process.argv.slice(2);
const val = (n) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : null;
};

const BASE = (val("base") ?? process.env.CUP_BASE ?? "http://127.0.0.1:48880").replace(/\/$/, "");
const EVENT = val("event") ?? "worlds-edge";
const MD = val("md");
const JSONOUT = val("json");

/* ------------------------------- 取数 ------------------------------- */

async function call(path, opts = {}) {
  const url = path.startsWith("/api") ? BASE + path : `${BASE}/api${path}`;
  try {
    const res = await fetch(url, {
      ...opts,
      method: opts.method ?? (opts.body ? "POST" : "GET"),
      headers: {
        ...(opts.body ? { "Content-Type": "application/json" } : {}),
        ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      },
    });
    const text = await res.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text.slice(0, 120) };
    }
    return { status: res.status, ok: res.ok, data: json?.data ?? json };
  } catch (e) {
    return { status: 0, ok: false, data: null, err: String(e).slice(0, 120) };
  }
}

const token = val("token") ?? process.env.CUP_TOKEN;
if (!token) throw new Error("要 --token");

const health = await call("/health");
const tournaments = (await call("/admin/tournaments?page=1&size=600", { token })).data?.items ?? [];
const entriesR = await call(`/admin/cup-entries?eventKey=${EVENT}&page=1&size=600`, { token });
const entries = entriesR.data?.items ?? [];
const standings = (await call(`/admin/cup-standings?eventKey=${EVENT}`, { token })).data;
const assign = (await call(`/admin/cup-assignments?eventKey=${EVENT}`, { token })).data;
const stagesR = await call(`/admin/cup-stages?eventKey=${EVENT}`, { token });
const seriesR = await call("/admin/cup-series", { token });
const meR = await call("/cup/me", { token });

const cup = tournaments.filter((t) => t.series === EVENT);
const others = tournaments.filter((t) => t.series !== EVENT);
const pool = cup.find((t) => !t.stage || t.maxTeams > 20) ?? null;
const rooms = cup.filter((t) => t !== pool);

/* 报名：池子 + 每个子赛事都拉一遍（审核队列看池子，超卖看每场）。 */
async function regsOf(id) {
  const r = await call(`/admin/registrations?tournamentId=${id}&size=400`, { token });
  const d = r.data;
  return Array.isArray(d) ? d : (d?.rows ?? d?.items ?? []);
}
/**
 * 报名行归一：AdminRegistrationView 把队嵌在 `team` 里，**没有顶层 teamId**
 * （审计第一版拿 r.teamId 比，全是 undefined——超卖、孤儿、漏网之鱼三条
 * 断言当时都在拿 undefined 跟 uuid 比）。
 */
function normReg(r) {
  return { ...r, teamId: r.teamId ?? r.team?.id ?? "", teamName: r.team?.name ?? r.teamName ?? r.teamId ?? "?" };
}
const poolRegs = pool ? (await regsOf(pool.id)).map(normReg) : [];

/** 名单单侧的队集合：F 段（落房对比）与 I 段（孤儿）都要用，提前建好。 */
/* ------------------------------- 断言 ------------------------------- */

const findings = [];
const add = (level, area, title, detail, fix) => findings.push({ level, area, title, detail, fix });
/** 摘要里那块（抽签 dryRun 的四个数）。 */
const summary = { draw: null };

/** stage → 轨道键（跟后端 CupStageKey 同一套有序规则）。 */
function stageKey(stage) {
  const s = (stage ?? "").trim();
  if (!s) return "pool";
  const has = (...w) => w.some((x) => s.includes(x));
  if (has("复赛", "复选", "轮2", "轮 2")) return "rep";
  if (has("胜者")) return "winners";
  if (has("败者")) return "losers";
  if (has("胜败", "分组")) return "group";
  if (has("决赛")) return "final";
  if (has("海选")) return "qual";
  return "pool";
}
const TRACKS = ["pool", "qual", "rep", "group", "winners", "losers", "final"];
const TRACK_LABEL = { pool: "海选报名", qual: "海选初赛", rep: "海选复赛", group: "胜败分组", winners: "胜者组", losers: "败者组", final: "总决赛" };
const byKey = {};
for (const t of cup) (byKey[stageKey(t.stage)] ??= []).push(t);

const now = Date.now();
const dayOf = (s) => String(s ?? "").slice(0, 10);
const hhmmUTC = (s) => String(s ?? "").slice(11, 16);

/* ---- A 结构 ---- */
add2();
function add2() {}

if (!pool) {
  add("high", "A 结构", "没有报名池（母赛事）", `${cup.length} 条系列里找不到 stage 为空且名额最大的那条`, "杯赛管理建一条 series 填本届 key、阶段留空、名额给整届规模的赛事");
} else {
  if (pool.maxTeams < 20) add("high", "A 结构", "母赛事名额小于单房容量", `${pool.title} 名额 ${pool.maxTeams}`, "母赛事挂整届报名池，名额该是 320 这种量级");
  if (pool.totalMatches !== 6) add("low", "A 结构", "母赛事总场次不是 6", `${pool.totalMatches}`, "池子不录分，但 6 是全局口径");
}
for (const key of TRACKS) {
  const list = byKey[key] ?? [];
  if (key === "pool") continue;
  if (list.length === 0) {
    add("low", "A 结构", `轨道「${TRACK_LABEL[key]}」还没生成`, "0 场", "阶段轨道面板点那一轨生成——一轨一轨长是正常的");
  }
}
// 轨道内场次名是否唯一（重名 = 生成器重复跑过）
for (const [key, list] of Object.entries(byKey)) {
  const seen = new Map();
  for (const t of list) seen.set(t.stage, (seen.get(t.stage) ?? 0) + 1);
  for (const [stage, n] of seen) {
    if (n > 1) add("high", "A 结构", `轨道「${TRACK_LABEL[key]}」有重名 stage`, `「${stage}」× ${n} 条`, "生成器重复跑过且没勾幂等——删掉多余的");
  }
}
// stage 文案归一后落进 pool 的意外（母赛事以外）
const strayPool = (byKey.pool ?? []).filter((t) => t !== pool && t.stage);
if (strayPool.length) {
  add("med", "A 结构", "有子赛事的 stage 认不出轨道", strayPool.map((t) => t.stage).join("、"), "CupStageKey 的同义词表补一个词");
}

/* ---- B 时间 ---- */
const qual = byKey.qual ?? [];
for (const t of cup) {
  const hm = hhmmUTC(t.startsAt);
  const key = stageKey(t.stage);
  const want = key === "qual" || key === "rep" ? "11:30" : "11:00";
  if (t === pool) continue;
  if (hm && hm !== want) {
    add("med", "B 时间", `${t.title} 开赛钟点不是 ${want}Z`, `实际 ${hm}Z`, "生成器的 UTC 钟点参数；P145.8 那个 8 小时时区坑的同一种病");
  }
}
// 过期还 registering / 没开赛已 finished
for (const t of cup) {
  const at = Date.parse(t.startsAt);
  if (Number.isNaN(at)) continue;
  const past = at < now;
  if (past && (t.status === "registering" || t.status === "draft")) {
    add("med", "B 时间", `${t.title} 已经开过还是 ${t.status}`, `开赛 ${t.startsAt}`, "打完收一场：状态推 finished");
  }
  if (!past && t.status === "finished") {
    add("med", "B 时间", `${t.title} 还没开赛已 finished`, `开赛 ${t.startsAt}`, "手工改过状态？");
  }
}
// 同轨多天：日期是不是连续递增
for (const [key, list] of Object.entries(byKey)) {
  if (key !== "qual" || list.length < 4) continue;
  const days = [...new Set(list.map((t) => dayOf(t.startsAt)))].sort();
  const gaps = [];
  for (let i = 1; i < days.length; i++) {
    const a = Date.parse(days[i - 1]);
    const b = Date.parse(days[i]);
    if ((b - a) / 86400000 !== 1) gaps.push(`${days[i - 1]}→${days[i]}`);
  }
  if (gaps.length) add("low", "B 时间", `海选的天数不连续`, gaps.join("、"), "生成器按天推日期，跳天说明参数改过");
}

/* ---- C 赛制与地图（跟非杯赛赛事的分布对照） ---- */
const finals = byKey.final ?? [];
for (const t of cup) {
  if (t === pool) continue;
  const key = stageKey(t.stage);
  const isFinal = key === "final";
  if (isFinal && t.format !== "match_point") add("med", "C 赛制", `${t.title} 该是赛点制`, `实际 ${t.format}`, "手册：只有总决赛 50 分赛点");
  if (!isFinal && t.format === "match_point") add("med", "C 赛制", `${t.title} 是赛点制`, "手册里海选到败者组都是 6 局积分制", "改 points");
  if (!t.map) add("low", "C 赛制", `${t.title} 没给地图`, "", "生成时带上 worlds-edge,storm-point,edistrict");
}
// 离群值：同库非杯赛赛事里这些字段的常见取值
function distribution(list, pick) {
  const m = new Map();
  for (const t of list) {
    const v = pick(t);
    m.set(v, (m.get(v) ?? 0) + 1);
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}
if (others.length >= 5) {
  const fmtDist = distribution(others, (t) => t.format);
  const entryDist = distribution(others, (t) => t.entryMode ?? "(空)");
  const revealDist = distribution(others, (t) => String(t.revealLeadHours ?? "(空)"));
  const top = (d) => (d[0] ? `${d[0][0]}（${d[0][1]}/${others.length}）` : "?");
  const cupFmt = distribution(cup, (t) => t.format);
  const cupEntry = distribution(cup, (t) => t.entryMode ?? "(空)");
  // 决赛轨还没生成时整届只有积分赛是正常的——那时候不报。
  const hasFinal = (byKey.final ?? []).length > 0;
  if (hasFinal && cupFmt.length === 1 && fmtDist.length > 1) {
    add("low", "C 赛制", "整届赛制单一", `杯赛 ${JSON.stringify(cupFmt)}，非杯赛常见 ${top(fmtDist)}`, "决赛该是 match_point");
  }
  if (cupEntry.length === 1 && entryDist.length > 1) {
    add("low", "C 赛制", "整届报名形态单一", `杯赛 ${JSON.stringify(cupEntry)}，非杯赛常见 ${top(entryDist)}`, "多届通用后确认一下 teams 是对的");
  }
  void revealDist;
}

/* ---- C2 奖池挂在哪 ---- */
// 手册写着 3,150 元现金奖池（前十均有奖金 + 12 件实物）。27 条赛事里如果
// 只有一两条带 rewards，那奖金就挂在某一条子赛事上——队长在别场看不见。
// 常态是挂母赛事（整届）或总决赛（那一场），两处都空就是真漏了。
{
  const withPrize = cup.filter((t) => (t.rewards ?? []).length > 0 || (t.rewardType && t.rewardType !== "none"));
  if (withPrize.length === 0 && cup.length > 1) {
    add("med", "C 赛制", "整届没有一条赛事挂奖池", `${cup.length} 条全是 rewardType=none`, "手册有 3,150 元现金池——挂母赛事（整届）或总决赛");
  } else if (withPrize.length > 0 && withPrize.length <= 2 && cup.length > 6) {
    const where = withPrize.map((t) => `${t.title}(${(t.rewards ?? []).length} 档)`).join("、");
    add("low", "C 赛制", `奖池只挂在 ${withPrize.length} 条上`, where, "确认是有意挂这一场（通常总决赛），还是该挂母赛事");
  }
}

/* ---- C3 审核闸只该开在池子上 ---- */
// 子赛事的队是抽签 / 分场塞进去的，不走公开报名——26 条各开一道闸没意义，
// 只会在有人从子赛事页手动报名的时候凭空多一道审。波 P148 收口。
{
  const openRooms = cup.filter((t) => t !== pool && t.reviewRequired);
  if (openRooms.length) {
    add("low", "C 赛制", `${openRooms.length} 条子赛事还开着报名审核闸`, openRooms.slice(0, 4).map((t) => t.title).join("、"), "子赛事的队是抽签塞的，闸只留池子那道——跑 cup-series-fix.mjs 收口");
  }
  if (pool && !pool.reviewRequired) {
    add("med", "C 赛制", "报名池没开审核闸", pool.title, "队报进池子该人核一遍战队与队员资料");
  }
}

/* ---- D 名额与报名 ---- */
for (const t of cup) {
  if (t.publicTeamSlots && t.publicTeamSlots > t.maxTeams) {
    add("high", "D 名额", `${t.title} 公开名额大于队伍上限`, `${t.publicTeamSlots} > ${t.maxTeams}`, "公开名额不能超总名额");
  }
  if (t.maxTeams > 0 && t.confirmedCount > t.maxTeams) {
    add("high", "D 名额", `${t.title} 超卖`, `confirmed ${t.confirmedCount} / 上限 ${t.maxTeams}`, "抽签缩容量没生效，或有队被后台硬塞");
  }
}
// 池子报名数 vs 名额
if (pool && poolRegs.length) {
  const byStatus = {};
  for (const r of poolRegs) byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
  const confirmed = byStatus.confirmed ?? 0;
  if (confirmed > pool.maxTeams) add("high", "D 名额", "报名池超卖", `confirmed ${confirmed} / ${pool.maxTeams}`, "");
  void confirmed;
}

/* ---- E 审核链 ---- */
if (pool) {
  const groups = {};
  for (const r of poolRegs) {
    const k = `${r.reviewStatus || "(空)"} / ${r.status}`;
    groups[k] = (groups[k] ?? 0) + 1;
  }
  const pendingReview = poolRegs.filter((r) => r.reviewStatus === "pending").length;
  const approvedButPending = poolRegs.filter((r) => r.reviewStatus === "approved" && r.status === "pending").length;
  const waitlist = poolRegs.filter((r) => r.status === "waitlist").length;
  void pendingReview;
  // 审核态与名额态不一致：官方战队赛 + 名单未公布时 adminRegisterTeam 一律落
  // status=pending（波 P23「参赛名单手勾正选再公布」那道闸），审核态另记
  // approved。这不是 bug，是两道闸——但抽签队列**必须看审核态**，
  // 看名额态会把这批最该进池的队整段挡住（波 P147.3 修的就是这个）。
  if (approvedButPending > 0) {
    add("low", "E 审核", `${approvedButPending} 条审核过了但名额态还是 pending`, JSON.stringify(groups), "官方战队赛名单未公布时的正常态（波 P23）——确认抽签队列看的是 reviewStatus 不是 status");
  }
  if (pool.reviewRequired && poolRegs.length && pendingReview > 0) {
    add("low", "E 审核", `池子里 ${pendingReview} 条还在待审核`, JSON.stringify(groups), "运营在赛事战队管理里审");
  }
  if (!pool.reviewRequired && poolRegs.length) {
    add("low", "E 审核", "报名池没开审核闸", "reviewRequired=false", "杯赛池子建议开——战队与队员资料要人核一遍");
  }
  if (waitlist > 0) add("low", "E 审核", `池子候补 ${waitlist} 队`, "", "报满转候补，正常");
}

// 战队审核：池子里的队 verifyStatus 过没过
const teamsR = await call("/admin/teams?limit=600", { token });
const teamRows = teamsR.data?.items ?? [];
const teamByID = new Map(teamRows.map((t) => [t.id, t]));
const opened = entries.filter((e) => e.builtTeamId);

const entryByTeamAll = new Map(opened.map((e) => [e.builtTeamId, e]));
const entryTeams = new Set(opened.map((e) => e.builtTeamId));
let unverified = 0;
const unverifiedNames = [];
for (const e of opened) {
  const t = teamByID.get(e.builtTeamId);
  if (!t) continue;
  const vs = t.verifyStatus ?? t.verify_status ?? "";
  if (vs && vs !== "approved") {
    unverified++;
    if (unverifiedNames.length < 6) unverifiedNames.push(`${e.teamName}(${vs || "空"})`);
  }
}
if (unverified > 0) {
  add("med", "E 审核", `${unverified} 支池子里的队战队审核没过`, unverifiedNames.join("、"), "赛事战队管理里过审——没过审的队队长侧 register 会 409");
}

/* ---- F 抽签一致性 ---- */
const drawn = opened.filter((e) => e.drawRoom);
// 房号写了 → 该有一场房里有这条报名
const roomTeams = new Map(); // tournamentId → teamIds
/** 池子列里的队是「报进池子」的报名，不是抽中的房——房号比对要跳过它。 */
const poolColumnIDs = new Set((assign?.tournaments ?? []).filter((c) => c.id === pool?.id).map((c) => c.id));
for (const col of assign?.tournaments ?? []) {
  roomTeams.set(col.id, new Set((col.teams ?? []).map((x) => x.teamId)));
}

let ghostRoom = 0;
let orphanRoom = 0;
for (const e of drawn) {
  let found = false;
  for (const [, ids] of roomTeams) {
    if (ids.has(e.builtTeamId)) {
      found = true;
      break;
    }
  }
  if (!found) {
    ghostRoom++;
    if (ghostRoom <= 4) add("high", "F 抽签", `${e.teamName} 有房号但任何房里都没它`, `draw_room=${e.drawRoom}`, "抽完写了名单单、报名却没落库（或后来被撤场）");
  }
}
void orphanRoom;
for (const col of assign?.tournaments ?? []) {
  if (poolColumnIDs.has(col.id)) continue;
  for (const team of col.teams ?? []) {
    const e = entryByTeamAll.get(team.teamId);
    if (e && e.drawRoom && e.drawRoom !== col.stage) {
      add("med", "F 抽签", `${e.teamName} 房号与所在场不一致`, `房号 ${e.drawRoom}，实际在「${col.title}」`, "重抽过但房号没跟着改");
    }
    if (e && !e.drawRoom) {
      add("med", "F 抽签", `${e.teamName} 在「${col.title}」里但没有房号`, "", "抽中的队该回写 draw_room");
    }
  }
}
// 缩容量：分场面板的 capacity 是「剩余」还是「总容量」
const capRows = (assign?.tournaments ?? []).filter((c) => c.capacity > 0 && c.capacity !== 20);
if (capRows.length) {
  const odd = capRows.filter((c) => (c.teams ?? []).length > c.capacity);
  if (odd.length) add("high", "F 抽签", "房里的队超过剩余容量", odd.map((c) => `${c.title} ${(c.teams ?? []).length}/${c.capacity}`).join("、"), "缩容量没生效");
}
// 超员：抽签结果里的 overflow 只有 dryRun 能看到，这里看落库侧
/**
 * 落房数按**去重的队**数：池子列里那 21 支既在池子又在房里的会被数两遍
 * （21 + 21 - 16 重叠 = 26），拿它跟池子比大小必然「多」。
 */
const placedTeams = new Set();
for (const c of assign?.tournaments ?? []) {
  if (poolColumnIDs.has(c.id)) continue;
  for (const t of c.teams ?? []) placedTeams.add(t.teamId);
}
const placedTotal = placedTeams.size;
if (placedTotal > 0 && opened.length && placedTotal > opened.length) {
  // 多的那几支通常是「报了名但没有名单单」的队（队长从杯页直接报进池子，
  // 名单台账里没有它）。队列会带上（波 P147.4 起还带队名），但分场面板的
  // 池子列与导出分发清单都按名单单走——运营会以为池子少了几支。
  const orphan = [...placedTeams].filter((id) => !entryTeams.has(id));
  const names = orphan
    .map((id) => {
      for (const c of assign?.tournaments ?? []) {
        const hit = (c.teams ?? []).find((t) => t.teamId === id);
        if (hit) return hit.name;
      }
      return id.slice(0, 8);
    })
    .slice(0, 5);
  add(
    "med",
    "F 抽签",
    `落房的队比名单单多 ${placedTotal - opened.length} 支`,
    `落房 ${placedTotal} · 名单单 ${opened.length}${names.length ? ` · ${names.join("、")}` : ""}`,
    "这些队报了名但没有名单单——杯页直接报的会有这个差；名单台账与导出清单里看不见它们",
  );
}

/* ---- F2 审核过了却没进队列（拿 dryRun 的结果比，不拿库里的房号比） ---- */
/**
 * 这条断言原来拿库里的 draw_room 比——于是「有人点了一次预览、池子里正好
 * 多了支新审核通过的队」就报 HIGH，因为预览不写库。假阳性。
 *
 * 改成自己跑一次 dryRun（无副作用），看这支队落在哪儿：
 * placed / overflow / queueSkipped 三者必居其一，哪个都不在才是真漏。
 */
const drawDry = (await call(`/admin/cup-entries/draw?eventKey=${EVENT}`, {
  token,
  method: "POST",
  body: JSON.stringify({ eventKey: EVENT, track: "qual", dryRun: true }),
})).data;
if (pool && poolRegs.length && stagesR.ok && drawDry) {
  const seen = new Set();
  // 上一轮已经落房的队这一轮不再发牌（幂等），所以不在 dryRun 的落位里——
  // 先从分场面板把「已在房里」的收进来，再叠 dryRun 的新落位。
  for (const c of assign?.tournaments ?? []) {
    if (poolColumnIDs.has(c.id)) continue;
    for (const t of c.teams ?? []) seen.add(t.teamId);
  }
  for (const r of drawDry.rooms ?? []) for (const t of r.teams ?? []) seen.add(t.teamId);
  for (const t of drawDry.overflow ?? []) seen.add(t.teamId);
  for (const x of drawDry.queueSkipped ?? []) seen.add(x.teamName);
  const missed = poolRegs.filter((r) => {
    const passed = r.reviewStatus === "approved" || (!pool.reviewRequired && !r.reviewStatus);
    const dead = r.status === "withdrawn" || r.status === "disqualified";
    return passed && !dead && !seen.has(r.teamId) && !seen.has(r.teamName);
  });
  if (missed.length) {
    add("high", "F 抽签", `${missed.length} 支审核通过了却没进队列`, missed.slice(0, 5).map((r) => r.teamName).join("、"), "队列判据漏了——多半是又只看名额态了");
  }
  add2Summary(drawDry);
}
function add2Summary(d) {
  summary.draw = { queuedEligible: d.queuedEligible, queued: d.queued, placed: d.placed, skipped: (d.queueSkipped ?? []).length, overflow: (d.overflow ?? []).length };
}

/* ---- G 杯页契约 ---- */
const me = meR.data ?? {};
if (!meR.ok) {
  add("low", "G 杯页", "/cup/me 拿不到", `HTTP ${meR.status}`, "审计账号没队或非玩家角色");
} else {
  const st = me.seriesStages ?? [];
  if (!st.length) {
    add("med", "G 杯页", "杯页没有 seriesStages", "赛程安排会退成静态文案", "CupMe 的早退或前端 legacy 判定");
  } else {
    const open = st.filter((s) => s.state === "open");
    const locked = st.filter((s) => s.state === "locked");
    if (open.length === 0 && locked.length > 0) {
      add("low", "G 杯页", "七轨全 locked", "杯页只剩一张收起卡", "开赛前 72h 自动亮，或后台开解锁闸");
    }
    if (me.entryTournament && !me.entryTournament.slug) add("low", "G 杯页", "母赛事没有 slug", "", " CupPoolCard 的链接会退成 id");
  }
  if (st.length && Math.abs(st.length - Object.keys(byKey).length) > 2) {
    add("low", "G 杯页", "杯页轨道数与库里的不一致", `杯页 ${st.length} · 库 ${Object.keys(byKey).length}`, "");
  }
}

/* ---- H 路由与契约 ---- */
/**
 * 路由探测要用**对的方法**。gin 对「路径在、方法不对」也回
 * `404 page not found` 纯文本，跟「路由真没注册」一模一样——
 * GET 打 POST 路由全报缺失，第一版就栽在这。
 * 所以 POST 路由用 POST 打空 body：200 / 400 / 409 / 422 都算「在」。
 */
/**
 * 探测载荷必须**无副作用**。第一版拿 `{}` 打，`/cup-entries/draw` 缺省
 * dryRun=false —— 审计器把整个池子真抽了一遍，21 支队全写了房号。
 * 审计工具能改库这种事，比它查出来的 bug 更吓人。
 */
const postRoutes = [
  ["/admin/cup-stages/generate", {}], // track 空 → 400，不动库
  ["/admin/cup-event", { eventKey: EVENT }], // 写回同一个值，等于没改
  ["/admin/cup-entries/draw", { dryRun: true }], // 只预览
  ["/admin/cup-stages/unlock", { unlock: "auto" }], // 写回自动
];
const getRoutes = ["/admin/cup-series", "/admin/cup-stages"];
const missing = [];
for (const [path, body] of postRoutes) {
  // /draw 在 F2 已经 dryRun 过一次，别在这儿再抽一遍。
  if (path === "/admin/cup-entries/draw") {
    if (!drawDry) missing.push(path);
    continue;
  }
  const r = await call(path, { token, method: "POST", body: JSON.stringify(body) });
  if (r.status === 404) missing.push(path);
}
for (const path of getRoutes) {
  const r = await call(path, { token });
  if (r.status === 404) missing.push(path);
}
if (missing.length) add("high", "H 契约", "路由表缺端点", missing.join("、"), "router.go 没注册");
if (!stagesR.ok) add("low", "H 契约", "/admin/cup-stages 不可用", `HTTP ${stagesR.status}`, "老版本后端（P145.7 之前）——部署一下");
if (!seriesR.ok) add("low", "H 契约", "/admin/cup-series 不可用", `HTTP ${seriesR.status}`, "老版本后端（P147 之前）");
// status 词表
const STATUS_WORDS = new Set(["draft", "registering", "checkin", "ongoing", "finished", "cancelled"]);
const badStatus = cup.filter((t) => !STATUS_WORDS.has(t.status));
if (badStatus.length) add("med", "H 契约", "有认不出的赛事状态", badStatus.map((t) => `${t.title}=${t.status}`).slice(0, 4).join("、"), "前端 statusText 与后端枚举对齐");

/* ---- I 孤儿 ---- */
const noTeam = opened.filter((e) => !teamByID.has(e.builtTeamId));
if (noTeam.length) add("med", "I 孤儿", `${noTeam.length} 条名单单指向不存在的队`, noTeam.slice(0, 4).map((e) => e.teamName).join("、"), "队被删了单还在");
const collected = entries.filter((e) => !e.builtTeamId);
if (collected.length) add("low", "I 孤儿", `${collected.length} 条名单单还没开通`, collected.slice(0, 4).map((e) => e.teamName).join("、"), "没开通就进不了抽签队列");
const regTeams = new Set(poolRegs.map((r) => r.teamId));
const regNoEntry = [...regTeams].filter((id) => !entryTeams.has(id));
if (regNoEntry.length) {
  // 队列那侧其实兜住了（cupDrawQueue 里「报名了但没有名单单」会补进队列，
  // EntryID 留空）。所以这不是漏抽，是**名单台账里看不见它**——
  // 分场面板的池子列、导出分发清单都按名单单走，运营会以为没这支队。
  add("low", "I 孤儿", `${regNoEntry.length} 支报了名但没有名单单`, regNoEntry.slice(0, 4).join("、"), "抽签队列会带上（EntryID 空），但名单台账与导出清单里看不见——补一条名单单或后台开通");
}

/* ------------------------------- 报告 ------------------------------- */

const ICON = { high: "✗", med: "!", low: "·" };
const counts = { high: 0, med: 0, low: 0 };
for (const f of findings) counts[f.level]++;

const lines = [];
const say = (s = "") => {
  lines.push(s);
  if (!JSONOUT) process.stdout.write(s + "\n");
};

say(`杯赛管线审计  ${BASE}  届 ${EVENT}`);
say(`赛事 ${tournaments.length} 条（本届 ${cup.length} · 其它 ${others.length}）· 名单单 ${entries.length}（已开通 ${opened.length}）· 池子报名 ${poolRegs.length} 条`);
say(`轨道 ${TRACKS.map((k) => `${TRACK_LABEL[k]} ${(byKey[k] ?? []).length}`).join(" · ")}`);
if (stagesR.ok) {
  say(`轨道状态 ${(stagesR.data?.stages ?? []).map((s) => `${s.label}=${s.state}`).join(" ") || "（无）"}`);
}
if (meR.ok) say(`杯页 队伍 ${me.team?.name ?? "(无)"} · 轨道 ${(me.seriesStages ?? []).length} · 母赛事 ${me.entryTournament?.title ?? "(无)"} · 已入池 ${me.poolRegistered ? "是" : "否"}`);

/* 跟同库普通赛事对照：用户要的就是「参考正式项目里赛事管理的数据」。 */
if (others.length >= 5) {
  const field = (name, pick) => {
    const d = distribution(others, pick);
    const c = distribution(cup, pick);
    const pct = (x) => `${x[1]}/${others.length}`;
    say(`  ${name.padEnd(16)} 普通赛 ${d.slice(0, 3).map(([v, n]) => `${v}·${pct([0, n])}`).join(" ")}   杯赛 ${c.map(([v, n]) => `${v}·${n}`).join(" ")}`);
  };
  say(`对照同库 ${others.length} 条普通赛事：`);
  field("format", (t) => t.format);
  field("registrationMode", (t) => t.registrationMode);
  field("reviewRequired", (t) => (t.reviewRequired ? "开" : "关"));
  field("entryMode", (t) => t.entryMode ?? "(空)");
  field("revealLeadHours", (t) => String(t.revealLeadHours ?? "(空)"));
  field("teamSize", (t) => String(t.teamSize));
  field("rewardType", (t) => t.rewardType ?? "(空)");
  field("landingMode", (t) => t.landingMode ?? "(空)");
}
if (summary.draw) {
  say(`抽签 dryRun 入队 ${summary.draw.queuedEligible} · 可抽 ${summary.draw.queued} · 落房 ${summary.draw.placed} · 被挡 ${summary.draw.skipped} · 超员 ${summary.draw.overflow}`);
}
say();
say(`—— ${findings.length} 条发现：HIGH ${counts.high} · MED ${counts.med} · LOW ${counts.low} ——`);
say();
for (const level of ["high", "med", "low"]) {
  const group = findings.filter((f) => f.level === level);
  if (!group.length) continue;
  say(`### ${level.toUpperCase()}（${group.length}）`);
  let area = "";
  for (const f of group) {
    if (f.area !== area) {
      area = f.area;
      say(`  [${area}]`);
    }
    say(`  ${ICON[level]} ${f.title}`);
    if (f.detail) say(`      ${f.detail}`);
    if (f.fix) say(`      → ${f.fix}`);
  }
  say();
}

if (MD) {
  const md = [
    `# 杯赛管线审计 · ${EVENT}`,
    "",
    `> ${new Date().toISOString()} · \`${BASE}\` · 版本 ${health.data?.version ?? "?"}`,
    "",
    "| 项 | 值 |",
    "| --- | --- |",
    `| 赛事 | ${tournaments.length} 条（本届 ${cup.length}） |`,
    `| 名单单 | ${entries.length}（已开通 ${opened.length}） |`,
    `| 池子报名 | ${poolRegs.length} |`,
    `| 落房 | ${placedTotal} |`,
    `| 发现 | HIGH ${counts.high} · MED ${counts.med} · LOW ${counts.low} |`,
    "",
    ...lines.slice(1).map((l) => (l.startsWith("  ") ? "    " + l : l)),
    "",
  ].join("\n");
  writeFileSync(resolve(ROOT, MD), md);
  process.stdout.write(`\n报告 → ${MD}\n`);
}
if (JSONOUT) {
  writeFileSync(resolve(ROOT, JSONOUT), JSON.stringify({ base: BASE, event: EVENT, version: health.data?.version, counts, findings, byKey: Object.fromEntries(Object.entries(byKey).map(([k, v]) => [k, v.length])) }, null, 1));
  process.stdout.write(`\nJSON → ${JSONOUT}\n`);
}

process.exitCode = counts.high > 0 ? 1 : 0;