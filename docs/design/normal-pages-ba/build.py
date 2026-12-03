#!/usr/bin/env python3
"""通常ページのデザインの before/after を 1 枚の HTML に組む。

  python3 docs/design/normal-pages-ba/build.py

- Before: 実際の page.tsx の Tailwind のクラスを写し、Tailwind で本当にコンパイルする。
- After: 校異の koui-home.css を実物のまま読み込み、汎用にするための差分 (EXTRA_CSS) を足す。
- 両方に同じ見本データを流す。画像は NDL「三十六佳撰」(pid 2541718) の IIIF から取得済みの img/。
"""
import base64
import pathlib
import subprocess

HERE = pathlib.Path(__file__).resolve().parent
WEB = HERE.parents[2] / 'web'
OUT = HERE / 'index.html'


def img(name):
    return 'data:image/jpeg;base64,' + base64.b64encode((HERE / 'img' / name).read_bytes()).decode()


THUMB = [img(f't{n:02d}.jpg') for n in range(3, 15)]
HERO = img('hero.jpg')

# ---- 見本データ (両方の画面で共通) ----------------------------------------
PROJECT = '三十六佳撰の人物と文字'
DESC = '明治の錦絵を例に、人物と文字の枠を確かめる見本のプロジェクトです。'
SOURCES = [
    # 名前, コマ, 承認, 確認待ち, 枠の総数, 確認済み枠, 却下枠
    ('三十六佳撰 その一', 12, 12, 0, 320, 300, 20),
    ('三十六佳撰 その二', 12, 12, 0, 298, 280, 18),
    ('三十六佳撰 その三', 12, 9, 2, 305, 170, 21),
    ('三十六佳撰 その四', 10, 4, 3, 260, 66, 18),
    ('三十六佳撰 その五', 10, 2, 0, 251, 30, 9),
    ('三十六佳撰 その六', 12, 0, 2, 310, 14, 8),
    ('三十六佳撰 その七', 8, 0, 0, 212, 0, 0),
    ('三十六佳撰 その八', 8, 0, 0, 184, 0, 0),
]
N_ALL = sum(s[1] for s in SOURCES)
N_DONE = sum(s[2] for s in SOURCES)
N_REVIEW = sum(s[3] for s in SOURCES)
N_REST = N_ALL - N_DONE - N_REVIEW
BOX_ALL = sum(s[4] for s in SOURCES)
BOX_FIXED = sum(s[5] for s in SOURCES)
BOX_REJ = sum(s[6] for s in SOURCES)
BOX_CHECKED = BOX_FIXED + BOX_REJ
PCT = 100 * N_DONE / N_ALL
USERS = [('田中', 126, 18, 5, 0, 14), ('佐藤', 88, 9, 0, 6, 11), ('鈴木', 40, 3, 2, 1, 6)]
MEMBERS = [('田中', 'tanaka@example.org', '管理者'), ('佐藤', 'sato@example.org', '確認者'), ('鈴木', 'suzuki@example.org', '作業者')]
LIST = [
    (PROJECT, N_ALL, N_DONE, BOX_ALL, 'owner', '管理者', 3, False, '2026-11-08 14:12', '田中', '枠の確認', '第三図', 0),
    ('中世文書の花押', 393, 251, 419, 'reviewer', '確認者', 0, False, '2026-11-07 09:40', '佐藤', '承認', '12コマ目', 5),
    ('絵巻の顔と印章', 64, 0, 0, 'editor', '作業者', 0, True, None, '', '', '', 8),
]
NEWS = [
    ('2026-07-28', '花押検出の検証データを取り込みました', '中世文書 123 史料・393 コマ・花押 419 件。生成 AI による再検証の結果も、人の判断とは別の段として保持しています。'),
    ('2026-07-27', '使い方の説明を追加しました', '権限ごとの役割、コマの段階、ダブルチェックで何を保証するのかをまとめています。'),
]
LEAD = '画像の URL を登録し、ブラウザ内の AI が領域を提案し、人が確かめて直す注記・校訂環境です。何を探すかはプロジェクトごとに決めます（文字・花押・顔・印章・図像など）。'
STEPS = [
    ('①', '検出モデル', '機械が拾う', 'OCR や物体検出で、文字や対象物の候補に枠と読みを付けます。', False),
    ('②', '生成 AI', '生成 AI が見直す', '画像や翻刻の文脈と照らし合わせ、誤りの疑いがあるものに印を付けます。', False),
    ('③', '専門家', '専門家が確かめる', '怪しいものから順に見ます。自信の高いものも、一部を抜き取って確かめます。', True),
    ('④', '次のモデルへ', '学習に戻す', '専門家が直した結果と却下の理由が、次のモデルの学習材料になります。', False),
]
LOOP = '鍛え直したモデルで、次の史料をまた ① から始めます。'
PROMISES = [
    ('画像は保存しません', '登録するのは画像の URL と寸法・ハッシュだけです。推論もすべてブラウザ内で完結するので、画像が外部のサーバに送られることはありません。'),
    ('誤りは残す', '「これは違う」という判定も理由付きで記録します。系統的な誤検出は、検出器を鍛え直すための材料になります（花押なら草名・影字、顔検出なら誤検出した背景など）。'),
    ('修正はそのまま学習データに', '誰がどの文字をどう直したかを記録します。人手で検証された注記は、次のモデルを学習するための正解データになります。'),
]
SETTINGS = ['一覧の絞り込み項目', 'このプロジェクトで注記するもの（層・種類・使うモデル）', '項目の定義', '画面に出る言葉を変える（対象の呼び名・却下理由）']
CANVASES = [(f'第{i + 1}図', 80 + (i * 7) % 40, 'approved' if i in (0, 1, 2, 3, 5, 6, 8, 10, 11) else 'needs_review' if i in (4, 7) else '') for i in range(12)]
CUR = SOURCES[2]
ST = {'ok': 'すべて承認済み'}


