import { useId, useState, type ReactNode } from "react";
import { useMutation } from "@tanstack/react-query";
import { Ban, CheckCircle2, ChevronDown, MessageSquareText, RotateCcw, UserMinus } from "lucide-react";
import { toast } from "sonner";

import { TeamLogo } from "@/components/hud";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Label, Textarea } from "@/components/ui/form";
import { api } from "@/lib/api";
import { formatDateTime, regStatusLabel, reviewStatusLabel } from "@/lib/format";
import type { RegistrationRosterEntry, RosterVerifyBrief, VerifyStatus } from "@/lib/types";

import { ScreenshotThumb, ScreenshotZoom } from "./PlayerVerificationPanel";
import type { ShotPreview } from "./PlayerVerificationPanel";
import { TeamStatsPanel } from "./TeamStatsPanel";
import { VerifyBadge } from "./verifyStatus";

const REVIEW_TONES: Record<string, "success" | "ion" | "warning"> = {
  pending: "ion",
  approved: "success",
  rejected: "warning",
  info_requested: "warning",
};

/** 审核徽章：空串（本场没开审核闸）显示破折号，不糊一个假状态。 */
export function ReviewBadge({ status }: { status?: string }) {
  if (!status) return <Badge tone="muted">—</Badge>;
  return <Badge tone={REVIEW_TONES[status] ?? "muted"}>{reviewStatusLabel(status)}</Badge>;
}

export function registrationSeatLabel(row: ReviewRegRow) {
  if (row.slot === "substitute" && row.status === "confirmed") return "替补席";
  if (row.status === "pending") return row.reviewStatus && row.reviewStatus !== "approved" ? "未入选" : "待选";
  return regStatusLabel(row.status);
}

/** 审核弹窗需要的行字段：面板的 ManageRegRow 结构兼容，直接传。 */
export interface ReviewRegRow {
  id: string;
  status: string;
  slot?: string;
  createdAt: string;
  contactQq?: string;
  lastRankScreenshotUrl?: string;
  seasonBadges?: string[];
  roster?: RegistrationRosterEntry[];
  reviewStatus?: string;
  reviewNote?: string;
  reviewedAt?: string | null;
  metalExemptionEnabled?: boolean;
  greenExemptionEnabled?: boolean;
  metalAutoApproved?: boolean;
  greenAutoApproved?: boolean;
  manualReviewRequired?: boolean;
  /** 审核材料源（波 L2）：后端随报名行摊平好验证资料快照。 */
  rosterVerifications?: RosterVerifyBrief[];
  team: { id: string; name: string; tag: string; logoUrl: string } | null;
}

// 是否已通过以报名记录为准。选手今天持有免审资格，不能推断当时报名已通过。
export function medalReview(row: ReviewRegRow) {
  if ((!row.metalExemptionEnabled && !row.greenExemptionEnabled) || row.slot === "substitute" ||
      row.status === "withdrawn" || row.status === "disqualified") return null;
  if (row.reviewStatus === "approved" && (row.metalAutoApproved || row.greenAutoApproved)) {
    return { text: row.greenAutoApproved ? "全员绿玩免审" : "报名时全员免审", mixed: false };
  }
  if (row.manualReviewRequired && (row.reviewStatus === "info_requested" || row.reviewStatus === "rejected")) {
    return { text: "重交后需赛管复核", mixed: false };
  }
  if (row.reviewStatus !== "pending") return null;
  if (row.manualReviewRequired) return { text: "退回后重交，需赛管复核", mixed: false };
  const members = row.rosterVerifications ?? [];
  const total = Math.max(members.length, row.roster?.length ?? 0);
  const exempt = members.filter((member) => (member.metalExempt || member.greenExempt) && member.userId).length;
  if (!total) return { text: "阵容待核实，需赛管确认", mixed: false };
  if (total === exempt) return { text: "全员具备免审资格，仍需赛管确认", mixed: false };
  return {
    text: exempt ? `${exempt} 人免审 · ${total - exempt} 人待审` : `${total} 人待审`,
    mixed: exempt > 0,
  };
}

