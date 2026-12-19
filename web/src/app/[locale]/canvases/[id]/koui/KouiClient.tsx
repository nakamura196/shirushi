'use client';

/**
 * 校異の確認画面 (projects.workflow = 'koui', migrations/0022)。
 *
 * 1 コマ = 印刷された 1 頁、字 1 個 = 校異欄の 1 行。ふつうの編集画面の代わりにこれが出る。
 * 作業者がすることは 1 行ずつ「合っている」「直す」「消す」の 3 つだけ。
 *
 *   合っている … 画面に出ている読み (text) のまま PATCH { t } → 出所が fixed になる（確かめた印）。
 *                autoText を送ってはいけない: 機械の前処理が text だけを直していることがある (domain/koui-check.ts)
 *   直す       … 新しい読みで PATCH { t }         → fixed、読みが機械の値 (autoText) と違う
 *   消す       … 空の読みで PATCH { t: '' }       → fixed、読みが空（直しの表の「直した後」が空 = 削除）
 *   元に戻す   … PATCH { t: baseText, st }       → 確かめる前の読みと出所へ戻す
 *
 * 状態は字そのものから読み直せるので、この画面は何も覚えない（端末をまたいでも同じに見える）。
 *
 * 作業がぶつからないように (2026-11-05、migrations/0023):
 *   - 開くと頁の「作業中」の札を取る。他の人の札があれば知らせ、「それでも作業する」まで手を出させない
 *   - 保存のときに、画面が見ていた読み (expect) を送る。他の人が先に変えていれば 409 で今の値が返り、それを見せる
 *   - コマの版番号 (revision) を 30 秒おきに見て、変わっていれば字を読み直す (他の人の確認が見える)
 * 手本は koui-apparatus の review/page.template.html (docs/notes/koui-review.md)。
 */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { Link, useRouter } from '@/i18n/routing';
import { buildLabel } from '@/lib/build-info';
import { api, ApiError, HOT_API_BASE, hotApi } from '@/lib/client';
import { proxiedImageUrl } from '@/inference/config';
import {
  KOUI_CLAIM_MINUTES,
  type BBox,
  type CharAnnotation,
  type Comment,
  type KouiClaim,
  type Provenance,
} from '@/storage/types';
import { baseOf, checkSave, undoSave } from '@/domain/koui-check';
import { continuationProblem, pageImage, pageNumber, parsePageNumber, type PageRef } from '@/domain/kouiPages';
import {
  insertMark,
  insertShu,
  MARK_WARNING_TEXT,
  markWarnings,
  parseReading,
  type Mark,
  type MarkChar,
  type Unit,
} from '@/domain/koui-marks';
import { KouiViewer, type ViewerApi, type ViewerBox } from './KouiViewer';
import { partsFrom } from './parts';
import { CheerBuddy } from './CheerBuddy';
import './koui.css';

type Status = 'todo' | 'ok' | 'fixed' | 'deleted';

interface Row {
  id: string;
  text: string;
  autoText: string;
  provenance: Provenance;
  /** 取り消したときに戻す読み。読み込んだ時点で未確認なら text、fixed なら shownText ?? autoText。 */
  baseText: string;
  /** 取り消したときに戻す出所。読み込んだ時点で fixed なら imported とみなす。 */
  baseProvenance: Provenance;
  b: BBox;
  /** 項目が次の行へ続くときの、行ごとの枠 (attrs「位置」)。無ければ空。 */
  parts: BBox[];
  group: string;
  mark: string;
  hasBox: boolean;
  context: string;
  /** 校異欄が【續N頁】で続く頁の番号 (attrs「続」)。無ければ空。 */
  cont: string;
  /** A reviewer reported that the box is in the wrong place (attrs「枠ずれ」= "1"). Says nothing about the reading. */
  boxOff: boolean;
}

const statusOf = (r: Row): Status =>
  r.provenance !== 'fixed' ? 'todo' : r.text === '' ? 'deleted' : r.text === r.autoText ? 'ok' : 'fixed';

/**
 * 打ちにくい字。押すと入力欄のカーソルの位置に入る。
 * 並びは校異の修正履歴 (activity の char.edit、本文が変わった 1,955 件、2026-11-30 時点) で
 * 足し引きされた回数の多い順。履歴に出ない字は、本文に出てくる回数の多い順で後ろに続ける。
 */
const PALETTE: [string, string][] = [
  ['○', '補入'],
  ['｜', 'ミセケチ'],
  ['●', '並列'],
  ['ゝ', ''],
  ['朱', ''],
  ['—', '区切り'],
  ['ゐ', ''],
  ['ゑ', ''],
  ['〻', ''],
  ['〳〵', ''],
  ['△', '虫損'],
  ['ナシ', ''],
  ['（', ''],
  ['）', ''],
  ['……', '範囲'],
  ['補入', ''],
  ['□', '判読不能'],
  ['々', ''],
  ['〱', ''],
  ['ゞ', ''],
];

/** スマホの 1 段横スクロール用: PALETTE と同じ並びで、札だけ短くする。 */
const SHORT: Record<string, string> = { '○': '補入', '｜': '消', '●': '並', '—': '区切', '△': '虫損', '……': '範囲', '□': '不明' };
const PHONE_PALETTE: [string, string][] = PALETTE.map(([ch, label]) => [ch, label === '' ? '' : SHORT[ch] ?? label]);

function toRow(c: CharAnnotation): Row {
  return {
    id: c.id,
    text: c.text,
    // 「もとの読み」= 確認する人に最初に見せた読み。shownText が無ければ取り込んだ読み (autoText)。
    autoText: c.shownText ?? c.autoText ?? c.text,
    provenance: c.provenance,
    ...baseOf(c),
    b: c.b,
    parts: partsFrom(c.attrs?.['位置']),
    group: c.attrs?.['群'] ?? '',
    mark: c.attrs?.['行'] ?? '',
    hasBox: c.attrs?.['枠'] !== 'なし',
    context: c.attrs?.['文脈'] ?? '',
    cont: c.attrs?.['続'] ?? '',
    boxOff: c.attrs?.['枠ずれ'] === '1',
  };
}

/** 札を書き直す間隔と、版番号を見る間隔。無料枠の呼び出し回数を食わないよう、どちらも控えめにする。 */
const CLAIM_EVERY_MS = 5 * 60_000;
const POLL_EVERY_MS = 30_000;

const ago = (iso: string) => {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  return m < 1 ? 'たった今' : `${m} 分前`;
};

const STAMP: Record<Exclude<Status, 'todo'>, string> = { ok: '確', fixed: '直', deleted: '消' };

/** 文字列の中の数字の並びに印を付ける (縦書きで立てて出すため)。 */
function Nums({ text }: { text: string }) {
  const parts = text.split(/([0-9０-９]+)/);
  if (parts.length === 1) return <>{text}</>;
  return (
    <>
      {parts.map((p, i) =>
        i % 2 ? (
          <span key={i} className={Array.from(p).length > 2 ? 'k-tcy-long' : 'k-tcy'}>
            {p}
          </span>
        ) : (
          p
        ),
      )}
    </>
  );
}

/** 字 1 つと、その傍記号。○｜ は字の左（縦書き。横書きでは下）、● は右（横書きでは上）。 */
function PaperUnit({ u, cls = '' }: { u: Unit; cls?: string }) {
  const left = u.marks.filter((m) => m.m !== '●');
  const right = u.marks.filter((m) => m.m === '●');
  const side = (ms: Mark[], cls: string) =>
    ms.length > 0 && (
      <span className={`k-side ${cls}`} aria-hidden>
        {ms.map((m, j) => (
          <span key={j} className={`k-bm ${m.m === '｜' ? 'k-bm-bar' : m.m === '○' ? 'k-bm-ring' : 'k-bm-dot'}`}>
            {m.m === '｜' ? null : m.m}
            {m.shu && <span className="k-shu">朱</span>}
          </span>
        ))}
      </span>
    );
  return (
    <>
      <span className={`k-u${u.shu ? ' k-shu' : ''}${u.siglum ? ' k-sig' : ''}${u.ch ? '' : ' k-u-empty'}${cls}`}>
        <Nums text={u.ch} />
        {side(left, 'k-left')}
        {side(right, 'k-right')}
      </span>
      {u.note !== undefined && (
        <span className={`k-note${cls}`}>
          （
          {u.note.endsWith('朱') ? (
            <>
              <Nums text={u.note.slice(0, -1)} />
              <span className="k-shu">朱</span>
            </>
          ) : (
            <Nums text={u.note} />
          )}
          ）
        </span>
      )}
    </>
  );
}

/**
 * 書き写しを紙面のように描く。見出し（底本）は太字、— の後が異文。
 * 記号は「付く字の直前」に置く決まり (domain/koui-marks.ts) で読む。もとの 1 列の文字列は title に出す。
 */
/** 字 1 つを比べるための鍵。字・傍記号・書入・朱が同じなら同じ字とみなす。 */
const unitKey = (u: Unit) =>
  JSON.stringify([u.ch, u.marks.map((m) => m.m + (m.shu ? '朱' : '')), u.note ?? null, !!u.shu]);

/** 区切り「—」も 1 つの字として並べた鍵の列。 */
const readingKeys = (segs: Unit[][]) => segs.flatMap((seg, k) => [...(k > 0 ? ['—'] : []), ...seg.map(unitKey)]);

/**
 * 2 つの読みを字の単位で比べ (最長共通部分列)、共通でない字の番号を返す (2026-11-29)。
 * 直した行で、変わった字だけに線や下地を付けるため。行は長くても 300 字ほどなので表で足りる。
 */
function changedKeys(a: string[], b: string[]): [Set<number>, Set<number>] {
  const n = a.length;
  const m = b.length;
  const t: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  const ca = new Set<number>();
  const cb = new Set<number>();
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      i++;
      j++;
    } else if (t[i + 1][j] >= t[i][j + 1]) ca.add(i++);
    else cb.add(j++);
  }
  while (i < n) ca.add(i++);
  while (j < m) cb.add(j++);
  return [ca, cb];
}

