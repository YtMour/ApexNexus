import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { CalendarDays, ChevronsDown, Flag, Mic, Search, Trophy, Users, Video } from "lucide-react";

import { Seo } from "@/components/Seo";
import { EVO_LOGO } from "@/lib/skinIcon";
import { useAuthStore } from "@/store/auth";
import {
  cupCheckins,
  cupCrew,
  cupEdition,
  cupFacts,
  cupGifts,
  cupMaps,
  cupPoints,
  cupPrizeTail,
  cupPrizes,
  cupRules,
  cupSections,
  cupSignupChecklist,
  cupSignupRules,
  cupSlogan,
  cupStages,
  cupTitle,
  handbook,
  signupDeadline,
  starterLimit,
  teamLimit,
} from "./event";
import { Chapter } from "./Chapter";
import { CupPlayerPanels, CupScheduleCard } from "./CupPanels";

import brandCup from "./assets/brand-cup.webp";
import coverWide from "./assets/cover-1600.webp";
import coverMid from "./assets/cover-1100.webp";
import layerSky from "./assets/hero/sky.webp";
import layerRidge from "./assets/hero/ridge.webp";
import layerTower from "./assets/hero/tower.webp";
import layerIce from "./assets/hero/ice.webp";
import layerVillage from "./assets/hero/village.webp";
import layerRocks from "./assets/hero/rocks.webp";
import cupImg from "./assets/cup.webp";
import zdMark from "./assets/zd-mark.webp";
import sponsorEpz from "./assets/sponsor-epz.webp";
import sponsorPulsar from "./assets/sponsor-pulsar.webp";
import ammoLight from "./assets/ammo/light.webp";
import ammoHeavy from "./assets/ammo/heavy.webp";
import ammoEnergy from "./assets/ammo/energy.webp";
import ammoShotgun from "./assets/ammo/shotgun.webp";
import ammoSniper from "./assets/ammo/sniper.webp";
import ammoRounds from "./assets/ammo/rounds.webp";
import ammoInfinity from "./assets/ammo/infinity.webp";
import ammoBadge from "./assets/ammo/badge.webp";
import "./page.css";

/** 波 P118.3 起住进 AppShell 站内壳。演示开关：dev server 恒开，
 *  本机构建走 compose dev overlay 传 VITE_CUP_DEMO=1。 */
const CUP_DEMO = import.meta.env.DEV || import.meta.env.VITE_CUP_DEMO === "1";

const AMMO = {
  light: ammoLight,
  heavy: ammoHeavy,
  energy: ammoEnergy,
  shotgun: ammoShotgun,
  sniper: ammoSniper,
  rounds: ammoRounds,
  infinity: ammoInfinity,
  badge: ammoBadge,
} as const;
const CREW_ICON = { flag: Flag, mic: Mic, video: Video } as const;

/**
 * hero 的六层——layers/ 沿原图位置叠起来就是那张完整主图，所以这里
 * 不裁不缩，六张都是 3:2 全画布，容器同为 3:2，`object-fit: fill` 精确对齐。
 *
 * amp 是滚动视差幅度（占 hero 高度的百分比），越大越近、动得越多；
 * blur 是大气透视——远处的山与冰塔糊一点，前景村落与岩石保持锐利。
 * 层与层的相对位移就是景深，不是单张图的假 3D。
 */
const HERO_LAYERS = [
  { src: layerSky, cls: "sky", amp: 0, blur: 0 },
  { src: layerRidge, cls: "ridge", amp: 2.4, blur: 1.3 },
  { src: layerTower, cls: "tower", amp: 3.8, blur: 0.5 },
  { src: layerIce, cls: "ice", amp: 4.8, blur: 0 },
  { src: layerVillage, cls: "village", amp: 6.4, blur: 0 },
  { src: layerRocks, cls: "rocks", amp: 8.6, blur: 0.3 },
] as const;
const SECTION_IDS: string[] = cupSections.map((s) => s.id);

