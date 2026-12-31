/**
 * ストレージ層の契約。実装は D1 (src/storage/d1.ts)。
 *
 * yoyaku-board の Repository と同じ作法 (1 インターフェース + ドライバ) を踏襲している。
 * 別のバックエンドに移す時は、この契約を実装したクラスを足して factory で選ぶ。
 *
 * 座標は原寸ピクセルの整数。文字は 1 行 1 文字で持つ
 * (Firestore 版で強いられていた「マップに詰める」形はもう不要)。
 */

/**
 * 権限。順位は viewer < editor < reviewer < owner (RANK は auth/index.ts と lib/api.ts)。
 * reviewer は editor の権限をすべて含み、加えてコマの承認・差し戻しができる。
 */
import type { CharAttrs, CharAttrsPatch } from '@/domain/charAttrs';
import type { ExportProfile } from '@/domain/exportProfile';
import type { FieldDef, ProjectFields } from '@/domain/fields';
import type { NoteInput, NoteMetadataItem, NotePoint, NoteShape } from '@/domain/notes';

export type Role = 'owner' | 'reviewer' | 'editor' | 'viewer';
export type Visibility = 'private' | 'public';

/**
 * 日本語・英語の両方を持つ表示文字列。プロジェクトごとの語彙 (migrations/0015) で使う。
 * next-intl は画面の言語を ja/en しか持たないので、それに合わせて 2 言語だけ持たせる。
 */
export interface LocalizedText {
  ja: string;
  en: string;
}

/** 却下理由 1 件。日英の表示文字列だけを持つ (migrations/0015)。 */
export type RejectReason = LocalizedText;

/**
 * kaos 層の語彙の「参考値」。**設定されていない項目を汎用テンプレートで埋める時だけ**使う
 * (web/src/domain/vocabulary.ts)。**未設定の間の画面文言そのものはこれを経由しない** —
 * `Project.objectLabel` 等が全部 `null`（未設定）の間は、messages/*.json の中立な既定文言
 * （toolKao 等。0039 以降は中立な「対象 / object」。それ以前は「花押」だった）をそのまま出す。
 * 既存の花押プロジェクトは migrations/0039 で objectLabel・personLabel・rejectReasons などに
 * 花押の語が書き込まれ、これまでの語が続く。理由は英語の冠詞・
 * 大文字小文字が使う場所ごとに違い ("Draw kaō box" / "Kaō boxes" / "a kaō")、
 * 1 つの既定値をどの箇所に埋めても全部が元の文言とバイト単位で一致することは作れないため。
 */
export const DEFAULT_OBJECT_LABEL: LocalizedText = { ja: '対象', en: 'object' };
export const DEFAULT_PERSON_LABEL: LocalizedText = { ja: 'メモ', en: 'Memo' };
export const DEFAULT_PERSON_PLACEHOLDER: LocalizedText = { ja: '例: 自由に記入', en: 'e.g. free text' };
export const DEFAULT_REJECT_REASONS: RejectReason[] = [
  { ja: '対象ではない', en: 'not the object' },
  { ja: 'その他', en: 'other' },
];
/** 却下理由の上限。facets (MAX_FACETS) と同じ発想で、無制限にしない。 */
export const MAX_REJECT_REASONS = 10;

// --- プロジェクトのタスク定義 (migrations/0016) ------------------------------
//
// 「このプロジェクトは何をするところか」をプロジェクト自身に持たせる。
// 0015 までは「プロジェクト = 花押プロジェクト」が暗黙の前提で、
// 文字の層と領域の層は常に両方出て、領域の層は 1 クラスしか無かった。

/**
 * 使う層。**どちらも省略可でなく、両方 false は許さない**（注記の付けようがなくなる）。
 *
 *   chars   … 文字の層: 矩形 + 読み（自由文字列）+ 読み順
 *   regions … 領域の層: 矩形 + クラス + 却下理由（テーブル名は歴史的に `kaos`）
 *
 * `Project.layers` が `null`（未設定）なら両方 true = 今日までの挙動。
 */
export interface TaskLayers {
  chars: boolean;
  regions: boolean;
}

export const DEFAULT_LAYERS: TaskLayers = { chars: true, regions: true };

/**
 * 領域の層のクラス 1 件（CVAT の「ラベル定義」に相当）。
 *
 * **`id` が `kaos.person` に入る値そのもの。** クラス表を別テーブルにせず、
 * 領域の行が既に持っている自由文字列のラベル欄を使う
 * (docs/DATA_MODEL.md「領域のクラスをどこに持つか」)。顔検出の実データは
 * すでに `person = "face"` で投入済みなので、`id: 'face'` のクラスを定義すれば
 * 既存行がそのまま分類済みになる。
 *
 * **複数クラスを定義したプロジェクトでは、`person` は属性欄としては使えない**
 * （1 列をクラスと個体識別で共有できない）。花押のように「1 クラス + 個体名」が
 * 要るタスクは、クラスを定義せず 0015 の語彙だけを使う（= 今日までの形）。
 */
export interface RegionClass {
  /** `kaos.person` に入る値。プロジェクト内で一意。1〜64 文字。 */
  id: string;
  /** 画面に出す名前。**ja は必須、en は省略可**（空なら英語ロケールでも ja が出る）。 */
  name: LocalizedText;
  /** 矩形の色。`#rrggbb`。null なら既定の色（CSS 変数）を使う。 */
  color: string | null;
  /** 1 文字のショートカット。null なら割り当てなし。 */
  key: string | null;
  /** このクラス専用の却下理由。null ならプロジェクトの `rejectReasons` を使う。 */
  reasons: RejectReason[] | null;
}

/** クラス数の上限。CVAT のようにいくらでも増やせる作りにはしない（ツールバーに並ぶため）。 */
export const MAX_REGION_CLASSES = 20;

/**
 * クラスの色を指定しなかった時に順番で割り当てる既定の並び。
 * Tailwind の 600 番台から、彩度が高く紙の上で見分けやすいものを選んだ。
 */
export const REGION_CLASS_COLORS: readonly string[] = [
  '#b45309', // amber-700 … 既定の領域色に近い（1 クラスのときの見た目を変えない）
  '#1d4ed8', // blue-700
  '#15803d', // green-700
  '#7e22ce', // purple-700
  '#be123c', // rose-700
  '#0e7490', // cyan-700
  '#a16207', // yellow-700
  '#4338ca', // indigo-700
];

/**
 * このプロジェクトが使うブラウザ内検出モデル。値は
 * `web/src/inference/config.ts` の `MODEL_REGISTRY` の `id`（層ごとに `detectorsFor(layer)`）。
 *
 * **`null` = 未設定 = ブラウザの localStorage の選択に任せる**（今日までの挙動）。
 * 設定されていれば、エディタの「史料の種類」「探すもの」セレクトの初期値がそこから決まる
 * (docs/TODO.md F 節が「本来の置き場所」と書いていたもの)。
 */
export interface ProjectDetectors {
  char: string | null;
  region: string | null;
  /** 自由注記 (note) を自動で作るモデル (例: `koten-ocr`)。0034 より前の保存値には無い (= null)。 */
  note: string | null;
}

/**
 * コマの校訂段階 (docs/COLLABORATION.md §2)。
 *
 *   untouched    … 未着手
 *   in_progress  … 作業中
 *   needs_review … editor が「見てください」と **申告** した。まだ承認ではない
 *   approved     … reviewer / owner が **承認** した
 *
 * 申告と承認を分けているのは Scripto (Omeka S) と同じ理由。以前の `done` は
 * editor なら誰でも立てられる旗だったので、「自分で立てた旗」と「他人が確認した旗」が
 * 区別できず、**書き出しの選別基準に使えなかった**。承認の段があって初めて
 * export が「承認済みコマの fixed だけを正例にする」を書ける。
 */
export type CanvasStatus = 'untouched' | 'in_progress' | 'needs_review' | 'approved';

/** 注記を編集できるか (editor 以上)。 */
export const canEditRole = (r: Role | null): boolean =>
  r === 'owner' || r === 'reviewer' || r === 'editor';

/** 承認・差し戻しができるか (reviewer 以上)。 */
export const canReviewRole = (r: Role | null): boolean => r === 'owner' || r === 'reviewer';

/**
 * 注記の出所。再学習の教師データを選別するときの鍵。
 * fixed / rejected が「人手で検証済み」で、rejected は削除ではなく
 * 理由付きで残したハードネガティブ。
 */
export type Provenance = 'auto' | 'imported' | 'fixed' | 'rejected';

export const HUMAN_VERIFIED: readonly Provenance[] = ['fixed', 'rejected'];

/** 全種類。取り消し (C1) が復元する注記の provenance を検証するのに使う。 */
export const PROVENANCES: readonly Provenance[] = ['auto', 'imported', 'fixed', 'rejected'];

/**
 * メールのリンクだけで入った人の `googleSub` に付ける印。後ろに Firebase の uid が続く。
 * `users.google_sub` が NOT NULL なので、表を作り直さずに済むようこの形にした
 * (作り直すと、users を参照する表の ON DELETE CASCADE が働いて中身が消えうる)。
 * Google の sub は数字だけなので、この印と重なることはない。
 */
export const EMAIL_LINK_PREFIX = 'firebase:';

export interface User {
  id: string;
  /** Google の sub。メールのリンクだけで入った人は `firebase:<uid>` (EMAIL_LINK_PREFIX) */
  googleSub: string;
  email: string;
  name: string;
  picture: string | null;
  createdAt: string;
  lastSeenAt: string;
  /** サイト全体の管理者。全プロジェクトを閲覧できる (編集はできない)。migrations/0012 */
  isAdmin: boolean;
  /** Cookie の世代番号。ログアウトで進み、古い番号の Cookie は通らなくなる。migrations/0025 */
  sessionVersion: number;
}

export interface ApiKeyRow {
  id: string;
  userId: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
}

/** プロジェクトの連携用キー (migrations/0028)。平文は持たない。 */
export interface ProjectApiKeyRow {
  id: string;
  projectId: string;
  name: string;
  prefix: string;
  /** 発行した人の表示名。その人が消えていれば null。 */
  createdByName: string | null;
  createdAt: string;
  lastUsedAt: string | null;
}

export const PROJECT_WORKFLOWS = ['koui', 'geo'] as const;
export type ProjectWorkflow = (typeof PROJECT_WORKFLOWS)[number];

