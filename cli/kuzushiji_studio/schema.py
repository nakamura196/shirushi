"""CLI 側のドメイン型。

契約は docs/DATA_MODEL.md。TypeScript 側 (web/src/storage/types.ts) と同じ構造を表す。

コマ ID はサーバが振る (ランダム)。CLI は ID を導かず、登録の応答で返る ID を使う。
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

# 順位は viewer < editor < reviewer < owner。
# reviewer は editor の全部に加えて、コマの承認・差し戻しができる。
Role = Literal["owner", "reviewer", "editor", "viewer"]
Provenance = Literal["auto", "imported", "fixed", "rejected"]
# needs_review は editor による「見てください」の申告、approved は reviewer による承認。
# 旧 "done" は 0002_review_workflow.sql で "approved" に移行済み (docs/COLLABORATION.md §2)。
CanvasStatus = Literal["untouched", "in_progress", "needs_review", "approved"]

BBox = tuple[int, int, int, int]

# API が 1 リクエストで受ける注記の上限 (サーバ側と同値)。
MAX_CHARS_PER_CANVAS = 20000
MAX_KAOS_PER_CANVAS = 2000


def round3(x: float) -> float:
    """スコアは小数第 3 位まで。"""
    return round(float(x), 3)


def int_box(b) -> BBox:
    """bbox を整数に丸める。原寸ピクセルなので小数は不要。"""
    return (round(b[0]), round(b[1]), round(b[2]), round(b[3]))


@dataclass
class CharEntry:
    b: BBox
    t: str = ""
    s: float = 1.0
    o: int = 0
    st: Provenance = "imported"
    r: float | None = None
    # 1 字ごとの項目の値 (項目名 → 値。web/migrations/0021_char_attrs.sql)。
    # 何も入れない字は None のまま送らない。
    attrs: dict[str, str] | None = None

    def to_api(self) -> dict:
        d: dict = {
            "b": list(int_box(self.b)),
            "t": self.t,
            "s": round3(self.s),
            "o": int(self.o),
            "st": self.st,
        }
        if self.r is not None:
            d["r"] = round3(self.r)
        if self.attrs:
            d["attrs"] = dict(self.attrs)
        return d


@dataclass
class KaoEntry:
    b: BBox
    p: str = ""
    s: float = 1.0
    st: Provenance = "imported"
    pid: str | None = None
    nt: str | None = None
    # 機械の意見 {verdict, conf, reason, by, at} (migrations/0009)。判定ではなく材料
    m: dict | None = None
    # Per-region field values (field name -> value; web/migrations/0026_export_profiles.sql).
    # Left as None and not sent when the region has none, like CharEntry.attrs.
    attrs: dict[str, str] | None = None

    def to_api(self) -> dict:
        d: dict = {"b": list(int_box(self.b)), "s": round3(self.s), "p": self.p, "st": self.st}
        if self.pid:
            d["pid"] = self.pid
        if self.nt:
            d["nt"] = self.nt
        if self.m:
            d["m"] = self.m
        if self.attrs:
            d["attrs"] = dict(self.attrs)
        return d


@dataclass
class CanvasInput:
    """インポート 1 コマぶんの入力。"""

    image_url: str
    label: str
    width: int
    height: int
    order: int = 0
    iiif_canvas_id: str | None = None
    thumb_url: str | None = None
    sha256: str | None = None
    chars: list[CharEntry] = field(default_factory=list)
    kaos: list[KaoEntry] = field(default_factory=list)

    def validate(self) -> None:
        if not self.image_url:
            raise ValueError("image_url は必須です")
        if self.width <= 0 or self.height <= 0:
            raise ValueError(
                f"{self.image_url}: width/height が必要です "
                "(注記の座標の基準になるため)。--probe を付けると画像を取得して測ります。"
            )
        if len(self.chars) > MAX_CHARS_PER_CANVAS:
            raise ValueError(
                f"{self.image_url}: 文字数 {len(self.chars)} が上限 {MAX_CHARS_PER_CANVAS} を超えています。"
            )
        if len(self.kaos) > MAX_KAOS_PER_CANVAS:
            raise ValueError(f"{self.image_url}: 花押数が上限 {MAX_KAOS_PER_CANVAS} を超えています。")
