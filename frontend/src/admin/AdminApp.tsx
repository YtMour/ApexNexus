import { Suspense, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { AdSlot } from "@/features/shop/AdSlot";
import {
  ArrowLeft,
  BarChart3,
  ClipboardList,
  FileText,
  DatabaseBackup,
  Gauge,
  Gavel,
  Inbox,
  LayoutDashboard,
  Menu,
  Megaphone,
  Medal,
  Palette,
  QrCode,
  CalendarDays,
  RadioTower,
  Rocket,
  ScrollText,
  Settings,
  ShieldCheck,
  ShieldHalf,
  ShoppingBag,
  Coins,
  Trophy,
  UserCog,
  UserCheck,
  Store,
  Users,
  UsersRound,
  UserRound,
  ScanLine,
  X,
  type LucideIcon,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { lazyPage } from "@/lib/lazy-page";
import { useAuthStore } from "@/store/auth";

import "./admin.css";
import Dashboard from "./pages/Dashboard";
const News = lazyPage(() => import("./pages/News"));
const Announcements = lazyPage(() => import("./pages/Announcements"));
const Analytics = lazyPage(() => import("./pages/Analytics"));
const Preaudit = lazyPage(() => import("./pages/Preaudit"));
const Audit = lazyPage(() => import("./pages/Audit"));
const EloPage = lazyPage(() => import("./pages/Elo"));
const ShopAdmin = lazyPage(() => import("./shop/ShopAdmin"));
const BrandHall = lazyPage(() => import("./shop/BrandHall"));
const QrCodePage = lazyPage(() => import("./pages/QrCode"));
const EpAdmin = lazyPage(() => import("./pages/EpAdmin"));
const Appeals = lazyPage(() => import("./pages/Appeals"));
const Backup = lazyPage(() => import("./pages/Backup"));
const Update = lazyPage(() => import("./pages/Update"));
const Penalties = lazyPage(() => import("./pages/Penalties"));
const SettingsPage = lazyPage(() => import("./pages/Settings"));
const DesignPage = lazyPage(() => import("./pages/Design"));
const Teams = lazyPage(() => import("./pages/Teams"));
const CupSeasons = lazyPage(() => import("./pages/CupSeasons"));
const CupStandings = lazyPage(() => import("./pages/CupStandings"));
import { TeamManagementAccess } from "./components/team-management-access";
const Tournaments = lazyPage(() => import("./pages/Tournaments"));
const LiveAPI = lazyPage(() => import("./liveapi/LiveAPI"));
const TournamentTeams = lazyPage(() => import("./pages/TournamentTeams"));
const Checkins = lazyPage(() => import("./pages/Checkins"));
import { postReviewUrl } from "./components/tournamentSelection";
const PlayerStats = lazyPage(() => import("./pages/PlayerStats"));
import { Seo } from "@/components/Seo";
const Applications = lazyPage(() => import("./pages/Applications"));
const PermissionsPage = lazyPage(() => import("./pages/Permissions"));
const Admins = lazyPage(() => import("./pages/Admins"));
const UsersPage = lazyPage(() => import("./pages/Users"));
import { STAFF_ROLES, isStaffRole, isSuperAdmin, normalizeRole, roleLabel, type AdminRole } from "./components/roles";

/** 子页 chunk 加载期的占位：骨架条，避免路由切换白屏。 */
function AdminPageFallback() {
  return (
    <div className="space-y-4" role="status" aria-label="页面加载中">
      <div className="h-8 w-48 animate-pulse rounded bg-panel2" />
      <div className="h-40 animate-pulse rounded bg-panel2" />
      <div className="h-64 animate-pulse rounded bg-panel2" />
    </div>
  );
}

interface NavItem {
  to: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  end?: boolean;
  /**
   * 人类可读的角色注记：这条入口通常面向哪些后台角色。
   * 不参与可见性判定——null 权限窗口走默认拒绝，perms 到位后一律按权限键判定。
   */
  allow?: readonly AdminRole[];
  /** 需要的权限键；权限矩阵里没给这个角色，就不显示入口。 */
  perm?: string;
  /** 任一权限命中即可（用于「设置」这种多权限共用的页面）。 */
  perms?: string[];
  /** 页面级减权键：超管在别人的个人权限抽屉里按人开关这个页面（如 page.admins）。 */
  page?: string;
}

interface NavGroup {
  label: string;
  items: NavItem[];
}

/**
 * 四个分组：运营 / 内容 / 社区 / 系统。
 *
 * 权限键口径（v33 · C1）：每项挂「该页接口实际使用的那把细分键」，
 * 菜单显隐与接口闸门同一把锁——历史挂法把 tournaments.manage 这类粗键
 * 挂在 nav 上，矩阵里撤掉 applications.review 后「办赛申请」页照样显示
 * （入口还在、点进去审核才 403）。
 *
 * - perm：单键命中即显示；
 * - perms：任一命中即显示（一页共用读写两把键、或粗键兜底的场景）；
 * - allow：**仅注记、不参与判定**——留在条目上当「这条入口面向哪些角色」的
 *   人类可读注记。/api/me/permissions 还没回来的窗口里，声明了权限键的条目
 *   一律默认拒绝（收起），回包后按权限键判定，自建 staff 角色（base=admin/maintainer）
 *   不再被 normalizeRole 落回 player 误伤。
 */
const NAV_GROUPS: NavGroup[] = [
  {
    label: "赛事运营",
    items: [
      { to: "/admin", label: "总览", hint: "dash", icon: LayoutDashboard, end: true },
      { to: "/admin/users", label: "选手", hint: "players", icon: Users, allow: STAFF_ROLES, perms: ["users.manage", "users.password"] },
      { to: "/admin/teams", label: "战队", hint: "teams", icon: UsersRound, perms: ["teams.members", "teams.manage"] },
      // end（波 P33）：子路径 /admin/tournaments/teams 归「赛事战队管理」条目，
      // 不加 end 的话 NavLink 前缀匹配会让「赛事」一直陪亮——两条红杠。
      { to: "/admin/tournaments", label: "赛事", hint: "ops", icon: Trophy, end: true, perms: ["tournaments.create", "tournaments.update", "tournaments.delete", "registrations.manage", "tournaments.manage"] },
      { to: "/admin/liveapi", label: "Apex 房间", hint: "live", icon: RadioTower, perm: "liveapi.manage" },
      // 波 P7：报名页并入「赛事战队管理」（同页两个标签：报名与审核 / 战队名单），
      // 独立入口删除，避免两页各管一半报名。
      // to 用规范路径 /admin/tournaments/teams（波 P33：旧写法 /admin/tournament-teams
      // 只是重定向入口，落地 URL 是规范路径——NavLink 高亮按 to 前缀匹配，
      // 写旧路径永远亮不起来，红着的是父级「赛事」）。
      { to: "/admin/tournaments/teams", label: "赛事战队管理", hint: "teams", icon: UserRound, perms: ["registrations.manage", "tournaments.manage"] },
      { to: "/admin/checkins", label: "队伍签到", hint: "checkin", icon: UserCheck, perms: ["tournaments.manage"] },
      // 波 P119：杯赛名单管线——甲方名单导入 / 批量开通 / 分发导出。
      { to: "/admin/cup-seasons", label: "杯赛管理", hint: "cup", icon: CalendarDays, perms: ["tournaments.manage"] },
      { to: "/admin/cup-standings", label: "杯赛积分榜", hint: "cup", icon: Trophy, perms: ["registrations.manage", "tournaments.manage"] },
    ],
  },
  {
    label: "运营工具",
    items: [
      { to: "/admin/player-stats", label: "选手成绩", hint: "stats", icon: Medal, perms: ["registrations.manage", "tournaments.manage"] },
      // 波 P110：选手截图预审。跟选手成绩放一起 —— 同一条审核链上的两道关。
      { to: "/admin/preaudit", label: "预审", hint: "preaudit", icon: ScanLine, perms: ["users.manage", "users.password"] },
      { to: "/admin/applications", label: "办赛申请", hint: "apply", icon: ClipboardList, perms: ["applications.review"] },
      // 波 P9：娱乐赛投票反馈页紧跟办赛申请——投票收集档期、申请与申办落赛事，同一条主办动线。
      { to: "/admin/elo", label: "ELO 和赛果", hint: "elo", icon: Gauge, perm: "elo.manage" },
      { to: "/admin/ep", label: "EP 结算", hint: "ep", icon: Coins, perm: "ep.manage" },
      // end（波 P110）：子路径 /admin/shop/brands 归「合作品牌」条目，
      // 不加 end 的话 NavLink 前缀匹配会让「商城管理」一直陪亮——同 P33 赛事。
      { to: "/admin/shop", label: "商城管理", hint: "shop", icon: ShoppingBag, perm: "shop.manage", end: true },
      // 波 P108.1：合作品牌从商城管理 tab 拆成独立页后，侧边栏给一级入口。
      { to: "/admin/shop/brands", label: "合作品牌", hint: "brands", icon: Store, perm: "shop.manage" },
      { to: "/admin/analytics", label: "站点分析", hint: "flow", icon: BarChart3, perm: "analytics.read" },
      // 波 P116：二维码生成页——纯前端零接口零私密数据，nav 不挂 perm（D3：
      // 最坏泄露一条公开 URL，没有可保护的面）。挂运营工具组：它是投喂工具不是数据页。
      { to: "/admin/qr", label: "二维码", hint: "qr", icon: QrCode },
    ],
  },
  {
    label: "内容",
    items: [
      { to: "/admin/news", label: "资讯", hint: "news", icon: FileText, perms: ["news.publish", "news.manage"] },
      { to: "/admin/announcements", label: "公告", hint: "news", icon: Megaphone, perms: ["announcements.manage"] },
    ],
  },
  {
    label: "社区",
    items: [
      { to: "/admin/appeals", label: "申诉队列", hint: "appeal", icon: Gavel, perms: ["appeals.read", "appeals.review", "appeals.manage"] },
    ],
  },
  {
    label: "系统",
    items: [
      { to: "/admin/audit", label: "审计日志", hint: "audit", icon: ScrollText, perm: "audit.read" },
      // 判罚记录是「谁被怎么处理过」的时间线，跟审计同属系统组：都是留痕类页面。
      { to: "/admin/penalties", label: "判罚记录", hint: "penalty", icon: Gavel, perms: ["appeals.read", "appeals.review", "appeals.manage"] },
      { to: "/admin/backup", label: "数据备份", hint: "backup", icon: DatabaseBackup, allow: ["admin"], perm: "backup.read" },
      // 版本更新：入口与数据备份同组（都是「站点自身怎么动」）。
      // 挂 update.manage（契约 §14.1.3，P30b 起）：P30 波次上它时 nav 刻意不挂 perm——
      // 那时三接口只挂 admin 组门槛、矩阵里没有这把键，挂上去等于「权限窗口一回来
      // 就对所有人静默收起」。现在键落地了，口径与邻居一致：菜单显隐与接口闸门同一把锁，
      // 无权限的角色左侧看不到入口，手输 /admin/update 由下面那个 gate() 弹回
      // （gate 与侧栏共用 NAV_BY_PATH 这张表，不会漂成两套判定）；
      // 后端 /api/admin/update/{check,apply,status} 三接口同口径判 update.manage。
      // 爆炸半径与 backup.read 相同（能换整站镜像 ≈ 能带走整库），所以默认拿到
      // backup.read 的角色就拿到它：超管恒有，维护员两把都没有。
      { to: "/admin/update", label: "版本更新", hint: "update", icon: Rocket, allow: ["admin"], perm: "update.manage" },
      { to: "/admin/permissions", label: "权限", hint: "perm", icon: ShieldCheck, allow: ["admin"], perm: "permissions.manage" },
      // 管理员页挂 page.admins：超管在别人的个人权限抽屉里按人开关这个页面。
      // users.manage/roles.manage 给资格（谁能进后台管人），page.admins 做减法
      { to: "/admin/admins", label: "管理员", hint: "staff", icon: UserCog, allow: ["admin"], perms: ["users.manage", "roles.manage"], page: "page.admins" },
      // 设计设置与权限矩阵同属「站点」组：主题键 theme.manage 只给超管与矩阵里勾过的角色。
      { to: "/admin/design", label: "设计设置", hint: "theme", icon: Palette, perm: "theme.manage" },
      // 设置页读写同一把键：GET/PATCH /api/admin/settings 都认 settings.manage。
      { to: "/admin/settings", label: "设置", hint: "conf", icon: Settings, allow: ["admin"], perm: "settings.manage" },
    ],
  },
];

/**
 * path → 导航项：路由级守卫（gate）按同一张表弹回手输 URL 的越权访问。
 * 与侧栏共用 NAV_GROUPS 这一份事实源，两处不会再漂移出两套判定。
 */
const NAV_BY_PATH = new Map<string, NavItem>();
for (const group of NAV_GROUPS) {
  for (const item of group.items) NAV_BY_PATH.set(item.to, item);
}

/** 当前角色可见的分组：空分组直接丢掉，不留光标题。 */
function visibleGroups(role: AdminRole, perms: Set<string> | null): NavGroup[] {
  return NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => {
      // 权限还没回来的窗口（perms === null）：声明了权限键的条目一律先收起
      // （默认拒绝）——撤权的人刷新后不再闪现入口；有权的人等一个来回条目
      // 弹出，比「全员闪一遍再收回去」便宜得多。没挂权限键的条目（总览这类
      // 公共页）照常显示。role 不参与这条判定，保留参数给调用方签名对齐。
      if (perms === null) {
        return !item.perm && !item.perms;
      }
      // 页面级减权键：矩阵 / 个人抽屉关掉这页时侧栏同步收起。少了这一条，
      // 入口还挂着、gate() 弹回 lastAllowed——而 lastAllowed 末项正是这页自己，
      // 自弹自就是黑屏（2026-12-17 Papa 实锤）。
      if (item.page && !perms.has(item.page)) return false;
      return item.perms
        ? item.perms.some((key) => perms.has(key))
        : !item.perm || perms.has(item.perm);
    }),
  })).filter((group) => group.items.length > 0);
}

