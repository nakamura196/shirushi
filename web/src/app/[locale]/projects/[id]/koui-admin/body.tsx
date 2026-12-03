import { Link } from '@/i18n/routing';
import type { KouiAdminView } from '@/lib/views/koui-admin';
import '../koui/koui-home.css';

/**
 * 校異の確認のプロジェクトの管理の画面 (持ち主だけ)。docs/notes/koui-review.md。
 * 人ごとの件数 (今日・今週・今月・これまで、直した割合)、読みを変えた行の一覧と、直しの表の書式での書き出し。
 * 設定と参加者の管理は、それぞれの画面 (/projects/{id}/settings, /projects/{id}/members) にある。
 */
export async function KouiAdminPageBody({ view }: { view: KouiAdminView; locale: string }) {
  const { project, people, unknown, deleted, fixesTotal } = view;
  const id = project.id;
  const fixes = view.fixes;
  return (
    <main className="kh">
      <section className="kh-hero">
        <div className="kh-hero-text">
          <p className="kh-desc">
            <Link href={`/projects/${id}`}>← {project.title}</Link>
          </p>
          <h1>管理</h1>
          <p className="kh-desc">人ごとの件数と、読みを変えた行の書き出し。設定と参加者は、それぞれの画面にあります。</p>
          <div className="kh-actions">
            <a className="kh-go" href={`/api/v1/projects/${id}/koui-fixes`}>
              直しの表を書き出す（TSV・{fixesTotal} 行）
            </a>
            <Link className="kh-sub" href={`/projects/${id}/settings`}>
              設定
            </Link>
            <Link className="kh-sub" href={`/projects/${id}/members`}>
              参加者
            </Link>
          </div>
        </div>
      </section>

      <section className="kh-card">
        <h2>人ごと</h2>
        {people.length === 0 ? (
          <p className="kh-note">まだだれも作業していません。</p>
        ) : (
          <div className="kh-table-wrap">
            <table className="kh-table">
              <thead>
                <tr>
                  <th>作業者</th>
                  <th>今日</th>
                  <th>今週</th>
                  <th>今月</th>
                  <th>これまで</th>
                  <th>うち直した</th>
                  <th>直した割合</th>
                  <th>最後の作業</th>
                </tr>
              </thead>
              <tbody>
                {people.map((w) => (
                  <tr key={w.userId}>
                    <td>{w.name || '（名前なし）'}</td>
                    <td>{w.today.checked}</td>
                    <td>{w.week.checked}</td>
                    <td>{w.month.checked}</td>
                    <td>{w.checked}</td>
                    <td>{w.changed}</td>
                    <td>{w.checked ? `${((100 * w.changed) / w.checked).toFixed(1)}%` : '—'}</td>
                    <td>{new Date(w.lastAt).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="kh-note">
          直した割合が他の人より極端に低い人は、見落としていないか抜き取りで確かめてください（順位のために急いでいないか）。
          {unknown > 0 && ` 参加者の一覧に無い作業者が ${unknown} 人います。`}
        </p>
      </section>

      <section className="kh-card">
        <h2>
          読みを変えた行（{fixesTotal} 行、うち消した行 {deleted}）
        </h2>
        {fixesTotal === 0 ? (
          <p className="kh-note">まだありません。</p>
        ) : (
          <div className="kh-table-wrap">
            <table className="kh-table">
              <thead>
                <tr>
                  <th>帖</th>
                  <th>頁</th>
                  <th>群</th>
                  <th>行</th>
                  <th>直す前</th>
                  <th>直した後</th>
                </tr>
              </thead>
              <tbody>
                {fixes.map((f, i) => (
                  <tr key={i}>
                    <td>{f.sourceTitle}</td>
                    <td>
                      <Link href={`/canvases/${f.canvasId}`}>{f.page}</Link>
                    </td>
                    <td>{f.group}</td>
                    <td>{f.line}</td>
                    <td className="kh-before">{f.before}</td>
                    <td className="kh-after">{f.after || <em>（行を消す）</em>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {fixesTotal > fixes.length && <p className="kh-note">先頭の 200 行だけを出しています。全部は書き出しで。</p>}
      </section>
    </main>
  );
}
