"""校訂結果を学習データとして書き出す。

    shiryo-studio export --project <id> --out ./dataset
    shiryo-studio export --project <id> --out ./dataset --approved

既定は人手で検証済み (`fixed` / `rejected`) の注記だけ。`--approved` を付けると、
さらに**レビュアが承認したコマ**に絞る (docs/COLLABORATION.md §2.1)。
`fixed` は「誰か 1 人が触った」でしかないので、本気で学習に使う取り出しは
`--approved` を使うこと。承認の段を作った目的がこれ。
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from ..client import ApiError, build_client
from ..exporter import write_dataset
from ..importer import export_project, get_project

NAME = "export"
HELP = "校訂結果を学習データとして書き出す"


def configure(p: argparse.ArgumentParser) -> None:
    p.add_argument("--project", required=True)
    p.add_argument("--out", required=True, help="出力ディレクトリ")
    p.add_argument("--all", action="store_true", help="未検証 (auto/imported) も含める")
    p.add_argument("--approved", action="store_true", help="レビュアが承認したコマだけ")
    p.add_argument("--no-negatives", action="store_true", help="却下領域を書き出さない")


def run(args: argparse.Namespace) -> int:
    client = build_client(args.url, args.api_key)
    try:
        items = export_project(
            client,
            args.project,
            only_verified=not args.all,
            only_approved=args.approved,
        )
        # YOLO のクラス名をプロジェクトの設定から取る。
        #   - クラス一覧 (regionClasses, migrations/0016) があれば その並び順で 1..N
        #   - 無ければ objectLabel (migrations/0015) から 1 クラスだけ
        # 取得に失敗しても書き出し自体は止めない — 既定の "kao" にフォールバックする。
        try:
            project = get_project(client, args.project)
            object_label = (project.get("objectLabel") or {}).get("en") or (
                project.get("objectLabel") or {}
            ).get("ja")
            region_classes = project.get("regionClasses") or None
        except ApiError:
            object_label = None
            region_classes = None
    except ApiError as e:
        sys.exit(str(e))

    if args.approved and not items:
        print(
            "承認済みのコマがありません。画面でレビュアが承認するか、--approved を外してください。",
            file=sys.stderr,
        )

    stats = write_dataset(
        items,
        Path(args.out),
        include_negatives=not args.no_negatives,
        object_label=object_label,
        region_classes=region_classes,
    )
    print(stats.summary())
    print(f"→ {args.out}")
    return 0
