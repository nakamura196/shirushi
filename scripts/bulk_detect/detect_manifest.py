#!/usr/bin/env python3
"""
IIIF マニフェストのコマをローカルで文字検出・単字認識し、
注記スタジオの IMPORT_FORMAT (jsonl, chars 層) を出力する。

**何のためか。** 画面の「文字を検出」は 1 コマずつしか動かない。史料 1 点が
数十〜数百コマあるとき、一括で検出してから CLI で登録するための道具。

**画面と同じ結果を出すこと** を最優先にしている。モデル・しきい値・前処理は
web/src/inference/ の既定値（config.ts の DEFAULT_SETTINGS）をそのまま写した:

    文字検出   yolov11x-komonjo-char  baseline（画像全体を 1280 に letterbox, 灰 114 パディング）
               conf 0.25, NMS iou 0.45, 最大 2000      … ort-yolo.ts / segment.ts
    行検出     NDL RTMDet 1024（黒パディング左上寄せ, BGR, mean/std, conf 0.3, 縦 2% 拡張）
               行の外の文字を除く (filterOutside)       … rtmdet.ts / reading-order.ts
    読み順     行ごとに右→左、行内で上→下              … reading-order.ts
    単字認識   metom-komonjo (ft)  128×128, CLIP 正規化 … metom.ts

画面との違いは 1 つだけ: 画面は原寸（9000px 級）を読むが、ここは IIIF で長辺
`--fetch-size` に縮めて取る。検出は 1280 に縮めて行うので結果は変わらない。
認識の切り出しだけ解像度が下がるので、既定は 3000px にしてある。

出力の座標は **原寸ピクセル**（マニフェストの canvas の width/height 基準）。
image_url / iiif_canvas_id は画面の IIIF 登録と同じ形にしてあるので、
画面から登録したコマと同じコマ ID になる（二重登録にならない）。

使い方:
    python3 -m venv .venv && source .venv/bin/activate
    pip install onnxruntime pillow numpy
    python3 scripts/bulk_detect/detect_manifest.py \
        --manifest 'https://clioapi.hi.u-tokyo.ac.jp/iiif/01/idata/T18/1/1//1/manifest' \
        --start 0 --count 3 --out /tmp/rekidai.jsonl

    # 登録は CLI で（docs/IMPORT_FORMAT.md）。先に書き込み行数を見積もること（--estimate の出力）
"""
from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.request
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image

HF = "https://huggingface.co/nakamura196/{repo}/resolve/main/{file}"
# web/src/inference/config.ts の版と揃える（画面とモデルが食い違わないように）
KOMONJO_VERSION = "e73-dyn-20260610"
METOM_FT_VERSION = "ft-20260610"
MODELS = {
    "detect": (HF.format(repo="yolov11x-komonjo-char", file="best.onnx") + f"?v={KOMONJO_VERSION}", f"komonjo-{KOMONJO_VERSION}.onnx"),
    "line": (HF.format(repo="yolov11x-codh-char", file="rtmdet-line.onnx"), "rtmdet-line.onnx"),
    "recog": (HF.format(repo="metom-komonjo-onnx", file="metom.onnx") + f"?v={METOM_FT_VERSION}", f"metom-{METOM_FT_VERSION}.onnx"),
    "labels": (HF.format(repo="metom-komonjo-onnx", file="metom-labels.json"), "metom-labels.json"),
}
DETECTOR_VERSION = f"yolov11x-komonjo-char@{KOMONJO_VERSION}"
RECOGNIZER_VERSION = f"metom-komonjo@{METOM_FT_VERSION}"

IMGSZ = 1280
DET_CONF, DET_IOU, MAX_DET = 0.25, 0.45, 2000
LINE_IN, LINE_CONF = 1024, 0.3
LINE_MEAN = np.array([103.53, 116.28, 123.675], dtype=np.float32)  # BGR
LINE_STD = np.array([57.375, 57.12, 58.395], dtype=np.float32)
REC_SIZE, REC_BATCH = 128, 32
CLIP_MEAN = np.array([0.48145466, 0.4578275, 0.40821073], dtype=np.float32)
CLIP_STD = np.array([0.26862954, 0.26130258, 0.27577711], dtype=np.float32)

UA = {"User-Agent": "shiryo-studio-bulk-detect/0.1"}


def fetch(url: str, dest: Path) -> Path:
    if not dest.exists():
        req = urllib.request.Request(url, headers=UA)
        with urllib.request.urlopen(req, timeout=300) as r:
            tmp = dest.with_suffix(dest.suffix + ".part")
            tmp.write_bytes(r.read())
            tmp.rename(dest)
    return dest


def get_json(url: str) -> dict:
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.load(r)


# --- マニフェスト --------------------------------------------------------------

