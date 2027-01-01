/**
 * 杯赛管理（波 P144）——赛季的创建、配置与推进。
 *
 * 这一屏原来叫「杯赛名单」，链路是甲方回填 CSV → 导入 → 勾选批量开通账号
 * → 导出账号密码清单发回甲方。账户体系回归站点常规注册流程之后那条链路
 * 作废了：账号谁都能注册，杯赛只认赛季内的报名记录。
 *
 * 结构照赛事管理那套来：上面四个指标块，中间赛季列表，选中一行在下面出
 * 五个页签——概览 / 地图轮换 / 奖池 / 参赛要求 / 阶段日程。每个页签都是
 * 可编辑的表单，不是只读展示。
 *
 * 数据暂存本地（cupSeasons 那份）。后端接口定了换成 query + mutation，
 * 表单与表格不用动——patch 的形状就是 CupSeason 本身。
 */
import { useMemo, useState, type FormEvent } from "react";
import {
  CalendarDays,
  CalendarPlus,
  Check,
  ClipboardList,
  Copy,
  Layers,
  Map as MapIcon,
  Pencil,
  RotateCcw,
  Save,
  Trash2,
  Trophy,
  Users,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input, Label, Select, Textarea } from "@/components/ui/form";
import {
  cupPhaseLabel,
  cupSeasonFormats,
  cupSeasons,
  cupStages,
  type CupSeason,
  type CupSeasonPhase,
} from "@/features/worlds-edge/event";

