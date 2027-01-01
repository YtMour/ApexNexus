#!/usr/bin/env node
/**
 * 波 P147.2：杯赛全流程本地种子——报名 → 审核 → 抽签，三步都能看见。
 *
 * 为什么要有这个：本地库的 cup_entries 有 23 条（21 条已开通），但**一条报名
 * 都没有**——母赛事开着审核闸，队却没报进来，抽签队列恒 0，审核页也空的。
 * 光看后台面板看不出错不错，得有真数据走一遍。
 *
 * 两种报名口径都造：
 *   · 队长侧 `POST /tournaments/:id/register` —— 落 pending，走审核闸
 *     （拿队长的 JWT 签一个，mint 用 backend 的 JWT_SECRET）
 *   · 后台侧 `POST /admin/tournaments/:id/registrations` —— 运营拍板，
 *     reviewRequired 的赛事也直接记 approved（registration_admin.go 那条注释）
 *
 * 然后：审核通过若干条 → 抽签落库 → 复核房号回写。
 *
 * 用法：
 *   node tools/cup-flow-seed.mjs --base http://127.0.0.1:48880 --token <admin jwt>
 *   node tools/cup-flow-seed.mjs ... --captains 3 --admin 18 --approve 3 --draw
 *   --draw 才落库抽签；不给就 dryRun 预览
 *   --reset 先清掉这一届的报名与房号，从头来
 */
import { readFileSync, existsSync } from "node:fs";
import { createHmac } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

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
const has = (n) => argv.includes(`--${n}`);

const BASE = (val("base") ?? process.env.CUP_BASE ?? "http://127.0.0.1:48880").replace(/\/$/, "");
const EVENT = val("event") ?? "worlds-edge";
const CAPTAINS = Number(val("captains") ?? 3);
const ADMINS = Number(val("admin") ?? 18);
const APPROVE = Number(val("approve") ?? 3);
const DO_DRAW = has("draw");

async function call(path, opts = {}) {
  const url = path.startsWith("/api") ? BASE + path : `${BASE}/api${path}`;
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
  return { status: res.status, json: json?.data ?? json };
}

/** 本地 JWT 直签：容器里的 JWT_SECRET（跟 backend/internal/config 的缺省同源）。 */
function mint(uid) {
  const secret = readFileSync(resolve(ROOT, ".tmp/jwtsecret.txt"), "utf8").trim();
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: "HS256", typ: "JWT" });
  const payload = b64({ uid, sub: uid, iss: "apexnexus", iat: now, exp: now + 86400 });
  const sig = createHmac("sha256", secret).update(`${head}.${payload}`).digest("base64url");
  return `${head}.${payload}.${sig}`;
}

/**
 * SQL 走 **stdin** 而不是命令行参数。
 *
 * 参数那条路在 Windows 上会被 node 的 argv 转义规则二次加工——单引号被吃掉，
 * Postgres 收到 `tournament_id in (1b736c5c-b58d-...)`，报
 * 「trailing junk after numeric literal」。`docker exec -i` + stdin 没有这一层。
 */
