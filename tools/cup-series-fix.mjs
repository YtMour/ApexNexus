#!/usr/bin/env node
/**
 * 波 P145.8：第一届杯赛系列赛事的数据整理（幂等，可反复跑）。
 *
 * 背景：波 P145.5 用后台「生成系列赛事」把 27 条 tournament 建出来，
 * 生成器有四个坑，26 条子赛事全中带：
 *
 *   ① **时区**：planSeries 的 at() 是 `new Date(base).setHours(19,30)` —— 浏览器
 *      本地时间。北京开赛的页面在某处 TZ=UTC 的环境里生成，19:30 本地变成 19:30Z，
 *      也就是**北京时间次日 03:30** 开赛。母赛事是手填的（toLocalInput + iso()）
 *      反而对了：11:30Z = 北京 19:30。于是母赛事 11:30Z、子赛事 19:30Z，差 8 小时。
 *   ② **赛制**：POST payload 里 format 硬写 match_point —— 26 条全成赛点制。
 *      手册里只有总决赛是 50 分赛点，海选/复赛/分组/淘汰全是 6 局积分制。
 *   ③ **地图**：map 一个都没给，全空。手册的地图轮换是第 1–2 局世界尽头、
 *      3–4 局风暴点、5–6 局电力区。
 *   ④ **母赛事局数**：totalMatches 20 是 normalizeTournamentMaxTeams 那批 400 上限
 *      连带打回来的（海选每房 6 局，池子 20 局没道理）。
 *
 * 另外 status 除总决赛外全是 draft —— 队长与后台都报不进去。
 *
 * 整理口径（照《世界尽头杯 × Evo 玩家社区 赛事手册》V2.5）：
 *
 *   轨道          开赛（UTC）              赛制          地图                      状态
 *   母赛事/池子   不动（11:30Z 已对）      points        —                         registering
 *   海选 16 房    当天 11:30Z              points        世界尽头,风暴点,电力区     registering
 *   复赛 4 房     01-12 11:30Z             points        同上                      registering
 *   分组 2 组     01-14 11:00Z             points        同上                      registering
 *   淘汰 3 场     01-15/16 11:00Z          points        同上                      registering
 *   总决赛        01-17 11:00Z             match_point   同上                      registering
 *
 * 报名截止时间列不动：`registrationClosesAt` 程序里一律按 StartsAt 现算
 * （开赛前 3 小时），改 startsAt 就跟着走。slug 也不动 —— PATCH 没有 slug 字段。
 *
 * 用法：
 *   node tools/cup-series-fix.mjs                     # 只打印要改什么
 *   node tools/cup-series-fix.mjs --yes               # 落库
 *   node tools/cup-series-fix.mjs --yes --only qual   # 只动某条轨道
 *   node tools/cup-series-fix.mjs --base http://127.0.0.1:48880 --user test --pass 123456789
 *
 * 凭据：--user/--pass 或 CUP_USER/CUP_PASS 或仓库根 .cup-prod.env
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const val = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : null;
};

const envFile = resolve(ROOT, ".cup-prod.env");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
  }
}

const BASE = (val("base") ?? process.env.CUP_BASE ?? "https://evo.apexcup.xyz").replace(/\/$/, "");
const APPLY = flag("yes");
const ONLY = val("only");
const MAPS = "worlds-edge,storm-point,edistrict"; // 手册：1–2 局世界尽头 / 3–4 风暴点 / 5–6 电力区

/* ------------------------------- 轨道归一 ------------------------------- */
/** 与后端 service.CupStageKey 同一套有序规则——先窄后宽，顺序就是命。 */
function stageKey(stage) {
  const s = (stage ?? "").trim();
  if (!s) return "pool";
  const has = (...words) => words.some((w) => s.includes(w));
  if (has("复赛", "复选", "轮2", "轮 2")) return "rep";
  if (has("胜者")) return "winners";
  if (has("败者")) return "losers";
  if (has("胜败", "分组")) return "group";
  if (has("决赛")) return "final";
  if (has("海选")) return "qual";
  return "pool";
}

/**
 * 目标态。day 取现有 startsAt 的 UTC 日期——生成器错的是钟点不是日子
 * （第 1 天到第 4 天的日期序列是对的），所以按天保留、钟点钉死。
 */
/**
 * 目标态。day 取现有 startsAt 的 UTC 日期——生成器错的是钟点不是日子
 * （第 1 天到第 4 天的日期序列是对的），所以按天保留、钟点钉死。
 *
 * status 只有报名池是 registering（波 P145.8.1）：子赛事的队全靠**抽签 /
 * 分场**塞进去，不走公开报名闸——26 条一起开着报名，队长又能自己挑房了，
 * 而且七轨全「报名中」会把逐轨解锁彻底盖掉。运营点开哪一轨，改那一轨的
 * status 就行；BuildCupStages 认这个信号，报名轨自己算 open。
 */
