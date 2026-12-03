'use client';

import { useState } from 'react';

import type { ExportProfile } from '@/domain/exportProfile';
import type { ExportPage as ExportPageRows, ExportPageItem, ExportSourceInfo, ReadingTable } from '@/domain/exportRows';
import type { ProjectFields } from '@/domain/fields';
import { api, ApiError } from '@/lib/client';

export interface ExportLabels {
  scope: string;
  approved: string;
  approvedHint: string;
  verified: string;
  verifiedHint: string;
  all: string;
  allHint: string;
  start: string;
  /** `{n}` = 読み終えたコマ数 */
  running: string;
  /** `{n}` = 書き出したコマ数 */
  done: string;
  empty: string;
  failed: string;
  /** 以下は、プロジェクト設定で書き出しの形式を決めたプロジェクトでだけ使う */
  format: string;
  jsonl: string;
  jsonlHint: string;
  /** 設定した形式の説明（形式の選択肢の下に出す） */
  profileHint: string;
  /** `{n}` = 書き出した行数 */
  profileDone: string;
  fileTypeTitle: string;
  fileXlsx: string;
  fileXlsxHint: string;
  fileJson: string;
  fileJsonHint: string;
  /** 画面下の「ファイルの形」。選んだ形式の説明を出す */
  formatTitle: string;
  jsonlFormat: string;
  profileFormat: string;
  profileFormatJson: string;
  /** 学習用の形への変換は CLI で、という案内。JSON Lines のときだけ出す */
  cli: string;
}

/** 'jsonl' = 学習用の JSON Lines。それ以外は設定した形式の id。 */
type FileType = 'xlsx' | 'json';

interface ExportApiPage {
  items: ExportPageItem[];
  sources?: Record<string, ExportSourceInfo>;
  nextAfter: string | null;
}

/** 親字 → 音訓・大漢和の表（scripts/build_unihan_jiten.py）。書き出す時にだけ読む。 */
async function loadReadings(): Promise<ReadingTable> {
  const base = process.env.NEXT_PUBLIC_BASE_PATH ?? '';
  const res = await fetch(`${base}/data/unihan-jiten.json`);
  if (!res.ok) throw new Error(`unihan-jiten.json: ${res.status}`);
  return ((await res.json()) as { chars: ReadingTable }).chars;
}

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

type Scope = 'approved' | 'verified' | 'all';

/** 範囲 → API の引数。既定 (引数なし) は人が確認した注記だけ。 */
const QUERY: Record<Scope, string> = {
  approved: '&approved=1',
  verified: '',
  all: '&all=1',
};

/**
 * 書き出しをページ送りで取り、保存させる。
 * Worker のメモリに全部は載らないので API 側が 50 コマずつ返す。ここで繋ぐ。
 *
 * 既定は 1 行 1 コマの JSON Lines（学習データ向け）。プロジェクト設定で書き出しの形式を決めてあれば、
 * その列の表を Excel か JSON で出せる（docs/FIELD_DEFINITIONS.md §7）。
 * 表の行は、サーバの `/export/rows` と同じ純関数（domain/exportRows.ts）でここで組み立てる。
 */
