/**
 * The cheer-buddy drawings, shared by the koui screen (CheerBuddy) and the project page.
 * Pure SVG, no state: usable from server and client components.
 *
 * The level (stage 1..6) is drawn by layering small accessories over the three base characters
 * (see Accessories); the base drawings are unchanged.
 */

export type CharId = 'sumi' | 'fude' | 'shu';
export type Expr = 'normal' | 'cheer' | 'almost' | 'done';

export const CHARS: { id: CharId; name: string }[] = [
  { id: 'sumi', name: 'すみまる' },
  { id: 'fude', name: 'ふでのすけ' },
  { id: 'shu', name: 'しゅいんちゃん' },
];

/** A stable character for a seed (page id on the koui screen, user id on the project page). */
export function seededChar(seed: string): CharId {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  return CHARS[Math.abs(h) % CHARS.length].id;
}

/** Where each accessory sits on each base drawing: x centre, top of the head, headband y/half-width, scarf y/half-width. */
const GEO: Record<CharId, Geo> = {
  sumi: { x: 50, top: 8, band: [44, 22], scarf: [84, 24] },
  fude: { x: 50, top: 4, band: [18, 18], scarf: [62, 17] },
  shu: { x: 50, top: 4, band: [34, 29], scarf: [86, 21] },
};
interface Geo {
  x: number;
  top: number;
  band: [number, number];
  scarf: [number, number];
}

/** stage 2 sprout, 3 headband, 4 scarf, 5 crown (replaces the sprout), 6 aura (see Aura). */
function Accessories({ stage, g }: { stage: number; g: Geo }) {
  const { x, top } = g;
  const [by, bw] = g.band;
  const [sy, sw] = g.scarf;
  return (
    <g>
      {stage >= 2 && stage < 5 && (
        <g>
          <path d={`M${x} ${top + 2} V${top - 5}`} stroke="#4f9a4f" strokeWidth={2.4} strokeLinecap="round" />
          <path d={`M${x} ${top - 4} q-9 -1 -11 -8 q9 0 11 8z`} fill="#6bbd5b" />
          <path d={`M${x} ${top - 5} q8 -1 10 -8 q-8 0 -10 8z`} fill="#58a84c" />
        </g>
      )}
      {stage >= 3 && (
        <g>
          <path d={`M${x - bw} ${by} Q${x} ${by - 6} ${x + bw} ${by}`} stroke="#e8a33d" strokeWidth={5} fill="none" strokeLinecap="round" />
          <path d={`M${x + bw - 2} ${by - 1} l7 -3 M${x + bw - 2} ${by - 1} l6 5`} stroke="#e8a33d" strokeWidth={3} strokeLinecap="round" />
        </g>
      )}
      {stage >= 4 && (
        <g>
          <path d={`M${x - sw} ${sy} Q${x} ${sy + 6} ${x + sw} ${sy}`} stroke="#3a7ca5" strokeWidth={6} fill="none" strokeLinecap="round" />
          <path d={`M${x + sw - 6} ${sy + 3} l2 12 l7 -3 l-2 -10z`} fill="#3a7ca5" />
        </g>
      )}
      {stage >= 5 && (
        <path
          d={`M${x - 10} ${top + 1} L${x - 11} ${top - 9} L${x - 5} ${top - 4} L${x} ${top - 10} L${x + 5} ${top - 4} L${x + 11} ${top - 9} L${x + 10} ${top + 1}Z`}
          fill="#f2c230"
          stroke="#c99a12"
          strokeWidth={1.2}
          strokeLinejoin="round"
        />
      )}
    </g>
  );
}

/** stage 6: a soft glow behind the character and small stars around it. */
function Aura() {
  const star = (cx: number, cy: number, r: number) =>
    `M${cx} ${cy - r} L${cx + r * 0.3} ${cy - r * 0.3} L${cx + r} ${cy} L${cx + r * 0.3} ${cy + r * 0.3} L${cx} ${cy + r} L${cx - r * 0.3} ${cy + r * 0.3} L${cx - r} ${cy} L${cx - r * 0.3} ${cy - r * 0.3}Z`;
  return (
    <g>
      <circle cx={50} cy={52} r={48} fill="var(--k-accent, #c8a24a)" opacity={0.16} />
      <path d={star(8, 40, 6)} fill="#f2c230" />
      <path d={star(93, 58, 5)} fill="#f2c230" />
      <path d={star(14, 84, 4)} fill="#f2c230" opacity={0.85} />
      <path d={star(88, 90, 4)} fill="#f2c230" opacity={0.85} />
    </g>
  );
}