def stage_of(s):
    if s[1] == s[2]:
        return 'done'
    if s[3] > 0:
        return 'needs_review'
    if s[2] > 0 or s[5] > 0:
        return 'in_progress'
    return 'untouched'


COUNTS = {k: sum(1 for s in SOURCES if stage_of(s) == k) for k in ['untouched', 'in_progress', 'needs_review', 'done']}
STAGES = [('', 'すべて', len(SOURCES)), ('untouched', '未着手', COUNTS['untouched']), ('in_progress', '作業中', COUNTS['in_progress']), ('needs_review', '確認待ちあり', COUNTS['needs_review']), ('done', 'すべて承認済み', COUNTS['done'])]

# ---- 共通のヘッダ (編集画面と共通なので、案でも変えない) -----------------------
H_BTN = 'flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm text-neutral-700 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800'
HEADER = f'''<header data-site-header class="sticky top-0 z-50 flex h-14 items-center justify-between border-b border-neutral-200 bg-white px-3 sm:px-6 dark:border-neutral-800 dark:bg-neutral-900">
<a class="flex shrink-0 items-center"><span class="text-lg leading-none font-bold text-neutral-900 sm:text-xl dark:text-neutral-100">注記スタジオ</span></a>
<div class="flex items-center gap-3 sm:gap-4"><span class="text-sm text-neutral-500">日本語 / EN</span><div class="flex items-center gap-1 sm:gap-2"><a class="{H_BTN}">プロジェクト<span class="min-w-5 rounded-full bg-brand-700 px-1.5 py-0.5 text-center text-[11px] leading-none font-medium text-white">3</span></a><span class="flex h-8 w-8 items-center justify-center rounded-full bg-neutral-200 text-sm dark:bg-neutral-700">田</span></div></div>
</header>'''

N9 = 'text-neutral-900 dark:text-neutral-100'
N5 = 'text-neutral-500 dark:text-neutral-400'
BORDER = 'border-neutral-200 dark:border-neutral-800'
BTN2 = 'rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900'


def ap_bar(total, done, rev):
    p = lambda n: f'{n / total * 100:.2f}%'
    rest = max(0, total - done - rev)
    extra = (f' · 確認待ち {rev}' if rev else '') + (f' · 作業中・未着手 {rest}' if rest else '')
    return f'''<div><div class="flex h-1.5 w-full overflow-hidden rounded-full bg-neutral-100 dark:bg-neutral-800"><span class="bg-green-600" style="width:{p(done)}"></span><span class="bg-amber-500" style="width:{p(rev)}"></span></div><p class="mt-1 text-xs {N5}">承認済 {done}/{total} ({round(done / total * 100)}%){extra}</p></div>'''


def ck_bar(total, fixed, rej):
    p = lambda n: f'{n / total * 100:.2f}%'
    c = fixed + rej
    rest = total - c
    extra = (f' · 却下 {rej}' if rej else '') + (f' · 未確認 {rest}' if rest else '')
    return f'''<div><div class="flex h-1.5 w-full overflow-hidden rounded-full bg-neutral-100 dark:bg-neutral-800"><span class="bg-sky-600" style="width:{p(fixed)}"></span><span class="bg-neutral-400" style="width:{p(rej)}"></span></div><p class="mt-1 text-xs {N5}">人が確かめた枠 {c}/{total} ({c * 100 // total}%) · 確認済み {fixed}{extra}</p></div>'''


