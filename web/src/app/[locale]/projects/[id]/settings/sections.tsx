import type { getTranslations } from 'next-intl/server';

import { detectorsFor } from '@/inference/config';
import { exportProfileLabels, fieldSettingsLabels } from '@/lib/field-labels';
import type { ProjectListView } from '@/lib/views/project';
import { ApiKeysPanel } from '../../../account/ApiKeysPanel';
import { ExportProfileSettings } from '../ExportProfileSettings';
import { FacetSettings } from '../FacetSettings';
import { FieldSettings } from '../FieldSettings';
import { TaskSettings } from '../TaskSettings';
import { VisibilitySelect } from '../VisibilitySelect';
import { VocabularySettings } from '../VocabularySettings';

type T = Awaited<ReturnType<typeof getTranslations>>;

/**
 * The project settings, one page each (/projects/{id}/settings/{section}). One screen = one thing
 * you save: each page holds exactly one settings component. The index (/settings) lists them with
 * their current value. Order: who sees it, what to annotate, then wording, fields, output, keys.
 */
export const SETTINGS_SECTIONS = ['visibility', 'facets', 'annotation', 'fields', 'export', 'keys', 'terms'] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export const isSettingsSection = (s: string): s is SettingsSection =>
  (SETTINGS_SECTIONS as readonly string[]).includes(s);

/** Sections this project has. Facets need metadata fields on the sources to choose from. */
export function sectionsFor(view: ProjectListView): SettingsSection[] {
  return SETTINGS_SECTIONS.filter((s) => s !== 'facets' || view.facetCandidates.length > 0);
}

/** Card title on the index, and the section page's title. */
export const sectionTitle = (t: T, s: SettingsSection) => t(`pages.settings.${s}.title`);

/** One line with the current value, for the index card. */
export function sectionSummary(t: T, s: SettingsSection, view: ProjectListView): string {
  const { project } = view;
  const k = (key: string, values?: Record<string, string | number>) => t(`pages.settings.${s}.${key}`, values);
  switch (s) {
    case 'visibility':
      return project.visibility === 'public' ? t('project.publicOption') : t('project.private');
    case 'facets':
      return project.facets.length ? k('summary', { n: project.facets.length, list: project.facets.join('、') }) : k('none');
    case 'annotation': {
      const layers = project.layers ?? { chars: true, regions: true };
      const names = [layers.chars && k('chars'), layers.regions && k('regions')].filter(Boolean).join(k('separator'));
      // regionClasses null = not set = one class (the target name)
      const n = project.regionClasses?.length ?? 1;
      return layers.regions ? k('summary', { layers: names, n }) : k('summaryNoRegions', { layers: names });
    }
    case 'fields': {
      const n = project.fields ? Object.values(project.fields).reduce((acc, l) => acc + l.length, 0) : 0;
      return n ? k('summary', { n }) : k('none');
    }
    case 'export': {
      const n = project.exportProfiles?.length ?? 0;
      return n ? k('summary', { n }) : k('none');
    }
    case 'keys':
      return view.projectKeys.length ? k('summary', { n: view.projectKeys.length }) : k('none');
    case 'terms': {
      const custom =
        project.objectLabel !== null ||
        project.personLabel !== null ||
        project.personPlaceholder !== null ||
        project.rejectReasons !== null;
      return custom ? k('custom') : k('default');
    }
  }
}

