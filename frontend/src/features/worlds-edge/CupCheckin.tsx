import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";

import { api } from "@/lib/api";
import cupLogo from "./assets/logo.webp";
import exampleRank from "./assets/example-rank.webp";
import exampleHistory from "./assets/example-history.webp";
import { CupCheckinSubmissionsPanel } from "./CupCheckinSubmissions";
import { CupLightbox, useCupLightbox } from "./CupLightbox";
import "./checkin.css";

/**
 * 世界尽头杯 · 队长收集页（波 P126，P126.6 主题对齐杯赛页）
 *
 * 身份直接抄 WorldsEdgeCup 的 .worlds-edge：天空底 + 白卡 2px 蓝边 28px
 * 波 P140：折角金线纸卡、雪村 hero、ammo/rounds 杯徽。
 * 作用域换成 .cup-checkin（独立单页，不借 AppShell）。
 * 表单规范来自 modern-web-guidance(forms)：label 关联、form+submit、
 * fieldset/legend、role=alert、46px 触控。
 */

interface CheckinMember {
  username: string;
  nick: string;
  contact: string;
  avatarUrl: string;
  rankShotUrl: string;
  histRankUrl: string;
}

interface ImageSlotState {
  url: string;
  thumb?: string;
}

interface CheckinResult {
  id: string;
  teamName: string;
  teamTag: string;
  captainNick: string;
  status: string;
}

async function uploadCheckinImage(kind: string, file: File): Promise<ImageSlotState> {
  const fd = new FormData();
  fd.append("file", file);
  const r = await fetch(`/api/cup/checkin/upload?kind=${kind}`, { method: "POST", body: fd });
  const j = (await r.json()) as { data?: { url?: string; thumbUrl?: string }; error?: { message?: string } };
  if (!r.ok || !j.data?.url) throw new Error(j.error?.message ?? "上传失败");
  return { url: j.data.url, thumb: j.data.thumbUrl || j.data.url };
}

/* ---------- 基础件 ---------- */

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="field block min-w-0">
      <span className="lbl">
        {label} {hint && <em>{hint}</em>}
      </span>
      {children}
    </label>
  );
}

function Section({ no, title, sub, children }: { no: string; title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section className="paper">
      <h2 className="sec-title">
        <span className="no">{no}</span>
        {title}
        <span className="star" aria-hidden>
          ✦
        </span>
        {sub && <small>{sub}</small>}
      </h2>
      {children}
    </section>
  );
}

function ImageSlot({
  label,
  hint,
  example,
  square,
  value,
  busy,
  onPick,
  onClear,
  onView,
  size = "wide",
}: {
  label: string;
  hint?: string;
  example?: string;
  square?: boolean;
  value: ImageSlotState | null;
  busy: boolean;
  onPick: (f: File) => void;
  onClear: () => void;
  onView?: (url: string) => void;
  size?: "wide" | "mini";
}) {
  return (
    <div className="min-w-0">
      {(label || example) && (
        <span className="mb-1.5 flex items-center gap-2 text-[12.5px] font-bold text-[#7fd8f5]">
          {label}
          {hint && <em className="truncate text-[11.5px] font-normal not-italic text-[#8fb0cd]">{hint}</em>}
          {example && (
            <button type="button" className="example" title="放大看示例" onClick={() => onView?.(example)}>
              <img src={example} alt="示例" />
              <b>示例</b>
            </button>
          )}
        </span>
      )}
      <label className={`slot ${square ? "square" : ""} ${size === "mini" ? "mini" : size === "wide" ? "aspect-[16/9]" : ""}`}>
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onPick(f);
            e.target.value = "";
          }}
        />
        {value ? (
          <>
            {onView && <button type="button" className="zoom" aria-label="放大查看" onClick={(e) => { e.preventDefault(); onView(value.url); }} />}
            <img className="shot" src={value.thumb} alt={label} />
            <button
              type="button"
              className="drop"
              onClick={(e) => {
                e.preventDefault();
                onClear();
              }}
            >
              移除
            </button>
          </>
        ) : (
          <span className="plus">{busy ? "上传中…" : size === "mini" ? "＋" : "＋ 选填图片"}</span>
        )}
      </label>
    </div>
  );
}

