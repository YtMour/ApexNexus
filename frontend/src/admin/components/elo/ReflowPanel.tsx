import { useMemo, useState, type ChangeEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Undo2, Upload } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Field, Input, Label, Select } from "@/components/ui/form";
import { api, qk } from "@/lib/api";
import { formatDateTime, statusLabel } from "@/lib/format";
import type { TournamentView } from "@/lib/types";
import { cn } from "@/lib/utils";

import { Meta, Panel, PanelHead, TD, TH, THead, TR, TableWrap } from "../AdminKit";
import { eloKeys, formatDelta, formatElo, readCsv, refreshElo, sortCsv, type PickedCsv } from "./shared";

/** 删队重排的预览回包（后端 service.ReflowPreviewOut）。 */
interface ReflowPreview {
  problem: { title: string; items: string[] } | null;
  result: {
    orders: string[][];
    orderHash: string;
    audit: { game: number; team: string; oldPlace: number; newPlace: number; kills: number; oldScore: number; newScore: number; delta: number }[];
    summary: { team: string; oldScore: number; newScore: number; kills: number; ranks: number[] }[];
    ties: string[];
    source: string;
    removed: string[];
  } | null;
  elo: { overstatId: string; name: string; team: string; before: number; delta: number; after: number }[];
  batchHash: string;
  prevImportId: string;
  affected: string[];
  teams: { team: string; oldScore: number; newScore: number; kills: number; ranks: number[] }[];
}

interface ReflowVersion {
  id: string;
  label: string;
  mode: string;
  status: string;
  dqTeams: string[];
  batchHash: string;
  createdAt: string;
  affected: string[];
}

/** 逐局原始名次表 → 每局 20 槽清单（空槽 = 被删队占的名次）。 */
function parseOrders(text: string): string[][] {
  const rows = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim());
  const cells = (line: string) =>
    line.split(/,/) .map((cell) => cell.replace(/^"|"$/g, "").trim());
  const header = cells(rows[0] ?? "");
  const matchIdx = header.findIndex((cell) => /^match$/i.test(cell));
  const teamIdx = header.findIndex((cell) => /^team name$/i.test(cell));
  const placeIdx = header.findIndex((cell) => /^placement$/i.test(cell));
  const orders: string[][] = [];
  for (const row of rows.slice(1)) {
    const line = cells(row);
    const game = Number(line[matchIdx]) - 1;
    const place = Number(line[placeIdx]) - 1;
    if (game < 0 || place < 0) continue;
    while (orders.length <= game) orders.push(Array<string>(20).fill(""));
    orders[game][place] = line[teamIdx] ?? "";
  }
  return orders;
}

