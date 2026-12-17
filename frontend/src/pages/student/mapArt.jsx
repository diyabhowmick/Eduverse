import { useId } from 'react'

/* The pieces of the learning map that the overview (MapOverview.jsx) and the full road (LearningMap.jsx) share, so
   the two pages draw the same planets and trophy and agree on where the student is. */

/* Which stop the student is at, over the book's stops (sections) in order. Shared by the overview and the full road,
   so the two pages always agree.
   - lastDone is the furthest stop that is done.
   - Nothing done: the first stop.
   - lastDone is the last stop: -1, no current stop. That covers a finished book, and a book whose last stop is done
     with others skipped; callers tell those apart (every stop done or not) where it matters, e.g. the final trophy.
   - Otherwise: the first stop after lastDone that is not done.
   A stop skipped before the current one stays unread: it is not done, and it is not current. */
export function currentIndex(stops) {
  if (!stops.length) return -1
  let lastDone = -1
  stops.forEach((s, i) => { if (s.done) lastDone = i })
  if (lastDone < 0) return 0
  if (lastDone === stops.length - 1) return -1
  return stops.findIndex((s, i) => i > lastDone && !s.done)
}

/* ---------------- Lit spheres ---------------- */

// [base, rim] for each state
export const ORB = { done: ['#B81C2B', '#FF6B6B'], current: ['#6B38DB', '#B885FF'], ahead: ['#524D6B', '#9994B8'] }
export const R = 24, R_CURRENT = 26.5   // the current stop is about 10% larger, no more
// A colour with every channel multiplied by k: 1.9 is the lit side, 0.35 the shadowed edge.
export const shade = (hex, k) => '#' + [1, 3, 5].map(i => Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * k)).toString(16).padStart(2, '0')).join('')

// badge (optional, the full road only): { r, x, y, fill, w } for the done tick. Without it the tick is drawn exactly as
// the overview always drew it, from the sphere's radius.
export function Sphere({ state, r = state === 'current' ? R_CURRENT : R, badge }) {
  const k = useId().replace(/:/g, '')
  const [base, rim] = ORB[state] || ORB.ahead
  const g = 2.1 * r                    // the outer glow's radius, and so the drawing's extent
  const ring = 1.52 * r, ringY = ring * 0.3
  return (
    <svg className="lj-sphere" width={2 * g} height={2 * g} viewBox={`${-g} ${-g} ${2 * g} ${2 * g}`} aria-hidden="true">
      <defs>
        <radialGradient id={`gl${k}`} gradientUnits="userSpaceOnUse" cx="0" cy="0" r={g}>
          <stop offset="0" stopColor={rim} stopOpacity=".42" /><stop offset="1" stopColor={rim} stopOpacity="0" />
        </radialGradient>
        {/* lit from up and to the left */}
        <radialGradient id={`bd${k}`} gradientUnits="userSpaceOnUse" cx={-0.34 * r} cy={-0.4 * r} r={1.5 * r}>
          <stop offset="0" stopColor={shade(base, 1.9)} /><stop offset=".55" stopColor={base} /><stop offset="1" stopColor={shade(base, 0.35)} />
        </radialGradient>
      </defs>
      <circle className="lj-glow" r={g} fill={`url(#gl${k})`} />
      {/* the planet's ring: the far half behind the body, the near half in front of it */}
      {state === 'current' && <ellipse transform="rotate(-22)" rx={ring} ry={ringY} fill="none" stroke="#B885FF" strokeOpacity=".95" strokeWidth="7.5" />}
      <circle r={r} fill={`url(#bd${k})`} stroke={rim} strokeOpacity=".85" strokeWidth="1.6" />
      <ellipse cx={-0.3 * r} cy={-0.42 * r} rx={0.17 * r} ry={0.1 * r} fill="#fff" fillOpacity=".30" />
      {state === 'current' && <>
        <path transform="rotate(-22)" d={`M ${-ring} 0 A ${ring} ${ringY} 0 0 0 ${ring} 0`} fill="none" stroke="#B885FF" strokeOpacity=".95" strokeWidth="7.5" strokeLinecap="round" />
        <path d={`M ${-0.26 * r} ${-0.36 * r} L ${0.42 * r} 0 L ${-0.26 * r} ${0.36 * r} Z`} fill="#fff" fillOpacity=".95" strokeLinejoin="round" />
      </>}
      {state === 'done' && badge && <g transform={`translate(${badge.x} ${badge.y})`}>
        <circle r={badge.r} fill={badge.fill} stroke="#1A1238" strokeWidth="2" />
        <path d={`M ${-0.45 * badge.r} ${0.02 * badge.r} L ${-0.12 * badge.r} ${0.36 * badge.r} L ${0.48 * badge.r} ${-0.34 * badge.r}`} fill="none" stroke="#fff" strokeWidth={badge.w} strokeLinecap="round" strokeLinejoin="round" />
      </g>}
      {state === 'done' && !badge && <g transform={`translate(${0.74 * r} ${-0.74 * r})`}>
        <circle r={0.38 * r} fill="#22C55E" stroke="#1A1238" strokeWidth="2" />
        <path d={`M ${-0.17 * r} 0 L ${-0.04 * r} ${0.13 * r} L ${0.18 * r} ${-0.13 * r}`} fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      </g>}
    </svg>
  )
}

// muted (the full road only): a grey trophy with no glow, for a unit test not yet passed. Default: the gold one.
export function Trophy({ muted }) {
  const k = useId().replace(/:/g, '')
  return (
    <svg className={'lj-trophy' + (muted ? ' muted' : '')} viewBox="0 0 64 72" aria-hidden="true">
      <defs>
        <linearGradient id={`tg${k}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={muted ? '#D9D5E6' : '#FFF0A8'} /><stop offset=".45" stopColor={muted ? '#9C96B4' : '#FFC83D'} /><stop offset="1" stopColor={muted ? '#5F5A78' : '#C98A12'} />
        </linearGradient>
      </defs>
      <path d="M14 10h36v12c0 12-8 21-18 21S14 34 14 22z" fill={`url(#tg${k})`} />
      <path d="M14 14H6c0 10 5 15 11 16M50 14h8c0 10-5 15-11 16" fill="none" stroke={`url(#tg${k})`} strokeWidth="4" strokeLinecap="round" />
      <rect x="28" y="42" width="8" height="10" fill={muted ? '#7A7593' : '#D99A1E'} />
      <path d="M18 52h28l3 10H15z" fill={`url(#tg${k})`} />
      <rect x="12" y="62" width="40" height="6" rx="2" fill={muted ? '#57526E' : '#B97D10'} />
      <path d="M22 14c0 8 2 14 6 18" fill="none" stroke="#fff" strokeOpacity=".55" strokeWidth="3" strokeLinecap="round" />
    </svg>
  )
}