import {
  AdminTabs,
  EmptyBlock,
  Metric,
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

type TabKey = "overview" | "maps" | "prizes" | "require" | "stages";

const TABS: { key: TabKey; label: string }[] = [
  { key: "overview", label: "概览" },
  { key: "maps", label: "地图轮换" },
  { key: "prizes", label: "奖池" },
  { key: "require", label: "参赛要求" },
  { key: "stages", label: "阶段日程" },
];

function yuan(n: number) {
  return n ? `${n.toLocaleString("zh-CN")} 元` : "—";
}

/** 空赛季：新建时用这套默认值铺满表单。 */
function blankMaps() {
  return [
    { rounds: "第 1–2 局", maps: "世界尽头" },
    { rounds: "第 3–4 局", maps: "风暴点" },
  ];
}

export default function CupSeasons() {
  const [rows, setRows] = useState<CupSeason[]>(() => cupSeasons.map((x) => ({ ...x })));
  const [selected, setSelected] = useState<string>(cupSeasons[0]?.code ?? "");
  const [tab, setTab] = useState<TabKey>("overview");
  const [creating, setCreating] = useState(false);
  /** 本地草稿：改了没保存的赛季按 code 存着，切走再切回来还在 */
  const [dirty, setDirty] = useState<Record<string, boolean>>({});

  const current = rows.find((r) => r.code === selected);
  const live = rows.filter((r) => r.phase === "signup" || r.phase === "live");
  const teams = rows.reduce((n, r) => n + r.teams, 0);
  const cap = live.reduce((n, r) => n + r.cap, 0);
  const purse = rows.reduce((n, r) => n + r.purse, 0);

  const patch = useMemo(
    () => (code: string, next: Partial<CupSeason>) => {
      setRows((prev) => prev.map((r) => (r.code === code ? { ...r, ...next } : r)));
      setDirty((prev) => ({ ...prev, [code]: true }));
    },
    [],
  );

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
        maps: blankMaps(),
        prizes: [{ place: "冠军", amount: "" }],
        require: { roster: "3 首发 + 1 替补", level: 100, perPlayer: "每人限报一队", sign: "赛前 30 分钟签到" },
      },
      ...prev,
    ]);
    setCreating(false);
    setSelected(code);
    setTab("overview");
    toast.success(`${name} 已创建，状态：筹备中`);
  }

  function advance(code: string) {
    const next = PHASE_ORDER[(PHASE_ORDER.indexOf(rows.find((r) => r.code === code)!.phase) + 1) % PHASE_ORDER.length];
    patch(code, { phase: next });
    toast.success(`${code} → ${cupPhaseLabel[next]}`);
  }

  function remove(code: string) {
    const target = rows.find((r) => r.code === code);
    if (!target) return;
    if (rows.length > 1 && !window.confirm(`删除赛季「${target.name}」？历史赛季的报名记录留在赛事里。`)) return;
    setRows((prev) => prev.filter((r) => r.code !== code));
    setSelected(rows.find((r) => r.code !== code)?.code ?? "");
    toast.success(`${code} 已删除`);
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

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Cup · Seasons"
        title="杯赛管理"
        description="赛季是杯赛的容器——报名窗口、赛制、地图轮换、奖池、参赛要求都挂在赛季上。战队与选手的注册走站点常规流程，杯赛只认赛季内的报名记录。"
        actions={
          <Button onClick={() => setCreating((v) => !v)} aria-expanded={creating}>
            <CalendarPlus className="h-4 w-4" />
            {creating ? "收起表单" : "新建赛季"}
          </Button>
        }
        meta={
          <>
            <span>开放赛季 {live.length}</span>
            <span>累计队伍 {teams}</span>
            <span>名额上限 {cap || "不限"}</span>
            <span>累计奖池 {yuan(purse)}</span>
          </>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="开放赛季" value={live.length} hint="报名中 + 进行中" icon={CalendarDays} tone="ember" />
        <Metric label="累计队伍" value={teams} hint="全部赛季合计" icon={Users} />
        <Metric label="名额上限" value={cap || "不限"} hint="开放赛季的 cap" icon={Layers} />
        <Metric label="累计奖池" value={yuan(purse)} hint="历史赛季不再发放" icon={Wallet} tone="ember" />
      </div>

      {creating && (
        <Panel>
          <PanelHead title="新建赛季" hint="状态初始为筹备中" icon={CalendarPlus} />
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
              <Label htmlFor="season-cap">队伍上限</Label>
              <Input id="season-cap" name="cap" type="number" min={0} step={1} defaultValue={320} />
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
        <PanelHead title="赛季列表" hint={`${rows.length} 个 · 选中一行在下方编辑`} icon={Trophy} />
        <TableWrap>
          <THead>
            <TR>
              <TH>赛季</TH>
              <TH>状态</TH>
              <TH>报名窗口</TH>
              <TH>比赛窗口</TH>
              <TH className="text-right">队伍</TH>
              <TH className="text-right">奖池</TH>
              <TH className="text-right">操作</TH>
            </TR>
          </THead>
          <tbody>
            {rows.map((r) => (
              <TR
                key={r.code}
                className={selected === r.code ? "bg-panel-2/70" : undefined}
              >
                <td className="px-3 py-2.5 align-middle">
                  <button
                    type="button"
                    className="block text-left"
                    onClick={() => setSelected(r.code)}
                    aria-pressed={selected === r.code}
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className={`h-3 w-[3px] shrink-0 ${selected === r.code ? "bg-ember" : "bg-transparent"}`}
                      />
                      <span className="font-semibold text-ink">{r.name}</span>
                    </span>
                    <span className="mt-0.5 block font-mono text-[11px] uppercase tracking-[0.16em] text-muted">
                      {r.code}
                      {dirty[r.code] ? <span className="ml-2 text-ember">未保存</span> : null}
                    </span>
                    <span className="mt-1 block text-[12px] leading-relaxed text-muted">{r.note}</span>
                  </button>
                </td>
                <TD>
                  <span
                    className={`inline-flex items-center border px-2 py-0.5 font-mono text-[11px] uppercase tracking-[0.14em] ${PHASE_CLASS[r.phase]}`}
                  >
                    {cupPhaseLabel[r.phase]}
                  </span>
                </TD>
                <TD className="whitespace-nowrap text-muted">{r.enroll}</TD>
                <TD className="whitespace-nowrap text-muted">{r.window}</TD>
                <TD className="text-right tabular-nums">
                  {r.teams}
                  {r.cap ? <span className="text-muted"> / {r.cap}</span> : null}
                </TD>
                <TD className="text-right tabular-nums">{yuan(r.purse)}</TD>
                <TD className="text-right">
                  <div className="flex items-center justify-end gap-1">
                    <Button variant="ghost" size="sm" title="推进到下一个状态" onClick={() => advance(r.code)}>
                      推进
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      title="删除赛季"
                      aria-label={`删除 ${r.code}`}
                      onClick={() => remove(r.code)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </TD>
              </TR>
            ))}
            {!rows.length && (
              <TR>
                <TD colSpan={7}>
                  <EmptyBlock title="还没有赛季" hint="用右上角的「新建赛季」建第一个。" />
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
                  title="复制到剪贴板"
                  onClick={() => {
                    void navigator.clipboard
                      .writeText(`${window.location.origin}/worlds-edge-cup#signup?season=${current.code}`)
                      .then(() => toast.success("报名链接已复制"))
                      .catch(() => toast.error("剪贴板不可用"));
                  }}
                >
                  <Copy className="h-3.5 w-3.5" />
                  报名链接
                </Button>
                <Button variant="ghost" size="sm" title="还原内置模板" onClick={() => revert(current.code)}>
                  <RotateCcw className="h-3.5 w-3.5" />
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

          {tab === "overview" && (
            <SeasonOverview row={current} patch={(next) => patch(current.code, next)} />
          )}
          {tab === "maps" && (
            <SeasonMaps row={current} patch={(next) => patch(current.code, next)} />
          )}
          {tab === "prizes" && (
            <SeasonPrizes row={current} patch={(next) => patch(current.code, next)} />
          )}
          {tab === "require" && (
            <SeasonRequire row={current} patch={(next) => patch(current.code, next)} />
          )}
          {tab === "stages" && <SeasonStages row={current} />}
        </Panel>
      )}
    </div>
  );
}

/* --------------------------------- 页签 ---------------------------------- */

function SeasonOverview({ row, patch }: { row: CupSeason; patch: (next: Partial<CupSeason>) => void }) {
  const [format, setFormat] = useState("points");
  return (
    <div className="grid gap-3 px-4 py-4 md:grid-cols-3">
      <div>
        <Label htmlFor="ov-name">赛季名称</Label>
        <Input id="ov-name" value={row.name} onChange={(e) => patch({ name: e.target.value })} />
      </div>
      <div>
        <Label htmlFor="ov-format">赛制</Label>
        <Select id="ov-format" value={format} onChange={(e) => setFormat(e.target.value)}>
          {cupSeasonFormats.map((f) => (
            <option key={f.value} value={f.value}>
              {f.label}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor="ov-phase">状态</Label>
        <Select
          id="ov-phase"
          value={row.phase}
          onChange={(e) => patch({ phase: e.target.value as CupSeasonPhase })}
        >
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
        <Label htmlFor="ov-cap">队伍上限</Label>
        <Input
          id="ov-cap"
          type="number"
          min={0}
          step={1}
          value={row.cap}
          onChange={(e) => patch({ cap: Number(e.target.value) })}
        />
      </div>
      <div>
        <Label htmlFor="ov-teams">已报名队伍</Label>
        <Input
          id="ov-teams"
          type="number"
          min={0}
          step={1}
          value={row.teams}
          onChange={(e) => patch({ teams: Number(e.target.value) })}
        />
      </div>
      <div>
        <Label htmlFor="ov-purse">现金奖池（元）</Label>
        <Input
          id="ov-purse"
          type="number"
          min={0}
          step={50}
          value={row.purse}
          onChange={(e) => patch({ purse: Number(e.target.value) })}
        />
      </div>
      <div className="md:col-span-3">
        <Label htmlFor="ov-note">备注</Label>
        <Textarea id="ov-note" rows={2} value={row.note} onChange={(e) => patch({ note: e.target.value })} />
      </div>
    </div>
  );
}

function SeasonMaps({ row, patch }: { row: CupSeason; patch: (next: Partial<CupSeason>) => void }) {
  const set = (i: number, key: "rounds" | "maps", value: string) =>
    patch({ maps: row.maps.map((m, j) => (j === i ? { ...m, [key]: value } : m)) });
  return (
    <div className="px-4 py-4">
      <Toolbar>
        <ToolbarField label="说明" className="flex-1">
          <p className="text-[12px] leading-relaxed text-muted">
            每轮从净分排名，地图轮换写在赛季上。轮次数与每轮局数按赛制走，这里只配「哪几局打哪张图」。
          </p>
        </ToolbarField>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => patch({ maps: [...row.maps, { rounds: "", maps: "" }] })}
        >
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
                <Input
                  className="max-w-[240px]"
                  value={m.rounds}
                  placeholder="第 1–2 局"
                  onChange={(e) => set(i, "rounds", e.target.value)}
                />
              </TD>
              <TD>
                <Input
                  className="max-w-[360px]"
                  value={m.maps}
                  placeholder="世界尽头"
                  onChange={(e) => set(i, "maps", e.target.value)}
                />
              </TD>
              <TD className="text-right">
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label="删除这一轮"
                  onClick={() => patch({ maps: row.maps.filter((_, j) => j !== i) })}
                >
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

function SeasonPrizes({ row, patch }: { row: CupSeason; patch: (next: Partial<CupSeason>) => void }) {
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
            明细与概览里的「现金奖池」总数分开记——总数用于指标块，明细用于赛事页展示。实物奖品在赛事页的赞助卡里。
          </p>
        </ToolbarField>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => patch({ prizes: [...row.prizes, { place: "", amount: "" }] })}
        >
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
                <Input
                  className="max-w-[240px]"
                  value={p.place}
                  placeholder="冠军"
                  onChange={(e) => set(i, "place", e.target.value)}
                />
              </TD>
              <TD>
                <Input
                  className="max-w-[360px]"
                  value={p.amount}
                  placeholder="1,200 元"
                  onChange={(e) => set(i, "amount", e.target.value)}
                />
              </TD>
              <TD className="text-right">
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label="删除这一档"
                  onClick={() => patch({ prizes: row.prizes.filter((_, j) => j !== i) })}
                >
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

function SeasonRequire({ row, patch }: { row: CupSeason; patch: (next: Partial<CupSeason>) => void }) {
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
        <Input
          id="rq-level"
          type="number"
          min={0}
          step={1}
          value={row.require.level}
          onChange={(e) => set("level", Number(e.target.value))}
        />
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
          这四项会渲染到赛事页「参赛须知」那一章的报名要求块。等级与人数是硬门槛，报名页在前端就拦一道。
        </p>
      </div>
    </div>
  );
}

/** 阶段日程跟赛季共用一份模板——每届的阶段结构一样，只有日期不同。 */
function SeasonStages({ row }: { row: CupSeason }) {
  return (
    <div className="px-4 py-4">
      <Toolbar>
        <ToolbarField label="说明" className="flex-1">
          <p className="text-[12px] leading-relaxed text-muted">
            阶段结构全赛季共用，日期跟着比赛窗口走。要改单届的日期在赛事管理里改这一届的 tournament。
          </p>
        </ToolbarField>
        <span className="shrink-0 font-mono text-[12px] uppercase tracking-[0.14em] text-muted">
          {row.window}
        </span>
      </Toolbar>
      <TableWrap>
        <THead>
          <TR>
            <TH>日期 / 开赛</TH>
            <TH>比赛阶段</TH>
            <TH>每房赛制</TH>
            <TH>分组与晋级</TH>
          </TR>
        </THead>
        <tbody>
          {cupStages.map((st) => (
            <TR key={st.phase + st.date}>
              <TD className="whitespace-nowrap">
                <span className="font-semibold text-ink">{st.date}</span>
                <span className="ml-2 text-muted">{st.time}</span>
              </TD>
              <TD className="font-semibold text-ink">{st.phase}</TD>
              <TD className="whitespace-nowrap text-muted">{st.rules}</TD>
              <TD className="text-muted">{st.detail}</TD>
            </TR>
          ))}
        </tbody>
      </TableWrap>
      <p className="mt-3 flex gap-2 text-[12px] leading-relaxed text-muted">
        <MapIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ember" />
        地图轮换见「地图轮换」页签，奖池明细见「奖池」页签。
      </p>
    </div>
  );
}