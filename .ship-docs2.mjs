import { readFileSync, writeFileSync } from "node:fs";
const R = (p) => readFileSync(p, "utf8");
const patch = (p, from, to) => {
  const b = R(p);
  if (!b.includes(from)) { console.log("MISS " + p); process.exit(1); }
  writeFileSync(p, b.replace(from, to));
  console.log("OK " + p);
};
const eol = (s) => s.replace(/\r\n/g, "\n");

// CHANGELOG：断言数 16 → 17，并在「测试」之前插一条存量追溯
patch("docs/CHANGELOG.md",
  "- **测试**：`registration_quota_test.go` 重写成 4 场景 16 断言",
  `- **存量赛事追溯**：判位只对「新报名 / 重交」生效，判位上线之前进来的报名还躺在池子里——宝宝那场 Evo 常规赛 #3 的 24 条报名、正选 0/20 就是这个状态，更新完打开还是 0。改 \`loadRosterState\` 的默认勾选：**没草稿时按提交顺序预勾前 Capacity 支**（rows 已 \`ORDER BY created_at ASC\`），跟自动判位用同一条规则。赛管打开参赛名单页就看见前 20 支勾好，点「保存草稿」+「公布名单」两下即落位，不必逐条勾。有草稿时仍以草稿为准。

- **测试**：\`registration_quota_test.go\` 重写成 4 场景 17 断言`);

// SPEC 第 135 条：在「**教训**」之前补一句
patch("docs/PROJECT_SPEC.md",
  "**测试** `registration_quota_test.go` 重写成 4 场景 16 断言（真 Postgres + 事务回滚）",
  "**存量追溯**——判位只管新报名/重交，上线前进来的还躺在池子里（Evo 常规赛 #3 的 24 条、正选 0/20 更新完还是 0），改 `loadRosterState` 默认勾选：没草稿时按提交顺序预勾前 Capacity 支，跟判位同一条规则，赛管点保存 + 公布两下即落位。");
patch("docs/PROJECT_SPEC.md",
  "**测试** `registration_quota_test.go` 重写成 4 场景 16 断言（真 Postgres + 事务回滚）",
  "**测试** `registration_quota_test.go` 重写成 4 场景 17 断言（真 Postgres + 事务回滚）");
