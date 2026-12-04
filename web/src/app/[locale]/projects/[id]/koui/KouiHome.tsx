import { Link } from '@/i18n/routing';
import { monthly, ranking, shiftDay, streak, sum, weekStart, weekly, type Bucket, type RankRow } from '@/domain/koui-stats';
import { BuddySvg, seededChar } from '@/components/studio/BuddySvg';
import type { HelpRequest, KouiBuddyMember, KouiProgress, UnreadThread } from '@/storage/types';
import { KouiGo } from './KouiGo';
import { SortSources } from './SortSources';
import './koui-home.css';

/**
 * 校異の確認のプロジェクトの入口 (作業者の画面)。docs/notes/koui-review.md。
 * 全体と帖ごとの進み具合、自分の今日・今週、週と月ごとの件数（合っていた／直した）、今週・今月の順位、直近の作業者。
 * 設定・参加者はそれぞれの画面 (/settings, /members)、人ごとの件数と書き出しは持ち主だけの管理の画面 (koui-admin) に置く。
 */
/** How many open holds the project page lists; the rest are on /projects/:id/holds. */
const HOLDS_SHOWN = 3;

/** Holds with an unread reply first, then the newest. The list arrives oldest first. */
function latestHolds<T extends { createdAt: string; unread?: boolean }>(holds: T[]): T[] {
  return [...holds]
    .sort((a, b) => Number(!!b.unread) - Number(!!a.unread) || b.createdAt.localeCompare(a.createdAt))
    .slice(0, HOLDS_SHOWN);
}

