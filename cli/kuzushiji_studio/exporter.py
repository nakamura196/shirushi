"""校訂結果をファイルに落とす。**この仕組みの出口。**

エディタでの修正は、そのまま次のモデルの教師データになる:

- ``fixed``    … 人が確認・修正した注記 → **正例**
- ``rejected`` … 人が「これは違う」と判定した注記 → **ハードネガティブ**

花押の誤検出は草名 (自筆草書署名) と影字 (紙背への裏写り) が主因という系統性があるので、
rejected を理由付きで書き出せることに意味がある。正例だけでは検出器はそこを学べない。

文字はさらに **「モデルの出力 → 人の最終値」の対**を持つ (API の ``at`` / ``ab``)。
再学習でいちばん効くのがこの対で、単なる正解ラベルより「どこをどう間違えたか」が効く。
以前はモデルの出力が編集履歴 (activity) にしか無く、履歴を刈った瞬間に失われる形だった
(web/migrations/0006_machine_origin.sql)。対は ``pairs.jsonl`` に別ファイルで落とす。

花押も同じ対を持つ (API の ``ap`` / ``ab``、web/migrations/0008_kao_origin.sql)。
こちらは ``kao_pairs.jsonl``。**却下された花押も対に含める** — 草名・影字がハードネガティブ
として効くのと同じで、「モデルが誰の花押だと言って、人が違うと判定したか」まで揃うと
なぜ間違えたかが追える。ファイルを分けてあるのは、文字は読み・花押は人物名と
**列が違って 1 本の JSONL に混ぜられない**から。

取得は API 経由 (importer.export_project)。ここは整形して書くだけ。
"""

from __future__ import annotations

import json
import re
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path


def _slugify(name: str, fallback: str) -> str:
    """YOLO の `dataset.yaml` のクラス名に使える ASCII の短い識別子にする。

    プロジェクトの `objectLabel`（花押・顔など、日英 2 言語で自由入力、migrations/0015）を
    そのままクラス名にすると空白や非 ASCII 文字が混ざりうるので、学習スクリプトが
    素直に読める形に均す。英語が無ければ `fallback`（既定は "kao"、今日までの固定値）を使う。
    """
    s = re.sub(r"[^a-zA-Z0-9]+", "_", name.strip()).strip("_").lower()
    return s or fallback


def _yolo_line(cls: int, b: list[int], w: int, h: int) -> str | None:
    """YOLO の 1 行 (`class cx cy bw bh`、いずれも 0〜1 に正規化)。潰れた矩形は None。"""
    x1, y1, x2, y2 = b
    bw, bh = (x2 - x1) / w, (y2 - y1) / h
    if bw <= 0 or bh <= 0:
        return None
    cx, cy = (x1 + x2) / 2 / w, (y1 + y2) / 2 / h
    return f"{cls} {cx:.6f} {cy:.6f} {bw:.6f} {bh:.6f}"


@dataclass
class ExportStats:
    canvases: int = 0
    chars: int = 0
    kaos: int = 0
    rejected: int = 0
    reasons: Counter = field(default_factory=Counter)
    #: モデルの出力が分かっている文字 (= 対を作れた文字)
    pairs: int = 0
    #: そのうち人が読みを直したもの。**再学習で最も効く部分集合**
    corrected: int = 0
    #: そのうち人が矩形を動かしたもの。読みが合っていても検出のずれとして効く
    moved: int = 0
    #: モデル/インポート元の人物名が分かっている花押 (= 対を作れた花押)
    kao_pairs: int = 0
    #: そのうち人が人物名を直したもの
    kao_corrected: int = 0
    #: そのうち人が矩形を動かしたもの
    kao_moved: int = 0
    #: プロジェクトのクラス一覧に無い値が `p` に入っていた領域の数 (migrations/0016)。
    kao_unclassified: int = 0

    def summary(self) -> str:
        s = f"{self.canvases} コマ / 文字 {self.chars} 件 / 花押 {self.kaos} 件"
        if self.rejected:
            detail = "、".join(f"{k}:{v}" for k, v in self.reasons.most_common())
            s += f"（うち却下 {self.rejected} 件 — {detail}）"
        if self.pairs:
            s += (
                f"\nモデルとの対 {self.pairs} 件"
                f"（読みの訂正 {self.corrected} 件 / 矩形の移動 {self.moved} 件）"
            )
        if self.kao_pairs:
            s += (
                f"\n花押のモデルとの対 {self.kao_pairs} 件"
                f"（人物名の訂正 {self.kao_corrected} 件 / 矩形の移動 {self.kao_moved} 件）"
            )
        if self.kao_unclassified:
            # **黙って捨てない。** 設定に無いクラスの領域は class 1 に寄せて書き出しており、
            # 落としてはいないが、そのままだと学習データのクラスが実態とずれる。
            s += (
                f"\n⚠ プロジェクトの種類一覧に無い値の領域 {self.kao_unclassified} 件を"
                f" class 1 として書き出しました（プロジェクト画面で種類を足すか、値を直してください）"
            )
        return s


