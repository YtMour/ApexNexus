/**
 * 杯赛管理（波 P145）——赛事管理的杯赛视图。
 *
 * 为什么不是另起一套：杯赛本身就是 tournament。`series: "worlds-edge"` 是
 * 波 P120 合作赛事管线留下的标识，名额（maxTeams / publicTeamSlots /
 * usedSlots）、候补（waitlistCount）、报名（/admin/registrations）、状态机
 * （registering → checkin → ongoing → finished）、奖池（rewards: RewardItem[]）、
 * 地图（map / landingMaps / 逐局排期）全都已经在 tournament 上了。
 * 之前那版 CupSeason 拿本地 state 自己存了一份，等于把赛事管理重画一遍 ——
 * 所以这版全部走 /admin/tournaments 与 /admin/registrations。
 *
 * 编辑用本地草稿 + 保存按钮，不是每次击键 PATCH：
 * 阶段日程一个页签就有 8 行 × 5 个受控输入，击键即 PATCH 会让整块列表跟着重渲染。
 */
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CalendarDays,
  CalendarPlus,
  CalendarRange,
  Copy,
  Download,
  Layers,
  ListOrdered,
  Map as MapIcon,
  Save,
  Trophy,
  UserPlus,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input, Label, Select, Textarea } from "@/components/ui/form";
import { api, qk } from "@/lib/api";
import type { RewardItem, TournamentStatus, TournamentView } from "@/lib/types";
import { cupPhaseLabel, cupStages, type StageRow } from "@/features/worlds-edge/event";

import { Loader2 } from "lucide-react";

import {
  AdminTabs,
  EmptyBlock,
  ErrorBlock,
  Metric,
  MiniBar,
  PageHeader,
  Panel,
  PanelHead,
  SkeletonRows,
  THead,
  TH,
  TR,
  TD,
  TableWrap,
  Toolbar,
  ToolbarField,
} from "../components/AdminKit";
import { fetchAdminRegistrations, type AdminRegistrationRow } from "./Registrations";
import { buildCreateDefaults } from "./Tournaments";

/** 杯赛系列标识。赛事管理里建赛事时填这个才会出现在这一屏。 */
const CUP_SERIES = "worlds-edge";

const STATUS_LABEL: Record<string, string> = {
  draft: "筹备中",
  registering: "报名中",
  checkin: "报名已截止",
  ongoing: "进行中",
  finished: "已结束",
  cancelled: "已取消",
};

/** 后端 PATCH 只接受这几个（draft 不在可写集合里）。 */
const PATCHABLE: TournamentStatus[] = ["registering", "checkin", "ongoing", "finished", "cancelled"];

/** 报名行的状态跟赛事状态是两套词表，别混。 */
const REG_STATUS: Record<string, string> = {
  pending: "待审核",
  confirmed: "已确认",
  waitlist: "候补",
  bench: "替补",
  withdrawn: "已退出",
  disqualified: "取消资格",
  restored: "已恢复",
  selected: "已选中",
};

type TabKey = "overview" | "quota" | "format" | "rewards" | "maps" | "require" | "stages" | "roster";

const TABS: { key: TabKey; label: string }[] = [
  { key: "overview", label: "概览" },
  { key: "quota", label: "名额与候补" },
  { key: "format", label: "赛制与晋级" },
  { key: "rewards", label: "奖池" },
  { key: "maps", label: "地图" },
  { key: "require", label: "参赛要求" },
  { key: "stages", label: "阶段日程" },
  { key: "roster", label: "报名队伍" },
];

/* ------------------------------- 赛制推导 -------------------------------- */

/**
 * 晋级参数。全部是**可改的**——320 是暂定值，房数、保送名额、
 * 外卡数跟着它重算，写死一个数就等于把赛制钉死。
 *
 * 链路（第一届的实况）：
 *   320 队 → 海选 4 天 × 4 房 = 16 房，每房前 4 保送 = 64 队
 *   → 总积分榜补 16 张外卡 → 名单 80 队
 *   → 复选 4 房，每房前 10 → 40 队
 *   → A/B 两组各 20，前十进胜者组、后十进败者组首轮
 *   → 胜者组一场（前 10 直进决赛）
 *   → 败者组两场，各出 10 队
 *   → 决赛 20 队，50 分赛点
 */
export type CupFormat = {
  /** 初始队伍数——房量与晋级数都从它推 */
  seed: number;
  qualDays: number;
  qualRooms: number;
  qualAdvance: number;
  /** 海选结束后按总积分榜补进来的名额（外卡） */
  leaderboard: number;
  repRooms: number;
  repAdvance: number;
  /** A / B 两组 */
  groupCount: number;
  winnersTop: number;
  mpThreshold: number;
};

const CUP_FORMAT_DEFAULT: CupFormat = {
  seed: 320,
  qualDays: 4,
  qualRooms: 4,
  qualAdvance: 4,
  leaderboard: 16,
  repRooms: 4,
  repAdvance: 10,
  groupCount: 2,
  winnersTop: 10,
  mpThreshold: 50,
};

type Derived = {
  /** 海选总房数 */
  qualRooms: number;
  /** 保送直晋 */
  direct: number;
  /** 直晋 + 外卡 = 复选名单 */
  field: number;
  /** 复选晋级 */
  rep: number;
  /** 每组多少队 */
  perGroup: number;
  /** 胜者组名额 */
  winners: number;
  /** 首轮就进败者组的 */
  losers: number;
  /** 决赛席位 */
  final: number;
  steps: { label: string; value: string; note: string }[];
};

function deriveFormat(f: CupFormat): Derived {
  const qualRooms = f.qualDays * f.qualRooms;
  const direct = qualRooms * f.qualAdvance;
  const field = direct + f.leaderboard;
  const rep = f.repRooms * f.repAdvance;
  const perGroup = Math.floor(rep / f.groupCount);
  const winners = f.groupCount * f.winnersTop;
  const losers = rep - winners;
  const final = Math.max(winners, losers) * 2 - winners;
  return {
    qualRooms,
    direct,
    field,
    rep,
    perGroup,
    winners,
    losers,
    final,
    steps: [
      { label: "初始队伍", value: `${f.seed} 队`, note: "暂定值，改了就往下重算" },
      {
        label: "海选",
        value: `${f.qualDays} 天 × ${f.qualRooms} 房 = ${qualRooms} 房`,
        note: `每房前 ${f.qualAdvance} 名保送，共 ${direct} 队直晋`,
      },
      {
        label: "积分榜外卡",
        value: `+ ${f.leaderboard} 队`,
        note: `直晋 ${direct} + 外卡 ${f.leaderboard} = 复选名单 ${field} 队`,
      },
      {
        label: "复选",
        value: `${f.repRooms} 房`,
        note: `每房前 ${f.repAdvance} 名晋级，共 ${rep} 队进正赛`,
      },
      {
        label: "分组",
        value: `A / B 各 ${perGroup} 队`,
        note: `前 ${f.winnersTop} 进胜者组，后 ${perGroup - f.winnersTop} 进败者组首轮`,
      },
      {
        label: "胜者组",
        value: `${winners} 队一场`,
        note: `前 ${f.winnersTop} 名直进决赛，后 ${winners - f.winnersTop} 名进败者组`,
      },
      {
        label: "败者组",
        value: `${losers} 队两轮`,
        note: `首轮出 ${Math.floor(losers / 2)} 队，次轮 ${losers} 队争最后 ${Math.floor(losers / 2)} 席`,
      },
      { label: "决赛", value: `${final} 队`, note: `从零起分，先到 ${f.mpThreshold} 分且赢下该局即夺冠` },
    ],
  };
}

/**
 * 系列赛事清单——一届杯赛不是一条 tournament，是一串。
 *
 * 后端的 20 队是**单房**容量：大逃杀一张图 20 队。320 队走海选分房，
 * 母赛事挂整届报名池（波 P145 把 normalizeTournamentMaxTeams 的上限放到 400），
 * 子赛事各自按 20 队开。
 *
 *   海选 4 天 × 4 房 = 16 条（每房前 4 保送）
 *   复选 4 房          = 4 条（80 队分 4 房，每房前 10）
 *   胜败分组 A/B       = 2 条（各 20 队）
 *   胜者组 / 败者首轮 / 败者次轮 = 3 条
 *   决赛               = 1 条
 *   合计 26 条子赛事 + 母赛事
 */
