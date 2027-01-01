/**
 * 杯页 · 登录玩家板块（波 P119 起，P124 重构）——世界尽头杯的「一页办完」。
 *
 * 三块（波 P143.3：「我的账号」搬走了）：
 *   我的战队  队徽/队名/角色 + 队员名单 + 队长就地编辑（队名/缩写/队徽）；
 *             没队的站内玩家从「参赛报名」把自己已有的队报进来（波 P124）。
 *   反馈面板  报名列表 + reviewStatus 审核线 + 备注。
 *   队长报名  系列赛事列表，队长从这里进赛事页报名。
 *
 * 账号资料（昵称/QQ/简介/头像/两张段位图/改密码）不再在杯页里填——
 * 玩家直接走站点的注册与个人信息页，杯页只管报名这一件事。
 *
 * 赛程安排（页尾）：CupScheduleCard 按 stage 分组渲染系列赛事——
 * 有赛事的阶段才画，不再一次性铺满空轮次。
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
};

/** /me/teams 的行（站内报名下拉用）。 */
type MyTeamRow = { id: string; name: string; tag: string; logoUrl: string; memberCount: number };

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
        <li className="done"><i />已报进世界尽头杯</li>
        <li><i />等赛程开放后报名</li>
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
      toast.success("已报进世界尽头杯");
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const teams = teamsQ.data ?? [];
  return (
    <div className="paper cup-card">
      <h3>参赛报名</h3>
      <p className="cup-sub">
        你的队已经在站内？直接报进世界尽头杯；没有队的话先去战队页建队拉人。
      </p>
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
            报进世界尽头杯
          </button>
        </div>
      )}
    </div>
  );
}

/** 有队无单用户的「报进杯赛」按钮——复用 register 端点。 */
function SelfRegisterButton({ teamId }: { teamId: string }) {
  const qc = useQueryClient();
  const mut = useMutation({
    mutationFn: () => api.post("/cup/entries/register", { teamId }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["cup-me"] });
      toast.success("已报进世界尽头杯");
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <button className="btn gold" type="button" disabled={mut.isPending} onClick={() => mut.mutate()}>
      报进世界尽头杯
    </button>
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
              <p className="cup-note">名单里还没有这支队——直接在杯页报进来,赛事组会在名单台账看到。</p>
              <SelfRegisterButton teamId={me.team.id} />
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
                  {r.reviewStatus && <Chip value={r.reviewStatus} text={r.reviewStatus === "approved" ? "审核通过" : r.reviewStatus === "pending" ? "审核中" : "被退回"} />}
                  {!r.reviewStatus && <Chip value={r.status} text={r.status === "approved" ? "已录取" : r.status === "pending" ? "待审核" : r.status} />}
                </span>
                {r.reviewNote && <small className="cup-note">{r.reviewNote}</small>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {me.isCaptain && (me.seriesTournaments ?? []).length > 0 && (
        <div className="paper cup-card">
          <h3>系列赛事 · 队长报名</h3>
          <p className="cup-sub">队长从这里进赛事报名;队员看进度就好。</p>
          <ul className="cup-series">
            {(me.seriesTournaments ?? []).map((t) => (
              <li key={t.id}>
                <div>
                  <strong>{t.title}</strong>
                  {t.stage && <small className="cup-stage">{t.stage}</small>}
                </div>
                <span className="cup-chips">
                  <Chip value={t.status} text={t.status === "registration_open" ? "报名中" : t.status === "live" ? "进行中" : t.status === "finished" ? "已结束" : t.status} />
                  <Link className="cup-link" to={`/tournaments/${t.slug || t.id}`}>
                    去报名
                  </Link>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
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
 * 赛程安排（波 P124）：按 stage 分组渲染系列赛事。
 * 有赛事的阶段才画组——25 场没建完之前不会铺一屏空轮次。
 * 未登录看静态阶段规划；登录叠加各场状态与报名链接。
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

export function CupScheduleCard() {
  const user = useAuthStore((s) => s.user);
  const meQ = useQuery({
    queryKey: ["cup-me"],
    queryFn: () => api.get<CupMe>("/cup/me"),
    enabled: !!user,
  });
  const tournaments = meQ.data?.seriesTournaments ?? [];

  // 分组：plan 顺序在前，一场只归第一个命中的组（stage「海选轮2·A组」
  // 同时含「海选」和「轮2」，不 dedupe 就会在两张卡里各出现一次）。
  const groups: { label: string; note: string; rows: CupTournament[] }[] = [];
  const assigned = new Set<string>();
  for (const plan of SCHEDULE_PLAN) {
    const rows = tournaments
      .filter((t) => !assigned.has(t.id) && t.stage.includes(plan.key))
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    rows.forEach((t) => assigned.add(t.id));
    if (rows.length > 0) groups.push({ label: plan.label, note: plan.note, rows });
  }
  const rest = tournaments
    .filter((t) => !assigned.has(t.id))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  if (rest.length > 0) {
    groups.push({
      label: "未分阶段",
      note: "",
      rows: rest,
    });
  }

  return (
    <Chapter id="schedule" no="08" title="赛程安排" sub="系列赛按阶段分组">
      {groups.length === 0 ? (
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
          {groups.map((g) => (
            <div key={g.label} className="paper cup-card cup-schedule-group">
              <h3>
                {g.label}
                <small>{g.rows.length} 场</small>
              </h3>
              {g.note && <p className="cup-sub">{g.note}</p>}
              <ul className="cup-schedule-rows">
                {g.rows.map((t) => (
                  <li key={t.id}>
                    <div>
                      <strong>{t.title}</strong>
                      <small className="cup-note">{formatDateTime(t.startsAt)}</small>
                    </div>
                    <span className="cup-chips">
                      <Chip value={t.status} text={t.status === "registration_open" ? "报名中" : t.status === "live" ? "进行中" : t.status === "finished" ? "已结束" : t.status === "draft" ? "筹备中" : t.status} />
                      <Link className="cup-link" to={`/tournaments/${t.slug || t.id}`}>
                        查看
                      </Link>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </Chapter>
  );
}