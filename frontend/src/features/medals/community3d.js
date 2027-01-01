import { ExtrudeGeometry, Shape, Path, Vector2 } from "three";
import { FontLoader } from "three/addons/loaders/FontLoader.js";
import alphabet from "three/examples/fonts/helvetiker_bold.typeface.json";
const font = new FontLoader().parse(alphabet);
const { cos, sin, PI } = Math,
  R = PI / 180;
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i)),
  LR = [-1, 1];
const X = (p, s = 1, x = 0, y = 0, a = 0, sy = s) =>
  p.map(([u, v]) => [x + u * s * cos(a) - v * sy * sin(a), y + u * s * sin(a) + v * sy * cos(a)]);
const circ = (r, n = 96, x = 0, y = 0, a = 0) =>
  range(n, (i) => [x + r * sin((i * 2 * PI) / n + a), y + r * cos((i * 2 * PI) / n + a)]);
const star = (r, l, n = 5, a = 0) =>
  range(2 * n, (i) => [sin(a + (PI * i) / n) * (i % 2 ? l : r), cos(a + (PI * i) / n) * (i % 2 ? l : r)]);
const rect = (x, y, w, h, c = 0, a = 0) =>
  X(
    c
      ? [
          [-w / 2 + c, h / 2],
          [w / 2 - c, h / 2],
          [w / 2, h / 2 - c],
          [w / 2, -h / 2 + c],
          [w / 2 - c, -h / 2],
          [-w / 2 + c, -h / 2],
          [-w / 2, -h / 2 + c],
          [-w / 2, h / 2 - c],
        ]
      : [
          [-w / 2, h / 2],
          [w / 2, h / 2],
          [w / 2, -h / 2],
          [-w / 2, -h / 2],
        ],
    1,
    x,
    y,
    a,
  );
const mir = (p) => [
  ...p,
  ...p
    .slice()
    .reverse()
    .filter((u) => u[0] !== 0)
    .map(([x, y]) => [-x, y]),
];

// 前六位为基色，尾字母区分哑光金属、珐琅和宝石，默认抛光金属。
const si = "c5dcde",
  wh = "f2fcf8",
  st = "647b83",
  deep = "091823m",
  ink = "08131dm",
  pine = "06362fm",
  jade = "068459e",
  mint = "4bf3acg",
  teal = "0eb181g",
  em = "026245g",
  ice = "abffe3g",
  au = "efb554",
  gold = "ffda83",
  lt = "fff0c4",
  br = "ae6527",
  cu = "794019",
  navy = "101a39m";
const purple = ["9464ffg", "4228a1g", "26125dg", "d8baffg", "7144f5g", "392486g", "6745cag", "bb97ffg"];