# ---- Before -------------------------------------------------------------
def before_top():
    btn = 'rounded-md border border-neutral-300 px-5 py-2.5 text-sm hover:bg-white dark:border-neutral-700 dark:hover:bg-neutral-900'
    steps = ''
    for i, (n, who, title, body, human) in enumerate(STEPS):
        if i:
            steps += '<span class="flex items-center justify-center text-neutral-400 dark:text-neutral-500"><span class="sm:hidden">↓</span><span class="hidden sm:inline">→</span></span>'
        box = 'rounded-lg border-2 border-accent-500 bg-accent-400/10 p-4' if human else f'rounded-lg border {BORDER} p-4'
        whoc = 'text-xs font-medium text-neutral-800 dark:text-accent-400' if human else 'text-xs font-medium text-brand-600 dark:text-brand-400'
        steps += f'<div class="{box}"><p class="{whoc}">{n} {who}</p><h3 class="mt-1 font-semibold {N9}">{title}</h3><p class="mt-2 text-sm leading-relaxed text-neutral-600 dark:text-neutral-400">{body}</p></div>'
    news = ''.join(f'<li class="py-3"><div class="flex flex-wrap items-baseline gap-x-3"><time class="text-sm tabular-nums {N5}">{d}</time><span class="font-medium {N9}">{t}</span></div><p class="mt-1 text-sm leading-relaxed text-neutral-600 dark:text-neutral-400">{b}</p></li>' for d, t, b in NEWS)
    cards = ''.join(f'<div class="rounded-lg border {BORDER} p-5"><h2 class="font-semibold {N9}">{t}</h2><p class="mt-2 text-sm leading-relaxed text-neutral-600 dark:text-neutral-400">{b}</p></div>' for t, b in PROMISES)
    return f'''<main><section class="border-b border-neutral-200 bg-gradient-to-b from-brand-50 to-transparent dark:border-neutral-800 dark:from-brand-900/30"><div class="mx-auto max-w-4xl px-4 py-16"><div class="flex items-start gap-4"><div><h1 class="text-3xl font-bold tracking-tight text-neutral-900 sm:text-4xl dark:text-neutral-100">注記スタジオ</h1><p class="mt-3 max-w-2xl text-lg text-neutral-600 dark:text-neutral-300">画像の上の注記を、みんなで確かめて直す</p><p class="mt-3 max-w-2xl text-neutral-600 dark:text-neutral-400">{LEAD}</p></div></div>
<div class="mt-8 flex flex-wrap items-center gap-3"><a class="inline-block rounded-md bg-brand-600 px-5 py-2.5 font-medium text-white hover:bg-brand-700">プロジェクトへ</a><a class="{btn}">使い方を読む</a></div></div></section>
<div class="mx-auto max-w-4xl px-4 py-12"><section><h2 class="text-lg font-semibold {N9}">作業の流れ</h2><p class="mt-1 text-sm text-neutral-600 dark:text-neutral-400">機械と生成 AI が下ごしらえをし、確定は専門家が行います。</p><ol class="mt-5 grid gap-2 sm:grid-cols-[1fr_auto_1fr_auto_1fr_auto_1fr] sm:items-stretch">{steps}</ol><p class="mt-2 flex items-center gap-2 rounded-lg border border-dashed border-neutral-300 px-4 py-2 text-sm text-neutral-600 dark:border-neutral-700 dark:text-neutral-400"><span class="text-lg leading-none">↺</span>{LOOP}</p></section>
<section class="mt-12"><h2 class="text-lg font-semibold {N9}">お知らせ</h2><ul class="mt-4 divide-y divide-neutral-200 dark:divide-neutral-800">{news}</ul></section>
<div class="mt-12 grid gap-5 sm:grid-cols-3">{cards}</div></div></main>'''


def before_list():
    cards = ''
    for (t, nc, nd, nb, role, rolej, unread, public, at, who, kind, cv, th) in LIST:
        badge = f'<span class="min-w-5 shrink-0 rounded-full bg-brand-700 px-1.5 py-0.5 text-center text-[11px] leading-none font-medium text-white">{unread}</span>' if unread else ''
        pub = f'<span class="rounded-full border border-neutral-200 px-2 py-0.5 text-xs text-neutral-500 dark:border-neutral-700">公開</span>' if public else ''
        last = f'最新の作業: {at} · {who} · {kind} ({cv})' if at else 'まだ作業はありません'
        cards += f'<li><a class="block rounded-lg border {BORDER} p-4 transition-colors hover:bg-neutral-50 dark:hover:bg-neutral-900"><div class="flex items-start justify-between gap-2"><h2 class="font-semibold {N9}">{t}</h2>{badge}{pub}</div><p class="mt-1 text-sm {N5}">{nc} コマ / {nb:,} 文字</p><p class="text-xs text-neutral-400">{rolej}</p><p class="mt-1 text-xs {N5}">{last}</p></a></li>'
    return f'''<main class="mx-auto max-w-4xl px-4 py-10"><h1 class="text-2xl font-bold {N9}">プロジェクト</h1><div class="mt-6 flex gap-2"><input placeholder="新しいプロジェクト名" class="w-72 rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-950"><button class="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white">作成</button></div><ul class="mt-8 grid gap-4 sm:grid-cols-2">{cards}</ul></main>'''


