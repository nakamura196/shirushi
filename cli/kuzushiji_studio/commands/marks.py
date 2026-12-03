"""注記に付ける印 (docs/COLLABORATION.md §3.3、migration 0011)。

    shiryo-studio marks --canvas <id>                                1 コマ分の数
    shiryo-studio marks --canvas <id> --char <char-id> --kind exemplar   手本にする
    shiryo-studio marks --canvas <id> --kao  <kao-id>  --kind second     判断を追認する
    shiryo-studio marks --canvas <id> --whole --kind exemplar

**印は 2 種類あり、どちらも「褒める」ではない。**

    exemplar (手本) … その字形・矩形を見本として残す。並べた時に手本だけ集められる。
                      人気投票ではなく**資料としての価値**を指す
    second   (追認) … 他の人の判断、とくに却下への同意。**ダブルチェックの軽い版**で、
                      レビュアが承認する時の材料になる

**どちらも点にはならない。** 点にすると相互に押し合う談合が起きて数が意味を失うので、
貢献の集計 (`contributions()`) はこの表を一切見ない。

1 人 1 回は DB の主キーで保証している (**印の種類ごと**なので、同じ注記に手本と追認の
両方を付けられる)。
"""

from __future__ import annotations

import argparse
import sys

from ..client import build_client
from ._common import tsv

NAME = "marks"
HELP = "印 (手本 / 追認) の一覧 / 付け外し"


def configure(p: argparse.ArgumentParser) -> None:
    p.add_argument("--canvas", required=True)
    p.add_argument("--char", help="この文字注記に付ける / 外す")
    p.add_argument("--kao", help="この物体注記に付ける / 外す")
    p.add_argument("--whole", action="store_true", help="コマそのものに付ける / 外す")
    p.add_argument(
        "--kind",
        choices=["exemplar", "second"],
        default="exemplar",
        help="exemplar=手本にする / second=判断を追認する",
    )


def build_body(args: argparse.Namespace) -> dict | None:
    """トグルの中身。指定が無ければ None (= 一覧を読むだけ)。"""
    if args.char:
        return {"targetKind": "char", "targetId": args.char, "kind": args.kind}
    if args.kao:
        return {"targetKind": "kao", "targetId": args.kao, "kind": args.kind}
    if args.whole:
        return {"targetKind": "canvas", "targetId": args.canvas, "kind": args.kind}
    return None


def run(args: argparse.Namespace) -> int:
    client = build_client(args.url, args.api_key)

    if sum(bool(x) for x in (args.char, args.kao, args.whole)) > 1:
        sys.exit("--char / --kao / --whole はどれか 1 つだけです")

    body = build_body(args)
    if body is not None:
        res = client.post(f"/canvases/{args.canvas}/marks", body)
        print(tsv("付けた" if res.get("marked") else "外した", res.get("count", 0)))
        return 0

    rows = client.get(f"/canvases/{args.canvas}/marks").get("marks", [])
    for p in rows:
        print(
            tsv(p["kind"], p["targetKind"], p["targetId"], p["count"], "自分" if p.get("mine") else "")
        )
    print(f"— {len(rows)} 件", file=sys.stderr)
    return 0