function buildGeometry(kind) {
  let out = [],
    reverse = false;
  const part = (arr, col) => {
    if (reverse)
      for (let i = 0; i < arr.length; i += 3) {
        arr[i] *= -1;
        arr[i + 2] *= -1;
      }
    out.push({ arr, col });
  };
  function solid(shape, z, t, b, col, x = 0, y = 0, a = 0) {
    let e = Math.min(b, (t - z) * 0.47),
      g = new ExtrudeGeometry(shape, {
        depth: t - z - 2 * e,
        bevelEnabled: b > 0,
        bevelThickness: e,
        bevelSize: b,
        bevelSegments: b > 0.45 ? 2 : 1,
        curveSegments: 3,
      });
    if (a) g.rotateZ(a);
    g.translate(x, y, z + e);
    part(g.attributes.position.array, col);
    g.dispose();
  }

  function plate(p, z, t, b, c, hole) {
    let s = new Shape(p.map((q) => new Vector2(...q)));
    if (hole) s.holes.push(new Path(hole.map((q) => new Vector2(...q))));
    solid(s, z, t, b, c);
  }

  const disk = (r, z, t, b, c, x = 0, y = 0, n = 80) => plate(circ(r, n, x, y), z, t, b, c);
  const ring = (r, q, z, t, b, c, x = 0, y = 0, n = 96) => plate(circ(r, n, x, y), z, t, b, c, circ(q, n, x, y));
  const bar = (x, y, w, h, z, t, c, b = 0.12, a = 0) => plate(rect(x, y, w, h, 0, a), z, t, b, c);
  function face(a, b, c, col) {
    let n = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(n) > 1e-6) part(new Float32Array(n > 0 ? [...a, ...b, ...c] : [...a, ...c, ...b]), col);
  }
  function peak(p, z, top, cols) {
    p.forEach((u, i) => face([...u, z], [...p[(i + 1) % p.length], z], top, cols[i % cols.length]));
  }
  function jewel(x, y, w, h, z, d, colors, n = 8, edge = gold, a = 0) {
    let P = X(circ(1, n, 0, 0, a), w, x, y, 0, h),
      Q = X(circ(1, n, 0, 0, a + PI / n), w * 0.54, x, y, 0, h * 0.54);
    plate(P, z - 0.45, z + 0.8, Math.min(1, w * 0.12), edge);
    for (let i = 0; i < n; i++) {
      let j = (i + 1) % n,
        U = [...P[i], z + 0.78],
        V = [...P[j], z + 0.78],
        A = [...Q[i], z + d],
        B = [...Q[j], z + d];
      face(U, V, A, colors[i % colors.length]);
      face(A, B, V, colors[(i + 3) % colors.length]);
      face(A, B, [x, y, z + d * 1.18], colors[(i + 5) % colors.length]);
    }
  }
  function word(str, width, y, z, col, h = 1.3, b = 0.13, x = 0, space = 0.16, arc = 0) {
    let glyphs = Array.from(str).map((ch) => {
      if (ch === " ") return { w: 0.44 };
      let S = font.generateShapes(ch, 1),
        p = S.flatMap((s) => s.getPoints(4));
      let min = Math.min(...p.map((q) => q.x)),
        max = Math.max(...p.map((q) => q.x)),
        lo = Math.min(...p.map((q) => q.y)),
        hi = Math.max(...p.map((q) => q.y));
      return { ch, w: max - min, m: (max + min) / 2, v: (lo + hi) / 2 };
    });
    let size = width / (glyphs.reduce((s, g) => s + g.w, 0) + space * (glyphs.length - 1)),
      at = -width * 0.5;
    glyphs.forEach((g) => {
      let u = at + (g.w * size) / 2;
      at += (g.w + space) * size;
      if (!g.ch) return;
      let a = arc ? -u / arc : 0,
        tx = x + (arc ? -arc * sin(a) : u),
        ty = y + arc * (cos(a) - 1);
      solid(
        font.generateShapes(g.ch, size),
        z,
        z + h,
        b,
        col,
        tx - size * (g.m * cos(a) - g.v * sin(a)),
        ty - size * (g.m * sin(a) + g.v * cos(a)),
        a,
      );
    });
  }
  function logo(w, y, z, col, accent, x = 0) {
    let a = w / 512;
    [
      [
        [0, 0],
        [125, 0],
        [125, 216],
        [408, 216],
        [344, 328],
        [125, 328],
        [125, 432],
        [312, 432],
        [248, 544],
        [0, 544],
      ],
      [
        [144, 0],
        [512, 0],
        [448, 112],
        [144, 112],
      ],
    ].forEach((p, i) =>
      plate(
        p.map(([u, v]) => [(u - 225) * a + x, (272 - v) * a + y]),
        z,
        z + w * 0.093,
        w * 0.012,
        i ? accent : col,
      ),
    );
  }
  function bolt(x, y, z, c = si, r = 1.75) {
    disk(r * 1.38, z - 0.4, z + 0.34, 0.17, ink, x, y, 12);
    peak(circ(r, 10, x, y), z + 0.33, [x, y, z + 1.36], [c]);
  }
  function rays(x, y, n, r1, r2, z, c1, c2) {
    for (let i = 0; i < n; i++) {
      let d = (PI * 2) / n,
        a = i * d;
      const v = (r, t, h) => [x + r * sin(a + t), y + r * cos(a + t), h];
      let A = v(r1, 0, z),
        B = v(r2, 0, z),
        C = v(r2, d * 0.47, z + 1.85),
        D = v(r2, d, z),
        E = v(r1, d, z),
        F = v(r1, d * 0.47, z + 0.52);
      face(A, B, C, c1);
      face(A, C, F, c1);
      face(F, C, D, c2);
      face(F, D, E, c2);
    }
  }
  function wreath(y, r, z, sweep, n, c, p, t) {
    for (let s of LR)
      for (let i = 0; i < n; i++) {
        let a = (180 - sweep[0] - (i * (sweep[1] - sweep[0])) / (n - 1)) * R;
        let pt = (u, v) => [s * ((r + u) * sin(a) - v * cos(a)), y + (r + u) * cos(a) + v * sin(a)];
        for (let m of LR) {
          let P = [pt(0, -5), pt(m * 4, -1), pt(m * 5.7, 6.8), pt(m * 1.2, 3.1)];
          plate(P, z - 0.35, z + 0.54, 0.14, c);
          peak(P, z + 0.53, [...pt(m * 2.6, 0.7), z + 2.84], [t, c, p, c]);
        }
      }
  }
  // A3 绿玩。票根、箭头、条码、背面绿星分层建模。
  function ticketBadge() {
    let p = mir([
      [88, 62],
      [98, 52],
      [98, 13],
      ...range(11, (i) => [98 - 12 * sin((i * PI) / 10), 12 * cos((i * PI) / 10)]),
      [98, -13],
      [98, -52],
      [88, -62],
    ]);
    let hole = mir([
      [79, 52],
      [88, 43],
      [88, 20],
      ...range(11, (i) => [91 - 16 * sin((i * PI) / 10), 18 * cos((i * PI) / 10)]),
      [88, -20],
      [88, -43],
      [79, -52],
    ]);
    plate(p, -7, 7, 2.4, st);
    for (let b of [false, true]) {
      reverse = b;
      plate(p, 6.8, 9, 0.8, si);
      plate(hole, 8.9, 10, 0.77, deep);
      let x = b ? -1 : 1;
      for (let j = -6; j <= 6; j++) bar(x * 46, j * 7, 1.3, 3.6, 10, 10.8, si);
      for (let s of LR) for (let t of LR) bolt(85 * s, 49 * t, 9, wh, 1.8);
      if (!b) {
        for (let j = 0; j < 3; j++) {
          let X0 = -73 + 30 * j,
            P = X(
              [
                [0, 25],
                [18, 25],
                [38, 0],
                [18, -25],
                [0, -25],
                [18, 0],
              ],
              1,
              X0,
            );
          plate(P, 10, 14, 1, st);
          plate(P, 13, 16, 0.46, [em, teal, si][j]);
          let cols = [
            [teal, em, jade, pine],
            [mint, teal, em, jade],
            [wh, si, st, si],
          ][j];
          for (let k of [0, 1]) {
            let sub = k ? [P[2], P[3], P[4], P[5]] : [P[0], P[1], P[2], P[5]];
            peak(sub, 16, [X0 + 19, k ? -12 : 12, 21], cols);
          }
        }
        word("EVO CUP", 54, 38, 10, wh, 1.38, 0.12, -30, 0.2);
        word("OPEN PASS", 72, -38, 10, ice, 1.38, 0.12, -19, 0.21);
        for (let j = 0; j < 3; j++) bar(10 + j * 7, 38, 3.4, 8, 10, 11, teal, 0.15, -0.48);
        bar(-19, 30, 98, 0.68, 10, 10.64, em);
        bar(-19, -30, 98, 0.68, 10, 10.64, em);
        logo(17, 32, 10, wh, mint, 65);
        for (let i = 0; i < 18; i++)
          bar(
            64,
            12 - i * 3.02,
            i % 4 ? 17 : 19,
            [0.65, 1.44, 2, 0.66, 0.8][i % 5],
            10,
            10.74,
            i % 3 ? si : wh,
            0.05,
          );
      } else {
        word("EVO CUP", 74, 30, 10, si, 1.4, 0.14, 15);
        word("FAIR PLAY", 99, -1, 10, ice, 1.7, 0.16, 15);
        bar(15, -17, 94, 0.85, 10, 11, st);
        word("VERIFIED", 62, -30, 10, si, 1.1, 0.11, 15, 0.23);
        for (let i = -2; i <= 2; i++) peak(X(star(6.8, 3.5), 1, -63, i * 17), 10, [-63, i * 17, 13], [teal, mint]);
      }
    }
  }
  // B1 曜金星芒。放射纹、紫晶、金星与铭牌有各自的高度。
  function nova() {
    let p = star(100, 64, 8);
    plate(p, -5, 6, 1.8, br);
    disk(73, -7, 8, 1.3, au);
    for (let b of [false, true]) {
      reverse = b;
      for (let j = 0; j < 8; j++) {
        let a = (j * PI) / 4;
        let ray = X(
          [
            [-20, 63],
            [0, 100],
            [20, 63],
            [0, 57],
          ],
          1,
          0,
          0,
          a,
        );
        peak(ray, 6, [-sin(a) * 79, cos(a) * 79, b ? 9.6 : 12.6], [lt, br, cu, au]);
        let tip = X(
          [
            [0, 67],
            [-7, 72],
            [0, 91],
            [7, 72],
          ],
          1,
          0,
          0,
          a + PI / 8,
        );
        plate(tip, -0.55, 4, 0.65, br);
        peak(tip, 4, [-sin(a + PI / 8) * 75, cos(a + PI / 8) * 75, 9], [au, lt, br, cu]);
      }
      disk(66, 6.5, 10, 0.7, navy);
      ring(68, 65, 7, 11, 0.52, gold);
      for (let i = 0; i < 64; i++) {
        let a = (PI * i) / 32;
        if (i % 8 !== 0)
          peak(circ(1.14, 7, 62.6 * sin(a), 62.6 * cos(a)), 10, [62.6 * sin(a), 62.6 * cos(a), 11.6], [gold]);
      }
      if (!b) {
        rays(0, 0, 64, 8, 59, 10, br, cu);
        ring(60, 59, 10, 12, 0.27, au);
        let s = star(68, 33);
        plate(s, 11.6, 13, 1.6, cu);
        plate(s, 12.7, 15.5, 1, gold);
        peak(s, 15.43, [0, 0, 34], [au, lt, br, gold, br, au, cu, gold, br, lt]);
        jewel(0, 0, 36.5, 36.5, 24.5, 6.4, purple, 12, gold);
        let sl = rect(0, 0, 100, 32, 7);
        plate(sl, 20.3, 31, 1.1, br);
        plate(sl, 30.8, 33, 0.7, gold);
        plate(rect(0, 0, 95, 27, 5), 32.8, 34, 0.3, navy);
        word("MVP", 71, 0, 34, lt, 3.1, 0.46, 0, 0.21);
        for (let s of LR) jewel(43 * s, 0, 2.1, 3, 34, 1.4, purple, 4, gold);
      } else {
        ring(43, 41, 10, 12, 0.5, au);
        word("EVO CUP", 76, 52, 10, gold, 1.55, 0.13, 0, 0.24, 52);
        word("MVP", 40, -52, 10, lt, 1.5, 0.14, 0, 0.19, -52);
        wreath(0, 52, 10, [38, 122], 7, au, lt, br);
        peak(star(39, 19), 10, [0, 0, 16], [br, au, cu, gold]);
        disk(18, 14, 16, 0.65, navy);
        ring(18, 17.1, 16, 17, 0.21, au);
        logo(21, 0, 16, lt, gold);
      }
    }
  }
  // 逐日金翼。正面为金鹰与日轮，背面为 Evo Cup 奖杯和赛点制冠军铭牌。
  function sunbird() {
    const gold = "f2ac4f",
      honey = "ffd477",
      light = "fff1b6",
      copper = "c17030",
      bronze = "834320",
      white = "f7ffff";
    const side = (s, p) => p.map(([x, y]) => [s * x, y]);
    function facet(p, z, h, tip, colors, metal = copper, b = 0.48) {
      plate(p, z, h, b, metal);
      peak(p, h - 0.01, tip, colors);
    }
    function insignia(scale, y0, z, body, accent) {
      // Evo Cup 原版奖杯标志
      const mark = [
        [
          [280.2, 648.4],
          [280.2, 539.3],
          [464.3, 539.3],
          [464.3, 300.6],
          [559.7, 355.2],
          [559.7, 539.3],
          [648.4, 539.3],
          [648.4, 382.5],
          [743.8, 437],
          [743.8, 648.4],
        ],
        [
          [280.2, 539.3],
          [280.2, 212],
          [375.6, 266.5],
          [375.6, 539.3],
        ],
        [
          [464.3, 645],
          [559.7, 645],
          [559.7, 726.8],
          [464.3, 726.8],
        ],
        [
          [382.5, 723.4],
          [641.5, 723.4],
          [692.2, 812],
          [331.8, 812],
        ],
      ];
      mark.forEach((p, i) =>
        plate(
          p.map(([x, y]) => [(x - 512) * scale, (512 - y) * scale + y0]),
          z,
          z + 3.5,
          0.31,
          i === 1 ? accent : body,
        ),
      );
    }

    const turquoise = "1edad3g",
      mint = "6bfadbg",
      jade = "00ad93g",
      azur = "007679g",
      kelp = "004451e",
      pine = "062c31m",
      blackjade = "061b21m",
      sand = "ffd782",
      topaz = "ff950eg",
      ivory = "ffffe7",
      bronzig = "ae6327";
    const lagoon = [mint, turquoise, "00957bg", "007677g", "09ccb4g", "267375g", "c0ffe9g", "07bc93g"];
    // 日轮在双翼之间升起
    disk(37.5, -4.8, 8, 0.87, copper, 0, 48, 112);
    for (const back of [false, true]) {
      reverse = back;
      ring(37.3, 34.5, 4, 9, 0.53, light, 0, 48);
      disk(34.4, 4, 8, 0.56, bronze, 0, 48);
      rays(0, 48, 42, 4, 33.8, 8, topaz, "ffce4ag");
      disk(23.7, 9.5, 11, 0.42, honey, 0, 48);
      ring(23.5, 22.1, 10, 11.64, 0.26, light, 0, 48);
      disk(21.5, 10, 11.5, 0.34, back ? blackjade : topaz, 0, 48);
      if (!back) {
        for (let j = 0; j < 6; j++) {
          const y = j * 3.65,
            w = 2 * Math.sqrt(21.3 ** 2 - (y + 0.9) ** 2);
          bar(0, 48 + y, w, 2.15 - 0.2 * j, 11.45, 11.93, j < 4 ? "ffe998g" : "ffdf62g", 0.06);
        }
      }
      for (let i = -5; i <= 5; i++) {
        const a = i * 15 * R;
        const p = X(
          [
            [0, i === 0 ? 54 : i % 2 ? 43 : 48],
            [3.5, 37],
            [0, 33],
            [-3.5, 37],
          ],
          1,
          0,
          48,
          -a,
        );
        facet(p, -0.5, 4.2, [40 * sin(a), 48 + 40 * cos(a), 8.3], [light, gold, copper, honey], gold, 0.35);
      }
    }
    reverse = false;
    const shield = mir([
      [0, 32],
      [58, 9],
      [44, -33],
      [0, -80],
    ]);
    const tail = mir([
      [0, -18],
      [23, -49],
      [0, -98],
    ]);
    plate(shield, -6.8, 8, 0.95, bronze);
    plate(shield, 7, 9, 0.42, pine);
    plate(tail, -6, 11, 0.81, gold);
    const feathers = [
      [
        [
          [12, 5],
          [57, 56],
          [97, 79],
          [78, 37],
          [36, 9],
        ],
        [57, 38],
      ],
      [
        [
          [16, -6],
          [68, 31],
          [101, 43],
          [80, 12],
          [43, -7],
        ],
        [64, 13],
      ],
      [
        [
          [19, -18],
          [65, 6],
          [96, 12],
          [75, -13],
          [43, -25],
        ],
        [63, -9],
      ],
      [
        [
          [17, -29],
          [55, -17],
          [84, -15],
          [63, -37],
          [35, -44],
        ],
        [52, -29],
      ],
      [
        [
          [14, -39],
          [41, -36],
          [64, -42],
          [41, -55],
          [20, -61],
        ],
        [36, -47],
      ],
    ];
    for (const s of LR) {
      const S = (p) => side(s, p);
      const tailSide = S([
        [11, -22],
        [39, -42],
        [35, -69],
        [10, -50],
      ]);
      facet(tailSide, -4, 10, [s * 29, -47, 15], [gold, light, copper, gold], gold);
      facet(
        S([
          [10, -27],
          [37, -44],
          [34, -64],
          [11, -49],
        ]),
        9.5,
        12,
        [s * 26, -46, 14.5],
        [mint, jade, kelp, azur],
        bronze,
      );
      for (let i = 0; i < feathers.length; i++) {
        const [p, pt] = feathers[i],
          z = 10 + i * 0.72,
          top = [s * pt[0], pt[1], z + 6.8];
        const outline = S(p);
        plate(outline, -5.2, 7, 0.98, bronzig);
        facet(outline, 6, z, top, [gold, light, honey, bronzig, copper], gold, 0.45);
        const inlay = p.map(([x, y], j) => [
          s * (pt[0] + (x - pt[0]) * (j === 2 ? 0.82 : 0.86)),
          pt[1] + (y - pt[1]) * (j === 2 ? 0.82 : 0.8),
        ]);
        facet(
          inlay,
          z - 0.1,
          z + 1.6,
          [s * pt[0], pt[1], z + 7.9],
          i === 0
            ? [light, ivory, gold, copper, bronze]
            : i % 2
              ? [jade, mint, azur, kelp, azur]
              : [turquoise, mint, jade, azur, kelp],
          i ? "035958e" : copper,
          0.27,
        );
        reverse = true;
        facet(outline, 4.6, 6.4, [s * pt[0], pt[1], 9], [gold, honey, copper, bronze, copper], gold, 0.45);
        const inset = p.map(([x, y]) => [s * (pt[0] + (x - pt[0]) * 0.78), pt[1] + (y - pt[1]) * 0.77]);
        facet(inset, 6, 7.1, [s * pt[0], pt[1], 9.85], [pine, kelp, pine, blackjade, pine], bronze, 0.24);
        reverse = false;
      }
      const inner = [
        [
          [
            [5, 0],
            [41, 40],
            [68, 54],
            [48, 23],
            [20, -3],
          ],
          [36, 20],
        ],
        [
          [
            [7, -12],
            [36, 17],
            [67, 31],
            [47, 5],
            [24, -14],
          ],
          [34, 3],
        ],
        [
          [
            [8, -24],
            [34, 1],
            [62, 10],
            [43, -13],
            [18, -29],
          ],
          [31, -11],
        ],
        [
          [
            [6, -39],
            [30, -17],
            [52, -11],
            [32, -34],
            [12, -47],
          ],
          [25, -27],
        ],
      ];
      for (const [i, [p, pt]] of inner.entries()) {
        const h = 15 + i;
        plate(S(p), 9, h + 0.5, 0.72, blackjade);
        facet(S(p), h, h + 1.3, [s * pt[0], pt[1], h + 6], [light, ivory, sand, copper, gold], gold, 0.26);
      }
    }
    facet(
      mir([
        [0, -26],
        [18, -53],
        [0, -92],
      ]),
      10,
      15,
      [0, -54, 23],
      [turquoise, kelp, jade, mint],
      pine,
      0.45,
    );
    facet(
      mir([
        [0, -38],
        [9, -55],
        [0, -80],
      ]),
      13,
      19,
      [0, -59, 22],
      [light, copper, gold, ivory],
      gold,
    );
    const torso = mir([
      [0, 26],
      [33, 9],
      [21, -26],
      [0, -59],
    ]);
    plate(torso, 12, 22, 0.96, bronze);
    plate(torso, 21, 23, 0.51, blackjade);
    for (const s of LR) {
      const S = (p) => side(s, p);
      facet(
        S([
          [0, -17],
          [28, 2],
          [20, -27],
          [0, -55],
        ]),
        21,
        23.5,
        [s * 11, -25, 29],
        [gold, honey, copper, bronze],
        gold,
      );
      facet(
        S([
          [0, 21],
          [32, 13],
          [24, -9],
          [0, -32],
        ]),
        22,
        25,
        [s * 16, 0, 30],
        [light, honey, gold, copper],
        gold,
      );
    }
    // 白羽、侧首、鹰喙
    const neck = [
      [-26, 33],
      [-8, 46],
      [9, 46],
      [20, 37],
      [11, 24],
      [12, 15],
      [22, 5],
      [0, -11],
      [-30, 8],
      [-17, 26],
    ];
    plate(neck, 15, 26, 1, bronze);
    facet(neck, 25, 28, [0, 27, 35], [ivory, white, light, gold, copper, light, honey, gold, sand, white], light);
    facet(
      [
        [-27, 8],
        [-12, 27],
        [11, 32],
        [5, 15],
        [15, 8],
        [0, -7],
      ],
      27,
      30.3,
      [-8, 13, 35.6],
      [white, ivory, honey, light, ivory, light],
      light,
    );
    facet(
      [
        [-24, 32],
        [-6, 46],
        [10, 46],
        [22, 36],
        [9, 30],
        [-6, 31],
      ],
      27,
      30,
      [-1, 39, 35],
      [light, white, ivory, sand, bronzig, light],
      light,
    );
    plate(
      [
        [-7, 37],
        [15, 38],
        [21, 35],
        [6, 28],
      ],
      30,
      35.5,
      0.23,
      blackjade,
    );
    facet(
      [
        [2, 35],
        [13, 36],
        [8, 32],
        [5, 32],
      ],
      35,
      36,
      [7, 34, 37],
      [ivory, white, topaz, honey],
      topaz,
      0.14,
    );
    plate(
      [
        [9, 28],
        [26, 25],
        [19, 14],
        [10, 13],
      ],
      8.5,
      22,
      0.28,
      blackjade,
    );
    facet(
      [
        [17, 36],
        [31, 30],
        [32, 19],
        [25, 24],
        [8, 25],
      ],
      24,
      32,
      [22, 29, 37],
      [honey, gold, copper, bronze, topaz],
      gold,
    );
    // 鸟胸的绿松石
    facet(
      mir([
        [0, 1],
        [17, -16],
        [0, -43],
      ]),
      24,
      30.1,
      [0, -19, 30.8],
      [light, gold, copper, honey],
      honey,
      0.51,
    );
    jewel(0, -18, 11.2, 17.5, 31, 5.3, lagoon, 6, blackjade);
    reverse = true;
    plate(shield, 6, 10, 0.42, gold);
    plate(X(shield, 0.93), 9, 11, 0.3, blackjade);
    plate(X(shield, 0.86), 10, 12, 0.36, kelp);
    plate(X(shield, 0.84), 11, 12.6, 0.2, blackjade);
    insignia(0.046, 48, 11.4, honey, mint);
    for (const s of LR) {
      const S = (p) => side(s, p);
      facet(
        S([
          [0, -64],
          [15, -54],
          [0, -96],
        ]),
        5.5,
        7,
        [s * 6, -69, 10],
        [gold, copper, honey],
        gold,
        0.45,
      );
    }
    word("EVO CUP", 54, 6, 12.4, light, 1.5, 0.09, 0, 0.22);
    bar(0, -2, 68, 0.61, 12.4, 13.5, gold);
    word("MATCH POINT", 69, -10, 12.45, sand, 1.65, 0.09, 0, 0.18);
    word("CHAMPION", 56, -21, 12.45, light, 1.65, 0.09, 0, 0.2);
    jewel(0, -43, 7.4, 11.5, 12.55, 4.2, lagoon, 4, gold);
  }
  if (kind === "green") ticketBadge();
  else if (kind === "sunbird") sunbird();
  else nova();
  return out;
}
// 灯光与材质沿用终稿。frontZ、backZ 分别记录正反面的高度，用于计算浮雕遮挡。
const VS = `
attribute vec3 pos,nor;
attribute vec4 color;
uniform vec4 orientation;
uniform float size,mode;
varying vec3 vP,vN,vV;
varying vec4 finish;
void main(){
 float c=orientation.x,s=orientation.y,a=orientation.z,b=orientation.w;
 mat3 rot=mat3(c,s*b,-s*a,0.,a,b,s,-c*b,c*a);
 vec3 p=rot*pos;
 vP=pos;vN=rot*nor;vV=vec3(0.,0.,615.)-p;finish=color;
 if(mode!=0.)gl_Position=vec4(pos.xy/128.,-pos.z*mode/128.,1.);
 else gl_Position=vec4(p.xy/size,-p.z/200.,1.-p.z/615.);
}`;
const FS = `
precision highp float;
varying vec3 vP,vN,vV;
varying vec4 finish;
uniform sampler2D frontZ,backZ;
uniform float backGain;
uniform float mode;
float bell(float s,float k){s/=k;return exp(-s*s);}
float noise(vec2 p){
 vec3 q=fract(p.xyx*vec3(.1071,.119,.1099));
 q+=dot(q,q.zxy+17.1);
 return fract((q.x+q.z)*q.y)-.5;
}
float above(vec2 offset,float z){
 vec2 uv=(vP.xy+offset)/256.+.5;
 float t=(vP.z>=0.?texture2D(frontZ,uv).r:texture2D(backZ,uv).r)*48.;
 return smoothstep(.45,2.5+length(offset)*.63,t-z);
}
void main(){
 if(mode!=0.){gl_FragColor=vec4(vec3(mode*vP.z/48.),1.);return;}
 vec3 N=normalize(vN),V=normalize(vV);
 if(dot(N,V)<0.)N=-N;
 vec3 D=reflect(-V,N);
 float f=finish.w, z=abs(vP.z);
 vec3 base=finish.rgb;
 vec2 pat=vP.xy+vP.z*.35;
 float grain=noise(floor(pat*7.1));
 float brushed=noise(floor(vec2(pat.x*.05,pat.y*6.+pat.x*.65)));
 float dust=grain*.092+brushed*.07;
 float x=D.x,y=D.y;
 float u=.8*y-.6*x+dust*.135, v=.8*x+.6*y;
 float t=(vP.y*.83-vP.x*.59)*.022+.8*u;
 float wash=.48+.35*cos(2.65*t+.1)+.17*sin(4.95*t-1.7);
 float panel=.55*bell(u-.48,.28)+.41*bell(u+.48,.16)+.68*bell(v+.62,.19)+.39*bell(v-.7,.15)+.16*bell(v,.34);
 float strip=.57*bell(u-.34,.065)+.59*bell(v+.75,.064)+.64*bell(u+.81,.055)+.45*bell(v-.94,.04)+.27*bell(y-.91,.09);
 float key=max(0.,dot(N,normalize(vec3(-.36,.63,.72))));
 float edge=pow(1.-max(dot(N,V),.0),3.);
 float m=.23+wash*.44+.65*panel+.8*strip+key*.15+dust;
 vec3 hue=mix(vec3(.91,.98,1.08),vec3(1.06,1.,.91),smoothstep(-.6,.65,x));
 vec3 C=base*hue*m*(.78+.32*key);
 C+=max(.0,m-1.05)*mix(base,vec3(1.),.54)*.62+edge*vec3(.18,.21,.26);
 if(f<.5)C=base*(.52+.39*wash+.22*panel+.21*key+dust)+.013*grain+.055*edge;
 if(f>1.5)C=base*(.58+.28*wash+.23*key+.28*panel)+.13*strip+.07*edge;
 if(f>2.5)C=base*(.62+.36*wash+.32*panel+.12*key)+pow(strip,2.)*.45+.07*edge;
 vec2 q=vec2(1.,.0);
 float occ=0.;
 for(int i=0;i<6;i++){
    occ+=above(q*1.65,z)*.066+above(q*4.2,z)*.052+above(q*9.,z)*.028;
    q=mat2(.5,.8660254,-.8660254,.5)*q;
 }
 float shade=above(vec2(-2.,3.5),z)*.14+above(vec2(-3.5,6.),z)*.1;
 C*=1.-min(.68,occ*.67+shade);
 if(vP.z < -8.6 && f > .5) C*=backGain;
 gl_FragColor=vec4(C,1.);
}`;
function pack(model) {
  let d = new Float32Array(model.reduce((t, m) => t + (m.arr.length / 3) * 10, 0)),
    offset = 0;
  for (let { arr: p, col } of model) {
    let c = [0, 2, 4].map((i) => parseInt(col.slice(i, i + 2), 16) / 255);
    c.push({ g: 3, m: 0, e: 2 }[col[6]] ?? 1);
    for (let i = 0; i < p.length; i += 9) {
      let x = p[i + 3] - p[i],
        y = p[i + 4] - p[i + 1],
        z = p[i + 5] - p[i + 2],
        u = p[i + 6] - p[i],
        v = p[i + 7] - p[i + 1],
        w = p[i + 8] - p[i + 2];
      let a = y * w - z * v,
        b = z * u - x * w,
        h = x * v - y * u,
        l = Math.hypot(a, b, h);
      if (l < 1e-6) continue;
      for (let j = i; j < i + 9; j += 3) {
        d[offset++] = p[j];
        d[offset++] = p[j + 1];
        d[offset++] = p[j + 2];
        d[offset++] = a / l;
        d[offset++] = b / l;
        d[offset++] = h / l;
        d.set(c, offset);
        offset += 4;
      }
    }
  }
  return d.subarray(0, offset);
}

