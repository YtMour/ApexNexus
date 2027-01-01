/**
 * 世界尽头杯 · 赛事数据层
 *
 * 数值全部照《世界尽头杯 × Evo 玩家社区 赛事手册》V2.5 与抖音五图 V40 抄下来，
 * 界面只读这里，改赛程/奖金/名额不再动组件。
 * 波 P140 起从「可爱风占位」升级成「冰塔熔岩电竞风」正式稿。
 */
export const cupId = "worlds-edge-cup";
export const cupPath = "/" + cupId;
export const cupTitle = "世界尽头杯";
export const cupEdition = "第一届";
export const teamLimit = 320;
export const starterLimit = 960;
export const cupSlogan = "APEX 就是最好玩的游戏啦！";
/** 报名截止（抖音图 05）。 */
export const signupDeadline = "2027 年 1 月 7 日";
/** 手册版本号，页脚挂出处。 */
export const handbook = "《世界尽头杯 × Evo 玩家社区 赛事手册》V2.5";

/** 顶部速览四联卡。 */
/** 波 P143：hero 那条数据条已经报了日期/规模/奖池/截止，这里再摆一遍就是
 *  重复。四联卡改成 hero 没说的四件事——场次、构成、奖金、赛制。 */
export const cupFacts = [
  {
    key: "matches",
    label: "场次与局数",
    value: "25 场 · 150 局",
    unit: "决赛前总计",
    note: "海选到总决赛共 7 个阶段",
  },
  {
    key: "squad",
    label: "战队构成",
    value: "3 + 1",
    unit: "首发 + 替补",
    note: "每人限报一队，账号高于 100 级",
  },
  {
    key: "prize",
    label: "现金奖池",
    value: "3,150 元",
    unit: "前十均有奖金",
    note: "另 12 件实物奖品",
  },
  {
    key: "format",
    label: "决赛赛制",
    value: "50 分",
    unit: "赛点制 · 不限局数",
    note: "净分达标后赢下该局即夺冠",
  },
] as const;

/** 赛制与日程（抖音图 04 主表）。rest 为同一天多阶段。 */
export type StageRow = {
  date: string;
  time: string;
  phase: string;
  rules: string;
  detail: string;
  /** 高亮：总决赛 */
  final?: boolean;
  /** 休赛日 */
  off?: boolean;
};

export const cupStages: StageRow[] = [
  {
    date: "01.08–11",
    time: "19:30",
    phase: "海选初赛",
    rules: "6 局积分制",
    detail: "每天 4 房，每房前 4 名直晋；共 64 队直晋，另发 16 张外卡",
  },
  {
    date: "01.12",
    time: "19:30",
    phase: "海选复赛",
    rules: "6 局积分制",
    detail: "80 队分 4 房，每房取前 10 名，共 40 队晋级",
  },
  {
    date: "01.13",
    time: "—",
    phase: "休赛",
    rules: "—",
    detail: "复核 40 强名单，公布分组",
    off: true,
  },
  {
    date: "01.14",
    time: "19:00",
    phase: "胜败分组赛",
    rules: "6 局积分制",
    detail: "两房各 20 队，前 10 名进胜者组，后 10 名进败者组首轮，不淘汰",
  },
  {
    date: "01.15",
    time: "19:00",
    phase: "淘汰赛 · 胜者组",
    rules: "6 局积分制",
    detail: "前 10 名直进总决赛",
  },
  {
    date: "01.15",
    time: "19:00",
    phase: "淘汰赛 · 败者组首轮",
    rules: "6 局积分制",
    detail: "前 10 名进入败者组次轮，后 10 名淘汰",
  },
  {
    date: "01.16",
    time: "19:00",
    phase: "淘汰赛 · 败者组次轮",
    rules: "6 局积分制",
    detail: "20 队争夺最后 10 个决赛席位，前 10 晋级，后 10 淘汰",
  },
  {
    date: "01.17",
    time: "19:00",
    phase: "总决赛",
    rules: "50 分赛点制 · 不限局数",
    detail: "20 队从零起分，开局前净分已达 50 分的队伍，赢下该局即夺冠",
    final: true,
  },
];

/** 签到与入房（抖音图 04 次表）。 */
export const cupCheckins = [
  { phase: "海选初赛及复赛", signin: "19:00", room: "19:20", start: "19:30" },
  { phase: "分组赛及淘汰赛", signin: "18:30", room: "18:50", start: "19:00" },
  { phase: "赛点制总决赛", signin: "18:30", room: "18:50", start: "19:00" },
] as const;

