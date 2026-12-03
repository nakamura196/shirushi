import { describe, expect, it } from 'vitest';
import { parseTool, withTool } from './toolParam';

describe('toolParam', () => {
  it('parses only known tools', () => {
    expect(parseTool('kao')).toBe('kao');
    expect(parseTool('bogus')).toBeNull();
    expect(parseTool(null)).toBeNull();
  });
  it('adds tool and keeps existing query', () => {
    expect(withTool('/canvases/a', 'kao')).toBe('/canvases/a?tool=kao');
    expect(withTool('/canvases/a?from=x&f=1', 'kao')).toBe('/canvases/a?from=x&f=1&tool=kao');
    expect(withTool('/canvases/a?tool=kao&from=x', 'pan')).toBe('/canvases/a?tool=pan&from=x');
  });
  it('drops tool for select', () => {
    expect(withTool('/canvases/a?tool=kao', 'select')).toBe('/canvases/a');
  });
});