type CupSeriesPlan = {
  title: string;
  stage: string;
  startsAt: string;
  maxTeams: number;
  note: string;
  /**
   * 赛制与地图（波 P145.8）：以前 POST 时硬写 match_point、地图不给，
   * 26 条子赛事全成赛点制且没图——手册里只有总决赛是 50 分赛点，
   * 海选到败者组全是 6 局积分制。跟着计划一起生成，不再事后补。
   */
  format: "points" | "match_point";
  map: string;
};

const ROOM_LETTERS = "ABCDEFGH";

/**
 * 地图轮换（手册：第 1–2 局世界尽头、3–4 局风暴点、5–6 局电力区）。
 * 三条一起给，后端按 totalMatches 的顺序轮。
 */
const CUP_MAPS = "worlds-edge,storm-point,edistrict";

function planSeries(f: CupFormat, startsAt: string, parentTitle: string): CupSeriesPlan[] {
  const d = deriveFormat(f);
  /**
   * 开赛时刻按 **UTC 钉死**（波 P145.8）。
   *
   * 旧写法是 `new Date(base).setHours(19, 30)` —— 浏览器本地时间。北京开赛的
   * 页面在 TZ=UTC 的环境里生成，19:30 本地就变成 19:30Z，也就是北京**次日
   * 03:30** 开赛；母赛事手填走 toLocalInput + iso() 反而是对的（11:30Z）。
   * 结果母赛事 11:30Z、26 条子赛事 19:30Z，整条系列差 8 小时。
   *
   * 现在只从 base 里取 UTC 日期，钟点用 UTC 拼：11:30Z = 北京 19:30，
   * 分组及以后 11:00Z = 北京 19:00，跟母赛事同一个口径，换时区生成都一样。
   */
  const day0 = String(startsAt).slice(0, 10);
  const at = (offset: number, hour = 11, minute = 30) =>
    new Date(
      Date.parse(`${day0}T00:00:00.000Z`) + offset * 86400000 + (hour * 60 + minute) * 60000,
    ).toISOString();
  const out: CupSeriesPlan[] = [];
  for (let i = 0; i < f.qualDays * f.qualRooms; i += 1) {
    const dayIdx = Math.floor(i / f.qualRooms);
    const room = ROOM_LETTERS[i % f.qualRooms] ?? String((i % f.qualRooms) + 1);
    out.push({
      title: `${parentTitle} · 海选 第${dayIdx + 1}天 ${room}房`,
      stage: `海选 · 第${dayIdx + 1}天 · ${room}房`,
      startsAt: at(dayIdx),
      maxTeams: 20,
      format: "points",
      map: CUP_MAPS,
      note: `20 队一房，每房前 ${f.qualAdvance} 名直晋`,
    });
  }
  for (let i = 0; i < f.repRooms; i += 1) {
    const room = ROOM_LETTERS[i] ?? String(i + 1);
    out.push({
      title: `${parentTitle} · 海选复赛 ${room}房`,
      stage: `海选复赛 · ${room}房`,
      startsAt: at(f.qualDays),
      maxTeams: 20,
      format: "points",
      map: CUP_MAPS,
      note: `${d.field} 队分 ${f.repRooms} 房，每房前 ${f.repAdvance} 名晋级`,
    });
  }
  const groupNames =
    f.groupCount === 2 ? ["A组", "B组"] : Array.from({ length: f.groupCount }, (_, i) => `${ROOM_LETTERS[i]}组`);
  groupNames.forEach((name) => {
    out.push({
      title: `${parentTitle} · 胜败分组 ${name}`,
      stage: `胜败分组 · ${name}`,
      startsAt: at(f.qualDays + 2, 11, 0),
      maxTeams: 20,
      format: "points",
      map: CUP_MAPS,
      note: `${d.perGroup} 队，前 ${f.winnersTop} 进胜者组`,
    });
  });
  out.push(
    {
      title: `${parentTitle} · 淘汰赛 胜者组`,
      stage: "淘汰赛 · 胜者组",
      startsAt: at(f.qualDays + 3, 11, 0),
      maxTeams: 20,
      format: "points",
      map: CUP_MAPS,
      note: `${d.winners} 队一场，前 ${f.winnersTop} 名直进决赛`,
    },
    {
      title: `${parentTitle} · 淘汰赛 败者组首轮`,
      stage: "淘汰赛 · 败者组首轮",
      startsAt: at(f.qualDays + 3, 11, 0),
      maxTeams: 20,
      format: "points",
      map: CUP_MAPS,
      note: `${d.losers} 队一场，前 ${Math.floor(d.losers / 2)} 名进次轮`,
    },
    {
      title: `${parentTitle} · 淘汰赛 败者组次轮`,
      stage: "淘汰赛 · 败者组次轮",
      startsAt: at(f.qualDays + 4, 11, 0),
      maxTeams: 20,
      format: "points",
      map: CUP_MAPS,
      note: `${d.losers} 队争最后 ${Math.floor(d.losers / 2)} 个决赛席位`,
    },
    {
      title: `${parentTitle} · 总决赛`,
      stage: "总决赛",
      startsAt: at(f.qualDays + 5, 11, 0),
      maxTeams: 20,
      // 整届只有这一场是赛点制。
      format: "match_point",
      map: CUP_MAPS,
      note: `${d.final} 队从零起分，先到 ${f.mpThreshold} 分且赢下该局即夺冠`,
    },
  );
  return out;
}

function planCount(f: CupFormat) {
  return planSeries(f, "2027-01-08T11:30:00.000Z", "x").length;
}

const FORMAT_KEY = (id: string) => `apexnexus.cup-format:${id}`;

function readFormat(id: string): CupFormat {
  try {
    const raw = localStorage.getItem(FORMAT_KEY(id));
    if (!raw) return CUP_FORMAT_DEFAULT;
    return { ...CUP_FORMAT_DEFAULT, ...(JSON.parse(raw) as Partial<CupFormat>) };
  } catch {
    return CUP_FORMAT_DEFAULT;
  }
}

/** 从参数推阶段日程——日期从开赛日往后排，中间留休赛。 */
function buildStages(f: CupFormat, startsAt: string): StageRow[] {
  const d = deriveFormat(f);
  const base = new Date(startsAt);
  const day = (offset: number) => {
    const t = new Date(base.getTime() + offset * 86400000);
    return `${String(t.getMonth() + 1).padStart(2, "0")}.${String(t.getDate()).padStart(2, "0")}`;
  };
  const qualEnd = day(f.qualDays - 1);
  const rep = f.qualDays;
  const rest = f.qualDays + 1;
  const group = f.qualDays + 2;
  const win = f.qualDays + 3;
  const lose2 = f.qualDays + 4;
  const final = f.qualDays + 5;
  return [
    {
      date: f.qualDays > 1 ? `${day(0)}–${qualEnd}` : day(0),
      time: "19:30",
      phase: "海选初赛",
      rules: "6 局积分制",
      detail: `每天 ${f.qualRooms} 房共 ${d.qualRooms} 房，每房前 ${f.qualAdvance} 名直晋；共 ${d.direct} 队直晋，另发 ${f.leaderboard} 张外卡`,
    },
    {
      date: day(rep),
      time: "19:30",
      phase: "海选复赛",
      rules: "6 局积分制",
      detail: `${d.field} 队分 ${f.repRooms} 房，每房取前 ${f.repAdvance} 名，共 ${d.rep} 队晋级`,
    },
    { date: day(rest), time: "—", phase: "休赛", rules: "—", detail: `复核 ${d.rep} 强名单，公布 A / B 分组`, off: true },
    {
      date: day(group),
      time: "19:00",
      phase: "胜败分组赛",
      rules: "6 局积分制",
      detail: `${f.groupCount} 房各 ${d.perGroup} 队，前 ${f.winnersTop} 名进胜者组，后 ${d.perGroup - f.winnersTop} 名进败者组首轮`,
    },
    {
      date: day(win),
      time: "19:00",
      phase: "淘汰赛 · 胜者组",
      rules: "6 局积分制",
      detail: `${d.winners} 队一场，前 ${f.winnersTop} 名直进决赛`,
    },
    {
      date: day(win),
      time: "19:00",
      phase: "淘汰赛 · 败者组首轮",
      rules: "6 局积分制",
      detail: `${d.losers} 队一场，前 ${Math.floor(d.losers / 2)} 名进次轮`,
    },
    {
      date: day(lose2),
      time: "19:00",
      phase: "淘汰赛 · 败者组次轮",
      rules: "6 局积分制",
      detail: `${d.losers} 队争夺最后 ${Math.floor(d.losers / 2)} 个决赛席位`,
    },
    {
      date: day(final),
      time: "19:00",
      phase: "总决赛",
      rules: `${f.mpThreshold} 分赛点制 · 不限局数`,
      detail: `${d.final} 队从零起分，开局前净分已达 ${f.mpThreshold} 分的队伍，赢下该局即夺冠`,
      final: true,
    },
  ] as StageRow[];
}