export function ExportClient({
  projectId,
  labels,
  profiles,
  fields,
}: {
  projectId: string;
  labels: ExportLabels;
  /** プロジェクトに設定された書き出しの形式。無ければ空 */
  profiles: ExportProfile[];
  fields: ProjectFields | null;
}) {
  const [scope, setScope] = useState<Scope>('approved');
  const [format, setFormat] = useState<string>('jsonl');
  const [fileType, setFileType] = useState<FileType>('xlsx');
  const [busy, setBusy] = useState(false);
  const [seen, setSeen] = useState(0);
  const [message, setMessage] = useState<string | null>(null);

  const profile = format === 'jsonl' ? null : (profiles.find((p) => p.id === format) ?? null);

  const run = async () => {
    setBusy(true);
    setMessage(null);
    setSeen(0);
    const lines: string[] = [];
    const pagesOut: ExportPageRows[] = [];
    let after: string | null = null;
    let pages = 0;
    try {
      // 行を組む部品と音訓の表は、設定した形式を選んだ時にだけ読む
      const rowsMod = profile ? await import('@/domain/exportRows') : null;
      const readings = profile && rowsMod && rowsMod.needsReadings(profile) ? await loadReadings() : {};
      const sources: Record<string, ExportSourceInfo> = {};
      do {
        const q: string = `limit=50${QUERY[scope]}${profile ? '&meta=1' : ''}${after ? `&after=${encodeURIComponent(after)}` : ''}`;
        const r: ExportApiPage = await api.get(`/projects/${projectId}/export?${q}`);
        if (profile) {
          Object.assign(sources, r.sources ?? {});
          // 史料はページをまたいで届くので、行にするのは全部読み終えてから
          for (const it of r.items) pagesOut.push({ sourceId: it.sourceId ?? '', canvas: it, source: null });
        } else {
          for (const it of r.items) lines.push(JSON.stringify(it));
        }
        after = r.nextAfter;
        pages += 1;
        setSeen(pages * 50);
      } while (after);

      if (profile && rowsMod) {
        // API はコマ ID 順に返すので、表の行の順（史料 → 画像の並び → ラベル）に並べ直す
        for (const p of pagesOut) p.source = p.sourceId ? (sources[p.sourceId] ?? null) : null;
        const rows = rowsMod
          .sortExportPages(pagesOut)
          .flatMap((p) => rowsMod.exportRows(profile, p.canvas, p.source, fields, readings));
        if (rows.length === 0) {
          setMessage(labels.empty);
          return;
        }
        const header = rowsMod.profileHeader(profile);
        if (fileType === 'json') {
          save(
            new Blob([JSON.stringify({ header, rows })], { type: 'application/json' }),
            `${projectId}-${scope}-${profile.id}.json`
          );
        } else {
          const xlsxMod = await import('@/domain/xlsx');
          const bytes = xlsxMod.buildXlsx(profile.name.replace(/[[\]:*?/\\]/g, '').slice(0, 31) || 'sheet', [header, ...rows]);
          save(
            new Blob([bytes as BlobPart], {
              type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            }),
            `${projectId}-${scope}-${profile.id}.xlsx`
          );
        }
        setMessage(labels.profileDone.replace('{n}', String(rows.length)));
        return;
      }

      if (lines.length === 0) {
        setMessage(labels.empty);
        return;
      }
      save(
        new Blob([lines.join('\n') + '\n'], { type: 'application/x-ndjson' }),
        `${projectId}-${scope}.jsonl`
      );
      setMessage(labels.done.replace('{n}', String(lines.length)));
    } catch (e) {
      setMessage(`${labels.failed}${e instanceof ApiError ? `（${e.message}）` : ''}`);
    } finally {
      setBusy(false);
    }
  };

  const options: { value: Scope; label: string; hint: string }[] = [
    { value: 'approved', label: labels.approved, hint: labels.approvedHint },
    { value: 'verified', label: labels.verified, hint: labels.verifiedHint },
    { value: 'all', label: labels.all, hint: labels.allHint },
  ];

  const formats: { value: string; label: string; hint: string }[] = [
    { value: 'jsonl', label: labels.jsonl, hint: labels.jsonlHint },
    ...profiles.map((p) => ({ value: p.id, label: p.name || p.id, hint: labels.profileHint })),
  ];

  return (
    <>
      <div className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
        {profiles.length > 0 && (
          <fieldset disabled={busy} className="mb-5">
            <legend className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
              {labels.format}
            </legend>
            {formats.map((o) => (
              <label key={o.value} className="mt-3 flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  name="format"
                  value={o.value}
                  checked={format === o.value}
                  onChange={() => setFormat(o.value)}
                  className="mt-1"
                />
                <span>
                  <span className="text-neutral-900 dark:text-neutral-100">{o.label}</span>
                  <span className="block text-xs text-neutral-500 dark:text-neutral-400">
                    {o.hint}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        {profile && (
          <fieldset disabled={busy} className="mb-5">
            <legend className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
              {labels.fileTypeTitle}
            </legend>
            {(
              [
                ['xlsx', labels.fileXlsx, labels.fileXlsxHint],
                ['json', labels.fileJson, labels.fileJsonHint],
              ] as const
            ).map(([value, label, hint]) => (
              <label key={value} className="mt-3 flex items-start gap-2 text-sm">
                <input
                  type="radio"
                  name="fileType"
                  value={value}
                  checked={fileType === value}
                  onChange={() => setFileType(value)}
                  className="mt-1"
                />
                <span>
                  <span className="text-neutral-900 dark:text-neutral-100">{label}</span>
                  <span className="block text-xs text-neutral-500 dark:text-neutral-400">{hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
        )}
        <fieldset disabled={busy}>
          <legend className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
            {labels.scope}
          </legend>
          {options.map((o) => (
            <label key={o.value} className="mt-3 flex items-start gap-2 text-sm">
              <input
                type="radio"
                name="scope"
                value={o.value}
                checked={scope === o.value}
                onChange={() => setScope(o.value)}
                className="mt-1"
              />
              <span>
                <span className="text-neutral-900 dark:text-neutral-100">{o.label}</span>
                <span className="block text-xs text-neutral-500 dark:text-neutral-400">
                  {o.hint}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
        <button
          type="button"
          onClick={() => void run()}
          disabled={busy}
          className="mt-4 rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
        >
          {busy ? labels.running.replace('{n}', String(seen)) : labels.start}
        </button>
        {message && (
          <p className="mt-3 text-sm text-neutral-700 dark:text-neutral-300" role="status">
            {message}
          </p>
        )}
      </div>

      {/* 画面下の説明も、選んだ形式に合わせて替える */}
      <h2 className="mt-10 font-semibold text-neutral-900 dark:text-neutral-100">
        {labels.formatTitle}
      </h2>
      <p className="mt-2 text-sm text-neutral-700 dark:text-neutral-300">
        {profile ? (fileType === 'json' ? `${labels.profileFormat} ${labels.profileFormatJson}` : labels.profileFormat) : labels.jsonlFormat}
      </p>
      {!profile && (
        <p className="mt-2 text-sm text-neutral-700 dark:text-neutral-300">{labels.cli}</p>
      )}
    </>
  );
}
