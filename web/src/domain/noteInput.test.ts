import { describe, expect, it } from 'vitest';

import { NoteInputError, parseNoteCreate, parseNotePatch, readNoteMetadata, readNoteTags } from './noteInput';

describe('parseNoteCreate', () => {
  it('rect and polygon', () => {
    expect(parseNoteCreate({ shape: 'rect', b: [1, 2, 3, 4] })).toEqual({ shape: 'rect', bodyFormat: 'plain', b: [1, 2, 3, 4] });
    expect(parseNoteCreate({ shape: 'polygon', points: [[0, 0], [0, 10.123], [10, 10]] }).points).toEqual([[0, 0], [0, 10.12], [10, 10]]);
  });

  it('sanitises html bodies but not plain ones', () => {
    expect(parseNoteCreate({ shape: 'rect', b: [0, 0, 1, 1], bodyFormat: 'html', body: '<p>a<script>x</script></p>' }).body).toBe('<p>a</p>');
    expect(parseNoteCreate({ shape: 'rect', b: [0, 0, 1, 1], body: '<p>a</p>' }).body).toBe('<p>a</p>');
  });

  it('rejects bad shapes', () => {
    expect(() => parseNoteCreate({ shape: 'circle' })).toThrow(NoteInputError);
    expect(() => parseNoteCreate({ shape: 'rect', b: [3, 0, 1, 1] })).toThrow(NoteInputError);
    expect(() => parseNoteCreate({ shape: 'polygon', points: [[0, 0], [1, 1]] })).toThrow(NoteInputError);
    expect(() => parseNoteCreate({ shape: 'rect', b: [0, 0, 1, 1], provenance: 'x' })).toThrow(NoteInputError);
  });
});

describe('parseNotePatch', () => {
  it('only the keys that are present', () => {
    expect(parseNotePatch({ tags: ['OCR'] }, 'plain')).toEqual({ tags: ['OCR'] });
    expect(parseNotePatch({ metadata: null, tags: null }, 'plain')).toEqual({ metadata: [], tags: [] });
  });

  it('sanitises using the stored format when bodyFormat is absent', () => {
    expect(parseNotePatch({ body: '<b onclick="x">a</b>' }, 'html').body).toBe('<b>a</b>');
    expect(parseNotePatch({ body: '<b>a</b>', bodyFormat: 'plain' }, 'html').body).toBe('<b>a</b>');
  });

  it('switching shape needs its geometry', () => {
    expect(() => parseNotePatch({ shape: 'rect' }, 'plain')).toThrow(NoteInputError);
    expect(() => parseNotePatch({ shape: 'polygon' }, 'plain')).toThrow(NoteInputError);
  });
});

describe('metadata and tags', () => {
  it('drops empty labels, trims', () => {
    expect(readNoteMetadata([{ label: ' 種別 ', value: '朱' }, { label: '', value: 'x' }])).toEqual([{ label: '種別', value: '朱' }]);
    expect(() => readNoteMetadata([{ label: 1, value: 'x' }])).toThrow(NoteInputError);
  });
  it('dedupes tags, keeps order', () => {
    expect(readNoteTags([' OCR', 'OCR', '', '地名'])).toEqual(['OCR', '地名']);
    expect(() => readNoteTags('OCR')).toThrow(NoteInputError);
  });
});
