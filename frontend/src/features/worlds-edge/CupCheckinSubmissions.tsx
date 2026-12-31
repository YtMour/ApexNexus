import { useState } from "react";

import { useMutation, useQuery } from "@tanstack/react-query";

import { api } from "@/lib/api";
import cupLogo from "./assets/logo.webp";
import { CupLightbox, useCupLightbox } from "./CupLightbox";
import "./checkin.css";

/**
 * 世界尽头杯 · 收集页提交面板（波 P126，P126.6 主题对齐）。
 *
 * 无壳内容层——CupCheckin 的「提交查询」tab 与 /cup-checkin/submissions
 * 深链共用。隐私口径：公开列表只露队徽 / 头像 / 昵称,账号密码走查询表。
 */

interface CheckinEntry {
  id: string;
  teamName: string;
  teamTag: string;
  captainNick: string;
  captainUsername: string;
  captainContact: string;
  status: string;
  createdAt: string;
  teamLogoUrl: string;
  captainAvatar: string;
  rankShotUrl: string;
  historyRankShotUrl: string;
  players: { nick: string; contact?: string; username?: string }[];
}

/** 波 P126.5 隐私口径：公开列表只露队徽 + 头像；排位/历史/账号/联系方式留在开通链与 CSV。 */
const IMG_LABELS: { key: keyof CheckinEntry; label: string }[] = [
  { key: "teamLogoUrl", label: "队徽" },
  { key: "captainAvatar", label: "头像" },
];

const statusMeta: Record<string, { label: string; cls: string }> = {
  collected: { label: "待开通", cls: "wait" },
  provisioned: { label: "已开通", cls: "ok" },
  rejected: { label: "已退回", cls: "back" },
};

