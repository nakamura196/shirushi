#!/usr/bin/env python3
"""
NDL デジタルコレクションの公開画像から顔検出データセットを作り、
注記スタジオの IMPORT_FORMAT (jsonl, kaos 層) を出力する。

**汎用化の実地検証用。** 注記スタジオはくずし字（文字）と花押（物体=kaos）の
2 層で作られているが、kaos 層は「矩形 + 属性 (person 列)」という汎用の形をしている
(docs/USAGE.md §0)。ここでは同じ層に "face" というクラス名だけを person 列に入れて
顔検出データを流し込み、本当に汎用化できるかを確かめる。

検出モデルは face-web (~/git/ndl/face/web) が使っている
`nakamura196/yolov11x-kaokore-face`（YOLO11x, 単一クラス face, mAP50=0.899, HF 配信）。
前処理・後処理は face-web の src/lib/ort-yolo.ts / segment.ts を Python + onnxruntime で
再現している (letterbox 灰色パディング, imgsz=1280, conf=0.25, NMS iou=0.45)。

使い方:

    python3 -m venv .venv && source .venv/bin/activate
    pip install onnxruntime pillow numpy requests   # 注記スタジオ本体には要らない検証用の依存

    python3 scripts/face_dataset/make_face_dataset.py \\
        --manifest-pid 2541718 \\
        --count 14 \\
        --size 1600 \\
        --out /tmp/face_dataset.jsonl \\
        --model /tmp/kaokore.onnx   # 無ければ自動で HF から DL (約 228MB)

出力の jsonl はそのまま CLI (cli/) の import コマンドに渡せる:

    shiryo-studio import /tmp/face_dataset.jsonl --project <id> \\
        --title "三十六佳撰（顔検出データセット・検証用）"

選定した史料: 三十六佳撰 (水野年方 画, 1893, NDL デジタルコレクション pid 2541718)。
IIIF manifest の Access Restrictions = PDM (パブリックドメイン)。画像配信は
`access-control-allow-origin: *` を返す (実測済み)。
"""
from __future__ import annotations

import argparse
import json
import sys
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image

KAOKORE_URL = "https://huggingface.co/nakamura196/yolov11x-kaokore-face/resolve/main/best.onnx"
IMGSZ = 1280
CONF = 0.25
IOU = 0.45


def letterbox(img: Image.Image, imgsz: int):
    """ultralytics 互換の letterbox。灰色 (114,114,114) パディング。
    face-web の src/lib/ort-yolo.ts letterboxAt() と同じ規則。"""
    w, h = img.size
    scale = imgsz / max(w, h)
    new_w, new_h = round(w * scale), round(h * scale)
    resized = img.resize((new_w, new_h), Image.BILINEAR)
    pad_left = (imgsz - new_w) // 2
    pad_top = (imgsz - new_h) // 2
    canvas = Image.new("RGB", (imgsz, imgsz), (114, 114, 114))
    canvas.paste(resized, (pad_left, pad_top))
    arr = np.asarray(canvas, dtype=np.float32) / 255.0
    tensor = arr.transpose(2, 0, 1)[None, ...]
    return tensor, scale, pad_left, pad_top


def nms(boxes: np.ndarray, scores: np.ndarray, iou_thr: float) -> list[int]:
    order = scores.argsort()[::-1]
    keep: list[int] = []
    while order.size > 0:
        i = order[0]
        keep.append(int(i))
        if order.size == 1:
            break
        rest = order[1:]
        xx1 = np.maximum(boxes[i, 0], boxes[rest, 0])
        yy1 = np.maximum(boxes[i, 1], boxes[rest, 1])
        xx2 = np.minimum(boxes[i, 2], boxes[rest, 2])
        yy2 = np.minimum(boxes[i, 3], boxes[rest, 3])
        inter = np.maximum(0, xx2 - xx1) * np.maximum(0, yy2 - yy1)
        area_i = (boxes[i, 2] - boxes[i, 0]) * (boxes[i, 3] - boxes[i, 1])
        area_r = (boxes[rest, 2] - boxes[rest, 0]) * (boxes[rest, 3] - boxes[rest, 1])
        union = area_i + area_r - inter
        iou = np.where(union > 0, inter / union, 0)
        order = rest[iou <= iou_thr]
    return keep


