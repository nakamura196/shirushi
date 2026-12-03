'use client';

/**
 * A small character that cheers the worker on. It takes the place of the progress bar at the top
 * centre of the koui screen; the viewer can switch between the character and the bar.
 *
 * The bubble always shows the progress (done / total). Only at milestones does the character
 * hop and say something else for a few seconds (never sound), so it does not get in the way:
 *   - the 5th row checked since the page was opened (first time estimate)
 *   - crossing 25 / 50 / 75 % of the page during this visit
 *   - 5 rows left
 *   - all rows checked
 * Tapping the character makes it say the current progress on demand.
 *
 * It never praises speed: rushing a collation check produces misreadings.
 * The time estimate is rounded to minutes and appears only after 5 rows, because the first
 * one or two rows swing the estimate wildly. Gaps longer than IDLE_CAP_MS (coffee, a phone call)
 * are counted as IDLE_CAP_MS so they do not inflate the estimate.
 *
 * The character is chosen per viewer (localStorage); by default a random one appears.
 * Choosing "bar" shows the plain progress bar instead (the pace is still counted, silently).
 * The choice is remembered on that device only (and, when a character is picked explicitly,
 * also saved to the server as the character shown on the project page).
 *
 * Level (migrations/0031): counts checked rows only, never speed. The level is fetched once on mount.
 * During the visit the count is estimated locally as `best at load + rows I newly checked since`
 * (`session`), instead of refetching after every save: no extra request or database read per row,
 * and a level-up is shown at the very moment the row is checked. The server keeps the real
 * high-water mark; the next visit starts from it, so a rare estimate error cannot persist.
 */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';

import { BuddySvg, CHARS, seededChar, type CharId, type Expr } from '@/components/studio/BuddySvg';
import { levelOf } from '@/domain/koui-level';
import { api } from '@/lib/client';

type Choice = CharId | 'random' | 'off';

const STORE_KEY = 'anno-studio:cheer-buddy';
const IDLE_CAP_MS = 3 * 60_000;
const BUBBLE_MS = 6000;
const ETA_AFTER = 5;

const listeners = new Set<() => void>();
function readChoice(): Choice {
  try {
    const v = localStorage.getItem(STORE_KEY);
    if (v === 'random' || v === 'off' || CHARS.some((c) => c.id === v)) return v as Choice;
  } catch {
    /* storage blocked: fall back to random */
  }
  return 'random';
}
function writeChoice(v: Choice) {
  try {
    localStorage.setItem(STORE_KEY, v);
  } catch {
    /* not remembered on this device; nothing else breaks */
  }
  listeners.forEach((f) => f());
}
function subscribeChoice(f: () => void) {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}

const restExprOf = (left: number): Expr => (left === 0 ? 'done' : left <= 5 ? 'almost' : 'normal');

function fmtLeft(ms: number): string {
  if (ms < 60_000) return 'もうすぐ';
  return `約 ${Math.round(ms / 60_000)} 分`;
}

