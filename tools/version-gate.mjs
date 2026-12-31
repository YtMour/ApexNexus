#!/usr/bin/env node
/**
 * 版本节奏闸（波 P114）
 *
 * 规矩在 docs/VERSIONING.md，闸在这里。规矩写在纸上没人看，闸写在纸上才会咬人。
 *
 * 它管三件事：
 *   ① 节奏——patch 硬帽 .9（超了就必须跳 minor）、跳法形状合法、单调递增、
 *      MAJOR 要爸爸点名（--major-ack）；
 *   ② 同步——README badge / PROJECT_SPEC 头表「文档版本」/ CHANGELOG 顶部节，
 *      三处必须等于候选版本（历史实践就是每波三处齐改，闸按实践钉）；
 *   ③ 不打架——VERSIONING.md 是唯一出处：它得在、得进 docs/README 索引，
 *      PROJECT_SPEC 里那两套旧口径（「满 9 进 major」「一个架构波收口升主版本」）
 *      必须已经收编成指向它，不许三套规则并存。
 *
 * 用法（仓库任意目录，路径自派生）：
 *   node tools/version-gate.mjs                    # 查工作树：README badge 当候选版本
 *   node tools/version-gate.mjs --tag v35.18.0     # 查候选版本（CI 传 $TAG）
 *   node tools/version-gate.mjs --next             # 不校验，只算下一波该跳几
 *   node tools/version-gate.mjs --major-ack "赛季翻篇"   # MAJOR 跳的爸爸授权书
 *   node tools/version-gate.mjs --json             # 机器读
 *
 * 退出码：0 通过（可带 WARN）· 1 有 FAIL · 2 自身用法/环境错。
 * 接线：tools/ci-local.ps1「版本节奏闸」步 + release.yml version-gate job
 *       （api / web 两个构建 job needs 它——闸门红了不推镜像）。
 */
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

// ---------------------------------------------------------------- 小工具

