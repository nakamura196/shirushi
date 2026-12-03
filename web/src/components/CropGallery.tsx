'use client';

/**
 * 切り出した文字・花押を並べて見せる (docs/TODO.md I)。
 *
 * 目的が 2 つある。**どちらも同じ画面で足りる**ので分けていない。
 *
 *   1. 見せる … 「この史料からこれだけの字形が採れた」を関係者に渡す。
 *      公開プロジェクトなら未ログインでも開けるので、URL を渡すだけで済む。
 *   2. 校正する … エディタで 1 件ずつ選んで確かめるより、並べた方が
 *      **矩形のずれと読みの誤りが速く見つかる**。出所で枠の色を変え、
 *      未読 (読みが空) だけに絞れるようにしてあるのはそのため。
 *
 * 切り出しは `ShapeCrop` に任せる。IIIF Image API の領域指定が使えれば配信側に
 * 切ってもらい、**使えなければ原寸を読んで CSS でずらす**。IIIF に対応していない
 * 配信元でも同じように並ぶ。
 *
 * 原寸に落ちた場合、**画像 1 枚のダウンロードは 1 回きり**で、そこから何百件
 * 切り出しても転送量は増えない。1 コマ単位に閉じているのはこの前提を守るため
 * (史料単位に広げると、コマの数だけ原寸画像を読むことになる)。
 */

import { useCallback, useEffect, useMemo, useState } from 'react';

import { PROV_BORDER } from '@/components/provenanceStyle';
import { ShapeCard } from '@/components/ShapeCard';
import { api } from '@/lib/client';
import type { CharAnnotation, KaoAnnotation, MarkCount, Provenance } from '@/storage/types';

export interface GalleryLabels {
  chars: string;
  kaos: string;
  all: string;
  unreadOnly: string;
  verifiedOnly: string;
  empty: string;
  emptyKaos: string;
  exemplarOnly: string;
  markNote: string;
  size: string;
  showLabels: string;
  openInEditor: string;
  countChars: string;
  countKaos: string;
  provenance: Record<Provenance, string>;
  legend: string;
  unnamed: string;
}

type Filter = 'all' | 'unread' | 'verified' | 'exemplar';

const SIZES = [64, 96, 144] as const;

