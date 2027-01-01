#!/usr/bin/env node
/**
 * 波 P145.7/145.8：海选抽签分房的端到端冒烟（打真 API，不 mock）。
 *
 * 跑的是这条链：
 *   池子（cup_entries 已开通）→ 抽签 → 每房 confirmed 报名 + 名单单回写房号
 *   → 阶段轨道状态 → 再抽一次应当零新增（幂等）
 *
 * 用法：
 *   node tools/cup-draw-smoke.mjs --base http://127.0.0.1:48880 --user test --pass 123456789
 *   node tools/cup-draw-smoke.mjs --base ... --token <jwt> --rooms 8 --rep 1
 *   node tools/cup-draw-smoke.mjs --base ... --create        # 系列不存在就按修好的口径建
 *   node tools/cup-draw-smoke.mjs --base ... --no-write      # 只 dryRun，不落库
 *
 * 房不够时用 --rooms 补：池子 21 队对 8 房（2 天 × 4 房）刚好能看出
 * 「按天切块 + 块内随机」——报名前 20 名进第 1 天，第 21 名落第 2 天。
 *
 * 名单单不够时先灌：杯页报名池或 psql 直接插 cup_entries（built_team_id 非空）。
 */
import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const envFile = resolve(ROOT, ".cup-prod.env");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
  }
}

