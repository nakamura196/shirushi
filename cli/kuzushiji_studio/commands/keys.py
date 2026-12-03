"""自分の API キー一覧。

**平文は返らない** (保存されているのは SHA-256 だけ)。ここで見えるのは
先頭数文字・名前・最終利用日時で、鍵そのものは発行時に画面で 1 度だけ表示される。
"""

from __future__ import annotations

import argparse
import json

from ..client import build_client

NAME = "keys"
HELP = "自分の API キー一覧"


def configure(p: argparse.ArgumentParser) -> None:  # noqa: ARG001 - 固有の引数は無い
    pass


def run(args: argparse.Namespace) -> int:
    client = build_client(args.url, args.api_key)
    print(json.dumps(client.get("/keys"), ensure_ascii=False, indent=2))
    return 0