def _pair(canvas_id: str, image_url: str, c: dict) -> dict | None:
    """1 文字を「モデルの出力 → 人の最終値」の対にする。対が無ければ None。

    ``at`` が無い文字 = 人が手で足した、または履歴から復元できなかった行。
    ``ab`` が無い文字 = 矩形は動かされていない → モデルの矩形は ``b`` そのもの。
    """
    if "at" not in c:
        return None
    auto_b = c.get("ab") or c["b"]
    return {
        "canvas_id": canvas_id,
        "image_url": image_url,
        # モデルが出したもの
        "auto_text": c["at"],
        "auto_b": auto_b,
        # 人が確定させたもの
        "text": c.get("t", ""),
        "b": c["b"],
        "provenance": c.get("st"),
        # 何が直ったか。学習側でこの 2 つの旗だけ見れば部分集合を作れる
        "text_changed": c["at"] != c.get("t", ""),
        "box_moved": "ab" in c,
    }


def _kao_pair(canvas_id: str, image_url: str, k: dict) -> dict | None:
    """花押 1 件を「モデルの出力 → 人の最終値」の対にする。対が無ければ None。

    ``_pair`` と同じ規則で、読みの代わりに人物名を見る (``ap``)。
    ``rejected`` の行も返す — 「モデルが花押だと言ったが違った」は草名・影字の
    ハードネガティブそのもので、対にすると**何を花押と取り違えたか**まで残る。
    """
    if "ap" not in k:
        return None
    auto_b = k.get("ab") or k["b"]
    return {
        "canvas_id": canvas_id,
        "image_url": image_url,
        # モデル/インポート元が出したもの
        "auto_person": k["ap"],
        "auto_b": auto_b,
        # 人が確定させたもの
        "person": k.get("p", ""),
        "b": k["b"],
        "provenance": k.get("st"),
        # 却下理由 ("草名" / "影字")。rejected の行にだけ入る
        "reason": k.get("nt"),
        # 何が直ったか。学習側でこの 3 つの旗だけ見れば部分集合を作れる
        "person_changed": k["ap"] != k.get("p", ""),
        "box_moved": "ab" in k,
        "rejected": k.get("st") == "rejected",
    }