/** 名次分（1–20 名合并成 9 档）。 */
export const cupPoints = [
  { rank: "1", points: 12 },
  { rank: "2", points: 9 },
  { rank: "3", points: 7 },
  { rank: "4", points: 5 },
  { rank: "5", points: 4 },
  { rank: "6–7", points: 3 },
  { rank: "8–10", points: 2 },
  { rank: "11–15", points: 1 },
  { rank: "16–20", points: 0 },
] as const;

/** 奖金档位。 */
export const cupPrizes = [
  { place: "冠军", amount: "1,200", unit: "元", tier: "gold" as const, note: "另含实物奖品" },
  { place: "亚军", amount: "800", unit: "元", tier: "silver" as const, note: "另含实物奖品" },
  { place: "季军", amount: "600", unit: "元", tier: "bronze" as const, note: "另含实物奖品" },
];

/** 4 名之后的奖金。 */
export const cupPrizeTail = [
  { place: "第 4 名", amount: "200 元" },
  { place: "第 5 名", amount: "100 元" },
  { place: "第 6–10 名", amount: "每队 50 元" },
];

/** 地图轮换（第 1–2 局电力区，3–4 世界尽头，5–6 风暴点）。 */
/** 地图轮换。标记用 SJ Gear 那套手绘装备——局内抢的就是这些物资。 */
export const cupMaps = [
  { mark: "gearBlue", rounds: "第 1–2 局", map: "世界尽头" },
  { mark: "gearGold", rounds: "第 3–4 局", map: "风暴点" },
  { mark: "cell", rounds: "第 5–6 局", map: "电力区" },
] as const;

/** 参赛须知六条（抖音图 05）。图标换 SJ Gear 那套手绘补给与装备——
 *  子弹图标是 ammo 的语义，补给/装备才配这套冰雪主题。 */
export const cupRules = [
  {
    icon: "med",
    title: "上场与替补",
    body: "初赛签到时核对名单，锁定后仅限已登记队员轮换。局间换人须报备，局内不可换。少于 2 人到则该局弃权。",
  },
  {
    icon: "cell",
    title: "全员录屏",
    body: "从进房到结算，每人须录制本人第一视角，最低 720p。录像至少保存至决赛结束 7 天后；争议仲裁须提供录屏，收到调取通知后 15 分钟内提交。",
  },
  {
    icon: "kit",
    title: "落地保护",
    body: "1 月 8–16 日，每局开局至进化收割机首次刷新前，禁止主动攻击、闪击他队落点或违规抢物资。总决赛除外。",
  },
  {
    icon: "phoenix",
    title: "掉线处理",
    body: "立即报房号、局号、ID、时间及是否落地，优先尝试重连。除非裁判明确要求退出，仍在线的队员必须继续比赛。",
  },
  {
    icon: "gearBlue",
    title: "公平竞赛",
    body: "禁止借号、代打、作弊、串通比赛及利用场外信息。公示后 10 分钟内申请成绩核对，15 分钟内提出晋级异议。",
  },
  {
    icon: "gearGold",
    title: "举报与申诉",
    body: "违规举报须在本房比赛结束后 2 小时内提交。收到判罚后 24 小时内可申诉，涉及本房裁判请联系主裁。",
  },
] as const;

/** 报名要求。 */
export const cupSignupRules = [
  { label: "战队人数", value: "3 名首发，最多 1 名替补", note: "每人限报一队，含替补" },
  { label: "账号要求", value: "等级高于 100 级", note: "能参加自定义比赛" },
] as const;

export const cupSignupChecklist = [
  "队名及全员游戏 ID（含替补）",
  "第 30 赛季排位战绩截图",
  "英雄徽章页历史段位截图",
];

/** 赛事阵容与赞助。 */
export const cupCrew = [
  { role: "承办方", name: "Evo 玩家社区", icon: "flag" as const },
  { role: "解说", name: "小青年(Apex）", icon: "mic" as const },
  { role: "解说", name: "Apex-卡卡西", icon: "mic" as const },
  { role: "转播平台", name: "抖音「世界尽头电竞俱乐部」", icon: "video" as const },
] as const;

/**
 * 赛事赞助（抖音图 02 / 03）——四家金主，实物奖品共 12 件。
 *
 * 竖向一排，每行左 logo 右图 + 文。photos 是从海报 02/03 页抠出来的实物图
 * （EPZ 那对用的是品牌方给的 800×800 透明底原图）。
 * perks 是报名福利之类的额外条款，有就单独占一段。
 */
