import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookOpen,
  Check,
  Copy,
  DatabaseBackup,
  ExternalLink,
  Gauge,
  HeartPulse,
  Home,
  Info,
  KeyRound,
  Loader2,
  Lock,
  RefreshCw,
  Save,
  ShieldHalf,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, FieldError, Input, Label, Textarea } from "@/components/ui/form";
import { Separator, Spinner } from "@/components/ui/misc";
import { ApiError, api, qk } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/store/auth";

import {
  ErrorBlock,
  Meta,
  PageHeader,
  Panel,
  PanelHead,
  SkeletonRows,
  TD,
  TH,
  THead,
  TR,
  TableWrap,
} from "../components/AdminKit";

/** 与 frontend/package.json 的 version 保持一致（Vite 下不额外注入变量）。 */
const APP_VERSION = "1.0.0";

const API_DOC_URL = "https://github.com/Evo-Apex/evo-cup/blob/main/docs/API.md";

interface PermissionRow {
  capability: string;
  hint: string;
  player: boolean;
  admin: boolean;
}

const PERMISSIONS: PermissionRow[] = [
  { capability: "浏览前台内容", hint: "赛事 / 资讯 / 积分 / 战队", player: true, admin: true },
  { capability: "创建战队与报名", hint: "组队、报名", player: true, admin: true },
  { capability: "录入比分与推进赛程", hint: "admin/tournaments、matches 接口", player: false, admin: true },
  { capability: "发布与管理资讯", hint: "admin/news 增删改", player: false, admin: true },
  { capability: "用户与角色管理", hint: "admin/users 角色互转", player: false, admin: true },
  { capability: "查看运营总览与审计流水", hint: "admin/stats、admin/audit", player: false, admin: true },
];

/** 后台只认这一套 token：皮肤固定 evo、模式固定 dark，不做任何切换。 */
const TOKENS = [
  { name: "bg-void", value: "var(--bg)" },
  { name: "bg-panel", value: "var(--panel)" },
  { name: "bg-panel-2", value: "var(--panel2)" },
  { name: "border-line", value: "var(--line)" },
  { name: "text-ink", value: "var(--fg)" },
  { name: "text-muted", value: "var(--muted)" },
  { name: "text-ember", value: "var(--accent)" },
];

function InfoRow({ label, value, mono = true }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-line/50 py-1.5 last:border-0">
      <span className="shrink-0 font-mono text-[11px] uppercase tracking-[0.18em] text-muted">
        {label}
      </span>
      <span
        className={
          mono
            ? "min-w-0 break-all text-right font-mono text-[12px] text-ink"
            : "min-w-0 break-all text-right text-[12px] text-ink"
        }
      >
        {value}
      </span>
    </div>
  );
}

function LinkRow({
  icon,
  title,
  hint,
  href,
  internal,
}: {
  icon: ReactNode;
  title: string;
  hint: string;
  href: string;
  internal?: boolean;
}) {
  const body = (
    <>
      <span className="grid h-6 w-6 shrink-0 place-items-center border border-line bg-void/40 text-ember">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12px] font-medium text-ink">{title}</span>
        <span className="block truncate font-mono text-[11px] text-muted">{hint}</span>
      </span>
      <ExternalLink className="h-3 w-3 shrink-0 text-muted" />
    </>
  );

  const className =
    "flex items-center gap-2 border border-line bg-void/40 px-2 py-1.5 transition-colors hover:border-ember/40 hover:bg-panel-2/60";

  return internal ? (
    <a href={href} className={className}>
      {body}
    </a>
  ) : (
    <a href={href} target="_blank" rel="noreferrer" className={className}>
      {body}
    </a>
  );
}

interface SiteSettings {
  /** 每日自动备份开关：旧后端不下发这个键时按「关闭」展示。 */
  backupDaily?: boolean;
  /** 备份保留天数（1-30）：旧后端不下发这个键时按默认 7 天展示。 */
  backupKeep?: number;
}

