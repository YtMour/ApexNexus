/**
 * 杯赛管理（波 P144.3）——赛季的创建、配置、名额与推进。
 *
 * 这一屏原来叫「杯赛名单」，链路是甲方回填 CSV → 导入 → 勾选批量开通账号
 * → 导出账号密码清单发回甲方。账户体系回归站点常规注册流程之后那条链路
 * 作废：账号谁都能注册，杯赛只认赛季内的报名记录。
 *
 * 功能照 /admin/tournaments 那一屏对齐——批量选择、复制、开放报名确认、
 * 删除确认、状态机、导出都在。赛季详情六个页签：概览 / 名额与候补 /
 * 地图轮换 / 奖池 / 参赛要求 / 阶段日程 / 报名队伍。
 *
 * 名额为什么不是死数：320 是房量算出来的（80 队 × 4 房），活动爆了就得扩。
 * 所以 cap 可以是 0（不限），满了走两条路之一——进候补队列等人退，
 * 或者按 expandStep 一批批放名额进来，expandMax 兜住房量上限。
 *
 * 数据暂存本地（cupSeasons 那份）。后端接口定了换 query/mutation，
 * patch 的形状就是 CupSeason 本身，表单与表格不动。
 */
import { useMemo, useState, type FormEvent } from "react";
import {
  CalendarDays,
  CalendarPlus,
  Check,
  ClipboardList,
  Copy,
  Download,
  Expand,
  Layers,
  ListOrdered,
  Map as MapIcon,
  Save,
  Trash2,
  Trophy,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input, Label, Select, Textarea } from "@/components/ui/form";
import {
  cupPhaseLabel,
  cupSeasonFormats,
  cupRoster,
  cupSeasons,
  type CupSeason,
  type CupSeasonPhase,
} from "@/features/worlds-edge/event";

import {
  AdminTabs,
  EmptyBlock,
  Metric,
  MiniBar,
  PageHeader,
  Panel,
  PanelHead,
  THead,
  TH,
  TR,
  TD,
  TableWrap,
  Toolbar,
  ToolbarField,
} from "../components/AdminKit";

const PHASE_ORDER: CupSeasonPhase[] = ["planning", "signup", "live", "done"];

const PHASE_CLASS: Record<CupSeasonPhase, string> = {
  planning: "border-line text-muted",
  signup: "border-sky-400/50 text-sky-300",
  live: "border-transparent bg-ember text-white",
  done: "border-line/60 text-muted/70",
};

type TabKey = "overview" | "quota" | "maps" | "prizes" | "require" | "stages" | "roster";

const TABS: { key: TabKey; label: string }[] = [
  { key: "overview", label: "概览" },
  { key: "quota", label: "名额与候补" },
  { key: "maps", label: "地图轮换" },
  { key: "prizes", label: "奖池" },
  { key: "require", label: "参赛要求" },
  { key: "stages", label: "阶段日程" },
  { key: "roster", label: "报名队伍" },
];

type Patch = (next: Partial<CupSeason>) => void;

function yuan(n: number) {
  return n ? `${n.toLocaleString("zh-CN")} 元` : "—";
}

/** 名额状态：不限 / 有余量 / 满 / 超额。 */
function quotaState(row: CupSeason) {
  if (!row.cap) return { key: "open", pct: 0, label: "不限名额" } as const;
  const pct = Math.min(100, Math.round((row.teams / row.cap) * 100));
  if (row.teams > row.cap) return { key: "over", pct: 100, label: `超额 ${row.teams - row.cap} 队` } as const;
  if (row.teams === row.cap) return { key: "full", pct: 100, label: "已满" } as const;
  return { key: "room", pct, label: `余 ${row.cap - row.teams} 队` } as const;
}

/** 报名队伍页签：名额内取 teams，超出部分按候补算。 */
function rosterOf(row: CupSeason) {
  const pool = cupRoster.slice(0, Math.max(row.teams, 0));
  const seated = pool.slice(0, row.cap || pool.length);
  const waiting = pool.slice(row.cap || pool.length);
  return { seated, waiting };
}

function toCsv(rows: CupSeason[]) {
  const head = ["code", "name", "phase", "format", "enroll", "window", "cap", "teams", "waitlist", "purse", "note"];
  const body = rows.map((r) =>
    [r.code, r.name, r.phase, r.format, r.enroll, r.window, r.cap, r.teams, r.waitlist, r.purse, r.note]
      .map((v) => `"${String(v).replace(/"/g, '""')}"`)
      .join(","),
  );
  return [head.join(","), ...body].join("\n");
}