function StandaloneFrame({ children, tab, onTab }: { children: React.ReactNode; tab?: Tab; onTab?: (t: Tab) => void }) {
  return (
    <div className="cup-checkin">
      <header className="topbar">
        <div className="in">
          <img src={cupLogo} alt="世界尽头杯" />
          <span className="brand">
            世界尽头杯 · 战队报名
            <small>世界尽头电竞俱乐部 × Evo</small>
          </span>
          {tab && onTab && (
            <nav aria-label="页面切换" className="tabs">
              {(
                [
                  { id: "form", label: "填写提交" },
                  { id: "lookup", label: "提交查询" },
                ] as { id: Tab; label: string }[]
              ).map((t) => (
                <button key={t.id} type="button" aria-current={tab === t.id ? "page" : undefined} onClick={() => onTab(t.id)}>
                  {t.label}
                </button>
              ))}
            </nav>
          )}
        </div>
      </header>
      {children}
    </div>
  );
}

/** hero 条：恐龙贴纸 + 大标题 + 副题 + 波底。 */
function CupHero({ children }: { children?: React.ReactNode }) {
  return (
    <div className="hero">
      <div className="in">
        <i className="dino" aria-hidden />
        <div>
          <h1>
            世界尽头杯 <b>· 战队报名</b>
          </h1>
          <p>320 支战队，向世界尽头出发。队长填一次，全队进名单。</p>
        </div>
        <div className="tagline">✦ 同队标重复提交 = 覆盖更新</div>
      </div>
      {children}
    </div>
  );
}

/* ---------- 页面 ---------- */

type Tab = "form" | "lookup";

