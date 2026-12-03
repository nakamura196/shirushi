#!/usr/bin/env python3
"""資料用の「作業の流れ」図を日英 2 枚の SVG で書き出す。

トップページの図 (web/src/components/WorkflowDiagram.tsx) と同じ内容。
画面の方は HTML で組んでいるので、文言を変えたら両方直す。

    python3 docs/figures/workflow.py
    rsvg-convert -z 1 docs/figures/workflow-ja.svg -o workflow-ja.png   # スライドに貼るとき
"""
from pathlib import Path
from xml.sax.saxutils import escape

BRAND = '#096fbe'
ACCENT = '#ffcd00'
INK = '#1f2328'
MUTED = '#57606a'
LINE = '#d0d7de'

TEXT = {
    'ja': {
        'font': "'Hiragino Sans','Noto Sans JP','Yu Gothic',sans-serif",
        'title': '作業の流れ',
        'lead': '機械と生成 AI が下ごしらえをし、確定は専門家が行う',
        'steps': [
            ('① 検出モデル', '機械が拾う', ['OCR・物体検出で', '文字や花押の候補に', '枠と読みを付ける']),
            ('② 生成 AI', '生成 AI が見直す', ['画像や翻刻の文脈と', '照らし合わせ、', '誤りの疑いに印を付ける']),
            ('③ 専門家', '専門家が確かめる', ['・怪しいものから順に', '・自信の高いものも', '　一部を抜き取って確認']),
            ('④ 次のモデルへ', '学習に戻す', ['専門家の修正と', '却下の理由が、', '次のモデルの学習材料に']),
        ],
        'loop': '鍛え直したモデルで、次の史料をまた ① から',
        'note': ['確定するのは人。AI の判断や自信度は、見る順番と見る場所を決めるためだけに使い、',
                 '自動で承認・却下はしない（自信度が高くても誤りは残るため）。'],
    },
    'en': {
        'font': "'Helvetica Neue',Arial,sans-serif",
        'title': 'How the work flows',
        'lead': 'Machines and generative AI do the groundwork. Experts make the final call.',
        'steps': [
            ('1  Detection model', 'Detect', ['OCR and object detection', 'draw boxes and readings', 'for candidate characters', 'and kaō.']),
            ('2  Generative AI', 'Re-check with AI', ['Checks each result against', 'the image and transcription,', 'and flags likely errors.']),
            ('3  Experts', 'Expert review', ['• Most doubtful first', '• Spot-check a sample', '   of the confident ones']),
            ('4  Next model', 'Feed back', ['Corrections and rejection', 'reasons become training', 'data for the next model.']),
        ],
        'loop': 'The retrained model starts again at step 1 on the next documents',
        'note': ['People make the final call. AI verdicts and confidence scores only decide what to look at first;',
                 'nothing is accepted or rejected automatically, because confident results still contain errors.'],
    },
}

W, H = 1800, 800
BOX_W, BOX_H, BOX_Y = 370, 330, 180
XS = [50, 493, 936, 1379]


def svg(lang: str) -> str:
    t = TEXT[lang]
    o = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" font-family="{escape(t["font"])}">',
         '<defs><marker id="a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">'
         f'<path d="M0 0L10 5L0 10z" fill="{MUTED}"/></marker></defs>',
         f'<rect width="{W}" height="{H}" fill="#fff"/>',
         f'<text x="50" y="80" font-size="44" font-weight="700" fill="{INK}">{escape(t["title"])}</text>',
         f'<text x="50" y="128" font-size="26" fill="{MUTED}">{escape(t["lead"])}</text>']
    for i, (who, title, body) in enumerate(t['steps']):
        x = XS[i]
        human = i == 2
        stroke, sw, fill = (ACCENT, 5, '#fff8d6') if human else (LINE, 2, '#fff')
        o.append(f'<rect x="{x}" y="{BOX_Y}" width="{BOX_W}" height="{BOX_H}" rx="16" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"/>')
        o.append(f'<text x="{x+28}" y="{BOX_Y+52}" font-size="22" font-weight="600" fill="{INK if human else BRAND}">{escape(who)}</text>')
        o.append(f'<text x="{x+28}" y="{BOX_Y+108}" font-size="34" font-weight="700" fill="{INK}">{escape(title)}</text>')
        for j, line in enumerate(body):
            o.append(f'<text x="{x+28}" y="{BOX_Y+170+j*40}" font-size="25" fill="{MUTED}" xml:space="preserve">{escape(line)}</text>')
        if i < 3:
            ax = x + BOX_W + 10
            o.append(f'<line x1="{ax}" y1="{BOX_Y+BOX_H/2}" x2="{XS[i+1]-10}" y2="{BOX_Y+BOX_H/2}" stroke="{MUTED}" stroke-width="3" marker-end="url(#a)"/>')
    # ④ から ① へ戻る線
    x4, x1 = XS[3] + BOX_W / 2, XS[0] + BOX_W / 2
    yb, yl = BOX_Y + BOX_H + 8, BOX_Y + BOX_H + 70
    o.append(f'<path d="M{x4} {yb} V{yl} H{x1} V{yb+4}" fill="none" stroke="{MUTED}" stroke-width="3" stroke-dasharray="10 8" marker-end="url(#a)"/>')
    o.append(f'<rect x="{W/2-460}" y="{yl-24}" width="920" height="48" fill="#fff"/>')
    o.append(f'<text x="{W/2}" y="{yl+9}" font-size="26" text-anchor="middle" fill="{INK}">↺ {escape(t["loop"])}</text>')
    for j, line in enumerate(t['note']):
        weight = '700' if j == 0 else '400'
        o.append(f'<text x="50" y="{700+j*42}" font-size="26" font-weight="{weight}" fill="{INK}">{escape(line)}</text>')
    o.append('</svg>')
    return '\n'.join(o) + '\n'


if __name__ == '__main__':
    here = Path(__file__).parent
    for lang in TEXT:
        (here / f'workflow-{lang}.svg').write_text(svg(lang), encoding='utf-8')
        print(f'wrote workflow-{lang}.svg')
