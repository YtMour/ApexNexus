import { chromium } from "playwright-core";
const BASE = "http://127.0.0.1:48773";
const token = (await import("node:fs")).readFileSync(process.env.TOKFILE ?? "D:/ApexNexus/.tmp/admintok.txt", "utf8").trim();
const browser = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe" });
const ctx = await browser.newContext({ viewport: { width: 1680, height: 1050 }, deviceScaleFactor: 1.5 });
const me = await (await fetch(BASE + "/api/auth/me", { headers: { Authorization: "Bearer " + token } })).json();
const user = me?.data?.user ?? me?.data ?? null;
console.log("身份", user?.username, user?.role);
await ctx.addInitScript(([t, u]) => localStorage.setItem("apexnexus.auth", JSON.stringify({ token: t, user: u })), [token, user]);
const page = await ctx.newPage();
const errs = [];
page.on("pageerror", (e) => errs.push(String(e).slice(0, 140)));
await page.goto(BASE + "/worlds-edge-cup", { waitUntil: "domcontentloaded", timeout: 60000 });
await page.waitForTimeout(6000);
// 资讯弹窗会盖住整页——Esc 关掉，再点一次兜底。
await page.keyboard.press("Escape").catch(() => {});
await page.waitForTimeout(600);
const close = await page.$('button[aria-label="关闭"], [role=dialog] button:has-text("×")');
if (close) await close.click().catch(() => {});
await page.waitForTimeout(600);
const text = (await page.textContent("body")) ?? "";
for (const w of ["赛程安排", "报名", "海选", "系列赛事", "我的战队", "比赛时间待公布"]) {
  console.log(" ", w, text.includes(w) ? "✓" : "·");
}
// 滚到赛程安排
const anchor = await page.$("#schedule");
if (anchor) { await anchor.scrollIntoViewIfNeeded(); await page.waitForTimeout(1500); }
await page.screenshot({ path: "D:/ApexNexus/shots-cup-admin/cup-page-schedule.png" });
const mine = await page.$(".cup-panels");
if (mine) { await mine.scrollIntoViewIfNeeded(); await page.waitForTimeout(1200); await page.screenshot({ path: "D:/ApexNexus/shots-cup-admin/cup-page-mine.png" }); }
console.log(errs.length ? "pageerror: " + errs.slice(0, 3).join(" | ") : "无 pageerror");
await browser.close();