export const cupSponsors = [
  {
    brand: "Pulsar",
    mark: "pulsar" as const,
    item: "派世电竞鼠标",
    count: "× 3",
    pick: "三款任选一",
    href: "https://mall.jd.com/index-73571061.html?from=pc",
    blurb:
      "全系搭载 XS-2 旗舰传感器，最高 8,000 Hz 回报率的 42,000 DPI。三款手感各不同：X5 是右手人体工学大鼠标，宽拇指托、可拆卸磁吸狙击键，适合中大手趴握；eS X2 与 VAXEE 联合开发，双实体按键接收器、一键 Turbo、对称微收腰，适配多种握姿；LA-2 CrazyLight 是轻量化首选，延续经典模具血统，抓握与趴握都顺。",
    perks: ["2.4G、蓝牙、有线三模", "800 IPS / 70 G / 32 位 ARM"],
    photos: [
      { src: "x5", name: "X5" },
      { src: "esx2", name: "eS X2" },
      { src: "la2", name: "LA-2" },
    ],
  },
  {
    brand: "WALLHACK",
    mark: "wallhack" as const,
    item: "玻璃鼠标垫 CR005~SP005",
    count: "× 3",
    pick: "两款任选一",
    href: "https://mall.jd.com/index-13081113.html?from=pc",
    blurb:
      "玻璃表面受季节与湿度影响小，滑动手感稳定，有助于保持肌肉记忆。厚 3.3 mm、CNC 倒角、防水防污易擦洗。CR-005 控制型是脊状陨石坑纹理，摩擦力更大，高敏追踪与开镜急停更稳，适合从布垫过渡过来；SP-005 速度型微细表面纹理，摩擦力极低，大范围滑动也顺，给追求速度的低敏玩家。黑白两色可选。",
    perks: ["赠 8 颗静音鼠标脚贴", "硬质收纳包与超细纤维保养布"],
    photos: [
      { src: "cr005", name: "CR-005" },
      { src: "sp005", name: "SP-005" },
    ],
  },
  {
    brand: "致动 ZD",
    mark: "zd" as const,
    item: "经典方程 Ultra 竞技版",
    count: "× 3",
    pick: null,
    href: "https://mall.jd.com/index-11421913.html?from=pc",
    blurb:
      "模块化精调摇杆：12 位 ADC 芯片、4096 级采样、1 步进分辨率、8 点自定义曲线。ABXY 胶垫 × 微动 80 克力轻触发，凯隆蓝点微动寿命 500 万次。双切扳机在霍尔线性与微动之间自由切换，2 小肩键 + 4 背键支持映射键盘按键。适合中小手，支持网页驱动与手机 App 调参。",
    perks: [
      "报名福利：在京东或淘宝的致动旗舰店买过「终极传奇」或「经典方程 Ultra 竞技版」任意一款并确认收货，联系客服登记即额外获赠 FPS 款蘑菇头一份。可与店铺其他活动叠加，每个 ID 仅限一次。",
    ],
    photos: [{ src: "ultra", name: "Ultra" }],
  },
  {
    brand: "EPZ",
    mark: "epz" as const,
    item: "G30 入耳式电竞耳机",
    count: "× 3",
    pick: null,
    href: "https://mall.jd.com/index-10050638.html?from=pc",
    blurb:
      "全球少数能独立完成 3D 打印树脂耳机 ID 设计与生产的品牌。圈铁双单元：9.2 mm 动圈搭配 29689 动铁。模拟 7.1 环绕音效，靠脚步声与枪声判断对手方位。8 段 PEQ 调音，手机 App 与电脑网页都能调。可拆卸麦克风支持 AI ENC 环境降噪。面板图案与腔体颜色可定制。",
    perks: ["3 副耳机全部颁给冠军队伍，表彰队员间的默契沟通"],
    photos: [{ src: "g30", name: "G30" }],
  },
] as const;

/** 图 03 页尾那两条。 */
export const cupPrizeNotes = [
  { label: "奖品领取", body: "领取赛事奖品无需购物。成绩核定后，主办方将私信获奖队长。获奖名单及寄送安排以赛事公告为准。" },
  { label: "赛事 MVP", body: "赛事组与解说参考 ELO 排名和全赛程表现评选 MVP。获奖选手将获颁虚拟奖牌，不影响战队名次及奖金。" },
] as const;

/** 页内锚点导航。 */
export const cupSections = [
  { no: "01", id: "prize", label: "奖金奖品" },
  { no: "02", id: "facts", label: "赛事速览" },
  { no: "03", id: "stages", label: "赛制日程" },
  { no: "04", id: "rules", label: "参赛须知" },
  { no: "05", id: "crew", label: "赛事阵容" },
  { no: "06", id: "signup", label: "战队报名" },
] as const;

