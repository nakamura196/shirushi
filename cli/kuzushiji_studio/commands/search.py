"""検索。画面の `/projects/{id}/search` と同じ口を叩く。

引き方は入力の長さで決まる (画面と同じ約束):

    shiryo-studio search --project <id>                 字種の一覧
    shiryo-studio search --project <id> --q 花          「花」の字形
    shiryo-studio search --project <id> --q 候之間      語句 (前後の文脈付き)
    shiryo-studio search --project <id> --kind kao      人物の一覧
    shiryo-studio search --project <id> --kind kao --q 足利義満

既定では却下 (`rejected`) を出さない。`--verified` で人が確認したものだけに絞れる。
`--approved` は**別の軸**で、レビュアが承認したコマだけに絞る (`export --approved` と
同じ基準)。重ねて掛かるので「承認済みのコマの、却下した字だけ」も引ける。

`--machine` は**生成 AI が後から検証した結果**での絞り込み (accept / reject / uncertain /
none)。いちばん効くのは次の 2 つ:

    shiryo-studio search --project <id> --kind kao --machine reject --unreviewed
        機械が「これは対象ではない」と言っているのに、まだ誰も見ていないもの = レビューの入口

    shiryo-studio search --project <id> --kind kao --machine reject --verified
        機械と人が食い違ったもの = 検証器を鍛え直す材料 (数は少ないが価値が高い)
出力は TSV (`--json` で生の応答)。切り出し座標は `x,y,w,h` 形式にしてあるので、
IIIF Image API の URL にそのまま貼れる。
"""

from __future__ import annotations

import argparse
import json
import sys

from ..client import build_client
from ._common import query, tsv

NAME = "search"
HELP = "字形検索 / 語句検索 / 花押検索 / 一覧"


def configure(p: argparse.ArgumentParser) -> None:
    p.add_argument("--project", required=True)
    p.add_argument("--q", help="1 文字 = 字形検索 / 2 文字以上 = 語句検索 / --kind kao では人物名")
    p.add_argument("--kind", choices=["char", "kao"], default="char")
    p.add_argument("--verified", action="store_true", help="人が確認したもの (fixed) だけ")
    p.add_argument(
        "--approved",
        action="store_true",
        help="承認済みのコマだけ (export --approved と同じ基準)",
    )
    p.add_argument(
        "--machine",
        choices=["accept", "reject", "uncertain", "none"],
        help="生成 AI の再検証結果で絞る (none = 未検証)",
    )
    p.add_argument(
        "--unreviewed", action="store_true", help="人がまだ結論を出していないものだけ"
    )
    p.add_argument("--source", help="史料 id で絞る")
    p.add_argument("--limit", type=int, default=200)
    p.add_argument("--json", action="store_true", help="整形せず生の応答を出す")
    # 旧名。最初の版は 1 文字の字形検索しか無く --text だった。
    p.add_argument("--text", help=argparse.SUPPRESS)


def build_path(args: argparse.Namespace) -> str:
    q = (args.q or args.text or "").strip()
    return f"/projects/{args.project}/search" + query(
        q=q,
        kind=args.kind if args.kind != "char" else None,
        provenance="verified" if args.verified else None,
        approved="1" if args.approved else None,
        machine=args.machine,
        unreviewed="1" if args.unreviewed else None,
        source=args.source,
        limit=args.limit,
    )


def format_rows(res: dict) -> list[str]:
    """応答を TSV の行に。5 通りの形をここで 1 つに畳む。"""
    if "inventory" in res:
        return [tsv(r["text"], r["count"]) for r in res["inventory"]]
    if "people" in res:
        return [tsv(r["person"], r["count"]) for r in res["people"]]
    if "phrases" in res:
        return [
            tsv(p["canvasLabel"], f"{p['before']}【{p['match']}】{p['after']}", _region(p["b"]), p["imageUrl"])
            for p in res["phrases"]
        ]
    rows = []
    for h in res.get("hits", []):
        label = h.get("person") if "kaoId" in h else h.get("text")
        rows.append(tsv(h["canvasLabel"], label or "", _region(h["b"]), h["provenance"], h["imageUrl"]))
    return rows


def _region(b: list[int]) -> str:
    """IIIF Image API の region 指定 (`x,y,w,h`) と同じ形。"""
    x1, y1, x2, y2 = b
    return f"{x1},{y1},{x2 - x1},{y2 - y1}"


def run(args: argparse.Namespace) -> int:
    client = build_client(args.url, args.api_key)
    res = client.get(build_path(args))
    if args.json:
        print(json.dumps(res, ensure_ascii=False, indent=2))
        return 0
    rows = format_rows(res)
    for row in rows:
        print(row)
    print(f"— {len(rows)} 件", file=sys.stderr)
    return 0