export interface Project {
  id: string;
  title: string;
  description: string;
  ownerId: string;
  visibility: Visibility;
  attribution: string;
  license: string;
  /** The user id when this is that user's personal project (migrations/0033). Null otherwise. */
  personalOf: string | null;
  /** The IIIF Collection URL this project was opened from (migrations/0033). Null otherwise. */
  collectionUrl: string | null;
  /**
   * そのプロジェクトの作業方針（Markdown）。Scripto の guidelines に相当。
   *
   * **規約が無いとデータが揺れる。** 却下理由の基準、人物名の書き方、どこまで直すか —
   * これらはプロジェクトごとに違う（文字の校訂と顔検出の検証では別物になる）。
   * リポジトリの docs に書いても参加者は作業中に見ないので、プロジェクトに持たせる。
   */
  guidelines: string;
  /**
   * 史料一覧の絞り込みに使う書誌メタデータの項目名（並び順どおりに出す）。
   * 項目は史料ごとに自由なので、どれで絞るかはプロジェクトが決める (migrations/0014)。
   */
  facets: string[];
  /**
   * kaos 層（花押）の呼び名・属性欄・却下理由。プロジェクトごとに変えられる (migrations/0015)。
   * **`null` = 未設定。** 未設定の間は、花押専用の従来文言を 1 バイトも変えずに表示する
   * (web/src/domain/vocabulary.ts の `resolveVocabulary`)。
   * 2026-09 の使いやすさ評価 S-11 / docs/WHY_NOT_CVAT.md §3 C6。
   */
  objectLabel: LocalizedText | null;
  /** kaos.person（属性欄）の見出し。花押なら「人物（差出人）」、顔検出なら「検出対象」等。`null` = 未設定。 */
  personLabel: LocalizedText | null;
  /** 属性欄のプレースホルダ（入力例）。`null` = 未設定。 */
  personPlaceholder: LocalizedText | null;
  /** 却下理由の選択肢。花押の既定は「草名・影字・その他」。`null` = 未設定。 */
  rejectReasons: RejectReason[] | null;
  /**
   * このプロジェクトが使う層 (migrations/0016)。`null` = 未設定 = 両方使う（今日までの挙動）。
   * 顔検出プロジェクトなら `{chars:false, regions:true}`、OCR だけなら `{chars:true, regions:false}`。
   */
  layers: TaskLayers | null;
  /**
   * 領域の層のクラス一覧 (migrations/0016)。`null` = 未設定 = `objectLabel` 1 個ぶんの単一クラス。
   * 設定すると `kaos.person` がクラス欄になり、属性欄としては使えなくなる（`RegionClass` 参照）。
   */
  regionClasses: RegionClass[] | null;
  /** 使う検出モデル (migrations/0016)。`null` = 未設定 = ブラウザの選択に任せる。 */
  detectors: ProjectDetectors | null;
  /**
   * 作業の型 (migrations/0022)。`null` = ふつうの編集画面。
   * `'koui'` = 校異欄の書き写しの確認。コマを開くと専用の確認画面になる。
   */
  workflow: ProjectWorkflow | null;
  /**
   * 史料ごと・画像ごと・1 字ごとの項目定義 (migrations/0018)。`null` = 未設定 = 今日までの画面。
   * 値は資料情報 (metadata) の同じ項目名に入る。docs/FIELD_DEFINITIONS.md。
   */
  fields: ProjectFields | null;
  /**
   * 書き出しの形式 (migrations/0026)。`null` = 形式なし = 書き出し画面は JSON Lines だけ。
   * 形は domain/exportProfile.ts。
   */
  exportProfiles: ExportProfile[] | null;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectSummary extends Project {
  role: Role;
  nCanvases: number;
  nChars: number;
  /** 承認済み (status = 'approved') のコマの数 */
  nApproved: number;
  /** 一覧の札に出す代表の画像 (先頭の史料の先頭のコマ)。コマが無ければ null */
  coverUrl: string | null;
  /** いちばん新しい人の作業。まだ無ければ null */
  lastActivity: ProjectLastActivity | null;
}

/**
 * プロジェクト一覧に添える「最新の作業」1 件。
 *
 * **人の作業だけを見る** (一括投入・控え・推論は除く。notifications.ts の HUMAN_KIND)。
 * 除かないと、一括投入の直後はどのプロジェクトも「canvas.import」が先頭に来て、
 * 誰が最後に手を動かしたのかが分からない。
 */
export interface ProjectLastActivity {
  id: number;
  at: string;
  kind: ActivityKind;
  userId: string;
  userName: string;
  canvasId: string | null;
  canvasLabel: string | null;
}

/** 管理者向けの全件一覧の 1 行。自分がメンバーでなければ role は null。 */
export interface AdminProjectSummary extends Project {
  role: Role | null;
  nCanvases: number;
  nChars: number;
  nApproved: number;
  coverUrl: string | null;
  lastActivity: ProjectLastActivity | null;
  ownerName: string;
  ownerEmail: string;
}

/** One project's raw counts for the site-admin overview (storage/d1/admin.ts). Sizes are computed by the view. */
export interface AdminProjectStats {
  id: string;
  title: string;
  visibility: Visibility;
  /** The user id when this is a personal project. */
  personalOf: string | null;
  ownerName: string;
  ownerEmail: string;
  canvasStatus: Record<CanvasStatus, number>;
  nChars: number;
  nKaos: number;
  nMarks: number;
  nNotes: number;
  /** Edit-history rows (activity), machine rows included: they take space too. */
  nActivity: number;
  nSnapshots: number;
  lastActivity: ProjectLastActivity | null;
}

/** One user's raw numbers for the site-admin overview. Personal projects are excluded from the counts. */
export interface AdminUserStats {
  id: string;
  name: string;
  email: string;
  nOwned: number;
  memberships: Partial<Record<Role, number>>;
  hasPersonalProject: boolean;
  lastSeenAt: string;
  lastActivityAt: string | null;
  /** Human activity rows since `since` (see AdminRepo.adminUserStats). */
  recentActivity: number;
}

/** Site-admin overview queries. The caller must check isAdmin. Implementation: d1/admin.ts */
export interface AdminRepo {
  adminProjectStats(): Promise<AdminProjectStats[]>;
  /** `since`: ISO time; recentActivity counts human activity at or after it. */
  adminUserStats(since: string): Promise<AdminUserStats[]>;
  /** page_count x page_size of the database, or null when the PRAGMAs are not available. */
  databaseBytes(): Promise<number | null>;
}

/** 公開プロジェクトの一覧の 1 行 (トップページで未ログインにも見せる)。 */
export interface PublicProjectSummary extends Project {
  nCanvases: number;
}

export interface Member {
  userId: string;
  role: Role;
  name: string;
  email: string;
  picture: string | null;
}

export interface Invite {
  email: string;
  role: Role;
  createdAt: string;
}

/**
 * 史料の段階（コマの段階から決まる）。互いに重ならないよう、強い方から順に判定する:
 * 全コマ承認済み → done / 確認待ちのコマが 1 枚でもある → needs_review /
 * 手の付いたコマがある → in_progress / それ以外 → untouched。
 */
export type SourceStage = 'untouched' | 'in_progress' | 'needs_review' | 'done';
export const SOURCE_STAGES: SourceStage[] = ['untouched', 'in_progress', 'needs_review', 'done'];
/** プロジェクトの絞り込み項目の上限。1 項目につき一覧の問い合わせが 1 本増える。 */
export const MAX_FACETS = 10;

export interface SourceListQuery {
  q?: string;
  stage?: SourceStage | null;
  /** 書誌メタデータの項目で絞る。同じ項目名を 2 つ渡すと、両方を満たす史料だけになる。 */
  filters?: { label: string; value: string }[];
  /** 値ごとの件数を数える項目名（プロジェクトの facets）。 */
  facets?: string[];
  offset: number;
  limit: number;
}

/** 枠の点検の件数。`total` は却下も含むすべての枠。 */
export interface CheckCounts {
  total: number;
  /** 人が確認済み (fixed) */
  fixed: number;
  /** 人が「違う」と判定 (rejected) */
  rejected: number;
}

export interface CheckCountsReport {
  bySource: Record<string, CheckCounts>;
  project: CheckCounts;
}

export interface SourceListPage {
  sources: Source[];
  total: number;
  /** 段階ごとの史料数。段階以外の絞り込みはすべて効かせる。 */
  counts: Record<SourceStage, number>;
  /**
   * 項目ごとの値と件数。**その項目自身の絞り込みだけは効かせない**
   * （「成立 = 鎌倉時代後期」で絞った後も、他の時代に切り替えられるように）。
   */
  facets: { label: string; values: { value: string; n: number }[] }[];
  /** 表示中の史料の、facets に挙がった項目の値（一覧の行に添える）。 */
  facetValues: Record<string, { label: string; value: string }[]>;
}

export interface Source {
  id: string;
  projectId: string;
  title: string;
  sourceUrl: string | null;
  sourceType: 'iiif' | 'urls' | 'import';
  attribution: string;
  importedFrom: string | null;
  sortOrder: number;
  /** 一覧表示のための集計値 (JOIN で算出) */
  nCanvases: number;
  /** 承認済み (status = 'approved') */
  nDone: number;
  /** 承認待ち (status = 'needs_review')。レビュー待ち行列の長さ */
  nReview: number;
}

/** 前後のコマ。校異の確認画面は、次の頁の紙面を出すのに画像の URL と大きさも使う。 */
export type NeighborCanvas = Pick<Canvas, 'id' | 'label' | 'imageUrl' | 'width' | 'height'>;

export interface Canvas {
  id: string;
  projectId: string;
  sourceId: string;
  label: string;
  sortOrder: number;
  imageUrl: string;
  thumbUrl: string | null;
  thumbData: string | null;
  iiifCanvasId: string | null;
  width: number;
  height: number;
  /**
   * IIIF 配信の原寸 (info.json の width / height)。枠の座標 (width × height の画素) を
   * IIIF の領域指定に使うときの倍率は iiifWidth / width。IIIF でない・取れなかったときは null。
   * **`full/full` でも原寸が返るとは限らない** (史料編纂所は 7360 → 5000)。
   */
  iiifWidth: number | null;
  iiifHeight: number | null;
  sha256: string | null;
  status: CanvasStatus;
  nChars: number;
  nKaos: number;
  detector: string | null;
  recognizer: string | null;
  inferMethod: string | null;
  inferredAt: string | null;
  /** 承認した人。status が approved から外れたら null に戻す */
  reviewedBy: string | null;
  reviewedAt: string | null;
  revision: number;
  updatedAt: string;
  updatedBy: string | null;
}

export type BBox = [number, number, number, number];

export interface CharAnnotation {
  id: string;
  canvasId: string;
  b: BBox;
  text: string;
  detScore: number;
  recScore: number | null;
  readingOrder: number;
  provenance: Provenance;
  /**
   * モデルが出した読み。**人が直しても書き換わらない** (migration 0006)。
   * `text` との対が再学習でいちばん効くので、text の上書きで失わないよう別に持つ。
   * `null` = 機械由来ではない (人が手で足した) か、履歴から復元できなかった行。
   * `''` は「検出はしたが読みを出さなかった」で、`null` とは意味が違う。
   */
  autoText: string | null;
  /**
   * 機械の処理が取り込みの後に `text` を書き換えた行で、確認する人に最初に見せていた読み (migration 0040)。
   * 「直した」の基準は `shownText ?? autoText ?? text`。`null` = 取り込み後に機械は text を変えていない。
   * `autoText` (取り込んだ読み) は研究用に残すので、ここに分けて持つ。
   */
  shownText: string | null;
  /**
   * 人が矩形を動かした場合の、動かす前 (= モデルが出した) 位置。
   * 動かしていなければ `null` — その時は `b` がそのまま機械の値。
   */
  autoB: BBox | null;
  /**
   * 1 字ごとの項目の値 (項目名 → 値。migration 0021, docs/FIELD_DEFINITIONS.md)。
   * `null` = 何も入っていない。既定値は入れない。
   */
  attrs: CharAttrs | null;
  updatedBy: string | null;
  updatedAt: string;
}

export interface KaoAnnotation {
  id: string;
  canvasId: string;
  b: BBox;
  person: string;
  personId: string | null;
  detScore: number;
  provenance: Provenance;
  /** 却下理由 ("草名" / "影字") */
  note: string | null;
  /**
   * モデル/インポート元が出した人物名。**人が直しても書き換わらない** (migration 0007)。
   * `person` との対が再学習で効くので、person の上書きで失わないよう別に持つ。
   * `null` = 機械由来ではない (人が手で足した) か、履歴から復元できなかった行。
   * `''` は「検出はしたが人物名を出さなかった」で、`null` とは意味が違う。
   */
  autoPerson: string | null;
  /**
   * 人が矩形を動かした場合の、動かす前 (= モデルが出した) 位置。
   * 動かしていなければ `null` — その時は `b` がそのまま機械の値。
   */
  autoB: BBox | null;
  /** 生成 AI が後から検証した結果 (migration 0009)。人の判断とは別の段 */
  machine: MachineReview | null;
  /**
   * 領域ごとの項目の値 (項目名 → 値。migration 0026)。字の `attrs` と同じ持ち方。
   * `null` = 何も入っていない。既定値は入れない。
   */
  attrs: CharAttrs | null;
  updatedBy: string | null;
  updatedAt: string;
}

/**
 * 「その矩形が対象クラスの実例か」を機械がもう一度見た結果 (docs/CONFIDENCE.md §4)。
 *
 * **判定ではなく材料。** これで `provenance` は動かさない (CONFIDENCE.md §1 の
 * 「自動承認・自動却下は入れない」と同じ理由)。人が見る順番と、見るべき所を示すために使う。
 *
 * 語彙をタスクに依存させないのが要点。花押なら「花押か否か」だが、この道具は
 * あらゆる物体検出の校正に使いたいので `accept` / `reject` / `uncertain` にしてある。
 */
export type MachineVerdict = 'accept' | 'reject' | 'uncertain';

export interface MachineReview {
  verdict: MachineVerdict;
  /** 0-1。検出器の `detScore` とは別物 (別のモデルが別の観点で出した値) */
  conf: number | null;
  /** なぜそう判断したか。人の確認を速くするのはこの文章 */
  reason: string | null;
  /** どのモデル / エージェントが見たか。後から精度を測るために要る */
  by: string | null;
  at: string | null;
}

export const MACHINE_VERDICTS: readonly MachineVerdict[] = ['accept', 'reject', 'uncertain'];

export type ActivityKind =
  | 'char.add'
  | 'char.edit'
  | 'char.move'
  /** 1 字ごとの項目 (chars.attrs) を直した。before/after の `a` に項目の値の全体 */
  | 'char.attrs'
  /** 領域ごとの項目 (kaos.attrs) を直した。before/after の `a` に項目の値の全体 */
  | 'kao.attrs'
  | 'char.delete'
  | 'kao.add'
  | 'kao.edit'
  | 'kao.reject'
  | 'kao.delete'
  /** 自由注記 (notes, migrations/0032)。before/after には変わった項目だけが入る */
  | 'note.add'
  | 'note.edit'
  | 'note.delete'
  | 'canvas.infer'
  | 'canvas.status'
  | 'canvas.import'
  /** editor が「見てください」と申告した (→ needs_review) */
  | 'canvas.submit'
  /** reviewer が承認した (→ approved) */
  | 'canvas.approve'
  /** reviewer が差し戻した (approved / needs_review → in_progress)。理由は after.reason */
  | 'canvas.unapprove'
  /** 破壊的操作の直前に控えを取った */
  | 'canvas.snapshot'
  /** 控えから復元した (再推論・一括投入の取り消し) */
  | 'canvas.restore'
  /** 機械が付けた文字 (auto) をまとめて消した。after に件数 */
  | 'canvas.clear'
  /** 翻刻テキストを保存した。before/after に本文が丸ごと入る (docs/TEXT_LAYER.md) */
  | 'text.edit';

/**
 * 文言の引き当てなど、実行時に全種類を舐めたい時に使う。
 * ActivityKind を増やしたらここにも足す (messages/{ja,en}/review.json の
 * `review.kind.*` と 1:1 で対応し、欠けると messages.test.ts が落ちる)。
 */
export const ACTIVITY_KINDS = [
  'char.add',
  'char.edit',
  'char.move',
  'char.attrs',
  'kao.attrs',
  'char.delete',
  'kao.add',
  'kao.edit',
  'kao.reject',
  'kao.delete',
  'note.add',
  'note.edit',
  'note.delete',
  'canvas.infer',
  'canvas.status',
  'canvas.import',
  'canvas.submit',
  'canvas.approve',
  'canvas.unapprove',
  'canvas.snapshot',
  'canvas.restore',
  'canvas.clear',
  'text.edit',
] as const satisfies readonly ActivityKind[];

export interface ActivityEntry {
  id: number;
  projectId: string;
  canvasId: string | null;
  userId: string;
  userName: string;
  kind: ActivityKind;
  refId: string | null;
  before: unknown;
  after: unknown;
  at: string;
  /** コマのラベル (0028-04 など)。プロジェクト全体の履歴で「どの写真か」を出すため */
  canvasLabel?: string | null;
}

export interface NewActivity {
  canvasId: string | null;
  kind: ActivityKind;
  refId?: string | null;
  before?: unknown;
  after?: unknown;
}

/** コマ登録の入力。画像そのものは保存しない。 */
export interface CanvasInput {
  id: string;
  sourceId: string;
  label: string;
  sortOrder: number;
  imageUrl: string;
  thumbUrl?: string | null;
  thumbData?: string | null;
  iiifCanvasId?: string | null;
  width: number;
  height: number;
  /** IIIF 配信の原寸。省略・null なら、更新のときは既存の値を残す。 */
  iiifWidth?: number | null;
  iiifHeight?: number | null;
  sha256?: string | null;
}

export interface CharInput {
  b: BBox;
  text?: string;
  detScore?: number;
  recScore?: number | null;
  readingOrder?: number;
  provenance?: Provenance;
  /**
   * モデルが出した読み。**省略時は provenance から決める** —
   * `auto` / `imported` なら `text` がそのまま機械の値、それ以外 (人が足した) なら null。
   * 明示するのは、書き出した対をそのまま再インポートして対を保つ経路だけ。
   */
  autoText?: string | null;
  /**
   * 人が矩形を動かした場合の、動かす前 (= モデルが出した) 位置。
   * 省略時は null (動かしていない)。**単発の追加 (`addChar`) でしか使わない** —
   * 取り消し (C1) が削除した文字を元の姿で復元する経路。一括投入の経路
   * (`replaceMachineChars` / `bulkInsertAnnotations`) では使わない
   * (機械が入れた直後の行に「動かす前の位置」は無いため)。
   */
  autoB?: BBox | null;
  /**
   * 1 字ごとの項目の値 (migration 0021)。省略時は null。取り消しが消した字を戻す経路と、
   * 書き出しを取り込み直す経路で使う。形は保存前に `normalizeCharAttrs` が整える。
   */
  attrs?: CharAttrs | null;
}

export interface KaoInput {
  b: BBox;
  person?: string;
  personId?: string | null;
  detScore?: number;
  provenance?: Provenance;
  note?: string | null;
  /**
   * モデル/インポート元が出した人物名。**省略時は provenance から決める** —
   * `auto` / `imported` なら `person` がそのまま機械の値、それ以外 (人が足した) なら null。
   * 明示するのは、書き出した対をそのまま再インポートして対を保つ経路だけ。
   */
  autoPerson?: string | null;
  /** 生成 AI の再検証結果。一括投入で持ち込める (migration 0009) */
  machine?: MachineReview | null;
  /**
   * 人が矩形を動かした場合の、動かす前 (= モデルが出した) 位置。
   * `CharInput.autoB` と同じ理由・同じ制約 (単発の `addKao` でしか使わない)。
   */
  autoB?: BBox | null;
  /** 領域ごとの項目の値 (migration 0026)。取り消しが消した領域を戻す経路と、一括投入で使う。 */
  attrs?: CharAttrs | null;
}

export interface InferenceMeta {
  detector: string;
  recognizer: string | null;
  method: string;
}

/** 検索結果が指す画像。切り出し表示に必要な分だけ持つ。 */
export interface HitCanvas {
  canvasId: string;
  canvasLabel: string;
  sourceId: string;
  imageUrl: string;
  imageWidth: number;
  imageHeight: number;
}

/** 文字形検索の 1 件。既存の文字形ビューアと同じ用途。 */
export interface CharShapeHit extends HitCanvas {
  charId: string;
  b: BBox;
  text: string;
  provenance: Provenance;
  readingOrder: number;
}

/** 花押検索の 1 件。人物典拠と接続する前段。 */
export interface KaoShapeHit extends HitCanvas {
  kaoId: string;
  b: BBox;
  person: string;
  provenance: Provenance;
  note: string | null;
  /** 生成 AI の再検証 (migration 0009)。人の判断と並べて見せるために結果にも載せる */
  machine: MachineReview | null;
}

/** 語句検索の 1 件。前後の文脈付き。 */
export interface PhraseHit extends HitCanvas {
  charIds: string[];
  boxes: BBox[];
  b: BBox;
  match: string;
  before: string;
  after: string;
}

/**
 * 検索の絞り込み。
 *
 * `provenance` の `'verified'` は「人が確認したものだけ」(= fixed)。
 * 指定しない場合は `rejected` (人が「これは違う」と判定したもの) を除いた全部を返す。
 * 却下を既定で混ぜると、字形の一覧が誤検出だらけになって使いものにならない。
 */
export interface ShapeQuery {
  limit: number;
  provenance?: Provenance | 'verified' | null;
  sourceId?: string | null;
  /**
   * 生成 AI の再検証結果で絞る。`'none'` は「まだ検証していないもの」。
   *
   * いちばん効く使い方は **`reject` × 人が未確認** — 「機械が『これは違う』と
   * 言っているのに、まだ誰も見ていない」行列で、レビューはここから開くのが速い。
   */
  machineVerdict?: MachineVerdict | 'none' | null;
  /** 人がまだ結論を出していないもの (`auto` / `imported`) だけに絞る */
  unreviewedOnly?: boolean | null;
  /**
   * **承認済みのコマ (`canvases.status = 'approved'`) だけ**に絞る。
   *
   * `provenance = 'verified'` (誰か 1 人が直した注記) とは別の軸。学習データを
   * 見に行く時に効くのはこちらで、`export?approved=1` と**同じ基準**にしてある —
   * 書き出す前に中身を検索で確かめられないと、選別の基準が画面と CLI でずれる。
   */
  approved?: boolean | null;
}

/**
 * 自信度の低い注記を引くための絞り込み (docs/CONFIDENCE.md)。
 *
 * `ShapeQuery` と別にしてあるのは、**探し方の軸が違う**ため。`ShapeQuery` を使う検索は
 * 「何を探すか」(字・語・人物) が起点で、並びは出所 (`PROVENANCE_RANK`) 順になる。
 * こちらは探す語を持たず、コマや史料の中を**自信度の低い順に舐める**のが用途なので、
 * 起点も並びも共有できない。
 */
export interface LowConfidenceQuery {
  limit: number;
  /** これ**以下**を「低い」とみなす。既定は `LOW_CONFIDENCE_THRESHOLD` (判定の境界ではない) */
  maxScore?: number | null;
  /** 1 コマの中だけを見る (「このコマの怪しい字だけ順に見る」) */
  canvasId?: string | null;
  sourceId?: string | null;
}

/** 低信頼の文字 1 件。切り出し表示に要る情報 + どのスコアが低かったか。 */
export interface LowConfidenceChar extends CharShapeHit {
  /** 並べ替えに使った値 = min(detScore, recScore)。両方見るのは失敗の仕方が違うため */
  score: number;
  detScore: number;
  recScore: number | null;
}

/** 低信頼の花押 1 件。花押は検出しか無いので score = detScore。 */
export interface LowConfidenceKao extends KaoShapeHit {
  score: number;
  detScore: number;
}

/**
 * 検索・集計のスライス。実装は `storage/d1/search.ts`。
 *
 * `Repository` を機能ごとのスライスに割ってあるのは、**複数人 (複数エージェント) が
 * 同時に別の機能を足しても、同じファイルを奪い合わないようにする**ため。
 * 新しいまとまった機能を足す時は、ここに 1 つ interface を増やして
 * `Repository extends` に並べ、実装を `storage/d1/<slice>.ts` に置く。
 * 詳しくは docs/PARALLEL_WORK.md。
 */
export interface SearchRepo {
  /** 文字形検索。プロジェクト全体から「その字」の字形を集める。 */
  searchCharShapes(projectId: string, text: string, q: ShapeQuery): Promise<CharShapeHit[]>;
  /**
   * 語句検索。2 文字以上の並びがどのコマに出るかを、前後の文脈付きで返す。
   * 照合は `domain/phrase.ts` (SQL は候補コマを絞るところまで)。
   */
  searchPhrase(projectId: string, phrase: string, q: ShapeQuery): Promise<PhraseHit[]>;
  /** 花押検索。人物名で引く (null なら人物を問わず全件)。 */
  searchKaoShapes(projectId: string, person: string | null, q: ShapeQuery): Promise<KaoShapeHit[]>;
  /** 字種の一覧と出現数。検索画面のトップ用。 */
  charInventory(
    projectId: string,
    limit: number,
    q?: Omit<ShapeQuery, 'limit'>,
  ): Promise<{ text: string; count: number }[]>;
  /**
   * 人物別の花押。人物典拠と接続する前段。
   *
   * 絞り込みを受けるのは、一覧の数と、そこから開いた検索結果の数を**同じ範囲**に
   * 保つため。一覧だけ素通しにすると「30 件と出ているのに開くと 3 件」になる。
   */
  kaosByPerson(
    projectId: string,
    q?: Omit<ShapeQuery, 'limit' | 'provenance'>,
  ): Promise<{ person: string; count: number }[]>;
  /**
   * 自信度の低い注記を、**低い順に**返す (docs/CONFIDENCE.md)。
   * 人が結論を出した注記 (`fixed` / `rejected`) は返さない — 片付いたものが
   * いつまでも先頭に居座らないようにするため。
   */
  listLowConfidence(
    projectId: string,
    q: LowConfidenceQuery,
  ): Promise<{ chars: LowConfidenceChar[]; kaos: LowConfidenceKao[] }>;
}

/** 履歴 1 ページ。`nextBefore` が null なら終端。 */
export interface ActivityPage {
  entries: ActivityEntry[];
  nextBefore: number | null;
}

/** 1 人分の貢献。ランキング・レベルの材料 (docs/COLLABORATION.md §3)。 */
export interface Contribution {
  userId: string;
  userName: string;
  /** 種類ごとの件数。kind をそのままキーにする */
  counts: Record<string, number>;
  /** 直した文字 (char.edit + char.add) */
  edits: number;
  /** 「これは違う」と判定した数。**正例と同じだけ重い** (§3.2-2) */
  rejects: number;
  /** 承認・差し戻しの数。レビューする側の貢献 (§3.2-3) */
  reviews: number;
  /**
   * **承認済みのコマに対する**修正・却下の数 (§3.2-1)。レベルの元になる値。
   * 承認が取り消されると減る (加点を積むのではなく現在の状態から引き直すため)。
   */
  approvedEdits: number;
  lastAt: string;
}

/**
 * 直近の作業の人ごとの件数 (プロジェクトの画面に出す短い集計)。
 * 「確認」は位置も種類も変えずに人が正しいとした数で、「修正」とは分けて数える。
 */
export interface RecentWork {
  userId: string;
  userName: string;
  confirmed: number;
  fixed: number;
  added: number;
  rejected: number;
  /** 手を入れたコマ (写真) の数 */
  canvases: number;
  lastAt: string;
}

/**
 * 確認待ちキューの並び順 (docs/CONFIDENCE.md)。
 *
 *   updated_at … 申告の古い順 (先入れ先出し)。**既定はこちらのまま**
 *   confidence … 怪しい順。低信頼の未確認注記が多いコマから
 *
 * 既定を動かさないのは、いま運用している人にとって待ち行列の意味が
 * 黙って変わるのを避けるため。並べ替えは「選べる」ことに意味がある。
 */
export type ReviewQueueOrder = 'updated_at' | 'confidence';

export interface ReviewQueueQuery {
  limit: number;
  /** 省略時は `updated_at` (現状維持) */
  order?: ReviewQueueOrder | null;
  /** 「低い」とみなす目盛り。**判定の境界ではない**。省略時は `LOW_CONFIDENCE_THRESHOLD` */
  threshold?: number | null;
}

/**
 * 待ち行列の 1 件。コマの情報に「怪しさ」の内訳を足したもの。
 *
 * 順位だけでなく内訳 (何件・最低いくつ) も返すのは、**並びの理由を人が見て
 * 判断できるようにする**ため。順位だけ出すと「機械がそう言ったから」で
 * 済ませることになり、自動判定と変わらなくなる。
 */
export interface ReviewQueueItem extends Canvas {
  /** 閾値以下の**未確認**注記 (文字 + 花押) の件数。並びの第 1 キー */
  lowConfidence: number;
  /**
   * 人が結論を出した注記 (`fixed` / `rejected`) の件数。分母は `nChars + nKaos`。
   *
   * **承認の条件ではない。** 承認は「レビュアがコマ全体に目を通した」という宣言で、
   * 1 件も直っていなくても成立する (全注記が `fixed` でないと承認できない案は、
   * 57 万字規模では回らない)。この数は**進捗として併記するだけ**。
   * ただし併記が無いと、レビュアは「どこまで人が見たコマなのか」を知らずに承認することになる。
   */
  verified: number;
  /** 未確認注記の最低スコア。未確認が 1 件も無ければ null */
  minScore: number | null;
}

/**
 * レビューと履歴のスライス。実装は `storage/d1/review.ts`。
 *
 * 履歴の**書き込み** (`logActivity`) は中核側にある。あらゆる操作から呼ばれるので、
 * 移すと逆に d1.ts 本体を触ることになるため。ここに置くのは読み出しと承認だけ。
 */
export interface ReviewRepo {
  /** 承認・差し戻し。status と reviewed_by/at を一度に動かす。 */
  setCanvasReview(
    canvasId: string,
    status: CanvasStatus,
    reviewerId: string | null,
    userId: string,
  ): Promise<void>;
  /**
   * 履歴をページングで読む。`before` より小さい id を新しい順に返す。
   * activity は追記のみなので、id の降順がそのまま時系列の逆順になる。
   */
  listActivityPage(
    projectId: string,
    canvasId: string | null,
    limit: number,
    before: number | null,
    /** 注記 1 件 (枠・文字) の履歴だけにする */
    refId?: string | null,
    /** この種類の記録を除く (「最近の作業」から一括投入を外す) */
    excludeKinds?: readonly ActivityKind[],
  ): Promise<ActivityPage>;
  /** プロジェクト内の貢献集計。idx_activity_user が効く。 */
  contributions(projectId: string, since: string | null): Promise<Contribution[]>;
  /**
   * `since` 以降の作業を人ごとに数える。読むのは新しい方から `cap` 件まで
   * (開くたびに履歴を全部読まないため)。`capped` は上限で打ち切ったか。
   */
  recentWork(projectId: string, since: string, cap: number): Promise<{ users: RecentWork[]; capped: boolean }>;
  /** 承認待ちのコマ。レビュアの作業待ち行列 (古い申告から順)。 */
  listNeedsReview(projectId: string, limit: number): Promise<Canvas[]>;
  /**
   * 承認待ちのコマを、並び順を選んで返す (docs/CONFIDENCE.md)。
   * `listNeedsReview` はこれの既定 (`updated_at`) と同じもの。
   */
  listReviewQueue(projectId: string, q: ReviewQueueQuery): Promise<ReviewQueueItem[]>;
}

/** 破壊的操作の直前に取った控え (docs/COLLABORATION.md §1.2)。 */
export interface CanvasSnapshot {
  id: string;
  canvasId: string;
  projectId: string;
  /** 何の直前か */
  kind: 'infer' | 'import';
  nChars: number;
  nKaos: number;
  createdBy: string | null;
  createdAt: string;
}

/**
 * スナップショットのスライス。実装は `storage/d1/snapshot.ts`。
 *
 * **1 文字ずつの巻き戻しには使わない** — それは activity の逆再生で足りる。
 * ここが受け持つのは「再推論を取り消す」「一括投入を取り消す」という、
 * 一撃で大量の注記が消える操作だけ。
 */
export interface SnapshotRepo {
  /**
   * いまの注記一式を控える。**戻り値が null なら控えを取れていない**
   * (容量上限を超えた場合)。呼び出し側は黙って進めず、その事実を残すこと。
   */
  takeSnapshot(
    canvasId: string,
    kind: CanvasSnapshot['kind'],
    userId: string,
  ): Promise<CanvasSnapshot | null>;
  listSnapshots(canvasId: string, limit: number): Promise<CanvasSnapshot[]>;
  /** 控えの時点に戻す。現在の注記は全て捨てる。戻せなければ null。 */
  restoreSnapshot(
    snapshotId: string,
    userId: string,
  ): Promise<{ chars: number; kaos: number } | null>;
}

/**
 * コマ 1 枚の翻刻テキスト (docs/TEXT_LAYER.md)。
 *
 * `chars` (1 行 1 文字) と**並置する層**で、置き換えるものではない。
 * 現時点では **char 層が正**で、ここは chars から生成できる派生物として扱う。
 * どちらを正とするかの決定はまだ下していない。
 */
export interface CanvasText {
  canvasId: string;
  projectId: string;
  body: string;
  /** 保存のたびに +1。上書き事故を止めるための版 (canvases.revision とは別) */
  revision: number;
  /** generated = chars から組んだ下書きのまま / manual = 人が書いた・直した */
  origin: 'generated' | 'manual';
  /**
   * 下書きを組んだ時点の `canvases.revision`。人が最初から書いたなら null。
   * char 層が先へ進んだかの判定に使うだけで、**自動追随はしない**
   * (追随させると人が直した本文が消える)。
   */
  charRevision: number | null;
  updatedBy: string | null;
  updatedAt: string;
}

/**
 * 翻刻テキスト層のスライス。実装は `storage/d1/texts.ts`。
 *
 * **char → text の生成しか無い。** text → char の書き戻しを置かないのは、
 * 双方向同期が「片方を直したらもう片方が壊れる」事故になるため
 * (docs/COLLABORATION.md §4)。生成そのものは `domain/text.ts` の純関数で、
 * ここは保存と取り出しだけを持つ。
 */
export interface TextsRepo {
  findCanvasText(canvasId: string): Promise<CanvasText | null>;
  /**
   * 本文を保存する (無ければ作る)。
   *
   * `expectedRevision` に読み込んだ時の版を渡すと、**その間に他の人が保存していたら
   * 書かずに `conflict` を返す**。本文はコマ全体で 1 個の値なので、注記のような
   * 後勝ちにすると他人が書いた段落がまるごと消える。null を渡せば無条件の上書き
   * (CLI からの投入など、後勝ちで構わない経路のため)。
   */
  saveCanvasText(
    canvasId: string,
    projectId: string,
    input: {
      body: string;
      origin: CanvasText['origin'];
      charRevision: number | null;
      expectedRevision: number | null;
    },
    userId: string,
  ): Promise<{ ok: true; text: CanvasText } | { ok: false; text: CanvasText | null }>;
}

/**
 * ストレージの全体契約 = 中核 + 機能スライス。
 * スライス (SearchRepo など) は別ファイルに実装があるので、機能追加で
 * この本体を編集する必要がない = 並行作業が衝突しない。
 */
/** ユーザーと API キー。実装は d1/users.ts */
export interface UsersRepo {
  // --- ユーザーと API キー ---
  upsertGoogleUser(input: {
    googleSub: string;
    email: string;
    name: string;
    picture: string | null;
  }): Promise<User>;
  /** メールのログインリンクで入った人。同じアドレスの人がいればその人になる。 */
  upsertEmailUser(input: { firebaseUid: string; email: string }): Promise<User>;
  findUser(id: string): Promise<User | null>;
  findUserByApiKeyHash(hash: string): Promise<User | null>;
  /** この人に発行済みの Cookie を、全端末の分まで無効にする。API キーには効かない。 */
  revokeSessions(userId: string): Promise<void>;
  touchApiKey(hash: string): Promise<void>;
  createApiKey(userId: string, name: string, prefix: string, hash: string): Promise<ApiKeyRow>;
  /**
   * Imports an anno API key (SHA-256 hex of the plaintext key, no `sh_` prefix) so the same key keeps working.
   * Idempotent by hash: if the hash exists the existing row is returned and nothing is written.
   * Throws if the hash is already registered to a different user.
   */
  importLegacyApiKey(input: { userId: string; hash: string; label: string; createdAt?: string }): Promise<ApiKeyRow>;
  listApiKeys(userId: string): Promise<ApiKeyRow[]>;
  deleteApiKey(userId: string, id: string): Promise<void>;
}


/** プロジェクト・メンバー・招待。実装は d1/projects.ts */
export interface ProjectsRepo {
  // --- プロジェクト ---
  listProjectsForUser(userId: string): Promise<ProjectSummary[]>;
  /** 全プロジェクト (管理者用)。呼ぶ側で isAdmin を確かめること。 */
  listAllProjects(viewerId: string): Promise<AdminProjectSummary[]>;
  listPublicProjects(): Promise<PublicProjectSummary[]>;
  findProject(id: string): Promise<Project | null>;
  createProject(ownerId: string, title: string, description: string): Promise<Project>;
  /**
   * The user's personal project: one per user, private, created on first call. Idempotent
   * (also under concurrent first calls). Pure storage, so scripts can call it without a request.
   * `title` is used only when the project is created.
   */
  getOrCreatePersonalProject(userId: string, title?: string): Promise<Project>;
  /**
   * The user's project for an IIIF Collection URL: one per (user, collection), private, created on
   * first call with `title`. Idempotent.
   */
  getOrCreateCollectionProject(userId: string, collectionUrl: string, title: string): Promise<Project>;
  updateProject(
    id: string,
    patch: Partial<
      Pick<
        Project,
        | 'title'
        | 'description'
        | 'visibility'
        | 'attribution'
        | 'license'
        | 'guidelines'
        | 'facets'
        | 'objectLabel'
        | 'personLabel'
        | 'personPlaceholder'
        | 'rejectReasons'
        | 'layers'
        | 'regionClasses'
        | 'detectors'
        | 'workflow'
        | 'fields'
        | 'exportProfiles'
      >
    >,
  ): Promise<void>;
  deleteProject(id: string): Promise<void>;

