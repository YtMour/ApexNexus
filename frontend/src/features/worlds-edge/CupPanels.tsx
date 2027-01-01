/**
 * 杯页 · 登录玩家板块（波 P119 起，P124 重构）——世界尽头杯的「一页办完」。
 *
 * 三块（波 P143.3：「我的账号」搬走了）：
 *   我的战队  队徽/队名/角色 + 队员名单 + 队长就地编辑（队名/缩写/队徽）；
 *             没队的站内玩家从「参赛报名」把自己已有的队报进来（波 P124）。
 *   反馈面板  报名列表 + reviewStatus 审核线 + 备注。
 *   报名      波 P146 起只有一个按钮：打母赛事（报名池）的 register，
 *             走 Registration 那套审核；房号与后续场次全由后台按报名顺序安排。
 *
 * 账号资料（昵称/QQ/简介/头像/两张段位图/改密码）不再在杯页里填——
 * 玩家直接走站点的注册与个人信息页，杯页只管报名这一件事。
 *
 * 赛程安排（页尾）：吃后端 seriesStages（归轨 + open/locked/done）——
 * 只展开开放与已结束的轨道，下一轨收成「即将开始」的收起卡。
 *
 * 数据一口：GET /api/cup/me。没队的玩家只看到「我的账号」+ 报名卡。
 */
import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { toast } from "sonner";

import { useAuthStore } from "@/store/auth";
import { api } from "@/lib/api";
import { ImageUpload } from "@/components/ui/image-upload";
import { formatDateTime } from "@/lib/format";
import { Chapter } from "./Chapter";

import supplyPhoenix from "./assets/supply/phoenix.webp";

type CupPlayer = { nick: string; contact?: string };

type CupEntry = {
  id: string;
  eventKey: string;
  teamName: string;
  teamTag: string;
  captainNick: string;
  captainContact: string;
  players: CupPlayer[];
  status: "collected" | "provisioned" | "rejected";
  /** 波 P124：roster=甲方名单，self=站内报名。 */
  source?: string;
  builtTeamId: string;
  adminNote: string;
  /** 波 P121：晋级阶段（后台总积分榜页设置），空 = 未晋级。 */
  advanceStage?: string;
  advancedAt?: string | null;
  createdAt: string;
};

type CupTeam = {
  id: string;
  name: string;
  tag: string;
  logoUrl: string;
  verifyStatus: string;
  status: string;
};

type CupMember = {
  userId: string;
  nickname: string;
  username: string;
  avatarUrl: string;
  role: string;
  rankTier: string;
};

type CupRegistration = {
  id: string;
  status: string;
  reviewStatus: string;
  reviewNote: string;
  slot: string;
  createdAt: string;
  tournament?: { id: string; slug: string; title: string; status: string; startsAt: string };
};

type CupTournament = {
  id: string;
  slug: string;
  title: string;
  status: string;
  startsAt: string;
  stage: string;
  maxTeams?: number;
};

/**
 * 波 P145.7：阶段轨道。后端把 stage 文案归一成 key 并算好解锁态，
 * 杯页只展开 open 与 done——不再一次铺满 27 条子赛事。
 */
type CupSeriesStage = {
  key: string;
  label: string;
  note: string;
  order: number;
  state: "open" | "locked" | "done";
  teams: number;
  firstAt: string;
  lastAt: string;
  rows: CupTournament[];
};

type CupMe = {
  eventKey: string;
  entry: CupEntry | null;
  team: CupTeam | null;
  memberRole: string;
  isCaptain: boolean;
  registrations: CupRegistration[];
  seriesTournaments: CupTournament[];
  /** 波 P124：我这支队的成员。 */
  members?: CupMember[];
  /** 波 P145.7：渐进式赛程。 */
  seriesStages?: CupSeriesStage[];
  stageUnlock?: string;
  entryTournament?: CupTournament | null;
  poolRegistered?: boolean;
  /** 波 P146：我在报名池的报名行——唯一那个报名按钮按它决定显示什么。 */
  poolRegistration?: {
    id: string;
    status: string;
    reviewStatus: string;
    reviewNote: string;
    createdAt: string;
  } | null;
  myDrawRoom?: string;
  myDrawnAt?: string | null;
};

