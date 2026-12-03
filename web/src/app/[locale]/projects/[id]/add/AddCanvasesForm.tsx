'use client';

/**
 * 画像 URL / IIIF マニフェスト URL からコマを登録する。
 *
 * 画像そのものは保存しない。登録時に一度だけブラウザで取得して
 *   - 原寸の width / height (注記の座標の基準なので必須)
 *   - sha256 (後から画像が差し替わったことを検知するため)
 *   - サムネイル data URI (リンク切れ後も一覧が壊れないための保険)
 * だけを取り出してサーバへ送る。
 *
 * ここで取得できない画像は推論も編集もできないので、登録させずに理由を出す。
 */
import { useState } from 'react';
import { useRouter } from '@/i18n/routing';
import { api, ApiError } from '@/lib/client';
import { flattenIiifCollection, looksLikeIiifUrl, parseIiif, parseIiifCollection } from '@/inference/iiif';
import { registerCanvases, rowsFromPages, type CanvasRow as Row } from '@/lib/register-canvases';

interface Labels {
  sourceTitle: string;
  sourceTitlePlaceholder: string;
  urls: string;
  load: string;
  detected: string;
  confirm: string;
  register: string;
  registering: string;
  note: string;
  noProxy: string;
  failed: string;
  collectionFound: string;
  collectionTruncated: string;
  collectionRegister: string;
}

const input =
  'w-full rounded-md border border-neutral-300 px-3 py-2 dark:border-neutral-700 dark:bg-neutral-900';