def canvases_of(manifest: dict) -> list[dict]:
    """v2 / v3 の canvas を {id, label, width, height, service} に揃える。"""
    out = []
    if "sequences" in manifest:  # v2
        for c in manifest["sequences"][0]["canvases"]:
            res = c["images"][0]["resource"]
            svc = res.get("service") or {}
            if isinstance(svc, list):
                svc = svc[0]
            out.append({
                "id": c["@id"], "label": _label(c.get("label")),
                "width": int(c["width"]), "height": int(c["height"]),
                "service": (svc.get("@id") or svc.get("id") or "").rstrip("/"), "v3": False,
            })
    else:  # v3
        for c in manifest.get("items", []):
            body = c["items"][0]["items"][0]["body"]
            svc = body.get("service") or [{}]
            svc = svc[0] if isinstance(svc, list) else svc
            out.append({
                "id": c["id"], "label": _label(c.get("label")),
                "width": int(c["width"]), "height": int(c["height"]),
                "service": (svc.get("@id") or svc.get("id") or "").rstrip("/"), "v3": True,
            })
    return out


def _label(v) -> str:
    if isinstance(v, str):
        return v
    if isinstance(v, dict):  # v3 language map
        for vals in v.values():
            if vals:
                return str(vals[0])
    if isinstance(v, list) and v:
        return _label(v[0])
    return ""


# --- 文字検出 (ort-yolo.ts) ----------------------------------------------------

def letterbox(img: Image.Image, size: int) -> tuple[np.ndarray, float, int, int]:
    w, h = img.size
    scale = size / max(w, h)
    nw, nh = round(w * scale), round(h * scale)
    pl, pt = (size - nw) // 2, (size - nh) // 2
    canvas = Image.new("RGB", (size, size), (114, 114, 114))
    canvas.paste(img.resize((nw, nh), Image.BILINEAR), (pl, pt))
    x = np.asarray(canvas, dtype=np.float32) / 255.0
    return x.transpose(2, 0, 1)[None], scale, pl, pt


def nms(boxes: np.ndarray, scores: np.ndarray, thr: float, max_det: int) -> list[int]:
    order = scores.argsort()[::-1]
    keep: list[int] = []
    x1, y1, x2, y2 = boxes.T
    area = (x2 - x1) * (y2 - y1)
    while order.size and len(keep) < max_det:
        i = order[0]
        keep.append(int(i))
        xx1 = np.maximum(x1[i], x1[order[1:]]); yy1 = np.maximum(y1[i], y1[order[1:]])
        xx2 = np.minimum(x2[i], x2[order[1:]]); yy2 = np.minimum(y2[i], y2[order[1:]])
        inter = np.clip(xx2 - xx1, 0, None) * np.clip(yy2 - yy1, 0, None)
        iou = inter / (area[i] + area[order[1:]] - inter + 1e-9)
        order = order[1:][iou <= thr]
    return keep


def detect_chars(sess, img: Image.Image) -> tuple[np.ndarray, np.ndarray]:
    x, scale, pl, pt = letterbox(img, IMGSZ)
    out = sess.run(None, {sess.get_inputs()[0].name: x})[0][0]  # [5, N]
    cx, cy, w, h, s = out
    m = s >= DET_CONF
    cx, cy, w, h, s = cx[m], cy[m], w[m], h[m], s[m]
    boxes = np.stack([(cx - w / 2 - pl) / scale, (cy - h / 2 - pt) / scale,
                      (cx + w / 2 - pl) / scale, (cy + h / 2 - pt) / scale], axis=1)
    keep = nms(boxes, s, DET_IOU, MAX_DET)
    return boxes[keep], s[keep]


# --- 行検出 (rtmdet.ts) --------------------------------------------------------

def detect_lines(sess, img: Image.Image) -> np.ndarray:
    w, h = img.size
    maxwh = max(w, h)
    scale = LINE_IN / maxwh
    canvas = Image.new("RGB", (LINE_IN, LINE_IN), (0, 0, 0))
    canvas.paste(img.resize((round(w * scale), round(h * scale)), Image.BILINEAR), (0, 0))
    a = np.asarray(canvas, dtype=np.float32)[:, :, ::-1]  # RGB→BGR
    a = (a - LINE_MEAN) / LINE_STD
    x = a.transpose(2, 0, 1)[None].astype(np.float32)
    outs = {o.name: v for o, v in zip(sess.get_outputs(), sess.run(None, {sess.get_inputs()[0].name: x}))}
    dets = outs.get("dets", list(outs.values())[0])[0]
    dets = dets[dets[:, 4] > LINE_CONF]
    b = dets[:, :4] / LINE_IN * maxwh
    dh = (b[:, 3] - b[:, 1]) * 0.02
    b[:, 1] -= dh
    b[:, 3] += dh
    return b


