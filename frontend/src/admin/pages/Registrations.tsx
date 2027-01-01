import { useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ShieldCheck,
  ClipboardCheck,
  Ellipsis,
  ListChecks,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldX,
  Trash2,
  TrendingUp,
  TriangleAlert,
  Undo2,
  UserMinus,
  UsersRound,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { TeamLogo } from "@/components/hud";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Label, Select, Textarea } from "@/components/ui/form";
import { api, qk } from "@/lib/api";
import { formatDateTime, regStatusLabel } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { BulkDeleteResult, TeamBrief } from "@/lib/types";
import { CopyRosterButton } from "../components/CopyRosterButton";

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

/* -------------------------------------------------------------------------- */
/* 类型与常量                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * 后台报名行：后端 AdminRegistrationView 是 RegistrationView 的摊平结果 + 赛事归属，
 * 因此这里既有一份报名资料字段（team / status / createdAt），也有跨赛事查看用的两个赛事字段。
 * status 故意写成 string：后端可能还有历史脏值（空串等），前端要能原样展示而不是崩在类型上。
 */
export interface AdminRegistrationRow {
  reviewStatus?: string;
  slot?: string;
  id: string;
  status: string;
  waitlistPos: number;
  createdAt: string;
  team: TeamBrief | null;
  teamSize?: number;
  tournamentId: string;
  tournamentTitle: string;
  /** 波 P23：队均 ELO（报名阵容上场队员的平均分，0 分回落 2400）。圈名单防炸鱼看它。 */
  teamAvgElo?: number;
  /** 波 P130.4：战队生效中的处罚（警告 / 禁赛）。 */
  activeBan?: { id: string; kind: string; reason: string; until: string | null } | null;
}

/** POST /api/admin/registrations/actions 的回包：逐条执行，失败项单独列出（不影响其它条）。 */
interface BatchActionPayload {
  items?: AdminRegistrationRow[];
  failed?: { id: string; message: string }[];
}

/**
 * 报名动作。波 P147.6 补三个审核口径的动作——后端
 * `registrationBulkAction` 一直认 review-approve / review-reject /
 * review-request-info，前端只登记了名额口径那五个，于是审核队列的批量条
 * 勾了只能做「取消资格 / 移出 / 恢复 / 入选 / 移回池子」，**审不了**。
 * 一杯赛 320 支，逐条点开 TeamReviewDialog 是折磨。
 */
type RegistrationActionKey =
  | "disqualify"
  | "withdraw"
  | "restore"
  | "select"
  | "bench"
  | "review-approve"
  | "review-reject"
  | "review-request-info";

/** 列表、确认弹窗和操作结果共用的文案。 */
const ACTION_META: Record<
  RegistrationActionKey,
  {
    label: string;
    dialogTitle: string;
    /** 这一下会发生什么（名额层面的后果）。 */
    effect: string;
    /** 需要注意的连带影响。 */
    caution: string;
    success: string;
  }
> = {
  disqualify: {
    label: "取消参赛资格",
    dialogTitle: "取消参赛资格",
    effect: "队伍将失去本场参赛资格，无法重新报名本场赛事。",
    caution: "已占用的名额会释放，已有候补将依序递补。队长会收到站内通知。",
    success: "已取消资格",
  },
  withdraw: {
    label: "移出报名",
    dialogTitle: "移出报名名单",
    effect: "保留报名记录。报名开放期间，队长可以重新报名。",
    caution: "已占用的名额会释放，已有候补将依序递补。队长会收到站内通知。",
    success: "已移出报名",
  },
  restore: {
    label: "恢复",
    dialogTitle: "恢复报名",
    effect: "队伍恢复报名。未公布的官方战队赛需由赛管重新确认席位。",
    caution: "恢复后队长会收到站内通知。",
    success: "已恢复报名",
  },
  select: {
    label: "入选名单",
    dialogTitle: "圈进参赛名单",
    effect: "报名转为「已确认」，占用正选名额；名额已满时自动落入候补队列。",
    caution: "队长会收到站内通知；防炸鱼就靠这个——分高得离谱的队先按住不选。",
    success: "已入选名单",
  },
  bench: {
    label: "移回池子",
    dialogTitle: "移回报名池",
    effect: "报名转为「在池子」，释放正选名额；候补第一顺位自动递补。",
    caution: "全队都会收到站内通知；名单已公布的话，之后要重新公布才会更新。",
    success: "已移回池子",
  },
  // ↓ 波 P147.6：审核口径的三个。审核通过只改 reviewStatus 与占位，
  // 正选与否仍由「参赛名单」页签勾——两件事，别在文案里混。
  "review-approve": {
    label: "审核通过",
    dialogTitle: "批量审核通过",
    effect: "审核态改为「已通过」，同时向分配器要位（名额满则落候补）。",
    caution: "通过只是拿到待选资格，正选还要在「参赛名单」里勾选并公布。杯赛的抽签队列看的就是这个审核态。",
    success: "审核通过",
  },
  "review-reject": {
    label: "审核退回",
    dialogTitle: "批量审核退回",
    effect: "审核态改为「被退回」，队长可原地补材料重新提交。",
    caution: "席位保留，不释放给候补。",
    success: "已退回",
  },
  "review-request-info": {
    label: "要补材料",
    dialogTitle: "退回补材料",
    effect: "审核态改为「要补材料」，并给队长发一条带备注的通知。",
    caution: "**备注必填**——告诉队长改什么，没备注后端直接拒。",
    success: "已退回补材料",
  },
};

