"""サブコマンドの登録簿。

**1 サブコマンド = 1 ファイル**。各モジュールは次の 4 つを公開する:

    NAME      サブコマンド名
    HELP      1 行の説明 (--help に出る)
    configure(parser)  固有の引数を足す (--url / --api-key は共通で付く)
    run(args) -> int   実行して終了コードを返す

コマンドを足す時に触る共有ファイルは、この `COMMANDS` の 1 行だけ。
追記しかしないので、別々のコマンドを同時に足しても衝突しない
(docs/PARALLEL_WORK.md)。
"""

from __future__ import annotations

from . import comments, export, import_, keys, marks, metadata, notifications, projects, search

COMMANDS = [projects, import_, export, search, comments, notifications, marks, keys, metadata]
