import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Select, Textarea } from "@/components/ui/form";
import { laurelDate, laurelKey, type Laurel } from "@/features/medals/laurel";
import { api, qk } from "@/lib/api";
import type { AdminUserRow } from "../pages/Users";
import { EmptyBlock, ErrorBlock, SkeletonRows } from "./AdminKit";

type Participant = {
  userId: string;
  username: string;
  automatic: boolean;
  decision: "auto" | "grant" | "revoke";
  matchNumber?: number;
  note?: string;
};
type EventReview = Laurel & { teamId: string; matchPoint?: boolean; players: Participant[] };
type Player = Pick<AdminUserRow, "id" | "username" | "eaId">;
const defaultNouns = { grant: "补录出场", revoke: "撤销桂冠", reset: "恢复自动判定", toast: "桂冠记录已更新" };
type PanelNouns = typeof defaultNouns;
type Adjustment = { event: EventReview; action: keyof typeof defaultNouns; player?: Participant };
const reviewKey = qk.admin("laurels");

export function LaurelPanel({ filter, nouns }: {
  filter?: (event: EventReview) => boolean;
  nouns?: Partial<PanelNouns>;
} = {}) {
  const word = { ...defaultNouns, ...nouns };
  const [eventId, setEventId] = useState("");
  const [selection, setSelection] = useState<Adjustment | null>(null);
  const query = useQuery({
    queryKey: reviewKey,
    queryFn: () => api.get<{ items: EventReview[] }>("/admin/laurels"),
  });
  if (query.isPending) return <SkeletonRows />;
  if (query.isError) return <ErrorBlock title="桂冠记录加载失败" message={query.error.message} onRetry={() => void query.refetch()} />;
  // 波 P146：勋章管理分栏——桂冠吃积分赛、逐日金翼吃赛点制，同一份 /admin/laurels 按 matchPoint 切。
  const events = (query.data.items ?? []).filter((item) => (filter ? filter(item) : true));
  const event = events.find((item) => item.tournamentId === eventId) ?? events[0];

  return (
    <>
      {!event ? <EmptyBlock title="暂无符合条件的已完赛赛事" /> : (
        <>
          <div className="flex flex-wrap items-center gap-3 border-b border-line p-4 sm:px-5">
            <div className="w-full sm:w-80">
              <Select aria-label="选择已完赛赛事" value={event.tournamentId} onChange={(e) => setEventId(e.target.value)}>
                {events.map((item) => (
                  <option key={item.tournamentId} value={item.tournamentId}>{item.tournamentTitle} · {laurelDate(item.awardedAt)}</option>
                ))}
              </Select>
            </div>
            <p className="flex-1 break-words text-sm text-muted">冠军队　<strong className="text-ink">{event.teamName}</strong></p>
            <Button size="sm" onClick={() => setSelection({ event, action: "grant" })}>{word.grant}</Button>
          </div>
          {!event.players.length && <EmptyBlock title="尚未匹配到出场选手，请核实出场记录后补录" />}
          <ul className="divide-y divide-line">
            {event.players.map((player) => (
              <li key={player.userId} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
                <div className="min-w-0 flex-1 basis-52">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="break-all text-sm text-ink">{player.username}</strong>
                    <Badge>{player.decision === "auto" ? "自动授予" : player.decision === "grant" ? `补录 · 第 ${player.matchNumber} 局` : "已撤销"}</Badge>
                  </div>
                  {player.note && <p className="mt-1 break-words text-xs text-muted">{player.note}</p>}
                </div>
                {player.decision !== "auto" && (
                  <Button size="sm" variant="ghost" onClick={() => setSelection({ event, player, action: "reset" })}>{word.reset}</Button>
                )}
                {player.decision !== "revoke" && (
                  <Button size="sm" variant="ghost" onClick={() => setSelection({ event, player, action: "revoke" })}>{word.revoke}</Button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {selection && <AdjustmentDialog {...selection} nouns={word} close={() => setSelection(null)} />}
    </>
  );
}

function AdjustmentDialog({ event, player, action, close, nouns }: Adjustment & { close: () => void; nouns: PanelNouns }) {
  const cache = useQueryClient();
  const [keyword, setKeyword] = useState("");
  const [chosen, setChosen] = useState<Player>();
  const [round, setRound] = useState(0);
  const [note, setNote] = useState("");
  const term = keyword.trim();
  const users = useQuery({
    queryKey: qk.admin("users", "laurel:" + term),
    enabled: action === "grant" && !!term && !chosen,
    queryFn: () => api.get<{ items: Player[] }>(`/admin/users?limit=10&q=${encodeURIComponent(term)}`),
  });
  const userId = player?.userId ?? chosen?.id;
  const change = useMutation({
    mutationFn: () => api.patch(`/admin/laurels/${event.tournamentId}`, {
      teamId: event.teamId, userId, action, matchNumber: round, note: note.trim(),
    }),
    onSuccess: async () => {
      await Promise.all([
        cache.invalidateQueries({ queryKey: reviewKey }),
        cache.invalidateQueries({ queryKey: laurelKey(userId!) }),
      ]);
      toast.success(nouns.toast);
      close();
    },
    onError: (error) => toast.error(error.message),
  });
  const canSave = userId && note.trim() && (action !== "grant" || round > 0);
  return (
    <Dialog open onOpenChange={() => { if (!change.isPending) close(); }} title={nouns[action]}
      description={`${event.tournamentTitle} · ${event.teamName}`}
      footer={<>
        <Button variant="ghost" disabled={change.isPending} onClick={close}>返回</Button>
        <Button disabled={!canSave || change.isPending} onClick={() => change.mutate()}>确认{nouns[action]}</Button>
      </>}>
      <div className="space-y-4 text-sm">
        {player ? (
          <p className="break-words text-ink">
            {player.username}　{action === "reset" && player.automatic ? "将按出场记录自动获得本场桂冠。" : "将不再显示本场桂冠。"}
          </p>
        ) : (
          <>
            <label className="block space-y-2">
              <span>出场选手</span>
              <Input placeholder="搜索用户名或 EA ID" value={keyword}
                onChange={(e) => { setKeyword(e.target.value); setChosen(undefined); }} />
            </label>
            {term && !chosen && (
              <div className="max-h-40 divide-y divide-line overflow-auto border border-line">
                {users.isPending ? <p className="p-2">搜索中…</p> : users.isError ? <p className="p-2">{users.error.message}</p>
                  : !users.data.items.length ? <p className="p-2">没有匹配的选手</p> : users.data.items.map((u) => {
                    const awarded = event.players.some((p) => p.userId === u.id && p.decision !== "revoke");
                    return (
                      <button key={u.id} type="button" disabled={awarded} onClick={() => { setChosen(u); setKeyword(u.username); }}
                        className="block min-h-11 w-full break-all px-3 text-left hover:bg-ember/10 disabled:opacity-60">
                        {u.username}　{u.eaId}{awarded && " · 已授予"}
                      </button>
                    );
                  })}
              </div>
            )}
            <label className="block space-y-2">
              <span>已核实该选手代表冠军队出场的局次</span>
              <Select value={round} onChange={(e) => setRound(Number(e.target.value))}>
                <option value={0}>请选择实际出场的一局</option>
                {[1,2,3,4,5,6].map((n) => <option key={n} value={n}>第 {n} 局</option>)}
              </Select>
            </label>
          </>
        )}
        <label className="block space-y-2">
          <span>调整原因</span>
          <Textarea maxLength={300} rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="填写核实依据，仅后台可见" />
        </label>
      </div>
    </Dialog>
  );
}