# --- 行外除去と読み順 (reading-order.ts) ---------------------------------------

def center_in_any_line(box, lines) -> bool:
    bx, by = (box[0] + box[2]) / 2, (box[1] + box[3]) / 2
    for lx1, ly1, lx2, ly2 in lines:
        tol = min(lx2 - lx1, ly2 - ly1) * 0.5
        if lx1 - tol <= bx <= lx2 + tol and ly1 - tol <= by <= ly2 + tol:
            return True
    return False


def reading_order_by_lines(boxes, lines) -> list[int]:
    if len(boxes) == 0:
        return []
    if len(lines) == 0:
        return reading_order(boxes)
    ls = sorted(lines, key=lambda l: -(l[0] + l[2]) / 2)
    groups: list[list[int]] = [[] for _ in ls]
    for i, b in enumerate(boxes):
        bx, by = (b[0] + b[2]) / 2, (b[1] + b[3]) / 2
        hit, near, near_d = -1, 0, float("inf")
        for li, (lx1, ly1, lx2, ly2) in enumerate(ls):
            if lx1 <= bx <= lx2 and ly1 <= by <= ly2:
                hit = li
                break
            d = (bx - (lx1 + lx2) / 2) ** 2 + (by - (ly1 + ly2) / 2) ** 2
            if d < near_d:
                near_d, near = d, li
        groups[hit if hit >= 0 else near].append(i)
    for g in groups:
        g.sort(key=lambda i: (boxes[i][1] + boxes[i][3]) / 2)
    return [i for g in groups for i in g]


