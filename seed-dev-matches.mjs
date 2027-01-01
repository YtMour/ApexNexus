// seed-dev-matches.mjs —— 给 dev 的 metal-cup-1-e2e 灌 8 局 match_results，
// 让 /admin/laurels 有赛点制行可看（byEvent 吃 matches + match_results）。
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";

const DIR = "C:/Users/YM/Downloads";
const TID = "2d13bd99-5412-4192-a149-a91ea700f732";
const CAP = "33f8f134-fc11-4a5a-bbbd-8a630ae201bc";

function rows(text) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter(Boolean);
  const head = lines[0].split(",").map((c) => c.replace(/"/g, ""));
  return lines.slice(1).map((l) => {
    const cells = l.match(/("[^"]*"|[^,]+)/g).map((c) => c.replace(/^"|"/g, ""));
    const o = {};
    head.forEach((h, i) => (o[h] = cells[i]));
    return o;
  });
}

const overall = rows(readFileSync(`${DIR}/23732_overall.csv`, "utf8"));
const killsByGameTeam = {};
for (let i = 1; i <= 8; i++) {
  for (const g of rows(readFileSync(`${DIR}/23732_${i}.csv`, "utf8"))) {
    const k = `${g["Team Name"]}|${i}`;
    killsByGameTeam[k] = (killsByGameTeam[k] ?? 0) + (Number(g.Kills) || 0);
  }
}

const q = (s) => execSync(`docker exec -i apexnexus-postgres psql -U apex -d apexnexus -t -A -c ${JSON.stringify(s)}`).toString().trim().split("\n")[0];

const teamIds = {};
for (const r of overall) {
  const name = r["Team Name"];
  const esc = name.replace(/'/g, "''");
  const tag8 = name.replace(/ /g, "").slice(0, 8).toUpperCase();
  const short = ("S" + name.split("").reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7).toString(36).toUpperCase()).slice(0, 8);
  let id = q(`select id::text from teams where name = '${esc}' limit 1`);
  if (!id) {
    const insert = (tag) => q(
      `insert into teams (id, name, tag, logo_url, description, captain_id, invite_code, created_at, updated_at) ` +
      `values (gen_random_uuid(), '${esc}', '${tag}', '', '', '${CAP}', '${short}', now(), now()) returning id::text`,
    );
    try {
      id = insert(tag8);
    } catch {
      id = insert(short);
    }
  }
  teamIds[name] = id;
}
console.log("teams:", Object.keys(teamIds).length);

const midOf = {};
for (let n = 1; n <= 8; n++) {
  midOf[n] = q(`insert into matches (id, tournament_id, match_number, status, finished_at, created_at) values (gen_random_uuid(), '${TID}', ${n}, 'completed', now(), now()) returning id::text`);
}
console.log("matches:", Object.keys(midOf).length);

let ins = 0;
for (let n = 1; n <= 8; n++) {
  for (const r of overall) {
    const name = r["Team Name"];
    const places = (r.placementArray || "").split(",").map((x) => Number(x.trim()));
    const placement = places[n - 1];
    if (!placement || placement < 1 || placement > 20) continue;
    const kills = killsByGameTeam[`${name}|${n}`] ?? 0;
    q(`insert into match_results (id, match_id, tournament_id, team_id, placement, kills, points, created_at) values (gen_random_uuid(), '${midOf[n]}', '${TID}', '${teamIds[name]}', ${placement}, ${kills}, 0, now())`);
    ins++;
  }
}
console.log("results:", ins);