import { useContext, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm, type SetValueConfig } from "react-hook-form";
import { CaptainQqGroupField, captainQqGroupField } from "../components/CaptainQqGroupField";
import {
  CalendarClock,
  ClipboardList,
  Copy,
  Crown,
  ExternalLink,
  Heart,
  ListChecks,
  Loader2,
  Pencil,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  ShieldAlert,
  Swords,
  Trash2,
  TriangleAlert,
  Trophy,
  Upload,
  UsersRound,
  X,
} from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { TeamManagementAccess } from "@/admin/components/team-management-access";
import { toast } from "sonner";
import { z } from "zod";

import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, FieldError, Input, Label, Select, Textarea } from "@/components/ui/form";
import { StartTimePicker, ceilToQuarter } from "@/components/StartTimePicker";
import { TeamLogo, TournamentStatusBadge } from "@/components/hud";
import { ScoreEntryPanel } from "@/features/admin/ScoreEntryPanel";
import { AdminStatsStrip } from "@/admin/components/AdminStats";
import { TeamManageDialog } from "@/admin/components/TeamManageDialog";
import { postReviewUrl, supportsPostReview } from "../components/tournamentSelection";
import {
  TOURNAMENT_KINDS,
  TOURNAMENT_MODES,
  tournamentKindLabel,
  tournamentKindTone,
  tournamentModeBadge,
  tournamentModeDefaultTeams,
  tournamentModeMeta,
} from "@/features/applications/meta";
import {
  DEFAULT_LANDING,
  LandingSettingField,
  landingChanges,
  landingError,
  landingSettingOf,
  type LandingSetting,
} from "@/features/landing/LandingSettingField";
import { EP_MODE_HINT, supportsEP } from "@/features/tournament/rewards";
import { api, qk } from "@/lib/api";
import { formatDateTime, statusLabel } from "@/lib/format";
import { mapOptionsForMode } from "@/lib/maps";
import type {
  BulkDeleteResult,
  RewardItem,
  RewardType,
  TournamentKind,
  TournamentMode,
  TournamentStatus,
  TournamentView,
} from "@/lib/types";
import { cn } from "@/lib/utils";

import {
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

/**
 * 地图多选 chips（波 P14 恢复）：大逃杀轮转池最多 3 张、竞技场固定图 1 张、
 * 娱乐并集 3 张。值存逗号分隔的 id 串（与 tournaments.map 同构）。
 * 波 P10 把这里收成单选下拉时，连内部波次标记一起漏进了标签。
 */
function MapMultiPicker({
  mode,
  value,
  onChange,
}: {
  mode: TournamentMode;
  value: string;
  onChange: (next: string) => void;
}) {
  const selected = value ? value.split(",").filter(Boolean) : [];
  const toggle = (id: string) => {
    if (selected.includes(id)) {
      onChange(selected.filter((item) => item !== id).join(","));
      return;
    }
    onChange([...selected, id].join(","));
  };
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {mapOptionsForMode(mode).map((option) => {
          const active = selected.includes(option.id);
          return (
            <button
              key={option.id}
              type="button"
              aria-pressed={active}
              onClick={() => toggle(option.id)}
              className={cn(
                "inline-flex h-9 items-center border px-3 text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ember/40",
                active ? "border-ember bg-ember/10 text-ink" : "border-line/70 text-muted hover:text-ink",
              )}
            >
              {option.name}
            </button>
          );
        })}
      </div>
      <p className="mt-1.5 font-mono text-[11px] uppercase tracking-[0.12em] text-muted">
        按模式白名单点选，可多选——呼应跳点板的选图
      </p>
    </div>
  );
}

/**
 * 逐局地图排期（波 P15）：总局数 N 个槽，每局一个白名单下拉。值存位置串
 * （第 i 段 = 第 i+1 局，空段 = 不指定），建局时 CreateMatch 按局号自动填进
 * 这局比赛；不指定的局回落到地图池第一张。总局数改小只截断显示，改大补空槽。
 */
import { EloSettingField } from "../components/EloSettingField";
import { EntryEloField, entryEloError, entryEloNumber, entryEloOf } from "../components/EntryEloField";
import { RewardsEditor, useRewardsForm } from "../components/RewardsEditor";

/**
 * 这里不带 scoringMode：ELO 已归选手数据，赛事只按 ALGS 名次分结算，
 * 「计分模式」不再是赛事的可选项（建赛 / 编辑 / 列表都不再出现）。
 */
type AdminTournament = TournamentView;

interface TournamentListPayload {
  items?: AdminTournament[];
}

/** 后端返回 { items }，同时兼容直接给数组。 */
async function fetchAdminTournaments(): Promise<AdminTournament[]> {
  const payload = await api.get<TournamentListPayload | AdminTournament[]>("/admin/tournaments");
  if (Array.isArray(payload)) return payload;
  return payload?.items ?? [];
}

/** 后端 PATCH 只接受这几种状态（draft 不在可写集合里）。 */
const PATCHABLE_STATUSES: { value: TournamentStatus; label: string }[] = [
  { value: "registering", label: "报名中" },
  { value: "checkin", label: "报名已截止" },
  { value: "ongoing", label: "进行中" },
  { value: "finished", label: "已结束" },
  { value: "cancelled", label: "已取消" },
];

/** 波 P32：已结束赛事的归档缓冲期（毫秒）。 */
const ARCHIVE_BUFFER_MS = 24 * 3600_000;

function isPatchableStatus(status: TournamentStatus): boolean {
  return PATCHABLE_STATUSES.some((item) => item.value === status);
}

function toLocalInput(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return [
    date.getFullYear(),
    "-",
    pad(date.getMonth() + 1),
    "-",
    pad(date.getDate()),
    "T",
    pad(date.getHours()),
    ":",
    pad(date.getMinutes()),
  ].join("");
}

/** 最短开赛提前量和后端 minStartLead 一致。 */
const MIN_START_LEAD_MS = (3 * 60 + 10) * 60 * 1000;
const MIN_START_LEAD_TEXT = "开赛时间至少需在 3 小时 10 分钟之后";

const startsAtField = z
  .string()
  .min(1, "请选择开赛时间")
  .refine((value) => !Number.isNaN(new Date(value).getTime()), "开赛时间格式无效")
  .refine(
    // 少算 1 分钟：填表到提交之间会过去一点时间，交给后端做最后判断。
    (value) => new Date(value).getTime() > Date.now() + MIN_START_LEAD_MS - 60 * 1000,
    MIN_START_LEAD_TEXT,
  );

/**
 * 每队人数固定 3 人（不是可配项）：本产品所有模式都是 3 人小队，
 * 后端 normalizeTournamentTeamSize 也拒绝其它值，前端只保留静态展示文案。
 */
const LOCKED_TEAM_SIZE = 3;

/** 积分制默认总局数：新建与「赛点制切回积分制」都用这个值。 */
const DEFAULT_TOTAL_MATCHES = 6;

/** 赛点制默认门槛：新建与「积分制切回赛点制」都用这个值，和后端默认一致。 */
const DEFAULT_MATCH_POINT_THRESHOLD = 50;

/**
 * 总局数只在积分制下存在：赛点制什么时候封盘由赛点门槛决定，
 * 总局数没有意义，所以赛点制下前端既不显示、也不提交这个字段。
 * 必填也在这里按赛点/积分判断 —— z.number().min(1) 在字段被隐藏后会一直报错。
 */
function requireTotalMatchesWhenPoints(
  values: { format: "points" | "match_point"; totalMatches?: number },
  ctx: z.RefinementCtx,
) {
  if (values.format !== "points") return;
  if (typeof values.totalMatches !== "number" || !Number.isFinite(values.totalMatches)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["totalMatches"],
      message: "请填写总局数",
    });
  }
}

/** 赛点门槛只在赛点制下存在（2026-12-16 维护者定的）：积分制不显示、不提交，也就不校验。 */
function requireThresholdWhenMatchPoint(
  values: { format: "points" | "match_point"; matchPointThreshold?: number },
  ctx: z.RefinementCtx,
) {
  if (values.format !== "match_point") return;
  if (typeof values.matchPointThreshold !== "number" || !Number.isFinite(values.matchPointThreshold)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["matchPointThreshold"],
      message: "请填写赛点门槛",
    });
  }
}

/** 参赛门槛：无限制，或平均 ELO 填 0-9999 的整数。 */
const entryEloField = z
  .object({ limited: z.boolean(), value: z.string() })
  .refine((entry) => !entryEloError(entry), "填 0-9999 的整数");

const createSchema = z
  .object({
    title: z.string().trim().min(4, "标题至少 4 个字符").max(60, "标题最多 60 个字符"),
    description: z.string().trim().max(400, "说明最多 400 字"),
    startsAt: startsAtField,
    kind: z.enum(["official", "community"]),
    mode: z.enum(["battle_royale", "casual", "arena"]),
    format: z.enum(["points", "match_point"]),
    entryElo: entryEloField,
    eloEnabled: z.boolean(),
    eloWeight: z.number(),
    landing: z.custom<LandingSetting>().superRefine((value, ctx) => {
      const message = landingError(value);
      if (message) ctx.addIssue({ code: z.ZodIssueCode.custom, message });
    }),
    /** 雇佣兵开关：只影响报名校验，建赛时一次定死。 */
    mercenaryEnabled: z.boolean(),
    reviewRequired: z.boolean(),
    metalExemptionEnabled: z.boolean(),
    greenExemptionEnabled: z.boolean(),
    /** 报名关闭方式（波 P16）：fill 报满即停 / deadline 截止时间。 */
    registrationMode: z.enum(["fill", "deadline"]),
    /** 显式报名截止时间（波 P16）：空串 = 开赛前 3 小时。 */
    registrationDeadline: z.string(),
    /** 只有赛点制才提交；积分制下字段隐藏，必填在 superRefine 里按赛制判断。 */
    matchPointThreshold: z
      .number({ invalid_type_error: "请填写赛点门槛" })
      .int("赛点门槛必须是整数")
      .min(10, "赛点门槛至少 10 分")
      .max(200, "赛点门槛最多 200 分")
      .optional(),
    /** 只有积分制才提交；赛点制下字段隐藏，必填在 superRefine 里按赛制判断。 */
    totalMatches: z
      .number({ invalid_type_error: "请填写总局数" })
      .int("总局数必须是整数")
      .min(1, "至少 1 局")
      .max(20, "最多 20 局")
      .optional(),
    roomCode: z.string().trim().max(40, "房间码最多 40 个字符"),
    // 波 P120：系列标识与阶段名——合作赛事管线把一串赛事挂同一系列。
    series: z.string().trim().max(48, "系列标识最多 48 个字符"),
    stage: z.string().trim().max(24, "阶段名最多 24 个字符"),
    captainQqGroup: captainQqGroupField,
    // 波 P138：社区专属赛事密码——空串 = 公开，非空 = 锁住详情要密码。
    accessPassword: z.string().trim().max(64, "赛事密码最多 64 字"),
    /** 地图（波 P10）：模式白名单里的 id，空串 = 不选。 */
    map: z.string().max(48, "地图 id 最多 48 个字符"),
    /** 队伍名额（波 P24）：自定义总队数，缺省跟模式默认。 */
    maxTeams: z
      .number({ invalid_type_error: "请填写队伍名额" })
      .int("队伍名额必须是整数")
      .min(1, "至少 1 队")
      .max(400, "最多 400 队"),
    /** 公开报名名额（波 P24）：0 = 不限；例总 20 队公开 15，留 5 格给自己人。 */
    publicTeamSlots: z
      .number({ invalid_type_error: "请填写公开名额" })
      .int("公开名额必须是整数")
      .min(0, "0 表示不限")
      .max(400, "最多 400 队"),
    /** 单人报名（波 P24）：没有队的玩家也能以个人身份报名。 */
    soloEnabled: z.boolean(),
    /** 单人名额（波 P24）：单人正选上限，满了落候补，缺省 60。 */
    soloCap: z
      .number({ invalid_type_error: "请填写单人名额" })
      .int("单人名额必须是整数")
      .min(1, "至少 1 人")
      .max(500, "最多 500 人"),
    /** 报名形态（波 P25）：只战队 / 只单人 / 混合（总人数池，队占 3 人）。 */
    entryMode: z.enum(["teams", "solo", "mixed"]),
    /** 混合形态总人数（波 P25）：6-600（至少 2 队）。 */
    totalSlots: z
      .number({ invalid_type_error: "请填写总人数" })
      .int("总人数必须是整数")
      .min(6, "至少 6 人（2 队）")
      .max(600, "最多 600 人"),
    /** 名额公开时机（波 P26）：开赛前 N 小时公开已确认数据，0 = 全程公开。 */
    revealLeadHours: z
      .number({ invalid_type_error: "请填写公开时机" })
      .int("公开时机必须是整数")
      .min(0, "0 = 全程公开")
      .max(168, "最多 168 小时（7 天）"),
  })
  .superRefine((values, ctx) => {
    requireTotalMatchesWhenPoints(values, ctx);
    requireThresholdWhenMatchPoint(values, ctx);
    // 波 P25：公开名额上限跟形态走——teams 按队数、solo 按单人名额、mixed 按总人数。
    const pubLimit =
      values.entryMode === "teams"
        ? values.maxTeams
        : values.entryMode === "solo"
          ? values.soloCap
          : values.totalSlots;
    if (values.publicTeamSlots > 0 && values.publicTeamSlots > pubLimit) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["publicTeamSlots"],
        message:
          values.entryMode === "teams"
            ? "公开名额不能大于队伍名额"
            : "公开名额不能大于总人数",
      });
    }
  });

type CreateValues = z.infer<typeof createSchema>;