function psql(sql) {
  const out = execFileSync("docker", ["exec", "-i", "apexnexus-postgres", "psql", "-U", "apex", "-d", "apexnexus", "-tA"], {
    input: sql,
  }).toString();
  return out
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

const adminToken = val("token") ?? process.env.CUP_TOKEN;
if (!adminToken) throw new Error("要 --token");
console.log(`base ${BASE} · 届 ${EVENT} · 队长侧 ${CAPTAINS} 条 + 后台 ${ADMINS} 条\n`);

/* 1. 报名池 */
const list = await call("/admin/tournaments?page=1&size=300", { token: adminToken });
const cup = (list.json.items ?? []).filter((t) => t.series === EVENT);
const pool = cup.find((t) => !t.stage || t.maxTeams > 20);
if (!pool) throw new Error("没有报名池——先跑 cup-series-rebuild.mjs");
console.log(`报名池 ${pool.title} · ${pool.slug} · 名额 ${pool.maxTeams} · 审核闸 ${pool.reviewRequired ? "开" : "关"}`);

/* 2. 可选：清干净 */
if (has("reset")) {
  // 报名池 + 各轨子赛事的报名全清，房号归零——从头走一遍。
  const ids = [pool.id, ...cup.filter((t) => t.stage).map((t) => t.id)].map((x) => `'${x}'::uuid`).join(",");
  psql(`delete from registrations where tournament_id in (${ids});`);
  psql(`update cup_entries set draw_room='', drawn_at=null where event_key='${EVENT}';`);
  console.log("  已清空这一届的报名与房号\n");
}

/* 3. 战队审核：verify_status 没过审核闸的队，队长侧 register 直接 409
 *    「战队还没通过赛事组审核，通过后才能报名」。这条闸本来就是复用的——
 *    赛事战队管理那一套（Team.verifyStatus），不是杯赛另立的。
 *    种子按审核通过处理：真运营在后台点，这里替它点。 */
const teamIDs = psql(
  `select e.built_team_id::text from cup_entries e
    where e.event_key='${EVENT}' and e.built_team_id <> ''
      and e.built_team_id::uuid in (select id from teams where verify_status <> 'approved');`,
).length;
if (teamIDs) {
  psql(
    `update teams set verify_status='approved', verified_at=now(), verify_note='本地种子：战队审核通过'
      where id in (select e.built_team_id::uuid from cup_entries e
                    where e.event_key='${EVENT}' and e.built_team_id <> '');`,
  );
  console.log(`战队审核 ✓ ${teamIDs} 支补成 approved（队长侧报名的前置闸）\n`);
}
/* 3. 队与队长 */
const rows = psql(
  `select e.built_team_id, e.team_name, t.captain_id
     from cup_entries e join teams t on t.id = e.built_team_id::uuid
    where e.event_key='${EVENT}' and e.built_team_id <> ''
      and not exists (select 1 from registrations r where r.tournament_id='${pool.id}'::uuid and r.team_id=e.built_team_id::uuid)
    order by e.created_at limit 40;`,
);
const pairs = rows.map((r) => {
  const [teamId, name, captainId] = r.split("|");
  return { teamId, name, captainId };
});
console.log(`可报的队 ${pairs.length} 支（未报过的）\n`);

/* 4. 队长侧报名：落 pending，走审核闸 */
let pending = 0;
for (const p of pairs.slice(0, CAPTAINS)) {
  const r = await call(`/tournaments/${pool.slug || pool.id}/register`, {
    method: "POST",
    token: mint(p.captainId),
    body: JSON.stringify({ teamId: p.teamId }),
  });
  const ok = r.status === 200 || r.status === 201;
  if (ok) pending++;
  console.log(`  队长 ${ok ? "✓" : "✗ " + r.status} ${p.name}${ok ? `（${r.json?.reviewStatus ?? "?"}）` : ` ${JSON.stringify(r.json).slice(0, 90)}`}`);
}

/* 5. 后台侧报名：运营拍板，直接 approved */
let added = 0;
for (const p of pairs.slice(CAPTAINS, CAPTAINS + ADMINS)) {
  const r = await call(`/admin/tournaments/${pool.id}/registrations`, {
    method: "POST",
    token: adminToken,
    body: JSON.stringify({ teamId: p.teamId }),
  });
  const ok = r.status === 200 || r.status === 201;
  if (ok) added++;
  else console.log(`  后台 ✗ ${r.status} ${p.name} ${JSON.stringify(r.json).slice(0, 90)}`);
}
console.log(`  后台直添 ✓ ${added} 条（reviewRequired 的赛事也记 approved）\n`);

/* 6. 审核通过前 N 条 pending */
const pendingRows = psql(
  `select r.id, t.name from registrations r join teams t on t.id=r.team_id
    where r.tournament_id='${pool.id}'::uuid and r.status='pending' order by r.created_at limit ${APPROVE};`,
);
let approved = 0;
for (const row of pendingRows) {
  const [id] = row.split("|");
  const r = await call(`/admin/registrations/${id}/actions`, {
    method: "POST",
    token: adminToken,
    body: JSON.stringify({ action: "review-approve", note: "本地种子：审核通过" }),
  });
  const ok = r.status === 200;
  if (ok) approved++;
  else console.log(`  审核 ✗ ${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
}
console.log(`审核通过 ✓ ${approved} 条\n`);

/* 7. 抽签 */
const draw = await call(`/admin/cup-entries/draw?eventKey=${EVENT}`, {
  method: "POST",
  token: adminToken,
  body: JSON.stringify({ eventKey: EVENT, track: "qual", dryRun: !DO_DRAW }),
});
const d = draw.json;
console.log(`抽签${DO_DRAW ? "（落库）" : "（预览）"}：队列 ${d.queued} · 落房 ${d.placed} · 超员 ${d.overflow?.length ?? 0}`);
for (const r of (d.rooms ?? []).slice(0, 8)) {
  if (r.teams.length) console.log(`  ${r.title.padEnd(34)} ${r.teams.length}/${r.capacity}`);
}

/* 8. 复核 */
const after = await call(`/admin/cup-assignments?eventKey=${EVENT}`, { token: adminToken });
let filled = 0;
for (const t of after.json.tournaments ?? []) {
  if ((t.teams ?? []).length) filled += t.teams.length;
}
const drawn = psql(`select count(*) from cup_entries where event_key='${EVENT}' and draw_room<>'';`)[0];
const regs = psql(
  `select coalesce(review_status,'(空)')||'/'||status||' ×'||count(*) as n from registrations where tournament_id='${pool.id}'::uuid group by review_status, status order by 1;`,
);
console.log(`\n复核：分场面板 ${filled} 队 · draw_room 回写 ${drawn} 条`);
for (const r of regs) console.log(`  报名 ${r}`);