const SETTINGS_KEY = qk.admin("settings");

/* 自动备份：保留天数范围与默认值（后端还没下发 backupKeep 时按 7 天展示）。 */
const BACKUP_KEEP_MIN = 1;
const BACKUP_KEEP_MAX = 30;
const BACKUP_KEEP_DEFAULT = 7;

function readBackupDaily(value: unknown): boolean {
  return value === true;
}

function readBackupKeep(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isInteger(parsed) && parsed >= BACKUP_KEEP_MIN && parsed <= BACKUP_KEEP_MAX
    ? parsed
    : BACKUP_KEEP_DEFAULT;
}

/** 1-30 的整数；空串 / 小数 / 越界都不提交，避免后端一圈 400 才知道填错。 */
function parseBackupKeep(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d{1,2}$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value >= BACKUP_KEEP_MIN && value <= BACKUP_KEEP_MAX ? value : null;
}

/* -------------------------------------------------------------------------- */
/* 能力闸门                                                                   */
/*   · settings.manage —— 改自动备份开关与保留天数                             */
/*   前端只做禁用与只读提示，真正的拒绝仍在服务端。                              */
/* -------------------------------------------------------------------------- */

const SETTINGS_PERMISSION = "settings.manage";

interface MyPermissionsPayload {
  permissions?: unknown;
}

interface PermissionGate {
  /** 权限结论还没拿到：按钮先禁用一帧，避免有权限的人先看到灰按钮。 */
  loading: boolean;
  /** 两个权限来源都读不到：按只读处理，并提示可以刷新重试。 */
  failed: boolean;
  /** 某个能力键是否可用；拿不到结论时一律 false。 */
  has: (key: string) => boolean;
}

/**
 * 当前账号的能力键：GET /api/me/permissions。
 *
 * 为什么以「我的权限」为准：它回的是这个账号实际拥有的键（数据库里的
 * 角色覆盖也算进去了）。
 *
 * EVO 剥除：原来读不到时还退到 GET /admin/permissions 的矩阵回退，
 * 矩阵管理面下线后回退源没了——读不到就是一律 false，闸门语义不变。
 */
function usePermissionGate(): PermissionGate {
  const meQuery = useQuery({
    queryKey: qk.admin("me-permissions"),
    queryFn: async () => {
      const payload = await api.get<MyPermissionsPayload>("/me/permissions");
      return Array.isArray(payload?.permissions)
        ? payload.permissions.filter((key): key is string => typeof key === "string")
        : [];
    },
    retry: false,
    staleTime: 60_000,
  });

  const me = meQuery.data ?? null;

  const has = (key: string): boolean => {
    if (me !== null) return me.includes(key);
    return false;
  };

  return {
    loading: meQuery.isLoading,
    failed: meQuery.isError,
    has,
  };
}

/** 站点设置缓存键：设置卡读写的唯一入口。 */
function useSiteSettings() {
  return useQuery({
    queryKey: SETTINGS_KEY,
    queryFn: () => api.get<SiteSettings>("/admin/settings"),
    // 403 / 404 重试也没用，只会让「读不到设置」的提示晚出现。
    retry: false,
    staleTime: 60_000,
  });
}

/** 开关小方钮：两处开关共用，避免一处像按钮、一处像装饰。 */
function SwitchKnob({ on }: { on: boolean }) {
  return (
    <span
      className={cn(
        "flex h-4 w-8 shrink-0 items-center border px-0.5 transition-colors",
        on ? "justify-end border-ember/60 bg-ember/20" : "justify-start border-line bg-void",
      )}
    >
      <span className={cn("h-2.5 w-2.5", on ? "bg-ember" : "bg-muted/70")} />
    </span>
  );
}

/**
 * 只读提示条：必须写明「缺哪个权限、去哪授予」。
 * 只说「没有权限」等于让运营来问我们，而不是自己去要权限。
 */