const editSchema = z
  .object({
    title: z.string().trim().min(4, "标题至少 4 个字符").max(60, "标题最多 60 个字符"),
    description: z.string().trim().max(400, "说明最多 400 字"),
    format: z.enum(["points", "match_point"]),
    entryElo: entryEloField,
    eloEnabled: z.boolean(),
    eloWeight: z.number(),
    landing: z.custom<LandingSetting>().superRefine((value, ctx) => {
      const message = landingError(value);
      if (message) ctx.addIssue({ code: z.ZodIssueCode.custom, message });
    }),
    mercenaryEnabled: z.boolean(),
    reviewRequired: z.boolean(),
    metalExemptionEnabled: z.boolean(),
    greenExemptionEnabled: z.boolean(),
    registrationMode: z.enum(["fill", "deadline"]),
    registrationDeadline: z.string(),
    kind: z.enum(["official", "community"]),
    mode: z.enum(["battle_royale", "casual", "arena"]),
    startsAt: z
      .string()
      .min(1, "请选择开赛时间")
      .refine((value) => !Number.isNaN(new Date(value).getTime()), "开赛时间格式无效"),
    roomCode: z.string().trim().max(40, "房间码最多 40 个字符"),
    // 波 P120：系列标识与阶段名——合作赛事管线把一串赛事挂同一系列。
    series: z.string().trim().max(48, "系列标识最多 48 个字符"),
    stage: z.string().trim().max(24, "阶段名最多 24 个字符"),
    captainQqGroup: captainQqGroupField,
    // 波 P138：社区专属赛事密码——空串 = 公开，非空 = 锁住详情要密码。
    accessPassword: z.string().trim().max(64, "赛事密码最多 64 字"),
    /** 地图（波 P10）：模式白名单里的 id，空串 = 不选。 */
    map: z.string().max(48, "地图 id 最多 48 个字符"),
    /** 队伍名额（波 P24）：与创建对话框同口径，存量赛事也能改。 */
    maxTeams: z
      .number({ invalid_type_error: "请填写队伍名额" })
      .int("队伍名额必须是整数")
      .min(1, "至少 1 队")
      .max(400, "最多 400 队"),
    /** 公开报名名额（波 P24）：0 = 不限。 */
    publicTeamSlots: z
      .number({ invalid_type_error: "请填写公开名额" })
      .int("公开名额必须是整数")
      .min(0, "0 表示不限")
      .max(400, "最多 400 队"),
    /** 单人报名（波 P24）。 */
    soloEnabled: z.boolean(),
    /** 单人名额（波 P24）：缺省 60。 */
    soloCap: z
      .number({ invalid_type_error: "请填写单人名额" })
      .int("单人名额必须是整数")
      .min(1, "至少 1 人")
      .max(500, "最多 500 人"),
    /** 报名形态（波 P25）：只战队 / 只单人 / 混合。 */
    entryMode: z.enum(["teams", "solo", "mixed"]),
    /** 混合形态总人数（波 P25）：6-600。 */
    totalSlots: z
      .number({ invalid_type_error: "请填写总人数" })
      .int("总人数必须是整数")
      .min(6, "至少 6 人（2 队）")
      .max(600, "最多 600 人"),
    /** 名额公开时机（波 P26）：开赛前 N 小时公开已确认数据，0 = 全程公开。 */
    revealLeadHours: z
      .number({ invalid_type_error: "请填写公开时机" })
      .int("公开时机必须是整数")
      .min(0, "0 = 全程公开")
      .max(168, "最多 168 小时（7 天）"),

    totalMatches: z
      .number({ invalid_type_error: "请填写总局数" })
      .int("总局数必须是整数")
      .min(1, "至少 1 局")
      .max(20, "最多 20 局")
      .optional(),
    matchPointThreshold: z
      .number({ invalid_type_error: "请填写赛点门槛" })
      .int("赛点门槛必须是整数")
      .min(10, "赛点门槛至少 10 分")
      .max(200, "赛点门槛最多 200 分"),
    /** 空串 = 不改变状态（草稿不能写回 draft，接口也不接受）。 */
    status: z.enum(["", "registering", "checkin", "ongoing", "finished", "cancelled"]),
  })
  .superRefine((values, ctx) => {
    requireTotalMatchesWhenPoints(values, ctx);
    const pubLimit =
      values.entryMode === "teams"
        ? values.maxTeams
        : values.entryMode === "solo"
          ? values.soloCap
          : values.totalSlots;
    if (values.publicTeamSlots > 0 && values.publicTeamSlots > pubLimit) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["publicTeamSlots"],
        message:
          values.entryMode === "teams"
            ? "公开名额不能大于队伍名额"
            : "公开名额不能大于总人数",
      });
    }
  });

type EditValues = z.infer<typeof editSchema>;

/**
 * 复制赛事只让改两件事：新标题与开赛时间。
 * 为什么单独一套 schema：复制不需要编辑页那十几个字段，字段越少越不容易在
 * 「原赛事已开赛 / 已结束」这类状态下被无关校验挡住。
 */
const cloneSchema = z.object({
  title: z.string().trim().min(4, "标题至少 4 个字符").max(60, "标题最多 60 个字符"),
  startsAt: startsAtField,
});

type CloneValues = z.infer<typeof cloneSchema>;

const CLONE_SUFFIX = "（副本）";
/** 复制出来的赛事默认一周后开赛，别跟原赛事挤同一场。 */
const CLONE_START_OFFSET_MS = 7 * 24 * 60 * 60 * 1000;

function buildCloneDefaults(tournament: AdminTournament | null): CloneValues {
  const base = tournament?.title?.trim() ?? "";
  // 标题上限 60 字符：加后缀前先截断原名，否则预填就超长、一点提交就报校验错
  const title = base ? `${base.slice(0, 60 - CLONE_SUFFIX.length)}${CLONE_SUFFIX}` : "";
  return {
    title,
    startsAt: toLocalInput(ceilToQuarter(new Date(Date.now() + CLONE_START_OFFSET_MS))),
  };
}

/** 编辑前的原值快照：保存时只提交真正改动过的字段。 */
interface EditSnapshot {
  title: string;
  description: string;
  captainQqGroup: string;
  accessPassword: string;
  series: string;
  stage: string;
  format: string;
  kind: string;
  mode: string;
  mercenaryEnabled: boolean;
  reviewRequired: boolean;
  metalExemptionEnabled: boolean;
  greenExemptionEnabled: boolean;
  registrationMode: "fill" | "deadline";
  registrationDeadline: string;
  startsAtLocal: string;
  totalMatches: number;
  matchPointThreshold: number;
  status: string;
}

function snapshotOf(tournament: AdminTournament | null): EditSnapshot {
  return {
    title: tournament?.title ?? "",
    description: tournament?.description ?? "",
    captainQqGroup: tournament?.captainQqGroup?.trim() ?? "",
    accessPassword: tournament?.accessPassword ?? "",
    series: tournament?.series?.trim() ?? "",
    stage: tournament?.stage?.trim() ?? "",
    format: tournament?.format ?? "match_point",
    // 老赛事（改造前落库）没有 kind/mode 字段，按接口默认值兜底：
    // 社区 + 大逃杀，和创建接口的默认值一致。
    kind: tournament?.kind ?? "community",
    mode: tournament?.mode ?? "battle_royale",
    mercenaryEnabled: tournament?.mercenaryEnabled ?? false,
    reviewRequired: tournament?.reviewRequired ?? false,
    metalExemptionEnabled: tournament?.metalExemptionEnabled ?? false,
    greenExemptionEnabled: tournament?.greenExemptionEnabled ?? false,
    registrationMode: tournament?.registrationMode ?? "fill",
    registrationDeadline: tournament?.registrationDeadline
      ? toLocalInput(new Date(tournament.registrationDeadline))
      : "",
    startsAtLocal: tournament?.startsAt ? toLocalInput(new Date(tournament.startsAt)) : "",
    totalMatches: tournament?.totalMatches ?? DEFAULT_TOTAL_MATCHES,
    matchPointThreshold: tournament?.matchPointThreshold ?? 50,
    status: tournament?.status ?? "registering",
  };
}

/** 波 P145.2 导出给杯赛管理复用——新建杯赛就是建一条带 series 的赛事。 */
export function buildCreateDefaults(): CreateValues {
  return {
    title: "",
    description: "",
    startsAt: toLocalInput(ceilToQuarter(new Date(Date.now() + 24 * 60 * 60 * 1000))),
    // 后台是官方控制台，默认建官方赛；社区赛走办赛申请流程，也能在这里手动改。
    kind: "official",
    mode: "battle_royale",
    format: "match_point",
    entryElo: entryEloOf(),
    eloEnabled: true,
    eloWeight: 1,
    landing: DEFAULT_LANDING,
    mercenaryEnabled: false,
    reviewRequired: false,
    metalExemptionEnabled: false,
    greenExemptionEnabled: false,
    registrationMode: "fill",
    registrationDeadline: "",
    matchPointThreshold: DEFAULT_MATCH_POINT_THRESHOLD,
    totalMatches: DEFAULT_TOTAL_MATCHES,
    roomCode: "",
    series: "",
    stage: "",
    captainQqGroup: "",
    accessPassword: "",
    map: "",
    maxTeams: 20,
    publicTeamSlots: 0,
    soloEnabled: false,
    soloCap: 60,
    // 波 P25：形态默认只战队；混合总人数默认 60（20 队折算）。
    entryMode: "teams",
    totalSlots: 60,
    // 波 P26：名额公开时机默认开赛前 24 小时。
    revealLeadHours: 24,
  };
}

function buildEditDefaults(tournament: AdminTournament | null): EditValues {
  const snapshot = snapshotOf(tournament);
  const status = tournament?.status;
  return {
    title: snapshot.title,
    description: snapshot.description,
    format: snapshot.format === "points" ? "points" : "match_point",
    entryElo: entryEloOf(tournament?.minAverageElo),
    eloEnabled: tournament?.eloEnabled ?? false,
    eloWeight: tournament?.eloWeight ?? 1,
    landing: landingSettingOf(tournament),
    mercenaryEnabled: snapshot.mercenaryEnabled,
    reviewRequired: snapshot.reviewRequired,
    metalExemptionEnabled: snapshot.metalExemptionEnabled,
    greenExemptionEnabled: snapshot.greenExemptionEnabled,
    registrationMode: snapshot.registrationMode,
    registrationDeadline: snapshot.registrationDeadline,
    kind: snapshot.kind === "official" ? "official" : "community",
    mode: (["battle_royale", "casual", "arena"].includes(snapshot.mode)
      ? snapshot.mode
      : "battle_royale") as TournamentMode,
    startsAt: snapshot.startsAtLocal,
    roomCode: "",
    series: tournament?.series ?? "",
    stage: tournament?.stage ?? "",
    captainQqGroup: snapshot.captainQqGroup,
    accessPassword: tournament?.accessPassword ?? "",
    map: tournament?.map ?? "",

    maxTeams: tournament?.maxTeams ?? 20,
    publicTeamSlots: tournament?.publicTeamSlots ?? 0,
    soloEnabled: tournament?.soloEnabled ?? false,
    soloCap: tournament?.soloCap ?? 60,
    // 波 P25：形态回显（缺省按 soloEnabled 派生）；总人数缺省按 20 队折算。
    entryMode:
      tournament?.entryMode === "teams" ||
      tournament?.entryMode === "solo" ||
      tournament?.entryMode === "mixed"
        ? tournament.entryMode
        : tournament?.soloEnabled
          ? "mixed"
          : "teams",
    totalSlots:
      tournament?.totalSlots && tournament.totalSlots > 0
        ? tournament.totalSlots
        : (tournament?.maxTeams ?? 20) * 3 + (tournament?.soloCap ?? 60),
    // 波 P26：公开时机回显（后端缺省 24）。
    revealLeadHours: tournament?.revealLeadHours ?? 24,

    totalMatches: snapshot.totalMatches,
    matchPointThreshold: snapshot.matchPointThreshold,
    status: status && isPatchableStatus(status) ? (status as EditValues["status"]) : "",
  };
}

type ReviewFields = Pick<CreateValues, "reviewRequired" | "metalExemptionEnabled" | "greenExemptionEnabled">;

function RegistrationReviewFields({
  officialTeams,
  reviewRequired,
  metalExemptionEnabled,
  greenExemptionEnabled,
  unrestricted,
  setValue,
}: ReviewFields & {
  officialTeams: boolean;
  unrestricted: boolean;
  setValue: (name: keyof ReviewFields, value: boolean, options: SetValueConfig) => void;
}) {
  const available = officialTeams && reviewRequired;
  const greenAvailable = available && unrestricted && !metalExemptionEnabled;
  // 切回官方战队赛或重新开启审核后，需由赛管再次明确开启免审。
  useEffect(() => {
    if (!available && metalExemptionEnabled) {
      setValue("metalExemptionEnabled", false, { shouldDirty: true });
    }
    if (!greenAvailable && greenExemptionEnabled) {
      setValue("greenExemptionEnabled", false, { shouldDirty: true });
    }
  }, [available, greenAvailable, metalExemptionEnabled, greenExemptionEnabled, setValue]);

  return (
    <div className="border border-line/70 bg-panel-2/40">
      <label className="flex cursor-pointer items-start gap-2.5 px-4 py-2.5">
        <input
          type="checkbox"
          name="reviewRequired"
          className="mt-0.5 h-4 w-4 shrink-0 accent-[color:var(--accent)]"
          checked={reviewRequired}
          onChange={(event) => setValue("reviewRequired", event.target.checked, { shouldDirty: true })}
        />
        <span className="min-w-0">
          <span className="block text-[13px] font-medium text-ink">启用报名审核</span>
          <span className="mt-0.5 block text-[12px] leading-relaxed text-muted">
            {officialTeams
              ? "审核通过后，由赛管在「参赛名单」勾选正选，其他合格战队按报名时间进入候补。"
              : "新报名需要通过审核才能分配名额。"}
          </span>
        </span>
      </label>
      {officialTeams && (
        <label className={cn(
          "ml-4 flex items-start gap-2.5 border-t border-line/70 px-4 py-2.5",
          greenAvailable ? "cursor-pointer" : "cursor-not-allowed",
        )}>
          <input
            type="checkbox"
            name="greenExemptionEnabled"
            className="mt-0.5 h-4 w-4 shrink-0 accent-[color:var(--accent)]"
            checked={greenAvailable && greenExemptionEnabled}
            disabled={!greenAvailable}
            onChange={(event) => setValue("greenExemptionEnabled", event.target.checked, { shouldDirty: true })}
          />
          <span className="min-w-0">
            <span className={cn("block text-[13px] font-medium", greenAvailable ? "text-ink" : "text-muted")}>
              绿玩免审
            </span>
            <span className="mt-0.5 block text-[12px] leading-relaxed text-muted">
              {!available ? "请先启用报名审核。"
                : !unrestricted ? "本场设有参赛门槛，不能启用绿玩免审。"
                : metalExemptionEnabled ? "请先关闭金属杯免审。"
                : "勾选即确认本场为无段位限制的 EVO 常规系列赛。报名阵容（含替补和雇佣兵）全员持有绿玩勋章才会自动过审，正选由赛管确定。"}
            </span>
          </span>
        </label>
      )}
      {officialTeams && (
        <label className={cn(
          "ml-4 flex items-start gap-2.5 border-t border-line/70 px-4 py-2.5",
          available && !greenExemptionEnabled ? "cursor-pointer" : "cursor-not-allowed",
        )}>
          <input
            type="checkbox"
            name="metalExemptionEnabled"
            className="mt-0.5 h-4 w-4 shrink-0 accent-[color:var(--accent)]"
            checked={available && metalExemptionEnabled}
            disabled={!available || greenExemptionEnabled}
            onChange={(event) => setValue("metalExemptionEnabled", event.target.checked, { shouldDirty: true })}
          />
          <span className="min-w-0">
            <span className={cn("block text-[13px] font-medium", available && !greenExemptionEnabled ? "text-ink" : "text-muted")}>
              金属杯免审
            </span>
            <span className="mt-0.5 block text-[12px] leading-relaxed text-muted">
              {greenExemptionEnabled ? "请先关闭绿玩免审。" : available ? (
                <>
                  本场报名阵容全员有金属杯免审资格时自动通过审核，仍需赛管勾选正选。
                  <span className="block">只复核未获免审的选手。计入本场替补和雇佣兵，未报名本场的队员不计入。</span>
                </>
              ) : "请先启用报名审核。"}
            </span>
          </span>
        </label>
      )}
    </div>
  );
}

function NewTournamentDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const defaults = useMemo(buildCreateDefaults, []);

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    unregister,
    watch,
    formState: { errors, isSubmitted },
  } = useForm<CreateValues>({
    resolver: zodResolver(createSchema),
    defaultValues: defaults,
    mode: "onSubmit",
  });

  // 没动过「计入 ELO」时跟着来源和模式走：官方大逃杀默认计入（和后端的默认一致）
  const [eloTouched, setEloTouched] = useState(false);
  const eloDefault = watch("kind") === "official" && watch("mode") === "battle_royale";
  useEffect(() => {
    if (!eloTouched) setValue("eloEnabled", eloDefault);
  }, [eloDefault, eloTouched, setValue]);

  // 波 P24：队伍名额可自定义了，奖励名次表跟着表单里的名额走（不再跟模式默认）。
  const rewardsForm = useRewardsForm(watch("maxTeams"));

  useEffect(() => {
    if (!open) return;
    reset(defaults);
    setEloTouched(false);
    rewardsForm.reset();
    // rewardsForm 每次渲染都是新对象，放进依赖会把正在填的表单冲掉
  }, [open, defaults, reset]);

  /**
   * 赛制联动：总局数只在积分制下有意义，赛点门槛只在赛点制下有意义，两个只出现一个。
   * 换赛制就把用不到的那个从表单值里摘掉（unregister），否则隐藏的旧值/undefined
   * 会跟着 handleSubmit 一起提交，填错的旧值还会卡住提交又看不见报错；
   * 要用的那个立刻补默认值，免得空值过不了校验。
   */
  const changeFormat = (next: CreateValues["format"]) => {
    setValue("format", next, { shouldDirty: true });
    if (next === "points") {
      unregister("matchPointThreshold");
      setValue("totalMatches", DEFAULT_TOTAL_MATCHES, { shouldDirty: true, shouldValidate: false });
      return;
    }
    unregister("totalMatches");
    setValue("matchPointThreshold", DEFAULT_MATCH_POINT_THRESHOLD, {
      shouldDirty: true,
      shouldValidate: false,
    });
  };

  const mutation = useMutation({
    mutationFn: (payload: {
      title: string;
      description?: string;
      startsAt: string;
      kind: TournamentKind;
      mode: TournamentMode;
      format: CreateValues["format"];
      minAverageElo: number;
      eloEnabled: boolean;
      eloWeight: number;
      landingMode: string;
      landingMaps: string[];
      landingOrder: string;
      landingLead: number;
      landingSeconds: number;
      mercenaryEnabled: boolean;
      reviewRequired: boolean;
      metalExemptionEnabled: boolean;
      greenExemptionEnabled: boolean;
      registrationMode: "fill" | "deadline";
      registrationDeadline?: string;
      matchPointThreshold?: number;
      totalMatches?: number;
      roomCode?: string;
      series?: string;
      stage?: string;
      captainQqGroup?: string;
      map: string;
      // 波 P24/P25：参赛名额与报名形态（soloEnabled 由后端按形态派生，不再提交）。
      maxTeams: number;
      publicTeamSlots: number;
      soloCap?: number;
      entryMode: "teams" | "solo" | "mixed";
      totalSlots?: number;
      revealLeadHours: number;

      rewardType: RewardType;
      rewards: RewardItem[];
    }) => api.post<TournamentView>("/admin/tournaments", payload),
    onSuccess: (created) => {
      toast.success(`《${created.title}》已创建，准备好后在列表里点「开放报名」`);
      void queryClient.invalidateQueries({ queryKey: qk.admin("tournaments") });
      // 公共赛事列表的缓存键是 ["tournaments", 「status/kind 组合」]，
      // 用前缀 ["tournaments"] 失效才能一次刷掉所有筛选组合（含 ?kind=）。
      void queryClient.invalidateQueries({ queryKey: ["tournaments"] });
      onOpenChange(false);
    },
    onError: (error) => {
      toast.error((error as Error).message);
    },
  });

  const submitForm = handleSubmit((values) => {
    if (!rewardsForm.validate()) return;
    if (rewardsForm.type === "evo_points" && !supportsEP(values.mode)) {
      toast.error(EP_MODE_HINT);
      document.getElementById("nt-reward")?.focus();
      return;
    }
    const description = values.description.trim();
    const roomCode = values.roomCode.trim();
    mutation.mutate({
      ...rewardsForm.payload(),
      title: values.title.trim(),
      startsAt: new Date(values.startsAt).toISOString(),
      kind: values.kind,
      mode: values.mode,
      format: values.format,
      minAverageElo: entryEloNumber(values.entryElo),
      eloEnabled: values.eloEnabled,
      eloWeight: values.eloWeight,
      ...values.landing,
      mercenaryEnabled: values.mercenaryEnabled,
      reviewRequired: values.reviewRequired,
      metalExemptionEnabled: values.metalExemptionEnabled,
      greenExemptionEnabled: values.greenExemptionEnabled,
      registrationMode: values.registrationMode,
      ...(values.registrationDeadline
        ? { registrationDeadline: new Date(values.registrationDeadline).toISOString() }
        : {}),
      // 赛点制不提交总局数：留空后端会按默认 6 落库，传旧值反而会凭空改赛程长度。
      // 积分制不提交赛点门槛：计分用不到它。
      ...(values.format === "points"
        ? { totalMatches: values.totalMatches }
        : { matchPointThreshold: values.matchPointThreshold }),
      ...(description ? { description } : {}),
      ...(roomCode ? { roomCode } : {}),
      ...(values.series ? { series: values.series } : {}),
      ...(values.stage ? { stage: values.stage } : {}),
      ...(values.captainQqGroup ? { captainQqGroup: values.captainQqGroup } : {}),
      ...(values.accessPassword ? { accessPassword: values.accessPassword } : {}),
      map: values.map ?? "",
      // 波 P24/P25：参赛名额 —— 形态 / 对应配额字段 / 公开名额（0=不限）。
      maxTeams: values.maxTeams,
      publicTeamSlots: values.publicTeamSlots,
      entryMode: values.entryMode,
      ...(values.entryMode === "solo" ? { soloCap: values.soloCap } : {}),
      ...(values.entryMode === "mixed" ? { totalSlots: values.totalSlots } : {}),
      // 波 P26：名额公开时机（开赛前 N 小时公开已确认数据，0 = 全程公开）。
      revealLeadHours: values.revealLeadHours,
    });
  });
  // 别的字段填错时 handleSubmit 不会往下走，先查一遍奖励，报错才能一次都显示出来
  const onSubmit = (event: FormEvent) => {
    rewardsForm.validate();
    void submitForm(event);
  };

  const format = watch("format");
  const mode = watch("mode");
  const pending = mutation.isPending;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="新建赛事"
      description="创建后先是筹备中，玩家看不到；准备好后在列表里点「开放报名」。开赛时间至少在 3 小时 10 分钟之后。"
      className="max-w-2xl"
      footer={
        <>
          <Button variant="ghost" type="button" onClick={() => onOpenChange(false)} disabled={pending}>
            取消
          </Button>
          <Button type="submit" form="new-tournament-form" disabled={pending}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            {pending ? "创建中" : "创建赛事"}
          </Button>
        </>
      }
    >
      <form id="new-tournament-form" className="space-y-4" onSubmit={onSubmit} noValidate>
        <Field>
          <Label htmlFor="nt-title">
            赛事标题 <span className="text-ember">*</span>
          </Label>
          <Input id="nt-title" placeholder="例：EVO CUP 冬季邀请赛" maxLength={60} {...register("title")} />
          <FieldError>{errors.title?.message}</FieldError>
        </Field>

        <Field>
          <Label htmlFor="nt-desc">赛事说明</Label>
          <Textarea
            id="nt-desc"
            placeholder="赛制、规则、参赛要求简述"
            maxLength={400}
            rows={3}
            className="min-h-20"
            {...register("description")}
          />
          <FieldError>{errors.description?.message}</FieldError>
        </Field>

        {/* 来源 / 模式：决定名额上限与赛程长度，建赛时一次定死。
            每队人数不在这里 —— 本产品固定 3 人小队，后端也不接受其它值。 */}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <Label htmlFor="nt-kind">来源</Label>
            <Select id="nt-kind" {...register("kind")}>
              {TOURNAMENT_KINDS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </Select>
            <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.12em] text-muted">
              {TOURNAMENT_KINDS.find((item) => item.value === watch("kind"))?.hint}
            </p>
            <FieldError>{errors.kind?.message}</FieldError>
          </Field>

          <Field>
            <Label htmlFor="nt-mode">比赛模式</Label>
            <Select
              id="nt-mode"
              value={mode}
              onChange={(event) => {
                const next = event.target.value as TournamentMode;
                setValue("mode", next, { shouldDirty: true });
                // 换模式时旧地图可能不在新白名单里：留下在的。
                const kept = (watch("map") || "")
                  .split(",")
                  .filter((item) => item && mapOptionsForMode(next).some((option) => option.id === item));
                setValue("map", kept.join(","), { shouldDirty: true });
                // 波 P11：切到娱乐 / 竞技场 → 赛制锁常规积分制 + 局数 1。
                if (next !== "battle_royale") {
                  setValue("format", "points", { shouldDirty: true });
                  setValue("totalMatches", 1, { shouldDirty: true });
                }
                // 波 P24：换模式把队伍名额拉回新模式默认（可再手改）。
                setValue("maxTeams", tournamentModeDefaultTeams(next), { shouldDirty: true });
              }}
            >
              {TOURNAMENT_MODES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label} · {item.defaultTeams} 队
                </option>
              ))}
            </Select>
            <FieldError>{errors.mode?.message}</FieldError>
          </Field>

          <Field>
            <Label>地图</Label>
            <MapMultiPicker
              mode={mode}
              value={watch("map") ?? ""}
              onChange={(next) => setValue("map", next, { shouldDirty: true, shouldValidate: isSubmitted })}
            />
            <FieldError>{errors.map?.message}</FieldError>
          </Field>
        </div>



        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <Label htmlFor="nt-start">
              开赛时间 <span className="text-ember">*</span>
            </Label>
            <StartTimePicker
              id="nt-start"
              value={watch("startsAt")}
              onChange={(next) => setValue("startsAt", next, { shouldDirty: true, shouldValidate: isSubmitted })}
            />
            <FieldError>{errors.startsAt?.message}</FieldError>
          </Field>

          <EntryEloField
            id="nt-entry-elo"
            entry={watch("entryElo")}
            onChange={(next) => setValue("entryElo", next, { shouldDirty: true, shouldValidate: isSubmitted })}
            error={errors.entryElo?.message}
          />
        </div>

        {/* 波 P16：报名关闭方式——fill 报满即停（老行为）/ deadline 截止时间模式。
            波 P17 审查：挪到开赛时间正下方——截止默认锚在开赛前，两者联动放一起才不忽略。 */}
        <div className="space-y-2 border border-line/70 bg-panel-2/40 px-4 py-2.5">
          <div className="flex items-center gap-2">
            <span className="text-[13px] font-medium text-ink">报名关闭方式</span>
            <div className="ml-auto flex overflow-hidden border border-line/70">
              {([["fill", "报满即停"], ["deadline", "截止时间"]] as const).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={`px-2.5 py-1 text-[12px] ${
                    watch("registrationMode") === value
                      ? "bg-[color:var(--accent)] text-white"
                      : "text-muted hover:text-ink"
                  }`}
                  onClick={() => setValue("registrationMode", value, { shouldDirty: true })}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <p className="text-[12px] leading-relaxed text-muted">
            {watch("registrationMode") === "fill"
              ? "报满自动截止：确认队伍到上限就关报名。截止时间模式报满转候补，审核剔除释放席位后还能继续报、继续补。"
              : "截止时间模式：窗口内不封顶，报满转候补；审核剔除释放席位后，后面的人还能继续补位。"}
          </p>
          {watch("registrationMode") === "deadline" ? (
            <input
              type="datetime-local"
              aria-label="报名截止时间"
              className="w-full border border-line/70 bg-panel-2 px-3 py-2 text-[13px] text-ink"
              {...register("registrationDeadline")}
            />
          ) : null}
          {!watch("registrationDeadline") && (
            <p className="text-[12px] text-muted">未单独设置时，报名默认在开赛前 3 小时截止。</p>
          )}
        </div>

        {/* 波 P25：参赛名额 —— 三态报名形态 + 按形态出对应配额字段。 */}
        <div className="space-y-3 border border-line/70 bg-panel-2/40 px-4 py-2.5">
          <span className="text-[13px] font-medium text-ink">参赛名额</span>
          <div className="grid grid-cols-3 gap-1">
            {([
              ["teams", "只战队报名", "按队数配额"],
              ["solo", "只单人报名", "按人数配额"],
              ["mixed", "混合报名", "总人数 · 队占 3 人"],
            ] as const).map(([val, label, hint]) => (
              <button
                key={val}
                type="button"
                onClick={() => setValue("entryMode", val, { shouldDirty: true })}
                className={`border px-2 py-1.5 text-left transition-colors ${
                  watch("entryMode") === val
                    ? "border-ember/70 bg-ember/10"
                    : "border-line/70 hover:border-line"
                }`}
              >
                <span className="block text-[12px] font-medium text-ink">{label}</span>
                <span className="block text-[10px] text-muted">{hint}</span>
              </button>
            ))}
          </div>
          {watch("entryMode") === "teams" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field>
                <Label htmlFor="nt-max-teams">队伍名额</Label>
                <Input
                  id="nt-max-teams"
                  type="number"
                  min={1}
                  max={200}
                  className="font-mono tabular-nums"
                  {...register("maxTeams", { valueAsNumber: true })}
                />
                <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.12em] text-muted">
                  队伍总名额
                </p>
                <FieldError>{errors.maxTeams?.message}</FieldError>
              </Field>
              <Field>
                <Label htmlFor="nt-public-slots">公开报名名额</Label>
                <Input
                  id="nt-public-slots"
                  type="number"
                  min={0}
                  max={200}
                  className="font-mono tabular-nums"
                  {...register("publicTeamSlots", { valueAsNumber: true })}
                />
                <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.12em] text-muted">
                  0 = 不限 · 单位：队 · 留几格给自己人
                </p>
                <FieldError>{errors.publicTeamSlots?.message}</FieldError>
              </Field>
            </div>
          ) : watch("entryMode") === "solo" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field>
                <Label htmlFor="nt-solo-cap">单人名额</Label>
                <Input
                  id="nt-solo-cap"
                  type="number"
                  min={1}
                  max={500}
                  className="font-mono tabular-nums"
                  {...register("soloCap", { valueAsNumber: true })}
                />
                <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.12em] text-muted">
                  总人数 · 满了落候补 · 默认 60
                </p>
                <FieldError>{errors.soloCap?.message}</FieldError>
              </Field>
              <Field>
                <Label htmlFor="nt-public-slots">公开报名名额</Label>
                <Input
                  id="nt-public-slots"
                  type="number"
                  min={0}
                  max={500}
                  className="font-mono tabular-nums"
                  {...register("publicTeamSlots", { valueAsNumber: true })}
                />
                <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.12em] text-muted">
                  0 = 不限 · 单位：人
                </p>
                <FieldError>{errors.publicTeamSlots?.message}</FieldError>
              </Field>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field>
                <Label htmlFor="nt-total-slots">总人数</Label>
                <Input
                  id="nt-total-slots"
                  type="number"
                  min={6}
                  max={600}
                  className="font-mono tabular-nums"
                  {...register("totalSlots", { valueAsNumber: true })}
                />
                <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.12em] text-muted">
                  队占 3 人 · 单人占 1 人 · 6-600
                </p>
                <FieldError>{errors.totalSlots?.message}</FieldError>
              </Field>
              <Field>
                <Label htmlFor="nt-public-slots">公开报名名额</Label>
                <Input
                  id="nt-public-slots"
                  type="number"
                  min={0}
                  max={600}
                  className="font-mono tabular-nums"
                  {...register("publicTeamSlots", { valueAsNumber: true })}
                />
                <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.12em] text-muted">
                  0 = 不限 · 单位：人 · 留几格给自己人
                </p>
                <FieldError>{errors.publicTeamSlots?.message}</FieldError>
              </Field>
            </div>
          )}
          {/* 波 P26：名额公开时机 —— 三形态共用；0 = 全程公开已确认数据。 */}
          <div className="max-w-52 border-t border-line/60 pt-2.5">
            <Label htmlFor="nt-reveal">名额公开时机</Label>
            <Input
              id="nt-reveal"
              type="number"
              min={0}
              max={168}
              className="font-mono tabular-nums"
              {...register("revealLeadHours", { valueAsNumber: true })}
            />
            <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.12em] text-muted">
              开赛前 N 小时公开已确认数据 · 0 = 全程公开 · 默认 24
            </p>
            <FieldError>{errors.revealLeadHours?.message}</FieldError>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <Field>
            <Label htmlFor="nt-format">赛制</Label>
            <Select
              id="nt-format"
              value={format}
              disabled={mode !== "battle_royale"}
              onChange={(event) => changeFormat(event.target.value as CreateValues["format"])}
            >
              <option value="match_point">ALGS 赛点制</option>
              <option value="points">常规积分制</option>
            </Select>
            <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.12em] text-muted">
              {mode !== "battle_royale"
                ? "娱乐 / 竞技场固定常规积分制"
                : format === "points"
                  ? `积分制需填总局数 · 默认 ${DEFAULT_TOTAL_MATCHES}`
                  : "赛点制不设总局数"}
            </p>
            <FieldError>{errors.format?.message}</FieldError>
          </Field>

          {/* 同一格按赛制二选一：积分制填总局数，赛点制填赛点门槛（2026-12-16 维护者定的） */}
          {format === "points" ? (
            <Field key="total">
              <Label htmlFor="nt-total">总局数</Label>
              <Input
                id="nt-total"
                type="number"
                min={1}
                max={20}
                className="font-mono tabular-nums"
                {...register("totalMatches", { valueAsNumber: true })}
              />
              <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.12em] text-muted">1-20 局</p>
              <FieldError>{errors.totalMatches?.message}</FieldError>
            </Field>
          ) : (
            <Field key="threshold">
              <Label htmlFor="nt-threshold">赛点门槛</Label>
              <Input
                id="nt-threshold"
                type="number"
                min={10}
                max={200}
                className="font-mono tabular-nums"
                {...register("matchPointThreshold", { valueAsNumber: true })}
              />
              <FieldError>{errors.matchPointThreshold?.message}</FieldError>
            </Field>
          )}

          <Field>
            <Label htmlFor="nt-room">房间码</Label>
            <Input
              id="nt-room"
              placeholder="APEX-7421"
              maxLength={40}
              className="font-mono uppercase tracking-[0.16em]"
              {...register("roomCode")}
            />
            <FieldError>{errors.roomCode?.message}</FieldError>
          </Field>

          <Field>
            <Label htmlFor="nt-series">系列标识</Label>
            <Input
              id="nt-series"
              placeholder="worlds-edge"
              maxLength={48}
              className="font-mono"
              {...register("series")}
            />
            <p className="mt-1 font-mono text-[12px] uppercase tracking-[0.14em] text-muted">
              同一届杯赛的每场赛事填同一个 key
            </p>
            <FieldError>{errors.series?.message}</FieldError>
          </Field>

          <Field>
            <Label htmlFor="nt-stage">阶段</Label>
            <Input
              id="nt-stage"
              placeholder="海选第1天 · A组"
              maxLength={24}
              {...register("stage")}
            />
            <FieldError>{errors.stage?.message}</FieldError>
          </Field>
        </div>

        <CaptainQqGroupField
          id="nt-captain-qq-group"
          registration={register("captainQqGroup")}
          error={errors.captainQqGroup?.message}
        />

        <label className="grid gap-1.5 text-sm" htmlFor="nt-access-password">
          比赛密码（社区专属）
          <Input
            id="nt-access-password"
            type="text"
            maxLength={64}
            placeholder="留空 = 公开；填了 = 社区专属，详情要密码"
            autoComplete="off"
            {...register("accessPassword")}
          />
          <span className="text-[11px] leading-relaxed text-muted">
            波 P138：设了密码的赛事公开面锁住——列表挂锁标，详情页要密码，解锁一次管 30 天。密码在社区公告里发布。
          </span>
        </label>

        <RewardsEditor id="nt-reward" form={rewardsForm} mode={mode} />

        {/* 波 P11：落点是大逃杀概念——娱乐 / 竞技场不显示落点设置。 */}
        {mode === "battle_royale" ? (
          <LandingSettingField
            id="nt-landing"
            value={watch("landing")}
            teams={watch("maxTeams")}
            startsAt={watch("startsAt")}
            registrationDeadline={watch("registrationDeadline")}
            error={isSubmitted ? (errors.landing?.message as string | undefined) : undefined}
            onChange={(next) => setValue("landing", next, { shouldDirty: true, shouldValidate: isSubmitted })}
          />
        ) : null}

        <EloSettingField
          id="nt-elo-weight"
          enabled={watch("eloEnabled")}
          weight={watch("eloWeight")}
          onChange={(next) => {
            if (next.enabled !== watch("eloEnabled")) setEloTouched(true);
            setValue("eloEnabled", next.enabled, { shouldDirty: true });
            setValue("eloWeight", next.weight, { shouldDirty: true });
          }}
        />

        <label className="flex cursor-pointer items-start gap-2.5 border border-line/70 bg-panel-2/40 px-4 py-2.5">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 shrink-0 accent-[color:var(--accent)]"
            {...register("mercenaryEnabled")}
          />
          <span className="min-w-0">
            <span className="block text-[13px] font-medium text-ink">启用雇佣兵</span>
            <span className="mt-0.5 block text-[12px] leading-relaxed text-muted">
              每队首发最多 2 名雇佣兵。关闭后报名校验要求 3 名本队成员。
            </span>
          </span>
        </label>

        <RegistrationReviewFields
          officialTeams={watch("kind") === "official" && watch("entryMode") === "teams"}
          reviewRequired={watch("reviewRequired")}
          metalExemptionEnabled={watch("metalExemptionEnabled")}
          greenExemptionEnabled={watch("greenExemptionEnabled")}
          unrestricted={!watch("entryElo").limited}
          setValue={setValue}
        />

        <div className="space-y-1 border border-line/70 bg-panel-2/40 px-4 py-2.5 text-[12px] leading-relaxed text-muted">
          <p className="flex items-center gap-1.5 text-flare">
            <Swords className="h-3.5 w-3.5" />
            {format === "match_point"
              ? "赛点制：先到门槛的队伍在下一局吃鸡即夺冠，积分榜随即冻结。"
              : "积分制：按总积分排名，全部对局打完后公布冠军。"}
          </p>
          <p className="flex items-center gap-1.5">
            <CalendarClock className="h-3.5 w-3.5" />
            房间码可留空，赛前在编辑里再补。
          </p>
        </div>
      </form>
    </Dialog>
  );
}