export function CheerBuddy({
  total,
  done,
  session,
  seed,
  bar,
  projectId,
}: {
  total: number;
  done: number;
  /** Rows checked since the page was opened (counted by the parent). */
  session: number;
  /** Page id; picks the character when the choice is "random". */
  seed: string;
  /** The plain progress bar, shown when the viewer picks "bar". */
  bar: ReactNode;
  projectId: string;
}) {
  const choice = useSyncExternalStore(subscribeChoice, readChoice, () => 'random' as Choice);
  const [menu, setMenu] = useState(false);
  // A temporary message over the always-on progress text. `hop` = a milestone (the character moves).
  const [bubble, setBubble] = useState<{ text: string; expr: Expr; hop: boolean; n: number } | null>(null);
  const said_n = useRef(0);

  // Active working time, counted between rows checked in this visit.
  const lastAt = useRef(0);
  const activeMs = useRef(0);
  const prevSession = useRef(session);
  const prevDone = useRef(done);
  const said = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const left = total - done;

  // My level. `base` is the server's value at load; the estimate adds the rows checked since then.
  const [mine, setMine] = useState<{ checked: number; level: number; hidden: boolean; at: number } | null>(null);
  const shownLevel = useRef(1);
  useEffect(() => {
    let live = true;
    api
      .get<{ bestChecked: number; level: number; hidden: boolean }>(`/projects/${projectId}/koui-level`)
      .then((r) => {
        if (!live) return;
        shownLevel.current = r.level;
        // `at`: rows already checked in this visit when the answer came (they may be counted in it already, or not).
        setMine({ checked: r.bestChecked, level: r.level, hidden: r.hidden, at: prevSession.current });
      })
      .catch(() => {
        /* no level shown; nothing else depends on it */
      });
    return () => {
      live = false;
    };
  }, [projectId]);
  const estChecked = mine ? mine.checked + Math.max(0, session - mine.at) : 0;
  const level = mine ? Math.max(mine.level, levelOf(estChecked)) : 1;

  const say = useCallback((text: string, expr: Expr, hop = true) => {
    said_n.current += 1;
    setBubble({ text, expr, hop, n: said_n.current });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setBubble(null), BUBBLE_MS);
  }, []);

  useEffect(() => {
    lastAt.current = Date.now();
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  // React to a row being checked: update the pace, then speak if a milestone was crossed.
  useEffect(() => {
    const before = prevDone.current;
    const grew = session > prevSession.current;
    prevSession.current = session;
    prevDone.current = done;
    if (!grew || total === 0) return;
    const now = Date.now();
    activeMs.current += Math.min(now - lastAt.current, IDLE_CAP_MS);
    lastAt.current = now;

    const rest = total - done;
    const eta = session >= ETA_AFTER ? (activeMs.current / session) * rest : null;
    const tail = eta === null ? '' : `。あと${fmtLeft(eta)}`;
    const pBefore = (100 * before) / total;
    const pAfter = (100 * done) / total;

    let msg: [string, Expr] | null = null;
    if (rest === 0) msg = ['全部確かめたね。おつかれさま', 'done'];
    else if (rest === 5 && !said.current.has('five')) {
      said.current.add('five');
      msg = ['あと 5 行。ゆっくりでいいよ', 'almost'];
    } else {
      for (const [m, label] of [
        [75, '4 分の 3 まで来たよ'],
        [50, '半分まで来たよ'],
        [25, '4 分の 1 終わったよ'],
      ] as const) {
        if (pBefore < m && pAfter >= m && !said.current.has(String(m))) {
          said.current.add(String(m));
          msg = [label + tail, 'cheer'];
          break;
        }
      }
      if (!msg && session === ETA_AFTER && eta !== null)
        msg = [`このペースだと、あと${fmtLeft(eta)}だよ`, 'normal'];
    }
    if (msg) say(...msg);
  }, [session, done, total, say]);

  // Crossing a level threshold: the same hop and coloured bubble as a milestone (it replaces one said at the same moment).
  useEffect(() => {
    if (!mine) return;
    if (level > shownLevel.current) {
      shownLevel.current = level;
      say(`レベル ${level} になりました`, 'cheer');
    }
  }, [level, mine, say]);

  // Tapping the character: say where things stand.
  const status = () => {
    if (left === 0) return say('全部確かめたね。おつかれさま', 'done', false);
    const pct = Math.floor((100 * done) / total);
    const eta = session >= ETA_AFTER ? (activeMs.current / session) * left : null;
    say(
      `あと ${left} 行（${pct}%）${eta === null ? '' : `。このペースで あと${fmtLeft(eta)}`}`,
      restExprOf(left),
      false
    );
  };

  const pick = (v: Choice) => {
    writeChoice(v);
    setMenu(false);
    // An explicit character is also the one drawn on the project page ("random" = let it be seeded by user id).
    if (v !== 'off')
      void api.patch(`/projects/${projectId}/koui-level`, { character: v === 'random' ? null : v }).catch(() => {});
  };
  const toggleHidden = () => {
    const next = !(mine?.hidden ?? false);
    setMine((m) => (m ? { ...m, hidden: next } : m));
    setMenu(false);
    void api.patch(`/projects/${projectId}/koui-level`, { hidden: next }).catch(() => {
      setMine((m) => (m ? { ...m, hidden: !next } : m));
    });
  };

  const id: CharId = choice === 'random' || choice === 'off' ? seededChar(seed) : choice;
  const ch = CHARS.find((c) => c.id === id)!;

  if (total === 0 || choice === 'off') {
    return (
      <>
        {bar}
        {total > 0 && (
          <button
            type="button"
            className="k-buddy-restore"
            onClick={() => pick('random')}
            title="応援係の表示に切り替える"
            aria-label="応援係の表示に切り替える"
          >
            <BuddySvg id={id} expr="normal" stage={level} />
          </button>
        )}
      </>
    );
  }

  return (
    <div className="k-buddy">
      <div className="k-buddy-body">
        <button
          type="button"
          className="k-buddy-char"
          onClick={status}
          title={`${ch.name}${mine ? `（レベル ${level}）` : ''}（押すと進み具合を言います）`}
        >
          <span key={bubble?.n ?? 0} className={`k-buddy-fig ${bubble?.hop ? 'k-hop' : ''}`}>
            <BuddySvg id={id} expr={bubble ? bubble.expr : restExprOf(left)} stage={level} />
          </span>
        </button>
        <button
          type="button"
          className="k-buddy-menu-btn"
          aria-expanded={menu}
          aria-label="応援係の設定"
          onClick={() => setMenu((m) => !m)}
        >
          ⋯
        </button>
        {menu && (
          <div className="k-buddy-menu" role="menu">
            {CHARS.map((c) => (
              <button
                key={c.id}
                type="button"
                role="menuitemradio"
                aria-checked={choice === c.id}
                onClick={() => pick(c.id)}
              >
                <BuddySvg id={c.id} expr="normal" /> {c.name}
              </button>
            ))}
            <button
              type="button"
              role="menuitemradio"
              aria-checked={choice === 'random'}
              onClick={() => pick('random')}
            >
              毎回ランダム
            </button>
            {mine && (
              <button type="button" role="menuitemcheckbox" aria-checked={mine.hidden} onClick={toggleHidden}>
                プロジェクト頁に出さない
              </button>
            )}
            <button type="button" role="menuitem" onClick={() => pick('off')}>
              バー表示にする
            </button>
          </div>
        )}
      </div>
      {/* Always on: the progress. A milestone message replaces it for a few seconds. */}
      <div
        className={`k-buddy-bubble ${bubble ? 'k-said' : ''}`}
        role="status"
        aria-live={bubble ? 'polite' : 'off'}
      >
        {bubble ? (
          bubble.text
        ) : left === 0 ? (
          '全部確かめたね'
        ) : (
          <>
            {mine && <span className="k-buddy-lv">Lv {level}</span>}
            <b>{done}</b> / {total} 行<span className="k-buddy-rest">（あと {left} 行）</span>
          </>
        )}
      </div>
    </div>
  );
}