function timeText(iso: string) {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

interface LookupCred {
  username: string;
  password: string;
  role: string;
  nick: string;
  avatar?: string;
}
interface LookupResult {
  teamName: string;
  teamTag: string;
  status: string;
  credentials: LookupCred[];
}

export function CupCheckinSubmissionsPanel() {
  const lightbox = useCupLightbox();
  const q = useQuery({
    queryKey: ["cup-checkins"],
    queryFn: () => api.get<{ items: CheckinEntry[]; total: number }>("/cup/checkin/submissions"),
  });

  const [query, setQuery] = useState("");
  const lookup = useMutation({
    mutationFn: (qq: string) => api.get<LookupResult>(`/cup/checkin/lookup?q=${encodeURIComponent(qq)}`),
  });

  const items = q.data?.items ?? [];
  const lk = lookup.data;
  const total = q.data?.total ?? 0;
  const ready = items.filter((e) => e.status === "provisioned").length;
  const players = items.reduce((n, e) => n + e.players.length + 1, 0);

  return (
    <div className="cup-checkin">
      <div className="wrap">
        {/* hero 条 */}
        <div className="hero" style={{ margin: "0 calc(min(94vw, 1240px) * -0.0357)", borderTop: 0 }}>
          <div className="in">
            <i className="dino" aria-hidden />
            <div>
              <h1>
                提交 <b>· 查询</b>
              </h1>
              <p>收集页收到的全部表单。公开列表只露队徽 / 头像 / 昵称，账号密码凭队标自查。</p>
            </div>
            <div className="tagline">✦ 共 {total} 份提交</div>
          </div>
        </div>

        {/* 统计 */}
        <div className="stat mb-5">
          <div>
            <b>{total}</b>
            <span>提交总数</span>
          </div>
          <div>
            <b>{ready}</b>
            <span>已开通</span>
          </div>
          <div>
            <b>{players}</b>
            <span>累计人数（含队长）</span>
          </div>
        </div>

        {/* 账号查询 */}
        <search className="block">
          <section className="paper mb-5">
            <div className="flex flex-wrap items-center gap-3">
              <div>
                <h2 className="sec-title mb-0">
                  <span className="no">🔍</span>账号查询
                  <span className="star" aria-hidden>
                    ✦
                  </span>
                </h2>
                <p className="text-[12.5px] text-[#8fb0cd]">队长输队标（或队长账号）查自己的账号密码。开通完成后才显示凭据。</p>
              </div>
              <form
                className="ml-auto flex flex-wrap items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (query.trim()) lookup.mutate(query.trim());
                }}
              >
                <label className="sr-only" htmlFor="checkin-lookup">
                  队标或队长账号
                </label>
                <input
                  id="checkin-lookup"
                  type="search"
                  name="q"
                  className="inp w-full min-w-[200px] sm:w-56"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="队标 / 队长账号"
                  autoComplete="off"
                />
                <button type="submit" className="btn gold" disabled={lookup.isPending}>
                  {lookup.isPending ? "查询中…" : "查询"}
                </button>
              </form>
            </div>

            {lk && (
              <div className="mt-4 border-t-2 border-[#2b5c8f] pt-4">
                <p className="text-[15px] font-black text-[#cdf0ff]">
                  {lk.teamName} <span className="badge tag ml-1">{lk.teamTag}</span>
                  <span className="ml-2 text-[12px] font-normal text-[#8fb0cd]">{lk.status === "provisioned" ? "已开通" : "未开通——暂无凭据"}</span>
                </p>
                {lk.credentials.length > 0 && (
                  <div className="mt-3 overflow-x-auto">
                    <table className="creds w-full">
                      <thead>
                        <tr>
                          <th>角色</th>
                          <th>昵称</th>
                          <th>账号</th>
                          <th>密码</th>
                        </tr>
                      </thead>
                      <tbody>
                        {lk.credentials.map((c) => (
                          <tr key={c.username}>
                            <td>
                              <span className={`badge ${c.role === "captain" ? "tag" : "ok"}`}>{c.role === "captain" ? "队长" : "队员"}</span>
                            </td>
                            <td>{c.nick || "—"}</td>
                            <td className="mono">{c.username}</td>
                            <td className="mono">{c.password}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
            {lookup.isError && (
              <p role="alert" className="mt-3 text-sm text-[#ff9b8c]">
                {typeof lookup.error === "object" && lookup.error && "message" in lookup.error
                  ? String((lookup.error as { message: string }).message)
                  : "查询失败"}
              </p>
            )}
          </section>
        </search>

        {/* 列表 */}
        <h2 className="sec-title px-1">
          <span className="no">📋</span>全部提交
          <span className="star" aria-hidden>
            ✦
          </span>
        </h2>
        <div className="stack">
          {q.isLoading && <p className="text-sm text-[#8fb0cd]">读取中…</p>}
          {q.isError && <div className="alert">读取失败</div>}
          {q.data?.total === 0 && <p className="text-sm text-[#8fb0cd]">还没有提交。</p>}
          {items.map((e) => {
            const meta = statusMeta[e.status] ?? { label: e.status, cls: "tag" };
            return (
              <div key={e.id} className="entry">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-[16px] font-black text-[#cdf0ff]">{e.teamName}</h3>
                  <span className="badge tag">{e.teamTag}</span>
                  <span className={`badge ${meta.cls}`}>{meta.label}</span>
                  <span className="ml-auto text-[12px] text-[#8fb0cd]">{timeText(e.createdAt)}</span>
                </div>
                <div className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
                  <div className="rounded-[16px] border-2 border-[#2b5c8f] bg-[#0b2b4a] px-3 py-2">
                    <span className="text-[11.5px] text-[#8fb0cd]">队长</span>
                    <p className="text-[#e9f5ff]">{e.captainNick}</p>
                  </div>
                  <div className="rounded-[16px] border-2 border-[#2b5c8f] bg-[#0b2b4a] px-3 py-2">
                    <span className="text-[11.5px] text-[#8fb0cd]">队员（{e.players.length}）</span>
                    <p className="text-[#e9f5ff]">{e.players.length === 0 ? "—" : e.players.map((p) => p.nick).join("、")}</p>
                  </div>
                </div>
                {IMG_LABELS.some(({ key }) => e[key]) && (
                  <div className="mt-3 flex flex-wrap gap-3">
                    {IMG_LABELS.filter(({ key }) => e[key]).map(({ key, label }) => (
                      <button key={key} type="button" className="group block" title={`${label} · 点击放大`} onClick={() => lightbox.open(String(e[key]))}>
                        <img
                          src={String(e[key])}
                          alt={label}
                          className="h-16 w-16 rounded-[14px] border-2 border-[#2b5c8f] object-cover transition group-hover:border-[#f6bd4a] group-hover:shadow-[0_4px_12px_#02101f2b]"
                        />
                        <span className="mt-1 block text-center text-[10.5px] text-[#8fb0cd]">{label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <CupLightbox src={lightbox.src} onClose={lightbox.close} />
    </div>
  );
}

/** 深链壳: /cup-checkin/submissions（tab 版由 CupCheckin 承载）。 */
export default function CupCheckinSubmissions() {
  return (
    <div className="min-h-dvh bg-[#08203a]">
      <header className="cup-checkin">
        <div className="topbar" style={{ position: "static" }}>
          <div className="in">
            <img src={cupLogo} alt="世界尽头杯" />
            <span className="brand">
              世界尽头杯 · 提交审核
              <small>世界尽头电竞俱乐部 × Evo</small>
            </span>
          </div>
        </div>
      </header>
      <CupCheckinSubmissionsPanel />
    </div>
  );
}