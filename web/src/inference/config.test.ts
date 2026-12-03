import { describe, expect, it } from 'vitest';

import {
  DEFAULT_LINE_MODEL_URL,
  DETECTORS,
  KAO_DETECTORS,
  MODEL_REGISTRY,
  RECOGNIZERS,
  detectorOf,
  detectorsFor,
  kaoDetectorOf,
  modelOf,
  recognizerOf,
} from './config';

describe('model registry', () => {
  it('ids are unique and every entry has the files its runtime needs', () => {
    const ids = MODEL_REGISTRY.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    const need: Record<string, string[]> = {
      'yolo-v8': ['model'],
      'yolo-v5': ['model'],
      rtmdet: ['model'],
      metom: ['model', 'labels'],
      'koten-ocr': ['layout', 'recognizer', 'charset'],
    };
    for (const m of MODEL_REGISTRY) {
      for (const f of need[m.runtime]) expect(m.files[f], `${m.id}.${f}`).toMatch(/^https?:\/\//);
    }
  });

  it('derived views keep the previous char detectors (ids, order, versions)', () => {
    expect(DETECTORS.map((d) => d.id)).toEqual(['komonjo', 'codh']);
    expect(DETECTORS.map((d) => d.version)).toEqual(['yolov11x-komonjo-char@e73-dyn-20260610', 'yolov11x-codh-char']);
    expect(DETECTORS[0].url).toContain('yolov11x-komonjo-char/resolve/main/best.onnx?v=e73-dyn-20260610');
    expect(DETECTORS[1].url).toMatch(/yolov11x-codh-char\/resolve\/main\/best\.onnx$/);
    // char detectors never had layout/imgsz/conf of their own
    for (const d of DETECTORS) expect(d).not.toHaveProperty('layout');
    expect(detectorOf('nope').id).toBe('komonjo');
  });

  it('derived views keep the previous region detectors (defaults unchanged)', () => {
    expect(KAO_DETECTORS.map((d) => d.id)).toEqual(['kao', 'face']);
    expect(KAO_DETECTORS[0]).toMatchObject({ version: 'yolov5-kao', layout: 'v5', imgsz: 1024, conf: 0.5, iou: 0.45 });
    expect(KAO_DETECTORS[1]).toMatchObject({ version: 'yolov11x-kaokore-face', layout: 'v8', imgsz: 1280, conf: 0.25, iou: 0.45 });
    expect(kaoDetectorOf('nope').id).toBe('kao');
  });

  it('derived views keep the recognisers', () => {
    expect(RECOGNIZERS.map((r) => [r.id, r.version])).toEqual([
      ['ft', 'metom-komonjo@ft-20260610'],
      ['base', 'metom-base'],
    ]);
    expect(RECOGNIZERS[0].url).toContain('metom-komonjo-onnx/resolve/main/metom.onnx?v=ft-20260610');
    expect(RECOGNIZERS[0].labels).toMatch(/metom-labels\.json$/);
    expect(recognizerOf('nope').id).toBe('ft');
  });

  it('exposes the NDL line model and the note-producing detector', () => {
    expect(DEFAULT_LINE_MODEL_URL).toMatch(/yolov11x-codh-char\/resolve\/main\/rtmdet-line\.onnx$/);
    // the helper is not offered as a selectable detector in any layer
    for (const layer of ['char', 'region', 'note'] as const) {
      expect(detectorsFor(layer).some((m) => m.id === 'ndl-line')).toBe(false);
    }
    expect(detectorsFor('note').map((m) => m.id)).toEqual(['koten-ocr']);
    expect(modelOf('koten-ocr')).toMatchObject({ runtime: 'koten-ocr', produces: 'note' });
    // versions are what canvases.detector records, so each must be unique
    const versions = MODEL_REGISTRY.map((m) => m.version);
    expect(new Set(versions).size).toBe(versions.length);
  });
});