/** /me/teams 的行（站内报名下拉用）。 */
type MyTeamRow = { id: string; name: string; tag: string; logoUrl: string; memberCount: number };

/** 报名的审核口径中文（reviewStatus）。 */
const REG_REVIEW_TEXT: Record<string, string> = {
  approved: "审核通过",
  pending: "审核中",
  rejected: "被退回",
  info_requested: "要补材料",
};

/** 报名的名额口径中文（status）——跟 statusText 那套赛事状态是两回事。 */
const REG_STATUS_TEXT: Record<string, string> = {
  pending: "待审核",
  confirmed: "已确认",
  waitlist: "候补",
  bench: "替补",
  withdrawn: "已退出",
  disqualified: "已取消资格",
  restored: "已恢复",
};

const ENTRY_STEPS = [
  { key: "collected", label: "名单已收录" },
  { key: "provisioned", label: "账号战队已开通" },
] as const;

/** 晋级阶段中文（与后台 CupStandings / 后端 CupAdvanceStages 一致）。 */
const STAGE_LABELS: Record<string, string> = {
  top4: "海选前4保送",
  wildcard16: "总榜前16补位",
  round2: "海选轮2",
  final40: "40强",
  groupAB: "A/B 分组",
  final20: "决赛20强",
};

const CHIP: Record<string, string> = {
  // 报名行的两套词表都在这：Status（名额口径）与 ReviewStatus（审核口径）。
  // confirmed / waitlist / withdrawn / disqualified 原来没有，「报名与反馈」
  // 卡里因此印着英文原词。
  confirmed: "cup-chip-ok",
  waitlist: "cup-chip-wait",
  withdrawn: "cup-chip-off",
  disqualified: "cup-chip-off",
  collected: "cup-chip-wait",
  provisioned: "cup-chip-ok",
  rejected: "cup-chip-off",
  pending: "cup-chip-wait",
  approved: "cup-chip-ok",
  waitlisted: "cup-chip-wait",
  none: "cup-chip-mute",
  rejected_reg: "cup-chip-off",
  open: "cup-chip-ok",
  live: "cup-chip-ok",
  finished: "cup-chip-mute",
  roster: "cup-chip-mute",
  self: "cup-chip-wait",
};

function Chip({ value, text }: { value: string; text: string }) {
  return <span className={`cup-chip ${CHIP[value] ?? "cup-chip-mute"}`}>{text}</span>;
}

function EntryStepper({ entry }: { entry: CupEntry }) {
  if (entry.source === "self") {
    return (
      <ol className="cup-steps">
        <li className="done"><i />站内战队已选定</li>
        <li className="done"><i />已报名</li>
        <li><i />等抽签分房</li>
      </ol>
    );
  }
  const reached = entry.status === "provisioned" ? 2 : entry.status === "collected" ? 1 : 0;
  return (
    <ol className="cup-steps">
      {ENTRY_STEPS.map((step, i) => (
        <li key={step.key} className={i < reached ? "done" : ""}>
          <i />
          {step.label}
        </li>
      ))}
      <li className={reached >= 2 ? "done" : ""}>
        <i />
        完善资料并报名
      </li>
    </ol>
  );
}

/** 队徽：有图用图，没图落字母盾。 */
function TeamShield({ team }: { team: { tag: string; logoUrl?: string } }) {
  if (team.logoUrl) {
    return <img className="team-shield-img" src={team.logoUrl} alt={team.tag} />;
  }
  return (
    <span className="team-shield" style={{ backgroundColor: "#1c61d7" }}>
      {team.tag}
    </span>
  );
}

