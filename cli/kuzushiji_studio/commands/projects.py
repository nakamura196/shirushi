"""参加しているプロジェクトの一覧。"""

from __future__ import annotations

import argparse

from ..client import build_client
from ._common import tsv

NAME = "projects"
HELP = "参加しているプロジェクト一覧"


def configure(p: argparse.ArgumentParser) -> None:  # noqa: ARG001 - 固有の引数は無い
    pass


def run(args: argparse.Namespace) -> int:
    client = build_client(args.url, args.api_key)
    projects = client.get("/projects").get("projects", [])
    if not projects:
        print("参加しているプロジェクトがありません。")
        return 0
    for p in projects:
        print(tsv(p["id"], p["title"], f"{p['nCanvases']} コマ / {p['nChars']} 文字", p["role"]))
    return 0