export function KouiHome({
  projectId,
  title,
  description,
  p,
  holds,
  today,
  me,
  isOwner,
  canEdit,
  hasGuidelines,
  buddies,
  myLevel,
  myReplies,
}: {
  projectId: string;
  title: string;
  description: string;
  p: KouiProgress;
  /** 保留中の行 (行を名指しした、解いていない「見てほしい」コメント)。古い順 */
  holds: (HelpRequest & { unread?: boolean })[];
  /** 'YYYY-MM-DD' (日本時間) */
  today: string;
  me: string | null;
  isOwner: boolean;
  canEdit: boolean;
  /** Whether project guidelines are non-empty; hides the link when blank. */
  hasGuidelines: boolean;
  /** Members who are working here (name, character, stage; no counts). null = not shown (visitors). */
  buddies: KouiBuddyMember[] | null;
  /** The viewer's own level (members only). */
  myLevel: { level: number; checked: number; next: number | null; prev: number } | null;
  /** Threads with replies the viewer has not read (members only). */
  myReplies?: { count: number; threads: UnreadThread[] } | null;
}) {
  const rows = p.sources.reduce((a, s) => a + s.rows, 0);
  const checked = p.sources.reduce((a, s) => a + s.checked, 0);
  const changed = p.sources.reduce((a, s) => a + s.changed, 0);
  const done = p.sources.filter((s) => s.rows > 0 && s.checked >= s.rows).length;
  const pct = rows ? (100 * checked) / rows : 0;
  const mineToday = me ? sum(p.daily, (r) => r.userId === me && r.day === today) : null;
  const w0 = weekStart(today);
  const mineWeek = me ? sum(p.daily, (r) => r.userId === me && r.day >= w0) : null;
  const mineAll = me ? p.workers.find((w) => w.userId === me) : undefined;
  const allToday = sum(p.daily, (r) => r.day === today);
  const days = me ? streak(p.daily, me, today) : 0;
  const weeks = weekly(p.daily, today, 12);
  const months = monthly(p.daily, today, 6);
  const rankWeek = ranking(p, w0);
  const rankMonth = ranking(p, today.slice(0, 8) + '01');

  return (
    <main className="kh">
      <section className="kh-hero">
        <div className="kh-hero-text">
          <h1>{title}</h1>
          {description && <p className="kh-desc">{description}</p>}
          <div className="kh-actions">
            {p.nextCanvasId ? (
              <KouiGo projectId={projectId} fallbackId={p.nextCanvasId} canEdit={canEdit} />
            ) : (
              <span className="kh-go kh-go-done">全部確かめ終わりました 🎉</span>
            )}
            {isOwner && (
              <Link className="kh-sub" href={`/projects/${projectId}/koui-admin`}>
                管理（人ごと・書き出し）
              </Link>
            )}
            <a className="kh-sub" href="https://dl.ndl.go.jp/pid/3437686/1/6" target="_blank" rel="noreferrer">
              凡例（国立国会図書館）↗
            </a>
            {hasGuidelines && (
              <Link className="kh-sub" href={`/projects/${projectId}/guidelines`} target="_blank" rel="noopener">
                作業方針を読む ↗
              </Link>
            )}
            <Link className="kh-sub" href={`/projects/${projectId}/holds`}>
              これまでの保留
            </Link>
            <Link className="kh-sub" href={`/projects/${projectId}?view=all`}>
              ふつうの画面
            </Link>
          </div>
          {p.active.length > 0 && (
            <p className="kh-active">
              いま開いている人: {p.active.map((a) => `${a.name || '名前なし'} さん`).join('・')}
              （人が開いている頁は「続きから始める」で飛ばします）
            </p>
          )}
        </div>
        <Ring pct={pct} />
        <dl className="kh-nums">
          <Num label="確かめた" value={checked} sub={`/ ${rows.toLocaleString()} 行`} />
          <Num label="そのままで合っていた" value={checked - changed} tone="ok" />
          <Num label="直した" value={changed} tone="shu" />
          <Num label="終えた帖" value={done} sub={`/ ${p.sources.length}`} />
          <Num label="今日（みんな）" value={allToday.checked} />
        </dl>
      </section>

      {me && (
        <section className="kh-card kh-me">
          <h2>あなた</h2>
          {myLevel && <MyLevel {...myLevel} />}
          {myReplies && myReplies.count > 0 && (
            <div className="kh-replies">
              <p>
                <b>あなたの保留に返信が {myReplies.count} 件あります</b>
              </p>
              <ul>
                {myReplies.threads.map((t) => (
                  <li key={t.holdId}>
                    <Link href={`/canvases/${t.canvasId}${t.targetId ? `?char=${t.targetId}` : ''}`}>
                      <span className="kh-hold-where">
                        {t.sourceTitle} {t.canvasLabel}
                      </span>
                      <span className="kh-hold-body">{t.body.length > 40 ? `${t.body.slice(0, 40)}…` : t.body}</span>
                      <span className="kh-hold-who">{t.lastReplierName || '名前なし'} さんが返信</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="kh-me-grid">
            <Num label="今日" value={mineToday!.checked} sub={mineToday!.changed ? `うち直した ${mineToday!.changed}` : ''} />
            <Num label="今週" value={mineWeek!.checked} sub={mineWeek!.changed ? `うち直した ${mineWeek!.changed}` : ''} />
            <Num label="これまで" value={mineAll?.checked ?? 0} sub={mineAll?.changed ? `うち直した ${mineAll.changed}` : ''} />
            <Num label="続けている日数" value={days} sub="日" />
          </div>
        </section>
      )}

      {buddies && buddies.length > 0 && (
        <section className="kh-card kh-buddies">
          <h2>作業しているみなさん</h2>
          <ul>
            {buddies.map((b) => (
              <li key={b.userId}>
                <span className="kh-buddy-fig">
                  <BuddySvg id={b.character ?? seededChar(b.userId)} expr="normal" stage={b.stage} />
                </span>
                <span className="kh-buddy-name">{b.name || '名前なし'}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {holds.length > 0 && (
        <section className="kh-card kh-holds">
          <h2>保留中の行（{holds.length}）</h2>
          <p className="kh-note">
            迷って保留にした行のうち、新しいもの {Math.min(HOLDS_SHOWN, holds.length)} 件です。押すと、その行を選んだ状態で頁が開きます。
          </p>
          <ul>
            {latestHolds(holds).map((h) => (
              <li key={h.id}>
                <Link href={`/canvases/${h.canvasId}?char=${h.targetId}`}>
                  <span className="kh-hold-where">
                    {h.sourceTitle} {h.canvasLabel}
                  </span>
                  <span className="kh-hold-body">{h.body}</span>
                  <span className="kh-hold-who">
                    {h.userName || '名前なし'} さん
                    {h.replyCount > 0 && <> ・返信 {h.replyCount} 件</>}
                    {h.unread && <b className="kh-unread"> ●未読</b>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <p className="kh-holds-all">
            <Link href={`/projects/${projectId}/holds?status=open`}>保留をすべて見る（未解決 {holds.length} 件）→</Link>
            {' '}解いたものとそのやり取りも、そこにあります。
          </p>
        </section>
      )}

      <section className="kh-card">
        <h2>帖ごと</h2>
        <p className="kh-note">
          帖を確かめ終えると朱印が押されます。{isOwner && <SortSources projectId={projectId} />}
        </p>
        <ul className="kh-board">
          {p.sources.map((s) => {
            const r = s.rows ? s.checked / s.rows : 0;
            const fin = s.rows > 0 && s.checked >= s.rows;
            return (
              <li key={s.sourceId} className={fin ? 'is-done' : r > 0 ? 'is-going' : ''}>
                <Link href={`/projects/${projectId}/sources/${s.sourceId}`}>
                  <span className="kh-chap">{s.title}</span>
                  <span className="kh-bar">
                    <i className="ok" style={{ width: `${s.rows ? (100 * (s.checked - s.changed)) / s.rows : 0}%` }} />
                    <i className="shu" style={{ width: `${s.rows ? (100 * s.changed) / s.rows : 0}%` }} />
                  </span>
                  <span className="kh-chap-n">
                    {s.checked}/{s.rows} 行・{s.pages} 頁{s.changed ? `・直し ${s.changed}` : ''}
                  </span>
                  {fin && <span className="kh-seal">済</span>}
                </Link>
              </li>
            );
          })}
        </ul>
      </section>

      <div className="kh-two">
        <section className="kh-card">
          <h2>週ごと（直近 12 週）</h2>
          <Bars data={weeks} />
        </section>
        <section className="kh-card">
          <h2>月ごと（直近 6 か月）</h2>
          <Bars data={months} />
        </section>
      </div>

      <div className="kh-two">
        <section className="kh-card">
          <h2>今週の順位</h2>
          <Rank rows={rankWeek} me={me} />
        </section>
        <section className="kh-card">
          <h2>今月の順位</h2>
          <Rank rows={rankMonth} me={me} />
        </section>
      </div>

      <section className="kh-card">
        <h2>直近の作業者</h2>
        {p.workers.length === 0 ? (
          <p className="kh-note">まだだれも作業していません。最初の一人になりましょう。</p>
        ) : (
          <ul className="kh-recent">
            {p.workers.slice(0, 10).map((w) => (
              <li key={w.userId}>
                <Avatar name={w.name} picture={w.picture} />
                <span className="kh-who">{w.name || '（名前なし）'}</span>
                <span className="kh-when">{ago(w.lastAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="kh-legend">
        <i className="ok" /> そのままで合っていた　<i className="shu" /> 直した（消した行を含む）
      </p>
    </main>
  );
}

/** Level and how far to the next one. Counts checked rows only (same as the cheer buddy). */
function MyLevel({ level, checked, next, prev }: { level: number; checked: number; next: number | null; prev: number }) {
  if (next === null) {
    return (
      <p className="kh-level">
        <b>レベル {level}</b>
        <span>いちばん上のレベルです（これまで {checked.toLocaleString()} 行）</span>
      </p>
    );
  }
  const span = Math.max(1, next - prev);
  const pct = Math.min(100, Math.max(0, (100 * (checked - prev)) / span));
  return (
    <div className="kh-level">
      <p>
        <b>レベル {level}</b>
        <span>
          次のレベル {level + 1} まで、あと <strong>{(next - checked).toLocaleString()}</strong> 行
          （{checked.toLocaleString()} / {next.toLocaleString()} 行）
        </span>
      </p>
      <div
        className="kh-level-bar"
        role="progressbar"
        aria-label={`レベル ${level + 1} までの進み具合`}
        aria-valuemin={prev}
        aria-valuemax={next}
        aria-valuenow={checked}
      >
        <i style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function Num({ label, value, sub, tone }: { label: string; value: number; sub?: string; tone?: 'ok' | 'shu' | 'pend' }) {
  return (
    <div className={`kh-num ${tone ? `is-${tone}` : ''}`}>
      <dt>{label}</dt>
      <dd>
        <b>{value.toLocaleString()}</b>
        {sub && <small>{sub}</small>}
      </dd>
    </div>
  );
}

export function Ring({ pct, label }: { pct: number; label?: string }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  return (
    <div className="kh-ring" role="img" aria-label={label ?? `全体の ${pct.toFixed(1)}%`}>
      <svg viewBox="0 0 120 120">
        <circle cx="60" cy="60" r={r} className="track" />
        <circle cx="60" cy="60" r={r} className="fill" strokeDasharray={`${(c * pct) / 100} ${c}`} />
      </svg>
      <span>
        <b>{pct < 10 && pct > 0 ? pct.toFixed(1) : Math.floor(pct)}</b>%
      </span>
    </div>
  );
}

function Bars({ data }: { data: Bucket[] }) {
  const max = Math.max(1, ...data.map((d) => d.checked));
  return (
    <div className="kh-bars">
      {data.map((d) => (
        <div key={d.key} className="kh-col" title={`${d.label}: 確かめた ${d.checked}（直した ${d.changed}）`}>
          <span className="kh-col-n">{d.checked || ''}</span>
          <span className="kh-col-bar">
            <i className="shu" style={{ height: `${(100 * d.changed) / max}%` }} />
            <i className="ok" style={{ height: `${(100 * (d.checked - d.changed)) / max}%` }} />
          </span>
          <span className="kh-col-l">{d.label}</span>
        </div>
      ))}
    </div>
  );
}

const MEDAL = ['🥇', '🥈', '🥉'];

function Rank({ rows, me }: { rows: RankRow[]; me: string | null }) {
  if (rows.length === 0) return <p className="kh-note">この期間の作業はまだありません。</p>;
  const max = Math.max(1, rows[0].checked);
  return (
    <ol className="kh-rank">
      {rows.slice(0, 10).map((r, i) => (
        <li key={r.userId} className={r.userId === me ? 'is-me' : ''}>
          <span className="kh-place">{MEDAL[i] ?? i + 1}</span>
          <Avatar name={r.name} picture={r.picture} />
          <span className="kh-who">{r.name}</span>
          <span className="kh-rank-bar">
            <i style={{ width: `${(100 * r.checked) / max}%` }} />
          </span>
          <span className="kh-rank-n">
            {r.checked.toLocaleString()}
            <small>直し {r.changed}</small>
          </span>
        </li>
      ))}
    </ol>
  );
}

function Avatar({ name, picture }: { name: string; picture: string | null }) {
  if (picture) return <img className="kh-av" src={picture} alt="" referrerPolicy="no-referrer" />;
  return <span className="kh-av">{(name || '?').slice(0, 1)}</span>;
}

/**
 * 「n 分前」「n 時間前」「n 日前」。経った時間で書く。
 * 時刻 (14:05 など) にすると、どの国の時刻かで読み違える (作業者は日本の外にもいる)。
 */
function ago(iso: string): string {
  const m = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60_000));
  if (m < 1) return 'たった今';
  if (m < 60) return `${m} 分前`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} 時間前`;
  return `${Math.floor(h / 24)} 日前`;
}
