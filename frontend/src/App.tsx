import { lazyPage } from "@/lib/lazy-page";
import { lazy, Suspense, type ComponentType, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";

import { AppShell } from "@/components/layout/AppShell";
import { AnalyticsTracker } from "@/components/analytics/AnalyticsTracker";
import { AuthBootstrap } from "@/components/auth/AuthBootstrap";
import { CommandPalette } from "@/components/ux/CommandPalette";
import { PageSkeleton } from "@/components/ux/PageSkeleton";
import { RouteErrorBoundary } from "@/components/ux/RouteErrorBoundary";
import { WelcomeCurtain } from "@/components/ux/WelcomeCurtain";
import { useAuthStore } from "@/store/auth";
import { ThemeEntry } from "@/components/theme/ThemeEntry";
import { BrandContext, brandForSkin } from "@/lib/brand";
import { usePreferencesStore } from "@/store/preferences";
import { cupPath } from "@/features/worlds-edge/event";
import { cupPreview } from "@/features/worlds-edge/preview";

/**
 * 懒加载页统一入口（波 P12）。
 *
 * 发版后旧 tab 还拿着上一版的 chunk 哈希，点进没加载过的路由时动态 import 404，
 * 整页直接黑。这里把 import 失败接住：没刷过就自动刷一次（sessionStorage
 * 防循环），刷完拿到的就是新包；真刷不出来才把错抛给上层的错误边界。
 */

const AdminApp = lazyPage(() => import("@/admin/AdminApp"));
const AuthPage = lazyPage(() => import("@/pages/Auth"));
const Hall = lazyPage(() => import("@/pages/Hall"));
const Home = lazyPage(() => import("@/pages/Home"));
const News = lazyPage(() => import("@/pages/News"));
const NewsDetail = lazyPage(() => import("@/pages/NewsDetail"));
const MyTournaments = lazyPage(() => import("@/pages/MyTournaments"));
const Organizer = lazyPage(() => import("@/pages/Organizer"));
const Points = lazyPage(() => import("@/pages/Points"));
const Store = lazyPage(() => import("@/features/shop/Store"));
const NotFound = lazyPage(() => import("@/pages/NotFound"));
const Profile = lazyPage(() => import("@/pages/Profile"));
const TeamDetail = lazyPage(() => import("@/pages/TeamDetail"));
const Teams = lazyPage(() => import("@/pages/Teams"));
const Transfers = lazyPage(() => import("@/pages/Transfers"));
const TournamentDetail = lazyPage(() => import("@/pages/TournamentDetail"));
const Tournaments = lazyPage(() => import("@/pages/Tournaments"));
// 波 P118 转正无条件注册；波 P118.1 起过 CupGate 测试闸（设计设置开 + 角色白名单）。
const CupGate = lazyPage(() => import("@/features/worlds-edge/CupGate"));
const Tools = lazyPage(() => import("@/pages/Tools"));

/**
 * 波 P35：导航 hover 预取表——鼠标悬停导航项即预载目标页 chunk。
 *
 * React Router 的 lazy 页在点击后才发 chunk 请求；桌面端鼠标从悬停到
 * 点击有 200-500ms 的窗口，足够把 30-100KB 的 chunk 拉完，点击后就是
 * 零等待渲染。触屏没有 hover，点了再拉（与改前一致），无回归。
 * 键 = 路由路径；值 = 对应 lazy loader（复用同一份 import()，不重复打包）。
 */
export const NAV_PREFETCH: Record<string, () => Promise<unknown>> = {
  "/tournaments": () => import("@/pages/Tournaments"),
  "/points": () => import("@/pages/Points"),
  "/store": () => import("@/features/shop/Store"),
  "/teams": () => import("@/pages/Teams"),
  "/transfers": () => import("@/pages/Transfers"),
  "/hall": () => import("@/pages/Hall"),
  "/my-tournaments": () => import("@/pages/MyTournaments"),
  "/news": () => import("@/pages/News"),
};

/**
 * 波 P129：导航预取的安全入口。hover 预取发出去的 import() 没人接 rejection，
 * 发版窗口里旧页面悬停导航就甩一屏 unhandled rejection；预取失败本来也无需自愈
 * （点击进页时 lazyPage 会再接一次），吞掉即可。
 */
export function prefetchPage(path: string) {
  void NAV_PREFETCH[path]?.().catch(() => undefined);
}

function RequireAuth({ children, adminOnly = false }: { children: ReactNode; adminOnly?: boolean }) {
  const location = useLocation();
  const token = useAuthStore((state) => state.token);
  const user = useAuthStore((state) => state.user);

  if (!token) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }
  if (adminOnly && user?.role !== "admin" && user?.role !== "maintainer") {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
}

/** 原来单独的跳点板页面并进了赛事页，旧链接跳过去。 */
function LandingRedirect() {
  const { id } = useParams();
  return <Navigate to={`/tournaments/${id}#landing`} replace />;
}

export default function App() {
  const skin = usePreferencesStore((state) => state.skin);
  const brand = brandForSkin(skin);
  const location = useLocation();
  return (
    <BrandContext.Provider value={brand}>
      <>
      {/* 开场幕布：只在本次会话第一次访问、且未关闭动效时播放 */}
      {!cupPreview && <WelcomeCurtain />}
      <AuthBootstrap />

      <Suspense
        fallback={
          <PageSkeleton className="mx-auto w-full max-w-[1680px] px-4 py-8 sm:px-6 sm:py-10 lg:px-10" />
        }
      >
        <RouteErrorBoundary resetKey={location.pathname + location.search}>
        <Routes>
          <Route element={<AppShell />}>
            {/* 波 P118.3：杯赛页搬进站内布局——站点导航 / 页脚 / 主题壳都在，
                杯赛自己的蓝白提案身份收在内容区里（原独立单页浮在壳外）。 */}
            <Route path={cupPath} element={<CupGate />} />
            <Route index element={<Home />} />
            <Route path="tournaments" element={<Tournaments />} />
            <Route path="tournaments/:id/drop" element={<LandingRedirect />} />
            <Route path="tournaments/:id" element={<TournamentDetail />} />
            <Route path="calendar" element={<Navigate to="/tournaments" replace />} />
            <Route path="my-tournaments" element={<MyTournaments />} />
            <Route path="news" element={<News />} />
            <Route path="news/:slug" element={<NewsDetail />} />
            <Route path="points" element={<Points />} />
            <Route path="store/*" element={<Store />} />
            <Route path="teams" element={<Teams />} />
            <Route path="teams/:id" element={<TeamDetail />} />
            <Route path="transfers" element={<Transfers />} />
            <Route path="lft" element={<Navigate to="/hall?type=lfg" replace />} />
            <Route path="hall" element={<Hall />} />
            <Route path="tools" element={<Tools />} />
            <Route
              path="profile"
              element={
                <RequireAuth>
                  <Profile />
                </RequireAuth>
              }
            />
            <Route
              path="organizer"
              element={
                <RequireAuth>
                  <Organizer />
                </RequireAuth>
              }
            />

            <Route path="*" element={<NotFound />} />
          </Route>
          <Route
            path="/admin/*"
            element={
              <RequireAuth adminOnly>
                <AdminApp />
              </RequireAuth>
            }
          />
        <Route path="/login" element={<AuthPage mode="login" />} />
          <Route path="/register" element={<AuthPage mode="register" />} />
          <Route path="/evo/*" element={<ThemeEntry skin="evo" />} />
          <Route path="/ember/*" element={<ThemeEntry skin="ember" />} />
          <Route path="/apex/*" element={<ThemeEntry skin="apex" />} />
        </Routes>
        </RouteErrorBoundary>
      </Suspense>

      {/* ⌘K 命令面板：用到 useNavigate，必须挂在 Router 内部 */}
      {!cupPreview && <AnalyticsTracker />}
      <CommandPalette />
      </>
    </BrandContext.Provider>
  );
}