/**
 * 杯赛赛季（第 07 章「杯赛管理」）。
 *
 * 账户体系回归常规注册流程之后，这一章不再是「开通账户的名单」——
 * 名单是报名的结果，赛季才是组织者要建与管的东西。状态由起止日期与
 * phase 推导，不存布尔，免得三个字段互相打脸。
 */
export type CupSeasonPhase = "planning" | "signup" | "live" | "done";

export type CupSeason = {
  code: string;
  name: string;
  phase: CupSeasonPhase;
  /** 报名窗口 */
  enroll: string;
  /** 比赛窗口 */
  window: string;
  /** 队伍上限，0 表示不限 */
  cap: number;
  teams: number;
  /** 现金奖池（元），0 表示纯实物 */
  purse: number;
  note: string;
  /** 地图轮换：每轮两张图 */
  maps: { rounds: string; maps: string }[];
  /** 现金奖池明细 */
  prizes: { place: string; amount: string }[];
  /** 参赛要求 */
  require: { roster: string; level: number; perPlayer: string; sign: string };
  /** 赛制键，对应 cupSeasonFormats */
  format: string;
  /** 名额满了怎么办：进候补队列，或者按 expandStep 自动扩容 */
  overflow: "waitlist" | "expand";
  /** 每次扩容加多少队 */
  expandStep: number;
  /** 扩容上限，0 表示不限 */
  expandMax: number;
  /** 候补队列里的队伍数 */
  waitlist: number;
  /** 这一届的阶段日程——阶段结构共用，日期各届不同 */
  stages: { date: string; time: string; phase: string; rules: string; detail: string }[];
};

export const cupPhaseLabel: Record<CupSeasonPhase, string> = {
  planning: "筹备中",
  signup: "报名中",
  live: "进行中",
  done: "已结束",
};

export const cupSeasons: CupSeason[] = [
  {
    code: "WEC-01",
    name: "第一届 · 世界尽头杯",
    phase: "signup",
    enroll: "2026.12.20 – 2027.01.07",
    window: "2027.01.08 – 01.17",
    cap: 320,
    teams: 286,
    purse: 3150,
    note: "3 + 1 人制，等级高于 100 级，赛点制 50 分",
    maps: [
      { rounds: "第 1–2 局", maps: "世界尽头" },
      { rounds: "第 3–4 局", maps: "风暴点" },
      { rounds: "第 5–6 局", maps: "电力区" },
    ],
    prizes: [
      { place: "冠军", amount: "1,200 元" },
      { place: "亚军", amount: "800 元" },
      { place: "季军", amount: "600 元" },
      { place: "第 4 名", amount: "200 元" },
      { place: "第 5 名", amount: "100 元" },
      { place: "第 6–10 名", amount: "每队 50 元" },
    ],
    require: { roster: "3 首发 + 1 替补", level: 100, perPlayer: "每人限报一队", sign: "赛前 30 分钟签到" },
    format: "points",
    overflow: "expand",
    expandStep: 64,
    expandMax: 512,
    waitlist: 0,
    stages: cupStages,
  },
  {
    code: "WEC-00",
    name: "试办赛 · 冬训杯",
    phase: "done",
    enroll: "2026.08.01 – 08.14",
    window: "2026.08.15 – 08.22",
    cap: 96,
    teams: 88,
    purse: 0,
    note: "仅积分赛，验证房间码保险箱与 ALGS 计分引擎",
    maps: [
      { rounds: "第 1–3 局", maps: "世界尽头" },
      { rounds: "第 4–6 局", maps: "风暴点" },
    ],
    prizes: [{ place: "冠军", amount: "虚拟奖牌" }],
    require: { roster: "3 首发", level: 50, perPlayer: "不限", sign: "赛前 20 分钟签到" },
    format: "algs",
    overflow: "waitlist",
    expandStep: 16,
    expandMax: 0,
    waitlist: 7,
    stages: cupStages.slice(0, 5),
  },
] as const;

/** 新建赛季表单的默认值与可选赛制。 */
export const cupSeasonFormats = [
  { value: "points", label: "净分积分制 · 赛点 50 分" },
  { value: "algs", label: "ALGS 名次分 + 击杀分" },
  { value: "single", label: "单局淘汰" },
  { value: "double", label: "双败淘汰" },
] as const;

/**
 * 赛事语音频道。开赛前集合、签到核对、临场沟通都在这里，
 * 不进抖音群——语音是实时的，文字群会淹。
 */
export const cupVoice = {
  /** 频道号连着平台名写，别拆成两段——用户报的就是这一串。 */
  id: "OOPZ299359",
  note: "开赛前 30 分钟开放，进房报队标",
} as const;