  // --- メンバーと招待 ---
  roleOf(projectId: string, userId: string): Promise<Role | null>;
  listMembers(projectId: string): Promise<Member[]>;
  setMemberRole(projectId: string, userId: string, role: Role): Promise<void>;
  removeMember(projectId: string, userId: string): Promise<void>;
  listInvites(projectId: string): Promise<Invite[]>;
  invite(projectId: string, email: string, role: Role, invitedBy: string): Promise<void>;
  revokeInvite(projectId: string, email: string): Promise<void>;
  /**
   * ログイン時に、そのアドレス宛の招待をすべてメンバーシップに変える。
   * Firestore 版では「招待された本人はまだプロジェクトを読めない」ため
   * 読まずに書く (blind write) 必要があり、その整合性検証をルールで書いていた。
   * サーバがあるなら、ログイン直後に一度これを呼ぶだけで済む。
   */
  claimInvites(email: string, userId: string): Promise<number>;
}


/** 史料 (コマをまとめる単位)。実装は d1/sources.ts */
export interface SourcesRepo {
  // --- 史料 ---
  listSources(projectId: string): Promise<Source[]>;
  /**
   * プロジェクト画面の史料一覧（絞り込み・ページ送り付き）。
   * `counts` は段階ごとの史料数で、**名前の絞り込みだけを効かせ、段階の絞り込みは効かせない**
   * （「確認待ち 3」を押す前に 3 と見えていないと、押してみるまで分からない）。
   */
  listSourcesPage(projectId: string, opts: SourceListQuery): Promise<SourceListPage>;
  /** 史料の書誌メタデータに現れる項目名と、その項目を持つ史料の数（絞り込み項目を選ぶ画面用）。 */
  listSourceMetadataLabels(projectId: string): Promise<{ label: string; n: number }[]>;
  /** 画像（コマ）の資料情報に現れる項目名と、それを持つコマの数。項目定義の候補に使う。 */
  listCanvasMetadataLabels(projectId: string): Promise<{ label: string; n: number }[]>;
  findSource(id: string): Promise<Source | null>;
  createSource(input: {
    projectId: string;
    title: string;
    sourceUrl?: string | null;
    sourceType?: Source['sourceType'];
    importedFrom?: string | null;
  }): Promise<Source>;
  /**
   * Sources for IIIF manifests, de-duplicated by `source_url` within the project: existing ones are
   * returned untouched, only missing ones are inserted (no canvases are created here).
   * Returns the sources in the order of `items`.
   */
  ensureSourcesByUrl(projectId: string, items: { url: string; title: string }[]): Promise<Source[]>;
  /** 同名があれば再利用する (再インポートで史料が増殖しないように)。 */
  ensureSource(projectId: string, title: string, importedFrom: string | null): Promise<Source>;
  deleteSource(id: string): Promise<void>;
  /**
   * 史料の並びを題名の順に直す (数字は数として比べるので「2」は「10」より前)。
   * 書くのは並びが変わる史料だけ。戻り値は動かした史料の数。
   */
  sortSourcesByTitle(projectId: string): Promise<number>;
}


/** コマ。画像は保存せず URL とメタだけを持つ。実装は d1/canvases.ts */
export interface CanvasesRepo {
  // --- コマ ---
  listCanvases(sourceId: string): Promise<Canvas[]>;
  /**
   * 史料ごとに先頭 `perSource` 枚だけを 1 回の問い合わせで引く（プロジェクト画面用）。
   * 史料の数だけ `listCanvases` を呼ぶと、史料が増えた分だけ問い合わせが増える。
   */
  /** `sourceIds` を渡すと、その史料だけ（一覧の 1 ページぶん）に絞る。 */
  listCanvasPreviews(projectId: string, perSource: number, sourceIds?: string[]): Promise<Canvas[]>;
  /**
   * 「続きから」で開くコマ。承認済みでない最初のコマの id (史料の並び → コマの並び)。無ければ null。
   * `sourceId` を渡すと、その史料の中だけで探す。読み取りだけで、札や履歴は書かない。
   */
  firstUnapprovedCanvas(projectId: string, sourceId?: string | null): Promise<string | null>;
  /**
   * 人が確かめた枠の数を、史料ごとと、プロジェクト全体で数える（文字と領域の両方）。
   *
   * 承認は画像 1 枚ごとの印なので、枠を 1 つずつ確かめる作業の進み具合は分からない
   * (2026-09-28)。確認済み (fixed) と却下 (rejected) を「人が見た」として数える。
   */
  countChecks(projectId: string): Promise<CheckCountsReport>;
  /**
   * まとめて段階を動かす（史料 1 つ、またはプロジェクト全体）。動かした件数を返す。
   *
   * `from` を指定すると**その段階のものだけ**動かす。無条件に動かすと、既に人が
   * 承認したコマまで引き戻してしまう。実運用の最初の一手
   * （機械が付けた数百コマをまとめて確認待ちにする）のためにある。
   */
  bulkSetCanvasStatus(input: {
    projectId: string;
    sourceId?: string | null;
    to: CanvasStatus;
    from?: CanvasStatus | null;
    userId: string;
  }): Promise<number>;
  /**
   * 同じ史料の前後のコマ（id・ラベル・画像の URL と大きさ）。エディタの「前へ / 次へ」用。
   * 全件を読まずに 2 行だけ返す。
   */
  neighborCanvases(
    canvasId: string,
  ): Promise<{ prev: NeighborCanvas | null; next: NeighborCanvas | null }>;
  /** 同じ史料で、まだ人が見ていない枠が残る次のコマ（末尾まで無ければ先頭から）。 */
  nextCanvasToCheck(canvasId: string): Promise<{ id: string; label: string } | null>;
  /** 史料 1 つのコマをページ送りで引く。総数も返す（何ページあるか出すため）。 */
  listCanvasesPage(
    sourceId: string,
    offset: number,
    limit: number,
  ): Promise<{ canvases: Canvas[]; total: number }>;
  findCanvas(id: string): Promise<Canvas | null>;
  /** A source's canvas by key (iiif_canvas_id if present, else image_url). Registration is idempotent per (source, key). */
  findCanvasBySourceKey(sourceId: string, key: string): Promise<Canvas | null>;
  upsertCanvas(projectId: string, input: CanvasInput, userId: string): Promise<{ created: boolean }>;
  deleteCanvas(id: string): Promise<void>;
  setCanvasStatus(id: string, status: CanvasStatus, userId: string): Promise<void>;
  /** 開いている画面が変更を検知するための単調増加値。 */
  canvasRevision(id: string): Promise<number>;

