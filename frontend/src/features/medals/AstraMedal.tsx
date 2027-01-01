import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeftRight,
  FlipHorizontal2,
  Pause,
  Play,
  RotateCcw,
  X,
} from "lucide-react";

import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { laurelDate, laurelKey, type Laurel, type PlayerLaurels } from "./laurel";
import laurelImage from "./laurel.webp";
import sunbirdImage from "./sunbird.webp";
import styles from "./AstraMedal.module.css";
import { metalKey, type MetalAward } from "./metal";
import medalImage from "./astra.webp";
import type { createAstraRenderer } from "./astra";
import { communityKey, type CommunityAward, type CommunityKind } from "./community";
import greenImage from "./A3.webp";
import mvpImage from "./B1.webp";

type Renderer = ReturnType<typeof createAstraRenderer>;

type Award =
  | MetalAward
  | { status: "laurel"; wins: Laurel[] }
  | { status: "sunbird"; wins: Laurel[]; hidden: number }
  | { status: CommunityKind; awardedAt: string };
const details = {
  laurel: {
    name: "桂冠", series: "REGULAR SERIES", image: laurelImage,
    description: "授予 EVO CUP 六局常规赛总分第一战队的出场选手。",
  },
  sunbird: {
    name: "逐日金翼", series: "MATCH POINT CHAMPION", image: sunbirdImage,
    description: "赛点制比赛是勇敢者的游戏，而你是勇敢者中的胜利者。",
  },
  exempt: {
    name: "铸星 · 碎晶", series: "METAL CUP", image: medalImage,
    description: "授予经赛事组认可的金属杯选手。你的传奇之路就此开启。",
    effect: "金属杯报名免审",
  },
  green: {
    name: "绿玩", series: "OPEN PASS", image: greenImage,
    description: "在这个游戏里，保持绿玩的身份本身就值得嘉奖",
    effect: "你参加Evo常规系列赛事里可以跳过审核。",
  },
  mvp: {
    name: "曜金星芒", series: "EVO SERIES MVP", image: mvpImage,
    description: "授予在 EVO 系列赛中获得过 MVP 的选手。",
  },
};

async function loadRenderer(kind: Award["status"]) {
  if (kind === "green" || kind === "mvp" || kind === "sunbird") {
    const { createCommunityRenderer } = await import("./community3d");
    return (target: HTMLCanvasElement) => createCommunityRenderer(target, kind);
  }
  const { createAstraRenderer } = await import("./astra");
  return (target: HTMLCanvasElement) => createAstraRenderer(target, kind === "laurel");
}