/** 队长就地编辑战队：队名/缩写/队徽。 */
function TeamEditForm({ team, onDone }: { team: CupTeam; onDone: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(team.name);
  const [tag, setTag] = useState(team.tag);
  const [logoUrl, setLogoUrl] = useState(team.logoUrl ?? "");

  const mut = useMutation({
    mutationFn: () =>
      api.patch(`/teams/${team.id}`, {
        name: name.trim(),
        tag: tag.trim().toUpperCase(),
        logoUrl,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["cup-me"] });
      toast.success("战队资料已更新");
      onDone();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="cup-form cup-team-edit">
      <label className="cup-field">
        <span>队名</span>
        <input className="cup-input" value={name} maxLength={48} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="cup-field">
        <span>队标缩写</span>
        <input className="cup-input" value={tag} maxLength={8} onChange={(e) => setTag(e.target.value)} />
      </label>
      <ImageUpload value={logoUrl} onChange={setLogoUrl} kind="team-logo" label="队徽" hint="方形图，没传就显示缩写盾" />
      <div className="cup-form-actions">
        <button className="btn gold" type="button" disabled={name.trim().length === 0 || mut.isPending} onClick={() => mut.mutate()}>
          保存
        </button>
        <button className="btn light" type="button" onClick={onDone}>
          取消
        </button>
      </div>
    </div>
  );
}

/** 没队的站内玩家：挑一支已有的队报进杯赛（波 P124）。 */
function TeamRegisterCard() {
  const qc = useQueryClient();
  const teamsQ = useQuery({
    queryKey: ["cup-my-teams"],
    queryFn: async () => {
      const r = await api.get<{ items: MyTeamRow[] }>("/me/teams");
      return r.items ?? [];
    },
  });
  const [picked, setPicked] = useState("");
  const regMut = useMutation({
    mutationFn: () => api.post("/cup/entries/register", { teamId: picked }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["cup-me"] });
      toast.success("已报名");
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const teams = teamsQ.data ?? [];
  return (
    <div className="paper cup-card">
      <h3>参赛报名</h3>
      <p className="cup-sub">你的队已经在站内？挑一支报进来；没有队的话先去战队页建队拉人。</p>
      {teams.length === 0 ? (
        <p className="cup-note">
          你还没进队——去<Link to="/teams">战队大厅</Link>创建或加入一支队，再回来报名。
        </p>
      ) : (
        <div className="cup-form">
          <label className="cup-field">
            <span>选择战队</span>
            <select className="cup-input" value={picked} onChange={(e) => setPicked(e.target.value)}>
              <option value="">—— 选一支队 ——</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}（{t.tag} · {t.memberCount} 人）
                </option>
              ))}
            </select>
          </label>
          <button
            className="btn gold"
            type="button"
            disabled={!picked || regMut.isPending}
            onClick={() => regMut.mutate()}
          >
            报名
          </button>
        </div>
      )}
    </div>
  );
}

