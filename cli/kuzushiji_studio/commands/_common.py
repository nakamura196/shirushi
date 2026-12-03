"""サブコマンドが共通で使う小物。

**1 サブコマンド = 1 ファイル**にしてあるのは、複数人 (複数エージェント) が別々の
コマンドを同時に足しても同じファイルを奪い合わないようにするため
(docs/PARALLEL_WORK.md)。共通で要るものだけここに置く。
"""

from __future__ import annotations

import argparse

from ..client import query


def add_common(p: argparse.ArgumentParser) -> None:
    """接続先とキー。全サブコマンドに付ける。"""
    p.add_argument("--url", help="アプリの URL (既定: 環境変数 SHIRYO_STUDIO_URL)")
    p.add_argument("--api-key", help="API キー (既定: 環境変数 SHIRYO_API_KEY)")


def tsv(*cells: object) -> str:
    """TSV 1 行。タブ・改行を潰して列がずれないようにする。"""
    return "\t".join(str(c).replace("\t", " ").replace("\n", " ") for c in cells)


__all__ = ["add_common", "query", "tsv"]