export default function CupSeasons() {
  const [rows, setRows] = useState<CupSeason[]>(() => cupSeasons.map((x) => ({ ...x })));
  const [selected, setSelected] = useState<string>(cupSeasons[0]?.code ?? "");
  const [checked, setChecked] = useState<string[]>([]);
  const [tab, setTab] = useState<TabKey>("overview");
  const [creating, setCreating] = useState(false);
  const [dirty, setDirty] = useState<Record<string, boolean>>({});
  const [query, setQuery] = useState("");
  const [phase, setPhase] = useState<string>("all");
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [cloning, setCloning] = useState<string | null>(null);

  const current = rows.find((r) => r.code === selected);
  const visible = rows.filter((r) => {
    if (phase !== "all" && r.phase !== phase) return false;
    const q = query.trim().toLowerCase();
    return !q || r.code.toLowerCase().includes(q) || r.name.toLowerCase().includes(q);
  });
  const live = rows.filter((r) => r.phase === "signup" || r.phase === "live");
  const teams = rows.reduce((n, r) => n + r.teams, 0);
  const waiting = rows.reduce((n, r) => n + r.waitlist, 0);
  const capOpen = live.reduce((n, r) => n + r.cap, 0);
  const purse = rows.reduce((n, r) => n + r.purse, 0);

  const patch = useMemo(
    () => (code: string, next: Partial<CupSeason>) => {
      setRows((prev) => prev.map((r) => (r.code === code ? { ...r, ...next } : r)));
      setDirty((prev) => ({ ...prev, [code]: true }));
    },
    [],
  );

  function toggle(code: string) {
    setChecked((prev) => (prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]));
  }

  function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const code = String(form.get("code") ?? "").trim().toUpperCase();
    const name = String(form.get("name") ?? "").trim();
    if (!code || !name) return;
    if (rows.some((r) => r.code === code)) {
      toast.error(`赛季编号 ${code} 已存在`);
      return;
    }
    setRows((prev) => [
      {
        code,
        name,
        phase: "planning",
        enroll: String(form.get("enroll") ?? "").trim() || "待定",
        window: String(form.get("window") ?? "").trim() || "待定",
        cap: Number(form.get("cap")) || 0,
        teams: 0,
        purse: Number(form.get("purse")) || 0,
        note: String(form.get("note") ?? "").trim() || "—",
        maps: [
          { rounds: "第 1–2 局", maps: "世界尽头" },
          { rounds: "第 3–4 局", maps: "风暴点" },
        ],
        prizes: [{ place: "冠军", amount: "" }],
        require: { roster: "3 首发 + 1 替补", level: 100, perPlayer: "每人限报一队", sign: "赛前 30 分钟签到" },
        format: String(form.get("format") ?? "points"),
        overflow: "expand",
        expandStep: 64,
        expandMax: 0,
        waitlist: 0,
        stages: rows[0]?.stages ?? [],
      },
      ...prev,
    ]);
    setCreating(false);
    setSelected(code);
    setTab("overview");
    toast.success(`${name} 已创建，状态：筹备中`);
  }

  /** 复制一份：配置全带走，队伍数与候补清零，状态回筹备中。 */
  function clone(code: string) {
    const src = rows.find((r) => r.code === code);
    if (!src) return;
    let n = 2;
    let next = `${src.code}-02`;
    while (rows.some((r) => r.code === next)) {
      n += 1;
      next = `${src.code}-${String(n).padStart(2, "0")}`;
    }
    setRows((prev) => [
      { ...src, code: next, name: src.name.replace(/第[一二三四五六七八九十]+届/, `第${"一二三四五六七八九十"[n - 1] ?? n}届`), teams: 0, waitlist: 0, phase: "planning" },
      ...prev,
    ]);
    setSelected(next);
    setTab("overview");
    toast.success(`已复制为 ${next}，改好窗口就能开放报名`);
  }

  function advance(code: string) {
    const row = rows.find((r) => r.code === code);
    if (!row) return;
    const next = PHASE_ORDER[(PHASE_ORDER.indexOf(row.phase) + 1) % PHASE_ORDER.length];
    patch(code, { phase: next });
    toast.success(`${row.code} → ${cupPhaseLabel[next]}`);
  }

  function bulkAdvance() {
    checked.forEach((code) => {
      const row = rows.find((r) => r.code === code);
      if (!row) return;
      const next = PHASE_ORDER[(PHASE_ORDER.indexOf(row.phase) + 1) % PHASE_ORDER.length];
      setRows((prev) => prev.map((r) => (r.code === code ? { ...r, phase: next } : r)));
    });
    toast.success(`${checked.length} 个赛季已推进`);
  }

  function remove(code: string) {
    const target = rows.find((r) => r.code === code);
    setConfirmDelete(null);
    if (!target) return;
    setRows((prev) => prev.filter((r) => r.code !== code));
    if (selected === code) setSelected(rows.find((r) => r.code !== code)?.code ?? "");
    toast.success(`${code} 已删除`);
  }

  function removeChecked() {
    const codes = checked;
    setRows((prev) => prev.filter((r) => !codes.includes(r.code)));
    setChecked([]);
    if (codes.includes(selected)) setSelected(rows.find((r) => !codes.includes(r.code))?.code ?? "");
    toast.success(`${codes.length} 个赛季已删除`);
  }

  function revert(code: string) {
    const source = (cupSeasons as readonly CupSeason[]).find((r) => r.code === code);
    if (!source) {
      toast.error("这个赛季没有内置模板，刷新页面恢复初始值");
      return;
    }
    setRows((prev) => prev.map((r) => (r.code === code ? { ...source } : r)));
    setDirty((prev) => ({ ...prev, [code]: false }));
    toast.success(`${code} 已还原`);
  }

  function exportCsv() {
    const blob = new Blob(["\ufeff" + toCsv(visible)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `cup-seasons-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`导出 ${visible.length} 个赛季`);
  }

  /** 放名额：一次加 expandStep，expandMax 非零时兜住上限。 */
  function expand(row: CupSeason) {
    const room = row.expandMax ? row.expandMax - row.cap : Infinity;
    if (room <= 0) {
      toast.error(`已扩到上限 ${row.expandMax} 队，再放要先开房`);
      return;
    }
    const add = Math.min(row.expandStep, room);
    patch(row.code, { cap: row.cap + add });
    toast.success(`名额 ${row.cap} → ${row.cap + add}（+${add}）`);
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Cup · Seasons"
        title="杯赛管理"
        description="赛季是杯赛的容器——报名窗口、赛制、名额、地图轮换、奖池、参赛要求都挂在赛季上。战队与选手的注册走站点常规流程，杯赛只认赛季内的报名记录。"
        actions={
          <>
            <Button variant="ghost" onClick={exportCsv}>
              <Download className="h-4 w-4" />
              导出
            </Button>
            <Button onClick={() => setCreating((v) => !v)} aria-expanded={creating}>
              <CalendarPlus className="h-4 w-4" />
              {creating ? "收起表单" : "新建赛季"}
            </Button>
          </>
        }
        meta={
          <>
            <span>开放赛季 {live.length}</span>
            <span>累计队伍 {teams}</span>
            <span>开放名额 {capOpen || "不限"}</span>
            <span>候补 {waiting}</span>
            <span>累计奖池 {yuan(purse)}</span>
          </>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Metric label="开放赛季" value={live.length} hint="报名中 + 进行中" icon={CalendarDays} tone="ember" />
        <Metric label="累计队伍" value={teams} hint="全部赛季合计" icon={Users} />
        <Metric label="开放名额" value={capOpen || "不限"} hint="开放赛季的 cap 之和" icon={Layers} />
        <Metric label="候补队列" value={waiting} hint="满了进候补的赛季合计" icon={UserPlus} tone="ember" />
        <Metric label="累计奖池" value={yuan(purse)} hint="历史赛季不再发放" icon={Wallet} />
      </div>

      {creating && (
        <Panel>
          <PanelHead title="新建赛季" hint="状态初始为筹备中，地图与奖池先给空壳" icon={CalendarPlus} />
          <form className="grid gap-3 px-4 py-4 md:grid-cols-3 xl:grid-cols-4" onSubmit={create}>
            <div>
              <Label htmlFor="season-code">赛季编号</Label>
              <Input id="season-code" name="code" required placeholder="WEC-02" autoComplete="off" />
            </div>
            <div>
              <Label htmlFor="season-name">赛季名称</Label>
              <Input id="season-name" name="name" required placeholder="第二届 · 世界尽头杯" autoComplete="off" />
            </div>
            <div>
              <Label htmlFor="season-format">赛制</Label>
              <Select id="season-format" name="format" defaultValue="points">
                {cupSeasonFormats.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="season-cap">队伍上限（0 = 不限）</Label>
              <Input id="season-cap" name="cap" type="number" min={0} step={1} defaultValue={0} />
            </div>
            <div>
              <Label htmlFor="season-enroll">报名窗口</Label>
              <Input id="season-enroll" name="enroll" placeholder="2027.06.01 – 06.20" autoComplete="off" />
            </div>
            <div>
              <Label htmlFor="season-window">比赛窗口</Label>
              <Input id="season-window" name="window" placeholder="2027.06.21 – 06.30" autoComplete="off" />
            </div>
            <div>
              <Label htmlFor="season-purse">现金奖池（元）</Label>
              <Input id="season-purse" name="purse" type="number" min={0} step={50} defaultValue={0} />
            </div>
            <div className="md:col-span-2 xl:col-span-3">
              <Label htmlFor="season-note">备注</Label>
              <Input id="season-note" name="note" placeholder="3 + 1 人制，等级高于 100 级" autoComplete="off" />
            </div>
            <div className="flex items-end md:col-span-3 xl:col-span-4">
              <Button type="submit">创建赛季</Button>
            </div>
          </form>
        </Panel>
      )}

      <Panel>
        <PanelHead title="赛季列表" hint={`${visible.length} / ${rows.length} 个`} icon={Trophy} />
        <Toolbar>
          <ToolbarField label="搜索" className="min-w-[180px] flex-1">
            <Input
              value={query}
              placeholder="编号或名称"
              onChange={(e) => setQuery(e.target.value)}
              autoComplete="off"
            />
          </ToolbarField>
          <ToolbarField label="状态" className="w-[140px]">
            <Select value={phase} onChange={(e) => setPhase(e.target.value)}>
              <option value="all">全部</option>
              {PHASE_ORDER.map((p) => (
                <option key={p} value={p}>
                  {cupPhaseLabel[p]}
                </option>
              ))}
            </Select>
          </ToolbarField>
          <div className="flex items-end gap-2">
            {checked.length > 0 && (
              <>
                <span className="pb-2 font-mono text-[12px] text-muted">已选 {checked.length}</span>
                <Button variant="ghost" size="sm" onClick={bulkAdvance}>
                  <ListOrdered className="h-3.5 w-3.5" />
                  批量推进
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setConfirmDelete("")}>
                  <Trash2 className="h-3.5 w-3.5" />
                  批量删除
                </Button>
                <Button variant="ghost" size="sm" aria-label="取消选择" onClick={() => setChecked([])}>
                  <X className="h-3.5 w-3.5" />
                </Button>
              </>
            )}
          </div>
        </Toolbar>
        <TableWrap minWidth="min-w-[1040px]">
          <THead>
            <TR>
              <TH className="w-9">
                <input
                  type="checkbox"
                  aria-label="全选"
                  checked={checked.length > 0 && checked.length === visible.length}
                  onChange={(e) => setChecked(e.target.checked ? visible.map((r) => r.code) : [])}
                />
              </TH>
              <TH>赛季</TH>
              <TH>状态</TH>
              <TH>名额</TH>
              <TH>窗口</TH>
              <TH className="text-right">奖池</TH>
              <TH className="text-right">操作</TH>
            </TR>
          </THead>
          <tbody>
            {visible.map((r) => {
              const q = quotaState(r);
              return (
                <TR key={r.code} className={selected === r.code ? "bg-panel-2/70" : undefined}>
                  <TD>
                    <input
                      type="checkbox"
                      aria-label={`选择 ${r.code}`}
                      checked={checked.includes(r.code)}
                      onChange={() => toggle(r.code)}
                    />
                  </TD>
                  <TD>
                    <button type="button" className="block text-left" onClick={() => setSelected(r.code)}>
                      <span className="flex items-center gap-2">
                        <span className={`h-3 w-[3px] shrink-0 ${selected === r.code ? "bg-ember" : "bg-transparent"}`} />
                        <span className="font-semibold text-ink">{r.name}</span>
                      </span>
                      <span className="mt-0.5 block font-mono text-[11px] uppercase tracking-[0.16em] text-muted">
                        {r.code}
                        {dirty[r.code] ? <span className="ml-2 text-ember">未保存</span> : null}
                      </span>
                      <span className="mt-1 block text-[12px] leading-relaxed text-muted">{r.note}</span>
                    </button>
                  </TD>
                  <TD>
                    <span
                      className={`inline-flex items-center border px-2 py-0.5 font-mono text-[11px] uppercase tracking-[0.14em] ${PHASE_CLASS[r.phase]}`}
                    >
                      {cupPhaseLabel[r.phase]}
                    </span>
                  </TD>
                  <TD>
                    <div className="min-w-[132px]">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="tabular-nums text-ink">
                          {r.teams}
                          <span className="text-muted"> / {r.cap || "∞"}</span>
                        </span>
                        <span className={`font-mono text-[11px] ${q.key === "over" ? "text-ember" : "text-muted"}`}>
                          {q.label}
                        </span>
                      </div>
                      {r.cap ? <MiniBar value={q.pct} className="mt-1" /> : null}
                      {r.waitlist ? (
                        <span className="mt-1 block font-mono text-[11px] text-muted">候补 {r.waitlist}</span>
                      ) : null}
                    </div>
                  </TD>
                  <TD className="whitespace-nowrap text-muted">
                    <span className="block">{r.enroll}</span>
                    <span className="block text-[12px]">{r.window}</span>
                  </TD>
                  <TD className="text-right tabular-nums">{yuan(r.purse)}</TD>
                  <TD className="text-right">
                    <div className="flex items-center justify-end gap-1">
                      <Button variant="ghost" size="sm" title="推进到下一个状态" onClick={() => advance(r.code)}>
                        推进
                      </Button>
                      <Button variant="ghost" size="sm" title="复制赛季" aria-label={`复制 ${r.code}`} onClick={() => setCloning(r.code)}>
                        <Copy className="h-3.5 w-3.5" />
                      </Button>
                      <Button variant="ghost" size="sm" title="删除赛季" aria-label={`删除 ${r.code}`} onClick={() => setConfirmDelete(r.code)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </TD>
                </TR>
              );
            })}
            {!visible.length && (
              <TR>
                <TD colSpan={7}>
                  <EmptyBlock
                    title={rows.length ? "没有匹配的赛季" : "还没有赛季"}
                    hint={rows.length ? "换个关键词或者把状态切回全部。" : "用右上角的「新建赛季」建第一个。"}
                  />
                </TD>
              </TR>
            )}
          </tbody>
        </TableWrap>
      </Panel>

      {current && (
        <Panel>
          <PanelHead
            title={current.name}
            hint={`${current.code} · ${cupPhaseLabel[current.phase]}`}
            icon={ClipboardList}
            actions={
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  title="复制这份配置"
                  onClick={() => setCloning(current.code)}
                >
                  <Copy className="h-3.5 w-3.5" />
                  复制
                </Button>
                <Button variant="ghost" size="sm" title="还原内置模板" onClick={() => revert(current.code)}>
                  还原
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setDirty((prev) => ({ ...prev, [current.code]: false }));
                    toast.success(`${current.code} 已保存`);
                  }}
                >
                  <Save className="h-3.5 w-3.5" />
                  保存
                </Button>
              </>
            }
          />
          <AdminTabs tabs={TABS} value={tab} onChange={setTab} className="px-2" />

          {tab === "overview" && <TabOverview row={current} patch={(n) => patch(current.code, n)} />}
          {tab === "quota" && (
            <TabQuota
              row={current}
              patch={(n) => patch(current.code, n)}
              onExpand={() => expand(current)}
            />
          )}
          {tab === "maps" && <TabMaps row={current} patch={(n) => patch(current.code, n)} />}
          {tab === "prizes" && <TabPrizes row={current} patch={(n) => patch(current.code, n)} />}
          {tab === "require" && <TabRequire row={current} patch={(n) => patch(current.code, n)} />}
          {tab === "stages" && <TabStages row={current} patch={(n) => patch(current.code, n)} />}
          {tab === "roster" && <TabRoster row={current} />}
        </Panel>
      )}

      {/* 删除确认：单个走 code，批量走空串 */}
      {confirmDelete !== null && (
        <Panel>
          <PanelHead
            title={confirmDelete ? "删除赛季" : `删除 ${checked.length} 个赛季`}
            hint="只删赛季配置，已产生的报名记录留在赛事里"
            icon={Trash2}
          />
          <div className="px-4 py-4">
            {confirmDelete ? (
              <p className="text-[13px] leading-relaxed text-muted">
                「{rows.find((r) => r.code === confirmDelete)?.name}」的配置、地图轮换、奖池明细与阶段日程一起删掉。
                {rows.find((r) => r.code === confirmDelete)?.teams
                  ? ` 这个赛季已有 ${rows.find((r) => r.code === confirmDelete)!.teams} 支队伍报名。`
                  : ""}
              </p>
            ) : (
              <p className="text-[13px] leading-relaxed text-muted">
                选中的 {checked.length} 个赛季一起删掉：{checked.join("、")}。
              </p>
            )}
            <div className="mt-3 flex gap-2">
              <Button
                variant="danger"
                onClick={() => (confirmDelete ? remove(confirmDelete) : removeChecked())}
              >
                <Trash2 className="h-4 w-4" />
                确认删除
              </Button>
              <Button variant="ghost" onClick={() => setConfirmDelete(null)}>
                取消
              </Button>
            </div>
          </div>
        </Panel>
      )}

      {/* 复制确认 */}
      {cloning && (
        <Panel>
          <PanelHead title="复制赛季" hint="配置全带走，队伍数与候补清零" icon={Copy} />
          <div className="px-4 py-4">
            <p className="text-[13px] leading-relaxed text-muted">
              按「{rows.find((r) => r.code === cloning)?.name}」复制一份，赛制、地图轮换、奖池、参赛要求、阶段日程
              全部继承，状态回到筹备中，改好报名与比赛窗口就能开放。
            </p>
            <div className="mt-3 flex gap-2">
              <Button
                onClick={() => {
                  clone(cloning);
                  setCloning(null);
                }}
              >
                <Copy className="h-4 w-4" />
                确认复制
              </Button>
              <Button variant="ghost" onClick={() => setCloning(null)}>
                取消
              </Button>
            </div>
          </div>
        </Panel>
      )}
    </div>
  );
}

/* --------------------------------- 页签 ---------------------------------- */

function TabOverview({ row, patch }: { row: CupSeason; patch: Patch }) {
  const q = quotaState(row);
  return (
    <div className="grid gap-3 px-4 py-4 md:grid-cols-3">
      <div>
        <Label htmlFor="ov-name">赛季名称</Label>
        <Input id="ov-name" value={row.name} onChange={(e) => patch({ name: e.target.value })} />
      </div>
      <div>
        <Label htmlFor="ov-format">赛制</Label>
        <Select id="ov-format" value={row.format} onChange={(e) => patch({ format: e.target.value })}>
          {cupSeasonFormats.map((f) => (
            <option key={f.value} value={f.value}>
              {f.label}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor="ov-phase">状态</Label>
        <Select id="ov-phase" value={row.phase} onChange={(e) => patch({ phase: e.target.value as CupSeasonPhase })}>
          {PHASE_ORDER.map((p) => (
            <option key={p} value={p}>
              {cupPhaseLabel[p]}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor="ov-enroll">报名窗口</Label>
        <Input id="ov-enroll" value={row.enroll} onChange={(e) => patch({ enroll: e.target.value })} />
      </div>
      <div>
        <Label htmlFor="ov-window">比赛窗口</Label>
        <Input id="ov-window" value={row.window} onChange={(e) => patch({ window: e.target.value })} />
      </div>
      <div>
        <Label htmlFor="ov-note">备注</Label>
        <Input id="ov-note" value={row.note} onChange={(e) => patch({ note: e.target.value })} />
      </div>
      <div className="md:col-span-3">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border border-line bg-panel-2/40 px-3 py-2.5">
          <span className="flex items-center gap-2 text-[12px] text-muted">
            <Users className="h-3.5 w-3.5 text-ember" />
            已报名 <b className="tabular-nums text-ink">{row.teams}</b>
          </span>
          <span className="flex items-center gap-2 text-[12px] text-muted">
            <Layers className="h-3.5 w-3.5 text-ember" />
            名额 <b className="tabular-nums text-ink">{row.cap || "不限"}</b>
          </span>
          <span className="flex items-center gap-2 text-[12px] text-muted">
            <UserPlus className="h-3.5 w-3.5 text-ember" />
            候补 <b className="tabular-nums text-ink">{row.waitlist}</b>
          </span>
          <span className="flex items-center gap-2 text-[12px] text-muted">
            <Wallet className="h-3.5 w-3.5 text-ember" />
            奖池 <b className="tabular-nums text-ink">{yuan(row.purse)}</b>
          </span>
          <span className="ml-auto font-mono text-[12px] text-muted">{q.label}</span>
        </div>
      </div>
    </div>
  );
}

/** 名额与候补：cap、溢出策略、扩容、候补队列。 */
function TabQuota({ row, patch, onExpand }: { row: CupSeason; patch: Patch; onExpand: () => void }) {
  const q = quotaState(row);
  const over = row.cap ? row.teams - row.cap : 0;
  const roster = rosterOf(row);
  return (
    <div className="px-4 py-4">
      <div className="grid gap-3 md:grid-cols-3">
        <div>
          <Label htmlFor="q-cap">队伍上限（0 = 不限）</Label>
          <Input
            id="q-cap"
            type="number"
            min={0}
            step={1}
            value={row.cap}
            onChange={(e) => patch({ cap: Number(e.target.value) })}
          />
        </div>
        <div>
          <Label htmlFor="q-overflow">名额满了怎么办</Label>
          <Select
            id="q-overflow"
            value={row.overflow}
            onChange={(e) => patch({ overflow: e.target.value as "waitlist" | "expand" })}
          >
            <option value="expand">自动扩容（按步进放名额）</option>
            <option value="waitlist">进候补队列（等人退出）</option>
          </Select>
        </div>
        <div>
          <Label htmlFor="q-step">每次扩容</Label>
          <Input
            id="q-step"
            type="number"
            min={1}
            step={1}
            value={row.expandStep}
            onChange={(e) => patch({ expandStep: Number(e.target.value) || 1 })}
          />
        </div>
        <div>
          <Label htmlFor="q-max">扩容上限（0 = 不限）</Label>
          <Input
            id="q-max"
            type="number"
            min={0}
            step={1}
            value={row.expandMax}
            onChange={(e) => patch({ expandMax: Number(e.target.value) })}
          />
        </div>
        <div>
          <Label htmlFor="q-waitlist">候补队列</Label>
          <Input
            id="q-waitlist"
            type="number"
            min={0}
            step={1}
            value={row.waitlist}
            onChange={(e) => patch({ waitlist: Number(e.target.value) })}
          />
        </div>
        <div className="flex items-end">
          <Button onClick={onExpand} disabled={!row.cap}>
            <Expand className="h-4 w-4" />
            放 {row.expandStep} 个名额
          </Button>
        </div>
      </div>

      <div className="mt-4 border border-line bg-panel-2/40 px-3 py-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <span className="font-mono text-[12px] uppercase tracking-[0.14em] text-muted">名额占用</span>
          <span className="text-[13px] text-ink">
            <b className="tabular-nums">{row.teams}</b>
            <span className="text-muted"> / {row.cap || "∞"}</span>
            <span className={`ml-3 font-mono text-[12px] ${q.key === "over" ? "text-ember" : "text-muted"}`}>
              {q.label}
            </span>
          </span>
        </div>
        {row.cap ? <MiniBar value={q.pct} className="mt-2" /> : null}
        <p className="mt-2 flex gap-2 text-[12px] leading-relaxed text-muted">
          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ember" />
          {row.overflow === "expand"
            ? `满了按 ${row.expandStep} 一队一批放进来${row.expandMax ? `，最多扩到 ${row.expandMax} 队` : "（不限上限）"}——房量够就一直放。`
            : "满了进候补队列，有人退出按报名先后顺位补上。"}
          {over > 0 ? ` 当前超额 ${over} 队。` : ""}
        </p>
      </div>

      {row.waitlist > 0 && (
        <div className="mt-3">
          <PanelHead title="候补队列" hint={`${row.waitlist} 支`} icon={UserPlus} className="border-x border-t" />
          <TableWrap>
            <THead>
              <TR>
                <TH>队伍</TH>
                <TH>队长</TH>
                <TH>报名顺序</TH>
                <TH className="text-right">操作</TH>
              </TR>
            </THead>
            <tbody>
              {roster.waiting.slice(0, 6).map((t, i) => (
                <TR key={t.tag}>
                  <TD>
                    <span className="font-semibold text-ink">{t.name}</span>
                    <span className="ml-2 font-mono text-[11px] text-muted">{t.tag}</span>
                  </TD>
                  <TD className="text-muted">{t.captain}</TD>
                  <TD className="tabular-nums text-muted">#{i + 1}</TD>
                  <TD className="text-right">
                    <Button
                      variant="ghost"
                      size="sm"
                      title="转成正式名额（cap 跟着 +1）"
                      onClick={() => patch({ cap: row.cap + 1, waitlist: Math.max(0, row.waitlist - 1) })}
                    >
                      <UserCheck className="h-3.5 w-3.5" />
                      转正
                    </Button>
                  </TD>
                </TR>
              ))}
            </tbody>
          </TableWrap>
        </div>
      )}
    </div>
  );
}

function TabMaps({ row, patch }: { row: CupSeason; patch: Patch }) {
  const set = (i: number, key: "rounds" | "maps", value: string) =>
    patch({ maps: row.maps.map((m, j) => (j === i ? { ...m, [key]: value } : m)) });
  return (
    <div className="px-4 py-4">
      <Toolbar>
        <ToolbarField label="说明" className="flex-1">
          <p className="text-[12px] leading-relaxed text-muted">
            每轮从净分排名。这里只配「哪几局打哪张图」，局数由赛定。
          </p>
        </ToolbarField>
        <Button variant="ghost" size="sm" onClick={() => patch({ maps: [...row.maps, { rounds: "", maps: "" }] })}>
          加一轮
        </Button>
      </Toolbar>
      <TableWrap>
        <THead>
          <TR>
            <TH>轮次</TH>
            <TH>地图</TH>
            <TH className="text-right">操作</TH>
          </TR>
        </THead>
        <tbody>
          {row.maps.map((m, i) => (
            <TR key={i}>
              <TD className="w-1/4">
                <Input className="max-w-[240px]" value={m.rounds} placeholder="第 1–2 局" onChange={(e) => set(i, "rounds", e.target.value)} />
              </TD>
              <TD>
                <Input className="max-w-[360px]" value={m.maps} placeholder="世界尽头" onChange={(e) => set(i, "maps", e.target.value)} />
              </TD>
              <TD className="text-right">
                <Button variant="ghost" size="sm" aria-label="删除这一轮" onClick={() => patch({ maps: row.maps.filter((_, j) => j !== i) })}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </TD>
            </TR>
          ))}
          {!row.maps.length && (
            <TR>
              <TD colSpan={3}>
                <EmptyBlock title="没有轮次" hint="用「加一轮」补上地图轮换。" />
              </TD>
            </TR>
          )}
        </tbody>
      </TableWrap>
    </div>
  );
}

function TabPrizes({ row, patch }: { row: CupSeason; patch: Patch }) {
  const set = (i: number, key: "place" | "amount", value: string) =>
    patch({ prizes: row.prizes.map((p, j) => (j === i ? { ...p, [key]: value } : p)) });
  return (
    <div className="px-4 py-4">
      <Toolbar>
        <ToolbarField label="现金合计" className="shrink-0">
          <p className="font-mono text-[13px] tabular-nums text-ink">{yuan(row.purse)}</p>
        </ToolbarField>
        <ToolbarField label="说明" className="flex-1">
          <p className="text-[12px] leading-relaxed text-muted">
            概览里的「现金奖池」是总数，这里是一档一档的明细。实物奖品在赛事页的赞助卡里。
          </p>
        </ToolbarField>
        <Button variant="ghost" size="sm" onClick={() => patch({ prizes: [...row.prizes, { place: "", amount: "" }] })}>
          加一档
        </Button>
      </Toolbar>
      <TableWrap>
        <THead>
          <TR>
            <TH>名次</TH>
            <TH>奖金</TH>
            <TH className="text-right">操作</TH>
          </TR>
        </THead>
        <tbody>
          {row.prizes.map((p, i) => (
            <TR key={i}>
              <TD className="w-1/4">
                <Input className="max-w-[240px]" value={p.place} placeholder="冠军" onChange={(e) => set(i, "place", e.target.value)} />
              </TD>
              <TD>
                <Input className="max-w-[360px]" value={p.amount} placeholder="1,200 元" onChange={(e) => set(i, "amount", e.target.value)} />
              </TD>
              <TD className="text-right">
                <Button variant="ghost" size="sm" aria-label="删除这一档" onClick={() => patch({ prizes: row.prizes.filter((_, j) => j !== i) })}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </TD>
            </TR>
          ))}
          {!row.prizes.length && (
            <TR>
              <TD colSpan={3}>
                <EmptyBlock title="没有奖档" hint="用「加一档」补上。" />
              </TD>
            </TR>
          )}
        </tbody>
      </TableWrap>
    </div>
  );
}

function TabRequire({ row, patch }: { row: CupSeason; patch: Patch }) {
  const set = (key: keyof CupSeason["require"], value: string | number) =>
    patch({ require: { ...row.require, [key]: value } });
  return (
    <div className="grid gap-3 px-4 py-4 md:grid-cols-2">
      <div>
        <Label htmlFor="rq-roster">上场人数</Label>
        <Input id="rq-roster" value={row.require.roster} onChange={(e) => set("roster", e.target.value)} />
      </div>
      <div>
        <Label htmlFor="rq-level">账号等级下限</Label>
        <Input id="rq-level" type="number" min={0} step={1} value={row.require.level} onChange={(e) => set("level", Number(e.target.value))} />
      </div>
      <div>
        <Label htmlFor="rq-per">报队限制</Label>
        <Input id="rq-per" value={row.require.perPlayer} onChange={(e) => set("perPlayer", e.target.value)} />
      </div>
      <div>
        <Label htmlFor="rq-sign">签到</Label>
        <Input id="rq-sign" value={row.require.sign} onChange={(e) => set("sign", e.target.value)} />
      </div>
      <div className="md:col-span-2">
        <p className="flex gap-2 border border-line bg-panel-2/40 px-3 py-2.5 text-[12px] leading-relaxed text-muted">
          <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ember" />
          这四项渲染到赛事页「参赛须知」的报名要求块。等级与人数是硬门槛，报名页在前端就拦一道。
        </p>
      </div>
    </div>
  );
}

/** 阶段日程：结构共用，日期各届自己改。 */
function TabStages({ row, patch }: { row: CupSeason; patch: Patch }) {
  const set = (i: number, key: "date" | "time" | "phase" | "rules" | "detail", value: string) =>
    patch({ stages: row.stages.map((st, j) => (j === i ? { ...st, [key]: value } : st)) });
  return (
    <div className="px-4 py-4">
      <Toolbar>
        <ToolbarField label="说明" className="flex-1">
          <p className="text-[12px] leading-relaxed text-muted">
            这一届的日期直接改，别的赛季不受影响——每个赛季存自己那份 stages。
          </p>
        </ToolbarField>
        <span className="shrink-0 font-mono text-[12px] uppercase tracking-[0.14em] text-muted">{row.window}</span>
      </Toolbar>
      <TableWrap>
        <THead>
          <TR>
            <TH>日期</TH>
            <TH>开赛</TH>
            <TH>阶段</TH>
            <TH>每房赛制</TH>
            <TH>分组与晋级</TH>
          </TR>
        </THead>
        <tbody>
          {row.stages.map((st, i) => (
            <TR key={i}>
              <TD className="w-[130px]">
                <Input value={st.date} onChange={(e) => set(i, "date", e.target.value)} />
              </TD>
              <TD className="w-[100px]">
                <Input value={st.time} onChange={(e) => set(i, "time", e.target.value)} />
              </TD>
              <TD className="w-[160px]">
                <Input value={st.phase} onChange={(e) => set(i, "phase", e.target.value)} />
              </TD>
              <TD className="w-[150px]">
                <Input value={st.rules} onChange={(e) => set(i, "rules", e.target.value)} />
              </TD>
              <TD>
                <Input value={st.detail} onChange={(e) => set(i, "detail", e.target.value)} />
              </TD>
            </TR>
          ))}
          {!row.stages.length && (
            <TR>
              <TD colSpan={5}>
                <EmptyBlock title="没有阶段" hint="从概览页签的「复制」拿一份别的赛季配置。" />
              </TD>
            </TR>
          )}
        </tbody>
      </TableWrap>
      <p className="mt-3 flex gap-2 text-[12px] leading-relaxed text-muted">
        <MapIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ember" />
        地图轮换见「地图轮换」页签，奖池明细见「奖池」页签。
      </p>
    </div>
  );
}

/** 报名队伍：名额内是正式名单，超出的按候补列。 */
function TabRoster({ row }: { row: CupSeason }) {
  const roster = rosterOf(row);
  const [keyword, setKeyword] = useState("");
  const q = keyword.trim().toLowerCase();
  const seated = roster.seated.filter((t) => [t.name, t.tag, t.captain].some((v) => v.toLowerCase().includes(q)));
  return (
    <div className="px-4 py-4">
      <Toolbar>
        <ToolbarField label="搜索" className="min-w-[200px] flex-1">
          <Input value={keyword} placeholder="队名、队标或队长" onChange={(e) => setKeyword(e.target.value)} autoComplete="off" />
        </ToolbarField>
        <span className="shrink-0 pb-2 font-mono text-[12px] text-muted">
          正式 {roster.seated.length} · 候补 {roster.waiting.length}
        </span>
      </Toolbar>
      <TableWrap>
        <THead>
          <TR>
            <TH>队伍</TH>
            <TH>队长</TH>
            <TH>队员</TH>
            <TH className="text-right">名单</TH>
          </TR>
        </THead>
        <tbody>
          {seated.map((t) => (
            <TR key={t.tag}>
              <TD>
                <span className="font-semibold text-ink">{t.name}</span>
                <span className="ml-2 font-mono text-[11px] text-muted">{t.tag}</span>
              </TD>
              <TD className="text-muted">{t.captain}</TD>
              <TD className="text-muted">{t.players.join("、")}</TD>
              <TD className="text-right">
                <span className="inline-flex items-center border border-sky-400/40 px-2 py-0.5 font-mono text-[11px] uppercase tracking-[0.14em] text-sky-300">
                  正式
                </span>
              </TD>
            </TR>
          ))}
          {roster.waiting
            .filter((t) => [t.name, t.tag, t.captain].some((v) => v.toLowerCase().includes(q)))
            .map((t, i) => (
              <TR key={"w" + t.tag}>
                <TD>
                  <span className="font-semibold text-ink">{t.name}</span>
                  <span className="ml-2 font-mono text-[11px] text-muted">{t.tag}</span>
                </TD>
                <TD className="text-muted">{t.captain}</TD>
                <TD className="text-muted">{t.players.join("、")}</TD>
                <TD className="text-right">
                  <span className="inline-flex items-center border border-line px-2 py-0.5 font-mono text-[11px] uppercase tracking-[0.14em] text-muted">
                    候补 {i + 1}
                  </span>
                </TD>
              </TR>
            ))}
          {!seated.length && !roster.waiting.length && (
            <TR>
              <TD colSpan={4}>
                <EmptyBlock title="还没有队伍" hint="赛季进入报名中之后这里会有名单。" />
              </TD>
            </TR>
          )}
        </tbody>
      </TableWrap>
    </div>
  );
}