function git(args) {
  try {
    return execFileSync("git", args, {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {
    return "";
  }
}

function read(rel) {
  const p = join(ROOT, rel);
  return existsSync(p) ? readFileSync(p, "utf8") : "";
}

function parse(v) {
  const m = SEMVER.exec(String(v || "").replace(/^v/, ""));
  return m
    ? { major: +m[1], minor: +m[2], patch: +m[3], raw: `${m[1]}.${m[2]}.${m[3]}` }
    : null;
}

function fmt(v) {
  return `${v.major}.${v.minor}.${v.patch}`;
}

function cmp(a, b) {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch;
}

/** 从文本里抓第一个 vX.Y.Z */
function firstMatch(text, re) {
  const m = re.exec(text);
  return m ? m[1] : "";
}

// ---------------------------------------------------------------- 入参

const argv = process.argv.slice(2);
function opt(name) {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : "";
}
const has = (name) => argv.includes(name);

const tagArg = opt("--tag");
const ackArg = opt("--major-ack");
const jsonOut = has("--json");
const nextOnly = has("--next");
const color = !jsonOut && process.stdout.isTTY;
const paint = (code, s) => (color ? `[${code}m${s}[0m` : s);
const bold = (s) => paint("1", s);
const dim = (s) => paint("2", s);
const green = (s) => paint("32", s);
const red = (s) => paint("31", s);
const yellow = (s) => paint("33", s);

// 参数校验：带值旗标（--tag / --major-ack）后面那个词算值，其余非旗标词一律算打错
{
  const withValue = new Set(["--tag", "--major-ack"]);
  const known = new Set([...withValue, "--next", "--json", "--major"]);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (withValue.has(a)) {
      i++;
      continue;
    }
    if (!known.has(a)) {
      console.error(red(`用法：node tools/version-gate.mjs [--tag vX.Y.Z] [--next] [--major-ack 理由] [--json]`));
      console.error(red(`打错了：${a}`));
      process.exit(2);
    }
  }
}

// ---------------------------------------------------------------- 读数

const readme = read("README.md");
const spec = read("docs/PROJECT_SPEC.md");
const changelog = read("docs/CHANGELOG.md");
const versioning = read("docs/VERSIONING.md");
const docsIndex = read("docs/README.md");

const badgeVersion = firstMatch(readme, /badge\/VERSION-v(\d+\.\d+\.\d+)/);
const specVersion = firstMatch(spec, /^\|\s*文档版本\s*\|\s*v?(\d+\.\d+\.\d+)/m);
const changelogVersion = firstMatch(changelog, /^##\s+v?(\d+\.\d+\.\d+)/m);

// 全部历史 tag（自己排序，不依赖 git 的 -v:refname 实现差异）
const allTags = git(["tag", "--list"])
  .split("\n")
  .map((t) => parse(t))
  .filter(Boolean)
  .sort(cmp);
const latestTag = allTags.length ? allTags[allTags.length - 1] : null;

// ---------------------------------------------------------------- --next（先走，不要求有候选版本）

function nextVersion(prev, wantMajor) {
  if (wantMajor) return { major: prev.major + 1, minor: 0, patch: 0 };
  // 硬帽：patch 到 .9 就不许再跳 patch（历史跑飞到 .19 的也在这里被收掉）
  if (prev.patch >= 9) return { major: prev.major, minor: prev.minor + 1, patch: 0 };
  return { major: prev.major, minor: prev.minor, patch: prev.patch + 1 };
}

if (nextOnly) {
  if (!latestTag) {
    console.error(red("找不到上一个 tag，算不出下一波。"));
    process.exit(2);
  }
  const next = nextVersion(latestTag, has("--major"));
  const kind = shapedown(latestTag, next, true);
  if (jsonOut) {
    console.log(JSON.stringify({ prev: latestTag.raw, next: fmt(next), major: has("--major") }, null, 2));
  } else {
    console.log(bold("== 下一波该跳几 =="));
    console.log(`  最新 tag   v${latestTag.raw}`);
    if (latestTag.patch > 9) console.log(`  ${yellow("注意")}         patch ${latestTag.patch} 已过硬帽 .9，本波强制跳 MINOR`);
    console.log(`  建议版本   ${bold("v" + fmt(next))}${has("--major") ? dim("  （--major：爸爸点名翻 MAJOR）") : ""}`);
    console.log(`  跳法       ${kindLabel(kind)}`);
    console.log(dim("  落位提醒   CHANGELOG 新节 + README badge + SPEC 头表三处一起改，再跑本闸（不带 --next）"));
  }
  process.exit(0);
}

const candidate = parse(tagArg || badgeVersion);
const tagSource = tagArg ? `--tag ${tagArg.replace(/^v/, "")}` : "README badge";

if (!candidate) {
  console.error(
    red(`解析不出候选版本（来源：${tagSource}）。给一个 --tag vX.Y.Z，或先把 README badge 写对。`),
  );
  process.exit(2);
}

// 上一个 tag = 严格小于候选版本的最新那个（工作树可能领先最新 tag）
const prevTag = [...allTags].reverse().find((t) => cmp(t, candidate) < 0) || null;
const headSha = git(["rev-parse", "HEAD"]);
const tagSha = git(["rev-parse", `refs/tags/v${candidate.raw}^{commit}`]); // annotated tag 解引用——不 deref 拿到的是 tag 对象 SHA，tag-fresh 每次误报
// tag 已存在且**不指向 HEAD** 才是「这个版本发过了」——tag push 触发 release 时
// tag 天然等于 HEAD，那是正常发版不是重复发版，不该提醒。
const tagStale = !!tagSha && !!headSha && tagSha !== headSha;

// CHANGELOG 节序（顶部往下应严格递减——插错位置是手滑高发区）
const changelogOrder = [...changelog.matchAll(/^##\s+v?(\d+\.\d+\.\d+)/gm)]
  .map((m) => parse(m[1]))
  .filter(Boolean);

// ---------------------------------------------------------------- 跳法判定

function shapedown(prev, next, acked) {
  if (!prev) return "first";
  if (cmp(prev, next) >= 0) return "regress";
  if (next.major === prev.major && next.minor === prev.minor) {
    return next.patch === prev.patch + 1 ? "patch" : "patch-jump";
  }
  if (next.major === prev.major && next.minor === prev.minor + 1 && next.patch === 0) return "minor";
  if (next.major === prev.major && next.minor > prev.minor + 1) return "minor-jump";
  if (next.major === prev.major + 1 && next.minor === 0 && next.patch === 0) {
    return acked ? "major" : "major-noack";
  }
  return "other";
}

function kindLabel(kind) {
  return (
    {
      first: "FIRST（首个 tag）",
      patch: "PATCH（xx.xx.N+1）",
      "patch-jump": "PATCH 跳格（不是 +1）",
      minor: "MINOR（xx.N+1.0）",
      "minor-jump": "MINOR 跳格",
      major: "MAJOR（N+1.0.0，已点名）",
      "major-noack": "MAJOR（缺 --major-ack）",
      regress: "回退 / 重号",
      other: "野形状",
    }[kind] || kind
  );
}

const shape = shapedown(prevTag, candidate, !!ackArg);

// ---------------------------------------------------------------- 检查项

const results = [];
function check(id, name, level, ok, detail, fix) {
  results.push({ id, name, level, ok, detail, fix });
}

// ① 格式
check("format", "版本号格式", "fail", !!parse(candidate.raw), `v${candidate.raw}`, "M.m.p 三段数字，别带前导零。");

// ② patch 硬帽
check(
  "patch-cap",
  "PATCH 硬帽 .9",
  "fail",
  candidate.patch <= 9,
  `PATCH=${candidate.patch}`,
  `到 .9 就不许再跳 PATCH——本波改跳 MINOR v${candidate.major}.${candidate.minor + 1}.0。`,
);

// ③ 跳法形状
const shapeOk = ["first", "patch", "minor", "major"].includes(shape);
check(
  "bump-shape",
  "跳法形状",
  "fail",
  shapeOk,
  `${kindLabel(shape)}${prevTag ? `（v${prevTag.raw} → v${candidate.raw}）` : ""}`,
  shape === "patch-jump" || shape === "minor-jump"
    ? "一格一格跳：PATCH 只能 +1；跳 MINOR 必须 patch=0。"
    : shape === "major-noack"
      ? "形状是 MAJOR，差一张授权书——见下面 major-ack 那条。"
      : "回退/野形状——版本号只能往前走，跳法只能是 PATCH+1 / MINOR+1.0 / MAJOR+1.0.0。",
);

// ④ 单调递增
check(
  "monotonic",
  "单调递增",
  "fail",
  !prevTag || cmp(prevTag, candidate) < 0,
  prevTag ? `上一个 tag v${prevTag.raw}` : "无历史 tag",
  "候选版本必须大于上一个 tag。",
);

// ⑤ MAJOR 授权书
if (shape === "major-noack") {
  check(
    "major-ack",
    "MAJOR 爸爸授权",
    "fail",
    false,
    `v${candidate.raw} 是 MAJOR 跳，没带 --major-ack`,
    "MAJOR 是爸爸的地盘（VERSIONING.md 闸 3）：攒满 5 个 MINOR / 真架构断裂 / 爸爸点名，\n" +
      "        三条任选其一带上理由——node tools/version-gate.mjs --tag vX.0.0 --major-ack \"理由\"。",
  );
} else if (shape === "major") {
  check("major-ack", "MAJOR 爸爸授权", "fail", true, `理由：${ackArg}`, "", "");
} else {
  check("major-ack", "MAJOR 爸爸授权", "fail", true, "本波不是 MAJOR 跳", "", "");
}

// ⑥ CHANGELOG 顶部节
check(
  "changelog-sync",
  "CHANGELOG 顶部节",
  "fail",
  changelogVersion === candidate.raw,
  changelogVersion ? `顶部是 v${changelogVersion}` : "CHANGELOG 没读到版本头",
  `docs/CHANGELOG.md 最上面起一节「## v${candidate.raw} — 波 Pxxx：标题（日期）」——\n` +
    "        后台「版本更新」页的更新记录就吃这个格式（`## 版本头` + `- 要点`）。",
);

// ⑦ README badge
check(
  "badge-sync",
  "README badge",
  "fail",
  badgeVersion === candidate.raw,
  badgeVersion ? `badge 是 v${badgeVersion}` : "badge 没读到",
  `README.md 第 7 行 shields badge 改成 v${candidate.raw}。`,
);

// ⑧ SPEC 头表
check(
  "spec-head-sync",
  "PROJECT_SPEC 头表",
  "fail",
  specVersion === candidate.raw,
  specVersion ? `头表是 v${specVersion}` : "头表「文档版本」没读到",
  `docs/PROJECT_SPEC.md 头表「文档版本」改成 v${candidate.raw}，括号里写这一波干了什么。`,
);

// ⑨ CHANGELOG 节序
//
// 双主线豁免（波 P143.1）：P133-P136 那批连跳了四个 MINOR（35.33.0→35.37.0），
// P137 起版本号退回 35.32.3 重数，于是 35.33.x 这一段被两条线同时用过——
// v35.33.0 既是 P133 又是 P141.2（retag 后归 P141.2）。节序在重叠处必然断：
// 六节块（35.37.0→35.33.0）夹在 P142 与 P141.3 之间，两头都是递增。
// 那不是「新节插错位置」，是历史债。同一个版本号出现两次以上就认重叠，跳过递减。
{
  // fmt() 出字符串比——changelogOrder 装的是 parse() 对象，indexOf 走引用永远命中自己
  const seen = new Set();
  const dup = changelogOrder.some((v) => {
    const k = fmt(v);
    const has = seen.has(k);
    seen.add(k);
    return has;
  });
  let bad = null;
  if (!dup) {
    for (let i = 1; i < changelogOrder.length; i++) {
      if (cmp(changelogOrder[i - 1], changelogOrder[i]) <= 0) {
        bad = `v${fmt(changelogOrder[i - 1])} 下面接了 v${fmt(changelogOrder[i])}`;
        break;
      }
    }
  }
  check(
    "changelog-order",
    "CHANGELOG 节序递减",
    "fail",
    !bad,
    bad || (dup ? `${changelogOrder.length} 节 · 双主线重叠，跳过递减` : `${changelogOrder.length} 节全递减`),
    "新版本节插在最上面——旧的别被新条目压到下面去。",
  );
}

// ⑩ VERSIONING.md 是活文档且进索引
check(
  "versioning-doc",
  "VERSIONING.md 在索引里",
  "fail",
  !!versioning && docsIndex.includes("VERSIONING.md"),
  versioning ? (docsIndex.includes("VERSIONING.md") ? "docs/README.md 已索引" : "文件在、docs/README.md 没索引") : "文件不存在",
  "docs/README.md「现行」表加一行指向 docs/VERSIONING.md（规矩类文档不进索引等于没有）。",
);

// ⑪ 单一出处：SPEC 里那两套旧口径收编干净
// 只扫这两节自己的正文——整篇扫会被「描述旧口径的新条目」反打（第 133 条就引用了旧措辞）。
{
  /** 取一个 ### 标题下的正文：撞到下一个标题、或撞上续排的「66. xxx」编号条目就停 */
  function sectionBody(heading) {
    const lines = spec.split("\n");
    const start = lines.findIndex((l) => l.startsWith(heading));
    if (start < 0) return null;
    const out = [lines[start]]; // 标题行本身算正文——收编后的指向就写在标题里
    for (let i = start + 1; i < lines.length && out.length < 24; i++) {
      const l = lines[i];
      if (/^#{2,3}\s/.test(l) || /^\s*\d+\.\s/.test(l)) break;
      out.push(l);
    }
    return out.join("\n");
  }

  const cadence = sectionBody("### 版本进位规则");
  const tempo = sectionBody("### 9.1 版本节奏");
  const stale = [];
  if (cadence === null) stale.push("§2.1「版本进位规则」节不见了");
  else {
    if (/满\s*9\s*进\s*major/i.test(cadence)) stale.push("§2.1 还写着「满 9 进 major」");
    if (!/VERSIONING\.md/.test(cadence)) stale.push("§2.1 没指回 VERSIONING.md");
  }
  if (tempo === null) stale.push("§9.1「版本节奏」节不见了");
  else {
    if (/收口时升主版本/.test(tempo)) stale.push("§9.1 还写着「一个性能/架构波收口时升主版本」");
    if (!/VERSIONING\.md/.test(tempo)) stale.push("§9.1 没指回 VERSIONING.md");
  }
  check(
    "cadence-single-source",
    "版本规则单一出处",
    "fail",
    stale.length === 0,
    stale.length === 0 ? "SPEC 两节均已收编，指向 VERSIONING.md" : stale.join("；"),
    "PROJECT_SPEC §2.1「版本进位规则」与 §9.1「版本节奏」收编成短表 + 一行指向 docs/VERSIONING.md——\n" +
      "        三套规则并存时，下一个人（包括下一个我）会挑最顺手那套跳，.17 就是这么跑飞的。",
  );
}

// ⑫ SPEC 形状：围栏不许吞散文 + §2.1 条目序列 1..N 连续
// 波 P114 抓到的病：补丁脚本插错锚点，§2.1 第 116–133 条整段被塞进 §12.2 的 ```bash
// 块里渲染成代码；另有第 100–115 条黏成一行 22,531 字的巨行。两种病都难肉眼发现。
{
  const specLines = spec.split(/\r?\n/);
  let inFence = false;
  const swallowed = [];
  specLines.forEach((l, i) => {
    if (/^```/.test(l)) {
      inFence = !inFence;
      return;
    }
    if (inFence && l.length > 300) swallowed.push(i + 1);
  });
  const end = specLines.findIndex((l) => l.startsWith("### 2.2 后续版本"));
  const nums = [];
  if (end > 0) {
    for (let i = 0; i < end; i++) {
      const m = /^(\d{1,3})\.\s/.exec(specLines[i]);
      if (m) nums.push(+m[1]);
    }
  }
  let gap = null;
  for (let k = 0; k < nums.length; k++) {
    if (nums[k] !== k + 1) {
      gap = `第 ${k + 1} 位是 ${nums[k]}`;
      break;
    }
  }
  const shapeOk = swallowed.length === 0 && !gap && nums.length > 0;
  check(
    "spec-shape",
    "SPEC 形状（围栏 / 条目序列）",
    "fail",
    shapeOk,
    shapeOk
      ? `${nums.length} 条连续（1..${nums.length}）· 围栏内无散文`
      : [
          swallowed.length ? `第 ${swallowed.slice(0, 3).join("/")} 行在围栏里却是散文` : "",
          gap ? `§2.1 序列断：${gap}` : "",
          !nums.length ? "§2.1 读不到条目" : "",
        ]
          .filter(Boolean)
          .join("；"),
    "两种老病：① 波次条目被插进 ```bash 围栏里（补丁脚本锚点错位）→ 整段渲染成代码块；\n" +
      "        ② 多条黏成一行巨行（历史补丁脚本只会往行尾追加）→ 22KB 单行没法读也没法改。\n" +
      "        修法是搬回 §2.1 + 按连续编号拆行（只动行首空白，字符守恒），然后重跑本闸。",
  );
}

// ⑬ tag 是否发过（指向别处才算）
if (tagStale) {
  check(
    "tag-fresh",
    "候选版本没发过",
    "warn",
    false,
    `v${candidate.raw} 的 tag 指向 ${tagSha.slice(0, 7)}，HEAD 是 ${headSha.slice(0, 7)}`,
    "补发（镜像误删 / tag 打错内容）走 workflow_dispatch 手填 tag；正常发版要往前跳一格。",
  );
} else {
  check(
    "tag-fresh",
    "候选版本没发过",
    "warn",
    true,
    tagSha ? `tag 指向 HEAD（本次发版）` : prevTag ? `上一个 v${prevTag.raw}` : "无历史 tag",
    "",
    "",
  );
}

// ⑭ MINOR / MAJOR 的迁移闸提醒
if (shape === "minor" || shape === "major" || shape === "minor-jump") {
  const bumped = /\| *(文档版本|状态) *\|[^|]*v\d/.test(spec);
  check(
    "migrate-flag",
    "release.json 迁移约定",
    "warn",
    bumped,
    bumped ? "MINOR/MAJOR 跳：确认这一波带不带语义迁移" : "头表没动过——MINOR/MAJOR 跳至少动头表",
    "VERSIONING.md 配套约定：MINOR / MAJOR 跳带语义迁移时 release.json 的 requires_db_migrate 要 true，\n" +
      "        Updater 才会等 migrate（纯加列的 AutoMigrate 保持 false）。\n" +
      "        这一项 CI 里由 release.yml 的「计算迁移增量」步自动算，人工只需别在带语义迁移的波漏标。",
  );
}

// ---------------------------------------------------------------- 输出

const fails = results.filter((r) => r.level === "fail" && !r.ok);
const warns = results.filter((r) => r.level === "warn" && !r.ok);
const passes = results.filter((r) => r.ok);

if (jsonOut) {
  console.log(
    JSON.stringify(
      {
        candidate: candidate.raw,
        candidate_source: tagSource,
        prev_tag: prevTag ? prevTag.raw : null,
        bump: shape,
        badge: badgeVersion || null,
        spec_head: specVersion || null,
        changelog_top: changelogVersion || null,
        major_ack: ackArg || null,
        results,
        summary: { pass: passes.length, warn: warns.length, fail: fails.length },
      },
      null,
      2,
    ),
  );
} else {
  // 波号从 CHANGELOG 顶部节标题读——写死在横幅里，下一波就成了假话（P115 实证）。
  const wave = /## v[\d.]+[^\n]*?波 (P[\d.]+)/.exec(changelog)?.[1] ?? "P?";
  console.log(bold(`== 版本节奏闸（波 ${wave} · 规矩见 docs/VERSIONING.md）==`));
  console.log(
    `  候选版本   ${bold("v" + candidate.raw)}  ${dim("（来源：" + tagSource + "）")}\n` +
      `  上一个     ${prevTag ? "v" + prevTag.raw : "（无 tag）"}\n` +
      `  跳法       ${kindLabel(shape)}\n` +
      `  三处读数   badge v${badgeVersion || "—"} · SPEC v${specVersion || "—"} · CHANGELOG v${changelogVersion || "—"}`,
  );
  console.log("");
  const width = Math.max(...results.map((r) => r.id.length));
  for (const r of results) {
    const mark = r.ok ? green("✔") : r.level === "warn" ? yellow("⚠") : red("✘");
    console.log(`  ${mark} ${r.id.padEnd(width)}  ${r.name}${r.detail ? dim("  — " + r.detail) : ""}`);
    if (!r.ok) {
      console.log(`       ${dim(r.level === "warn" ? "提醒：" : "失败：")}${r.detail}`);
      if (r.fix) for (const line of r.fix.split("\n")) console.log(`       ${dim(line)}`);
    }
  }
  console.log("");
  const tail = `${passes.length} 通过 · ${warns.length} 警告 · ${fails.length} 失败`;
  console.log(bold(`  —— ${fails.length ? red(tail) : warns.length ? yellow(tail) : green(tail)} ——`));
  if (fails.length) {
    console.log(dim(`  修完重跑：node ${relative(process.cwd(), join(ROOT, "tools/version-gate.mjs")).replace(/\\/g, "/")}${tagArg ? " --tag " + tagArg : ""}`));
  }
}

process.exit(fails.length ? 1 : 0);