function MedalViewer({ award, onClose }: { award: Award; onClose: () => void }) {
  const kind = award.status;
  const { name, series, image } = details[kind];
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "fallback">("loading");
  const [spinning, setSpinning] = useState(false);
  const rotation = useRef({ yaw: 0, tilt: 0, spin: false });
  const drag = useRef<{ id: number; x: number; y: number; yaw: number; tilt: number } | null>(null);
  const requestFrame = useRef<() => void>(() => {});
  const tween = useRef<{ start: number; from: number; to: number; tilt: number; duration: number } | null>(
    null,
  );

  useEffect(() => {
    const modal = dialog.current!;
    const target = canvas.current!;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    modal.showModal();
    let disposed = false;
    let renderer: Renderer | undefined;
    let frame = 0;
    let last = 0;
    function schedule() {
      if (!disposed && renderer && !frame) frame = requestAnimationFrame(draw);
    }
    function draw(now: number) {
      frame = 0;
      const state = rotation.current;
      const step = tween.current;
      if (step) {
        const time = Math.min(1, Math.max(0, (now - step.start) / step.duration));
        const progress = time * time * (3 - 2 * time);
        state.yaw = step.from + (step.to - step.from) * progress;
        state.tilt = step.tilt * (1 - progress);
        if (time === 1) tween.current = null;
      } else if (state.spin) {
        state.yaw += Math.min(60, now - last) * 0.034;
      }
      last = now;
      renderer?.draw(state.yaw, state.tilt);
      if (state.spin || tween.current) schedule();
    }
    requestFrame.current = schedule;
    const observer = new ResizeObserver(schedule);
    observer.observe(target);
    function fallback() {
      if (disposed) return;
      cancelAnimationFrame(frame);
      observer.disconnect();
      setStatus("fallback");
    }
    target.addEventListener("webglcontextlost", fallback);
    // 列表和名片仅显示同一模型的静态缩略图，点开后才加载 Three.js。
    loadRenderer(kind)
      .then((createRenderer) => {
        if (disposed) return;
        renderer = createRenderer(target);
        renderer.draw(0, 0);
        setStatus("ready");
      })
      .catch(fallback);
    return () => {
      disposed = true;
      observer.disconnect();
      cancelAnimationFrame(frame);
      target.removeEventListener("webglcontextlost", fallback);
      renderer?.dispose();
      modal.close();
      document.body.style.overflow = previous;
    };
  }, [kind]);

  function spin(active: boolean) {
    tween.current = null;
    rotation.current.spin = active;
    setSpinning(active);
    requestFrame.current();
  }

  function rotate(command: "front" | "flip" | number) {
    const { yaw, tilt } = rotation.current;
    const base = tween.current?.to ?? yaw;
    spin(false);
    const to =
      command === "front"
        ? Math.round(base / 360) * 360
        : command === "flip"
          ? Math.round(base / 180) * 180 + 180
          : base + command;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      Object.assign(rotation.current, { yaw: to, tilt: 0 });
    } else {
      tween.current = {
        start: performance.now(),
        from: yaw,
        to,
        tilt,
        duration: typeof command === "number" ? 180 : 560,
      };
    }
  }

  function begin(event: PointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0 || drag.current || status !== "ready") return;
    event.currentTarget.setPointerCapture(event.pointerId);
    spin(false);
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, ...rotation.current };
  }
  function move(event: PointerEvent<HTMLCanvasElement>) {
    const p = drag.current;
    if (!p || p.id !== event.pointerId) return;
    rotation.current.yaw = p.yaw + ((event.clientX - p.x) * 260) / event.currentTarget.clientWidth;
    rotation.current.tilt = Math.max(-65, Math.min(65, p.tilt - (event.clientY - p.y) * 0.32));
    requestFrame.current();
  }
  function handleKey(event: KeyboardEvent<HTMLDialogElement>) {
    // 选手卡片也会监听 document 的 Escape。内层关闭时保留原卡片。
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      rotate(event.key === "ArrowLeft" ? -15 : 15);
    }
  }

  return createPortal(
    <dialog
      ref={dialog}
      aria-label={`${name} 3D 勋章`}
      onKeyDown={handleKey}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      className="fixed inset-0 m-auto max-h-[96dvh] w-[min(92vw,740px)] max-w-none border border-slate-600/70 bg-[#0d131d] p-0 text-slate-100 backdrop:bg-black/80 backdrop:backdrop-blur-sm"
    >
      <div className="flex items-center justify-between border-b border-white/10 px-5 py-3">
        <div>
          <p className="font-mono text-[11px] tracking-[.24em] text-[#eac484]">EVO CUP　/　<span className="inline-block">{series}</span></p>
          <h2 className="mt-1 font-display text-xl font-bold tracking-wider">{name}</h2>
        </div>
        <button
          type="button"
          aria-label="关闭勋章"
          onClick={onClose}
          className="grid size-11 place-items-center hover:bg-white/10 focus-visible:outline-sky-400"
        >
          <X size={21} />
        </button>
      </div>
      {kind === "laurel" || kind === "sunbird" ? (
        <div className="border-b border-white/10 bg-white/[.025] px-5 py-3 text-sm">
          <p className="text-balance text-slate-200">{details[kind].description}</p>
          {kind === "sunbird" && <p className="mt-1 text-xs text-slate-300">授予在任意赛点制比赛夺冠的选手。</p>}
          <ul className="mt-1 max-h-28 divide-y divide-white/10 overflow-auto">
            {award.wins.map((win) => (
              <li key={win.tournamentId} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-1.5">
                <span className="break-words">{win.tournamentTitle} · {win.teamName}</span>
                <time className="text-[#eac484]" dateTime={win.awardedAt}>
                  <span className="mr-2 text-xs tracking-widest text-slate-400">夺冠日期</span>
                  {laurelDate(win.awardedAt)}
                </time>
              </li>
            ))}
            {kind === "sunbird" && award.hidden > 0 && (
              <li className="py-1.5 text-slate-300">密码赛事夺冠 {award.hidden} 次，详情不公开。</li>
            )}
          </ul>
        </div>
      ) : (
        <dl className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 border-b border-white/10 bg-white/[.025] px-5 py-3 text-sm">
          <div className="grid grid-cols-[auto_1fr] items-baseline gap-x-3 gap-y-1.5">
            <dt className="text-xs tracking-widest text-slate-400">描述</dt>
            <dd className="text-slate-200">{details[kind].description}</dd>
            {kind !== "mvp" && (
              <>
                <dt className="text-xs tracking-widest text-slate-400">{kind === "green" ? "效果" : "用途"}</dt>
                <dd className="text-sky-200">{details[kind].effect}</dd>
              </>
            )}
          </div>
          <div className="flex items-baseline gap-3 sm:block sm:text-right">
            <dt className="text-xs tracking-widest text-slate-400">授予日期</dt>
            <dd className="tabular-nums text-[#eac484] sm:mt-1.5">
              <time dateTime={award.awardedAt}>
                {new Date(award.awardedAt).toLocaleDateString("zh-CN", { dateStyle: "long" })}
              </time>
            </dd>
          </div>
        </dl>
      )}
      <div className="relative grid place-items-center overflow-hidden bg-[radial-gradient(ellipse_at_50%_68%,#20407077,transparent_62%),radial-gradient(ellipse_at_50%_27%,#bd823625,transparent_58%)] py-3">
        <canvas
          ref={canvas}
          role="img"
          aria-label={`${name}，左右拖动旋转，上下拖动倾斜`}
          className="aspect-square w-[min(84vw,clamp(220px,96dvh_-_290px,520px))] cursor-grab touch-none select-none active:cursor-grabbing"
          onPointerDown={begin}
          onPointerMove={move}
          onLostPointerCapture={() => {
            drag.current = null;
          }}
        />
        {status !== "ready" && (
          <img
            src={image}
            alt={`${name}正面`}
            className="pointer-events-none absolute w-[min(75vw,clamp(196px,86dvh_-_260px,470px))]"
          />
        )}
        <p className="mt-1 flex items-center gap-2 text-xs text-slate-300">
          {status === "ready" ? (
            <>
              <ArrowLeftRight size={16} />
              左右拖动旋转 · 上下拖动倾斜
            </>
          ) : status === "loading" ? (
            "正在加载 3D 勋章…"
          ) : (
            "当前无法加载 3D 模型，已显示正面图"
          )}
        </p>
      </div>
      <div className="flex flex-wrap justify-center gap-1 border-t border-white/10 px-2 py-3 sm:gap-2 [&_button]:flex [&_button]:h-11 [&_button]:min-w-11 [&_button]:items-center [&_button]:justify-center [&_button]:gap-1.5 [&_button]:border [&_button]:border-white/15 [&_button]:px-2 [&_button]:text-[13px] sm:[&_button]:px-3 [&_button:hover]:bg-white/10 [&_button:disabled]:opacity-40 [&_button:focus-visible]:outline-sky-400">
        <button type="button" disabled={status !== "ready"} onClick={() => rotate("flip")}>
          <FlipHorizontal2 size={15} className="hidden sm:block" />
          翻面
        </button>
        <button type="button" disabled={status !== "ready"} onClick={() => rotate("front")}>
          <RotateCcw size={15} className="hidden sm:block" />
          回正
        </button>
        <button
          type="button"
          disabled={status !== "ready"}
          aria-pressed={spinning}
          onClick={() => spin(!spinning)}
          className="aria-pressed:text-sky-300"
        >
          {spinning ? (
            <Pause size={14} className="hidden sm:block" />
          ) : (
            <Play size={14} className="hidden sm:block" />
          )}
          {spinning ? "停止旋转" : "自动旋转"}
        </button>
      </div>
    </dialog>,
    document.body,
  );
}

