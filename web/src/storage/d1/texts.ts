/**
 * 翻刻テキスト層のスライス (docs/TEXT_LAYER.md、docs/COLLABORATION.md §4)。
 *
 * `chars` には触らない。**char 層が正**で、ここはその横に置く追加レイヤー。
 * 生成 (chars → 本文) は `domain/text.ts` の純関数が持ち、このファイルは
 * 保存と取り出しだけを受け持つ。
 *
 * スライス同士は呼び合わない約束 (docs/PARALLEL_WORK.md §2) なので、
 * コマからプロジェクトへ遡る 1 列だけを引く小さなヘルパをここに置いている
 * (`annotations.ts` の canvasProjectId と同じ形)。
 */

import type { D1Database } from '@cloudflare/workers-types';

import type { CanvasText, TextsRepo } from '../types';
import { now } from './shared';

const toText = (r: any): CanvasText => ({
  canvasId: r.canvas_id,
  projectId: r.project_id,
  body: r.body,
  revision: r.revision,
  origin: r.origin,
  charRevision: r.char_revision,
  updatedBy: r.updated_by,
  updatedAt: r.updated_at,
});

export function createTextsRepo(db: D1Database): TextsRepo {
  async function findCanvasText(canvasId: string): Promise<CanvasText | null> {
    const r = await db
      .prepare('SELECT * FROM canvas_texts WHERE canvas_id = ?')
      .bind(canvasId)
      .first();
    return r ? toText(r) : null;
  }

  async function saveCanvasText(
    canvasId: string,
    projectId: string,
    input: {
      body: string;
      origin: CanvasText['origin'];
      charRevision: number | null;
      expectedRevision: number | null;
    },
    userId: string,
  ): Promise<{ ok: true; text: CanvasText } | { ok: false; text: CanvasText | null }> {
    const t = now();

    // **版の一致を SQL の条件に入れる。** 先に SELECT して比べてから UPDATE すると、
    // その隙間に他の人の保存が入った時に黙って上書きしてしまう。
    // ON CONFLICT の WHERE は UPDATE 側にしか掛からないので、行がまだ無い場合
    // (= 初回保存) は expectedRevision に関係なく INSERT が通る。
    const guard = input.expectedRevision === null ? '' : ' WHERE canvas_texts.revision = ?';
    const binds: unknown[] = [
      canvasId,
      projectId,
      input.body,
      input.origin,
      input.charRevision,
      t,
      t,
      userId,
    ];
    if (input.expectedRevision !== null) binds.push(input.expectedRevision);

    const res = await db
      .prepare(
        `INSERT INTO canvas_texts
           (canvas_id, project_id, body, revision, origin, char_revision, created_at, updated_at, updated_by)
         VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?)
         ON CONFLICT(canvas_id) DO UPDATE SET
           body          = excluded.body,
           revision      = canvas_texts.revision + 1,
           origin        = excluded.origin,
           char_revision = excluded.char_revision,
           updated_at    = excluded.updated_at,
           updated_by    = excluded.updated_by${guard}`,
      )
      .bind(...binds)
      .run();

    // 条件に外れた = 読み込んでから誰かが保存した。**現在の本文を添えて返す**。
    // 呼び出し側 (API) はこれを 409 にし、画面が突き合わせられるようにする。
    const wrote: number | undefined = res.meta.changes;
    const text = await findCanvasText(canvasId);
    if (wrote === 0) return { ok: false, text };

    // meta.changes が返らない実装に当たった時の保険。書けていれば版がちょうど 1 進む。
    // ここを見ずに成功と答えると、**保存できていないのに保存したと表示する**
    // という、いちばん取り返しのつかない壊れ方になる。
    if (
      wrote === undefined &&
      input.expectedRevision !== null &&
      text &&
      text.revision !== input.expectedRevision + 1
    ) {
      return { ok: false, text };
    }

    return text ? { ok: true, text } : { ok: false, text: null };
  }

  return { findCanvasText, saveCanvasText };
}
