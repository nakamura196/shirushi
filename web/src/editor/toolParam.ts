import type { Tool } from './CanvasStage';

/**
 * 選んだ道具 (枠を描く 等) を、コマを移っても保つための URL パラメータ `?tool=`。
 * 前へ/次へのリンクと , . キーの移動先に付け、読み込み時に初期の道具として読む。
 */
const TOOLS: readonly Tool[] = ['select', 'char', 'kao', 'noteRect', 'notePolygon', 'pan'];

export function parseTool(value: string | null | undefined): Tool | null {
  return TOOLS.includes(value as Tool) ? (value as Tool) : null;
}

/** href に tool を付ける (既存のクエリは残す)。select は既定なので付けない。 */
export function withTool(href: string, tool: Tool): string {
  const [pathAndQuery, hash = ''] = href.split('#');
  const [path, query = ''] = pathAndQuery.split('?');
  const params = new URLSearchParams(query);
  if (tool === 'select') params.delete('tool');
  else params.set('tool', tool);
  const qs = params.toString();
  return `${path}${qs ? `?${qs}` : ''}${hash ? `#${hash}` : ''}`;
}
