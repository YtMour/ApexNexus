import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AdminStatsStrip } from "@/admin/components/AdminStats";
import { useSearchParams } from "react-router-dom";
import { zodResolver } from "@hookform/resolvers/zod";
import { Controller, useForm } from "react-hook-form";
import {
  Download,
  ExternalLink,
  ListChecks,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  ShieldHalf,
  ShieldX,
  Trash2,
  TriangleAlert,
  UsersRound,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";

import { TeamLogo } from "@/components/hud";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, FieldError, Input, Label, Select, Textarea } from "@/components/ui/form";
import { ImageUpload } from "@/components/ui/image-upload";
import { api, qk } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { exportTeamLogos } from "@/lib/team-logos";
import { cn } from "@/lib/utils";
import { Pager } from "@/admin/components/Pager";
import type { BulkDeleteResult, TeamView, VerifyStatus } from "@/lib/types";

import {
  AdminTabs,
  EmptyBlock,
  ErrorBlock,
  Meta,
  PageHeader,
  Panel,
  SkeletonRows,
  TD,
  TH,
  THead,
  TR,
  TableWrap,
  Toolbar,
  ToolbarField,
} from "../components/AdminKit";
import {
  VERIFY_FILTERS,
  VerifyBadge,
  verifyLabel,
  verifyStatusOf,
} from "../components/verifyStatus";

/* -------------------------------------------------------------------------- */
/* 口径与文案                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * 队名 / 缩写 / 简介 / 审核备注的校验口径全部照抄后端：
 * team.go 的 teamNamePattern（^[A-Za-z]{3,24}$）、teamTagPattern（^[A-Z0-9]{2,5}$）、
 * teamDescMaxRunes=280；team_apply.go 的 teamVerifyNoteMax=300。
 *
 * 为什么不自己发明文案：后端 failed 时会原样把这些中文句子回给用户，
 * 前后端两套说法时，运营看到「请输入字母」却收到「战队名只能包含英文字母」，
 * 只会以为是自己填错了地方。改这里必须同步改后端常量。
 */
const TEAM_NAME_RE = /^[A-Za-z]{3,24}$/;
const TEAM_TAG_RE = /^[A-Z0-9]{2,5}$/;
const TEAM_NAME_MSG = "战队名只能包含英文字母，3-24 位";
const TEAM_TAG_MSG = "战队标签需为 2-5 位大写字母或数字";
const TEAM_DESC_MAX = 280;
const VERIFY_NOTE_MAX = 300;

/** 用户 ID 是 uuid；后端只认 users.id，所以这串输入要能被判定成「ID 还是用户名」。 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 队名点击后在新标签打开前台战队主页。 */
function teamHref(teamId: string) {
  return `/teams/${teamId}`;
}

function captainOf(team: TeamView) {
  return (
    team.members.find((member) => member.role === "captain") ??
    team.members.find((member) => member.userId === team.captainId) ??
    null
  );
}

/* -------------------------------------------------------------------------- */
/* 新建战队（代建）                                                             */
/* -------------------------------------------------------------------------- */

const createTeamSchema = z.object({
  // 后端只收 captainId（uuid），但运营手上通常只有用户名：这里允许写用户名，
  // 提交前在 onSubmit 里换成 ID（见下面的 candidates 匹配）。
  captain: z
    .string()
    .trim()
    .min(1, "请填队长账号（用户 ID 或用户名）")
    .max(64, "队长账号最多 64 个字符"),
  name: z.string().trim().regex(TEAM_NAME_RE, TEAM_NAME_MSG),
  // 缩写统一转大写：后端也转，前端先转能让运营一眼看到最终落库值。
  tag: z.string().trim().toUpperCase().regex(TEAM_TAG_RE, TEAM_TAG_MSG),
  logoUrl: z
    .string()
    .trim()
    .refine(
      (value) => value === "" || /^(https?:\/\/|\/)/i.test(value),
      "请输入 http(s) 开头的图片链接或站内路径",
    ),
  description: z.string().trim().max(TEAM_DESC_MAX, `战队简介最多 ${TEAM_DESC_MAX} 字`),
});

type CreateTeamValues = z.infer<typeof createTeamSchema>;

/** /admin/users 回包的最小字段集：建队只需要知道「这串输入对应哪个人」。 */
interface CaptainCandidate {
  id: string;
  username: string;
  nickname?: string;
  eaId?: string;
}

const EMPTY_CREATE_VALUES: CreateTeamValues = {
  captain: "",
  name: "",
  tag: "",
  logoUrl: "",
  description: "",
};

function CreateTeamDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();

  const {
    register,
    handleSubmit,
    reset,
    watch,
    control,
    formState: { errors },
  } = useForm<CreateTeamValues>({
    resolver: zodResolver(createTeamSchema),
    defaultValues: EMPTY_CREATE_VALUES,
    mode: "onSubmit",
  });

  useEffect(() => {
    if (open) reset(EMPTY_CREATE_VALUES);
  }, [open, reset]);

  const captainInput = (watch("captain") ?? "").trim();
  const inputIsId = UUID_RE.test(captainInput);

  // 用户名 → ID 的现查。只在「不像 uuid 且够长」时发请求，避免边打字边打接口。
  const lookup = useQuery({
    queryKey: ["admin", "captain-lookup", captainInput],
    queryFn: () =>
      api.get<{ items: CaptainCandidate[] }>(
        `/admin/users?q=${encodeURIComponent(captainInput)}&limit=20`,
      ),
    enabled: open && captainInput.length >= 2 && !inputIsId,
    staleTime: 30_000,
    retry: false,
  });

  // 只认完整用户名：后端 q 是模糊匹配，写 "neo" 会同时命中 neox / neon，
  // 直接取第一个等于替运营猜队长是谁 —— 猜错就是把战队挂到别人名下。
  const candidates = useMemo(() => {
    if (inputIsId || !captainInput) return [];
    const keyword = captainInput.toLowerCase();
    return (lookup.data?.items ?? []).filter(
      (item) => (item.username ?? "").toLowerCase() === keyword,
    );
  }, [inputIsId, captainInput, lookup.data]);

  const mutation = useMutation({
    mutationFn: (payload: {
      captainId: string;
      name: string;
      tag: string;
      logoUrl: string;
      description: string;
    }) => api.post<TeamView>("/admin/teams", payload),
    onSuccess: (team) => {
      toast.success(`战队「${team.name}」已建成（直接记为已通过）`);
      // 前缀失效：列表按关键词分键，这里一次刷掉所有分页；用户页的「战队」列同键前缀。
      void queryClient.invalidateQueries({ queryKey: ["admin", "teams"] });
      onOpenChange(false);
    },
    onError: (error) => {
      toast.error((error as Error).message || "建队失败");
    },
  });

  const onSubmit = handleSubmit(async (values) => {
    const raw = values.captain.trim();
    let captainId = raw;

    if (!UUID_RE.test(raw)) {
      // 提交前现拉一次：运营常常「敲完用户名直接回车」，用防抖缓存里的旧结果
      // 会在刚建号 / 刚改名时误判成「没找到」。refetch 不受 enabled 限制。
      const fresh = await lookup.refetch();
      if (fresh.isError) {
        toast.error(`队长账号核对失败：${(fresh.error as Error)?.message ?? "未知错误"}`);
        return;
      }
      const hit = (fresh.data?.items ?? []).filter(
        (item) => (item.username ?? "").toLowerCase() === raw.toLowerCase(),
      );
      if (hit.length !== 1) {
        toast.error(
          hit.length === 0
            ? `没找到用户名为「${raw}」的账号，请检查拼写或直接填用户 ID`
            : `「${raw}」匹配到多个账号，请填用户 ID 精确指定`,
        );
        return;
      }
      captainId = hit[0].id;
    }

    mutation.mutate({
      captainId,
      name: values.name.trim(),
      tag: values.tag.trim().toUpperCase(),
      logoUrl: values.logoUrl.trim(),
      description: values.description.trim(),
    });
  });

  const pending = mutation.isPending;

  /** 队长输入框下方那一行实时反馈：四种状态各说一句人话。 */
  let captainHint = "填 32 位用户 ID；也可以直接写完整用户名，提交时自动换成 ID。";
  let captainHintTone = "text-muted";
  if (captainInput && UUID_RE.test(captainInput)) {
    captainHint = "已按用户 ID 提交。";
    captainHintTone = "text-ion";
  } else if (captainInput.length >= 2 && lookup.isFetching) {
    captainHint = "正在核对账号…";
  } else if (captainInput.length >= 2 && candidates.length === 1) {
    const hit = candidates[0];
    captainHint = `匹配到 ${hit.nickname?.trim() || hit.username}（${hit.username}）${
      hit.eaId ? ` · EA ID ${hit.eaId}` : ""
    }，将用它当队长。`;
    captainHintTone = "text-success";
  } else if (captainInput.length >= 2 && lookup.isError) {
    captainHint = `账号核对失败：${(lookup.error as Error)?.message ?? "未知错误"}`;
    captainHintTone = "text-ember";
  } else if (captainInput.length >= 2 && candidates.length === 0) {
    captainHint = "没找到同名账号，请检查拼写或改用用户 ID。";
    captainHintTone = "text-ember";
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="新建战队"
      description="运营代建：直接落库为「已通过」，队长账号必须与库里完全一致。"
      className="max-w-xl"
      footer={
        <>
          <Button variant="ghost" type="button" onClick={() => onOpenChange(false)} disabled={pending}>
            取消
          </Button>
          <Button type="submit" form="admin-create-team-form" disabled={pending}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            {pending ? "创建中" : "创建战队"}
          </Button>
        </>
      }
    >
      <form id="admin-create-team-form" className="space-y-4" onSubmit={onSubmit} noValidate>
        <Field>
          <Label htmlFor="ct-captain">
            队长账号 <span className="text-ember">*</span>
          </Label>
          <Input
            id="ct-captain"
            maxLength={64}
            autoComplete="off"
            placeholder="用户 ID，或玩家用户名"
            className="font-mono text-[13px]"
            {...register("captain")}
          />
          <p className={cn("mt-1 font-mono text-[11px] leading-relaxed tracking-[0.1em]", captainHintTone)}>
            {captainHint}
          </p>
          <FieldError>{errors.captain?.message}</FieldError>
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <Label htmlFor="ct-name">
              队名 <span className="text-ember">*</span>
            </Label>
            <Input
              id="ct-name"
              maxLength={24}
              autoComplete="off"
              placeholder="例如 Neon Wraiths"
              {...register("name")}
            />
            <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.14em] text-muted/70">
              仅英文字母，3-24 位
            </p>
            <FieldError>{errors.name?.message}</FieldError>
          </Field>

          <Field>
            <Label htmlFor="ct-tag">
              缩写 <span className="text-ember">*</span>
            </Label>
            <Input
              id="ct-tag"
              maxLength={5}
              autoComplete="off"
              placeholder="NEO"
              className="font-mono uppercase tracking-[0.3em]"
              {...register("tag")}
            />
            <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.14em] text-muted/70">
              2-5 位大写字母或数字，自动转大写
            </p>
            <FieldError>{errors.tag?.message}</FieldError>
          </Field>
        </div>

        <Field>
          <Controller
            control={control}
            name="logoUrl"
            render={({ field }) => (
              <ImageUpload
                kind="team-logo"
                label="队徽（可留空）"
                value={field.value}
                onChange={field.onChange}
                disabled={pending}
                hint="建议 1:1 正方形；这里定的队徽会直接进战队档案、排行榜与赛事记分表"
              />
            )}
          />
          <FieldError>{errors.logoUrl?.message}</FieldError>
        </Field>

        <Field>
          <Label htmlFor="ct-desc">简介（可留空）</Label>
          <Textarea
            id="ct-desc"
            maxLength={TEAM_DESC_MAX}
            placeholder="惯用打法、招人要求、领队联系方式……"
            className="min-h-20 text-[13px]"
            {...register("description")}
          />
          <FieldError>{errors.description?.message}</FieldError>
        </Field>

        <p className="border border-line/70 bg-panel-2/40 px-4 py-2.5 text-[12px] leading-relaxed text-muted">
          建队会给队长发一条站内通知。该玩家如果已经在别的战队里，服务端会拒绝并说明队伍名。
        </p>
      </form>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* 编辑战队资料                                                   */
/* -------------------------------------------------------------------------- */

/**
 * 编辑态校验：只有「真的改了」的字段才按新口径校验。
 *
 * 为什么不能一律强校验：历史队名允许带空格（种子里的 "Neon Wraiths"）甚至中文，
 * 运营只想改简介时，队名原样提交会被 ^[A-Za-z]{3,24}$ 挡住 —— 那是把数据清洗
 * 变成了编辑的硬门槛。后端也是同一逻辑（同值不写库）。
 */
function editTeamSchema(team: TeamView | null) {
  const originalName = team?.name ?? "";
  const originalTag = (team?.tag ?? "").toUpperCase();
  return z.object({
    name: z
      .string()
      .trim()
      .refine((value) => value === originalName || TEAM_NAME_RE.test(value), TEAM_NAME_MSG),
    tag: z
      .string()
      .trim()
      .toUpperCase()
      .refine((value) => value === originalTag || TEAM_TAG_RE.test(value), TEAM_TAG_MSG),
    logoUrl: z
      .string()
      .trim()
      .refine(
        (value) => value === "" || /^(https?:\/\/|\/)/i.test(value),
        "请输入 http(s) 开头的图片链接或站内路径",
      ),
    description: z.string().trim().max(TEAM_DESC_MAX, `战队简介最多 ${TEAM_DESC_MAX} 字`),
  });
}