def before_project():
    links = ''.join(f'<a class="{BTN2}">{t}</a>' for t in ['確認待ちのコマ', '検索', 'データを書き出す'])
    settings = ''.join(f'<div class="mt-3 border-t border-neutral-200 pt-3 dark:border-neutral-800"><details class="text-sm"><summary class="cursor-pointer text-neutral-600 dark:text-neutral-400">{t}</summary></details></div>' for t in SETTINGS)
    users = ''
    for n, a, b, c, d, cv in USERS:
        parts = ' · '.join(f'{k} {v}' for k, v in [('確認', a), ('修正', b), ('追加', c), ('却下', d)] if v)
        users += f'<li class="flex flex-wrap items-baseline gap-x-3"><span class="font-medium {N9}">{n}</span><span class="text-neutral-700 dark:text-neutral-300">{parts}</span><span class="text-xs text-neutral-500">手を入れたコマ {cv}</span></li>'
    chips = ''
    for i, (k, lab, n) in enumerate(STAGES):
        cls = 'border-brand-600 bg-brand-600 text-white' if i == 0 else 'border-neutral-300 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900'
        chips += f'<a class="rounded-full border px-3 py-1 text-sm {cls}">{lab} {n}</a>'
    rows = ''
    for i, s in enumerate(SOURCES):
        nt = f'<span class="ml-2 text-amber-700 dark:text-amber-300">確認待ち {s[3]}</span>' if s[3] else ''
        ck = f'<div class="mt-1">{ck_bar(s[4], s[5], s[6])}</div>' if s[5] + s[6] else ''
        rows += f'<li class="flex items-center gap-4 p-3"><a class="block h-16 w-16 shrink-0 overflow-hidden rounded border border-neutral-200 bg-neutral-100 dark:border-neutral-800 dark:bg-neutral-900"><img src="{THUMB[i]}" alt="" class="h-full w-full object-contain"></a><div class="min-w-0 flex-1"><div class="flex flex-wrap items-baseline justify-between gap-2"><a class="font-semibold {N9} hover:text-brand-700 hover:underline">{s[0]}</a><span class="text-sm {N5}">{s[1]} コマ{nt}</span></div><div class="mt-1">{ap_bar(s[1], s[2], s[3])}{ck}</div></div></li>'
    members = ''.join(f'<tr class="border-b border-neutral-100 dark:border-neutral-800"><td class="px-2 py-2 text-sm"><div class="font-medium {N9}">{n}</div><div class="text-xs text-neutral-500">{e}</div></td><td class="px-2 py-2 text-sm">{r}</td></tr>' for n, e, r in MEMBERS)
    return f'''<main class="mx-auto max-w-5xl px-4 py-10"><div class="flex flex-wrap items-start justify-between gap-3"><div><h1 class="text-2xl font-bold {N9}">{PROJECT}</h1><p class="mt-1 text-sm {N5}">あなたの権限: owner</p></div><div class="flex flex-wrap gap-2"><a class="rounded-md border border-brand-400 bg-brand-50 px-3 py-1.5 text-sm text-brand-700 hover:bg-brand-100 dark:border-brand-700 dark:bg-neutral-900 dark:text-brand-400">作業方針を読む</a>{links}<a class="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700">コマを追加</a></div></div>
<div class="mt-6 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800"><label class="flex items-center gap-3 text-sm"><span class="text-neutral-600 dark:text-neutral-400">公開範囲</span><select class="rounded-md border border-neutral-300 px-2 py-1 dark:border-neutral-700 dark:bg-neutral-900"><option>限定（メンバーのみ）</option></select></label>{settings}</div>
<section class="mt-8 rounded-md border border-neutral-200 p-4 dark:border-neutral-800"><div class="flex flex-wrap items-baseline justify-between gap-2"><h2 class="text-lg font-semibold {N9}">最近の作業</h2><a class="text-sm text-brand-700 hover:underline dark:text-brand-400">貢献・すべての履歴 →</a></div><p class="mt-2 text-xs text-neutral-500">直近 7 日の作業（人ごと）</p><ul class="mt-1 space-y-1 text-sm">{users}</ul></section>
<h2 class="mt-10 scroll-mt-4 text-lg font-semibold {N9}">史料</h2><div class="mt-2 max-w-md">{ck_bar(BOX_ALL, BOX_FIXED, BOX_REJ)}</div>
<form class="mt-3 flex flex-wrap items-center gap-2"><input type="search" placeholder="史料名で絞り込む" class="w-64 max-w-full rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm dark:border-neutral-700 dark:bg-neutral-950"><button type="button" class="{BTN2}">絞り込む</button></form><div class="mt-3 flex flex-wrap gap-2">{chips}</div>
<p class="mt-4 text-sm {N5}">8 件中 1–8 件</p><ul class="mt-2 divide-y divide-neutral-200 rounded-lg border border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">{rows}</ul>
<h2 class="mt-10 text-lg font-semibold {N9}">メンバー</h2><div class="mt-3 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800"><table class="w-full"><tbody>{members}</tbody></table></div></main>'''


