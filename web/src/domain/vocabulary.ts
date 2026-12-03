/**
 * kaos 層（花押）の語彙を画面に出す規則 (migrations/0015)。
 *
 * 2026-09 の使いやすさ評価 S-11 / docs/WHY_NOT_CVAT.md §3 C6。
 * 花押専用だった文言（ツール名・パネル見出し・却下理由など、画面全体で 28 箇所）を
 * プロジェクトごとに書き換えられるようにする。
 *
 * **`Project.objectLabel` 等が全部 `null`（未設定）の間は、このファイルの関数を使わず、
 * 呼び出し側がコード中の元のハードコード文言（messages/*.json）をそのまま出す。**
 * 1 つでも設定されていれば、この `genericLabels()` が汎用テンプレートで組み立てた文言に
 * 切り替わる。
 *
 * なぜ「既定値で埋めた 1 つの関数」にしないか: 英語は場所ごとに文法が違う
 * （"Draw kaō box" は無冠詞・小文字、"Kaō boxes" は文頭で大文字、
 * "This is not a kaō" は不定冠詞付き）。既定値をどこに当てても全箇所が
 * 元の文言とバイト単位で一致することは作れない。だから「未設定なら分岐して
 * 元の文言、設定されていれば全部このテンプレート」という二択にしてある。
 */
import {
  DEFAULT_OBJECT_LABEL,
  DEFAULT_PERSON_LABEL,
  DEFAULT_PERSON_PLACEHOLDER,
  DEFAULT_REJECT_REASONS,
  type LocalizedText,
  type Project,
} from '@/storage/types';

export type Lang = 'ja' | 'en';

/**
 * `LocalizedText` を画面の言語に解決する。**日本語は必須、英語は省略可**という仕様
 * (2026-09-17 の急ぎのデモ対応: 金沢文庫の会議で日本語だけ入力してもらう前提) のため、
 * 英語ロケールで `en` が空なら日本語にフォールバックする。
 */
export function localize(t: LocalizedText, lang: Lang): string {
  if (lang === 'en' && t.en.trim() !== '') return t.en;
  return t.ja;
}

export interface ResolvedVocabulary {
  /** true なら、objectLabel / personLabel / personPlaceholder / rejectReasons のどれかが設定済み。 */
  customized: boolean;
  /** 対象の呼び名（例: 花押、顔）。ロケール解決済み。 */
  obj: string;
  /** 属性欄の見出し（例: 人物（差出人）、検出対象）。 */
  attr: string;
  /** 属性欄のプレースホルダ。 */
  placeholder: string;
  /** 却下理由の選択肢。 */
  reasons: string[];
}

/** プロジェクトの語彙を、画面の言語で解決する。呼び出し側はまず `customized` で分岐すること。 */
export function resolveVocabulary(project: Project, lang: Lang): ResolvedVocabulary {
  return {
    customized:
      project.objectLabel !== null ||
      project.personLabel !== null ||
      project.personPlaceholder !== null ||
      project.rejectReasons !== null,
    obj: localize(project.objectLabel ?? DEFAULT_OBJECT_LABEL, lang),
    attr: localize(project.personLabel ?? DEFAULT_PERSON_LABEL, lang),
    placeholder: localize(project.personPlaceholder ?? DEFAULT_PERSON_PLACEHOLDER, lang),
    reasons: (project.rejectReasons ?? DEFAULT_REJECT_REASONS).map((r) => localize(r, lang)),
  };
}

/**
 * 汎用テンプレートで組み立てた文言。**`resolveVocabulary().customized` が true の時だけ使う。**
 * 英語は “” で対象の呼び名を囲む。冠詞・大文字小文字の揺れを気にせず、どんな語を入れても
 * 不自然にならないようにするため。日本語は囲まない（「花押の枠を描く」のように、そのまま読める。
 * 囲むと、呼び名が「花押」の時に「「花押」の枠」と鉤括弧が重なる）。
 */
