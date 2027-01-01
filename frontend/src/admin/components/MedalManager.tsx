import { useEffect, useId, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Command } from "cmdk";
import { Check, ChevronDown, Search } from "lucide-react";

import laurel from "@/features/medals/laurel.webp";
import astra from "@/features/medals/astra.webp";
import green from "@/features/medals/A3.webp";
import mvp from "@/features/medals/B1.webp";
import sunbird from "@/features/medals/sunbird.webp";
import { Panel } from "./AdminKit";
import { CommunityMedalPanel, ReviewRule } from "./CommunityMedalPanel";
import { LaurelPanel } from "./LaurelPanel";
import { MetalMedalPanel } from "./MetalMedalPanel";

const medals = [
  {
    id: "laurel", name: "桂冠", category: "常规赛冠军", image: laurel,
    rule: "EVO CUP 六局积分赛完赛后，自动授予总分第一战队的出场选手。调整仅对所选赛事生效。",
    component: () => <LaurelPanel filter={(e) => !e.matchPoint} />,
  },
  {
    id: "sunbird", name: "逐日金翼", category: "赛点制冠军", image: sunbird,
    rule: "赛点制完赛后自动授予定冠局冠军队出场选手；下方按赛事补录出场或撤销，调整仅对所选赛事生效。密码赛只计夺冠次数。",
    component: () => <LaurelPanel filter={(e) => !!e.matchPoint} nouns={{ revoke: "撤销金翼", toast: "逐日金翼记录已更新" }} />,
  },
  {
    id: "astra", name: "铸星 · 碎晶", category: "金属杯", image: astra,
    rule: <ReviewRule>赛后复核时可一次发给本场出场选手，也可在下方单独颁发。持章选手报名金属杯免审，撤销勋章时同步取消。</ReviewRule>,
    component: MetalMedalPanel,
  },
  {
    id: "green", name: "绿玩", category: "EVO 常规系列赛免审", image: green,
    rule: <ReviewRule>赛后复核确认结算后，系统向本场实际出场且无违规标记的选手发放。免审仅适用于开启绿玩免审的 EVO 常规系列赛。</ReviewRule>,
    component: () => <CommunityMedalPanel kind="green" />,
  },
  {
    id: "mvp", name: "曜金星芒", category: "EVO 系列赛 MVP", image: mvp,
    rule: "管理员核对 EVO 系列赛 MVP 获奖记录后，可手动颁发或撤销勋章。该勋章不提供报名免审资格。",
    component: () => <CommunityMedalPanel kind="mvp" />,
  },
];

export function MedalManager() {
  const [params, setParams] = useSearchParams();
  const current = medals.find((medal) => medal.id === params.get("medal")) ?? medals[0];
  const Content = current.component;
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popupId = useId();

  useEffect(() => {
    if (!open) return;
    function outside(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  function choose(id: string) {
    close();
    const next = new URLSearchParams(params);
    next.set("medal", id);
    setParams(next, { replace: true });
  }

  return (
    <Panel>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-line p-4 sm:px-5">
        <div
          ref={root}
          className="relative w-full sm:w-80"
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false);
          }}
          onKeyDown={(e) => {
            if (open && e.key === "Escape") {
              e.preventDefault();
              close();
            }
          }}
        >
          <button
            type="button"
            ref={trigger}
            aria-label={`选择勋章，当前为${current.name}`}
            aria-expanded={open}
            aria-controls={open ? popupId : undefined}
            onClick={() => setOpen(!open)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setOpen(true);
              }
            }}
            className="flex w-full items-center gap-3 border border-line bg-panel-2 px-3 py-2.5 text-left hover:border-ember/60 focus-visible:outline-2 focus-visible:outline-ember aria-expanded:border-ember"
          >
            <img src={current.image} alt="" className="size-14 shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-display text-lg font-bold text-ink">{current.name}</span>
              <span className="block truncate text-xs text-muted">{current.category}</span>
            </span>
            <ChevronDown aria-hidden className={`size-5 shrink-0 text-muted ${open ? "rotate-180" : ""}`} />
          </button>
          {open && (
            <Command
              id={popupId}
              label="选择勋章"
              defaultValue={current.id}
              className="absolute inset-x-0 top-full z-50 mt-1 border border-line bg-panel shadow-xl shadow-black/40"
            >
              <div className="flex items-center gap-2 border-b border-line px-3 focus-within:border-ember">
                <Search aria-hidden className="size-4 shrink-0 text-muted" />
                <Command.Input autoFocus placeholder="搜索勋章名称或赛事" className="h-11 w-full bg-transparent text-sm text-ink outline-none placeholder:text-muted" />
              </div>
              <Command.List className="max-h-[min(20rem,40dvh)] overflow-y-auto overscroll-contain p-1">
                <Command.Empty className="px-3 py-6 text-center text-sm text-muted">没有匹配的勋章</Command.Empty>
                {medals.map(({ id, name, category, image }) => (
                  <Command.Item
                    key={id}
                    value={id}
                    keywords={[name, name.replace(/[ ·]/g, ""), category]}
                    onSelect={() => choose(id)}
                    className="flex cursor-pointer items-center gap-3 px-2 py-2 text-sm text-ink data-[selected=true]:bg-ember/15"
                  >
                    <img src={image} alt="" className="size-10 shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{name}</span>
                      <span className="block truncate text-xs text-muted">{category}</span>
                    </span>
                    {id === current.id && <Check aria-label="当前勋章" className="size-4 shrink-0 text-ion" />}
                  </Command.Item>
                ))}
              </Command.List>
            </Command>
          )}
        </div>
        <p className="min-w-0 flex-1 basis-64 text-[13px] leading-6 text-muted">{current.rule}</p>
      </div>
      <Content key={current.id} />
    </Panel>
  );
}