def before_source():
    meta = ''.join(f'<div class="flex items-center gap-3 py-1 text-sm"><span class="w-24 shrink-0 text-neutral-500">{k}</span><input value="{v}" class="min-w-0 flex-1 rounded-md border border-neutral-300 bg-white px-2 py-1 text-sm dark:border-neutral-700 dark:bg-neutral-950"></div>' for k, v in [('資料名', '三十六佳撰'), ('作者', '年方 [画]'), ('年', '1893')])
    grid = ''
    for i, (lab, n, st) in enumerate(CANVASES):
        mark = ' ✓' if st == 'approved' else '<span class="text-amber-700 dark:text-amber-300"> ●</span>' if st == 'needs_review' else ''
        grid += f'<li><a class="block overflow-hidden rounded-md border border-neutral-200 hover:opacity-90 dark:border-neutral-800"><img src="{THUMB[i]}" alt="{lab}" class="h-28 w-full bg-neutral-100 object-contain dark:bg-neutral-900"><div class="border-t border-neutral-200 px-2 py-1 text-xs dark:border-neutral-800"><div class="truncate">{lab}</div><div class="{N5}">{n} 文字{mark}</div></div></a><a class="mt-1 block text-center text-xs text-neutral-500 underline hover:text-brand-600 dark:text-neutral-400">切り出した画像の一覧</a></li>'
    return f'''<main class="mx-auto max-w-5xl px-4 py-10"><div class="flex flex-wrap items-start justify-between gap-3"><div><h1 class="text-2xl font-bold {N9}">{CUR[0]}</h1><p class="mt-1 text-sm {N5}">{CUR[1]} コマ</p></div><a class="text-sm text-neutral-500 hover:underline dark:text-neutral-400">← プロジェクトへ戻る</a></div><div class="mt-4">{ap_bar(CUR[1], CUR[2], CUR[3])}</div>
<details open class="mt-6 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800"><summary class="cursor-pointer text-sm font-semibold">史料の資料情報</summary><div class="mt-2">{meta}</div></details><ul class="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-6">{grid}</ul></main>'''


# ---- After --------------------------------------------------------------
def num(label, value, sub='', tone=''):
    s = f'<small>{sub}</small>' if sub else ''
    return f'<div class="kh-num {("is-" + tone) if tone else ""}"><dt>{label}</dt><dd><b>{value}</b>{s}</dd></div>'


def ring(pct):
    r, c = 52, 326.73
    shown = f'{pct:.1f}' if 0 < pct < 10 else f'{int(pct)}'
    return f'<div class="kh-ring" role="img" aria-label="全体の {pct:.1f}%"><svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="{r}" class="track"></circle><circle cx="60" cy="60" r="{r}" class="fill" stroke-dasharray="{c * pct / 100:.1f} {c}"></circle></svg><span><b>{shown}</b>%</span></div>'


def after_top():
    flow = ''
    for n, who, title, body, human in STEPS:
        seal = '<span class="kh-seal kl-step-seal">人</span>' if human else ''
        flow += f'<li class="kl-step {"is-human" if human else ""}">{seal}<p class="kl-who">{n} {who}</p><h3>{title}</h3><p>{body}</p></li>'
    news = ''.join(f'<li><time>{d}</time><div><b>{t}</b><p>{b}</p></div></li>' for d, t, b in NEWS)
    prom = ''.join(f'<div><h3>{t}</h3><p>{b}</p></div>' for t, b in PROMISES)
    boxes = '''<i class="kl-box fixed" style="left:70%;top:3%;width:23%;height:22%"><em>文字</em></i>
<i class="kl-box auto" style="left:28%;top:40%;width:47%;height:42%"><em>人物</em></i>
<i class="kl-box rejected" style="left:10%;top:70%;width:17%;height:23%"><em>却下</em></i>'''
    return f'''<main class="kh" data-kh><section class="kh-hero kl-hero"><div class="kl-copy"><h1>注記スタジオ</h1><p class="kl-tag">画像の上の注記を、みんなで確かめて直す</p><p class="kl-lead">{LEAD}</p><div class="kh-actions"><a class="kh-go">プロジェクトへ</a><a class="kh-sub">使い方を読む</a></div></div>
<figure class="kl-fig"><div class="kl-demo"><img src="{HERO}" alt="錦絵の上に、人物と文字の枠が重なっている例">{boxes}<span class="kh-seal kl-demo-seal">済</span></div><figcaption><span><i class="auto"></i>機械の提案</span><span><i class="fixed"></i>人が確かめた</span><span><i class="rejected"></i>却下（理由を残す）</span></figcaption></figure></section>
<section class="kh-card"><h2>作業の流れ</h2><p class="kh-note">機械と生成 AI が下ごしらえをし、確定は専門家が行います。</p><ol class="kl-flow">{flow}</ol><p class="kl-loop">↺ {LOOP}</p></section>
<section class="kl-promise">{prom}</section>
<section class="kh-card"><h2>お知らせ</h2><ul class="kl-news">{news}</ul></section></main>'''


