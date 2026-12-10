"""既存の検出結果を CanvasInput に読み替えるアダプタ群。

手元にある検出済みデータの形はいくつもある (Omeka のアノテーション、CVAT/COCO 書き出し、
YOLO の推論結果、IIIF Curation)。それぞれをここで正規形に寄せる。

新しい形式に対応する時は ``read_*`` を 1 つ足して ``READERS`` に登録する。
"""

from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path
from typing import Callable, Iterable
from urllib.parse import urlparse
from urllib.request import Request, urlopen

from .schema import CanvasInput, CharEntry, KaoEntry


# --- 共通ユーティリティ -------------------------------------------------------


def probe_image(url: str, timeout: float = 30.0) -> tuple[int, int, str]:
    """画像を取得して (width, height, sha256) を返す。

    ``--probe`` を付けた時だけ呼ばれる。Pillow が必要。
    入力ファイルに width/height が入っているなら呼ばなくてよい (そのほうが速い)。
    """
    try:
        from PIL import Image  # 遅延 import: probe しない限り不要
    except ImportError:  # pragma: no cover
        raise SystemExit("--probe には Pillow が必要です: pip install pillow")

    import io

    req = Request(url, headers={"User-Agent": "shiryo-studio-cli/1.0"})
    with urlopen(req, timeout=timeout) as res:  # noqa: S310 - 入力は運用者が指定する
        data = res.read()
    with Image.open(io.BytesIO(data)) as im:
        w, h = im.size
    return w, h, hashlib.sha256(data).hexdigest()


