// 波 P145.9：杯赛管理目检——登录后台、逐屏拍。
//
// 用法：node tools/shoot-cup-admin.mjs [base]
//   base 缺省 http://127.0.0.1:48773
// 凭据：CUP_USER / CUP_PASS（默认 test / 123456789），或 CUP_TOKEN 直接塞。
// 出图：D:/ApexNexus/shots-cup-admin/
import { chromium } from "playwright-core";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const BASE = (process.argv[2] ?? "http://127.0.0.1:48773").replace(/\/$/, "");
const OUT = "D:/ApexNexus/shots-cup-admin";
mkdirSync(OUT, { recursive: true });

const USER = process.env.CUP_USER ?? "test";
const PASS = process.env.CUP_PASS ?? "123456789";

const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
});
const ctx = await browser.newContext({ viewport: { width: 1680, height: 1050 }, deviceScaleFactor: 1.5 });

// 登录拿 token（走 API，不经 UI——验证码可能拦）
// token + user 一起塞：auth store 的 STORAGE_KEY 存的是 {token, user}，
// user 给 null 时 AdminApp 的 gate 当没登录，/admin/cup-seasons 直接弹回首页。
let token = process.env.CUP_TOKEN ?? "";
let user = null;
if (!token) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ login: USER, password: PASS }),
  });
  const body = await res.json();
  token = body?.data?.token ?? body?.token ?? "";
  user = body?.data?.user ?? body?.user ?? null;
  console.log(token ? `登录 ok（${user?.username ?? "?"} / ${user?.role ?? "?"}）` : "登录没拿到 token：" + JSON.stringify(body).slice(0, 200));
}
if (token && !user) {
  const me = await fetch(`${BASE}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
  const body = await me.json();
  user = body?.data?.user ?? body?.data ?? body?.user ?? null;
}
if (token) {
  console.log(`注入身份 ${user?.username ?? "?"} / ${user?.role ?? "?"}`);
  await ctx.addInitScript(
    ([t, u]) => window.localStorage.setItem("apexnexus.auth", JSON.stringify({ token: t, user: u })),
    [token, user],
  );
  writeFileSync("D:/ApexNexus/.tmp/cupadmin-token.txt", token);
}

const errors = [];
const page = await ctx.newPage();
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text().slice(0, 200));
});
page.on("pageerror", (e) => errors.push("pageerror: " + String(e).slice(0, 200)));

const shots = [
  ["cup-seasons", "/admin/cup-seasons"],
  ["cup-standings", "/admin/cup-standings"],
  ["tournaments", "/admin/tournaments"],
  ["cup-entries", "/admin/cup-entries"],
];

// 杯赛积分榜：点「预览」出抽签结果，拍分房面板。
async function shotDraw() {
  await page.goto(BASE + "/admin/cup-standings", { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForTimeout(5000);
  const btn = await page.$('button:has-text("预览")');
  if (!btn) {
    console.log("cup-draw        没找到预览按钮");
    return;
  }
  await btn.click();
  await page.waitForTimeout(3500);
  const panel = await page.$('text=海选分房抽签');
  if (panel) await panel.scrollIntoViewIfNeeded().catch(() => {});
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${OUT}/cup-draw.png` });
  const text = (await page.textContent("body")) ?? "";
  console.log("cup-draw        ", /没进队列/.test(text) ? "有「没进队列」卡" : "无", /预览：/.test(text) ? "有 toast" : "");
}

for (const [name, path] of shots) {
  try {
    await page.goto(BASE + path, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForTimeout(3500);
    await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: false });
    const text = (await page.textContent("body")) ?? "";
    const nan = text.match(/NaN[^ ]{0,20}/g);
    console.log(`${name.padEnd(14)} ${nan ? "NaN×" + nan.length + " → " + [...new Set(nan)].slice(0, 4).join(" | ") : "无 NaN"}`);
  } catch (e) {
    console.log(`${name.padEnd(14)} 失败：${String(e).slice(0, 120)}`);
  }
}

// 杯赛管理：点第一行 → 拍概览 → 再点「阶段轨道」页签拍一张
async function shotDetail(name, tabText) {
  await page.goto(BASE + "/admin/cup-seasons", { waitUntil: "domcontentloaded", timeout: 45000 });
  await page.waitForTimeout(3200);
  const rows = await page.$$("tbody tr button");
  if (rows.length) {
    await rows[0].click();
    await page.waitForTimeout(2200);
  }
  if (tabText) {
    const tab = await page.$(`button:has-text("${tabText}")`);
    if (tab) {
      await tab.click();
      await page.waitForTimeout(2200);
    } else {
      console.log(`  页签「${tabText}」没找到`);
    }
  }
  // 详情面板在长列表下面——不滚就拍到列表头。
  const panel = await page.$("text=复制");
  if (panel) {
    await panel.scrollIntoViewIfNeeded().catch(() => {});
    await page.waitForTimeout(900);
  }
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: false });
  const text = (await page.textContent("body")) ?? "";
  const nan = text.match(/NaN[^ ]{0,16}/g);
  console.log(`${name.padEnd(16)} 行 ${rows.length}${nan ? " · NaN×" + nan.length : ""}`);
}

try {
  await shotDetail("cup-detail", null);
  await shotDetail("cup-tracks", "阶段轨道");
  await shotDraw();
} catch (e) {
  console.log("详情失败：", String(e).slice(0, 160));
}

if (errors.length) {
  console.log("\n控制台错误：");
  for (const e of [...new Set(errors)].slice(0, 10)) console.log("  ·", e);
}
await browser.close();