function MemberMaterials({ collapsed, name, children }: { collapsed: boolean; name: string; children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  if (!collapsed) return children;
  return (
    <>
      <Button type="button" size="sm" variant="ghost" className="text-ion"
        aria-expanded={expanded} aria-label={`${name} 免审，${expanded ? "收起" : "查看"}材料`}
        onClick={() => setExpanded(!expanded)}>
        免审 · {expanded ? "收起" : "查看"}材料
        <ChevronDown aria-hidden className={expanded ? "size-4 rotate-180" : "size-4"} />
      </Button>
      {expanded && children}
    </>
  );
}

/** 备注上限：与后端 registrationActionNoteMax 一致。 */
const NOTE_MAX = 120;

export const reviewResult = {
  "review-approve": "审核通过",
  "review-request-info": "已退回修改",
  withdraw: "已移出报名",
  disqualify: "已取消参赛资格",
  /** 波 P115：失效行的唯一出口。恢复与审核走同一个 action 端点。 */
  restore: "已恢复报名",
};

export type ReviewAction = { action: keyof typeof reviewResult; note: string };

const decisions = {
  "review-request-info": {
    label: "退回修改", reason: "修改要求（必填）", prompt: "请说明需要队长修改或补交的材料",
    detail: "队长收到修改要求后，可修改资料并重新提交审核。",
  },
  withdraw: {
    label: "移出报名", reason: "移出说明（可选）", prompt: "例如，队长申请退赛或误报",
    detail: "释放席位并保留记录，报名截止前可重新报名。",
  },
  disqualify: {
    label: "取消参赛资格", reason: "取消资格原因（必填）", prompt: "请说明违反的规则和具体情况",
    detail: "释放席位并保留记录，该队不能再报名本场赛事。",
  },
};

/** 单队与批量共用操作和确认步骤，选择发生变化时由调用方重置。 */
export function ReviewActions({ count, busy, onSubmit }: {
  count?: number;
  busy: boolean;
  onSubmit: (request: ReviewAction) => void;
}) {
  const id = useId();
  const [more, setMore] = useState(false);
  const [action, setAction] = useState<keyof typeof decisions | null>(null);
  const [note, setNote] = useState("");
  const target = count ? `已选 ${count} 支战队` : "";
  const required = action !== "withdraw";
  const decision = action && decisions[action];

  return (
    <fieldset disabled={busy} className="min-w-0 space-y-3 border-t border-line/60 py-3">
      {action && decision ? (
        <>
          <div>
            <p className="text-sm font-semibold text-ink">{decision.label}{target && ` · ${target}`}</p>
            <p className="mt-1 text-xs text-muted">{decision.detail}</p>
          </div>
          <div>
            <Label htmlFor={id}>{decision.reason}</Label>
            <Textarea
              autoFocus id={id} required={required} maxLength={NOTE_MAX} rows={2}
              value={note} onChange={(event) => setNote(event.target.value)}
              placeholder={decision.prompt} aria-describedby={`${id}-hint`}
            />
            <p id={`${id}-hint`} className="mt-1 flex justify-between text-xs text-muted">
              <span>随通知发送给队长</span><span>{note.length} / {NOTE_MAX}</span>
            </p>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => { setAction(null); setNote(""); }}>返回</Button>
            <Button type="button" size="sm" variant={action === "disqualify" ? "danger" : "primary"}
              disabled={required && !note.trim()} onClick={() => onSubmit({ action, note: note.trim() })}>
              确认{decision.label}
            </Button>
          </div>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {target && <span className="text-xs text-muted">{target}</span>}
            <Button type="button" variant="ghost" size="sm" className="mr-auto px-2"
              aria-expanded={more} aria-controls={`${id}-more`} onClick={() => setMore(!more)}>
              更多操作 <ChevronDown className={more ? "h-4 w-4 rotate-180" : "h-4 w-4"} />
            </Button>
            <Button type="button" variant="secondary" size="sm" onClick={() => setAction("review-request-info")}>
              <MessageSquareText className="h-4 w-4" />退回修改
            </Button>
            <Button type="button" size="sm" onClick={() => onSubmit({ action: "review-approve", note: "" })}>
              <CheckCircle2 className="h-4 w-4" />审核通过
            </Button>
          </div>
          <div id={`${id}-more`} hidden={!more}>
            <div className="grid gap-2 sm:grid-cols-2">
              {(["withdraw", "disqualify"] as const).map((value) => (
                <button key={value} type="button" className="border border-line bg-void/30 p-3 text-left hover:border-ember/60"
                  onClick={() => setAction(value)}>
                  <span className="flex items-center gap-2 text-sm font-semibold text-ink">
                    {value === "withdraw" ? <UserMinus className="h-4 w-4" /> : <Ban className="h-4 w-4 text-red-400" />}
                    {decisions[value].label}
                  </span>
                  <span className="mt-1 block text-xs leading-5 text-muted">{decisions[value].detail}</span>
                </button>
              ))}
            </div>
          </div>
        </>
      )}
    </fieldset>
  );
}

