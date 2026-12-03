"""通知 (docs/COLLABORATION.md §5-5)。

    shiryo-studio notifications --project <id>              新しい順に読む
    shiryo-studio notifications --project <id> --unread     未読の件数だけ
    shiryo-studio notifications --project <id> --read       既読位置を今に進める

中身は行として持たず `activity` と `comments` から導かれる。対象は**自分が関わったコマ**
への他の人の動きだけで、関わっていないコマまで流すと通知がプロジェクトの全履歴と
同じになって誰も読まなくなる。

`--read` は取り消せない（既読位置を進めるだけで、通知そのものは消えない）。
一覧は既読のものも返るので、進めた後でも読み返せる。
"""

from __future__ import annotations

import argparse
import sys

from ..client import build_client
from ._common import query, tsv

NAME = "notifications"
HELP = "通知の一覧 / 未読数 / 既読にする"


def configure(p: argparse.ArgumentParser) -> None:
    p.add_argument("--project", required=True)
    p.add_argument("--unread", action="store_true", help="未読の件数だけを出す")
    p.add_argument("--read", action="store_true", help="既読位置を今に進める")
    p.add_argument("--limit", type=int, default=30)


def build_path(args: argparse.Namespace) -> str:
    return f"/projects/{args.project}/notifications" + query(limit=args.limit)


def run(args: argparse.Namespace) -> int:
    client = build_client(args.url, args.api_key)

    if args.read:
        client.post(f"/projects/{args.project}/notifications", {})
        print("既読にしました。", file=sys.stderr)
        return 0

    res = client.get(build_path(args))
    if args.unread:
        print(res.get("unread", 0))
        return 0

    rows = res.get("notifications", [])
    for n in rows:
        print(
            tsv(
                "未読" if n.get("unread") else "既読",
                n["at"],
                n.get("userName") or n.get("userId") or "",
                n["what"],
                n.get("canvasLabel", ""),
                n.get("body") or "",
            )
        )
    print(f"— {len(rows)} 件 (未読 {res.get('unread', 0)} 件)", file=sys.stderr)
    return 0