function ReadOnlyNotice({
  label,
  permission,
  hint,
}: {
  label: string;
  permission: string;
  hint?: string;
}) {
  return (
    <div className="flex items-start gap-2.5 border-b border-ember/30 bg-ember/[0.06] px-4 py-2.5">
      <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ember" />
      <p className="min-w-0 text-[13px] leading-relaxed text-muted">
        <span className="text-ink">需要「{label}」权限，请联系超管授予。</span>
        {`当前账号缺 ${permission}，这一卡只能查看；${
          hint ?? "超管可在「权限」页给角色勾上这一项。"
        }`}
      </p>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 自动备份卡                                                                  */
/*   GET/PATCH /api/admin/settings { backupDaily, backupKeep }                 */
/*   备份写入 uploads/backup，含用户密码哈希 —— 恢复后用户直接用原密码登录。      */
/* -------------------------------------------------------------------------- */

function BackupCard({ gate }: { gate: PermissionGate }) {
  const queryClient = useQueryClient();
  const settingsQuery = useSiteSettings();

  const saved = settingsQuery.data;
  const savedDaily = readBackupDaily(saved?.backupDaily);
  const savedKeep = readBackupKeep(saved?.backupKeep);

  const [daily, setDaily] = useState(false);
  const [keepText, setKeepText] = useState(String(BACKUP_KEEP_DEFAULT));
  // 后台刷新时不要把手上的改动冲掉。
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!saved || dirty) return;
    setDaily(readBackupDaily(saved.backupDaily));
    setKeepText(String(readBackupKeep(saved.backupKeep)));
  }, [saved, dirty]);

  const keep = parseBackupKeep(keepText);

  // 自动备份的闸门：settings.manage（读与写同一格权限）。
  const checking = gate.loading;
  const canEdit = gate.has(SETTINGS_PERMISSION);
  const denied = !checking && !canEdit;

  const saveMutation = useMutation({
    mutationFn: (body: { backupDaily: boolean; backupKeep: number }) =>
      api.patch<Partial<SiteSettings>>("/admin/settings", body),
    onSuccess: (result) => {
      const nextDaily = typeof result?.backupDaily === "boolean" ? result.backupDaily : daily;
      const nextKeep = readBackupKeep(result?.backupKeep ?? keep);
      // 函数式合并：不抹掉缓存里的其它设置键。
      queryClient.setQueryData<SiteSettings>(SETTINGS_KEY, (old) => ({
        ...(old ?? {}),
        backupDaily: nextDaily,
        backupKeep: nextKeep,
      }));
      setDaily(nextDaily);
      setKeepText(String(nextKeep));
      setDirty(false);
      toast.success(
        nextDaily
          ? `已保存：每天自动备份，保留 ${nextKeep} 天`
          : `已保存：自动备份已关闭（保留 ${nextKeep} 天）`,
      );
    },
    onError: (error) => {
      toast.error(
        error instanceof ApiError && error.status === 403
          ? "需要「站点设置」权限，请联系超管授予"
          : (error as Error).message || "保存失败",
      );
    },
  });

  const pending = saveMutation.isPending;
  const canSave = keep !== null && !pending && canEdit && !checking;

  const resetDraft = () => {
    setDaily(savedDaily);
    setKeepText(String(savedKeep));
    setDirty(false);
  };

  return (
    <Panel className="lg:col-span-12">
      <PanelHead
        title="自动备份"
        hint="daily snapshot / retention"
        icon={DatabaseBackup}
        actions={
          <>
            {denied ? (
              <Badge tone="muted">
                <Lock className="h-3 w-3" />
                只读
              </Badge>
            ) : null}
            <Meta>写入 uploads/backup</Meta>
            <button
              type="button"
              onClick={() => void settingsQuery.refetch()}
              className="text-muted transition-colors hover:text-ember"
              aria-label="重新读取自动备份设置"
            >
              <RefreshCw
                className={cn("h-3 w-3", settingsQuery.isFetching && "animate-spin")}
              />
            </button>
          </>
        }
      />

      {settingsQuery.isLoading ? (
        <SkeletonRows rows={3} />
      ) : settingsQuery.isError ? (
        <div className="p-2">
          <ErrorBlock
            title="自动备份设置加载失败"
            message={(settingsQuery.error as Error)?.message ?? "未知错误"}
            onRetry={() => void settingsQuery.refetch()}
          />
        </div>
      ) : (
        <>
          {denied ? (
            <ReadOnlyNotice
              label="站点设置"
              permission={SETTINGS_PERMISSION}
              hint={
                gate.failed
                  ? "权限清单读取失败，暂按只读处理；可点右上角刷新或稍后再试。"
                  : "超管可在「权限」页给对应角色勾上「站点设置」，勾上后刷新本页即可编辑。"
              }
            />
          ) : null}

          <div className="grid gap-3 px-4 py-3 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <button
                type="button"
                role="switch"
                aria-checked={daily}
                disabled={denied || checking}
                onClick={() => {
                  setDaily((prev) => !prev);
                  setDirty(true);
                }}
                className={cn(
                  "w-full border px-3 py-2.5 text-left transition-colors",
                  daily
                    ? "border-ember/50 bg-ember/10"
                    : "border-line bg-void/40 hover:border-ember/30",
                  (denied || checking) && "cursor-not-allowed opacity-60 hover:border-line",
                )}
                title={denied ? "需要「站点设置」权限" : undefined}
              >
                <span className="flex items-center gap-2.5">
                  <SwitchKnob on={daily} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-display text-[13px] font-semibold tracking-[0.06em] text-ink">
                      每日自动备份
                    </span>
                    <span className="mt-0.5 block text-[12px] leading-relaxed text-muted">
                      每天自动导出一份整库快照，写入 uploads/backup；文件里含用户密码哈希。
                    </span>
                  </span>
                  <Badge tone={daily ? "ember" : "muted"}>
                    {daily ? "开启" : "关闭"}
                  </Badge>
                </span>
              </button>

              <p className="mt-2 text-[12px] leading-relaxed text-muted">
                备份写入 <span className="font-mono text-ink">uploads/backup</span>，
                包含用户密码哈希：恢复后用户可直接用原密码登录，不再重置，请按敏感文件保管。
                排障时先看「数据备份」页的手动导出是否正常，再看这里的每日快照。
              </p>
            </div>

            <div className="lg:col-span-5">
              <Field>
                <Label htmlFor="backup-keep">保留天数</Label>
                <Input
                  id="backup-keep"
                  type="number"
                  inputMode="numeric"
                  min={BACKUP_KEEP_MIN}
                  max={BACKUP_KEEP_MAX}
                  step={1}
                  value={keepText}
                  readOnly={denied || checking}
                  onChange={(event) => {
                    setKeepText(event.target.value);
                    setDirty(true);
                  }}
                  className="h-9 text-[13px] tabular-nums"
                  aria-describedby="backup-keep-hint"
                />
                {keep === null ? (
                  <FieldError>
                    {`保留天数要填 ${BACKUP_KEEP_MIN}-${BACKUP_KEEP_MAX} 的整数`}
                  </FieldError>
                ) : null}
                <p
                  id="backup-keep-hint"
                  className="mt-1.5 text-[12px] leading-relaxed text-muted"
                >
                  只保留最近 {BACKUP_KEEP_MIN}-{BACKUP_KEEP_MAX} 天的快照，更早的自动清理；
                  关闭自动备份后这个数字仍会保存，方便下次打开时沿用。
                </p>
              </Field>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line px-4 py-2.5">
            <Meta>
              {dirty ? (
                <span className="text-ember">有未保存改动</span>
              ) : (
                <span>与服务端一致</span>
              )}
              {" · "}
              已保存 每日{savedDaily ? "开启" : "关闭"} · 保留{" "}
              <span className="text-ink tabular-nums">{savedKeep}</span> 天
            </Meta>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                variant="ghost"
                size="sm"
                onClick={resetDraft}
                disabled={!dirty || pending}
              >
                撤销改动
              </Button>
              <Button
                size="sm"
                onClick={() =>
                  saveMutation.mutate({
                    backupDaily: daily,
                    backupKeep: keep ?? BACKUP_KEEP_DEFAULT,
                  })
                }
                disabled={!canSave}
                title={denied ? "需要「站点设置」权限" : undefined}
              >
                {pending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Save className="h-4 w-4" />
                )}
                {pending ? "保存中" : "保存"}
              </Button>
            </div>
          </div>
        </>
      )}
    </Panel>
  );
}

