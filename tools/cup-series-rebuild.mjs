#!/usr/bin/env node
/**
 * 波 P146：一届杯赛从零重建（本地验收 / 线上新开一届都用它）。
 *
 * 顺序：清旧 → 建报名池 → 按轨生成海选 → 开报名闸。
 * 复赛以后不建——海选打完抽完签再点，一轨一轨长。
 *
 * 用法：
 *   node tools/cup-series-rebuild.mjs --base http://127.0.0.1:48880 --token <jwt>
 *   node tools/cup-series-rebuild.mjs ... --days 4 --rooms 4 --apply
 *   --apply 才落库；不给就只打印要做什么
 *   --keep 不清旧（只补报名池与海选）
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
const APPLY = argv.includes("--apply");
const KEEP = argv.includes("--keep");

const BASE = (val("base") ?? process.env.CUP_BASE ?? "http://127.0.0.1:48880").replace(/\/$/, "");
const EVENT = val("event") ?? "worlds-edge";
const TITLE = val("title") ?? "第一届 · 世界尽头杯";
const CAP = Number(val("cap") ?? 320);
const DEADLINE = val("deadline") ?? "2027-01-07T15:59:00.000Z"; // 手册：报名截止 1 月 7 日
const STARTS = val("starts") ?? "2027-01-08T11:30:00.000Z"; // 海选首日 北京 19:30
const DAYS = Number(val("days") ?? 4);
const ROOMS = Number(val("rooms") ?? 4);
const MAPS = val("maps") ?? "worlds-edge,storm-point,edistrict";

/** 路径都带 /api 前缀——本地栈的 api 直挂 48880，没有 nginx 那层反代。 */
async function call(path, opts = {}) {
  const url = path.startsWith("/api") || path.startsWith("/api/") ? BASE + path : `${BASE}/api${path}`;
  const res = await fetch(url, {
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
    throw new Error(`${opts.method ?? "GET"} ${path} → HTTP ${res.status}：${json?.error?.message ?? json?.message ?? json?.raw ?? "?"}`);
  }
  return json?.data ?? json;
}

const token = val("token") ?? process.env.CUP_TOKEN;
if (!token) throw new Error("要 --token（后台列表没有 slug 之外的写权限口子）");
console.log(`base ${BASE} · 届 ${EVENT} · ${APPLY ? "落库" : "预览"}${KEEP ? " · 保留旧数据" : ""}\n`);

/* 1. 清旧 */
const list = await call("/admin/tournaments?page=1&size=300", { token });
const old = (list.items ?? []).filter((t) => t.series === EVENT);
console.log(`旧数据 ${old.length} 条`);
for (const t of old) console.log(`  · ${t.startsAt?.slice(0, 16)} ${t.stage || "(池)"} ${t.title}`);
if (!KEEP && old.length && APPLY) {
  const r = await call("/admin/bulk-delete", {
    method: "POST",
    token,
    body: JSON.stringify({ resource: "tournaments", ids: old.map((t) => t.id) }),
  });
  console.log(`  删除回执 ${JSON.stringify(r).slice(0, 120)}`);
} else if (!KEEP && old.length) {
  console.log("  （预览：--apply 才删）");
}

/* 2. 报名池 */
console.log("\n报名池：");
if (APPLY) {
  const pool = await call("/admin/tournaments", {
    method: "POST",
    token,
    body: JSON.stringify({
      title: TITLE,
      description: "整届报名池——队报进来，赛事组按报名顺序抽签分进海选房",
      startsAt: STARTS,
      kind: "official",
      mode: "battle_royale",
      format: "points",
      series: EVENT,
      stage: "",
      maxTeams: CAP,
      publicTeamSlots: CAP,
      entryMode: "teams",
      teamSize: 3,
      matchPointThreshold: 50,
      totalMatches: 6,
      // 池子自己不打比赛，报名窗口跟着手册的截止日走
      registrationMode: "deadline",
      registrationDeadline: DEADLINE,
      // 审核闸：队报进来先审战队与队员（复用赛事战队管理那一套）
      reviewRequired: true,
      revealLeadHours: 0,
      // 奖池挂母赛事（整届）——手册那 3,150 元现金池按队算，冠军到 6–10 名。
      // 挂在这条上队长在池子页就看得见，不用等打完某一轨才知道有钱。
      rewardType: "custom",
      rewards: [
        { target: "rank", rankFrom: 1, rankTo: 1, kind: "cash", name: "", quantity: 0, amount: 1200 },
        { target: "rank", rankFrom: 2, rankTo: 2, kind: "cash", name: "", quantity: 0, amount: 800 },
        { target: "rank", rankFrom: 3, rankTo: 3, kind: "cash", name: "", quantity: 0, amount: 600 },
        { target: "rank", rankFrom: 4, rankTo: 5, kind: "cash", name: "", quantity: 0, amount: 150 },
        { target: "rank", rankFrom: 6, rankTo: 10, kind: "cash", name: "", quantity: 0, amount: 50 },
        { target: "mvp", rankFrom: 0, rankTo: 0, kind: "item", name: "赛事 MVP 虚拟奖牌", quantity: 1, amount: 0 },
      ],
      map: "",
      status: "registering",
    }),
  });
  console.log(`  ✓ ${pool.title} · ${pool.slug} · ${pool.startsAt}`);
  await call(`/admin/tournaments/${pool.id}`, { method: "PATCH", token, body: JSON.stringify({ status: "registering" }) });
  console.log("  ✓ 状态 registering（开报名闸）");
} else {
  console.log(`  · ${TITLE} · 名额 ${CAP} · 开赛 ${STARTS} · 截止 ${DEADLINE} · 审核闸开`);
}

/* 3. 生成海选 */
console.log(`\n海选 ${DAYS} 天 × ${ROOMS} 房：`);
const gen = await call(`/admin/cup-stages/generate?eventKey=${EVENT}`, {
  method: "POST",
  token,
  body: JSON.stringify({ eventKey: EVENT, track: "qual", days: DAYS, rooms: ROOMS, advance: 4, maxTeams: 20, map: MAPS, hour: 11, minute: 30, startsAt: APPLY ? STARTS : undefined }),
});
for (const c of gen.created ?? []) console.log(`  + ${c.startsAt?.slice(0, 16)} ${c.stage}`);
if ((gen.skipped ?? []).length) console.log(`  跳过已存在 ${(gen.skipped ?? []).length} 场`);

/* 4. 复核 */
const after = await call(`/admin/cup-stages?eventKey=${EVENT}`, { token });
console.log("\n轨道：");
for (const s of after.stages ?? []) console.log(`  ${s.state.padEnd(7)} ${s.label.padEnd(6)} ${s.rows.length} 场`);
console.log(`\n${APPLY ? "重建完成" : "预览完成（--apply 落库）"}`);
