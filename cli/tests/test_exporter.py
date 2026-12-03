"""書き出しに「モデルの出力 → 人の最終値」の対が乗ることのテスト。

再学習でいちばん効くのがこの対で、単なる正解ラベルより「どこをどう間違えたか」が効く。
以前はモデルの出力が編集履歴 (activity) にしか無く、履歴を刈った瞬間に失われる形だった
(web/migrations/0006_machine_origin.sql)。ここが緑でなくなったら、その退行を疑うこと。

花押も同じ対を持つ (web/migrations/0008_kao_origin.sql)。人物名の訂正に加えて、
**却下 (草名・影字) の行も対として残す**のがこちらの勘所。
"""

from __future__ import annotations

import json
from pathlib import Path

from kuzushiji_studio.exporter import write_dataset


def _items() -> list[dict]:
    """API (/projects/{id}/export) が返す形。`at` / `ab` が対を持つ行にだけ付く。"""
    return [
        {
            "canvasId": "cv1",
            "imageUrl": "https://example.invalid/1.jpg",
            "label": "オモテ",
            "width": 2000,
            "height": 3000,
            "chars": [
                # モデルが「侯」と読み、人が「候」に直した
                {"b": [10, 10, 40, 40], "t": "候", "s": 0.9, "o": 0, "st": "fixed", "at": "侯"},
                # 読みは合っていたが、人が矩形を動かした
                {
                    "b": [55, 55, 85, 85], "t": "一", "s": 0.9, "o": 1, "st": "fixed",
                    "at": "一", "ab": [50, 50, 80, 80],
                },
                # 人が「これは文字ではない」と却下した
                {"b": [90, 90, 120, 120], "t": "", "s": 0.7, "o": 2, "st": "rejected", "at": "之"},
                # 人が手で足した文字。モデルの出力が存在しないので対にならない
                {"b": [200, 200, 230, 230], "t": "人", "s": 1, "o": 3, "st": "fixed"},
            ],
            "kaos": [
                # モデルが「足利尊氏」と言い、人が「足利直義」に直した
                {"b": [300, 300, 360, 360], "p": "足利直義", "st": "fixed", "nt": None, "ap": "足利尊氏"},
                # 人物名は合っていたが、人が矩形を動かした
                {
                    "b": [405, 405, 465, 465], "p": "足利尊氏", "st": "fixed", "nt": None,
                    "ap": "足利尊氏", "ab": [400, 400, 460, 460],
                },
                # 人が「これは花押ではない」と却下した (草名 = 自筆の草書署名)
                {"b": [500, 500, 560, 560], "p": "", "st": "rejected", "nt": "草名", "ap": "足利尊氏"},
                # 人が手で足した花押。モデルの出力が存在しないので対にならない
                {"b": [600, 600, 660, 660], "p": "新田義貞", "st": "fixed", "nt": None},
            ],
        }
    ]


def _pairs(out: Path) -> list[dict]:
    return [json.loads(l) for l in (out / "pairs.jsonl").read_text(encoding="utf-8").splitlines()]


def _kao_pairs(out: Path) -> list[dict]:
    return [
        json.loads(l) for l in (out / "kao_pairs.jsonl").read_text(encoding="utf-8").splitlines()
    ]


class TestPairs:
    def test_対だけがpairsに出る(self, tmp_path: Path) -> None:
        stats = write_dataset(_items(), tmp_path)
        pairs = _pairs(tmp_path)

        # 人が手で足した 1 件は対を持たないので出ない
        assert [p["auto_text"] for p in pairs] == ["侯", "一", "之"]
        assert stats.pairs == 3

    def test_読みの訂正と矩形の移動を旗で見分けられる(self, tmp_path: Path) -> None:
        stats = write_dataset(_items(), tmp_path)
        pairs = _pairs(tmp_path)

        corrected = [p for p in pairs if p["text_changed"]]
        assert [(p["auto_text"], p["text"]) for p in corrected] == [("侯", "候"), ("之", "")]

        moved = [p for p in pairs if p["box_moved"]]
        assert [p["auto_b"] for p in moved] == [[50, 50, 80, 80]]
        # 動かされていない行は b がそのままモデルの矩形
        assert pairs[0]["auto_b"] == pairs[0]["b"] == [10, 10, 40, 40]

        assert (stats.corrected, stats.moved) == (2, 1)

    def test_却下された文字も対に含める(self, tmp_path: Path) -> None:
        # 「モデルが文字だと思ったが違った」も学習の材料。花押の rejected と同じ理由
        write_dataset(_items(), tmp_path)
        pairs = _pairs(tmp_path)
        assert [p["auto_text"] for p in pairs if p["provenance"] == "rejected"] == ["之"]

    def test_対が0件でもファイルは作る(self, tmp_path: Path) -> None:
        # 無いと「対応していない版の書き出し」と区別がつかない
        items = _items()
        for c in items[0]["chars"]:
            c.pop("at", None)
            c.pop("ab", None)
        stats = write_dataset(items, tmp_path)
        assert (tmp_path / "pairs.jsonl").read_text(encoding="utf-8") == ""
        assert stats.pairs == 0

    def test_annotations_jsonl_にも_at_が残る(self, tmp_path: Path) -> None:
        # そのまま再インポートすれば対を失わない (API の PUT が `at` を受ける)
        write_dataset(_items(), tmp_path)
        line = json.loads((tmp_path / "annotations.jsonl").read_text(encoding="utf-8").splitlines()[0])
        assert [c.get("at") for c in line["chars"]] == ["侯", "一", None]

    def test_summary_に対の件数が出る(self, tmp_path: Path) -> None:
        stats = write_dataset(_items(), tmp_path)
        assert "モデルとの対 3 件" in stats.summary()
        assert "読みの訂正 2 件" in stats.summary()


