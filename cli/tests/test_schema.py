"""スキーマの契約テスト。"""

import pytest

from kuzushiji_studio.schema import (
    CanvasInput,
    CharEntry,
    KaoEntry,
    int_box,
    round3,
)


def test_round3_and_int_box():
    assert round3(0.123456) == 0.123
    assert int_box([1.4, 2.6, 3.5, 4.49]) == (1, 3, 4, 4)


def test_validate_requires_dimensions():
    ci = CanvasInput(image_url="https://x/y.jpg", label="1", width=0, height=0)
    with pytest.raises(ValueError, match="width/height"):
        ci.validate()


def test_to_api_shapes():
    c = CharEntry(b=(1, 2, 3, 4), t="花", s=0.9123, o=0)
    assert c.to_api() == {"b": [1, 2, 3, 4], "t": "花", "s": 0.912, "o": 0, "st": "imported"}

    k = KaoEntry(b=(5, 6, 7, 8), p="足利義満", st="rejected", nt="草名")
    d = k.to_api()
    # 却下は削除ではなく、理由付きで残る (ハードネガティブになる)
    assert d["st"] == "rejected" and d["nt"] == "草名"


def test_char_entry_attrs_only_sent_when_present():
    assert "attrs" not in CharEntry(b=(1, 2, 3, 4), t="花").to_api()
    d = CharEntry(b=(1, 2, 3, 4), t="花", attrs={"語彙": "御下文"}).to_api()
    assert d["attrs"] == {"語彙": "御下文"}


def test_kao_entry_attrs_only_sent_when_present():
    assert "attrs" not in KaoEntry(b=(1, 2, 3, 4), p="kao").to_api()
    d = KaoEntry(b=(1, 2, 3, 4), p="kao", attrs={"人物名": "金沢貞顕"}).to_api()
    assert d["attrs"] == {"人物名": "金沢貞顕"}


def test_jsonl_reader_keeps_kao_attrs(tmp_path):
    from kuzushiji_studio.formats import READERS

    f = tmp_path / "in.jsonl"
    f.write_text(
        '{"image_url": "https://x/1.jpg", "label": "1", "width": 10, "height": 10,'
        ' "kaos": [{"b": [1, 2, 3, 4], "p": "kao", "attrs": {"人物名": "金沢貞顕"}},'
        ' {"b": [5, 6, 7, 8], "p": "kao"}]}\n',
        encoding="utf-8",
    )
    (ci,) = READERS["jsonl"](f)
    sent = [k.to_api() for k in ci.kaos]
    assert sent[0]["attrs"] == {"人物名": "金沢貞顕"}
    assert "attrs" not in sent[1]
