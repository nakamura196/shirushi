"""検出済みデータの一括投入。

    shiryo-studio import --project <id> --title "某家文書" --format jsonl data.jsonl

コマ ID は画像 URL から決定的に導くので、同じファイルを二度流しても重複しない。
既に人が直した注記 (`fixed` / `rejected`) はサーバ側で保持される。

`width` / `height` は**注記の座標の基準**なので必須。入力に無ければ `--probe` で
画像を 1 枚ずつ取得して測る (要 Pillow)。
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from ..client import ApiError, build_client
from ..formats import READERS, probe_image
from ..importer import import_canvases

NAME = "import"
HELP = "検出済みデータを一括投入"


def configure(p: argparse.ArgumentParser) -> None:
    p.add_argument("file")
    p.add_argument("--project", required=True, help="プロジェクト ID")
    p.add_argument("--title", required=True, help="史料名 (同名があれば再利用)")
    p.add_argument("--format", choices=sorted(READERS), default="jsonl")
    p.add_argument("--url-template", help="COCO 用。例 'https://example.ac.jp/img/{file_name}'")
    p.add_argument(
        "--probe",
        action="store_true",
        help="画像を取得して width/height/sha256 を測る (要 Pillow)",
    )
    p.add_argument("--dry-run", action="store_true")


def run(args: argparse.Namespace) -> int:
    path = Path(args.file)
    if not path.exists():
        sys.exit(f"ファイルがありません: {path}")

    reader = READERS[args.format]
    canvases = reader(path, args.url_template) if args.format == "coco" else reader(path)
    if not canvases:
        sys.exit("読み込めるコマがありませんでした。")

    if args.probe:
        print(f"画像を取得して寸法を測っています ({len(canvases)} コマ)…", file=sys.stderr)
        for i, ci in enumerate(canvases, 1):
            if ci.width and ci.height:
                continue
            try:
                ci.width, ci.height, ci.sha256 = probe_image(ci.image_url)
            except Exception as e:  # noqa: BLE001 - 1 件の失敗で全体を止めない
                print(f"  [{i}] {ci.image_url}: {e}", file=sys.stderr)
            if i % 20 == 0:
                print(f"  {i}/{len(canvases)}", file=sys.stderr)

    missing = [c for c in canvases if c.width <= 0 or c.height <= 0]
    if missing:
        sys.exit(
            f"{len(missing)} コマに width/height がありません（注記の座標の基準になるので必須です）。\n"
            f"  例: {missing[0].image_url}\n"
            "入力に width/height を含めるか、--probe を付けて実行してください。"
        )
    for c in canvases:
        c.validate()

    total_chars = sum(len(c.chars) for c in canvases)
    total_kaos = sum(len(c.kaos) for c in canvases)
    print(f"{len(canvases)} コマ / 文字 {total_chars} 件 / 花押 {total_kaos} 件")
    if args.dry_run:
        print("--dry-run のため送信しません。")
        return 0

    client = build_client(args.url, args.api_key)
    try:
        stats = import_canvases(
            client,
            args.project,
            args.title,
            canvases,
            imported_from=f"{args.format}:{path.name}",
            progress=lambda done, total: print(f"  コマ登録 {done}/{total}", file=sys.stderr),
        )
    except ApiError as e:
        sys.exit(str(e))

    print(stats.summary())
    for url, reason in stats.failures[:10]:
        print(f"  失敗: {url} — {reason}", file=sys.stderr)
    return 1 if stats.failures else 0
