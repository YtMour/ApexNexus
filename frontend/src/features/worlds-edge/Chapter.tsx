import type { ReactNode } from "react";

/**
 * 杯赛章节骨架（波 P142.2）。
 *
 * 编号 + 左对齐标题 + 副题，aside 是可选的左侧说明栏——宽屏 sticky 跟着滚。
 * 之前每段一个居中 h2 配 1120 容器，1600 屏两侧各 240px 死白；照宣传册的
 * 分栏表改成两栏之后，标题落在左栏，内容吃满右边余量。
 *
 * 单独一个文件是因为 CupPanels 的赛程安排卡也要用，而 WorldsEdgeCup
 * 已经 import 了 CupPanels——放一起就成循环。
 */
export function Chapter({
  id,
  no,
  title,
  sub,
  aside,
  children,
}: {
  id: string;
  no: string;
  title: string;
  sub?: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} className={aside ? "chapter chapter--split" : "chapter"} tabIndex={-1}>
      <div className="chapter-aside">
        <div className="chapter-head">
          <span className="chapter-no" aria-hidden>
            {no}
          </span>
          <h2>{title}</h2>
          {sub && <p className="subline">{sub}</p>}
        </div>
        {aside && <div className="chapter-note">{aside}</div>}
      </div>
      <div className="chapter-body">{children}</div>
    </section>
  );
}