/** 状态徽章配色：与前台报名列表的语义保持一致（正选绿 / 候补橙 / 处罚红）。 */
const STATUS_TONE: Record<string, BadgeProps["tone"]> = {
  pending: "warning",
  confirmed: "success",
  waitlist: "flare",
  disqualified: "ember",
  withdrawn: "muted",
};

const STATUS_OPTIONS = ["pending", "confirmed", "waitlist", "disqualified", "withdrawn"] as const;

/** 备注上限与后端 registrationActionNoteMax 一致，超了直接不给提交。 */
const NOTE_MAX = 120;

function StatusBadge({ status }: { status: string }) {
  return <Badge tone={STATUS_TONE[status] ?? "default"}>{regStatusLabel(status)}</Badge>;
}

const ACTION_ENABLED: Record<RegistrationActionKey, (status: string) => boolean> = {
  disqualify: (status) => status !== "disqualified",
  withdraw: (status) => status !== "withdrawn" && status !== "disqualified",
  restore: (status) => status === "withdrawn" || status === "disqualified",
  select: (status) => status === "pending" || status === "waitlist",
  bench: (status) => status === "confirmed" || status === "waitlist",
  // 审核三个动作只吃「有效报名」——后端 applyRegistrationReview 的开关也是这三个
  //（pending / confirmed / waitlist），退赛与取消资格的要先恢复。
  "review-approve": (status) => status === "pending" || status === "confirmed" || status === "waitlist",
  "review-reject": (status) => status === "pending" || status === "confirmed" || status === "waitlist",
  "review-request-info": (status) => status === "pending" || status === "confirmed" || status === "waitlist",
};

/* -------------------------------------------------------------------------- */
/* 数据                                                                        */
/* -------------------------------------------------------------------------- */

/** 波 P23：带赛事时的回包还多出公布元信息（公布开关旁的读数）。 */
interface RegistrationsPayload {
  rows: AdminRegistrationRow[];
  published: boolean;
  count: number;
  avgElo: number;
}

export async function fetchAdminRegistrations(tournamentId: string): Promise<RegistrationsPayload> {
  const query = tournamentId ? `?tournamentId=${encodeURIComponent(tournamentId)}` : "";
  const payload = await api.get<
    | { items?: AdminRegistrationRow[]; published?: boolean; count?: number; avgElo?: number }
    | AdminRegistrationRow[]
  >(`/admin/registrations${query}`);
  if (Array.isArray(payload)) {
    return { rows: payload, published: false, count: payload.length, avgElo: 0 };
  }
  return {
    rows: payload?.items ?? [],
    published: payload?.published ?? false,
    count: payload?.count ?? payload?.items?.length ?? 0,
    avgElo: payload?.avgElo ?? 0,
  };
}

/* -------------------------------------------------------------------------- */
/* 确认弹窗                                                                    */
/* -------------------------------------------------------------------------- */

