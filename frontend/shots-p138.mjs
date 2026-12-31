// shots-p138.mjs —— 波 P138 社区专属赛事密码验收截图。
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

const BASE = "http://localhost:48773";
const API = "http://localhost:48880";
const OUT = new URL("../shots-p138/", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1");
mkdirSync(OUT, { recursive: true });
const SLUG = "ep-preview-match-point";
const PW = "apex2026";

const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
const page = await ctx.newPage();
const login = await fetch(`${API}/api/auth/login`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ login: "123", password: "123" }),
}).then((r) => r.json());
const token = login.data?.token ?? login.token;
const me = await fetch(`${API}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json());
await page.goto(`${BASE}/`);
await page.evaluate(([t, u]) => localStorage.setItem("apexnexus.auth", JSON.stringify({ token: t, user: u })), [token, me.data ?? me.user ?? me]);
console.log("logged in");

async function shot(name) {
  await page.screenshot({ path: OUT + name });
  console.log("shot", name);
}
async function safe(label, fn) {
  try { await fn(); } catch (e) { console.log("!!", label, "-", String(e.message ?? e).split("\n")[0]); }
}
async function dismiss() {
  for (let i = 0; i < 2; i++) { await page.keyboard.press("Escape"); await page.waitForTimeout(300); }
}
async function go(url, wait = 2200) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(wait);
  await dismiss();
}

// ① 列表锁标。
await go(`${BASE}/tournaments`, 3000);
await safe("search", async () => {
  await page.locator('input[placeholder*="搜索"], input[placeholder*="标题"]').first().fill("EP 演示");
  await page.waitForTimeout(800);
  // 演示场是已结束——列表默认不显示已结束，点 chip 放出来。
  await page.locator("button", { hasText: /^已结束$/ }).first().click({ timeout: 4000, force: true });
  await page.waitForTimeout(1200);
});
await safe("scroll card", () => page.locator('a[aria-label*="进入赛场"]').first().scrollIntoViewIfNeeded({ timeout: 5000 }));
await page.waitForTimeout(400);
await shot("01-list-lock-badge.png");

// ② 门禁页——匿名视角（门禁是社区口径；123 是 admin，详情直接放行看不到门）。
await page.evaluate(() => {
  localStorage.removeItem("apexnexus.auth");
  Object.keys(localStorage)
    .filter((k) => k.startsWith("apexnexus.unlock."))
    .forEach((k) => localStorage.removeItem(k));
});
await go(`${BASE}/tournaments/${SLUG}`, 2500);
await shot("02-gate.png");

// ③ 错密码。
await safe("type wrong", () => page.locator('input[type="password"]').first().fill("apex2027"));
await safe("submit wrong", () => page.locator("button:visible", { hasText: "进入赛场" }).first().click({ force: true }));
await page.waitForTimeout(1500);
await shot("03-gate-wrong.png");

// ④ 对密码 → 全页。
page.on("response", (res) => {
  const u = res.url();
  if (u.includes("/standings")) {
    const tok = res.request().headers()["x-unlock-token"];
    console.log("  net", res.status(), "token:", tok ? tok.slice(0,12)+"…" : "NONE");
  }
});
await safe("type right", () => page.locator('input[type="password"]').first().fill(PW));
await safe("submit right", () => page.locator("button:visible", { hasText: "进入赛场" }).first().click({ force: true }));
await page.waitForTimeout(9000);
await shot("04-unlocked.png");

// ⑤ 后台编辑弹窗密码字段（回 admin）。
await page.evaluate(([t, u]) => localStorage.setItem("apexnexus.auth", JSON.stringify({ token: t, user: u })), [token, me.data ?? me.user ?? me]);
await go(`${BASE}/admin/tournaments`, 3000);
await safe("status finished", () => page.locator("select").first().selectOption({ label: "已结束" }));
await page.waitForTimeout(800);
await safe("search", async () => {
  await page.locator('input[placeholder*="标题"]').first().fill("EP 演示");
  await page.waitForTimeout(1200);
});
await safe("open editor", () =>
  page.evaluate(() => {
    const holders = [...document.querySelectorAll("div,li,tr")]
      .filter((el) => (el.textContent || "").includes("EP 演示") && el.querySelector("button svg"));
    holders.sort((a, b) => a.textContent.length - b.textContent.length);
    const row = holders[0];
    const svgs = row ? [...row.querySelectorAll("button svg")] : [];
    const pencil = svgs.find((s) => (s.getAttribute("class") || "").includes("pencil")) ?? svgs[2];
    pencil?.closest("button")?.click();
  }),
);
await page.waitForTimeout(1800);
await safe("scroll password", () =>
  page.evaluate(() => {
    const el = document.getElementById("et-access-password");
    el?.scrollIntoView({ block: "center" });
  }),
);
await page.waitForTimeout(500);
await shot("05-admin-password-field.png");

await browser.close();
console.log("done →", OUT);