export function genericLabels(v: ResolvedVocabulary, lang: Lang) {
  const { obj, attr } = v;
  const quoted = lang === 'ja' ? obj : `“${obj}”`;
  return lang === 'ja'
    ? {
        toolKao: `${quoted}の枠を描く`,
        layerKaos: `${quoted}の枠`,
        kaoPanel: `選んだ${quoted}`,
        notKao: `これは${quoted}ではない（理由を選ぶ）`,
        rejectNote: `「${obj}ではない」とした記録は消さずに残します。自動検出の誤りを減らすのに使います。`,
        detectKao: `${quoted}を自動で探す`,
        detectingKao: `${quoted}を探しています…`,
        kaoModelDownload: `${quoted}検出の準備`,
        kaoNote: `自動検出は、実際には${quoted}ではないものを拾うことがあります。誤りは下の理由から選んで却下してください。`,
        hintKao: `画像の上をドラッグして、${quoted}を囲む枠を描きます。描き終えたら右側で${attr}を入れてください。`,
        kindKao: obj,
        keyRowObj: `${obj}の枠`,
        countSummaryObj: obj,
        // 通知・活動履歴 (review.kind.kao.*)
        kindAdd: `${obj}を追加`,
        kindEdit: `${obj}を修正`,
        kindConfirm: `${obj}を確認`,
        kindReject: `${obj}を却下`,
        kindDelete: `${obj}を削除`,
        badgeKao100: `${obj} 100 件`,
        // 切り出し一覧 (gallery.*)
        galleryKaos: obj,
        galleryEmptyKaos: `表示する${quoted}がありません。`,
        // 検索画面
        searchTabKao: obj,
        searchPeopleEmpty: `${attr}の付いた${quoted}がまだありません。`,
        // 書き出し画面
        exportIntro: `このプロジェクトで直した文字・${obj}を、ファイルに保存します。機械学習の学習データや、他のデータベースへの取り込みに使えます。`,
        exportFormat: `1 行に 1 コマの JSON Lines（.jsonl）です。各行に画像の URL と大きさ、文字と${obj}の枠が入ります。「違う」と判定した${obj}も理由つきで入ります。自動検出の結果を人が直した場合は、直す前の値も並べて入ります。`,
        // 作業方針の入力例
        guidelinesPlaceholder: `例:\n## 却下の基準\n- ${obj}でないものは消さずに却下する\n- 理由は下の一覧から選ぶ\n\n## ${attr}\n- 分からない場合は**空のまま**にする`,
      }
    : {
        toolKao: `Draw a ${quoted} box`,
        layerKaos: `${quoted} boxes`,
        kaoPanel: `Selected ${quoted}`,
        notKao: `This is not ${quoted} (choose a reason)`,
        rejectNote: `A "not ${obj}" judgement is kept, not deleted. It helps reduce detection errors.`,
        detectKao: `Find ${quoted} automatically`,
        detectingKao: `Finding ${quoted}…`,
        kaoModelDownload: `Preparing ${quoted} detection`,
        kaoNote: `Automatic detection can pick up things that are not actually ${quoted}. Reject mistakes using the reasons below.`,
        hintKao: `Drag on the image to draw a box around ${quoted}, then enter the ${attr} on the right.`,
        kindKao: obj,
        keyRowObj: `${obj} box`,
        countSummaryObj: obj,
        kindAdd: `Add ${obj}`,
        kindEdit: `Edit ${obj}`,
        kindConfirm: `Confirm ${obj}`,
        kindReject: `Reject ${obj}`,
        kindDelete: `Delete ${obj}`,
        badgeKao100: `${obj} × 100`,
        galleryKaos: obj,
        galleryEmptyKaos: `No ${obj} to show.`,
        searchTabKao: obj,
        searchPeopleEmpty: `No ${quoted} has a ${attr} yet.`,
        exportIntro: `Saves the characters and ${obj} corrected in this project to a file. Use it as machine-learning training data, or to import into another database.`,
        exportFormat: `One JSON Lines (.jsonl) line per image. Each line has the image URL and size, and the character and ${obj} boxes. A ${obj} judged "not ${obj}" is included with its reason. When a person corrected an automatic result, the value before the correction is included alongside it.`,
        guidelinesPlaceholder: `e.g.:\n## Rejection criteria\n- Reject anything that is not ${obj}, instead of deleting it\n- Pick a reason from the list below\n\n## ${attr}\n- Leave it **empty** if unknown`,
      };
}