/** 单条和批量共用确认弹窗。选定报名但尚未指定操作时，先展示「更多操作」。 */
function ActionDialog({
  row,
  batch,
  action,
  onChoose,
  onClose,
  onBatchComplete,
  onBusyChange,
}: {
  /** 单条目标（批量模式下为 null）。 */
  row: AdminRegistrationRow | null;
  /** 批量目标：非空即批量模式。 */
  batch: AdminRegistrationRow[];
  action: RegistrationActionKey | null;
  onChoose: (action: RegistrationActionKey) => void;
  onClose: () => void;
  /** 批量成功后回调，页面据此清空选中集合。 */
  onBatchComplete: () => void;
  /** 批量请求进行中时要禁用列表上的一切操作，父组件通过它拿到这个状态。 */
  onBusyChange: (busy: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [note, setNote] = useState("");

  const batchMode = batch.length > 0;
  const open = Boolean(row || batchMode);
  const targets = row ? [row] : batch;
  const bodyRef = useRef<HTMLDivElement>(null);

  // 通用 Dialog 负责 Escape。Tab 在弹窗内循环，关闭后焦点回到操作入口。
  useEffect(() => {
    if (!open) return;
    const trigger = document.activeElement;
    const dialog = bodyRef.current?.closest('[role="dialog"]');
    if (!dialog) return;
    const trapTab = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const controls = dialog.querySelectorAll<HTMLElement>("button:enabled, textarea:enabled");
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (document.activeElement === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };
    document.addEventListener("keydown", trapTab);
    return () => {
      document.removeEventListener("keydown", trapTab);
      if (trigger instanceof HTMLElement) trigger.focus();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const target = bodyRef.current?.querySelector<HTMLElement>("button:enabled, textarea");
    (target ?? bodyRef.current)?.focus();
  }, [open, action]);

  // 每次打开都清空备注，避免把上一支队伍 / 上一批的说明带到下一批身上。
  useEffect(() => {
    if (open) setNote("");
  }, [open]);

  const meta = action ? ACTION_META[action] : null;
  const refreshRegistrations = () => {
    for (const key of ["registrations", "admin-registrations", "team-roster", "tournaments", "stats"]) {
      void queryClient.invalidateQueries({ queryKey: ["admin", key] });
    }
    for (const id of new Set(targets.map((item) => item.tournamentId))) {
      void queryClient.invalidateQueries({ queryKey: qk.tournament(id) });
    }
    void queryClient.invalidateQueries({ queryKey: ["tournaments"] });
  };

  /** 单条：沿用既有的 /:id/actions，行为与之前完全一致。 */
  const mutation = useMutation({
    mutationFn: (vars: { id: string; action: RegistrationActionKey; note: string }) =>
      api.post<AdminRegistrationRow>(`/admin/registrations/${vars.id}/actions`, {
        action: vars.action,
        note: vars.note,
      }),
    onSuccess: (_saved, vars) => {
      toast.success(`${row?.team?.name ?? "该队伍"} ${ACTION_META[vars.action].success}`);
      refreshRegistrations();
      onClose();
    },
    onError: (error) => {
      toast.error((error as Error).message || "操作失败");
    },
  });

  /** 批量：一个请求带 ids 数组，后端逐条判定并回 failed 列表。 */
  const batchMutation = useMutation({
    mutationFn: (vars: { ids: string[]; action: RegistrationActionKey; note: string }) =>
      api.post<BatchActionPayload>("/admin/registrations/actions", {
        ids: vars.ids,
        action: vars.action,
        note: vars.note,
      }),
    onSuccess: (result, vars) => {
      const failed = result?.failed ?? [];
      // 成功条数 = 提交条数 - 失败条数：后端对每条都给了明确结果，不需要再猜。
      const okCount = Math.max(0, vars.ids.length - failed.length);
      if (failed.length === 0) {
        toast.success(`成功 ${okCount} 条 · ${ACTION_META[vars.action].success}`);
      } else {
        const reasons = failed
          .slice(0, 3)
          .map((item) => item.message || "未知原因")
          .join("；");
        toast.error(
          `成功 ${okCount} 条，失败 ${failed.length} 条${reasons ? `：${reasons}` : ""}`,
        );
      }
      refreshRegistrations();
      onBatchComplete();
      onClose();
    },
    onError: (error) => {
      toast.error((error as Error).message || "批量操作失败");
    },
  });

  // 批量 pending 状态上报给页面（表格里的按钮 / 行勾选据此整体禁用）。
  useEffect(() => {
    onBusyChange(batchMutation.isPending);
  }, [batchMutation.isPending, onBusyChange]);

  const pending = mutation.isPending || batchMutation.isPending;
  const overLimit = note.trim().length > NOTE_MAX;
  const reasonRequired = action === "disqualify";
  const invalidNote = overLimit || (reasonRequired && !note.trim());

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !pending) onClose();
      }}
      title={
        batchMode
          ? `${meta?.dialogTitle ?? "更多操作"}（${batch.length} 条）`
          : (meta?.dialogTitle ?? "更多操作")
      }
      description={
        batchMode
          ? `批量调整：共 ${batch.length} 条报名`
          : row
            ? `${row.team?.name ?? "未知战队"} · ${row.tournamentTitle}`
            : undefined
      }
      className="max-w-lg"
      footer={action ? (
        <>
          <Button variant="ghost" type="button" onClick={onClose} disabled={pending}>
            取消
          </Button>
          <Button
            variant={action === "disqualify" ? "danger" : "primary"}
            type="button"
            disabled={pending || invalidNote}
            onClick={() => {
              if (pending || invalidNote) return;
              if (batchMode) {
                batchMutation.mutate({
                  ids: batch.map((item) => item.id),
                  action,
                  note: note.trim(),
                });
                return;
              }
              if (!row) return;
              mutation.mutate({ id: row.id, action, note: note.trim() });
            }}
          >
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ClipboardCheck className="h-4 w-4" />}
            {pending ? "提交中" : `确认${meta?.label ?? "操作"}`}
          </Button>
        </>
      ) : (
        <Button type="button" variant="ghost" onClick={onClose}>取消</Button>
      )}
    >
      {meta ? (
        <div ref={bodyRef} className="space-y-3">
          {batchMode ? (
            <div className="border border-line bg-void/40 px-3 py-2.5">
              <div className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted">
                批量目标
              </div>
              <p className="mt-1 text-[13px] text-ink">
                将对 <span className="font-mono tabular-nums">{batch.length}</span> 条报名执行
                「{meta.label}」
              </p>
              <ul className="mt-2 flex flex-wrap gap-1">
                {batch.slice(0, 6).map((item) => (
                  <li
                    key={item.id}
                    className="border border-line bg-panel px-1.5 py-0.5 font-mono text-[11px] text-muted"
                  >
                    {item.team?.name ?? "未知战队"}
                    {item.tournamentTitle ? ` · ${item.tournamentTitle}` : ""}
                  </li>
                ))}
                {batch.length > 6 ? (
                  <li className="px-1.5 py-0.5 font-mono text-[11px] text-muted">
                    …等 {batch.length} 条
                  </li>
                ) : null}
              </ul>
            </div>
          ) : row ? (
            <div className="flex items-center gap-3 border border-line bg-void/40 px-3 py-2.5">
              <TeamLogo src={row.team?.logoUrl} name={row.team?.name ?? "?"} size="sm" />
              <div className="min-w-0">
                <div className="truncate font-display text-[14px] font-semibold text-ink">
                  {row.team?.name ?? "未知战队"}
                  {row.team?.tag ? (
                    <span className="ml-1.5 font-mono text-[11px] uppercase tracking-[0.14em] text-muted">
                      {row.team.tag}
                    </span>
                  ) : null}
                </div>
                <div className="truncate font-mono text-[11px] uppercase tracking-[0.14em] text-muted">
                  {row.tournamentTitle} · {regStatusLabel(row.status)}
                  {row.status === "waitlist" && row.waitlistPos > 0 ? ` · 第 ${row.waitlistPos} 位` : ""}
                </div>
              </div>
            </div>
          ) : null}

          <div className="space-y-1 border border-line/70 bg-panel-2/40 px-4 py-2.5 text-[12px] leading-relaxed text-muted">
            <p className="text-ink">{meta.effect}</p>
            <p className="flex items-start gap-2">
              <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ember" />
              <span>{meta.caution}</span>
            </p>
          </div>

          <Field>
            <Label htmlFor="registration-note">
              {reasonRequired ? "取消资格原因（必填）" : "给队长的说明（可选）"}
            </Label>
            <Textarea
              id="registration-note"
              value={note}
              required={reasonRequired}
              disabled={pending}
              aria-describedby="registration-note-hint"
              maxLength={NOTE_MAX}
              onChange={(event) => setNote(event.target.value)}
              placeholder={reasonRequired ? "请说明违反的规则和具体情况" : "可填写本次调整的原因"}
              className="min-h-20 text-[13px]"
            />
            <div className="mt-1 flex justify-between font-mono text-[11px] uppercase tracking-[0.14em] text-muted">
              <span id="registration-note-hint">会随站内通知一并发给队长</span>
              <span className={cn("tabular-nums", overLimit ? "text-ember" : "text-muted/70")}>
                {note.trim().length}/{NOTE_MAX}
              </span>
            </div>
          </Field>

          {batchMode ? (
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted/80">
              逐条判定：已经处在目标状态的报名会在结果里单独列出失败原因，不影响其它条。
              本次批量操作会写入审计日志（registration.bulk_action）。
            </p>
          ) : (
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted/80">
              本次操作会写入审计日志（registration.action），可在「审计日志」复查。
            </p>
          )}
        </div>
      ) : (
        <div ref={bodyRef} tabIndex={-1} className="space-y-3">
          {(["withdraw", "disqualify"] as const).map((key) => {
            const blocked = targets.some((item) => !ACTION_ENABLED[key](item.status));
            const Icon = key === "disqualify" ? ShieldX : UserMinus;
            return (
              <div key={key} className="space-y-1.5">
                <Button
                  type="button"
                  variant={key === "disqualify" ? "danger" : "outline"}
                  disabled={blocked}
                  className="h-11 w-full justify-start tracking-normal focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ion"
                  aria-describedby={`registration-${key}-hint`}
                  onClick={() => onChoose(key)}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                  {ACTION_META[key].label}
                </Button>
                <p id={`registration-${key}-hint`} className="text-xs leading-relaxed text-muted">
                  {blocked
                    ? key === "disqualify"
                      ? "所选报名中已有队伍被取消资格，不能重复操作。"
                      : "已移出或已取消资格的队伍不能再次移出。"
                    : ACTION_META[key].effect}
                </p>
              </div>
            );
          })}
        </div>
      )}
    </Dialog>
  );
}