function visibleItems(role: AdminRole, perms: Set<string> | null): NavItem[] {
  return visibleGroups(role, perms).flatMap((group) => group.items);
}

function SidebarBrand({ onClose }: { onClose?: () => void }) {
  return (
    <div className="flex h-16 shrink-0 items-center gap-4 border-b border-line px-4">
      <a href="/" className="flex min-w-0 items-center gap-4">
        <img src="/assets/evo/evo.svg" alt="" className="h-9 w-9 shrink-0" />
        <span className="min-w-0">
          <span className="block truncate font-display text-[16px] font-bold uppercase leading-none tracking-[0.12em] text-ink">
            EVO<span className="text-ember">CUP</span>
          </span>
          <span className="mt-1 block font-mono text-[11px] uppercase tracking-[0.26em] text-muted">
            ops console
          </span>
        </span>
      </a>
      {onClose ? (
        <button
          type="button"
          onClick={onClose}
          aria-label="关闭导航"
          className="ml-auto grid h-9 w-9 shrink-0 place-items-center border border-line text-muted transition-colors hover:border-ember/50 hover:text-ember"
        >
          <X className="h-4 w-4" />
        </button>
      ) : null}
    </div>
  );
}

function SidebarNav({
  role,
  perms,
  onNavigate,
}: {
  role: AdminRole;
  perms: Set<string> | null;
  onNavigate?: () => void;
}) {
  const groups = visibleGroups(role, perms);
  return (
    <nav className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
      {groups.map((group) => (
        <div key={group.label} className="mb-3 last:mb-0">
          <div className="flex items-center gap-2 px-1.5 pb-1.5">
            <span className="h-px w-2.5 shrink-0 bg-ember/70" />
            <span className="font-mono text-[11px] uppercase tracking-[0.26em] text-muted">
              {group.label}
            </span>
          </div>
          <div className="space-y-0.5">
            {group.items.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    cn(
                      "group relative flex items-center gap-2.5 px-2.5 py-2.5 transition-colors",
                      isActive
                        ? "bg-ember/[0.08] text-ink"
                        : "text-muted hover:bg-panel-2 hover:text-ink",
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      <span
                        className={cn(
                          "absolute inset-y-0 left-0 w-[3px]",
                          isActive ? "bg-ember" : "bg-transparent",
                        )}
                      />
                      <Icon
                        className={cn(
                          "h-4 w-4 shrink-0 transition-colors",
                          isActive ? "text-ember" : "text-muted group-hover:text-ink",
                        )}
                      />
                      <span className="flex-1 truncate font-display text-[13px] font-semibold tracking-[0.08em]">
                        {item.label}
                      </span>
                      <span
                        className={cn(
                          "shrink-0 font-mono text-[11px] uppercase tracking-[0.16em]",
                          isActive ? "text-ember/80" : "text-muted/50",
                        )}
                      >
                        {item.hint}
                      </span>
                    </>
                  )}
                </NavLink>
              );
            })}
          </div>
        </div>
      ))}
      {/* 波 P111：管理侧边栏小广告——导航组之后、权限提示之前。 */}
      <div className="px-3 py-2">
        <AdSlot position="sidebar" compact />
      </div>
      {/* 权限窗口提示：SidebarNav 只在 AdminApp 的登录分支里渲染（token+user 已过闸），
          所以 perms === null 就是「/api/me/permissions 还在路上」——侧栏此时默认收起
          权限条目，底部留一行极轻的读数提示，回包即消失，免得像坏掉一样一片空白。 */}
      {perms === null ? (
        <div className="px-4 py-2 font-mono text-[10px] text-muted/60">权限读取中 …</div>
      ) : null}
    </nav>
  );
}

