import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ArrowUpRight, Search } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { forgetID, pendingID, trackID, uncertain, useShopMutation } from "@/features/shop/write";
import { buttonVariants } from "@/components/ui/button";
import { AdminTabs, PageHeader } from "@/admin/components/AdminKit";
import { EPRecordsPanel } from "@/admin/components/EPRecordsPanel";
import { EpOperations } from "./EpOperations";
import { useAuthStore } from "@/store/auth";
import { Modal } from "@/features/shop/Modal";
import { dateOf, ep, shopRequestId } from "@/features/shop/data";
import type { EPIssue, EPPreview, EPWallet } from "@/features/shop/types";

type Contest = { id: string; slug: string; title: string; startsAt: string; revision: number };
const contestRef = (t: Contest) => dateOf(t.startsAt, true) + " · " + (t.slug || t.id);
type Player = { id: string; username: string; nickname?: string };
const input = "min-h-11 min-w-0 border border-line-strong bg-void px-3 py-2 text-sm text-ink";
const btn = "min-h-11 border border-line-strong px-4 text-sm font-semibold hover:bg-panel-2 disabled:opacity-50";
const primary = buttonVariants({ variant: "primary", className: "min-h-11 px-5" });
const signed = (n: number) => (n > 0 ? "+" : "") + ep(n);