def after_list():
    cards = ''
    for (t, nc, nd, nb, role, rolej, unread, public, at, who, kind, cv, th) in LIST:
        badge = f'<span class="kp-unread" title="未読 {unread} 件">{unread}</span>' if unread else ''
        pub = '<span class="kp-tag">公開</span>' if public else ''
        last = f'{at} {who}さん・{kind}' if at else 'まだ作業はありません。最初の一人になりましょう。'
        pct = nd / nc * 100 if nc else 0
        cta = '続きから →' if nd < nc and at else 'はじめる →'
        cards += f'<li><a class="kp-card"><span class="kp-th"><img src="{THUMB[th]}" alt=""></span><span class="kp-body"><span class="kp-top"><b class="kp-title">{t}</b>{badge}{pub}</span><span class="kh-bar"><i class="ok" style="width:{pct:.1f}%"></i></span><span class="kp-line">承認 {nd} / {nc} コマ・{nb:,} 文字・{rolej}</span><span class="kp-last">{last}</span><span class="kp-cta">{cta}</span></span></a></li>'
    return f'''<main class="kh" data-kh><div class="kp-head"><h1>プロジェクト</h1><p class="kh-desc">おかえりなさい、田中さん。未読のお知らせが 3 件あります。</p></div><ul class="kp-grid">{cards}<li class="kp-new"><form onsubmit="return false"><b>新しいプロジェクト</b><p class="kh-note">名前を付けて始めます。何に注記するかは後から決められます。</p><div><label class="kf-field"><span class="vh">新しいプロジェクト名</span><input id="kp-new-name" placeholder="新しいプロジェクト名"></label><button class="kh-go kh-go-s" type="button">作成</button></div></form></li></ul></main>'''


def after_project():
    chips = ''.join(f'<a class="kc {"is-on" if i == 0 else ""} {"is-zero" if n == 0 else ""}" aria-current="{"true" if i == 0 else "false"}">{lab} <b>{n}</b></a>' for i, (k, lab, n) in enumerate(STAGES))
    board = ''
    for i, s in enumerate(SOURCES):
        done = s[1] == s[2]
        cls = 'is-done' if done else 'is-going' if s[2] or s[3] or s[5] else ''
        seal = '<span class="kh-seal">済</span>' if done else ''
        rev = f'・確認待ち {s[3]}' if s[3] else ''
        rev += f'・枠の点検 {(s[5] + s[6]) * 100 // s[4]}%' if s[5] + s[6] else ''
        board += f'<li class="{cls}"><a><span class="kb-th"><img src="{THUMB[i]}" alt=""></span><span class="kb-body"><span class="kh-chap">{s[0]}</span><span class="kh-bar"><i class="ok" style="width:{s[2] / s[1] * 100:.1f}%"></i><i class="pend" style="width:{s[3] / s[1] * 100:.1f}%"></i></span><span class="kh-chap-n">承認 {s[2]}/{s[1]} コマ{rev}</span></span>{seal}</a></li>'
    recent = ''
    for n, a, b, c, d, cv in USERS:
        parts = '・'.join(f'{k} {v}' for k, v in [('確認', a), ('修正', b), ('追加', c), ('却下', d)] if v)
        recent += f'<li><span class="kh-av">{n[0]}</span><span class="kh-who">{n}</span><span class="kr-parts">{parts}</span><span class="kh-when">{cv} コマ</span></li>'
    members = ''.join(f'<li><span class="kh-av">{n[0]}</span><span class="kh-who">{n}</span><span class="kh-when">{r}</span></li>' for n, e, r in MEMBERS)
    sets = ''.join(f'<li>{t}</li>' for t in ['公開範囲：限定（メンバーのみ）'] + SETTINGS)
    return f'''<main class="kh" data-kh><section class="kh-hero"><div class="kh-hero-text"><h1>{PROJECT}</h1><p class="kh-desc">{DESC}</p><div class="kh-actions"><a class="kh-go">続きから始める</a><a class="kh-sub">作業方針を読む</a><a class="kh-sub">確認待ちのコマ（{N_REVIEW}）</a><a class="kh-sub">検索</a><a class="kh-sub">データを書き出す</a><a class="kh-sub">コマを追加</a></div></div>{ring(PCT)}
<dl class="kh-nums">{num('承認したコマ', N_DONE, f'/ {N_ALL} コマ', 'ok')}{num('確認待ち', N_REVIEW, 'コマ', 'pend')}{num('作業中・未着手', N_REST, 'コマ')}{num('人が確かめた枠', f'{BOX_CHECKED:,}', f'/ {BOX_ALL:,}')}{num('終えた史料', COUNTS['done'], f'/ {len(SOURCES)}')}</dl></section>
<section class="kh-card kh-me"><h2>あなた（直近 7 日）</h2><div class="kh-me-grid">{num('確認', USERS[0][1], '枠')}{num('修正', USERS[0][2], '枠')}{num('追加', USERS[0][3], '枠')}{num('手を入れたコマ', USERS[0][5], 'コマ')}</div></section>
<section class="kh-card" id="sources"><h2>史料</h2><p class="kh-note">すべてのコマを承認すると朱印が押されます。</p><form class="kf" onsubmit="return false"><label class="kf-field"><span class="vh">史料名で絞り込む</span><input id="kf-q" type="search" placeholder="史料名で絞り込む"></label></form><div class="kc-row">{chips}</div><p class="kh-note">8 件中 1–8 件</p><ul class="kh-board kb-thumbs">{board}</ul></section>
<div class="kh-two"><section class="kh-card"><h2>最近の作業</h2><p class="kh-note">直近 7 日の作業（人ごと）</p><ul class="kh-recent">{recent}</ul></section><section class="kh-card"><h2>メンバー</h2><p class="kh-note">3 名が参加しています。<a class="kh-sub">メールアドレスで招待</a></p><ul class="kh-recent">{members}</ul></section></div>
<details class="kh-card kh-set"><summary>プロジェクトの設定（管理者のみ）</summary><ul>{sets}</ul></details></main>'''