function target(t) {
  const key = stageKey(t.stage);
  const isPool = key === "pool" && t.maxTeams > 20;
  const day = String(t.startsAt).slice(0, 10);
  const hhmm = key === "qual" || key === "rep" ? "11:30:00.000Z" : "11:00:00.000Z";
  // 波 P148：审核闸只开在**池子**上。子赛事的队是抽签 / 分场塞进去的，
  // 不走公开报名——26 条子赛事各开一道闸没有意义，只会在有人从子赛事页
  // 手动报名时凭空多一道审。生成器那边早就是 ReviewRequired: false，
  // 线上那 27 条是波 P145.5 前端生成器建的（那时硬写 true），存量收口在这。
  const patch = isPool
    ? { format: "points", totalMatches: 6, status: "registering", reviewRequired: true }
    : {
        startsAt: `${day}T${hhmm}`,
        format: key === "final" ? "match_point" : "points",
        map: MAPS,
        status: "draft",
        reviewRequired: false,
      };
  return { key, patch };
}

/* --------------------------------- 主流程 -------------------------------- */

async function call(path, opts = {}) {
  const res = await fetch(BASE + path, {
    ...opts,
    headers: {
      ...(opts.body ? { "Content-Type": "application/json" } : {}),
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      ...(opts.headers ?? {}),
    },
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text.slice(0, 300) };
  }
  if (!res.ok) {
    const msg = json?.error?.message ?? json?.message ?? json?.raw ?? `HTTP ${res.status}`;
    throw new Error(`${path} → HTTP ${res.status}：${msg}`);
  }
  return json?.data ?? json;
}

const user = val("user") ?? process.env.CUP_USER ?? "test";
const pass = val("pass") ?? process.env.CUP_PASS ?? "123456789";
const token = val("token") ?? process.env.CUP_TOKEN;
const auth = token ?? (await call("/api/auth/login", {
  method: "POST",
  body: JSON.stringify({ login: user, password: pass }),
})).token;
if (!auth) throw new Error("登录没拿到 token");
console.log(`base  ${BASE}`);
console.log(`账号  ${token ? "(令牌)" : user}\n`);

const list = await call("/api/admin/tournaments?page=1&size=200", { token: auth });
const cup = (list.items ?? []).filter((t) => t.series === "worlds-edge");
console.log(`series=worlds-edge ${cup.length} 条\n`);

const ORDER = { pool: 0, qual: 1, rep: 2, group: 3, winners: 4, losers: 5, final: 6 };

/**
 * 地图只能从详情读——后台列表视图的 map 恒为空串（列表构造那段没带这个字段），
 * 拿列表复核会永远报「26 条待改」。27 条详情几秒的事，换一次真读数。
 */
async function detailMap(id, fallback) {
  try {
    const d = await call(`/api/tournaments/${id}`, {});
    const row = d.tournament ?? d;
    return typeof row.map === "string" ? row.map : fallback;
  } catch {
    return fallback;
  }
}

const rows = [];
for (const t of cup) {
  const { key, patch } = target(t);
  const live = { ...t };
  if (patch.map !== undefined) live.map = await detailMap(t.id, t.map ?? "");
  const diff = [];
  for (const [k, v] of Object.entries(patch)) {
    // startsAt 两边都截到分钟再比：详情回 2027-01-14T11:00:00Z，目标串带
    // .000Z——不截就是「永远差一截」，复核永远报待改。
    const now = k === "startsAt" ? String(live.startsAt).slice(0, 16) : live[k];
    const want = k === "startsAt" ? String(v).slice(0, 16) : String(v);
    if (String(now) !== want) diff.push(`${k}: ${now || "(空)"} → ${v}`);
  }
  rows.push({ t, key, patch, diff, live });
}
rows.sort((a, b) => (ORDER[a.key] - ORDER[b.key]) || String(a.t.startsAt).localeCompare(String(b.t.startsAt)));

let changed = 0;
for (const { t, key, patch, diff } of rows) {
  if (ONLY && key !== ONLY) continue;
  const tag = diff.length ? `${diff.length} 处` : "已对齐";
  if (diff.length) changed++;
  console.log(`[${key.padEnd(7)}] ${tag.padEnd(5)} ${t.title}`);
  for (const d of diff) console.log(`           · ${d}`);
  if (!APPLY || diff.length === 0) continue;
  await call(`/api/admin/tournaments/${t.id}`, { method: "PATCH", token: auth, body: JSON.stringify(patch) });
  console.log(`           ✓ 已落库`);
}

console.log(`\n${APPLY ? "已改" : "待改"} ${changed} 条（${rows.length} 条里筛出）`);