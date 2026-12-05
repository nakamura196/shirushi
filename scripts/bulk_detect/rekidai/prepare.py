#!/usr/bin/env python3
"""
歴代亀鑑（島津家文書 T18、上下 2 冊）を本番に一括登録するために、「先に入れておく値」を作る。

    python3 scripts/bulk_detect/rekidai/prepare.py --vol 1|2 --ref <翻刻の参照データの置き場> [--out <dir>]

    --vol 1 = 上（T18/1/1、歴代亀鑑(五三通)、1〜53 号）
    --vol 2 = 下（T18/1/2、歴代亀鑑(五四通)、54〜107 号）

作るもの（既定の置き場は transcript_ref/data/import/。OSS リポジトリの外）:

    rekidai<vol>.jsonl  コマ 61 枚ぶんの注記（IMPORT_FORMAT §1）。文字 = 事前の一括検出の結果、
                        花押 = ここで検出したもの
    meta<vol>.csv       資料情報（IMPORT_FORMAT §4.2）。史料ごと 2 項目、画像ごと 6 項目を文書の数だけ。
                        文書が 2 通以上のコマは同じ列名を繰り返し、「要確認」を付ける。
                        字ごとの文書は決めない（終わりに表示する「要確認」のコマを人が分ける）

登録は import.zsh（同じフォルダ）で行う。

前提（下の 2 つを先に作っておく）:

    python3 scripts/bulk_detect/detect_manifest.py --manifest <マニフェスト> --topk 5 \
        --cache-dir <ref>/data/detect/cache --out <ref>/data/detect/rekidai<vol>_top5.jsonl
    python3 <ref>/align_trial.py <ref>/data/detect/rekidai<vol>_top5.jsonl --first-doc .. --last-doc ..
        → <ref>/data/trial/rekidai<vol>_top5.pages.json

値の出どころ:

    文字      transcript_ref/data/detect/rekidai<vol>_top5.jsonl（detect_manifest.py --topk 5 の出力）
    花押      ブラウザの「花押を自動で探す」と同じモデル・同じ前処理（yolov5-kao、1024 letterbox、
              conf 0.5、NMS 0.45。web/src/inference/kao.ts と config.ts の KAO_DETECTORS）。
              画像は一括検出のときに取った長辺 3000px の控え（data/detect/cache）を使う
    画像ごと  data/trial/rekidai<vol>_top5.pages.json（コマ → 号の対応。翻刻との突き合わせの結果）×
              data/shimazu_1_107.json（古文書フルテキストデータベース W10。2026-09-17 に API で取得）
    花押の人物 W10 の本文の `<NOTE CNTS="（頼朝）">（花押）</NOTE>`。コマに文書が 1 通だけ、
              その文書の花押が 1 つ、検出した枠も 1 つ、のときだけ入れる（取り違えないため）

差出・宛所は W10 の項目に無いので入れない。作業する人が入れる。
"""
from __future__ import annotations

import argparse
import csv
import json
import re
import urllib.request
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image

KAO_URL = "https://huggingface.co/nakamura196/yolov5-kao/resolve/main/best.onnx"
KAO_IMGSZ, KAO_CONF, KAO_IOU = 1024, 0.5, 0.45
# 1 コマに数文字だけ当たった号は、隣の文書の端の取り違え。号として数えない
MIN_DOC_CHARS = 20
# 史料名はマニフェストの label と同じにする（import --title がこの名前で史料を作る）
VOLUMES = {
    1: {"title": "歴代亀鑑(五三通)", "volume": "歴代亀鑑 上", "prefix": "T18_1_1_"},
    2: {"title": "歴代亀鑑(五四通)", "volume": "歴代亀鑑 下", "prefix": "T18_1_2_"},
}


def letterbox(img: Image.Image, size: int):
    w, h = img.size
    scale = min(size / w, size / h)
    nw, nh = round(w * scale), round(h * scale)
    left, top = (size - nw) // 2, (size - nh) // 2
    canvas = Image.new("RGB", (size, size), (114, 114, 114))
    canvas.paste(img.resize((nw, nh), Image.BILINEAR), (left, top))
    arr = np.asarray(canvas, dtype=np.float32).transpose(2, 0, 1)[None] / 255.0
    return arr, scale, left, top


def iou(a, b):
    ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0]))
    iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    inter = ix * iy
    union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / union if union > 0 else 0.0


def detect_kao(session, path: Path, width: int, height: int):
    """v5 レイアウト [1, N, 6]、score = obj × cls。座標は原寸（canvas の width/height）に直す。"""
    img = Image.open(path).convert("RGB")
    tensor, scale, left, top = letterbox(img, KAO_IMGSZ)
    out = session.run(None, {"images": tensor})[0][0]
    k = width / img.size[0]  # 控えの画像 → 原寸
    boxes = []
    for cx, cy, w, h, obj, cls in out:
        s = float(obj * cls)
        if s < KAO_CONF:
            continue
        x1 = max(0.0, (cx - w / 2 - left) / scale * k)
        y1 = max(0.0, (cy - h / 2 - top) / scale * k)
        x2 = min(width, (cx + w / 2 - left) / scale * k)
        y2 = min(height, (cy + h / 2 - top) / scale * k)
        if x2 > x1 and y2 > y1:
            boxes.append(([x1, y1, x2, y2], s))
    boxes.sort(key=lambda b: -b[1])
    keep = []
    for b in boxes:
        if all(iou(b[0], q[0]) <= KAO_IOU for q in keep):
            keep.append(b)
    return [{"b": [round(v) for v in b], "s": round(s, 4)} for b, s in keep]


def strip_ja(v: str) -> str:
    return re.sub(r"@ja$", "", v or "").strip()