/**
 * 「……」(点 6 つ) は紙面では「…」(点 3 つ) 1 字で刷られている。データは「……」が多い (入力の決まり) ので、
 * 見せるときだけ 1 つにまとめる (2026-11-29)。記号や書入の付いたものはまとめない。
 */
const isPlainDots = (u: Unit | undefined) => !!u && u.ch === '…' && !u.marks.length && u.note === undefined;

function Reading({ text, diffWith, side }: { text: string; diffWith?: string; side?: 'was' | 'now' }) {
  const segs = useMemo(() => parseReading(text), [text]);
  const changed = useMemo(() => {
    if (diffWith === undefined) return null;
    const mine = readingKeys(segs);
    const other = readingKeys(parseReading(diffWith));
    const [ca, cb] = side === 'now' ? changedKeys(other, mine) : changedKeys(mine, other);
    return side === 'now' ? cb : ca;
  }, [segs, diffWith, side]);
  let pos = 0;
  const chg = (k: number) => (changed?.has(k) ? ' k-chg' : '');
  const units = (seg: Unit[]) =>
    seg.map((u, j) => {
      const k = pos++;
      if (isPlainDots(u)) {
        // 「……」の 2 つ目を出さない (続く点の数が奇数番目のときだけ出す)
        let run = 0;
        while (isPlainDots(seg[j - 1 - run])) run++;
        if (run % 2 === 1) return null;
      }
      return <PaperUnit key={j} u={u} cls={chg(k)} />;
    });
  return (
    <span className="k-rd k-sheet" title={text} aria-label={text}>
      {segs.map((seg, k) => {
        if (k === 0) return <b key={k}>{units(seg)}</b>;
        const d = pos++;
        return (
          <span key={k}>
            <span className={`k-dash${chg(d)}`}>—</span>
            {units(seg)}
          </span>
        );
      })}
    </span>
  );
}

/** 文脈「…【見出し】…」の見出しに印を付ける。 */
function Context({ text }: { text: string }) {
  const m = text.match(/^(.*)【(.*)】(.*)$/);
  if (!m)
    return (
      <span className="k-ctx">
        <Nums text={text} />
      </span>
    );
  return (
    <span className="k-ctx">
      <Nums text={m[1]} />
      <mark>
        <Nums text={m[2]} />
      </mark>
      <Nums text={m[3]} />
    </span>
  );
}

/** 番号から決まる 0〜1 の値（描画のたびに同じになるよう、乱数の代わりに使う）。 */
const rnd = (i: number, k: number) => {
  const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
  return x - Math.floor(x);
};

/*
 * 縦書きか横書きかは端末に覚える。サーバでは縦書きで描き、読み込んだあとで覚えた値に合わせる。
 * (useSyncExternalStore: effect の中で setState すると描き直しが重なるため)
 */
const TATE_KEY = 'koui-tate';
const tateListeners = new Set<() => void>();
const readTate = () => {
  try {
    return localStorage.getItem(TATE_KEY) !== '0';
  } catch {
    return true;
  }
};
const writeTate = (v: boolean) => {
  try {
    localStorage.setItem(TATE_KEY, v ? '1' : '0');
  } catch {
    // 覚えられなくても困らない（次に開くと縦書きに戻るだけ）。
  }
  tateListeners.forEach((f) => f());
};
const subscribeTate = (f: () => void) => {
  tateListeners.add(f);
  return () => tateListeners.delete(f);
};

/*
 * スマホでの並べ方 (2026-11-20、2026-11-22 既定を左右へ)。既定は左右 (PC と同じく横に並ぶ)。
 * 上下にすると画像が上、行が下に積む。PC の幅では効かない (いつも左右)。縦書き・横書きと同じく端末に覚える。
 */
const SIDE_KEY = 'koui-side';
const sideListeners = new Set<() => void>();
const readSide = () => {
  try {
    return localStorage.getItem(SIDE_KEY) !== '0';
  } catch {
    return true;
  }
};
const writeSide = (v: boolean) => {
  try {
    localStorage.setItem(SIDE_KEY, v ? '1' : '0');
  } catch {
    // 覚えられなくても、その場の切り替えは効く。
  }
  sideListeners.forEach((f) => f());
};
const subscribeSide = (f: () => void) => {
  sideListeners.add(f);
  return () => sideListeners.delete(f);
};

/*
 * スマホの横向き (高さ 500px 以下の横長)。幅は PC 並みでも高さが足りないので、スマホの画面にし、
 * 並べ方はいつも左右にする (上下では画像と行がそれぞれ高さ 150px ほどになる)。
 * koui.css の SHORT_LANDSCAPE と同じ条件。縦に戻すと、覚えた並べ方に戻る。
 */
const SHORT_LANDSCAPE = '(max-height: 500px) and (orientation: landscape)';
const readShortLandscape = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(SHORT_LANDSCAPE).matches;
const subscribeShortLandscape = (f: () => void) => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const mq = window.matchMedia(SHORT_LANDSCAPE);
  mq.addEventListener('change', f);
  return () => mq.removeEventListener('change', f);
};

/*
 * スマホ画面の判定。koui.css のスマホ用 @media と同じ条件。
 * PC 表示の挙動 (開いた直後の自動フォーカス、パレット順、入力欄の行数など) を変えないために使う。
 */
const PHONE_SCREEN = `(max-width: 767.98px), ${SHORT_LANDSCAPE}`;
const readPhoneScreen = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(PHONE_SCREEN).matches;
const subscribePhoneScreen = (f: () => void) => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const mq = window.matchMedia(PHONE_SCREEN);
  mq.addEventListener('change', f);
  return () => mq.removeEventListener('change', f);
};

/*
 * スマホでの行の出し方 (2026-11-20)。既定は一覧 (左右表示なら一覧のままでも見やすく前後の行も見渡せる)。
 * 「1 行ずつ」では選んだ行だけを出し、前後のボタンで移る。PC の幅では効かない (いつも一覧)。
 */
const ONE_KEY = 'koui-one';
const oneListeners = new Set<() => void>();
const readOne = () => {
  try {
    return localStorage.getItem(ONE_KEY) === '1';
  } catch {
    return false;
  }
};
const writeOne = (v: boolean) => {
  try {
    localStorage.setItem(ONE_KEY, v ? '1' : '0');
  } catch {
    // 覚えられなくても、その場の切り替えは効く。
  }
  oneListeners.forEach((f) => f());
};
const subscribeOne = (f: () => void) => {
  oneListeners.add(f);
  return () => oneListeners.delete(f);
};

/*
 * 行の字の大きさ (2026-11-15)。小さくすると 1 画面に並ぶ行が増え、頁全体を見渡せる。
 * 縦書き・横書きと同じく端末に覚える。サーバでは「中」で描く。
 */
const SCALE_KEY = 'koui-scale';
const SCALES = [
  { id: 's', label: '小', v: 0.8 },
  { id: 'm', label: '中', v: 1 },
  { id: 'l', label: '大', v: 1.2 },
] as const;
type ScaleId = (typeof SCALES)[number]['id'];
const scaleListeners = new Set<() => void>();
const readScale = (): ScaleId => {
  try {
    const v = localStorage.getItem(SCALE_KEY);
    return SCALES.some((x) => x.id === v) ? (v as ScaleId) : 'm';
  } catch {
    return 'm';
  }
};
const writeScale = (v: ScaleId) => {
  try {
    localStorage.setItem(SCALE_KEY, v);
  } catch {
    // 覚えられなくても、その場の切り替えは効く。
  }
  scaleListeners.forEach((f) => f());
};
const subscribeScale = (f: () => void) => {
  scaleListeners.add(f);
  return () => scaleListeners.delete(f);
};

function Confetti() {
  // 位置と色は 1 回だけ決める（描き直しで紙吹雪が飛び直さないように）。
  const bits = useMemo(
    () =>
      Array.from({ length: 70 }, (_, i) => ({
        left: rnd(i, 1) * 100,
        delay: rnd(i, 2) * 0.8,
        dur: 2.2 + rnd(i, 3) * 1.8,
        rot: rnd(i, 4) * 360,
        color: ['#c0392b', '#e5a823', '#2e7d5b', '#1f4e79', '#d96a8b'][i % 5],
      })),
    [],
  );
  return (
    <div className="k-confetti" aria-hidden>
      {bits.map((b, i) => (
        <span
          key={i}
          style={{
            left: `${b.left}%`,
            background: b.color,
            animationDelay: `${b.delay}s`,
            animationDuration: `${b.dur}s`,
            transform: `rotate(${b.rot}deg)`,
          }}
        />
      ))}
    </div>
  );
}

/** 保留の印。行を名指しした「見てほしい」コメント (comments, asks_help) で、解くと閉じる (消さない)。 */
export interface KouiHold {
  id: string;
  charId: string;
  body: string;
  userId: string;
  userName: string;
  createdAt: string;
  /** Resolved holds are kept (for links from notices) but do not mark the row as held. */
  resolvedAt: string | null;
  resolution: string | null;
  replies: { id: string; body: string; userId: string; userName: string; createdAt: string }[];
  unread: boolean;
}

export interface KouiClientProps {
  canvas: { id: string; label: string; imageUrl: string; width: number; height: number };
  projectId: string;
  projectTitle: string;
  /** Whether project guidelines are non-empty; hides the link when blank. */
  hasGuidelines: boolean;
  sourceTitle: string;
  /** Links the source title in the breadcrumb to its page list. */
  sourceId: string;
  initialChars: CharAnnotation[];
  initialHolds: KouiHold[];
  /** ?char= で指定された行。開いたときにその行を選ぶ。 */
  focusChar: string | null;
  readOnly: boolean;
  prev: { href: string; label: string } | null;
  next: { href: string; label: string } | null;
  /** この頁と前後の頁の紙面。【續N頁】の頁 N の画像を計算するのに使う (domain/kouiPages.ts)。 */
  pageRefs: PageRef[];
}