def after_source():
    pct = CUR[2] / CUR[1] * 100
    grid = ''
    for i, (lab, n, st) in enumerate(CANVASES):
        cls = 'is-done' if st == 'approved' else 'is-review' if st == 'needs_review' else ''
        seal = '<span class="kh-seal">済</span>' if st == 'approved' else ''
        claim = '<span class="ks-claim is-pend">確認待ち</span>' if st == 'needs_review' else ''
        grid += f'<li class="{cls}"><a><span class="ks-thumb"><img src="{THUMB[i]}" alt="{lab}">{seal}{claim}</span><span class="ks-label">{lab}</span><span class="kh-chap-n">{n} 文字</span></a><span class="ks-gal">切り出した画像の一覧</span></li>'
    return f'''<main class="kh" data-kh><p class="ks-back"><a class="kh-sub">← プロジェクトへ戻る</a></p><section class="kh-hero"><div class="kh-hero-text"><h1>{CUR[0]}</h1><p class="kh-desc">三十六佳撰・年方 [画]・1893</p><div class="kh-actions"><a class="kh-go">次のコマへ</a><a class="kh-sub">資料情報を見る</a></div></div>{ring(pct)}
<dl class="kh-nums">{num('承認したコマ', CUR[2], f'/ {CUR[1]} コマ', 'ok')}{num('確認待ち', CUR[3], 'コマ', 'pend')}{num('残り', CUR[1] - CUR[2] - CUR[3], 'コマ')}</dl></section>
<section class="kh-card"><h2>コマ</h2><ul class="ks-pages">{grid}</ul></section><nav class="ks-nav"><a>← 三十六佳撰 その二</a><a>三十六佳撰 その四 →</a></nav></main>'''


EXTRA_CSS = (HERE / 'after-extra.css').read_text()
PAGE_CSS = (HERE / 'page.css').read_text()
PAGE_JS = (HERE / 'page.js').read_text()
KOUI_CSS = (WEB / 'src/app/[locale]/projects/[id]/koui/koui-home.css').read_text()

PAGES = [
    ('top', 'トップ', before_top, after_top, [
        '「何をする場所か」を、枠の付いた実物の画像で見せます。',
        '作業の流れを 1 本にまとめ、人が確かめる段だけに朱印を置きます。',
        '3 つの約束は文章を変えず、枠を外して静かにします。']),
    ('list', 'プロジェクト一覧', before_list, after_list, [
        'プロジェクトを開かなくても、進み具合が分かります。',
        '「続きから」で、作業の途中へすぐ戻れます。',
        '新規作成の欄は、一覧の最後の点線の枠に移します。']),
    ('project', 'プロジェクト', before_project, after_project, [
        '開いてすぐ、全体の進み具合と次に押すボタンが見えます。',
        '史料の一覧が画像つきの台紙になります。全コマを承認すると朱印が押されます。',
        '管理者の設定は一番下にたたみます。今は史料の一覧より上にあります。']),
    ('source', '史料', before_source, after_source, [
        'コマごとの状態（済・確認待ち）が、画像の上で分かります。',
        '「次のコマへ」で、終わっていないコマへ進めます。',
        '資料情報はたたみ、前後の史料へ移るボタンを付けます。']),
]


def pane(side, fn, key):
    return f'<div class="pane" data-pane="{key}" hidden>{fn()}</div>'


before_html = ''.join(pane('b', p[2], p[0]) for p in PAGES)
after_html = ''.join(pane('a', p[3], p[0]) for p in PAGES)

# Before のクラスを Tailwind で実際にコンパイルする
tmp = HERE / '_before.html'
tmp.write_text(HEADER + before_html + '<div class="bg-white dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100"></div>')
tw = subprocess.run(['node', str(HERE / 'tw.mjs'), str(tmp)], capture_output=True, text=True, check=True).stdout
tmp.unlink()