def detect(session, img: Image.Image) -> list[tuple[float, float, float, float, float]]:
    tensor, scale, pad_left, pad_top = letterbox(img, IMGSZ)
    input_name = session.get_inputs()[0].name
    output_name = session.get_outputs()[0].name
    out = session.run([output_name], {input_name: tensor.astype(np.float32)})[0][0]
    scores = out[4]
    mask = scores >= CONF
    if not mask.any():
        return []
    cx, cy, w, h, sc = out[0][mask], out[1][mask], out[2][mask], out[3][mask], scores[mask]
    x1 = (cx - w / 2 - pad_left) / scale
    y1 = (cy - h / 2 - pad_top) / scale
    x2 = (cx + w / 2 - pad_left) / scale
    y2 = (cy + h / 2 - pad_top) / scale
    boxes = np.stack([x1, y1, x2, y2], axis=1)
    keep = nms(boxes, sc, IOU)
    return [
        (
            round(float(max(0, boxes[i, 0]))),
            round(float(max(0, boxes[i, 1]))),
            round(float(min(img.size[0], boxes[i, 2]))),
            round(float(min(img.size[1], boxes[i, 3]))),
            round(float(sc[i]), 4),
        )
        for i in keep
    ]


def fetch_manifest(pid: int) -> dict:
    url = f"https://www.dl.ndl.go.jp/api/iiif/{pid}/manifest.json"
    with urllib.request.urlopen(url) as r:
        return json.load(r)


def pick_canvases(manifest: dict, count: int) -> list[dict]:
    canvases = manifest["sequences"][0]["canvases"]
    # 均等に間引いて多様性を持たせる (最初と最後の数枚は表紙・奥付になりがちなので避ける)
    body = canvases[1:-1] if len(canvases) > count * 2 else canvases
    step = max(1, len(body) // count)
    return body[::step][:count]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--manifest-pid", type=int, default=2541718, help="NDL デジタルコレクション pid")
    ap.add_argument("--count", type=int, default=14, help="使用するコマ数")
    ap.add_argument("--size", type=int, default=1600, help="IIIF Image API の size (幅)")
    ap.add_argument("--model", default=None, help="kaokore ONNX のローカルパス。無ければ HF から DL")
    ap.add_argument("--out", required=True, help="出力 jsonl のパス")
    ap.add_argument("--cache-dir", default=None, help="画像/モデルのダウンロード先 (既定: --out と同じ場所)")
    ap.add_argument("--label-value", default="face", help="kaos.p (person 列) に入れる値。既定 'face'")
    ap.add_argument("--attribution", default=None, help="jsonl には含めないが、進捗メッセージに出す")
    args = ap.parse_args()

    try:
        import onnxruntime as ort  # 遅延 import (本体の依存に含めないため)
    except ImportError:
        sys.exit("onnxruntime が要ります: pip install onnxruntime pillow numpy")

    out_path = Path(args.out)
    cache_dir = Path(args.cache_dir) if args.cache_dir else out_path.parent / "face_dataset_cache"
    cache_dir.mkdir(parents=True, exist_ok=True)

    model_path = Path(args.model) if args.model else cache_dir / "kaokore.onnx"
    if not model_path.exists():
        print(f"[face-dataset] モデルを取得中: {KAOKORE_URL}", file=sys.stderr)
        urllib.request.urlretrieve(KAOKORE_URL, model_path)

    print(f"[face-dataset] manifest 取得中: pid={args.manifest_pid}", file=sys.stderr)
    manifest = fetch_manifest(args.manifest_pid)
    title = manifest.get("label", str(args.manifest_pid))
    picks = pick_canvases(manifest, args.count)
    print(f"[face-dataset] {title} — {len(picks)}/{len(manifest['sequences'][0]['canvases'])} コマを使用", file=sys.stderr)

    session = ort.InferenceSession(str(model_path), providers=["CPUExecutionProvider"])

    n_faces = 0
    with out_path.open("w", encoding="utf-8") as f:
        for i, c in enumerate(picks):
            svc = c["images"][0]["resource"]["service"]["@id"]
            seq = svc.rsplit("/", 1)[-1]
            image_url = f"{svc}/full/{args.size},/0/default.jpg"
            img_cache = cache_dir / f"{args.manifest_pid}_{seq}.jpg"
            if not img_cache.exists():
                urllib.request.urlretrieve(image_url, img_cache)
            img = Image.open(img_cache).convert("RGB")
            dets = detect(session, img)
            n_faces += len(dets)
            row = {
                "image_url": image_url,
                "label": f"{title} {seq}",
                "width": img.size[0],
                "height": img.size[1],
                "iiif_canvas_id": c["@id"],
                "kaos": [
                    {"b": [x1, y1, x2, y2], "p": args.label_value, "s": score}
                    for (x1, y1, x2, y2, score) in dets
                ],
            }
            f.write(json.dumps(row, ensure_ascii=False) + "\n")
            print(f"[face-dataset] {seq}: {img.size} -> {len(dets)} face(s)", file=sys.stderr)

    print(f"[face-dataset] 完了: {len(picks)} コマ / {n_faces} 顔 -> {out_path}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