/** 单局 CSV 里的队名并集——删队勾选框用。 */
function teamNames(files: PickedCsv[]): string[] {
  const seen = new Set<string>();
  for (const file of files) {
    if (file.kind !== "game") continue;
    const rows = file.text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim());
    const header = rows[0] ?? "";
    const idx = header.split(",").findIndex((cell) => cell.replace(/"/g, "").trim() === "Team Name");
    if (idx < 0) continue;
    for (const row of rows.slice(1)) {
      const team = row.split(",")[idx]?.replace(/"/g, "").trim();
      if (team) seen.add(team);
    }
  }
  return [...seen].sort();
}

/** 删队重排：上传八张表 → 选删队 → 预览核对 → 确认结算 → 版本回滚。 */
export function ReflowPanel({ target }: { target: string }) {
  const queryClient = useQueryClient();
  const tournamentsQuery = useQuery({
    queryKey: qk.admin("tournaments"),
    queryFn: () => api.get<{ items: TournamentView[] }>("/admin/tournaments"),
  });
  const tournaments = (tournamentsQuery.data?.items ?? []).filter((item) =>
    ["checkin", "ongoing", "finished"].includes(item.status),
  );

  const [choice, setChoice] = useState(target);
  const [files, setFiles] = useState<PickedCsv[]>([]);
  const [orderFile, setOrderFile] = useState<PickedCsv | null>(null);
  const [orders, setOrders] = useState<string[][]>([]);
  const [label, setLabel] = useState("");
  const [mode, setMode] = useState("reflow");
  const [dq, setDq] = useState<string[]>([]);
  const [preview, setPreview] = useState<ReflowPreview | null>(null);
  const [showAudit, setShowAudit] = useState(false);

  const names = useMemo(() => teamNames(files), [files]);

  const versionsQuery = useQuery({
    queryKey: [...eloKeys.imports, "reflow-versions", choice],
    queryFn: () => api.get<{ items: ReflowVersion[] }>(`/admin/elo/reflow/versions?tournamentId=${choice}`),
    enabled: choice.length > 0,
  });

  const body = () => ({
    tournamentId: choice,
    label: label.trim(),
    mode,
    dqTeams: dq,
    orders: orders.length > 0 ? orders : undefined,
    files: files.map(({ name, text }) => ({ name, text })),
  });

  const previewMutation = useMutation({
    mutationFn: () => api.post<{ preview: ReflowPreview }>("/admin/elo/reflow/preview", body()),
    onSuccess: (done) => setPreview(done.preview),
    onError: (error) => toast.error((error as Error).message),
  });
  const applyMutation = useMutation({
    mutationFn: () => api.post<{ preview: ReflowPreview; version: ReflowVersion }>("/admin/elo/reflow/apply", body()),
    onSuccess: (done) => {
      toast.success(`重排已结算：版本 ${done.version.id.slice(0, 8)}`);
      setPreview(done.preview);
      refreshElo(queryClient);
      void queryClient.invalidateQueries({ queryKey: [...eloKeys.imports, "reflow-versions", choice] });
    },
    onError: (error) => toast.error((error as Error).message),
  });
  const rollbackMutation = useMutation({
    mutationFn: (versionId: string) => api.post<{ ok: boolean }>("/admin/elo/reflow/rollback", { versionId }),
    onSuccess: () => {
      toast.success("已回滚：旧导入行请回，积分榜与 ELO 重写");
      refreshElo(queryClient);
      void queryClient.invalidateQueries({ queryKey: [...eloKeys.imports, "reflow-versions", choice] });
      setPreview(null);
    },
    onError: (error) => toast.error((error as Error).message),
  });
  const busy = previewMutation.isPending || applyMutation.isPending;

  const onFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const picked = await Promise.all([...(event.target.files ?? [])].map(readCsv));
    setFiles(sortCsv([...files.filter((f) => f.kind !== "game" || true), ...picked].filter((f, i, all) => all.findIndex((g) => g.key === f.key) === i)));
    setPreview(null);
  };
  const onOrders = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const picked = await readCsv(file);
    setOrderFile(picked);
    setOrders(parseOrders(picked.text));
    setPreview(null);
  };

  return (
    <div className="space-y-4">
      <Panel>
        <PanelHead title="选比赛、传八张表、点删队" icon={Upload} />
        <div className="space-y-4 p-4">
          <div className="grid gap-4 lg:grid-cols-3">
            <Field className="min-w-0">
              <Label htmlFor="reflow-target">比赛</Label>
              <Select id="reflow-target" value={choice} onChange={(event) => { setChoice(event.target.value); setPreview(null); }}>
                <option value="">请选择</option>
                {tournaments.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title} · {formatDateTime(item.startsAt)} · {statusLabel(item.status)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field className="min-w-0">
              <Label htmlFor="reflow-mode">赛制</Label>
              <Select id="reflow-mode" value={mode} onChange={(event) => setMode(event.target.value)}>
                <option value="reflow">取消资格并逐局递补</option>
                <option value="delete-only">仅删除不递补</option>
              </Select>
            </Field>
            <Field className="min-w-0">
              <Label htmlFor="reflow-label">版本备注</Label>
              <Input id="reflow-label" value={label} onChange={(event) => setLabel(event.target.value)} placeholder="例：金属杯 #3 删 P20" />
            </Field>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Field>
              <Label htmlFor="reflow-files">八张 CSV（六局 + 两张总表）</Label>
              <Input id="reflow-files" type="file" multiple accept=".csv" onChange={onFiles} />
              <span className="text-[11px] text-muted">已手动删完队的表直接传，删队留空即可。</span>
            </Field>
            <Field>
              <Label htmlFor="reflow-orders">逐局原始名次表（可选）</Label>
              <Input id="reflow-orders" type="file" accept=".csv" onChange={onOrders} />
              <span className="text-[11px] text-muted">
                {orderFile ? `已读：${orderFile.name}` : "表头 Match,Team Name,Placement；没有时按原名次分推断。"}
              </span>
            </Field>
          </div>

          {names.length > 0 ? (
            <div>
              <Label>取消资格的战队</Label>
              <div className="mt-2 grid gap-1.5 sm:grid-cols-3 lg:grid-cols-5">
                {names.map((name) => (
                  <label key={name} className="flex items-center gap-2 text-[12px] text-muted">
                    <input
                      type="checkbox"
                      checked={dq.includes(name)}
                      onChange={(event) => {
                        setDq(event.target.checked ? [...dq, name] : dq.filter((item) => item !== name));
                        setPreview(null);
                      }}
                    />
                    {name}
                  </label>
                ))}
              </div>
            </div>
          ) : null}

          <div className="flex items-center gap-3">
            <Button disabled={!choice || files.length === 0 || busy} onClick={() => previewMutation.mutate()}>
              {previewMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              预览核对
            </Button>
            {files.length > 0 ? <Meta>{files.length} 份文件 · 队伍 {names.length} 支{dq.length > 0 ? ` · 删 ${dq.join("、")}` : ""}</Meta> : null}
          </div>
        </div>
      </Panel>

      {preview?.problem ? (
        <Panel>
          <PanelHead title="文件本身有问题" icon={Upload} />
          <div className="space-y-2 p-4 text-[12px] text-muted">
            <p className="text-ember">{preview.problem.title}</p>
            {preview.problem.items.map((item) => <p key={item}>{item}</p>)}
          </div>
        </Panel>
      ) : null}

      {preview?.result ? (
        <Panel>
          <PanelHead title={`核对：${preview.result.summary.length} 队 · ${preview.result.audit.length} 条出场`} icon={Upload} />
          <div className="space-y-4 p-4">
            <p className="text-[12px] text-muted">
              {preview.result.source}
              {preview.result.removed.length > 0 ? ` 移除：${preview.result.removed.join("、")}。` : " 未额外删队。"}
              {preview.result.ties.length > 0 ? ` 同分核对官网：${preview.result.ties.join("；")}。` : ""}
            </p>
            <TableWrap>
              <THead>
                <TH>队伍</TH><TH>旧分</TH><TH>新分</TH><TH>总击杀</TH><TH>逐局名次</TH>
              </THead>
              <tbody>
                {preview.result.summary.map((row) => (
                  <TR key={row.team}>
                    <TD>{row.team}</TD>
                    <TD>{row.oldScore}</TD>
                    <TD className={cn(row.newScore !== row.oldScore && "text-ember")}>{row.newScore}</TD>
                    <TD>{row.kills}</TD>
                    <TD className="font-mono text-[11px]">{row.ranks.join(",")}</TD>
                  </TR>
                ))}
              </tbody>
            </TableWrap>

            <div>
              <Button variant="secondary" size="sm" onClick={() => setShowAudit(!showAudit)}>
                {showAudit ? "收起逐局核对" : `展开逐局核对（${preview.result.audit.length} 行）`}
              </Button>
              {showAudit ? (
                <div className="mt-3 max-h-96 overflow-auto">
                  <TableWrap>
                    <THead>
                      <TH>局</TH><TH>队伍</TH><TH>原名次</TH><TH>新名次</TH><TH>击杀</TH><TH>原分</TH><TH>新分</TH><TH>分差</TH>
                    </THead>
                    <tbody>
                      {preview.result.audit.map((row, index) => (
                        <TR key={`${row.game}-${row.team}-${index}`}>
                          <TD>{row.game}</TD><TD>{row.team}</TD><TD>{row.oldPlace}</TD><TD>{row.newPlace}</TD>
                          <TD>{row.kills}</TD><TD>{row.oldScore}</TD><TD>{row.newScore}</TD>
                          <TD className={cn(row.delta > 0 && "text-ember")}>{row.delta > 0 ? `+${row.delta}` : row.delta}</TD>
                        </TR>
                      ))}
                    </tbody>
                  </TableWrap>
                </div>
              ) : null}
            </div>

            {preview.elo.length > 0 ? (
              <div>
                <Label>ELO 预览（{preview.elo.length} 人）</Label>
                <div className="mt-2 max-h-80 overflow-auto">
                  <TableWrap>
                    <THead>
                      <TH>选手</TH><TH>队</TH><TH>赛前</TH><TH>变动</TH><TH>赛后</TH>
                    </THead>
                    <tbody>
                      {preview.elo.map((row) => (
                        <TR key={row.overstatId}>
                          <TD>{row.name}</TD><TD>{row.team}</TD>
                          <TD>{formatElo(row.before)}</TD>
                          <TD className={cn(row.delta >= 0 ? "text-ok" : "text-ember")}>{formatDelta(row.delta)}</TD>
                          <TD>{formatElo(row.after)}</TD>
                        </TR>
                      ))}
                    </tbody>
                  </TableWrap>
                </div>
              </div>
            ) : null}

            {preview.affected.length > 0 ? (
              <p className="text-[12px] text-muted">后续已结算（重放自动带上）：{preview.affected.join("、")}</p>
            ) : null}

            <div className="flex items-center gap-3">
              <Button disabled={busy} onClick={() => applyMutation.mutate()}>
                {applyMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                确认结算
              </Button>
              <Meta>批次 {preview.batchHash.slice(0, 12)}——同批重复提交返回原版本</Meta>
            </div>
          </div>
        </Panel>
      ) : null}

      {versionsQuery.data?.items?.length ? (
        <Panel>
          <PanelHead title="版本" icon={Upload} />
          <TableWrap>
            <THead>
              <TH>版本</TH><TH>赛制</TH><TH>删队</TH><TH>状态</TH><TH>时间</TH><TH />
            </THead>
            <tbody>
              {versionsQuery.data.items.map((row) => (
                <TR key={row.id}>
                  <TD>{row.label || row.id.slice(0, 8)}</TD>
                  <TD>{row.mode === "delete-only" ? "仅删除" : "递补"}</TD>
                  <TD>{row.dqTeams.join("、") || "—"}</TD>
                  <TD>{row.status === "applied" ? "已结算" : "已回滚"}</TD>
                  <TD>{formatDateTime(row.createdAt)}</TD>
                  <TD className="text-right">
                    {row.status === "applied" ? (
                      <Button variant="secondary" size="sm" disabled={rollbackMutation.isPending}
                        onClick={() => rollbackMutation.mutate(row.id)}>
                        <Undo2 className="h-3.5 w-3.5" /> 回滚
                      </Button>
                    ) : null}
                  </TD>
                </TR>
              ))}
            </tbody>
          </TableWrap>
        </Panel>
      ) : null}
    </div>
  );
}