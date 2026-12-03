#!/usr/bin/env python3
"""書き出しで、親字から引く「音読み・訓読み・大漢和コード」の表を作る。

元は Unicode の Unihan データベース（Unicode License v3）の 3 項目。

    kJapaneseOn   音読み（ローマ字）→ カタカナにして「；」でつなぐ
    kJapaneseKun  訓読み（ローマ字）→ ひらがなにして「；」でつなぐ
    kMorohashi    大漢和辞典の番号 → 先頭の 1 つ。前ゼロと「:E…」（版の位置）を落とす

ローマ字は大文字のヘボン式で、撥音の区切り（KAN'I）が無い。なので N の後ろに
母音か Y が来たら「な行」と読む。見本（小川八幡大般若経）の並び順と同じになる
（大 → TAI DAI TA → タイ；ダイ；タ）。

部首コードは作らない。見本の部首コードは字の部品を部首の番号で並べたもので
（般 → 137,3,79,16,29）、Unihan には部品の情報が無い（docs/notes/unihan-readings.md）。

    curl -sSLO https://www.unicode.org/Public/UCD/latest/ucd/Unihan.zip
    unzip Unihan.zip -d unihan
    python3 scripts/build_unihan_jiten.py unihan web/public/data/unihan-jiten.json

見本の Excel と突き合わせて一致率を出す（openpyxl が要る）:

    uvx --with openpyxl python scripts/build_unihan_jiten.py unihan /dev/null --check <見本.xlsx>
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter
from pathlib import Path

FIELDS = ('kJapaneseOn', 'kJapaneseKun', 'kMorohashi')

# ヘボン式の音節 → ひらがな。長いものから順に当てる。
SYLLABLES = {
    'KYA': 'きゃ', 'KYU': 'きゅ', 'KYO': 'きょ', 'GYA': 'ぎゃ', 'GYU': 'ぎゅ', 'GYO': 'ぎょ',
    'SHA': 'しゃ', 'SHU': 'しゅ', 'SHO': 'しょ', 'SHI': 'し', 'JA': 'じゃ', 'JU': 'じゅ', 'JO': 'じょ', 'JI': 'じ',
    'CHA': 'ちゃ', 'CHU': 'ちゅ', 'CHO': 'ちょ', 'CHI': 'ち', 'TSU': 'つ',
    'NYA': 'にゃ', 'NYU': 'にゅ', 'NYO': 'にょ', 'HYA': 'ひゃ', 'HYU': 'ひゅ', 'HYO': 'ひょ',
    'BYA': 'びゃ', 'BYU': 'びゅ', 'BYO': 'びょ', 'PYA': 'ぴゃ', 'PYU': 'ぴゅ', 'PYO': 'ぴょ',
    'MYA': 'みゃ', 'MYU': 'みゅ', 'MYO': 'みょ', 'RYA': 'りゃ', 'RYU': 'りゅ', 'RYO': 'りょ',
    'KA': 'か', 'KI': 'き', 'KU': 'く', 'KE': 'け', 'KO': 'こ',
    'GA': 'が', 'GI': 'ぎ', 'GU': 'ぐ', 'GE': 'げ', 'GO': 'ご',
    'SA': 'さ', 'SU': 'す', 'SE': 'せ', 'SO': 'そ', 'ZA': 'ざ', 'ZU': 'ず', 'ZE': 'ぜ', 'ZO': 'ぞ',
    'TA': 'た', 'TE': 'て', 'TO': 'と', 'DA': 'だ', 'DE': 'で', 'DO': 'ど',
    'NA': 'な', 'NI': 'に', 'NU': 'ぬ', 'NE': 'ね', 'NO': 'の',
    'HA': 'は', 'HI': 'ひ', 'FU': 'ふ', 'HE': 'へ', 'HO': 'ほ',
    'BA': 'ば', 'BI': 'び', 'BU': 'ぶ', 'BE': 'べ', 'BO': 'ぼ', 'PA': 'ぱ', 'PI': 'ぴ', 'PU': 'ぷ', 'PE': 'ぺ', 'PO': 'ぽ',
    'MA': 'ま', 'MI': 'み', 'MU': 'む', 'ME': 'め', 'MO': 'も',
    'YA': 'や', 'YU': 'ゆ', 'YO': 'よ', 'RA': 'ら', 'RI': 'り', 'RU': 'る', 'RE': 'れ', 'RO': 'ろ',
    'WA': 'わ', 'WO': 'を', 'A': 'あ', 'I': 'い', 'U': 'う', 'E': 'え', 'O': 'お',
    # Unihan に混じる別の綴り（HU は訓令式、CHYU・SHYO は誤綴り）
    'HU': 'ふ', 'FI': 'ふぃ', 'CHYA': 'ちゃ', 'CHYU': 'ちゅ', 'CHYO': 'ちょ',
    'SHYA': 'しゃ', 'SHYU': 'しゅ', 'SHYO': 'しょ',
}
MAXLEN = max(map(len, SYLLABLES))


def to_hiragana(romaji: str) -> str | None:
    """1 つの読みをひらがなにする。直せない綴りが残れば None。"""
    out, i, s = [], 0, romaji
    while i < len(s):
        # 促音: 同じ子音が続く（KK・SS・TT・PP）。TCH も促音
        if i + 1 < len(s) and s[i] == s[i + 1] and s[i] not in 'AIUEON':
            out.append('っ'); i += 1; continue
        if s.startswith('TCH', i):
            out.append('っ'); i += 1; continue
        # 撥音: N の後ろが母音・Y でなければ「ん」
        if s[i] == 'N' and (i + 1 == len(s) or s[i + 1] not in 'AIUEOY'):
            out.append('ん'); i += 1; continue
        for n in range(MAXLEN, 0, -1):
            kana = SYLLABLES.get(s[i:i + n])
            if kana:
                out.append(kana); i += n; break
        else:
            return None
    return ''.join(out)


def to_katakana(hira: str) -> str:
    return ''.join(chr(ord(c) + 0x60) if 'ぁ' <= c <= 'ゖ' else c for c in hira)


def morohashi(v: str) -> str:
    first = v.split(' ')[0].split(':')[0]
    return re.sub(r'^0+(?=\d)', '', first)


def load(unihan: Path) -> tuple[dict[str, dict[str, str]], str]:
    raw: dict[str, dict[str, str]] = {}
    version = ''
    for fn in ('Unihan_Readings.txt', 'Unihan_DictionaryIndices.txt'):
        for line in (unihan / fn).open(encoding='utf-8'):
            if line.startswith('# Unicode Version'):
                version = line[2:].strip()
            if not line.startswith('U+'):
                continue
            cp, key, val = line.rstrip('\n').split('\t')
            if key in FIELDS:
                raw.setdefault(chr(int(cp[2:], 16)), {})[key] = val
    return raw, version


def build(raw: dict[str, dict[str, str]]) -> tuple[dict[str, list[str]], Counter]:
    """字 → [音, 訓, 大漢和]。日本語の読みが無い字は、基本面の漢字（U+4E00–9FFF）だけ残す。"""
    table: dict[str, list[str]] = {}
    stat: Counter = Counter()
    for ch, f in raw.items():
        has_reading = 'kJapaneseOn' in f or 'kJapaneseKun' in f
        if not has_reading and not ('一' <= ch <= '鿿'):
            continue
        on, kun = [], []
        for r in f.get('kJapaneseOn', '').split():
            h = to_hiragana(r)
            if h is None:
                stat['音: 直せない綴り'] += 1
            else:
                on.append(to_katakana(h))
        for r in f.get('kJapaneseKun', '').split():
            h = to_hiragana(r)
            if h is None:
                stat['訓: 直せない綴り'] += 1
            else:
                kun.append(h)
        table[ch] = ['；'.join(on), '；'.join(kun), morohashi(f.get('kMorohashi', ''))]
    stat['字数'] = len(table)
    return table, stat


def check(table: dict[str, list[str]], xlsx: Path) -> None:
    """見本の 1 行ごとに、音・訓・大漢和が表と完全に一致するか数える（字種ごと・行ごと）。"""
    import openpyxl

    ws = openpyxl.load_workbook(xlsx, read_only=True).worksheets[0]
    it = ws.iter_rows(values_only=True)
    next(it)
    per_row: Counter = Counter()
    seen: dict[str, tuple] = {}
    miss: dict[str, list] = {'音': [], '訓': [], '大漢和': []}
    for r in it:
        ch = r[4]
        # 部首コードが複数の列に割れて、後ろの列がずれている。数値が続く間を部首とみなす
        i = 6
        while i < len(r) and isinstance(r[i], int):
            i += 1
        on, kun, _code, moro = r[i:i + 4]
        if not isinstance(ch, str) or len(ch) != 1:
            continue
        got = table.get(ch, ['', '', ''])
        res = (
            ('音', on or '', got[0]),
            ('訓', kun or '', got[1]),
            ('大漢和', '' if moro is None else str(moro), got[2]),
        )
        for name, want, have in res:
            if not want:
                continue
            per_row[f'{name}: 見本に値あり'] += 1
            per_row[f'{name}: 一致'] += want == have
        if ch not in seen:
            seen[ch] = res
            for name, want, have in res:
                if want and want != have and len(miss[name]) < 8:
                    miss[name].append(f'{ch} 見本={want} 表={have}')
    per_type: Counter = Counter()
    for res in seen.values():
        for name, want, have in res:
            if want:
                per_type[f'{name}: 見本に値あり'] += 1
                per_type[f'{name}: 一致'] += want == have
    for title, c in (('行ごと', per_row), ('字種ごと', per_type)):
        print(f'== {title}')
        for name in ('音', '訓', '大漢和'):
            print(f'  {name}: {c[name + ": 一致"]} / {c[name + ": 見本に値あり"]}')
    for name, xs in miss.items():
        for x in xs:
            print(f'  食い違い（{name}）: {x}')


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('unihan', type=Path, help='Unihan.zip を展開したフォルダ')
    ap.add_argument('out', type=Path, help='書き出す JSON')
    ap.add_argument('--check', type=Path, help='見本の Excel。表との一致率を出す')
    args = ap.parse_args()

    raw, version = load(args.unihan)
    table, stat = build(raw)
    doc = {
        'source': f'Unihan ({version}). Unicode License v3. https://www.unicode.org/license.txt',
        'columns': ['音読み', '訓読み', '大漢和コード'],
        'chars': table,
    }
    text = json.dumps(doc, ensure_ascii=False, separators=(',', ':'), sort_keys=True)
    if str(args.out) != '/dev/null':
        args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(text + '\n', encoding='utf-8')
    for k, v in stat.items():
        print(f'{k}: {v}')
    print(f'大きさ: {len(text.encode()) / 1024:.0f} KB')
    if args.check:
        check(table, args.check)
    return 0


if __name__ == '__main__':
    sys.exit(main())
