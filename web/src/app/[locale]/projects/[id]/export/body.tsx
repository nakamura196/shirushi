import { getTranslations } from 'next-intl/server';

import { Link } from '@/i18n/routing';
import { genericLabels } from '@/domain/vocabulary';
import { resolveTask } from '@/domain/task';
import type { ExportView } from '@/lib/views/export';
import { AnnoExportPanel } from './AnnoExportPanel';
import { ExportClient } from './ExportClient';
import '../koui/koui-home.css';
import '@/components/studio/studio-pages.css';

/**
 * 校訂結果を書き出すページ。
 *
 * 書き出しの API (/api/v1/projects/{id}/export) はあったが、画面からの入口が無く、
 * CLI を用意しない限り取り出せなかった (2026-09 ペルソナ評価 S-04)。
 * ここではブラウザが同じ API をページ送りで叩き、1 つのファイルにまとめて保存させる。
 * YOLO 形式などへの変換は CLI の仕事のままにする (同じ変換を 2 か所に持たない)。
 */
export async function ExportPageBody({ view, locale }: { view: ExportView; locale: string }) {
  const { project } = view;
  const id = project.id;
  const t = await getTranslations('Studio');
  // kaos 層の呼び名はプロジェクトごとに変えられる (migrations/0015)。未設定なら元の
  // t('export.xxx') をそのまま使い、表示を変えない。
  const lc = locale === 'en' ? 'en' : 'ja';
  const task = resolveTask(project, lc);
  const vocab = task.vocab;
  const g = vocab.customized ? genericLabels(vocab, lc) : null;

  return (
    <div className="kh kh-gen kh-plain">
    <main className="px-4 py-10">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <p className="text-sm text-neutral-500 dark:text-neutral-400">{project.title}</p>
          <h1 className="text-2xl font-bold text-neutral-900 dark:text-neutral-100">
            {t('export.title')}
          </h1>
        </div>
        <Link
          href={`/projects/${id}`}
          className="text-sm text-neutral-500 hover:underline dark:text-neutral-400"
        >
          ← {t('search.backToProject')}
        </Link>
      </div>

      <p className="mt-6 text-sm text-neutral-700 dark:text-neutral-300">{g ? g.exportIntro : t('export.intro')}</p>

      <div className="mt-6">
        <ExportClient
          projectId={id}
          // プロジェクト設定で決めた書き出しの形式（無ければ JSON Lines だけ）
          profiles={project.exportProfiles ?? []}
          fields={project.fields}
          labels={{
            scope: t('export.scope'),
            approved: t('export.approved'),
            approvedHint: t('export.approvedHint'),
            verified: t('export.verified'),
            verifiedHint: t('export.verifiedHint'),
            all: t('export.all'),
            allHint: t('export.allHint'),
            start: t('export.start'),
            running: t.raw('export.running'),
            done: t.raw('export.done'),
            empty: t('export.empty'),
            failed: t('export.failed'),
            format: t('export.formatTitle'),
            jsonl: t('export.jsonl'),
            jsonlHint: t('export.jsonlHint'),
            profileHint: t('export.profileHint'),
            profileDone: t.raw('export.profileDone'),
            fileTypeTitle: t('export.fileTypeTitle'),
            fileXlsx: t('export.fileXlsx'),
            fileXlsxHint: t('export.fileXlsxHint'),
            fileJson: t('export.fileJson'),
            fileJsonHint: t.raw('export.fileJsonHint'),
            formatTitle: t('export.formatTitle'),
            jsonlFormat: g ? g.exportFormat : t('export.format'),
            profileFormat: t('export.profileFormat'),
            profileFormatJson: t.raw('export.profileFormatJson'),
            cli: t('export.cli'),
          }}
        />
        <AnnoExportPanel
          projectId={id}
          labels={{
            title: t('export.annoTitle'),
            intro: t('export.annoIntro'),
            what: t('export.annoWhat'),
            notes: t('export.annoNotes'),
            chars: t('export.annoChars'),
            scope: t('export.annoScope'),
            scopeProject: t('export.annoScopeProject'),
            format: t('export.annoFormat'),
            formatAnnotations: t('export.annoFormatAnnotations'),
            formatManifest: t('export.annoFormatManifest'),
            formatTei: t('export.annoFormatTei'),
            manifestNeedsSource: t('export.annoManifestNeedsSource'),
            start: t('export.annoStart'),
            running: t.raw('export.running'),
            done: t.raw('export.annoDone'),
            empty: t('export.annoEmpty'),
            failed: t('export.failed'),
          }}
        />
      </div>
    </main>
    </div>
  );
}
