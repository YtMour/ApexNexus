import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import {
  ArrowUpRight,
  CalendarDays,
  CalendarPlus,
  ChevronsDown,
  Flag,
  Mic,
  Shield,
  Trophy,
  Users,
  Video,
} from "lucide-react";

import { Seo } from "@/components/Seo";
import { EVO_LOGO } from "@/lib/skinIcon";
import { useNavigate } from "react-router-dom";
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
  cupVoice,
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
import zdMark from "./assets/zd-mark-blue.webp";
import sponsorEpz from "./assets/sponsor-epz.webp";
import sponsorPulsar from "./assets/sponsor-pulsar.webp";
import prizeX5 from "./assets/prizes/pulsar-x5.webp";
import prizeEsx2 from "./assets/prizes/pulsar-esx2.webp";
import prizeLa2 from "./assets/prizes/pulsar-la2.webp";
import prizeCr005 from "./assets/prizes/wallhack-cr005.webp";
import prizeSp005 from "./assets/prizes/wallhack-sp005.webp";
import prizeUltra from "./assets/prizes/zd-ultra.webp";
import prizeG30 from "./assets/prizes/epz-g30.webp";
import markWallhack from "./assets/prizes/wallhack-mark.webp";
import supplyMed from "./assets/supply/med.webp";
import supplyKit from "./assets/supply/kit.webp";
import supplyCell from "./assets/supply/cell.webp";
import supplyPhoenix from "./assets/supply/phoenix.webp";
import supplyGearBlue from "./assets/supply/gear-blue.webp";
import supplyGearGold from "./assets/supply/gear-gold.webp";
import supplyTri from "./assets/supply/tri.webp";
import "./page.css";

/** 波 P118.3 起住进 AppShell 站内壳。演示开关：dev server 恒开，
 *  本机构建走 compose dev overlay 传 VITE_CUP_DEMO=1。 */
const CUP_DEMO = import.meta.env.DEV || import.meta.env.VITE_CUP_DEMO === "1";

const CREW_ICON = { flag: Flag, mic: Mic, video: Video } as const;

/** 参赛须知六条的手绘补给图标（SJ Gear 那套透明 PNG 转的 webp）。 */
const PRIZE_SHOT = {
  x5: prizeX5,
  esx2: prizeEsx2,
  la2: prizeLa2,
  cr005: prizeCr005,
  sp005: prizeSp005,
  ultra: prizeUltra,
  g30: prizeG30,
} as const;

const SUPPLY = {
  med: supplyMed,
  kit: supplyKit,
  cell: supplyCell,
  phoenix: supplyPhoenix,
  gearBlue: supplyGearBlue,
  gearGold: supplyGearGold,
  tri: supplyTri,
} as const;

/**
 * 纯色背景里飘的补给——方向不固定、大小不一、各自慢速下落。
 *
 * 容器 fixed 铺满视口、z-index 0 压在内容下面，落在纸卡上的那部分被不透明
 * 背景盖住，只在 gutter 与章节间隙露出来。
 *
 * 防堆叠：三条带各自按序号分 y 层——左 10 层（13.2vh 一格）、中 12 层（11vh）、
 * 右 10 层。1080 高的视口上一格就是 119–143px，比最大的元素（96px）还宽，
 * 同带内撞不上。层内只 jitter ±22% 格距，不跨格。
 * 数值由 random.seed 一次性生成后写死，不在运行时 Math.random——
 * SSR 与客户端要一致，也不能每帧变。
 */
/** 一条装饰的位置/大小/角度/周期。icon 必须是 SUPPLY 的真 key。 */
type DriftItem = {
  icon: keyof typeof SUPPLY;
  /** 起点与位移都是各自独立的向量——方向才真的不固定 */
  x: string;
  y: string;
  dx: string;
  dy: string;
  s: number;
  r: number;
  spin: number;
  dur: number;
  delay: number;
  o: number;
};

