import { getTranslations } from 'next-intl/server';

import { ACTIVITY_KINDS } from '@/storage/types';
import type { CanvasView } from '@/lib/views/canvas';
import { genericLabels } from '@/domain/vocabulary';
import { resolveTask } from '@/domain/task';
import { fieldName } from '@/domain/fields';
import { charFieldsLabels, metadataEditorLabels } from '@/lib/field-labels';
import type { SearchParams } from '@/lib/page-body';
import { EditorClient } from './EditorClient';
import { KouiClient } from './koui/KouiClient';

/**
 * The canvas page from the point it has the data. **Shared by Next (page.tsx) and the SPA**
 * (its loader fetches GET /api/ui/canvases/{id}). Must not import server code (page-body guard test).
 */
export async function CanvasPageBody({
  view,
  locale,
  searchParams: sp0,
}: {
  view: CanvasView;
  locale: string;
  searchParams: SearchParams;
}) {

  /*
   * 校異の確認のプロジェクト (migrations/0022) は、編集画面ではなく専用の確認画面を出す。
   * 読むのは字・前後のコマ・史料名だけ（編集画面の文言は組まない）。
   */
  if (view.kind === 'koui') {
    // ?char=<行の id> で開くと、その行を選んだ状態で始める (行へ飛ぶリンク)
    const focusChar = typeof sp0.char === 'string' ? sp0.char : null;
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(sp0)) {
      const first = Array.isArray(v) ? v[0] : v;
      if (first && k !== 'char') q.set(k, first);
    }
    const qs = q.toString();
    const href = (cid: string) => `/canvases/${cid}${qs ? `?${qs}` : ''}`;
    return (
      <KouiClient
        canvas={view.canvas}
        projectId={view.project.id}
        projectTitle={view.project.title}
        hasGuidelines={view.hasGuidelines}
        sourceTitle={view.sourceTitle}
        sourceId={view.canvas.sourceId}
        initialChars={view.chars}
        initialHolds={view.holds}
        focusChar={focusChar}
        readOnly={!view.viewer.canEdit}
        prev={view.prev ? { href: href(view.prev.id), label: view.prev.label } : null}
        next={view.next ? { href: href(view.next.id), label: view.next.label } : null}
      />
    );
  }

  const { canvas, project, chars, kaos } = view;
  const { canEdit, canReview } = view.viewer;
  const canvasDefs = project.fields?.canvas ?? [];
  const t = await getTranslations('Studio');
  const sp = sp0;

  // 検索結果から来た時にどの注記を選ぶか。
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

  /**
   * 前後のコマへ渡す検索条件。
   *
   * **一覧のどこから来たかを持ち回る。** 「確認待ちだけ」で絞って 3 枚目を開き、
   * 次へ進んだ瞬間に絞り込みが外れると、また一覧へ戻って選び直すことになる。
   * `char` / `kao`（どの注記を選ぶか）は**このコマ限りの指定**なので持ち回らない。
   */
  const carry = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (k === 'char' || k === 'kao') continue;
    const first = one(v);
    if (first) carry.set(k, first);
  }
  const carryQs = carry.toString();
  const neighborHref = (cid: string) => `/canvases/${cid}${carryQs ? `?${carryQs}` : ''}`;
  const focusChar = one(sp.char);
  const focusKao = one(sp.kao);
  const focus = focusChar
    ? ({ kind: 'char', id: focusChar } as const)
    : focusKao
      ? ({ kind: 'kao', id: focusKao } as const)
      : null;

  /*
   * プロジェクトのタスク定義 (migrations/0016) と語彙 (migrations/0015)。
   *
   * 文言の経路は **3 本**あり、下へ行くほど具体的な設定が優先される:
   *
   *   1. 何も設定されていない  … 下の t('editor.xxx') をそのまま使う。
   *      既存の花押プロジェクトの表示が 1 バイトも変わらない経路 (0015 の作法)。
   *   2. 語彙だけ設定されている … genericLabels() が「{呼び名}」入りの文言を組む。
   *   3. クラス一覧が設定されている (task.multiClass) … 層の呼び名は中立な「枠」にし、
   *      意味はクラス選択ボタンとクラス名が担う。「花押」でも「顔」でもない
   *      複数クラスのプロジェクトで、層の名前に 1 つのクラス名を使えないため。
   */
  const lc = locale === 'en' ? 'en' : 'ja';
  const task = resolveTask(project, lc);
  const vocab = task.vocab;
  const g = vocab.customized ? genericLabels(vocab, lc) : null;
  const { obj, attr } = vocab;
  const m = task.multiClass;
  // 却下理由はクラスごとに違いうるので、画面側が task から引く (domain/task.ts の reasonsFor)。
  // 未設定のプロジェクトでは従来と同じ ['草名','影字','その他'] になる。

  // 文言はサーバで解決してクライアントへ渡す。エディタは重いので
  // next-intl のクライアント側読み込みを増やしたくない。
  const labels = {
    back: t('editor.back'),
    breadcrumb: t('editor.breadcrumb'),
    guidelines: t('editor.guidelines'),
    panelResize: t('editor.panelResize'),
    wideOn: t('editor.wideOn'),
    wideOff: t('editor.wideOff'),
    wideHint: t('editor.wideHint'),
    moreTools: t('editor.moreTools'),
    lessTools: t('editor.lessTools'),
    panelOpen: t('editor.panelOpen'),
    panelClose: t('editor.panelClose'),
    tabList: t('editor.tabList'),
    tabComments: t('editor.tabComments'),
    tabHistory: t('editor.tabHistory'),
    tabSource: t('editor.tabSource'),
    boxHistory: t('editor.boxHistory'),
    photoHistory: t('editor.photoHistory'),
    allChecked: t('editor.allChecked'),
    goNextToCheck: t('editor.goNextToCheck'),
    noMoreToCheck: t('editor.noMoreToCheck'),
    rejectKeyHint: t('editor.rejectKeyHint'),
    prevCanvas: t('editor.prevCanvas'),
    nextCanvas: t('editor.nextCanvas'),
    detect: t('editor.detect'),
    detecting: t('editor.detecting'),
    largeHint: t('editor.largeHint'),
    clearAuto: t('editor.clearAuto'),
    clearAutoConfirm: t.raw('editor.clearAutoConfirm') as string,
    loadingModel: t('editor.loadingModel'),
    markDone: t('editor.markDone'),
    isDone: t('editor.isDone'),
    toolSelect: t('editor.toolSelect'),
    toolChar: t('editor.toolChar'),
    toolKao: m ? t('editor.toolRegion') : g ? g.toolKao : t('editor.toolKao'),
    toolPan: t('editor.toolPan'),
    layerChars: t('editor.layerChars'),
    layerKaos: m ? t('editor.layerRegions') : g ? g.layerKaos : t('editor.layerKaos'),
    // 「読み」は文字の層の語。領域だけのプロジェクトでは枠の上に出るのはクラス名や
    // 属性値なので、中立な「名前」にする。
    layerLabels: task.layers.chars ? t('editor.layerLabels') : t('editor.layerNames'),
    layerGrid: t('editor.layerGrid'),
    showCrops: t('editor.showCrops'),
    showReadings: t('editor.showReadings'),
    charPanel: t('editor.charPanel'),
    reading: t('editor.reading'),
    readingKeys: t('editor.readingKeys'),
    candidates: t('editor.candidates'),
    recognizing: t('editor.recognizing'),
    overlay: {
      stepPrepare: t('editor.overlay.stepPrepare'),
      stepDetect: t('editor.overlay.stepDetect'),
      stepRead: t('editor.overlay.stepRead'),
      stepSave: t('editor.overlay.stepSave'),
      image: t('editor.overlay.image'),
      model: t('editor.overlay.model'),
      detectPage: t('editor.overlay.detectPage'),
      detectTiles: t.raw('editor.overlay.detectTiles') as string,
      detectRegions: m ? t('editor.detectingAuto') : g ? g.detectingKao : t('editor.detectingKao'),
      lines: t('editor.overlay.lines'),
      reading: t('editor.overlay.reading'),
      saving: t('editor.overlay.saving'),
      doneRead: t.raw('editor.overlay.doneRead') as string,
      doneChars: t.raw('editor.overlay.doneChars') as string,
      doneRegions: t.raw('editor.overlay.doneRegions') as string,
      noneChars: t('editor.overlay.noneChars'),
      noneRegions: t('editor.overlay.noneRegions'),
      seconds: t('editor.overlay.seconds'),
      seal: t('editor.overlay.seal'),
      sealRegions: t('editor.overlay.sealRegions'),
      sure: t('editor.overlay.sure'),
      unsure: t('editor.overlay.unsure'),
    },
    candidatesNote: t('editor.candidatesNote'),
    deleteBox: t('editor.deleteBox'),
    kaoPanel: m ? t('editor.regionPanel') : g ? g.kaoPanel : t('editor.kaoPanel'),
    confirmBox: t('editor.confirmBox'),
    confirmBoxHint: t('editor.confirmBoxHint'),
    confirmedBox: t('editor.confirmedBox'),
    confirmedBoxHint: t('editor.confirmedBoxHint'),
    regionMark: t('editor.regionMark'),
    person: g ? attr : t('editor.person'),
    personPlaceholder: g ? vocab.placeholder : t('editor.personPlaceholder'),
    notKao: g ? g.notKao : t('editor.notKao'),
    /** 複数クラスのときの却下の見出し。{cls} に選んだ枠のクラス名が入る。 */
    notRegionTemplate: t.raw('editor.notRegion') as string,
    regionClass: t('editor.regionClass'),
    regionClassHint: t('editor.regionClassHint'),
    regionClassUnknown: t.raw('editor.regionClassUnknown') as string,
    regionClassFree: t('editor.regionClassFree'),
    /*
     * 注記の一覧で、値が空の領域に出す文字列。
     *
     * 何も設定していないプロジェクトでは**従来の「（人物未入力）」のまま**にする
     * (0015 / 0016 と同じ作法)。複数クラスなら入れるのは種類なので「（種類未選択）」、
     * 語彙だけ設定してあるなら設定した属性名で呼ぶ。顔プロジェクトで
     * 「（人物未入力）」と出ていたのを直すための出し分け。
     */
    regionUnnamed: m
      ? t('editor.regionNoClass')
      : g
        ? (t.raw('editor.regionNoValue') as string).replace('{attr}', attr)
        : t('editor.regionUnnamed'),
    rejectNote: g ? g.rejectNote : t('editor.rejectNote'),
    rejectUndo: t('editor.rejectUndo'),
    rejectUndoAction: t('editor.rejectUndoAction'),
    deleteEntirely: t('editor.deleteEntirely'),
    readingOrder: t('editor.readingOrder'),
    lastInference: t('editor.lastInference'),
    detectKao: m ? t('editor.detectAuto') : g ? g.detectKao : t('editor.detectKao'),
    detectingKao: m ? t('editor.detectingAuto') : g ? g.detectingKao : t('editor.detectingKao'),
    kaoModelDownload: g ? g.kaoModelDownload : t('editor.kaoModelDownload'),
    kaoNote: g ? g.kaoNote : t('editor.kaoNote'),
    objectLabel: obj,
    readOnly: t('editor.readOnly'),
    changed: t('editor.changed'),
    reload: t('editor.reload'),
    detector: t('editor.detector'),
    modelDownload: t('editor.modelDownload'),
    cached: t('editor.cached'),
    detectorKomonjo: t('detector.komonjo'),
    detectorCodh: t('detector.codh'),
    kaoDetector: t('editor.kaoDetector'),
    detectorKao: t('detector.kao'),
    detectorFace: t('detector.face'),
    galleryLink: t('gallery.link'),
    groupTool: t('editor.groupTool'),
    groupView: t('editor.groupView'),
    viewMenu: t('editor.viewMenu'),
    wholePhoto: t('editor.wholePhoto'),
    groupAuto: t('editor.groupAuto'),
    // 使う層が 1 つなら、使わない側の件数は出さない (「文字 0 字・花押 2 件」のうち
    // 片方が常に 0 で、読む人に「壊れているのか」と思わせるため)。
    countSummary: !task.layers.regions
      ? (t.raw('editor.countCharsOnly') as string)
      : !task.layers.chars
        ? (t.raw('editor.countRegionsOnly') as string).replace(
            '{obj}',
            m ? t('editor.layerRegions') : g ? g.countSummaryObj : obj,
          )
        : g
          ? (t.raw('editor.countSummary') as string).replace('対象', g.countSummaryObj).replace('objects', g.countSummaryObj)
          : (t.raw('editor.countSummary') as string),
    // 使っていない層の話をしない。領域だけのプロジェクトで「読み」を直せると書いてあると、
    // 読みの欄を探し回ることになる (逆も同じ)。
    hintSelect:
      task.layers.chars && task.layers.regions
        ? t('editor.hintSelect')
        : task.layers.chars
          ? t('editor.hintSelectChars')
          : t('editor.hintSelectRegions'),
    hintChar: t('editor.hintChar'),
    hintKao: m ? t('editor.hintRegion') : g ? g.hintKao : t('editor.hintKao'),
    hintPan: t('editor.hintPan'),
    hintReadOnly: t('editor.hintReadOnly'),
    howTo: t('editor.howTo'),
    // 文字の層を使わないプロジェクトでは、出ていないボタン（「文字を自動で探す」など）の
    // 手順を出さない (ペルソナ再点検 2026-09-17 の指摘 1)。
    // 種類を設定したのに使うモデルを決めていないプロジェクトは、自動検出のボタンを出さない
    // (EditorClient の showRegionDetect)。案内の 1 行目（「自動で探す」を押す）も合わせて外す。
    howToSteps: task.layers.chars
      ? (t.raw('editor.howToSteps') as string[])
      : (t.raw('editor.howToStepsRegions') as string[]).slice(
          task.multiClass && !task.detectors.region ? 1 : 0,
        ),
    keys: t('editor.keys'),
    keyRows: [
      // 種類を設定したプロジェクトでは、枠を順に確かめるキーを先頭に出す (2026-09-28)。
      // 下の「使わない層のキー」の絞り込みより前に足すと、Enter / Tab の行が消えるので分けている。
      ...(task.multiClass ? (t.raw('editor.regionKeyRows') as [string, string][]) : []),
      ...(t.raw('editor.keyRows') as [string, string][])
      // 使わない層のキーは出さない。文字を扱わないプロジェクトに
      // 「読みを確定して次の字へ」が出ていた (ペルソナ再点検 2026-09-17 の指摘 1 と同根)。
      .filter(([k]) => task.layers.chars || !['Enter', 'Tab / Shift+Tab'].includes(k))
      .map(
        ([k, v]) =>
          [k, g ? v.replace('対象の枠', g.keyRowObj).replace('object box', g.keyRowObj) : v] as [
            string,
            string,
          ],
      ),
    ],
    provenance: t.raw('editor.provenance') as Record<string, string>,
    confidence: t('editor.confidence'),
    charCount: t.raw('editor.charCount') as string,
    undoStep: t('editor.undoStep'),
    redoStep: t('editor.redoStep'),
    lockedCannotEdit: t('editor.lockedCannotEdit'),
    imageAdjust: {
      brightness: t('editor.brightness'),
      contrast: t('editor.contrast'),
      invert: t('editor.invert'),
      reset: t('editor.resetAdjust'),
    },
    annotationList: {
      title: t('editor.annotationListTitle'),
      kindAll: t('editor.kindAll'),
      kindChar: t('editor.kindChar'),
      kindKao: m ? t('editor.layerRegions') : g ? g.kindKao : t('editor.kindKao'),
      provenanceAll: t('editor.provenanceAll'),
      provenance: t.raw('editor.provenance') as Record<string, string>,
      empty: t('editor.annotationListEmpty'),
      hide: t('editor.hideAnnotation'),
      show: t('editor.showAnnotation'),
      lock: t('editor.lockAnnotation'),
      unlock: t('editor.unlockAnnotation'),
      count: t.raw('editor.annotationListCount') as string,
    },
    review: {
      status: t('review.status'),
      untouched: t('review.untouched'),
      in_progress: t('review.in_progress'),
      needs_review: t('review.needs_review'),
      approved: t('review.approved'),
      submit: t('review.submit'),
      submitHint: t('review.submitHint'),
      withdraw: t('review.withdraw'),
      approve: t('review.approve'),
      unapprove: t('review.unapprove'),
      unapproveReason: t('review.unapproveReason'),
      cancel: t('review.cancel'),
      notReviewer: t('review.notReviewer'),
      undo: t('review.undo'),
      undoHint: t('review.undoHint'),
      undoUnavailable: t('review.undoUnavailable'),
      dismiss: t('review.dismiss'),
    },
    snapshotLabels: {
      snapshots: t('review.snapshots'),
      snapshotsEmpty: t('review.snapshotsEmpty'),
      snapshotBlank: t('review.snapshotBlank'),
      restore: t('review.restore'),
      restoreConfirm: t('review.restoreConfirm'),
      restoredAt: t('review.restoredAt'),
      loading: t('review.loading'),
      regionWord: m ? t('editor.layerRegions') : g ? g.countSummaryObj : obj,
      showChars: task.layers.chars,
    },
    social: {
      comments: t('social.comments'),
      empty: t('social.empty'),
      placeholder: t('social.placeholder'),
      post: t('social.post'),
      asksHelp: t('social.asksHelp'),
      asksHelpHint: t('social.asksHelpHint'),
      onSelection: t('social.onSelection'),
      onCanvas: t('social.onCanvas'),
      resolve: t('social.resolve'),
      reopen: t('social.reopen'),
      resolved: t('social.resolved'),
      remove: t('social.remove'),
      markExemplar: t('social.markExemplar'),
      markSecond: t('social.markSecond'),
      markNote: t('social.markNote'),
      loading: t('social.loading'),
      readOnly: t('social.readOnly'),
    },
    historyLabels: {
      history: t('review.history'),
      historyEmpty: t('review.historyEmpty'),
      more: t('review.more'),
      loading: t('review.loading'),
      changedFrom: t('review.changedFrom'),
      changedTo: t('review.changedTo'),
      kind: {
        ...ACTIVITY_KINDS.reduce<Record<string, string>>((acc, k) => {
          acc[k] = t(`review.kind.${k}` as never);
          return acc;
        }, {}),
        // 位置も種類も変えずに確定したもの (domain/activity.ts)。記録上は edit と同じ kind。
        'kao.confirm': t('review.kindConfirm.kao'),
        'char.confirm': t('review.kindConfirm.char'),
        ...(g && {
          'kao.add': g.kindAdd,
          'kao.edit': g.kindEdit,
          'kao.confirm': g.kindConfirm,
          'kao.reject': g.kindReject,
          'kao.delete': g.kindDelete,
        }),
      },
    },
    metadataLabels: {
      title: t('metadata.title'),
      source: t('metadata.source'),
      canvas: t('metadata.canvas'),
      links: t('metadata.links'),
      empty: t('metadata.empty'),
      loading: t('metadata.loading'),
      more: t('metadata.more'),
      less: t('metadata.less'),
    },
  };

  return (
    <EditorClient
      canvas={canvas}
      prev={view.prev ? { href: neighborHref(view.prev.id), label: view.prev.label } : null}
      next={view.next ? { href: neighborHref(view.next.id), label: view.next.label } : null}
      nextToCheck={view.nextToCheck ? { href: neighborHref(view.nextToCheck.id), label: view.nextToCheck.label } : null}
      projectId={project.id}
      projectTitle={project.title}
      sourceTitle={view.sourceTitle}
      hasGuidelines={project.guidelines.trim() !== ''}
      initialChars={chars}
      initialKaos={kaos}
      readOnly={!canEdit}
      canReview={canReview}
      focus={focus}
      task={task}
      labels={labels}
      charFields={{
        defs: project.fields?.char ?? [],
        lang: locale === 'en' ? 'en' : 'ja',
        labels: charFieldsLabels(t),
        regionDefs: project.fields?.region ?? [],
      }}
      notesUi={{
        lang: locale === 'en' ? 'en' : 'ja',
        defs: project.fields?.note ?? [],
        labels: {
          toolRect: t('notes.toolRect'),
          toolPolygon: t('notes.toolPolygon'),
          hintRect: t('notes.hintRect'),
          hintPolygon: t('notes.hintPolygon'),
          layer: t('notes.layer'),
          panel: t('notes.panel'),
          shapeRect: t('notes.shapeRect'),
          shapePolygon: t('notes.shapePolygon', { n: '{n}' }),
          rotation: t('notes.rotation', { deg: '{deg}' }),
          body: t('notes.body'),
          bodyPlaceholder: t('notes.bodyPlaceholder'),
          formatHtml: t('notes.formatHtml'),
          formatPlain: t('notes.formatPlain'),
          formatHint: t('notes.formatHint'),
          bold: t('notes.bold'),
          italic: t('notes.italic'),
          link: t('notes.link'),
          linkPrompt: t('notes.linkPrompt'),
          save: t('notes.save'),
          saved: t('notes.saved'),
          metadata: t('notes.metadata'),
          label: t('notes.label'),
          value: t('notes.value'),
          addRow: t('notes.addRow'),
          removeRow: t('notes.removeRow'),
          tags: t('notes.tags'),
          tagPlaceholder: t('notes.tagPlaceholder'),
          removeTag: t('notes.removeTag', { tag: '{tag}' }),
          delete: t('notes.delete'),
          empty: t('notes.empty'),
          fieldsHint: t('notes.fieldsHint'),
        },
      }}
      metadataEditing={{
        sourceDefs: project.fields?.source ?? [],
        canvasDefs,
        canEdit,
        lang: locale === 'en' ? 'en' : 'ja',
        prevCanvasId: view.prev?.id ?? null,
        missing: view.missingCanvasFields.map((d) => fieldName(d, locale === 'en' ? 'en' : 'ja')),
        missingLabel: t('fields.missing', { names: '{names}' }),
        labels: metadataEditorLabels(t),
      }}
    />
  );
}
