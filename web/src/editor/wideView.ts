/**
 * 「画像を広く」— サイトの見出しと操作の帯をたたみ、写真に高さを回す (2026-10-06)。
 *
 * 縦書きの文書は縦に長く、見出し + 帯で上の 140〜180px を取られると、1 行の
 * 上から下までが一度に見えなかった。帯は作業中ずっと要るものではないので、
 * 切り替えで隠せるようにする。選んだ状態はブラウザに覚える (panelWidth と同じ置き方)。
 */
export const WIDE_KEY = 'shiryo-studio:editor-wide';

let wideMem: boolean | null = null;
const listeners = new Set<() => void>();

export function readWideView(): boolean {
  if (wideMem !== null) return wideMem;
  try {
    return localStorage.getItem(WIDE_KEY) === '1';
  } catch {
    return false;
  }
}

/** サーバの描画では常にたたまない (HTML の食い違いを起こさない) */
export function readWideViewServer(): boolean {
  return false;
}

export function subscribeWideView(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function setWideView(on: boolean) {
  wideMem = on;
  try {
    if (on) localStorage.setItem(WIDE_KEY, '1');
    else localStorage.removeItem(WIDE_KEY);
  } catch {
    // 覚えられなくても、その場の切り替えは効く。
  }
  listeners.forEach((cb) => cb());
}