def write_dataset(
    items: list[dict],
    out_dir: Path,
    *,
    include_negatives: bool = True,
    object_label: str | None = None,
    region_classes: list[dict] | None = None,
) -> ExportStats:
    """出力:

    ``annotations.jsonl``    ネイティブ形式 (そのまま再インポートできる)
    ``pairs.jsonl``          **文字の モデルの出力 → 人の最終値の対**。読みの訂正と矩形の移動
    ``kao_pairs.jsonl``      **花押の同じ対**。人物名の訂正・矩形の移動・却下 (草名/影字)
    ``yolo/labels/*.txt``    YOLO 形式 (class 0=文字, 1=花押)
    ``yolo/images.txt``      ``canvasId <TAB> 画像URL``。画像は保存していないのでここから取る
    ``yolo/negatives.jsonl`` 却下された花押領域 (理由付き)。ハードネガティブ

    ``annotations.jsonl`` の文字は API が返した ``at`` / ``ab`` を、花押は ``ap`` / ``ab``
    をそのまま含む (再インポートで対を失わないため)。``pairs.jsonl`` / ``kao_pairs.jsonl``
    はそこから対だけを抜いた派生で、学習スクリプトが「誤り → 正解」を直接読めるようにする
    ためのもの。
    """
    stats = ExportStats()
    # 領域のクラス → YOLO の class id。プロジェクトが定めた並び順で 1 から振る。
    # `region_classes` が無ければ空の辞書になり、領域は全部 1 に落ちる (従来どおり)。
    class_index: dict[str, int] = {
        str(c.get("id") or ""): i + 1 for i, c in enumerate(region_classes or []) if c.get("id")
    }
    out_dir.mkdir(parents=True, exist_ok=True)
    labels_dir = out_dir / "yolo" / "labels"
    labels_dir.mkdir(parents=True, exist_ok=True)

    image_urls: list[str] = []
    negatives: list[dict] = []
    pairs: list[dict] = []
    kao_pairs: list[dict] = []

    with (out_dir / "annotations.jsonl").open("w", encoding="utf-8") as fp:
        for it in items:
            w, h = int(it.get("width") or 0), int(it.get("height") or 0)
            if w <= 0 or h <= 0:
                continue

            chars = [c for c in it.get("chars", []) if c.get("st") != "rejected"]
            kaos_all = it.get("kaos", [])
            kaos = [k for k in kaos_all if k.get("st") != "rejected"]
            rejected = [k for k in kaos_all if k.get("st") == "rejected"]

            if not chars and not kaos and not rejected:
                continue

            stats.canvases += 1
            stats.chars += len(chars)
            stats.kaos += len(kaos)
            stats.rejected += len(rejected)
            for k in rejected:
                stats.reasons[k.get("nt") or "理由なし"] += 1

            cid = it["canvasId"]
            # 対は **却下された文字も含めて**拾う。「モデルが文字だと思ったが違った」も
            # 学習の材料なので、正例だけに絞らない (花押の rejected と同じ理由)。
            for c in it.get("chars", []):
                p = _pair(cid, it["imageUrl"], c)
                if p is None:
                    continue
                pairs.append(p)
                stats.pairs += 1
                stats.corrected += bool(p["text_changed"])
                stats.moved += bool(p["box_moved"])

            # 花押も同じ。**却下 (草名・影字) も含めて**拾う
            for k in kaos_all:
                kp = _kao_pair(cid, it["imageUrl"], k)
                if kp is None:
                    continue
                kao_pairs.append(kp)
                stats.kao_pairs += 1
                stats.kao_corrected += bool(kp["person_changed"])
                stats.kao_moved += bool(kp["box_moved"])

            fp.write(
                json.dumps(
                    {
                        "image_url": it["imageUrl"],
                        "label": it.get("label"),
                        "width": w,
                        "height": h,
                        "iiif_canvas_id": it.get("iiifCanvasId"),
                        "sha256": it.get("sha256"),
                        "chars": sorted(chars, key=lambda c: c.get("o", 0)),
                        "kaos": kaos_all,
                    },
                    ensure_ascii=False,
                )
                + "\n"
            )

            lines = []
            # class 0 は常に文字。領域は プロジェクトが定めたクラスの並び順で 1, 2, 3 …
            # (migrations/0016)。クラスを定めていないプロジェクトでは領域は全部 1 になり、
            # 今日までの書き出しと 1 バイトも変わらない。
            for e in chars:
                line = _yolo_line(0, e["b"], w, h)
                if line:
                    lines.append(line)
            for e in kaos:
                cls = class_index.get(e.get("p") or "")
                if cls is None:
                    # 設定に無いクラスの領域。**落とさない。** 落とすと学習データから
                    # 静かに消えて、なぜ件数が合わないのか分からなくなる。
                    # 既定 (クラス未設定時と同じ) の 1 に寄せる。
                    # クラス一覧を持つプロジェクトのときだけ「設定に無い」と数える
                    # (一覧が無ければ全部が class 1 なのが正しい姿で、警告する筋合いが無い)。
                    cls = 1
                    if class_index:
                        stats.kao_unclassified += 1
                line = _yolo_line(cls, e["b"], w, h)
                if line:
                    lines.append(line)
            (labels_dir / f"{cid}.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
            image_urls.append(f"{cid}\t{it['imageUrl']}")

            if include_negatives:
                for k in rejected:
                    negatives.append(
                        {
                            "canvas_id": cid,
                            "image_url": it["imageUrl"],
                            "b": k["b"],
                            "reason": k.get("nt") or "",
                        }
                    )

    # **対は 0 件でも必ず書く。** ファイルが無いと、学習側で「対応していない版の書き出し」と
    # 「対が 1 件も無い書き出し」の区別がつかない。
    (out_dir / "pairs.jsonl").write_text(
        "".join(json.dumps(p, ensure_ascii=False) + "\n" for p in pairs), encoding="utf-8"
    )
    (out_dir / "kao_pairs.jsonl").write_text(
        "".join(json.dumps(p, ensure_ascii=False) + "\n" for p in kao_pairs), encoding="utf-8"
    )

    (out_dir / "yolo" / "images.txt").write_text("\n".join(image_urls) + "\n", encoding="utf-8")
    # クラス名の出どころは 2 段:
    #   1. プロジェクトがクラス一覧を定めている (migrations/0016) → その並び順で 1..N
    #   2. 定めていない → objectLabel (migrations/0015)、それも無ければ従来の固定値 "kao"
    # 2 の経路は今日までの書き出しと 1 バイトも変わらない。
    if class_index:
        names = ["  0: char"]
        used: set[str] = {"char"}
        for c in region_classes or []:
            cid = str(c.get("id") or "")
            if not cid:
                continue
            name = (c.get("name") or {}).get("en") or (c.get("name") or {}).get("ja") or cid
            slug = _slugify(name, cid) or cid
            # 同じ slug が 2 つ出ると学習スクリプトがクラスを取り違える。
            # id そのもの、さらに連番を足して必ず一意にする。
            if slug in used:
                slug = _slugify(cid, cid)
            base, n = slug, 2
            while slug in used:
                slug = f"{base}_{n}"
                n += 1
            used.add(slug)
            names.append(f"  {class_index[cid]}: {slug}")
        names_block = "\n".join(names)
    else:
        obj_slug = _slugify(object_label, "kao") if object_label else "kao"
        names_block = f"  0: char\n  1: {obj_slug}"
    (out_dir / "yolo" / "dataset.yaml").write_text(
        "# 画像は保存していないので images.txt の URL から取得すること\n"
        f"names:\n{names_block}\n",
        encoding="utf-8",
    )
    if include_negatives:
        (out_dir / "yolo" / "negatives.jsonl").write_text(
            "".join(json.dumps(n, ensure_ascii=False) + "\n" for n in negatives), encoding="utf-8"
        )

    return stats
