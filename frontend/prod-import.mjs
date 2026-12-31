// prod-import.mjs —— 生产导入 23732 金属杯 #1：登录 → 找场 → 预览 → 确认 → 核验。
// 用法：node prod-import.mjs <token> [--apply]
import { readFileSync } from "node:fs";

const BASE = "https://www.apexcup.xyz";
const DIR = "C:/Users/YM/Downloads";
const token = process.argv[2];
const apply = process.argv.includes("--apply");
if (!token) {
  console.log("用法：node prod-import.mjs <token> [--apply]");
  process.exit(1);
}
const H = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };

const me = await fetch(`${BASE}/api/auth/me`, { headers: H }).then((r) => r.json());
const user = me.data ?? me.user ?? me;
console.log("登录：", user.username ?? user.nickname ?? user.id, "| 权限 ok:", !me.error);
if (me.error) process.exit(1);

const names = ["23732_1.csv", "23732_2.csv", "23732_3.csv", "23732_4.csv", "23732_5.csv",
  "23732_6.csv", "23732_7.csv", "23732_8.csv", "23732_overall.csv", "23732_overall (1).csv"];
const files = names.map((name) => ({ name, text: readFileSync(`${DIR}/${name}`, "utf8") }));

const list = await fetch(`${BASE}/api/admin/tournaments`, { headers: H }).then((r) => r.json());
const items = (list.data ?? list).items ?? [];
const tour = items.find((t) => (t.title || "").includes("金属杯 #1") && !t.title.includes("训练"))
  ?? items.find((t) => (t.title || "").includes("金属杯"));
if (!tour) {
  console.log("没找到金属杯 #1；前几场：", items.slice(0, 5).map((t) => t.title).join(" / "));
  process.exit(1);
}
console.log("场次：", tour.id, "|", tour.title, "|", tour.status);

const imports = await fetch(`${BASE}/api/admin/elo/imports`, { headers: H }).then((r) => r.json());
const rows = (imports.data ?? imports).items ?? [];
const existing = rows.find((r) => r.tournamentId === tour.id);
console.log("既有导入行：", existing ? `${existing.id.slice(0, 8)} weight=${existing.eloWeight} final=${existing.final}` : "无");

const body = {
  tournamentId: tour.id,
  title: tour.title,
  playedAt: new Date().toISOString(),
  eloWeight: existing?.eloWeight ?? 0.8,
  final: true,
  assumeFull: false,
  files,
};
if (existing?.id) body.importId = existing.id;

const prev = await fetch(`${BASE}/api/admin/elo/imports/preview`, { method: "POST", headers: H, body: JSON.stringify(body) }).then((r) => r.json());
const pv = prev.data ?? prev;
console.log("预览：", pv.problem ? `PROBLEM ${pv.problem.title} :: ${(pv.problem.items ?? []).join("；")}`
  : `teams=${pv.teams?.length ?? "?"} players=${pv.players?.length ?? "?"} played=${pv.played} blockers=${(pv.blockers ?? []).length}`);
if (pv.problem) process.exit(2);

if (!apply) {
  console.log("只预览（加 --apply 确认导入）");
  process.exit(0);
}
const done = await fetch(`${BASE}/api/admin/elo/imports`, { method: "POST", headers: H, body: JSON.stringify(body) }).then((r) => r.json());
const d = done.data ?? done;
console.log("导入：", d.error?.message ?? `ok teams=${d.teams?.length ?? "?"} players=${d.players?.length ?? "?"} played=${d.played}`);
if (done.error) process.exit(3);

const board = await fetch(`${BASE}/api/tournaments/${tour.id}/elo-standings`, { headers: H }).then((r) => r.json());
const teams = (board.data ?? board).teams ?? board.rows ?? [];
console.log("ELO 榜队伍数：", teams.length);