"""史料・コマの書誌メタデータ (元のデータベースの情報。migration 0013)。

    shiryo-studio metadata --source <id>                         史料 1 件を読む
    shiryo-studio metadata --canvas <id>                         コマ 1 件を読む
    shiryo-studio metadata --source <id> --iiif                  登録元のマニフェストから入れる
    shiryo-studio metadata --source <id> --iiif --manifest <URL> マニフェストを指定して入れる
    shiryo-studio metadata --project <id> --file meta.csv        表から一括投入
    shiryo-studio metadata --project <id> --file meta.jsonl --dry-run

**項目名は決め打ちしない。** 請求番号・年代・紙番号など、プロジェクトごとに好きな名前で入れる。
登録済みの史料・コマに後から足す口で、新しいコマは作らない。

CSV の書き方 (1 行目が見出し):

    iiif_canvas_id,紙番号,年代,link:元のデータベース
    https://example.ac.jp/iiif/doc1/canvas/1,1,元弘三年,https://example.ac.jp/db/doc1/1

  - 書き込み先の列: source_id / source_title / canvas_id / iiif_canvas_id / image_url
    (1 行につきどれか 1 つだけ埋める)
  - `link:名前` の列は URL として、リンクになる
  - それ以外の列は「列名 = 項目名」の組になる。**空のセルは無視する** (消さない)
  - 同じ列名を繰り返すと、同じ項目名の組が複数入る (「作者」が 2 人など)

JSONL は 1 行 1 件で、API の items と同じ形 (キーは snake_case でもよい):

    {"source_title": "某家文書", "metadata": [{"label": "請求番号", "value": "A-12"}]}

既定は merge (送った項目名だけ差し替える)。`--mode replace` で丸ごと置き換え。
同じファイルを何度流しても、値が変わらなければサーバは何も書かない。
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
from pathlib import Path

from ..client import build_client

NAME = "metadata"
HELP = "史料・コマの書誌メタデータを読む / 投入する"

#: CSV・JSONL の書き込み先の列 → API のキー
KEY_COLUMNS = {
    "source_id": "sourceId",
    "source_title": "sourceTitle",
    "canvas_id": "canvasId",
    "iiif_canvas_id": "iiifCanvasId",
    "image_url": "imageUrl",
}
LINK_PREFIX = "link:"
BATCH = 500


def configure(p: argparse.ArgumentParser) -> None:
    p.add_argument("--project", help="プロジェクト id (--file と一緒に)")
    p.add_argument("--source", help="史料 id")
    p.add_argument("--canvas", help="コマ id")
    p.add_argument("--file", type=Path, help="一括投入する CSV / JSONL")
    p.add_argument("--iiif", action="store_true", help="IIIF マニフェストから入れる (--source と一緒に)")
    p.add_argument("--manifest", help="マニフェストの URL (省略時は史料の登録元)")
    p.add_argument("--mode", choices=["merge", "replace"], default="merge")
    p.add_argument("--dry-run", action="store_true", help="送らずに、送る内容を JSON で出す")


class FormatError(ValueError):
    pass


def _key_of(row: dict, where: str) -> dict:
    keys = {api: row[col] for col, api in KEY_COLUMNS.items() if str(row.get(col) or "").strip()}
    keys.update({api: row[api] for api in KEY_COLUMNS.values() if str(row.get(api) or "").strip()})
    if len(keys) != 1:
        raise FormatError(
            f"{where}: 書き込み先は {' / '.join(KEY_COLUMNS)} のどれか 1 つだけ埋めてください"
        )
    return {k: str(v).strip() for k, v in keys.items()}


def read_csv(path: Path) -> list[dict]:
    """CSV を API の items にする。見出しの重複を潰さないよう DictReader は使わない。"""
    with path.open(newline="", encoding="utf-8-sig") as f:
        rows = list(csv.reader(f))
    if not rows:
        return []
    header = [h.strip() for h in rows[0]]
    items: list[dict] = []
    for n, cells in enumerate(rows[1:], start=2):
        if not any(c.strip() for c in cells):
            continue
        pairs = list(zip(header, cells))
        item = _key_of({h: c for h, c in pairs if h in KEY_COLUMNS}, f"{path.name}:{n}")
        metadata, links = [], []
        for h, c in pairs:
            value = c.strip()
            if not h or h in KEY_COLUMNS or not value:
                continue
            if h.startswith(LINK_PREFIX):
                links.append({"label": h[len(LINK_PREFIX):].strip() or value, "url": value})
            else:
                metadata.append({"label": h, "value": value})
        items.append({**item, "metadata": metadata, "links": links})
    return items


def read_jsonl(path: Path) -> list[dict]:
    items: list[dict] = []
    for n, line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
        if not line.strip():
            continue
        try:
            row = json.loads(line)
        except json.JSONDecodeError as e:
            raise FormatError(f"{path.name}:{n}: JSON として読めません ({e.msg})") from None
        item = _key_of(row, f"{path.name}:{n}")
        items.append({**item, "metadata": row.get("metadata", []), "links": row.get("links", [])})
    return items


def read_file(path: Path) -> list[dict]:
    if path.suffix.lower() in (".csv", ".tsv"):
        return read_csv(path)
    return read_jsonl(path)


def _show(res: dict) -> None:
    for e in res.get("metadata", []):
        print(f"{e['label']}\t{e['value']}")
    for link in res.get("links", []):
        print(f"[link] {link['label']}\t{link['url']}")


def run(args: argparse.Namespace) -> int:
    # --- 表から一括投入 ---
    if args.file:
        if not args.project:
            sys.exit("--file には --project が要ります")
        try:
            items = read_file(args.file)
        except FormatError as e:
            sys.exit(str(e))
        if args.dry_run:
            print(json.dumps({"mode": args.mode, "items": items}, ensure_ascii=False, indent=2))
            print(f"— {len(items)} 件 (送っていません)", file=sys.stderr)
            return 0
        client = build_client(args.url, args.api_key)
        total = {"updated": 0, "unchanged": 0, "notFound": 0}
        for start in range(0, len(items), BATCH):
            chunk = items[start : start + BATCH]
            res = client.post(f"/projects/{args.project}/metadata", {"mode": args.mode, "items": chunk})
            total["updated"] += res.get("updated", 0)
            total["unchanged"] += res.get("unchanged", 0)
            for nf in res.get("notFound", []):
                total["notFound"] += 1
                print(f"見つかりません: {start + nf['index'] + 1} 件目 {json.dumps(nf['key'], ensure_ascii=False)}", file=sys.stderr)
        print(
            f"書き込み {total['updated']} 件 / 変更なし {total['unchanged']} 件 / 見つからない {total['notFound']} 件",
            file=sys.stderr,
        )
        return 1 if total["notFound"] else 0

    # --- IIIF マニフェストから ---
    if args.iiif:
        if not args.source:
            sys.exit("--iiif には --source が要ります")
        client = build_client(args.url, args.api_key)
        body: dict = {"mode": args.mode}
        if args.manifest:
            body["manifestUrl"] = args.manifest
        res = client.post(f"/sources/{args.source}/metadata/iiif", body)
        print(
            f"{res['manifestUrl']}\n"
            f"史料: 項目 {res['source']['entries']} / リンク {res['source']['links']}\n"
            f"コマ: マニフェストに {res['canvasesInManifest']} 件、うち未登録 {len(res['notFound'])} 件\n"
            f"書き込み {res['updated']} 件 / 変更なし {res['unchanged']} 件",
            file=sys.stderr,
        )
        return 0

    # --- 1 件読む ---
    client = build_client(args.url, args.api_key)
    if args.canvas:
        _show(client.get(f"/canvases/{args.canvas}/metadata"))
        return 0
    if args.source:
        _show(client.get(f"/sources/{args.source}/metadata"))
        return 0
    sys.exit("--source / --canvas / --project --file のどれかを指定してください")
