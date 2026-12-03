/**
 * 書き出しの形式の設定画面 (ExportProfileSettings) の文言の鍵と、出どころの種類のまとまり。
 *
 * 'use client' の部品から export した値はサーバ側からは配列として読めない（参照になる）ので、
 * サーバ（field-labels.ts）とクライアントの両方が使うものはこのファイルに置く。
 */

import type { SimpleSourceType } from '@/domain/exportProfile';

/** 出どころの種類を、選ぶ画面でまとめる単位。 */
export const SOURCE_GROUPS: { group: string; types: (SimpleSourceType | 'field' | 'constant')[] }[] = [
  { group: 'groupField', types: ['field'] },
  {
    group: 'groupAnnotation',
    types: ['text', 'autoText', 'x1', 'y1', 'x2', 'y2', 'width', 'height', 'score', 'status', 'rejectReason', 'order', 'machineVerdict', 'machineConfidence', 'machineReason'],
  },
  { group: 'groupCanvas', types: ['canvasLabel', 'imageUrl', 'canvasId', 'iiifCanvasId', 'sourceTitle', 'canvasLink', 'sourceLink'] },
  { group: 'groupDerived', types: ['iiifCrop', 'iiifXywh', 'codepoint', 'onyomi', 'kunyomi', 'daikanwa'] },
  { group: 'groupFixed', types: ['constant', 'blank'] },
];

const SOURCE_KEYS = SOURCE_GROUPS.flatMap((g) => g.types).map((t) => `src_${t}`);

export const EXPORT_PROFILE_LABEL_KEYS = [
  'title', 'hint', 'empty', 'add', 'import', 'importHint', 'importApply', 'importFile', 'importDone', 'export', 'remove', 'removeConfirm',
  'name', 'id', 'idHint', 'unit', 'unit_char', 'unit_region', 'regionClasses', 'regionClassesHint',
  'skip', 'skip_rejected', 'skip_empty', 'columns', 'header', 'source', 'sourceFieldName', 'sourceConstant',
  'addColumn', 'addFallback', 'fallbackNote', 'up', 'down', 'removeColumn', 'save', 'saved',
  'groupField', 'groupAnnotation', 'groupCanvas', 'groupDerived', 'groupFixed',
  ...SOURCE_KEYS,
] as const;
export type ExportProfileLabels = Record<(typeof EXPORT_PROFILE_LABEL_KEYS)[number], string>;