export function CropGallery({
  canvasId,
  imageUrl,
  imageWidth,
  imageHeight,
  chars,
  kaos,
  layers,
  classNames,
  labels,
}: {
  canvasId: string;
  imageUrl: string;
  imageWidth: number;
  imageHeight: number;
  chars: CharAnnotation[];
  kaos: KaoAnnotation[];
  /**
   * 並べる層 (migrations/0016)。**使わない層の見出しと空欄は出さない。**
   * 顔プロジェクトで「文字 0 字 / 表示する文字がありません」が常に出ていると、
   * 「本当は文字もあるのに出ていないのでは」と読めてしまう。
   */
  layers?: { chars: boolean; regions: boolean };
  /**
   * 領域のラベル欄の値 → 画面に出す名前 (migrations/0016 のクラス名)。
   * 生値 (`face`) ではなく設定した名前 (「顔」) をカードに出すために使う。
   */
  classNames?: Readonly<Record<string, string>>;
  labels: GalleryLabels;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const [size, setSize] = useState<number>(96);
  const [withLabels, setWithLabels] = useState(true);

  /**
   * あっぱれの数 (docs/COLLABORATION.md §3.3)。
   *
   * これまで**選択中の注記にしか見えなかった**ので、誰かが良いと言った字形が
   * あることに気づく手段が無かった。並べる画面で数を出せば、「よく褒められた字形」を
   * そのまま見比べられる。
   *
   * **点にはならない。** 貢献の集計はこの数を一切見ない (点にすると相互に押し合う
   * 談合が起きてランキングが機能しなくなる)。ここでも順位付けではなく手掛かりとして出す。
   *
   * 未ログインで公開プロジェクトを見ている場合、この API は 401 を返す。
   * **黙って空にする** — あっぱれが見えなくても字形を見る用途は成立する。
   */
  const [marks, setMarks] = useState<Map<string, number>>(new Map());

  useEffect(() => {
    let alive = true;
    api
      .get<{ marks: MarkCount[] }>(`/canvases/${canvasId}/marks`)
      .then((r) => {
        // 並べる画面で効くのは**手本**。追認は判断への同意なので、ここでは数えない。
        if (alive)
          setMarks(
            new Map(
              r.marks
                .filter((m) => m.kind === 'exemplar')
                .map((m) => [`${m.targetKind}:${m.targetId}`, m.count]),
            ),
          );
      })
      .catch(() => {
        /* 未ログイン・権限なし。あっぱれ無しで表示する */
      });
    return () => {
      alive = false;
    };
  }, [canvasId]);

  // 並べ替えの useMemo から参照するので、praises が変わった時だけ作り直す。
  const exemplarOf = useCallback(
    (kind: 'char' | 'kao', id: string): number => marks.get(`${kind}:${id}`) ?? 0,
    [marks],
  );

  // 読み順に並べる。並べ替えないと「見せる」用途で意味の無い順序になる。
  const orderedChars = useMemo(
    () => [...chars].sort((a, b) => a.readingOrder - b.readingOrder),
    [chars],
  );

  const shownChars = useMemo(() => {
    if (filter === 'unread') return orderedChars.filter((c) => !c.text);
    if (filter === 'verified') return orderedChars.filter((c) => c.provenance === 'fixed');
    // 「よく褒められた字形」を見比べる用途なので、ここだけ読み順ではなく多い順に並べる。
    if (filter === 'exemplar') {
      return orderedChars
        .filter((c) => exemplarOf('char', c.id) > 0)
        .sort((a, b) => exemplarOf('char', b.id) - exemplarOf('char', a.id));
    }
    return orderedChars;
  }, [orderedChars, filter, exemplarOf]);

  // 却下された花押は既定では出さない。誤検出なので「採れた字形」として見せると誤解を招く。
  // 一方で校正では見たいので、絞り込みが all の時だけ混ぜて枠を赤にする。
  const shownKaos = useMemo(() => {
    if (filter === 'verified') return kaos.filter((k) => k.provenance === 'fixed');
    if (filter === 'unread') return kaos.filter((k) => !k.person);
    if (filter === 'exemplar') {
      return kaos
        .filter((k) => exemplarOf('kao', k.id) > 0)
        .sort((a, b) => exemplarOf('kao', b.id) - exemplarOf('kao', a.id));
    }
    return kaos;
  }, [kaos, filter, exemplarOf]);

  const showChars = layers?.chars !== false;
  const showRegions = layers?.regions !== false;

  const btn =
    'rounded-md border border-neutral-300 px-2.5 py-1 text-sm hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800';
  const btnOn = 'bg-brand-700 text-white border-brand-700 hover:bg-brand-600 dark:hover:bg-brand-600';

  return (
    <div>
      {/* 印刷では操作を消す。渡す相手が紙で見ることがある。 */}
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <div className="flex overflow-hidden rounded-md border border-neutral-300 dark:border-neutral-700">
          {(
            [
              ['all', labels.all],
              ['unread', labels.unreadOnly],
              ['verified', labels.verifiedOnly],
              ['exemplar', labels.exemplarOnly],
            ] as [Filter, string][]
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setFilter(k)}
              className={`border-0 px-2.5 py-1 text-sm ${
                filter === k ? btnOn : 'hover:bg-neutral-50 dark:hover:bg-neutral-800'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex overflow-hidden rounded-md border border-neutral-300 dark:border-neutral-700">
          {SIZES.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSize(s)}
              className={`border-0 px-2.5 py-1 text-sm ${
                size === s ? btnOn : 'hover:bg-neutral-50 dark:hover:bg-neutral-800'
              }`}
            >
              {s}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setWithLabels(!withLabels)}
          className={withLabels ? `${btn} ${btnOn}` : btn}
        >
          {labels.showLabels}
        </button>

        <span className="flex-1" />

        {/* 出所の凡例。色だけだと何色が何か分からない。 */}
        <span className="flex flex-wrap items-center gap-3 text-xs text-neutral-500">
          {labels.legend}:
          {(['fixed', 'auto', 'imported', 'rejected'] as Provenance[]).map((p) => (
            <span key={p} className="flex items-center gap-1">
              <span className={`inline-block h-3 w-3 rounded-sm border-2 ${PROV_BORDER[p]}`} />
              {labels.provenance[p]}
            </span>
          ))}
        </span>
      </div>

      {showChars && (
      <h2 className="mt-8 text-lg font-semibold text-neutral-900 dark:text-neutral-100">
        {labels.chars}
        <span className="ml-2 text-sm font-normal text-neutral-500">
          {shownChars.length} {labels.countChars}
        </span>
      </h2>
      )}

      {!showChars ? null : shownChars.length === 0 ? (
        <p className="mt-3 text-neutral-500 dark:text-neutral-400">{labels.empty}</p>
      ) : (
        <ul className="mt-4 flex flex-wrap gap-3">
          {shownChars.map((c) => (
            <li key={c.id}>
              <ShapeCard
                href={`/canvases/${canvasId}?char=${c.id}`}
                title={labels.openInEditor}
                imageUrl={imageUrl}
                imageWidth={imageWidth}
                imageHeight={imageHeight}
                b={c.b}
                size={size}
                alt={c.text}
                borderClass={`border-2 ${PROV_BORDER[c.provenance]}`}
              >
                {withLabels && (
                  <div
                    className="text-center text-neutral-900 dark:text-neutral-100"
                    style={{ fontSize: Math.max(14, size / 5) }}
                  >
                    {c.text || <span className="text-neutral-400">□</span>}
                  </div>
                )}
                <ExemplarBadge n={exemplarOf('char', c.id)} title={labels.markNote} />
              </ShapeCard>
            </li>
          ))}
        </ul>
      )}

      {showRegions && (
      <h2 className="mt-10 text-lg font-semibold text-neutral-900 dark:text-neutral-100">
        {labels.kaos}
        <span className="ml-2 text-sm font-normal text-neutral-500">
          {shownKaos.length} {labels.countKaos}
        </span>
      </h2>
      )}

      {!showRegions ? null : shownKaos.length === 0 ? (
        <p className="mt-3 text-neutral-500 dark:text-neutral-400">{labels.emptyKaos}</p>
      ) : (
        <ul className="mt-4 flex flex-wrap gap-4">
          {shownKaos.map((k) => (
            <li key={k.id}>
              {/* 花押は縦長なので文字より大きく取る */}
              <ShapeCard
                href={`/canvases/${canvasId}?kao=${k.id}`}
                title={labels.openInEditor}
                imageUrl={imageUrl}
                imageWidth={imageWidth}
                imageHeight={imageHeight}
                b={k.b}
                size={size * 1.6}
                alt={k.person}
                borderClass={`border-2 ${PROV_BORDER[k.provenance]}`}
              >
                {withLabels && (
                  <div className="text-center text-sm text-neutral-900 dark:text-neutral-100">
                    {(classNames?.[k.person] ?? k.person) || (
                      <span className="text-neutral-400">{labels.unnamed}</span>
                    )}
                    {/* 却下は理由まで出す。「なぜ違うのか」がこの環境の資産なので隠さない。 */}
                    {k.provenance === 'rejected' && k.note && (
                      <div className="text-xs text-ng">{k.note}</div>
                    )}
                  </div>
                )}
                <ExemplarBadge n={exemplarOf('kao', k.id)} title={labels.markNote} />
              </ShapeCard>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * あっぱれの数。0 なら何も出さない — 「まだ誰も押していない」を明示すると、
 * 数を競わせる方向に効いてしまう (§3.3 で点にしないと決めたのと同じ理由)。
 */
function ExemplarBadge({ n, title }: { n: number; title: string }) {
  if (n <= 0) return null;
  return (
    <div className="text-center text-xs text-rose-600 dark:text-rose-400" title={title}>
      ❤ {n}
    </div>
  );
}