export function AstraMedal({ userId, compact = false }: { userId: string; compact?: boolean }) {
  const { data: medal } = useQuery({
    queryKey: metalKey(userId),
    queryFn: () => api.get<{ award: MetalAward | null }>(`/players/${encodeURIComponent(userId)}/metal-medal`),
    enabled: Boolean(userId),
    staleTime: 0,
    refetchOnWindowFocus: "always",
    retry: false,
  });
  const metal = medal?.award?.status === "exempt" ? medal.award : null;
  const { data } = useQuery({
    queryKey: laurelKey(userId),
    queryFn: () => api.get<PlayerLaurels>(`/players/${encodeURIComponent(userId)}/laurels`),
    enabled: Boolean(userId),
    staleTime: 30_000,
    retry: false,
  });
  const { data: community } = useQuery({
    queryKey: communityKey(userId),
    queryFn: () => api.get<{ items: CommunityAward[] }>(`/players/${encodeURIComponent(userId)}/community-medals`),
    enabled: Boolean(userId),
    staleTime: 0,
    refetchOnWindowFocus: "always",
    retry: false,
  });
  return (
    <MedalShowcase
      key={userId}
      wins={data?.items}
      matchPoint={data?.matchPoint}
      matchPointHidden={data?.matchPointHidden}
      metal={metal}
      community={community?.items}
      compact={compact}
    />
  );
}

