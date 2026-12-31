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
  cupMaps,
  cupPoints,
  cupPrizeNotes,
  cupPrizeTail,
  cupPrizes,
  cupSponsors,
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
      {/* 全幅主图：hero 高度跟着 3:2 走，图 object-fit: fill 精确贴合容器——
          冰塔、火山、雪村、城市高架一张不裁。LCP 就是它，真 <img> 让
          preload scanner 能发现（CSS 背景图发现不了）。 */}
      <div className="hero-media">
        <img
          src={coverWide}
          srcSet={`${coverMid} 1100w, ${coverWide} 1600w`}
          sizes="100vw"
          width={1536}
          height={1024}
          alt=""
          fetchPriority="high"
          decoding="async"
        />
        {/* 内容住在 media 里，absolute inset:0 才对得上图的垂直中心——
            挂在 hero 下会被数据条与底部留白拉偏 150px */}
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

      {/* 左右各一件装饰，不 repeat——左边冰塔右边火山 */}
      <span className="hero-wing hero-wing--l" aria-hidden />
      <span className="hero-wing hero-wing--r" aria-hidden />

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

/** 桂冠：四片叶沿弧排的一支，左右各镜像一支。SVG 直接进 JSX。 */
function Laurel() {
  return (
    <svg className="laurel" viewBox="0 0 44 26" aria-hidden focusable="false">
      <g fill="currentColor">
        {/* 主枝：一条从右上扫到左下的弧 */}
        <path d="M42.5 2.4C31 3.6 19.5 8.6 11.4 17.6c-2.1 2.3-3.3 4.6-3.9 6.9l2.3.5c.6-2 1.6-3.9 3.4-5.9 7.7-8.6 18.6-13.3 29.6-14.5z" />
        {/* 四片朝内的水滴叶，沿枝分布 */}
        <path d="M13.6 18.9c2.9-3.5 6.9-5.6 11-6-1.6 4-5.4 6.9-11 6z" />
        <path d="M19 13.4c2.9-3.5 6.9-5.6 11-6-1.6 4-5.4 6.9-11 6z" />
        <path d="M25.4 8.6c2.9-3.3 6.7-5.3 10.6-5.7-1.5 3.9-5.2 6.6-10.6 5.7z" />
        <path d="M32.4 4.6c2.6-2.6 5.9-4.1 9.3-4.4-1.3 3.4-4.6 5.7-9.3 4.4z" />
      </g>
    </svg>
  );
}

function Prize() {
  return (
    <Chapter id="prize" no="03" title="奖金与奖品" sub="现金奖池 3,150 元 · 前十均有奖金">
      {/* 金杯在左，奖台板在右——奖台跟标题分开摆会跟「前十均有奖金」讲重复的话 */}
      <div className="paper paper--gold prize-head">
        <img src={cupImg} alt="" width={1280} height={640} loading="lazy" />
        <div className="prize-board">
          <p className="prize-headline">
            现金奖池 <strong>3,150 元</strong>
            <span>前十名均有奖金</span>
          </p>
          <div className="podium">
            {cupPrizes.map((p) => (
              <article className={`tier tier--${p.tier}`} key={p.place}>
                <span className="tier-laurels" aria-hidden>
                  <Laurel />
                  <span className="tier-place">{p.place}</span>
                  <Laurel />
                </span>
                <strong>
                  {p.amount}
                  <i>{p.unit}</i>
                </strong>
                <span className="tier-note">{p.note}</span>
                <span className="tier-step" aria-hidden />
              </article>
            ))}
          </div>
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

      <div className="paper">
        <h3>实物奖品</h3>
        <p className="cup-sub">四家金主，实物奖品共 12 件。成绩核定后主办方私信获奖队长。</p>
        <div className="sponsors-grid">
          {cupSponsors.map((sp) => (
            <article className="sponsor-card" key={sp.brand}>
              <header className="sponsor-card-head">
                <span className="sponsor-brand">
                  {sp.mark === "pulsar" && <img src={sponsorPulsar} alt={sp.brand} width={640} height={220} loading="lazy" />}
                  {sp.mark === "zd" && <img src={zdMark} alt={sp.brand} width={620} height={191} loading="lazy" />}
                  {sp.mark === "epz" && <img src={sponsorEpz} alt={sp.brand} width={560} height={175} loading="lazy" />}
                  {sp.mark === null && <b>{sp.brand}</b>}
                </span>
                <span className="sponsor-count">{sp.count}</span>
              </header>
              <h4>
                {sp.item}
                {sp.pick && <em>{sp.pick}</em>}
              </h4>
              <p className="sponsor-who">{sp.who}</p>
              {"models" in sp && (
                <ul className="sponsor-models">
                  {sp.models.map((m) => (
                    <li key={m.name}>
                      <b>{m.name}</b>
                      <span>{m.note}</span>
                    </li>
                  ))}
                </ul>
              )}
              {"perk" in sp && <p className="sponsor-perk">{sp.perk}</p>}
              {"spec" in sp && <p className="sponsor-spec">{sp.spec}</p>}
            </article>
          ))}
        </div>
      </div>

      <div className="paper">
        <dl className="prize-notes">
          {cupPrizeNotes.map((n) => (
            <div key={n.label}>
              <dt>{n.label}</dt>
              <dd>{n.body}</dd>
            </div>
          ))}
        </dl>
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
        {/* 赞助商的 logo 与奖品明细在 03 那节，这里只留赛事方 */}
        <p className="cup-note sponsors-note">
          实物赞助 <b>Pulsar</b> · <b>WALLHACK</b> · <b>致动 ZD</b> · <b>EPZ</b> —— 明细见上方「奖金与奖品」。
        </p>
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

        <Chapter id="signup" no="06" title="战队报名">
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