interface NextPeek {
  canvasId: string | null;
  label: string | null;
  skipped: { label: string; reason: 'claimed' | 'done'; holderName: string } | null;
}

/** 校異源氏物語 巻一の凡例 (国立国会図書館デジタルコレクション、コマ 6〜。體裁はコマ 9) */
const KOUI_LEGEND_URL = 'https://dl.ndl.go.jp/pid/3437686/1/6';

export function KouiClient({
  canvas,
  projectId,
  projectTitle,
  hasGuidelines,
  sourceTitle,
  sourceId,
  initialChars,
  initialHolds,
  focusChar,
  readOnly,
  prev,
  next,
  pageRefs,
}: KouiClientProps) {
  const [rows, setRows] = useState<Row[]>(() =>
    [...initialChars].sort((a, b) => a.readingOrder - b.readingOrder).map(toRow),
  );
  const [sel, setSel] = useState(() => {
    const f = focusChar ? rows.findIndex((r) => r.id === focusChar) : -1;
    if (f >= 0) return f;
    const i = rows.findIndex((r) => statusOf(r) === 'todo');
    return i < 0 ? 0 : i;
  });
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState(0);
  const tate = useSyncExternalStore(subscribeTate, readTate, () => true);
  const sideChosen = useSyncExternalStore(subscribeSide, readSide, () => true);
  const shortLandscape = useSyncExternalStore(subscribeShortLandscape, readShortLandscape, () => false);
  const isPhone = useSyncExternalStore(subscribePhoneScreen, readPhoneScreen, () => false);
  const side = sideChosen || shortLandscape;
  const one = useSyncExternalStore(subscribeOne, readOne, () => false);
  const scaleId = useSyncExternalStore(subscribeScale, readScale, () => 'm' as ScaleId);
  const scale = SCALES.find((x) => x.id === scaleId) ?? SCALES[1];
  const nextScale = SCALES[(SCALES.indexOf(scale) + 1) % SCALES.length];
  const [celebrate, setCelebrate] = useState(false);
  const [hideBoxes, setHideBoxes] = useState(false);
  const [justStamped, setJustStamped] = useState<string | null>(null);
  const [holds, setHolds] = useState<KouiHold[]>(initialHolds);
  const [holdDraft, setHoldDraft] = useState('');
  const [copied, setCopied] = useState<string | null>(null);
  // Open holds only: these mark a row as held.
  const holdsOf = useMemo(() => {
    const m = new Map<string, KouiHold[]>();
    for (const h of holds) {
      if (!h.resolvedAt) m.set(h.charId, [...(m.get(h.charId) ?? []), h]);
    }
    return m;
  }, [holds]);
  // Resolved holds, shown muted in the drawer.
  const resolvedHoldsOf = useMemo(() => {
    const m = new Map<string, KouiHold[]>();
    for (const h of holds) {
      if (h.resolvedAt) m.set(h.charId, [...(m.get(h.charId) ?? []), h]);
    }
    return m;
  }, [holds]);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [releasing, setReleasing] = useState<string | null>(null);
  const [resolutionDraft, setResolutionDraft] = useState('');
  /** スマホの直す引き出しの状態 (PC では CSS で全要素をそのまま表示するため影響しない)。 */
  const [drawerTab, setDrawerTab] = useState<'edit' | 'hold'>('edit');
  /** 縦書きの見え方を開くか。null の間は、警告があれば開く。一度押したら、警告があっても押したとおりにする */
  const [previewChoice, setPreviewChoice] = useState<boolean | null>(null);
  const [wasOpen, setWasOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  /** 頁の札。null = まだ聞いていない (読むだけの人は聞かない)。 */
  const [claim, setClaim] = useState<{ mine: boolean; holder: KouiClaim } | null>(null);
  const locked = readOnly || (claim !== null && !claim.mine);
  const router = useRouter();
  const [going, setGoing] = useState(false);

  const listRef = useRef<HTMLDivElement>(null);

  const inputRef = useRef<HTMLTextAreaElement>(null);
  const caretRef = useRef<{ a: number; z: number } | null>(null);
  const viewerApi = useRef<ViewerApi | null>(null);

  const toggleTate = () => writeTate(!tate);
  /** スマホの「⋯」メニュー (字の大きさ・縦横・凡例)。帯を 1 段に保ち、史料名を削らないため。 */
  const [menuOpen, setMenuOpen] = useState(false);

  const counts = useMemo(() => {
    const c = { todo: 0, ok: 0, fixed: 0, deleted: 0 };
    for (const r of rows) c[statusOf(r)]++;
    return c;
  }, [rows]);
  const done = rows.length - counts.todo;
  const pct = rows.length ? Math.round((100 * done) / rows.length) : 0;

  const current = rows[sel];

  // --- 紙面 (KouiViewer): 枠の無い行は重ねない。選んだ行の枠へは紙面の側が寄せる ----------------
  const rowOf = useMemo(() => rows.flatMap((r, i) => (r.hasBox ? [i] : [])), [rows]);
  const boxes = useMemo<ViewerBox[]>(
    () =>
      rowOf.map((i) => ({
        id: rows[i].id,
        b: rows[i].b,
        parts: rows[i].parts,
        cls: `k-s-${statusOf(rows[i])}${i === sel ? ' k-on' : ''}`,
        label: `${rows[i].group} ${rows[i].mark}`,
      })),
    [rows, rowOf, sel],
  );
  const fallbackUrl = useMemo(() => proxiedImageUrl(canvas.imageUrl), [canvas.imageUrl]);

  /*
   * 「続きの頁を見る」: 校異欄が【續N頁】で別の頁へ続く行は、この頁に枠が無い (画像の位置なし)。
   * 続きの頁 N は帖の終わりに何頁分もの続きを集めた頁で、コマとして取り込んでいない。そこで頁番号から
   * NDL の画像を計算し (domain/kouiPages.ts)、右の画像だけを切り替える。もう一度押すと戻す。
   * N は行の項目「続」に持つ。無い行・違う行は、確認する人が番号を入れて (直して) 行に保存する。
   * 開く頁は変えないので、担当の札は動かない。枠のある行へ移ったら、この頁へ戻す。
   */
  const [peekOn, setPeekOn] = useState(false);
  /** 番号の入力欄を開いている行と、入れかけの文字。 */
  const [contDraft, setContDraft] = useState<{ rowId: string; text: string } | null>(null);
  /** 保存できない人 (見るだけ・他の人の札) が入れた番号。その行でだけ使う。 */
  const [viewedCont, setViewedCont] = useState<{ rowId: string; page: number } | null>(null);
  const [contError, setContError] = useState<{ rowId: string; message: string } | null>(null);
  const thisPage = pageNumber(canvas.label);
  const showCont = !!current && (!current.hasBox || current.cont !== '');
  // 描く途中で直す (effect で直すと、枠のある行を一瞬続きの頁の上に出してしまう)
  if (peekOn && !showCont) setPeekOn(false);
  const contPage = !current
    ? null
    : viewedCont?.rowId === current.id
      ? viewedCont.page
      : parsePageNumber(current.cont);
  const contImage = useMemo(() => (contPage !== null ? pageImage(pageRefs, contPage) : null), [pageRefs, contPage]);
  const peeking = peekOn && showCont && contImage !== null;
  const contFallbackUrl = useMemo(() => (contImage ? proxiedImageUrl(contImage.imageUrl) : null), [contImage]);
  const editingCont = !!current && (contDraft?.rowId === current.id || contImage === null);
  const noBoxes = useMemo<ViewerBox[]>(() => [], []);
  const noRows = useMemo<number[]>(() => [], []);

  useEffect(() => {
    // スマホの「1 行ずつ」表示では 1 行しか出さないため、一覧用の横スクロールを走らせない (端が隠れる原因になる)
    if (one && isPhone) return;
    const list = listRef.current;
    const el = list?.querySelector(`[data-row="${sel}"]`);
    if (!list || !el) return;
    if (tate) {
      // 縦書きでは、選んだ行の段を一覧の右端（紙面の隣）へ寄せ、画像と見比べやすくする。
      // scrollIntoView だと頁全体まで動くことがあるので、一覧だけを横に動かす。
      const d = el.getBoundingClientRect().right - (list.getBoundingClientRect().right - 8);
      list.scrollBy({ left: d, behavior: 'smooth' });
    } else {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
    }
  }, [sel, tate, one, isPhone]);

  // --- 書き込み -----------------------------------------------------------------------------
  /** 保存の途中の行。版番号を見て読み直すとき、これらは画面の値を残す (古い値で巻き戻さない)。 */
  const pending = useRef(new Map<string, Promise<void>>());
  const patch = useCallback((r: Row, body: { t: string; st?: Provenance }, next: Partial<Row>) => {
    const before = r;
    setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, ...next } : x)));
    setError(null);
    // 同じ行の保存は順に送る。前の保存が届く前に次を送ると、見ていた読み (expect) が
    // サーバの値とずれて、自分の操作を「他の人の変更」と取り違える。
    const run = async () => {
      try {
        await hotApi.patch(`/chars/${r.id}`, {
          ...body,
          expect: { t: before.text, st: before.provenance },
        });
      } catch (e) {
        const cur =
          e instanceof ApiError && e.status === 409
            ? (e.data.current as CharAnnotation | undefined)
            : undefined;
        if (cur) {
          // 他の人が先に変えていた。こちらの操作は保存せず、相手の値を見せる
          setRows((rs) =>
            rs.map((x) =>
              x.id === r.id ? { ...toRow(cur), baseText: x.baseText, baseProvenance: x.baseProvenance } : x,
            ),
          );
          const who = (e as ApiError).data.updatedByName;
          setError(
            `${typeof who === 'string' && who ? `${who} さん` : '他の方'}が先に「${r.group} ${r.mark}」を変えていました。` +
              'こちらの操作は保存せず、いまの読みを表示しています。',
          );
        } else {
          setRows((rs) => rs.map((x) => (x.id === r.id ? before : x)));
          setError(e instanceof ApiError ? e.message : '保存できませんでした。通信を確かめてください');
        }
      }
    };
    const p = (pending.current.get(r.id) ?? Promise.resolve()).then(run);
    pending.current.set(r.id, p);
    void p.finally(() => {
      if (pending.current.get(r.id) === p) pending.current.delete(r.id);
    });
    return p;
  }, []);

  /** Save attrs of a row only. The check of the reading is not touched (an attrs-only PATCH keeps the provenance). */
  const saveAttrs = (r: Row, attrs: Record<string, string | null>, next: Partial<Row>, before: Partial<Row>, failed: string) => {
    setError(null);
    setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, ...next } : x)));
    const run = async () => {
      try {
        await hotApi.patch(`/chars/${r.id}`, { attrs });
      } catch (e) {
        setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, ...before } : x)));
        setError(e instanceof ApiError ? e.message : failed);
      }
    };
    const p = (pending.current.get(r.id) ?? Promise.resolve()).then(run);
    pending.current.set(r.id, p);
    void p.finally(() => {
      if (pending.current.get(r.id) === p) pending.current.delete(r.id);
    });
  };
  /** 行の項目「続」(続きの頁の番号) を保存する。 */
  const saveCont = (r: Row, value: string) =>
    saveAttrs(r, { 続: value }, { cont: value }, { cont: r.cont }, '続きの頁の番号を保存できませんでした。通信を確かめてください');
  /** Report a misplaced box, or take the report back. The rows with this attr are the list of boxes to fix. */
  const toggleBoxOff = (r: Row) =>
    saveAttrs(
      r,
      { 枠ずれ: r.boxOff ? null : '1' },
      { boxOff: !r.boxOff },
      { boxOff: r.boxOff },
      '枠のずれを保存できませんでした。通信を確かめてください',
    );
  /** 入れた番号で続きの頁を開く。保存できる人なら、その行の「続」にも書く。 */
  const submitCont = (r: Row, text: string) => {
    const n = parsePageNumber(text);
    const message =
      n === null
        ? '頁の番号を入れてください（例: 1376 または 一三七六）'
        : (continuationProblem(thisPage, n) ??
          (pageImage(pageRefs, n) ? null : `p.${n} の画像の場所を計算できませんでした`));
    if (n === null || message) {
      setContError({ rowId: r.id, message: message ?? '' });
      return;
    }
    setContError(null);
    setContDraft(null);
    setPeekOn(true);
    if (locked) {
      setViewedCont({ rowId: r.id, page: n });
    } else {
      setViewedCont(null);
      if (String(n) !== r.cont) saveCont(r, String(n));
    }
  };

  // --- 頁の札 ---------------------------------------------------------------------------------
  /** 最後に操作した時刻。操作が無いまま開きっぱなしの頁では、札を書き直さない (30 分で切れる)。 */
  const lastAct = useRef(0);
  /** 札を取る。状態を書くのは応答が来てから (呼び出し側が .then で受ける)。 */
  const requestClaim = useCallback(
    (force: boolean) =>
      hotApi
        .post<{ mine: boolean; holder: KouiClaim }>(`/canvases/${canvas.id}/koui-claim`, { force })
        .catch(() => null), // 札が取れなくても作業は止めない (保存時の確かめが守る)
    [canvas.id],
  );
  const takeClaim = (force: boolean) =>
    void requestClaim(force).then((c) => {
      if (c) setClaim(c);
    });
  useEffect(() => {
    if (readOnly) return;
    lastAct.current = Date.now();
    void requestClaim(false).then((c) => {
      if (c) setClaim(c);
    });
    const mark = () => {
      lastAct.current = Date.now();
    };
    window.addEventListener('keydown', mark);
    window.addEventListener('pointerdown', mark);
    const t = setInterval(() => {
      if (Date.now() - lastAct.current < CLAIM_EVERY_MS)
        void requestClaim(false).then((c) => {
          if (c) setClaim(c);
        });
    }, CLAIM_EVERY_MS);
    const release = () => {
      // 頁を離れるときに札を外す。keepalive で、画面を閉じた後も届くようにする
      void fetch(`${HOT_API_BASE}/canvases/${canvas.id}/koui-claim`, {
        method: 'DELETE',
        credentials: 'same-origin',
        keepalive: true,
      }).catch(() => {});
    };
    window.addEventListener('pagehide', release);
    return () => {
      clearInterval(t);
      window.removeEventListener('keydown', mark);
      window.removeEventListener('pointerdown', mark);
      window.removeEventListener('pagehide', release);
      release();
    };
  }, [canvas.id, readOnly, requestClaim]);

  /** 「続きから」と同じく、押した瞬間に次の空いている頁を選んで札を取ってから開く。 */
  /** 同じ帖の次の頁へ。選ぶのも札を取るのもサーバ (隣が使えなければ、その後ろの空いている頁)。 */
  const goNextInVolume = useCallback(async () => {
    setGoing(true);
    try {
      const r = await api.post<{ canvasId: string | null }>(`/projects/${projectId}/koui-next`, {
        after: canvas.id,
      });
      router.push(r.canvasId ? `/canvases/${r.canvasId}` : `/projects/${projectId}`);
    } catch {
      setGoing(false);
      setError('次の頁を選べませんでした。通信を確かめてください');
    }
  }, [projectId, canvas.id, router]);

  /** 完了の画面に出す行き先の下見 (札は取らない)。 */
  const [nextPeek, setNextPeek] = useState<NextPeek | null>(null);
  useEffect(() => {
    if (!celebrate) return;
    let alive = true;
    api
      .post<NextPeek>(`/projects/${projectId}/koui-next`, { after: canvas.id, preview: true })
      .then((r) => alive && setNextPeek(r))
      .catch(() => alive && setNextPeek(null));
    return () => {
      alive = false;
    };
  }, [celebrate, projectId, canvas.id]);

  const goNextFree = useCallback(async () => {
    setGoing(true);
    try {
      const r = await api.post<{ canvasId: string | null }>(`/projects/${projectId}/koui-next`);
      router.push(r.canvasId ? `/canvases/${r.canvasId}` : `/projects/${projectId}`);
    } catch {
      setGoing(false);
      setError('次の頁を選べませんでした。通信を確かめてください');
    }
  }, [projectId, router]);

  // --- 他の人の変更を取り込む (版番号を見る) ------------------------------------------------------
  const revision = useRef<number | null>(null);
  useEffect(() => {
    const tick = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const r = await hotApi.get<{ revision: number }>(`/canvases/${canvas.id}/revision`);
        if (revision.current === null) {
          revision.current = r.revision;
          return;
        }
        if (r.revision === revision.current) return;
        revision.current = r.revision;
        const { chars } = await api.get<{ chars: CharAnnotation[] }>(`/canvases/${canvas.id}/annotations`);
        const byId = new Map(chars.map((c) => [c.id, c]));
        setRows((rs) =>
          rs.map((x) => {
            const c = byId.get(x.id);
            if (!c || pending.current.has(x.id)) return x;
            if (c.text === x.text && c.provenance === x.provenance) return x;
            return { ...toRow(c), baseText: x.baseText, baseProvenance: x.baseProvenance };
          }),
        );
      } catch {
        // 読めなくても困らない (次の回にまた見る)
      }
    };
    void tick();
    const t = setInterval(tick, POLL_EVERY_MS);
    return () => clearInterval(t);
  }, [canvas.id]);

  const nextTodo = useCallback((from: number, rs: Row[]) => {
    for (let k = 1; k <= rs.length; k++) {
      const j = (from + k) % rs.length;
      if (statusOf(rs[j]) === 'todo') return j;
    }
    return Math.min(from + 1, rs.length - 1);
  }, []);

  const afterMark = (i: number, id: string, wasTodo: boolean, advance = true) => {
    setJustStamped(id);
    if (wasTodo) {
      setSession((s) => s + 1);
      if (counts.todo === 1) setCelebrate(true);
    }
    if (!advance) return;
    setSel((s) =>
      s === i
        ? nextTodo(
            i,
            rows.map((r, k) => (k === i ? { ...r, provenance: 'fixed' } : r)),
          )
        : s,
    );
  };

  const markOk = (i: number) => {
    const r = rows[i];
    if (!r || locked) return;
    const body = checkSave(r);
    if (!body) {
      // 確かめ済みの行で Space を押しても、読みは変えずに次の未確認へ（直した読みを取り込んだときの値へ戻さない）
      setSel(nextTodo(i, rows));
      return;
    }
    void patch(r, body, { text: body.t, provenance: 'fixed' });
    afterMark(i, r.id, true);
  };

  const saveFix = (i: number, after: string) => {
    const r = rows[i];
    if (!r || locked) return;
    const st = statusOf(r);
    setEditing(null);
    if (after === r.text && st !== 'todo') return;
    void patch(r, { t: after }, { text: after, provenance: 'fixed' });
    // 直した後は次の行へ移らず、その行に留まる。紙面どおりに直せたかを見比べてから次へ進めるように (2026-11-29)
    afterMark(i, r.id, st === 'todo', false);
  };

  const undo = (i: number) => {
    const r = rows[i];
    if (!r || locked || statusOf(r) === 'todo') return;
    const body = undoSave(r);
    void patch(r, body, { text: body.t, provenance: body.st });
    setCelebrate(false);
  };

  const openEdit = (i: number) => {
    const r = rows[i];
    if (!r || locked) return;
    setSel(i);
    setEditing(r.id);
    setDraft(r.text || r.autoText);
    setHoldDraft('');
    setDrawerTab('edit');
    setPreviewChoice(null);
    setWasOpen(false);
    setConfirmDelete(false);
    caretRef.current = null;
    // スマホでは開いた直後にキーボードを上げず、紙面と見比べてから入力欄をタップしてもらう
    if (!isPhone) {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  };

  // --- 保留・行へのリンク -------------------------------------------------------------------
  const addHold = async (r: Row, text: string) => {
    const body = text.trim();
    if (!body || readOnly) return;
    try {
      const { comment } = await api.post<{ comment: Comment }>(`/canvases/${canvas.id}/comments`, {
        body,
        targetKind: 'char',
        targetId: r.id,
        asksHelp: true,
      });
      setHolds((hs) => [
        ...hs,
        {
          id: comment.id,
          charId: r.id,
          body: comment.body,
          userId: comment.userId,
          userName: comment.userName,
          createdAt: comment.createdAt,
          resolvedAt: null,
          resolution: null,
          replies: [],
          unread: false,
        },
      ]);
      setHoldDraft('');
      setEditing(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '保留にできませんでした。通信を確かめてください');
    }
  };

  const releaseHold = async (h: KouiHold, resolution: string) => {
    try {
      const note = resolution.trim();
      const { comment } = await api.patch<{ comment: Comment }>(`/comments/${h.id}`, {
        resolved: true,
        ...(note ? { resolution: note } : {}),
      });
      setHolds((hs) =>
        hs.map((x) =>
          x.id === h.id
            ? { ...x, resolvedAt: comment.resolvedAt ?? new Date().toISOString(), resolution: comment.resolution ?? null }
            : x,
        ),
      );
      setReleasing(null);
      setResolutionDraft('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '保留を解けませんでした。通信を確かめてください');
    }
  };

  const addReply = async (h: KouiHold) => {
    const body = (replyDrafts[h.id] ?? '').trim();
    if (!body || readOnly) return;
    try {
      const { comment } = await api.post<{ comment: Comment }>(`/canvases/${canvas.id}/comments`, {
        body,
        parentId: h.id,
      });
      setHolds((hs) =>
        hs.map((x) =>
          x.id === h.id
            ? {
                ...x,
                replies: [
                  ...x.replies,
                  {
                    id: comment.id,
                    body: comment.body,
                    userId: comment.userId,
                    userName: comment.userName,
                    createdAt: comment.createdAt,
                  },
                ],
              }
            : x,
        ),
      );
      setReplyDrafts((d) => ({ ...d, [h.id]: '' }));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '返信できませんでした。通信を確かめてください');
    }
  };

  /** その行を選んだ状態でこの頁を開く URL (?char=)。 */
  const copyLink = async (r: Row) => {
    const u = new URL(window.location.href);
    u.search = '';
    u.hash = '';
    u.searchParams.set('char', r.id);
    try {
      await navigator.clipboard.writeText(u.toString());
      setCopied(r.id);
      setTimeout(() => setCopied((c) => (c === r.id ? null : c)), 2000);
    } catch {
      window.prompt('この行へのリンク', u.toString());
    }
  };

  const syncCaret = () => {
    const el = inputRef.current;
    if (!el || el.selectionStart === null) return;
    caretRef.current = { a: el.selectionStart, z: el.selectionEnd ?? el.selectionStart };
  };

  /** スマホ向け: 傍記号を字の直前に置きやすいよう、カーソルを 1 字ずつ動かす。 */
  const moveCaret = (dir: -1 | 1) => {
    const el = inputRef.current;
    const cur = el?.selectionStart ?? caretRef.current?.a ?? draft.length;
    let next = cur;
    if (dir < 0 && cur > 0) {
      const prev = draft.codePointAt(Math.max(0, cur - 2));
      next = prev !== undefined && prev > 0xffff && cur >= 2 ? cur - 2 : cur - 1;
    } else if (dir > 0 && cur < draft.length) {
      const cp = draft.codePointAt(cur);
      next = cp !== undefined && cp > 0xffff ? Math.min(draft.length, cur + 2) : cur + 1;
    }
    caretRef.current = { a: next, z: next };
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(next, next);
    });
  };

  /** 打ちにくい字を入れる。○｜● はカーソルの後の字の前に（字を選んでいれば字ごとに）、朱は記号の直後に入れる。 */
  const insert = (ch: string) => {
    const el = inputRef.current;
    const a = el?.selectionStart ?? caretRef.current?.a ?? draft.length;
    const z = el?.selectionEnd ?? caretRef.current?.z ?? a;
    const r =
      ch === '○' || ch === '｜' || ch === '●'
        ? insertMark(draft, a, z, ch as MarkChar)
        : ch === '朱'
          ? insertShu(draft, a, z)
          : { text: draft.slice(0, a) + ch + draft.slice(z), caret: a + ch.length };
    setDraft(r.text);
    caretRef.current = { a: r.caret, z: r.caret };
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(r.caret, r.caret);
    });
  };
  const draftWarnings = useMemo(() => markWarnings(draft), [draft]);
  const previewOpen = previewChoice ?? draftWarnings.length > 0;

  // --- キー操作 -----------------------------------------------------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (celebrate) {
        if (e.key === 'Escape') setCelebrate(false);
        return;
      }
      const fwd = tate ? ['ArrowDown', 'ArrowLeft', 'j'] : ['ArrowDown', 'j'];
      const back = tate ? ['ArrowUp', 'ArrowRight', 'k'] : ['ArrowUp', 'k'];
      if (fwd.includes(e.key)) {
        e.preventDefault();
        setSel((s) => Math.min(s + 1, rows.length - 1));
      } else if (back.includes(e.key)) {
        e.preventDefault();
        setSel((s) => Math.max(s - 1, 0));
      } else if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        markOk(sel);
      } else if (e.key === 'e' || e.key === 'F2') {
        e.preventDefault();
        openEdit(sel);
      } else if (e.key === 'u' || e.key === 'Backspace') {
        e.preventDefault();
        undo(sel);
      } else if (e.key === 'n') {
        setSel(nextTodo(sel, rows));
      } else if (e.key === '+' || e.key === '=') {
        viewerApi.current?.zoomBy(1.4);
      } else if (e.key === '-') {
        viewerApi.current?.zoomBy(1 / 1.4);
      } else if (e.key === '0') {
        viewerApi.current?.home();
      } else if (e.key === 'h') {
        setHideBoxes((h) => !h);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // 群ごとの見出しは、その群の最初の行の前に出す。
  const firstOfGroup = useMemo(() => {
    const s = new Set<number>();
    rows.forEach((r, i) => {
      if (i === 0 || rows[i - 1].group !== r.group) s.add(i);
    });
    return s;
  }, [rows]);

  /*
   * スマホのキーボード (2026-11-15)。iOS Safari は画面下に固定した要素をキーボードの裏に残すので、
   * 引き出しの「直しに入れる」が隠れる。見えている範囲 (visualViewport) に合わせて引き出しを持ち上げる。
   */
  const drawerRef = useRef<HTMLDivElement | null>(null);
  /*
   * 引き出しを行の欄の中だけに出すか (2026-11-29)。PC はいつも左右に並ぶので常に、スマホは「左右」のとき。
   * 紙面を隠さずに、見比べながら直せるようにする。スマホでは欄の上端に出す (キーボードは下から上がるので)。
   */
  const drawerInCol = !isPhone || side;
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    const el = drawerRef.current;
    if (!editing || !vv || !el) return;
    const fit = () => {
      const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      el.style.setProperty('--k-kb', `${kb}px`);
      el.style.setProperty('--k-vh', `${vv.height}px`);
      el.dataset.kb = kb > 80 ? '1' : '0';
      // 左右の並べ方では、引き出しを行の欄の上にだけ重ね、紙面を隠さない
      const list = listRef.current;
      if (drawerInCol && list) {
        const r = list.getBoundingClientRect();
        el.style.setProperty('--k-col-l', `${r.left}px`);
        el.style.setProperty('--k-col-w', `${r.width}px`);
        el.style.setProperty('--k-col-t', `${r.top}px`);
        el.style.setProperty('--k-col-b', `${Math.max(0, window.innerHeight - r.bottom)}px`);
        el.style.setProperty('--k-col-h', `${r.height}px`);
      }
    };
    fit();
    vv.addEventListener('resize', fit);
    vv.addEventListener('scroll', fit);
    window.addEventListener('resize', fit);
    const ro = typeof ResizeObserver !== 'undefined' && listRef.current ? new ResizeObserver(fit) : null;
    if (ro && listRef.current) ro.observe(listRef.current);
    return () => {
      vv.removeEventListener('resize', fit);
      vv.removeEventListener('scroll', fit);
      window.removeEventListener('resize', fit);
      ro?.disconnect();
    };
  }, [editing, drawerInCol]);

  const editRow = editing ? rows.find((r) => r.id === editing) : undefined;
  const editIndex = editRow ? rows.indexOf(editRow) : -1;
  // Opening a hold with unread replies marks its thread as read (once), and clears the flag here.
  const unreadHoldIds = editRow
    ? [...(holdsOf.get(editRow.id) ?? []), ...(resolvedHoldsOf.get(editRow.id) ?? [])]
        .filter((h) => h.unread)
        .map((h) => h.id)
        .join(',')
    : '';
  useEffect(() => {
    if (!unreadHoldIds) return;
    const ids = unreadHoldIds.split(',');
    for (const hid of ids) {
      void api
        .post(`/comments/${hid}/read`, {})
        .then(() => setHolds((hs) => hs.map((x) => (x.id === hid ? { ...x, unread: false } : x))))
        .catch(() => {});
    }
  }, [unreadHoldIds]);

  const progressBar = (
    <>
      <div className="k-bar">
        <div className="k-fill" style={{ width: `${pct}%` }} />
      </div>
      <span className="k-num">
        <b>{done}</b> / {rows.length} 行
      </span>
      {session > 0 && (
        <span className="k-session" title="この画面を開いてから確かめた行">
          ✦ {session}
        </span>
      )}
    </>
  );

  const references = (
    <>
      <a href={KOUI_LEGEND_URL} target="_blank" rel="noreferrer">
        凡例を開く ↗
      </a>
      {hasGuidelines && (
        <Link href={`/projects/${projectId}/guidelines`} target="_blank" rel="noopener">
          作業方針を読む ↗
        </Link>
      )}
    </>
  );

  return (
    <div
      data-editor-fullscreen
      data-editor-compact
      className={`koui ${tate ? 'k-tate' : ''} ${side ? 'k-side' : ''} ${one ? 'k-one' : ''}`}
      style={{ '--k-scale': scale.v } as React.CSSProperties}
    >
      <header className="k-top">
        <div className="k-crumbs">
          <div className="k-path-row">
            <nav className="k-path" aria-label="現在地">
              <Link href={`/projects/${projectId}`} className="k-back">
                {projectTitle}
              </Link>
              <span className="k-sep" aria-hidden>
                ›
              </span>
              <Link href={`/projects/${projectId}/sources/${sourceId}`} className="k-back k-src-link">
                {sourceTitle}
              </Link>
            </nav>
            {/* One menu for the reading aids. On phones they sit in the ⋯ menu instead. */}
            <details className="k-refs k-wide-only">
              <summary>参考</summary>
              <div className="k-refs-list">{references}</div>
            </details>
          </div>
          <h1>
            <span className="k-page">{canvas.label}</span>
          </h1>
        </div>
        <div className="k-progress" aria-label={`この頁 ${rows.length} 行のうち ${done} 行を確かめました`}>
          {/* 応援係とバーを切り替えて出す (⋯ のメニュー)。読むだけの人にはバーだけ */}
          {readOnly ? (
            progressBar
          ) : (
            <CheerBuddy total={rows.length} done={done} session={session} seed={canvas.id} bar={progressBar} projectId={projectId} />
          )}
        </div>
        <nav className="k-nav">
          {/* スマホでは進捗のバー・応援係を出さず、ここに数だけ出す (koui.css) */}
          <span className="k-num k-num-m" aria-hidden>
            <b>{done}</b>/{rows.length}
          </span>
          {prev ? (
            <Link href={prev.href} className="k-btn" title="前の頁" aria-label={`前の頁 ${prev.label}`}>
              {/* スマホでは頁の名前を省き、ヘッダーを 1 段に収める */}
              ‹<span className="k-wide-only"> {prev.label}</span>
            </Link>
          ) : (
            <span />
          )}
          {/* 広い画面ではそのまま並べ、スマホでは「⋯」の中に入れる (koui.css の .k-wide-only) */}
          <button
            type="button"
            className="k-btn k-wide-only"
            onClick={() => writeScale(nextScale.id)}
            title={`行の字の大きさ（押すと「${nextScale.label}」）`}
            aria-label={`行の字の大きさ: ${scale.label}。押すと${nextScale.label}`}
          >
            字 {scale.label}
          </button>
          <button type="button" className="k-btn k-wide-only" onClick={toggleTate}>
            {tate ? '横書き' : '縦書き'}
          </button>
          {next && (
            <Link href={next.href} className="k-btn" title="次の頁" aria-label={`次の頁 ${next.label}`}>
              <span className="k-wide-only">{next.label} </span>›
            </Link>
          )}
          <button
            type="button"
            className={`k-btn k-narrow-only ${menuOpen ? 'k-btn-on' : ''}`}
            aria-expanded={menuOpen}
            aria-label="表示の設定"
            onClick={() => setMenuOpen((v) => !v)}
          >
            ⋯
          </button>
        </nav>
        {menuOpen && (
          <div className="k-menu k-narrow-only" role="group" aria-label="表示の設定">
            <div className="k-menu-row">
              <span>字の大きさ</span>
              <div className="k-seg">
                {SCALES.map((x) => (
                  <button
                    key={x.id}
                    type="button"
                    className={`k-btn ${x.id === scale.id ? 'k-btn-on' : ''}`}
                    aria-pressed={x.id === scale.id}
                    onClick={() => writeScale(x.id)}
                  >
                    {x.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="k-menu-row">
              <span>行の向き</span>
              <div className="k-seg">
                <button
                  type="button"
                  className={`k-btn ${tate ? 'k-btn-on' : ''}`}
                  aria-pressed={tate}
                  onClick={() => writeTate(true)}
                >
                  縦書き
                </button>
                <button
                  type="button"
                  className={`k-btn ${!tate ? 'k-btn-on' : ''}`}
                  aria-pressed={!tate}
                  onClick={() => writeTate(false)}
                >
                  横書き
                </button>
              </div>
            </div>
            {/* 横向きではいつも左右なので、選ぶ段を出さない */}
            <div className="k-menu-row k-menu-side">
              <span>並べ方</span>
              <div className="k-seg">
                <button
                  type="button"
                  className={`k-btn ${!sideChosen ? 'k-btn-on' : ''}`}
                  aria-pressed={!sideChosen}
                  onClick={() => writeSide(false)}
                >
                  上下
                </button>
                <button
                  type="button"
                  className={`k-btn ${sideChosen ? 'k-btn-on' : ''}`}
                  aria-pressed={sideChosen}
                  onClick={() => writeSide(true)}
                >
                  左右
                </button>
              </div>
            </div>
            <div className="k-menu-row">
              <span>行の出し方</span>
              <div className="k-seg">
                <button
                  type="button"
                  className={`k-btn ${!one ? 'k-btn-on' : ''}`}
                  aria-pressed={!one}
                  onClick={() => writeOne(false)}
                >
                  一覧
                </button>
                <button
                  type="button"
                  className={`k-btn ${one ? 'k-btn-on' : ''}`}
                  aria-pressed={one}
                  onClick={() => writeOne(true)}
                >
                  1 行ずつ
                </button>
              </div>
            </div>
            {/* 狭い画面では画像の下のボタンの段を出さないので、枠の出し入れはここで */}
            <div className="k-menu-row">
              <span>紙面の枠</span>
              <div className="k-seg">
                <button
                  type="button"
                  className={`k-btn ${!hideBoxes ? 'k-btn-on' : ''}`}
                  aria-pressed={!hideBoxes}
                  onClick={() => setHideBoxes(false)}
                >
                  出す
                </button>
                <button
                  type="button"
                  className={`k-btn ${hideBoxes ? 'k-btn-on' : ''}`}
                  aria-pressed={hideBoxes}
                  onClick={() => setHideBoxes(true)}
                >
                  隠す
                </button>
              </div>
            </div>
            <div className="k-menu-links">{references}</div>
            {buildLabel() && <p className="k-menu-build">版 {buildLabel()}</p>}
          </div>
        )}
      </header>


      {claim && !claim.mine && !readOnly && (
        <div className="k-claimed" role="alert">
          <p>
            <b>この頁は {claim.holder.name || '他の方'} さんが開いています</b>（最後の操作{' '}
            {ago(claim.holder.claimedAt)}）。 同じ頁を 2 人で確かめると、作業がぶつかります。
            {KOUI_CLAIM_MINUTES} 分操作が無ければ、札は外れます。
          </p>
          <div className="k-claimed-acts">
            <button type="button" className="k-save" disabled={going} onClick={() => void goNextFree()}>
              空いている頁へ →
            </button>
            <button type="button" className="k-btn" onClick={() => takeClaim(true)}>
              それでもこの頁で作業する
            </button>
          </div>
        </div>
      )}

      {error && (
        <p className="k-error" role="alert">
          {error}
        </p>
      )}

      <div className="k-main">
        <section className="k-rows" ref={listRef} aria-label="書き写しの行">
          {/* 「1 行ずつ」のときの前後 (狭い画面だけ)。縦書きは右から左へ読むので、次の行を左に置く */}
          <nav className="k-onenav" aria-label="行を移る">
            {tate ? (
              <>
                <button type="button" className="k-btn k-one-next" disabled={sel >= rows.length - 1} onClick={() => setSel((s) => Math.min(s + 1, rows.length - 1))}>
                  ‹ 次の行
                </button>
                <span className="k-one-count">{sel + 1} / {rows.length}</span>
                <button type="button" className="k-btn k-one-prev" disabled={sel <= 0} onClick={() => setSel((s) => Math.max(s - 1, 0))}>
                  前の行 ›
                </button>
              </>
            ) : (
              <>
                <button type="button" className="k-btn k-one-prev" disabled={sel <= 0} onClick={() => setSel((s) => Math.max(s - 1, 0))}>
                  ‹ 前の行
                </button>
                <span className="k-one-count">{sel + 1} / {rows.length}</span>
                <button type="button" className="k-btn k-one-next" disabled={sel >= rows.length - 1} onClick={() => setSel((s) => Math.min(s + 1, rows.length - 1))}>
                  次の行 ›
                </button>
              </>
            )}
          </nav>
          {rows.map((r, i) => {
            const st = statusOf(r);
            return (
              <div key={r.id} className={`k-item ${i === sel ? 'k-item-cur' : ''}`}>
                {firstOfGroup.has(i) && r.group && <h2 className="k-group">{r.group}</h2>}
                <article
                  data-row={i}
                  className={`k-row k-s-${st} ${i === sel ? 'k-sel' : ''} ${holdsOf.has(r.id) ? 'k-held' : ''}`}
                  onClick={() => setSel(i)}
                >
                  {/* 「合っている」は行の先頭に置く（字数で位置が変わらない）。押した後は同じ場所に朱印。戻す・消すは引き出しの中。 */}
                  <span className="k-slot">
                    {st !== 'todo' ? (
                      <span
                        className={`k-stamp k-stamp-${st} ${justStamped === r.id ? 'k-pop' : ''}`}
                        role="img"
                        aria-label={st === 'ok' ? '合っている' : st === 'fixed' ? '直した' : '消した'}
                      >
                        {STAMP[st]}
                      </span>
                    ) : locked ? null : (
                      <button
                        type="button"
                        className="k-ok"
                        aria-label="合っている"
                        title="合っている（Space）"
                        onClick={(e) => {
                          e.stopPropagation();
                          markOk(i);
                        }}
                      >
                        ✓
                      </button>
                    )}
                  </span>
                  <span className="k-ln">{r.mark}</span>
                  <div className="k-body">
                    {st === 'fixed' || st === 'deleted' ? (
                      <>
                        {/* 直した行は、変わった字だけに線 (もと) と下地 (直した後) を付ける。消した行は全体に線 */}
                        <span className={st === 'deleted' ? 'k-was k-was-all' : 'k-was'}>
                          <Reading text={r.autoText} diffWith={st === 'fixed' ? r.text : undefined} side="was" />
                        </span>
                        {st === 'fixed' && (
                          <span className="k-now">
                            <Reading text={r.text} diffWith={r.autoText} side="now" />
                          </span>
                        )}
                      </>
                    ) : (
                      <Reading text={r.text} />
                    )}
                    {r.context && <Context text={r.context} />}
                    {!r.hasBox && <span className="k-nobox">画像の位置なし</span>}
                    {r.boxOff && <span className="k-nobox">枠のずれを連絡済み</span>}
                    {holdsOf.get(r.id)?.map((h) => (
                      <span key={h.id} className="k-hold">
                        <b>保留</b> {h.body}
                        <small>（{h.userName || '名前なし'} さん）</small>
                      </span>
                    ))}
                  </div>
                  <div className="k-acts">
                    {!locked && (
                      <button
                        type="button"
                        className="k-edit"
                        title={st === 'todo' ? '直す・消す・保留（E）' : '直し直す・戻す・保留（E）'}
                        onClick={(e) => {
                          e.stopPropagation();
                          openEdit(i);
                        }}
                      >
                        直す…
                      </button>
                    )}
                  </div>
                </article>
              </div>
            );
          })}
        </section>

        <section className="k-image">
          <div className="k-pane">
            {peeking && contImage ? (
              // 続きの頁には、この頁の行の枠を重ねない (座標はこの頁のもの)
              <KouiViewer
                imageUrl={contImage.imageUrl}
                fallbackUrl={contFallbackUrl}
                width={contImage.width}
                alt={`${sourceTitle} ${contImage.label} の紙面（続きの頁）`}
                boxes={noBoxes}
                rowOf={noRows}
                sel={-1}
                onPick={setSel}
                apiRef={viewerApi}
                hideBoxes={hideBoxes}
              />
            ) : (
              <KouiViewer
                imageUrl={canvas.imageUrl}
                fallbackUrl={fallbackUrl}
                width={canvas.width}
                alt={`${sourceTitle} ${canvas.label} の紙面`}
                boxes={boxes}
                rowOf={rowOf}
                sel={sel}
                onPick={setSel}
                apiRef={viewerApi}
                hideBoxes={hideBoxes}
              />
            )}
            {current && showCont && (
              <div className={`k-peek ${peeking ? 'k-peek-on' : ''}`}>
                {peeking && contImage && <span className="k-peek-label">続きの頁（{contImage.label}）を表示しています</span>}
                {editingCont ? (
                  <form
                    className="k-cont-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      submitCont(current, contDraft?.rowId === current.id ? contDraft.text : '');
                    }}
                  >
                    <label title="校異欄の終わりの【續N頁】の N を入れます（1376 でも 一三七六 でも構いません）">
                      【續
                      <input
                        className="k-cont-input"
                        value={contDraft?.rowId === current.id ? contDraft.text : ''}
                        onChange={(e) => setContDraft({ rowId: current.id, text: e.target.value })}
                        aria-label="続きの頁の番号"
                        placeholder="一三七六"
                        size={6}
                      />
                      頁】
                    </label>
                    <button type="submit" className="k-btn">
                      開く
                    </button>
                    {contImage && (
                      <button
                        type="button"
                        className="k-btn"
                        onClick={() => {
                          setContDraft(null);
                          setContError(null);
                        }}
                      >
                        やめる
                      </button>
                    )}
                  </form>
                ) : (
                  contImage && (
                    <>
                      <button
                        type="button"
                        className={`k-btn ${peeking ? 'k-btn-on' : ''}`}
                        aria-pressed={peeking}
                        onClick={() => setPeekOn((p) => !p)}
                        title="校異欄が【續N頁】で続く行は、右の画像を続きの頁に切り替えて確かめます（もう一度押すと戻ります）"
                      >
                        {peeking ? `この頁（${canvas.label}）に戻る` : `続きの頁を見る（${contImage.label}）`}
                      </button>
                      <button
                        type="button"
                        className="k-btn"
                        onClick={() => setContDraft({ rowId: current.id, text: String(contImage.page) })}
                        title="校異欄の【續N頁】と番号が違うときに直します"
                      >
                        番号を直す
                      </button>
                    </>
                  )
                )}
                {contError?.rowId === current.id && (
                  <span className="k-peek-label" role="alert">
                    {contError.message}
                  </span>
                )}
              </div>
            )}
            {current && current.hasBox && !peeking && !locked && (
              <div className="k-boxoff">
                <button
                  type="button"
                  className={`k-btn ${current.boxOff ? 'k-btn-on' : ''}`}
                  aria-pressed={current.boxOff}
                  onClick={() => toggleBoxOff(current)}
                  title="赤い枠が別の場所を指しているときに押します。もう一度押すと取り消します。読みが合っていれば、✓ も押してください"
                >
                  枠がずれている
                </button>
              </div>
            )}
            {current && !current.hasBox && !peeking && (
              <p className="k-nobox-note">
                この行は、紙面のどこにあるか分かっていません。
                {contImage
                  ? '「続きの頁を見る」で【續…頁】の頁を開けます。'
                  : '校異欄が【續…頁】で終わる行は、右上に頁の番号を入れると続きの頁を開けます。'}
                近くの行から探してください。
              </p>
            )}
          </div>
          <div className="k-zoom">
            <button
              type="button"
              className="k-btn k-wide-only"
              onClick={() => viewerApi.current?.zoomBy(1 / 1.4)}
              aria-label="縮小"
            >
              −
            </button>
            <button
              type="button"
              className="k-btn k-wide-only"
              onClick={() => viewerApi.current?.home()}
              title="幅に合わせる（0）"
            >
              幅に合わせる
            </button>
            <button
              type="button"
              className="k-btn k-wide-only"
              onClick={() => viewerApi.current?.zoomBy(1.4)}
              aria-label="拡大"
            >
              ＋
            </button>
            <button
              type="button"
              className={`k-btn ${hideBoxes ? 'k-btn-on' : ''}`}
              aria-pressed={hideBoxes}
              onClick={() => setHideBoxes((h) => !h)}
              title="紙面の字が枠に隠れて読みにくいときに（H）"
            >
              {hideBoxes ? '枠を出す' : '枠を隠す'}
            </button>
            <span className="k-zoom-hint">ホイールやつまむ操作でも拡大・縮小、ドラッグで移動できます</span>
          </div>
        </section>
      </div>

      <footer className="k-keys">
        <span>
          <kbd>Space</kbd> 合っている
        </span>
        <span>
          <kbd>E</kbd> 直す・消す
        </span>
        <span>
          <kbd>U</kbd> 戻す
        </span>
        <span>
          <kbd>{tate ? '← →' : '↑ ↓'}</kbd> 行を移る
        </span>
        <span>
          <kbd>N</kbd> 次の未確認
        </span>
        <span>
          <kbd>＋ −</kbd> 拡大
        </span>
        <span>
          <kbd>H</kbd> 枠を隠す
        </span>
      </footer>

      {editRow && (
        <div
          ref={drawerRef}
          className={`k-drawer k-tab-${drawerTab}${drawerInCol ? ' k-drawer-col' : ''}`}
          data-at={isPhone ? 'top' : 'bottom'}
          data-kb="0"
          role="dialog"
          aria-label="行を直す"
        >
          <div className="k-drawer-in">
            {/* スマホ専用の上端固定バー: タブ切り替えと保存・閉じるをスクロールせず押せる位置に置く */}
            <div className="k-drawer-bar">
              <div className="k-drawer-tabs" role="tablist" aria-label="直す・保留の切り替え">
                <button
                  type="button"
                  role="tab"
                  aria-selected={drawerTab === 'edit'}
                  className={drawerTab === 'edit' ? 'k-tab-on' : ''}
                  onClick={() => {
                    setDrawerTab('edit');
                    setConfirmDelete(false);
                  }}
                >
                  <span className="k-tab-ln">{editRow.mark}</span> 直す
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={drawerTab === 'hold'}
                  className={drawerTab === 'hold' ? 'k-tab-on' : ''}
                  onClick={() => setDrawerTab('hold')}
                >
                  保留・その他
                  {(holdsOf.get(editRow.id)?.length ?? 0) > 0 && (
                    <span className="k-tab-dot" aria-label="保留あり" />
                  )}
                </button>
              </div>
              <div className="k-drawer-bar-acts">
                {drawerTab === 'edit' && (
                  <button type="button" className="k-save k-save-sm" onClick={() => saveFix(editIndex, draft)}>
                    直しに入れる
                  </button>
                )}
                <button
                  type="button"
                  className="k-btn k-close-sm"
                  aria-label="やめる"
                  onClick={() => setEditing(null)}
                >
                  ✕
                </button>
              </div>
            </div>
            <div className="k-drawer-head">
              <span className="k-ln">{editRow.mark}</span>
              <span>{editRow.group} の行を直す・保留にする</span>
              <span className="k-drawer-was">
                もとの書き写し: <Reading text={editRow.autoText} />
              </span>
            </div>
            {/* スマホでは「紙面の見え方」「もとの文を見る」を出さない。入力欄のすぐ下に記号のボタンが来るように (2026-11-30) */}
            {!isPhone && wasOpen && (
              <div className="k-drawer-was-m">
                <span>もとの書き写し:</span> <Reading text={editRow.autoText} />
              </div>
            )}
            <textarea
              ref={inputRef}
              className="k-draft-input"
              rows={isPhone ? 3 : 1}
              value={draft}
              onChange={(e) => setDraft(e.target.value.replace(/\r?\n/g, ''))}
              onSelect={syncCaret}
              onKeyUp={syncCaret}
              onClick={syncCaret}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  saveFix(editIndex, draft);
                } else if (e.key === 'Escape') {
                  setEditing(null);
                }
              }}
              aria-label="直した後の読み"
            />
            {!isPhone && (
              <>
                <div className="k-preview-bar">
                  <button
                    type="button"
                    className="k-preview-toggle"
                    aria-expanded={previewOpen}
                    onClick={() => setPreviewChoice(!previewOpen)}
                  >
                    {previewOpen ? '▾' : '▸'} 紙面の見え方（縦書き確認）
                    {draftWarnings.length > 0 && <span className="k-preview-warn">警告 {draftWarnings.length}</span>}
                  </button>
                  <button
                    type="button"
                    className="k-was-toggle"
                    aria-expanded={wasOpen}
                    onClick={() => setWasOpen((v) => !v)}
                  >
                    {wasOpen ? 'もとの文を隠す' : 'もとの文を見る'}
                  </button>
                </div>
                <div
                  className={`k-preview ${previewOpen ? 'k-preview-open' : ''}`}
                  aria-label="紙面での見え方"
                >
                  <Reading text={draft} />
                </div>
              </>
            )}
            {!isPhone && draftWarnings.length > 0 && (
              <ul className={`k-warn ${previewOpen ? '' : 'k-warn-closed'}`} role="status">
                {draftWarnings.map((w) => (
                  <li key={w}>{MARK_WARNING_TEXT[w]}</li>
                ))}
              </ul>
            )}
            <div className="k-pal" role="group" aria-label="打ちにくい字">
              <div className="k-pal-move">
                <button
                  type="button"
                  className="k-pal-nav"
                  aria-label="カーソルを 1 字左へ"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => moveCaret(-1)}
                >
                  ◀
                </button>
                <button
                  type="button"
                  className="k-pal-nav"
                  aria-label="カーソルを 1 字右へ"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => moveCaret(1)}
                >
                  ▶
                </button>
              </div>
              {(isPhone ? PHONE_PALETTE : PALETTE).map(([ch, label]) => (
                <button
                  key={ch}
                  type="button"
                  title={
                    ch === '○' || ch === '｜' || ch === '●'
                      ? 'カーソルの後の字の前に入ります（字を選んでいれば、選んだ字ごとに）'
                      : ch === '朱'
                        ? '記号の直後に入ります'
                        : undefined
                  }
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => insert(ch)}
                >
                  {ch}
                  {label && <small>{label}</small>}
                </button>
              ))}
            </div>
            {/* スマホは警告を記号のボタンの下に、常に出す (見え方の欄が無いので) */}
            {isPhone && draftWarnings.length > 0 && (
              <ul className="k-warn" role="status">
                {draftWarnings.map((w) => (
                  <li key={w}>{MARK_WARNING_TEXT[w]}</li>
                ))}
              </ul>
            )}
            <div className="k-holdbox">
              {resolvedHoldsOf.get(editRow.id)?.map((h) => (
                <div key={h.id} className="k-hold k-hold-done">
                  <b>解決済み</b> {h.body}
                  <small>
                    （{h.userName || '名前なし'} さん・{ago(h.createdAt)}）
                  </small>
                  {h.resolution && <div className="k-hold-resolution">決め方: {h.resolution}</div>}
                  {h.replies.map((rp) => (
                    <p key={rp.id} className="k-reply">
                      {rp.body}
                      <small>
                        （{rp.userName || '名前なし'} さん・{ago(rp.createdAt)}）
                      </small>
                    </p>
                  ))}
                </div>
              ))}
              {holdsOf.get(editRow.id)?.map((h) => (
                <div key={h.id} className="k-hold-thread">
                  <p className="k-hold">
                    <b>保留</b> {h.body}
                    <small>
                      （{h.userName || '名前なし'} さん・{ago(h.createdAt)}）
                    </small>
                    {releasing !== h.id && (
                      <button
                        type="button"
                        className="k-btn"
                        onClick={() => {
                          setReleasing(h.id);
                          setResolutionDraft('');
                        }}
                      >
                        保留を解く
                      </button>
                    )}
                  </p>
                  {h.replies.map((rp) => (
                    <p key={rp.id} className="k-reply">
                      {rp.body}
                      <small>
                        （{rp.userName || '名前なし'} さん・{ago(rp.createdAt)}）
                      </small>
                    </p>
                  ))}
                  {!readOnly && (
                    <div className="k-reply-form">
                      <textarea
                        value={replyDrafts[h.id] ?? ''}
                        onChange={(e) => setReplyDrafts((d) => ({ ...d, [h.id]: e.target.value }))}
                        rows={2}
                        placeholder="この保留に返信する"
                        aria-label="返信"
                      />
                      <button
                        type="button"
                        className="k-btn"
                        disabled={!(replyDrafts[h.id] ?? '').trim()}
                        onClick={() => void addReply(h)}
                      >
                        返信する
                      </button>
                    </div>
                  )}
                  {releasing === h.id && (
                    <div className="k-reply-form">
                      <input
                        type="text"
                        value={resolutionDraft}
                        onChange={(e) => setResolutionDraft(e.target.value)}
                        maxLength={500}
                        placeholder="どう決めたか（任意）"
                        aria-label="どう決めたか"
                      />
                      <button type="button" className="k-btn" onClick={() => void releaseHold(h, resolutionDraft)}>
                        保留を解く
                      </button>
                      <button type="button" className="k-btn" onClick={() => setReleasing(null)}>
                        やめる
                      </button>
                    </div>
                  )}
                </div>
              ))}
              <textarea
                value={holdDraft}
                onChange={(e) => setHoldDraft(e.target.value)}
                rows={2}
                placeholder="迷ったら、理由を書いて保留にできます（例: ○ の位置が紙面と違うかもしれない）"
                aria-label="保留の理由"
              />
              <div className="k-holdbox-acts">
                <button
                  type="button"
                  className="k-btn"
                  disabled={!holdDraft.trim()}
                  onClick={() => void addHold(editRow, holdDraft)}
                >
                  保留にする
                </button>
                <button type="button" className="k-btn" onClick={() => void copyLink(editRow)}>
                  {copied === editRow.id ? 'コピーしました ✓' : 'この行へのリンクをコピー'}
                </button>
              </div>
              {/* スマホ専用: 戻す・消すは「直す」から離し、消すには確認を 1 段挟む */}
              <div className="k-drawer-danger">
                {statusOf(editRow) !== 'todo' && (
                  <button
                    type="button"
                    className="k-undo"
                    onClick={() => {
                      setEditing(null);
                      undo(editIndex);
                    }}
                  >
                    確かめる前に戻す
                  </button>
                )}
                {confirmDelete ? (
                  <div className="k-del-confirm">
                    <span>この行を消しますか？</span>
                    <button type="button" className="k-del k-del-yes" onClick={() => saveFix(editIndex, '')}>
                      消す
                    </button>
                    <button type="button" className="k-btn" onClick={() => setConfirmDelete(false)}>
                      やめる
                    </button>
                  </div>
                ) : (
                  <button type="button" className="k-del" onClick={() => setConfirmDelete(true)}>
                    この行を消す…
                  </button>
                )}
              </div>
            </div>
            <div className="k-drawer-acts">
              <button type="button" className="k-save" onClick={() => saveFix(editIndex, draft)}>
                直しに入れる
              </button>
              <button type="button" className="k-del" onClick={() => saveFix(editIndex, '')}>
                この行を消す
              </button>
              {statusOf(editRow) !== 'todo' && (
                <button
                  type="button"
                  className="k-undo"
                  title="確かめる前に戻す（U）"
                  onClick={() => {
                    setEditing(null);
                    undo(editIndex);
                  }}
                >
                  確かめる前に戻す
                </button>
              )}
              <button type="button" className="k-btn" onClick={() => setEditing(null)}>
                やめる
              </button>
            </div>
          </div>
        </div>
      )}

      {celebrate && (
        <div className="k-celebrate" role="dialog" aria-label="この頁を確かめ終えました">
          <Confetti />
          <div className="k-card">
            <div className="k-bigstamp">済</div>
            <h2>{canvas.label} を確かめ終えました</h2>
            <p>
              合っている {counts.ok} 行・直した {counts.fixed} 行・消した {counts.deleted} 行
            </p>
            <div className="k-card-acts">
              {nextPeek?.canvasId && (
                <>
                  {nextPeek.skipped && (
                    <p className="k-card-note">
                      次の頁（{nextPeek.skipped.label}）は
                      {nextPeek.skipped.reason === 'done'
                        ? '確かめ済みなので、その次の空いている頁へ'
                        : `${nextPeek.skipped.holderName ? `${nextPeek.skipped.holderName} さんが` : '他の人が'}作業中なので、その次の空いている頁へ`}
                    </p>
                  )}
                  <button type="button" className="k-save" disabled={going} onClick={() => void goNextInVolume()}>
                    次の頁（{nextPeek.label}）へ →
                  </button>
                </>
              )}
              <button
                type="button"
                className={nextPeek?.canvasId ? 'k-btn' : 'k-save'}
                disabled={going}
                onClick={() => void goNextFree()}
              >
                ほかの帖も含めて空いている頁へ →
              </button>
              <button type="button" className="k-btn" onClick={() => setCelebrate(false)}>
                この頁に残る
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
