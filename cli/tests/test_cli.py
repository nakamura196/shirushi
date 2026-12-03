"""CLI の組み立てと、サーバに投げる URL のテスト。

ここで見るのは**画面と同じ問い合わせを組み立てられているか**。実際の送信は
`client.py` の 1 箇所に閉じているので、URL さえ合っていれば口は一致する。
"""

from __future__ import annotations

import pytest

from kuzushiji_studio.cli import build_parser
from kuzushiji_studio.client import query
from kuzushiji_studio.commands import COMMANDS, comments, notifications, marks, search


def parse(argv: list[str]):
    return build_parser().parse_args(argv)


class TestQuery:
    def test_日本語をpercent_encodeする(self) -> None:
        # 素の f-string で URL に入れると urllib が ASCII しか送れずに落ちる
        assert query(q="花") == "?q=%E8%8A%B1"

    def test_空とNoneとFalseのキーは落とす(self) -> None:
        assert query(q="", kind=None, all=False, limit=200) == "?limit=200"

    def test_Trueは1になる(self) -> None:
        assert query(approved=True) == "?approved=1"

    def test_何も無ければ空文字(self) -> None:
        assert query(a=None, b="") == ""


class TestSearchCommand:
    def test_1文字は字形検索の_URL_になる(self) -> None:
        args = parse(["search", "--project", "p1", "--q", "花"])
        assert search.build_path(args) == "/projects/p1/search?q=%E8%8A%B1&limit=200"

    def test_2文字以上も同じ口に投げる(self) -> None:
        # 振り分けはサーバ側 (入力の長さで決める) という約束
        args = parse(["search", "--project", "p1", "--q", "候之間"])
        assert "q=%E5%80%99%E4%B9%8B%E9%96%93" in search.build_path(args)

    def test_花押と絞り込み(self) -> None:
        args = parse(
            ["search", "--project", "p1", "--kind", "kao", "--q", "某", "--verified", "--source", "s1"]
        )
        path = search.build_path(args)
        assert "kind=kao" in path
        assert "provenance=verified" in path
        assert "source=s1" in path

    def test_承認済みの絞り込みは出所と重ねて掛かる(self) -> None:
        # --verified (注記を人が直した) と --approved (レビュアがコマを承認した) は別の軸。
        # 片方が片方を上書きすると「承認済みのコマの却下だけ」が引けなくなる。
        args = parse(["search", "--project", "p1", "--verified", "--approved"])
        path = search.build_path(args)
        assert "provenance=verified" in path
        assert "approved=1" in path

    def test_承認済みを指定しなければ_approved_は付かない(self) -> None:
        assert "approved" not in search.build_path(parse(["search", "--project", "p1"]))

    def test_生成AIの再検証で絞れる(self) -> None:
        # 「機械が違うと言っているのに誰も見ていない」= レビューの入口。
        # provenance の軸とは独立なので、重ねて掛かること。
        args = parse(
            ["search", "--project", "p1", "--kind", "kao", "--machine", "reject", "--unreviewed"]
        )
        path = search.build_path(args)
        assert "machine=reject" in path
        assert "unreviewed=1" in path

    def test_機械と人の食い違いを引ける(self) -> None:
        args = parse(["search", "--project", "p1", "--machine", "reject", "--verified"])
        path = search.build_path(args)
        assert "machine=reject" in path
        assert "provenance=verified" in path

    def test_検索語なしは一覧(self) -> None:
        assert search.build_path(parse(["search", "--project", "p1"])) == "/projects/p1/search?limit=200"

    def test_旧名の_text_も受ける(self) -> None:
        args = parse(["search", "--project", "p1", "--text", "花"])
        assert "q=%E8%8A%B1" in search.build_path(args)


class TestSearchOutput:
    def test_字種一覧(self) -> None:
        res = {"inventory": [{"text": "候", "count": 12}]}
        assert search.format_rows(res) == ["候\t12"]

    def test_字形は_IIIF_の_region_形式で座標を出す(self) -> None:
        res = {
            "hits": [
                {
                    "canvasLabel": "1 オ",
                    "text": "花",
                    "b": [10, 20, 60, 90],
                    "provenance": "fixed",
                    "imageUrl": "https://x.org/iiif/p1/full/max/0/default.jpg",
                }
            ]
        }
        # x,y,w,h — IIIF Image API の region にそのまま貼れる
        assert search.format_rows(res)[0].split("\t")[2] == "10,20,50,70"

    def test_語句は前後の文脈付きで出す(self) -> None:
        res = {
            "phrases": [
                {
                    "canvasLabel": "2 ウ",
                    "before": "右",
                    "match": "近衛",
                    "after": "大将",
                    "b": [0, 0, 10, 10],
                    "imageUrl": "https://x.org/a.jpg",
                }
            ]
        }
        assert "右【近衛】大将" in search.format_rows(res)[0]

    def test_タブを含む値で列がずれない(self) -> None:
        res = {"inventory": [{"text": "a\tb", "count": 1}]}
        assert search.format_rows(res)[0].count("\t") == 1


