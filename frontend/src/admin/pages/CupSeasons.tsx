/**
 * 杯赛管理（波 P144）——赛季的创建与推进。
 *
 * 这一页原来叫「杯赛名单」，链路是甲方回填 CSV → 导入 → 勾选批量开通账号
 * → 导出账号密码清单发回甲方。账户体系回归站点常规注册流程之后那条链路
 * 作废了：账号谁都能注册，杯赛只认赛季内的报名记录。
 *
 * 于是这一屏改成管赛季本身——报名窗口、赛制、奖池都挂在赛季上。
 * 数据暂存本地（cupSeasons 那份），后端接口定了换成 query + mutation 即可，
 * 表格与表单不用动。
 */
import { useState, type FormEvent } from "react";
import { CalendarDays, CalendarPlus, Layers, Shield, Trophy, Users, Wallet } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/form";
import {
  cupPhaseLabel,
  cupSeasonFormats,
  cupSeasons,
  type CupSeason,
  type CupSeasonPhase,
} from "@/features/worlds-edge/event";

import {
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
} from "../components/AdminKit";

const PHASE_ORDER: CupSeasonPhase[] = ["planning", "signup", "live", "done"];

const PHASE_CLASS: Record<CupSeasonPhase, string> = {
  planning: "border-line text-muted",
  signup: "border-sky-400/50 text-sky-300",
  live: "border-transparent bg-ember text-white",
  done: "border-line/60 text-muted/70",
};

function yuan(n: number) {
  return n ? `${n.toLocaleString("zh-CN")} 元` : "—";
}

export default function CupSeasons() {
  const [rows, setRows] = useState<CupSeason[]>(() => cupSeasons.map((x) => ({ ...x })));
  const [open, setOpen] = useState(false);

  const live = rows.filter((r) => r.phase === "live" || r.phase === "signup").length;
  const teams = rows.reduce((n, r) => n + r.teams, 0);
  const purse = rows.reduce((n, r) => n + r.purse, 0);
  /* 名额上限只看开放中的赛季——两个赛季的 cap 加起来是 416，
     既不是容量也不是占用，读起来像 bug */
  const cap = rows.filter((r) => r.phase === "signup" || r.phase === "live").reduce((n, r) => n + r.cap, 0);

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
      },
      ...prev,
    ]);
    setOpen(false);
    toast.success(`${name} 已创建，状态：筹备中`);
  }

  function advance(code: string) {
    setRows((prev) =>
      prev.map((r) =>
        r.code === code
          ? { ...r, phase: PHASE_ORDER[(PHASE_ORDER.indexOf(r.phase) + 1) % PHASE_ORDER.length] }
          : r,
      ),
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Cup · Seasons"
        title="杯赛管理"
        description="赛季是杯赛的容器——报名窗口、赛制、奖池都挂在赛季上。战队与选手的注册走站点常规流程，杯赛只认赛季内的报名记录。"
        actions={
          <Button onClick={() => setOpen((v) => !v)} aria-expanded={open}>
            <CalendarPlus className="h-4 w-4" />
            {open ? "收起表单" : "新建赛季"}
          </Button>
        }
        meta={
          <>
            <span>开放赛季 {live}</span>
            <span>累计队伍 {teams}</span>
            <span>名额上限 {cap || "不限"}</span>
            <span>累计奖池 {yuan(purse)}</span>
          </>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="开放赛季" value={live} hint="报名中 + 进行中" icon={CalendarDays} tone="ember" />
        <Metric label="累计队伍" value={teams} hint="全部赛季合计" icon={Users} />
        <Metric label="名额上限" value={cap || "不限"} hint="开放赛季的 cap" icon={Layers} />
        <Metric label="累计奖池" value={yuan(purse)} hint="历史赛季不再发放" icon={Wallet} tone="ember" />
      </div>

      {open && (
        <Panel>
          <PanelHead title="新建赛季" hint="状态初始为筹备中" icon={CalendarPlus} />
          {/* PanelHead 只吃 title / hint / action / icon，说明文案走下面那行 */}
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
        <PanelHead title="赛季列表" hint={`${rows.length} 个`} icon={Trophy} />
        <TableWrap>
          <THead>
              <TR>
                <TH>赛季</TH>
                <TH>状态</TH>
                <TH>报名窗口</TH>
                <TH>比赛窗口</TH>
                <TH className="text-right">队伍</TH>
                <TH className="text-right">奖池</TH>
                <TH className="text-right">推进</TH>
              </TR>
            </THead>
            <tbody>
              {rows.map((r) => (
                <TR key={r.code}>
                  <TD>
                    <div className="font-semibold text-ink">{r.name}</div>
                    <div className="mt-0.5 font-mono text-[11px] uppercase tracking-[0.16em] text-muted">
                      {r.code}
                    </div>
                    <div className="mt-1 text-[12px] leading-relaxed text-muted">{r.note}</div>
                  </TD>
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
                    <Button
                      variant="ghost"
                      size="sm"
                      title={`推进到${cupPhaseLabel[PHASE_ORDER[(PHASE_ORDER.indexOf(r.phase) + 1) % PHASE_ORDER.length]]}`}
                      onClick={() => advance(r.code)}
                    >
                      推进
                    </Button>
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
        <div className="flex flex-wrap gap-x-6 gap-y-2 border-t border-line px-4 py-3 text-[12px] leading-relaxed text-muted">
          <p className="flex gap-2">
            <Shield className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ember" />
            赛季进入「进行中」后报名窗口关闭，队伍名单锁定为当届参赛名单。
          </p>
          <p className="flex gap-2">
            <Users className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ember" />
            战队与选手的注册走站点常规流程，杯赛只认赛季内的报名记录。
          </p>
          <p className="flex gap-2">
            <Trophy className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ember" />
            奖池与实物奖品挂在赛季上，历史赛季的奖池不再发放。
          </p>
        </div>
      </Panel>
    </div>
  );
}