/**
 * 编辑赛事弹窗。波 P147.2 起导出给杯赛管理复用——杯赛子赛事就是 tournament，
 * 编辑逻辑没道理长两份。杯赛管理那一屏原来只有行内的状态 Select，
 * 想改开赛时间得先滚到下面的详情面板，或者回赛事管理找同一条。
 */
export function EditTournamentDialog({
  open,
  tournament,
  onOpenChange,
}: {
  open: boolean;
  tournament: AdminTournament | null;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const defaults = useMemo(() => buildEditDefaults(tournament), [tournament]);

  const {
    register,
    handleSubmit,
    reset,
    getValues,
    setValue,
    unregister,
    watch,
    formState: { errors, isSubmitted },
  } = useForm<EditValues>({
    resolver: zodResolver(editSchema),
    defaultValues: defaults,
    mode: "onSubmit",
  });

  // 队伍上限跟着比赛模式走：没换模式就是原来的上限，换了就是新模式的默认值（后端同样处理）
  const nextMode = watch("mode");
  const rewardsForm = useRewardsForm(
    tournament && nextMode === tournament.mode ? tournament.maxTeams : tournamentModeDefaultTeams(nextMode),
  );
  // 波 P137：开赛后管理字段不再硬锁——后端落点 / 奖励 / ELO 三把锁都拆了，
  // 编辑弹窗不再置灰。helper 留在原处（landing.test 还在测）。
  const rewardLocked = false;

  useEffect(() => {
    // 只在「打开 / 换成另一场」时重置，避免后台刷新把正在填的表单冲掉。
    if (!open) return;
    reset(buildEditDefaults(tournament));
    // 波 P130.1：EP 默认开启——新建大逃杀赛事默认 evo_points（结算仍人工确认）。
    // 老赛事 rewardType 必有值（列表接口兜底过 none），?? 只对新建生效。
    rewardsForm.reset(
      tournament?.rewardType ?? (defaults.mode === "battle_royale" ? "evo_points" : "none"),
      tournament?.rewards,
    );
  }, [open, tournament?.id, reset]);

  const landingOpen = true;

  const mutation = useMutation({
    mutationFn: (vars: { id: string; payload: Record<string, unknown> }) =>
      api.patch<TournamentView>(`/admin/tournaments/${vars.id}`, vars.payload),
    onSuccess: (saved) => {
      toast.success(`《${saved.title}》已更新`);
      if (Boolean(tournament?.greenExemptionEnabled) !== Boolean(saved.greenExemptionEnabled)) {
        void queryClient.invalidateQueries({ queryKey: ["admin", "registrations"] });
        void queryClient.invalidateQueries({ queryKey: ["admin", "admin-registrations"] });
        void queryClient.invalidateQueries({ queryKey: ["admin", "team-roster", saved.id] });
      }
      void queryClient.invalidateQueries({ queryKey: ["admin", "tournaments"] });
      // 公共赛事列表的缓存键是 ["tournaments", 「status/kind 组合」]，
      // 用前缀 ["tournaments"] 失效才能一次刷掉所有筛选组合（含 ?kind=）。
      void queryClient.invalidateQueries({ queryKey: ["tournaments"] });
      void queryClient.invalidateQueries({ queryKey: qk.tournament(saved.id) });
      onOpenChange(false);
    },
    onError: (error) => {
      toast.error((error as Error).message);
    },
  });

  const submitForm = handleSubmit((values) => {
    if (!tournament) return;
    if (!rewardLocked && !rewardsForm.validate()) return;
    // 全字段可选：只提交真正改过的，避免回写把进行中赛事的时间/状态撞到校验上
    const original = snapshotOf(tournament);
    const publishing = tournament.status === "draft" && values.status && values.status !== "cancelled";
    if (
      rewardsForm.type === "evo_points" && !supportsEP(values.mode) &&
      (publishing || values.mode !== original.mode || tournament.rewardType !== rewardsForm.type)
    ) {
      toast.error(EP_MODE_HINT);
      document.getElementById(rewardLocked ? "et-mode" : "et-reward")?.focus();
      return;
    }
    const payload: Record<string, unknown> = {};
    if (values.title.trim() !== original.title) payload.title = values.title.trim();
    if (values.description.trim() !== original.description) {
      payload.description = values.description.trim();
    }
    if (values.format !== original.format) payload.format = values.format;
    const minAverageElo = entryEloNumber(values.entryElo);
    if (minAverageElo !== (tournament.minAverageElo ?? 0)) payload.minAverageElo = minAverageElo;
    if (values.eloEnabled !== (tournament.eloEnabled ?? false)) payload.eloEnabled = values.eloEnabled;
    if (values.eloWeight !== (tournament.eloWeight ?? 1)) payload.eloWeight = values.eloWeight;
    if (values.kind !== original.kind) payload.kind = values.kind;
    if (values.mode !== original.mode) payload.mode = values.mode;
    if (values.mercenaryEnabled !== original.mercenaryEnabled) {
      payload.mercenaryEnabled = values.mercenaryEnabled;
    }
    if (values.reviewRequired !== original.reviewRequired) {
      payload.reviewRequired = values.reviewRequired;
    }
    if (values.greenExemptionEnabled !== original.greenExemptionEnabled) {
      payload.greenExemptionEnabled = values.greenExemptionEnabled;
    }
    if (values.metalExemptionEnabled !== original.metalExemptionEnabled) {
      payload.metalExemptionEnabled = values.metalExemptionEnabled;
    }
    if (values.registrationMode !== original.registrationMode) {
      payload.registrationMode = values.registrationMode;
    }
    // 波 P16：截止时间改动才提交；空串 = 清除显式截止时间（回到开赛前 3 小时）。
    const deadlineISO = values.registrationDeadline
      ? new Date(values.registrationDeadline).toISOString()
      : "";
    if (deadlineISO !== (original.registrationDeadline ?? "")) {
      payload.registrationDeadline = deadlineISO || null;
    }
    if (values.startsAt !== original.startsAtLocal) {
      payload.startsAt = new Date(values.startsAt).toISOString();
    }
    if (values.roomCode.trim()) payload.roomCode = values.roomCode.trim();
    // 波 P120：系列/阶段改动才提交；空串 = 清掉。
    if (values.series !== original.series) payload.series = values.series.trim();
    if (values.stage !== original.stage) payload.stage = values.stage.trim();
    if (values.captainQqGroup !== original.captainQqGroup) {
      payload.captainQqGroup = values.captainQqGroup;
    }
    // 波 P138：密码改动才提交；空串 = 解除密码恢复公开。
    if (values.accessPassword !== original.accessPassword) {
      payload.accessPassword = values.accessPassword.trim();
    }
    // 波 P10：地图改动才提交；空串也是合法改动（清掉已选地图）。
    if ((values.map ?? "") !== (tournament?.map ?? "")) payload.map = values.map ?? "";
    // 波 P24/P25：参赛名额改动才提交（后端 PATCH 已支持形态 + 配额全字段）。
    if (values.maxTeams !== (tournament?.maxTeams ?? 20)) payload.maxTeams = values.maxTeams;
    if (values.publicTeamSlots !== (tournament?.publicTeamSlots ?? 0)) {
      payload.publicTeamSlots = values.publicTeamSlots;
    }
    // 波 P25：形态 diff——派生当前形态（缺省按 soloEnabled），改了才提交。
    const currentMode =
      tournament?.entryMode === "teams" ||
      tournament?.entryMode === "solo" ||
      tournament?.entryMode === "mixed"
        ? tournament.entryMode
        : tournament?.soloEnabled
          ? "mixed"
          : "teams";
    if (values.entryMode !== currentMode) payload.entryMode = values.entryMode;
    if (
      values.entryMode === "mixed" &&
      values.totalSlots !== (tournament?.totalSlots ?? 0)
    ) {
      payload.totalSlots = values.totalSlots;
    }
    if (values.entryMode === "solo" && values.soloCap !== (tournament?.soloCap ?? 60)) {
      payload.soloCap = values.soloCap;
    }
    // 波 P26：名额公开时机改动才提交（0 = 全程公开）。
    if (values.revealLeadHours !== (tournament?.revealLeadHours ?? 24)) {
      payload.revealLeadHours = values.revealLeadHours;
    }

    // 只有积分制才提交总局数：赛点制下列表里的局数只用来显示「已打 X 局」，
    // 回写会把赛点封盘的赛程长度改掉。
    if (values.format === "points" && values.totalMatches !== original.totalMatches) {
      payload.totalMatches = values.totalMatches;
    }
    if (values.matchPointThreshold !== original.matchPointThreshold) {
      payload.matchPointThreshold = values.matchPointThreshold;
    }
    if (values.status && values.status !== original.status) payload.status = values.status;
    Object.assign(payload, landingChanges(landingSettingOf(tournament), values.landing));
    const rewards = rewardsForm.payload();
    if (
      !rewardLocked &&
      (rewards.rewardType !== (tournament.rewardType ?? "none") ||
        JSON.stringify(rewards.rewards) !== JSON.stringify(tournament.rewards ?? []))
    ) {
      Object.assign(payload, rewards);
    }

    if (Object.keys(payload).length === 0) {
      toast.message("没有需要保存的改动");
      return;
    }
    mutation.mutate({ id: tournament.id, payload });
  });
  const onSubmit = (event: FormEvent) => {
    if (!rewardLocked) rewardsForm.validate();
    void submitForm(event);
  };

  const pending = mutation.isPending;
  const originalDraft = tournament?.status === "draft";
  const mode = watch("mode");
  const kind = watch("kind");
  const format = watch("format");

  /** 与新建一致：赛点制不设总局数，切走时把字段整条摘掉；切回积分制补默认 6。 */
  const changeFormat = (next: EditValues["format"]) => {
    setValue("format", next, { shouldDirty: true });
    if (next === "points") {
      setValue("totalMatches", DEFAULT_TOTAL_MATCHES, { shouldDirty: true, shouldValidate: false });
      return;
    }
    unregister("totalMatches");
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="编辑赛事"
      description={tournament ? `${tournament.title} · ${tournament.slug}` : undefined}
      className="max-w-2xl"
      footer={
        <>
          <Button variant="ghost" type="button" onClick={() => onOpenChange(false)} disabled={pending}>
            取消
          </Button>
          <Button type="submit" form="edit-tournament-form" disabled={pending || !tournament}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Pencil className="h-4 w-4" />}
            {pending ? "保存中" : "保存修改"}
          </Button>
        </>
      }
    >
      <form id="edit-tournament-form" className="space-y-4" onSubmit={onSubmit} noValidate>
        {originalDraft ? (
          <div className="flex items-start gap-2 border border-flare/40 bg-flare/10 px-4 py-2.5 text-[12px] leading-relaxed text-flare">
            <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              筹备中的赛事不会出现在前台列表里，也不能报名。开放报名后不能改回筹备中。
            </span>
          </div>
        ) : null}

        <Field>
          <Label htmlFor="et-title">
            赛事标题 <span className="text-ember">*</span>
          </Label>
          <Input id="et-title" maxLength={60} {...register("title")} />
          <FieldError>{errors.title?.message}</FieldError>
        </Field>

        <Field>
          <Label htmlFor="et-desc">赛事说明</Label>
          <Textarea
            id="et-desc"
            maxLength={400}
            rows={3}
            className="min-h-20"
            {...register("description")}
          />
          <FieldError>{errors.description?.message}</FieldError>
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <Label htmlFor="et-format">赛制</Label>
            <Select
              id="et-format"
              value={format}
              disabled={mode !== "battle_royale"}
              onChange={(event) => changeFormat(event.target.value as EditValues["format"])}
            >
              <option value="match_point">ALGS 赛点制</option>
              <option value="points">常规积分制</option>
            </Select>
            <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.12em] text-muted">
              {mode !== "battle_royale"
                ? "娱乐 / 竞技场固定常规积分制"
                : format === "points"
                  ? "积分制按总局数排满赛程"
                  : "赛点制达到门槛即封盘，不设总局数"}
            </p>
            <FieldError>{errors.format?.message}</FieldError>
          </Field>

          <EntryEloField
            id="et-entry-elo"
            entry={watch("entryElo")}
            onChange={(next) => setValue("entryElo", next, { shouldDirty: true, shouldValidate: isSubmitted })}
            error={errors.entryElo?.message}
          />
        </div>

        {/* 来源 / 模式：队伍上限跟着模式走，不单独填。 */}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <Label htmlFor="et-kind">来源</Label>
            <Select id="et-kind" {...register("kind")}>
              {TOURNAMENT_KINDS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </Select>
            <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.12em] text-muted">
              {TOURNAMENT_KINDS.find((item) => item.value === kind)?.hint}
            </p>
            <FieldError>{errors.kind?.message}</FieldError>
          </Field>

          <Field>
            <Label htmlFor="et-mode">比赛模式</Label>
            <Select
              id="et-mode"
              value={mode}
              onChange={(event) => {
                const next = event.target.value as TournamentMode;
                setValue("mode", next, { shouldDirty: true });
                // 换模式时旧地图可能不在新白名单里：留下在的。
                const kept = (getValues("map") || "")
                  .split(",")
                  .filter((item) => item && mapOptionsForMode(next).some((option) => option.id === item));
                setValue("map", kept.join(","), { shouldDirty: true });
                // 波 P11：切到娱乐 / 竞技场 → 赛制锁常规积分制 + 局数 1。
                if (next !== "battle_royale") {
                  setValue("format", "points", { shouldDirty: true });
                  setValue("totalMatches", 1, { shouldDirty: true });
                }
              }}
            >
              {TOURNAMENT_MODES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label} · {item.defaultTeams} 队
                </option>
              ))}
            </Select>
            <FieldError>{errors.mode?.message}</FieldError>
          </Field>

          <Field>
            <Label>地图</Label>
            <MapMultiPicker
              mode={mode}
              value={watch("map") ?? ""}
              onChange={(next) => setValue("map", next, { shouldDirty: true, shouldValidate: isSubmitted })}
            />
            <FieldError>{errors.map?.message}</FieldError>
          </Field>
        </div>



        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <Label htmlFor="et-start">开赛时间</Label>
            <StartTimePicker
              id="et-start"
              value={watch("startsAt")}
              onChange={(next) => setValue("startsAt", next, { shouldDirty: true, shouldValidate: isSubmitted })}
            />
            <FieldError>{errors.startsAt?.message}</FieldError>
          </Field>
        </div>

        {/* 波 P16：报名关闭方式——fill 报满即停（老行为）/ deadline 截止时间模式。
            波 P17 审查：挪到开赛时间正下方——截止默认锚在开赛前，两者联动放一起才不忽略。 */}
        <div className="space-y-2 border border-line/70 bg-panel-2/40 px-4 py-2.5">
          <div className="flex items-center gap-2">
            <span className="text-[13px] font-medium text-ink">报名关闭方式</span>
            <div className="ml-auto flex overflow-hidden border border-line/70">
              {([["fill", "报满即停"], ["deadline", "截止时间"]] as const).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={`px-2.5 py-1 text-[12px] ${
                    watch("registrationMode") === value
                      ? "bg-[color:var(--accent)] text-white"
                      : "text-muted hover:text-ink"
                  }`}
                  onClick={() => setValue("registrationMode", value, { shouldDirty: true })}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <p className="text-[12px] leading-relaxed text-muted">
            {watch("registrationMode") === "fill"
              ? "报满自动截止：确认队伍到上限就关报名。截止时间模式报满转候补，审核剔除释放席位后还能继续报、继续补。"
              : "截止时间模式：窗口内不封顶，报满转候补；审核剔除释放席位后，后面的人还能继续补位。"}
          </p>
          {watch("registrationMode") === "deadline" ? (
            <input
              type="datetime-local"
              aria-label="报名截止时间"
              className="w-full border border-line/70 bg-panel-2 px-3 py-2 text-[13px] text-ink"
              {...register("registrationDeadline")}
            />
          ) : null}
          {!watch("registrationDeadline") && (
            <p className="text-[12px] text-muted">未单独设置时，报名默认在开赛前 3 小时截止。</p>
          )}
        </div>

        {/* 波 P25：参赛名额 —— 存量赛事也能改形态与配额（队/人单位跟形态走）。 */}
        <div className="space-y-3 border border-line/70 bg-panel-2/40 px-4 py-2.5">
          <span className="text-[13px] font-medium text-ink">参赛名额</span>
          <div className="grid grid-cols-3 gap-1">
            {([
              ["teams", "只战队报名", "按队数配额"],
              ["solo", "只单人报名", "按人数配额"],
              ["mixed", "混合报名", "总人数 · 队占 3 人"],
            ] as const).map(([val, label, hint]) => (
              <button
                key={val}
                type="button"
                onClick={() => setValue("entryMode", val, { shouldDirty: true })}
                className={`border px-2 py-1.5 text-left transition-colors ${
                  watch("entryMode") === val
                    ? "border-ember/70 bg-ember/10"
                    : "border-line/70 hover:border-line"
                }`}
              >
                <span className="block text-[12px] font-medium text-ink">{label}</span>
                <span className="block text-[10px] text-muted">{hint}</span>
              </button>
            ))}
          </div>
          {watch("entryMode") === "teams" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field>
                <Label htmlFor="et-max-teams">队伍名额</Label>
                <Input
                  id="et-max-teams"
                  type="number"
                  min={1}
                  max={200}
                  className="font-mono tabular-nums"
                  {...register("maxTeams", { valueAsNumber: true })}
                />
                <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.12em] text-muted">
                  队伍总名额
                </p>
                <FieldError>{errors.maxTeams?.message}</FieldError>
              </Field>
              <Field>
                <Label htmlFor="et-public-slots">公开报名名额</Label>
                <Input
                  id="et-public-slots"
                  type="number"
                  min={0}
                  max={200}
                  className="font-mono tabular-nums"
                  {...register("publicTeamSlots", { valueAsNumber: true })}
                />
                <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.12em] text-muted">
                  0 = 不限 · 单位：队 · 留几格给自己人
                </p>
                <FieldError>{errors.publicTeamSlots?.message}</FieldError>
              </Field>
            </div>
          ) : watch("entryMode") === "solo" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field>
                <Label htmlFor="et-solo-cap">单人名额</Label>
                <Input
                  id="et-solo-cap"
                  type="number"
                  min={1}
                  max={500}
                  className="font-mono tabular-nums"
                  {...register("soloCap", { valueAsNumber: true })}
                />
                <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.12em] text-muted">
                  总人数 · 满了落候补 · 默认 60
                </p>
                <FieldError>{errors.soloCap?.message}</FieldError>
              </Field>
              <Field>
                <Label htmlFor="et-public-slots">公开报名名额</Label>
                <Input
                  id="et-public-slots"
                  type="number"
                  min={0}
                  max={500}
                  className="font-mono tabular-nums"
                  {...register("publicTeamSlots", { valueAsNumber: true })}
                />
                <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.12em] text-muted">
                  0 = 不限 · 单位：人
                </p>
                <FieldError>{errors.publicTeamSlots?.message}</FieldError>
              </Field>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field>
                <Label htmlFor="et-total-slots">总人数</Label>
                <Input
                  id="et-total-slots"
                  type="number"
                  min={6}
                  max={600}
                  className="font-mono tabular-nums"
                  {...register("totalSlots", { valueAsNumber: true })}
                />
                <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.12em] text-muted">
                  队占 3 人 · 单人占 1 人 · 6-600
                </p>
                <FieldError>{errors.totalSlots?.message}</FieldError>
              </Field>
              <Field>
                <Label htmlFor="et-public-slots">公开报名名额</Label>
                <Input
                  id="et-public-slots"
                  type="number"
                  min={0}
                  max={600}
                  className="font-mono tabular-nums"
                  {...register("publicTeamSlots", { valueAsNumber: true })}
                />
                <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.12em] text-muted">
                  0 = 不限 · 单位：人 · 留几格给自己人
                </p>
                <FieldError>{errors.publicTeamSlots?.message}</FieldError>
              </Field>
            </div>
          )}
          {/* 波 P26：名额公开时机 —— 三形态共用；0 = 全程公开已确认数据。 */}
          <div className="max-w-52 border-t border-line/60 pt-2.5">
            <Label htmlFor="et-reveal">名额公开时机</Label>
            <Input
              id="et-reveal"
              type="number"
              min={0}
              max={168}
              className="font-mono tabular-nums"
              {...register("revealLeadHours", { valueAsNumber: true })}
            />
            <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.12em] text-muted">
              开赛前 N 小时公开已确认数据 · 0 = 全程公开 · 默认 24
            </p>
            <FieldError>{errors.revealLeadHours?.message}</FieldError>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          {/* 赛点制下整个「总局数」不渲染也不提交：赛程长度由赛点封盘决定 */}
          {format === "points" ? (
            <Field>
              <Label htmlFor="et-total">总局数</Label>
              <Input
                id="et-total"
                type="number"
                min={1}
                max={20}
                className="font-mono tabular-nums"
                {...register("totalMatches", { valueAsNumber: true })}
              />
              <p className="mt-1 font-mono text-[12px] uppercase tracking-[0.14em] text-muted">
                1-20 局 · 已打 {tournament?.roundsPlayed ?? 0} 局
              </p>
              <FieldError>{errors.totalMatches?.message}</FieldError>
            </Field>
          ) : null}

          <Field>
            <Label htmlFor="et-threshold">赛点门槛</Label>
            <Input
              id="et-threshold"
              type="number"
              min={10}
              max={200}
              className="font-mono tabular-nums"
              {...register("matchPointThreshold", { valueAsNumber: true })}
            />
            <FieldError>{errors.matchPointThreshold?.message}</FieldError>
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <Label htmlFor="et-room">房间码</Label>
            <Input
              id="et-room"
              placeholder={originalDraft ? "留空表示暂不下发" : "留空表示不修改当前房间码"}
              maxLength={40}
              className="font-mono uppercase tracking-[0.16em]"
              {...register("roomCode")}
            />
            <p className="mt-1 font-mono text-[12px] uppercase tracking-[0.14em] text-muted">
              保存后已确认的队伍开赛前 5 分钟可见
            </p>
            <FieldError>{errors.roomCode?.message}</FieldError>
          </Field>

          <Field>
            <Label htmlFor="et-series">系列标识</Label>
            <Input
              id="et-series"
              placeholder="留空表示不修改当前系列"
              maxLength={48}
              className="font-mono"
              {...register("series")}
            />
            <FieldError>{errors.series?.message}</FieldError>
          </Field>

          <Field>
            <Label htmlFor="et-stage">阶段</Label>
            <Input
              id="et-stage"
              placeholder="留空表示不修改当前阶段"
              maxLength={24}
              {...register("stage")}
            />
            <FieldError>{errors.stage?.message}</FieldError>
          </Field>

          <Field>
            <Label htmlFor="et-status">状态</Label>
            <Select id="et-status" {...register("status")}>
              {originalDraft ? <option value="">保持筹备中（不改状态）</option> : null}
              {PATCHABLE_STATUSES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label} · {item.value}
                </option>
              ))}
            </Select>
            <FieldError>{errors.status?.message}</FieldError>
          </Field>
        </div>

        <CaptainQqGroupField
          id="et-captain-qq-group"
          registration={register("captainQqGroup")}
          error={errors.captainQqGroup?.message}
        />

        <label className="grid gap-1.5 text-sm" htmlFor="et-access-password">
          比赛密码（社区专属）
          <Input
            id="et-access-password"
            type="text"
            maxLength={64}
            placeholder="留空 = 公开；填了 = 社区专属，详情要密码"
            autoComplete="off"
            {...register("accessPassword")}
          />
          <span className="text-[11px] leading-relaxed text-muted">
            改动才提交；清空保存 = 解除密码恢复公开。已解锁的浏览器最多再留 30 天。
          </span>
        </label>

        <RewardsEditor id="et-reward" form={rewardsForm} mode={mode} locked={rewardLocked} />

        <EloSettingField
          id="et-elo-weight"
          enabled={watch("eloEnabled")}
          weight={watch("eloWeight")}
          locked={rewardLocked}
          onChange={(next) => {
            setValue("eloEnabled", next.enabled, { shouldDirty: true });
            setValue("eloWeight", next.weight, { shouldDirty: true });
          }}
        />

        <label className="flex cursor-pointer items-start gap-2.5 border border-line/70 bg-panel-2/40 px-4 py-2.5">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 shrink-0 accent-[color:var(--accent)]"
            {...register("mercenaryEnabled")}
          />
          <span className="min-w-0">
            <span className="block text-[13px] font-medium text-ink">启用雇佣兵</span>
            <span className="mt-0.5 block text-[12px] leading-relaxed text-muted">
              每队首发最多 2 名雇佣兵。关闭后报名校验要求 3 名本队成员。
            </span>
          </span>
        </label>

        <RegistrationReviewFields
          officialTeams={watch("kind") === "official" && watch("entryMode") === "teams"}
          reviewRequired={watch("reviewRequired")}
          metalExemptionEnabled={watch("metalExemptionEnabled")}
          greenExemptionEnabled={watch("greenExemptionEnabled")}
          unrestricted={!watch("entryElo").limited}
          setValue={setValue}
        />

        {tournament?.greenExemptionEnabled && !watch("greenExemptionEnabled") &&
          !tournament.rosterPublished && (tournament.status === "registering" || tournament.status === "checkin") && (
            <p role="status" className="border border-line bg-panel-2 px-4 py-2 text-xs leading-relaxed text-ink">
              保存后将关闭绿玩免审。本场依靠绿玩自动过审的战队将退回待审，人工审核结果保留。
            </p>
          )}

        {/* 波 P11：落点是大逃杀概念——娱乐 / 竞技场不显示落点设置。 */}
        {mode === "battle_royale" ? (
          <LandingSettingField
            id="et-landing"
            value={watch("landing")}
            startsAt={watch("startsAt")}
            registrationDeadline={watch("registrationDeadline")}
            teams={watch("maxTeams")}
            locked={!landingOpen}
            error={errors.landing?.message as string | undefined}
            onChange={(next) => setValue("landing", next, { shouldDirty: true, shouldValidate: true })}
          />
        ) : null}

        <p className="border border-line/70 bg-panel-2/40 px-4 py-2.5 font-mono text-[11px] uppercase tracking-[0.14em] text-muted">
          仅保存本次修改的内容
        </p>
      </form>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* 复制赛事：让下一届赛事不用从零重建配置                                       */