// 示例名单：报名状态只存在当前页面，不写账号也不写赛事接口。
const demoTeams = [
  { tag: "FF", name: "霜火小队", captain: "小雪", players: ["青柠", "阿洛"], color: "#1c61d7" },
  { tag: "MO", name: "橘子汽水", captain: "橙子", players: ["柚子", "乌龙"], color: "#c45313" },
  { tag: "PG", name: "企鹅冲锋队", captain: "冰块", players: ["团子", "阿白"], color: "#097866" },
  { tag: "SN", name: "雪线之上", captain: "松露", players: ["谷雨", "三七"], color: "#6652c7" },
  { tag: "SK", name: "晴空万里", captain: "风铃", players: ["阿飞", "北岛"], color: "#0d79b5" },
  { tag: "ST", name: "星轨列车", captain: "布丁", players: ["洛洛", "蓝莓"], color: "#b2376d" },
];
type Team = (typeof demoTeams)[number];
const teams: Team[] = CUP_DEMO ? demoTeams : [];

/** 锚点导航高亮：谁的标题先进入视口上三分之一就点亮谁。 */
function useActiveSection() {
  const [active, setActive] = useState<string>(SECTION_IDS[0]);
  useEffect(() => {
    const els = SECTION_IDS.map((id) => document.getElementById(id)).filter((el): el is HTMLElement => !!el);
    if (!els.length) return;
    const io = new IntersectionObserver(
      (entries) => {
        const seen = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (seen[0]) setActive(seen[0].target.id);
      },
      { rootMargin: "-24% 0px -62% 0px" },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);
  return active;
}

function Roster({ team }: { team: Team }) {
  return (
    <>
      <span className="team-shield" style={{ backgroundColor: team.color }}>
        {team.tag}
      </span>
      <strong>{team.name}</strong>
      <span className="players">
        <span>队长　{team.captain}</span>
        <span>队员　{team.players.join("、")}</span>
      </span>
    </>
  );
}

/* ---------------------------------- hero --------------------------------- */

function Hero({ onCta, ctaLabel }: { onCta: () => void; ctaLabel: string }) {
  return (
    <section id="home" className="hero">
      {/* 侧翼：宽屏时主图两侧的空当。主图固定 1340 宽不裁，多出来的宽度
          交给冰塔、山岩、火山这些独立抠件撑住，不再是纯色留白。 */}
      <span className="hero-wing hero-wing--l" aria-hidden />
      <span className="hero-wing hero-wing--r" aria-hidden />

      <div className="hero-stage">
        {/* 甲方要的是整幅主图，不裁不缩——所以六层全上，滚动时按深度差位移 */}
        {HERO_LAYERS.map((layer, i) => (
          <img
            key={layer.cls}
            className={`hero-layer hero-layer--${layer.cls}`}
            src={layer.src}
            alt=""
            width={1536}
            height={1024}
            decoding={i === 0 ? "sync" : "async"}
            /* 只有最底那层天空是 LCP 候选：不透明、面积最大、最先画 */
            {...(i === 0 ? { fetchPriority: "high" as const } : {})}
            style={{ "--amp": layer.amp, "--blur": layer.blur } as React.CSSProperties}
          />
        ))}

        <div className="hero-in">
          <div className="hero-copy">
            <p className="eyebrow">
              世界尽头电竞俱乐部 <b>×</b> Evo 玩家社区
            </p>
            <div className="titlemark">
              <span className="edition">{cupEdition}</span>
              <img src={brandCup} alt={`${cupEdition}${cupTitle}`} width={1600} height={495} />
            </div>
            <p className="slogan">{cupSlogan}</p>
            <div className="hero-actions">
              <button type="button" className="btn gold" id="participate" onClick={onCta}>
                <Flag aria-hidden />
                <span>{ctaLabel}</span>
                <ChevronsDown aria-hidden />
              </button>
              <a className="btn ghost" href="#stages">
                <CalendarDays aria-hidden />
                <span>看赛程</span>
              </a>
            </div>
          </div>
        </div>
      </div>

      <dl className="hero-strip">
        <div>
          <dt>比赛日程</dt>
          <dd>
            01.08 – 01.17
            <small>2027 年 1 月 · 北京时间</small>
          </dd>
        </div>
        <div>
          <dt>参赛规模</dt>
          <dd>
            {teamLimit} 队
            <small>{starterLimit} 名首发</small>
          </dd>
        </div>
        <div>
          <dt>现金奖池</dt>
          <dd>
            3,150 元
            <small>前十均有奖金</small>
          </dd>
        </div>
        <div>
          <dt>报名截止</dt>
          <dd>
            01.07
            <small>{signupDeadline}</small>
          </dd>
        </div>
      </dl>
    </section>
  );
}

/* --------------------------------- 速览 --------------------------------- */

const FACT_ICON = [CalendarDays, Users, Trophy, Flag];

function Facts() {
  return (
    <Chapter id="facts" no="01" title="赛事速览" sub="2027 年 1 月 · 北京时间">
      <dl className="facts">
        {cupFacts.map((f, i) => {
          const Icon = FACT_ICON[i] ?? CalendarDays;
          return (
            <div className="fact" key={f.key}>
              <dt>
                <Icon aria-hidden />
                {f.label}
              </dt>
              <dd>
                <strong>{f.value}</strong>
                <span>{f.unit}</span>
                <em>{f.note}</em>
              </dd>
            </div>
          );
        })}
      </dl>
    </Chapter>
  );
}

/* -------------------------------- 赛制日程 -------------------------------- */

function Stages() {
  return (
    <Chapter
      id="stages"
      no="02"
      title="赛制与日程"
      sub="决赛前共 25 场次、150 局"
      aside={
        <>
          <h3>地图轮换</h3>
          <ul className="maproll">
            {cupMaps.map((m) => (
              <li key={m.map}>
                <img src={AMMO[m.ammo]} alt="" width={320} height={310} loading="lazy" />
                <b>{m.map}</b>
                <span>{m.rounds}</span>
              </li>
            ))}
          </ul>
          <p className="cup-note">
            每轮从零起分，按净分排名。每次有效击杀得 1 分。轮次净分＝各局名次分与有效击杀分之和－本轮扣分。
          </p>
          <h3>名次分</h3>
          <ol className="points">
            {cupPoints.map((p) => (
              <li key={p.rank}>
                <span>{p.rank}</span>
                <b>{p.points}</b>
              </li>
            ))}
          </ol>
        </>
      }
    >
      <div className="paper">
        <div className="tablewrap" tabIndex={0} role="region" aria-labelledby="stages-caption">
          <table className="stages">
            <caption id="stages-caption">各阶段日期、开赛时间、每房赛制与分组晋级方式</caption>
            <thead>
              <tr>
                <th scope="col">日期 / 开赛</th>
                <th scope="col">比赛阶段</th>
                <th scope="col">每房赛制</th>
                <th scope="col">分组与晋级</th>
              </tr>
            </thead>
            <tbody>
              {cupStages.map((s) => (
                <tr key={s.phase + s.date} data-off={s.off ? "" : undefined} data-final={s.final ? "" : undefined}>
                  <th scope="row">
                    {s.date}
                    {s.time !== "—" && <time>{s.time}</time>}
                  </th>
                  <td>
                    <span className="phase">{s.phase}</span>
                  </td>
                  <td>
                    <span className="rules">{s.rules}</span>
                  </td>
                  <td>{s.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="paper">
        <table className="checkins">
          <caption>签到与入房</caption>
          <thead>
            <tr>
              <th scope="col">阶段</th>
              <th scope="col">签到</th>
              <th scope="col">发放房间信息</th>
              <th scope="col">首局开赛</th>
            </tr>
          </thead>
          <tbody>
            {cupCheckins.map((c) => (
              <tr key={c.phase}>
                <th scope="row">{c.phase}</th>
                <td>{c.signin}</td>
                <td>{c.room}</td>
                <td>{c.start}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="cup-note">
          休赛日 01.13 复核 40 强名单并公布分组。积分外卡：初赛每房 20 队，除 64 支直晋队外按六局净分取前 16 名，不加赛。
        </p>
      </div>
    </Chapter>
  );
}

/* ---------------------------------- 奖池 --------------------------------- */

function Prize() {
  return (
    <Chapter id="prize" no="03" title="奖金与奖品" sub="现金奖池 3,150 元 · 前十均有奖金">
      <div className="paper paper--gold prize-head">
        <img src={cupImg} alt="" width={1280} height={640} loading="lazy" />
        <div>
          <h3>前十均有奖金</h3>
          <p>另备实物奖品共 12 件，冠亚季军每队各一份。</p>
          <ul className="prize-tail">
            {cupPrizeTail.map((p) => (
              <li key={p.place}>
                <b>{p.place}</b>
                <strong>{p.amount}</strong>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="prize">
        {cupPrizes.map((p) => (
          <article className={`tier tier--${p.tier}`} key={p.place}>
            <b>{p.place}</b>
            <strong>
              {p.amount}
              <i>{p.unit}</i>
            </strong>
          </article>
        ))}
      </div>

      <div className="paper">
        <h3>实物奖品</h3>
        <ul className="gifts">
          {cupGifts.map((g) => (
            <li key={g.name}>
              <b>{g.brand}</b>
              <strong>{g.name}</strong>
              <span>{g.note}</span>
            </li>
          ))}
        </ul>
      </div>
    </Chapter>
  );
}

/* --------------------------------- 参赛须知 ------------------------------- */

function Rules() {
  return (
    <Chapter
      id="rules"
      no="04"
      title="参赛须知"
      sub={`报名截止 ${signupDeadline}`}
      aside={
        <>
          <h3>报名要求</h3>
          <dl className="signup-rules">
            {cupSignupRules.map((r) => (
              <div key={r.label}>
                <dt>{r.label}</dt>
                <dd>
                  {r.value}
                  <small>{r.note}</small>
                </dd>
              </div>
            ))}
          </dl>
          <h3>队长提交</h3>
          <ul className="checklist">
            {cupSignupChecklist.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          <p className="cup-note">未成年人须按规定取得监护人同意，遵守平台年龄和时段限制。</p>
        </>
      }
    >
      <div className="paper">
        <ul className="rulebook">
          {cupRules.map((r) => (
            <li key={r.title}>
              <h3>
                <img src={AMMO[r.ammo]} alt="" width={320} height={310} loading="lazy" />
                {r.title}
              </h3>
              <p>{r.body}</p>
            </li>
          ))}
        </ul>
        <p className="cup-note">
          抖音搜索并关注「世界尽头电竞俱乐部」，进入主页加入抖音赛事报名群。{handbook}
        </p>
      </div>
    </Chapter>
  );
}

/* --------------------------------- 赛事阵容 ------------------------------- */

function Crew() {
  return (
    <Chapter id="crew" no="05" title="赛事阵容" sub="承办 · 解说 · 转播 · 赞助">
      <div className="paper">
        <dl className="crew">
          {cupCrew.map((c) => {
            const Icon = CREW_ICON[c.icon];
            return (
              <div key={c.role}>
                <dt>
                  <Icon aria-hidden />
                  {c.role}
                </dt>
                <dd>{c.name}</dd>
              </div>
            );
          })}
        </dl>
        {/* 真 logo 素材到齐：EVO / PULSAR / 致动 / EPZ 四家，WALLHACK 只留字标 */}
        <ul className="sponsors">
          <li>
            <img src={EVO_LOGO} alt="Evo 玩家社区" width={64} height={64} loading="lazy" />
          </li>
          <li>
            <img className="sponsor--mono" src={sponsorPulsar} alt="Pulsar" width={640} height={220} loading="lazy" />
          </li>
          <li>
            <img src={zdMark} alt="致动 ZD · FIGHT FOR ME" width={620} height={191} loading="lazy" />
          </li>
          <li>
            <img src={sponsorEpz} alt="EPZ" width={560} height={175} loading="lazy" />
          </li>
          <li className="sponsors-text">WALLHACK</li>
        </ul>
      </div>
    </Chapter>
  );
}

/* --------------------------------- 名单目录 ------------------------------- */

function Directory() {
  const [keyword, setKeyword] = useState("");
  const query = keyword.trim().toLowerCase();
  const matches = teams.filter((t) =>
    [t.name, t.tag, t.captain, ...t.players].some((value) => value.toLowerCase().includes(query)),
  );
  return (
    <Chapter id="teams" no="07" title="参赛战队" sub={CUP_DEMO ? "示例名单" : "参赛名单"}>
      <div className="paper">
        <div className="listtop">
          <b aria-live="polite">
            {query ? "搜索结果" : CUP_DEMO ? "示例名单" : "参赛名单"} · {matches.length} 支战队
          </b>
          <label className="search">
            <Search aria-hidden />
            <input
              aria-label="搜索战队或选手"
              type="search"
              placeholder="搜索战队或选手"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
            />
          </label>
        </div>
        <div>
          {matches.map((team) => (
            <div className="team-row" key={team.tag}>
              <Roster team={team} />
            </div>
          ))}
          {!matches.length && (
            <p>{teams.length ? "没有匹配的战队，试试其他关键词。" : "参赛名单即将公布。"}</p>
          )}
        </div>
      </div>
    </Chapter>
  );
}

/* ---------------------------------- 页面 --------------------------------- */

export default function WorldsEdgeCup() {
  const [applied, setApplied] = useState<Team>();
  const user = useAuthStore((s) => s.user);
  const active = useActiveSection();
  const registration = useRef<HTMLFormElement>(null);
  const mine = useRef<HTMLDivElement>(null);
  const changed = useRef(false);

  useLayoutEffect(() => {
    if (!changed.current) {
      window.scrollTo({ top: 0, behavior: "instant" });
      return;
    }
    const target = applied ? mine.current : registration.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "center" });
  }, [applied]);

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const tag = new FormData(e.currentTarget).get("squad");
    changed.current = true;
    setApplied(teams.find((t) => t.tag === tag));
  }

  const goSignup = () =>
    (applied ? mine : registration).current?.scrollIntoView({ block: "center", behavior: "smooth" });

  return (
    <div className="worlds-edge">
      <Seo
        title={cupTitle}
        description={`${cupEdition}${cupTitle} · ${teamLimit} 支战队 · 3,150 元现金奖池 · 2027 年 1 月`}
        noIndex
      />

      <Hero onCta={goSignup} ctaLabel={applied ? "查看进度" : "立即报名"} />

      <nav className="toc" aria-label="赛事页内导航">
        <ul>
          {cupSections.map((s) => (
            <li key={s.id}>
              <a href={`#${s.id}`} aria-current={active === s.id ? "true" : undefined}>
                <span className="toc-no" aria-hidden>
                  {s.no}
                </span>
                {s.label}
              </a>
            </li>
          ))}
        </ul>
        {/* 右端进度：填满原来那段空白，顺带告诉读者读到第几章 */}
        <p className="toc-now" aria-hidden>
          <b>{cupSections[SECTION_IDS.indexOf(active)]?.no ?? "01"}</b>
          <i>/</i>
          {String(cupSections.length).padStart(2, "0")}
        </p>
      </nav>

      <div className="wrap">
        <Facts />
        <Stages />
        <Prize />
        <Rules />
        <Crew />

        <Chapter id="signup" no="06" title="战队报名" sub={`${teamLimit} 支战队，每人限报一队`}>
          {/* 波 P119：登录玩家看真板块；没登录（或演示）回到模拟报名块。 */}
          {user ? (
            <CupPlayerPanels />
          ) : (
            <div className="paper">
              {CUP_DEMO && !applied && (
                <form id="registration" ref={registration} tabIndex={-1} onSubmit={submit}>
                  <fieldset className="squad">
                    <legend>选择你的战队，核对出战名单</legend>
                    {teams.slice(0, 2).map((team) => (
                      <label className="squad-pick" key={team.tag}>
                        <input type="radio" name="squad" value={team.tag} required />
                        <span className="roster">
                          <Roster team={team} />
                        </span>
                      </label>
                    ))}
                  </fieldset>
                  <small>仅供演示，不会发送数据或占用名额。</small>
                  <button className="btn gold" id="submit" type="submit">
                    模拟提交报名
                  </button>
                </form>
              )}
              <div id="mine" tabIndex={-1} ref={mine}>
                <img src={ammoBadge} alt="" width={320} height={320} loading="lazy" />
                <div>
                  <h3>我的比赛</h3>
                  {/* 演示态的进度文案必须走 CUP_DEMO 三元：applied 是运行时 state，
                      Rollup 折不动那个三元，「模拟报名已提交」会整句留在生产包。 */}
                  <div id="progress" aria-live="polite">
                    {CUP_DEMO
                      ? applied
                        ? `${applied.name} · 模拟报名已提交，等待审核。`
                        : "在上方选一支战队，核对名单后提交。"
                      : "报名后可在这里查看进度。"}
                  </div>
                </div>
                {CUP_DEMO && applied && (
                  <button className="btn" id="reset" type="button" onClick={() => setApplied(undefined)}>
                    重置演示
                  </button>
                )}
              </div>
            </div>
          )}
        </Chapter>

        <Directory />
        <CupScheduleCard />
      </div>

      <footer className="cup-footer">
        <img src={zdMark} alt="致动 ZD" width={620} height={191} loading="lazy" />
        <p className="handbook">{handbook}</p>
        <p>本赛事非 EA 或 ALGS 官方赛事，最终解释权归世界尽头电竞俱乐部所有。</p>
      </footer>
    </div>
  );
}