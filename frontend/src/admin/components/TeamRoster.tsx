import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ClipboardCheck, RefreshCw, Save, Send } from "lucide-react";
import { toast } from "sonner";

import { TeamLogo } from "@/components/hud";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select } from "@/components/ui/form";
import { api, qk } from "@/lib/api";
import { formatDateTime } from "@/lib/format";

import { fetchAdminRegistrations, Registrations, type AdminRegistrationRow } from "../pages/Registrations";
import { EmptyBlock, ErrorBlock, Panel, SkeletonRows, TableWrap, TD, TH, THead, TR } from "./AdminKit";
import { ReviewBadge, TeamReviewDialog } from "./TeamReviewDialog";
import { CopyRosterButton } from "./CopyRosterButton";
import { CaptainQqGroupField, captainQqGroupField } from "./CaptainQqGroupField";
import type { TourOption } from "./tournamentSelection";

type Roster = {
  version: string;
  eligibleIds: string[];
  selectedIds: string[];
  capacity: number;
  saved: boolean;
  stale: boolean;
  published: boolean;
};

export function TeamRoster({ tournament, canEditGroup, onDirtyChange, changeView }: {
  tournament: TourOption;
  canEditGroup: boolean;
  onDirtyChange: (dirty: boolean) => void;
  changeView: (action: () => void) => void;
}) {
  const cache = useQueryClient();
  const id = tournament.id;
  const endpoint = `/admin/tournaments/${id}/team-roster`;
  const queryKey = ["admin", "team-roster", id] as const;
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [edit, setEdit] = useState<{ ids: Set<string>; version: string }>();
  const [preview, setPreview] = useState<{ previous: string } | null>(null);
  // 波 P115：名单未公布时这张表替掉了 Registrations，报名状态入口跟着丢了——补回来。
  const [reviewRow, setReviewRow] = useState<AdminRegistrationRow | null>(null);
  const groupForm = useForm<{ captainQqGroup: string }>();
  const query = useQuery({
    queryKey,
    queryFn: async () => {
      const [view, { rows }] = await Promise.all([
        api.get<Roster>(endpoint),
        fetchAdminRegistrations(id),
      ]);
      return { view, rows };
    },
    staleTime: 0,
    refetchOnWindowFocus: !edit && !preview,
  });
  const save = useMutation({
    mutationFn: (input: { version: string; selectedIds: string[] }) => api.put<Roster>(endpoint, input),
    onSuccess: (view) => {
      cache.setQueryData<typeof query.data>(queryKey, (prev) => prev && { ...prev, view });
      setEdit(undefined);
      toast.success("名单草稿已保存，尚未通知选手");
    },
    onError: (e) => toast.error(e.message),
  });
  const publish = useMutation({
    mutationFn: (input: { version: string; captainGroup?: { previous: string; number: string } }) =>
      api.post(endpoint + "/publish", input),
    onSuccess: () => {
      setPreview(null);
      toast.success("名单已公布，已向正选和候补发送站内通知");
      for (const key of [queryKey, ["admin", "registrations"], ["admin", "admin-registrations"],
        ["admin", "tournaments"], ["admin", "stats"], ["tournaments"], qk.tournament(id)]) {
        void cache.invalidateQueries({ queryKey: key });
      }
    },
    onError: (e) => {
      void cache.invalidateQueries({ queryKey: ["admin", "tournaments"] });
      toast.error(e.message);
    },
  });
  const saved = query.data?.view.selectedIds ?? [];
  const dirty = !!edit && (edit.ids.size !== saved.length || saved.some((rid) => !edit.ids.has(rid)));
  useEffect(() => {
    if (!dirty) return;
    onDirtyChange(true);
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener("beforeunload", warn);
    return () => {
      onDirtyChange(false);
      window.removeEventListener("beforeunload", warn);
    };
  }, [dirty, onDirtyChange]);

  if (query.isPending) return <SkeletonRows />;
  if (query.isError) return <ErrorBlock title="参赛名单加载失败" message={query.error.message} onRetry={() => void query.refetch()} />;
  const { view, rows } = query.data;
  if (view.published || publish.isSuccess) return <Registrations tournamentId={id} manual />;

  // 以服务端的报名时间顺序为准，搜索和筛选不改变候补顺位或已勾选的队伍。
  const selected = edit?.ids ?? new Set(view.selectedIds);
  const eligible = new Set(view.eligibleIds);
  const starters = view.eligibleIds.filter((rid) => selected.has(rid));
  const waitlist = view.eligibleIds.filter((rid) => !selected.has(rid));
  const positions = new Map(waitlist.map((rid, i) => [rid, i + 1]));
  const byId = new Map(rows.map((row) => [row.id, row]));
  const outdated = (!!edit && edit.version !== view.version) || view.eligibleIds.some((rid) => !byId.has(rid));
  const busy = save.isPending || publish.isPending || query.isFetching;
  const full = starters.length >= view.capacity;
  const tooMany = starters.length > view.capacity;
  const term = search.trim().toLowerCase();
  const visible = rows.filter((r) => r.slot !== "substitute")
    .filter((r) => ["pending", "confirmed", "waitlist"].includes(r.status))
    .filter((r) => filter === "all" || (filter === "selected" ? selected.has(r.id)
      : filter === "waitlist" ? positions.has(r.id) : !eligible.has(r.id)))
    .filter((r) => !term || [r.team?.name, r.team?.tag].some((v) => v?.toLowerCase().includes(term)))
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id));

  function toggle(rid: string) {
    const ids = new Set(selected);
    if (ids.has(rid)) ids.delete(rid);
    else if (eligible.has(rid) && !full) ids.add(rid);
    setEdit({ ids, version: view.version });
  }

  return (
    <Panel>
      <div className="sticky top-14 z-10 lg:top-0 flex flex-wrap items-center justify-between gap-3 border-b border-line bg-panel px-4 py-3 shadow-md">
        <div className="flex flex-wrap items-baseline gap-4 text-sm tabular-nums" role="status">
          <span>正选 <strong className={tooMany ? "text-ember" : "text-ion"}>{starters.length} / {view.capacity}</strong></span>
          <span>候补 <strong>{waitlist.length}</strong></span>
          <span className="text-muted">可选 {eligible.size} 队</span>
          <Badge tone={dirty || view.stale ? "warning" : "muted"}>
            {dirty ? "未保存" : view.stale ? "待复核" : view.saved ? "草稿已保存" : "未公布"}
          </Badge>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => changeView(() => {
            setEdit(undefined);
            void query.refetch();
          })}><RefreshCw size={15} /> 刷新</Button>
          <CopyRosterButton draft teams={starters.map((rid) => byId.get(rid)?.team)}
            disabled={busy || outdated || tooMany} />
          <Button variant="outline" size="sm" disabled={busy || outdated || tooMany || (!dirty && view.saved)}
            onClick={() => save.mutate({ version: view.version, selectedIds: starters })}>
            <Save size={15} /> 保存草稿
          </Button>
          <Button size="sm" disabled={busy || outdated || dirty || !view.saved || !starters.length || tooMany}
            onClick={() => {
              const previous = tournament.captainQqGroup ?? "";
              groupForm.reset({ captainQqGroup: previous });
              setPreview({ previous });
            }}><Send size={15} /> 公布名单</Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
        <Input className="w-full sm:w-56" aria-label="搜索战队" placeholder="搜索战队名或缩写" type="search"
          value={search} onChange={(e) => setSearch(e.target.value)} />
        <Select aria-label="名单筛选" className="w-full sm:w-36" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="all">全部报名</option>
          <option value="selected">已勾选正选</option>
          <option value="waitlist">预计候补</option>
          <option value="blocked">暂不可选</option>
        </Select>
        <p className="flex-1 basis-64 text-xs leading-5 text-muted">
          截止前不限报名，按提交顺序自动占位：前 {view.capacity} 支进正选，其余自动排候补。正选有队被移出、退赛或取消资格，空位按提交顺序自动补满（先递补候补队列，再从池子里补）。默认勾选就是这批，可改；保存草稿不占位，公布后统一通知。
        </p>
      </div>
      {(outdated || view.stale || full) && (
        <p role="status" className="border-b border-line bg-flare/5 px-4 py-2 text-sm text-flare">
          {outdated ? "报名或草稿已变更，请刷新后重新核对。" : view.stale ? "报名或名额已变化，请核对正选和候补并重新保存。"
            : tooMany ? "已超出当前名额，请取消部分勾选。" : "正选已满。要更换战队，请先取消一支正选的勾选。"}
        </p>
      )}
      {!visible.length ? <EmptyBlock title={term || filter !== "all" ? "没有匹配的战队" : "暂无战队报名"} /> : (
        <TableWrap minWidth="min-w-[720px]">
          <THead>
            <TH className="w-16 text-center">正选</TH><TH>战队</TH><TH>审核</TH>
            <TH>预计席位</TH><TH>队均 ELO</TH><TH>报名时间</TH><TH className="w-28 text-right">报名状态</TH>
          </THead>
          <tbody>
            {visible.map((row) => {
              const checked = selected.has(row.id);
              const allowed = eligible.has(row.id);
              const disabled = !allowed || (!checked && full) || busy || !!outdated;
              const team = row.team?.name ?? "未知战队";
              return (
                <TR key={row.id} className={checked ? "bg-ion/5" : undefined}>
                  <TD className="py-0 text-center">
                    <label className={`inline-grid size-11 place-items-center ${disabled ? "cursor-not-allowed" : "cursor-pointer"}`}>
                      <input type="checkbox" aria-label={`正选 · ${team}`} disabled={disabled} checked={checked}
                        onChange={() => toggle(row.id)} className="size-4 cursor-[inherit] accent-ion disabled:opacity-40" />
                    </label>
                  </TD>
                  <TD><div className="flex items-center gap-2"><TeamLogo src={row.team?.logoUrl} name={team} size="xs" />
                    <strong className="break-all text-ink">{team}</strong>
                    {row.team?.tag && <span className="font-mono text-xs text-muted">{row.team.tag}</span>}</div></TD>
                  <TD>{row.reviewStatus ? <ReviewBadge status={row.reviewStatus} /> : allowed ? "免审核" : "待审核"}</TD>
                  <TD>{checked ? <Badge tone="success">正选</Badge> : allowed
                    ? <span className="text-flare">候补 #{positions.get(row.id)}</span> : <span className="text-muted">不可选</span>}</TD>
                  <TD className="tabular-nums">{row.teamAvgElo || "—"}</TD>
                  <TD className="whitespace-nowrap text-muted">{formatDateTime(row.createdAt)}</TD>
                  <TD className="text-right">
                    <Button type="button" size="sm" variant="ghost" className="h-8 gap-1.5 px-2.5 text-ion"
                      title="通过 / 退回修改 / 移出报名 / 取消参赛资格"
                      aria-label={`修改 ${team} 的报名状态`}
                      onClick={() => setReviewRow(row)}>
                      <ClipboardCheck aria-hidden className="size-4" /> 改状态
                    </Button>
                  </TD>
                </TR>
              );
            })}
          </tbody>
        </TableWrap>
      )}
      {preview && (
        <Dialog open title="确认公布名单" description={tournament.title}
          onOpenChange={() => { if (!publish.isPending) setPreview(null); }}
          footer={<>
            <Button variant="ghost" disabled={publish.isPending} onClick={() => setPreview(null)}>返回核对</Button>
            <Button disabled={busy || !!outdated || !view.saved} onClick={groupForm.handleSubmit(({ captainQqGroup }) => {
              publish.mutate({
                version: view.version,
                captainGroup: canEditGroup ? { previous: preview.previous, number: captainQqGroup.trim() } : undefined,
              });
            })}>确认公布并通知</Button>
          </>}>
          <p className="mb-3 text-sm text-muted">
            {starters.length < view.capacity && <span className="text-flare">正选尚有 {view.capacity - starters.length} 个空位。</span>}
            公布后选手可查看名单，正选和候补将收到站内通知。
          </p>
          {canEditGroup && (
            <fieldset disabled={publish.isPending} className="mb-4 border-y border-line py-3">
              <CaptainQqGroupField id="publish-captain-group"
                registration={groupForm.register("captainQqGroup", {
                  validate: (value) => captainQqGroupField.safeParse(value).error?.issues[0]?.message ?? true,
                })}
                error={groupForm.formState.errors.captainQqGroup?.message} />
            </fieldset>
          )}
          <div className="grid max-h-[46dvh] grid-cols-2 gap-4 overflow-y-auto">
            {[starters, waitlist].map((ids, index) => (
              <div key={index}>
                <h3 className="mb-2 font-bold">{index ? "候补" : "正选"} · {ids.length} 队</h3>
                <ol className="space-y-1 text-sm">
                  {ids.map((rid, i) => <li key={rid} className="break-words"><span className="text-muted">{i + 1}. </span>{byId.get(rid)?.team?.name}</li>)}
                </ol>
              </div>
            ))}
          </div>
        </Dialog>
      )}

      <TeamReviewDialog
        scope="admin"
        row={reviewRow}
        team={reviewRow?.team ?? null}
        tournamentTitle={tournament.title}
        tournamentId={id}
        open={Boolean(reviewRow)}
        onOpenChange={(next) => { if (!next) setReviewRow(null); }}
        onDone={() => {
          setReviewRow(null);
          for (const key of [queryKey, ["admin", "registrations"], ["admin", "admin-registrations"],
            ["admin", "tournaments"], ["admin", "stats"]]) {
            void cache.invalidateQueries({ queryKey: key });
          }
        }}
      />
    </Panel>
  );
}
