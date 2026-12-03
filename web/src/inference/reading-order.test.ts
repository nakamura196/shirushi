import { describe, expect, it } from "vitest";
import { readingOrder, readingOrderByLines, centerInAnyLine } from "./reading-order";
import type { Box, LineBox } from "./types";

const box = (x1: number, y1: number, x2: number, y2: number): Box => ({
  xyxy: [x1, y1, x2, y2],
  conf: 1,
});

describe("readingOrder", () => {
  it("右列→左列・列内 上→下 に並べる", () => {
    // 左列(cx=100): A,B,C / 右列(cx=300): D,E
    const boxes = [
      box(90, 10, 110, 30), // 0 A
      box(90, 50, 110, 70), // 1 B
      box(90, 90, 110, 110), // 2 C
      box(290, 10, 310, 30), // 3 D
      box(290, 50, 310, 70), // 4 E
    ];
    expect(readingOrder(boxes)).toEqual([3, 4, 0, 1, 2]);
  });

  it("空配列は空を返す", () => {
    expect(readingOrder([])).toEqual([]);
  });

  it("1列なら上→下", () => {
    const boxes = [box(0, 100, 20, 120), box(0, 0, 20, 20), box(0, 50, 20, 70)];
    expect(readingOrder(boxes)).toEqual([1, 2, 0]);
  });
});

describe("centerInAnyLine", () => {
  const lines: LineBox[] = [
    { xyxy: [0, 0, 50, 200], conf: 1, classId: 1, className: "line_main" },
  ];
  it("行 bbox 内の中心は true", () => {
    expect(centerInAnyLine([10, 90, 40, 110], lines)).toBe(true);
  });
  it("行 bbox から大きく外れた中心は false", () => {
    expect(centerInAnyLine([500, 500, 540, 540], lines)).toBe(false);
  });
  it("行が無ければ false", () => {
    expect(centerInAnyLine([10, 10, 20, 20], [])).toBe(false);
  });
});

describe("readingOrderByLines", () => {
  it("行を右→左、行内 上→下 で並べる", () => {
    // 右の行(x 200-260) と 左の行(x 0-60)
    const lines: LineBox[] = [
      { xyxy: [0, 0, 60, 300], conf: 1, classId: 1, className: "line_main" },
      { xyxy: [200, 0, 260, 300], conf: 1, classId: 1, className: "line_main" },
    ];
    const boxes = [
      box(10, 100, 50, 140), // 0 左行・下
      box(10, 10, 50, 50), // 1 左行・上
      box(210, 10, 250, 50), // 2 右行・上
      box(210, 100, 250, 140), // 3 右行・下
    ];
    // 右行(2,3) → 左行(1,0)
    expect(readingOrderByLines(boxes, lines)).toEqual([2, 3, 1, 0]);
  });

  it("行が無ければ readingOrder にフォールバック", () => {
    const boxes = [box(0, 50, 20, 70), box(0, 0, 20, 20)];
    expect(readingOrderByLines(boxes, [])).toEqual(readingOrder(boxes));
  });
});