class TestExportCommand:
    def test_approvedを渡せる(self) -> None:
        args = parse(["export", "--project", "p1", "--out", "./o", "--approved"])
        assert args.approved is True

    def test_既定は承認で絞らない(self) -> None:
        args = parse(["export", "--project", "p1", "--out", "./o"])
        assert args.approved is False


class TestRegistry:
    @pytest.mark.parametrize("mod", COMMANDS, ids=lambda m: m.NAME)
    def test_サブコマンドの約束を満たす(self, mod) -> None:
        assert isinstance(mod.NAME, str) and mod.NAME
        assert isinstance(mod.HELP, str) and mod.HELP
        assert callable(mod.configure) and callable(mod.run)

    def test_全部が共通の接続引数を持つ(self) -> None:
        for mod in COMMANDS:
            args = parse([mod.NAME] + _minimal_args(mod.NAME))
            assert hasattr(args, "url") and hasattr(args, "api_key")


def _minimal_args(name: str) -> list[str]:
    return {
        "import": ["f.jsonl", "--project", "p", "--title", "t"],
        "export": ["--project", "p", "--out", "o"],
        "search": ["--project", "p"],
        "comments": ["--canvas", "c1"],
        "notifications": ["--project", "p"],
        "marks": ["--canvas", "c1"],
    }.get(name, [])


class TestCommunityCommands:
    """コメント / 通知 / あっぱれ。**画面と CLI が同じ /api/v1 を通る**という約束の穴埋め。

    片方でしか通らない道ができると、一括投入したデータに CLI からコメントを付けられない、
    といった非対称が後から効いてくる。
    """

    def test_注記を名指ししたコメントを組み立てる(self) -> None:
        args = parse(["comments", "--canvas", "c1", "--add", "読めない", "--char", "ch1"])
        # 名指しは片方だけだと「何を指しているか」が消えるので、必ず 2 つ揃える
        assert comments.build_body(args) == {
            "body": "読めない",
            "targetKind": "char",
            "targetId": "ch1",
        }

    def test_添削希望として出せる(self) -> None:
        args = parse(["comments", "--canvas", "c1", "--add", "見てほしい", "--ask-help"])
        assert comments.build_body(args) == {"body": "見てほしい", "asksHelp": True}

    def test_名指ししなければ対象は付かない(self) -> None:
        args = parse(["comments", "--canvas", "c1", "--add", "全体の話"])
        assert comments.build_body(args) == {"body": "全体の話"}

    def test_返信は親の保留を指す(self) -> None:
        args = parse(["comments", "--canvas", "c1", "--reply", "h1", "--add", "こうです"])
        assert comments.build_body(args) == {"body": "こうです", "parentId": "h1"}

    def test_未解決の添削希望はプロジェクト単位で引く(self) -> None:
        args = parse(["comments", "--project", "p1", "--pending", "--limit", "10"])
        assert comments.help_path(args) == "/projects/p1/help?limit=10"

    def test_これまでの保留はプロジェクト単位で引く(self) -> None:
        args = parse(["comments", "--project", "p1", "--holds", "--status", "resolved", "--limit", "10"])
        assert comments.holds_path(args) == "/projects/p1/holds?status=resolved&limit=10"

    def test_保留は返信と決め方を字下げして続ける(self) -> None:
        lines = comments.hold_lines({
            "id": "h1", "resolvedAt": "2026-11-20", "sourceTitle": "桐壺", "canvasLabel": "p.15",
            "rowNumber": 3, "rowText": "いづれの御時にか", "userName": "A", "body": "迷った",
            "replies": [{"userName": "B", "body": "こうです"}], "resolution": "底本どおり",
        })
        assert len(lines) == 3
        assert lines[0].split("\t")[:5] == ["h1", "解決", "桐壺", "p.15 3行目", "いづれの御時にか"]
        assert lines[1].split("\t")[-1] == "こうです"
        assert lines[2].split("\t")[-1] == "底本どおり"

    def test_消された行はそうと分かる(self) -> None:
        lines = comments.hold_lines({"id": "h1", "rowText": None, "rowNumber": None, "body": "x", "replies": []})
        assert "(消された行)" in lines[0]

    def test_通知の一覧(self) -> None:
        args = parse(["notifications", "--project", "p1"])
        assert notifications.build_path(args) == "/projects/p1/notifications?limit=30"

    def test_印は対象を1つだけ指す(self) -> None:
        assert marks.build_body(parse(["marks", "--canvas", "c1", "--kao", "k1"])) == {
            "targetKind": "kao",
            "targetId": "k1",
            "kind": "exemplar",
        }
        # --whole はコマそのものが対象 (targetId はコマ id)
        assert marks.build_body(parse(["marks", "--canvas", "c1", "--whole"])) == {
            "targetKind": "canvas",
            "targetId": "c1",
            "kind": "exemplar",
        }

    def test_追認は別の印として送る(self) -> None:
        # 手本と追認は意味が違うので、同じ注記に両方付けられる (排他にしない)
        body = marks.build_body(parse(["marks", "--canvas", "c1", "--kao", "k1", "--kind", "second"]))
        assert body == {"targetKind": "kao", "targetId": "k1", "kind": "second"}

    def test_印は指定が無ければ一覧を読むだけ(self) -> None:
        assert marks.build_body(parse(["marks", "--canvas", "c1"])) is None