export function TeamReviewDialog({
  row,
  team,
  tournamentTitle,
  tournamentId,
  scope,
  open,
  onOpenChange,
  onDone,
}: {
  row: ReviewRegRow | null;
  /** 波 P115：只读 id 与 logoUrl，收宽到 ReviewRegRow 的 team 形状——参赛名单页手上只有 TeamBrief。 */
  team: ReviewRegRow["team"];
  tournamentTitle: string;
  /** 波 P16：赛事 id，战绩面板按它 + 战队 id 拉逐局与个人数据。 */
  tournamentId?: string | null;
  scope: "admin" | "organizer";
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const [zoom, setZoom] = useState<ShotPreview | null>(null);
  const inactive = row?.status === "withdrawn" || row?.status === "disqualified";

  const mutation = useMutation({
    mutationFn: (request: ReviewAction) =>
      api.post<ReviewRegRow>(`/${scope}/registrations/${encodeURIComponent(row?.id ?? "")}/actions`, request),
    onSuccess: (saved, vars) => {
      const awaitingSelection = vars.action === "review-approve" && saved.status === "pending" && saved.slot !== "substitute";
      toast.success(awaitingSelection ? "审核通过，待赛管在「参赛名单」中勾选正选" : reviewResult[vars.action]);
      onOpenChange(false);
      onDone();
    },
    onError: (error) => {
      toast.error((error as Error).message);
    },
  });

  // 材料源（波 L2）：每位上场队员的验证资料快照（两张截图 + 缺项），
  // 与审核管理同一套算法；旧行没有 rosterVerifications 时按阵容快照兜底。
  const medal = row && medalReview(row);
  const briefs = row?.rosterVerifications ?? [];
  const roster = row?.roster ?? [];
  const verifications: RosterVerifyBrief[] = briefs.length >= roster.length
    ? briefs
    : roster.map((entry) => briefs.find((member) => entry.userId && member.userId === entry.userId) ?? {
        userId: entry.userId ?? "",
        username: "",
        nickname: entry.nickname,
        qq: "",
        eaId: entry.eaId,
        avatarUrl: "",
        rankTier: entry.rankTier ?? "",
        rankTierLabel: "",
        rankScreenshotUrl: entry.rankScreenshotUrl,
        historyRankScreenshotUrl: "",
        verifyStatus: "",
        verifyNote: "",
        missingFields: [],
        mercenary: entry.mercenary,
      });
  const toReview = medal?.mixed ? verifications.filter((member) => (!member.metalExempt && !member.greenExempt) || !member.userId) : verifications;
  const missingAll = [...new Set(toReview.flatMap((member) => member.missingFields ?? []))];
  const unverified = medal && (!toReview.length || toReview.some((member) => !member.userId || !member.username));

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="报名审核"
      description={row?.team ? `${row.team.name}${row.team.tag ? ` · ${row.team.tag}` : ""}${tournamentTitle ? ` · ${tournamentTitle}` : ""}` : undefined}
      className="max-w-2xl"
    >
      {row ? (
        <div className="space-y-4">
          <div className="flex items-start gap-3">
            <TeamLogo src={team?.logoUrl ?? row.team?.logoUrl} name={row.team?.name ?? ""} size="lg" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-display text-[15px] font-semibold text-ink">{row.team?.name ?? "——"}</span>
                {row.team?.tag ? (
                  <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted">{row.team.tag}</span>
                ) : null}
                <Badge tone="muted">{registrationSeatLabel(row)}</Badge>
                {!inactive && <ReviewBadge status={row.reviewStatus} />}
                {medal && <span className="text-xs font-medium text-ion">{medal.text}</span>}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 font-mono text-[11px] uppercase tracking-[0.12em] text-muted">
                <span>联系 QQ {row.contactQq || "——"}</span>
                <span>· 报名于 {formatDateTime(row.createdAt)}</span>
                {row.reviewedAt ? <span>· 上次审核 {formatDateTime(row.reviewedAt)}</span> : null}
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                {medal?.mixed && <span className="text-xs text-muted">待审选手材料</span>}
                {unverified && <Badge tone="warning">资料待核实</Badge>}
                {missingAll.length === 0 && !unverified ? (
                  <Badge tone="success">缺项 齐全</Badge>
                ) : (
                  missingAll.map((item) => (
                    <Badge key={item} tone="ember">
                      缺 {item}
                    </Badge>
                  ))
                )}
              </div>
              {row.reviewNote ? (
                <p className="mt-1.5 border border-line/70 bg-void/30 px-2.5 py-1.5 text-[12px] leading-5 text-muted">
                  {inactive ? "处理说明" : "上次审核备注"}：{row.reviewNote}
                </p>
              ) : null}
            </div>
          </div>

          <div>
            <Label>
              上场名单（{verifications.length} 人
              {verifications.filter((member) => member.mercenary).length > 0
                ? ` · 含 ${verifications.filter((member) => member.mercenary).length} 名雇佣兵`
                : ""}{" "}
              · 截图点开放大）
            </Label>
            <ul className="mt-1.5 divide-y divide-line/60 border border-line/70 bg-void/30">
              {verifications.map((member, index) => {
                const name = member.nickname || member.username || "——";
                const collapsed = Boolean(medal?.mixed && member.userId && (member.metalExempt || member.greenExempt));
                return (
                  <li
                    key={member.userId || index}
                    className="flex flex-wrap items-center gap-x-3 gap-y-2 px-2.5 py-2"
                  >
                    <TeamLogo src={member.avatarUrl} name={name} size="xs" />
                    <span className="w-40 min-w-0">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="min-w-0 truncate text-[12px] font-medium text-ink">{name}</span>
                        {member.mercenary ? (
                          <Badge
                            tone="flare"
                            title="雇佣兵临时补位，不占本队固定名额"
                            className="shrink-0"
                          >
                            雇佣兵
                          </Badge>
                        ) : null}
                      </span>
                      <span className="block truncate font-mono text-[10px] uppercase tracking-[0.12em] text-muted">
                        {member.username || member.userId.slice(0, 8) || "——"}
                      </span>
                    </span>
                    <span className="w-24 truncate font-mono text-[11px] text-muted" title={member.eaId}>
                      {member.eaId || "——"}
                    </span>
                    <span className="w-20 truncate font-mono text-[11px] text-muted">{member.qq || "——"}</span>
                    {medal?.mixed && !collapsed && <Badge tone="warning">待审</Badge>}
                    <MemberMaterials name={name} collapsed={collapsed}>
                      <span className="flex items-center gap-1.5">
                        <ScreenshotThumb
                          src={member.rankScreenshotUrl}
                          label="上赛季排位截图"
                          onOpen={() =>
                            setZoom({
                              src: (member.rankScreenshotUrl ?? "").trim(),
                              title: `${name} · 上赛季排位截图`,
                            })
                          }
                        />
                        <ScreenshotThumb
                          src={member.historyRankScreenshotUrl}
                          label="历史段位截图"
                          onOpen={() =>
                            setZoom({
                              src: (member.historyRankScreenshotUrl ?? "").trim(),
                              title: `${name} · 历史段位截图`,
                            })
                          }
                        />
                      </span>
                      {medal && (!member.userId || !member.username) ? (
                        <Badge tone="warning">资料待核实</Badge>
                      ) : (member.missingFields ?? []).length === 0 ? (
                        <Badge tone="success">齐全</Badge>
                      ) : (
                        <span
                          className="font-mono text-[11px] text-ember"
                          title={`还缺：${member.missingFields.join("、")}`}
                        >
                          缺 {member.missingFields.length} 项
                        </span>
                      )}
                      {member.verifyStatus ? (
                        <span className="inline-flex items-center gap-1 text-xs text-muted">
                          {medal && "档案"}<VerifyBadge status={member.verifyStatus as VerifyStatus} />
                        </span>
                      ) : null}
                    </MemberMaterials>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* 波 P16：审核材料下面直接摆战绩——逐局成绩 + 每位队员的出场 / 传奇 / 个人累计。 */}
          <TeamStatsPanel tournamentId={tournamentId} teamId={team?.id ?? null} />

          {inactive ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border border-line/70 bg-void/30 px-3 py-2.5">
              <p className="text-sm text-muted">
                {row.status === "disqualified" ? "该队已被取消参赛资格" : "该队已移出报名"}，恢复后才能重新审核。
              </p>
              <Button type="button" size="sm" variant="outline" className="gap-1.5"
                disabled={mutation.isPending}
                onClick={() => mutation.mutate({ action: "restore", note: "" })}>
                <RotateCcw aria-hidden className="size-4" /> 恢复报名
              </Button>
            </div>
          ) : (
            <ReviewActions key={row.id} busy={mutation.isPending} onSubmit={mutation.mutate} />
          )}
        </div>
      ) : (
        <p className="py-4 text-[12px] text-muted">报名数据加载中…</p>
      )}

      <ScreenshotZoom image={zoom} onClose={() => setZoom(null)} />
    </Dialog>
  );
}