export function AddCanvasesForm({
  projectId,
  hasProxy,
  labels,
}: {
  projectId: string;
  hasProxy: boolean;
  labels: Labels;
}) {
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failures, setFailures] = useState<{ url: string; reason: string }[]>([]);
  /** Set when the URL is a IIIF Collection: sources are created from the listing, canvases come later. */
  const [collection, setCollection] = useState<{ url: string; label: string; manifests: number; truncated: boolean } | null>(null);

  const resolve = async () => {
    setError(null);
    setFailures([]);
    setCollection(null);
    setBusy(true);
    try {
      const lines = text
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (lines.length === 0) throw new Error('URL を 1 行に 1 つ入力してください。');

      if (lines.length === 1 && looksLikeIiifUrl(lines[0])) {
        const res = await fetch(lines[0], { mode: 'cors' });
        if (!res.ok) throw new Error(`マニフェストを取得できませんでした (HTTP ${res.status})`);
        const json = await res.json();
        const coll = parseIiifCollection(json);
        if (coll) {
          // A collection: list its manifests (sub-collections too, within limits). Nothing else is fetched.
          const flat = await flattenIiifCollection(lines[0], json, async (u) => {
            const r = await fetch(u, { mode: 'cors' });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            return r.json();
          });
          if (!flat || flat.manifests.length === 0) throw new Error('コレクションに史料 (マニフェスト) がありません。');
          setRows(null);
          setCollection({ url: lines[0], label: flat.label, manifests: flat.manifests.length, truncated: flat.truncated });
          return;
        }
        const doc = parseIiif(json);
        if (!doc || doc.pages.length === 0) {
          throw new Error(
            'IIIF マニフェストとして解釈できませんでした。Presentation API v2 / v3 のマニフェスト URL か、画像 URL を直接指定してください。',
          );
        }
        if (!title) setTitle(doc.label || '（無題）');
        setRows(
          rowsFromPages(doc.pages),
        );
      } else {
        setRows(lines.map((u, i) => ({ label: String(i + 1), imageUrl: u })));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '解釈に失敗しました');
    } finally {
      setBusy(false);
    }
  };

  const register = async () => {
    if (!rows) return;
    setBusy(true);
    setError(null);
    try {
      const { source } = await api.post<{ source: { id: string } }>(
        `/projects/${projectId}/sources`,
        {
          title: title.trim() || '（無題）',
          sourceUrl: rows[0]?.iiifCanvasId ? text.trim() : null,
          sourceType: rows[0]?.iiifCanvasId ? 'iiif' : 'urls',
        },
      );

      // 画像の取得と計測はブラウザで行い、サーバへはメタだけ送る (lib/register-canvases.ts)。
      const failed = await registerCanvases(projectId, source.id, rows, {
        onProgress: (done, total) => setProgress({ done, total }),
      });

      // IIIF なら書誌 (マニフェストの metadata など) も入れておく。修正中に原本の情報を
      // 見られるようにするため。**失敗しても登録は成功扱い** — コマは入っており、
      // 書誌は後から CLI (`metadata --iiif`) で入れ直せる。
      if (rows[0]?.iiifCanvasId) {
        await api.post(`/sources/${source.id}/metadata/iiif`, {}).catch((e) => {
          console.warn('[add] 書誌の取り込みに失敗', e);
        });
      }

      if (failed.length) setFailures(failed);
      else router.push(`/projects/${projectId}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : '登録に失敗しました');
    } finally {
      setBusy(false);
    }
  };

  /** Collection: sources from the listing only; each one's canvases are written when it is first opened. */
  const registerCollection = async () => {
    if (!collection) return;
    setBusy(true);
    setError(null);
    try {
      await api.post(`/projects/${projectId}/collection`, { collection: collection.url });
      router.push(`/projects/${projectId}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : '登録に失敗しました');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="mt-6 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
        <label className="block text-sm text-neutral-600 dark:text-neutral-400">
          {labels.sourceTitle}
        </label>
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={labels.sourceTitlePlaceholder}
          className={`mt-1 ${input}`}
        />

        <label className="mt-4 block text-sm text-neutral-600 dark:text-neutral-400">
          {labels.urls}
        </label>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={6}
          className={`mt-1 font-mono text-sm ${input}`}
          placeholder={
            'https://example.ac.jp/iiif/xxx/manifest.json\n\nまたは\n\nhttps://example.ac.jp/img/001.jpg\nhttps://example.ac.jp/img/002.jpg'
          }
        />

        <div className="mt-3 flex items-center gap-3">
          <button
            type="button"
            onClick={() => void resolve()}
            disabled={busy || !text.trim()}
            className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
          >
            {labels.load}
          </button>
          {rows && (
            <span className="text-sm text-neutral-500">
              {rows.length} {labels.detected}
            </span>
          )}
        </div>
      </div>

      {!hasProxy && (
        <p className="mt-4 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
          {labels.noProxy}
        </p>
      )}

      {error && (
        <p className="mt-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
          {error}
        </p>
      )}

      {collection && (
        <div className="mt-6 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
          <h2 className="font-semibold text-neutral-900 dark:text-neutral-100">{collection.label || collection.url}</h2>
          <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">
            {collection.manifests} {labels.collectionFound}
            {collection.truncated ? ` ${labels.collectionTruncated}` : ''}
          </p>
          <button
            type="button"
            onClick={() => void registerCollection()}
            disabled={busy}
            className="mt-4 rounded-md bg-brand-600 px-4 py-2 font-medium text-white hover:bg-brand-700 disabled:opacity-50"
          >
            {busy ? labels.registering : labels.collectionRegister}
          </button>
        </div>
      )}

      {rows && (
        <div className="mt-6 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
          <h2 className="font-semibold text-neutral-900 dark:text-neutral-100">{labels.confirm}</h2>
          <ul className="mt-3 space-y-1 text-xs break-all text-neutral-500 dark:text-neutral-400">
            {rows.slice(0, 20).map((r, i) => (
              <li key={i}>
                {r.label} — {r.imageUrl}
              </li>
            ))}
            {rows.length > 20 && <li>…ほか {rows.length - 20} コマ</li>}
          </ul>

          {progress && (
            <div className="mt-4">
              <div className="h-1.5 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800">
                <div
                  className="h-full bg-brand-600 transition-all"
                  style={{ width: `${(progress.done / progress.total) * 100}%` }}
                />
              </div>
              <p className="mt-1 text-xs text-neutral-500">
                {progress.done} / {progress.total}
              </p>
            </div>
          )}

          <button
            type="button"
            onClick={() => void register()}
            disabled={busy}
            className="mt-4 rounded-md bg-brand-600 px-4 py-2 font-medium text-white hover:bg-brand-700 disabled:opacity-50"
          >
            {busy ? labels.registering : `${rows.length} ${labels.register}`}
          </button>
          <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">{labels.note}</p>
        </div>
      )}

      {failures.length > 0 && (
        <div className="mt-6 rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
          <strong>
            {failures.length} {labels.failed}
          </strong>
          <ul className="mt-2 space-y-1 text-xs break-all">
            {failures.slice(0, 10).map((f, i) => (
              <li key={i}>
                {f.url} — {f.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