  // --- 書き出し ---
  /**
   * 学習データ書き出し用のページング。プロジェクト全体を一度に読むと
   * Worker のメモリに載らないので、カーソルで少しずつ返す。
   */
  listCanvasPage(projectId: string, afterId: string | null, limit: number): Promise<Canvas[]>;
  /**
   * 変更の取り出し用。生きているコマ (t = updated_at) と削除の記録 (t = deleted_at) を
   * (t, id) の昇順に並べて返す。`since` は t >= since、`after` は (t, id) がそれより後。
   * 同じ id が両方にあるときは生きているコマだけを返す (消してから入れ直した場合)。
   */
  listCanvasChanges(
    projectId: string,
    since: string | null,
    after: { t: string; id: string } | null,
    limit: number,
  ): Promise<CanvasChange[]>;
}

export type CanvasChange =
  | { t: string; id: string; deleted: false; canvas: Canvas }
  | { t: string; id: string; deleted: true };


/** 文字・花押の注記。実装は d1/annotations.ts */
export interface AnnotationsRepo {
  // --- 注記 ---
  listChars(canvasId: string): Promise<CharAnnotation[]>;
  listKaos(canvasId: string): Promise<KaoAnnotation[]>;
  /** 書き出し用。複数のコマの注記を 1 回で引く。注記の無いコマはキーを持たない。各コマの中の並びは listChars / listKaos と同じ。 */
  listCharsByCanvases(canvasIds: string[]): Promise<Map<string, CharAnnotation[]>>;
  listKaosByCanvases(canvasIds: string[]): Promise<Map<string, KaoAnnotation[]>>;
  /** 注記 id だけを持つ呼び出し (API) から、所属コマ・プロジェクトへ遡るために使う。 */
  findChar(id: string): Promise<CharAnnotation | null>;
  findKao(id: string): Promise<KaoAnnotation | null>;
  /**
   * 推論結果でコマの文字を置き換える。
   * **人手で検証済み (fixed / rejected) の文字は残す** — 再推論で校訂結果を消さないため。
   */
  replaceMachineChars(
    canvasId: string,
    chars: CharInput[],
    meta: InferenceMeta,
    userId: string,
  ): Promise<{ inserted: number; kept: number }>;
  /**
   * 機械が付けた文字 (auto / imported) をまとめて消す。
   * **人手で検証済み (fixed / rejected) の文字は残す** — `replaceMachineChars` と同じ線引き。
   * 推論の記録 (detector など) は触らない。消したのは結果であって、推論した事実ではないため。
   */
  clearMachineChars(canvasId: string, userId: string): Promise<{ deleted: number; kept: number }>;
  /**
   * 花押検出の結果でコマの花押を置き換える。
   * **人手で検証済み (fixed / rejected) の花押は残す** — 再検出で判定を消さないため。
   * とくに `rejected` (草名・影字) は再学習のハードネガティブなので消してはいけない。
   */
  replaceMachineKaos(
    canvasId: string,
    kaos: KaoInput[],
    userId: string,
  ): Promise<{ inserted: number; kept: number }>;
  addChar(canvasId: string, input: CharInput, userId: string): Promise<CharAnnotation>;
  updateChar(
    id: string,
    patch: { b?: BBox; text?: string; shownText?: string | null; provenance?: Provenance },
    userId: string,
  ): Promise<CharAnnotation | null>;
  /**
   * 1 字ごとの項目の値を直す（複数の字へまとめて同じ変更を重ねられる）。
   *
   * - 全部が `canvasId` のコマの字であること。外の ID があれば `null` を返して何も書かない。
   * - **値が変わらない字には書かない**（D1 の書き込み行数のため）。返すのは実際に変わった字だけ。
   * - **`provenance` は動かさない。** 区分を付けても読みを確かめたことにはならず、
   *   `fixed` は再学習の正例の印だから。
   * - **`updated_by` / `updated_at` も動かさない。** 校異の「確かめた行」はこの 2 列で
   *   確かめた人と日を数えるので、項目を書いた人に付け替えない（書いた人は activity に残る）。
   * - 字の `attrs` 以外には触らない。コマの承認は外さず、`revision` だけ進める
   *   （他の人の画面に「変更あり」が出る。承認は読みの確認なので、項目の入力では外れない）。
   */
  updateCharAttrs(
    canvasId: string,
    ids: string[],
    patch: CharAttrsPatch,
    charFields: readonly FieldDef[],
    userId: string,
  ): Promise<{ changed: { before: CharAnnotation; after: CharAnnotation }[] } | null>;
  deleteChar(id: string): Promise<CharAnnotation | null>;
  /**
   * 領域ごとの項目の値を直す（`updateCharAttrs` と同じ規則。項目の定義は `fields.region`）。
   * 全部が `canvasId` のコマの領域であること。外の ID があれば `null`。値が変わらない領域には書かない。
   * `provenance` は動かさず、コマの承認も外さない。
   */
  updateKaoAttrs(
    canvasId: string,
    ids: string[],
    patch: CharAttrsPatch,
    regionFields: readonly FieldDef[],
    userId: string,
  ): Promise<{ changed: { before: KaoAnnotation; after: KaoAnnotation }[] } | null>;
  addKao(canvasId: string, input: KaoInput, userId: string): Promise<KaoAnnotation>;
  updateKao(
    id: string,
    patch: {
      b?: BBox;
      person?: string;
      personId?: string | null;
      provenance?: Provenance;
      note?: string | null;
    },
    userId: string,
  ): Promise<KaoAnnotation | null>;
  deleteKao(id: string): Promise<KaoAnnotation | null>;
  /** 一括投入 (CLI / API)。既存の人手検証済みは残す。 */
  bulkInsertAnnotations(
    canvasId: string,
    chars: CharInput[],
    kaos: KaoInput[],
    userId: string,
  ): Promise<{ chars: number; kaos: number; kept: number }>;
}


/** 編集履歴。追記のみで、それ自体が再学習の教師データになる。実装は d1/activity.ts */
export interface ActivityRepo {
  // --- 編集履歴 ---
  logActivity(projectId: string, userId: string, entries: NewActivity[]): Promise<void>;
  listActivity(projectId: string, canvasId: string | null, limit: number): Promise<ActivityEntry[]>;
}

/**
 * Repository = 機能スライスの合成。
 *
 * **新しい機能はここに直接メソッドを足さず、`<機能>Repo` を 1 つ作って extends する。**
 * こうしておくと、別々の機能を同時に足しても同じ行を奪い合わない
 * (docs/PARALLEL_WORK.md)。実装は `d1/<機能>.ts`。
 */
/** コメントが名指しする先。null ならコマ全体への話。 */
export type CommentTarget = 'char' | 'kao';

/**
 * コメント (docs/COLLABORATION.md §5-5)。みんなで翻刻の「編集コメント」「添削希望」に相当。
 * あちらはコマ 1 枚の翻刻テキストが単位だが、こちらは**注記を名指しできる**。
 */
export interface Comment {
  id: string;
  projectId: string;
  canvasId: string;
  targetKind: CommentTarget | null;
  targetId: string | null;
  userId: string;
  userName: string;
  body: string;
  /** 「ここを見てほしい」。コマ単位の needs_review より細かい粒度 */
  asksHelp: boolean;
  resolvedAt: string | null;
  resolvedBy: string | null;
  /** Reply -> id of the root hold. null for roots. Threads are one level deep. */
  parentId: string | null;
  /** One line on how a hold was settled (set when resolving). */
  resolution: string | null;
  createdAt: string;
}

/** 未解決の添削希望。どのコマの話かが分かる形で返す。 */
export interface HelpRequest extends Comment {
  canvasLabel: string;
  /** コマの属する資料の題名 (校異の確認では帖の名前)。資料が無ければ空。 */
  sourceTitle: string;
  /** Number of replies under this hold. */
  replyCount: number;
}

/** Which holds the past-holds page asks for. */
export type HoldStatus = 'open' | 'resolved' | 'all';

/** One hold as the past-holds list shows it (/projects/:id/holds): where it is, no replies. */
export interface HoldSummary extends HelpRequest {
  sourceId: string | null;
  /** The row's text now. `null` when the row has been deleted. */
  rowText: string | null;
  /** 1-based row number on the page. `null` when the row has been deleted. */
  rowNumber: number | null;
  /** The newest of: the hold, its latest reply, its resolution. */
  lastActivityAt: string;
}

/** One hold with its replies (GET /api/v1/projects/:id/holds lists these). */
export interface HoldThread extends HoldSummary {
  /** Replies, oldest first. */
  replies: Comment[];
}

/** One hold for its own page (/projects/:id/holds/:holdId): the thread, plus what is needed to show the row's image. */
export interface HoldDetail extends HoldThread {
  /** The row's box in canvas pixels. `null` when the row has been deleted. */
  rowBox: BBox | null;
  imageUrl: string;
  /** Canvas size in pixels (the box's coordinate space). */
  imageWidth: number;
  imageHeight: number;
}

/** A hold the user took part in that has a reply they have not read yet. */
export interface UnreadThread {
  holdId: string;
  canvasId: string;
  targetId: string | null;
  canvasLabel: string;
  sourceTitle: string;
  body: string;
  /** Latest reply written by someone else. */
  lastReplierName: string;
  lastReplyAt: string;
}

export type MarkTarget = 'char' | 'kao' | 'canvas';

/**
 * 注記に付ける印 (migration 0011)。**「褒める」ではなく、作業に効く 2 つ**に分けてある。
 *
 *   exemplar（手本）… その字形・花押を見本として残す。並べた時に手本だけ集められる。
 *     人気投票ではなく**資料としての価値**を指す。教育にも、学習データの選別にも効く
 *   second（追認）… 他の人の判断、とくに**却下**への同意。「私も違うと思う」を 1 クリックで
 *     残せる。**ダブルチェックの軽い版**で、レビュアが承認する時の材料になる
 *
 * 元は「あっぱれ」だったが、あれはみんなで翻刻の用語をそのまま借りたもので、
 * 単位が違う（あちらはコマ 1 枚の翻刻＝1 人の仕事、こちらは注記 1 件）。
 * 賛意を集めても「誰の仕事が良かったか」にならず、作業に効かない表示が増えるだけだった。
 */
export type MarkKind = 'exemplar' | 'second';

export const MARK_KINDS: readonly MarkKind[] = ['exemplar', 'second'];

/**
 * 印の数。**点にはならない。**
 * 点にすると相互に押し合う談合が起きるので、`contributions()` はこの値を見ない。
 */
export interface MarkCount {
  targetKind: MarkTarget;
  targetId: string;
  kind: MarkKind;
  count: number;
  /** 自分が押しているか */
  mine: boolean;
}

/** コメントと賛意のスライス。実装は `storage/d1/social.ts`。 */
export interface SocialRepo {
  listComments(canvasId: string): Promise<Comment[]>;
  findComment(id: string): Promise<Comment | null>;
  addComment(input: {
    projectId: string;
    canvasId: string;
    userId: string;
    body: string;
    targetKind?: CommentTarget | null;
    targetId?: string | null;
    asksHelp?: boolean;
    /** Makes this a reply to the given root hold (the caller has validated it). */
    parentId?: string | null;
  }): Promise<Comment>;
  /**
   * 解決 / 未解決を切り替える。**削除ではない** — やり取りは後から読む文脈になる。
   * `resolution` is stored when resolving and cleared on reopen.
   */
  setCommentResolved(
    id: string,
    resolved: boolean,
    userId: string,
    resolution?: string | null,
  ): Promise<Comment | null>;
  /** Deletes the comment; for a root, its replies too. */
  deleteComment(id: string): Promise<Comment | null>;
  /** Replies under a root written by someone other than `userId`. */
  countRepliesFromOthers(rootId: string, userId: string): Promise<number>;
  /** Records that `userId` has read the thread up to now. */
  markCommentRead(userId: string, rootId: string): Promise<void>;
  /**
   * Holds the user took part in (wrote it, or replied) with a reply from someone else
   * that is newer than both their read position and their own latest message there.
   * Resolved holds are included. Newest reply first. `canvasId` narrows to one canvas.
   */
  listUnreadThreads(
    userId: string,
    projectId: string,
    opts?: { canvasId?: string; limit?: number },
  ): Promise<UnreadThread[]>;
  /** 未解決の添削希望。古い順 (待たせている順)。 */
  listHelpRequests(projectId: string, limit: number): Promise<HelpRequest[]>;
  /**
   * Holds with their replies, for the past-holds page: by source order, then page, then row.
   * Includes resolved ones unless `status` says otherwise.
   */
  listHoldThreads(projectId: string, opts: { status: HoldStatus; limit: number }): Promise<HoldThread[]>;
  /** The same holds in the same order, without replies (the list page). */
  listHoldSummaries(projectId: string, opts: { status: HoldStatus; limit: number }): Promise<HoldSummary[]>;
  /** One hold with its replies. `null` unless `holdId` is a hold (root, asks help) in this project. */
  getHoldDetail(projectId: string, holdId: string): Promise<HoldDetail | null>;
  /** 印の付け外し。二重押しは主キーで防いでいる（印の種類ごとに 1 人 1 回）。 */
  toggleMark(input: {
    projectId: string;
    canvasId: string;
    targetKind: MarkTarget;
    targetId: string;
    kind: MarkKind;
    userId: string;
  }): Promise<{ marked: boolean; count: number }>;
  /** 1 コマ分の印。自分が押したかも一緒に返す。 */
  listMarks(canvasId: string, userId: string | null): Promise<MarkCount[]>;
}

/**
 * 通知 1 件 (docs/COLLABORATION.md §5-5)。
 *
 * **行として持たず、activity と comments から導く。** 書き込み時にばら撒くと、
 * すべての書き込み経路に配布処理が要るうえ、後から種類を増やしても過去のぶんは作れない。
 */
export interface Notification {
  /** 由来 (`activity:<id>` / `comment:<id>`)。既読判定は時刻で行うので id は表示の key 用 */
  id: string;
  kind: 'activity' | 'comment';
  canvasId: string;
  canvasLabel: string;
  userId: string;
  userName: string;
  /** activity なら ActivityKind、comment なら 'comment' / 'comment.help' */
  what: string;
  /** コメント本文など。無ければ null */
  body: string | null;
  at: string;
  /** 自分の既読位置より後か */
  unread: boolean;
}

/** 通知のスライス。実装は `storage/d1/notifications.ts`。 */
export interface NotificationsRepo {
  /**
   * 自分が関わったコマ (編集した / コメントした) への、**他の人の**動き。
   * 新しい順。既読位置より後のものに `unread` が立つ。
   */
  listNotifications(projectId: string, userId: string, limit: number): Promise<Notification[]>;
  /** 未読の件数だけを数える (バッジ用)。 */
  countUnreadNotifications(projectId: string, userId: string): Promise<number>;
  /**
   * 参加している全プロジェクトの未読数を 1 回で数える (**未読があるものだけ**返す)。
   *
   * ヘッダとプロジェクト一覧のバッジ用。通知はプロジェクト単位なので、
   * プロジェクトごとに `countUnreadNotifications` を呼ぶと参加数だけ問い合わせが増える。
   * 「目に入る」ための表示が重くては本末転倒なので、1 本にまとめてある。
   */
  countUnreadByProject(userId: string): Promise<{ projectId: string; unread: number }[]>;
  /** 既読位置を進める。`at` を省略すると現在時刻。 */
  markNotificationsRead(projectId: string, userId: string, at?: string): Promise<void>;
}

/** 書誌メタデータの書き込み先の指定。どれか 1 つだけを使う。 */
export type MetadataKey =
  | { sourceId: string }
  | { sourceTitle: string }
  | { canvasId: string }
  | { iiifCanvasId: string }
  | { imageUrl: string };

/** 解決できた書き込み先と、いま入っている値 (保存形の JSON 文字列)。 */
export interface MetadataTarget {
  kind: 'source' | 'canvas';
  id: string;
  current: string | null;
}

/** 書き出しに載せる史料の情報。metadata は保存された JSON のまま。 */
export interface SourceExportInfo {
  id: string;
  title: string;
  sortOrder: number;
  metadata: string | null;
}

/**
 * 史料・コマの書誌メタデータ (migrations/0013_metadata.sql)。実装は d1/metadata.ts。
 * 形の検証は domain/metadata.ts。ここは読み書きだけ。
 */
export interface MetadataRepo {
  getSourceMetadata(sourceId: string): Promise<string | null>;
  getCanvasMetadata(canvasId: string): Promise<string | null>;
  /** 書き出し用。複数のコマの資料情報を 1 回で引く。 */
  getCanvasMetadataMany(canvasIds: string[]): Promise<Map<string, string | null>>;
  /** 書き出し用。史料の題・並び・資料情報を 1 回で引く。件数の集計はしない。 */
  listSourcesForExport(sourceIds: string[]): Promise<SourceExportInfo[]>;
  /**
   * キーを書き込み先に解決する。**プロジェクトの外は見ない。**
   * 返す配列は keys と同じ並び。見つからなければ null。
   */
  resolveMetadataTargets(projectId: string, keys: MetadataKey[]): Promise<(MetadataTarget | null)[]>;
  /**
   * まとめて書く。値が変わらない行は書かない (D1 の書き込み行数を使わないため)。
   * 実際に変わった件数を返す。
   */
  writeMetadata(
    writes: { kind: 'source' | 'canvas'; id: string; metadata: string | null }[],
  ): Promise<number>;
}

/**
 * 校異の確認のプロジェクト (workflow = 'koui') の進み具合と書き出し (docs/notes/koui-review.md)。
 * 状態は字そのものに持つ: 確かめた = fixed / rejected、直した = そのうち読みが auto_text と違うもの。
 * 日付は日本時間で切る (作業者は日本にいる)。
 */
export interface KouiSourceProgress {
  sourceId: string;
  title: string;
  pages: number;
  rows: number;
  checked: number;
  changed: number;
}
export interface KouiDayCount {
  /** 'YYYY-MM-DD' (日本時間) */
  day: string;
  userId: string | null;
  checked: number;
  changed: number;
}
export interface KouiWorker {
  userId: string;
  name: string;
  picture: string | null;
  checked: number;
  changed: number;
  lastAt: string;
}
export interface KouiProgress {
  sources: KouiSourceProgress[];
  /** 直近 `days` 日の、日 × 人の件数。 */
  daily: KouiDayCount[];
  workers: KouiWorker[];
  /**
   * 史料・コマの並びで最初の、未確認の行が残るコマ。全部済めば null。
   * `userId` を渡すと、その人が札を持つコマを先にし、他の人の札があるコマ (KOUI_CLAIM_MINUTES 以内) を飛ばす。
   */
  nextCanvasId: string | null;
  /** いま札を持っている人 (切れていない札だけ)。入口に「作業中」として出す。 */
  active: KouiClaim[];
}
/** 帖の画面の 1 頁。 */
/** 「次の頁」の行き先 (同じ帖の中で、いま開いている頁より後ろ)。 */
export interface KouiNextInVolume {
  /** 選んだ頁。同じ帖に残りが無ければ null。 */
  canvasId: string | null;
  label: string | null;
  /** すぐ隣の頁が使えず飛ばしたとき、その頁と理由 (claimed = 他の人が作業中、done = 確かめ済み)。 */
  skipped: { canvasId: string; label: string; reason: 'claimed' | 'done'; holderName: string } | null;
}

export interface KouiPageProgress {
  canvasId: string;
  label: string;
  imageUrl: string;
  thumbUrl: string | null;
  rows: number;
  checked: number;
  changed: number;
  /** コマの状態 (canvases.status)。札とは別もの: 札は「いま開いている人」、こちらは編集が入ったか */
  status: CanvasStatus;
  /** 切れていない札。無ければ null */
  claim: KouiClaim | null;
}
/** 頁の「作業中」の札 (migrations/0023)。 */
export interface KouiClaim {
  canvasId: string;
  userId: string;
  name: string;
  picture: string | null;
  claimedAt: string;
}
/** 札が切れるまでの分。頁を開いている間、画面は数分おきに札を書き直す。 */
export const KOUI_CLAIM_MINUTES = 30;
export interface KouiFix {
  page: string;
  sourceTitle: string;
  group: string;
  line: string;
  before: string;
  after: string;
  canvasId: string;
  updatedBy: string | null;
  updatedAt: string;
}
/** The viewer's own level in one project (migrations/0031). Counts are for the viewer only. */
export interface KouiMyLevel {
  bestChecked: number;
  level: number;
  hidden: boolean;
  character: 'sumi' | 'fude' | 'shu' | null;
}

/** A member shown on the project page. No counts: only the stage needed to draw the character. */
export interface KouiBuddyMember {
  userId: string;
  name: string;
  picture: string | null;
  stage: number;
  character: 'sumi' | 'fude' | 'shu' | null;
}

/** メールのログインリンクを送った回数。実装は d1/emailSends.ts */
export interface EmailSendsRepo {
  /** 回数がその日の上限未満なら 1 つ足して true を返す。上限なら何も変えず false を返す。 */
  takeEmailSendSlot(key: string, day: string, limit: number): Promise<boolean>;
  /** `beforeDay` より前の日の行を消す。 */
  pruneEmailSendCounts(beforeDay: string): Promise<void>;
}
export interface KouiRepo {
  /** Own level (high-water mark). A user who has not checked anything gets level 1 and 0 rows. */
  kouiMyLevel(projectId: string, userId: string): Promise<KouiMyLevel>;
  /**
   * Members to draw on the project page: current project members who have checked rows and did not
   * hide themselves. Ordered by name, never by count.
   */
  kouiBuddyMembers(projectId: string): Promise<KouiBuddyMember[]>;
  /** Own project-page settings. A field that is undefined is left as it is; character null clears it. */
  setKouiBuddy(
    projectId: string,
    userId: string,
    patch: { hidden?: boolean; character?: 'sumi' | 'fude' | 'shu' | null },
  ): Promise<void>;
  /** 読むのは確かめた行 (provenance の索引) とコマの表と札。書くのは札 (koui_claims) だけ。 */
  kouiProgress(projectId: string, days: number, userId?: string | null): Promise<KouiProgress>;
  /**
   * 頁の札を取る。他の人の切れていない札があれば取らずにその札を返す (`force` なら奪う)。
   * 戻り値の `mine` が true なら自分の札。
   */
  claimKouiPage(
    canvasId: string,
    projectId: string,
    userId: string,
    force: boolean,
  ): Promise<{ mine: boolean; holder: KouiClaim }>;
  /**
   * 「続きから始める」: 次の空いている頁を選び、札を取ってからその ID を返す。全部済めば null。
   * `sourceId` を渡すと、その帖の中だけで選ぶ (帖の画面の「この帖の続きから」)。
   */
  startNextKouiPage(projectId: string, userId: string, sourceId?: string | null): Promise<string | null>;
  /**
   * 同じ帖で、`afterCanvasId` の次の頁を選ぶ。すぐ隣が空いていて未確認ならそれ。
   * 他の人が作業中・確かめ済みなら、その後ろで最初に空いている頁 (`skipped` に隣の頁と理由)。
   * `claim` が true なら札を取る (取り損ねたら次の候補へ)。false は札を取らない下見。
   */
  nextKouiPageInVolume(
    projectId: string,
    userId: string,
    afterCanvasId: string,
    claim: boolean,
  ): Promise<KouiNextInVolume | null>;
  /** 帖の画面: 頁ごとの行数・確かめた行・直した行と、いまの札。 */
  kouiSourcePages(sourceId: string): Promise<KouiPageProgress[]>;
  /** 自分の札を外す (他の人の札は外さない)。 */
  releaseKouiPage(canvasId: string, userId: string): Promise<void>;
  /** 直しの表 (koui-apparatus data/transcription_fixes.tsv) の形に並べる、読みを変えた行。 */
  kouiFixes(projectId: string): Promise<KouiFix[]>;
}

// ---------- place-point review (workflow 'geo', migrations/0037, docs/design/geo-review.md) ----------

export interface GeoCandidate {
  n: number;
  body: string;
  dict: string;
  id: string;
  lat: number;
  lon: number;
  from_point_km: number | null;
}
/** One import row (the JSONL line, camelCased). */
export interface GeoItemInput {
  itemKey: string;
  grp: string;
  seq: number;
  name: string;
  detail: string | null;
  terms: string[];
  cLat: number | null;
  cLon: number | null;
  candidates: GeoCandidate[];
  autoStatus: string | null;
  autoLat: number | null;
  autoLon: number | null;
  autoSource: string | null;
}
export interface GeoItem extends GeoItemInput {
  id: string;
  projectId: string;
  lat: number | null;
  lon: number | null;
  source: string | null;
  site: string | null;
  note: string | null;
  provenance: 'imported' | 'fixed';
  revision: number;
  updatedBy: string | null;
  updatedAt: string | null;
}
export interface GeoClaim {
  itemId: string;
  userId: string;
  name: string;
  picture: string | null;
  claimedAt: string;
}
/** Light row for the entry-page counts. */
export interface GeoProgressRow {
  grp: string;
  autoStatus: string | null;
  provenance: 'imported' | 'fixed';
  lat: number | null;
  lon: number | null;
  source: string | null;
  autoLat: number | null;
  autoLon: number | null;
  autoSource: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
}
export interface GeoGroupCount {
  grp: string;
  total: number;
  checked: number;
  asIs: number;
  changed: number;
  noPoint: number;
}
export interface GeoProgress {
  total: number;
  checked: number;
  /** checked, point equals what the script chose */
  asIs: number;
  /** checked, point differs from what the script chose */
  changed: number;
  /** checked, no point */
  noPoint: number;
  /** checked today by anyone (Japan time) */
  today: number;
  mine: { today: number; week: number; total: number };
  users: { userId: string; today: number; week: number; total: number }[];
  groups: GeoGroupCount[];
}
export const GEO_CLAIM_MINUTES = 30;
export interface GeoValuesToSave {
  lat: number | null;
  lon: number | null;
  source: string | null;
  site: string | null;
  note: string | null;
  provenance: 'imported' | 'fixed';
}
export interface GeoRepo {
  /** Upsert by item_key. Rows already 'fixed' keep lat/lon/source/site/note; auto_* and candidates are refreshed. */
  importGeoItems(projectId: string, rows: GeoItemInput[]): Promise<{ inserted: number; updated: number; keptFixed: number }>;
  listGeoItems(projectId: string, filter?: { status?: string | null; grp?: string | null }): Promise<GeoItem[]>;
  findGeoItem(id: string): Promise<GeoItem | null>;
  /** Writes only if the stored revision equals `expectRevision`; otherwise nothing is written and the current row is returned. */
  saveGeoItem(
    id: string,
    expectRevision: number,
    values: GeoValuesToSave,
    userId: string,
  ): Promise<{ ok: true; item: GeoItem } | { ok: false; item: GeoItem }>;
  /** Take the claim in one statement; refused (mine = false) while another user's claim is live. */
  claimGeoItem(itemId: string, projectId: string, userId: string): Promise<{ mine: boolean; holder: GeoClaim }>;
  releaseGeoItem(itemId: string, userId: string): Promise<void>;
  /** Volume -> seq order within the status filter; picks and claims the next free 'imported' item. Null when none. */
  startNextGeoItem(projectId: string, userId: string, status?: string | null, grp?: string | null): Promise<string | null>;
  geoClaimOf(itemId: string): Promise<GeoClaim | null>;
  geoProgressRows(projectId: string): Promise<GeoProgressRow[]>;
}

/**
 * プロジェクトの連携用キー (d1/projectKeys.ts)。人ではなくプロジェクトに付き、
 * そのプロジェクトを閲覧者として読むことだけができる (lib/api.ts の withProjectRead)。
 */
export interface ProjectKeysRepo {
  /** キーのハッシュから、どのプロジェクトのキーかを引く。無ければ null。 */
  findProjectApiKeyByHash(hash: string): Promise<{ id: string; projectId: string; lastUsedAt: string | null } | null>;
  /** 最終利用の日時を記録する。書き込みを減らすため、前回から 1 時間たっていなければ書かない。 */
  touchProjectApiKey(id: string, lastUsedAt: string | null): Promise<void>;
  createProjectApiKey(
    projectId: string,
    createdBy: string,
    name: string,
    prefix: string,
    hash: string,
  ): Promise<ProjectApiKeyRow>;
  listProjectApiKeys(projectId: string): Promise<ProjectApiKeyRow[]>;
  deleteProjectApiKey(projectId: string, id: string): Promise<void>;
}

/** Free annotation ("note", migration 0032): rect or polygon + body + metadata + tags. Coordinates are image pixels. */
export interface NoteAnnotation {
  id: string;
  canvasId: string;
  projectId: string;
  shape: NoteShape;
  /** Polygon only (null for rect). 4 points are TL -> BL -> BR -> TR. May be non-integer. */
  points: NotePoint[] | null;
  /** Bounding box [x1, y1, x2, y2]; the rect itself for rect notes. */
  b: BBox;
  body: string;
  bodyFormat: 'plain' | 'html';
  metadata: NoteMetadataItem[];
  tags: string[];
  provenance: Provenance;
  /** Original id for imported rows (e.g. the anno annotation id). */
  sourceRef: string | null;
  /** Import batch id, for rolling an import back. */
  importBatch: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedBy: string | null;
  updatedAt: string;
}

export interface NoteUpdate {
  shape?: NoteShape;
  points?: NotePoint[];
  b?: BBox;
  body?: string;
  bodyFormat?: 'plain' | 'html';
  metadata?: NoteMetadataItem[];
  tags?: string[];
  provenance?: Provenance;
}

/** One note with what the legacy anno-compatible API needs (GET /api/annotations). */
export interface LegacyNoteRow {
  note: NoteAnnotation;
  /** sources.source_url of the note's source (the manifest URL). */
  manifestUrl: string;
  /** canvases.iiif_canvas_id (never null here: canvases without one cannot be matched). */
  iiifCanvasId: string;
  width: number;
  height: number;
  iiifWidth: number | null;
  iiifHeight: number | null;
}

export interface NotesRepo {
  /**
   * Notes in projects the user owns, with their manifest URL and canvas id, for the anno-compatible read API.
   * `manifestUrls` null = all manifests; `iiifCanvasId` narrows to one canvas. Ordered by manifest, canvas, y1, x1.
   * Remove together with /api/annotations once kojima moves to /api/v1.
   */
  listNotesForLegacyApi(
    userId: string,
    opts: { manifestUrls?: string[] | null; iiifCanvasId?: string | null },
  ): Promise<LegacyNoteRow[]>;
  /** Notes of one canvas, ordered by y1, x1. */
  listNotes(canvasId: string): Promise<NoteAnnotation[]>;
  listNotesByCanvases(canvasIds: string[]): Promise<Map<string, NoteAnnotation[]>>;
  findNote(id: string): Promise<NoteAnnotation | null>;
  /** Throws if the geometry is invalid (see normalizeNoteGeometry). */
  createNote(canvasId: string, projectId: string, input: NoteInput, userId: string): Promise<NoteAnnotation>;
  /**
   * null if the note does not exist. Otherwise `{ before, after }`; when nothing actually changes nothing is
   * written and `after` is the same row as `before` (updated_by / updated_at untouched).
   */
  updateNote(id: string, patch: NoteUpdate, userId: string): Promise<{ before: NoteAnnotation; after: NoteAnnotation } | null>;
  deleteNote(id: string): Promise<boolean>;
  /** Chunked insert. Keeps createdAt/updatedAt/createdBy/updatedBy of each input when given. Returns the count. */
  bulkInsertNotes(
    canvasId: string,
    projectId: string,
    inputs: NoteInput[],
    userId: string,
    opts?: { importBatch?: string },
  ): Promise<number>;
  /** Returns the number of deleted notes. */
  deleteNotesByImportBatch(batch: string): Promise<number>;
}

/** One person's visits to one canvas (canvas_views, migration 0041). */
export interface CanvasView {
  canvasId: string;
  canvasLabel: string;
  userId: string;
  userName: string;
  firstAt: string;
  lastAt: string;
  /** Number of times the canvas was opened. */
  n: number;
}

export interface ViewsRepo {
  recordCanvasView(projectId: string, canvasId: string, userId: string): Promise<void>;
  /** Ordered by canvas, then person. */
  listCanvasViews(projectId: string, limit: number, offset: number): Promise<CanvasView[]>;
}

export interface Repository
  extends UsersRepo,
    ProjectKeysRepo,
    ProjectsRepo,
    SourcesRepo,
    CanvasesRepo,
    AnnotationsRepo,
    ActivityRepo,
    SearchRepo,
    ReviewRepo,
    SnapshotRepo,
    TextsRepo,
    SocialRepo,
    NotificationsRepo,
    MetadataRepo,
    KouiRepo,
    GeoRepo,
    NotesRepo,
    ViewsRepo,
    EmailSendsRepo,
    AdminRepo {}
