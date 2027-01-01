/**
 * 杯赛总积分榜 + 晋级操作（波 P121）。
 *
 * 上表是系列总积分榜：一个系列（tournaments.series）下所有场次各跑一遍
 * ComputeStandings，按队跨场累计积分/击杀/最佳名次，再和甲方名单单
 * （cup_entries）按 BuiltTeamID 对齐——没上场的队也占行，台账完整。
 * 下表是逐场视角：选一场赛事看它的单场积分榜，一键把前 4 标成保送。
 *
 * 晋级不建新表：阶段写在名单单上（advance_stage），玩家杯页出 chip。
 */
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trophy } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { api, qk } from "@/lib/api";

import {
  EmptyBlock,
  ErrorBlock,
  PageHeader,
  Panel,
  THead,
  TH,
  TR,
  TD,
  TableWrap,
  Toolbar,
} from "../components/AdminKit";

type CupTRow = {
  rank: number;
  teamId: string;
  name: string;
  tag: string;
  logoUrl: string;
  points: number;
  kills: number;
  rounds: number;
};

type CupTournamentStanding = {
  id: string;
  title: string;
  stage: string;
  status: string;
  startsAt: string;
  rounds: number;
  rows: CupTRow[];
};

type CupPerTournament = { tournamentId: string; title: string; rank: number; points: number; kills: number };

type CupSeriesRow = {
  rank: number;
  teamId: string;
  name: string;
  tag: string;
  logoUrl: string;
  points: number;
  kills: number;
  rounds: number;
  tournaments: number;
  bestRank: number;
  perTournament: CupPerTournament[];
  entryId: string;
  entryStatus: string;
  advanceStage: string;
  advancedAt?: string | null;
};

type CupSeriesStandings = {
  eventKey: string;
  tournaments: CupTournamentStanding[];
  rows: CupSeriesRow[];
  entryTotal: number;
  scoredTeams: number;
};

/** 波 P122 分场：池子 × 场次列。 */
type CupAssignTeam = {
  entryId: string;
  teamId: string;
  name: string;
  tag: string;
  rank: number;
  advanceStage: string;
  captain: string;
  captainUsername: string;
};

type CupAssignTournament = {
  id: string;
  title: string;
  stage: string;
  status: string;
  capacity: number;
  teams: CupAssignTeam[];
};

type CupPoolEntry = {
  entryId: string;
  teamId: string;
  teamName: string;
  tag: string;
  entryStatus: string;
  advanceStage: string;
  captainNick: string;
  captainUsername: string;
  assigned: string[];
};

type CupAssignView = {
  eventKey: string;
  tournaments: CupAssignTournament[];
  pool: CupPoolEntry[];
};

/* ---- 波 P145.7：抽签分房 + 阶段轨道 ---- */

type CupDrawTeam = {
  queue: number;
  entryId: string;
  teamId: string;
  teamName: string;
  tag: string;
  at: string;
  /** 波 P147.6：在报名池里的名额态与审核态——两条线同时看见。 */
  poolSeat?: string;
  poolReview?: string;
};

/** 名额态与审核态的中文短标（抽签面板用）。 */
const SEAT_TEXT: Record<string, string> = {
  pending: "待审",
  confirmed: "正选",
  waitlist: "候补",
  bench: "替补",
  withdrawn: "已退出",
  disqualified: "已取消",
  "": "—",
};

const REVIEW_TEXT: Record<string, string> = {
  approved: "审过",
  pending: "在审",
  info_requested: "补材料",
  rejected: "退回",
  "": "免审",
};

type CupDrawRoomResult = {
  tournamentId: string;
  title: string;
  stage: string;
  day: string;
  capacity: number;
  teams: CupDrawTeam[];
};

type CupDrawResult = {
  eventKey: string;
  /** 抽的是哪一轨（波 P146 起可抽复赛以后）。 */
  track: string;
  dryRun: boolean;
  reset: boolean;
  seed: number;
  queued: number;
  /** 名单单 ∪ 母赛事报名的总数。 */
  queuedEligible: number;
  placed: number;
  removed: number;
  overflow: CupDrawTeam[];
  /** 报名还没 confirmed、这一轮不发房的队（审核闸挡的）。 */
  queueSkipped: { teamName: string; reason: string }[];
  rooms: CupDrawRoomResult[];
};