/** 我的战队 + 反馈面板 + 队长报名区。 */
function TeamPanels({ me }: { me: CupMe }) {
  const entry = me.entry;
  const [editing, setEditing] = useState(false);
  const members = me.members ?? [];
  return (
    <div className="cup-side">
      {me.team ? (
        <div className="paper cup-card">
          <div className="cup-team-head">
            <h3 style={{ margin: 0 }}>我的战队</h3>
            {me.isCaptain && !editing && (
              <button className="btn light cup-team-edit-btn" type="button" onClick={() => setEditing(true)}>
                编辑战队
              </button>
            )}
          </div>
          <div className="cup-team-head">
            <TeamShield team={me.team} />
            <div>
              <strong>{me.team.name}</strong>
              <div className="cup-chips">
                <Chip value={me.isCaptain ? "approved" : me.memberRole === "member" ? "none" : me.memberRole} text={me.isCaptain ? "队长" : me.memberRole === "member" ? "队员" : me.memberRole} />
                <Chip value={me.team.verifyStatus} text={me.team.verifyStatus === "approved" ? "战队已过审" : me.team.verifyStatus === "pending" ? "战队审核中" : me.team.verifyStatus === "rejected" ? "战队被退回" : "战队待审核"} />
                {entry?.source === "self" && <Chip value="self" text="站内报名" />}
              </div>
            </div>
          </div>

          {editing && me.team && <TeamEditForm team={me.team} onDone={() => setEditing(false)} />}

          <h4 className="cup-members-title">队员（{members.length}）</h4>
          <ul className="cup-members">
            {members.map((m) => (
              <li key={m.userId}>
                {m.avatarUrl ? (
                  <img className="cup-member-avatar" src={m.avatarUrl} alt="" />
                ) : (
                  <span className="cup-member-avatar cup-member-avatar-letter">{(m.nickname || m.username || "?").slice(0, 1)}</span>
                )}
                <div className="cup-member-lines">
                  <strong>{m.nickname || m.username}</strong>
                  <small>
                    {m.role === "captain" ? "队长" : "队员"}
                    {m.rankTier ? ` · ${m.rankTier}` : ""}
                  </small>
                </div>
              </li>
            ))}
          </ul>

          {entry && (
            <>
              <EntryStepper entry={entry} />
              {entry.advanceStage && (
                <p className="cup-note">
                  晋级阶段:<strong>{STAGE_LABELS[entry.advanceStage] ?? entry.advanceStage}</strong>
                </p>
              )}
              {entry.adminNote && <p className="cup-note">赛事组备注:{entry.adminNote}</p>}
              {entry.status === "rejected" && <p className="cup-note cup-note-off">名单资料被退回,等赛事组联系修改。</p>}
            </>
          )}
          {!entry && (
            <div className="cup-form">
              <p className="cup-note">
                名单里还没有这支队——到下面那张「报名」卡报一次名就行，
                赛事组的名单台账跟抽签池都从那条报名来。
              </p>
            </div>
          )}
        </div>
      ) : (
        <TeamRegisterCard />
      )}

      {(me.registrations ?? []).length > 0 && (
        <div className="paper cup-card">
          <h3>报名与反馈</h3>
          <ul className="cup-regs">
            {(me.registrations ?? []).map((r) => (
              <li key={r.id}>
                <Link to={`/tournaments/${r.tournament?.slug ?? r.tournament?.id ?? ""}`}>{r.tournament?.title ?? "赛事"}</Link>
                <span className="cup-chips">
                  {r.reviewStatus && <Chip value={r.reviewStatus} text={REG_REVIEW_TEXT[r.reviewStatus] ?? r.reviewStatus} />}
                  {!r.reviewStatus && <Chip value={r.status} text={REG_STATUS_TEXT[r.status] ?? r.status} />}
                </span>
                {r.reviewNote && <small className="cup-note">{r.reviewNote}</small>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {me.isCaptain && <CupPoolCard me={me} />}
    </div>
  );
}

/**
 * 报名卡（波 P145.7 建，P146 收成**一个按钮**）。
 *
 * 一路上长出来三个说法：「参赛报名」挑队、「报进世界尽头杯」、「报进海选池」——
 * 同一件事三种叫法，队长搞不清该点哪个。现在只有一个「报名」：
 * 打母赛事（报名池）的 register，走 Registration 那套，
 * 于是母赛事开了审核闸就自动进审核流（复用赛事战队管理那一套战队与队员审核）。
 * 之后的房号、场次、进度全由后台管，队长这一屏只显示状态。
 *
 * 状态四档：未报名 → 报名 / 审核中（reviewStatus=pending）/ 已入池等抽签 / 抽到房。
 *
 * 老后端没回 entryTournament 时退回旧的平铺列表——部署期两边版本不同步也不白屏。
 */
function CupPoolCard({ me }: { me: CupMe }) {
  const qc = useQueryClient();
  const pool = me.entryTournament;
  const flat = me.seriesTournaments ?? [];

  /**
   * 就地报名，不跳母赛事页。
   *
   * 以前是个 Link 到 `/tournaments/{池}`——队长点完被扔进赛事详情页，
   * 在那儿再勾一遍阵容才提交，两步还容易走丢。`RegistrationInput` 只要
   * teamId，阵容服务端自己从队里拉，所以杯页一个按钮就够。
   *
   * 走的是 `POST /tournaments/:id/register`（Registration 那条路），
   * 不是 `/cup/entries/register`（只建名单单）——前者才进审核流、
   * 才进抽签队列。这一屏因此是全页唯一的报名入口。
   */
  /**
   * 战队审核闸：`verifyStatus` 没过的队，register 直接 409
   * 「战队还没通过赛事组审核」。闸在服务层，杯页这道只是**别让人点了才挨一巴掌**——
   * 没过的队按钮直接灭掉，下面写清在等什么。
   */
  const teamApproved = (me.team?.verifyStatus ?? "") === "approved";
  const canRegister = Boolean(me.team?.id) && teamApproved;

  const regMut = useMutation({
    mutationFn: () => api.post(`/tournaments/${pool?.id}/register`, { teamId: me.team?.id }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["cup-me"] });
      toast.success("已报名，等赛事组审核");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (!pool && flat.length === 0) return null;

  if (!pool) {
    return (
      <div className="paper cup-card">
        <h3>系列赛事</h3>
        <p className="cup-sub">这一届的赛程与场次。</p>
        <ul className="cup-series">
          {flat.map((t) => (
            <li key={t.id}>
              <div>
                <strong>{t.title}</strong>
                {t.stage && <small className="cup-stage">{t.stage}</small>}
              </div>
              <span className="cup-chips">
                <Chip value={statusChip(t.status)} text={statusText(t.status)} />
                <Link className="cup-link" to={`/tournaments/${t.slug || t.id}`}>
                  查看
                </Link>
              </span>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  const drawn = me.myDrawRoom
    ? (me.seriesStages ?? [])
        .flatMap((s) => s.rows)
        .find((t) => t.stage === me.myDrawRoom)
    : undefined;
  const reg = me.poolRegistration;
  const reviewing = Boolean(reg && !me.myDrawRoom && reg.reviewStatus === "pending");

  return (
    <div className="paper cup-card">
      <h3>报名</h3>
      <p className="cup-sub">报一次就行——落在哪个海选房、后面打哪几场，都由赛事组按报名顺序安排。</p>
      {!me.poolRegistered ? (
        <div className="cup-form">
          <button
            className="btn gold"
            type="button"
            disabled={!canRegister || regMut.isPending}
            onClick={() => regMut.mutate()}
          >
            {regMut.isPending ? "提交中…" : teamApproved ? "报名" : "战队待审核"}
          </button>
          <span className="cup-note">
            {pool.title}
            {!me.isCaptain ? " · 只有队长能报" : ""}
            {teamApproved ? "" : " · 战队审核过了这里才会亮"}
          </span>
        </div>
      ) : reviewing ? (
        <p className="cup-note">
          已报名，<strong>审核中</strong>——赛事组核对战队与队员资料，过了就进抽签池。
          {reg?.reviewNote ? <span className="cup-note">备注：{reg.reviewNote}</span> : null}
        </p>
      ) : drawn ? (
        <>
          <p className="cup-note">
            分房结果：<strong>{me.myDrawRoom}</strong>
          </p>
          <ul className="cup-series">
            <li>
              <div>
                <strong>{drawn.title}</strong>
                <small className="cup-note">{formatDateTime(drawn.startsAt)}</small>
              </div>
              <span className="cup-chips">
                <Chip value={statusChip(drawn.status)} text={statusText(drawn.status)} />
                <Link className="cup-link" to={`/tournaments/${drawn.slug || drawn.id}`}>
                  看这场
                </Link>
              </span>
            </li>
          </ul>
        </>
      ) : (
        <p className="cup-note">已入池，等赛事组抽签分房——抽到会在这里显示房号。</p>
      )}
    </div>
  );
}

/**
 * 赛事状态中文（三处复用）。
 *
 * 取值是后端的 TournamentStatus：draft / registering / checkin / ongoing /
 * finished / cancelled。`checkin` 沿用签到时代的旧名，现在的意思是
 * 「报名已截止、等开赛」。旧代码判的是 `registration_open`——那个值后端
 * 从来不返回，所以杯页每一场都印着英文原词。`registration_open` 与 `live`
 * 留着兼容，哪天视图层真加了也不炸。
 */
function statusText(status: string) {
  switch (status) {
    case "registration_open":
    case "registering":
      return "报名中";
    case "checkin":
      return "等开赛";
    case "live":
    case "ongoing":
      return "进行中";
    case "finished":
      return "已结束";
    case "cancelled":
      return "已取消";
    case "draft":
      return "筹备中";
    default:
      return status;
  }
}

/** 状态章配色：跟 statusText 同一套取值。 */
const STATUS_CHIP: Record<string, string> = {
  registration_open: "open",
  registering: "open",
  checkin: "pending",
  live: "live",
  ongoing: "live",
  finished: "finished",
  cancelled: "none",
  draft: "none",
};

/** 状态章：<Chip> 的 value + 文案一起给。 */
function statusChip(status: string) {
  return STATUS_CHIP[status] ?? "none";
}

export function CupPlayerPanels() {
  const user = useAuthStore((s) => s.user);
  const meQ = useQuery({
    queryKey: ["cup-me"],
    queryFn: () => api.get<CupMe>("/cup/me"),
    enabled: !!user,
  });
  if (!user) return null;
  const me = meQ.data;
  if (meQ.isPending || !me) {
    return (
      <div className="cup-panels">
        <div className="paper cup-card">
          <h3>我的比赛</h3>
          <p className="cup-note">读取杯赛数据…</p>
        </div>
      </div>
    );
  }
  return (
    <div className="cup-panels">
      <div className="cup-grid">
        <TeamPanels me={me} />
      </div>
    </div>
  );
}

/**
 * 赛程安排（波 P124 建，P145.7 改成渐进式）。
 *
 * 旧版：把 seriesTournaments 按 stage 关键词 includes 分组，一次画满。
 * 两个病——① 「海选复赛」同时含「海选」，靠 assigned 集合去重补洞；
 * ② 1 月 8 日开打前，1 月 17 日的总决赛跟 16 个海选房一起摊在页面上。
 *
 * 新版：后端 /cup/me 直接回 seriesStages（归轨 + open/locked/done），
 * 这边只负责画——open 与 done 展开，locked 里紧跟 open 的那一轨收成一张
 * 「即将开始」的收起卡，再往后不画，末尾一行小字说明什么时候亮。
 * 老后端没回 seriesStages 时走 includes 老路，部署期不白屏。
 */
const SCHEDULE_PLAN: { key: string; label: string; note: string }[] = [
  { key: "海选", label: "海选赛", note: "320 队分 4 天 × 4 场，每场 20 队，前 4 保送" },
  { key: "补位", label: "总榜补位", note: "总积分榜前 16 补进 80 强名单" },
  { key: "轮2", label: "海选轮 2", note: "80 队再打海选，产生 40 强" },
  { key: "40强", label: "40 强", note: "A/B 两组各 20 队" },
  { key: "分组", label: "A/B 小组赛", note: "组内双循环，前二进淘汰" },
  { key: "败者", label: "败者组", note: "双败淘汰，败者组捞一局" },
  { key: "决赛", label: "总决赛", note: "20 强决出冠军" },
];

const STAGE_STATE_TEXT: Record<string, string> = {
  open: "进行中",
  locked: "未开始",
  done: "已结束",
};

export function CupScheduleCard() {
  const user = useAuthStore((s) => s.user);
  const meQ = useQuery({
    queryKey: ["cup-me"],
    queryFn: () => api.get<CupMe>("/cup/me"),
    enabled: !!user,
  });
  const me = meQ.data;
  const raw = me?.seriesStages;
  /**
   * 有没有 seriesStages 这个字段，才是「后端新不新」的判据。
   *
   * 原来判的是「有没有 open 轨」——1 月 8 日开赛、72 小时闸在 1 月 5 日，
   * 1 月 1–4 日整届七轨全 locked，那个条件就成立了，杯页于是退回落后的
   * includes 老路，把 27 条又一股脑铺开。改成看字段在不在。
   */
  const hasStages = Array.isArray(raw) && raw.length > 0;
  const stages = (raw ?? []).filter((s) => s.state !== "locked");
  const locked = (raw ?? []).filter((s) => s.state === "locked");
  // 第一张锁着的轨就是「下一轨」——画成收起卡，其余不露。
  const nextUp = locked[0];
  const hiddenCount = locked.reduce((n, s) => n + s.rows.length, 0) - (nextUp?.rows.length ?? 0);

  // 老路：后端没回 seriesStages（部署期版本不同步）。
  const legacy = !hasStages && (me?.seriesTournaments ?? []).length > 0;
  const legacyGroups: { label: string; note: string; rows: CupTournament[] }[] = [];
  if (legacy) {
    const tournaments = me!.seriesTournaments ?? [];
    const assigned = new Set<string>();
    for (const plan of SCHEDULE_PLAN) {
      const rows = tournaments.filter((t) => !assigned.has(t.id) && t.stage.includes(plan.key));
      rows.forEach((t) => assigned.add(t.id));
      if (rows.length > 0) legacyGroups.push({ label: plan.label, note: plan.note, rows });
    }
    const rest = tournaments.filter((t) => !assigned.has(t.id));
    if (rest.length > 0) legacyGroups.push({ label: "未分阶段", note: "", rows: rest });
  }

  const empty = !hasStages && !legacy && (me?.seriesTournaments ?? []).length === 0;

  return (
    <Chapter id="schedule" no="08" title="赛程安排" sub="系列赛按阶段分组，打完一轨亮下一轨">
      {empty ? (
        <div className="paper note">
          <img className="mine-mark" src={supplyPhoenix} alt="" width={167} height={210} loading="lazy" />
          <div>
            <h3>比赛时间待公布</h3>
            <p>
              {SCHEDULE_PLAN.map((p) => `${p.label}——${p.note}`).join("；")}。
            </p>
          </div>
        </div>
      ) : (
        <div className="cup-schedule">
          {legacyGroups.map((g) => (
            <div key={g.label} className="paper cup-card cup-schedule-group">
              <h3>
                {g.label}
                <small>{g.rows.length} 场</small>
              </h3>
              {g.note && <p className="cup-sub">{g.note}</p>}
              <ul className="cup-schedule-rows">
                {g.rows.map((t) => (
                  <ScheduleRow key={t.id} t={t} />
                ))}
              </ul>
            </div>
          ))}
          {stages.map((g) => (
            <div key={g.key} className="paper cup-card cup-schedule-group">
              <h3>
                {g.label}
                <small>{g.rows.length} 场</small>
                <Chip value={g.state === "done" ? "finished" : "open"} text={STAGE_STATE_TEXT[g.state] ?? g.state} />
              </h3>
              {g.note && <p className="cup-sub">{g.note}</p>}
              <ul className="cup-schedule-rows">
                {g.rows.map((t) => (
                  <ScheduleRow key={t.id} t={t} />
                ))}
              </ul>
            </div>
          ))}
          {nextUp && (
            <details className="paper cup-card cup-schedule-group cup-schedule-locked">
              <summary>
                <h3>
                  {nextUp.label}
                  <small>{nextUp.rows.length} 场</small>
                  <Chip value="none" text={STAGE_STATE_TEXT.locked} />
                </h3>
                <p className="cup-sub">
                  {nextUp.note}——{formatDateTime(nextUp.firstAt)} 开打，届时自动展开。
                </p>
              </summary>
              <ul className="cup-schedule-rows">
                {nextUp.rows.map((t) => (
                  <ScheduleRow key={t.id} t={t} />
                ))}
              </ul>
            </details>
          )}
          {hiddenCount > 0 && (
            <p className="cup-note cup-schedule-more">
              后面还有 {hiddenCount} 场未开放的赛程——开赛前 72 小时逐轨亮出来。
            </p>
          )}
        </div>
      )}
    </Chapter>
  );
}

/** 赛程行：标题 + 时间 + 状态章 + 查看。三处复用。 */
function ScheduleRow({ t }: { t: CupTournament }) {
  return (
    <li>
      <div>
        <strong>{t.title}</strong>
        <small className="cup-note">{formatDateTime(t.startsAt)}</small>
      </div>
      <span className="cup-chips">
        <Chip value={statusChip(t.status)} text={statusText(t.status)} />
        <Link className="cup-link" to={`/tournaments/${t.slug || t.id}`}>
          查看
        </Link>
      </span>
    </li>
  );
}