export default function Settings() {
  const user = useAuthStore((s) => s.user);
  // 能力闸门在页面级取一次：各卡只发一轮权限请求。
  const gate = usePermissionGate();

  const healthQuery = useQuery({
    queryKey: qk.admin("health"),
    queryFn: async () => {
      const startedAt = performance.now();
      await api.get<{ status: string; time: string }>("/health");
      return { latency: Math.max(1, Math.round(performance.now() - startedAt)) };
    },
    retry: false,
    staleTime: 30_000,
  });

  const apiBase = typeof window === "undefined" ? "/api" : `${window.location.origin}/api`;

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="admin / settings"
        title="系统设置"
        description="每日自动备份可改并即时保存；运行环境只读，后台固定深色。"
        actions={
          <>
            <Badge tone="ember">{user?.role === "admin" ? "ADMIN" : (user?.role ?? "GUEST")}</Badge>
            <Meta>v{APP_VERSION}</Meta>
          </>
        }
      />

      <div className="grid gap-2.5 lg:grid-cols-12">
        {/* 能改的东西放最上面：这一页其余卡片基本是只读环境信息 */}
        <BackupCard gate={gate} />

        <Panel className="lg:col-span-5">
          <PanelHead title="运行环境" hint="build / api" icon={Info} />
          <div className="px-4 py-2.5">
            <InfoRow label="前端版本" value={`v${APP_VERSION}`} />
            <InfoRow label="API 地址" value={apiBase} />
            <InfoRow label="外观" value="ApexNexus 站点品牌 · 深色（赛事品牌按赛事设置）" />
            <InfoRow label="运行环境" value={import.meta.env.MODE} />
            <InfoRow label="后台入口" value="/admin" />
            <InfoRow
              label="登录账号"
              value={user ? `${user.username} · ${user.role}` : "未登录"}
            />
          </div>

          <div className="border-t border-line px-4 py-2.5">
            <Meta>设计 token</Meta>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {TOKENS.map((token) => (
                <span
                  key={token.name}
                  className="inline-flex items-center gap-1.5 border border-line bg-void/40 px-1.5 py-1 font-mono text-[11px] uppercase tracking-[0.12em] text-muted"
                >
                  <span
                    className="inline-block h-2.5 w-2.5 border border-line"
                    style={{ background: token.value }}
                  />
                  {token.name}
                </span>
              ))}
            </div>
            <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
              所有后台页面只消费 bg-void / panel / panel-2、text-ink / muted / ember 与 border-line，
              没有写死色值，也不提供皮肤或明暗切换入口。
            </p>
          </div>
        </Panel>

        <Panel className="lg:col-span-7">
          <PanelHead title="角色权限" hint="player vs admin" icon={ShieldHalf} />
          <TableWrap minWidth="min-w-[560px]">
            <THead>
              <TH>能力</TH>
              <TH>说明</TH>
              <TH className="w-14 text-center">玩家</TH>
              <TH className="w-14 text-center">管理员</TH>
            </THead>
            <tbody>
              {PERMISSIONS.map((row) => (
                <TR key={row.capability}>
                  <TD className="whitespace-nowrap font-medium text-ink">{row.capability}</TD>
                  <TD className="text-[12px] text-muted">{row.hint}</TD>
                  <TD className="text-center">
                    {row.player ? (
                      <Check className="mx-auto h-3.5 w-3.5 text-flare" />
                    ) : (
                      <X className="mx-auto h-3.5 w-3.5 text-muted/50" />
                    )}
                  </TD>
                  <TD className="text-center">
                    {row.admin ? (
                      <Check className="mx-auto h-3.5 w-3.5 text-ember" />
                    ) : (
                      <X className="mx-auto h-3.5 w-3.5 text-muted/50" />
                    )}
                  </TD>
                </TR>
              ))}
            </tbody>
          </TableWrap>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-2">
            <Meta>玩家只做前台动作；管理员额外拿到比分、资讯与用户管理权限。</Meta>
          </div>
        </Panel>

        <Panel className="lg:col-span-5">
          <PanelHead
            title="后端连通性"
            hint="GET /api/health"
            icon={HeartPulse}
            actions={
              <button
                type="button"
                onClick={() => void healthQuery.refetch()}
                className="text-muted transition-colors hover:text-ember"
                aria-label="重试健康检查"
              >
                <RefreshCw className={healthQuery.isFetching ? "h-3 w-3 animate-spin" : "h-3 w-3"} />
              </button>
            }
          />
          <div className="px-4 py-2.5">
            {healthQuery.isLoading ? (
              <span className="flex items-center gap-1.5 font-mono text-[12px] text-muted">
                <Spinner className="h-3 w-3" />
                检测中
              </span>
            ) : healthQuery.isError ? (
              <span className="flex items-center gap-2">
                <Badge tone="ember">失败</Badge>
                <span className="max-w-[14rem] truncate font-mono text-[12px] text-muted">
                  {(healthQuery.error as Error)?.message ?? "连接失败"}
                </span>
              </span>
            ) : (
              <span className="flex items-center gap-2">
                <Badge tone="success">
                  <span className="h-1.5 w-1.5 rounded-full bg-current" />
                  正常
                </Badge>
                <span className="font-mono text-[12px] tabular-nums text-muted">
                  {healthQuery.data?.latency ?? 0}ms
                </span>
              </span>
            )}
          </div>
        </Panel>

        <Panel className="lg:col-span-7">
          <PanelHead title="快捷出口" hint="site / api / docs" icon={Gauge} />
          <div className="grid gap-1.5 px-4 py-2.5 sm:grid-cols-2">
            <LinkRow icon={<Home className="h-3 w-3" />} title="前台首页" hint="/" href="/" />
            <LinkRow
              icon={<HeartPulse className="h-3 w-3" />}
              title="API 健康检查"
              hint="/api/health"
              href="/api/health"
            />
            <LinkRow
              icon={<BookOpen className="h-3 w-3" />}
              title="接口文档"
              hint="docs/API.md"
              href={API_DOC_URL}
            />
            <LinkRow
              icon={<Info className="h-3 w-3" />}
              title="项目管理规范"
              hint="docs/PROJECT_SPEC.md"
              href="https://github.com/Evo-Apex/evo-cup/blob/main/docs/PROJECT_SPEC.md"
            />
          </div>
          <div className="border-t border-line px-4 py-2">
            <Separator className="mb-1.5" />
            <Meta>前台入口 / · 后台入口 /admin · 所有管理接口需 Bearer Token</Meta>
          </div>
        </Panel>

        <DeployTokensPanel />
      </div>
    </div>
  );
}