def kao_names(text: str) -> list[str]:
    """本文の（花押）ごとに、編者の傍注（誰の花押か）を返す。傍注の無い花押は空文字。"""
    names = []
    for m in re.finditer(r'(?:<NOTE CNTS="([^"]*)">)?（花押）', text):
        names.append((m.group(1) or "").strip("（）()"))
    return names


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--vol", type=int, choices=sorted(VOLUMES), required=True)
    ap.add_argument("--ref", required=True, help="翻刻の参照データ（大日本古文書との照合用）の置き場。このリポジトリには含まれない")
    ap.add_argument("--out", default=None, help="既定は <ref>/data/import")
    a = ap.parse_args()
    vol = VOLUMES[a.vol]
    ref = Path(a.ref).expanduser()
    out = Path(a.out) if a.out else ref / "data/import"
    out.mkdir(parents=True, exist_ok=True)
    cache = ref / "data/detect/cache"

    model = cache / "yolov5-kao.onnx"
    if not model.exists():
        print(f"モデルを取得します: {KAO_URL}")
        urllib.request.urlretrieve(KAO_URL, model)
    session = ort.InferenceSession(str(model), providers=["CPUExecutionProvider"])

    pages = json.loads((ref / f"data/trial/rekidai{a.vol}_top5.pages.json").read_text())
    docs = {d["document_no"]: d for d in json.loads((ref / "data/shimazu_1_107.json").read_text())}

    rows = [json.loads(l) for l in (ref / f"data/detect/rekidai{a.vol}_top5.jsonl").read_text().splitlines() if l.strip()]
    meta_rows: list[tuple[str, list[dict]]] = []
    multi: list[str] = []      # 文書が 2 通以上のコマ
    unmatched: list[str] = []  # どの文書にも MIN_DOC_CHARS 字に届かなかったコマ
    n_kao = n_named = n_chars = 0
    jsonl_path, csv_path = out / f"rekidai{a.vol}.jsonl", out / f"meta{a.vol}.csv"
    with jsonl_path.open("w") as f:
        for r in rows:
            label = r["label"]
            img = cache / f"{vol['prefix']}{label}.tif_3000.jpg"
            kaos = detect_kao(session, img, r["width"], r["height"]) if img.exists() else []

            counts = pages.get(label, {}).get("docs", {})
            nos = sorted((no for no, n in counts.items() if n >= MIN_DOC_CHARS), key=lambda no: -counts[no])
            # 画面の並びは読み順（右の文書が先）。号の小さい順がそれに当たる
            nos = sorted(nos, key=lambda no: [int(x) for x in re.findall(r"\d+", no)])
            ds = [docs[no] for no in nos if no in docs]

            if len(ds) == 1 and len(kaos) == 1:
                names = [n for n in kao_names(ds[0]["text"]) if n]
                if len(names) == 1 and len(kao_names(ds[0]["text"])) == 1:
                    kaos[0]["p"] = names[0]
                    n_named += 1
            n_kao += len(kaos)
            n_chars += len(r.get("chars", []))
            r["kaos"] = kaos
            f.write(json.dumps(r, ensure_ascii=False) + "\n")

            if len(ds) > 1:
                multi.append(label)
            elif not ds and any(counts.values()):
                # 照合で数字だけ当たったが、どの文書も MIN_DOC_CHARS に届かなかった（文書の奥だけが写るコマなど）
                unmatched.append(f"{label}（{', '.join(f'{no}:{n}字' for no, n in counts.items() if n)}）")
            if ds:
                meta_rows.append((r["iiif_canvas_id"], ds))

    # 1 コマに文書が 2 通以上あるときは、同じ項目名を文書の数だけ繰り返す（IMPORT_FORMAT §4.2。
    # 「 / 」でつながない）。字ごとにどの文書かは決めない。照合は宛所のような共通の文言に引きずられ、
    # 1 字ごとの判定には使えないため。「要確認」を付けて、作業する人が紙の配置を見て分ける
    n_rep = max((len(ds) for _, ds in meta_rows), default=1)
    fields = [
        ("文書名", lambda d: strip_ja(d["document_title"])),
        ("和暦年月日", lambda d: strip_ja(d["temporal"])),
        ("西暦コード", lambda d: d["ad_code"]),
        ("大日本古文書の号", lambda d: d["document_no"]),
        ("外部リンクURL", lambda d: d["url_html"]),
        ("link:古文書フルテキストデータベース", lambda d: d["url_html"]),
    ]
    header = ["source_title", "iiif_canvas_id", "史料群名", "巻／冊名"] + [k for k, _ in fields for _ in range(n_rep)] + ["要確認"]
    with csv_path.open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(header)
        w.writerow([vol["title"], "", "島津家文書", vol["volume"]] + [""] * (len(header) - 4))
        for canvas_id, ds in meta_rows:
            cells = [get(ds[i]) if i < len(ds) else "" for _, get in fields for i in range(n_rep)]
            note = f"1 コマに文書が {len(ds)} 通。字ごとの文書は未確認" if len(ds) > 1 else ""
            w.writerow(["", canvas_id, "", ""] + cells + [note])

    print(f"{vol['title']}: コマ {len(rows)} / 文字 {n_chars} / 花押 {n_kao}（うち人物を入れた {n_named}）/ 資料情報のあるコマ {len(meta_rows)}")
    print(f"→ {jsonl_path}\n→ {csv_path}")
    if multi:
        print(f"要確認（文書が 2 通以上。字を紙の配置で分ける）: {', '.join(multi)}")
    if unmatched:
        print(f"要確認（文書名が空。隣のコマの文書の続きでないか見る）: {', '.join(unmatched)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
