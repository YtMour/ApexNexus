// 波 P147.5：杯赛全流程巡屏——从队长点报名到运营抽签，每一屏拍一张。
//
// 两个身份两个 context：队长（有队那张卡才渲染）与管理员（后台）。
// 数据在拍之前用 API 摆好：报名 → 审核中 → 抽到房，三个态各拍一张。
//
// 用法：node shoot-cup-flow.mjs [base]
//   base 缺省 http://127.0.0.1:48773（前台）/ 48880（API）
// 出图：D:/ApexNexus/shots-cup-flow/
// token：.tmp/captain.txt（队长）与 .tmp/admintok.txt（管理），或 TOKFILE / ADMTOKFILE 指过去。
import { chromium } from "playwright-core";
import { readFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";

const BASE = (process.argv[2] ?? "http://127.0.0.1:48773").replace(/\/$/, "");
const API = process.env.CUP_API ?? "http://127.0.0.1:48880";
const OUT = "D:/ApexNexus/shots-cup-flow";
mkdirSync(OUT, { recursive: true });

const read = (p) => readFileSync(p, "utf8").trim();
const capToken = read(process.env.TOKFILE ?? "D:/ApexNexus/.tmp/captain.txt");
const admToken = read(process.env.ADMTOKFILE ?? "D:/ApexNexus/.tmp/admintok.txt");

async function api(path, opts = {}) {
  const url = path.startsWith("/api") ? API + path : `${API}/api${path}`;
  const res = await fetch(url, {
    ...opts,
    headers: {
      ...(opts.body ? { "Content-Type": "application/json" } : {}),
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    },
  });
  const text = await res.text();
  try {
    const j = JSON.parse(text);
    return { status: res.status, data: j?.data ?? j };
  } catch {
    return { status: res.status, data: text.slice(0, 120) };
  }
}

/* --------------------------- 摆数据 --------------------------- */

const me = (await api("/cup/me", { token: capToken })).data;
const pool = me.entryTournament;
const teamId = me.team?.id;
console.log(`队长 ${me.team?.name} · 池 ${pool?.title} · team ${teamId}`);

/** 这支队在池子里的报名行 id（没有就 null）。 */
async function myRegID() {
  const m = (await api("/cup/me", { token: capToken })).data;
  return m.poolRegistration?.id ?? null;
}

/** 跑一句 psql（走 stdin——argv 那条路在 Windows 上会吃掉单引号）。 */
function psql(sql) {
  return execFileSync("docker", ["exec", "-i", "apexnexus-postgres", "psql", "-U", "apex", "-d", "apexnexus", "-tA"], { input: sql }).toString().trim();
}

/**
 * 清干净，从「未报名」态开始。
 *
 * 光撤池子那条报名不够：withdraw 是改状态不删行，`poolRegistered` 按
 * 「有没有报名行」判，撤完还是 true，杯页于是显示上一轮的房号。
 * 这一届的报名连同房号回写一起清。
 */
const rid0 = await myRegID();
if (rid0) {
  psql(
    `delete from registrations
      where team_id = '${teamId}'::uuid
        and tournament_id in (select id from tournaments where series = 'worlds-edge');
     update cup_entries set draw_room = '', drawn_at = null
      where event_key = 'worlds-edge' and built_team_id = '${teamId}'::uuid;`,
  );
  console.log("reset：这一届的报名与房号已清");
}

const browser = await chromium.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe" });
const errs = [];

async function context(token, label) {
  const ctx = await browser.newContext({ viewport: { width: 1680, height: 1050 }, deviceScaleFactor: 1.5 });
  // /auth/me 的 data 就是 user 本身，不是 {user}——取错一层就传了 null 进去，
  // auth store 当没登录，杯页整章不渲染（九张图全拍在页头就是这么来的）。
  const d = (await api("/auth/me", { token })).data;
  const user = d?.user ?? (d?.username ? d : null);
  await ctx.addInitScript(
    ([t, u]) => localStorage.setItem("apexnexus.auth", JSON.stringify({ token: t, user: u })),
    [token, user],
  );
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errs.push(`${label}: ${String(e).slice(0, 120)}`));
  page.on("console", (m) => {
    if (m.type() === "error" && !/503|favicon/.test(m.text())) errs.push(`${label}: ${m.text().slice(0, 120)}`);
  });
  console.log(`${label} 身份 ${user?.username ?? "?"} / ${user?.role ?? "?"}`);
  return { ctx, page };
}

/**
 * 拍一张：goto → 关资讯弹窗 → 可选点一个页签/按钮 → 滚到锚点 → 出图。
 *
 * 滚动手写不靠 scrollIntoViewIfNeeded：它在长页上经常「认为已经在了」，
 * 第一版九张后台图全拍在页头。手动算 top 再 scrollTo，滚完读回 scrollY 打出来。
 */
