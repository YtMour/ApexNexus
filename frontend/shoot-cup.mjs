// 波 P140 验收截图：hero / 速览+赛程 / 奖池+须知 / 阵容+报名 / 名单 / 页脚 / 窄屏
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

const OUT = "D:/ApexNexus/shots-cup";
mkdirSync(OUT, { recursive: true });
const URL = process.argv[2] ?? "http://127.0.0.1:18799/worlds-edge-cup";
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
});

async function shoot(w, h, tag, full) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push(String(e)));
  await page.goto(URL, { waitUntil: "networkidle" });
  await page.waitForTimeout(1800);
  // 冻结滚动驱动动画，免得截图抓到入场中间态
  await page.addStyleTag({
    content: `*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition:none!important}`,
  });
  await page.waitForTimeout(400);
  if (full) {
    await page.screenshot({ path: `${OUT}/${tag}-full.png`, fullPage: true });
  } else {
    await page.screenshot({ path: `${OUT}/${tag}-top.png` });
    for (const id of ["facts", "stages", "prize", "rules", "crew", "signup", "teams"]) {
      await page.evaluate((sid) => {
        const el = document.getElementById(sid);
        if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 148, behavior: "instant" });
      }, id);
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${OUT}/${tag}-${id}.png` });
    }
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${OUT}/${tag}-footer.png` });
  }
  const toc = await page.evaluate(() => {
    const a = document.querySelector(".toc a[aria-current='true']");
    return a ? a.textContent : null;
  });
  console.log(tag, "aria-current =", toc, errs.length ? "ERR " + errs.join(" | ") : "clean");
  await ctx.close();
}

await shoot(1600, 950, "w");
// 移动：按锚点分段截，一张 10000px 长图看不清
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
await page.goto(URL, { waitUntil: "networkidle" });
await page.waitForTimeout(1800);
await page.addStyleTag({ content: `*,*::before,*::after{animation-duration:0s!important;transition:none!important}` });
for (const id of ["home", "facts", "stages", "prize", "rules", "crew", "signup"]) {
  await page.evaluate((sid) => {
    const el = document.getElementById(sid);
    if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - (sid === "home" ? 0 : 120), behavior: "instant" });
  }, id);
  await page.waitForTimeout(450);
  await page.screenshot({ path: `${OUT}/m-${id}.png` });
}
console.log("mobile sections done");
await ctx.close();
await browser.close();