function SidebarFoot({
  username,
  role,
  onNavigate,
}: {
  username: string;
  role: AdminRole;
  onNavigate?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="shrink-0 border-t border-line px-3 py-3">
      <div className="flex items-center gap-2.5 border border-line bg-void/40 px-2.5 py-2">
        <span className="grid h-6 w-6 shrink-0 place-items-center bg-ember/15 font-display text-[13px] font-bold uppercase text-ember">
          {username.slice(0, 1)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium text-ink">{username}</span>
          <span className="block font-mono text-[11px] uppercase tracking-[0.18em] text-muted">
            {roleLabel(role)}
          </span>
        </span>
      </div>
      <a
        href="/"
        onClick={onNavigate}
        className="mt-2 flex items-center gap-2 px-1 py-1.5 font-mono text-[11px] uppercase tracking-[0.14em] text-muted transition-colors hover:text-ember"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> {t("admin.backToSite")}
      </a>
    </div>
  );
}

/**
 * 后台钉死暗色（v33）：/admin 是运营舱，不跟浏览器的明暗偏好漂——
 * 不管 localStorage 存的是 system 还是 light、Windows 恰好要求什么，
 * 后台一律暗色起步。挂载用 layout 时机钉（首帧之前，不闪白帧），
 * 卸载还原；刻意不写 localStorage——回前台站点仍按用户自己的偏好走。
 */
function useAdminDarkMode() {
  useLayoutEffect(() => {
    const root = document.documentElement;
    const prevMode = root.dataset.mode;
    const prevScheme = root.style.colorScheme;
    root.dataset.mode = "dark";
    root.style.colorScheme = "dark";
    return () => {
      if (prevMode) root.dataset.mode = prevMode;
      root.style.colorScheme = prevScheme;
    };
  }, []);
}

export function AdminApp() {
  const { t } = useTranslation();
  const user = useAuthStore((s) => s.user);
  const token = useAuthStore((s) => s.token);
  const location = useLocation();
  useAdminDarkMode();
  const [drawerOpen, setDrawerOpen] = useState(false);
  // 菜单按权限收口：同角色不同授权（如只给主播开主题）看到的入口不一样。
  const [permissions, setPermissions] = useState<Set<string> | null>(null);

  // 路由切换后自动收起抽屉
  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  // 抽屉打开时锁滚动 + Esc 关闭
  useEffect(() => {
    if (!drawerOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDrawerOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previous;
    };
  }, [drawerOpen]);

  // 宽度回到桌面档位时关掉抽屉，避免抽屉状态残留在侧栏上
  useEffect(() => {
    if (typeof window === "undefined") return;
    const media = window.matchMedia("(min-width: 1024px)");
    const onChange = () => {
      if (media.matches) setDrawerOpen(false);
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  const role = normalizeRole(user?.role);

  useEffect(() => {
    if (!token) {
      setPermissions(null);
      return;
    }
    let alive = true;
    void fetch("/api/me/permissions", {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (!alive || !body) return;
        const list = body?.data?.permissions ?? [];
        setPermissions(new Set<string>(Array.isArray(list) ? list : []));
      })
      .catch(() => {
        if (alive) setPermissions(null);
      });
    return () => {
      alive = false;
    };
  }, [token]);

  // 自建角色（base=admin/maintainer）在 normalizeRole 里会回落成 player；
  // 这时用「权限非空」判定后台准入，否则建得出来、进不去。
  const staffGate = isStaffRole(role) || (permissions !== null && permissions.size > 0);
  // 波 P7 page.admin：管理后台入口键。超管在个人权限抽屉里关掉后，
  // 整个后台壳收成一张无权限卡；API 侧 RequirePageAccess("/admin") 同口径。
  const panelDenied = Boolean(token && user && staffGate && permissions !== null && !permissions.has("page.admin"));
  if (!token || !user || !staffGate || panelDenied) {
    const signedIn = Boolean(token && user);
    return (
      <div className="flex min-h-screen items-center justify-center bg-void px-6" data-skin="evo" data-mode="dark">
        <div className="w-full max-w-md border border-line bg-panel p-8 text-center">
          <ShieldHalf className="mx-auto h-9 w-9 text-ember" />
          <h1 className="mt-4 font-display text-2xl font-bold uppercase tracking-[0.08em] text-ink">
            {t("admin.noPermission")}
          </h1>
          <p className="mt-2 text-[13px] leading-relaxed text-muted">
            {!signedIn
              ? "请先用管理员账号登录前台，再回到此页面。"
              : panelDenied
                ? "当前角色有后台能力，但「管理后台入口」（page.admin）被权限矩阵关掉了。超管可在权限页的个人抽屉里开回。"
                : `当前角色：${roleLabel(role)}。后台只对超级管理员与管理维护员开放。`}
          </p>
          {signedIn ? (
            <p className="mt-1.5 text-[12px] leading-relaxed text-muted/80">
              主播 / 爱好者请用前台「办赛申请」提交赛事；战队队长与玩家在前台管理本队与报名。
            </p>
          ) : null}
          <a
            href={signedIn ? "/" : "/login"}
            className="mt-5 inline-flex h-9 items-center bg-ember px-5 font-display text-[13px] font-semibold uppercase tracking-[0.16em] text-[color:var(--on-accent)]"
          >
            {signedIn ? "回到前台" : t("nav.login")}
          </a>
        </div>
      </div>
    );
  }

  // 兜底：如果外层门禁没拦住，这里把能力不足的角色按路径送回可见页面
  const legacyParams = new URLSearchParams(location.search);
  const oldTab = legacyParams.get("tab");
  const legacyReviews = oldTab === "teams" ? "/admin/teams?tab=review"
    : oldTab === "medals" ? "/admin/users?" + legacyParams.toString() : "/admin/users?tab=players";
  const canManageTeams = Boolean(permissions?.has("registrations.manage") || permissions?.has("tournaments.manage"));
  const canPostReview = permissions?.has("registrations.manage") === true && permissions.has("users.manage");
  const allowedItems = visibleItems(role, permissions);
  const lastAllowed = allowedItems[allowedItems.length - 1] ?? allowedItems[0];

  /**
   * PermGate（v33 · C1）：路由级守卫，与侧栏同一把锁、同一张表。
   * 菜单隐藏只是体面，这里才是闸门——手输 URL 直接进页面时弹回最近可见页。
   * perms 还没回来（null）时放行：侧栏在 null 窗口里默认收起权限条目，
   * 这里反过来放行、靠接口 403 兜底——手输 URL 直达时页面自己弹回来，
   * 避免首屏同帧弹跳，两处口径对齐。
   */
  const gate = (path: string, element: ReactNode): ReactNode => {
    const item = NAV_BY_PATH.get(path);
    if (!item || permissions === null) return element;
    // 页面级减权键：矩阵里有资格键、但个人抽屉里 page 键被关掉时同样弹回。
    if (item.page && !permissions.has(item.page)) {
      return <Navigate to={lastAllowed?.to ?? "/admin"} replace />;
    }
    const ok = item.perms
      ? item.perms.some((key) => permissions.has(key))
      : !item.perm || permissions.has(item.perm);
    if (ok) return element;
    return <Navigate to={lastAllowed?.to ?? "/admin"} replace />;
  };

  // 波 P33：最长前缀命中——/admin/tournaments/teams 同时是「赛事」
  // (/admin/tournaments) 的子路径，按列表顺序 find 会被父级截走，
  // 侧栏红着「赛事」、点进去的却是战队管理页。
  const activeItem =
    allowedItems
      .filter((item) =>
        item.end ? location.pathname === item.to : location.pathname.startsWith(item.to),
      )
      .sort((a, b) => b.to.length - a.to.length)[0] ?? allowedItems[0];

  return (
    <div
      className="admin-shell min-h-screen bg-void text-ink"
      data-skin="evo"
      data-mode="dark"
    >
      <Seo />
      {/* 桌面固定侧栏 260px（1280 宽度下给内容区留 1020px，表格不挤） */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[260px] flex-col border-r border-line bg-panel lg:flex">
        <SidebarBrand />
        <SidebarNav role={role} perms={permissions} />
        <SidebarFoot username={user.username} role={role} />
      </aside>

      {/* 移动端抽屉 */}
      <div
        className={cn("fixed inset-0 z-50 lg:hidden", drawerOpen ? "" : "pointer-events-none")}
        aria-hidden={!drawerOpen}
        inert={!drawerOpen}
      >
        <div
          onClick={() => setDrawerOpen(false)}
          className={cn(
            "absolute inset-0 bg-void/80 transition-opacity duration-150",
            drawerOpen ? "opacity-100" : "opacity-0",
          )}
        />
        <aside
          className={cn(
            "absolute inset-y-0 left-0 flex w-[260px] max-w-[86vw] flex-col border-r border-line bg-panel transition-transform duration-200 ease-out",
            drawerOpen ? "translate-x-0" : "-translate-x-full",
          )}
        >
          <SidebarBrand onClose={() => setDrawerOpen(false)} />
          <SidebarNav role={role} perms={permissions} onNavigate={() => setDrawerOpen(false)} />
          <SidebarFoot
            username={user.username}
            role={role}
            onNavigate={() => setDrawerOpen(false)}
          />
        </aside>
      </div>

      <div className="lg:pl-[260px]">
        {/* 移动端标题条：菜单 + 当前页 + 账号 */}
        <div className="sticky top-0 z-30 flex h-14 items-center gap-2.5 border-b border-line bg-panel/95 px-4 backdrop-blur lg:hidden">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="打开导航"
            aria-expanded={drawerOpen}
            className="grid h-9 w-9 shrink-0 place-items-center border border-line text-muted transition-colors hover:border-ember/50 hover:text-ember"
          >
            <Menu className="h-4 w-4" />
          </button>
          <span className="min-w-0 flex-1 truncate font-display text-[14px] font-semibold uppercase tracking-[0.08em] text-ink">
            {activeItem?.label ?? "总览"}
            <span className="ml-2 font-mono text-[11px] uppercase tracking-[0.18em] text-ember/80">
              {roleLabel(role)}
            </span>
          </span>
          <span className="max-w-[7rem] shrink-0 truncate font-mono text-[11px] uppercase tracking-[0.12em] text-muted">
            {user.username}
          </span>
        </div>

        <main className="mx-auto w-full max-w-[1680px] px-4 py-5 sm:px-5 lg:px-7 lg:py-7">
          <TeamManagementAccess.Provider value={canManageTeams}>
            <Suspense fallback={<AdminPageFallback />}>
            <Routes>
            <Route index element={gate("/admin", <Dashboard canPostReview={canPostReview} />)} />
            <Route path="news" element={gate("/admin/news", <News />)} />
            <Route path="announcements" element={gate("/admin/announcements", <Announcements />)} />
            <Route path="reviews" element={<Navigate to={legacyReviews} replace />} />
            <Route path="tournaments" element={gate("/admin/tournaments", <Tournaments canPostReview={canPostReview} canLiveAPI={permissions?.has("liveapi.manage")} />)} />
            <Route path="liveapi" element={gate("/admin/liveapi", permissions && <LiveAPI />)} />
            <Route path="tournaments/teams" element={gate("/admin/tournaments",
              permissions === null || canManageTeams ? <TournamentTeams canEditGroup={permissions?.has("tournaments.update") === true} canPostReview={canPostReview} /> : <Navigate to="/admin/tournaments" replace />
            )} />
            <Route path="tournament-teams" element={<Navigate to={`/admin/tournaments/teams${location.search}`} replace />} />
            <Route path="checkins" element={gate("/admin/checkins",
              permissions === null || canManageTeams ? <Checkins /> : <Navigate to="/admin/tournaments" replace />
            )} />
            <Route path="cup-seasons" element={gate("/admin/cup-seasons", <CupSeasons />)} />
            <Route path="cup-standings" element={gate("/admin/cup-standings", <CupStandings />)} />
            <Route path="player-stats" element={gate("/admin/player-stats",
              oldTab === "review"
                ? <Navigate to={postReviewUrl()} replace /> : <PlayerStats />
            )} />
            <Route path="applications" element={gate("/admin/applications", <Applications />)} />
            <Route path="elo" element={gate("/admin/elo", <EloPage />)} />
            <Route path="ep" element={gate("/admin/ep", permissions && <EpAdmin />)} />
            <Route path="shop" element={gate("/admin/shop", permissions && <ShopAdmin />)} />
            {/* 波 P108：合作品牌从商城管理拆成独立页 */}
            <Route path="shop/brands" element={gate("/admin/shop/brands", permissions && <BrandHall />)} />
            <Route path="teams" element={gate("/admin/teams", <Teams canReview={permissions?.has("teams.manage") === true} />)} />
            {/* 维护员能看用户表，但页面内角色列 / 删除按钮按权限只读 */}
            <Route path="users" element={gate("/admin/users", <UsersPage />)} />
            <Route path="preaudit" element={gate("/admin/preaudit", <Preaudit />)} />
            <Route path="analytics" element={gate("/admin/analytics", <Analytics />)} />
            <Route path="audit" element={gate("/admin/audit", <Audit />)} />
            <Route path="appeals" element={gate("/admin/appeals", <Appeals />)} />
            <Route path="backup" element={gate("/admin/backup", <Backup />)} />
            <Route path="update" element={gate("/admin/update", <Update />)} />
            <Route path="permissions" element={gate("/admin/permissions", <PermissionsPage />)} />
            <Route path="admins" element={gate("/admin/admins", <Admins />)} />
            {/* 判罚记录：取消资格 / 移出报名 / 单局置零的统一时间线，可撤销 */}
            <Route path="penalties" element={gate("/admin/penalties", <Penalties />)} />
            <Route path="design" element={gate("/admin/design", <DesignPage />)} />
            <Route path="settings" element={gate("/admin/settings", <SettingsPage />)} />
            {/* 波 P116：二维码生成页（赛事行「二维码」按钮 ?t=slug 深链进来） */}
            <Route path="qr" element={gate("/admin/qr", <QrCodePage />)} />
            <Route path="*" element={<Navigate to="/admin" replace />} />
            </Routes>
            </Suspense>
          </TeamManagementAccess.Provider>
        </main>
      </div>
    </div>
  );
}

export default AdminApp;