def _order_by_reading(chars: list[CharEntry]) -> None:
    """読み順が入っていない入力に、右列→左列・列内 上→下 の順序を振る。

    ブラウザ側 (reading-order.ts) と同じ発想の簡易版。厳密一致は狙わない
    (人手で直す前提で、だいたい順に並んでいれば校正が回る)。
    """
    if not chars:
        return
    widths = sorted((c.b[2] - c.b[0]) for c in chars)
    col_w = max(1, widths[len(widths) // 2])  # 中央値を 1 列の幅とみなす
    # x 中心の降順 (右から左) に列を作る
    remaining = sorted(chars, key=lambda c: -((c.b[0] + c.b[2]) / 2))
    o = 0
    while remaining:
        head = remaining[0]
        cx = (head.b[0] + head.b[2]) / 2
        col = [c for c in remaining if abs((c.b[0] + c.b[2]) / 2 - cx) <= col_w * 0.6]
        for c in sorted(col, key=lambda c: c.b[1]):
            c.o = o
            o += 1
        remaining = [c for c in remaining if c not in col]


# --- ネイティブ JSONL ---------------------------------------------------------


def read_jsonl(path: Path) -> list[CanvasInput]:
    """スタジオのネイティブ形式 (1 行 1 コマ)。docs/IMPORT_FORMAT.md 参照。"""
    out: list[CanvasInput] = []
    for lineno, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
        line = line.strip()
        if not line or line.startswith("//"):
            continue
        try:
            o = json.loads(line)
        except json.JSONDecodeError as e:
            raise SystemExit(f"{path}:{lineno}: JSON として読めません: {e}")
        chars = [
            CharEntry(
                b=tuple(c["b"]),
                t=c.get("t", ""),
                s=c.get("s", 1.0),
                o=c.get("o", i),
                r=c.get("r"),
                # 1 字ごとの項目 (docs/IMPORT_FORMAT.md)。読み捨てていたので、校異の群・行が落ちていた。
                attrs=c.get("attrs") or None,
            )
            for i, c in enumerate(o.get("chars", []))
        ]
        kaos = [
            KaoEntry(
                b=tuple(k["b"]),
                p=k.get("p", ""),
                s=k.get("s", 1.0),
                pid=k.get("pid"),
                nt=k.get("nt"),
                st=k.get("st", "imported"),
                m=k.get("m"),
                attrs=k.get("attrs") or None,
            )
            for k in o.get("kaos", [])
        ]
        if chars and all(c.o == 0 for c in chars):
            _order_by_reading(chars)
        out.append(
            CanvasInput(
                image_url=o["image_url"],
                label=o.get("label") or str(len(out) + 1),
                width=int(o.get("width", 0)),
                height=int(o.get("height", 0)),
                order=int(o.get("order", len(out))),
                iiif_canvas_id=o.get("iiif_canvas_id"),
                thumb_url=o.get("thumb_url"),
                sha256=o.get("sha256"),
                chars=chars,
                kaos=kaos,
            )
        )
    return out


# --- COCO ---------------------------------------------------------------------


def read_coco(path: Path, url_template: str | None = None) -> list[CanvasInput]:
    """COCO 検出結果。

    画像の URL は
      1. images[].coco_url があればそれ
      2. --url-template が指定されていれば ``template.format(file_name=..., id=...)``
    の順で解決する。スタジオは画像を保存しないので、URL は必ず必要。

    カテゴリ名に "花押" / "kao" を含むものは花押として、それ以外は文字として扱う。
    """
    o = json.loads(path.read_text(encoding="utf-8"))
    cats = {c["id"]: str(c.get("name", "")) for c in o.get("categories", [])}
    kao_cat_ids = {i for i, n in cats.items() if "花押" in n or n.lower() == "kao"}

    by_image: dict[int, list[dict]] = {}
    for a in o.get("annotations", []):
        by_image.setdefault(a["image_id"], []).append(a)

    out: list[CanvasInput] = []
    for idx, img in enumerate(o.get("images", [])):
        url = img.get("coco_url") or img.get("flickr_url")
        if not url and url_template:
            url = url_template.format(file_name=img.get("file_name", ""), id=img.get("id", ""))
        if not url:
            raise SystemExit(
                f"images[{idx}] に画像 URL がありません。coco_url を入れるか "
                "--url-template '{file_name}' を指定してください。"
            )

        chars: list[CharEntry] = []
        kaos: list[KaoEntry] = []
        for a in by_image.get(img["id"], []):
            x, y, w, h = a["bbox"]  # COCO は [x, y, w, h]
            box = (round(x), round(y), round(x + w), round(y + h))
            score = float(a.get("score", 1.0))
            if a.get("category_id") in kao_cat_ids:
                kaos.append(KaoEntry(b=box, s=score, p=str(a.get("attributes", {}).get("person", ""))))
            else:
                label = str(a.get("attributes", {}).get("text", "")) or cats.get(a.get("category_id"), "")
                # 単一クラス検出 ("char" 等) のカテゴリ名は読みではないので落とす
                if label in ("char", "character", "文字", "1"):
                    label = ""
                chars.append(CharEntry(b=box, t=label, s=score))
        _order_by_reading(chars)

        out.append(
            CanvasInput(
                image_url=url,
                label=str(img.get("file_name") or idx + 1),
                width=int(img.get("width", 0)),
                height=int(img.get("height", 0)),
                order=idx,
                chars=chars,
                kaos=kaos,
            )
        )
    return out


# --- IIIF Curation ------------------------------------------------------------

_XYWH = re.compile(r"#xywh=(\d+),(\d+),(\d+),(\d+)")


def read_curation(path: Path) -> list[CanvasInput]:
    """IIIF Curation (kanazawa/kao の export_curation.py が出す形) を読む。

    member の ``@id`` が ``{canvas}#xywh=x,y,w,h`` になっているので、canvas 単位に畳んで
    領域を花押として取り込む。判定済みなら ``st`` に反映する
    (not_kao は削除ではなく ``rejected`` として残す — ハードネガティブになるため)。
    """
    o = json.loads(path.read_text(encoding="utf-8"))
    canvases: dict[str, CanvasInput] = {}

    members: Iterable[dict] = []
    for sel in o.get("selections", []):
        members = list(members) + list(sel.get("members", []))

    for m in members:
        mid = str(m.get("@id", ""))
        mt = _XYWH.search(mid)
        if not mt:
            continue
        canvas_uri = mid.split("#")[0]
        x, y, w, h = (int(g) for g in mt.groups())
        meta = {d.get("label"): d.get("value") for d in m.get("metadata", [])}
        image_url = str(meta.get("image") or canvas_uri)

        ci = canvases.get(canvas_uri)
        if ci is None:
            ci = CanvasInput(
                image_url=image_url,
                label=str(m.get("label") or len(canvases) + 1),
                width=0,
                height=0,
                order=len(canvases),
                iiif_canvas_id=canvas_uri,
            )
            canvases[canvas_uri] = ci

        verdict = str(meta.get("verdict") or meta.get("判定") or "").lower()
        if verdict in ("not_kao", "非花押", "ng"):
            st, note = "rejected", str(meta.get("reason") or meta.get("備考") or "非花押")
        elif verdict in ("kao", "花押", "ok"):
            st, note = "fixed", None
        else:
            st, note = "imported", None

        ci.kaos.append(
            KaoEntry(
                b=(x, y, x + w, y + h),
                p=str(meta.get("person") or meta.get("人物") or ""),
                s=float(meta.get("score") or 1.0),
                st=st,  # type: ignore[arg-type]
                nt=note,
            )
        )
    return list(canvases.values())


READERS: dict[str, Callable[..., list[CanvasInput]]] = {
    "jsonl": read_jsonl,
    "coco": read_coco,
    "curation": read_curation,
}


def guess_label_from_url(url: str) -> str:
    return Path(urlparse(url).path).name or url
