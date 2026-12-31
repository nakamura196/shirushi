'use client';

/**
 * コマの編集画面。文字と花押の矩形・ラベルを直す。
 *
 * 保存は 1 件ずつ /api/v1 を叩く。SQL に戻したので「1 文字 = 1 行」であり、
 * 別々の文字を直している限り 2 人が同じコマを開いていても衝突しない。
 *
 * リアルタイム push は D1 に無いので、revision をポーリングして
 * 他の人の編集を検知する (yoyaku-board の /api/revision と同じ考え方)。
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { useRecordView } from '@/editor/useRecordView';
import { CanvasStage, type Selection, type StageApi, type Tool } from '@/editor/CanvasStage';
import { useInference } from '@/inference/useInference';
import type { OverlayLabels } from '@/editor/InferenceOverlay';
import { charRunFrom, regionRunFrom, type InferenceRun } from '@/editor/inferenceRun';
import {
  clearImageCache,
  displayImageUrl,
  isLargeImage,
  loadBitmapForCanvas,
  loadRegionForCanvas,
} from '@/inference/image';
import {
  DETECTORS,
  KAO_DETECTORS,
  RECOGNIZERS,
  loadSettings,
  proxiedImageUrl,
  saveSettings,
} from '@/inference/config';
import type { CharPred } from '@/inference/types';
import { api, ApiError, hotApi } from '@/lib/client';
import { ShapeCrop } from '@/components/ShapeCrop';
import { Link, useRouter } from '@/i18n/routing';
import { useSearchParams } from 'next/navigation';
import { parseTool, withTool } from '@/editor/toolParam';
import { HistoryPanel, type HistoryLabels } from '@/components/HistoryPanel';
import { MetadataPanel, type MetadataLabels, type MetadataPanelEditing } from '@/components/MetadataPanel';
import {
  BulkCharFields,
  charAttrsUndoStep,
  SingleCharFields,
  SingleKaoFields,
  type CharFieldsLabels,
} from '@/components/CharFieldsEditor';
import type { FieldDef } from '@/domain/fields';
import { SnapshotsPanel, type SnapshotLabels } from '@/components/SnapshotsPanel';
import { SocialPanel, type SocialLabels } from '@/components/SocialPanel';
import { useUndoStack } from '@/editor/useUndoStack';
import type { UndoStep } from '@/editor/undoStack';
import { ImageAdjust, type ImageAdjustLabels } from '@/editor/ImageAdjust';
import { ViewMenu } from '@/editor/ViewMenu';
import { paddedBox } from '@/editor/useImageView';
import { cssFilterOf, isDefaultAdjust, loadImageAdjust, saveImageAdjust } from '@/editor/imageAdjustSettings';
import { AnnotationListPanel, type AnnotationListLabels } from '@/editor/AnnotationListPanel';
import { NotePanel, type NoteLabels } from '@/editor/NotePanel';
import { useNotes } from '@/editor/useNotes';
import { isUnchecked, nextUnchecked, reviewOrder } from '@/editor/reviewOrder';
import { ConfirmSlot } from '@/editor/ConfirmSlot';
import { PANEL_DEFAULT, readPanelWidth, setPanelWidth, subscribePanelWidth } from '@/editor/panelWidth';
import { readWideView, readWideViewServer, setWideView, subscribeWideView } from '@/editor/wideView';
import { classOf, reasonsFor, type ResolvedTask } from '@/domain/task';
import type { BBox, Canvas, CanvasStatus, CharAnnotation, KaoAnnotation } from '@/storage/types';

/**
 * 「使い方」の欄を開いているか、をブラウザに覚えさせるキー。
 *
 * 初めての人には見えている必要があるので **既定は開く**。ただし毎回同じ
 * 4 手順が右の欄を占め続けるのは、慣れた人には邪魔になる。一度閉じたら
 * 次にこの画面を開いたときも閉じたままにする。
 */
const HOWTO_KEY = 'shiryo-studio:editor-howto';

/** 右の列のタブ */
type PanelTab = 'list' | 'comments' | 'history' | 'source';

export interface EditorLabels {
  back: string;
  /** aria-label of the breadcrumb (project › source) */
  breadcrumb: string;
  guidelines: string;
  panelResize: string;
  wideOn: string;
  wideOff: string;
  wideHint: string;
  moreTools: string;
  lessTools: string;
  panelOpen: string;
  panelClose: string;
  tabList: string;
  tabComments: string;
  tabHistory: string;
  tabSource: string;
  boxHistory: string;
  photoHistory: string;
  allChecked: string;
  goNextToCheck: string;
  noMoreToCheck: string;
  rejectKeyHint: string;
  prevCanvas: string;
  nextCanvas: string;
  detect: string;
  /** Shown instead of the detect buttons when the image is too large for whole-image models. */
  largeHint: string;
  detecting: string;
  /** 機械が付けた文字をまとめて消すボタン */
  clearAuto: string;
  /** その確認。{n} に消える件数が入る */
  clearAutoConfirm: string;
  loadingModel: string;
  toolSelect: string;
  toolChar: string;
  toolKao: string;
  toolPan: string;
  layerChars: string;
  layerKaos: string;
  layerLabels: string;
  layerGrid: string;
  showCrops: string;
  showReadings: string;
  charPanel: string;
  reading: string;
  readingKeys: string;
  candidates: string;
  recognizing: string;
  overlay: OverlayLabels;
  candidatesNote: string;
  deleteBox: string;
  kaoPanel: string;
  /** 枠を動かさずに「これで正しい」と確定するボタン（と、その説明）。 */
  confirmBox: string;
  confirmBoxHint: string;
  confirmedBox: string;
  confirmedBoxHint: string;
  /** 複数クラスのプロジェクトで、注記一覧の各行の頭に付ける印（ja「枠」）。 */
  regionMark: string;
  person: string;
  personPlaceholder: string;
  notKao: string;
  rejectNote: string;
  /** 却下中の理由をもう一度押すとやめられる、という案内 */
  rejectUndo: string;
  /** 却下をやめるボタンの文字 */
  rejectUndoAction: string;
  /**
   * 複数クラスのプロジェクトでの却下の見出し。`{cls}` に選んだ枠のクラス名が入る。
   * クラスが 1 つ（= 未設定）のプロジェクトでは `notKao` をそのまま使う。
   */
  notRegionTemplate: string;
  /** クラス選択の見出しと補足 (migrations/0016)。複数クラスのときだけ出る。 */
  regionClass: string;
  regionClassHint: string;
  /** 設定に無いクラス名が入っている枠に出す注意書き。`{value}` にその値が入る。 */
  regionClassUnknown: string;
  regionClassFree: string;
  /** 注記の一覧で、値が空の領域に出す文字列（page.tsx が出し分ける） */
  regionUnnamed: string;
  /** 領域の層の呼び名 (「花押」など)。プロジェクトごとに変えられる (migrations/0015)。 */
  objectLabel: string;
  deleteEntirely: string;
  readingOrder: string;
  lastInference: string;
  detectKao: string;
  detectingKao: string;
  kaoModelDownload: string;
  kaoNote: string;
  readOnly: string;
  changed: string;
  reload: string;
  detector: string;
  modelDownload: string;
  cached: string;
  detectorKomonjo: string;
  detectorCodh: string;
  /** kaos 層 (花押/物体) の検出モデル選択。ラベルは「探すもの」等、履歴書きせず読める言葉。 */
  kaoDetector: string;
  detectorKao: string;
  detectorFace: string;
  galleryLink: string;
  groupTool: string;
  groupView: string;
  /** 「表示 ▾」メニューのボタンの文字 */
  viewMenu: string;
  /** 2 画面のときの小さい側 (写真全体) の見出し */
  wholePhoto: string;
  groupAuto: string;
  countSummary: string;
  hintSelect: string;
  hintChar: string;
  hintKao: string;
  hintPan: string;
  hintReadOnly: string;
  howTo: string;
  howToSteps: string[];
  keys: string;
  keyRows: [string, string][];
  provenance: Record<string, string>;
  confidence: string;
  charCount: string;
  /** 1 操作ずつの取り消し / やり直し (C1)。ReviewLabels.undo (推論の一括取り消し) とは別物。 */
  undoStep: string;
  redoStep: string;
  /** ロック中の注記を動かす・消そうとした時のエラー文言 (C5) */
  lockedCannotEdit: string;
  imageAdjust: ImageAdjustLabels;
  annotationList: AnnotationListLabels;
  review: ReviewLabels;
  historyLabels: HistoryLabels;
  metadataLabels: MetadataLabels;
  snapshotLabels: SnapshotLabels;
  social: SocialLabels;
}

/** レビュー・ワークフローの文言 (docs/COLLABORATION.md §2)。 */
export interface ReviewLabels {
  status: string;
  untouched: string;
  in_progress: string;
  needs_review: string;
  approved: string;
  submit: string;
  submitHint: string;
  withdraw: string;
  approve: string;
  unapprove: string;
  unapproveReason: string;
  cancel: string;
  notReviewer: string;
  undo: string;
  undoHint: string;
  undoUnavailable: string;
  dismiss: string;
}

const btn =
  'rounded-md border border-neutral-300 px-2.5 py-1 text-sm hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800';

/**
 * 領域のクラスを選ぶボタン列 (migrations/0016)。
 *
 * ツールバーでは「これから描く枠のクラス」、右パネルでは「選んだ枠のクラス」を選ぶ。
 * **色の四角とクラス名を必ず一緒に出す。** 色だけでは何色が何かを覚えていないと読めず、
 * 名前だけでは画像の上の枠とどう対応するのかが分からない
 * (2026-09 の使いやすさ評価 §3 の「表示文字だけで意味が分かるか」)。
 * ショートカットのキーは、割り当てがある時だけ名前の後ろに小さく添える。
 */
function RegionClassPicker({
  classes,
  value,
  disabled,
  onPick,
}: {
  classes: ResolvedTask['classes'];
  value: string;
  disabled?: boolean;
  onPick: (id: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      {classes.map((c) => {
        const on = c.id === value;
        return (
          <button
            key={c.id}
            type="button"
            disabled={disabled}
            aria-pressed={on}
            onClick={() => onPick(c.id)}
            className={`flex items-center gap-1.5 rounded-md border px-2 py-1 text-sm disabled:opacity-40 ${
              on
                ? 'border-neutral-900 bg-neutral-100 font-medium dark:border-neutral-100 dark:bg-neutral-800'
                : 'border-neutral-300 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800'
            }`}
          >
            <span
              aria-hidden
              className="inline-block h-3 w-3 shrink-0 rounded-sm border border-black/20"
              style={{ background: c.color ?? 'var(--color-anno-kao)' }}
            />
            {c.name}
            {c.key && <span className="font-mono text-xs text-neutral-500">{c.key}</span>}
          </button>
        );
      })}
    </div>
  );
}
const btnOn = 'bg-brand-700 text-white border-brand-700 hover:bg-brand-600 dark:hover:bg-brand-600';

const STATUS_STYLE: Record<CanvasStatus, string> = {
  untouched: 'border-neutral-300 text-neutral-500 dark:border-neutral-700',
  in_progress: 'border-neutral-300 text-neutral-700 dark:border-neutral-700 dark:text-neutral-300',
  needs_review: 'border-amber-500 text-amber-700 dark:text-amber-300',
  approved: 'border-green-600 text-green-700 dark:text-green-400',
};

function StatusBadge({ status, labels }: { status: CanvasStatus; labels: ReviewLabels }) {
  return (
    <span className={`rounded-full border px-2 py-0.5 text-xs ${STATUS_STYLE[status]}`}>
      {status === 'approved' && '✓ '}
      {labels[status]}
    </span>
  );
}

/**
 * 段階を動かすボタン群。
 *
 * **editor に見えるのは「確認を依頼」まで。** 承認と差し戻しは reviewer 以上にしか
 * 出さない。サーバ側でも同じ判定をしている (api/v1/canvases/[id]/route.ts) ので、
 * ここは表示の都合であってセキュリティ境界ではない。
 */
function ReviewControls({
  status,
  canReview,
  labels,
  onMove,
}: {
  status: CanvasStatus;
  canReview: boolean;
  labels: ReviewLabels;
  onMove: (next: CanvasStatus, reason?: string) => void;
}) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const canReturn = status === 'needs_review' || status === 'approved';

  return (
    <div className="flex flex-wrap items-center gap-2">
      <StatusBadge status={status} labels={labels} />

      {status !== 'needs_review' && status !== 'approved' && (
        <button
          type="button"
          onClick={() => onMove('needs_review')}
          className={btn}
          title={labels.submitHint}
        >
          {labels.submit}
        </button>
      )}

      {status === 'needs_review' && !canReview && (
        <button type="button" onClick={() => onMove('in_progress')} className={btn}>
          {labels.withdraw}
        </button>
      )}

      {canReview && status !== 'approved' && !asking && (
        <button
          type="button"
          onClick={() => onMove('approved')}
          className="rounded-md border border-green-600 px-2.5 py-1 text-sm text-green-700 hover:bg-green-50 dark:text-green-400 dark:hover:bg-green-950"
        >
          {labels.approve}
        </button>
      )}

      {/* 差し戻しは確認待ちからも承認済みからもできる。以前は承認済みの時だけ出していたため、
          戻したいだけのレビュアが先に「承認する」を押す必要があった (ペルソナ評価 S-13)。
          理由を書ける。理由は activity に残り、次に開いた人が読む。 */}
      {canReview && canReturn && !asking && (
        <button type="button" onClick={() => setAsking(true)} className={btn}>
          {labels.unapprove}
        </button>
      )}

      {canReview && canReturn && asking && (
        <>
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={labels.unapproveReason}
            className="w-56 rounded-md border border-neutral-300 px-2 py-1 text-sm dark:border-neutral-700 dark:bg-neutral-900 rail:w-full"
          />
          <button
            type="button"
            onClick={() => {
              onMove('in_progress', reason);
              setAsking(false);
              setReason('');
            }}
            className={btn}
          >
            {labels.unapprove}
          </button>
          <button
            type="button"
            onClick={() => {
              setAsking(false);
              setReason('');
            }}
            className="text-sm text-neutral-500 hover:underline"
          >
            {labels.cancel}
          </button>
        </>
      )}
    </div>
  );
}