export default function CupCheckin({ initialTab = "form" }: { initialTab?: Tab }) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [username, setUsername] = useState("");
  const [nick, setNick] = useState("");
  const [contact, setContact] = useState("");
  const [teamName, setTeamName] = useState("");
  const [tag, setTag] = useState("");
  const [members, setMembers] = useState<CheckinMember[]>([{ username: "", nick: "", contact: "", avatarUrl: "", rankShotUrl: "", histRankUrl: "" }]);
  const [images, setImages] = useState<Record<string, ImageSlotState | null>>({});
  const [uploading, setUploading] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState("");
  const uploadSeq = useRef(0);
  const lightbox = useCupLightbox();

  const pickImage = async (kind: string, file: File) => {
    setUploading(kind);
    setUploadError("");
    try {
      setImages((prev) => ({ ...prev, [kind]: null }));
      const v = await uploadCheckinImage(kind, file);
      setImages((prev) => ({ ...prev, [kind]: v }));
    } catch (e) {
      setUploadError(e instanceof Error ? e.message : "上传失败");
    } finally {
      setUploading(null);
    }
  };

  const MEMBER_FIELD_KIND: Record<string, string> = { avatarUrl: "avatar", rankShotUrl: "rank-proof", histRankUrl: "history-rank" };
  const pickMemberImage = async (idx: number, field: "avatarUrl" | "rankShotUrl" | "histRankUrl", file: File) => {
    const kind = `member-${idx}-${field}-${(uploadSeq.current += 1)}`;
    setUploading(kind);
    setUploadError("");
    try {
      const v = await uploadCheckinImage(MEMBER_FIELD_KIND[field], file);
      setMembers((prev) => prev.map((m, j) => (j === idx ? { ...m, [field]: v.url } : m)));
    } catch (e) {
      setUploadError(e instanceof Error ? e.message : "上传失败");
    } finally {
      setUploading(null);
    }
  };

  const mut = useMutation({
    mutationFn: () =>
      api.post<CheckinResult>("/cup/checkin", {
        captainUsername: username,
        captainNick: nick,
        captainContact: contact,
        teamName,
        teamTag: tag,
        members: members.filter((m) => m.nick.trim() !== ""),
        avatarUrl: images.avatar?.url ?? "",
        rankShotUrl: images["rank-proof"]?.url ?? "",
        historyRankShotUrl: images["history-rank"]?.url ?? "",
        teamLogoUrl: images["team-logo"]?.url ?? "",
      }),
  });

  const result = mut.data;
  const errText = uploadError || (mut.error && typeof mut.error === "object" && "message" in mut.error ? String((mut.error as { message: string }).message) : "");

  if (result) {
    return (
      <StandaloneFrame tab={tab} onTab={setTab}>
        <div className="wrap">
          <div className="paper mx-auto max-w-[620px] text-center">
            <div className="text-5xl">🏆</div>
            <h1 className="mt-3 text-[26px] text-[#cdf0ff]">报名已提交</h1>
            <p className="mt-1 text-sm text-[#a3c1dc]">
              {result.teamName}（{result.teamTag}）已进赛事组名单池。
            </p>
            <div className="notice mx-auto mt-5 max-w-[460px] text-left">
              <i className="dino-sm" aria-hidden />
              <div>
                <b>接下来会发生什么</b>
                <p>
                  · 队长 {result.captainNick}，状态「已收集」等赛事组开通
                  <br />· 查账号：切「提交查询」输队标 <b className="text-[#f6bd4a]">{result.teamTag}</b> 拿账号密码
                  <br />· 改名单：回本页用同一个队标重新提交即可覆盖
                </p>
              </div>
            </div>
            <button
              type="button"
              className="btn light mt-6"
              onClick={() => {
                setImages({});
                mut.reset();
              }}
            >
              再填一份
            </button>
          </div>
        </div>
        <CupLightbox src={lightbox.src} onClose={lightbox.close} />
      </StandaloneFrame>
    );
  }

  if (tab === "lookup") {
    return (
      <StandaloneFrame tab={tab} onTab={setTab}>
        <CupCheckinSubmissionsPanel />
      </StandaloneFrame>
    );
  }

  return (
    <StandaloneFrame tab={tab} onTab={setTab}>
      <CupHero />
      <form
        aria-label="战队报名"
        onSubmit={(e) => {
          e.preventDefault();
          mut.mutate();
        }}
      >
        <div className="wrap">
          <div className="cols">
            {/* 左列 */}
            <div className="stack">
              <Section no="①" title="我的账号" sub="队长本人">
                <div className="grid2">
                  <Field label="登录账号" hint="3-24 位字母/数字/下划线">
                    <input
                      className="inp"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="如 dawnsg_cap"
                      name="username"
                      autoCapitalize="none"
                      autoComplete="username"
                      spellCheck={false}
                      required
                    />
                  </Field>
                  <Field label="名称" hint="游戏内昵称">
                    <input className="inp" value={nick} onChange={(e) => setNick(e.target.value)} placeholder="如 曙光队长" name="nick" maxLength={24} required />
                  </Field>
                  <div className="span2">
                    <Field label="联系方式" hint="QQ / Overstat，选填">
                      <input className="inp" value={contact} onChange={(e) => setContact(e.target.value)} placeholder="选填" name="contact" />
                    </Field>
                  </div>
                </div>
              </Section>

              <Section no="②" title="战队信息">
                <div className="grid2">
                  <Field label="战队名称" hint="2-48 字">
                    <input className="inp" value={teamName} onChange={(e) => setTeamName(e.target.value)} placeholder="如 曙光列车" name="teamName" required minLength={2} />
                  </Field>
                  <Field label="战队缩写" hint="1-8 位字母/数字，记分表用">
                    <input className="inp" value={tag} onChange={(e) => setTag(e.target.value.toUpperCase())} placeholder="如 SG" name="tag" maxLength={8} required />
                  </Field>
                </div>
              </Section>

              <Section no="③" title="队长图片证明" sub="全部选填 · JPG/PNG/WebP ≤2MB">
                <div className="grid2">
                  <ImageSlot label="头像" hint="1:1" square value={images.avatar ?? null} busy={uploading === "avatar"} onView={lightbox.open}
                    onPick={(f) => void pickImage("avatar", f)} onClear={() => setImages((p) => ({ ...p, avatar: null }))} />
                  <ImageSlot label="战队图标" hint="队徽" square value={images["team-logo"] ?? null} busy={uploading === "team-logo"} onView={lightbox.open}
                    onPick={(f) => void pickImage("team-logo", f)} onClear={() => setImages((p) => ({ ...p, "team-logo": null }))} />
                  <div className="span2">
                    <ImageSlot label="排位数据" hint="当前段位截图" example={exampleRank} value={images["rank-proof"] ?? null} busy={uploading === "rank-proof"} onView={lightbox.open}
                      onPick={(f) => void pickImage("rank-proof", f)} onClear={() => setImages((p) => ({ ...p, "rank-proof": null }))} />
                  </div>
                  <div className="span2">
                    <ImageSlot label="历史段位" hint="段位勋章页截图" example={exampleHistory} value={images["history-rank"] ?? null} busy={uploading === "history-rank"} onView={lightbox.open}
                      onPick={(f) => void pickImage("history-rank", f)} onClear={() => setImages((p) => ({ ...p, "history-rank": null }))} />
                  </div>
                </div>
              </Section>
            </div>

            {/* 右列 */}
            <div className="stack">
              <Section no="④" title="队员分配" sub="每人一行 · 账号 + 三图 · 最多 6 人">
                <p className="mb-3 text-[12.5px] text-[#8fb0cd]">队长自动占 1 号位（账号在左侧①）。空行提交时自动忽略；账号撞名时开通退回随机账号。</p>
                <div className="stack gap-3">
                  {members.map((m, i) => (
                    <fieldset key={i} className="member">
                      <legend>
                        <span className="no">{i + 2}</span>
                        队员 {i + 2} 号位
                        {members.length > 1 && (
                          <button type="button" className="del" onClick={() => setMembers((prev) => prev.filter((_, j) => j !== i))}>
                            删除
                          </button>
                        )}
                      </legend>
                      <div className="grid3">
                        <Field label="登录账号" hint="选填">
                          <input className="inp" value={m.username} autoCapitalize="none" spellCheck={false}
                            onChange={(e) => setMembers((prev) => prev.map((x, j) => (j === i ? { ...x, username: e.target.value.toLowerCase() } : x)))}
                            placeholder="如 sg_m1" name={`member-${i}-username`} />
                        </Field>
                        <Field label="昵称">
                          <input className="inp" value={m.nick}
                            onChange={(e) => setMembers((prev) => prev.map((x, j) => (j === i ? { ...x, nick: e.target.value } : x)))}
                            placeholder="游戏昵称" name={`member-${i}-nick`} maxLength={24} />
                        </Field>
                        <Field label="联系方式" hint="选填">
                          <input className="inp" value={m.contact}
                            onChange={(e) => setMembers((prev) => prev.map((x, j) => (j === i ? { ...x, contact: e.target.value } : x)))}
                            placeholder="QQ / Overstat" name={`member-${i}-contact`} />
                        </Field>
                      </div>
                      <div className="grid3 mt-2">
                        {([
                          { field: "avatarUrl", label: "头像", square: true },
                          { field: "rankShotUrl", label: "排位" },
                          { field: "histRankUrl", label: "历史段位" },
                        ] as { field: "avatarUrl" | "rankShotUrl" | "histRankUrl"; label: string; square?: boolean }[]).map((slot) => (
                          <ImageSlot key={slot.field} label={slot.label} square={slot.square} size="mini"
                            value={m[slot.field] ? { url: m[slot.field], thumb: m[slot.field] } : null}
                            busy={(uploading ?? "").startsWith(`member-${i}-${slot.field}-`)} onView={lightbox.open}
                            onPick={(f) => void pickMemberImage(i, slot.field, f)}
                            onClear={() => setMembers((prev) => prev.map((x, j) => (j === i ? { ...x, [slot.field]: "" } : x)))} />
                        ))}
                      </div>
                    </fieldset>
                  ))}
                </div>
                {members.length < 6 && (
                  <button type="button" className="btn-add mt-3"
                    onClick={() => setMembers((prev) => [...prev, { username: "", nick: "", contact: "", avatarUrl: "", rankShotUrl: "", histRankUrl: "" }])}
                  >
                    ＋ 加一名队员（自动多三个上传位）
                  </button>
                )}
              </Section>

              <div className="notice">
                <i className="dino-sm" aria-hidden />
                <div>
                  <b>图片声明 ✦</b>
                  <p>
                    ① 图片仅用于赛事组核对身份与段位、以及杯赛页面展示（战队页 / 排行榜 / 队伍详情）；② 均为自愿提供，不传不影响报名有效性；
                    ③ 提交即视为同意赛事组在站内展示，可随时联系赛事组删除或替换；④ 排位截图需为本账号当前赛季真实段位，历史段位需为本人勋章页——赛事组保留抽查权。
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="submit-row">
            {errText && (
              <div role="alert" className="alert">
                {errText}
              </div>
            )}
            <button type="submit" disabled={mut.isPending} className="btn gold">
              🚩 {mut.isPending ? "提交中…" : "立即提交报名"}
            </button>
          </div>
          <p className="mt-3 text-center text-[12.5px] text-[#8fb0cd]">开通完成后到顶部「提交查询」输队标查账号密码。</p>
        </div>
      </form>
      <CupLightbox src={lightbox.src} onClose={lightbox.close} />
    </StandaloneFrame>
  );
}