tabs = ''.join(f'<button type="button" data-tab="{p[0]}" role="tab">{p[1]}</button>' for p in PAGES)
notes = ''.join(f'<ul class="notes" data-notes="{p[0]}" hidden>' + ''.join(f'<li>{n}</li>' for n in p[4]) + '</ul>' for p in PAGES)

html = f'''<title>注記スタジオ 通常ページ案</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Noto+Sans+JP:wght@400;500;700&family=Noto+Serif+JP:wght@500;700&display=swap">
<style>{tw}</style>
<style>{KOUI_CSS}</style>
<style>{EXTRA_CSS}</style>
<style>{PAGE_CSS}</style>
<div class="wrap">
<header class="top"><h1>通常ページのデザイン案</h1><p>校異源氏の確認画面にある、和紙と朱印の楽しさを、どのプロジェクトでも使える形にしました。実装はまだしていません。名前と数字は見本です。</p></header>
<div class="controls"><div class="tabs" role="tablist" aria-label="ページ">{tabs}</div>
<div class="opts"><div class="seg" id="seg-view" role="group" aria-label="見せ方"><button type="button" data-view="side">並べる</button><button type="button" data-view="swap">切り替える</button></div>
<div class="seg" id="seg-theme" role="group" aria-label="明るさ"><button type="button" data-theme-set="light">ライト</button><button type="button" data-theme-set="dark">ダーク</button></div>
<div class="seg" id="seg-go" role="group" aria-label="主なボタンの色"><button type="button" data-go="shu">ボタン朱</button><button type="button" data-go="blue">ボタン青</button></div></div></div>
<div class="swapbar" id="swapbar" hidden><div class="seg" role="group" aria-label="表示する版"><button type="button" data-show="before">Before いま</button><button type="button" data-show="after">After 案</button></div></div>
{notes}
<div class="stage" id="stage" data-view="side">
<section class="frame" data-side="before"><h2 class="frame-tag">Before <span>いま</span></h2><div class="clip"><div class="mock mock-before bg-white text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100">{HEADER}{before_html}</div></div></section>
<section class="frame" data-side="after"><h2 class="frame-tag is-after">After <span>案</span></h2><div class="clip"><div class="mock mock-after">{HEADER}{after_html}</div></div></section>
</div>
<div class="below">
<section><h2>汎用性の保ち方</h2><ul>
<li><b>言葉は変えません。</b>「史料」「コマ」「文字」は今の呼び名の設定に従います。「帖」「行」は持ち込みません。</li>
<li><b>数字は、どのプロジェクトにもあるものだけです。</b>承認・確認待ち・枠の点検を使います。</li>
<li><b>色と部品は 1 か所にまとめます。</b>校異の入口と同じ部品を共通にするので、片方を直せば両方に効きます。</li>
<li><b>編集画面と、上のヘッダーは変えません。</b>校異の専用画面もそのままです。</li>
<li>日本語・英語の切り替え、ダークモード、スマートフォンの幅に対応します。朱印の字は英語版では ✓ にします。</li>
</ul></section>
<section><h2>実装で足すもの</h2><ul>
<li><b>見た目だけで済むもの：</b>トップ、プロジェクトの画面の並べ替え、史料の画面。</li>
<li><b>データの取り出しを足すもの：</b>一覧の進み具合と代表画像（プロジェクトごとの承認コマ数と 1 枚目の画像）、「続きから」（最初の未承認のコマ）。読み取りだけで、データベースへの書き込みは増えません。</li>
</ul></section>
<section><h2>決めていただきたいこと</h2><ol>
<li><b>主なボタンの色：朱をおすすめします。</b>校異と同じ印象になり、和紙の上で押す場所がすぐ分かります。ただ、今の青は、くずし字 OCR などの関連サイトと揃えた色です。揃えるほうを重く見るなら青にします。上の「ボタン青」で見比べられます。</li>
<li><b>順位と週ごとの棒グラフ：既定では出さないことをおすすめします。</b>研究のプロジェクトでは、人を順位で比べないほうがよい場合があるためです。出したいプロジェクトだけ、設定で有効にできます。</li>
<li><b>管理者の設定を一番下にたたむ：おすすめします。</b>作業する人が最初に見たいのは史料の一覧だからです。</li>
</ol></section>
<p class="source">画像：国立国会図書館デジタルコレクション「三十六佳撰」（年方 画、1893、info:ndljp/pid/2541718）。枠の位置は説明用です。Before は実際のコードのクラスを写して再現しました（設定と資料情報の中身は簡略）。ログイン後の画面も、本番のデータは使っていません。</p>
</div>
</div>
<script>{PAGE_JS}</script>
'''
OUT.write_text(html)
print(OUT, f'{OUT.stat().st_size / 1024:.0f} KB', {'pct': round(PCT, 1), 'done': N_DONE, 'all': N_ALL, 'rev': N_REVIEW, 'rest': N_REST, 'box': (BOX_CHECKED, BOX_ALL), 'stages': COUNTS})