type EditTeamValues = z.infer<ReturnType<typeof editTeamSchema>>;

function buildTeamDefaults(team: TeamView | null): EditTeamValues {
  return {
    name: team?.name ?? "",
    tag: (team?.tag ?? "").toUpperCase(),
    logoUrl: team?.logoUrl ?? "",
    description: team?.description ?? "",
  };
}

function EditTeamDialog({
  team,
  open,
  onOpenChange,
}: {
  team: TeamView | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const schema = useMemo(() => editTeamSchema(team), [team]);

  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    control,
    formState: { errors },
  } = useForm<EditTeamValues>({
    resolver: zodResolver(schema),
    defaultValues: buildTeamDefaults(team),
    mode: "onSubmit",
  });

  useEffect(() => {
    if (open) reset(buildTeamDefaults(team));
    // 只依赖 id：后台列表刷新会换掉 team 对象引用，那不该冲掉正在填的内容。
  }, [open, team?.id, reset]);

  const mutation = useMutation({
    mutationFn: (vars: { id: string; payload: Record<string, unknown> }) =>
      api.patch<TeamView>(`/admin/teams/${vars.id}`, vars.payload),
    onSuccess: (saved) => {
      toast.success(`「${saved.name}」已保存`);
      void queryClient.invalidateQueries({ queryKey: ["admin", "teams"] });
      onOpenChange(false);
    },
    onError: (error) => {
      toast.error((error as Error).message || "保存失败");
    },
  });

  const onSubmit = handleSubmit((values) => {
    if (!team) return;
    // 只提交「真正变了」的字段：PATCH 语义下漏传等于不动，传同值会被后端丢掉，
    // 但把历史队名 / 缩写原样带上会先撞校验，白挨一个 400。
    const payload: Record<string, unknown> = {};
    const name = values.name.trim();
    const tag = values.tag.trim().toUpperCase();
    const logoUrl = values.logoUrl.trim();
    const description = values.description.trim();

    if (name !== team.name) payload.name = name;
    // 缩写按大写比较：库里可能是老的小写 tag，没动它就不该被「顺手」改掉。
    if (tag !== (team.tag ?? "").toUpperCase()) payload.tag = tag;
    if (logoUrl !== (team.logoUrl ?? "")) payload.logoUrl = logoUrl;
    if (description !== (team.description ?? "")) payload.description = description;
    if (Object.keys(payload).length === 0) {
      toast.info("没有需要保存的改动");
      onOpenChange(false);
      return;
    }
    mutation.mutate({ id: team.id, payload });
  });

  const pending = mutation.isPending;
  const logoValue = (watch("logoUrl") ?? "").trim();
  const legacyName = Boolean(team && !TEAM_NAME_RE.test(team.name));

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="编辑战队"
      description={team ? `${team.name} · ${team.tag || "无缩写"} · ${team.id.slice(0, 8)}` : undefined}
      className="max-w-xl"
      footer={
        <>
          <Button variant="ghost" type="button" onClick={() => onOpenChange(false)} disabled={pending}>
            取消
          </Button>
          <Button type="submit" form="admin-edit-team-form" disabled={pending || !team}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Pencil className="h-4 w-4" />}
            {pending ? "保存中" : "保存修改"}
          </Button>
        </>
      }
    >
      <form id="admin-edit-team-form" className="space-y-4" onSubmit={onSubmit} noValidate>
        {/* 复核块：队徽 + 行内信息——队徽是队长上传的图，复核时对着看。 */}
        {team ? (
          <div className="flex items-start gap-4 border border-line/70 bg-void/30 p-3">
            <TeamLogo src={team.logoUrl} name={team.name} size="lg" />
            <dl className="grid min-w-0 flex-1 gap-x-4 gap-y-1 text-[12px]">
              <div className="flex gap-2">
                <dt className="w-14 shrink-0 text-muted">缩写</dt>
                <dd className="min-w-0 truncate font-mono uppercase text-ink">{team.tag || "—"}</dd>
              </div>
              <div className="flex gap-2">
                <dt className="w-14 shrink-0 text-muted">成员</dt>
                <dd className="min-w-0 truncate text-ink">{team.members?.length ?? 0} 人</dd>
              </div>
              <div className="flex gap-2">
                <dt className="w-14 shrink-0 text-muted">简介</dt>
                <dd className="min-w-0 truncate text-ink">{team.description || "—"}</dd>
              </div>
            </dl>
          </div>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <Label htmlFor="et-name">队名</Label>
            <Input
              id="et-name"
              maxLength={24}
              autoComplete="off"
              {...register("name")}
            />
            <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.14em] text-muted/70">
              仅英文字母，3-24 位
            </p>
            <FieldError>{errors.name?.message}</FieldError>
          </Field>

          <Field>
            <Label htmlFor="et-tag">缩写</Label>
            <Input
              id="et-tag"
              maxLength={5}
              autoComplete="off"
              className="font-mono uppercase tracking-[0.3em]"
              {...register("tag")}
            />
            <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.14em] text-muted/70">
              2-5 位大写字母或数字
            </p>
            <FieldError>{errors.tag?.message}</FieldError>
          </Field>
        </div>

        {legacyName ? (
          <p className="flex items-start gap-2 border border-warning/40 bg-warning/10 px-3 py-2.5 text-[12px] leading-relaxed text-warning">
            <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              历史队名「{team?.name}」不符合现在的命名口径。不改动这一栏就照旧保存；
              一旦修改，就必须改成 3-24 位纯英文字母。
            </span>
          </p>
        ) : null}

        <Field>
          <Controller
            control={control}
            name="logoUrl"
            render={({ field }) => (
              <ImageUpload
                kind="team-logo"
                label="队徽"
                value={field.value}
                onChange={field.onChange}
                disabled={pending}
                hint="清空后保存即移除队徽；单张不超过 2MB"
              />
            )}
          />
          <FieldError>{errors.logoUrl?.message}</FieldError>
          {/* ImageUpload 只负责上传，没有「清空」入口；而后端 PATCH 收空串等于移除队徽。
              这里补一个显式移除按钮，否则运营只能贴别的图覆盖，画错的队徽永远删不掉。 */}
          {logoValue ? (
            <div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="mt-1 h-7 gap-1 px-2 text-[12px] tracking-[0.06em] text-ember hover:bg-ember/10"
                onClick={() => setValue("logoUrl", "", { shouldDirty: true })}
              >
                <Trash2 className="h-3.5 w-3.5" />
                移除队徽
              </Button>
            </div>
          ) : null}
        </Field>

        <Field>
          <Label htmlFor="et-desc">简介</Label>
          <Textarea
            id="et-desc"
            maxLength={TEAM_DESC_MAX}
            className="min-h-20 text-[13px]"
            {...register("description")}
          />
          <FieldError>{errors.description?.message}</FieldError>
        </Field>
      </form>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* 战队资料审核                                                       */