/* -------------------------------------------------------------------------- */

function CloneTournamentDialog({
  open,
  tournament,
  onOpenChange,
}: {
  open: boolean;
  tournament: AdminTournament | null;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const defaults = useMemo(() => buildCloneDefaults(tournament), [tournament]);

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors, isSubmitted },
  } = useForm<CloneValues>({
    resolver: zodResolver(cloneSchema),
    defaultValues: defaults,
    mode: "onSubmit",
  });

  useEffect(() => {
    // 每次打开（或换成另一场赛事）都按当前赛事重新预填：
    // 标题默认「原名 +（副本）」，开赛时间默认现在 +7 天。
    if (open) reset(buildCloneDefaults(tournament));
  }, [open, tournament?.id, reset]);

  const mutation = useMutation({
    mutationFn: (vars: { id: string; payload: { title: string; startsAt: string } }) =>
      api.post<TournamentView>(`/admin/tournaments/${vars.id}/clone`, vars.payload),
    onSuccess: (created) => {
      toast.success(`已复制为《${created.title}》，准备好后在列表里点「开放报名」`);
      void queryClient.invalidateQueries({ queryKey: qk.admin("tournaments") });
      // 公共赛事列表的缓存键是 ["tournaments", 「status/kind 组合」]，
      // 用前缀 ["tournaments"] 失效才能一次刷掉所有筛选组合（含 ?kind=）。
      void queryClient.invalidateQueries({ queryKey: ["tournaments"] });
      onOpenChange(false);
    },
    onError: (error) => {
      toast.error((error as Error).message || "复制失败");
    },
  });

  const onSubmit = handleSubmit((values) => {
    if (!tournament) return;
    mutation.mutate({
      id: tournament.id,
      payload: {
        title: values.title.trim(),
        startsAt: new Date(values.startsAt).toISOString(),
      },
    });
  });

  const pending = mutation.isPending;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="复制赛事"
      description="按当前赛事复制一份新的，原赛事不受影响。"
      className="max-w-lg"
      footer={
        <>
          <Button variant="ghost" type="button" onClick={() => onOpenChange(false)} disabled={pending}>
            取消
          </Button>
          <Button type="submit" form="clone-tournament-form" disabled={pending || !tournament}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Copy className="h-4 w-4" />}
            {pending ? "复制中" : "确认复制"}
          </Button>
        </>
      }
    >
      <form id="clone-tournament-form" className="space-y-4" onSubmit={onSubmit} noValidate>
        <div className="border border-line bg-void/40 px-3 py-2.5">
          <div className="truncate font-display text-[14px] font-semibold text-ink">
            {tournament?.title ?? "——"}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 font-mono text-[11px] uppercase tracking-[0.12em] text-muted">
            <span className="lowercase">/{tournament?.slug ?? ""}</span>
            <span>·</span>
            <span>{statusLabel(tournament?.status)}</span>
            <span>·</span>
            <span>
              已确认 {tournament?.confirmedCount ?? 0} / {tournament?.maxTeams ?? 0} 队
            </span>
          </div>
        </div>

        <Field>
          <Label htmlFor="ct-title">
            新赛事标题 <span className="text-ember">*</span>
          </Label>
          <Input
            id="ct-title"
            placeholder="例：EVO CUP 冬季邀请赛（副本）"
            maxLength={60}
            {...register("title")}
          />
          <FieldError>{errors.title?.message}</FieldError>
        </Field>

        <Field>
          <Label htmlFor="ct-start">开赛时间</Label>
          <StartTimePicker
            id="ct-start"
            value={watch("startsAt")}
            onChange={(next) => setValue("startsAt", next, { shouldDirty: true, shouldValidate: isSubmitted })}
          />
          <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.12em] text-muted">
            默认现在 +7 天，至少需在 3 小时 10 分钟之后
          </p>
          <FieldError>{errors.startsAt?.message}</FieldError>
        </Field>

        <p className="border border-line/70 bg-panel-2/40 px-4 py-2.5 text-[12px] leading-relaxed text-muted">
          复制赛制、模式、参赛门槛、奖励和跳点等设置。报名名单、对局和已录成绩不会复制。队长 QQ 群号请在新赛事中另行填写。
          {tournament?.metalExemptionEnabled && "新赛事默认关闭金属杯免审。"}
          {tournament?.greenExemptionEnabled && "新赛事默认关闭绿玩免审。"}
        </p>
      </form>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* 收藏明细（波 P46）                                                            */

