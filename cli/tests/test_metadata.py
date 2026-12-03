"""書誌メタデータの取り込みファイルの読み方。

表計算から来る CSV は、書き込み先の列の取り違え・空のセル・見出しの重複が起きやすい。
**空のセルで既存の値を消さない**ことと、見出しの重複を潰さないことを見る。
"""

from __future__ import annotations

from pathlib import Path

import pytest

from kuzushiji_studio.commands.metadata import FormatError, read_csv, read_jsonl


def write(tmp_path: Path, name: str, text: str) -> Path:
    p = tmp_path / name
    p.write_text(text, encoding="utf-8")
    return p


def test_CSVの列が項目とリンクになる(tmp_path: Path) -> None:
    p = write(
        tmp_path,
        "m.csv",
        "iiif_canvas_id,紙番号,年代,link:元のデータベース\n"
        "https://x.invalid/c/1,1,元弘三年,https://db.invalid/1\n",
    )
    assert read_csv(p) == [
        {
            "iiifCanvasId": "https://x.invalid/c/1",
            "metadata": [{"label": "紙番号", "value": "1"}, {"label": "年代", "value": "元弘三年"}],
            "links": [{"label": "元のデータベース", "url": "https://db.invalid/1"}],
        }
    ]


def test_空のセルは送らない_既存を消さない(tmp_path: Path) -> None:
    p = write(tmp_path, "m.csv", "source_title,請求番号,備考\n某家文書,A-1,\n")
    assert read_csv(p)[0]["metadata"] == [{"label": "請求番号", "value": "A-1"}]


def test_見出しの重複は複数の組になる(tmp_path: Path) -> None:
    p = write(tmp_path, "m.csv", "canvas_id,作者,作者\nc1,甲,乙\n")
    assert read_csv(p)[0]["metadata"] == [{"label": "作者", "value": "甲"}, {"label": "作者", "value": "乙"}]


def test_BOM付きのCSVも読める(tmp_path: Path) -> None:
    p = tmp_path / "m.csv"
    p.write_bytes("﻿canvas_id,a\nc1,1\n".encode("utf-8"))
    assert read_csv(p)[0]["canvasId"] == "c1"


def test_書き込み先が0個や2個なら行番号つきで止める(tmp_path: Path) -> None:
    with pytest.raises(FormatError, match="m.csv:2"):
        read_csv(write(tmp_path, "m.csv", "canvas_id,image_url,a\nc1,https://x.invalid/1.jpg,1\n"))
    with pytest.raises(FormatError, match="m.csv:2"):
        read_csv(write(tmp_path, "m.csv", "canvas_id,a\n,1\n"))


def test_JSONLはsnake_caseでもcamelCaseでもよい(tmp_path: Path) -> None:
    p = write(
        tmp_path,
        "m.jsonl",
        '{"source_title":"某家文書","metadata":[{"label":"請求番号","value":"A-1"}]}\n'
        '\n'
        '{"imageUrl":"https://x.invalid/1.jpg","links":[{"url":"https://db.invalid/1"}]}\n',
    )
    items = read_jsonl(p)
    assert items[0]["sourceTitle"] == "某家文書"
    assert items[1] == {"imageUrl": "https://x.invalid/1.jpg", "metadata": [], "links": [{"url": "https://db.invalid/1"}]}