type CupStageTrack = {
  key: string;
  label: string;
  note: string;
  order: number;
  state: string;
  teams: number;
  firstAt: string;
  lastAt: string;
  rows: { id: string; title: string; stage: string; status: string; startsAt: string }[];
};

type CupStagesView = { eventKey: string; unlock: string; forced: boolean; stages: CupStageTrack[] };

const STAGE_UNLOCK_OPTIONS = [
  { value: "auto", label: "自动（按开赛前 72 小时）" },
  { value: "pool", label: "放到 海选报名" },
  { value: "qual", label: "放到 海选初赛" },
  { value: "rep", label: "放到 海选复赛" },
  { value: "group", label: "放到 胜败分组" },
  { value: "winners", label: "放到 胜者组" },
  { value: "losers", label: "放到 败者组" },
  { value: "final", label: "放到 总决赛" },
];

/** 阶段值 → 中文（与后端 service.CupAdvanceStages 一一对应）。 */
const STAGE_LABELS: Record<string, string> = {
  top4: "海选前4保送",
  wildcard16: "总榜前16补位",
  round2: "海选轮2",
  final40: "40强",
  groupAB: "A/B 分组",
  final20: "决赛20强",
};

function stageLabel(stage: string) {
  return STAGE_LABELS[stage] ?? stage;
}

function StageChip({ stage, muted }: { stage: string; muted?: boolean }) {
  if (!stage) {
    return <span className="text-[12px] text-muted">{muted ? "未晋级" : "—"}</span>;
  }
  return (
    <span className="inline-flex items-center rounded-full border border-cyan-400/40 bg-cyan-400/10 px-2 py-0.5 text-[11px] text-cyan-300">
      {stageLabel(stage)}
    </span>
  );
}

function TeamCell({ name, tag, logoUrl }: { name: string; tag: string; logoUrl: string }) {
  return (
    <div className="flex items-center gap-2">
      {logoUrl ? (
        <img src={logoUrl} alt="" className="size-6 rounded-full border border-line object-cover" />
      ) : (
        <span className="flex size-6 items-center justify-center rounded-full border border-line bg-surface-2 text-[10px] text-muted">
          {(tag || name || "?").slice(0, 2)}
        </span>
      )}
      <span className="truncate font-medium">{name || "—"}</span>
      {tag ? <span className="font-mono text-[11px] text-muted">[{tag}]</span> : null}
    </div>
  );
}