function Face({
  cx,
  cy,
  s,
  col,
  expr,
}: {
  cx: number;
  cy: number;
  s: number;
  col: string;
  expr: Expr;
}) {
  const ex = 10 * s;
  const r = 2.8 * s;
  const L = cx - ex;
  const R = cx + ex;
  const w = 2 * s;
  return (
    <g>
      {expr === 'normal' && (
        <>
          <circle cx={L} cy={cy} r={r} fill={col} />
          <circle cx={R} cy={cy} r={r} fill={col} />
          <path
            d={`M${cx - 4 * s} ${cy + 8 * s} Q${cx} ${cy + 11.5 * s} ${cx + 4 * s} ${cy + 8 * s}`}
            stroke={col}
            strokeWidth={w}
            fill="none"
            strokeLinecap="round"
          />
        </>
      )}
      {expr === 'cheer' && (
        <>
          <path
            d={`M${L - 3.5 * s} ${cy + s} Q${L} ${cy - 4 * s} ${L + 3.5 * s} ${cy + s}M${R - 3.5 * s} ${cy + s} Q${R} ${cy - 4 * s} ${R + 3.5 * s} ${cy + s}`}
            stroke={col}
            strokeWidth={2.2 * s}
            fill="none"
            strokeLinecap="round"
          />
          <path
            d={`M${cx - 5 * s} ${cy + 7 * s} Q${cx} ${cy + 14 * s} ${cx + 5 * s} ${cy + 7 * s} Z`}
            fill={col}
          />
        </>
      )}
      {expr === 'almost' && (
        <>
          <circle cx={L} cy={cy + s} r={r} fill={col} />
          <circle cx={R} cy={cy + s} r={r} fill={col} />
          <path
            d={`M${L - 4 * s} ${cy - 6 * s} L${L + 3 * s} ${cy - 4 * s}M${R + 4 * s} ${cy - 6 * s} L${R - 3 * s} ${cy - 4 * s}`}
            stroke={col}
            strokeWidth={w}
            strokeLinecap="round"
          />
          <path
            d={`M${cx - 3.5 * s} ${cy + 9 * s} L${cx + 3.5 * s} ${cy + 9 * s}`}
            stroke={col}
            strokeWidth={w}
            strokeLinecap="round"
          />
        </>
      )}
      {expr === 'done' && (
        <>
          <path
            d={`M${L - 3.5 * s} ${cy} Q${L} ${cy + 4 * s} ${L + 3.5 * s} ${cy}M${R - 3.5 * s} ${cy} Q${R} ${cy + 4 * s} ${R + 3.5 * s} ${cy}`}
            stroke={col}
            strokeWidth={2.2 * s}
            fill="none"
            strokeLinecap="round"
          />
          <path
            d={`M${cx - 6 * s} ${cy + 6.5 * s} Q${cx} ${cy + 16 * s} ${cx + 6 * s} ${cy + 6.5 * s} Z`}
            fill={col}
          />
        </>
      )}
      <ellipse
        cx={L - 3 * s}
        cy={cy + 6 * s}
        rx={3.2 * s}
        ry={2 * s}
        fill="#f0a0a0"
        opacity={0.75}
      />
      <ellipse
        cx={R + 3 * s}
        cy={cy + 6 * s}
        rx={3.2 * s}
        ry={2 * s}
        fill="#f0a0a0"
        opacity={0.75}
      />
    </g>
  );
}

function Sparkle({ expr }: { expr: Expr }) {
  const p = { stroke: 'var(--k-ok)', strokeWidth: 2.4, strokeLinecap: 'round' as const };
  if (expr === 'cheer') return <path d="M88 14 l3 -6 M93 22 l6 -2 M84 8 l0 -6" {...p} />;
  if (expr === 'done') return <path d="M12 18 l0 -8 M8 14 l8 0 M88 16 l0 -8 M84 12 l8 0" {...p} />;
  if (expr === 'almost')
    return <path d="M90 30 q4 6 0 10 q-4 -4 0 -10z" fill="var(--k-accent)" opacity={0.8} />;
  return null;
}

export function BuddySvg({ id, expr, stage = 1 }: { id: CharId; expr: Expr; stage?: number }) {
  const g = GEO[id];
  return (
    // The viewBox starts above 0 so the crown and sprout fit over the tallest character.
    <svg viewBox="0 -10 100 110" aria-hidden="true">
      {stage >= 6 && <Aura />}
      {id === 'sumi' && (
        <>
          <path
            d="M50 8 C58 22 82 44 82 64 A32 32 0 0 1 18 64 C18 44 42 22 50 8Z"
            fill="var(--k-buddy-ink)"
          />
          <path
            d="M33 52 q4 -10 10 -16"
            stroke="#fff"
            strokeOpacity={0.25}
            strokeWidth={4}
            fill="none"
            strokeLinecap="round"
          />
          <Face cx={50} cy={64} s={1} col="#fff" expr={expr} />
        </>
      )}
      {id === 'fude' && (
        <>
          <rect x={33} y={4} width={34} height={52} rx={9} fill="#c9a46a" />
          <path d="M33 22 H67" stroke="#a5824c" strokeWidth={2} />
          <rect x={31} y={52} width={38} height={8} rx={2} fill="#a5824c" />
          <path d="M34 60 H66 C68 74 58 88 50 97 C42 88 32 74 34 60Z" fill="var(--k-buddy-ink)" />
          <Face cx={50} cy={36} s={0.85} col="#2b2f3a" expr={expr} />
        </>
      )}
      {id === 'shu' && (
        <>
          <circle cx={50} cy={55} r={38} fill="#c8423a" />
          <circle
            cx={50}
            cy={55}
            r={31}
            fill="none"
            stroke="#fff"
            strokeOpacity={0.35}
            strokeWidth={2}
          />
          <rect x={42} y={4} width={16} height={14} rx={4} fill="#c8423a" opacity={0.85} />
          <Face cx={50} cy={55} s={1} col="#fff" expr={expr} />
        </>
      )}
      <Accessories stage={stage} g={g} />
      <Sparkle expr={expr} />
    </svg>
  );
}