const DRIFT: DriftItem[] = [
  { icon: "med", x: "2.2%", y: "-9vh", s: 46, r: 51, spin: -90, dur: 43, delay: -5, o: 0.74, dx: "-21vw", dy: "+46vh" },
  { icon: "kit", x: "5.4%", y: "4vh", s: 40, r: -54, spin: 85, dur: 42, delay: -34, o: 0.75, dx: "+9vw", dy: "+137vh" },
  { icon: "cell", x: "1.4%", y: "14vh", s: 34, r: 50, spin: 44, dur: 55, delay: -13, o: 0.95, dx: "-8vw", dy: "+93vh" },
  { icon: "phoenix", x: "6.0%", y: "30vh", s: 28, r: 8, spin: 49, dur: 37, delay: -17, o: 0.94, dx: "+7vw", dy: "+68vh" },
  { icon: "gearBlue", x: "2.4%", y: "45vh", s: 24, r: 8, spin: 56, dur: 29, delay: -28, o: 1.0, dx: "-29vw", dy: "+52vh" },
  { icon: "gearGold", x: "6.0%", y: "56vh", s: 52, r: -60, spin: 52, dur: 44, delay: -3, o: 0.93, dx: "+10vw", dy: "+126vh" },
  { icon: "tri", x: "4.8%", y: "68vh", s: 36, r: 59, spin: -81, dur: 64, delay: -27, o: 0.84, dx: "+29vw", dy: "+38vh" },
  { icon: "med", x: "1.8%", y: "83vh", s: 24, r: -16, spin: 62, dur: 31, delay: -30, o: 0.74, dx: "-9vw", dy: "+59vh" },
  { icon: "kit", x: "5.4%", y: "94vh", s: 58, r: 49, spin: 98, dur: 35, delay: -24, o: 0.89, dx: "+16vw", dy: "+121vh" },
  { icon: "cell", x: "1.0%", y: "110vh", s: 46, r: 44, spin: 73, dur: 45, delay: -36, o: 1.0, dx: "+26vw", dy: "+41vh" },
  { icon: "phoenix", x: "16.3%", y: "-11vh", s: 34, r: -35, spin: -43, dur: 32, delay: -4, o: 0.71, dx: "+14vw", dy: "+112vh" },
  { icon: "gearBlue", x: "16.8%", y: "-0vh", s: 40, r: -56, spin: 86, dur: 44, delay: -24, o: 0.78, dx: "+9vw", dy: "+119vh" },
  { icon: "gearGold", x: "10.7%", y: "11vh", s: 40, r: -77, spin: -91, dur: 43, delay: -34, o: 0.66, dx: "+4vw", dy: "+97vh" },
  { icon: "tri", x: "64.2%", y: "22vh", s: 36, r: 27, spin: 77, dur: 57, delay: -18, o: 0.7, dx: "+29vw", dy: "+65vh" },
  { icon: "med", x: "70.7%", y: "33vh", s: 28, r: -2, spin: -55, dur: 53, delay: -10, o: 0.71, dx: "-11vw", dy: "+107vh" },
  { icon: "kit", x: "50.5%", y: "46vh", s: 46, r: -43, spin: -89, dur: 54, delay: -33, o: 0.66, dx: "+11vw", dy: "+95vh" },
  { icon: "cell", x: "10.7%", y: "57vh", s: 24, r: 56, spin: 71, dur: 26, delay: -12, o: 0.81, dx: "-15vw", dy: "+128vh" },
  { icon: "phoenix", x: "58.2%", y: "68vh", s: 58, r: -40, spin: 35, dur: 46, delay: -21, o: 0.71, dx: "+22vw", dy: "+55vh" },
  { icon: "gearBlue", x: "71.1%", y: "77vh", s: 96, r: 77, spin: -34, dur: 53, delay: -35, o: 0.7, dx: "-17vw", dy: "+142vh" },
  { icon: "gearGold", x: "71.0%", y: "88vh", s: 96, r: 7, spin: -50, dur: 47, delay: -41, o: 0.74, dx: "+5vw", dy: "+117vh" },
  { icon: "tri", x: "73.1%", y: "99vh", s: 26, r: -65, spin: 95, dur: 64, delay: -60, o: 0.74, dx: "+15vw", dy: "+94vh" },
  { icon: "med", x: "49.6%", y: "110vh", s: 24, r: 1, spin: -76, dur: 53, delay: -43, o: 0.7, dx: "+12vw", dy: "+71vh" },
  { icon: "kit", x: "96.0%", y: "-7vh", s: 28, r: -3, spin: 32, dur: 55, delay: -18, o: 0.75, dx: "-8vw", dy: "+44vh" },
  { icon: "cell", x: "96.9%", y: "6vh", s: 76, r: 26, spin: 39, dur: 38, delay: -30, o: 0.82, dx: "-7vw", dy: "+117vh" },
  { icon: "phoenix", x: "99.1%", y: "16vh", s: 28, r: -6, spin: 38, dur: 27, delay: -23, o: 0.86, dx: "-18vw", dy: "+138vh" },
  { icon: "gearBlue", x: "96.1%", y: "30vh", s: 86, r: 0, spin: -85, dur: 47, delay: -38, o: 0.94, dx: "+1vw", dy: "+94vh" },
  { icon: "gearGold", x: "94.8%", y: "43vh", s: 34, r: 28, spin: 51, dur: 27, delay: -2, o: 0.9, dx: "+8vw", dy: "+132vh" },
  { icon: "tri", x: "93.4%", y: "54vh", s: 26, r: -67, spin: 85, dur: 44, delay: -26, o: 0.9, dx: "-10vw", dy: "+94vh" },
  { icon: "med", x: "96.2%", y: "71vh", s: 40, r: 76, spin: 84, dur: 57, delay: -56, o: 0.94, dx: "+17vw", dy: "+136vh" },
  { icon: "kit", x: "92.4%", y: "82vh", s: 66, r: 40, spin: -84, dur: 38, delay: -31, o: 0.84, dx: "-10vw", dy: "+64vh" },
  { icon: "cell", x: "95.0%", y: "96vh", s: 40, r: -42, spin: 53, dur: 38, delay: -30, o: 0.81, dx: "+8vw", dy: "-40vh" },
  { icon: "phoenix", x: "93.0%", y: "109vh", s: 58, r: -51, spin: 49, dur: 38, delay: -14, o: 0.81, dx: "+8vw", dy: "+126vh" },
];

