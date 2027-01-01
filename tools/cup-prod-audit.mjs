#!/usr/bin/env node
/**
 * 杯赛线上验收（波 P143.1）——不登录、不开浏览器，直接扒 chunk 对账。
 *
 * 杯页路由过 CupGate（cup.enabled + cup.roles 白名单），访客多半 404，
 * 所以「打开页面看一眼」这条路要账号。改成从静态产物反推：
 *   1. GET /api/health                → version / git_sha
 *   2. GET /                          → meta[name=build] 构建戳
 *   3. GET /static/index-*.js         → 找 CupGate-*.js
 *   4. GET /static/CupGate-*.js       → 找 WorldsEdgeCup-*.js
 *   5. 两个 chunk 逐个扫演示串         → 有命中就是 CUP_DEMO 没折干净
 *
 * 用法：node tools/cup-prod-audit.mjs [base]
 *   base 缺省 https://evo.apexcup.xyz
 */
const BASE = (process.argv[2] ?? "https://evo.apexcup.xyz").replace(/\/$/, "");

/** 演示态才会出现在页面上的字符串。 */
const DEMO_WORDS = [
  "示例名单", "仅供演示", "重置演示", "模拟提交报名", "模拟报名",
];

/**
 * 杯赛示例名单的队名与队长昵称——波 P144.3 把 demoTeams 搬进 event.ts
 * 成 cupRoster，后台的杯赛管理要按名额切正式与候补，得读同一份。
 * 于是它们进了入口 chunk（CupSeasons 与杯页共享 event.ts），不再受
 * CUP_DEMO 折叠保护。接了真实报名接口之后这一组可以撤掉。
 */
const ROSTER_WORDS = [
  "霜火小队", "橘子汽水", "企鹅冲锋队", "雪线之上", "晴空万里", "星轨列车",
  "暗号电台", "夜航星",
  "小雪", "冰块", "松露", "风铃", "布丁",
];

/** 真内容抽查——反过来证明 chunk 不是空壳。 */
const REAL_WORDS = [
  "世界尽头杯", "参赛须知", "地图轮换", "名次分", "3,150",
  "落地保护", "举报与申诉", "小青年", "卡卡西", "不限局数",
  "WALLHACK", "Pulsar", "EPZ", "致动",
];

const hit = (text, word) => text.split(word).length - 1;

async function grab(path) {
  const res = await fetch(BASE + path);
  const body = await res.text();
  if (!res.ok) throw new Error(`${path} → HTTP ${res.status}`);
  return body;
}

const pick = (text, re) => [...new Set(text.match(re) ?? [])];

const health = JSON.parse(await grab("/api/health")).data;
console.log(`版本   v${health.version}  commit ${health.git_sha}  ${health.status}`);

const html = await grab("/");
const stamp = html.match(/<meta name="build" content="([^"]+)"/)?.[1] ?? "?";
console.log(`构建戳 ${stamp}`);

const entryName = pick(html, /\/static\/index-[A-Za-z0-9_-]+\.js/)[0];
const entry = await grab(entryName);
console.log(`入口   ${entryName}  ${entry.length}B`);

// 杯赛数据（event.ts）被 AppShell 与 CupGate 共用，Vite 提到入口 chunk
console.log("\n赛事数据（入口 chunk）");
for (const w of REAL_WORDS) {
  const n = hit(entry, w);
  if (n) console.log(`  ✓ ${w} ×${n}`);
}

const gateName = pick(entry, /CupGate-[A-Za-z0-9_-]+\.js/)[0];
const gate = await grab("/static/" + gateName);
const cupName = pick(gate, /WorldsEdgeCup-[A-Za-z0-9_-]+\.js/)[0];
const cup = await grab("/static/" + cupName);
console.log(`\n杯页   ${cupName}  ${cup.length}B`);

const blobs = { [entryName]: entry, [cupName]: cup };
let leaks = 0;
let roster = 0;
for (const w of DEMO_WORDS) {
  for (const [name, text] of Object.entries(blobs)) {
    const n = hit(text, w);
    if (n) {
      console.log(`  ✗ ${w} ×${n}  在 ${name}`);
      leaks += n;
    }
  }
}
for (const w of ROSTER_WORDS) {
  for (const text of Object.values(blobs)) roster += hit(text, w);
}
console.log(leaks ? `\n演示串漏 ${leaks} 处——CUP_DEMO 没折干净` : `\n演示串 0 处——生产构建干净`);
console.log(roster ? `示例名单 ${roster} 处（cupRoster 随入口 chunk 进生产，接了真接口再撤）` : "");

// 素材名两种形态：`ammo/light-C4g_6MZl.webp`（子目录）与 `cup-BPY58GM0.webp`（顶层），
// 前缀里混着 badge / example-history 这类带连字符的词，所以先捞全部 .webp 再按
// 结尾 8 位 hash 过滤——正则在 `-[A-Za-z0-9_-]{8}` 上会被前缀的连字符吃掉。
const assets = pick(cup, /[A-Za-z0-9_.\-/]+\.webp/g).filter((n) => /-[A-Za-z0-9_-]{8}\.webp$/.test(n));
console.log(`素材   ${assets.length} 个 webp 被 chunk 引用`);
process.exitCode = leaks ? 1 : 0;