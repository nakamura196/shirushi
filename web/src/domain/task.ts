/**
 * プロジェクトのタスク定義を画面向けに解決する (migrations/0016)。
 *
 * ## 何を決めるか
 *
 * 0015 の `vocabulary.ts` は「花押という **1 つの対象**の呼び名を差し替える」ところまでを
 * 担った。この層はその上で、**プロジェクトが自分のタスクそのものを決められるように**する:
 *
 *   1. どの層を使うか  … 文字の層（矩形 + 読み + 読み順）／領域の層（矩形 + クラス）
 *   2. 領域の層のクラス … 名前（日英）・色・1 文字ショートカット・却下理由
 *   3. どの検出器を使うか … `inference/config.ts` の `MODEL_REGISTRY` の id
 *
 * ## 既存データが変わらないための仕掛け
 *
 * **3 つとも `null` 既定。** `null` の間は
 *
 *   - 層は両方 ON（今日までと同じ）
 *   - クラスは 1 件だけの「合成クラス」— 名前は 0015 の `objectLabel`（既定「花押」）、
 *     色は指定なし（CanvasStage の従来の CSS 変数がそのまま使われる）、
 *     ショートカットなし、却下理由は 0015 の `rejectReasons`（既定「草名・影字・その他」）
 *   - 検出器はブラウザの `localStorage` の選択に任せる
 *
 * という、**本番の花押プロジェクト（123 史料 / 393 コマ / 花押 419 件）の見た目・操作・
 * 書き出しが 1 バイトも変わらない**経路を通る。`resolveVocabulary().customized` が
 * false かどうかで文言の経路を分ける 0015 の作法もそのまま引き継いでいる。
 *
 * ## クラスをどこに持つか（`kaos.person` を使う理由）
 *
 * クラス表を別テーブルにも結合テーブルにもしない。領域の行は既に
 * **自由文字列のラベル欄 `kaos.person`** を持っていて、顔検出の実データは
 * すでにそこへ `"face"` が入った状態で投入されている
 * (docs/usability/2026-09-face-dataset.md §1)。`RegionClass.id` がその値と 1 対 1 で
 * 対応する、というだけの約束にすれば、**データ移行なしで既存行がクラス付きになる**。
 * 代償は「複数クラスのプロジェクトでは `person` を個体識別に使えない」こと。
 * 花押のように 1 クラス + 個体名が要るタスクはクラスを定義しない（= 今日までの形）。
 * 両方が要るタスクが出てきたら `kaos.klass` 列を足す — docs/TODO.md に手順を残した。
 */
import {
  DEFAULT_LAYERS,
  DEFAULT_REJECT_REASONS,
  REGION_CLASS_COLORS,
  type Project,
  type RegionClass,
  type TaskLayers,
} from '@/storage/types';

import { localize, resolveVocabulary, type Lang, type ResolvedVocabulary } from './vocabulary';

/** 画面の言語で解決済みのクラス 1 件。 */
export interface ResolvedRegionClass {
  /** `kaos.person` に入る値。 */
  id: string;
  /** 表示名。 */
  name: string;
  /** 矩形の色。`null` なら従来の CSS 変数の色をそのまま使う。 */
  color: string | null;
  /** 1 文字のショートカット。`null` なら割り当てなし。 */
  key: string | null;
  /** このクラスの却下理由。 */
  reasons: string[];
}

export interface ResolvedTask {
  /** 使う層。未設定なら両方 true。 */
  layers: TaskLayers;
  /**
   * 領域の層のクラス。**必ず 1 件以上ある。** 未設定なら 0015 の語彙から作った
   * 合成クラス 1 件。`multiClass` が false ならこの 1 件だけで、画面はクラス選択を出さない。
   */
  classes: ResolvedRegionClass[];
  /**
   * プロジェクトがクラス一覧を明示したか。**true の時だけ** `kaos.person` が
   * クラス欄になり、画面はクラス選択ボタンを出して属性欄の自由入力を引っ込める。
   */
  multiClass: boolean;
  /** 使う検出モデルの id。`null` はブラウザの選択に任せる。 */
  detectors: { char: string | null; region: string | null; note: string | null };
  /** 0015 の語彙（呼び名・属性欄・却下理由）。 */
  vocab: ResolvedVocabulary;
}