interface FavoriteUserRow {
  userId: string;
  username: string;
  nickname: string;
  avatarUrl: string;
  rankTier: string;
  favoritedAt: string;
}

/** 谁收藏了这场赛事：头像 + 用户名 + 昵称 + 段位 + 收藏时间，倒序 50 条。 */
function FavoritesDialog({
  tournament,
  onClose,
}: {
  tournament: AdminTournament | null;
  onClose: () => void;
}) {
  const query = useQuery({
    queryKey: qk.admin("tournament-favorites", tournament?.id ?? ""),
    queryFn: () => api.get<{ items: FavoriteUserRow[]; total: number }>(
      `/admin/tournaments/${encodeURIComponent(tournament!.id)}/favorites?limit=50`,
    ),
    enabled: !!tournament,
  });

  return (
    <Dialog
      open={!!tournament}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`收藏明细 · ${tournament?.title ?? ""}`}
    >
      <div className="space-y-3">
        <p className="text-[12px] text-muted">
          共 {query.data?.total ?? "…"} 人收藏（按收藏时间倒序，最多展示 50 条）。
        </p>
        {query.isPending ? (
          <div className="flex items-center gap-2 py-6 text-[13px] text-muted">
            <Loader2 className="h-4 w-4 animate-spin" /> 加载中…
          </div>
        ) : query.isError ? (
          <p className="py-6 text-[13px] text-warning">
            {(query.error as Error).message || "加载失败"}
          </p>
        ) : (query.data?.items.length ?? 0) === 0 ? (
          <p className="py-6 text-[13px] text-muted">还没有人收藏这场赛事。</p>
        ) : (
          <ul className="max-h-[50vh] divide-y divide-line/60 overflow-y-auto">
            {query.data!.items.map((row) => (
              <li key={row.userId} className="flex items-center gap-3 py-2.5">
                {row.avatarUrl ? (
                  <img
                    src={row.avatarUrl}
                    alt=""
                    className="h-8 w-8 shrink-0 rounded-full object-cover"
                  />
                ) : (
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-panel-2 font-mono text-[12px] text-muted">
                    {row.username.slice(0, 1).toUpperCase()}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-mono text-[13px] text-ink">{row.username}</span>
                    {row.nickname && row.nickname !== row.username ? (
                      <span className="truncate text-[12px] text-muted">{row.nickname}</span>
                    ) : null}
                    {row.rankTier ? (
                      <Badge tone="ion">{row.rankTier}</Badge>
                    ) : null}
                  </div>
                </div>
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted">
                  {formatDateTime(row.favoritedAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}

/* 删除赛事                                                                    */
/* -------------------------------------------------------------------------- */

/** 开放报名：筹备中 → 报名中。开放后不能改回筹备中，所以先确认一次（2026-12-16 维护者定的）。 */
function OpenRegistrationDialog({
  tournament,
  onClose,
}: {
  tournament: AdminTournament | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: (id: string) => api.patch<TournamentView>(`/admin/tournaments/${id}`, { status: "registering" }),
    onSuccess: (saved) => {
      toast.success(`《${saved.title}》已开放报名`);
      void queryClient.invalidateQueries({ queryKey: qk.admin("tournaments") });
      void queryClient.invalidateQueries({ queryKey: ["tournaments"] });
      void queryClient.invalidateQueries({ queryKey: qk.tournament(saved.id) });
      onClose();
    },
    onError: (error) => toast.error((error as Error).message || "开放报名失败"),
  });

  return (
    <Dialog
      open={Boolean(tournament)}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title="开放报名"
      description={tournament ? `${tournament.title} · ${formatDateTime(tournament.startsAt)} 开赛` : undefined}
      className="max-w-md"
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose} disabled={mutation.isPending}>
            取消
          </Button>
          <Button
            type="button"
            onClick={() => tournament && mutation.mutate(tournament.id)}
            disabled={mutation.isPending || !tournament}
          >
            {mutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            开放报名
          </Button>
        </>
      }
    >
      <p className="text-[13px] leading-relaxed text-muted">
        玩家马上能看到这场赛事并报名。开放后不能改回筹备中。
      </p>
    </Dialog>
  );
}

function DeleteTournamentDialog({
  tournament,
  open,
  onOpenChange,
}: {
  tournament: AdminTournament | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState<string | null>(null);

  useEffect(() => {
    if (open) setReason(null);
  }, [open, tournament?.id]);

  const mutation = useMutation({
    mutationFn: (id: string) => api.del<void>(`/admin/tournaments/${id}`),
    onSuccess: () => {
      toast.success(`《${tournament?.title ?? "赛事"}》已删除`);
      void queryClient.invalidateQueries({ queryKey: qk.admin("tournaments") });
      // 公共赛事列表的缓存键是 ["tournaments", 「status/kind 组合」]，
      // 用前缀 ["tournaments"] 失效才能一次刷掉所有筛选组合（含 ?kind=）。
      void queryClient.invalidateQueries({ queryKey: ["tournaments"] });
      onOpenChange(false);
    },
    onError: (error) => {
      const message = (error as Error).message || "删除失败";
      setReason(message);
      toast.error(message);
    },
  });

  const pending = mutation.isPending;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="删除赛事"
      description="不可撤销，报名、对局与积分记录会一并移除。"
      className="max-w-lg"
      footer={
        <>
          <Button variant="ghost" type="button" onClick={() => onOpenChange(false)} disabled={pending}>
            取消
          </Button>
          <Button
            variant="danger"
            type="button"
            disabled={pending || !tournament}
            onClick={() => {
              if (tournament) mutation.mutate(tournament.id);
            }}
          >
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
            {pending ? "删除中" : "确认删除"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="border border-line bg-void/40 px-3 py-2.5">
          <div className="truncate font-display text-[14px] font-semibold text-ink">
            {tournament?.title ?? "——"}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 font-mono text-[11px] uppercase tracking-[0.12em] text-muted">
            <span className="lowercase">/{tournament?.slug ?? ""}</span>
            <span>·</span>
            <span>{statusLabel(tournament?.status)}</span>
            <span>·</span>
            <span>
              已确认 {tournament?.confirmedCount ?? 0} / {tournament?.maxTeams ?? 0} 队
            </span>
          </div>
        </div>

        <p className="text-[13px] leading-relaxed text-muted">
          只有筹备中（draft）与报名中（registering）的赛事可以删除；其它状态服务端会拒绝并给出原因。
        </p>

        {reason ? (
          <div className="flex items-start gap-2 border border-ember/40 bg-ember/10 px-3 py-2.5 text-[12px] leading-relaxed text-ember">
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span className="break-words">{reason}</span>
          </div>
        ) : null}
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
  onCancel,
}: {
  count: number;
  onDelete: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="fixed inset-x-3 bottom-4 z-40 mx-auto flex max-w-2xl flex-wrap items-center gap-x-3 gap-y-2 border border-ember/40 bg-panel/95 px-3.5 py-2.5 shadow-[0_24px_60px_-24px_rgba(0,0,0,0.9)] backdrop-blur">
      <Meta className="flex items-center gap-1.5">
        <ListChecks className="h-3.5 w-3.5 text-ember" />
        已选 <span className="text-ink tabular-nums">{count}</span> 项
      </Meta>
      <div className="ml-auto flex flex-wrap items-center gap-1.5">
        <Button variant="danger" size="sm" onClick={onDelete}>
          <Trash2 className="h-3.5 w-3.5" />
          批量删除
        </Button>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          <X className="h-3.5 w-3.5" />
          取消
        </Button>
      </div>
    </div>
  );
}

/** 可删状态：与单条删除一致，其它状态服务端会拒绝（失败项会带原因回来）。 */
const BULK_DELETABLE_STATUSES: TournamentStatus[] = ["draft", "registering"];

function BulkDeleteTournamentsDialog({
  tournaments,
  open,
  onOpenChange,
  onResult,
}: {
  tournaments: AdminTournament[];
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
      api.post<BulkDeleteResult>("/admin/bulk-delete", { resource: "tournaments", ids }),
    onSuccess: (result) => {
      setOutcome(result);
      onResult(result);
      // 删赛会连带报名、对局与积分，后台报名页、前台赛事列表都要刷。
      void queryClient.invalidateQueries({ queryKey: qk.admin("tournaments") });
      void queryClient.invalidateQueries({ queryKey: ["tournaments"] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "registrations"] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "analytics"] });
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
  const count = tournaments.length;
  const failures = outcome?.results.filter((item) => !item.ok) ?? [];
  // 不在可删状态的目标提前说清楚：服务端会逐条拒绝，这里先给运营一个预警。
  const blocked = tournaments.filter((item) => !BULK_DELETABLE_STATUSES.includes(item.status)).length;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // 请求进行中不许关窗，否则运营看不到逐条结果。
        if (!next && pending) return;
        onOpenChange(next);
      }}
      title={`批量删除赛事（${count} 场）`}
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
            onClick={() => mutation.mutate(tournaments.map((item) => item.id))}
          >
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
            {pending ? "删除中" : `确认删除 ${count} 场`}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="border border-line bg-void/40 px-3 py-2.5">
          <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted">批量目标</div>
          <p className="mt-1 text-[13px] text-ink">
            将对 <span className="font-mono tabular-nums">{count}</span> 场赛事执行删除
          </p>
          <ul className="mt-2 flex flex-wrap gap-1">
            {tournaments.slice(0, 6).map((item) => (
              <li
                key={item.id}
                className="border border-line bg-panel px-1.5 py-0.5 font-mono text-[11px] text-muted"
              >
                {item.title}
              </li>
            ))}
            {count > 6 ? (
              <li className="px-1.5 py-0.5 font-mono text-[11px] text-muted">…等 {count} 场</li>
            ) : null}
          </ul>
        </div>

        <p className="text-[13px] leading-relaxed text-muted">删除赛事会连同这些数据一起清掉：</p>
        <ul className="space-y-1 border border-line/70 bg-panel-2/40 px-4 py-2.5 text-[12px] leading-relaxed text-muted">
          <li>· 报名名单与候补顺位</li>
          <li>· 对局、单局名次 / 击杀与积分记录</li>
          <li>· 跳点选点与顺位</li>
        </ul>

        <p className="flex items-start gap-2 border border-ember/40 bg-ember/10 px-3 py-2.5 text-[12px] leading-relaxed text-ember">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            只有筹备中（draft）与报名中（registering）的赛事可以删除；其它状态的赛事会被服务端拒绝，
            失败项会在结果里列出原因。
          </span>
        </p>

        {blocked > 0 ? (
          <p className="text-[12px] leading-relaxed text-warning">
            选中项里有 <span className="font-mono tabular-nums">{blocked}</span> 场不在可删状态，
            提交后会逐条失败；想保留它们请先取消勾选。
          </p>
        ) : null}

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

export default function Tournaments({ canPostReview, canLiveAPI }: { canPostReview: boolean; canLiveAPI?: boolean }) {
  const canManageTeams = useContext(TeamManagementAccess);
  const queryClient = useQueryClient();

  const [keyword, setKeyword] = useState("");
  const [params, setParams] = useSearchParams();
  const requested = params.get("status");
  const statusFilter = requested && (requested !== "post-review" || canPostReview) ? requested : "all";
  function setStatusFilter(value: string) {
    const next = new URLSearchParams(params);
    if (value === "all") next.delete("status");
    else next.set("status", value);
    setParams(next, { replace: true });
  }
  // 波 P11：默认只看官方赛事，社区 / 全部手动切。
  const [kindFilter, setKindFilter] = useState<string>("official");
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<AdminTournament | null>(null);
  /** 战队管理弹窗的目标赛事：手动添加 / 删除参赛队用。 */
  const [manage, setManage] = useState<AdminTournament | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [deleting, setDeleting] = useState<AdminTournament | null>(null);
  const [opening, setOpening] = useState<AdminTournament | null>(null);
  const [cloning, setCloning] = useState<AdminTournament | null>(null);
  const [scoreTarget, setScoreTarget] = useState<AdminTournament | null>(null);
  // 波 P46：收藏明细对话框的目标赛事。
  const [favTarget, setFavTarget] = useState<AdminTournament | null>(null);
  // 多选集合只存 id：列表刷新会换掉赛事对象，id 才是稳定标识。
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [bulkOpen, setBulkOpen] = useState(false);
  const headerCheckboxRef = useRef<HTMLInputElement>(null);

  const tournamentsQuery = useQuery({
    queryKey: qk.admin("tournaments"),
    queryFn: fetchAdminTournaments,
  });

  const tournaments = useMemo(() => tournamentsQuery.data ?? [], [tournamentsQuery.data]);

  const refreshLists = () => {
    void queryClient.invalidateQueries({ queryKey: qk.admin("tournaments") });
    void queryClient.invalidateQueries({ queryKey: qk.tournaments() });
  };

  const counts = useMemo(() => {
    let ongoing = 0;
    let draft = 0;
    let finished = 0;
    for (const item of tournaments) {
      if (item.status === "ongoing") ongoing += 1;
      else if (item.status === "draft") draft += 1;
      else if (item.status === "finished") finished += 1;
    }
    return { ongoing, draft, finished };
  }, [tournaments]);

  // 状态筛选给全量枚举，避免「当前没有这个状态就选不到」的坑
  const statusOptions = useMemo(() => ["draft", "registering", "checkin", "ongoing", "finished", "cancelled"], []);

  // 波 P32：已结束赛事归档缓冲——结束满 24 小时且此后没改过的赛事沉入
  // 「已结束」视图（状态筛选选「已结束」才展开）；缓冲期正是留给核对成绩、
  // 改资料的窗口，期间任何编辑都会把 updatedAt 顶新、自动续期。
  const filtered = useMemo(() => {
    const needle = keyword.trim().toLowerCase();
    // 波 P33 补：post-review 视图豁免归档——待结算的复核对象全是 finished
    // 赛事，缓冲到期后若一并沉底，「待结算」筛选会出现查无此赛的空视图。
    const showFinished = statusFilter === "finished" || statusFilter === "post-review";
    return tournaments.filter((item) => {
      if (statusFilter === "post-review") {
        if (!supportsPostReview(item) || item.postReviewSettled) return false;
      } else if (statusFilter !== "all" && item.status !== statusFilter) return false;
      if (!showFinished && item.status === "finished" && item.updatedAt
          && Date.now() - Date.parse(item.updatedAt) > ARCHIVE_BUFFER_MS) return false;
      if (kindFilter !== "all" && item.kind !== kindFilter) return false;
      if (!needle) return true;
      return (
        item.title.toLowerCase().includes(needle) ||
        item.slug.toLowerCase().includes(needle) ||
        (item.champion?.name ?? "").toLowerCase().includes(needle)
      );
    });
  }, [tournaments, keyword, statusFilter, kindFilter]);

  const resetFilters = () => {
    setKeyword("");
    setStatusFilter("all");
    setKindFilter("official");
  };

  const openEdit = (tournament: AdminTournament) => {
    setEditing(tournament);
    setEditOpen(true);
  };

  const filtersActive =
    keyword.trim() !== "" || statusFilter !== "all" || kindFilter !== "official";
  const loading = tournamentsQuery.isLoading;
  const error = tournamentsQuery.isError ? (tournamentsQuery.error as Error) : null;

  const selectedTournaments = useMemo(
    () => filtered.filter((item) => selectedIds.has(item.id)),
    [filtered, selectedIds],
  );
  const allSelected = filtered.length > 0 && selectedTournaments.length === filtered.length;
  const someSelected = selectedTournaments.length > 0 && !allSelected;

  // 选中集合始终收敛到当前可见行：筛选一变就剔掉看不见的赛事，
  // 免得批量删除作用到运营已经看不到的赛程上。
  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const visible = new Set(filtered.map((item) => item.id));
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (visible.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [filtered]);

  // checkbox 的 indeterminate 只能走 DOM 属性，React 没有对应 prop。
  useEffect(() => {
    if (headerCheckboxRef.current) headerCheckboxRef.current.indeterminate = someSelected;
  }, [someSelected]);

  const toggleTournament = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllTournaments = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelected) filtered.forEach((item) => next.delete(item.id));
      else filtered.forEach((item) => next.add(item.id));
      return next;
    });
  };

  const clearSelection = () => setSelectedIds(new Set());

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="admin / event ops"
        title="赛事管理"
        description="选择赛事查看报名和参赛名单，完赛后核对出场记录并结算。"
        actions={
          <>
            <Badge tone="ion" className="gap-1.5">
              <Trophy className="h-3 w-3" /> {tournaments.length} 场
            </Badge>
            <Button
              variant="ghost"
              size="sm"
              onClick={refreshLists}
              disabled={tournamentsQuery.isFetching}
            >
              <RefreshCw className={cn("h-3.5 w-3.5", tournamentsQuery.isFetching && "animate-spin")} />{" "}
              刷新
            </Button>
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="h-3.5 w-3.5" /> 新建赛事
            </Button>
          </>
        }
      />

      <AdminStatsStrip variant="tournaments" />

      <Panel>
        <Toolbar>
          <ToolbarField label="搜索" htmlFor="tour-search" className="min-w-[12rem] flex-1 sm:max-w-xs">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
              <Input
                id="tour-search"
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
                placeholder="标题 / slug / 冠军战队"
                className="h-9 pl-8 text-[13px]"
              />
            </div>
          </ToolbarField>


          <ToolbarField label="来源" className="w-auto">
            {/* 波 P11：官方 / 社区分开看，默认官方；要混看切「全部」。 */}
            <div className="flex h-9 items-center border border-line/70">
              {([
                { value: "official", label: "官方赛事" },
                { value: "community", label: "社区赛事" },
                { value: "all", label: "全部" },
              ] as const).map((item) => (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => setKindFilter(item.value)}
                  className={cn(
                    "h-full px-3 font-mono text-[12px] uppercase tracking-[0.12em] transition-colors",
                    kindFilter === item.value
                      ? "bg-ember/15 text-ember"
                      : "text-muted hover:text-ink",
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </ToolbarField>

          {/* 波 P33：已结束快捷开关——默认隐藏归档赛事（波 P32 的 24h 缓冲），
              点开直接看全量已结束，不用再摸状态下拉。 */}
          <ToolbarField label="已结束" className="w-auto">
            <div className="flex h-9 items-center border border-line/70">
              {([
                { value: "off", label: "隐藏" },
                { value: "on", label: "显示" },
              ] as const).map((item) => (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => setStatusFilter(item.value === "on" ? "finished" : "all")}
                  className={cn(
                    "h-full px-3 font-mono text-[12px] uppercase tracking-[0.12em] transition-colors",
                    (item.value === "on") === (statusFilter === "finished")
                      ? "bg-ember/15 text-ember"
                      : "text-muted hover:text-ink",
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </ToolbarField>

          <ToolbarField label="状态" htmlFor="tour-status" className="w-28">
            <Select
              id="tour-status"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              className="h-9 text-[13px]"
            >
              <option value="all">全部</option>
              {canPostReview && <option value="post-review">待结算</option>}
              {statusOptions.map((status) => (
                <option key={status} value={status}>
                  {statusLabel(status)}
                </option>
              ))}
            </Select>
          </ToolbarField>

          {filtersActive ? (
            <Button type="button" variant="ghost" size="sm" onClick={resetFilters}>
              清除筛选
            </Button>
          ) : null}

          <div className="ml-auto flex items-center gap-4 font-mono text-[11px] uppercase tracking-[0.16em] text-muted">
            <span>
              命中 <span className="text-ink">{filtered.length}</span> / {tournaments.length}
            </span>
            <span className="text-ember">进行 {counts.ongoing}</span>
            <span>筹备 {counts.draft}</span>
            <span>结束 {counts.finished}</span>
          </div>
        </Toolbar>

        {error ? (
          <div className="p-2">
            <ErrorBlock
              title="赛事列表加载失败"
              message={error.message}
              onRetry={() => void tournamentsQuery.refetch()}
            />
          </div>
        ) : null}

        <TableWrap minWidth="min-w-[1080px]">
          <THead>
            <TH className="w-10">
              <input
                ref={headerCheckboxRef}
                type="checkbox"
                checked={allSelected}
                disabled={loading || tournamentsQuery.isFetching || filtered.length === 0}
                onChange={toggleAllTournaments}
                aria-label="全选当前赛事列表"
                className="h-3.5 w-3.5 cursor-pointer accent-ember disabled:cursor-not-allowed disabled:opacity-40"
              />
            </TH>
            <TH className="w-[26%]">标题</TH>
            <TH className="w-24">参赛门槛</TH>
            <TH className="w-36">来源 / 模式</TH>
            <TH className="w-28">状态</TH>
            <TH className="w-28">确认队</TH>
            <TH className="w-36">开赛时间</TH>
            <TH className="w-40 text-right">操作</TH>
          </THead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={8}>
                  <SkeletonRows rows={5} />
                </td>
              </tr>
            ) : (
              filtered.map((tournament) => (
                <TR key={tournament.id}>
                  <TD>
                    <input
                      type="checkbox"
                      checked={selectedIds.has(tournament.id)}
                      onChange={() => toggleTournament(tournament.id)}
                      aria-label={`选择《${tournament.title}》`}
                      className="h-3.5 w-3.5 cursor-pointer accent-ember"
                    />
                  </TD>
                  <TD>
                    <div className="flex items-center gap-2">
                      <span className="max-w-[20rem] truncate font-display text-[13px] font-semibold text-ink">
                        {tournament.title}
                      </span>
                      {tournament.champion ? (
                        <Badge tone="flare" className="shrink-0 gap-1.5">
                          <TeamLogo
                            src={tournament.champion.logoUrl}
                            name={tournament.champion.name}
                            size="xs"
                            className="h-4 w-4 border-0 bg-transparent text-[11px]"
                          />
                          <Crown className="h-2.5 w-2.5" /> {tournament.champion.tag}
                        </Badge>
                      ) : null}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 font-mono text-[11px] uppercase tracking-[0.12em] text-muted">
                      <span className="lowercase">/{tournament.slug}</span>
                      <span>·</span>
                      <span>{tournament.format === "match_point" ? "赛点制" : "积分制"}</span>
                      <span>·</span>
                      <span>
                        {tournament.roundsPlayed}/{tournament.totalMatches} 局
                      </span>
                      <span>·</span>
                      {/* 每队人数已固定 3 人：这里只做静态展示，不再可编辑 */}
                      <span>{LOCKED_TEAM_SIZE} 人/队</span>
                    </div>
                    {canPostReview && supportsPostReview(tournament) && (
                      <Link to={postReviewUrl(tournament.id)}
                        aria-label={`赛后复核《${tournament.title}》`}
                        className="mt-1 inline-flex min-h-8 items-center gap-1.5 text-sm font-semibold text-ion hover:underline focus-visible:outline-2 focus-visible:outline-ember">
                        <ListChecks className="size-4" /> 赛后复核
                        <span className="text-xs font-normal text-muted">{tournament.postReviewSettled ? "已结算" : "待结算"}</span>
                      </Link>
                    )}
                  </TD>
                  <TD>
                    <span className="whitespace-nowrap font-mono text-[12px] tabular-nums text-ink">
                      {tournament.minAverageElo ? `ELO ≥ ${tournament.minAverageElo}` : "无限制"}
                    </span>
                  </TD>
                  <TD>
                    <div className="flex flex-col items-start gap-1">
                      <Badge tone={tournamentKindTone(tournament.kind)}>
                        {tournamentKindLabel(tournament.kind, tournament.kindLabel)}
                      </Badge>
                      <Badge
                        tone={tournamentModeMeta(tournament.mode).tone}
                        title={tournamentModeMeta(tournament.mode).rule}
                      >
                        {tournamentModeBadge(
                          tournament.mode,
                          tournament.maxTeams,
                          tournament.teamSize,
                        )}
                      </Badge>
                      {tournament.mercenaryEnabled ? (
                        <Badge tone="flare" title="每队首发最多 2 名雇佣兵">
                          雇佣兵
                        </Badge>
                      ) : null}
                    </div>
                  </TD>
                  <TD>
                    <TournamentStatusBadge status={tournament.status} />
                  </TD>
                  <TD>
                    <div className="font-mono text-[12px] tabular-nums text-ink">
                      {tournament.confirmedCount}
                      <span className="text-muted">/{tournament.maxTeams}</span>
                    </div>
                    <div className="font-mono text-[11px] tabular-nums text-muted">
                      候补 {tournament.waitlistCount} · 报名 {tournament.poolCount ?? tournament.registeredCount}
                    </div>
                  </TD>
                  <TD className="whitespace-nowrap font-mono text-[12px] tabular-nums text-muted">
                    {formatDateTime(tournament.startsAt)}
                  </TD>
                  <TD>
                    <div className="flex items-center justify-end gap-0.5">
                      <a
                        href={`/tournaments/${tournament.id}`}
                        target="_blank"
                        rel="noreferrer"
                        title="前台查看"
                        aria-label={`在新标签打开《${tournament.title}》前台页面`}
                        className={cn(buttonVariants({ variant: "ghost", size: "icon" }), "h-8 w-8")}
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                      {canLiveAPI && (
                        <Link to={`/admin/liveapi?event=${encodeURIComponent(tournament.id)}`}
                          className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "h-8 px-2")}
                          aria-label={`管理《${tournament.title}》的 Apex 房间`}>房间</Link>
                      )}
                      {/* 波 P116：二维码——带 slug 深链 /admin/qr?t=…，生成页预填这场赛事 */}
                      <Link
                        to={`/admin/qr?t=${encodeURIComponent(tournament.slug || tournament.id)}`}
                        title="二维码"
                        aria-label={`生成《${tournament.title}》的二维码`}
                        className={cn(buttonVariants({ variant: "ghost", size: "icon" }), "h-8 w-8")}
                      >
                        <QrCode className="h-3.5 w-3.5" />
                      </Link>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        title="编辑"
                        aria-label={`编辑《${tournament.title}》`}
                        onClick={() => openEdit(tournament)}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        title="收藏明细"
                        aria-label={`查看《${tournament.title}》的收藏者`}
                        onClick={() => setFavTarget(tournament)}
                      >
                        <Heart className="h-3.5 w-3.5" />
                      </Button>
                      {canManageTeams && (
                        <Link
                          to={`/admin/tournaments/teams?event=${tournament.id}&tab=${tournament.reviewRequired && !tournament.rosterPublished ? "review" : "roster"}`}
                          aria-label={`管理《${tournament.title}》的参赛战队`}
                          className={cn(buttonVariants({ variant: "outline", size: "sm" }), "h-8 gap-1 px-2")}
                        >
                          <UsersRound className="h-3.5 w-3.5" /> 管理
                        </Link>
                      )}
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        title="赛事战队管理"
                        aria-label={`管理《${tournament.title}》的参赛战队`}
                        onClick={() => setManage(tournament)}
                      >
                        <UsersRound className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        title="复制"
                        aria-label={`复制《${tournament.title}》为一场新赛事`}
                        onClick={() => setCloning(tournament)}
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-ember hover:bg-ember/10"
                        title="删除"
                        aria-label={`删除《${tournament.title}》`}
                        onClick={() => setDeleting(tournament)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                      {tournament.status === "draft" ? (
                        // 筹备中还没有队伍，录分用不上，这个位置换成开放报名
                        <Button size="sm" className="whitespace-nowrap" onClick={() => setOpening(tournament)}>
                          开放报名
                        </Button>
                      ) : (
                        <>
                          {["checkin", "ongoing", "finished"].includes(tournament.status) ? (
                            <Link
                              to={`/admin/elo?tournament=${tournament.id}`}
                              className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "whitespace-nowrap")}
                            >
                              <Upload className="h-3.5 w-3.5" /> 导入赛果
                            </Link>
                          ) : null}
                          <Button
                            variant="ghost"
                            size="sm"
                            title="Overstat 用不了时，手动填每一局"
                            onClick={() => setScoreTarget(tournament)}
                          >
                            <ClipboardList className="h-3.5 w-3.5" /> 录分
                          </Button>
                        </>
                      )}
                    </div>
                  </TD>
                </TR>
              ))
            )}
          </tbody>
        </TableWrap>

        {!loading && !error && tournaments.length === 0 ? (
          <div className="p-3">
            <EmptyBlock
              icon={Trophy}
              title="还没有赛事"
              hint="点「新建赛事」开始。"
              action={
                <Button size="sm" onClick={() => setCreateOpen(true)}>
                  <Plus className="h-3.5 w-3.5" /> 新建赛事
                </Button>
              }
            />
          </div>
        ) : null}

        {!loading && !error && tournaments.length > 0 && filtered.length === 0 ? (
          <div className="p-3">
            <EmptyBlock
              icon={Search}
              title="没有匹配的赛事"
              hint="换个关键词，或清掉来源 / 状态筛选。"
              action={
                <Button size="sm" variant="outline" onClick={resetFilters}>
                  清除筛选
                </Button>
              }
            />
          </div>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-2">
          <Meta>
            显示 {filtered.length} 条 · 共 {tournaments.length} 条（含草稿与已取消）· 仅筹备中或报名中的赛事可删除
          </Meta>
          <Meta className="tabular-nums">
            进行中 {counts.ongoing} · 筹备 {counts.draft} · 已结束 {counts.finished}
          </Meta>
        </div>
      </Panel>

      <NewTournamentDialog open={createOpen} onOpenChange={setCreateOpen} />

      {selectedTournaments.length > 0 ? (
        <BulkSelectionBar
          count={selectedTournaments.length}
          onDelete={() => setBulkOpen(true)}
          onCancel={clearSelection}
        />
      ) : null}

      <BulkDeleteTournamentsDialog
        tournaments={selectedTournaments}
        open={bulkOpen}
        onOpenChange={setBulkOpen}
        onResult={(result) => {
          // 只把失败的留在选中集合里：成功的赛事已经删掉，再勾着只会报「不存在」。
          setSelectedIds(new Set(result.results.filter((item) => !item.ok).map((item) => item.id)));
        }}
      />

      <EditTournamentDialog
        open={editOpen}
        tournament={editing}
        onOpenChange={(open) => {
          setEditOpen(open);
          if (!open) setEditing(null);
        }}
      />

      <OpenRegistrationDialog tournament={opening} onClose={() => setOpening(null)} />

      <FavoritesDialog tournament={favTarget} onClose={() => setFavTarget(null)} />

      <DeleteTournamentDialog
        open={deleting !== null}
        tournament={deleting}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
      />

      <CloneTournamentDialog
        open={cloning !== null}
        tournament={cloning}
        onOpenChange={(open) => {
          if (!open) setCloning(null);
        }}
      />

      <Dialog
        open={scoreTarget !== null}
        onOpenChange={(open) => {
          if (!open) setScoreTarget(null);
        }}
        title={scoreTarget ? `录分 · ${scoreTarget.title}` : "录分"}
        description="选择对局并录入名次与击杀，提交后实时广播。"
        className="max-w-5xl"
      >
        <div className="max-h-[72vh] overflow-y-auto pr-1">
          {scoreTarget ? <ScoreEntryPanel tournament={scoreTarget} /> : null}
        </div>
      </Dialog>

      {/* 波 P16：赛事战队管理弹窗原先嵌在录分 Dialog 里面——录分弹窗关着的时候
          Radix 不渲染子节点，点按钮设了 manage 也永远弹不出来（「点了没反应」）。
          挪到页面根上，和录分弹窗平级，各弹各的。 */}
      <TeamManageDialog
        tournament={manage}
        open={Boolean(manage)}
        onOpenChange={(open) => {
          if (!open) setManage(null);
        }}
      />
    </div>
  );
}