function Grid({ cols, children }: { cols: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full whitespace-nowrap text-left text-sm tabular-nums">
        <thead className="bg-panel-2 text-muted">
          <tr>
            {cols.map((c) => (
              <th key={c} className="p-3 font-medium">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line [&_td]:px-3 [&_td]:py-3">{children}</tbody>
      </table>
    </div>
  );
}

const rankRe = /^[1-9][0-9]?$/;

function Settlement() {
  const query = useQueryClient();
  const manager = useAuthStore((s) => s.user?.id);
  const [selected, setSelected] = useState("");
  const [multiplier, setMultiplier] = useState("");
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState<EPPreview>();
  // 波 P128：勾了跳过的出场问题 + 手工补的名次，都进预览 query 和确认载荷。
  const [waived, setWaived] = useState<string[]>([]);
  const [rankDraft, setRankDraft] = useState<Record<string, string>>({});
  const events = useQuery({
    queryKey: ["admin", "ep", "events", manager],
    queryFn: () => api.get<{ items: Contest[] }>("/admin/ep/tournaments"),
  });
  const list = events.data?.items;
  useEffect(() => {
    if (!selected && list?.length) setSelected(list[0].id);
  }, [selected, list]);
  const id = list?.some((t) => t.id === selected) ? selected : "";
  const reviewed = list?.find((t) => t.id === confirm?.tournamentId);
  const rateOK = !multiplier || (+multiplier >= 0.01 && +multiplier <= 100 && /^\d+(\.\d{1,2})?$/.test(multiplier));
  const ranks = Object.fromEntries(
    Object.entries(rankDraft).filter(([, v]) => rankRe.test(v)).map(([k, v]) => [k, Number(v)]),
  );
  const ranksParam = Object.entries(ranks).map(([k, v]) => k + ":" + v).join(",");
  const preview = useQuery({
    queryKey: ["admin", "ep", "preview", manager, id, multiplier, waived.join(","), ranksParam],
    queryFn: () => {
      const qs = new URLSearchParams();
      if (multiplier) qs.set("multiplier", multiplier);
      if (waived.length) qs.set("waive", waived.join(","));
      if (ranksParam) qs.set("ranks", ranksParam);
      const suffix = qs.size ? "?" + qs.toString() : "";
      return api.get<EPPreview>(`/admin/ep/tournaments/${id}/preview${suffix}`);
    },
    enabled: !!id && rateOK,
    retry: false,
  });
  const p = preview.data;
  const custom = !!p && p.defaultMultiplier != null && p.multiplier !== p.defaultMultiplier;
  const reasonNeeded = !!p?.revision || custom || waived.length > 0 || ranksParam !== "";
  const issues = p?.issues ?? [];
  // reward_type 带 key 只是为了按钮定位，不是 waive 的凭据（后端 waive 只在
  // fillRows 的出场问题里消费）——分流时归 blocking，别掉进「跳过」复选框。
  const blocking = issues.filter((i) => !i.key || i.key === "reward_type");
  const waivable = useMemo(() => {
    const seen = new Map<string, EPIssue & { n: number }>();
    for (const i of issues) {
      if (!i.key || i.key === "reward_type") continue;
      const cur = seen.get(i.key);
      if (cur) cur.n += 1;
      else seen.set(i.key, { ...i, n: 1 });
    }
    return [...seen.values()];
  }, [issues]);
  const toggleWaive = (key: string) =>
    setWaived((w) => (w.includes(key) ? w.filter((k) => k !== key) : [...w, key]));
  // 手动发放：跳过或单独补发的人走这条，流水挂赛事名。
  const [gTerm, setGTerm] = useState("");
  const [gKeyword, setGKeyword] = useState("");
  const [gTarget, setGTarget] = useState<Player>();
  const [gDelta, setGDelta] = useState("");
  const [gReason, setGReason] = useState("");
  const [gKey, setGKey] = useState("");
  const gScope = "manual:" + manager + ":" + gTarget?.id;
  const gUsers = useQuery({
    queryKey: ["admin", "ep", "grant-users", manager, gKeyword],
    queryFn: () => api.get<{ items: Player[] }>("/admin/ep/users?q=" + encodeURIComponent(gKeyword)),
    enabled: true,
  });
  const grant = useShopMutation({
    mutationFn: () => {
      trackID(gScope, gKey);
      return api.post("/admin/ep/adjust", {
        userId: gTarget!.id,
        delta: Number(gDelta),
        reason: gReason.trim(),
        requestId: gKey,
        tournamentId: id,
      });
    },
    onSuccess: () => {
      forgetID(gScope, gKey);
      toast.success("手动发放已写入流水");
      setGKey("");
      setGTarget(undefined);
      setGDelta("");
      setGReason("");
      void query.invalidateQueries({ queryKey: ["admin", "ep"] });
      void query.invalidateQueries({ queryKey: ["shop"] });
    },
    onError: (e) => {
      if (!(e instanceof ApiError && e.code === "not_sent")) forgetID(gScope, gKey);
      toast.error(e.message);
    },
  });
  const submit = useShopMutation({
    mutationFn: (snapshot: EPPreview) =>
      api.post<EPPreview>(`/admin/ep/tournaments/${snapshot.tournamentId}/confirm`, {
        // 输入框有值就发原始输入——snapshot 是上一次预览的快照，输入刚改完
        // 预览还没回时拿它会发出旧倍率（波 P130.4 修的就是这个竞态）。
        multiplier: multiplier ? Number(multiplier) : snapshot.multiplier,
        token: snapshot.token,
        reason: reason.trim(),
        waived,
        ranks,
      }),
    onSuccess: () => {
      toast.success("已记录 EP 结算和选手流水");
      setReason("");
      setConfirm(undefined);
      void query.invalidateQueries({ queryKey: ["admin", "ep"] });
      void query.invalidateQueries({ queryKey: ["shop"] });
    },
    onError: (err) => {
      toast.error(uncertain(err) ? "结算回执未收到，请刷新预览核对已发 EP。" : err.message);
      setConfirm(undefined);
      void preview.refetch();
    },
  });
  // P130.1：预览说「未配置 EP 奖励」且还没结算过，直接在这页把奖励方式改成 evo_points——
  // 走赛事 PATCH 现成通路，EP guard、审计、锁都在那条路上。已结算的由后端 409 拦。
  const rewardIssue = issues.find((i) => i.key === "reward_type" || i.text === "这场比赛未配置 EP 奖励");
  const fixableReward = !!p && p.revision === 0 && !!rewardIssue;
  const fixReward = useShopMutation({
    mutationFn: () => api.patch(`/admin/tournaments/${p?.tournamentId}`, { rewardType: "evo_points" }),
    onSuccess: () => {
      toast.success("已设为 EP 奖励，正在重新预览");
      void query.invalidateQueries({ queryKey: ["admin", "ep"] });
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <>
      <div className="flex flex-wrap items-end gap-4 p-5">
        <label className="grid min-w-0 grow gap-2 text-sm">
          已结束的 EP 赛事
          <select
            className={input}
            value={id}
            disabled={!events.data?.items.length}
            onChange={(e) => {
              setSelected(e.target.value);
              setReason("");
              setMultiplier("");
              setWaived([]);
              setRankDraft({});
            }}
          >
            {!events.data?.items.length && <option>{events.isPending ? "正在加载…" : "暂无符合条件的赛事"}</option>}
            {!!list?.length && !id && <option value="">请选择赛事</option>}
            {list?.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title} · {t.revision ? "已结算" : "未结算"} · {contestRef(t)}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-2 text-sm">
          奖励倍率
          <input
            className={input + " w-40"}
            type="number"
            min={0.01}
            max={100}
            step={0.01}
            value={multiplier}
            placeholder={p ? "默认 ×" + p.multiplier : "按赛制"}
            onChange={(e) => setMultiplier(e.target.value)}
          />
        </label>
        <button
          className={btn}
          disabled={!id || !rateOK || preview.isFetching}
          onClick={() => void preview.refetch()}
        >
          刷新预览
        </button>
      </div>
      <div aria-live="polite">
        {!rateOK && <p className="px-5 pb-5 text-warning">倍率需为 0.01 到 100，最多两位小数。</p>}
        {(events.error || preview.error) && (
          <p className="px-5 pb-5 text-warning">{(events.error || preview.error)?.message}</p>
        )}
        {preview.isFetching && <p className="px-5 pb-5 text-muted">正在核对赛果和出场记录…</p>}
      </div>
      {p && (
        <>
          <div className="flex flex-wrap gap-5 border-t border-line p-5">
            {[
              ["实际局数", p.played],
              ["匹配选手", p.rows.length],
              ["倍率 profile", PROFILE_LABELS[p.profile ?? ""] ?? "—"],
              ["本次净变动", signed(p.rows.reduce((sum, r) => sum + r.delta, 0)) + " EP"],
              ["已结算次数", p.revision],
            ].map(([k, v]) => (
              <div className="min-w-28" key={k}>
                <div className="text-sm text-muted">{k}</div>
                <strong className="text-2xl tabular-nums">{v}</strong>
              </div>
            ))}
          </div>
          {p.issues?.length > 0 && (
            <div className="mx-5 mb-4 space-y-2 border-l-2 border-warning bg-panel-2 px-5 py-3 text-sm">
              {blocking.map((i, n) => (
                <p key={"block:" + n} className={"flex flex-wrap items-center gap-3" + (i.warn ? " text-muted" : "")}>
                  {i.text}
                  {i.warn ? (
                    <span className="border border-warning/40 px-1.5 py-px font-mono text-[10px] uppercase tracking-[0.12em] text-warning">
                      提示
                    </span>
                  ) : null}
                  {fixableReward && i === rewardIssue && (
                    <button
                      className={btn}
                      disabled={fixReward.isPending}
                      onClick={() => fixReward.mutate()}
                    >
                      设为 EP 奖励
                    </button>
                  )}
                </p>
              ))}
              {waivable.map((i) => {
                const off = waived.includes(i.key ?? "");
                return (
                  <div key={i.key} className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={off} onChange={() => toggleWaive(i.key ?? "")} />
                      <span className={off ? "text-muted line-through" : ""}>
                        {i.text}
                        {i.n > 1 ? `（×${i.n}）` : ""}
                      </span>
                    </label>
                    {i.key?.startsWith("rank:") && i.teamId && (
                      <label className="flex items-center gap-2 text-muted">
                        或手工补排名
                        <input
                          aria-label={"补 " + i.name + " 的名次"}
                          className={input + " w-20"}
                          inputMode="numeric"
                          value={rankDraft[i.teamId] ?? ""}
                          onChange={(e) => setRankDraft((r) => ({ ...r, [i.teamId!]: e.target.value }))}
                        />
                      </label>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {(p.notes?.length ?? 0) > 0 && (
            <ul className="mx-5 mb-4 list-disc space-y-1 border-l-2 border-line px-7 py-3 text-sm text-muted">
              {(p.notes ?? []).map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          )}
          <Grid cols={["名次", "战队", "选手", "出场", "基础分", "倍率", "应得 EP", "已发 EP", "本次变动"]}>
            {p.rows.map((r, i) => (
              <tr key={r.userId + ":" + i}>
                <td>#{r.rank}</td>
                <td>{r.teamName}</td>
                <td>{r.name}</td>
                <td>
                  {r.games} / {p.played}
                </td>
                <td>{r.base}</td>
                <td>×{p.multiplier}</td>
                <td>{r.points}</td>
                <td>{r.previous}</td>
                <td className="font-bold text-ember">{signed(r.delta)}</td>
              </tr>
            ))}
          </Grid>
          <div className="flex flex-wrap items-end justify-between gap-3 border-t border-line p-5">
            {reasonNeeded && p.canConfirm ? (
              <label className="grid grow gap-2 text-sm">
                {p.revision ? "更正原因" : waived.length > 0 || ranksParam ? "跳过或补排名的原因" : "结算原因"}
                {custom && (
                  <span className="text-warning">
                    本场赛制默认 ×{p.defaultMultiplier}，请确认 ×{p.multiplier} 已向选手公布。
                  </span>
                )}
                <input
                  className={input}
                  maxLength={200}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={p.revision ? "说明赛果或出场记录的变化" : "说明与默认倍率不同的原因，选手可见"}
                />
              </label>
            ) : (
              <p className="text-sm text-muted">
                {p.revision && !p.canConfirm
                  ? "已结算，无可追加的变动。"
                  : "请核对名次、轮换出场和本次变动。确认后永久保留流水。"}
              </p>
            )}
            <button
              className={primary}
              disabled={!p.canConfirm || preview.isFetching || preview.isError || (reasonNeeded && !reason.trim())}
              onClick={() => setConfirm(p)}
            >
              {p.revision ? "确认更正" : "确认发放 EP"}
            </button>
          </div>
          <div className="border-t border-line p-5">
            <h3 className="font-semibold">手动发放</h3>
            <p className="mt-1 text-sm text-muted">
              跳过的人、出场对不上的人从这里补发；流水挂这场赛事的名字，选手在流水里看得到。
            </p>
            <form
              className="mt-3 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                setGKeyword(gTerm.trim());
                setGTarget(undefined);
              }}
            >
              <input
                aria-label="查找手动发放选手"
                className={input + " flex-1"}
                maxLength={64}
                placeholder="账号、昵称或用户 ID"
                value={gTerm}
                onChange={(e) => setGTerm(e.target.value)}
              />
              <button className={btn} type="submit">
                查找
              </button>
            </form>
            {(gUsers.data?.items?.length ?? 0) > 0 && (
              <div className="mt-3 flex flex-wrap gap-2">
                {(gUsers.data?.items ?? []).map((u) => (
                  <button
                    key={u.id}
                    className={btn + (gTarget?.id === u.id ? " border-ember text-ember" : "")}
                    onClick={() => setGTarget(gTarget?.id === u.id ? undefined : u)}
                  >
                    {u.nickname || u.username}
                  </button>
                ))}
              </div>
            )}
            {gUsers.error && <p className="mt-3 text-sm text-warning">{gUsers.error.message}</p>}
            {gTarget && (
              <div className="mt-4 flex flex-wrap items-end gap-3">
                <label className="grid gap-2 text-sm">
                  EP 变动
                  <input
                    className={input + " w-32"}
                    type="number"
                    min={-100000}
                    max={100000}
                    step={1}
                    value={gDelta}
                    onChange={(e) => setGDelta(e.target.value)}
                    placeholder="可为负"
                  />
                </label>
                <label className="grid grow gap-2 text-sm">
                  原因
                  <input
                    className={input}
                    maxLength={200}
                    value={gReason}
                    onChange={(e) => setGReason(e.target.value)}
                    placeholder="1～200 字，选手可见"
                  />
                </label>
                <button
                  className={primary}
                  disabled={grant.isPending || !gDelta || Number(gDelta) === 0 || !gReason.trim() || !id}
                  onClick={() => {
                    setGKey(crypto.randomUUID());
                    grant.mutate();
                  }}
                >
                  {grant.isPending ? "发放中…" : `发放 ${signed(Number(gDelta) || 0)} EP 给 ${gTarget.nickname || gTarget.username}`}
                </button>
              </div>
            )}
          </div>
        </>
      )}
      {confirm && (
        <Modal title="复核 EP 结算" close={() => setConfirm(undefined)} busy={submit.isPending}>
          <h3 className="mt-5 font-semibold">{confirm.title}</h3>
          <p className="mt-1 break-all text-sm text-muted">
            {reviewed ? contestRef(reviewed) : "赛事列表已变更，请关闭后重新核对"}
          </p>
          <p className="my-5 text-sm leading-6">
            倍率 ×{confirm.multiplier}，将变动 {confirm.rows.filter((r) => r.delta).length} 个账户，合计{" "}
            {signed(confirm.rows.reduce((n, r) => n + r.delta, 0))} EP。确认后仅可通过追加流水更正。
          </p>
          {reason && <p className="mb-4 break-words text-sm text-muted">{reason}</p>}
          {(waived.length > 0 || ranksParam !== "") && (
            <p className="mb-4 text-sm text-muted">
              {waived.length > 0 ? `跳过 ${waived.length} 项出场问题，` : ""}
              {ranksParam !== "" ? "手工补了部分队伍的名次。" : ""}确认后仅可通过追加流水更正。
            </p>
          )}
          <button
            className={primary + " w-full"}
            disabled={submit.isPending || !reviewed || p?.token !== confirm.token || preview.isError}
            onClick={() => submit.mutate(confirm)}
          >
            {submit.isPending ? "结算中…" : "提交结算"}
          </button>
        </Modal>
      )}
    </>
  );
}

function Adjustments() {
  const query = useQueryClient();
  const manager = useAuthStore((s) => s.user?.id);
  const [term, setTerm] = useState("");
  const [keyword, setKeyword] = useState("");
  const [target, setTarget] = useState<Player>();
  const [offset, setOffset] = useState(0);
  const [delta, setDelta] = useState("");
  const [reason, setReason] = useState("");
  const [key, setKey] = useState("");
  const scope = "manual:" + manager + ":" + target?.id;
  const outstanding = target ? pendingID(scope) : undefined;
  const users = useQuery({
    queryKey: ["admin", "ep", "users", manager, keyword],
    queryFn: () => api.get<{ items: Player[] }>("/admin/ep/users?q=" + encodeURIComponent(keyword)),
    // 波 P31：空关键词后端回「最近 20 个有 EP 流水的账号」——进页即有数据，
    // 不再是一只等输入的哑盒子。
    enabled: true,
  });
  const history = useQuery({
    queryKey: ["admin", "ep", "wallet", manager, target?.id, offset],
    queryFn: () => api.get<EPWallet>(`/admin/ep/users/${target?.id}?limit=20&offset=${offset}`),
    enabled: !!target,
  });
  const w = history.data;
  const adjust = useShopMutation({
    mutationFn: () => {
      trackID(scope, key);
      return api.post("/admin/ep/adjust", {
        userId: target!.id,
        delta: Number(delta),
        reason: reason.trim(),
        requestId: key,
      });
    },
    onSuccess: () => {
      forgetID(scope, key);
      toast.success("已写入 EP 调整流水");
      setKey("");
      setDelta("");
      setReason("");
      setOffset(0);
      void query.invalidateQueries({ queryKey: ["admin", "ep"] });
      void query.invalidateQueries({ queryKey: ["shop"] });
    },
    onError: (e) => {
      if (uncertain(e)) {
        toast.error("未收到回执，正在核对该账号流水。请勿另行发放。");
        setOffset(0);
        void query.invalidateQueries({ queryKey: ["admin", "ep"] });
        void query.invalidateQueries({ queryKey: ["shop"] });
      } else {
        if (!(e instanceof ApiError && e.code === "not_sent")) forgetID(scope, key);
        toast.error(e.message);
      }
    },
  });
  useEffect(() => {
    if (!outstanding || adjust.isPending) return;
    const entry = w?.items.find((i) => i.kind === "manual" && i.reference === outstanding);
    if (!entry) return;
    forgetID(scope, outstanding);
    setKey("");
    setDelta("");
    setReason("");
    toast.success("已在流水中核实上次调整 " + signed(entry.availableDelta) + " EP，未重复发放。");
  }, [scope, outstanding, w, adjust.isPending]);
  return (
    <div className="space-y-5 p-5">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setKeyword(term.trim());
          setTarget(undefined);
        }}
      >
        <input
          aria-label="查找选手"
          className={input + " flex-1"}
          maxLength={64}
          placeholder="账号、昵称或用户 ID"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
        />
        <button className={btn + " inline-flex items-center gap-2"} type="submit">
          <Search size={15} />
          查找
        </button>
      </form>
      {users.error && <p>{users.error.message}</p>}
      {!target && users.data && (
        <div className="grid gap-2 sm:grid-cols-2">
          {!(users.data.items ?? []).length && <p>没有匹配的选手</p>}
          {(users.data.items ?? []).length === 20 && (
            <p className="col-span-full text-sm text-muted">仅显示前 20 人，请输入完整账号或用户 ID 精确查找。</p>
          )}
          {(users.data.items ?? []).map((u) => (
            <button
              className={btn + " break-all text-left"}
              key={u.id}
              onClick={() => {
                setTarget(u);
                setOffset(0);
                setDelta("");
                setReason("");
              }}
            >
              {u.nickname || u.username} · @{u.username}
            </button>
          ))}
        </div>
      )}
      {history.error && <p>{history.error.message}</p>}
      {target && w && (
        <>
          <div className="break-words border-l-2 border-ember pl-4">
            <h3 className="text-lg font-bold">
              {target.nickname || target.username} · @{target.username}
            </h3>
            <p className="break-all font-mono text-xs text-muted">{target.id}</p>
            <p className="text-sm text-muted">
              可用 {ep(w.available)} EP　冻结 {ep(w.frozen)} EP
            </p>
          </div>
          {outstanding && !adjust.isPending && (
            <p className="text-sm text-warning">上次调整的回执待核实。请查看流水，重试会沿用原请求编号。</p>
          )}
          <form
            className="flex flex-wrap gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              setKey(pendingID(scope) || shopRequestId());
            }}
          >
            <input
              type="number"
              aria-label="调整数量"
              className={input + " w-52"}
              required
              step="1"
              placeholder="正数发放，负数扣回"
              value={delta}
              onChange={(e) => setDelta(e.target.value)}
            />
            <input
              className={input + " grow"}
              aria-label="调整原因"
              required
              maxLength={200}
              placeholder="必填原因，选手可见"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <button
              disabled={
                !Number.isSafeInteger(Number(delta)) ||
                !+delta ||
                !reason.trim() ||
                w.available + Number(delta) < 0 ||
                history.isFetching ||
                history.isError
              }
              className={primary}
            >
              复核调整
            </button>
          </form>
          <Grid cols={["时间", "原因", "可用变动", "冻结变动", "可用余额", "操作人 ID", "流水编号"]}>
            {w.items.map((i) => (
              <tr key={i.id}>
                <td>{dateOf(i.createdAt, true)}</td>
                <td className="max-w-72 !whitespace-normal break-words">{i.reason}</td>
                <td>{signed(i.availableDelta)}</td>
                <td>{signed(i.frozenDelta)}</td>
                <td>{ep(i.availableAfter)}</td>
                <td>{i.actorId || "系统"}</td>
                <td>{i.id}</td>
              </tr>
            ))}
          </Grid>
          {w.total > 20 && (
            <div className="flex gap-3">
              <button className={btn} disabled={!offset} onClick={() => setOffset(offset - 20)}>
                上一页
              </button>
              <button className={btn} disabled={offset + 20 >= w.total} onClick={() => setOffset(offset + 20)}>
                下一页
              </button>
            </div>
          )}
          {key && (
            <Modal title="确认调整 EP" close={() => setKey("")} busy={adjust.isPending}>
              <p className="mt-4 break-words">
                @{target.username}　{signed(+delta)} EP
              </p>
              <p className="my-4 break-words text-sm text-muted">{reason}</p>
              {outstanding && !adjust.isPending && (
                <p role="alert" className="mb-4 text-sm text-warning">
                  未收到回执。请先核对流水，使用同一编号重试只会入账一次。
                </p>
              )}
              <button className={primary + " w-full"} disabled={adjust.isPending} onClick={() => adjust.mutate()}>
                确认并记录
              </button>
            </Modal>
          )}
        </>
      )}
    </div>
  );
}

const PROFILE_LABELS: Record<string, string> = {
  regular: "常规赛",
  match_point: "常规赛赛点制",
  metal: "金属杯",
  metal_match_point: "金属杯赛点制",
};

interface EPSettingView {
  id: number;
  bases: number[];
  familyBases?: Record<string, number[]>;
  multipliers: Record<string, number>;
  updatedAt: string;
  updatedBy: string;
}

/** 结算设置（波 P126 四张表，P129 改「常规赛 1× + 倍率」）：只编辑常规赛九段
 *  基础分与三个倍率，其余三张表按 常规赛 × 倍率（四舍五入）自动算出，保存时
 *  仍摊平写进 familyBases——结算引擎读的还是四张表，一行没动。
 *
 *  旧行兼容：有 familyBases 时拿常规赛行当底、首档反推倍率（192/240=0.8 这种
 *  整除反推无漂移）；没有时拿 bases 当底、存量倍率照用。单场临时覆盖仍走结算页
 *  的倍率输入。金属杯的识别看赛事的「金属杯免审」开关。 */
const RATIO_PROFILES = ["match_point", "metal", "metal_match_point"] as const;

function SettlementSettings() {
  const query = useQueryClient();
  const manager = useAuthStore((s) => s.user?.id);
  const loaded = useQuery({
    queryKey: ["admin", "ep", "settings", manager],
    queryFn: () => api.get<{ setting: EPSettingView }>(`/admin/ep/settings`),
  });
  const s = loaded.data?.setting;
  const [base, setBase] = useState<string[]>([]);
  const [mults, setMults] = useState<Record<string, string>>({});
  const seed = useMemo(() => {
    if (!s) return null;
    const baseRow = s.familyBases?.regular?.length === 9 ? s.familyBases.regular : s.bases;
    const next: Record<string, string> = { regular: "1" };
    for (const key of RATIO_PROFILES) {
      const stored = s.familyBases?.[key];
      const raw = stored?.length === 9 && baseRow[0] ? stored[0] / baseRow[0] : s.multipliers[key] ?? 1;
      next[key] = String(Math.round(raw * 100) / 100);
    }
    return { base: baseRow.map(String), mults: next };
  }, [s]);
  useEffect(() => {
    if (!seed) return;
    setBase(seed.base);
    setMults(seed.mults);
  }, [seed]);
  /** 三张倍率表 = 常规赛逐档 × 倍率，四舍五入；保存时就是写库的 familyBases。 */
  const computed = useMemo(() => {
    const nums = base.map((v) => Math.round(Number(v) || 0));
    const out: Record<string, number[]> = { regular: nums };
    for (const key of RATIO_PROFILES) {
      const m = Number(mults[key] ?? 1) || 1;
      out[key] = nums.map((v) => Math.round(v * m));
    }
    return out;
  }, [base, mults]);
  const dirty =
    !!seed &&
    (base.some((v, i) => v !== seed.base[i]) ||
      RATIO_PROFILES.some((k) => (mults[k] ?? "1") !== seed.mults[k]));
  const save = useShopMutation({
    mutationFn: () =>
      api.put<{ setting: EPSettingView }>(`/admin/ep/settings`, {
        bases: base.map(Number),
        familyBases: computed,
        multipliers: {
          regular: 1,
          ...Object.fromEntries(RATIO_PROFILES.map((k) => [k, Number(mults[k] ?? 1)])),
        },
      }),
    onSuccess: () => {
      toast.success("EP 结算参数已保存，下一场预览生效");
      void query.invalidateQueries({ queryKey: ["admin", "ep"] });
    },
    onError: (err) => toast.error(err.message),
  });
  if (loaded.isPending) return <div className="p-5 text-sm text-muted">正在读取参数…</div>;
  if (loaded.error) return <div className="p-5 text-sm text-warning">{loaded.error.message}</div>;
  if (!s || !seed) return null;
  const bandLabels = ["第 1", "第 2", "第 3", "第 4", "第 5", "第 6–7", "第 8–10", "第 11–15", "第 16–20+"];
  return (
    <div className="space-y-6 p-5">
      <div>
        <h3 className="font-semibold">名次段基础分（常规赛 1×，其余按倍率自动算）</h3>
        <p className="mt-1 text-sm text-muted">
          只编辑常规赛一行；其余三张表 = 常规赛 × 倍率（四舍五入），灰格是算出来的结果。
          单场临时覆盖仍走结算页的倍率输入。金属杯的识别看赛事的「金属杯免审」开关。
        </p>
        <div className="mt-3 space-y-3">
          <div className="grid gap-2 border border-line bg-panel-2 p-3 lg:grid-cols-[8rem_1fr_6rem]">
            <div className="self-center text-sm font-semibold">
              {PROFILE_LABELS.regular}
              <span className="ml-1.5 font-mono text-[11px] text-muted">1×</span>
            </div>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-9">
              {bandLabels.map((band, i) => (
                <label key={band} className="grid gap-1 text-xs">
                  <span className="text-muted">{band}</span>
                  <input
                    aria-label={PROFILE_LABELS.regular + " " + band}
                    className={input}
                    type="number"
                    min={1}
                    max={100000}
                    value={base[i] ?? ""}
                    onChange={(e) => setBase((b) => b.map((v, j) => (j === i ? e.target.value : v)))}
                  />
                </label>
              ))}
            </div>
            <div className="self-center text-right font-mono text-[11px] text-muted">基准 1×</div>
          </div>
          {RATIO_PROFILES.map((key) => (
            <div key={key} className="grid gap-2 border border-line bg-panel-2 p-3 lg:grid-cols-[8rem_1fr_6rem]">
              <div className="self-center text-sm font-semibold">{PROFILE_LABELS[key]}</div>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-9">
                {bandLabels.map((band, i) => (
                  <div key={band} className="grid gap-1 text-xs">
                    <span className="text-muted">{band}</span>
                    <span className="flex h-9 items-center border border-line/60 bg-void/30 px-2 font-mono text-[12px] tabular-nums text-muted">
                      {computed[key]?.[i] ?? 0}
                    </span>
                  </div>
                ))}
              </div>
              <label className="grid gap-1 text-xs">
                <span className="text-muted">倍率</span>
                <input
                  aria-label={PROFILE_LABELS[key] + " 倍率"}
                  className={input}
                  type="number"
                  min={0.01}
                  max={100}
                  step={0.01}
                  value={mults[key] ?? ""}
                  onChange={(e) => setMults((m) => ({ ...m, [key]: e.target.value }))}
                />
              </label>
            </div>
          ))}
        </div>
      </div>
      <div className="flex items-center gap-3 border-t border-line pt-4">
        <button
          className={primary}
          disabled={!dirty || save.isPending}
          onClick={() => save.mutate()}
        >
          {save.isPending ? "保存中…" : "保存参数"}
        </button>
        {dirty && <span className="text-sm text-warning">有未保存的改动。</span>}
        <span className="text-sm text-muted">
          上次更新：{s.updatedAt ? new Date(s.updatedAt).toLocaleString("zh-CN") : "默认值（尚未保存过）"}
        </span>
      </div>
    </div>
  );
}

export default function EpAdmin() {
  const [tab, setTab] = useState("赛事结算");
  const id = useAuthStore((s) => s.user?.id);
  return (
    <section className="space-y-5">
      <PageHeader
        eyebrow="EVO CUP / EVO POINTS"
        title="EP 结算"
        actions={
          <Link to="/store" className={buttonVariants({ variant: "outline", size: "sm" })}>
            查看商城 <ArrowUpRight size={15} />
          </Link>
        }
      />
      <AdminTabs<string>
        className="[&>button]:min-h-11"
        value={tab}
        onChange={setTab}
        tabs={["赛事结算", "账户与调整", "结算设置", "运营概览", "EP 记录"].map((label) => ({ key: label, label }))}
      />
      <div className="border border-line bg-panel">
        {tab === "赛事结算" ? (
          <Settlement key={id} />
        ) : tab === "账户与调整" ? (
          <Adjustments key={id} />
        ) : tab === "结算设置" ? (
          <SettlementSettings key={id} />
        ) : tab === "EP 记录" ? (
          <EPRecordsPanel />
        ) : (
          <EpOperations key={id} />
        )}
      </div>
    </section>
  );
}