export function MedalShowcase({
  wins, matchPoint = [], matchPointHidden = 0, metal, community, compact = false,
}: {
  wins?: Laurel[];
  matchPoint?: Laurel[];
  matchPointHidden?: number;
  metal?: MetalAward | null;
  community?: CommunityAward[];
  compact?: boolean;
}) {
  const [open, setOpen] = useState<Award["status"] | null>(null);
  const medals: Award[] = [];
  if (wins?.length) medals.push({ status: "laurel", wins });
  if (matchPoint.length || matchPointHidden > 0) {
    medals.push({ status: "sunbird", wins: matchPoint, hidden: matchPointHidden });
  }
  if (metal) medals.push(metal);
  for (const kind of ["green", "mvp"] as const) {
    const award = community?.find((item) => item.kind === kind);
    if (award) medals.push({ status: kind, awardedAt: award.awardedAt });
  }
  if (!medals.length) return null;
  const selected = medals.find((medal) => medal.status === open);
  return (
    <>
      <div className={compact ? styles.compact : styles.showcase}>
        {medals.map((medal) => {
          const id = medal.status;
          const winCount = "wins" in medal ? medal.wins.length + (id === "sunbird" ? medal.hidden : 0) : 0;
          const { name, image } = details[id];
          return (
            <button
              key={id}
              type="button"
              aria-label={`查看勋章「${name}」详情和 3D 模型${winCount ? `，共夺冠 ${winCount} 次` : ""}`}
              aria-haspopup="dialog"
              onClick={() => setOpen(id)}
              className="group/medal flex shrink-0 flex-col items-center focus-visible:outline-ember"
            >
              <span className="relative block">
                <img
                  src={image}
                  alt=""
                  draggable={false}
                  width={compact ? 72 : 112}
                  height={compact ? 72 : 112}
                  className="motion-safe:transition-transform motion-safe:group-hover/medal:scale-105"
                />
                {winCount > 1 && (
                  <span aria-hidden="true" className={styles.winCount}>×{winCount}</span>
                )}
              </span>
              {compact && <span className="font-display text-xs tracking-wider text-ink group-hover/medal:text-ember">{name}</span>}
            </button>
          );
        })}
      </div>
      {selected && <MedalViewer key={selected.status} award={selected} onClose={() => setOpen(null)} />}
    </>
  );
}