export default function CupStandings() {
  const qc = useQueryClient();
  const [tId, setTId] = useState<string>("");

  const q = useQuery({
    queryKey: qk.admin("cup-standings", "worlds-edge"),
    queryFn: () => api.get<CupSeriesStandings>("/admin/cup-standings?eventKey=worlds-edge"),
  });

  const view = q.data;
  const tournaments = view?.tournaments ?? [];
  const rows = view?.rows ?? [];

  // teamId → entryId：逐场表的「前四保送」按钮要用它把成绩行映射回名单单。
  const entryByTeam = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of rows) if (r.entryId) m.set(r.teamId, r.entryId);
    return m;
  }, [rows]);

  const selected = tournaments.find((t) => t.id === tId) ?? tournaments[0] ?? null;

  const advanceMut = useMutation({
    mutationFn: (body: { ids: string[]; stage: string }) =>
      api.post<{ updated: number }>("/admin/cup-entries/advance", body),
    onSuccess: (r) => {
      toast.success(`已更新 ${r.updated} 条名单单`);
      qc.invalidateQueries({ queryKey: qk.admin("cup-standings") });
      qc.invalidateQueries({ queryKey: qk.admin("cup-entries") });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const top4Mut = useMutation({
    mutationFn: (body: { ids: string[]; stage: string }) =>
      api.post<{ updated: number }>("/admin/cup-entries/advance", body),
    onSuccess: (r) => {
      toast.success(`保送标记完成：${r.updated} 队`);
      qc.invalidateQueries({ queryKey: qk.admin("cup-standings") });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // ── 分场（波 P122）──
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const assignQ = useQuery({
    queryKey: qk.admin("cup-assignments", "worlds-edge"),
    queryFn: () => api.get<CupAssignView>("/admin/cup-assignments?eventKey=worlds-edge"),
  });
  const pickedIds = Object.keys(picked).filter((k) => picked[k]);

  const invalidCup = () => {
    qc.invalidateQueries({ queryKey: qk.admin("cup-assignments") });
    qc.invalidateQueries({ queryKey: qk.admin("cup-standings") });
    qc.invalidateQueries({ queryKey: qk.admin("cup-entries") });
  };

  const assignMut = useMutation({
    mutationFn: (tournamentId: string) =>
      api.post<{ requested: number; assigned: number; skipped: { teamName: string; reason: string }[] }>(
        "/admin/cup-entries/assign",
        { tournamentId, ids: pickedIds },
      ),
    onSuccess: (r) => {
      toast.success(`分场完成：${r.assigned}/${r.requested}`);
      const reasons = (r.skipped ?? []).slice(0, 3).map((x) => `${x.teamName}（${x.reason}）`);
      if (reasons.length) toast.message("有队没进去", { description: reasons.join("；") });
      setPicked({});
      invalidCup();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const unassignMut = useMutation({
    mutationFn: (body: { tournamentId: string; entryId: string }) =>
      api.post<{ removed: number }>("/admin/cup-entries/unassign", {
        tournamentId: body.tournamentId,
        ids: [body.entryId],
      }),
    onSuccess: (r) => {
      toast.success(`撤下 ${r.removed} 队`);
      invalidCup();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const qualMut = useMutation({
    mutationFn: () => api.post<{ top4: number; wildcard16: number }>("/admin/cup-entries/qualifiers?eventKey=worlds-edge"),
    onSuccess: (r) => {
      toast.success(`晋级名单：保送 ${r.top4} 队 + 补位 ${r.wildcard16} 队`);
      invalidCup();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // ── 海选分房抽签（波 P145.7）──
  const [drawResult, setDrawResult] = useState<CupDrawResult | null>(null);
  const drawMut = useMutation({
    mutationFn: (body: { dryRun: boolean; reset: boolean; seed?: number }) =>
      api.post<CupDrawResult>("/admin/cup-entries/draw?eventKey=worlds-edge", body),
    onSuccess: (r) => {
      setDrawResult(r);
      const skipped = (r.queueSkipped ?? []).length
        ? ` · ${r.queueSkipped.length} 队被审核闸挡住`
        : "";
      if (r.dryRun) toast.message(`预览：${r.placed}/${r.queued} 队能进房 · 入队 ${r.queuedEligible}${skipped}`);
      else toast.success(`分房完成：${r.placed} 队落房${r.overflow.length ? ` · 超员 ${r.overflow.length}` : ""}${skipped}`);
      invalidCup();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  // ── 阶段轨道 / 解锁闸 ──
  const stagesQ = useQuery({
    queryKey: qk.admin("cup-stages", "worlds-edge"),
    queryFn: () => api.get<CupStagesView>("/admin/cup-stages?eventKey=worlds-edge"),
  });
  const unlockMut = useMutation({
    mutationFn: (unlock: string) =>
      api.post<{ unlock: string }>("/admin/cup-stages/unlock", { unlock }),
    onSuccess: (r) => {
      toast.success(r.unlock ? `杯页解锁到「${r.unlock}」` : "解锁闸回到自动");
      stagesQ.refetch();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (q.isPending) {
    return (
      <div className="p-6">
        <PageHeader eyebrow="CUP" title="杯赛积分榜" description="系列总榜与逐场晋级操作" />
        <Panel>
          <div className="p-8 text-center text-sm text-muted">加载总积分榜…</div>
        </Panel>
      </div>
    );
  }
  if (q.isError || !view) {
    return (
      <div className="p-6">
        <PageHeader eyebrow="CUP" title="杯赛积分榜" description="系列总榜与逐场晋级操作" />
        <ErrorBlock
          title="总积分榜加载失败"
          message={(q.error as Error)?.message ?? "未知错误"}
          onRetry={() => q.refetch()}
        />
      </div>
    );
  }

  const top4Ids = (selected?.rows ?? [])
    .slice(0, 4)
    .map((r) => entryByTeam.get(r.teamId))
    .filter((x): x is string => Boolean(x));

  return (
    <div className="space-y-6 p-6">
      <PageHeader
        eyebrow="CUP"
        title="杯赛积分榜"
        description={`系列 ${view.eventKey} · ${tournaments.length} 场赛事 · 名单 ${view.entryTotal} 队 · 有成绩 ${view.scoredTeams} 队`}
      />

      {/* ── 总积分榜 ── */}
      <Panel>
        <div className="border-b border-line px-4 py-3 text-sm font-semibold">
          <span className="inline-flex items-center gap-2">
            <Trophy className="size-4 text-amber-300" /> 系列总积分榜
          </span>
          <span className="ml-2 text-[12px] font-normal text-muted">跨场累计，晋级阶段直接改</span>
        </div>
        {rows.length === 0 ? (
          <EmptyBlock title="还没有队伍" hint="先在杯赛名单里导入并开通队伍" />
        ) : (
          <TableWrap>
            <THead>
              
                <TH className="w-12">#</TH>
                <TH>战队</TH>
                <TH className="w-16 text-right">积分</TH>
                <TH className="w-16 text-right">击杀</TH>
                <TH className="w-16 text-right">局数</TH>
                <TH className="w-20 text-right">最佳</TH>
                <TH>逐场</TH>
                <TH className="w-44">晋级阶段</TH>
            </THead>
            <tbody>
              {rows.map((r) => (
                <TR key={r.teamId}>
                  <TD className="font-mono text-muted">{r.rank}</TD>
                  <TD>
                    <TeamCell name={r.name} tag={r.tag} logoUrl={r.logoUrl} />
                  </TD>
                  <TD className="text-right font-mono">{r.points}</TD>
                  <TD className="text-right font-mono">{r.kills}</TD>
                  <TD className="text-right font-mono">{r.rounds}</TD>
                  <TD className="text-right font-mono">{r.bestRank || "—"}</TD>
                  <TD>
                    <div className="flex max-w-[260px] flex-wrap gap-1">
                      {(r.perTournament ?? []).length === 0 ? (
                        <span className="text-[12px] text-muted">未上场</span>
                      ) : (
                        (r.perTournament ?? []).map((p) => (
                          <span
                            key={p.tournamentId}
                            title={`${p.title} · ${p.points} 分 ${p.kills} 杀`}
                            className="inline-flex items-center rounded border border-line bg-surface-2 px-1.5 py-0.5 font-mono text-[11px] text-muted"
                          >
                            {p.rank}
                          </span>
                        ))
                      )}
                    </div>
                  </TD>
                  <TD>
                    {r.entryId ? (
                      <select
                        value={r.advanceStage}
                        disabled={advanceMut.isPending}
                        onChange={(e) => advanceMut.mutate({ ids: [r.entryId], stage: e.target.value })}
                        className="w-full rounded-md border border-line bg-surface-2 px-2 py-1 text-[12px] outline-none focus:border-cyan-400/50"
                      >
                        <option value="">未晋级</option>
                        {Object.entries(STAGE_LABELS).map(([v, label]) => (
                          <option key={v} value={v}>
                            {label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <StageChip stage={r.advanceStage} muted />
                    )}
                  </TD>
                </TR>
              ))}
            </tbody>
          </TableWrap>
        )}
      </Panel>

      {/* ── 逐场 ── */}
      <Panel>
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
          <span className="text-sm font-semibold">逐场积分榜</span>
          <select
            value={selected?.id ?? ""}
            onChange={(e) => setTId(e.target.value)}
            className="rounded-md border border-line bg-surface-2 px-2 py-1 text-[12px] outline-none focus:border-cyan-400/50"
          >
            {tournaments.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
                {t.stage ? ` · ${t.stage}` : ""}
              </option>
            ))}
          </select>
          {selected ? (
            <>
              <span className="text-[12px] text-muted">
                {(selected.rows ?? []).length} 队有成绩 · 已录 {selected.rounds} 轮
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={top4Ids.length === 0 || top4Mut.isPending}
                onClick={() => top4Mut.mutate({ ids: top4Ids, stage: "top4" })}
              >
                前四一键保送
              </Button>
            </>
          ) : null}
        </div>
        {!selected || (selected.rows ?? []).length === 0 ? (
          <EmptyBlock title="这场还没有成绩" hint="裁判录分后这里出单场积分榜" />
        ) : (
          <TableWrap>
            <THead>
              
                <TH className="w-12">#</TH>
                <TH>战队</TH>
                <TH className="w-20 text-right">积分</TH>
                <TH className="w-20 text-right">击杀</TH>
                <TH className="w-20 text-right">局数</TH>
                <TH className="w-40">晋级</TH>
            </THead>
            <tbody>
              {selected.rows.map((r) => {
                const entryId = entryByTeam.get(r.teamId);
                const row = rows.find((x) => x.teamId === r.teamId);
                return (
                  <TR key={r.teamId}>
                    <TD className={`font-mono ${r.rank <= 4 ? "text-cyan-300" : "text-muted"}`}>{r.rank}</TD>
                    <TD>
                      <TeamCell name={r.name} tag={r.tag} logoUrl={r.logoUrl} />
                    </TD>
                    <TD className="text-right font-mono">{r.points}</TD>
                    <TD className="text-right font-mono">{r.kills}</TD>
                    <TD className="text-right font-mono">{r.rounds}</TD>
                    <TD>
                      {entryId ? (
                        <div className="flex items-center gap-2">
                          <StageChip stage={row?.advanceStage ?? ""} muted />
                          {row?.advanceStage !== "top4" ? (
                            <button
                              type="button"
                              disabled={top4Mut.isPending}
                              onClick={() => top4Mut.mutate({ ids: [entryId], stage: "top4" })}
                              className="rounded border border-line px-2 py-0.5 text-[11px] text-muted hover:border-cyan-400/50 hover:text-cyan-300"
                            >
                              保送
                            </button>
                          ) : null}
                        </div>
                      ) : (
                        <span className="text-[12px] text-muted">不在名单</span>
                      )}
                    </TD>
                  </TR>
                );
              })}
            </tbody>
          </TableWrap>
        )}
      </Panel>

      {/* ── 阶段轨道（波 P145.7）── */}
      <Panel>
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
          <span className="text-sm font-semibold">阶段轨道</span>
          <span className="text-[12px] text-muted">
            杯页只展开「进行中 / 已结束」的轨道，下一轨收成一张卡——开赛前 72 小时自动亮
          </span>
          <select
            value={stagesQ.data?.unlock ?? "auto"}
            disabled={unlockMut.isPending}
            onChange={(e) => unlockMut.mutate(e.target.value)}
            className="ml-auto rounded-md border border-line bg-surface-2 px-2 py-1 text-[12px] outline-none focus:border-cyan-400/50"
          >
            {STAGE_UNLOCK_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          {stagesQ.data?.forced ? (
            <span className="text-[11px] text-amber-300">人工闸压过时间推算</span>
          ) : null}
        </div>
        <div className="grid gap-px bg-line/40 md:grid-cols-2 xl:grid-cols-4">
          {(stagesQ.data?.stages ?? []).map((s) => (
            <div key={s.key} className="bg-panel px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-medium">{s.label}</span>
                <span
                  className={`rounded-full border px-1.5 py-0.5 text-[11px] ${
                    s.state === "open"
                      ? "border-cyan-400/40 bg-cyan-400/10 text-cyan-300"
                      : s.state === "done"
                        ? "border-line text-muted"
                        : "border-amber-400/40 bg-amber-400/10 text-amber-300"
                  }`}
                >
                  {s.state === "open" ? "已开放" : s.state === "done" ? "已结束" : "未开放"}
                </span>
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-muted">
                {s.rows.length} 场 · {s.firstAt?.slice(5, 10)} → {s.lastAt?.slice(5, 10)}
              </div>
              <div className="mt-1 text-[11px] leading-relaxed text-muted">{s.note}</div>
            </div>
          ))}
          {(stagesQ.data?.stages ?? []).length === 0 ? (
            <div className="bg-panel px-3 py-6 text-center text-[12px] text-muted">
              系列还没有赛事——先在杯赛管理里生成系列赛事
            </div>
          ) : null}
        </div>
      </Panel>

      {/* ── 海选分房抽签（波 P145.7）── */}
      <Panel>
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
          <span className="text-sm font-semibold">海选分房抽签</span>
          <span className="text-[12px] text-muted">
            队长只报池子，房按<b className="text-ink">报名顺序</b>切天、天内随机落 A/B/C/D
          </span>
          <Button size="sm" variant="outline" disabled={drawMut.isPending} onClick={() => drawMut.mutate({ dryRun: true, reset: drawResult?.reset ?? false })}>
            预览
          </Button>
          <Button size="sm" variant="outline" disabled={drawMut.isPending} onClick={() => drawMut.mutate({ dryRun: false, reset: false })}>
            抽签分房
          </Button>
          <label className="flex items-center gap-1.5 text-[12px] text-muted">
            <input
              type="checkbox"
              checked={drawResult?.reset ?? false}
              onChange={(e) =>
                setDrawResult((prev) => (prev ? { ...prev, reset: e.target.checked } : prev))
              }
            />
            重抽（先撤已分）
          </label>
          {drawResult ? (
            <span className="ml-auto font-mono text-[11px] text-muted">
              队列 {drawResult.queued} · 落房 {drawResult.placed}
              {drawResult.overflow.length ? ` · 超员 ${drawResult.overflow.length}` : ""} · seed {drawResult.seed}
            </span>
          ) : null}
        </div>
        {!drawResult ? (
          <div className="px-4 py-6 text-center text-[12px] text-muted">
            先点「预览」看一遍分房，再点「抽签分房」落库——落库会写 confirmed 报名并在名单单上回写房号
          </div>
        ) : (
          <div className="grid gap-3 p-4 md:grid-cols-2 xl:grid-cols-4">
            {drawResult.rooms.map((r) => (
              <div key={r.tournamentId} className="rounded-lg border border-line">
                <div className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
                  <span className="truncate text-[12px] font-medium">{r.title}</span>
                  <span className="font-mono text-[11px] text-muted">
                    {r.teams.length}/{r.capacity}
                  </span>
                </div>
                <div className="max-h-[220px] overflow-y-auto">
                  {r.teams.map((t) => (
                    <div key={t.teamId} className="flex items-center gap-2 border-b border-line/50 px-3 py-1 text-[12px] last:border-0">
                      <span className="w-8 text-right font-mono text-muted">#{t.queue}</span>
                      <span className="min-w-0 flex-1 truncate">{t.teamName}</span>
                      {t.poolSeat || t.poolReview ? (
                        <span
                          className="shrink-0 font-mono text-[10px] text-muted"
                          title={`报名池：${SEAT_TEXT[t.poolSeat ?? ""] ?? t.poolSeat} · 审核 ${REVIEW_TEXT[t.poolReview ?? ""] ?? t.poolReview}`}
                        >
                          {SEAT_TEXT[t.poolSeat ?? ""] ?? t.poolSeat ?? "—"} / {REVIEW_TEXT[t.poolReview ?? ""] ?? t.poolReview ?? "—"}
                        </span>
                      ) : null}
                      {t.tag ? <span className="font-mono text-[10px] text-muted">{t.tag}</span> : null}
                    </div>
                  ))}
                  {r.teams.length === 0 ? (
                    <div className="px-3 py-4 text-center text-[11px] text-muted">空房</div>
                  ) : null}
                </div>
              </div>
            ))}
            {(drawResult.queueSkipped ?? []).length > 0 ? (
              <div className="rounded-lg border border-line bg-panel-2/40 md:col-span-2">
                <div className="border-b border-line px-3 py-2 text-[12px] font-medium text-muted">
                  没进队列 {drawResult.queueSkipped.length} 队 · 报名还没审核通过
                </div>
                <div className="grid gap-px bg-line/40 sm:grid-cols-2 xl:grid-cols-3">
                  {drawResult.queueSkipped.map((x) => (
                    <div key={x.teamName} className="flex items-center gap-2 bg-panel px-3 py-1.5 text-[12px]">
                      <span className="min-w-0 flex-1 truncate">{x.teamName}</span>
                      <span className="text-[11px] text-amber-300/80">{x.reason}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
            {drawResult.overflow.length > 0 ? (
              <div className="rounded-lg border border-amber-400/40">
                <div className="border-b border-line px-3 py-2 text-[12px] font-medium text-amber-300">
                  超员 {drawResult.overflow.length} 队 · 等外卡
                </div>
                <div className="max-h-[220px] overflow-y-auto">
                  {drawResult.overflow.map((t) => (
                    <div key={t.teamId} className="flex items-center gap-2 border-b border-line/50 px-3 py-1 text-[12px] last:border-0">
                      <span className="w-8 text-right font-mono text-muted">#{t.queue}</span>
                      <span className="min-w-0 flex-1 truncate">{t.teamName}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        )}
      </Panel>

      {/* ── 分场（波 P122）── */}
      <Panel>
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
          <span className="text-sm font-semibold">分场</span>
          <span className="text-[12px] text-muted">勾池子里的队，点场次的「分进场」——分场就是一条 confirmed 报名</span>
          <Button
            size="sm"
            variant="outline"
            disabled={qualMut.isPending}
            onClick={() => qualMut.mutate()}
          >
            生成 80 队名单
          </Button>
          {pickedIds.length > 0 ? (
            <span className="ml-auto text-[12px] text-cyan-300">已勾 {pickedIds.length} 队</span>
          ) : null}
        </div>
        <div className="grid gap-4 p-4 lg:grid-cols-[320px_1fr]">
          {/* 池子 */}
          <div className="rounded-lg border border-line">
            <div className="border-b border-line px-3 py-2 text-[12px] text-muted">
              池子 · 已开通名单单（已分场的勾不动）
            </div>
            <div className="max-h-[430px] overflow-y-auto">
              {(assignQ.data?.pool ?? []).map((e) => (
                <label
                  key={e.entryId}
                  className="flex items-start gap-2 border-b border-line/50 px-3 py-2 text-[12px] last:border-0"
                >
                  <input
                    type="checkbox"
                    checked={!!picked[e.entryId]}
                    disabled={(e.assigned ?? []).length > 0}
                    onChange={(ev) =>
                      setPicked((prev) => ({ ...prev, [e.entryId]: ev.target.checked }))
                    }
                    className="mt-0.5"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{e.teamName}</span>
                    <span className="text-muted">
                      [{e.tag}] 队长 {e.captainUsername || "—"}
                    </span>
                    {e.advanceStage ? (
                      <span className="ml-1 align-middle">
                        <StageChip stage={e.advanceStage} />
                      </span>
                    ) : null}
                    {(e.assigned ?? []).length > 0 ? (
                      <span className="block text-[11px] text-cyan-300/80">在：{e.assigned.join("、")}</span>
                    ) : (
                      <span className="block text-[11px] text-muted">未分场</span>
                    )}
                  </span>
                </label>
              ))}
              {(assignQ.data?.pool ?? []).length === 0 ? (
                <div className="px-3 py-6 text-center text-[12px] text-muted">池子空——先开通名单单</div>
              ) : null}
            </div>
          </div>
          {/* 场次列 */}
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {(assignQ.data?.tournaments ?? []).map((t) => {
              const teams = t.teams ?? [];
              const full = teams.length >= t.capacity;
              return (
                <div key={t.id} className="flex flex-col rounded-lg border border-line">
                  <div className="border-b border-line px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[13px] font-medium">{t.title}</span>
                      <span className={`font-mono text-[11px] ${full ? "text-rose-300" : "text-muted"}`}>
                        {teams.length}/{t.capacity}
                      </span>
                    </div>
                    {t.stage ? <div className="text-[11px] text-muted">{t.stage}</div> : null}
                  </div>
                  <div className="max-h-[300px] min-h-[80px] flex-1 overflow-y-auto">
                    {teams.map((team) => (
                      <div
                        key={team.teamId}
                        className="flex items-center gap-2 border-b border-line/50 px-3 py-1.5 text-[12px] last:border-0"
                      >
                        <span className="w-6 text-right font-mono text-muted">{team.rank || "—"}</span>
                        <span className="min-w-0 flex-1 truncate">{team.name}</span>
                        {team.advanceStage ? <StageChip stage={team.advanceStage} /> : null}
                        {team.entryId ? (
                          <button
                            type="button"
                            disabled={unassignMut.isPending}
                            onClick={() => unassignMut.mutate({ tournamentId: t.id, entryId: team.entryId })}
                            className="rounded border border-line px-1.5 py-0.5 text-[11px] text-muted hover:border-rose-400/50 hover:text-rose-300"
                          >
                            撤
                          </button>
                        ) : null}
                      </div>
                    ))}
                    {teams.length === 0 ? (
                      <div className="px-3 py-6 text-center text-[12px] text-muted">还没分场</div>
                    ) : null}
                  </div>
                  <div className="border-t border-line p-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="w-full"
                      disabled={pickedIds.length === 0 || full || assignMut.isPending}
                      onClick={() => assignMut.mutate(t.id)}
                    >
                      {full ? "已满" : `分进场（${pickedIds.length}）`}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </Panel>
    </div>
  );
}