def reading_order(boxes) -> list[int]:
    cx = [(b[0] + b[2]) / 2 for b in boxes]
    cy = [(b[1] + b[3]) / 2 for b in boxes]
    widths = sorted(b[2] - b[0] for b in boxes)
    med = widths[len(widths) // 2] or 1
    idx = sorted(range(len(boxes)), key=lambda i: -cx[i])
    cols, cur = [], [idx[0]]
    for i in idx[1:]:
        mean = sum(cx[j] for j in cur) / len(cur)
        if abs(cx[i] - mean) > med * 1.3:
            cols.append(cur)
            cur = [i]
        else:
            cur.append(i)
    cols.append(cur)
    for c in cols:
        c.sort(key=lambda i: cy[i])
    return [i for c in cols for i in c]


# --- 単字認識 (metom.ts) -------------------------------------------------------

def recognize(sess, labels: list[str], img: Image.Image, boxes, topk: int = 0) -> list[tuple[str, float, list]]:
    """1 字ずつ認識する。返り値は (字, 確率, 上位候補)。上位候補は [[字, 確率], ...] で、topk=0 なら空。"""
    out: list[tuple[str, float, list]] = []
    for s in range(0, len(boxes), REC_BATCH):
        crops = []
        for x1, y1, x2, y2 in boxes[s:s + REC_BATCH]:
            c = img.crop((x1, y1, max(x1 + 1, x2), max(y1 + 1, y2))).resize((REC_SIZE, REC_SIZE), Image.BICUBIC)
            a = (np.asarray(c, dtype=np.float32) / 255.0 - CLIP_MEAN) / CLIP_STD
            crops.append(a.transpose(2, 0, 1))
        logits = sess.run(None, {sess.get_inputs()[0].name: np.stack(crops).astype(np.float32)})[0]
        logits = logits - logits.max(axis=1, keepdims=True)
        p = np.exp(logits)
        p /= p.sum(axis=1, keepdims=True)
        for row in p:
            k = int(row.argmax())
            cands = [[labels[int(j)], round(float(row[j]), 4)] for j in np.argsort(-row)[:topk]] if topk else []
            out.append((labels[k], float(row[k]), cands))
    return out


# --- 本体 -----------------------------------------------------------------------

def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--manifest", required=True)
    ap.add_argument("--start", type=int, default=0, help="何コマ目から (0 始まり)")
    ap.add_argument("--count", type=int, default=0, help="何コマ処理するか (0 = 最後まで)")
    ap.add_argument("--fetch-size", type=int, default=3000, help="IIIF から取る画像の長辺 px")
    ap.add_argument("--out", required=True)
    ap.add_argument("--cache-dir", default=None, help="画像・モデルの置き場 (既定: --out の隣)")
    ap.add_argument("--no-recognize", action="store_true")
    ap.add_argument("--topk", type=int, default=0,
                    help="単字認識の上位候補をいくつ書き出すか (0 = 書かない)。翻刻との突き合わせで使う。"
                         "取り込み (import) は c を読まないので、入れても害はない")
    ap.add_argument("--char-indexes", type=int, default=4,
                    help="chars 表の索引の数。書き込み行数の見積もりに使う (1 字 = 1 + 索引数 行)")
    args = ap.parse_args()

    out_path = Path(args.out)
    cache = Path(args.cache_dir) if args.cache_dir else out_path.parent / "bulk_detect_cache"
    cache.mkdir(parents=True, exist_ok=True)

    paths = {k: fetch(u, cache / f) for k, (u, f) in MODELS.items()}
    opts = ort.SessionOptions()
    providers = ["CoreMLExecutionProvider", "CPUExecutionProvider"] if "CoreMLExecutionProvider" in ort.get_available_providers() else ["CPUExecutionProvider"]
    det = ort.InferenceSession(str(paths["detect"]), opts, providers=["CPUExecutionProvider"])
    line = ort.InferenceSession(str(paths["line"]), opts, providers=["CPUExecutionProvider"])
    rec = None if args.no_recognize else ort.InferenceSession(str(paths["recog"]), opts, providers=providers)
    labels = json.loads(paths["labels"].read_text(encoding="utf-8"))
    if isinstance(labels, dict):  # {"0": "あ", ...} 形式にも対応
        labels = [labels[str(i)] for i in range(len(labels))]

    manifest = get_json(args.manifest)
    cvs = canvases_of(manifest)
    end = len(cvs) if args.count == 0 else min(len(cvs), args.start + args.count)
    print(f"マニフェスト: {_label(manifest.get('label'))} / 全 {len(cvs)} コマ → {args.start}〜{end - 1} を処理", file=sys.stderr)

    total_chars = 0
    with out_path.open("w", encoding="utf-8") as f:
        for n in range(args.start, end):
            c = cvs[n]
            t0 = time.time()
            size = "max" if c["v3"] else "full"
            fw = min(c["width"], round(args.fetch_size * c["width"] / max(c["width"], c["height"])))
            img_path = fetch(f"{c['service']}/full/{fw},/0/default.jpg", cache / f"{Path(c['service']).name.replace('%2F', '_')}_{fw}.jpg")
            img = Image.open(img_path).convert("RGB")
            k = c["width"] / img.width  # 取得画像 → 原寸 の倍率

            boxes, scores = detect_chars(det, img)
            lines = detect_lines(line, img)
            keep = [i for i, b in enumerate(boxes) if len(lines) == 0 or center_in_any_line(b, lines)]
            boxes, scores = boxes[keep], scores[keep]
            order = reading_order_by_lines(boxes, lines)
            rank = {i: r for r, i in enumerate(order)}
            preds = recognize(rec, labels, img, boxes, args.topk) if rec is not None and len(boxes) else [("", None, [])] * len(boxes)

            chars = []
            for i, b in enumerate(boxes):
                x1, y1, x2, y2 = (max(0, min(c["width"], round(b[0] * k))), max(0, min(c["height"], round(b[1] * k))),
                                  max(0, min(c["width"], round(b[2] * k))), max(0, min(c["height"], round(b[3] * k))))
                e = {"b": [x1, y1, x2, y2], "t": preds[i][0], "s": round(float(scores[i]), 4), "o": rank[i]}
                if preds[i][1] is not None:
                    e["r"] = round(preds[i][1], 4)
                if preds[i][2]:
                    e["c"] = preds[i][2]
                chars.append(e)
            chars.sort(key=lambda e: e["o"])

            rec_line = {
                "image_url": f"{c['service']}/full/{size}/0/default.jpg",
                "iiif_canvas_id": c["id"],
                "thumb_url": f"{c['service']}/full/,160/0/default.jpg",
                "label": c["label"] or str(n + 1),
                "width": c["width"], "height": c["height"], "order": n,
                "chars": chars,
            }
            f.write(json.dumps(rec_line, ensure_ascii=False) + "\n")
            total_chars += len(chars)
            print(f"  {n:4d} {c['label']:>10}  文字 {len(chars):4d}  行 {len(lines):3d}  {time.time() - t0:5.1f}s", file=sys.stderr)

    done = end - args.start
    per = total_chars / done if done else 0
    rows = total_chars * (1 + args.char_indexes) + done * 3
    print(f"\n{done} コマ / 文字 {total_chars} 字（1 コマ平均 {per:.0f} 字）", file=sys.stderr)
    print(f"書き込み行数の目安: 約 {rows:,} 行（1 字 = 1 + 索引 {args.char_indexes}、コマ 1 件 ≒ 3 行）", file=sys.stderr)
    print(f"マニフェスト全 {len(cvs)} コマを同じ密度で入れると: 約 {int(per * len(cvs) * (1 + args.char_indexes) + len(cvs) * 3):,} 行", file=sys.stderr)
    print(f"検出: {DETECTOR_VERSION} / 認識: {RECOGNIZER_VERSION}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