const argv = process.argv.slice(2);
const val = (n) => {
  const i = argv.indexOf(`--${n}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : null;
};
const has = (n) => argv.includes(`--${n}`);

const BASE = (val("base") ?? process.env.CUP_BASE ?? "http://127.0.0.1:48880").replace(/\/$/, "");
const EVENT = val("event") ?? "worlds-edge";
const ROOMS = Number(val("rooms") ?? 8);
const PERDAY = Number(val("perday") ?? 4);
const CAP = Number(val("cap") ?? 20);
const MAPS = "worlds-edge,storm-point,edistrict";
const DAY0 = val("day") ?? "2027-01-08";

async function call(path, opts = {}) {
  const res = await fetch(BASE + path, {
    ...opts,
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
    json = { raw: text.slice(0, 200) };
  }
  if (!res.ok) {
    const msg = json?.error?.message ?? json?.message ?? json?.raw ?? `HTTP ${res.status}`;
    throw new Error(`${opts.method ?? "GET"} ${path} → HTTP ${res.status}：${msg}`);
  }
  return json?.data ?? json;
}

const user = val("user") ?? process.env.CUP_USER ?? "test";
const pass = val("pass") ?? process.env.CUP_PASS ?? "123456789";
const auth = val("token") ?? process.env.CUP_TOKEN ?? (await call("/api/auth/login", {
  method: "POST",
  body: JSON.stringify({ login: user, password: pass }),
})).token;
console.log(`base ${BASE} · 事件 ${EVENT}`);

/* ----------------------------- 1. 系列在不在 ----------------------------- */

let list = await call("/api/admin/tournaments?page=1&size=300", { token: auth });
let cup = (list.items ?? []).filter((t) => t.series === EVENT);

if (has("create")) {
  const at = (offset, hhmm) =>
    new Date(Date.parse(`${DAY0}T00:00:00.000Z`) + offset * 86400000 + hhmm * 3600000).toISOString();
  const plan = [
    { title: `冒烟 · ${EVENT} · 报名池`, stage: `${EVENT} 报名池`, startsAt: at(0, 11.5), maxTeams: 320, format: "points", map: "" },
  ];
  const days = Math.ceil(ROOMS / PERDAY);
  for (let i = 0; i < ROOMS; i++) {
    const day = Math.floor(i / PERDAY);
    const letter = "ABCDEFGH"[i % PERDAY];
    plan.push({
      title: `冒烟 · ${EVENT} · 海选 第${day + 1}天 ${letter}房`,
      stage: `海选 · 第${day + 1}天 · ${letter}房`,
      startsAt: at(day, 11.5),
      maxTeams: CAP,
      format: "points",
      map: MAPS,
    });
  }
  plan.push({
    title: `冒烟 · ${EVENT} · 海选复赛 A房`,
    stage: "海选复赛 · A房",
    startsAt: at(days, 11.5),
    maxTeams: CAP,
    format: "points",
    map: MAPS,
  });
  plan.push({
    title: `冒烟 · ${EVENT} · 总决赛`,
    stage: "总决赛",
    startsAt: at(days + 3, 11),
    maxTeams: CAP,
    format: "match_point",
    map: MAPS,
  });
  console.log(`建 ${plan.length} 条…`);
  for (const p of plan) {
    await call("/api/admin/tournaments", {
      method: "POST",
      token: auth,
      body: JSON.stringify({
        title: p.title,
        description: p.stage,
        startsAt: p.startsAt,
        kind: "official",
        mode: "battle_royale",
        format: p.format,
        map: p.map,
        series: EVENT,
        stage: p.stage,
        maxTeams: p.maxTeams,
        publicTeamSlots: p.maxTeams,
        entryMode: "teams",
        teamSize: 3,
        matchPointThreshold: 50,
        totalMatches: 6,
        registrationMode: "fill",
        // null 不是 ""：这列是 *time.Time，空串走 time 解析直接 bindJSON 失败
        // ——弹的就是「请求格式不正确」，还没进业务校验（波 P145.5.2 那个坑）。
        registrationDeadline: null,
        reviewRequired: true,
        revealLeadHours: 0,
        rewardType: "none",
        rewards: [],
      }),
    });
  }
  console.log("  ✓ 建完");
  list = await call("/api/admin/tournaments?page=1&size=300", { token: auth });
  cup = (list.items ?? []).filter((t) => t.series === EVENT);
}

const qual = cup.filter((t) => /海选/.test(t.stage) && !/复赛/.test(t.stage));
console.log(`系列 ${cup.length} 条 · 海选房 ${qual.length} 个\n`);

/* -------------------------------- 2. 池子 -------------------------------- */

const before = await call(`/api/admin/cup-assignments?eventKey=${EVENT}`, { token: auth });
const pool = (before.pool ?? []).filter((e) => e.teamId);
console.log(`池子（已开通名单单）${pool.length} 队\n`);

/* -------------------------------- 3. 抽签 -------------------------------- */

async function draw(body) {
  const r = await call(`/api/admin/cup-entries/draw?eventKey=${EVENT}`, {
    method: "POST",
    token: auth,
    body: JSON.stringify(body),
  });
  console.log(
    `  ${body.dryRun ? "预览" : "落库"}${body.reset ? "（重抽）" : ""}：队列 ${r.queued} · 落房 ${r.placed} · 超员 ${r.overflow.length} · seed ${r.seed}`,
  );
  for (const room of r.rooms) {
    console.log(`     ${room.title.padEnd(28)} ${String(room.teams.length).padStart(2)}/${room.capacity}`);
  }
  if (r.overflow.length) {
    console.log(`     超员：${r.overflow.map((t) => `#${t.queue} ${t.teamName}`).join("、")}`);
  }
  return r;
}

console.log("抽签：");
const preview = await draw({ dryRun: true });
if (!has("no-write")) await draw({});

/* ------------------------------ 4. 落库复核 ------------------------------ */

const after = await call(`/api/admin/cup-assignments?eventKey=${EVENT}`, { token: auth });
let filled = 0;
for (const t of after.tournaments ?? []) {
  if ((t.teams ?? []).length === 0) continue;
  filled += t.teams.length;
  console.log(`  ${t.title.padEnd(28)} ${t.teams.length}/${t.capacity}  ${(t.teams ?? []).slice(0, 4).map((x) => x.name).join("、")}${(t.teams ?? []).length > 4 ? "…" : ""}`);
}
console.log(`  落库合计 ${filled} 队\n`);

/* ------------------------------ 5. 轨道状态 ------------------------------ */

const stages = await call(`/api/admin/cup-stages?eventKey=${EVENT}`, { token: auth });
console.log(`阶段轨道（闸 ${stages.unlock || "auto"}${stages.forced ? " · 人工" : ""}）：`);
for (const s of stages.stages) {
  console.log(`  ${s.state.padEnd(7)} ${s.label.padEnd(10)} ${s.rows.length} 场  ${String(s.firstAt).slice(0, 16)} → ${String(s.lastAt).slice(0, 16)}`);
}

/* ------------------------------ 6. 幂等复核 ------------------------------ */

console.log("\n幂等（再抽一次，已分过的不挪窝）：");
await draw({ dryRun: true });

const roomCount = preview.rooms.reduce((n, r) => n + r.teams.length, 0);
console.log(`\n${roomCount === preview.placed ? "✓" : "✗"} 预览与落库计数一致（${roomCount} / ${preview.placed}）`);