/** The section's page: its hint (under the title) and its one settings component. */
export function sectionPage(t: T, s: SettingsSection, view: ProjectListView): { hint: string; body: React.ReactNode } {
  const { project, facetCandidates, canvasLabels, projectKeys } = view;
  const id = project.id;
  switch (s) {
    case 'visibility':
      return {
        hint: t('pages.settings.visibility.hint'),
        body: (
          <VisibilitySelect
            projectId={id}
            value={project.visibility}
            labels={{
              label: t('project.visibility'),
              private: t('project.private'),
              public: t('project.publicOption'),
            }}
          />
        ),
      };
    case 'facets': {
      const labels = {
        title: t('project.facetsTitle'),
        hint: t('project.facetsHint'),
        save: t('project.guidelinesSave'),
        saved: t('project.facetsSaved'),
        sources: t('project.facetsSources'),
      };
      return {
        hint: labels.hint,
        body: <FacetSettings projectId={id} initial={project.facets} candidates={facetCandidates} labels={labels} />,
      };
    }
    case 'annotation': {
      const labels = {
        title: t('project.taskTitle'),
        hint: t('project.taskHint'),
        layers: t('project.taskLayers'),
        layerChars: t('project.taskLayerChars'),
        layerRegions: t('project.taskLayerRegions'),
        layersNeedOne: t('project.taskLayersNeedOne'),
        classes: t('project.taskClasses'),
        classesHint: t('project.taskClassesHint'),
        classId: t('project.taskClassId'),
        classIdHint: t('project.taskClassIdHint'),
        className: t('project.taskClassName'),
        classColor: t('project.taskClassColor'),
        classKey: t('project.taskClassKey'),
        classReasons: t('project.taskClassReasons'),
        classReasonsHint: t('project.taskClassReasonsHint'),
        addClass: t('project.taskAddClass'),
        removeClass: t('project.taskRemoveClass'),
        addReason: t('project.vocabAddReason'),
        removeReason: t('project.vocabRemoveReason'),
        detectors: t('project.taskDetectors'),
        detectorsHint: t('project.taskDetectorsHint'),
        detectorChar: t('project.taskDetectorChar'),
        detectorRegion: t('project.taskDetectorRegion'),
        detectorNote: t('project.taskDetectorNote'),
        detectorUnset: t('project.taskDetectorUnset'),
        needsId: t('project.taskNeedsId'),
        duplicateId: t('project.taskDuplicateId'),
        reservedKey: t('project.taskReservedKey'),
        duplicateKey: t('project.taskDuplicateKey'),
        ja: t('project.vocabJa'),
        en: t('project.vocabEn'),
        save: t('project.guidelinesSave'),
        saved: t('project.taskSaved'),
        needsJapanese: t('project.vocabNeedsJapanese'),
      };
      return {
        hint: labels.hint,
        body: (
          // プロジェクトのタスク定義 (migrations/0016)。
          <TaskSettings
            projectId={id}
            initial={{
              layers: project.layers,
              regionClasses: project.regionClasses,
              detectors: project.detectors,
            }}
            detectorOptions={{
              // 検出モデルの一覧は登録 (inference/config.ts) から作る。
              // 画面に出す名前は登録の labelKey (detector.*) を翻訳する。
              char: detectorsFor('char').map((d) => ({ id: d.id, label: t(d.labelKey) })),
              region: detectorsFor('region').map((d) => ({ id: d.id, label: t(d.labelKey) })),
              note: detectorsFor('note').map((d) => ({ id: d.id, label: t(d.labelKey) })),
            }}
            labels={labels}
          />
        ),
      };
    }
    case 'fields': {
      // 項目の定義 (migrations/0018, docs/FIELD_DEFINITIONS.md)。
      const labels = fieldSettingsLabels(t as never);
      return {
        hint: labels.hint,
        body: (
          <FieldSettings
            projectId={id}
            initial={project.fields}
            inUse={{ source: facetCandidates, canvas: canvasLabels, char: [], region: [], note: [] }}
            labels={labels}
          />
        ),
      };
    }
    case 'export': {
      // 書き出しの形式 (migrations/0026, docs/FIELD_DEFINITIONS.md §7)。
      const labels = exportProfileLabels(t as never);
      return {
        hint: labels.hint,
        body: <ExportProfileSettings projectId={id} initial={project.exportProfiles} labels={labels} />,
      };
    }
    case 'keys':
      // 連携用キー (migrations/0028)。外のシステムが書き出しの入口を読むためのもの。
      return {
        hint: t('projectKeys.intro'),
        body: (
          <ApiKeysPanel
            endpoint={`/projects/${id}/keys`}
            initialKeys={projectKeys}
            labels={{
              create: t('keys.create'),
              namePlaceholder: t('projectKeys.namePlaceholder'),
              shownOnce: t('keys.shownOnce'),
              copy: t('keys.copy'),
              copied: t('keys.copied'),
              revoke: t('keys.revoke'),
              empty: t('keys.empty'),
              created: t('keys.created'),
              lastUsed: t('keys.lastUsed'),
              never: t('keys.never'),
              docs: t('keys.docs'),
              createdBy: t('projectKeys.createdBy'),
            }}
          />
        ),
      };
    case 'terms': {
      const labels = {
        title: t('project.vocabTitle'),
        hint: t('project.vocabHint'),
        objectLabel: t('project.vocabObjectLabel'),
        personLabel: t('project.vocabPersonLabel'),
        personPlaceholder: t('project.vocabPersonPlaceholder'),
        rejectReasons: t('project.vocabRejectReasons'),
        rejectReasonsHint: t('project.vocabRejectReasonsHint'),
        ja: t('project.vocabJa'),
        en: t('project.vocabEn'),
        addReason: t('project.vocabAddReason'),
        removeReason: t('project.vocabRemoveReason'),
        save: t('project.guidelinesSave'),
        saved: t('project.vocabSaved'),
        needsJapanese: t('project.vocabNeedsJapanese'),
      };
      return {
        hint: labels.hint,
        body: (
          <VocabularySettings
            projectId={id}
            initial={{
              objectLabel: project.objectLabel,
              personLabel: project.personLabel,
              personPlaceholder: project.personPlaceholder,
              rejectReasons: project.rejectReasons,
            }}
            labels={labels}
          />
        ),
      };
    }
  }
}