export function createCommunityRenderer(canvas, kind) {
  const g = canvas.getContext("webgl", { antialias: true, alpha: true });
  if (!g) throw new Error("WebGL 不可用");
  const program = g.createProgram();
  const buffer = g.createBuffer();
  const maps = [];
  function dispose() {
    maps.forEach((t) => g.deleteTexture(t));
    g.deleteBuffer(buffer);
    g.useProgram(null);
    g.deleteProgram(program);
    g.getExtension("WEBGL_lose_context")?.loseContext();
  }
  function link(type, source) {
    const shader = g.createShader(type);
    g.shaderSource(shader, source);
    g.compileShader(shader);
    g.attachShader(program, shader);
    g.deleteShader(shader);
    if (!g.getShaderParameter(shader, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(shader));
  }
  function resize(n) {
    if (canvas.width !== n || canvas.height !== n) canvas.width = canvas.height = n;
    g.viewport(0, 0, n, n);
    g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT);
  }
  try {
    link(g.VERTEX_SHADER, VS);
    link(g.FRAGMENT_SHADER, FS);
    g.linkProgram(program);
    if (!g.getProgramParameter(program, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(program));
    g.useProgram(program);
    g.enable(g.DEPTH_TEST);
    g.clearColor(0, 0, 0, 0);
    const uniform = (name) => g.getUniformLocation(program, name);
    const mode = uniform("mode"),
      orientation = uniform("orientation");
    const data = pack(buildGeometry(kind)),
      count = data.length / 10;
    g.bindBuffer(g.ARRAY_BUFFER, buffer);
    g.bufferData(g.ARRAY_BUFFER, data, g.STATIC_DRAW);
    for (const [name, components, offset] of [
      ["pos", 3, 0],
      ["nor", 3, 12],
      ["color", 4, 24],
    ]) {
      const location = g.getAttribLocation(program, name);
      g.enableVertexAttribArray(location);
      g.vertexAttribPointer(location, components, g.FLOAT, false, 40, offset);
    }
    // 同一勋章的高度图只需生成一次，转动时只更新朝向。
    for (const [index, name] of ["frontZ", "backZ"].entries()) {
      g.uniform1i(uniform(name), index);
      g.activeTexture(g.TEXTURE0 + index);
      const texture = g.createTexture();
      maps.push(texture);
      g.bindTexture(g.TEXTURE_2D, texture);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
      g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, 1, 1, 0, g.RGBA, g.UNSIGNED_BYTE, null);
    }
    for (let index = 0; index < 2; index++) {
      resize(768);
      g.uniform1f(mode, index ? -1 : 1);
      g.drawArrays(g.TRIANGLES, 0, count);
      g.activeTexture(g.TEXTURE0 + index);
      g.copyTexImage2D(g.TEXTURE_2D, 0, g.RGBA, 0, 0, 768, 768, 0);
    }
    g.uniform1f(mode, 0);
    g.uniform1f(uniform("backGain"), kind === "sunbird" ? 1.14 : 1);
    g.uniform1f(uniform("size"), kind === "green" ? 116 : kind === "sunbird" ? 111 : 113);
    return {
      draw(yaw, tilt) {
        const size = Math.round(Math.min(1420, canvas.clientWidth * Math.min(2.25, window.devicePixelRatio + 0.3)));
        if (!size) return;
        resize(size);
        g.uniform4f(orientation, cos(yaw * R), sin(yaw * R), cos(tilt * R), sin(tilt * R));
        g.drawArrays(g.TRIANGLES, 0, count);
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