class TestKaoPairs:
    """花押の対 (migration 0007)。文字と同じ規則で、読みの代わりに人物名を見る。"""

    def test_対だけがkao_pairsに出る(self, tmp_path: Path) -> None:
        stats = write_dataset(_items(), tmp_path)
        pairs = _kao_pairs(tmp_path)

        # 人が手で足した 1 件は対を持たないので出ない
        assert [p["auto_person"] for p in pairs] == ["足利尊氏"] * 3
        assert [p["person"] for p in pairs] == ["足利直義", "足利尊氏", ""]
        assert stats.kao_pairs == 3

    def test_人物名の訂正と矩形の移動を旗で見分けられる(self, tmp_path: Path) -> None:
        stats = write_dataset(_items(), tmp_path)
        pairs = _kao_pairs(tmp_path)

        corrected = [p for p in pairs if p["person_changed"]]
        assert [(p["auto_person"], p["person"]) for p in corrected] == [
            ("足利尊氏", "足利直義"),
            ("足利尊氏", ""),
        ]

        moved = [p for p in pairs if p["box_moved"]]
        assert [p["auto_b"] for p in moved] == [[400, 400, 460, 460]]
        # 動かされていない行は b がそのままモデルの矩形
        assert pairs[0]["auto_b"] == pairs[0]["b"] == [300, 300, 360, 360]

        assert (stats.kao_corrected, stats.kao_moved) == (2, 1)

    def test_却下された花押も理由付きで対に含める(self, tmp_path: Path) -> None:
        # **ここが花押の勘所。** 草名・影字はハードネガティブとして残す設計なので、
        # 「モデルが誰の花押だと言って、人が違うと判定したか」まで揃える
        write_dataset(_items(), tmp_path)
        rejected = [p for p in _kao_pairs(tmp_path) if p["rejected"]]
        assert [(p["auto_person"], p["reason"]) for p in rejected] == [("足利尊氏", "草名")]

    def test_対が0件でもファイルは作る(self, tmp_path: Path) -> None:
        # 無いと「対応していない版の書き出し」と区別がつかない
        items = _items()
        for k in items[0]["kaos"]:
            k.pop("ap", None)
            k.pop("ab", None)
        stats = write_dataset(items, tmp_path)
        assert (tmp_path / "kao_pairs.jsonl").read_text(encoding="utf-8") == ""
        assert stats.kao_pairs == 0

    def test_annotations_jsonl_にも_ap_が残る(self, tmp_path: Path) -> None:
        # そのまま再インポートすれば対を失わない (API の PUT が `ap` を受ける)
        write_dataset(_items(), tmp_path)
        line = json.loads((tmp_path / "annotations.jsonl").read_text(encoding="utf-8").splitlines()[0])
        assert [k.get("ap") for k in line["kaos"]] == ["足利尊氏"] * 3 + [None]

    def test_summary_に花押の対の件数が出る(self, tmp_path: Path) -> None:
        stats = write_dataset(_items(), tmp_path)
        assert "花押のモデルとの対 3 件" in stats.summary()
        assert "人物名の訂正 2 件" in stats.summary()


