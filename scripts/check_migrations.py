#!/usr/bin/env python3
"""マイグレーションの連番が重複していないかを見る。

並行作業では **2 人が同時に次の番号を取る**ので、実際に 2 度ぶつかった
(0005_comments / 0005_machine_origin、0007_notifications / 0007_kao_origin)。
適用順はファイル名順になるため、同番号だと「どちらが先か」が
アルファベット順という偶然に委ねられる。関連する表を触っていたら壊れる。

docs/PARALLEL_WORK.md は「スキーマ変更は直列」と書いているが、
守られているかを機械で確かめないと同じことが起きる。
"""

import pathlib
import re
import sys
from collections import defaultdict

MIGRATIONS = pathlib.Path(__file__).resolve().parent.parent / "web" / "migrations"


def main() -> int:
    by_number: dict[str, list[str]] = defaultdict(list)
    bad_names: list[str] = []
    for f in sorted(MIGRATIONS.glob("*.sql")):
        m = re.match(r"^(\d{4})_[a-z0-9_]+\.sql$", f.name)
        if not m:
            bad_names.append(f.name)
            continue
        by_number[m.group(1)].append(f.name)

    dupes = {n: fs for n, fs in by_number.items() if len(fs) > 1}
    if bad_names:
        print("命名が NNNN_snake_case.sql になっていません:", file=sys.stderr)
        for n in bad_names:
            print(f"  {n}", file=sys.stderr)
    if dupes:
        print("マイグレーションの連番が重複しています:", file=sys.stderr)
        for n, fs in sorted(dupes.items()):
            print(f"  {n}: {', '.join(fs)}", file=sys.stderr)
        print(
            "\n並行作業で同じ番号を取ったときに出ます。**統合する側が採番し直してください。**\n"
            "  1. git mv web/migrations/<旧>.sql web/migrations/<新>.sql\n"
            "  2. 参照している md / mjs / ts も直す (git grep で探す)\n"
            "  3. 既に適用済みのローカル D1 があれば記録も合わせる:\n"
            "     npx wrangler d1 execute shiryo-studio --local \\\n"
            "       --command \"UPDATE d1_migrations SET name='<新>.sql' WHERE name='<旧>.sql'\"",
            file=sys.stderr,
        )
    if bad_names or dupes:
        return 1
    print(f"マイグレーション {sum(len(v) for v in by_number.values())} 件、連番の重複なし。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
