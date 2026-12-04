import { Link } from '@/i18n/routing';
import type { HoldsView } from '@/lib/views/holds';
import type { SearchParams } from '@/lib/page-body';
import { HoldsList, type Filter } from './HoldsList';

/** ?status=open|resolved picks the starting filter; anything else shows all. */
const parseFilter = (v: unknown): Filter => (v === 'open' || v === 'resolved' ? v : 'all');
import '../koui/koui-home.css';
import './holds.css';

/**
 * 「これまでの保留」: every hold in the project, open and resolved, one or two lines each.
 * Each opens its own page (holds/[holdId]) with the row, the replies and how it was settled.
 *
 * Holds used to vanish from view once resolved, and the discussion with them. Kept here by source (帖),
 * they work as worked examples next to the guidelines: someone unsure about a row can look up how a
 * similar one was decided.
 */
export async function HoldsPageBody({
  view,
  searchParams,
}: {
  view: HoldsView;
  locale: string;
  searchParams: SearchParams;
}) {
  const { project, holds, hasGuidelines, truncated } = view;
  const id = project.id;

  return (
    <main className="kh kh-past">
      <section className="kh-hero">
        <div className="kh-hero-text">
          <p className="kh-note">{project.title}</p>
          <h1>これまでの保留</h1>
          <p className="kh-desc">
            迷って保留にした行の一覧です。押すと、そのあとのやり取りと、どう決めたかを読めます。同じところで迷ったときの手本になります。
          </p>
          <div className="kh-actions">
            <Link className="kh-sub" href={`/projects/${id}`}>
              ← プロジェクトに戻る
            </Link>
            {hasGuidelines && (
              <Link className="kh-sub" href={`/projects/${id}/guidelines`}>
                作業方針を読む
              </Link>
            )}
          </div>
        </div>
      </section>

      <HoldsList holds={holds} projectId={id} initial={parseFilter(searchParams.status)} />

      {truncated && (
        <p className="kh-note">
          件数が多いため、最初の {holds.length} 件だけを表示しています。残りは API（/api/v1/projects/{id}/holds）で取れます。
        </p>
      )}
    </main>
  );
}