export function EditorClient({
  canvas,
  prev,
  next,
  nextToCheck,
  projectId,
  projectTitle,
  sourceTitle,
  hasGuidelines,
  initialChars,
  initialKaos,
  readOnly,
  canReview,
  focus,
  task,
  labels,
  metadataEditing,
  charFields,
  notesUi,
}: {
  canvas: Canvas;
  /** 同じ史料の前後のコマ。一覧へ戻らずに送るための導線 (絞り込みは引き継ぐ) */
  prev: { href: string; label: string } | null;
  next: { href: string; label: string } | null;
  /**
   * 同じ史料で、まだ見ていない枠が残っている次の写真 (末尾まで無ければ先頭から探す)。
   * 写真の枠を見終えたあとの Enter で移る先。
   */
  nextToCheck: { href: string; label: string } | null;
  projectId: string;
  projectTitle: string;
  /** Empty when the source is gone; the breadcrumb then stops at the project. */
  sourceTitle: string;
  hasGuidelines: boolean;
  initialChars: CharAnnotation[];
  initialKaos: KaoAnnotation[];
  readOnly: boolean;
  /** 承認・差し戻しができるか (reviewer 以上)。editor は申告までしかできない */
  canReview: boolean;
  /** 検索結果から開いた時に最初に選ぶ注記 (?char=... / ?kao=...) */
  focus?: { kind: 'char' | 'kao'; id: string } | null;
  /**
   * プロジェクトのタスク定義 (migrations/0016)。サーバで解決済みの素のデータ。
   * 使う層・領域のクラス一覧・使う検出器がここから決まる。
   * 何も設定していないプロジェクトでは「両方の層 / クラス 1 つ / ブラウザ任せの検出器」になり、
   * この画面の挙動は 0016 の前と変わらない。
   */
  task: ResolvedTask;
  labels: EditorLabels;
  /** 資料情報の編集と項目定義 (migrations/0018)。components/MetadataPanel.tsx */
  metadataEditing?: MetadataPanelEditing;
  /** 1 字ごとの項目の定義と文言 (migrations/0021)。components/CharFieldsEditor.tsx */
  charFields?: { defs: FieldDef[]; lang: 'ja' | 'en'; labels: CharFieldsLabels; regionDefs?: FieldDef[] };
  /**
   * 自由注記の層 (notes, migrations/0032)。文言と、項目名の候補にする `fields.note`。
   * 渡さなければ注記の層は出ない。
   */
  notesUi?: { labels: NoteLabels; defs: FieldDef[]; lang: 'ja' | 'en' };
}) {
  const sourceHref = sourceTitle ? `/projects/${projectId}/sources/${canvas.sourceId}` : `/projects/${projectId}`;
  const [chars, setChars] = useState(initialChars);
  const [kaos, setKaos] = useState(initialKaos);
  // 一覧で Cmd/Ctrl/Shift+クリックして選んだ字 (まとめて項目を入れる用)。画像上では選べない。
  const [multiIds, setMultiIds] = useState<ReadonlySet<string>>(new Set());
  /**
   * 直前の破壊的操作を取り消すための控え。
   * `id` が null なら「操作はしたが控えが取れなかった」= 戻せない。
   * この 2 つを区別しないと、取り消せない時に何も出ないまま黙って終わる。
   */
  const [undo, setUndo] = useState<{ id: string | null } | null>(null);
  const [status, setStatus] = useState(canvas.status);
  const [revision, setRevision] = useState(canvas.revision);
  const [staleFrom, setStaleFrom] = useState<number | null>(null);

  // 道具はコマを移っても保つ。URL の ?tool= を初期値にし、変えたら URL にも書く
  // (前へ/次へのリンクと , . キーの移動先にも付ける)。許されない道具 (読み取り専用・層が無い) は select。
  const urlTool = parseTool(useSearchParams().get('tool'));
  const [tool, setToolState] = useState<Tool>(() => {
    if (!urlTool) return 'select';
    if (readOnly && urlTool !== 'pan') return 'select';
    if (urlTool === 'char' && !task.layers.chars) return 'select';
    if (urlTool === 'kao' && !task.layers.regions) return 'select';
    return urlTool;
  });
  const setTool = useCallback((t: Tool) => {
    setToolState(t);
    const u = new URL(window.location.href);
    if (t === 'select') u.searchParams.delete('tool');
    else u.searchParams.set('tool', t);
    window.history.replaceState(window.history.state, '', u);
  }, []);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [showChars, setShowChars] = useState(true);
  const [showKaos, setShowKaos] = useState(true);
  const [showNotes, setShowNotes] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  // 方眼は既定 off。常時出すと画像が読みにくくなるので、要る時だけ出す。
  const [showGrid, setShowGrid] = useState(false);
  // 読み順に切り出しを並べるか。既定は on（照合が主な作業なので）
  const [showCrops, setShowCrops] = useState(true);
  /**
   * 推論の設定。**プロジェクトが検出器を決めていれば、それが初期値になる**
   * (migrations/0016)。以前はブラウザの `localStorage` だけが持っていたので、
   * 別の端末で開くと「探すもの」が花押に戻り、顔プロジェクトで花押モデルを
   * 走らせてしまう事故が起こり得た (docs/TODO.md F 節)。
   *
   * セレクトはそのまま残してあり、その場で変えれば `localStorage` に覚える。
   * ただし**次にこのプロジェクトを開いた時はプロジェクトの指定が再び勝つ** —
   * プロジェクトの指定は「このプロジェクトではこれを使う」という宣言なので、
   * 端末ごとの覚えより強くないと、上の事故を防げない。
   */
  const [settings, setSettings] = useState(() => {
    const s = loadSettings();
    return {
      ...s,
      detectorId: task.detectors.char ?? s.detectorId,
      kaoDetectorId: task.detectors.region ?? s.kaoDetectorId,
    };
  });
  // プロジェクトが検出モデルを決めているなら、そのモデルだけを選べるようにする。
  // 決めていなければ全部から選べる (ペルソナ再点検 2026-09-17 の指摘 3)。
  const kaoDetectorOptions = task.detectors.region
    ? KAO_DETECTORS.filter((d) => d.id === task.detectors.region)
    : KAO_DETECTORS;
  // 花押の注記 (草名・影字) は、花押の検出モデルを使う時だけ出す (同 指摘 2)。
  const usesKaoDetector = kaoDetectorOptions.some((d) => d.id === 'kao');
  const [cands, setCands] = useState<CharPred | null>(null);
  const [candBusy, setCandBusy] = useState(false);
  const [draft, setDraft] = useState('');
  const [person, setPerson] = useState('');
  /**
   * これから描く枠に付けるクラス (migrations/0016)。複数クラスのプロジェクトだけで使う。
   * 既定は 1 番目のクラス。CVAT の「現在のラベル」と同じ役目。
   */
  const [drawClassId, setDrawClassId] = useState(task.classes[0].id);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [kaoImageReady, setKaoImageReady] = useState(false);
  const [kaoFound, setKaoFound] = useState<{ b: BBox; s: number }[] | null>(null);
  const [kaoRunning, setKaoRunning] = useState(false);

  // C1: 1 操作ずつの取り消し / やり直し。逆操作を組み立てて既存の /api/v1 を呼び直すだけで、
  // 新しい保存の仕組みは足さない (docs/editor/undoStack.ts)。
  const undoStack = useUndoStack(50);
  // C4: 表示だけの明るさ・コントラスト。ブラウザごとに覚える。
  const [adjust, setAdjust] = useState(loadImageAdjust);
  // C5: 一覧サイドバーの「隠す」「ロック」。この画面だけの一時的な状態 (保存しない)。
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(new Set());
  const [lockedIds, setLockedIds] = useState<ReadonlySet<string>>(new Set());

  const stage = useRef<StageApi | null>(null);
  // キー操作の effect から最新の領域一覧を読むための控え (commitPersonFor 参照)。
  // 描画中に書くと React の規則 (react-hooks/refs) に反するので effect で入れる。
  const kaosRef = useRef(kaos);
  useEffect(() => {
    kaosRef.current = kaos;
  }, [kaos]);
  const router = useRouter();
  /*
   * 領域の自動検出を出すか。種類を設定したプロジェクト (migrations/0016) で使うモデルを
   * 決めていなければ出さない — 手元の検出器 (花押・顔) はその種類を出さないので、押すと
   * 関係のない枠が入る。枠を別の所で出して取り込む使い方 (IMPORT_FORMAT.md) もある。
   */
  const showRegionDetect =
    task.layers.regions && KAO_DETECTORS.length > 0 && !(task.multiClass && !task.detectors.region);
  // 文字の層も領域の自動検出も使わないなら、推論ワーカを起こさない (モデルを取りに行かない)。
  const { state, segment, recognizeBoxes, detectKao, kaoDetector, reset: resetInference } = useInference(
    settings,
    task.layers.chars || showRegionDetect,
  );

  useEffect(() => () => clearImageCache(), []);

  const onImageLoad = useRecordView(canvas.id, !readOnly);

  // コマを切り替えたら、前のコマの取り消し履歴・隠す/ロックは引き継がない。
  // 別のコマの注記 id を指す取り消し操作が残っていても意味が無い (docs/PARALLEL_WORK.md の
  // 「コマ単位」という単位と揃える)。effect ではなく描画中に直す
  // (このファイルの `prevSelKey` と同じ作法。effect だと 1 フレーム古い履歴のまま描かれる)。
  const [prevCanvasId, setPrevCanvasId] = useState(canvas.id);
  if (prevCanvasId !== canvas.id) {
    setPrevCanvasId(canvas.id);
    undoStack.clear();
    setMultiIds(new Set());
    setHiddenIds(new Set());
    setLockedIds(new Set());
  }

  const toggleHide = useCallback((sel: Selection) => {
    setHiddenIds((s) => {
      const next = new Set(s);
      if (next.has(sel.id)) next.delete(sel.id);
      else next.add(sel.id);
      return next;
    });
  }, []);

  const toggleLock = useCallback((sel: Selection) => {
    setLockedIds((s) => {
      const next = new Set(s);
      if (next.has(sel.id)) next.delete(sel.id);
      else next.add(sel.id);
      return next;
    });
  }, []);

  // 覚えた開閉は、描画中ではなく DOM が出来た直後に反映する。描画中に
  // localStorage を読むと、サーバが返した HTML と食い違ってしまう。
  // 枠を選ぶたびにこの欄は出入りするので、useEffect ではなく ref で毎回読む。
  const howToRef = useCallback((el: HTMLDetailsElement | null) => {
    if (!el) return;
    try {
      el.open = localStorage.getItem(HOWTO_KEY) !== 'closed';
    } catch {
      // 読めない設定のブラウザでも、既定（開く）のままで動けばよい。
    }
  }, []);

  // 右の列の幅 (PANEL_WIDTHS の添字)。
  const panelW = useSyncExternalStore(subscribePanelWidth, readPanelWidth, () => PANEL_DEFAULT);
  // 「画像を広く」: 見出しと操作の帯をたたむ (src/editor/wideView.ts)
  const wide = useSyncExternalStore(subscribeWideView, readWideView, readWideViewServer);
  // 切り替えると写真の場所の高さが変わるので、写真を合わせ直す。舞台は大きさの変化では
  // 合わせ直さない (作業中の拡大を保つため) ので、ここで明示的に呼ぶ。初回の描画では呼ばない。
  const wideSeen = useRef(wide);
  useEffect(() => {
    if (wideSeen.current === wide) return;
    wideSeen.current = wide;
    const id = requestAnimationFrame(() => stage.current?.fit());
    return () => cancelAnimationFrame(id);
  }, [wide]);
  const [panelTab, setPanelTab] = useState<PanelTab>('list');
  /*
   * スマホ (md 未満) の表示 (2026-11-15)。
   * 狭い画面では帯が 4〜5 段に折れて写真が見えなくなっていたので、帯は
   * 「戻る・前後のコマ・取り消し・道具」だけにし、件数・段階・表示・自動検出は「⋯」の中に入れる。
   * 右の列は写真の下に高さを決めて置き、たためるようにする。md 以上の表示は変えない。
   */
  const [mobileMore, setMobileMore] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(true);
  // 枠を選んだら欄を開く。たたんだまま選ぶと、直す欄が見えない。
  const [sheetSel, setSheetSel] = useState(selection);
  if (sheetSel !== selection) {
    setSheetSel(selection);
    if (selection) setSheetOpen(true);
  }
  // スマホでだけ隠すもの。「⋯」で開いている間は出す。
  // 開いたときは改行 (下の order-1 の span) の後ろへ回す。1 段目に割り込むとコマの名前が潰れる。
  const mHide = mobileMore ? 'max-md:order-2' : 'max-md:hidden';

  const rememberHowTo = useCallback((open: boolean) => {
    try {
      localStorage.setItem(HOWTO_KEY, open ? 'open' : 'closed');
    } catch {
      // 覚えられなくても、その場の開閉は効く。
    }
  }, []);

  // Very large IIIF images are shown as a scaled-down whole image (see inference/image.ts).
  const shownUrl = useMemo(
    () => displayImageUrl(canvas.imageUrl, canvas),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the size fields matter
    [canvas.imageUrl, canvas.width, canvas.height, canvas.iiifWidth, canvas.iiifHeight],
  );
  const large = isLargeImage(canvas);
  const fallbackUrl = useMemo(() => proxiedImageUrl(shownUrl), [shownUrl]);
  /**
   * `kaos.person`（= クラス）ごとの枠の色 (migrations/0016)。
   * 色を決めていないクラスは入れない — 入れると従来の「出所で色を変える」出し分けを
   * 上書きしてしまい、何も設定していないプロジェクトの見た目が変わる。
   */
  const classColors = useMemo(() => {
    const m: Record<string, string> = {};
    for (const c of task.classes) if (c.color) m[c.id] = c.color;
    return m;
  }, [task]);
  /** 一覧に出すクラス名（`person` の生値ではなく、設定した表示名）。 */
  const classNames = useMemo(() => {
    const m: Record<string, string> = {};
    if (task.multiClass) for (const c of task.classes) m[c.id] = c.name;
    return m;
  }, [task]);
  const listKaos = useMemo(
    () =>
      task.multiClass
        ? kaos.map((k) => (classNames[k.person] ? { ...k, person: classNames[k.person] } : k))
        : kaos,
    [kaos, task.multiClass, classNames],
  );
  /**
   * 一覧に渡す色。**`classColors` をそのまま渡してはいけない。**
   * あちらはクラスの `id`（`face` など）で引く表だが、一覧に渡す `listKaos` は
   * `person` を表示名（「顔」）に置き換えてある。そのため複数クラスのときだけ
   * 色が引けず、行頭の印が出なかった。表示名で引ける表を別に作る。
   * 画像の上（CanvasStage）は生の `person` を持つので `classColors` のままでよい。
   */
  const listClassColors = useMemo(() => {
    if (!task.multiClass) return classColors;
    const m: Record<string, string> = {};
    for (const c of task.classes) if (c.color) m[c.name] = c.color;
    return m;
  }, [task, classColors]);
  const orderedChars = useMemo(
    () => [...chars].sort((a, b) => a.readingOrder - b.readingOrder),
    [chars],
  );
  // 消えた字は複数選択から外す (削除・再推論のあと、存在しない ID を送らないため)。
  const multiChars = useMemo(() => orderedChars.filter((c) => multiIds.has(c.id)), [orderedChars, multiIds]);
  const selChar = selection?.kind === 'char' ? chars.find((c) => c.id === selection.id) : undefined;
  const selKao = selection?.kind === 'kao' ? kaos.find((k) => k.id === selection.id) : undefined;
  // 種類を設定したプロジェクトで、この写真の枠をすべて人が見終えたか。
  const allChecked = task.multiClass && kaos.length > 0 && !kaos.some((k) => isUnchecked(k.provenance));

  // 選択が変わったら入力欄と候補を作り直す。
  //
  // effect ではなく描画中に直す。effect だと「前の文字の読みが入った入力欄」で
  // 1 フレーム描かれてから差し替わるので、素早く Tab で送ると直前の値が見える。
  // 見るのは選択の id だけ (配列の同一性は毎更新で変わるので使えない)。
  // Esc で読みの欄を抜ける時は、打ちかけの文字を保存しない (blur で保存が走るのを止める)。
  const cancelBlurCommit = useRef(false);

  const selKey = selection ? `${selection.kind}:${selection.id}` : '';
  const [prevSelKey, setPrevSelKey] = useState(selKey);
  if (prevSelKey !== selKey) {
    setPrevSelKey(selKey);
    setCands(null);
    setDraft(selChar?.text ?? '');
    setPerson(selKao?.person ?? '');
  }

  // 自由注記 (notes)。読み込み・保存・取り消しは editor/useNotes.ts にまとめてある。
  // guard は下で定義する (呼ばれるのは操作の時なので、包んで渡せば足りる)。
  const notesApi = useNotes({
    canvasId: canvas.id,
    pushUndo: undoStack.push,
    setSelection,
    guard: (fn) => guard(fn),
  });
  const reloadNotes = notesApi.reload;
  const selNote = selection?.kind === 'note' ? notesApi.notes.find((n) => n.id === selection.id) : undefined;

  const reload = useCallback(async () => {
    const r = await api.get<{ canvas: Canvas; chars: CharAnnotation[]; kaos: KaoAnnotation[] }>(
      `/canvases/${canvas.id}`,
    );
    setChars(r.chars);
    setKaos(r.kaos);
    void reloadNotes().catch(() => {});
    setStatus(r.canvas.status);
    setRevision(r.canvas.revision);
    setStaleFrom(null);
  }, [canvas.id, reloadNotes]);

  /**
   * 直前の推論・一括投入を取り消す (docs/COLLABORATION.md §1.2)。
   *
   * サーバ側は戻す前にもう 1 枚控えを取り、その id を返す。それを `undo` に入れ直すので、
   * **取り消しの取り消し**ができる。押し間違えても戻れることが、この機能が
   * 安心して使える条件。
   *
   * `revision` を送るのは、**自分が推論を流した後に別の人が直した分を巻き込まない**ため。
   * 食い違えばサーバが 409 を返す (取り消しはコマの注記を丸ごと入れ替えるので、
   * 黙って上書きすると他人の作業がそのまま消える)。
   */
  const runUndo = () =>
    guard(async () => {
      if (!undo?.id) return;
      const res = await api.post<{ undoSnapshotId: string | null }>(
        `/canvases/${canvas.id}/snapshots/${undo.id}`,
        { revision },
      );
      setUndo(res.undoSnapshotId ? { id: res.undoSnapshotId } : null);
      // 控えからの復元は注記を丸ごと入れ替える。C1 の取り消しスタックに残っている
      // 逆操作は古い id を指したまま意味を失うので、ここで捨てる。
      undoStack.clear();
      await reload();
    });

  // 変更検知。整数 1 つを見に行くだけなので軽い。
  useEffect(() => {
    const id = setInterval(() => {
      void hotApi
        .get<{ revision: number }>(`/canvases/${canvas.id}/revision`)
        .then((r) => {
          if (r.revision !== revision) setStaleFrom(r.revision);
        })
        .catch(() => {
          /* 一時的な失敗は無視 (次の周期で再試行) */
        });
    }, 15000);
    return () => clearInterval(id);
  }, [canvas.id, revision]);

  /**
   * 項目 (attrs) を保存した結果を画面へ反映し、取り消しを積む。
   * revision は API 1 回につき 1 だけ進む (サーバと揃える。字ごとに進めると「他の人の変更」と誤検知する)。
   * 取り消し・やり直しの API も 1 回ごとに進むので、apply の中で同じく 1 回だけ進める。
   */
  const applyAttrs = (updated: CharAnnotation[]) => {
    const m = new Map(updated.map((c) => [c.id, c]));
    setChars((cs) => cs.map((c) => m.get(c.id) ?? c));
    bumpRevision();
  };
  const onAttrsSaved = (updated: CharAnnotation[], before: CharAnnotation[]) => {
    applyAttrs(updated);
    undoStack.push(charAttrsUndoStep(canvas.id, before, updated, applyAttrs));
  };

  const bump = (next: { chars?: CharAnnotation[]; kaos?: KaoAnnotation[] }) => {
    if (next.chars) setChars(next.chars);
    if (next.kaos) setKaos(next.kaos);
    setRevision((r) => r + 1);
    setStaleFrom(null);
  };

  /**
   * C1 の取り消し / やり直しは、API を呼んで**しばらく経ってから**画面へ反映することがある
   * (取り消しスタックに積んだ逆操作は、押されるまで実行されない)。そこで `chars` / `kaos`
   * を関数更新 (`setChars(cs => …)`) だけで直す小道具を分けてある — レンダー時点の
   * クロージャに残っている古い配列を参照しないための決まり。他の操作も同じ道具に寄せてある。
   */
  const bumpRevision = () => {
    setRevision((r) => r + 1);
    setStaleFrom(null);
  };
  const upsertChar = (char: CharAnnotation) => {
    setChars((cs) => (cs.some((c) => c.id === char.id) ? cs.map((c) => (c.id === char.id ? char : c)) : [...cs, char]));
    bumpRevision();
  };
  const upsertKao = (kao: KaoAnnotation) => {
    setKaos((ks) => (ks.some((k) => k.id === kao.id) ? ks.map((k) => (k.id === kao.id ? kao : k)) : [...ks, kao]));
    bumpRevision();
  };
  const removeCharLocal = (id: string) => {
    setChars((cs) => cs.filter((c) => c.id !== id));
    bumpRevision();
  };
  const removeKaoLocal = (id: string) => {
    setKaos((ks) => ks.filter((k) => k.id !== id));
    bumpRevision();
  };

  const guard = async (fn: () => Promise<void>) => {
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : '失敗しました');
    }
  };

  // --- 推論 ---------------------------------------------------------------

  // 推論結果をコマの座標に戻す関数。結果は下の useEffect で受け取るので、
  // 走らせた時点の換算をここに控えておく。
  const inferToCanvas = useRef<(b: BBox) => BBox>((b) => b);

  // 経過の表示用の、同じ換算。描画中に読むので ref ではなく state に持つ。
  const [runToCanvas, setRunToCanvas] = useState<{ fn: (b: BBox) => BBox }>({ fn: (b) => b });
  const [runKey, setRunKey] = useState(0);
  // 保存まで終わったあと、できあがりの動きの間だけ残す最後の状態
  const [finale, setFinale] = useState<{ canvasId: string; run: InferenceRun } | null>(null);

  const runInference = () =>
    guard(async () => {
      resetInference();
      setFinale(null);
      setRunKey((k) => k + 1);
      setRunning(true);
      try {
        const { bitmap, toCanvas } = await loadBitmapForCanvas(canvas.imageUrl, canvas);
        inferToCanvas.current = toCanvas;
        setRunToCanvas({ fn: toCanvas });
        segment(bitmap, {
          mode: settings.mode,
          recognize: settings.recognize,
          filterOutside: settings.filterOutside,
        });
      } catch (e) {
        // ここで止めないと、経過の表示が画像の上に出たままになる
        setRunning(false);
        throw e;
      }
    });

  // ワーカ側の失敗。これまでは知らせず、ボタンも押せないままになっていた。
  useEffect(() => {
    if (state.phase !== 'error' || !running) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- ワーカからの通知を受けて止める
    setRunning(false);
    setError(state.error ?? '自動認識に失敗しました');
  }, [state.phase, state.error, running]);

  const charRun = useMemo(
    () => (running && state.phase !== 'error' ? charRunFrom(state, settings.recognize, runToCanvas.fn) : null),
    [running, state, settings.recognize, runToCanvas],
  );

  const savedFor = useRef<string | null>(null);
  useEffect(() => {
    const r = state.result;
    if (!running || !r || state.phase !== 'ready') return;
    const key = `${canvas.id}:${r.elapsedMs}`;
    if (savedFor.current === key) return;
    savedFor.current = key;

    const payload = r.boxes.map((b, i) => ({
      b: inferToCanvas.current(b.xyxy),
      s: b.conf,
      o: r.readingOrder.indexOf(i),
      t: r.chars?.[i]?.label ?? '',
      r: r.chars?.[i]?.conf,
    }));

    void api
      .put<{ snapshotId: string | null; undoable?: boolean }>(
        `/canvases/${canvas.id}/annotations`,
        {
          chars: payload,
          inference: {
            detector: DETECTORS.find((d) => d.id === settings.detectorId)?.version ?? settings.detectorId,
            recognizer: settings.recognize
              ? (RECOGNIZERS.find((x) => x.id === settings.recognizerId)?.version ?? null)
              : null,
            method: r.method,
          },
        },
      )
      .then(async (res) => {
        // 直前の状態の控え。**推論のたびに取り直す**ので、取り消しは常に
        // 「いま走らせた推論の 1 つ前」に戻る (docs/COLLABORATION.md §1.2)。
        // null なら控えが取れていない (元が空 / 注記が多すぎる) = 戻せない。
        setUndo(res.snapshotId ? { id: res.snapshotId } : { id: null });
        // 一括置換は注記を丸ごと入れ替える (id も変わる)。取り消しスタックは捨てる。
        undoStack.clear();
        await reload();
        if (charRun) setFinale({ canvasId: canvas.id, run: { ...charRun, stage: 'done' } });
      })
      .catch((e: unknown) =>
        setError(e instanceof ApiError ? e.message : '推論結果の保存に失敗しました'),
      )
      .finally(() => setRunning(false));
    // undoStack は毎レンダー新しいオブジェクトを返す (busy などが変わるため)。
    // ここでは .clear() が呼べれば十分で、依存に含めると推論のたびに再購読が増えるだけなので外す。
    // charRun は state から作るので、state.result と同時に新しくなっている。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.result, state.phase, running, canvas.id, settings, reload]);

  // --- 花押/物体の自動検出 ---------------------------------------------------
  //
  // 文字検出と違って別モデルを使う。どのモデルを使うかは下の「探すもの」選択
  // (settings.kaoDetectorId, 既定は花押) で切り替えられる — 同じデプロイの上に
  // 花押プロジェクトと顔プロジェクトが同居しても、選択はブラウザ側の設定なので
  // 互いに干渉しない。保存は PUT /canvases/{id}/kaos で、
  // 人手で確定/却下した花押は残る (却下は再学習のハードネガティブなので消さない)。

  /**
   * 機械が付けた文字 (auto / imported) をまとめて消す。
   * 自動で探した後に「取り消す」を押し忘れ、結果が残ったままになった時の片付け用。
   * 人手で直した文字と花押は残る (サーバ側で線を引く)。
   * 直前に控えが取られるので、推論の後と同じ帯から元に戻せる。
   */
  const machineChars = chars.filter((c) => c.provenance !== 'fixed' && c.provenance !== 'rejected').length;
  const runClearAuto = () =>
    guard(async () => {
      if (!window.confirm(labels.clearAutoConfirm.replace('{n}', String(machineChars)))) return;
      const res = await api.del<{ snapshotId: string | null }>(`/canvases/${canvas.id}/chars`);
      setUndo(res.snapshotId ? { id: res.snapshotId } : { id: null });
      undoStack.clear();
      await reload();
    });

  const runKaoDetection = () =>
    guard(async () => {
      setFinale(null);
      setRunKey((k) => k + 1);
      setKaoImageReady(false);
      setKaoFound(null);
      setKaoRunning(true);
      try {
        const { bitmap, toCanvas } = await loadBitmapForCanvas(canvas.imageUrl, canvas);
        setKaoImageReady(true);
        const boxes = await detectKao(bitmap);
        const found = boxes.map((b) => ({ b: toCanvas(b.xyxy), s: b.conf }));
        setKaoFound(found);
        await api.put(`/canvases/${canvas.id}/kaos`, {
          kaos: found,
          detector: kaoDetector.version,
        });
        undoStack.clear();
        await reload();
        setFinale({
          canvasId: canvas.id,
          run: {
            ...regionRunFrom({ imageReady: true, download: null, found, width: canvas.width, height: canvas.height }),
            stage: 'done',
          },
        });
      } finally {
        setKaoRunning(false);
      }
    }).catch(() => setKaoRunning(false));

  // --- 候補の取り直し -------------------------------------------------------

  const fetchCandidates = () =>
    guard(async () => {
      if (!selChar) return;
      setCandBusy(true);
      try {
        // Very large image: fetch just this char with a margin around it.
        const b = selChar.b;
        const pad = Math.max(16, 0.5 * Math.max(b[2] - b[0], b[3] - b[1]));
        const { bitmap, toBitmap } = large
          ? await loadRegionForCanvas(canvas.imageUrl, canvas, [b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad])
          : await loadBitmapForCanvas(canvas.imageUrl, canvas);
        const [pred] = await recognizeBoxes(bitmap, [{ xyxy: toBitmap(selChar.b), conf: selChar.detScore }]);
        setCands(pred ?? null);
      } finally {
        setCandBusy(false);
      }
    });

  // --- 編集操作 (C1: どれも取り消しスタックに逆操作を積む) --------------------

  /**
   * 消した文字を元の姿で戻す (取り消し) / もう一度作る (やり直し) ための POST。
   * `provenance` 以下は取り消しのためだけの拡張で、通常の手描き追加では渡らない
   * (`web/src/app/api/v1/canvases/[id]/chars/route.ts` のコメント参照)。
   *
   * **id は変わる。** 元の id を保ったまま復元する仕組みは無い (docs/TODO.md に記録)。
   * 呼び出し側は戻り値の新しい id を使って以後の取り消し/やり直しを組み立てる。
   */
  const restoreChar = async (snap: CharAnnotation): Promise<CharAnnotation> => {
    const { char } = await api.post<{ char: CharAnnotation }>(`/canvases/${canvas.id}/chars`, {
      b: snap.b,
      t: snap.text,
      o: snap.readingOrder,
      provenance: snap.provenance,
      detScore: snap.detScore,
      recScore: snap.recScore,
      autoText: snap.autoText,
      autoB: snap.autoB,
      attrs: snap.attrs,
    });
    return char;
  };

  const restoreKao = async (snap: KaoAnnotation): Promise<KaoAnnotation> => {
    const { kao } = await api.post<{ kao: KaoAnnotation }>(`/canvases/${canvas.id}/kaos`, {
      b: snap.b,
      p: snap.person,
      pid: snap.personId,
      provenance: snap.provenance,
      detScore: snap.detScore,
      note: snap.note,
      autoPerson: snap.autoPerson,
      autoB: snap.autoB,
      machine: snap.machine,
    });
    return kao;
  };

  /** 矩形の移動 (ドラッグ・矢印キー) を 1 つの取り消し単位として積む。 */
  const pushMoveUndo = (sel: Selection, before: BBox, after: BBox) => {
    const step: UndoStep = {
      undo: async () => {
        if (sel.kind === 'char') {
          const { char } = await hotApi.patch<{ char: CharAnnotation }>(`/chars/${sel.id}`, { b: before });
          upsertChar(char);
        } else {
          const { kao } = await api.patch<{ kao: KaoAnnotation }>(`/kaos/${sel.id}`, { b: before });
          upsertKao(kao);
        }
        setSelection(sel);
        stage.current?.centerOn(before);
      },
      redo: async () => {
        if (sel.kind === 'char') {
          const { char } = await hotApi.patch<{ char: CharAnnotation }>(`/chars/${sel.id}`, { b: after });
          upsertChar(char);
        } else {
          const { kao } = await api.patch<{ kao: KaoAnnotation }>(`/kaos/${sel.id}`, { b: after });
          upsertKao(kao);
        }
        setSelection(sel);
        stage.current?.centerOn(after);
      },
    };
    undoStack.push(step);
  };

  const onDrawn = (kind: 'char' | 'kao', b: BBox) =>
    guard(async () => {
      if (kind === 'char') {
        const maxO = chars.reduce((m, c) => Math.max(m, c.readingOrder), -1);
        const { char } = await api.post<{ char: CharAnnotation }>(
          `/canvases/${canvas.id}/chars`,
          { b, t: '', o: maxO + 1 },
        );
        upsertChar(char);
        setSelection({ kind: 'char', id: char.id });
        const ref = { current: char };
        undoStack.push({
          undo: async () => {
            await hotApi.del(`/chars/${ref.current.id}`);
            removeCharLocal(ref.current.id);
            setSelection((s) => (s?.kind === 'char' && s.id === ref.current.id ? null : s));
          },
          redo: async () => {
            const restored = await restoreChar(ref.current);
            ref.current = restored;
            upsertChar(restored);
            setSelection({ kind: 'char', id: restored.id });
          },
        });
      } else {
        // 複数クラスのプロジェクトでは、いま選んでいるクラスを付けて作る
        // (`kaos.person` がクラス欄。migrations/0016)。クラスが 1 つ（= 未設定）の
        // プロジェクトでは従来どおり空文字で作り、人が属性欄に書き入れる。
        const { kao } = await api.post<{ kao: KaoAnnotation }>(`/canvases/${canvas.id}/kaos`, {
          b,
          p: task.multiClass ? drawClassId : '',
        });
        upsertKao(kao);
        setSelection({ kind: 'kao', id: kao.id });
        const ref = { current: kao };
        undoStack.push({
          undo: async () => {
            await api.del(`/kaos/${ref.current.id}`);
            removeKaoLocal(ref.current.id);
            setSelection((s) => (s?.kind === 'kao' && s.id === ref.current.id ? null : s));
          },
          redo: async () => {
            const restored = await restoreKao(ref.current);
            ref.current = restored;
            upsertKao(restored);
            setSelection({ kind: 'kao', id: restored.id });
          },
        });
      }
    });

  /**
   * 矩形の移動・伸縮を確定する (ドラッグの離し際)。
   *
   * **先に画面へ反映してから送る (楽観更新)。** 応答を待ってから反映すると、
   * ドラッグを離した瞬間にプレビューが消えて *古い位置* で 1 フレーム描かれ、
   * 往復のぶんだけ「一度元に戻ってから、あらためて動く」ように見える。
   * 失敗したら元の値へ戻す。
   */
  const onMoved = (sel: Selection, b: BBox) => {
    if (sel.kind === 'note') return; // 注記は CanvasStage が onNoteChanged で知らせる
    if (lockedIds.has(sel.id)) return; // ロック中は CanvasStage 側でドラッグを始めさせないが、念のため
    const list = sel.kind === 'char' ? chars : kaos;
    const before = list.find((x) => x.id === sel.id)?.b;
    if (sel.kind === 'char') setChars((cs) => cs.map((c) => (c.id === sel.id ? { ...c, b } : c)));
    else setKaos((ks) => ks.map((k) => (k.id === sel.id ? { ...k, b } : k)));
    setCands(null);

    return guard(async () => {
      try {
        if (sel.kind === 'char') {
          const { char } = await hotApi.patch<{ char: CharAnnotation }>(`/chars/${sel.id}`, { b });
          upsertChar(char);
        } else {
          const { kao } = await api.patch<{ kao: KaoAnnotation }>(`/kaos/${sel.id}`, { b });
          upsertKao(kao);
        }
        if (before) pushMoveUndo(sel, before, b);
      } catch (e) {
        // 送信に失敗したら画面を元に戻す。楽観更新を残すと、保存された値と
        // 見えている値が食い違ったまま作業を続けることになる。
        if (before) {
          if (sel.kind === 'char') setChars((cs) => cs.map((c) => (c.id === sel.id ? { ...c, b: before } : c)));
          else setKaos((ks) => ks.map((k) => (k.id === sel.id ? { ...k, b: before } : k)));
        }
        throw e;
      }
    });
  };

  // --- C2: 矢印キーで 1px 動かす (Shift で 10px)。原寸ピクセル座標。 -----------
  //
  // 連打のたびに保存すると通信が無駄なので、動かすたびに表示だけ即時更新し、
  // 手が止まってから (デバウンス) まとめて 1 回だけ保存する。取り消しも
  // 「burst 開始前の位置 → 最終位置」の 1 手として積む (連打の回数分は積まない)。
  const NUDGE_DEBOUNCE_MS = 500;
  const nudgeBurst = useRef<{ sel: Selection; before: BBox } | null>(null);
  const nudgeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const commitNudge = () => {
    const burst = nudgeBurst.current;
    nudgeBurst.current = null;
    nudgeTimer.current = null;
    if (!burst) return;
    const list = burst.sel.kind === 'char' ? chars : kaos;
    const after = list.find((x) => x.id === burst.sel.id)?.b;
    if (!after) return;
    const moved = burst.before.some((v, i) => v !== after[i]);
    if (!moved) return;
    void guard(async () => {
      try {
        if (burst.sel.kind === 'char') {
          const { char } = await hotApi.patch<{ char: CharAnnotation }>(`/chars/${burst.sel.id}`, { b: after });
          upsertChar(char);
        } else {
          const { kao } = await api.patch<{ kao: KaoAnnotation }>(`/kaos/${burst.sel.id}`, { b: after });
          upsertKao(kao);
        }
        pushMoveUndo(burst.sel, burst.before, after);
      } catch (e) {
        if (burst.sel.kind === 'char') {
          setChars((cs) => cs.map((c) => (c.id === burst.sel.id ? { ...c, b: burst.before } : c)));
        } else {
          setKaos((ks) => ks.map((k) => (k.id === burst.sel.id ? { ...k, b: burst.before } : k)));
        }
        throw e;
      }
    });
  };

  const nudgeSelected = (dx: number, dy: number) => {
    if (!selection || readOnly || lockedIds.has(selection.id)) return;
    const list = selection.kind === 'char' ? chars : kaos;
    const item = list.find((x) => x.id === selection.id);
    if (!item) return;

    if (!nudgeBurst.current || nudgeBurst.current.sel.id !== selection.id || nudgeBurst.current.sel.kind !== selection.kind) {
      nudgeBurst.current = { sel: selection, before: item.b };
    }
    const b = item.b;
    const next: BBox = [b[0] + dx, b[1] + dy, b[2] + dx, b[3] + dy];
    if (selection.kind === 'char') setChars((cs) => cs.map((c) => (c.id === selection.id ? { ...c, b: next } : c)));
    else setKaos((ks) => ks.map((k) => (k.id === selection.id ? { ...k, b: next } : k)));

    if (nudgeTimer.current) clearTimeout(nudgeTimer.current);
    nudgeTimer.current = setTimeout(commitNudge, NUDGE_DEBOUNCE_MS);
  };

  const commitLabel = (t: string) =>
    guard(async () => {
      if (!selChar || selChar.text === t) return;
      const id = selChar.id;
      const before = selChar.text;
      const { char } = await hotApi.patch<{ char: CharAnnotation }>(`/chars/${id}`, { t });
      upsertChar(char);
      undoStack.push({
        undo: async () => {
          const { char: c } = await hotApi.patch<{ char: CharAnnotation }>(`/chars/${id}`, { t: before });
          upsertChar(c);
          setSelection({ kind: 'char', id });
        },
        redo: async () => {
          const { char: c } = await hotApi.patch<{ char: CharAnnotation }>(`/chars/${id}`, { t });
          upsertChar(c);
          setSelection({ kind: 'char', id });
        },
      });
    });

  /**
   * 領域のラベル欄 (`kaos.person`) を書き換える。**id を明示して受ける形にしてある** —
   * クラスのショートカットキー (migrations/0016) はキー操作の effect から呼ぶので、
   * 描画時の `selKao` を掴んだままでは古い行を直してしまう。最新の配列は ref から読む。
   */
  const commitPersonFor = (id: string, p: string) =>
    guard(async () => {
      const target = kaosRef.current.find((k) => k.id === id);
      if (!target || target.person === p) return;
      const before = target.person;
      const { kao } = await api.patch<{ kao: KaoAnnotation }>(`/kaos/${id}`, { p });
      upsertKao(kao);
      undoStack.push({
        undo: async () => {
          const { kao: k } = await api.patch<{ kao: KaoAnnotation }>(`/kaos/${id}`, { p: before });
          upsertKao(k);
          setSelection({ kind: 'kao', id });
        },
        redo: async () => {
          const { kao: k } = await api.patch<{ kao: KaoAnnotation }>(`/kaos/${id}`, { p });
          upsertKao(k);
          setSelection({ kind: 'kao', id });
        },
      });
    });

  const commitPerson = (p: string) =>
    selKao ? commitPersonFor(selKao.id, p) : Promise.resolve();

  /**
   * 却下の取り消しは「同じ人物名で fixed に戻す」経路 (= 既存の commitPerson と同じ PATCH) を
   * 使う。理由 (`note`) までは元に戻らない — 既存の「間違って却下したものを戻す」経路
   * (docs/USAGE.md §10) と同じ挙動で、C1 が新しく崩すものではない (docs/TODO.md に記録)。
   */
  /**
   * 却下をやめて「人が確認済み」に戻す。理由も消す。
   *
   * 理由のボタンを押すのと同じ場所で戻せるようにするため（押し間違いが多い位置に
   * あり、画面にやめ方が書いていなかった）。人物名はそのまま残す。
   */
  const unrejectKao = () =>
    guard(async () => {
      if (!selKao) return;
      const id = selKao.id;
      const beforeNote = selKao.note;
      const person = selKao.person;
      const { kao } = await api.patch<{ kao: KaoAnnotation }>(`/kaos/${id}`, { p: person, nt: null });
      upsertKao(kao);
      // 理由が無ければ却下に戻す手順を作れない（ボタンは却下中だけ出るので通常は入る）
      if (!beforeNote) return;
      undoStack.push({
        undo: async () => {
          const { kao: k } = await api.patch<{ kao: KaoAnnotation }>(`/kaos/${id}`, { reject: beforeNote });
          upsertKao(k);
          setSelection({ kind: 'kao', id });
        },
        redo: async () => {
          const { kao: k } = await api.patch<{ kao: KaoAnnotation }>(`/kaos/${id}`, { p: person, nt: null });
          upsertKao(k);
          setSelection({ kind: 'kao', id });
        },
      });
    });

  const rejectKao = (reason: string) =>
    guard(async () => {
      if (!selKao) return;
      const id = selKao.id;
      const beforePerson = selKao.person;
      const { kao } = await api.patch<{ kao: KaoAnnotation }>(`/kaos/${id}`, { reject: reason });
      upsertKao(kao);
      advanceFrom(id);
      undoStack.push({
        undo: async () => {
          const { kao: k } = await api.patch<{ kao: KaoAnnotation }>(`/kaos/${id}`, { p: beforePerson });
          upsertKao(k);
          setSelection({ kind: 'kao', id });
        },
        redo: async () => {
          const { kao: k } = await api.patch<{ kao: KaoAnnotation }>(`/kaos/${id}`, { reject: reason });
          upsertKao(k);
          setSelection({ kind: 'kao', id });
        },
      });
    });

  /**
   * 枠を動かさず、種類も変えずに「これで正しい」と確定する（fixed にする）。
   *
   * これまでは枠を動かすか種類を変えたときにしか fixed にならず、**正しい枠を
   * 正しいと言う手段が無かった**（同じ種類を押し直しても commitPersonFor が何もしない）。
   * 取り込んだ枠を人が 1 つずつ確かめる作業では、これがいちばん多い操作になる。
   * 本文の無い PATCH は API 側で fixed になる（/api/v1/kaos/[id]）。
   *
   * 取り消し（Ctrl+Z）には積まない。API に「未確認に戻す」経路が無く、戻したふりをすると
   * 画面と記録がずれるため。間違えて確定した枠は、却下すれば直せる。
   */
  const confirmKaoFor = (id: string) =>
    guard(async () => {
      const target = kaosRef.current.find((k) => k.id === id);
      if (!target) return;
      if (target.provenance !== 'fixed') {
        const { kao } = await api.patch<{ kao: KaoAnnotation }>(`/kaos/${id}`, {});
        upsertKao(kao);
      }
      advanceFrom(id);
    });

  /**
   * 確定・却下のあと、同じ写真のまだ見ていない次の枠へ移る (2026-09-28)。
   *
   * 1 万件を超える枠を 1 つずつ確かめる作業で、毎回マウスで次の枠を選び直すのが
   * いちばんの手間だった。Enter を押し続ければ写真の枠を順に見終えられるようにする。
   * 残りが無ければ選択を外す — 2 画面が解けて写真全体に戻るので、付け漏れを見られる。
   *
   * 種類を設定したプロジェクトだけ。花押のように人物名を入れる作業では、確定のあとも
   * 同じ枠で名前を見直すことがあるので、従来どおり留まる。
   */
  const advanceFrom = (id: string) => {
    if (!task.multiClass) return;
    const k = nextUnchecked(kaosRef.current, id);
    setSelection(k ? { kind: 'kao', id: k.id } : null);
    if (k) stage.current?.centerOn(k.b);
  };

  const removeSelected = () =>
    guard(async () => {
      if (!selection) return;
      if (lockedIds.has(selection.id)) {
        setError(labels.lockedCannotEdit);
        return;
      }
      if (selection.kind === 'note') {
        await notesApi.remove(selection.id);
        return;
      }
      if (selection.kind === 'char') {
        const snap = chars.find((c) => c.id === selection.id);
        await hotApi.del(`/chars/${selection.id}`);
        removeCharLocal(selection.id);
        if (snap) {
          const ref = { current: snap };
          undoStack.push({
            undo: async () => {
              const restored = await restoreChar(ref.current);
              ref.current = restored;
              upsertChar(restored);
              setSelection({ kind: 'char', id: restored.id });
            },
            redo: async () => {
              await hotApi.del(`/chars/${ref.current.id}`);
              removeCharLocal(ref.current.id);
              setSelection((s) => (s?.kind === 'char' && s.id === ref.current.id ? null : s));
            },
          });
        }
      } else {
        const snap = kaos.find((k) => k.id === selection.id);
        await api.del(`/kaos/${selection.id}`);
        removeKaoLocal(selection.id);
        if (snap) {
          const ref = { current: snap };
          undoStack.push({
            undo: async () => {
              const restored = await restoreKao(ref.current);
              ref.current = restored;
              upsertKao(restored);
              setSelection({ kind: 'kao', id: restored.id });
            },
            redo: async () => {
              await api.del(`/kaos/${ref.current.id}`);
              removeKaoLocal(ref.current.id);
              setSelection((s) => (s?.kind === 'kao' && s.id === ref.current.id ? null : s));
            },
          });
        }
      }
      setSelection(null);
    });

  /**
   * 校訂段階を動かす。**申告と承認は別の操作**なので、1 つのトグルにはしない
   * (docs/COLLABORATION.md §2)。以前の「校了にする」は editor が自分で立てられる
   * 旗だったため、承認済みかどうかを書き出しの基準に使えなかった。
   */
  const moveStatus = (next: CanvasStatus, reason?: string) =>
    guard(async () => {
      const r = await api.patch<{ canvas: Canvas }>(`/canvases/${canvas.id}`, {
        status: next,
        ...(reason ? { reason } : {}),
      });
      setStatus(r.canvas.status);
      setRevision(r.canvas.revision);
    });

  const step = useCallback(
    (dir: 1 | -1, { wrap = true }: { wrap?: boolean } = {}) => {
      if (orderedChars.length === 0) return;
      const i = selection?.kind === 'char' ? orderedChars.findIndex((c) => c.id === selection.id) : -1;
      // wrap=false: 端の字ではそこに留まる。新しく描いた枠は読み順の最後に付くので、
      // 読みの欄で Enter を押すと「最後の次 = ページ冒頭」へ画像が飛んでいた
      // (2026-11 利用者の指摘)。描いた場所で作業を続けられるよう、端では動かさない。
      if (!wrap && i >= 0 && (i + dir < 0 || i + dir >= orderedChars.length)) return;
      const next = orderedChars[(i + dir + orderedChars.length) % orderedChars.length];
      setSelection({ kind: 'char', id: next.id });
      stage.current?.centerOn(next.b);
    },
    [orderedChars, selection],
  );

  // 矢印キーの移動量 (原寸ピクセル)。C2: Shift で大きく動かす。
  const NUDGE = 1;
  const NUDGE_BIG = 10;
  const ARROW_DELTA: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable) return;

      // C1: 1 操作ずつの取り消し / やり直し。Ctrl (Windows/Linux) と Cmd (mac) の両方を見る。
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z' && !readOnly) {
        e.preventDefault();
        if (e.shiftKey) void undoStack.redo();
        else void undoStack.undo();
        return;
      }

      const delta = ARROW_DELTA[e.key];
      if (delta && selection && !readOnly) {
        e.preventDefault();
        const n = e.shiftKey ? NUDGE_BIG : NUDGE;
        nudgeSelected(delta[0] * n, delta[1] * n);
        return;
      }

      const dir: 1 | -1 = e.shiftKey ? -1 : 1;
      if (e.key === 'Tab') {
        e.preventDefault();
        // 文字の層があれば従来どおり文字を送る。無ければ領域の枠を、まだ見ていないものから送る
        // (未確認が無ければ全部を順に)。以前は文字しか送らず、建築写真では何も起きなかった。
        if (task.layers.chars) step(dir);
        else {
          const cur = selection?.kind === 'kao' ? selection.id : null;
          const order = reviewOrder(kaosRef.current);
          const i = cur ? order.findIndex((k) => k.id === cur) : -1;
          const k =
            nextUnchecked(order, cur, dir) ??
            (order.length ? order[(i + dir + order.length) % order.length] : null);
          if (k) {
            setSelection({ kind: 'kao', id: k.id });
            stage.current?.centerOn(k.b);
          }
        }
      } else if (e.key === 'Enter' && selection?.kind === 'kao' && !readOnly) {
        // 選んだ枠を「正しい」と確定する。押されたボタンの既定の動き（Enter で押下）は止める —
        // 却下理由のボタンにフォーカスが残っていると、確定と却下が同時に走るため。
        e.preventDefault();
        void confirmKaoFor(selection.id);
      } else if (e.key === 'Enter' && !selection && task.multiClass && !readOnly) {
        // 何も選んでいないときの Enter: まだ見ていない枠があればその先頭を選ぶ。
        // 写真の枠を見終えていれば、次のまだ見ていない写真へ。
        e.preventDefault();
        const k = nextUnchecked(kaosRef.current, null);
        if (k) {
          setSelection({ kind: 'kao', id: k.id });
          stage.current?.centerOn(k.b);
        } else if (nextToCheck) router.push(withTool(nextToCheck.href, tool));
      } else if (
        // Shift + 数字で却下理由を選ぶ。数字だけのキーは種類の付け替えに使っているので、
        // Shift を足して分ける。e.key は配列 (JIS / US) で記号が変わるので e.code で見る。
        e.shiftKey &&
        /^Digit[1-9]$/.test(e.code) &&
        selection?.kind === 'kao' &&
        task.multiClass &&
        !readOnly
      ) {
        const cur = kaosRef.current.find((k) => k.id === selection.id);
        const r = cur ? reasonsFor(task, cur.person)[Number(e.code.slice(5)) - 1] : undefined;
        if (r) {
          e.preventDefault();
          if (!(cur?.provenance === 'rejected' && cur.note === r)) void rejectKao(r);
        }
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selection && !readOnly) {
        e.preventDefault();
        void removeSelected();
      } else if (e.key === 'v') setTool('select');
      // 使わない層の道具にはキーを割り当てない。押しても何も起きない道具に
      // キーが効くと、「押したのに描けない」という分かりにくい状態になる。
      else if (e.key === 'c' && task.layers.chars) setTool('char');
      else if (e.key === 'k' && task.layers.regions) setTool('kao');
      else if (e.key === 'h') setTool('pan');
      else if (e.key === 'f') stage.current?.fit();
      else if (e.key === 'Escape') {
        setSelection(null);
        setMultiIds(new Set());
      }
      // C3: 前後のコマへ。`f` は「全体を表示」で使用中なので CVAT の f/d ではなく , / . を使う。
      else if (e.key === ',' && prev) router.push(withTool(prev.href, tool));
      else if (e.key === '.' && next) router.push(withTool(next.href, tool));
      else if (task.multiClass && !readOnly) {
        /*
         * クラスごとの 1 文字ショートカット (migrations/0016、CVAT の 1〜9 に相当)。
         *
         * **枠を選んでいればその枠のクラスを変え、選んでいなければ次に描くクラスを変える。**
         * CVAT と同じ考え方で、同じキーが「今のものを直す」と「次のものを決める」の
         * 両方を兼ねる。既存のキー (v/c/k/h/f/Tab/,/.) との衝突は設定画面側で弾く。
         */
        const cls = task.classes.find((c) => c.key === e.key);
        if (cls) {
          e.preventDefault();
          setDrawClassId(cls.id);
          if (selection?.kind === 'kao') void commitPersonFor(selection.id, cls.id);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, selection, readOnly, lockedIds, prev, next, nextToCheck, router, task, kaos]);

  const regionRun = kaoRunning
    ? regionRunFrom({
        imageReady: kaoImageReady,
        download: state.kaoDownload,
        found: kaoFound,
        width: canvas.width,
        height: canvas.height,
      })
    : null;
  const liveRun = charRun ?? regionRun;
  const overlayRun = liveRun ?? (finale?.canvasId === canvas.id ? finale.run : null);

  const dl = state.download ?? state.recogDownload ?? state.lineDownload ?? state.kaoDownload;
  // 花押モデルは 346MB と大きいので、取得中はその旨を出す
  const dlLabel = state.kaoDownload ? labels.kaoModelDownload : labels.modelDownload;
  const modelBusy = state.phase === 'downloading' || state.phase === 'initializing';

  /*
   * 2 画面 (選んだ枠の拡大 + 写真全体) にするか。種類を設定したプロジェクト (migrations/0016) で
   * 領域の枠を選んでいて、道具が「選ぶ」のときだけ。文字のプロジェクトでは 1 字ずつ Tab で送るので、
   * そのたびに拡大が切り替わると読みにくい — 従来どおり 1 画面のまま。
   */
  const split = !!selKao && task.multiClass && tool === 'select';
  const selBoxRef = useRef<BBox | null>(null);
  useEffect(() => {
    selBoxRef.current = selKao?.b ?? null;
  }, [selKao]);
  /*
   * 2 画面のときの「写真全体」の欄の幅。写真の縦横比に合わせ、欄の高さいっぱいに写真が
   * 収まる幅にする (横長の写真を 1/3 幅に入れると、小さく出て上下が大きく空いていた。
   * 2026-09-29)。拡大の側を狭めすぎないよう、全体の 25〜45% に収める。
   */
  const splitGridRef = useRef<HTMLDivElement | null>(null);
  const [splitGrid, setSplitGrid] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = splitGridRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => setSplitGrid({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const wholeWidth = splitGrid
    ? `${Math.round(
        Math.min(0.45 * splitGrid.w, Math.max(0.25 * splitGrid.w, (splitGrid.h * canvas.width) / canvas.height)),
      )}px`
    : '33.333%';
  const wasSplit = useRef(false);
  useEffect(() => {
    const was = wasSplit.current;
    wasSplit.current = split;
    if (!split && !was) return;
    // 画面の分割が反映されてから (舞台の幅が変わってから) 合わせる。
    const raf = requestAnimationFrame(() => {
      const b = selBoxRef.current;
      if (split && b) stage.current?.fitBox(b);
      else if (!split) stage.current?.fit();
    });
    return () => cancelAnimationFrame(raf);
  }, [split, selection?.id]);

  // 検索結果から来た時 (?char=... / ?kao=...) は、その注記を選んで画面中央に寄せる。
  // 一度だけ。以後は利用者が動かした視点を尊重する。
  const focused = useRef(false);
  const onApi = useCallback(
    (a: StageApi) => {
      stage.current = a;
      if (!focus || focused.current) return;
      const target =
        focus.kind === 'char'
          ? initialChars.find((c) => c.id === focus.id)
          : initialKaos.find((k) => k.id === focus.id);
      if (!target) return;
      focused.current = true;
      setSelection({ kind: focus.kind, id: focus.id });
      a.centerOn(target.b);
    },
    [focus, initialChars, initialKaos],
  );

  // 選んだ行を URL の ?char= に書く (外したら消す)。開くときの ?char= と揃え、
  // 再読み込み・URL の共有で同じ行に戻れるようにする。?tool= と同じく replaceState で履歴を増やさない。
  // 開いた直後、?char= の行がまだ選ばれていない間は消さない。
  const selCharId = selection?.kind === 'char' ? selection.id : null;
  useEffect(() => {
    const u = new URL(window.location.href);
    const cur = u.searchParams.get('char');
    if (cur === selCharId) return;
    if (selCharId === null && focus?.kind === 'char' && !focused.current) return;
    if (selCharId === null) u.searchParams.delete('char');
    else u.searchParams.set('char', selCharId);
    window.history.replaceState(window.history.state, '', u);
  }, [selCharId, focus]);

  /**
   * 描く道具。**使わない層の道具は出さない** (migrations/0016)。
   * 顔プロジェクトに「文字の枠を描く」が並んでいると、押した人は文字の層に
   * データを作ってしまい、書き出しにも検索にも出てこない行が残る。
   */
  const tools: [Tool, string][] = [
    ['select', labels.toolSelect],
    ...(task.layers.chars ? ([['char', labels.toolChar]] as [Tool, string][]) : []),
    ...(task.layers.regions ? ([['kao', labels.toolKao]] as [Tool, string][]) : []),
    ...(notesUi
      ? ([
          ['noteRect', notesUi.labels.toolRect],
          ['notePolygon', notesUi.labels.toolPolygon],
        ] as [Tool, string][])
      : []),
    ['pan', labels.toolPan],
  ];
  const toolHint: Record<Tool, string> = {
    select: labels.hintSelect,
    char: labels.hintChar,
    kao: labels.hintKao,
    noteRect: notesUi?.labels.hintRect ?? '',
    notePolygon: notesUi?.labels.hintPolygon ?? '',
    pan: labels.hintPan,
  };

  return (
    // サイトの見出し (3.5rem) を除いた高さいっぱいを使う。写真の場所は残り全部 (flex-1)。
    // 「画像を広く」のときは見出しもたたむので、画面の高さいっぱい。
    <div
      data-editor-fullscreen
      data-editor-compact
      data-editor-wide={wide ? '' : undefined}
      className={`relative flex h-dvh flex-col ${wide ? 'md:h-dvh' : 'md:h-[calc(100dvh-3.5rem)] rail:pl-56'}`}
    >
      {/* たたんでいる間の戻し口。写真の左上に小さく重ねる。 */}
      {wide && (
        <button
          type="button"
          onClick={() => setWideView(false)}
          title={labels.wideHint}
          className="absolute left-2 top-2 z-30 rounded-md border border-neutral-300 bg-white/90 px-2.5 py-1 text-sm shadow hover:bg-white dark:border-neutral-700 dark:bg-neutral-900/90 dark:hover:bg-neutral-900"
        >
          {labels.wideOff}
        </button>
      )}
      {/*
        ツールバーは 2 段に分ける。**同じ語（文字・花押）が「描く道具」と「表示の切り替え」の
        両方に出ていて、見分ける手がかりが無かった**（2026-09 ペルソナ評価の前に中村先生が指摘）。
        1 段目 = どのコマか・段階、2 段目 = 道具 / 表示 / 自動検出。まとまりごとに見出しを付け、
        表示の切り替えは ☑ / ☐ でスイッチだと分かる形にする。

        横長の広い画面 (rail:) では、この帯を左の縦の列に移す (2026-10-06)。縦書きの文書は
        縦に長く、上の帯 (1440px 幅で 3 段に折れていた) が写真の高さを削っていた。
        並びはそのままで、各段を縦に積むだけ。列は外枠の左の余白 (rail:pl-56) に重ねる —
        下の写真と右の列を包み直さずに済む。
      */}
      <div
        className={`border-b border-neutral-200 bg-white px-3 py-2 max-md:max-h-[55dvh] max-md:overflow-y-auto max-md:px-2 max-md:py-1.5 dark:border-neutral-800 dark:bg-neutral-900 rail:absolute rail:inset-y-0 rail:left-0 rail:w-56 rail:overflow-y-auto rail:border-b-0 rail:border-r rail:py-3 ${
          wide ? 'hidden' : ''
        }`}
      >
        <div
          className={`flex flex-wrap items-center gap-2 max-md:gap-1.5 rail:flex-col rail:flex-nowrap rail:items-stretch ${
            mobileMore ? '' : 'max-md:flex-nowrap'
          }`}
        >
          {/* Where this page sits: project › source. Before 2026-11-16 there was only a
              "back" button to the project, so the source's page list was two clicks away. */}
          <nav
            aria-label={labels.breadcrumb}
            className="flex min-w-0 items-center gap-1 text-xs text-neutral-500 max-md:hidden dark:text-neutral-400 rail:flex-wrap"
          >
            <Link href={`/projects/${projectId}`} className="max-w-[14rem] truncate hover:text-brand-700 hover:underline dark:hover:text-brand-300">
              {projectTitle}
            </Link>
            {sourceTitle && (
              <>
                <span aria-hidden>›</span>
                <Link href={sourceHref} className="max-w-[14rem] truncate hover:text-brand-700 hover:underline dark:hover:text-brand-300">
                  {sourceTitle}
                </Link>
              </>
            )}
          </nav>
          {/* Phones: one button, one level up (the source's page list). */}
          <Link href={sourceHref} className={`${btn} md:hidden`} title={labels.back} aria-label={labels.back}>
            ←
          </Link>
          {/* 前後のコマ。**1 枚直したら次へ進みたい** — 一覧へ戻って選び直すのは
              300 枚あるとそれだけで作業にならない。一覧の絞り込みは href に引き継がれている。
              縦の列ではコマの名前を上に出し、前後のボタンを下に並べる。 */}
          <div className="flex items-center gap-1 max-md:min-w-0 max-md:flex-1 rail:flex-wrap rail:justify-between">
            {prev ? (
              <Link href={withTool(prev.href, tool)} className={btn} title={`${labels.prevCanvas}: ${prev.label}`}>
                ‹ <span className="max-md:hidden">{labels.prevCanvas}</span>
              </Link>
            ) : (
              <span className={`${btn} opacity-40`}>
                ‹ <span className="max-md:hidden">{labels.prevCanvas}</span>
              </span>
            )}
            <strong className="px-1 text-sm text-neutral-900 max-md:min-w-0 max-md:flex-1 max-md:truncate max-md:text-center dark:text-neutral-100 rail:order-first rail:w-full rail:px-0">
              {canvas.label}
            </strong>
            {next ? (
              <Link href={withTool(next.href, tool)} className={btn} title={`${labels.nextCanvas}: ${next.label}`}>
                <span className="max-md:hidden">{labels.nextCanvas}</span> ›
              </Link>
            ) : (
              <span className={`${btn} opacity-40`}>
                <span className="max-md:hidden">{labels.nextCanvas}</span> ›
              </span>
            )}
          </div>
          <span className={`text-xs text-neutral-500 ${mHide}`}>
            {labels.countSummary
              .replace('{chars}', String(chars.length))
              .replace('{kaos}', String(kaos.length))}
          </span>
          <Link href={`/canvases/${canvas.id}/gallery`} className={`${btn} ${mHide}`}>
            {labels.galleryLink}
          </Link>

          {/* C1: 1 操作ずつの取り消し / やり直し。ショートカットは Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z。 */}
          {!readOnly && (
            <div className="flex items-center gap-1 rail:[&>*]:flex-1">
              <button
                type="button"
                onClick={() => void undoStack.undo()}
                disabled={!undoStack.canUndo || undoStack.busy}
                title="Ctrl/Cmd+Z"
                aria-label={labels.undoStep}
                className={btn}
              >
                ↶ <span className="max-md:hidden">{labels.undoStep}</span>
              </button>
              <button
                type="button"
                onClick={() => void undoStack.redo()}
                disabled={!undoStack.canRedo || undoStack.busy}
                title="Ctrl/Cmd+Shift+Z"
                aria-label={labels.redoStep}
                className={btn}
              >
                ↷ <span className="max-md:hidden">{labels.redoStep}</span>
              </button>
            </div>
          )}

          <span className="flex-1 max-md:hidden rail:hidden" />

          {!readOnly && (
            <div className={`flex flex-wrap items-center gap-2 ${mHide}`}>
              <span className="text-xs text-neutral-500">{labels.review.status}</span>
              <ReviewControls
                status={status}
                canReview={canReview}
                labels={labels.review}
                onMove={(next, reason) => void moveStatus(next, reason)}
              />
            </div>
          )}
          {readOnly && (
            <span className={mHide}>
              <StatusBadge status={status} labels={labels.review} />
            </span>
          )}

          {/* スマホだけの「⋯」。件数・段階・表示・自動検出をここに入れる。 */}
          <button
            type="button"
            onClick={() => setMobileMore((v) => !v)}
            aria-expanded={mobileMore}
            aria-label={mobileMore ? labels.lessTools : labels.moreTools}
            title={mobileMore ? labels.lessTools : labels.moreTools}
            className={`${btn} shrink-0 md:hidden ${mobileMore ? btnOn : ''}`}
          >
            ⋯
          </button>
          {mobileMore && <span aria-hidden className="hidden max-md:order-1 max-md:block max-md:basis-full" />}
        </div>

        {/* In the rail, turn wrapping off. A wrapping column sizes its line to the widest item's
            min-content (e.g. an English <select>), which overflowed the rail and made it scroll
            sideways (2026-11-17). */}
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 max-md:mt-1.5 max-md:gap-x-2 rail:mt-3 rail:flex-col rail:flex-nowrap rail:items-stretch rail:gap-y-3 rail:border-t rail:border-neutral-200 rail:pt-3 rail:dark:border-neutral-800">
          <div className="flex items-center gap-2 max-md:w-full rail:flex-col rail:items-stretch rail:gap-1">
            <span className="text-xs text-neutral-500 max-md:hidden">{labels.groupTool}</span>
            {/* 縦の列では 2 列 × 2 段に並べる。1 列に積むと 1440×900 で列の最下段（自動検出のボタン）が
                画面の下で切れていた (2026-10-06)。 */}
            {/* スマホでは 4 つを等分に並べ、折り返さない (「枠を選/ぶ」と割れていた)。 */}
            <div className="flex overflow-hidden rounded-md border border-neutral-300 dark:border-neutral-700 max-md:grid max-md:w-full max-md:grid-flow-col max-md:auto-cols-fr rail:grid rail:grid-cols-2">
              {tools.map(([tk, label]) => (
                <button
                  key={tk}
                  type="button"
                  onClick={() => setTool(tk)}
                  disabled={readOnly && tk !== 'select' && tk !== 'pan'}
                  aria-pressed={tool === tk}
                  title={readOnly && tk !== 'pan' ? labels.hintReadOnly : toolHint[tk]}
                  className={`border-0 px-2.5 py-1 text-sm disabled:opacity-40 max-md:truncate max-md:px-1 max-md:py-2 max-md:text-xs rail:px-1 rail:py-1.5 rail:text-xs ${
                    tool === tk ? btnOn : 'hover:bg-neutral-50 dark:hover:bg-neutral-800'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* 複数クラスのプロジェクトだけ出す。1 クラスなら選ぶ余地がなく、邪魔になる。 */}
          {task.multiClass && task.layers.regions && !readOnly && (
            <div className="flex items-center gap-2 rail:flex-col rail:items-stretch rail:gap-1">
              <span className="text-xs text-neutral-500">{labels.regionClass}</span>
              <RegionClassPicker
                classes={task.classes}
                value={drawClassId}
                onPick={setDrawClassId}
              />
            </div>
          )}

          {/* 表示の切り替えと画像の調整は畳む。作業中に何度も触るものではなく、1 段を使うほどではない。 */}
          <div className={`contents ${mHide}`}>
          <ViewMenu
            label={labels.viewMenu}
            toggles={[
              ...(task.layers.chars ? [{ label: labels.layerChars, on: showChars, set: setShowChars }] : []),
              ...(task.layers.regions ? [{ label: labels.layerKaos, on: showKaos, set: setShowKaos }] : []),
              ...(notesUi ? [{ label: notesUi.labels.layer, on: showNotes, set: setShowNotes }] : []),
              { label: labels.layerLabels, on: showLabels, set: setShowLabels },
              { label: labels.layerGrid, on: showGrid, set: setShowGrid },
            ]}
            marked={!isDefaultAdjust(adjust)}
          >
            {/* C4: 表示だけの明るさ・コントラスト調整。値はブラウザに覚えさせる。 */}
            <ImageAdjust
              value={adjust}
              onChange={(next) => {
                setAdjust(next);
                saveImageAdjust(next);
              }}
              labels={labels.imageAdjust}
            />
          </ViewMenu>

          <button type="button" onClick={() => setWideView(true)} title={labels.wideHint} className={btn}>
            {labels.wideOn}
          </button>
          </div>

          <span className="flex-1 max-md:hidden rail:hidden" />

          {!readOnly && (task.layers.chars || showRegionDetect) && (
            <div className={`flex flex-wrap items-center gap-2 ${mHide} rail:flex-col rail:flex-nowrap rail:items-stretch rail:border-t rail:border-neutral-200 rail:pt-3 rail:dark:border-neutral-800`}>
              <span className="text-xs text-neutral-500">{labels.groupAuto}</span>
              {/* 使わない層の検出ボタンは出さない (migrations/0016)。 */}
              {/* Whole-image models cannot take a very large image in the browser: batch processing only. */}
              {large && <p className="text-xs text-neutral-500">{labels.largeHint}</p>}
              {task.layers.chars && !large && (
                <>
                  <label className="flex items-center gap-1 text-xs text-neutral-500 rail:flex-col rail:items-stretch">
                    {labels.detector}
                    <select
                      value={settings.detectorId}
                      onChange={(e) => {
                        const s = { ...settings, detectorId: e.target.value };
                        setSettings(s);
                        saveSettings(s);
                      }}
                      className="rounded-md border border-neutral-300 px-2 py-1 text-sm text-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100"
                    >
                      {DETECTORS.map((d) => (
                        <option key={d.id} value={d.id}>
                          {{ komonjo: labels.detectorKomonjo, codh: labels.detectorCodh }[d.id] ?? d.id}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    onClick={() => void runInference()}
                    disabled={running || modelBusy}
                    className="rounded-md bg-brand-700 px-3 py-1 text-sm font-medium text-white hover:bg-brand-600 disabled:opacity-50"
                  >
                    {running ? labels.detecting : modelBusy ? labels.loadingModel : labels.detect}
                  </button>
                  {machineChars > 0 && (
                    <button
                      type="button"
                      onClick={() => void runClearAuto()}
                      disabled={running}
                      className="rounded-md border border-red-300 px-3 py-1 text-sm text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-950"
                    >
                      {labels.clearAuto}
                    </button>
                  )}
                </>
              )}
              {showRegionDetect && !large && (
                <>
                  <label className="flex items-center gap-1 text-xs text-neutral-500 rail:flex-col rail:items-stretch">
                    {labels.kaoDetector}
                    <select
                      value={settings.kaoDetectorId}
                      onChange={(e) => {
                        const s = { ...settings, kaoDetectorId: e.target.value };
                        setSettings(s);
                        saveSettings(s);
                      }}
                      className="rounded-md border border-neutral-300 px-2 py-1 text-sm text-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100"
                    >
                      {kaoDetectorOptions.map((d) => (
                        <option key={d.id} value={d.id}>
                          {{ kao: labels.detectorKao, face: labels.detectorFace }[d.id] ?? d.id}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    onClick={() => void runKaoDetection()}
                    disabled={running || kaoRunning || modelBusy}
                    className="rounded-md border border-brand-700 px-3 py-1 text-sm font-medium text-brand-700 hover:bg-teal-50 disabled:opacity-50 dark:border-brand-500 dark:text-brand-400 dark:hover:bg-brand-900"
                  >
                    {kaoRunning ? labels.detectingKao : labels.detectKao}
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        {/* 道具ごとの説明は、道具のボタンに載せた (title)。常に 1 行を使っていたので外した。 */}
      </div>

      {/* 取得・初期化の間だけ出す。以前は読み終えても「100%（準備済み）」のまま残っていた。 */}
      {dl && dl.total > 0 && (modelBusy || dl.loaded < dl.total) && (
        <div className="px-3 py-1">
          <div className="h-1 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800">
            <div className="h-full bg-brand-600" style={{ width: `${(dl.loaded / dl.total) * 100}%` }} />
          </div>
          <p className="mt-0.5 text-xs text-neutral-500">
            {dlLabel} {Math.round((dl.loaded / dl.total) * 100)}%
            {dl.cached && `（${labels.cached}）`}
          </p>
        </div>
      )}
      {staleFrom !== null && (
        <p className="flex items-center gap-3 bg-amber-50 px-3 py-1.5 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-200">
          {labels.changed}
          <button type="button" onClick={() => void reload()} className="underline">
            {labels.reload}
          </button>
        </p>
      )}
      {/*
        推論・一括投入の直後だけ出す取り消し。
        控えが取れなかった時 (undo.id === null) も **黙らない** — 戻せないことを言う。
        これを出さないと「取り消せると思っていたのに無い」になる。
      */}
      {undo && !readOnly && (
        <p className="flex flex-wrap items-center gap-3 bg-sky-50 px-3 py-1.5 text-sm text-sky-900 dark:bg-sky-950 dark:text-sky-200">
          {undo.id ? (
            <>
              {labels.review.undoHint}
              <button type="button" onClick={() => void runUndo()} className="underline">
                {labels.review.undo}
              </button>
            </>
          ) : (
            labels.review.undoUnavailable
          )}
          <button
            type="button"
            onClick={() => setUndo(null)}
            className="ml-auto text-xs text-sky-700 underline dark:text-sky-300"
          >
            {labels.review.dismiss}
          </button>
        </p>
      )}
      {(error || state.error) && (
        <p className="bg-red-50 px-3 py-1.5 text-sm text-red-800 dark:bg-red-950 dark:text-red-200">
          {error ?? state.error}
        </p>
      )}

      <div
        className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)_auto] md:relative md:grid-cols-[1fr_var(--panel-w)] md:grid-rows-none"
        style={{ '--panel-w': `${panelW}px` } as React.CSSProperties}
      >
        {/*
          右の列の幅を変えるつまみ。写真と右の列の境目に重ねる (2026-09-28)。
          以前は右の列の上に 3 段階のボタンを置いていたが、場所を取るうえ操作と置き場所が
          結びつかなかった。動かしている間は画面だけ変え、離したときに覚える。
          狭い画面では列が縦に並ぶので出さない。
        */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={labels.panelResize}
          aria-valuenow={panelW}
          tabIndex={0}
          title={labels.panelResize}
          className="absolute inset-y-0 z-20 hidden w-2 cursor-col-resize hover:bg-brand-600/30 focus:bg-brand-600/30 focus:outline-none md:block"
          style={{ right: 'calc(var(--panel-w) - 4px)' }}
          onPointerDown={(e) => {
            e.preventDefault();
            const el = e.currentTarget;
            el.setPointerCapture(e.pointerId);
            const right = el.parentElement!.getBoundingClientRect().right;
            const move = (ev: PointerEvent) => setPanelWidth(right - ev.clientX, false);
            const up = (ev: PointerEvent) => {
              setPanelWidth(right - ev.clientX);
              el.removeEventListener('pointermove', move);
              el.removeEventListener('pointerup', up);
            };
            el.addEventListener('pointermove', move);
            el.addEventListener('pointerup', up);
          }}
          onDoubleClick={() => setPanelWidth(PANEL_DEFAULT)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') setPanelWidth(panelW + 16);
            else if (e.key === 'ArrowRight') setPanelWidth(panelW - 16);
            else return;
            e.preventDefault();
            e.stopPropagation();
          }}
        />
        {/*
          枠を選ぶと 2 画面に分ける: 右 = その枠の拡大、左 = 写真全体 (幅は写真の縦横比で決める。wholeWidth)。
          枠が正しいかと、付け漏れが無いかを同時に見るため (2026-09-28、建築写真の点検)。
          拡大は今までの舞台そのもの (道具はすべて効く)。全体は選ぶだけ。
          拡大を右の列の隣に置くのは、枠を直す手と右の列の操作の往復を短くするため。
          要素の並びを変えないこと — 拡大の舞台が作り直されると表示位置が失われる。
          左右の入れ替えは CSS の order だけで行っている。
        */}
        <div
          ref={splitGridRef}
          className={`grid min-h-0 ${split ? 'md:grid-cols-[var(--whole-w)_minmax(0,1fr)]' : ''}`}
          style={{ '--whole-w': wholeWidth } as React.CSSProperties}
        >
          <CanvasStage
            onImageLoad={onImageLoad}
            imageUrl={shownUrl}
            fallbackUrl={fallbackUrl}
            width={canvas.width}
            height={canvas.height}
            chars={chars}
            kaos={kaos}
            notes={notesUi ? notesApi.notes : undefined}
            showNotes={showNotes}
            onNoteDrawn={(g) => void notesApi.create(g)}
            onNoteChanged={(id, g) => void notesApi.changeGeometry(id, g)}
            tool={tool}
            selection={selection}
            showChars={showChars && task.layers.chars && !charRun}
            showKaos={showKaos && task.layers.regions}
            inferenceRun={overlayRun}
            inferenceRunKey={runKey}
            overlayLabels={labels.overlay}
            onOverlayEnd={() => setFinale(null)}
            classColors={classColors}
            classNames={classNames}
            showLabels={showLabels}
            showGrid={showGrid}
            imageFilter={cssFilterOf(adjust)}
            hiddenIds={hiddenIds}
            lockedIds={lockedIds}
            readOnly={readOnly}
            onSelect={setSelection}
            onDrawn={(k, b) => void onDrawn(k, b)}
            onMoved={(s, b) => void onMoved(s, b)}
            onApi={onApi}
          />
          {split && (
            <div className="hidden min-h-0 flex-col border-r border-neutral-600 md:order-first md:flex">
              <p className="bg-neutral-900 px-2 py-1 text-xs text-neutral-300">{labels.wholePhoto}</p>
              <div className="grid min-h-0 flex-1">
                <CanvasStage
                  imageUrl={shownUrl}
                  fallbackUrl={fallbackUrl}
                  width={canvas.width}
                  height={canvas.height}
                  chars={chars}
                  kaos={kaos}
                  notes={notesUi ? notesApi.notes : undefined}
                  showNotes={showNotes}
                  tool="select"
                  selection={selection}
                  showChars={showChars && task.layers.chars}
                  showKaos={showKaos && task.layers.regions}
                  classColors={classColors}
                  classNames={classNames}
                  showLabels={false}
                  showGrid={false}
                  imageFilter={cssFilterOf(adjust)}
                  hiddenIds={hiddenIds}
                  lockedIds={lockedIds}
                  readOnly
                  onSelect={(sel) => sel && setSelection(sel)}
                  onDrawn={() => {}}
                  onMoved={() => {}}
                  focusBox={selKao ? paddedBox(selKao.b) : null}
                />
              </div>
            </div>
          )}
        </div>

        <aside
          className={`flex flex-col overflow-y-auto border-l border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900 max-md:border-l-0 max-md:border-t max-md:p-3 max-md:pt-0 ${
            sheetOpen ? 'max-md:max-h-[42dvh]' : 'max-md:max-h-9 max-md:overflow-hidden'
          }`}
        >
          {/* スマホでは写真の下に置くので、たためるようにする。上端に貼り付けておく。 */}
          <button
            type="button"
            onClick={() => setSheetOpen((v) => !v)}
            aria-expanded={sheetOpen}
            className="sticky top-0 z-10 order-first -mx-3 mb-2 flex h-9 shrink-0 items-center justify-center gap-2 bg-white text-xs text-neutral-500 md:hidden dark:bg-neutral-900"
          >
            <span className="h-1 w-8 rounded-full bg-neutral-300 dark:bg-neutral-700" />
            {sheetOpen ? `▾ ${labels.panelClose}` : `▴ ${labels.panelOpen}`}
          </button>
          {/* 作業方針。迷ったとき（却下理由・人物名の書き方など）に見るものなので、
              選択中の欄の真上に置き、別タブで開いて作業中の画面は残す。
              上のツールバーは 1280px 幅で既に埋まっていて、置くと 2 段に折れる。 */}
          {hasGuidelines && (
            <p className="order-first mb-3 text-right text-sm">
              <Link
                href={`/projects/${projectId}/guidelines`}
                target="_blank"
                rel="noopener"
                className="text-brand-700 hover:underline dark:text-brand-400"
              >
                {labels.guidelines} ↗
              </Link>
            </p>
          )}
          {readOnly && (
            <p className="order-first mb-3 rounded-md bg-neutral-100 px-3 py-2 text-sm dark:bg-neutral-800">
              {labels.readOnly}
            </p>
          )}
          {/* 選んだ注記の欄は、一覧より上に出す (-order-1)。一覧の下だと画面の外に出て、
              「正しい」を押すのに右の欄を下へ動かす必要があった (2026-09-28)。 */}
          {selChar && (
            <section className="-order-1 mb-6 border-b border-neutral-200 pb-4 dark:border-neutral-800">
              <h2 className="font-semibold text-neutral-900 dark:text-neutral-100">
                {labels.charPanel}
              </h2>
              <p className="mt-1 text-xs text-neutral-500">
                {labels.provenance[selChar.provenance] ?? selChar.provenance}
                {selChar.provenance !== 'fixed' &&
                  ` · ${labels.confidence} ${(selChar.detScore * 100).toFixed(0)}%`}
              </p>
              <label htmlFor="char-reading" className="mt-3 block text-sm text-neutral-600 dark:text-neutral-400">
                {labels.reading}
              </label>
              <input
                id="char-reading"
                type="text"
                value={draft}
                disabled={readOnly}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={() => {
                  if (cancelBlurCommit.current) {
                    cancelBlurCommit.current = false;
                    return;
                  }
                  void commitLabel(draft);
                }}
                onKeyDown={(e) => {
                  // 変換中の Enter は漢字の確定であって、次の字へ進む合図ではない。
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  // この欄にいる間は V / C / K / H は文字として入る (2026-09 ペルソナ評価 S-07 で
                  // 「日」が「日vv」になった)。Enter / Tab で送っても欄に留まるので、
                  // Tab も欄の中で「次の字へ」にし、Esc で入力を取り消して欄を抜けられるようにする。
                  if (e.key === 'Enter' || e.key === 'Tab') {
                    e.preventDefault();
                    void commitLabel(draft);
                    step(e.key === 'Tab' && e.shiftKey ? -1 : 1, { wrap: false });
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    cancelBlurCommit.current = true;
                    setDraft(selChar.text);
                    e.currentTarget.blur();
                  }
                }}
                className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-center text-2xl dark:border-neutral-700 dark:bg-neutral-950"
              />
              {!readOnly && (
                <p className="mt-1 text-xs text-neutral-500">{labels.readingKeys}</p>
              )}
              <button
                type="button"
                onClick={() => void fetchCandidates()}
                disabled={candBusy || readOnly}
                className={`mt-3 ${btn}`}
              >
                {candBusy ? labels.recognizing : labels.candidates}
              </button>
              <p className="mt-1 text-xs text-neutral-500">{labels.candidatesNote}</p>
              {cands?.topk && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {cands.topk.map((k) => (
                    <button
                      key={k.label}
                      type="button"
                      title={`${(k.conf * 100).toFixed(1)}%`}
                      onClick={() => {
                        setDraft(k.label);
                        void commitLabel(k.label);
                      }}
                      className="rounded-md border border-neutral-300 px-3 py-1 text-lg dark:border-neutral-700"
                    >
                      {k.label}
                    </button>
                  ))}
                </div>
              )}
              {charFields && charFields.defs.length > 0 && (
                <SingleCharFields
                  key={selChar.id}
                  char={selChar}
                  defs={charFields.defs}
                  lang={charFields.lang}
                  readOnly={readOnly}
                  labels={charFields.labels}
                  onSaved={onAttrsSaved}
                />
              )}
              {!readOnly && (
                <button
                  type="button"
                  onClick={() => void removeSelected()}
                  className="mt-4 text-sm text-red-600 hover:underline dark:text-red-400"
                >
                  {labels.deleteBox}
                </button>
              )}
            </section>
          )}

          {selNote && notesUi && (
            <NotePanel
              key={selNote.id}
              note={selNote}
              readOnly={readOnly}
              locked={lockedIds.has(selNote.id)}
              defs={notesUi.defs}
              lang={notesUi.lang}
              labels={notesUi.labels}
              onPatch={(patch) => notesApi.patchProps(selNote.id, patch)}
              onDelete={() => void removeSelected()}
            />
          )}

          {selKao && (
            <section className="-order-1 mb-6 border-b border-neutral-200 pb-4 dark:border-neutral-800">
              <h2 className="font-semibold text-neutral-900 dark:text-neutral-100">
                {labels.kaoPanel}
              </h2>
              <p className="mt-1 text-xs text-neutral-500">
                {labels.provenance[selKao.provenance] ?? selKao.provenance}
                {selKao.note && ` · ${selKao.note}`}
              </p>
              {/*
                クラス一覧が設定されているプロジェクトでは、この欄は**クラス欄**であって
                自由入力の属性欄ではない (`kaos.person` を両方に使えないため。
                docs/DATA_MODEL.md「領域のクラスをどこに持つか」)。だからボタンで選ばせる。

                **設定に無い値が入っている枠は隠さない。** 取り込んだデータや、
                設定を後から変えた場合に、クラス一覧に無い値が残ることがある。
                その時は注意書きを出したうえで自由入力欄も見せる — 黙って捨てたり、
                見えなくして触れなくしたりしない。
              */}
              {task.multiClass ? (
                <>
                  <p className="mt-3 text-sm text-neutral-600 dark:text-neutral-400">
                    {labels.regionClass}
                  </p>
                  <div className="mt-1">
                    <RegionClassPicker
                      classes={task.classes}
                      value={person}
                      disabled={readOnly}
                      onPick={(id) => {
                        setPerson(id);
                        void commitPerson(id);
                      }}
                    />
                  </div>
                  {person !== '' && !classOf(task, person) && (
                    <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">
                      {labels.regionClassUnknown.replace('{value}', person)}
                    </p>
                  )}
                  {(person === '' || !classOf(task, person)) && (
                    <label className="mt-2 block text-xs text-neutral-500">
                      {labels.regionClassFree}
                      <input
                        type="text"
                        value={person}
                        disabled={readOnly}
                        onChange={(e) => setPerson(e.target.value)}
                        onBlur={() => void commitPerson(person)}
                        className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-950"
                      />
                    </label>
                  )}
                </>
              ) : (
                <>
                  <label htmlFor="kao-person" className="mt-3 block text-sm text-neutral-600 dark:text-neutral-400">
                    {labels.person}
                  </label>
                  <input
                    id="kao-person"
                    type="text"
                    value={person}
                    disabled={readOnly}
                    onChange={(e) => setPerson(e.target.value)}
                    onBlur={() => void commitPerson(person)}
                    placeholder={labels.personPlaceholder}
                    className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 dark:border-neutral-700 dark:bg-neutral-950"
                  />
                </>
              )}
              <ConfirmSlot
                confirmed={selKao.provenance === 'fixed'}
                readOnly={readOnly}
                onConfirm={() => void confirmKaoFor(selKao.id)}
                labels={labels}
              />
              {!readOnly && (
                <>
                  <p className="mt-4 text-sm text-neutral-600 dark:text-neutral-400">
                    {/* 却下の見出しは、複数クラスなら「これは<クラス名>ではない」。
                        クラス 1 つ（= 未設定）なら従来の文言をそのまま出す。 */}
                    {task.multiClass
                      ? labels.notRegionTemplate.replace(
                          '{cls}',
                          // 種類が設定に無い値（取り込んだデータなど）のときは、
                          // **層の中立な呼び名に落とす。** 以前は objectLabel に落ちていたため、
                          // 顔や印章のプロジェクトで「これは花押ではない」と出ていた。
                          classOf(task, selKao.person)?.name ?? labels.layerKaos,
                        )
                      : labels.notKao}
                  </p>
                  <div className="mt-1 flex flex-wrap gap-2">
                    {/* 却下理由はクラスごとに設定できる (migrations/0016)。
                        クラスが理由を持たなければプロジェクト共通の理由に落ちる。

                        **押した理由は目で分かるようにし、もう一度押したら却下をやめる。**
                        以前はどれも同じ見た目で、選ばれている理由が分からず、やめ方も
                        画面に無かった。同じ理由を続けて押すと、前後で何も変わらない
                        書き込みと履歴だけが積まれていた。 */}
                    {reasonsFor(task, selKao.person).map((r, ri) => {
                      const on = selKao.provenance === 'rejected' && selKao.note === r;
                      return (
                        <button
                          key={r}
                          type="button"
                          aria-pressed={on}
                          title={on ? labels.rejectUndo : undefined}
                          onClick={() => void (on ? unrejectKao() : rejectKao(r))}
                          className={
                            on
                              ? 'rounded-md border border-red-600 bg-red-50 px-2.5 py-1 text-sm font-medium text-red-700 hover:bg-red-100 dark:border-red-500 dark:bg-red-950 dark:text-red-300'
                              : btn
                          }
                        >
                          {on ? `✕ ${r}` : r}
                          {task.multiClass && ri < 9 && (
                            <kbd className="ml-1.5 font-mono text-[10px] text-neutral-400">⇧{ri + 1}</kbd>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  {/* 却下中は、やめるボタンを必ず出す。
                      理由のトグルだけに頼ると、**いま付いている理由が選択肢に無いとき**
                      （取り込んだデータや、あとで種類を付け替えたとき）に戻す手が無くなる。 */}
                  {selKao.provenance === 'rejected' && (
                    <button
                      type="button"
                      onClick={() => void unrejectKao()}
                      className="mt-2 text-sm text-brand-700 hover:underline dark:text-brand-400"
                    >
                      {labels.rejectUndoAction}
                    </button>
                  )}
                  <p className="mt-2 text-xs text-neutral-500">
                    {labels.rejectNote}
                    {task.multiClass && ` ${labels.rejectKeyHint}`}
                  </p>
                  {/* 領域ごとの項目 (migrations/0026)。定義が無いプロジェクトでは何も出ない。 */}
                  {charFields && (charFields.regionDefs?.length ?? 0) > 0 && (
                    <SingleKaoFields
                      key={selKao.id}
                      canvasId={canvas.id}
                      kao={selKao}
                      defs={charFields.regionDefs ?? []}
                      lang={charFields.lang}
                      readOnly={readOnly}
                      labels={charFields.labels}
                      onSaved={(updated) => {
                        const m = new Map(updated.map((k) => [k.id, k]));
                        setKaos((ks) => ks.map((k) => m.get(k.id) ?? k));
                        bumpRevision();
                      }}
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => void removeSelected()}
                    className="mt-3 text-sm text-red-600 hover:underline dark:text-red-400"
                  >
                    {labels.deleteEntirely}
                  </button>
                </>
              )}
            </section>
          )}

          {/* 写真の枠を見終えたら、付け漏れを見るよう促し、次に見る写真への入口を出す (2026-09-28)。 */}
          {!selection && allChecked && (
            <section className="-order-1 mb-4 rounded-md border border-emerald-700/40 bg-emerald-50 px-3 py-2 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
              <p>✓ {labels.allChecked}</p>
              {nextToCheck ? (
                <Link
                  href={withTool(nextToCheck.href, tool)}
                  className="mt-2 inline-block rounded-md border border-emerald-700 bg-emerald-700 px-3 py-1 font-semibold text-white hover:bg-emerald-800"
                >
                  {labels.goNextToCheck} → {nextToCheck.label}
                </Link>
              ) : (
                <p className="mt-1 text-xs">{labels.noMoreToCheck}</p>
              )}
            </section>
          )}
          {!selection && (
            <section className="text-sm text-neutral-600 dark:text-neutral-400">
              {/* 使い方を先に、キー操作は後に。キーを覚えなくても作業できるようにする。
                  ただし毎回出しっぱなしにはしない。閉じれば見出しの 1 行だけが残り、
                  その下の「このコマの文字」がすぐ目に入る。 */}
              <details ref={howToRef} open onToggle={(e) => rememberHowTo((e.target as HTMLDetailsElement).open)}>
                <summary className="cursor-pointer font-semibold text-neutral-900 dark:text-neutral-100">
                  {labels.howTo}
                </summary>
                <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
                  {labels.howToSteps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
                {usesKaoDetector && <p className="mt-3 text-xs">{labels.kaoNote}</p>}

                {/* キーの一覧は長く (17 行)、開いたままだと下の一覧のタブが画面の外に押し出される
                    (2026-09-29)。見出しだけ出して、要るときに開く。 */}
                <details className="mt-4">
                  <summary className="cursor-pointer text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                    {labels.keys}
                  </summary>
                  <dl className="mt-1 space-y-1">
                    {labels.keyRows.map(([k, v]) => (
                      <div key={k} className="flex gap-3">
                        <dt className="w-28 shrink-0 font-mono text-xs">{k}</dt>
                        <dd className="text-xs">{v}</dd>
                      </div>
                    ))}
                  </dl>
                </details>
              </details>
              {/* 直前に何で検出したかはこのコマの記録なので、使い方を閉じても残す。 */}
              {canvas.detector && (
                <p className="mt-4 text-xs text-neutral-500">
                  {labels.lastInference}: {canvas.detector}
                  {canvas.recognizer && ` / ${canvas.recognizer}`}
                </p>
              )}
            </section>
          )}

          {/*
            一覧・コメント・履歴・資料情報をタブにまとめる (2026-09-28)。
            以前は縦に積んでいたため、選んだ枠のコメントや履歴が長い一覧の下になり、
            見るたびに右の列を大きく動かす必要があった。選んだ枠の欄はこの上 (-order-1)。
          */}
          <div className="mt-2">
            <div
              role="tablist"
              className="flex gap-0.5 border-b border-neutral-200 text-sm dark:border-neutral-800"
            >
              {(
                [
                  ['list', labels.tabList],
                  ['comments', labels.tabComments],
                  ['history', labels.tabHistory],
                  ['source', labels.tabSource],
                ] as [PanelTab, string][]
              ).map(([k, name]) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={panelTab === k}
                  onClick={() => setPanelTab(k)}
                  className={`-mb-px shrink-0 whitespace-nowrap border-b-2 px-1.5 py-1.5 ${
                    panelTab === k
                      ? 'border-brand-700 font-semibold text-neutral-900 dark:border-brand-400 dark:text-neutral-100'
                      : 'border-transparent text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200'
                  }`}
                >
                  {name}
                </button>
              ))}
            </div>
            <div role="tabpanel" className="pt-3">
              {panelTab === 'list' && (
                <>
                {/* C5: 種類・出所で絞る注記の一覧。非表示・ロックはこの画面だけの一時的な状態。 */}
                <div>
                  <AnnotationListPanel
                    chars={chars}
                    kaos={listKaos}
                    layers={task.layers}
                    classColors={listClassColors}
                    unnamedRegion={labels.regionUnnamed}
                    regionMark={task.multiClass ? labels.regionMark : undefined}
                    selection={selection}
                    hiddenIds={hiddenIds}
                    lockedIds={lockedIds}
                    onSelect={(sel) => {
                      setSelection(sel);
                      const item =
                        sel.kind === 'char' ? chars.find((c) => c.id === sel.id) : kaos.find((k) => k.id === sel.id);
                      if (item) stage.current?.centerOn(item.b);
                    }}
                    onToggleHide={toggleHide}
                    onToggleLock={toggleLock}
                    labels={labels.annotationList}
                  />
                </div>
                {/* 読み順の一覧は文字の層のもの。**使わない層の欄は出さない** —
                    領域だけのプロジェクト（顔・印章など）で「このコマの文字（読み順）0 字」が
                    常に空で並び、読む人に「壊れているのか」と思わせる (migrations/0016)。 */}
                {task.layers.chars && (
                  <>
                <h2 className="mt-6 font-semibold text-neutral-900 dark:text-neutral-100">
                  {labels.readingOrder}
                </h2>
                {/* 切り出しを出すか、読みだけにするか。
                    **確かめる作業は「字形と読みが合っているか」の照合**なので、切り出しが
                    並んでいれば本画像に目を移さずに済む。一方で読みだけの方が一覧性が高く、
                    文章として通して読める。どちらも要るので切り替えにした。 */}
                <div className="mt-2 flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setShowCrops((v) => !v)}
                    className="rounded-md border border-neutral-300 px-2 py-0.5 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
                  >
                    {showCrops ? labels.showReadings : labels.showCrops}
                  </button>
                  <span className="text-neutral-500">
                    {labels.charCount.replace('{n}', String(orderedChars.length))}
                  </span>
                </div>

                {!readOnly && charFields && charFields.defs.length > 0 && (
                  <p className="mt-1 text-xs text-neutral-500">{charFields.labels.multiSelectHint}</p>
                )}
                {multiChars.length >= 2 && charFields && (
                  <BulkCharFields
                    canvasId={canvas.id}
                    chars={multiChars}
                    defs={charFields.defs}
                    lang={charFields.lang}
                    labels={charFields.labels}
                    onApplied={onAttrsSaved}
                    onClear={() => setMultiIds(new Set())}
                  />
                )}
                <div className={`mt-2 flex flex-wrap ${showCrops ? 'gap-1.5' : 'gap-1'}`}>
                  {orderedChars.map((c) => {
                    const active = selection?.kind === 'char' && selection.id === c.id;
                    const multi = multiIds.has(c.id);
                    const pick = (e: React.MouseEvent) => {
                      // Cmd/Ctrl+クリックで足し引き、Shift+クリックで選んでいる字から読み順の範囲。
                      // 項目をまとめて入れるための選び方 (編集できない人には出さない)。
                      if (!readOnly && charFields && charFields.defs.length > 0 && (e.metaKey || e.ctrlKey || e.shiftKey)) {
                        e.preventDefault();
                        if (e.shiftKey) {
                          const from = selChar ? orderedChars.findIndex((x) => x.id === selChar.id) : -1;
                          const to = orderedChars.findIndex((x) => x.id === c.id);
                          if (from >= 0) {
                            const [a, b] = from < to ? [from, to] : [to, from];
                            setMultiIds(new Set(orderedChars.slice(a, b + 1).map((x) => x.id)));
                            return;
                          }
                        }
                        setMultiIds((cur) => {
                          const next = new Set(cur);
                          // 今選んでいる字も仲間に入れてから足し引きする (最初の 1 字が抜けないように)
                          if (next.size === 0 && selChar) next.add(selChar.id);
                          if (next.has(c.id)) next.delete(c.id);
                          else next.add(c.id);
                          return next;
                        });
                        return;
                      }
                      setMultiIds(new Set());
                      setSelection({ kind: 'char', id: c.id });
                      stage.current?.centerOn(c.b);
                    };
                    const border = c.provenance === 'fixed'
                      ? 'border-green-600'
                      : 'border-neutral-300 dark:border-neutral-700';

                    if (!showCrops) {
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={pick}
                          className={`min-w-8 rounded border px-1.5 py-0.5 text-lg ${
                            active ? 'ring-2 ring-brand-500' : ''
                          } ${multi ? 'bg-amber-100 ring-2 ring-amber-500 dark:bg-amber-900/40' : ''} ${border} ${c.text ? '' : 'text-neutral-400'}`}
                        >
                          {c.text || '□'}
                        </button>
                      );
                    }
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={pick}
                        title={c.text || undefined}
                        className={`overflow-hidden rounded border ${
                          active ? 'ring-2 ring-brand-500' : ''
                        } ${multi ? 'bg-amber-100 ring-2 ring-amber-500 dark:bg-amber-900/40' : ''} ${border}`}
                      >
                        <ShapeCrop
                          imageUrl={canvas.imageUrl}
                          imageWidth={canvas.width}
                          imageHeight={canvas.height}
                          b={c.b}
                          size={44}
                          alt={c.text}
                        />
                        <span
                          className={`block border-t px-0.5 text-center text-sm leading-tight ${border} ${
                            c.text ? '' : 'text-neutral-400'
                          }`}
                        >
                          {c.text || '□'}
                        </span>
                      </button>
                    );
                  })}
                </div>
                  </>
                )}
                </>
              )}
              {panelTab === 'comments' && (
                <>
                {/* コメントと印 (手本 / 追認)。宛先は選択中の注記 (無ければコマ全体)。 */}
                <div>
                  <SocialPanel
                    canvasId={canvas.id}
                    canWrite={!readOnly}
                    selection={
                      selChar
                        ? { kind: 'char', id: selChar.id, label: selChar.text || undefined }
                        : selKao
                          ? {
                              kind: 'kao',
                              id: selKao.id,
                              // 種類は内部の値 (face) ではなく、設定した表示名 (顔) を出す
                              // (ペルソナ再点検 2026-09-17 の指摘 4)。
                              label:
                                (selKao.person
                                  ? classOf(task, selKao.person)?.name ?? selKao.person
                                  : '') || undefined,
                            }
                          : null
                    }
                    labels={labels.social}
                  />
                </div>
                </>
              )}
              {panelTab === 'history' && (
                <>
                {/* 履歴。revision が動くたびに読み直して、他の人の編集も見えるようにする。 */}
                <div>
                  {selection && (
                    <div className="mb-6">
                      <HistoryPanel
                        key={`${revision}:${selection.id}`}
                        scope="canvas"
                        id={canvas.id}
                        refId={selection.id}
                        title={labels.boxHistory}
                        imageUrl={shownUrl}
                        fallbackImageUrl={fallbackUrl}
                        imageWidth={canvas.width}
                        imageHeight={canvas.height}
                        labels={labels.historyLabels}
                      />
                    </div>
                  )}
                  <HistoryPanel
                    key={revision}
                    title={selection ? labels.photoHistory : undefined}
                    scope="canvas"
                    id={canvas.id}
                    imageUrl={shownUrl}
                        fallbackImageUrl={fallbackUrl}
                    imageWidth={canvas.width}
                    imageHeight={canvas.height}
                    labels={labels.historyLabels}
                  />
                </div>
                </>
              )}
              {panelTab === 'source' && (
                <>
                {/* 資料情報 (元のデータベースの書誌)。読み方に迷ったとき原本の情報を確かめる。
                    普段は畳んでおき、開いた時にだけ取りに行く。 */}
                <div>
                  <MetadataPanel
                    key={canvas.id}
                    canvasId={canvas.id}
                    sourceId={canvas.sourceId}
                    labels={labels.metadataLabels}
                    editing={metadataEditing}
                  />
                </div>
                  <div className="mt-6">
              {/* 戻せる地点。帯を閉じた後や、後から気づいた時はここから戻す。 */}
              <div>
                <SnapshotsPanel
                  canvasId={canvas.id}
                  readOnly={readOnly}
                  revision={revision}
                  labels={labels.snapshotLabels}
                  onRestored={() => {
                    setUndo(null);
                    undoStack.clear();
                    void reload();
                  }}
                  onError={setError}
                />
              </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
