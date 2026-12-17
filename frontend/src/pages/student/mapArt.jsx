import { useId } from 'react'

/* The pieces of the learning map that the overview (MapOverview.jsx) and the full road (LearningMap.jsx) share, so
   the two pages draw the same planets and trophy and agree on where the student is. */

/* Which stop the student is at, over the book's stops (sections) in order. Shared by the overview and the full road,
   so the two pages always agree.
   - Every stop done: the book is complete, and there is no current stop (-1). So is a book with no stops.
   - Otherwise, with lastDone the furthest stop that is done (-1 if none): the first stop after lastDone that is not
     done, and if there is none (the last stop is done but others are not), the first stop that is not done at all.
   A stop skipped before the current one stays unread: it is not done, and it is not current. A stop read after the
   current one stays done (red, with its tick) but is not travelled to: the road is dotted there. */
export function currentIndex(stops) {
  if (!stops.length || stops.every(s => s.done)) return -1
  let lastDone = -1
  stops.forEach((s, i) => { if (s.done) lastDone = i })
  const next = stops.findIndex((s, i) => i > lastDone && !s.done)
  return next >= 0 ? next : stops.findIndex(s => !s.done)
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

/* ---------------- The full road's sky props (LearningMap.jsx's RoadMap) ---------------- */
// Each is its own small SVG, absolutely placed with its centre at (x, y) in the road's coordinates.

// The moon's body: lit from the upper left, the same purples as the overview's moon.
export const MOON = ['#856BB3', '#38295C']

// A dim purple moon with four craters and a soft glow.
export function SpaceMoon({ x, y, r }) {
  const k = 'mn' + useId().replace(/:/g, '')
  const g = 1.7 * r
  return (
    <svg className="lmr-prop lmr-moon" width={2 * g} height={2 * g} viewBox={`${-g} ${-g} ${2 * g} ${2 * g}`}
      style={{ left: x - g, top: y - g }} aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id={k + 'g'} gradientUnits="userSpaceOnUse" cx="0" cy="0" r={g}>
          <stop offset="0" stopColor="rgb(158,107,242)" stopOpacity=".30" /><stop offset="1" stopColor="rgb(158,107,242)" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={k + 'b'} cx="36%" cy="32%" r="75%">
          <stop offset="0" stopColor={MOON[0]} /><stop offset="1" stopColor={MOON[1]} />
        </radialGradient>
      </defs>
      <circle r={g} fill={`url(#${k}g)`} />
      <circle r={r} fill={`url(#${k}b)`} />
      <g fill="rgba(0,0,0,0.16)">
        <ellipse cx={-0.32 * r} cy={-0.18 * r} rx={0.2 * r} ry={0.16 * r} />
        <ellipse cx={0.3 * r} cy={0.22 * r} rx={0.15 * r} ry={0.12 * r} />
        <ellipse cx={-0.08 * r} cy={0.52 * r} rx={0.11 * r} ry={0.09 * r} />
        <ellipse cx={0.42 * r} cy={-0.38 * r} rx={0.09 * r} ry={0.07 * r} />
      </g>
    </svg>
  )
}

// Ringed planets' [body, ring] colours, picked by the road's seeded generator: violets and indigos only, like the moons,
// so nothing in the sky can be mistaken for the road (its cyans, --lm-cyan and --lm-cyan-core, are the road's alone).
export const PLANET_HUES = [['#8B5CF6', '#D4C2FF'], ['#6366F1', '#C7CBFF'], ['#7C4DCC', '#C9B3F5'], ['#5146B8', '#B9B4F0']]

// A ringed planet, drawn faint (alpha) so it sits behind the road: the ring's far half behind the body, near half in front.
export function RingedPlanet({ x, y, r, hue, alpha }) {
  const k = 'rp' + useId().replace(/:/g, '')
  const [body, ring] = hue
  const w = 1.9 * r, h = 1.1 * r, rx = 1.75 * r, ry = 0.42 * r
  return (
    <svg className="lmr-prop" width={2 * w} height={2 * h} viewBox={`${-w} ${-h} ${2 * w} ${2 * h}`}
      style={{ left: x - w, top: y - h, opacity: alpha }} aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id={k} cx="36%" cy="32%" r="75%">
          <stop offset="0" stopColor={shade(body, 1.5)} /><stop offset=".55" stopColor={body} /><stop offset="1" stopColor={shade(body, 0.35)} />
        </radialGradient>
      </defs>
      <ellipse transform="rotate(-16)" rx={rx} ry={ry} fill="none" stroke={ring} strokeOpacity=".8" strokeWidth={0.16 * r} />
      <circle r={r} fill={`url(#${k})`} />
      <path transform="rotate(-16)" d={`M ${-rx} 0 A ${rx} ${ry} 0 0 0 ${rx} 0`} fill="none" stroke={ring} strokeOpacity=".8" strokeWidth={0.16 * r} strokeLinecap="round" />
    </svg>
  )
}

// A small rocket with a fading trail, nose along angle (degrees clockwise from straight up), its direction of travel.
export function Rocket({ x, y, angle }) {
  const k = 'rk' + useId().replace(/:/g, '')
  return (
    <svg className="lmr-prop lmr-rocket" width="200" height="200" viewBox="-100 -100 200 200"
      style={{ left: x - 100, top: y - 100 }} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={k} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity=".5" /><stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <g transform={`rotate(${angle.toFixed(1)})`}>
        <path d="M -2.5 26 L 2.5 26 L 1 96 L -1 96 Z" fill={`url(#${k})`} />
        <path d="M -6 22 Q 0 42 6 22 Z" fill="#FFB547" />
        <path d="M -3 22 Q 0 32 3 22 Z" fill="#FFF0A8" />
        <path d="M -9 6 L -17 24 L -8 20 Z M 9 6 L 17 24 L 8 20 Z" fill="#E0212F" />
        <path d="M 0 -30 C 13 -18 12 8 9 22 L -9 22 C -12 8 -13 -18 0 -30 Z" fill="#ECE8F7" />
        <circle cy="-8" r="5" fill="#61C7FF" stroke="#4A3B7A" strokeWidth="2" />
      </g>
    </svg>
  )
}
