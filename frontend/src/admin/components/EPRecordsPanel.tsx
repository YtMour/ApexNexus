import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

interface RecordRow {
  id: string;
  userId: string;
  userName: string;
  kind: string;
  reference: string;
  tournamentTitle: string;
  sourceLabel: string;
  reason: string;
  availableDelta: number;
  availableBefore: number;
  availableAfter: number;
  actorName: string;
  createdAt: string;
}

interface AuditTournament {
  tournamentId: string;
  title: string;
  revisions: number;
  entries: number;
  net: number;
  abs: number;
  manualNet: number;
  lastMultiplier: number;
  lastAt: string;
}

interface Audit {
  entries: number;
  settlements: number;
  manual: number;
  netTotal: number;
  absTotal: number;
  tournaments: number;
  matches: number;
  netPerMatch: number;
  byTournament: AuditTournament[];
  topPlayers: { userId: string; name: string; entries: number; net: number }[];
}

const th = "px-3 py-2 text-left font-mono text-[11px] uppercase tracking-[0.12em] text-muted";
const td = "px-3 py-2 text-[12px] text-muted";

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="border border-line/70 bg-panel-2/40 px-4 py-3">
      <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted">{label}</div>
      <div className={cn("mt-1 font-display text-xl font-bold", tone ?? "text-ink")}>{value}</div>
    </div>
  );
}

