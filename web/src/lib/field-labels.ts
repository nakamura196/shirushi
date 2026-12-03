/**
 * 資料情報の編集部品 (components/MetadataEditor.tsx) と項目定義の設定画面に渡す文言を、
 * サーバ側の翻訳関数から組む。文言は messages/{ja,en}/fields.json。
 */

import type { CharFieldsLabels } from '@/components/CharFieldsEditor';
import type { MetadataEditorLabels } from '@/components/MetadataEditor';
import type { FieldSettingsLabels } from '@/app/[locale]/projects/[id]/FieldSettings';
import { EXPORT_PROFILE_LABEL_KEYS, type ExportProfileLabels } from '@/lib/export-profile-labels';

type T = (key: string, values?: Record<string, string | number>) => string;

export function metadataEditorLabels(t: T): MetadataEditorLabels {
  const k = (s: string) => t(`fields.${s}`);
  return {
    edit: k('edit'),
    save: k('save'),
    cancel: k('cancel'),
    saving: k('saving'),
    saved: k('saved'),
    others: k('others'),
    addEntry: k('addEntry'),
    entryLabel: k('entryLabel'),
    entryValue: k('entryValue'),
    remove: k('remove'),
    links: k('links'),
    addLink: k('addLink'),
    linkLabel: k('linkLabel'),
    linkUrl: k('linkUrl'),
    copyPrev: k('copyPrev'),
    copyPrevNone: k('copyPrevNone'),
    // `{n}` は画面側で置き換えるので、翻訳時には記号のまま残す
    copyPrevDone: t('fields.copyPrevDone', { n: '{n}' }),
    copyPrevNoEmpty: k('copyPrevNoEmpty'),
    notEntered: k('notEntered'),
    defaultValue: k('defaultValue'),
    yes: k('yes'),
    no: k('no'),
    choose: k('choose'),
    unsaved: k('unsaved'),
    empty: t('metadata.empty'),
    more: t('metadata.more'),
    less: t('metadata.less'),
  };
}

export function fieldSettingsLabels(t: T): FieldSettingsLabels {
  const k = (s: string) => t(`fields.${s}`);
  // `{n}` `{label}` は画面側で置き換えるので、翻訳時には記号のまま残す。
  const raw = (s: string, name: string) => t(`fields.${s}`, { [name]: `{${name}}` });
  return {
    title: k('settingsTitle'),
    hint: k('settingsHint'),
    levelSource: k('levelSource'),
    levelCanvas: k('levelCanvas'),
    levelChar: k('levelChar'),
    levelCharNote: k('levelCharNote'),
    levelRegion: k('levelRegion'),
    levelRegionNote: k('levelRegionNote'),
    levelNote: k('levelNote'),
    levelNoteNote: k('levelNoteNote'),
    label: k('label'),
    labelLocked: k('labelLocked'),
    nameEn: k('nameEn'),
    type: k('type'),
    typeText: k('typeText'),
    typeLongtext: k('typeLongtext'),
    typeChoice: k('typeChoice'),
    typeFlag: k('typeFlag'),
    options: k('options'),
    default: k('default'),
    required: k('required'),
    hintField: k('hint'),
    add: k('add'),
    remove: k('remove'),
    up: k('up'),
    down: k('down'),
    fromExisting: k('fromExisting'),
    fromExistingNone: k('fromExistingNone'),
    inUse: raw('inUse', 'n'),
    needsLabel: k('needsLabel'),
    duplicate: raw('duplicate', 'label'),
    needsOptions: raw('needsOptions', 'label'),
    save: k('save'),
    saved: k('settingsSaved'),
    yes: k('yes'),
  };
}

/** 1 字ごとの項目の入力欄 (components/CharFieldsEditor.tsx) の文言。 */
export function charFieldsLabels(t: T): CharFieldsLabels {
  const k = (s: string) => t(`fields.${s}`);
  // `{n}` は画面側で置き換えるので、翻訳時には記号のまま残す。
  const raw = (s: string) => t(`fields.${s}`, { n: '{n}' });
  return {
    title: k('charTitle'),
    regionTitle: k('regionTitle'),
    others: k('charOthers'),
    yes: k('yes'),
    choose: k('choose'),
    defaultValue: k('defaultValue'),
    bulkTitle: raw('charBulkTitle'),
    bulkHint: k('charBulkHint'),
    bulkMixed: k('charBulkMixed'),
    bulkApply: k('charBulkApply'),
    bulkApplying: k('charBulkApplying'),
    bulkClearField: k('charBulkClearField'),
    bulkWillClear: k('charBulkWillClear'),
    bulkJoin: k('charBulkJoin'),
    bulkDeselect: k('charBulkDeselect'),
    bulkDone: raw('charBulkDone'),
    bulkNoChange: k('charBulkNoChange'),
    multiSelectHint: k('charMultiHint'),
  };
}

/** 書き出しの形式の設定画面 (ExportProfileSettings) の文言。`{n}` は画面側で置き換えるので、そのまま渡す。 */
export function exportProfileLabels(t: { raw: (key: string) => unknown }): ExportProfileLabels {
  return Object.fromEntries(
    EXPORT_PROFILE_LABEL_KEYS.map((k) => [k, String(t.raw(`export.profiles.${k}`))]),
  ) as ExportProfileLabels;
}
