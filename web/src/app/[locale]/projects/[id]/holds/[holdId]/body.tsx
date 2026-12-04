import { ShapeCrop } from '@/components/ShapeCrop';
import { Link } from '@/i18n/routing';
import type { HoldDetailView } from '@/lib/views/holds';
import type { SearchParams } from '@/lib/page-body';
import '../../koui/koui-home.css';
import '../holds.css';

const day = (iso: string | null) => (iso ? iso.slice(0, 10) : '');
const who = (name: string) => `${name || '名前なし'} さん`;

/**
 * One hold on its own page: the row (text and image), then the exchange in order —
 * the question, the replies, and how it was settled. Each message has its writer and date above it.
 */
export async function HoldPageBody({
  view,
}: {
  view: HoldDetailView;
  locale: string;
  searchParams: SearchParams;
}) {
  const { project, hold: h } = view;
  const id = project.id;
  const deleted = h.rowText === null;
  const href = `/canvases/${h.canvasId}${!deleted && h.targetId ? `?char=${h.targetId}` : ''}`;
  const where = [h.sourceTitle, h.canvasLabel, h.rowNumber !== null ? `${h.rowNumber} 行目` : '']
    .filter(Boolean)
    .join(' ');

  return (
    <main className="kh kh-past">
      <section className="kh-hero">
        <div className="kh-hero-text">
          <p className="kh-note">
            <Link className="kp-back" href={`/projects/${id}/holds`}>
              ← これまでの保留
            </Link>
          </p>
          <h1>{where || '保留'}</h1>
          <p>
            <span className={`kp-state${h.resolvedAt ? ' is-resolved' : ''}`}>
              {h.resolvedAt ? `解決済み ${day(h.resolvedAt)}` : '未解決'}
            </span>
          </p>
        </div>
      </section>

      <section className="kh-card kp-rowcard">
        <h2>この行</h2>
        {deleted ? (
          <p className="kp-row kp-row-gone">この行は消されました</p>
        ) : (
          <div className="kp-rowbox">
            {h.rowBox && (
              // On a narrow screen the image scrolls sideways instead of being cut off.
              <div className="kp-crop">
                <ShapeCrop
                  imageUrl={h.imageUrl}
                  imageWidth={h.imageWidth}
                  imageHeight={h.imageHeight}
                  b={h.rowBox}
                  size={560}
                  tight
                  alt={h.rowText ?? ''}
                />
              </div>
            )}
            <p className="kp-row">{h.rowText || '（空の行）'}</p>
          </div>
        )}
        <Link className="kp-open" href={href}>
          {deleted ? 'この頁を開く →' : 'この行を開く →'}
        </Link>
      </section>

      <section className="kh-card">
        <h2>やり取り</h2>
        <ol className="kp-timeline">
          <li className="kp-msg is-hold">
            <p className="kp-meta">
              {who(h.userName)}・{day(h.createdAt)}・保留
            </p>
            <p className="kp-body">{h.body}</p>
          </li>
          {h.replies.map((r) => (
            <li key={r.id} className="kp-msg">
              <p className="kp-meta">
                {who(r.userName)}・{day(r.createdAt)}
              </p>
              <p className="kp-body">{r.body}</p>
            </li>
          ))}
          {h.resolvedAt && (
            <li className="kp-msg is-resolution">
              <p className="kp-meta">解決・{day(h.resolvedAt)}</p>
              {h.resolution && <p className="kp-body">決め方: {h.resolution}</p>}
            </li>
          )}
        </ol>
      </section>
    </main>
  );
}