async function shot(page, name, url, opts = {}) {
  await page.goto(BASE + url, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForTimeout(4500);
  await page.keyboard.press("Escape").catch(() => {});
  await page.waitForTimeout(500);
  const close = await page.$('button[aria-label="关闭"], [role=dialog] button:has-text("×")');
  if (close) await close.click().catch(() => {});
  await page.waitForTimeout(400);
  if (opts.click) {
    const el = await page.$(opts.click);
    if (el) {
      await el.click().catch(() => {});
      await page.waitForTimeout(2600);
    }
  }
  let at = null;
  if (opts.scroll) {
    const el = await page.$(opts.scroll);
    if (el) {
      await el.scrollIntoViewIfNeeded().catch(() => {});
      await page.waitForTimeout(700);
      at = await page.evaluate(() => {
        window.scrollBy(0, -96);
        return Math.round(window.scrollY);
      });
      await page.waitForTimeout(900);
    }
  }
  await page.screenshot({ path: `${OUT}/${name}.png` });
  const text = (await page.textContent("body")) ?? "";
  const flags = [];
  for (const w of ["报名", "审核中", "战队待审核", "分房结果", "海选报名", "没进队列", "生成一轨", "阶段轨道", "参赛名单"]) {
    if (text.includes(w)) flags.push(w);
  }
  console.log(`  ${name.padEnd(22)} y=${String(at ?? "-").padEnd(6)} ${flags.join(" · ") || "—"}`);
}

/* ------------------------- 1. 用户端三态 ------------------------- */

const user = await context(capToken, "队长");

// ① 未报名
await shot(user.page, "01-用户-未报名", "/worlds-edge-cup", { scroll: ".cup-panels" });

// 报名 → ② 审核中
const reg = await api(`/tournaments/${pool.id}/register`, { token: capToken, method: "POST", body: JSON.stringify({ teamId }) });
console.log(`报名 → HTTP ${reg.status} ${reg.data?.reviewStatus ?? ""}/${reg.data?.status ?? ""} roster ${(reg.data?.roster ?? []).length} 人`);
await user.page.reload({ waitUntil: "domcontentloaded" });
await shot(user.page, "02-用户-审核中", "/worlds-edge-cup", { scroll: ".cup-panels" });

// 审核通过 → 抽签 → ③ 已分房
const rid = await myRegID();
const appr = await api(`/admin/registrations/${rid}/actions`, { token: admToken, method: "POST", body: JSON.stringify({ action: "review-approve", note: "巡屏：审核通过" }) });
console.log(`审核通过 → HTTP ${appr.status}`);
const draw = await api(`/admin/cup-entries/draw?eventKey=worlds-edge`, { token: admToken, method: "POST", body: JSON.stringify({ eventKey: "worlds-edge", track: "qual", dryRun: false }) });
const roomHit = (draw.data.rooms ?? []).flatMap((r) => r.teams).find((t) => t.teamId === teamId);
console.log(`抽签 → 落房 ${draw.data.placed}${roomHit ? ` · 本队进「${roomHit.queue ? "" : ""}${(draw.data.rooms.find((r) => r.teams.some((t) => t.teamId === teamId)) ?? {}).title}` : ""}`);
await user.page.reload({ waitUntil: "domcontentloaded" });
await shot(user.page, "03-用户-已分房", "/worlds-edge-cup", { scroll: ".cup-panels" });

/* --------------------------- 2. 后台六屏 --------------------------- */

const adm = await context(admToken, "管理");
await shot(adm.page, "04-后台-杯赛管理", "/admin/cup-seasons", { scroll: "text=杯赛列表" });
await shot(adm.page, "05-后台-编辑赛事", "/admin/cup-seasons", { click: "tbody tr button", scroll: "text=系列标识" });
await shot(adm.page, "06-后台-阶段轨道", "/admin/cup-seasons", { click: 'button:has-text("阶段轨道")', scroll: "text=生成一轨" });
// 赛事战队管理三个页签：报名审核（审战队与队员）/ 参赛名单（勾正选、公布）/ 退赛与资格。
// 默认落在「参赛名单」，审核队列在第一个页签——两屏都拍。
await shot(adm.page, "07-后台-报名审核", "/admin/tournaments/teams?event=" + pool.id, { click: 'button:has-text("报名审核")', scroll: "table" });
await shot(adm.page, "08-后台-杯赛积分榜", "/admin/cup-standings", { scroll: "text=海选分房抽签" });
await shot(adm.page, "09-后台-战队认证", "/admin/teams?verify=pending", { scroll: "table" });

await shot(adm.page, "08-后台-参赛名单", "/admin/tournaments/teams?event=" + pool.id, { scroll: "text=正选" });

// 审核弹窗：报名审核页签里点一条的「审核」
try {
  await adm.page.goto(BASE + "/admin/tournaments/teams?event=" + pool.id, { waitUntil: "domcontentloaded", timeout: 60000 });
  await adm.page.waitForTimeout(5000);
  const tab = await adm.page.$('button:has-text("报名审核")');
  if (tab) await tab.click();
  await adm.page.waitForTimeout(2600);
  const btn = await adm.page.$('button:has-text("审核")');
  if (btn) {
    await btn.click();
    await adm.page.waitForTimeout(2600);
    await adm.page.screenshot({ path: `${OUT}/10-后台-审核弹窗.png` });
    const text = (await adm.page.textContent("body")) ?? "";
    console.log(`  10-后台-审核弹窗        ${/审核通过/.test(text) ? "有审核通过键" : "—"}${/退回|补材料/.test(text) ? " · 有退回" : ""}`);
  } else {
    console.log("  10-后台-审核弹窗        没找到审核按钮");
  }
} catch (e) {
  console.log("  10-后台-审核弹窗        失败 " + String(e).slice(0, 80));
}

console.log(errs.length ? `\n错误：\n  ${[...new Set(errs)].slice(0, 6).join("\n  ")}` : "\n无 pageerror");
await browser.close();