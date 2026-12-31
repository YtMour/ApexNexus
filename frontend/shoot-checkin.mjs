import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
const OUT = "D:/ApexNexus/shots-cup";
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe" });
for (const [path, tag] of [["/cup-checkin", "checkin"], ["/cup-checkin/submissions", "lookup"]]) {
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push(String(e)));
  await page.goto("http://127.0.0.1:18799" + path, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  await page.addStyleTag({ content: `*,*::before,*::after{animation-duration:0s!important;transition:none!important}` });
  await page.screenshot({ path: `${OUT}/${tag}-top.png` });
  await page.evaluate(() => window.scrollTo(0, 900));
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/${tag}-mid.png` });
  console.log(tag, errs.length ? "ERR " + errs.join("|") : "clean");
  await ctx.close();
}
await browser.close();