/**
 * 却下理由が 1 件も解決できなかった時の最後の砦（日本語の既定）。
 *
 * 未設定のプロジェクトの却下理由は `resolveVocabulary()` が返す `DEFAULT_REJECT_REASONS`
 * （対象ではない / not the object, その他 / other）をロケールに合わせて使う。
 * 0039 より前は花押の「草名・影字・その他」が既定で、ロケールを問わず日本語だった。
 * 既存の花押プロジェクトには 0039 が同じ 3 択を rejectReasons として書き込んである。
 */
export const LEGACY_REJECT_REASONS: readonly string[] = DEFAULT_REJECT_REASONS.map((r) => r.ja);

/**
 * エディタが既に使っている 1 文字キー。クラスのショートカットには使わせない
 * (`EditorClient.tsx` のキー操作: v 選択 / c 文字 / k 領域 / h 移動 / f 全体表示 /
 * , 前のコマ / . 次のコマ)。**受け口 (API) と設定画面の両方で弾く。**
 * ここを 1 か所にしておかないと、キーを足したときに片方だけ古くなる。
 */
export const RESERVED_SHORTCUT_KEYS: readonly string[] = ['v', 'c', 'k', 'h', 'f', ',', '.'];

/** クラスに色が無ければ並び順で既定の色を当てる。1 件目は従来の領域色に近い色。 */
export function classColor(cls: RegionClass, index: number): string | null {
  if (cls.color) return cls.color;
  // **1 クラスだけのプロジェクトには色を当てない。** 既存の CSS 変数
  // (--color-anno-kao / -fixed / rejected) の出し分けを壊さないため。
  return index === 0 ? null : REGION_CLASS_COLORS[index % REGION_CLASS_COLORS.length];
}

/** プロジェクトのタスク定義を、画面の言語で解決する。 */
export function resolveTask(project: Project, lang: Lang): ResolvedTask {
  const vocab = resolveVocabulary(project, lang);
  const fallbackReasons = vocab.reasons;

  const multiClass = project.regionClasses !== null && project.regionClasses.length > 0;
  const classes: ResolvedRegionClass[] = multiClass
    ? project.regionClasses!.map((c, i) => ({
        id: c.id,
        name: localize(c.name, lang),
        color: classColor(c, i),
        key: c.key,
        reasons: c.reasons ? c.reasons.map((r) => localize(r, lang)) : fallbackReasons,
      }))
    : [
        {
          // **id は空文字。** 未設定のプロジェクトの `kaos.person` は個体名（人物名）で、
          // クラスを表していない。空文字にしておけば「どの行もこのクラスに属する」と
          // 読めて、クラス絞り込みを出さない分岐 (multiClass === false) と噛み合う。
          id: '',
          name: vocab.obj,
          color: null,
          key: null,
          reasons: fallbackReasons,
        },
      ];

  return {
    layers: project.layers ?? DEFAULT_LAYERS,
    classes,
    multiClass,
    detectors: {
      char: project.detectors?.char ?? null,
      region: project.detectors?.region ?? null,
      note: project.detectors?.note ?? null,
    },
    vocab,
  };
}

/** `kaos.person` の値から、その行のクラスを引く。未知の値なら `undefined`。 */
export function classOf(task: ResolvedTask, person: string): ResolvedRegionClass | undefined {
  if (!task.multiClass) return task.classes[0];
  return task.classes.find((c) => c.id === person);
}

/**
 * 却下理由の選択肢。複数クラスならその行のクラスの理由、そうでなければプロジェクト共通。
 * **どの経路でも 1 件以上返す** — 0 件だと却下ボタンが 1 つも出ず、却下できなくなる。
 */
export function reasonsFor(task: ResolvedTask, person: string): string[] {
  const cls = classOf(task, person);
  const rs = cls?.reasons ?? task.classes[0].reasons;
  return rs.length ? rs : [...LEGACY_REJECT_REASONS];
}
