// shots-p137.mjs —— P137 波四件功能的本地验收截图（一次性脚本 v3）。
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

const BASE = "http://localhost:48773";
const API = "http://localhost:48880";
const OUT = new URL("../shots-p137/", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1");
mkdirSync(OUT, { recursive: true });

const TEAM = "d703bd76-84fd-4a00-9ef6-5414d7b7d1c5";
const SLUG = "ep-preview-match-point";

const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
const page = await ctx.newPage();

const login = await fetch(`${API}/api/auth/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ login: "123", password: "123" }),
}).then((r) => r.json());
const token = login.data?.token ?? login.token;
const me = await fetch(`${API}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json());
const user = me.data ?? me.user ?? me;
await page.goto(`${BASE}/`);
await page.evaluate(
  ([t, u]) => localStorage.setItem("apexnexus.auth", JSON.stringify({ token: t, user: u })),
  [token, user],
);
console.log("logged in as", user?.username ?? "?");

async function shot(name) {
  await page.screenshot({ path: OUT + name, fullPage: false });
  console.log("shot", name);
}
async function safe(label, fn) {
  try {
    await fn();
  } catch (e) {
    console.log("!!", label, "-", String(e.message ?? e).split("\n")[0]);
  }
}
// 公告弹窗（新人上路）每页都弹一次——Escape 关掉。
async function dismiss() {
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(350);
  }
}
async function go(url, wait = 2200) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(wait);
  await dismiss();
}
async function clickText(text) {
  await page.locator(`text=${text}`).first().click({ timeout: 8000, force: true });
}

// ① 用户端签到 tab。
await go(`${BASE}/tournaments/${SLUG}`, 2500);
await safe("tab checkin", () => clickText("队伍签到"));
await page.waitForTimeout(1500);
await safe("scroll wall", () => page.locator("text=已签到").first().scrollIntoViewIfNeeded({ timeout: 5000 }));
await page.waitForTimeout(400);
await safe("sign one", async () => {
  // 按钮贴着折线 + 墙有进场动画——evaluate 滚到中心直点，绕过 playwright 的 actionability。
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll("button")].find((b) => (b.textContent || "").trim() === "签到");
    btn?.scrollIntoView({ block: "center" });
    btn?.click();
  });
});
await page.waitForTimeout(1500);
await shot("01-checkin-user.png");

// ② 后台签到页。
await go(`${BASE}/admin/checkins`, 2500);
await shot("02-checkin-admin.png");

// ③ 后台品牌轮播输入：商城管理 → 品牌 tab → 测试品牌 → 编辑。
await go(`${BASE}/admin/shop`, 3000);
await safe("brands tab", () => clickText("合作品牌"));
await page.waitForTimeout(1200);
await safe("open brand editor", async () => {
  await page.locator("text=测试品牌").first().click({ timeout: 5000, force: true });
  await page.waitForTimeout(800);
  await page.locator("button:visible", { hasText: "编辑" }).first().click({ timeout: 5000, force: true });
  await page.waitForTimeout(1500);
});
await safe("scroll carousel", () =>
  page.locator("text=品牌轮播（可选）").first().scrollIntoViewIfNeeded({ timeout: 5000 }),
);
await safe("expand carousel", () => clickText("品牌轮播（可选）"));
await page.waitForTimeout(700);
await shot("03-brand-carousel-admin.png");
await safe("close dialog", () => page.keyboard.press("Escape"));
await page.waitForTimeout(500);

// ④ 公开品牌页。
await go(`${BASE}/store/brands/p107alpha`, 2500);
await shot("04-brand-page.png");

// ⑤ 解锁：演示场 updatedAt 是零值——归档缓冲把它沉进「已结束」视图；
// 状态切已结束 + 搜索 + 行内铅笔（evaluate 直点）。
await go(`${BASE}/admin/tournaments`, 3000);
await safe("status finished", () => page.locator("select").first().selectOption({ label: "已结束" }));
await page.waitForTimeout(800);
await safe("search", async () => {
  await page.locator('input[placeholder*="标题"]').first().fill("EP 演示");
  await page.waitForTimeout(1200);
});
await safe("open tournament editor", async () => {
  const clicked = await page.evaluate(() => {
    const holders = [...document.querySelectorAll("div,li,tr")]
      .filter((el) => (el.textContent || "").includes("EP 演示") && el.querySelector("button svg"));
    holders.sort((a, b) => a.textContent.length - b.textContent.length);
    const row = holders[0];
    const svgs = row ? [...row.querySelectorAll("button svg")] : [];
    const pencil = svgs.find((s) => (s.getAttribute("class") || "").includes("pencil")) ?? svgs[2];
    if (!pencil) return "no svg in row";
    pencil.closest("button").click();
    return "clicked " + (pencil.getAttribute("class") || "").slice(0, 30);
  });
  console.log("  pencil:", clicked);
  await page.waitForTimeout(1800);
});
await safe("scroll landing", () =>
  page.evaluate(() => {
    // 弹窗内部滚动容器——叶文本搜索不稳，直接滚所有可滚 div 到落点区。
    const scrollers = [...document.querySelectorAll("div")].filter((d) => d.scrollHeight > d.clientHeight + 200);
    scrollers.forEach((d) => d.scrollTo(0, 1500));
  }),
);
await page.waitForTimeout(500);
await shot("05-unlock-landing.png");

// ⑥ 职业小卡：个人档案 →「我的选手卡片」（演示队长有绑定 Overstat，8 局试算）。
await go(`${BASE}/profile`, 2500);
await safe("open player card", () => clickText("我的选手卡片"));
await page.waitForTimeout(3000);
await shot("06-pro-card.png");

await browser.close();
console.log("done →", OUT);