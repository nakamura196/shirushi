import { describe, expect, it } from "vitest";
import { decodeKaoOutput, type LetterboxMeta } from "./kao";

/**
 * 花押モデル (YOLOv5) の出力は [1, N, 6] = (cx, cy, w, h, obj, cls) で、
 * 文字モデル (YOLOv11) の [1, 5, N] = (cx, cy, w, h, score) とは並びが違う。
 *
 * 取り違えても例外にはならず「動くけれど座標がでたらめ」になるだけなので、
 * ここで並びと score の合成 (obj × cls) を固定しておく。
 */

/** (cx, cy, w, h, obj, cls) の並びで N アンカー分を詰める。 */
function pack(rows: number[][]): { data: Float32Array; dims: number[] } {
  return { data: Float32Array.from(rows.flat()), dims: [1, rows.length, 6] };
}

const meta: LetterboxMeta = { scale: 2, padLeft: 10, padTop: 20 };

describe("decodeKaoOutput (YOLOv5 レイアウト)", () => {
  it("letterbox 座標を元画像座標に戻す", () => {
    const { data, dims } = pack([[110, 70, 20, 10, 0.9, 0.8]]);
    const boxes = decodeKaoOutput(data, dims, meta, 100, 50, 0.25);

    expect(boxes).toHaveLength(1);
    // x1 = (110 - 20/2 - 10) / 2 = 45,  y1 = (70 - 10/2 - 20) / 2 = 22.5
    expect(boxes[0].xyxy).toEqual([45, 22.5, 55, 27.5]);
  });

  it("score は obj × cls で、しきい値未満は落とす", () => {
    const { data, dims } = pack([
      [110, 70, 20, 10, 0.9, 0.8], // 0.72 → 残る
      [110, 70, 20, 10, 0.5, 0.4], // 0.20 → 落ちる
    ]);
    const boxes = decodeKaoOutput(data, dims, meta, 100, 50, 0.25);

    expect(boxes).toHaveLength(1);
    expect(boxes[0].conf).toBeCloseTo(0.72, 6);
  });

  it("obj が高くても cls が低ければ落ちる (obj だけ見ていないこと)", () => {
    const { data, dims } = pack([[110, 70, 20, 10, 0.99, 0.1]]); // 0.099
    expect(decodeKaoOutput(data, dims, meta, 100, 50, 0.25)).toHaveLength(0);
  });

  it("コマ外にはみ出した矩形はクリップし、面積が無くなったら捨てる", () => {
    const { data, dims } = pack([
      [30, 40, 40, 40, 1, 1], // 左上に大きくはみ出す → クリップされて残る
      [0, 0, 4, 4, 1, 1], // 完全に pad の中 → 面積 0 で捨てる
    ]);
    const boxes = decodeKaoOutput(data, dims, meta, 100, 50, 0.25);

    expect(boxes).toHaveLength(1);
    expect(boxes[0].xyxy[0]).toBe(0); // 負にならずクリップされている
    expect(boxes[0].xyxy[1]).toBe(0);
  });

  it("v11 の [1,5,N] として読むと違う結果になる (取り違え検知)", () => {
    // 同じバッファを v5 として読めば 1 件。並びを取り違えれば座標が合わない。
    const { data, dims } = pack([
      [110, 70, 20, 10, 0.9, 0.8],
      [300, 200, 20, 10, 0.9, 0.9],
    ]);
    const v5 = decodeKaoOutput(data, dims, meta, 1000, 1000, 0.25);
    expect(v5).toHaveLength(2);
    expect(v5[0].xyxy).toEqual([45, 22.5, 55, 27.5]);
    // v11 の並びなら先頭 4 要素が全アンカーの cx になるので、この値は出てこない
    expect(v5[1].xyxy).not.toEqual(v5[0].xyxy);
  });
});

/**
 * kaokore 顔検出 (nakamura196/yolov11x-kaokore-face) の出力は
 * [1, 5, N] = チャネル優先 (cx, cy, w, h, score) で、文字検出 (ort-yolo.ts) と
 * 同じ並び。ONNX メタデータで実測済み (input images [1,3,1280,1280],
 * output output0 [1,5,33600])。ここでは並びの取り違え検知と、v5 と同じ
 * クリップ挙動を固定する。
 */

/** (cx, cy, w, h, score) をチャネル優先で N アンカー分詰める。 */
function packV8(rows: number[][]): { data: Float32Array; dims: number[] } {
  const ch = 5;
  const n = rows.length;
  const data = new Float32Array(ch * n);
  rows.forEach((row, i) => {
    for (let c = 0; c < ch; c++) data[c * n + i] = row[c];
  });
  return { data, dims: [1, ch, n] };
}

describe("decodeKaoOutput (v8 レイアウト, kaokore 顔検出)", () => {
  it("letterbox 座標を元画像座標に戻す (v5 と同じ式)", () => {
    const { data, dims } = packV8([[110, 70, 20, 10, 0.9]]);
    const boxes = decodeKaoOutput(data, dims, meta, 100, 50, 0.25, "v8");

    expect(boxes).toHaveLength(1);
    // x1 = (110 - 20/2 - 10) / 2 = 45,  y1 = (70 - 10/2 - 20) / 2 = 22.5
    expect(boxes[0].xyxy).toEqual([45, 22.5, 55, 27.5]);
    expect(boxes[0].conf).toBeCloseTo(0.9, 6);
  });

  it("score (1本) がしきい値未満なら落とす", () => {
    const { data, dims } = packV8([
      [110, 70, 20, 10, 0.9], // 残る
      [110, 70, 20, 10, 0.1], // 落ちる
    ]);
    const boxes = decodeKaoOutput(data, dims, meta, 100, 50, 0.25, "v8");
    expect(boxes).toHaveLength(1);
    expect(boxes[0].conf).toBeCloseTo(0.9, 6);
  });

  it("コマ外にはみ出した矩形はクリップし、面積が無くなったら捨てる", () => {
    const { data, dims } = packV8([
      [30, 40, 40, 40, 1], // 左上に大きくはみ出す → クリップされて残る
      [0, 0, 4, 4, 1], // 完全に pad の中 → 面積 0 で捨てる
    ]);
    const boxes = decodeKaoOutput(data, dims, meta, 100, 50, 0.25, "v8");

    expect(boxes).toHaveLength(1);
    expect(boxes[0].xyxy[0]).toBe(0);
    expect(boxes[0].xyxy[1]).toBe(0);
  });

  it("layout を省略すると v5 として読まれ、v8 データでは座標がでたらめになる (取り違え検知)", () => {
    // 2 アンカー分の v8 データを v5 (6ch) として読むと、並びがずれて別の box になる。
    const { data, dims } = packV8([
      [110, 70, 20, 10, 0.9],
      [300, 200, 15, 15, 0.8],
    ]);
    const asV8 = decodeKaoOutput(data, dims, meta, 1000, 1000, 0.25, "v8");
    const asV5default = decodeKaoOutput(data, dims, meta, 1000, 1000, 0.25); // layout 省略 = v5
    expect(asV8.length).toBeGreaterThan(0);
    expect(asV5default).not.toEqual(asV8);
  });
});
