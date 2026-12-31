import { prefetchPage } from "@/App";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, Navigate, NavLink, Outlet, useLocation, useMatch, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import {
  BarChart3,
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Flag,
  Radio,
  ShieldHalf,
  ShoppingBag,
  Trophy,
  UserRound,
  Users,
  UsersRound,
  X,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";

import { LiveDot } from "@/components/hud";
import { cupPath, cupTitle } from "@/features/worlds-edge/event";
import cupLogo from "@/features/worlds-edge/assets/brand-cup.webp";
import { AnnouncementPopup } from "@/components/layout/AnnouncementPopup";
import { InvitePopup } from "@/components/layout/InvitePopup";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { api } from "@/lib/api";
import { useTranslation } from "react-i18next";
import { isAdmin, useAuthStore } from "@/store/auth";
import { cupVisible } from "@/lib/siteSettings";
import { setSkinRole, usePreferencesStore } from "@/store/preferences";
import { EVO_LOGO, useSkinIcon } from "@/lib/skinIcon";
import { FESTIVAL_ASSETS, useNewYear } from "@/lib/festival";
import { NewYearDecor } from "@/components/festival/NewYearDecor";
import { useBrand } from "@/lib/brand";
import { PreferencesMenu } from "@/components/preferences/PreferencesMenu";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { GlobalRefresh } from "@/components/notifications/GlobalRefresh";
import { useFreshMe } from "@/features/profile/useFreshMe";
import { StoreBalance } from "@/features/shop/Balance";

/* --------------------------------------------------------------------------
 * 品牌资源：EVO 三平面图标来自 skinIcon，apex / ember 用品牌 app 图标
 * -------------------------------------------------------------------------- */

const BRAND_ICON = "/assets/brand/apexnexus.webp";

/**
 * 不做的模块：组队大厅。
 *
 * 导航里直接不渲染，路由层再兜一层（见 AppShell 的 EVO 重定向）：
 * 老收藏夹、分享出去的链接点进来也只会落到首页，不会停在一个没有入口的空壳页面上。
 */
const EVO_HIDDEN_ROUTES = new Set(["/hall"]);

/** 只比路径，忽略 query：页脚里 /hall?type=lfg 这种带筛选的链接也要一起藏。 */
function isEvoHidden(to: string): boolean {
  return EVO_HIDDEN_ROUTES.has(to.split("?")[0].replace(/\/+$/, "") || "/");
}

interface NavEntry {
  to: string;
  labelKey: string;
  icon: LucideIcon;
  end?: boolean;
}

/** 顶部横向平铺的导航。 */
const NAV: NavEntry[] = [
  { to: "/", labelKey: "nav.home", icon: LayoutDashboard, end: true },
  { to: "/tournaments", labelKey: "nav.tournaments", icon: Trophy },
  // 波 P29：作战日历并进赛事页顶部，导航位让出来；「我的赛事」升级为全员
  // 可见的「参与的赛事」（审核中 / 待开始 / 已结束三段归档）。
  // 波 P118：娱乐赛投票退役，杯赛字标接管这个导航位（PR #8 的转正）。
  { to: cupPath, labelKey: "nav.worldsEdge", icon: Flag },
  { to: "/points", labelKey: "nav.points", icon: BarChart3 },
  { to: "/store", labelKey: "nav.store", icon: ShoppingBag },
  { to: "/teams", labelKey: "nav.teams", icon: Users },
  { to: "/transfers", labelKey: "nav.transfers", icon: ArrowLeftRight },
  { to: "/hall", labelKey: "nav.hall", icon: UsersRound },
];

const ADMIN_HREF = "/admin";

const FOOTER_LINKS: { title: string; links: { to: string; label: string }[] }[] = [
  {
    title: "竞技",
    links: [
      { to: "/tournaments", label: "赛事矩阵" },
      { to: "/my-tournaments", label: "参与的赛事" },
      { to: cupPath, label: cupTitle },
      { to: "/hall?type=lfg", label: "组队大厅" },
    ],
  },
  {
    title: "队伍",
    links: [
      { to: "/teams", label: "战队名录" },
      { to: "/register", label: "注册账号" },
    ],
  },
];

/**
 * EVO 页脚链接：同一份清单去掉已隐藏的模块。
 * 不滤掉的话，页脚里的「组队大厅 / 工具箱」点下去只会被重定向回首页，链接等于摆设。
 */
const EVO_FOOTER_LINKS = FOOTER_LINKS.map((group) => ({
  ...group,
  links: group.links.filter((link) => !isEvoHidden(link.to)),
})).filter((group) => group.links.length > 0);

function FooterStatusList({ className }: { className?: string }) {
  return (
    <ul className={cn("space-y-2 font-mono text-[12px] uppercase tracking-[0.16em] text-muted", className)}>
      <li className="flex items-center gap-2">
        <Radio className="h-3 w-3 shrink-0 text-ion" /> SSE 实时积分 · 免刷新跳分
      </li>
      <li className="flex items-center gap-2">
        <ShieldHalf className="h-3 w-3 shrink-0 text-flare" /> 房间码仅对已签到队伍可见
      </li>
      <li className="flex items-center gap-2">
        <Trophy className="h-3 w-3 shrink-0 text-ember" /> ALGS 名次分 + 击杀分 + 赛点制
      </li>
    </ul>
  );
}

/** APEX：4 列遥测风格 */
function ApexFooter() {
  const cupOn = cupVisible(useAuthStore.getState().user?.role);
  return (
    <footer className="relative border-t border-line/70 bg-panel">
      <div className="fx-tel-line h-px w-full opacity-50" />
      <div className="mx-auto w-full max-w-[1680px] px-4 py-10 sm:px-6 lg:px-10">
        <div className="grid gap-8 md:grid-cols-12">
          <div className="md:col-span-6 lg:col-span-5">
            <div className="flex items-center gap-3">
              <img src="/assets/brand/apexnexus.webp" alt="" className="h-8 w-8 opacity-80" loading="lazy" decoding="async" />
              <div>
                <div className="font-display text-base font-bold uppercase tracking-[0.2em] text-ink">
                  Apex<span className="text-ember">Nexus</span>
                </div>
                <p className="mt-1 font-mono text-[12px] uppercase tracking-[0.24em] text-muted">
                  20 队 · 60 席 · 一个指挥中枢
                </p>
              </div>
            </div>
            <p className="mt-4 max-w-sm text-xs leading-relaxed text-muted">
              为 Apex 英雄社区赛而生的报名、集结与赛事实时指挥平台。名额锁定、自动签到、房间码保险箱与 ALGS
              计分引擎，一套流程跑完整个赛季。
            </p>
            <p className="mt-3 text-[12px] text-muted/80">
              社区驱动 · 非官方粉丝项目 · 与 EA / Respawn 无隶属关系
            </p>
          </div>

          {FOOTER_LINKS.map((group) => (
            <div key={group.title} className="md:col-span-3 lg:col-span-2">
              <div className="font-mono text-[12px] uppercase tracking-[0.28em] text-ember/80">
                {group.title}
              </div>
              <ul className="mt-3 space-y-2">
                {group.links.map((link) => (link.to === cupPath && !cupOn ? null : (
                  <li key={`${group.title}-${link.label}`}>
                    <Link
                      to={link.to}
                      className="font-display text-[13px] tracking-[0.08em] text-muted transition-colors hover:text-ink"
                    >
                      {link.label}
                    </Link>
                  </li>
                )))}
              </ul>
            </div>
          ))}

          <div className="md:col-span-12 lg:col-span-3">
            <div className="font-mono text-[12px] uppercase tracking-[0.28em] text-ion/80">系统状态</div>
            <FooterStatusList className="mt-3" />
          </div>
        </div>

        <div className="mt-8 flex flex-col gap-2 border-t border-line/60 pt-5 font-mono text-[12px] uppercase tracking-[0.2em] text-muted sm:flex-row sm:items-center sm:justify-between">
          <span>© {new Date().getFullYear()} ApexNexus · Community Ops System</span>
          <span>Build for the drop · 20 teams / 60 seats</span>
        </div>
      </div>
    </footer>
  );
}

/** EMBER：居中品牌 + 缎带分隔 + 两列链接 + 暖色大圆角 */
function EmberFooter() {
  const cupOn = cupVisible(useAuthStore.getState().user?.role);
  return (
    <footer className="relative mt-6 overflow-hidden border-t border-line/70 bg-panel [border-top-left-radius:var(--radius-lg)] [border-top-right-radius:var(--radius-lg)]">
      <div className="ember-divider h-[3px] w-full opacity-80" />
      <div className="mx-auto w-full max-w-[1100px] px-4 py-14 text-center sm:px-6 lg:px-10">
        <div className="flex flex-col items-center gap-3">
          <img src="/assets/brand/apexnexus.webp" alt="" className="h-11 w-11 opacity-90" loading="lazy" decoding="async" />
          <div className="font-display text-xl font-bold uppercase tracking-[0.3em] text-ink">
            Apex<span className="text-ember">Nexus</span>
          </div>
          <p className="font-mono text-[12px] uppercase tracking-[0.3em] text-muted">
            20 队 · 60 席 · 一个指挥中枢
          </p>
        </div>

        <div className="ember-divider mx-auto my-8 h-px w-full max-w-lg opacity-60" />

        <p className="mx-auto max-w-xl text-[13px] leading-relaxed text-muted">
          为 Apex 英雄社区赛而生的报名、集结与赛事实时指挥平台。名额锁定、自动签到、房间码保险箱与 ALGS
          计分引擎，一套流程跑完整个赛季。
        </p>

        <div className="mx-auto mt-8 grid max-w-xl gap-8 text-left sm:grid-cols-2 sm:gap-6">
          {FOOTER_LINKS.map((group) => (
            <div key={group.title} className="[border-radius:var(--radius-lg)] bg-panel-2 px-5 py-5">
              <div className="font-mono text-[12px] uppercase tracking-[0.3em] text-ember">
                {group.title}
              </div>
              <ul className="mt-3.5 space-y-2.5">
                {group.links.map((link) => (link.to === cupPath && !cupOn ? null : (
                  <li key={`${group.title}-${link.label}`}>
                    <Link
                      to={link.to}
                      className="font-display text-sm tracking-[0.06em] text-muted transition-colors hover:text-ink"
                    >
                      {link.label}
                    </Link>
                  </li>
                )))}
              </ul>
            </div>
          ))}
        </div>

        <div className="mt-8 flex flex-wrap items-center justify-center gap-2">
          {[
            { icon: Radio, text: "SSE 实时积分", tone: "text-ion" },
            { icon: ShieldHalf, text: "房间码保险箱", tone: "text-flare" },
            { icon: Trophy, text: "ALGS 计分引擎", tone: "text-ember" },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <span
                key={item.text}
                className="inline-flex items-center gap-2 bg-panel-2 px-4 py-2 font-mono text-[12px] uppercase tracking-[0.18em] text-muted [border-radius:999px]"
              >
                <Icon className={cn("h-3 w-3", item.tone)} /> {item.text}
              </span>
            );
          })}
        </div>

        <p className="mt-8 text-[13px] leading-relaxed text-muted/80">
          社区驱动 · 非官方粉丝项目 · 与 EA / Respawn 无隶属关系
        </p>
        <div className="mt-3 font-mono text-[12px] uppercase tracking-[0.2em] text-muted">
          © {new Date().getFullYear()} ApexNexus · Community Ops System
        </div>
      </div>
    </footer>
  );
}