/**
 * 部署令牌（波 P129.6）：更新接口的机器凭据，scope 只有 update。
 * 创建弹窗里明文只出现一次（库里只有 sha256）——复制走再关，丢了吊销重建。
 */
type DeployTokenRow = {
  id: string;
  name: string;
  scope: string;
  masked: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
};

function fmtTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("zh-CN", { hour12: false });
}

function DeployTokensPanel() {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [fresh, setFresh] = useState<string | null>(null);

  const tokensQuery = useQuery({
    queryKey: qk.admin("deploy-tokens"),
    queryFn: () => api.get<{ tokens: DeployTokenRow[] }>("/admin/deploy-tokens"),
  });

  const createMut = useMutation({
    mutationFn: () =>
      api.post<{ token: string }>("/admin/deploy-tokens", { name: name.trim() || "未命名" }),
    onSuccess: (data) => {
      setFresh(data.token);
      setName("");
      void queryClient.invalidateQueries({ queryKey: qk.admin("deploy-tokens") });
    },
  });

  const revokeMut = useMutation({
    mutationFn: (id: string) => api.del(`/admin/deploy-tokens/${id}`),
    onSuccess: () => {
      toast.success("已吊销");
      void queryClient.invalidateQueries({ queryKey: qk.admin("deploy-tokens") });
    },
  });

  const tokens = tokensQuery.data?.tokens ?? [];

  return (
    <Panel className="lg:col-span-12">
      <PanelHead
        title="部署令牌"
        hint="update scope · Bearer apnx_…"
        icon={KeyRound}
      />
      <div className="space-y-3 px-4 py-3">
        {fresh ? (
          <div className="rounded border border-ember/40 bg-ember/5 px-3 py-2.5">
            <div className="mb-1.5 flex items-center gap-2 text-[12px] text-ink">
              <Badge tone="ember">新令牌</Badge>
              明文只出现这一次——复制走再关，丢了就吊销重建。
            </div>
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 break-all font-mono text-[12px] text-ink">{fresh}</code>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  void navigator.clipboard.writeText(fresh);
                  toast.success("已复制");
                }}
              >
                <Copy className="h-3.5 w-3.5" />
                复制
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setFresh(null)}>
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        ) : null}

        <div className="flex flex-wrap items-end gap-2">
          <div className="w-56">
            <Label htmlFor="deploy-token-name">名称</Label>
            <Input
              id="deploy-token-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="如：沐的部署机"
            />
          </div>
          <Button
            size="sm"
            disabled={createMut.isPending}
            onClick={() => createMut.mutate()}
          >
            {createMut.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <KeyRound className="h-3.5 w-3.5" />}
            创建令牌
          </Button>
          {createMut.isError ? (
            <span className="text-[12px] text-warning">
              {(createMut.error as Error)?.message ?? "创建失败"}
            </span>
          ) : null}
        </div>

        {tokensQuery.isLoading ? (
          <SkeletonRows rows={2} />
        ) : tokens.length === 0 ? (
          <Meta>还没有令牌。创建一枚填进 .deploy-prod.env 的 APEX_DEPLOY_TOKEN，部署脚本就拿它打更新接口。</Meta>
        ) : (
          <TableWrap>
            <table className="w-full text-[12px]">
              <THead>
                
                  <TH>名称</TH>
                  <TH>令牌</TH>
                  <TH>scope</TH>
                  <TH>最近使用</TH>
                  <TH>状态</TH>
                  <TH className="text-right">操作</TH>
              </THead>
              <tbody>
                {tokens.map((t) => (
                  <TR key={t.id}>
                    <TD>{t.name}</TD>
                    <TD className="font-mono">{t.masked}</TD>
                    <TD>
                      <Badge>{t.scope}</Badge>
                    </TD>
                    <TD className="tabular-nums text-muted">{fmtTime(t.lastUsedAt)}</TD>
                    <TD>
                      {t.revokedAt ? (
                        <Badge tone="muted">已吊销 · {fmtTime(t.revokedAt)}</Badge>
                      ) : (
                        <Badge tone="success">
                          <span className="h-1.5 w-1.5 rounded-full bg-current" />
                          有效
                        </Badge>
                      )}
                    </TD>
                    <TD className="text-right">
                      {t.revokedAt ? null : (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={revokeMut.isPending}
                          onClick={() => revokeMut.mutate(t.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          吊销
                        </Button>
                      )}
                    </TD>
                  </TR>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </div>
    </Panel>
  );
}
