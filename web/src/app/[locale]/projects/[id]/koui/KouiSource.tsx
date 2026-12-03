import { Link } from '@/i18n/routing';
import type { KouiPageProgress } from '@/storage/types';
import { KouiGo } from './KouiGo';
import { Num, Ring } from './KouiHome';
import './koui-home.css';

/**
 * 校異の確認のプロジェクトの帖の画面 (作業者の画面)。入口 (KouiHome) と同じ和紙・墨・朱。
 * 頁ごとに、紙面の小さな画像・確かめた行の割合・朱印 (終えた頁)・コマの状態 (作業中・確認待ち)・
 * いま開いている人 (札) を並べる。
 * コマの一覧・資料情報の欄は、ふつうの画面 (?view=all) に残す。
 */
export function KouiSource({
  projectId,
  projectTitle,
  sourceId,
  title,
  pages,
  prev,
  next,
  me,
  canEdit,
}: {
  projectId: string;
  projectTitle: string;
  sourceId: string;
  title: string;
  pages: KouiPageProgress[];
  prev: { id: string; title: string } | null;
  next: { id: string; title: string } | null;
  me: string | null;
  canEdit: boolean;
}) {
  const rows = pages.reduce((a, p) => a + p.rows, 0);
  const checked = pages.reduce((a, p) => a + p.checked, 0);
  const changed = pages.reduce((a, p) => a + p.changed, 0);
  const isDone = (p: KouiPageProgress) => p.rows > 0 && p.checked >= p.rows;
  const done = pages.filter(isDone).length;
  const pct = rows ? (100 * checked) / rows : 0;
  // 開く頁: 自分の札 → 札の無い未了の頁 → 未了の頁 (入口と同じ考え方。押した瞬間にサーバが選び直す)
  const open = pages.filter((p) => !isDone(p));
  const fallback =
    open.find((p) => p.claim?.userId === me) ?? open.find((p) => !p.claim) ?? open[0] ?? null;
  const active = pages.filter((p) => p.claim);

  return (
    <main className="kh">
      <section className="kh-hero">
        <div className="kh-hero-text">
          <p className="kh-desc">
            <Link href={`/projects/${projectId}`}>← {projectTitle}</Link>
          </p>
          <h1>{title}</h1>
          <p className="kh-desc">
            {pages.length} 頁・{rows.toLocaleString()} 行
          </p>
          <div className="kh-actions">
            {fallback ? (
              <KouiGo
                projectId={projectId}
                fallbackId={fallback.canvasId}
                canEdit={canEdit}
                sourceId={sourceId}
                label="この帖の続きから →"
              />
            ) : (
              <span className="kh-go kh-go-done">この帖は確かめ終わりました 🎉</span>
            )}
            <Link className="kh-sub" href={`/projects/${projectId}/sources/${sourceId}?view=all`}>
              ふつうの画面
            </Link>
          </div>
          {active.length > 0 && (
            <p className="kh-active">
              いま開いている人:{' '}
              {active.map((p) => `${p.label}（${p.claim!.name || '名前なし'} さん）`).join('・')}
            </p>
          )}
        </div>
        <Ring pct={pct} />
        <dl className="kh-nums">
          <Num label="確かめた" value={checked} sub={`/ ${rows.toLocaleString()} 行`} />
          <Num label="そのままで合っていた" value={checked - changed} tone="ok" />
          <Num label="直した" value={changed} tone="shu" />
          <Num label="終えた頁" value={done} sub={`/ ${pages.length}`} />
        </dl>
      </section>

      <section className="kh-card">
        <h2>頁ごと</h2>
        <p className="kh-note">頁を確かめ終えると朱印が押されます。押すと、その頁の確認の画面が開きます。</p>
        <ul className="ks-pages">
          {pages.map((p) => {
            const fin = isDone(p);
            const r = p.rows ? p.checked / p.rows : 0;
            const mine = p.claim?.userId === me;
            return (
              <li
                key={p.canvasId}
                className={[fin ? 'is-done' : r > 0 || p.status === 'in_progress' ? 'is-going' : '', p.claim ? (mine ? 'is-mine' : 'is-held') : '']
                  .filter(Boolean)
                  .join(' ')}
              >
                <Link href={`/canvases/${p.canvasId}`}>
                  <span className="ks-thumb">
                    <img src={p.thumbUrl ?? iiifSmall(p.imageUrl)} alt={p.label} loading="lazy" />
                    {fin && <span className="kh-seal">済</span>}
                    {p.claim && (
                      <span className="ks-claim">{mine ? 'あなたが開いています' : `${p.claim.name || '名前なし'} さんが開いています`}</span>
                    )}
                  </span>
                  <span className="ks-label">
                    {p.label}
                    {/* コマの状態 (canvases.status)。札（いま開いている人）とは別に出す */}
                    {!fin && p.status === 'in_progress' && <span className="ks-stage">作業中</span>}
                    {!fin && p.status === 'needs_review' && <span className="ks-stage is-pend">確認待ち</span>}
                  </span>
                  <span className="kh-bar">
                    <i className="ok" style={{ width: `${p.rows ? (100 * (p.checked - p.changed)) / p.rows : 0}%` }} />
                    <i className="shu" style={{ width: `${p.rows ? (100 * p.changed) / p.rows : 0}%` }} />
                  </span>
                  <span className="kh-chap-n">
                    {p.checked}/{p.rows} 行{p.changed ? `・直し ${p.changed}` : ''}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>

      <nav className="ks-nav">
        {prev ? (
          <Link href={`/projects/${projectId}/sources/${prev.id}`}>← {prev.title}</Link>
        ) : (
          <span />
        )}
        {next ? <Link href={`/projects/${projectId}/sources/${next.id}`}>{next.title} →</Link> : <span />}
      </nav>
    </main>
  );
}

/**
 * IIIF Image API の URL なら、大きさの部分を縦 360px に替えて小さな画像にする。
 * 校異の頁は国立国会図書館の紙面を切り出した URL (…/x,y,w,h/full/0/default.jpg) で、
 * そのまま並べると 1 枚 3,000px 級の画像を頁の数だけ読むことになる。IIIF でなければそのまま。
 */
export function iiifSmall(url: string): string {
  return url.replace(
    /\/(full|max|\d*,\d*|!\d+,\d+|pct:[\d.]+)\/(!?\d+(?:\.\d+)?)\/(default|color|gray|bitonal)\.(jpg|png|webp)$/,
    '/,360/$2/$3.$4',
  );
}
