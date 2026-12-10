import { CharAttrsError, parseCharAttrsPatch } from '@/domain/charAttrs';
import {
  HttpError,
  jsonResponse,
  machineOf,
  readJson,
  requireBox,
  requireCanvasRole,
  withAuth,
} from '@/lib/api-route';
import type { CharInput, KaoInput, Provenance } from '@/storage/types';

const PROVENANCE: Provenance[] = ['auto', 'imported', 'fixed', 'rejected'];

function asProvenance(v: unknown, fallback: Provenance): Provenance {
  if (v === undefined) return fallback;
  if (typeof v !== 'string' || !PROVENANCE.includes(v as Provenance)) {
    throw new HttpError(400, 'st は auto / imported / fixed / rejected です');
  }
  return v as Provenance;
}

export const GET = withAuth(async (_req, ctx, route) => {
  const { id } = await route.params;
  await requireCanvasRole(ctx, id, 'viewer');
  const [chars, kaos] = await Promise.all([ctx.repo.listChars(id), ctx.repo.listKaos(id)]);
  return jsonResponse({ chars, kaos });
});

/**
 * 注記の一括投入。ブラウザの推論結果と、CLI/API からの一括登録の両方がここを通る。
 *
 * **人手で検証済み (fixed / rejected) の注記は残す。**
 * 再推論・再インポートで校訂結果を消さないため。消してしまうと復元できない。
 *
 * body:
 *   chars: [{ b:[x1,y1,x2,y2], t, s, o, st, at?, attrs? }]   ← at はモデルが出した読み (省略可)
 *                                   attrs は 1 字ごとの項目 { 項目名: 値 } (省略可。書き出しと同じ形)
 *   kaos:  [{ b:[...], p, s, st, nt, ap?, m? }]      ← ap はモデルが出した人物名 (省略可)
 *                                   attrs は領域ごとの項目 { 項目名: 値 } (省略可。定義は fields.region)
 *          m = 機械の意見 { verdict: accept|reject|uncertain, conf, reason, by, at } (省略可)
 *   inference?: { detector, recognizer, method }   ← ブラウザ推論の時だけ
 */
export const PUT = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  const { canvas, project } = await requireCanvasRole(ctx, id, 'editor');
  const body = await readJson(req);

  const rawChars = Array.isArray(body.chars) ? body.chars : [];
  const rawKaos = Array.isArray(body.kaos) ? body.kaos : [];
  if (rawChars.length > 20000 || rawKaos.length > 2000) {
    throw new HttpError(400, '一度に投入できる注記が多すぎます。コマを分けてください');
  }

  const defaultProv: Provenance = body.inference ? 'auto' : 'imported';

  const chars: CharInput[] = rawChars.map((raw: unknown, i: number) => {
    const c = raw as Record<string, unknown>;
    let attrs: Record<string, string> | undefined;
    if (c.attrs !== undefined && c.attrs !== null) {
      try {
        const p = parseCharAttrsPatch(c.attrs, project.fields?.char ?? []);
        attrs = Object.fromEntries(Object.entries(p).filter((e): e is [string, string] => e[1] !== null));
      } catch (e) {
        if (e instanceof CharAttrsError) throw new HttpError(400, `chars[${i}]: ${e.message}`);
        throw e;
      }
    }
    return {
      b: requireBox(c.b, `chars[${i}]`),
      text: typeof c.t === 'string' ? c.t : '',
      detScore: typeof c.s === 'number' ? c.s : 1,
      recScore: typeof c.r === 'number' ? c.r : null,
      readingOrder: typeof c.o === 'number' ? Math.round(c.o) : i,
      provenance: asProvenance(c.st, defaultProv),
      // 書き出した対 (`at` = モデルの出力) をそのまま戻せるようにする。
      // 無ければ provenance から決まる (storage/d1/annotations.ts の autoTextOf)。
      autoText: typeof c.at === 'string' ? c.at : undefined,
      attrs,
    };
  });

  const kaos: KaoInput[] = rawKaos.map((raw: unknown, i: number) => {
    const k = raw as Record<string, unknown>;
    let attrs: Record<string, string> | undefined;
    if (k.attrs !== undefined && k.attrs !== null) {
      try {
        const p = parseCharAttrsPatch(k.attrs, project.fields?.region ?? []);
        attrs = Object.fromEntries(Object.entries(p).filter((e): e is [string, string] => e[1] !== null));
      } catch (e) {
        if (e instanceof CharAttrsError) throw new HttpError(400, `kaos[${i}]: ${e.message}`);
        throw e;
      }
    }
    return {
      b: requireBox(k.b, `kaos[${i}]`),
      person: typeof k.p === 'string' ? k.p : '',
      personId: typeof k.pid === 'string' ? k.pid : null,
      detScore: typeof k.s === 'number' ? k.s : 1,
      provenance: asProvenance(k.st, defaultProv),
      note: typeof k.nt === 'string' ? k.nt : null,
      // 書き出した対 (`ap` = モデルが出した人物名) をそのまま戻せるようにする。
      // 無ければ provenance から決まる (storage/d1/annotations.ts の autoPersonOf)。
      autoPerson: typeof k.ap === 'string' ? k.ap : undefined,
      // 機械の意見 (migration 0009)。判定ではなく材料なので provenance は動かさない。
      machine: machineOf(k.m),
      attrs,
    };
  });

  // **どちらの経路も一撃で大量の注記を差し替えるので、直前に控えを取る**
  // (docs/COLLABORATION.md §1.2)。以前は activity に件数しか残しておらず、
  // 「モデルを間違えて再推論した」を元に戻せなかった。
  //
  // 控えが取れない場合 (量が多すぎる / 元が空) も処理は続ける。ただし
  // **黙って進めない** — 応答と activity に「控え無し」であることを残す。
  const kind = body.inference ? 'infer' : 'import';
  const snapshot = await ctx.repo.takeSnapshot(id, kind, ctx.user.id);
  if (snapshot) {
    await ctx.repo.logActivity(canvas.projectId, ctx.user.id, [
      {
        canvasId: id,
        kind: 'canvas.snapshot',
        refId: snapshot.id,
        after: { kind, chars: snapshot.nChars, kaos: snapshot.nKaos },
      },
    ]);
  }
  const undo = snapshot ? { snapshotId: snapshot.id } : { snapshotId: null, undoable: false };

  if (body.inference) {
    const inf = body.inference as Record<string, unknown>;
    const result = await ctx.repo.replaceMachineChars(
      id,
      chars,
      {
        detector: typeof inf.detector === 'string' ? inf.detector : 'unknown',
        recognizer: typeof inf.recognizer === 'string' ? inf.recognizer : null,
        method: typeof inf.method === 'string' ? inf.method : 'baseline',
      },
      ctx.user.id,
    );
    await ctx.repo.logActivity(canvas.projectId, ctx.user.id, [
      { canvasId: id, kind: 'canvas.infer', after: { ...result, detector: inf.detector } },
    ]);
    return jsonResponse({ ...result, ...undo });
  }

  const result = await ctx.repo.bulkInsertAnnotations(id, chars, kaos, ctx.user.id);
  await ctx.repo.logActivity(canvas.projectId, ctx.user.id, [
    { canvasId: id, kind: 'canvas.import', after: result },
  ]);
  return jsonResponse({ ...result, ...undo });
});