/* -------------------------------------------------------------------------- */

const REVIEW_OPTIONS = [
  { value: "approved", label: "通过" },
  { value: "rejected", label: "驳回" },
  { value: "none", label: "要求补充" },
  { value: "pending", label: "退回待审" },
] as const;

function TeamVerifyBadge({ team }: { team: TeamView }) {
  const status = verifyStatusOf(team);
  if (status === "none" && team.verifyNote?.trim()) {
    return (
      <div className="space-y-1">
        <Badge tone="warning">待补充</Badge>
        <div className="max-w-[12rem] truncate text-[11px] text-muted" title={team.verifyNote}>{team.verifyNote}</div>
      </div>
    );
  }
  return <VerifyBadge status={status} note={team.verifyNote} />;
}

// 单队和多队共用一次确认。打开后固定本次审核对象，后台刷新和翻页都不会改变提交名单。
function ReviewTeamDialog({
  teams,
  onClose,
  onResult,
}: {
  teams: TeamView[];
  onClose: () => void;
  onResult: (failed: string[]) => void;
}) {
  const queryClient = useQueryClient();
  const [decision, setDecision] = useState<VerifyStatus | null>(null);
  const [done, setDone] = useState(0);
  const single = teams.length === 1 ? teams[0] : null;
  const [notes, setNotes] = useState<Partial<Record<VerifyStatus, string>>>(() =>
    single ? { [verifyStatusOf(single)]: single.verifyNote ?? "" } : {},
  );
  const note = decision ? notes[decision] ?? "" : "";
  const required = decision === "none" || decision === "rejected";
  const action = REVIEW_OPTIONS.find((item) => item.value === decision)?.label;

  /**
   * 波 P147.6：批量认证走**一个端点** `POST /admin/teams/verify`。
   *
   * 原来是 for 循环逐条 `PATCH /admin/teams/:id`——一届杯赛 320 支就是 320 个
   * 请求，中间失败只能逐条列，没有事务也没有一条审计。现在后端一个事务落库、
   * 一条审计、回逐条结果（失败的不影响其它条），进度条按回包一次走完。
   */
  const mutation = useMutation({
    mutationFn: async (status: VerifyStatus) => {
      setDone(teams.length);
      const r = await api.post<{
        updated: number;
        failed: { id: string; message: string }[];
      }>("/admin/teams/verify", {
        ids: teams.map((team) => team.id),
        verifyStatus: status,
        verifyNote: note.trim(),
      });
      const byID = new Map(teams.map((team) => [team.id, team.name]));
      return (r.failed ?? []).map((item) => ({
        id: item.id,
        message: `${byID.get(item.id) ?? item.id} · ${item.message}`,
      }));
    },
    onSuccess: (failed) => {
      const saved = teams.length - failed.length;
      if (!saved) {
        setDone(0);
        toast.error("审核未保存", { description: failed[0].message });
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ["admin", "teams"] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "todos"] });
      if (failed.length) {
        toast.warning(`已保存 ${saved} 支，${failed.length} 支失败`, { description: failed[0].message });
      } else {
        toast.success(single ? `「${single.name}」审核已保存` : `已审核 ${saved} 支战队`);
      }
      onResult(failed.map(({ id }) => id));
    },
  });
  const pending = mutation.isPending;
  return (
    <Dialog
      open
      onOpenChange={(open) => { if (!open && !pending) onClose(); }}
      title={single ? "战队审核" : `批量审核 · ${teams.length} 支战队`}
      description={single ? "核对队徽、队名和简介后，选择审核结论。" : "所选战队将使用同一结论和备注，请核对名单。"}
      className="max-w-xl"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={pending}>取消</Button>
          <Button
            variant={decision === "rejected" ? "danger" : "primary"}
            disabled={pending || !decision || (required && !note.trim())}
            onClick={() => { if (decision) mutation.mutate(decision); }}
          >
            {pending && <Loader2 className="h-4 w-4 animate-spin" />}
            {pending ? `提交中 ${done}/${teams.length}` : action ? `确认${action}` : "确认审核"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <ul className="max-h-56 divide-y divide-line overflow-y-auto border border-line bg-void/30">
          {teams.map((team) => (
            <li key={team.id} className="flex items-center gap-3 p-3">
              <TeamLogo src={team.logoUrl} name={team.name} size={single ? "lg" : "sm"} />
              <div className="min-w-0 break-words text-[13px]">
                <div className="font-medium text-ink">{team.name} · {team.tag || "无缩写"}</div>
                <div className="mt-1 text-xs text-muted">{team.description || "暂无简介"}</div>
                {team.verifyNote && <div className="mt-1 text-xs text-muted">原备注 · {team.verifyNote}</div>}
              </div>
              <Badge className="ml-auto shrink-0" tone="muted">
                {verifyStatusOf(team) === "none" && team.verifyNote ? "待补充" : verifyLabel(team)}
              </Badge>
            </li>
          ))}
        </ul>
        <fieldset disabled={pending}>
          <legend className="mb-2 text-[13px] font-medium text-ink">审核结论</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {REVIEW_OPTIONS.map(({ value, label }) => (
              <label
                key={value}
                className={cn(
                  "flex min-h-10 cursor-pointer items-center justify-center gap-1.5 border px-2 text-[13px]",
                  decision === value ? "border-ember bg-ember/10 text-ink" : "border-line text-muted hover:text-ink",
                )}
              >
                <input
                  type="radio" name="team-review-decision" value={value} checked={decision === value}
                  className="h-3.5 w-3.5 accent-ember"
                  onChange={() => setDecision(value)}
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        <Field>
          <Label htmlFor="team-review-note">审核备注{required ? "（必填）" : "（可选）"}</Label>
          <Textarea
            id="team-review-note"
            value={note}
            disabled={pending || !decision}
            onChange={(event) => {
              if (decision) setNotes({ ...notes, [decision]: event.target.value });
            }}
            maxLength={VERIFY_NOTE_MAX}
            placeholder={!decision ? "请先选择审核结论" : decision === "none" ? "请说明需要补充的资料" : decision === "rejected" ? "请填写驳回原因" : "填写审核备注"}
            className="min-h-20 text-[13px]"
          />
          <div className="text-right text-xs tabular-nums text-muted">{note.length}/{VERIFY_NOTE_MAX}</div>
        </Field>
      </div>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* 删除战队                                                                    */
/* -------------------------------------------------------------------------- */

function DeleteTeamDialog({
  team,
  open,
  onOpenChange,
}: {
  team: TeamView | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: (id: string) => api.del<void>(`/admin/teams/${id}`),
    onSuccess: () => {
      toast.success(`「${team?.name ?? "战队"}」已删除，相关报名与成绩一并清除`);
      void queryClient.invalidateQueries({ queryKey: ["admin", "teams"] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "todos"] });
      onOpenChange(false);
    },
    onError: (error) => {
      toast.error((error as Error).message || "删除失败");
    },
  });

  const pending = mutation.isPending;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="删除战队"
      description="不可撤销，服务端会先清子表再删主表。"
      className="max-w-lg"
      footer={
        <>
          <Button variant="ghost" type="button" onClick={() => onOpenChange(false)} disabled={pending}>
            取消
          </Button>
          <Button
            variant="danger"
            type="button"
            disabled={pending || !team}
            onClick={() => {
              if (team) mutation.mutate(team.id);
            }}
          >
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
            {pending ? "删除中" : "确认删除"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="flex items-center gap-3 border border-line bg-void/40 px-3 py-2.5">
          <TeamLogo src={team?.logoUrl} name={team?.name ?? "?"} size="sm" />
          <div className="min-w-0">
            <div className="truncate font-display text-[14px] font-semibold text-ink">
              {team?.name ?? "——"}
            </div>
            <div className="truncate font-mono text-[11px] uppercase tracking-[0.14em] text-muted">
              {team?.tag || "无缩写"} · {team?.memberCount ?? 0} 人
            </div>
          </div>
        </div>

        <p className="text-[13px] leading-relaxed text-muted">确定删除这支战队？以下数据会被一并清除：</p>
        <ul className="space-y-1 border border-line/70 bg-panel-2/40 px-4 py-2.5 text-[12px] leading-relaxed text-muted">
          <li>· 全部战队成员（队长与队员都恢复自由身）</li>
          <li>· 转会邀请与转会记录</li>
          <li>· 赛事报名、跳点选择与单局成绩</li>
        </ul>
        <p className="flex items-start gap-2 border border-ember/40 bg-ember/10 px-3 py-2.5 text-[12px] leading-relaxed text-ember">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>删除后成绩不可恢复，赛季积分榜会少掉这支队伍的历史战绩。只想让队伍先别报名，请改审核状态。</span>
        </p>
      </div>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* 批量删除                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 底部批量条：固定贴底，长列表翻到哪儿都能直接删。
 * z-40 压在页面内容上、低于弹窗的 z-50，二次确认层不会被这条挡住。
 */
function BulkSelectionBar({
  count,
  onDelete,
  onReview,
  onExport,
  exporting,
  onCancel,
}: {
  count: number;
  onDelete: () => void;
  onReview?: () => void;
  onExport: () => void;
  exporting: boolean;
  onCancel: () => void;
}) {
  return (
    <div className="fixed inset-x-3 bottom-4 z-40 mx-auto flex max-w-2xl flex-wrap items-center gap-x-3 gap-y-2 border border-ember/40 bg-panel/95 px-3.5 py-2.5 shadow-[0_24px_60px_-24px_rgba(0,0,0,0.9)] backdrop-blur">
      <Meta className="flex items-center gap-1.5">
        <ListChecks className="h-3.5 w-3.5 text-ember" />
        已选 <span className="text-ink tabular-nums">{count}</span> 项
      </Meta>
      <div className="ml-auto flex flex-wrap items-center gap-1.5">
        <Button variant="outline" size="sm" onClick={onExport} disabled={exporting}>
          {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
          导出队徽
        </Button>
        {onReview ? (
          <Button size="sm" onClick={onReview}>
            <ListChecks className="h-3.5 w-3.5" />
            批量审核
          </Button>
        ) : (
          <Button variant="danger" size="sm" onClick={onDelete}>
            <Trash2 className="h-3.5 w-3.5" />
            批量删除
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={onCancel}>
          <X className="h-3.5 w-3.5" />
          取消
        </Button>
      </div>
    </div>
  );
}

function BulkDeleteTeamsDialog({
  teams,
  open,
  onOpenChange,
  onResult,
}: {
  teams: TeamView[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 把成功/失败结果交回页面：成功项从选中集合移除，失败项留下可重试。 */
  onResult: (result: BulkDeleteResult) => void;
}) {
  const queryClient = useQueryClient();
  const [outcome, setOutcome] = useState<BulkDeleteResult | null>(null);

  useEffect(() => {
    if (open) setOutcome(null);
  }, [open]);

  const mutation = useMutation({
    mutationFn: (ids: string[]) =>
      api.post<BulkDeleteResult>("/admin/bulk-delete", { resource: "teams", ids }),
    onSuccess: (result) => {
      setOutcome(result);
      onResult(result);
      // 删队会连带成员、报名与用户页的「战队」列，相关列表一起刷新。
      void queryClient.invalidateQueries({ queryKey: ["admin", "teams"] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "todos"] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "users"] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "registrations"] });
      if (result.failed === 0) {
        toast.success(`成功 ${result.deleted}，失败 0`);
        onOpenChange(false);
        return;
      }
      const failures = result.results.filter((item) => !item.ok);
      // toast 只列前 12 条完整 id；更多失败项在弹窗结果区里逐条列出，避免 toast 撑爆。
      const listed = failures
        .slice(0, 12)
        .map((item) => `${item.id} · ${item.error || "未知原因"}`)
        .join("；");
      const more = failures.length > 12 ? `；…等 ${failures.length} 项，完整列表见弹窗` : "";
      toast.error(`成功 ${result.deleted}，失败 ${result.failed}`, {
        description: `${listed}${more}`,
        duration: 15_000,
      });
    },
    onError: (error) => {
      toast.error((error as Error).message || "批量删除失败");
    },
  });

  const pending = mutation.isPending;
  const count = teams.length;
  const failures = outcome?.results.filter((item) => !item.ok) ?? [];

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // 请求进行中不许关窗，否则运营看不到逐条结果。
        if (!next && pending) return;
        onOpenChange(next);
      }}
      title={`批量删除战队（${count} 支）`}
      description="不可撤销；服务端逐条判定，失败项会原样保留。"
      className="max-w-lg"
      footer={
        <>
          <Button variant="ghost" type="button" onClick={() => onOpenChange(false)} disabled={pending}>
            {failures.length > 0 ? "关闭" : "取消"}
          </Button>
          <Button
            variant="danger"
            type="button"
            disabled={pending || count === 0}
            onClick={() => mutation.mutate(teams.map((team) => team.id))}
          >
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
            {pending ? "删除中" : `确认删除 ${count} 支`}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="border border-line bg-void/40 px-3 py-2.5">
          <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted">批量目标</div>
          <p className="mt-1 text-[13px] text-ink">
            将对 <span className="font-mono tabular-nums">{count}</span> 支战队执行删除
          </p>
          <ul className="mt-2 flex flex-wrap gap-1">
            {teams.slice(0, 8).map((team) => (
              <li
                key={team.id}
                className="border border-line bg-panel px-1.5 py-0.5 font-mono text-[11px] text-muted"
              >
                {team.name}
              </li>
            ))}
            {count > 8 ? (
              <li className="px-1.5 py-0.5 font-mono text-[11px] text-muted">…等 {count} 支</li>
            ) : null}
          </ul>
        </div>

        <p className="text-[13px] leading-relaxed text-muted">删除战队会连同这些数据一起清掉：</p>
        <ul className="space-y-1 border border-line/70 bg-panel-2/40 px-4 py-2.5 text-[12px] leading-relaxed text-muted">
          <li>· 全部战队成员（队长与队员都恢复自由身）</li>
          <li>· 转会邀请与转会记录</li>
          <li>· 赛事报名、跳点选择与单局成绩</li>
        </ul>
        <p className="flex items-start gap-2 border border-ember/40 bg-ember/10 px-3 py-2.5 text-[12px] leading-relaxed text-ember">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            删除后成绩不可恢复，赛季积分榜会少掉这支队伍的历史战绩。只想让队伍先别报名，请改审核状态而不是删队。
          </span>
        </p>

        {outcome && failures.length > 0 ? (
          <div className="space-y-1.5 border border-ember/40 bg-ember/10 px-3 py-2.5">
            <div className="font-display text-[13px] font-semibold text-ink">
              成功 {outcome.deleted}，失败 {outcome.failed}
            </div>
            <ul className="max-h-40 space-y-1 overflow-y-auto">
              {failures.map((item) => (
                <li
                  key={item.id}
                  className="break-words font-mono text-[11px] leading-relaxed text-ember"
                >
                  {item.id} · {item.error || "未知原因"}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* 列表页                                                                      */
/* -------------------------------------------------------------------------- */

export default function Teams({ canReview }: { canReview: boolean }) {
  const [params, setParams] = useSearchParams();
  const review = canReview && params.get("tab") === "review";
  const q = params.get("q") ?? "";
  return (
    <TeamDirectory
      key={JSON.stringify([review, q])}
      initialSearch={q}
      canReview={canReview}
      review={review}
      switchTab={(next) => {
        const updated = new URLSearchParams(params);
        if (next === "review") updated.set("tab", "review");
        else updated.delete("tab");
        updated.delete("q");
        setParams(updated);
      }}
    />
  );
}

function TeamDirectory({ initialSearch, canReview, review, switchTab }: {
  initialSearch: string;
  canReview: boolean;
  review: boolean;
  switchTab: (tab: "list" | "review") => void;
}) {
  // 档案链接带队名时，同时预填输入框和第一轮服务器查询。
  const [search, setSearch] = useState(initialSearch);
  const [keyword, setKeyword] = useState(initialSearch);
  const defaultFilter = review ? "pending" : "all";
  const [verifyFilter, setVerifyFilter] = useState<string>(defaultFilter);
  const [pageSize, setPageSize] = useState(25);
  const [page, setPage] = useState(1);
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<TeamView | null>(null);
  const [reviewTarget, setReviewTarget] = useState<TeamView[] | null>(null);
  const [deleting, setDeleting] = useState<TeamView | null>(null);
  // 停用 / 恢复的两段确认：第一击只记下「哪一行在确认中」，第二击才发请求。
  // 存 id 而不是整行：列表刷新会换掉行对象，id 才是稳定标识（同 selectedIds）。
  const [confirmId, setConfirmId] = useState<string | null>(null);
  // 多选集合只存 id：列表刷新会换掉行对象，id 才是稳定标识。
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [bulkOpen, setBulkOpen] = useState(false);
  const headerCheckboxRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (search.trim() === keyword) return;
    const timer = window.setTimeout(() => {
      setPage(1);
      setKeyword(search.trim());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search, keyword]);

  const pendingQuery = useQuery({
    queryKey: qk.admin("teams", "pending-count"),
    queryFn: () => api.get<{ total: number }>("/admin/teams?verify=pending&limit=1"),
    enabled: canReview,
  });
  const params = new URLSearchParams({
    limit: String(pageSize),
    offset: String((page - 1) * pageSize),
    verify: verifyFilter,
  });
  if (keyword) params.set("q", keyword);
  const teamsQuery = useQuery({
    queryKey: qk.admin("teams", params.toString()),
    queryFn: () => api.get<{ items: TeamView[]; total: number }>(`/admin/teams?${params}`),
  });
  const teams = useMemo(() => teamsQuery.data?.items ?? [], [teamsQuery.data]);
  const total = teamsQuery.data?.total ?? 0;
  useEffect(() => {
    if (teamsQuery.data && page > 1 && page > Math.ceil(total / pageSize)) {
      setPage(Math.max(1, Math.ceil(total / pageSize)));
    }
  }, [teamsQuery.data, total, page, pageSize]);

  const queryClient = useQueryClient();

  /**
   * 停用 / 恢复战队：POST /admin/teams/:id/suspend|resume。
   * 停用只冻结对外动作（发邀请 / 发转会邀请 / 接受入队 / 报名一律 409），后台不受限；
   * 两段确认模式照 Admins.tsx：第一击 setConfirmId，第二击才发请求。
   */
  const statusMutation = useMutation({
    mutationFn: async ({ id, suspend }: { id: string; suspend: boolean }) => {
      await api.post<unknown>(
        `/admin/teams/${encodeURIComponent(id)}/${suspend ? "suspend" : "resume"}`,
      );
      return { id, suspend };
    },
    onSuccess: ({ id, suspend }) => {
      const row = teams.find((item) => item.id === id);
      toast.success(suspend ? "战队已停用" : "战队已恢复", {
        description: suspend
          ? `「${row?.name ?? ""}」停用期间不能发邀请、收队员、报名，后台照常管理。`
          : `「${row?.name ?? ""}」已恢复，可以发邀请、收队员、报名。`,
      });
      setConfirmId(null);
      void queryClient.invalidateQueries({ queryKey: ["admin", "teams"] });
    },
    onError: (error) => {
      setConfirmId(null);
      toast.error((error as Error).message || "操作失败");
    },
  });

  const filtersActive = keyword !== "" || verifyFilter !== defaultFilter;

  const selectedTeams = useMemo(
    () => teams.filter((team) => selectedIds.has(team.id)),
    [teams, selectedIds],
  );
  const allSelected = teams.length > 0 && selectedTeams.length === teams.length;
  const someSelected = selectedTeams.length > 0 && !allSelected;

  useEffect(() => {
    setConfirmId(null);
  }, [keyword, verifyFilter, page, pageSize]);

  // 审核或删除只作用于当前页，翻页和筛选时清除看不见的选项。
  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const visible = new Set(teams.map((team) => team.id));
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (visible.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [teams]);

  // checkbox 的 indeterminate 只能走 DOM 属性，React 没有对应 prop。
  useEffect(() => {
    if (headerCheckboxRef.current) headerCheckboxRef.current.indeterminate = someSelected;
  }, [someSelected]);

  const toggleTeam = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllTeams = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelected) teams.forEach((team) => next.delete(team.id));
      else teams.forEach((team) => next.add(team.id));
      return next;
    });
  };

  const clearSelection = () => setSelectedIds(new Set());

  // 波 P110.5：队徽一键导出——选中项走批量条，全量走页头按钮；zip 内文件名 = TAG 大写。
  // 波 P110.5c：没设队徽的队跳过不进 zip，toast 报跳过清单。
  const [exporting, setExporting] = useState(false);
  const runExport = async (list: TeamView[]) => {
    if (list.length === 0) return;
    setExporting(true);
    try {
      const result = await exportTeamLogos(list);
      if (result.skipped.length > 0) {
        toast.success(`已导出 ${result.count} 枚队徽（${result.zip}）`, {
          description: result.skipped.length + " 支没设队徽已跳过：" + result.skipped.slice(0, 4).join("、") + (result.skipped.length > 4 ? " 等" : ""),
        });
      } else {
        toast.success(`已导出 ${result.count} 枚队徽（${result.zip}）`);
      }
    } catch (error) {
      toast.error("队徽导出失败", { description: (error as Error).message });
    } finally {
      setExporting(false);
    }
  };
  // 「导出全部」要跨页全量——后端 limit 上限 5000（P100 clamp），一次拉满。
  const runExportAll = async () => {
    setExporting(true);
    try {
      const fresh = await api.get<{ items: TeamView[] }>("/admin/teams?limit=5000");
      await runExport(fresh.items);
    } catch (error) {
      toast.error("全量队徽导出失败", { description: (error as Error).message });
      setExporting(false);
    }
  };

  const resetFilters = () => {
    setSearch("");
    setKeyword("");
    setVerifyFilter(defaultFilter);
    setPage(1);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="admin / teams"
        title="战队管理"
        description={review
          ? "按队名或缩写查找战队。勾选多支战队后，可统一填写审核结论和备注。"
          : "点击队名查看战队主页。停用战队后，该队不能发邀请、收队员或报名。"}
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => {
              void teamsQuery.refetch();
              if (canReview) void pendingQuery.refetch();
            }} disabled={teamsQuery.isFetching}>
              <RefreshCw className={cn("h-3.5 w-3.5", teamsQuery.isFetching && "animate-spin")} />
              刷新
            </Button>
            <Button variant="outline" size="sm" onClick={() => void runExportAll()} disabled={exporting || teams.length === 0}>
              {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              导出全部队徽
            </Button>
            {!review && (
              <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
                <Plus className="h-3.5 w-3.5" />
                新建战队
              </Button>
            )}
          </>
        }
      />

      {/* 波 P102：数据看板回归——战队/报名/佣兵市场开放等运营指标条 */}
      <AdminStatsStrip variant="teams" className="mt-4" />

      {canReview && (
        <AdminTabs
          value={review ? "review" : "list"}
          tabs={[
            { key: "list", label: "战队列表" },
            { key: "review", label: "战队审核", count: pendingQuery.data?.total },
          ]}
          onChange={(tab) => {
            if ((tab === "review") !== review) switchTab(tab);
          }}
        />
      )}

      <Panel>
        <Toolbar>
          <ToolbarField label="搜索" htmlFor="team-search" className="min-w-[12rem] flex-1 sm:max-w-sm">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
              <Input
                id="team-search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="搜索队名 / 缩写"
                aria-label="搜索战队"
                className="h-9 pl-8 text-[13px]"
              />
            </div>
          </ToolbarField>

          <ToolbarField label="审核状态" htmlFor="team-verify-filter" className="w-44">
            <Select
              id="team-verify-filter"
              value={verifyFilter}
              onChange={(event) => { setVerifyFilter(event.target.value); setPage(1); }}
              className="h-9 text-[13px]"
            >
              {VERIFY_FILTERS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.value === "none" ? "未提交 / 待补充" : item.label}
                </option>
              ))}
            </Select>
          </ToolbarField>

          {filtersActive ? (
            <Button type="button" variant="ghost" size="sm" onClick={resetFilters}>
              清除筛选
            </Button>
          ) : null}

          <Meta className="ml-auto">
            {teamsQuery.isLoading ? "加载中…" : teamsQuery.isError ? "加载失败" : `共 ${total} 支`}
          </Meta>
        </Toolbar>

        {teamsQuery.isError ? (
          <div className="p-2">
            <ErrorBlock
              title={review ? "战队审核加载失败" : "战队列表加载失败"}
              message={(teamsQuery.error as Error)?.message ?? "未知错误"}
              onRetry={() => void teamsQuery.refetch()}
            />
          </div>
        ) : teamsQuery.isLoading ? (
          <SkeletonRows rows={9} />
        ) : teams.length === 0 ? (
          <div className="p-3">
            <EmptyBlock
              icon={UsersRound}
              title={filtersActive ? "没有匹配的战队" : review ? "暂无待审核战队" : "还没有战队"}
              hint={
                filtersActive
                  ? "换个关键词，或把审核状态筛选清掉。"
                  : review ? "新建战队或队长重新提交资料后，会在这里显示。" : "可为线下报名的队伍代建战队。"
              }
              action={
                filtersActive ? (
                  <Button size="sm" variant="outline" onClick={resetFilters}>
                    清除筛选
                  </Button>
                ) : review ? null : (
                  <Button size="sm" variant="primary" onClick={() => setCreateOpen(true)}>
                    <Plus className="h-3.5 w-3.5" />
                    新建战队
                  </Button>
                )
              }
            />
          </div>
        ) : (
          <TableWrap minWidth={review ? "min-w-[850px]" : "min-w-[980px]"}>
            <THead>
              <TH className="w-10">
                <input
                  ref={headerCheckboxRef}
                  type="checkbox"
                  checked={allSelected}
                  disabled={teamsQuery.isFetching || teams.length === 0}
                  onChange={toggleAllTeams}
                  aria-label="全选本页战队"
                  className="h-3.5 w-3.5 cursor-pointer accent-ember disabled:cursor-not-allowed disabled:opacity-40"
                />
              </TH>
              <TH className="w-[28%]">战队</TH>
              <TH className="w-20">Tag</TH>
              <TH className="w-16">人数</TH>
              <TH className="w-[16%]">队长</TH>
              <TH className="w-[13rem]">审核状态</TH>
              <TH className="w-36 max-[1365px]:hidden">创建时间</TH>
              <TH className={cn("text-right", review ? "w-28" : "w-[11rem]")}>操作</TH>
            </THead>
            <tbody>
              {teams.map((team) => {
                const captain = captainOf(team);
                // 停用只在 suspended 时画徽章（active 不占列）：绝大多数队都是
                // 正常的，每行挂一个「正常」徽章只会把真正要看的信号淹掉。
                const suspended = team.status === "suspended";
                return (
                  <TR key={team.id}>
                    <TD>
                      <input
                        type="checkbox"
                        checked={selectedIds.has(team.id)}
                        onChange={() => toggleTeam(team.id)}
                        aria-label={`选择 ${team.name}`}
                        className="h-3.5 w-3.5 cursor-pointer accent-ember"
                      />
                    </TD>
                    <TD>
                      <div className="flex items-center gap-2.5">
                        <TeamLogo src={team.logoUrl} name={team.name} size="sm" />
                        <div className="min-w-0">
                          <a
                            href={teamHref(team.id)}
                            target="_blank"
                            rel="noreferrer"
                            className="group inline-flex items-center gap-1 font-medium text-ink transition-colors hover:text-ember"
                            title={`在新标签打开 /teams/${team.id}`}
                          >
                            <span className="truncate">{team.name}</span>
                            <ExternalLink className="h-3 w-3 shrink-0 text-muted transition-colors group-hover:text-ember" />
                          </a>
                          {/* 停用徽章：只在 suspended 时出现，active 不占列 ——
                              绝大多数队是正常的，每行挂个「正常」只会淹掉信号。 */}
                          {suspended ? (
                            <Badge
                              tone="ember"
                              title={
                                team.suspendedAt
                                  ? `停用于 ${formatDateTime(team.suspendedAt)}`
                                  : undefined
                              }
                            >
                              <ShieldX className="h-3 w-3" />
                              停用
                            </Badge>
                          ) : null}
                          {team.description ? (
                            <div className="max-w-[16rem] truncate text-[12px] text-muted">
                              {team.description}
                            </div>
                          ) : null}
                        </div>
                      </div>
                    </TD>
                    <TD>
                      <span className="border border-line bg-void/50 px-1.5 py-0.5 font-mono text-[11px] uppercase tracking-[0.16em] text-muted">
                        {team.tag || "——"}
                      </span>
                    </TD>
                    <TD className="whitespace-nowrap font-mono text-[12px] tabular-nums text-ink">
                      {team.memberCount}
                      <span className="ml-1 text-[11px] text-muted">人</span>
                      {/* 波 P19.1：生效中的雇佣兵单独标出来——人数列原来只有一个总数，
                          看名单时还得点开才知道里面有没有买来的火力。 */}
                      {team.mercenaryCount ? (
                        <span
                          className="ml-1.5 text-[11px] text-ember"
                          title="含生效中的雇佣兵（最多 2 人计入报名）"
                        >
                          · 含 {team.mercenaryCount} 佣兵
                        </span>
                      ) : null}
                    </TD>
                    <TD>
                      {captain ? (
                        <div className="flex items-center gap-1.5">
                          <ShieldHalf className="h-3 w-3 shrink-0 text-flare" />
                          <span className="truncate text-ink">{captain.username}</span>
                          {captain.eaId ? (
                            <span className="truncate font-mono text-[11px] text-muted">
                              {captain.eaId}
                            </span>
                          ) : null}
                        </div>
                      ) : (
                        <span className="text-muted">未指派</span>
                      )}
                    </TD>
                    <TD>
                      <TeamVerifyBadge team={team} />
                    </TD>
                    <TD className="whitespace-nowrap font-mono text-[12px] tabular-nums text-muted max-[1365px]:hidden">
                      {formatDateTime(team.createdAt)}
                    </TD>
                    <TD>
                      {review ? (
                        <div className="flex justify-end">
                          <Button size="sm" variant="outline" aria-label={`审核 ${team.name}`} onClick={() => setReviewTarget([team])}>
                            审核
                          </Button>
                        </div>
                      ) : (
                        <div className="flex items-center justify-end gap-0.5">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                            title="编辑资料"
                            aria-label={`编辑 ${team.name}`}
                            onClick={() => setEditing(team)}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          {/* 停用 / 恢复：两段确认，第二击才发请求（照 Admins.tsx 的账号停用）。
                              停用冻结对外动作（发邀请 / 发转会邀请 / 接受入队 / 报名全 409），后台不受限。 */}
                          <Button
                            variant="ghost"
                            size="sm"
                            className={cn(
                              "h-8 gap-1 px-2 text-[12px]",
                              suspended ? "text-ion hover:bg-ion/10" : "text-ember hover:bg-ember/10",
                            )}
                            title={
                              suspended
                                ? `恢复 ${team.name}：恢复后可以发邀请、收队员、报名`
                                : `停用 ${team.name}：停用后不能发邀请、收队员、报名，后台照常管理`
                            }
                            disabled={statusMutation.isPending}
                            onClick={() => {
                              if (confirmId !== team.id) {
                                setConfirmId(team.id);
                                return;
                              }
                              statusMutation.mutate({ id: team.id, suspend: !suspended });
                            }}
                          >
                            {statusMutation.isPending && statusMutation.variables?.id === team.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : suspended ? (
                              <ShieldCheck className="h-3.5 w-3.5" />
                            ) : (
                              <ShieldX className="h-3.5 w-3.5" />
                            )}
                            {confirmId === team.id
                              ? suspended
                                ? "确认恢复"
                                : "确认停用"
                              : suspended
                                ? "恢复"
                                : "停用"}
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-ember hover:bg-ember/10"
                            title={`删除 ${team.name}`}
                            aria-label={`删除 ${team.name}`}
                            onClick={() => setDeleting(team)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      )}
                    </TD>
                  </TR>
                );
              })}
            </tbody>
          </TableWrap>
        )}

        <Pager
          total={total}
          page={page}
          pageSize={pageSize}
          onPage={setPage}
          onPageSize={setPageSize}
        />
      </Panel>

      {selectedTeams.length > 0 ? (
        <BulkSelectionBar
          count={selectedTeams.length}
          onDelete={() => setBulkOpen(true)}
          onReview={review ? () => setReviewTarget(selectedTeams) : undefined}
          onExport={() => void runExport(selectedTeams)}
          exporting={exporting}
          onCancel={clearSelection}
        />
      ) : null}

      <BulkDeleteTeamsDialog
        teams={selectedTeams}
        open={bulkOpen}
        onOpenChange={setBulkOpen}
        onResult={(result) => {
          // 只把失败的留在选中集合里：成功的战队已经删掉，再勾着只会报「不存在」。
          setSelectedIds(new Set(result.results.filter((item) => !item.ok).map((item) => item.id)));
        }}
      />

      <CreateTeamDialog open={createOpen} onOpenChange={setCreateOpen} />

      <EditTeamDialog
        open={editing !== null}
        team={editing}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
      />

      {review && reviewTarget && (
        <ReviewTeamDialog
          teams={reviewTarget}
          onClose={() => setReviewTarget(null)}
          onResult={(failed) => {
            setSelectedIds((previous) => {
              const next = new Set(previous);
              for (const team of reviewTarget) if (!failed.includes(team.id)) next.delete(team.id);
              return next;
            });
            setReviewTarget(null);
          }}
        />
      )}

      <DeleteTeamDialog
        open={deleting !== null}
        team={deleting}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
      />
    </div>
  );
}