/** PATCH 的载荷形状：只送这一屏能改的字段。 */
type CupPatch = Partial<
  Pick<
    TournamentView,
    | "title"
    | "description"
    | "status"
    | "startsAt"
    | "registrationClosesAt"
    | "registrationDeadline"
    | "registrationMode"
    | "maxTeams"
    | "publicTeamSlots"
    | "teamSize"
    | "totalMatches"
    | "matchPointThreshold"
    | "format"
    | "map"
    | "landingMaps"
    | "minAverageElo"
    | "reviewRequired"
    | "rewards"
  >
>;

/**
 * 赛事日期按 **UTC 的日历日**显示。
 *
 * startsAt 存的是 UTC 19:00（北京次日 03:00），用 toLocaleDateString 会跟着
 * 浏览器时区跑到第二天 —— 1 月 17 日的总决赛在 1600 屏上印成 1/18。
 * 运营看的是排期表，排期表按 UTC 记。
 */
function day(value: string | null | undefined) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  const [, month, date] = d.toISOString().split("T");
  return `${Number(month)}/${Number(date)}`;
}

function yuan(n: number) {
  return n ? `${n.toLocaleString("zh-CN")} 元` : "—";
}

function cashTotal(rewards: RewardItem[] | undefined) {
  return (rewards ?? []).reduce((sum, r) => sum + (r.kind === "cash" ? r.amount * Math.max(1, r.rankTo - r.rankFrom + 1) : 0), 0);
}

