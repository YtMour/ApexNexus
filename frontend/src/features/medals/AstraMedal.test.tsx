import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { MedalShowcase } from "./AstraMedal";
import type { Laurel } from "./laurel";

const win = (tournamentId: string): Laurel => ({
  tournamentId,
  tournamentTitle: "测试赛",
  teamName: "测试队",
  awardedAt: "2026-12-28T12:00:00Z",
});

describe("冠军勋章展柜", () => {
  it("只拿过桂冠时不显示逐日金翼，也兼容旧接口", () => {
    const html = renderToStaticMarkup(<MedalShowcase wins={[win("points")]} />);
    expect(html).toContain("「桂冠」");
    expect(html).not.toContain("逐日金翼");
    expect(renderToStaticMarkup(<MedalShowcase wins={[]} matchPoint={[]} />)).toBe("");
  });

  it("两种冠军独立计数，同一种只展示一枚", () => {
    const html = renderToStaticMarkup(
      <MedalShowcase
        wins={[win("regular-1"), win("regular-2")]}
        matchPoint={[win("mp-1"), win("mp-2")]}
        matchPointHidden={1}
        compact
      />,
    );
    expect(html.match(/<button/g)).toHaveLength(2);
    expect(html).toContain("「桂冠」详情和 3D 模型，共夺冠 2 次");
    expect(html).toContain("「逐日金翼」详情和 3D 模型，共夺冠 3 次");
    expect(html).toContain("×2");
    expect(html).toContain("×3");
  });

  it("只有密码赛冠军也能展示徽章，单冠不加角标", () => {
    const html = renderToStaticMarkup(<MedalShowcase matchPointHidden={1} />);
    expect(html).toContain("「逐日金翼」");
    expect(html).not.toContain("「桂冠」");
    expect(html).not.toContain("×1");
  });
});
