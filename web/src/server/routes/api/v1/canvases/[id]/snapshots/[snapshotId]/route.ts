import { isStaleWrite } from '@/domain/revision';
import { HttpError, jsonResponse, readJson, requireCanvasRole, withAuth } from '@/lib/api-route';
import { canReviewRole } from '@/storage/types';

/**
 * 控えの時点に戻す — 再推論・一括投入の取り消し (docs/COLLABORATION.md §1.2)。
 *
 *   POST /api/v1/canvases/{id}/snapshots/{snapshotId}
 *
 * **現在の注記は provenance を問わず全部捨てる。** その時点に戻すのが目的なので、
 * `fixed` を残すと控えの中の `fixed` と二重になる。
 * 復元自体も破壊的なので、**戻す直前にもう 1 枚控えを取る**。
 * 「取り消したが、やはり元に戻したい」がここで死なないようにするため。
 *
 * 承認済みのコマは reviewer 以上でないと戻せない。editor が承認を迂回して
 * 中身を入れ替えられてしまうのを防ぐ (段階の差し戻しと同じ理由)。
 *
 * ## 他の人の編集を巻き込まないための `revision`
 *
 * body に `revision` を入れると、**開いていた画面が見ていた版と食い違う場合に 409** を返す。
 * 復元はコマの注記を丸ごと入れ替えるので、「自分が推論を流した後に、別の人が 30 分かけて
 * 直した」状態で取り消しを押すと、その 30 分が消える。エディタは自分が持っている
 * revision を必ず送る。
 *
 * **完全な排他ではない。** 確認から batch までの間に別の書き込みが入る隙間は残る
 * (D1 にはこの 2 つを跨ぐトランザクションが無い)。防ぎたいのは
 * 「数分前の他人の編集を気付かず消す」であって、ミリ秒の競合ではない。
 * そこまで詰めるなら Durable Object が要る (docs/TODO.md H)。
 */
export const POST = withAuth(async (req, ctx, route) => {
  const { id, snapshotId } = await route.params;
  const { canvas, role } = await requireCanvasRole(ctx, id, 'editor');

  if (canvas.status === 'approved' && !canReviewRole(role)) {
    throw new HttpError(403, '承認済みのコマを戻せるのはレビュア以上です');
  }

  const body = await readJson(req).catch(() => ({}) as Record<string, unknown>);
  if (isStaleWrite(body.revision, canvas.revision)) {
    throw new HttpError(
      409,
      'このコマは他の人が更新しています。読み込み直してから取り消してください',
    );
  }

  // 他のコマの控え ID を渡されても通さない。
  const snapshots = await ctx.repo.listSnapshots(id, 50);
  const target = snapshots.find((s) => s.id === snapshotId);
  if (!target) throw new HttpError(404, '控えが見つかりません');

  // 戻す前の状態も控える。これが無いと「取り消しの取り消し」ができない。
  const before = await ctx.repo.takeSnapshot(id, target.kind, ctx.user.id);

  const result = await ctx.repo.restoreSnapshot(snapshotId, ctx.user.id);
  if (!result) throw new HttpError(404, '控えが見つかりません');

  await ctx.repo.logActivity(canvas.projectId, ctx.user.id, [
    {
      canvasId: id,
      kind: 'canvas.restore',
      refId: snapshotId,
      before: { chars: canvas.nChars, kaos: canvas.nKaos },
      after: { ...result, from: target.kind, undoSnapshotId: before?.id ?? null },
    },
  ]);

  return jsonResponse({
    ...result,
    canvas: await ctx.repo.findCanvas(id),
    /** これを渡せば復元自体を取り消せる。控えが取れなかった場合は null。 */
    undoSnapshotId: before?.id ?? null,
  });
});