/** EVO：黑 / 白 / 蓝 三平面横条，0 圆角、左对齐大字号。
 *  cupPage：世界尽头杯路由——三平面换合作方的杯子调色（见 index.css footer[data-cup]）。 */
function EvoFooter({ cupPage = false }: { cupPage?: boolean }) {
  const cupOn = cupVisible(useAuthStore.getState().user?.role);
  const brand = useBrand();
  // 波 P131：新年主题——杯赛页自带合作方的天空配色，装饰层整层让位。
  const festival = useNewYear() && !cupPage;
  return (
    <footer className="relative border-t border-line/70" data-cup={cupPage || undefined}>
      <div className="mx-auto w-full max-w-[1680px] border-x border-line/60">
        <div className="grid grid-cols-12">
          {/* 平面一 · 黑（亮色模式下自动反转为白底黑字） */}
          <div
            className={cn(
              "evo-plane-ink col-span-12 border-b border-line/60 px-4 py-10 sm:px-6 lg:col-span-5 lg:border-b-0 lg:border-r lg:px-10",
              festival && "relative overflow-hidden",
            )}
          >
            {festival ? (
              <img
                src={FESTIVAL_ASSETS.cloudBand}
                alt=""
                aria-hidden
                className="festival-footer-clouds"
                loading="lazy"
                decoding="async"
              />
            ) : null}
            <div className="flex items-center gap-3">
              <img src={EVO_LOGO} alt="" className="h-9 w-9" loading="lazy" decoding="async" />
              <div className="font-display text-3xl font-bold uppercase leading-none tracking-[0.08em] sm:text-4xl">
                {brand.name}
              </div>
            </div>
            <p className="mt-5 max-w-md text-[13px] leading-relaxed opacity-75">
              为 Apex 英雄社区赛而生的报名、集结与赛事实时指挥平台。名额锁定、候补递补、房间码保险箱与 ALGS
              计分引擎，一套流程跑完整个赛季。
            </p>
            <div className="evo-hairline mt-6 inline-flex items-center gap-2 border px-3 py-1.5 font-mono text-[12px] uppercase tracking-[0.24em] opacity-80">
              20 TEAMS / 60 SEATS
            </div>
          </div>

          {/* 平面二 · 白（0 圆角纸面，链接与状态左对齐） */}
          <div className="evo-plane-paper col-span-12 px-4 py-10 sm:px-6 lg:col-span-4 lg:px-8">
            <div className="grid grid-cols-2 gap-6">
              {EVO_FOOTER_LINKS.map((group) => (
                <div key={group.title}>
                  <div className="font-mono text-[12px] uppercase tracking-[0.28em] opacity-70">
                    {group.title}
                  </div>
                  <ul className="mt-3.5 space-y-2.5">
                    {group.links.map((link) => (link.to === cupPath && !cupOn ? null : (
                      <li key={`${group.title}-${link.label}`}>
                        <Link
                          to={link.to}
                          className="font-display text-sm tracking-[0.04em] opacity-80 transition-opacity hover:opacity-100"
                        >
                          {link.label}
                        </Link>
                      </li>
                    )))}
                  </ul>
                </div>
              ))}
            </div>
            <p className="evo-hairline mt-6 border-t pt-4 font-mono text-[12px] uppercase leading-relaxed tracking-[0.16em] opacity-70">
              社区驱动 · 非官方粉丝项目 · 与 EA / Respawn 无隶属关系
            </p>
          </div>

          {/* 平面三 · EVO 蓝 */}
          <div className="evo-plane-blue col-span-12 px-4 py-10 sm:px-6 lg:col-span-3 lg:px-8">
            <div className="font-mono text-[12px] uppercase tracking-[0.3em] opacity-80">SYS / STATUS</div>
            <div className="mt-4 font-display text-2xl font-bold uppercase leading-[0.95]">
              Community
              <br />
              Ops System
            </div>
            <ul className="mt-6 space-y-2 font-mono text-[12px] uppercase tracking-[0.14em] opacity-90">
              <li>SSE · 实时跳分</li>
              <li>ALGS · 名次分 + 击杀分</li>
              <li>20 队 · 名额锁定</li>
            </ul>
            <div className="mt-6 font-mono text-[12px] uppercase tracking-[0.2em] opacity-90">
              © {new Date().getFullYear()} ApexNexus
            </div>
            {festival ? (
              <div className="evo-hairline mt-6 flex items-center gap-3 border-t pt-4">
                <img
                  src={FESTIVAL_ASSETS.sheepBadge}
                  alt=""
                  aria-hidden
                  className="h-10 w-10 shrink-0"
                  loading="lazy"
                  decoding="async"
                />
                <div>
                  <div className="font-display text-sm font-bold uppercase tracking-[0.22em]">丁未 · 羊年</div>
                  <div className="mt-0.5 font-mono text-[11px] uppercase tracking-[0.2em] opacity-75">
                    Year of the Sheep · 新春大吉
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </footer>
  );
}

function CupLink({ mobile = false }: { mobile?: boolean }) {
  return (
    <Link to={cupPath} className={mobile ? "flex min-h-[50px] items-center px-3" : "flex h-16 shrink-0 items-center px-2"}>
      <img src={cupLogo} alt={cupTitle} width={mobile ? 116 : 128} height={36}
        className="-rotate-3 motion-safe:transition-transform motion-safe:hover:scale-105" />
    </Link>
  );
}

function NavItem({
  to,
  label,
  end,
}: {
  to: string;
  label: string;
  end?: boolean;
}) {
  // 波 P35：hover/触屏按下即预取目标页 chunk（表在 App.tsx，见 NAV_PREFETCH）。
  // 波 P129：改走 prefetchPage，预取失败的 rejection 吞掉不进控制台。
  const prefetch = () => prefetchPage(to);
  return (
    <NavLink
      to={to}
      end={end}
      onMouseEnter={prefetch}
      onTouchStart={prefetch}
      className={({ isActive }) =>
        cn(
          // shrink-0 + nowrap：1024~1280 这一档导航被右侧簇挤压时，
          // 标签不许折成一字一行的竖排；挤不下交给 nav 的横向滚动。
          "relative flex h-16 shrink-0 items-center whitespace-nowrap px-3 font-display text-[13px] font-semibold uppercase tracking-[0.18em] transition-colors",
          isActive ? "text-white" : "text-muted hover:text-ink",
        )
      }
    >
      {({ isActive }) => (
        <>
          <span>{label}</span>
          {isActive ? (
            <motion.span
              layoutId="apex-nav-underline"
              className="absolute inset-x-2 bottom-0 h-[2px] bg-gradient-to-r from-ember via-ember-soft to-flare shadow-[0_0_16px_rgba(255,46,67,0.7)]"
              transition={{ type: "spring", stiffness: 420, damping: 34 }}
            />
          ) : null}
        </>
      )}
    </NavLink>
  );
}

export function AppShell() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const inStore = !!useMatch("/store/*");
  // 杯赛页自带合作方的天空主题，main 让位：去容器上限去内衬，蓝白通栏到视口边
  const inCup = !!useMatch(cupPath);
  const user = useAuthStore((state) => state.user);
  const cupOn = cupVisible(user?.role);
  const logout = useAuthStore((state) => state.logout);
  // 主题×角色矩阵闸：登录态变化时把角色喂进偏好模块，重算 SKINS 并弹走越权皮肤。
  const skinRole = user?.role ?? null;
  useEffect(() => {
    setSkinRole(skinRole);
  }, [skinRole]);
  const [menuOpen, setMenuOpen] = useState(false);

  // 页签图标跟皮肤走：切到 evo 换三平面图标，切回 apex / ember 换品牌 favicon。
  const skin = usePreferencesStore((state) => state.skin);
  useSkinIcon(skin);
  const isEvo = skin === "evo";
  // 波 P131：新年主题装饰闸——evo 皮肤 + 总闸开；杯赛页让位（合作方天空配色是它自己的门面）。
  const festival = useNewYear() && !inCup;

  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  const handleLogout = () => {
    logout();
    setMenuOpen(false);
    toast.success("已退出登录");
    navigate("/");
  };

  const admin = isAdmin(user);
  // 波 P28：/auth/me 提到全局挂载——审核状态是运营在后台改的，store 里的
  // user 原本只在 Profile / Teams 两页才刷；提到 AppShell 后任何页面
  // （建队按钮、报名闸）都在 60s 保鲜 + 标签页回焦时跟进审核结果。
  useFreshMe();
  // 波 P7：顶部导航与侧栏共用同一个口径：能办赛的人才看到「我的赛事」。
  // 队长自动授权键（captain.tournaments.manage）进来的人同样可见——
  // 工作台内部再按 create / manage 分档。
  const permsQuery = useQuery({
    queryKey: ["me", "permissions"],
    queryFn: () => api.get<{ permissions?: string[] }>("/me/permissions"),
    enabled: Boolean(user),
    staleTime: 60_000,
    retry: false,
  });
  const captainAllowed =
    permsQuery.data?.permissions?.includes("captain.tournaments.manage") ?? false;
  const organizer = admin || user?.role === "organizer" || captainAllowed;

  // 导航溢出横滚（波 J3）：滚动条藏起来后大众鼠标没有 shift+滚轮可用，
  // 溢出时两端出 Chevron 箭头，点一下平滑滚约七成屏宽。
  const navRef = useRef<HTMLElement | null>(null);
  const [navScroll, setNavScroll] = useState({ left: false, right: false });
  useEffect(() => {
    const el = navRef.current;
    if (!el) return;
    const update = () => {
      const overflow = el.scrollWidth > el.clientWidth + 2;
      setNavScroll({
        left: overflow && el.scrollLeft > 2,
        right: overflow && el.scrollLeft + el.clientWidth < el.scrollWidth - 2,
      });
    };
    // 切换页面或可用宽度变化时，给当前入口留出两侧的滚动按钮区域。
    // 普通手动横滚只刷新按钮，避免把用户强行送回当前入口。
    const showCurrent = () => {
      const active = el.querySelector<HTMLElement>('[aria-current="page"]');
      if (active && el.clientWidth && el.scrollWidth > el.clientWidth + 2) {
        const rect = el.getBoundingClientRect();
        const item = active.getBoundingClientRect();
        if (item.left < rect.left + 36 || item.right > rect.right - 36) {
          el.scrollLeft += (item.left + item.right - rect.left - rect.right) / 2;
        }
      }
      update();
    };
    showCurrent();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(showCurrent);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    window.addEventListener("resize", update);
    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [location.pathname]);
  const scrollByNav = (dir: number) => {
    const el = navRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(240, el.clientWidth * 0.7), behavior: "smooth" });
  };
  // 组队大厅不在这个站点：导航不渲染，路由层兜底 —— 旧收藏夹、分享出去的
  // 链接点进来也只会落到首页，不会停在一个没有入口的空壳页面上。
  if (EVO_HIDDEN_ROUTES.has(location.pathname.replace(/\/+$/, "") || "/")) {
    return <Navigate to="/" replace />;
  }

  // 隐藏模块先滤掉，顶部导航与移动端抽屉共用这一份（后面 /organizer 另外追加）。
  const nav = NAV.filter((item) => !isEvoHidden(item.to) && (item.to !== cupPath || cupOn));

  return (
    <div className="relative min-h-screen">
      <div className="pointer-events-none fixed inset-0 hud-noise opacity-70" />
      <div className="pointer-events-none fixed inset-0 hud-grid opacity-[0.1] [mask-image:radial-gradient(ellipse_at_top,black,transparent_62%)]" />

      <div>
        <header className="sticky top-0 z-40" data-cup={inCup || undefined}>
          {festival ? <div className="festival-topline" /> : null}
          <div className="border-b border-line/70 bg-void/80 backdrop-blur-xl supports-[backdrop-filter]:bg-void/70">
            <div className="mx-auto flex h-16 w-full max-w-[1680px] items-center gap-3 px-4 sm:px-6 lg:px-10">
              <Link
                to="/"
                className="group flex shrink-0 items-center gap-1.5 min-[430px]:gap-3"
                aria-label={isEvo ? "EVO CUP 玩家社区首页" : "ApexNexus 首页"}
              >
                <span className="relative flex h-10 w-10 items-center justify-center">
                  <span className="absolute inset-0 bg-ember/25 blur-lg opacity-60 transition-opacity duration-300 group-hover:opacity-100" />
                  <img
                    // EVO 分站换三平面图标；这里不给 alt，旁边的字标已经把品牌念出来了
                    src={isEvo ? EVO_LOGO : BRAND_ICON}
                    alt=""
                    className="relative h-9 w-9"
                    loading="lazy"
                    decoding="async"
                  />
                  {isEvo && festival ? (
                    <img
                      src={FESTIVAL_ASSETS.sheepBadge}
                      alt=""
                      aria-hidden
                      className="festival-nav-badge"
                      loading="lazy"
                      decoding="async"
                    />
                  ) : null}
                </span>
                <span className="leading-none">
                  <span className="block font-display text-[15px] font-bold uppercase tracking-[0.1em] text-white min-[430px]:text-lg min-[430px]:tracking-[0.18em]">
                    {isEvo ? (
                      "EVO CUP"
                    ) : (
                      <>
                        Apex<span className="text-ember">Nexus</span>
                      </>
                    )}
                  </span>
                  <span className="mt-1 hidden font-mono text-[11px] uppercase tracking-[0.32em] text-muted 2xl:block">
                    {isEvo ? "玩家社区 · player community" : "指挥中枢 · community ops"}
                  </span>
                </span>
              </Link>

              <div className="relative hidden min-w-0 flex-1 lg:block">
                <nav ref={navRef} className="flex h-16 w-full items-center overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  {/* mx-auto 内衬：内容窄时居中；超宽时 auto 边距归零，
                      左端也能滚到（justify-center + overflow 左端不可达的老坑）。 */}
                  <div className="mx-auto flex items-center">
                    {nav.map((item) => item.to === cupPath ? (
                      <CupLink key={item.to} />
                    ) : (
                      <NavItem
                        key={item.to}
                        to={item.to}
                        label={t(item.labelKey)}
                        end={item.end}
                      />
                    ))}
                    {/* 波 P29：参与的赛事对全员可见。波 P29b：办赛工作台撤出导航，
                        并进参与的赛事页当第四个 chip（能办赛的人才出那个 chip）。 */}
                    <NavItem to="/my-tournaments" label={t("nav.myTournaments", "参与的赛事")} />
                    {admin ? (
                      <a
                        href={ADMIN_HREF}
                        className="relative flex h-16 shrink-0 items-center whitespace-nowrap px-3 font-display text-[13px] font-semibold uppercase tracking-[0.18em] text-ember transition-colors hover:text-ember-soft"
                      >
                        {t("nav.admin")}
                      </a>
                    ) : null}
                  </div>
                </nav>
                {navScroll.left ? (
                  <button
                    type="button"
                    aria-label="向左滚动导航"
                    onClick={() => scrollByNav(-1)}
                    className="absolute left-0 top-0 z-10 flex h-16 w-9 items-center justify-center bg-gradient-to-r from-void via-void/85 to-transparent text-muted transition-colors hover:text-ink"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                ) : null}
                {navScroll.right ? (
                  <button
                    type="button"
                    aria-label="向右滚动导航"
                    onClick={() => scrollByNav(1)}
                    className="absolute right-0 top-0 z-10 flex h-16 w-9 items-center justify-center bg-gradient-to-l from-void via-void/85 to-transparent text-muted transition-colors hover:text-ink"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                ) : null}
              </div>

                <div className="ml-auto flex shrink-0 items-center gap-2 lg:ml-0">
                  {user && inStore ? (
                    <StoreBalance />
                  ) : (
                    <div className="mr-2 hidden items-center gap-3 border-l border-line/70 pl-4 font-mono text-[12px] uppercase tracking-[0.2em] text-muted 2xl:flex">
                      <LiveDot label="SSE LIVE" />
                    </div>
                  )}

                  <NotificationBell />
                  {/* 波 P28：顶栏全局刷新（手动一键 + 1/5/15 分钟自动档）。 */}
                  <GlobalRefresh />
                  <div className="hidden min-[430px]:contents"><PreferencesMenu /></div>

                  {user ? (
                    <div className="hidden items-center gap-2 sm:flex">
                      <Link
                        to="/profile"
                        aria-label={"个人资料 · " + user.username}
                        className="clip-notch-sm flex items-center gap-2 border border-line/80 bg-white/[0.03] py-1.5 pl-1.5 pr-3 transition-colors hover:border-ember/40"
                      >
                        {user.avatarUrl ? (
                          <img src={user.avatarUrl} alt="" className="h-7 w-7 object-cover" loading="lazy" decoding="async" />
                        ) : (
                          <span className="flex h-7 w-7 items-center justify-center bg-white/5 text-muted">
                            <UserRound className="h-3.5 w-3.5" />
                          </span>
                        )}
                        <span className="hidden max-w-28 truncate font-mono text-[12px] text-ink xl:inline">
                          {user.username}
                        </span>
                        {admin ? <ShieldHalf className="h-3.5 w-3.5 text-ember" /> : null}
                      </Link>
                      <Button variant="ghost" size="icon" aria-label="退出登录" onClick={handleLogout}>
                        <LogOut className="h-4 w-4" />
                      </Button>
                    </div>
                  ) : (
                    <div className="hidden items-center gap-2 sm:flex">
                      <Link to="/login">
                        <Button variant="ghost" size="sm">
                          登录
                        </Button>
                      </Link>
                      <Link to="/register">
                        <Button size="sm">注册</Button>
                      </Link>
                    </div>
                  )}

                  <button
                    type="button"
                    className="flex h-9 w-9 items-center justify-center border border-line/70 text-muted transition-colors hover:text-ink lg:hidden"
                    onClick={() => setMenuOpen((open) => !open)}
                    aria-label={menuOpen ? "关闭菜单" : "打开菜单"}
                    aria-expanded={menuOpen}
                  >
                    {menuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
                  </button>
                </div>
            </div>

            <AnimatePresence initial={false}>
              {menuOpen ? (
                <motion.div
                  key="mobile-drawer"
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.22, ease: [0.2, 0.7, 0.2, 1] }}
                  className="overflow-hidden border-t border-line/70 bg-void/95 lg:hidden"
                >
                    <nav className="max-h-[calc(100dvh-68px)] space-y-1 overflow-y-auto px-4 py-4">
                      {nav.map((item) => {
                        if (item.to === cupPath) return <CupLink key={item.to} mobile />;
                        const Icon = item.icon;
                        return (
                          <NavLink
                            key={item.to}
                            to={item.to}
                            end={item.end}
                            onClick={() => setMenuOpen(false)}
                            className={({ isActive }) =>
                              cn(
                                "flex items-center gap-3 border-l-2 px-3 py-2.5 font-display text-sm uppercase tracking-[0.16em] transition-colors",
                                isActive
                                  ? "border-ember bg-ember/10 text-white"
                                  : "border-transparent text-muted hover:bg-white/5 hover:text-ink",
                              )
                            }
                          >
                            <Icon className="h-4 w-4" />
                            {t(item.labelKey)}
                          </NavLink>
                        );
                      })}

                      {admin ? (
                        <a
                          href={ADMIN_HREF}
                          className="flex items-center gap-3 border-l-2 border-ember bg-ember/10 px-3 py-2.5 font-display text-sm uppercase tracking-[0.16em] text-ember"
                        >
                          <ShieldHalf className="h-4 w-4" /> {t("nav.admin")}
                        </a>
                      ) : null}
                      <div className="mt-3 flex gap-2 border-t border-line/70 pt-3">
                        <PreferencesMenu />

                        {user ? (
                          <>
                            <Link to="/profile" className="flex-1">
                              <Button variant="secondary" className="w-full" size="sm">
                                个人资料
                              </Button>
                            </Link>
                            <Button variant="ghost" size="sm" onClick={handleLogout}>
                              退出
                            </Button>
                          </>
                        ) : (
                          <>
                            <Link to="/login" className="flex-1">
                              <Button variant="secondary" size="sm" className="w-full">
                                登录
                              </Button>
                            </Link>
                            <Link to="/register" className="flex-1">
                              <Button size="sm" className="w-full">
                                注册
                              </Button>
                            </Link>
                          </>
                        )}
                      </div>
                    </nav>
                </motion.div>
              ) : null}
            </AnimatePresence>
          </div>
          <div className="fx-tel-line h-px w-full opacity-80" />
        </header>

        <main
          className={cn(
            "relative mx-auto min-h-[calc(100vh-18rem)] w-full",
            inCup ? "max-w-none px-0" : "max-w-[1680px] px-4 sm:px-6 lg:px-10",
            inStore ? "pb-10" : inCup ? "" : "py-8 sm:py-10",
          )}
        >
          <Outlet />
        </main>

        {festival ? <NewYearDecor /> : null}
        <AnnouncementPopup />
        <InvitePopup />

        {skin === "ember" ? <EmberFooter /> : skin === "evo" ? <EvoFooter cupPage={inCup} /> : <ApexFooter />}
      </div>
    </div>
  );
}