function CupDrift() {
  return (
    <div className="cup-drift" aria-hidden>
      {DRIFT.map((d, i) => (
        <i
          key={i}
          className="drift"
          style={
            {
              "--x": d.x,
              "--y": d.y,
              "--dx": d.dx,
              "--dy": d.dy,
              "--s": `${d.s}px`,
              "--r": `${d.r}deg`,
              "--spin": `${d.spin}deg`,
              "--dur": `${d.dur}s`,
              "--delay": `${d.delay}s`,
              "--o": d.o,
              backgroundImage: `url(${SUPPLY[d.icon]})`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}
const SECTION_IDS: string[] = cupSections.map((s) => s.id);

/* 示例名单只给前台报名区撑演示态用。波 P145 之后后台的报名队伍走
   /admin/registrations 真接口，不再读这份——所以它留在本文件里，
   受 CUP_DEMO 折叠，不进入口 chunk。 */
const demoTeams = [
  { tag: "FF", name: "霜火小队", captain: "小雪", players: ["青柠", "阿洛"], color: "#1c61d7" },
  { tag: "MO", name: "橘子汽水", captain: "橙子", players: ["柚子", "乌龙"], color: "#c45313" },
  { tag: "PG", name: "企鹅冲锋队", captain: "冰块", players: ["团子", "阿白"], color: "#097866" },
  { tag: "SN", name: "雪线之上", captain: "松露", players: ["谷雨", "三七"], color: "#6652c7" },
  { tag: "SK", name: "晴空万里", captain: "风铃", players: ["阿飞", "北岛"], color: "#0d79b5" },
  { tag: "ST", name: "星轨列车", captain: "布丁", players: ["洛洛", "蓝莓"], color: "#b2376d" },
  { tag: "AZ", name: "暗号电台", captain: "回音", players: ["噪点", "残响"], color: "#8a5b2b" },
  { tag: "NV", name: "夜航星", captain: "灯塔", players: ["罗盘", "舷窗"], color: "#3f4fa8" },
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

/* ---------------------------------- 奖池 --------------------------------- */

function Prize() {
  return (
    <Chapter id="prize" no="01" title="奖金与奖品" sub="现金奖池 3,150 元 · 前十均有奖金">
      {/* 金杯在左，奖台板在右——奖台跟标题分开摆会跟「前十均有奖金」讲重复的话 */}
      <div className="paper">
        <h3>实物奖品</h3>
        <p className="cup-sub">四家金主，实物奖品共 12 件。</p>
        <div className="sponsors-grid">
          {cupSponsors.map((sp) => (
            <article className="sponsor-row" key={sp.brand}>
              <a
                className="sponsor-logo"
                href={sp.href}
                target="_blank"
                rel="noreferrer noopener"
                aria-label={`${sp.brand} 官方旗舰店`}
              >
                {sp.mark === "pulsar" && (
                  <img className="sponsor-logo--mono" src={sponsorPulsar} alt={sp.brand} width={640} height={220} loading="lazy" />
                )}
                {sp.mark === "wallhack" && <img src={markWallhack} alt={sp.brand} width={286} height={50} loading="lazy" />}
                {sp.mark === "zd" && <img src={zdMark} alt={sp.brand} width={620} height={180} loading="lazy" />}
                {sp.mark === "epz" && <img src={sponsorEpz} alt={sp.brand} width={560} height={175} loading="lazy" />}
              </a>
              <div className="sponsor-body">
                <div className="sponsor-line">
                  <a className="sponsor-brand" href={sp.href} target="_blank" rel="noreferrer noopener">
                    {sp.brand}
                    <ArrowUpRight aria-hidden />
                  </a>
                  <span className="sponsor-count">{sp.count}</span>
                  {sp.pick && <em className="sponsor-pick">{sp.pick}</em>}
                </div>
                <h4>{sp.item}</h4>
                <p className="sponsor-blurb">{sp.blurb}</p>
                <ul className="sponsor-shots">
                  {sp.photos.map((ph) => (
                    <li key={ph.name}>
                      <img src={PRIZE_SHOT[ph.src]} alt={ph.name} loading="lazy" />
                      <span>{ph.name}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </article>
          ))}
        </div>
      </div>

      <div className="paper paper--gold prize-head">
        <div className="prize-board">
          <p className="prize-headline">
            现金奖池 <strong>3,150 元</strong>
            <span>前十名均有奖金</span>
          </p>
          <div className="podium">
            {cupPrizes.map((p) => (
              <article className={`tier tier--${p.tier}`} key={p.place}>
                <span className="tier-place">{p.place}</span>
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

/* --------------------------------- 速览 --------------------------------- */

const FACT_ICON = [CalendarDays, Users, Trophy, Flag];

function Facts() {
  return (
    <Chapter id="facts" no="02" title="赛事速览" sub="2027 年 1 月 · 北京时间">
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
      no="03"
      title="赛制与日程"
      sub="决赛前共 25 场次、150 局"
      aside={
        <>
          <h3>地图轮换</h3>
          <ul className="maproll">
            {cupMaps.map((m) => (
              <li key={m.map}>
                <img src={SUPPLY[m.mark]} alt="" loading="lazy" />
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
                <img src={SUPPLY[r.icon]} alt="" loading="lazy" />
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
          {/* 语音频道排在最前——开赛前找人的第一站 */}
          <div>
            <dt>
              <span className="voice-badge voice-badge--lg" aria-hidden />
              赛事语音
            </dt>
            <dd className="crew-dd-marks">
              <span className="voice-id">
                <b>{cupVoice.id}</b>
              </span>
              <span className="voice-note">{cupVoice.note}</span>
            </dd>
          </div>
          {cupCrew.map((c) => {
            const Icon = "icon" in c ? CREW_ICON[c.icon] : null;
            return (
              <div key={c.role + c.name}>
                <dt>
                  {Icon ? <Icon aria-hidden /> : <img className="crew-mark" src={SUPPLY.tri} alt="" aria-hidden />}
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

/* ---------------------------------- 页面 --------------------------------- */

export default function WorldsEdgeCup() {
  const [applied, setApplied] = useState<Team>();
  const user = useAuthStore((s) => s.user);
  const token = useAuthStore((s) => s.token);
  const navigate = useNavigate();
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

  /* 立即报名：没登录先去注册页，回来落回 #signup。
     已登录才滚到报名表——不然滚过去是一张要填 squad 的空表单，
     而 squad 选项要账号才拉得到。 */
  const goSignup = () => {
    if (!token) {
      navigate("/register", { state: { from: "/worlds-edge-cup#signup" } });
      return;
    }
    (applied ? mine : registration).current?.scrollIntoView({ block: "center", behavior: "smooth" });
  };

  return (
    <div className="worlds-edge">
      <CupDrift />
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
        <Prize />
        <Facts />
        <Stages />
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
                <img src={supplyPhoenix} alt="" width={167} height={210} loading="lazy" />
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


        <CupScheduleCard />
      </div>

      <footer className="cup-footer">
        <p className="handbook">{handbook}</p>
        <p>本赛事非 EA 或 ALGS 官方赛事，最终解释权归世界尽头电竞俱乐部所有。</p>
      </footer>
    </div>
  );
}