/** toISOString 的本地版本，datetime-local 的 value 要这个。 */
function toInput(value: string | null | undefined) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function CupSeasons() {
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<string>("");
  const [tab, setTab] = useState<TabKey>("overview");
  const [checked, setChecked] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<string>("all");
  const [confirmDelete, setConfirmDelete] = useState<string[] | null>(null);
  const [creating, setCreating] = useState(false);

  const list = useQuery({
    queryKey: qk.admin("tournaments"),
    queryFn: async () => {
      const payload = await api.get<{ items?: TournamentView[] } | TournamentView[]>("/admin/tournaments");
      const all = Array.isArray(payload) ? payload : (payload?.items ?? []);
      return all;
    },
  });

  /** 杯赛视图：series 是 worlds-edge 的那几条。 */
  const cups = useMemo(() => (list.data ?? []).filter((t) => t.series === CUP_SERIES), [list.data]);

  useEffect(() => {
    if (!selected && cups.length) setSelected(cups[0].id);
  }, [cups, selected]);

  const current = cups.find((t) => t.id === selected);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return cups.filter((t) => {
      if (status !== "all" && t.status !== status) return false;
      return !q || t.title.toLowerCase().includes(q) || (t.slug ?? "").toLowerCase().includes(q);
    });
  }, [cups, query, status]);

  const openCount = cups.filter((t) => t.status === "registering" || t.status === "ongoing").length;
  const confirmed = cups.reduce((n, t) => n + (t.confirmedCount ?? 0), 0);
  const slots = cups.filter((t) => t.status === "registering").reduce((n, t) => n + (t.maxTeams || 0), 0);
  const waiting = cups.reduce((n, t) => n + (t.waitlistCount ?? 0), 0);
  const purse = cups.reduce((n, t) => n + cashTotal(t.rewards), 0);

  const patch = useMutation({
    mutationFn: (vars: { id: string; payload: CupPatch }) =>
      api.patch<TournamentView>(`/admin/tournaments/${vars.id}`, vars.payload),
    onSuccess: (row) => {
      void queryClient.setQueryData<TournamentView[]>(qk.admin("tournaments"), (prev) =>
        (prev ?? []).map((t) => (t.id === row.id ? { ...t, ...row } : t)),
      );
      void queryClient.invalidateQueries({ queryKey: qk.tournament(row.id) });
    },
    /* 行内 Select 与详情面板的保存共用这条，没 toast 就等于点了没反应 */
    onError: (error) => {
      toast.error("保存失败：" + ((error as Error).message || String(error)));
    },
  });

  /**
   * 新建杯赛。赛事管理那张表单有二十几个字段，杯赛这边只露常动的九个，
   * 其余走 buildCreateDefaults() 的默认值——series 写死 worlds-edge，
   * 所以建完就一定出现在这一屏，不用回赛事管理填系列标识。
   */
  const create = useMutation({
    mutationFn: (vars: NewCupValues) => {
      const base = buildCreateDefaults();
      /* datetime-local 的 value 是 "2027-01-08T19:30"，Go 的 time.Time 要
         RFC3339——不带时区直接 bindJSON 失败，弹「请求格式不正确」。 */
      const iso = (value: string) => {
        const d = new Date(value);
        return Number.isNaN(d.getTime()) ? "" : d.toISOString();
      };
      return api.post<TournamentView>("/admin/tournaments", {
        ...base,
        title: vars.title,
        description: vars.description,
        startsAt: iso(vars.startsAt),
        kind: "official",
        mode: "battle_royale",
        format: vars.format,
        series: CUP_SERIES,
        stage: vars.stage,
        maxTeams: vars.maxTeams,
        publicTeamSlots: vars.maxTeams,
        entryMode: "teams",
        /* battle_royale 固定 3 人——传 4 会被 normalizeTournamentTeamSize 打回 */
        teamSize: 3,
        reviewRequired: true,
        matchPointThreshold: vars.format === "match_point" ? vars.matchPointThreshold : undefined,
        totalMatches: vars.format === "points" ? vars.totalMatches : undefined,
        registrationMode: vars.registrationMode,
        registrationDeadline:
          vars.registrationMode === "deadline" && vars.registrationDeadline ? iso(vars.registrationDeadline) : "",
      });
    },
    onSuccess: (row) => {
      void queryClient.invalidateQueries({ queryKey: qk.admin("tournaments") });
      void queryClient.invalidateQueries({ queryKey: ["tournaments"] });
      setSelected(row.id);
      setTab("overview");
      setCreating(false);
      toast.success(`《${row.title}》已创建（筹备中），在列表里点状态改「报名中」就开放报名`);
    },
    /* 没有这一段的话 422/400 全静默——点「创建杯赛」什么都不发生 */
    onError: (error) => {
      toast.error("创建失败：" + ((error as Error).message || String(error)));
    },
  });

  const [seriesDone, setSeriesDone] = useState(0);
  /** 逐条 POST 子赛事。一条失败不中断，失败计数最后弹出来。 */
  const series = useMutation({
    mutationFn: async (plan: CupSeriesPlan[]) => {
      const base = buildCreateDefaults();
      let failed = 0;
      for (const item of plan) {
        try {
          await api.post<TournamentView>("/admin/tournaments", {
            ...base,
            title: item.title,
            description: item.note,
            startsAt: item.startsAt,
            kind: "official",
            mode: "battle_royale",
            format: item.format,
            map: item.map,
            series: CUP_SERIES,
            stage: item.stage,
            maxTeams: item.maxTeams,
            publicTeamSlots: item.maxTeams,
            entryMode: "teams",
            teamSize: 3,
            matchPointThreshold: 50,
            totalMatches: 6,
            registrationMode: "fill",
            registrationDeadline: "",
            reviewRequired: true,
            revealLeadHours: 0,
            rewardType: "none",
            rewards: [],
          });
          setSeriesDone((n) => n + 1);
        } catch {
          failed += 1;
        }
      }
      return { total: plan.length, failed };
    },
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: qk.admin("tournaments") });
      void queryClient.invalidateQueries({ queryKey: ["tournaments"] });
      if (result.failed) toast.error(`${result.total - result.failed} 条已建，${result.failed} 条失败`);
      else toast.success(`${result.total} 条子赛事已创建`);
    },
  });

  function createSeries(plan: CupSeriesPlan[]) {
    setSeriesDone(0);
    series.mutate(plan);
  }

  const clone = useMutation({
    mutationFn: (id: string) => api.post<TournamentView>(`/admin/tournaments/${id}/clone`, { title: "" }),
    onSuccess: (row) => {
      void queryClient.invalidateQueries({ queryKey: qk.admin("tournaments") });
      setSelected(row.id);
      toast.success(`已复制为《${row.title}》，改好窗口就能开放报名`);
    },
  });

  const bulkDelete = useMutation({
    mutationFn: (ids: string[]) =>
      api.post("/admin/bulk-delete", { resource: "tournaments", ids }),
    onSuccess: (_data, ids) => {
      void queryClient.invalidateQueries({ queryKey: qk.admin("tournaments") });
      setChecked([]);
      setConfirmDelete(null);
      if (ids.includes(selected)) setSelected("");
      toast.success(`${ids.length} 个赛事已删除`);
    },
  });

  function toggle(id: string) {
    setChecked((prev) => (prev.includes(id) ? prev.filter((c) => c !== id) : [...prev, id]));
  }

  function setStatusOf(row: TournamentView, next: TournamentStatus) {
    patch.mutate({ id: row.id, payload: { status: next } });
    toast.success(`${row.title} → ${STATUS_LABEL[next] ?? next}`);
  }

  function exportCsv() {
    const head = ["id", "title", "slug", "status", "maxTeams", "confirmedCount", "registeredCount", "waitlistCount", "rewardsCash"];
    const body = visible.map((t) =>
      [t.id, t.title, t.slug, t.status, t.maxTeams, t.confirmedCount, t.registeredCount, t.waitlistCount ?? 0, cashTotal(t.rewards)]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(","),
    );
    const blob = new Blob(["\ufeff" + [head.join(","), ...body].join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `cup-tournaments-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`导出 ${visible.length} 个赛事`);
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Cup · Series"
        title="杯赛管理"
        description={`赛事管理的杯赛视图——只列 series 为 ${CUP_SERIES} 的赛事。名额、候补、状态、奖池、地图都是赛事本身的字段，改在这里与改在赛事管理里是同一份数据。`}
        actions={
          <>
            <Button variant="ghost" onClick={exportCsv} disabled={!visible.length}>
              <Download className="h-4 w-4" />
              导出
            </Button>
            <Button onClick={() => setCreating((v) => !v)} aria-expanded={creating}>
              <CalendarPlus className="h-4 w-4" />
              {creating ? "收起" : "新建杯赛"}
            </Button>
            <Button variant="ghost" onClick={() => void queryClient.invalidateQueries({ queryKey: qk.admin("tournaments") })}>
              刷新
            </Button>
          </>
        }
        meta={
          <>
            <span>杯赛 {cups.length}</span>
            <span>开放 {openCount}</span>
            <span>已确认 {confirmed}</span>
            <span>报名中名额 {slots || "不限"}</span>
            <span>候补 {waiting}</span>
            <span>累计奖池 {yuan(purse)}</span>
          </>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <Metric label="杯赛" value={cups.length} hint={`series: ${CUP_SERIES}`} icon={CalendarDays} tone="ember" />
        <Metric label="已确认队伍" value={confirmed} hint="全部杯赛合计" icon={Users} />
        <Metric label="报名中名额" value={slots || "不限"} hint="status = registering 的 maxTeams 之和" icon={Layers} />
        <Metric label="候补队列" value={waiting} hint="报满进候补的合计" icon={UserPlus} tone="ember" />
        <Metric label="累计奖池" value={yuan(purse)} hint="rewards 里 kind = cash 的部分" icon={Wallet} />
      </div>

      {creating && <NewCupForm onSubmit={(payload) => create.mutate(payload)} pending={create.isPending} />}

      <Panel>
        <PanelHead title="杯赛列表" hint={`${visible.length} / ${cups.length} 个`} icon={Trophy} />
        <Toolbar>
          <ToolbarField label="搜索" className="min-w-[180px] flex-1">
            <Input value={query} placeholder="标题或 slug" onChange={(e) => setQuery(e.target.value)} autoComplete="off" />
          </ToolbarField>
          <ToolbarField label="状态" className="w-[150px]">
            <Select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="all">全部</option>
              {Object.entries(STATUS_LABEL).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </Select>
          </ToolbarField>
          {checked.length > 0 && (
            <div className="flex items-end gap-2">
              <span className="pb-2 font-mono text-[12px] text-muted">已选 {checked.length}</span>
              <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(checked)}>
                <ListOrdered className="h-3.5 w-3.5" />
                批量删除
              </Button>
              <Button variant="ghost" size="sm" aria-label="取消选择" onClick={() => setChecked([])}>
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
          )}
        </Toolbar>
        <TableWrap minWidth="min-w-[1040px]">
          <THead>
            <TR>
              <TH className="w-9">
                <input
                  type="checkbox"
                  aria-label="全选"
                  checked={checked.length > 0 && checked.length === visible.length}
                  onChange={(e) => setChecked(e.target.checked ? visible.map((t) => t.id) : [])}
                />
              </TH>
              <TH>赛事</TH>
              <TH>状态</TH>
              <TH>名额</TH>
              <TH>窗口</TH>
              <TH className="text-right">奖池</TH>
              <TH className="text-right">操作</TH>
            </TR>
          </THead>
          <tbody>
            {list.isPending ? (
              <TR>
                <TD colSpan={7}>
                  <SkeletonRows rows={3} />
                </TD>
              </TR>
            ) : list.isError ? (
              <TR>
                <TD colSpan={7}>
                  <ErrorBlock
                    title="列表拉不下来"
                    message={String((list.error as Error)?.message ?? list.error)}
                    onRetry={() => void list.refetch()}
                  />
                </TD>
              </TR>
            ) : (
              visible.map((t) => {
                const cap = t.maxTeams || 0;
                const used = t.usedSlots ?? t.confirmedCount ?? 0;
                const pct = cap ? Math.min(100, Math.round((used / cap) * 100)) : 0;
                return (
                  <TR key={t.id} className={selected === t.id ? "bg-panel-2/70" : undefined}>
                    <TD>
                      <input type="checkbox" aria-label={`选择 ${t.title}`} checked={checked.includes(t.id)} onChange={() => toggle(t.id)} />
                    </TD>
                    <TD>
                      <button type="button" className="block text-left" onClick={() => setSelected(t.id)}>
                        <span className="flex items-center gap-2">
                          <span className={`h-3 w-[3px] shrink-0 ${selected === t.id ? "bg-ember" : "bg-transparent"}`} />
                          <span className="font-semibold text-ink">{t.title}</span>
                        </span>
                        <span className="mt-0.5 block font-mono text-[11px] uppercase tracking-[0.16em] text-muted">
                          {t.slug}
                          {t.stage ? <span className="ml-2 text-ember">{t.stage}</span> : null}
                        </span>
                        {t.description ? (
                          <span className="mt-1 block text-[12px] leading-relaxed text-muted">{t.description}</span>
                        ) : null}
                      </button>
                    </TD>
                    <TD>
                      <span className="inline-flex items-center border border-line px-2 py-0.5 font-mono text-[11px] uppercase tracking-[0.14em] text-muted">
                        {STATUS_LABEL[t.status] ?? t.status}
                      </span>
                    </TD>
                    <TD>
                      <div className="min-w-[132px]">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="tabular-nums text-ink">
                            {used}
                            <span className="text-muted"> / {cap || "∞"}</span>
                          </span>
                          {(t.waitlistCount ?? 0) > 0 ? (
                            <span className="font-mono text-[11px] text-muted">候补 {t.waitlistCount}</span>
                          ) : null}
                        </div>
                        {cap ? <MiniBar value={pct} className="mt-1" /> : null}
                      </div>
                    </TD>
                    <TD className="whitespace-nowrap text-muted">
                      <span className="block">{day(t.startsAt)}</span>
                      <span className="block text-[12px]">截止 {day(t.registrationClosesAt)}</span>
                    </TD>
                    <TD className="text-right tabular-nums">{yuan(cashTotal(t.rewards))}</TD>
                    <TD className="text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Select
                          className="h-7 w-[112px] text-[12px]"
                          aria-label={`${t.title} 的状态`}
                          value={t.status}
                          onChange={(e) => setStatusOf(t, e.target.value as TournamentStatus)}
                        >
                          {Object.entries(STATUS_LABEL).map(([key, label]) => (
                            <option key={key} value={key}>
                              {label}
                            </option>
                          ))}
                        </Select>
                        <Button variant="ghost" size="sm" title="复制赛事" aria-label="复制" onClick={() => clone.mutate(t.id)} disabled={clone.isPending}>
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                        <Button variant="ghost" size="sm" title="删除" aria-label="删除" onClick={() => setConfirmDelete([t.id])}>
                          X
                        </Button>
                      </div>
                    </TD>
                  </TR>
                );
              })
            )}
            {!list.isPending && !visible.length && (
              <TR>
                <TD colSpan={7}>
                  <EmptyBlock
                    title={cups.length ? "没有匹配的赛事" : "还没有杯赛"}
                    hint={
                      cups.length
                        ? "换个关键词或者把状态切回全部。"
                        : "点右上角「新建杯赛」——建完就是 series 为 worlds-edge 的赛事，这一屏直接列出来，不用回赛事管理填系列标识。"
                    }
                  />
                </TD>
              </TR>
            )}
          </tbody>
        </TableWrap>
      </Panel>

      {current && (
        <CupDetail
          key={current.id}
          row={current}
          tab={tab}
          onTab={setTab}
          onClone={() => clone.mutate(current.id)}
          onCreate={createSeries}
          seriesCreating={series.isPending}
          seriesDone={seriesDone}
          saving={patch.isPending}
          onSave={(payload) => patch.mutate({ id: current.id, payload })}
        />
      )}

      {confirmDelete && (
        <Panel>
          <PanelHead
            title={confirmDelete.length > 1 ? `删除 ${confirmDelete.length} 个赛事` : "删除赛事"}
            hint="走 /admin/bulk-delete，与赛事管理里的删除同一条路"
            icon={Layers}
          />
          <div className="px-4 py-4">
            <p className="text-[13px] leading-relaxed text-muted">
              {confirmDelete.map((id) => cups.find((t) => t.id === id)?.title ?? id).join("、")}
              {" "}一起删掉。报名记录跟着走。
            </p>
            <div className="mt-3 flex gap-2">
              <Button
                variant="danger"
                disabled={bulkDelete.isPending}
                onClick={() => bulkDelete.mutate(confirmDelete)}
              >
                确认删除
              </Button>
              <Button variant="ghost" onClick={() => setConfirmDelete(null)}>
                取消
              </Button>
            </div>
          </div>
        </Panel>
      )}
    </div>
  );
}

/* ================================ 详情面板 ================================ */

/**
 * 详情面板自己持一份草稿，保存才 PATCH。
 * key 挂在外面挂 current.id，切赛事时整块重挂载，草稿不会串。
 */
function CupDetail({
  row,
  tab,
  onTab,
  onSave,
  onClone,
  onCreate,
  seriesCreating,
  seriesDone,
  saving,
}: {
  row: TournamentView;
  tab: TabKey;
  onTab: (key: TabKey) => void;
  onSave: (payload: CupPatch) => void;
  onClone: () => void;
  onCreate: (plan: CupSeriesPlan[]) => void;
  seriesCreating: boolean;
  seriesDone: number;
  saving: boolean;
}) {
  const [draft, setDraft] = useState(() => toDraft(row));
  const [rewardDraft, setRewardDraft] = useState<RewardItem[]>(() => (row.rewards ?? []).map((r) => ({ ...r })));
  /** 阶段日程：本地一份，赛制页签能按参数重推 */
  const [stages, setStages] = useState<StageRow[]>(() => cupStages);

  /** 服务端数据变了（别人改的 / 保存回来）跟着走，除非本地正在改。 */
  useEffect(() => {
    setDraft(toDraft(row));
    setRewardDraft((row.rewards ?? []).map((r) => ({ ...r })));
  }, [row]);

  const set = <K extends keyof typeof draft>(key: K, value: (typeof draft)[K]) =>
    setDraft((prev) => ({ ...prev, [key]: value }));

  function save() {
    onSave({
      title: draft.title,
      description: draft.description,
      maxTeams: draft.maxTeams,
      publicTeamSlots: draft.publicTeamSlots,
      registrationMode: draft.registrationMode,
      registrationDeadline: draft.registrationDeadline,
      teamSize: draft.teamSize,
      totalMatches: draft.totalMatches,
      matchPointThreshold: draft.matchPointThreshold,
      format: draft.format,
      map: draft.map,
      landingMaps: draft.landingMaps,
      minAverageElo: draft.minAverageElo,
      reviewRequired: draft.reviewRequired,
      rewards: rewardDraft,
    });
  }

  return (
    <Panel>
      <PanelHead
        title={row.title}
        hint={`${row.slug} · ${STATUS_LABEL[row.status] ?? row.status}`}
        icon={CalendarRange}
        actions={
          <>
            <Button variant="ghost" size="sm" onClick={onClone}>
              <Copy className="h-3.5 w-3.5" />
              复制
            </Button>
            <Button variant="ghost" size="sm" onClick={() => onSave({})} title="丢弃本地改动">
              还原
            </Button>
            <Button size="sm" onClick={save} disabled={saving}>
              <Save className="h-3.5 w-3.5" />
              {saving ? "保存中" : "保存"}
            </Button>
          </>
        }
      />
      <AdminTabs tabs={TABS} value={tab} onChange={onTab} className="px-2" />

      {tab === "overview" && (
        <div className="grid gap-3 px-4 py-4 md:grid-cols-3">
          <div className="md:col-span-2">
            <Label htmlFor="c-title">标题</Label>
            <Input id="c-title" value={draft.title} onChange={(e) => set("title", e.target.value)} />
          </div>
          <div>
            <Label htmlFor="c-format">赛制</Label>
            <Select id="c-format" value={draft.format} onChange={(e) => set("format", e.target.value as "points" | "match_point")}>
              <option value="points">净分积分制</option>
              <option value="match_point">赛点制</option>
            </Select>
          </div>
          <div className="md:col-span-3">
            <Label htmlFor="c-desc">描述</Label>
            <Textarea id="c-desc" rows={2} value={draft.description} onChange={(e) => set("description", e.target.value)} />
          </div>
          <div>
            <Label htmlFor="c-matches">总场次</Label>
            <Input id="c-matches" type="number" min={0} step={1} value={draft.totalMatches} onChange={(e) => set("totalMatches", Number(e.target.value))} />
          </div>
          <div>
            <Label htmlFor="c-mp">赛点分</Label>
            <Input id="c-mp" type="number" min={0} step={1} value={draft.matchPointThreshold} onChange={(e) => set("matchPointThreshold", Number(e.target.value))} />
          </div>
          <div>
            <Label htmlFor="c-map">首图</Label>
            <Input id="c-map" value={draft.map} placeholder="地图 id" onChange={(e) => set("map", e.target.value)} />
          </div>
          <div className="md:col-span-3">
            <p className="border border-line bg-panel-2/40 px-3 py-2.5 text-[12px] leading-relaxed text-muted">
              开赛时间、报名截止、状态与删除动作在赛事管理那一屏——这里只改杯赛常动的字段。
              已确认 {row.confirmedCount} · 已报名 {row.registeredCount} · 候补 {row.waitlistCount ?? 0}。
            </p>
          </div>
        </div>
      )}

      {tab === "quota" && (
        <div className="grid gap-3 px-4 py-4 md:grid-cols-3">
          <div>
            <Label htmlFor="c-max">队伍上限（0 = 不限）</Label>
            <Input id="c-max" type="number" min={0} step={1} value={draft.maxTeams} onChange={(e) => set("maxTeams", Number(e.target.value))} />
          </div>
          <div>
            <Label htmlFor="c-slots">公开名额（0 = 不限）</Label>
            <Input id="c-slots" type="number" min={0} step={1} value={draft.publicTeamSlots} onChange={(e) => set("publicTeamSlots", Number(e.target.value))} />
          </div>
          <div>
            <Label htmlFor="c-mode">报名关闭方式</Label>
            <Select id="c-mode" value={draft.registrationMode} onChange={(e) => set("registrationMode", e.target.value as "fill" | "deadline")}>
              <option value="fill">报满即停</option>
              <option value="deadline">截止时间</option>
            </Select>
          </div>
          <div>
            <Label htmlFor="c-deadline">显式报名截止</Label>
            <Input id="c-deadline" type="datetime-local" value={draft.registrationDeadline} onChange={(e) => set("registrationDeadline", e.target.value)} />
          </div>
          <div className="md:col-span-2">
            <p className="h-full border border-line bg-panel-2/40 px-3 py-2.5 text-[12px] leading-relaxed text-muted">
              报满之后进候补队列，按报名先后排（后端 waitlistPos）。
              当前已确认 {row.confirmedCount}、候补 {row.waitlistCount ?? 0}——
              要放名额就改上面那个队伍上限，保存即生效，不用另走一条扩容接口。
            </p>
          </div>
        </div>
      )}

      {tab === "rewards" && (
        <RewardEditor
          rows={rewardDraft}
          onChange={setRewardDraft}
          total={cashTotal(rewardDraft)}
        />
      )}

      {tab === "format" && (
        <TabFormat
          startsAt={row.startsAt}
          stages={stages}
          onGenerate={setStages}
          parentTitle={row.title}
          onCreate={onCreate}
          creating={seriesCreating}
          done={seriesDone}
        />
      )}

      {tab === "maps" && (
        <div className="grid gap-3 px-4 py-4 md:grid-cols-2">
          <div>
            <Label htmlFor="c-map2">首图</Label>
            <Input id="c-map2" value={draft.map} onChange={(e) => set("map", e.target.value)} />
          </div>
          <div>
            <Label htmlFor="c-landing">落点图（逗号分隔）</Label>
            <Input id="c-landing" value={draft.landingMaps.join(", ")} onChange={(e) => set("landingMaps", e.target.value.split(",").map((s) => s.trim()).filter(Boolean))} />
          </div>
          <div className="md:col-span-2">
            <p className="flex gap-2 border border-line bg-panel-2/40 px-3 py-2.5 text-[12px] leading-relaxed text-muted">
              <MapIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ember" />
              赛事页「地图轮换」那一栏读的是 event.ts 里的 cupMaps（世界尽头 → 风暴点 → 电力区）。
              这里的首图与落点图给赛事详情用，两边各管一段。
            </p>
          </div>
        </div>
      )}

      {tab === "require" && (
        <div className="grid gap-3 px-4 py-4 md:grid-cols-3">
          <div>
            <Label htmlFor="c-size">每队上场人数</Label>
            <Input id="c-size" type="number" min={1} step={1} value={draft.teamSize} onChange={(e) => set("teamSize", Number(e.target.value))} />
          </div>
          <div>
            <Label htmlFor="c-elo">平均 ELO 下限（0 = 不限）</Label>
            <Input id="c-elo" type="number" min={0} step={50} value={draft.minAverageElo} onChange={(e) => set("minAverageElo", Number(e.target.value))} />
          </div>
          <div>
            <Label htmlFor="c-review">报名审核闸</Label>
            <Select id="c-review" value={draft.reviewRequired ? "on" : "off"} onChange={(e) => set("reviewRequired", e.target.value === "on")}>
              <option value="off">不审（报了就算）</option>
              <option value="on">先审后占位</option>
            </Select>
          </div>
        </div>
      )}

      {tab === "stages" && <TabStages stages={stages} onChange={setStages} />}

      {tab === "roster" && <RosterPanel tournamentId={row.id} />}
    </Panel>
  );
}

type Draft = {
  title: string;
  description: string;
  maxTeams: number;
  publicTeamSlots: number;
  registrationMode: "fill" | "deadline";
  registrationDeadline: string;
  teamSize: number;
  totalMatches: number;
  matchPointThreshold: number;
  format: "points" | "match_point";
  map: string;
  landingMaps: string[];
  minAverageElo: number;
  reviewRequired: boolean;
};

function toDraft(row: TournamentView): Draft {
  return {
    title: row.title,
    description: row.description,
    maxTeams: row.maxTeams ?? 0,
    publicTeamSlots: row.publicTeamSlots ?? 0,
    registrationMode: row.registrationMode ?? "fill",
    registrationDeadline: toInput(row.registrationDeadline),
    teamSize: row.teamSize ?? 3,
    totalMatches: row.totalMatches ?? 0,
    matchPointThreshold: row.matchPointThreshold ?? 0,
    format: row.format ?? "points",
    map: row.map ?? "",
    landingMaps: row.landingMaps ?? [],
    minAverageElo: row.minAverageElo ?? 0,
    reviewRequired: row.reviewRequired ?? false,
  };
}

/** 奖池：目标名次范围 + 现金 / 实物。跟 RewardItem 一一对应。 */
function RewardEditor({ rows, onChange, total }: { rows: RewardItem[]; onChange: (next: RewardItem[]) => void; total: number }) {
  const set = (i: number, patch: Partial<RewardItem>) =>
    onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="px-4 py-4">
      <Toolbar>
        <ToolbarField label="现金合计" className="shrink-0">
          <p className="font-mono text-[13px] tabular-nums text-ink">{yuan(total)}</p>
        </ToolbarField>
        <ToolbarField label="说明" className="flex-1">
          <p className="text-[12px] leading-relaxed text-muted">
            名次奖励按每支战队算，MVP 按个人算。现金填金额，实物填名称与数量。
          </p>
        </ToolbarField>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onChange([...rows, { target: "rank", rankFrom: 0, rankTo: 0, kind: "cash", name: "", quantity: 1, amount: 0 }])}
        >
          加一档
        </Button>
      </Toolbar>
      <TableWrap>
        <THead>
          <TR>
            <TH>目标</TH>
            <TH>名次范围</TH>
            <TH>类型</TH>
            <TH>名称 / 数量</TH>
            <TH>金额</TH>
            <TH className="text-right">操作</TH>
          </TR>
        </THead>
        <tbody>
          {rows.map((r, i) => (
            <TR key={i}>
              <TD className="w-[92px]">
                <Select value={r.target} onChange={(e) => set(i, { target: e.target.value as "rank" | "mvp" })}>
                  <option value="rank">名次</option>
                  <option value="mvp">MVP</option>
                </Select>
              </TD>
              <TD className="w-[150px]">
                <div className="flex items-center gap-1">
                  <Input className="w-16" type="number" min={0} value={r.rankFrom} onChange={(e) => set(i, { rankFrom: Number(e.target.value) })} />
                  <span className="text-muted">–</span>
                  <Input className="w-16" type="number" min={0} value={r.rankTo} onChange={(e) => set(i, { rankTo: Number(e.target.value) })} />
                </div>
              </TD>
              <TD className="w-[100px]">
                <Select value={r.kind} onChange={(e) => set(i, { kind: e.target.value as "item" | "cash" })}>
                  <option value="cash">现金</option>
                  <option value="item">实物</option>
                </Select>
              </TD>
              <TD>
                <div className="flex items-center gap-2">
                  <Input value={r.name} placeholder={r.kind === "cash" ? "现金奖励" : "奖品名称"} onChange={(e) => set(i, { name: e.target.value })} />
                  {r.kind === "item" && (
                    <Input className="w-20" type="number" min={1} value={r.quantity} onChange={(e) => set(i, { quantity: Number(e.target.value) })} />
                  )}
                </div>
              </TD>
              <TD className="w-[120px]">
                <Input type="number" min={0} step={50} value={r.amount} onChange={(e) => set(i, { amount: Number(e.target.value) })} />
              </TD>
              <TD className="text-right">
                <Button variant="ghost" size="sm" aria-label="删除这一档" onClick={() => onChange(rows.filter((_, j) => j !== i))}>
                  <X className="h-3.5 w-3.5" />
                </Button>
              </TD>
            </TR>
          ))}
          {!rows.length && (
            <TR>
              <TD colSpan={6}>
                <EmptyBlock title="还没有奖档" hint="用「加一档」补上冠军那一行。" />
              </TD>
            </TR>
          )}
        </tbody>
      </TableWrap>
    </div>
  );
}

/** 阶段日程：可编辑。赛制页签能按参数整批重排。 */
function TabStages({ stages, onChange }: { stages: StageRow[]; onChange: (next: StageRow[]) => void }) {
  const set = (i: number, key: keyof StageRow, value: string) =>
    onChange(stages.map((st, j) => (j === i ? { ...st, [key]: value } : st)));
  return (
    <div className="px-4 py-4">
      <Toolbar>
        <ToolbarField label="说明" className="flex-1">
          <p className="text-[12px] leading-relaxed text-muted">
            八行都能改。要整批重排去「赛制与晋级」改参数再点「按参数重排」。
          </p>
        </ToolbarField>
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
          {stages.map((st, i) => (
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
          {!stages.length && (
            <TR>
              <TD colSpan={5}>
                <EmptyBlock title="没有阶段" hint="去「赛制与晋级」按参数排一份。" />
              </TD>
            </TR>
          )}
        </tbody>
      </TableWrap>
    </div>
  );
}

/* -------------------------------- 赛制与晋级 ------------------------------ */

/**
 * 参数 + 推导链 + 一键重排阶段日程。
 * 320 是暂定值，改了就往下重算——房数、保送名额、外卡数、分组、
 * 胜败组席位全跟着走，不写死任何一个数。
 *
 * 参数存 localStorage（按 tournament id）——tournament 上还没有这几个字段，
 * 后端加列之后把 readFormat 换成 query 即可，推导与 UI 不动。
 */
function TabFormat({
  startsAt,
  stages,
  onGenerate,
  parentTitle,
  onCreate,
  creating,
  done,
}: {
  startsAt: string;
  stages: StageRow[];
  onGenerate: (next: StageRow[]) => void;
  parentTitle: string;
  onCreate: (plan: CupSeriesPlan[]) => void;
  creating: boolean;
  done: number;
}) {
  const [format, setFormat] = useState<CupFormat>(() => readFormat(CUP_SERIES));
  const derived = useMemo(() => deriveFormat(format), [format]);
  const set = <K extends keyof CupFormat>(key: K, value: number) => {
    const next = { ...format, [key]: value };
    setFormat(next);
    try {
      localStorage.setItem(FORMAT_KEY("current"), JSON.stringify(next));
    } catch {
      /* 隐私模式写不进去就算了，至少这一屏能用 */
    }
  };
  return (
    <div className="px-4 py-4">
      <div className="grid gap-3 md:grid-cols-4">
        <div className="md:col-span-2">
          <Label htmlFor="f-seed">初始队伍数</Label>
          <Input id="f-seed" type="number" min={4} step={4} value={format.seed} onChange={(e) => set("seed", Number(e.target.value))} />
        </div>
        <div>
          <Label htmlFor="f-days">海选天数</Label>
          <Input id="f-days" type="number" min={1} max={14} step={1} value={format.qualDays} onChange={(e) => set("qualDays", Number(e.target.value))} />
        </div>
        <div>
          <Label htmlFor="f-rooms">每天房数</Label>
          <Input id="f-rooms" type="number" min={1} max={12} step={1} value={format.qualRooms} onChange={(e) => set("qualRooms", Number(e.target.value))} />
        </div>
        <div>
          <Label htmlFor="f-adv">每房保送</Label>
          <Input id="f-adv" type="number" min={1} max={20} step={1} value={format.qualAdvance} onChange={(e) => set("qualAdvance", Number(e.target.value))} />
        </div>
        <div>
          <Label htmlFor="f-lb">积分榜外卡</Label>
          <Input id="f-lb" type="number" min={0} step={1} value={format.leaderboard} onChange={(e) => set("leaderboard", Number(e.target.value))} />
        </div>
        <div>
          <Label htmlFor="f-rep-rooms">复选房数</Label>
          <Input id="f-rep-rooms" type="number" min={1} max={12} step={1} value={format.repRooms} onChange={(e) => set("repRooms", Number(e.target.value))} />
        </div>
        <div>
          <Label htmlFor="f-rep-adv">复选每房晋级</Label>
          <Input id="f-rep-adv" type="number" min={1} max={20} step={1} value={format.repAdvance} onChange={(e) => set("repAdvance", Number(e.target.value))} />
        </div>
        <div>
          <Label htmlFor="f-groups">分组数</Label>
          <Input id="f-groups" type="number" min={1} max={4} step={1} value={format.groupCount} onChange={(e) => set("groupCount", Number(e.target.value))} />
        </div>
        <div>
          <Label htmlFor="f-win">胜者组名额（每组）</Label>
          <Input id="f-win" type="number" min={1} max={20} step={1} value={format.winnersTop} onChange={(e) => set("winnersTop", Number(e.target.value))} />
        </div>
        <div>
          <Label htmlFor="f-mp">决赛赛点分</Label>
          <Input id="f-mp" type="number" min={10} max={200} step={5} value={format.mpThreshold} onChange={(e) => set("mpThreshold", Number(e.target.value))} />
        </div>
      </div>

      <div className="mt-4 border border-line bg-panel-2/40">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
          <span className="font-mono text-[11px] uppercase tracking-[0.2em] text-muted">晋级推导</span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              onGenerate(buildStages(format, startsAt));
              toast.success(`阶段日程已按参数重排（${stages.length} 行）`);
            }}
          >
            <ListOrdered className="h-3.5 w-3.5" />
            按参数重排
          </Button>
        </div>
        <ol className="grid gap-px bg-line/40 md:grid-cols-2">
          {derived.steps.map((step, i) => (
            <li key={step.label} className="flex items-start gap-3 bg-panel px-3 py-2.5">
              <span className="mt-0.5 font-mono text-[11px] tabular-nums text-muted">{String(i + 1).padStart(2, "0")}</span>
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-display text-[13px] font-semibold text-ink">{step.label}</span>
                  <span className="font-mono text-[12px] tabular-nums text-ember">{step.value}</span>
                </span>
                <span className="mt-0.5 block text-[12px] leading-relaxed text-muted">{step.note}</span>
              </span>
            </li>
          ))}
        </ol>
      </div>

      <div className="mt-4 border border-line bg-panel-2/40">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
          <span className="font-mono text-[11px] uppercase tracking-[0.2em] text-muted">系列赛事</span>
          <span className="font-mono text-[12px] tabular-nums text-muted">
            {planCount(format)} 条子赛事 + 母赛事{done > 0 ? ` · 已建 ${done}` : ""}
          </span>
        </div>
        <div className="px-3 py-3">
          <p className="text-[12px] leading-relaxed text-muted">
            一届杯赛不是一条 tournament。后端的 20 队是<b className="text-ink">单房</b>容量——
            大逃杀一张图 20 队，320 队走海选分房。母赛事挂整届报名池，子赛事各自按 20 队开。
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => onCreate(planSeries(format, startsAt, parentTitle))}
              disabled={creating}
            >
              {creating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ListOrdered className="h-3.5 w-3.5" />}
              {creating ? `创建中 ${done} / ${planCount(format)}` : "生成系列赛事"}
            </Button>
            <span className="font-mono text-[12px] text-muted">逐条 POST，建完在列表里按 stage 排</span>
          </div>
        </div>
      </div>

      <p className="mt-3 flex gap-2 text-[12px] leading-relaxed text-muted">
        <Layers className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ember" />
        参数存在浏览器本地（tournament 上还没有这几列）。阶段日程有 {stages.length} 行，
        点「按参数重排」整批覆盖。
      </p>
    </div>
  );
}

/** 报名队伍：真实数据，走 /admin/registrations?tournamentId=。 */
function RosterPanel({ tournamentId }: { tournamentId: string }) {
  const [keyword, setKeyword] = useState("");
  const [only, setOnly] = useState<string>("all");
  const list = useQuery({
    queryKey: qk.admin("registrations", tournamentId),
    queryFn: () => fetchAdminRegistrations(tournamentId),
    placeholderData: (prev) => prev,
  });

  const rows = list.data?.rows ?? [];
  const q = keyword.trim().toLowerCase();
  const filtered = rows.filter((r) => {
    if (only !== "all" && r.status !== only) return false;
    return !q || [r.team?.name ?? "", r.team?.tag ?? "", ...rosterNames(r)].some((v) => v.toLowerCase().includes(q));
  });
  const counts = rows.reduce<Record<string, number>>((acc, r) => {
    acc[r.status] = (acc[r.status] ?? 0) + 1;
    return acc;
  }, {});

  return (
    <div className="px-4 py-4">
      <Toolbar>
        <ToolbarField label="搜索" className="min-w-[200px] flex-1">
          <Input value={keyword} placeholder="队名、队标或队员" onChange={(e) => setKeyword(e.target.value)} autoComplete="off" />
        </ToolbarField>
        <ToolbarField label="状态" className="w-[150px]">
          <Select value={only} onChange={(e) => setOnly(e.target.value)}>
            <option value="all">全部 {rows.length}</option>
            {Object.entries(counts).map(([key, n]) => (
              <option key={key} value={key}>
                {REG_STATUS[key] ?? key} {n}
              </option>
            ))}
          </Select>
        </ToolbarField>
      </Toolbar>
      {list.isPending ? (
        <SkeletonRows rows={4} />
      ) : list.isError ? (
        <ErrorBlock
          title="报名列表拉不下来"
          message={String((list.error as Error)?.message ?? list.error)}
          onRetry={() => void list.refetch()}
        />
      ) : (
        <TableWrap>
          <THead>
            <TR>
              <TH>队伍</TH>
              <TH>状态</TH>
              <TH>候补位</TH>
              <TH>队均 ELO</TH>
              <TH>阵容</TH>
              <TH className="text-right">报名于</TH>
            </TR>
          </THead>
          <tbody>
            {filtered.map((r) => (
              <TR key={r.id}>
                <TD>
                  <span className="font-semibold text-ink">{r.team?.name ?? "—"}</span>
                  {r.team?.tag ? <span className="ml-2 font-mono text-[11px] text-muted">{r.team.tag}</span> : null}
                </TD>
                <TD>
                  <span className="inline-flex items-center border border-line px-2 py-0.5 font-mono text-[11px] uppercase tracking-[0.14em] text-muted">
                    {REG_STATUS[r.status] ?? r.status}
                  </span>
                </TD>
                <TD className="tabular-nums text-muted">{r.waitlistPos || "—"}</TD>
                <TD className="tabular-nums text-muted">{r.teamAvgElo ?? "—"}</TD>
                <TD className="text-muted">{rosterNames(r).join("、") || "—"}</TD>
                <TD className="text-right whitespace-nowrap text-muted">
                  {day(r.createdAt)}
                </TD>
              </TR>
            ))}
            {!filtered.length && (
              <TR>
                <TD colSpan={6}>
                  <EmptyBlock
                    title={rows.length ? "没有匹配的队伍" : "还没有报名"}
                    hint={rows.length ? "换个关键词或者把状态切回全部。" : "开放报名之后这里会有名单。"}
                  />
                </TD>
              </TR>
            )}
          </tbody>
        </TableWrap>
      )}
    </div>
  );
}

/** 阵容昵称：行级 roster 优先，回落到 team.roster。 */
function rosterNames(r: AdminRegistrationRow): string[] {
  const rows =
    (r as { roster?: { nick?: string; nickname?: string }[] }).roster ??
    (r.team as { roster?: { nick?: string; nickname?: string }[] } | null)?.roster ??
    [];
  return rows.map((p) => p.nick ?? p.nickname ?? "").filter(Boolean);
}

/* --------------------------------- 新建杯赛 ------------------------------- */

/** 新建杯赛的表单值——create mutation 的入参就是它。 */
type NewCupValues = {
  title: string;
  description: string;
  startsAt: string;
  stage: string;
  maxTeams: number;
  format: "points" | "match_point";
  matchPointThreshold: number;
  totalMatches: number;
  registrationMode: "fill" | "deadline";
  registrationDeadline: string;
};

/**
 * 只露杯赛常动的九个字段，其余走 buildCreateDefaults()。
 * series 写死 worlds-edge，建完就在这一屏。
 */
function NewCupForm({ onSubmit, pending }: { onSubmit: (payload: NewCupValues) => void; pending: boolean }) {
  const [form, setForm] = useState(() => {
    const base = buildCreateDefaults();
    return {
      /* 预填第一届的实况——打开面板直接点创建就行 */
      title: "第一届 · 世界尽头杯",
      description: "世界尽头电竞俱乐部 × Evo · Apex 社区赛事",
      startsAt: "2027-01-08T19:30",
      stage: "世界尽头杯",
      maxTeams: 320,
      format: "match_point" as "points" | "match_point",
      matchPointThreshold: 50,
      totalMatches: 25,
      registrationMode: "deadline" as "fill" | "deadline",
      registrationDeadline: "2027-01-07T23:59",
    };
  });
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  return (
    <Panel>
      <PanelHead
        title="新建杯赛"
        hint={`series 写死 ${CUP_SERIES}，建完就在这一屏`}
        icon={CalendarPlus}
      />
      <form
        className="grid gap-3 px-4 py-4 md:grid-cols-3 xl:grid-cols-4"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit(form);
        }}
      >
        <div className="md:col-span-2">
          <Label htmlFor="n-title">标题</Label>
          <Input
            id="n-title"
            required
            minLength={4}
            maxLength={60}
            placeholder="第二届 · 世界尽头杯"
            value={form.title}
            onChange={(e) => set("title", e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="n-stage">阶段名</Label>
          <Input id="n-stage" maxLength={24} value={form.stage} onChange={(e) => set("stage", e.target.value)} />
        </div>
        <div>
          <Label htmlFor="n-format">赛制</Label>
          <Select id="n-format" value={form.format} onChange={(e) => set("format", e.target.value as "points" | "match_point")}>
            <option value="match_point">赛点制</option>
            <option value="points">净分积分制</option>
          </Select>
        </div>
        <div className="md:col-span-2">
          <Label htmlFor="n-desc">描述</Label>
          <Input
            id="n-desc"
            maxLength={400}
            placeholder="世界尽头电竞俱乐部 × Evo · Apex 社区赛事"
            value={form.description}
            onChange={(e) => set("description", e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="n-starts">开赛时间</Label>
          <Input id="n-starts" type="datetime-local" value={form.startsAt} onChange={(e) => set("startsAt", e.target.value)} />
        </div>
        <div>
          <Label htmlFor="n-cap">队伍名额</Label>
          <Input id="n-cap" type="number" min={1} max={400} step={1} value={form.maxTeams} onChange={(e) => set("maxTeams", Number(e.target.value))} />
        </div>
        {form.format === "match_point" ? (
          <div>
            <Label htmlFor="n-mp">赛点分</Label>
            <Input id="n-mp" type="number" min={10} max={200} step={1} value={form.matchPointThreshold} onChange={(e) => set("matchPointThreshold", Number(e.target.value))} />
          </div>
        ) : (
          <div>
            <Label htmlFor="n-matches">总局数</Label>
            <Input id="n-matches" type="number" min={1} max={20} step={1} value={form.totalMatches} onChange={(e) => set("totalMatches", Number(e.target.value))} />
          </div>
        )}
        <div>
          <Label htmlFor="n-mode">报名关闭</Label>
          <Select id="n-mode" value={form.registrationMode} onChange={(e) => set("registrationMode", e.target.value as "fill" | "deadline")}>
            <option value="deadline">截止时间</option>
            <option value="fill">报满即停</option>
          </Select>
        </div>
        {form.registrationMode === "deadline" && (
          <div>
            <Label htmlFor="n-deadline">报名截止</Label>
            <Input id="n-deadline" type="datetime-local" value={form.registrationDeadline} onChange={(e) => set("registrationDeadline", e.target.value)} />
          </div>
        )}
        <div className="flex items-end gap-2 md:col-span-2">
          <Button type="submit" disabled={pending}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarPlus className="h-4 w-4" />}
            {pending ? "创建中" : "创建杯赛"}
          </Button>
          <span className="pb-2 font-mono text-[12px] text-muted">
            状态初始为筹备中，建完在列表里改成「报名中」
          </span>
        </div>
      </form>
    </Panel>
  );
}