/** EP 记录子页：全站流水翻查 + 发放量审计（波 P141）。 */
export function EPRecordsPanel() {
  const [q, setQ] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [offset, setOffset] = useState(0);
  const limit = 50;

  const auditQuery = useQuery({
    queryKey: ["admin", "ep", "audit"],
    queryFn: () => api.get<Audit>("/admin/ep/audit"),
    staleTime: 30_000,
  });
  const recordsQuery = useQuery({
    queryKey: ["admin", "ep", "records", submitted, offset],
    queryFn: () =>
      api.get<{ items: RecordRow[]; total: number }>(
        `/admin/ep/records?q=${encodeURIComponent(submitted)}&limit=${limit}&offset=${offset}`,
      ),
    staleTime: 15_000,
  });
  const audit = auditQuery.data;
  const page = recordsQuery.data;

  return (
    <div className="space-y-5 p-5">
      <div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <Stat label="净发放 EP" value={(audit?.netTotal ?? 0).toLocaleString()} />
          <Stat label="流水条数" value={(audit?.entries ?? 0).toLocaleString()} />
          <Stat label="结算场数" value={String(audit?.tournaments ?? 0)} />
          <Stat label="总比赛局数" value={String(audit?.matches ?? 0)} />
          <Stat
            label="每局净发 EP"
            value={(audit?.netPerMatch ?? 0).toFixed(1)}
            tone={audit && audit.netPerMatch > 400 ? "text-ember" : undefined}
          />
          <Stat label="手动补发条数" value={String(audit?.manual ?? 0)} />
        </div>
        <p className="mt-3 text-[11px] leading-relaxed text-muted">
          每局净发 = 净发放 ÷ 总比赛局数。赛点制一场 20 队 × 3 人、第 1 名基础分 360
          起，一场满打满算就是上万 EP——这个数高不等于有 bug，高得没有边际才要看右边每场的账。
        </p>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <div className="border border-line/70">
          <div className="border-b border-line/70 px-4 py-2 font-mono text-[11px] uppercase tracking-[0.14em] text-muted">
            每场赛事的账（按净发排前 20）
          </div>
          <div className="max-h-96 overflow-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-line/70">
                  <th className={th}>赛事</th>
                  <th className={th}>结算次数</th>
                  <th className={th}>人数</th>
                  <th className={th}>净发</th>
                  <th className={th}>倍率</th>
                  <th className={th}>手动</th>
                </tr>
              </thead>
              <tbody>
                {(audit?.byTournament ?? []).map((row) => (
                  <tr key={row.tournamentId} className="border-b border-line/40">
                    <td className={td + " max-w-56 truncate"} title={row.title || row.tournamentId}>
                      {row.title || row.tournamentId.slice(0, 8)}
                    </td>
                    <td className={td}>{row.revisions}</td>
                    <td className={td}>{row.entries}</td>
                    <td className={cn(td, row.net !== row.entries * row.lastMultiplier * 200 && "text-ember")}>
                      {row.net.toLocaleString()}
                    </td>
                    <td className={td}>×{row.lastMultiplier}</td>
                    <td className={td}>{row.manualNet ? row.manualNet.toLocaleString() : "—"}</td>
                  </tr>
                ))}
                {!audit?.byTournament.length ? (
                  <tr>
                    <td className={td} colSpan={6}>还没有结算记录</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>

        <div className="border border-line/70">
          <div className="border-b border-line/70 px-4 py-2 font-mono text-[11px] uppercase tracking-[0.14em] text-muted">
            收 EP 最多的账号
          </div>
          <div className="max-h-96 overflow-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-line/70">
                  <th className={th}>选手</th>
                  <th className={th}>流水条数</th>
                  <th className={th}>净收</th>
                </tr>
              </thead>
              <tbody>
                {(audit?.topPlayers ?? []).map((row) => (
                  <tr key={row.userId} className="border-b border-line/40">
                    <td className={td}>{row.name}</td>
                    <td className={td}>{row.entries}</td>
                    <td className={td + " text-ink"}>{row.net.toLocaleString()}</td>
                  </tr>
                ))}
                {!audit?.topPlayers.length ? (
                  <tr>
                    <td className={td} colSpan={3}>还没有流水</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="border border-line/70">
        <div className="flex flex-wrap items-center gap-3 border-b border-line/70 px-4 py-2">
          <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted">全站流水</span>
          <input
            className="min-w-0 grow border border-line/70 bg-panel-2/40 px-3 py-1.5 text-[12px] text-ink"
            value={q}
            placeholder="玩家名 / 原因 / 赛事名"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                setOffset(0);
                setSubmitted(q);
              }
            }}
          />
          <button
            className="border border-line/70 px-3 py-1.5 text-[12px] text-muted"
            onClick={() => {
              setOffset(0);
              setSubmitted(q);
            }}
          >
            查找
          </button>
          <span className="font-mono text-[11px] text-muted">
            {page ? `${offset + 1}-${Math.min(offset + limit, page.total)} / ${page.total}` : ""}
          </span>
          <button
            className="border border-line/70 px-3 py-1.5 text-[12px] text-muted disabled:opacity-40"
            disabled={offset === 0}
            onClick={() => setOffset(Math.max(0, offset - limit))}
          >
            上页
          </button>
          <button
            className="border border-line/70 px-3 py-1.5 text-[12px] text-muted disabled:opacity-40"
            disabled={!page || offset + limit >= page.total}
            onClick={() => setOffset(offset + limit)}
          >
            下页
          </button>
        </div>
        <div className="max-h-[32rem] overflow-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-line/70">
                <th className={th}>时间</th>
                <th className={th}>选手</th>
                <th className={th}>赛事 / 来源</th>
                <th className={th}>类型</th>
                <th className={th}>操作人</th>
                <th className={th}>变动</th>
                <th className={th}>余额</th>
                <th className={th}>原因</th>
              </tr>
            </thead>
            <tbody>
              {(page?.items ?? []).map((row) => (
                <tr key={row.id} className="border-b border-line/40 align-top">
                  <td className={td + " whitespace-nowrap"}>{formatDateTime(row.createdAt)}</td>
                  <td className={td + " text-ink"}>{row.userName}</td>
                  <td className={td + " max-w-48 truncate"} title={row.tournamentTitle || row.sourceLabel || row.reference}>
                    {row.sourceLabel || (row.kind === "manual" ? "手动发放" : row.reference.slice(0, 8))}
                  </td>
                  <td className={td}>{row.kind === "settlement" ? "结算" : "手动"}</td>
                  <td className={td}>{row.actorName || "—"}</td>
                  <td className={cn(td, row.availableDelta < 0 ? "text-ember" : "text-ok")}>
                    {row.availableDelta > 0 ? "+" : ""}
                    {row.availableDelta.toLocaleString()}
                  </td>
                  <td className={td}>{row.availableAfter.toLocaleString()}</td>
                  <td className={td + " max-w-72"} title={row.reason}>
                    <span className="line-clamp-2">{row.reason}</span>
                  </td>
                </tr>
              ))}
              {!page?.items.length ? (
                <tr>
                  <td className={td} colSpan={8}>没有匹配的流水</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}