/** 长名单使用固定在底部的批量操作条。 */
function BulkSelectionBar({
  count,
  busy,
  onMore,
  onRestore,
  onEnterRoster,
  onBench,
  onReview,
  onCancel,
}: {
  count: number;
  busy: boolean;
  onMore: () => void;
  onRestore: () => void;
  onEnterRoster?: () => void;
  onBench?: () => void;
  /** 波 P147.6：批量审核通过（打开确认框，可带备注）。 */
  onReview?: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="fixed inset-x-3 bottom-4 z-40 mx-auto flex max-w-4xl flex-wrap items-center gap-x-3 gap-y-2 border border-ember/40 bg-panel/95 px-3.5 py-2.5 shadow-[0_24px_60px_-24px_rgba(0,0,0,0.9)] backdrop-blur">
      <Meta className="flex items-center gap-1.5">
        <ListChecks className="h-3.5 w-3.5 text-ember" />
        已选 <span className="text-ink tabular-nums">{count}</span> 条
      </Meta>
      <div className="ml-auto flex flex-wrap items-center gap-1.5">
        {onEnterRoster && onBench && <>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1 px-2 text-[12px] tracking-[0.06em] text-emerald-400 hover:bg-emerald-400/10"
            onClick={onEnterRoster}
            disabled={busy}
            title={`批量圈进参赛名单（${count} 条）`}
          >
            <TrendingUp className="h-3.5 w-3.5" />
            入选
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1 px-2 text-[12px] tracking-[0.06em] text-flare hover:bg-flare/10"
            onClick={onBench}
            disabled={busy}
            title={`批量移回报名池（${count} 条）`}
          >
            <Undo2 className="h-3.5 w-3.5" />
            移回池子
          </Button>
        </>}
        {onReview ? (
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1 px-2 text-[12px] tracking-[0.06em] text-emerald-400 hover:bg-emerald-400/10"
            onClick={onReview}
            disabled={busy}
            title={`批量审核通过（${count} 条）`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            审核通过
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="sm"
          className="h-7 gap-1 px-2 text-[12px] tracking-[0.06em] text-ion hover:bg-ion/10"
          onClick={onRestore}
          disabled={busy}
          title={`批量恢复报名（${count} 条）`}
        >
          <RotateCcw className="h-3.5 w-3.5" />
          恢复
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className="h-8 gap-1 px-2 text-[12px] tracking-[0.06em] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ion"
          onClick={onMore}
          disabled={busy}
          aria-haspopup="dialog"
          aria-label={`更多操作，已选 ${count} 条报名`}
        >
          <Ellipsis className="h-4 w-4" aria-hidden="true" />
          更多操作
        </Button>
        <Button variant="ghost" size="sm" className="h-7 px-2" onClick={onCancel} disabled={busy}>
          <X className="h-3.5 w-3.5" />
          取消
        </Button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 列表页                                                                      */
/* -------------------------------------------------------------------------- */

export function Registrations({ tournamentId, manual = false }: { tournamentId: string; manual?: boolean }) {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [keyword, setKeyword] = useState("");
  const [pendingRow, setPendingRow] = useState<AdminRegistrationRow | null>(null);
  const [pendingBatch, setPendingBatch] = useState<AdminRegistrationRow[]>([]);
  const [pendingAction, setPendingAction] = useState<RegistrationActionKey | null>(null);
  // 多选集合只存 id：行的数据会随刷新变化，id 才是稳定标识。
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [batchBusy, setBatchBusy] = useState(false);
  const headerCheckboxRef = useRef<HTMLInputElement>(null);
  // 波 P18：分页——旧版整张表一屏全摆，赛事报名一多就滚不到底。
  const [page, setPage] = useState(1);

  // 关键词只在本地过滤，等 300ms 再算，避免每敲一个字就重排整张表。
  useEffect(() => {
    const timer = window.setTimeout(() => setKeyword(search.trim().toLowerCase()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const registrationsQuery = useQuery({
    queryKey: qk.admin("registrations", tournamentId || "none"),
    queryFn: () => fetchAdminRegistrations(tournamentId),
    placeholderData: keepPreviousData,
    enabled: tournamentId !== "",
  });

  const data = registrationsQuery.data;
  const rows = data?.rows ?? [];

  // 波 P23：公布名单开关——published=true 对外露名单+候补，false 回到只露摘要。
  const publishMutation = useMutation({
    mutationFn: (published: boolean) =>
      api.post<{ rosterPublished: boolean }>(
        `/admin/tournaments/${tournamentId}/roster-publish`,
        { published },
      ),
    onSuccess: (_res, published) => {
      toast.success(published ? "名单已公布，对外可见名单与候补" : "已撤回公布，公开侧回到只露摘要");
      void queryClient.invalidateQueries({ queryKey: ["admin", "tournaments"] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "team-roster", tournamentId] });
      void queryClient.invalidateQueries({ queryKey: qk.admin("registrations", tournamentId || "none") });
      void queryClient.invalidateQueries({ queryKey: qk.tournament(tournamentId) });
      void queryClient.invalidateQueries({ queryKey: ["tournaments"] });
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const filtered = useMemo(() => {
    return rows.filter((row) => {
      if (statusFilter !== "all" && row.status !== statusFilter) return false;
      if (!keyword) return true;
      const haystack = [row.team?.name, row.team?.tag, row.tournamentTitle]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(keyword);
    });
  }, [rows, statusFilter, keyword]);

  // 波 P18：分页切片。换赛事回第一页；筛选把行数压少时收敛页码。
  const PAGE_SIZE = 20;
  useEffect(() => {
    setPage(1);
  }, [tournamentId]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);
  const pageRows = useMemo(
    () => filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    [filtered, page],
  );

  // 选中集合始终收敛到「当前可见行」：筛选一变就把看不见的行剔掉，
  // 免得批量操作作用到用户已经看不到的报名上。
  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const visible = new Set(filtered.map((row) => row.id));
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (visible.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [filtered]);

  // 只以可见行为准：这样批量条上的「已选 N 条」永远等于用户眼前勾掉的条数。
  const selectedRows = useMemo(
    () => filtered.filter((row) => selectedIds.has(row.id)),
    [filtered, selectedIds],
  );
  const allSelected = filtered.length > 0 && selectedRows.length === filtered.length;
  const someSelected = selectedRows.length > 0 && !allSelected;

  // checkbox 的 indeterminate 只能走 DOM 属性，React 没有对应 prop。
  useEffect(() => {
    if (headerCheckboxRef.current) headerCheckboxRef.current.indeterminate = someSelected;
  }, [someSelected]);

  const filtersActive = keyword !== "" || statusFilter !== "all";

  const resetFilters = () => {
    setSearch("");
    setStatusFilter("all");
  };

  const toggleRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelected) filtered.forEach((row) => next.delete(row.id));
      else filtered.forEach((row) => next.add(row.id));
      return next;
    });
  };

  const clearSelection = () => setSelectedIds(new Set());

  const openAction = (row: AdminRegistrationRow, action: RegistrationActionKey | null) => {
    setPendingRow(row);
    setPendingBatch([]);
    setPendingAction(action);
  };

  const openBatchAction = (action: RegistrationActionKey | null) => {
    setPendingRow(null);
    setPendingBatch(selectedRows);
    setPendingAction(action);
  };

  const closeAction = () => {
    setPendingRow(null);
    setPendingBatch([]);
    setPendingAction(null);
  };

  const refreshing = registrationsQuery.isFetching;
  const processing = manual && !data?.published;

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="admin / registrations"
        title={processing ? "退赛与资格处理" : "参赛名单"}
        description={processing ? "这里的操作会立即生效。选择正选请前往参赛名单。" : "按赛事查看报名名单，处理违规与退赛，名额自动递补。"}
        actions={
          <>
            {tournamentId !== "" ? (
              <Meta>
                池子 <span className="text-ink">{data?.count ?? 0}</span> 队 · 平均 ELO{" "}
                <span className="text-ink">{data?.avgElo ?? 0}</span> ·{" "}
                <span className={data?.published ? "text-ion" : "text-flare"}>
                  {data?.published ? "名单已公布" : "圈定中"}
                </span>
              </Meta>
            ) : (
              <Meta>
                共 <span className="text-ink">{rows.length}</span> 条 · 正选{" "}
                <span className="text-ink">{rows.filter((row) => row.status === "confirmed").length}</span> ·
                候补 <span className="text-ink">{rows.filter((row) => row.status === "waitlist").length}</span>
              </Meta>
            )}
            {tournamentId && !processing && (
              <CopyRosterButton
                teams={rows.filter((row) => row.status === "confirmed" && row.slot !== "substitute").map((row) => row.team)}
                disabled={refreshing || registrationsQuery.isPlaceholderData || registrationsQuery.isError || batchBusy || publishMutation.isPending}
              />
            )}
            {tournamentId !== "" && (!manual || data?.published) ? (
              <Button
                variant={data?.published ? "outline" : "primary"}
                size="sm"
                onClick={() => publishMutation.mutate(!data?.published)}
                disabled={publishMutation.isPending || batchBusy}
              >
                <TrendingUp className="h-3.5 w-3.5" />
                {data?.published ? "撤回公布" : "公布名单"}
              </Button>
            ) : null}
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                void registrationsQuery.refetch();
              }}
              disabled={refreshing || batchBusy}
            >
              <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
              刷新
            </Button>
          </>
        }
      />

      <Panel>
        <Toolbar>
          <ToolbarField label="状态" htmlFor="reg-status" className="w-36">
            <Select
              id="reg-status"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              className="h-9 text-[13px]"
            >
              <option value="all">全部</option>
              {STATUS_OPTIONS.map((value) => (
                <option key={value} value={value}>
                  {regStatusLabel(value)}
                </option>
              ))}
            </Select>
          </ToolbarField>

          <ToolbarField label="关键词" htmlFor="reg-search" className="min-w-[11rem] flex-1 sm:max-w-xs">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
              <Input
                id="reg-search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="队伍名 / 缩写 / 赛事名"
                aria-label="搜索报名"
                className="h-9 pl-8 text-[13px]"
              />
            </div>
          </ToolbarField>

          {filtersActive ? (
            <Button type="button" variant="ghost" size="sm" onClick={resetFilters}>
              清除筛选
            </Button>
          ) : null}

          <Meta className="ml-auto">
            命中 <span className="text-ink">{filtered.length}</span>
            {keyword ? ` · q=${keyword}` : ""}
          </Meta>
        </Toolbar>

        {/* 批量动作条改到页面底部固定浮条（见 BulkSelectionBar）：长名单翻到第 N 屏也能直接执行 */}

        {registrationsQuery.isError ? (
          <div className="p-2">
            <ErrorBlock
              title="报名列表加载失败"
              message={(registrationsQuery.error as Error)?.message ?? "未知错误"}
              onRetry={() => void registrationsQuery.refetch()}
            />
          </div>
        ) : null}

        {registrationsQuery.isLoading ? (
          <SkeletonRows rows={9} />
        ) : filtered.length === 0 ? (
          <div className="p-3">
            <EmptyBlock
              icon={UsersRound}
              title={filtersActive ? "没有匹配的报名" : "这场比赛还没有报名"}
              hint={
                filtersActive
                  ? "换个关键词，或把赛事 / 状态筛选清掉试试。"
                  : "队长在前台提交报名后，名单会出现在这里。"
              }
              action={
                filtersActive ? (
                  <Button size="sm" variant="outline" onClick={resetFilters}>
                    清除筛选
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <TableWrap minWidth="min-w-[1280px]">
            <THead>
              <TH className="w-10">
                <input
                  ref={headerCheckboxRef}
                  type="checkbox"
                  checked={allSelected}
                  disabled={batchBusy || filtered.length === 0}
                  onChange={toggleAll}
                  aria-label="全选全部筛选结果"
                  className="h-3.5 w-3.5 cursor-pointer accent-ember disabled:cursor-not-allowed disabled:opacity-40"
                />
              </TH>
              <TH className="w-[16%]">队伍</TH>
              <TH className="w-[18%]">赛事</TH>
              <TH className="w-[8rem]">状态</TH>
              <TH className="w-[5rem]">队均 ELO</TH>
              <TH className="w-[5rem]">候补位</TH>
              <TH className="w-[9rem] max-[1365px]:hidden">提交时间</TH>
              <TH className="w-[24rem] text-right">操作</TH>
            </THead>
            <tbody>
              {pageRows.map((row) => (
                <TR key={row.id}>
                  <TD>
                    <input
                      type="checkbox"
                      checked={selectedIds.has(row.id)}
                      disabled={batchBusy}
                      onChange={() => toggleRow(row.id)}
                      aria-label={`选择 ${row.team?.name ?? "该报名"}`}
                      className="h-3.5 w-3.5 cursor-pointer accent-ember disabled:cursor-not-allowed disabled:opacity-40"
                    />
                  </TD>
                  <TD>
                    <div className="flex items-center gap-2">
                      <TeamLogo src={row.team?.logoUrl} name={row.team?.name ?? "?"} size="xs" />
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-ink">
                          {row.team?.name ?? "未知战队"}
                        </span>
                        {row.team?.tag ? (
                          <span className="block font-mono text-[11px] uppercase tracking-[0.14em] text-muted">
                            {row.team.tag}
                          </span>
                        ) : null}
                        {row.activeBan ? (
                          <span
                            className={cn(
                              "mt-0.5 inline-block border px-1.5 py-px font-mono text-[10px]",
                              row.activeBan.kind === "ban"
                                ? "border-danger/50 bg-danger/10 text-danger"
                                : "border-ion/40 bg-ion/10 text-ion",
                            )}
                            title={`生效处罚：${row.activeBan.reason}`}
                          >
                            {row.activeBan.kind === "ban"
                              ? row.activeBan.until
                                ? `禁赛至 ${formatDateTime(row.activeBan.until)}`
                                : "永久禁赛"
                              : "警告"}
                          </span>
                        ) : null}
                      </span>
                    </div>
                  </TD>
                  <TD className="max-w-[16rem]">
                    <a
                      href={`/tournaments/${row.tournamentId}`}
                      target="_blank"
                      rel="noreferrer"
                      className="block truncate text-muted transition-colors hover:text-ember"
                      title={row.tournamentTitle}
                    >
                      {row.tournamentTitle || "——"}
                    </a>
                  </TD>
                  <TD>
                    <StatusBadge status={row.status} />
                  </TD>
                  <TD
                    className="whitespace-nowrap font-mono text-[12px] tabular-nums text-muted"
                    title="报名阵容上场队员的平均 ELO（0 分回落 2400）"
                  >
                    {row.teamAvgElo && row.teamAvgElo > 0 ? row.teamAvgElo : "——"}
                  </TD>
                  <TD className="font-mono text-[12px] tabular-nums text-muted">
                    {row.status === "waitlist" && row.waitlistPos > 0 ? `#${row.waitlistPos}` : "——"}
                  </TD>
                  <TD className="whitespace-nowrap font-mono text-[12px] tabular-nums text-muted max-[1365px]:hidden">
                    {formatDateTime(row.createdAt)}
                  </TD>
                  <TD>
                    <div className="flex flex-wrap items-center justify-end gap-0.5">
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1 px-2 text-[12px] tracking-[0.06em] text-ember hover:bg-ember/10"
                        title={
                          ACTION_ENABLED.disqualify(row.status)
                            ? `取消 ${row.team?.name ?? "该队"} 的报名资格`
                            : "该报名已经是已取消资格状态"
                        }
                        disabled={batchBusy || !ACTION_ENABLED.disqualify(row.status)}
                        onClick={() => openAction(row, "disqualify")}
                      >
                        <ShieldX className="h-3.5 w-3.5" />
                        取消资格
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1 px-2 text-[12px] tracking-[0.06em] text-muted hover:bg-white/5 hover:text-ink"
                        title={
                          ACTION_ENABLED.withdraw(row.status)
                            ? `把 ${row.team?.name ?? "该队"} 移出报名名单`
                            : "该报名已经是已退赛状态"
                        }
                        disabled={batchBusy || !ACTION_ENABLED.withdraw(row.status)}
                        onClick={() => openAction(row, "withdraw")}
                      >
                        <UserMinus className="h-3.5 w-3.5" />
                        移出
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 gap-1 px-2 text-[12px] tracking-[0.06em] text-ion hover:bg-ion/10"
                        title={
                          ACTION_ENABLED.restore(row.status)
                            ? `把 ${row.team?.name ?? "该队"} 恢复到名单`
                            : "只有已移出或已取消资格的报名可以恢复"
                        }
                        disabled={batchBusy || !ACTION_ENABLED.restore(row.status)}
                        onClick={() => openAction(row, "restore")}
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        恢复
                      </Button>
                      {!processing && <>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 gap-1 px-2 text-[12px] tracking-[0.06em] text-emerald-400 hover:bg-emerald-400/10"
                          title={
                            ACTION_ENABLED.select(row.status)
                              ? `把 ${row.team?.name ?? "该队"} 圈进参赛名单`
                              : "只有池子里或候补中的报名可以入选名单"
                          }
                          disabled={batchBusy || !ACTION_ENABLED.select(row.status)}
                          onClick={() => openAction(row, "select")}
                        >
                          <TrendingUp className="h-3.5 w-3.5" />
                          入选
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 gap-1 px-2 text-[12px] tracking-[0.06em] text-flare hover:bg-flare/10"
                          title={
                            ACTION_ENABLED.bench(row.status)
                              ? `把 ${row.team?.name ?? "该队"} 移回报名池`
                              : "只有已确认或候补中的报名可以移回池子"
                          }
                          disabled={batchBusy || !ACTION_ENABLED.bench(row.status)}
                          onClick={() => openAction(row, "bench")}
                        >
                          <Undo2 className="h-3.5 w-3.5" />
                          移回池子
                        </Button>
                      </>}
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-8 gap-1 px-2 text-[12px] tracking-[0.06em] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ion"
                        onClick={() => openAction(row, null)}
                        disabled={batchBusy || row.status === "disqualified"}
                        aria-haspopup="dialog"
                        aria-label={`更多操作，${row.team?.name ?? "该报名"}`}
                      >
                        <Ellipsis className="h-4 w-4" aria-hidden="true" />
                        更多操作
                      </Button>
                    </div>
                  </TD>
                </TR>
              ))}
            </tbody>
          </TableWrap>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-2">
          <Meta>
            {processing ? "勾选仅用于批量处理退赛与资格" : "报名记录"}
            <span className="text-muted/60">· POST /api/admin/registrations/:id/actions</span>
          </Meta>
          <div className="flex items-center gap-3">
            <Meta className="tabular-nums">
              显示 {filtered.length} 条
              {filtered.length !== rows.length ? ` / 共 ${rows.length} 条` : ""}
              {selectedRows.length > 0 ? ` · 已选 ${selectedRows.length}` : ""}
            </Meta>
            {pageCount > 1 ? (
              <span className="flex items-center gap-1.5">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-[12px]"
                  disabled={page <= 1 || batchBusy}
                  onClick={() => setPage((prev) => Math.max(1, prev - 1))}
                >
                  上一页
                </Button>
                <span className="font-mono text-[12px] tabular-nums text-muted">
                  第 {page} / {pageCount} 页
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-[12px]"
                  disabled={page >= pageCount || batchBusy}
                  onClick={() => setPage((prev) => Math.min(pageCount, prev + 1))}
                >
                  下一页
                </Button>
              </span>
            ) : null}
          </div>
        </div>
      </Panel>

      <ActionDialog
        row={pendingRow}
        batch={pendingBatch}
        action={pendingAction}
        onChoose={setPendingAction}
        onClose={closeAction}
        onBatchComplete={clearSelection}
        onBusyChange={setBatchBusy}
      />

      {selectedRows.length > 0 ? (
        <BulkSelectionBar
          count={selectedRows.length}
          busy={batchBusy}
          onMore={() => openBatchAction(null)}
          onRestore={() => openBatchAction("restore")}
          onEnterRoster={processing ? undefined : () => openBatchAction("select")}
          onBench={processing ? undefined : () => openBatchAction("bench")}
          onReview={processing ? undefined : () => openBatchAction("review-approve")}
          onCancel={clearSelection}
        />
      ) : null}
    </div>
  );
}

// 波 P7：报名页并入「赛事战队管理」——命名导出给合并页当标签内容，
// default 留着给可能的外部引用。
export default Registrations;