class Test_YOLOクラス名:
    """`dataset.yaml` のクラス 1 の名前はプロジェクトの objectLabel から作る (migrations/0015)。"""

    def test_未指定なら既定のkaoのまま(self, tmp_path: Path) -> None:
        write_dataset(_items(), tmp_path)
        yaml = (tmp_path / "yolo" / "dataset.yaml").read_text(encoding="utf-8")
        assert "1: kao" in yaml

    def test_object_labelを渡すとクラス名になる(self, tmp_path: Path) -> None:
        write_dataset(_items(), tmp_path, object_label="face")
        yaml = (tmp_path / "yolo" / "dataset.yaml").read_text(encoding="utf-8")
        assert "1: face" in yaml

    def test_非ASCIIや空白はアンダースコアに均される(self, tmp_path: Path) -> None:
        write_dataset(_items(), tmp_path, object_label="顔 (face)")
        yaml = (tmp_path / "yolo" / "dataset.yaml").read_text(encoding="utf-8")
        assert "1: face" in yaml  # "顔" は非 ASCII なので落ち、"face" だけが残る

    def test_均した結果が空なら既定のkaoに戻る(self, tmp_path: Path) -> None:
        write_dataset(_items(), tmp_path, object_label="花押")
        yaml = (tmp_path / "yolo" / "dataset.yaml").read_text(encoding="utf-8")
        assert "1: kao" in yaml


def _multi_items() -> list[dict]:
    """クラス一覧を持つプロジェクト（顔 + 印章）の書き出し元。

    `p` はクラスの id (migrations/0016)。**同じ列を人物名にもクラスにも使っている**
    という設計上の要点が、ここでそのまま形に出ている。
    """
    return [
        {
            "canvasId": "cv1",
            "imageUrl": "https://example.invalid/1.jpg",
            "label": "1",
            "width": 1000,
            "height": 1000,
            "chars": [],
            "kaos": [
                {"b": [10, 10, 50, 50], "p": "face", "st": "fixed", "nt": None},
                {"b": [60, 60, 100, 100], "p": "seal", "st": "fixed", "nt": None},
                {"b": [110, 110, 150, 150], "p": "face", "st": "imported", "nt": None},
                # 設定に無い値。落とさず class 1 に寄せ、件数を知らせる
                {"b": [200, 200, 240, 240], "p": "ghost", "st": "imported", "nt": None},
            ],
        }
    ]


_CLASSES = [
    {"id": "face", "name": {"ja": "顔", "en": "face"}},
    {"id": "seal", "name": {"ja": "印章", "en": "seal"}},
]


class Test_複数クラスのYOLO書き出し:
    """プロジェクトのクラス一覧 (migrations/0016) が YOLO の class id を決める。"""

    def test_dataset_yaml_に並び順で1からクラスが並ぶ(self, tmp_path: Path) -> None:
        write_dataset(_multi_items(), tmp_path, region_classes=_CLASSES)
        yaml = (tmp_path / "yolo" / "dataset.yaml").read_text(encoding="utf-8")
        assert "0: char" in yaml
        assert "1: face" in yaml
        assert "2: seal" in yaml

    def test_labels_の各行がクラスidになる(self, tmp_path: Path) -> None:
        write_dataset(_multi_items(), tmp_path, region_classes=_CLASSES)
        lines = (tmp_path / "yolo" / "labels" / "cv1.txt").read_text(encoding="utf-8").split()
        # 4 行 × 5 列。1 列目のクラス id だけを見る
        ids = [
            l.split()[0]
            for l in (tmp_path / "yolo" / "labels" / "cv1.txt").read_text(encoding="utf-8").splitlines()
            if l
        ]
        assert ids == ["1", "2", "1", "1"]  # face, seal, face, (設定に無い ghost → 1)
        assert lines  # 空ファイルではない

    def test_設定に無いクラスは落とさず件数を知らせる(self, tmp_path: Path) -> None:
        stats = write_dataset(_multi_items(), tmp_path, region_classes=_CLASSES)
        assert stats.kao_unclassified == 1
        assert "種類一覧に無い値の領域 1 件" in stats.summary()

    def test_クラス一覧を渡さなければ従来どおり全部class1(self, tmp_path: Path) -> None:
        stats = write_dataset(_multi_items(), tmp_path)
        yaml = (tmp_path / "yolo" / "dataset.yaml").read_text(encoding="utf-8")
        assert yaml.strip().endswith("1: kao")
        ids = [
            l.split()[0]
            for l in (tmp_path / "yolo" / "labels" / "cv1.txt").read_text(encoding="utf-8").splitlines()
            if l
        ]
        assert ids == ["1", "1", "1", "1"]
        # クラス一覧が無いプロジェクトでは「設定に無いクラス」という概念が無い
        assert stats.kao_unclassified == 0

    def test_英名が同じクラスでもslugが衝突しない(self, tmp_path: Path) -> None:
        classes = [
            {"id": "a", "name": {"ja": "顔", "en": "face"}},
            {"id": "b", "name": {"ja": "顔（横）", "en": "face"}},
        ]
        write_dataset(_multi_items(), tmp_path, region_classes=classes)
        yaml = (tmp_path / "yolo" / "dataset.yaml").read_text(encoding="utf-8")
        assert "1: face" in yaml
        # 2 つ目は id ("b") へ退避する。同じ名前が 2 つ並ぶと学習側がクラスを取り違える
        assert "2: b" in yaml
