"""コメントと添削希望 (docs/COLLABORATION.md §5-5)。

    shiryo-studio comments --canvas <id>                       1 コマ分を読む
    shiryo-studio comments --canvas <id> --add "この字が読めない"
    shiryo-studio comments --canvas <id> --add "..." --char <char-id>   注記を名指し
    shiryo-studio comments --canvas <id> --add "..." --ask-help          添削希望として出す
    shiryo-studio comments --canvas <id> --reply <comment-id> --add "..."   保留に返信する
    shiryo-studio comments --resolve <comment-id>              解決にする
    shiryo-studio comments --resolve <comment-id> --note "どう決めたか"      解決にして一行残す
    shiryo-studio comments --reopen  <comment-id>              解決を取り消す
    shiryo-studio comments --delete  <comment-id>
    shiryo-studio comments --project <id> --pending            未解決の添削希望 (古い順)
    shiryo-studio comments --project <id> --holds [--status resolved]   これまでの保留 (返信と決め方つき)

みんなで翻刻の「編集コメント」「添削希望」に相当する。あちらはコマ 1 枚の翻刻テキストが
単位だが、こちらは `--char` / `--kao` で**注記を名指しできる**（「この字が読めない」を
字そのものに刺せる）。

**解決は削除ではない。** やり取りは後から読む文脈になるので、閉じるだけで残す。
消せるのは書いた本人と owner だけ。
"""

from __future__ import annotations

import argparse
import sys

from ..client import build_client
from ._common import query, tsv

NAME = "comments"
HELP = "コメント / 添削希望の読み書き"


def configure(p: argparse.ArgumentParser) -> None:
    p.add_argument("--canvas", help="コマ id (一覧・投稿)")
    p.add_argument("--project", help="プロジェクト id (--pending で使う)")
    p.add_argument("--add", metavar="本文", help="コメントを投稿する")
    p.add_argument("--char", help="この文字注記を名指しする (--add と一緒に)")
    p.add_argument("--kao", help="この花押注記を名指しする (--add と一緒に)")
    p.add_argument("--ask-help", action="store_true", help="添削希望として出す")
    p.add_argument("--reply", metavar="コメントid", help="この保留 (親のコメント) への返信にする (--canvas と --add が要る)")
    p.add_argument("--note", metavar="一行", help="--resolve と一緒に、どう決めたかを残す (500 文字まで)")
    p.add_argument("--resolve", metavar="コメントid", help="解決にする")
    p.add_argument("--reopen", metavar="コメントid", help="解決を取り消す")
    p.add_argument("--delete", metavar="コメントid", help="消す (本人と owner だけ)")
    p.add_argument("--pending", action="store_true", help="未解決の添削希望 (--project と一緒に)")
    p.add_argument("--holds", action="store_true", help="これまでの保留を、返信と決め方つきで (--project と一緒に)")
    p.add_argument("--status", choices=["all", "open", "resolved"], default="all", help="--holds で出す保留")
    p.add_argument("--limit", type=int, default=50)


def build_body(args: argparse.Namespace) -> dict:
    """投稿の中身。名指しは片方だけだと「何を指しているか」が消えるので両方付ける。"""
    body: dict = {"body": args.add}
    if args.char:
        body["targetKind"] = "char"
        body["targetId"] = args.char
    elif args.kao:
        body["targetKind"] = "kao"
        body["targetId"] = args.kao
    if args.ask_help:
        body["asksHelp"] = True
    if getattr(args, "reply", None):
        # 返信は保留の対象を引き継ぐので、名指しや --ask-help は付けない
        body = {"body": args.add, "parentId": args.reply}
    return body


def help_path(args: argparse.Namespace) -> str:
    return f"/projects/{args.project}/help" + query(limit=args.limit)


def holds_path(args: argparse.Namespace) -> str:
    return f"/projects/{args.project}/holds" + query(status=args.status, limit=args.limit)


def hold_lines(h: dict) -> list[str]:
    """1 件の保留を TSV の行に。返信と決め方は、その下に字下げした行で続ける。"""
    state = "解決" if h.get("resolvedAt") else "未解決"
    row = "(消された行)" if h.get("rowText") is None else h["rowText"]
    where = h.get("canvasLabel", "") + (f" {h['rowNumber']}行目" if h.get("rowNumber") else "")
    lines = [tsv(h["id"], state, h.get("sourceTitle", ""), where, row, h.get("userName", ""), h["body"])]
    for r in h.get("replies", []):
        lines.append(tsv("", "  返信", "", "", "", r.get("userName", ""), r["body"]))
    if h.get("resolution"):
        lines.append(tsv("", "  決め方", "", "", "", "", h["resolution"]))
    return lines


def _row(c: dict) -> str:
    mark = "返信" if c.get("parentId") else ("要添削" if c.get("asksHelp") else "コメント")
    # 解決は削除ではないので、閉じたものも一覧に残る (resolvedAt が入るだけ)。
    state = "解決" if c.get("resolvedAt") else "未解決"
    target = f"{c['targetKind']}:{c['targetId']}" if c.get("targetKind") else "-"
    return tsv(c["id"], mark, state, c.get("userName") or c.get("userId") or "", target, c["body"])


def run(args: argparse.Namespace) -> int:
    client = build_client(args.url, args.api_key)

    # --- 1 件の操作 (id を直接指す) ---
    if args.resolve or args.reopen:
        cid = args.resolve or args.reopen
        payload: dict = {"resolved": bool(args.resolve)}
        if args.note and args.resolve:
            payload["resolution"] = args.note
        res = client.patch(f"/comments/{cid}", payload)
        print(_row(res["comment"]))
        return 0
    if args.delete:
        client.delete(f"/comments/{args.delete}")
        print(f"消しました: {args.delete}", file=sys.stderr)
        return 0

    # --- 未解決の添削希望 (プロジェクト全体) ---
    if args.pending:
        if not args.project:
            sys.exit("--pending には --project が要ります")
        rows = client.get(help_path(args)).get("requests", [])
        for r in rows:
            print(tsv(r["id"], r.get("canvasLabel", ""), r.get("userName", ""), r["body"]))
        print(f"— {len(rows)} 件", file=sys.stderr)
        return 0

    # --- これまでの保留 (解いたものも、返信と決め方つきで) ---
    if args.holds:
        if not args.project:
            sys.exit("--holds には --project が要ります")
        rows = client.get(holds_path(args)).get("holds", [])
        for h in rows:
            print("\n".join(hold_lines(h)))
        print(f"— {len(rows)} 件", file=sys.stderr)
        return 0

    if not args.canvas:
        sys.exit("--canvas か --project --pending / --holds を指定してください")

    # --- 投稿 ---
    if args.reply and not args.add:
        sys.exit("--reply には --add (返信の本文) が要ります")
    if args.add:
        if args.char and args.kao:
            sys.exit("--char と --kao は同時に指定できません")
        if args.reply and (args.char or args.kao or args.ask_help):
            sys.exit("--reply は --char / --kao / --ask-help と同時に指定できません")
        res = client.post(f"/canvases/{args.canvas}/comments", build_body(args))
        print(_row(res["comment"]))
        return 0

    # --- 1 コマ分を読む ---
    rows = client.get(f"/canvases/{args.canvas}/comments").get("comments", [])
    for c in rows:
        print(_row(c))
    print(f"— {len(rows)} 件", file=sys.stderr)
    return 0
