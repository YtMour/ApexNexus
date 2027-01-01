import { defineConfig } from "vite";
import config from "./vite.config";
import { cupId, cupTitle, teamLimit } from "./src/features/worlds-edge/event";

// 只由 dev:cup 加载。预览使用独立端口和本地样例，不向真实服务转发请求。
const now = Date.now();
function sample(id: string, title: string, kind: string, description: string, used: number, hours: number) {
  return {
    id,
    slug: id,
    title: title + " · 示例",
    kind,
    description,
    mode: "battle_royale",
    entryMode: "teams",
    maxTeams: 20,
    teamSize: 3,
    format: "points",
    totalMatches: 6,
    confirmedCount: used,
    usedSlots: used,
    roundsPlayed: 0,
    waitlistCount: 0,
    status: "registering",
    startsAt: new Date(now + hours * 3600000).toISOString(),
  };
}

const events = [
  {
    id: cupId,
    slug: cupId,
    title: cupTitle,
    description: "世界尽头电竞俱乐部 × Evo · Apex 社区赛事",
    kind: "community",
    status: "preview",
    confirmedCount: 0,
    maxTeams: teamLimit,
  },
  sample("demo-training", "Evo 周末训练赛", "official", "三人组队 · 大逃杀 · 6 局积分赛", 14, 5),
  {
    ...sample("demo-finals", "巅峰对决邀请赛", "community", "邀请赛 · ALGS 赛点制", 20, -2),
    status: "ongoing",
    format: "match_point",
    matchPointThreshold: 50,
    roundsPlayed: 4,
    totalMatches: 8,
    waitlistCount: 3,
  },
  {
    ...sample("demo-arena", "竞技场挑战赛", "community", "3v3 竞技场 · 五局三胜", 1, 26),
    mode: "arena",
    maxTeams: 2,
    totalMatches: 5,
  },
];

/** harness 里 AdminApp 的 gate 用：给一份宽权限集，杯赛/赛事这些页都进得去。 */
const ALL_PERMS = [
  "page.admin", "users.manage", "users.password", "teams.manage", "teams.members",
  "tournaments.create", "tournaments.update", "tournaments.delete", "tournaments.manage",
  "registrations.manage", "checkins.manage", "elo.manage", "ep.manage",
  "shop.manage", "analytics.read", "applications.review", "permissions.manage",
  "liveapi.manage", "content.manage", "news.manage",
];

export default defineConfig({
  ...config,
  server: { host: "127.0.0.1", port: 18799, strictPort: true },
  plugins: [
    ...(config.plugins ?? []),
    {
      name: "worlds-edge-preview",
      configureServer(server) {
        server.middlewares.use("/api", (req, res) => {
          const { pathname, searchParams } = new URL(req.url ?? "/", "http://localhost");
          let data: unknown = { items: [] };
          if (req.method !== "GET") {
            res.statusCode = 405;
          } else if (pathname === "/tournaments") {
            const status = searchParams.get("status"),
              kind = searchParams.get("kind");
            const items = events.filter(
              (t) => (!status || status === t.status) && (!kind || kind === t.kind),
            );
            data = { items, total: items.length };
          } else if (pathname === "/public/settings") {
            // cupEnabled 必须显式 true，否则 CupGate 直接把杯页判成 404。
            data = {
              evoDomains: ["127.0.0.1", "localhost"],
              evoLock: true,
              defaultSkin: "evo",
              cupEnabled: true,
              cupRoles: [],
            };
          } else if (pathname === "/me/permissions") {
            // AdminApp 的 gate 拿这个集合做页面级判定，空集合等于全拒——
            // 杯赛管理这类的页面在 harness 里就进不去。给一份宽的。
            data = { permissions: [...ALL_PERMS] };
          } else if (pathname === "/shop/ads") {
            // AdSlot 直接 [...data] 展开，给对象就炸
            data = [];
          } else if (pathname === "/site-stats") {
            data = null;
          }
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ data }));
        });
      },
    },
  ],
});
