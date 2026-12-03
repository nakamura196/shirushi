"""Shirushi (Shirushi) CLI。

    shiryo-studio projects
    shiryo-studio import  --project <id> --title "某家文書" --format jsonl data.jsonl
    shiryo-studio export  --project <id> --out ./dataset --approved
    shiryo-studio search  --project <id> --q 候之間
    shiryo-studio comments --canvas <id> --add "この字が読めない" --ask-help
    shiryo-studio notifications --project <id> --unread
    shiryo-studio praises --canvas <id> --char <char-id>

接続先とキーは環境変数で渡す (平文をディスクに置かないため):

    export SHIRYO_STUDIO_URL=https://shiryo-studio.example.workers.dev
    SHIRYO_API_KEY="$(op read 'op://Personal/shiryo-studio/api_key')" \\
      shiryo-studio projects

中身は `commands/` に 1 コマンド 1 ファイルで置いてある。ここは組み立てるだけ。
"""

from __future__ import annotations

import argparse

from .commands import COMMANDS
from .commands._common import add_common


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(prog="shiryo-studio", description="Shirushi (Shirushi) CLI")
    sub = ap.add_subparsers(dest="cmd", required=True)
    for mod in COMMANDS:
        # description はモジュールの docstring をそのまま出す。整形を潰されると
        # 使用例が 1 行に繋がって読めなくなるので Raw のまま渡す。
        p = sub.add_parser(
            mod.NAME,
            help=mod.HELP,
            description=mod.__doc__,
            formatter_class=argparse.RawDescriptionHelpFormatter,
        )
        add_common(p)
        mod.configure(p)
        p.set_defaults(func=mod.run)
    return ap


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
