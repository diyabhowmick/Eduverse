import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate } from 'react-router-dom'
import { useBlink } from '../../blink'
import '../../learning-map.css'

/* The Learning map's front page: a hero with the book's progress, five stops of the road around where the student is,
   and three cards. Every figure is read from the same /map response the road uses (plus Home's minutes for this book,
   when Home reports them), so nothing here is invented and nothing disagrees with the road.

   Everything is drawn in CSS or inline SVG; the only images are Eddie's existing poses. */

const WINDOW = 5

/* The one place a stop's state is decided: 'done', 'current' or 'ahead'.

   There is no 'locked': the app lets a student open any section, so a padlock that opens when tapped would be
   dishonest. If access is ever restricted, return 'locked' from here (and give .lj-stop.locked a look in
   learning-map.css); everything that draws a stop goes through this function. */
export function stopState(stop) {
  if (stop.done) return 'done'
  if (stop.current) return 'current'
  return 'ahead'
}

const readUrl = (bookId, s) => `/student/read/${bookId}?ch=${s.ch.number}&sec=${encodeURIComponent(s.id)}`
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`
const spent = m => (m < 60 ? `${m} min` : `${Math.floor(m / 60)}h ${m % 60 ? `${m % 60}m` : ''}`.trim())

/* Which stop the student is at, over the book's stops in track order: the first stop not done after the furthest one
   that is done, or the first stop if none is done, or -1 when the furthest done stop is the last one (the book is
   finished and the trophy is the marker). A stop skipped before it stays unread: it is not done, and it is not current. */
export function currentIndex(stops) {
  if (!stops.length) return -1
  let lastDone = -1
  stops.forEach((s, i) => { if (s.done) lastDone = i })
  if (lastDone < 0) return 0
  if (lastDone === stops.length - 1) return -1
  return stops.findIndex((s, i) => i > lastDone && !s.done)
}

export default function MapOverview({ id, data, minutes, books = [], onPick, refocus }) {
  const stops = useMemo(() => {
    const all = data.chapters.flatMap(ch => ch.sections.map(s => ({ ...s, ch })))
    const at = currentIndex(all)
    return all.map((s, i) => ({ ...s, current: i === at }))
  }, [data])
  const tests = data.chapters.filter(c => c.test.questions > 0)
  // A unit test counts as passed once it earns a star, the same line the road draws between gold and "attempted".
  const passed = tests.filter(c => c.test.stars > 0).length
  // Recommended next keeps the server's choice, the first section not yet read, as before.
  const here = stops.find(s => s.id === data.current?.section) || stops[stops.length - 1]

  return (
    <div className="page lm">
      <Hero data={data} passed={passed} tests={tests.length} minutes={minutes} />
      <Journey id={id} data={data} stops={stops} books={books} onPick={onPick} refocus={refocus} />
      <div className="lm-cards">
        <Units data={data} />
        <Next id={id} here={here} allDone={data.total > 0 && data.done >= data.total} />
        <Cheer data={data} passed={passed} />
      </div>
    </div>
  )
}

/* ---------------- Eddie, blinking on the shared timer ---------------- */

function Eddie({ pose, className = '' }) {
  const [ready, setReady] = useState(false)
  // Only blink once the closed-eye frame is decoded, so the first blink never flashes an empty frame.
  useEffect(() => {
    let live = true
    const img = new Image()
    img.src = `/eddie/blink/eddie-${pose}.webp`
    img.decode().then(() => live && setReady(true), () => {})
    return () => { live = false }
  }, [pose])
  const shut = useBlink(ready)
  return (
    <span className={'lm-eddie ' + className + (shut ? ' shut' : '')} aria-hidden="true">
      <img className="lm-open" src={`/eddie/eddie-${pose}.webp`} alt="" draggable="false" />
      <img className="lm-shut" src={`/eddie/blink/eddie-${pose}.webp`} alt="" draggable="false" />
    </span>
  )
}

/* ---------------- The sky, behind both dark bands ---------------- */

// A gradient corner to corner, three nebula blooms and a star field, drawn at the band's real size so the blooms sit
// at the right places and the stars come out at one per 900 square pixels whatever the width.
const SKY = ['#160E2A', '#251543', '#191033']
// [colour, alpha, x as a share of the width, y as a share of the height, radius as a multiple of the height]
const BLOOMS = [['#9442EB', 0.38, 0.18, 0.5, 1.5], ['#5C6BFA', 0.22, 0.62, 0.3, 1.2], ['#EB4785', 0.18, 0.92, 0.8, 1.1]]
const PX_PER_STAR = 900

// One fixed pool of stars, seeded, in 0..1 coordinates. A band uses the first n, so the same stars stay put on every
// render and a wider band only adds stars rather than reshuffling them.
const STAR_POOL = (() => {
  let a = 20250917
  const r = () => { a = (a * 16807) % 2147483647; return a / 2147483647 }
  return Array.from({ length: 4000 }, () => ({ x: r(), y: r(), r: 0.4 + r() * 1.3, o: 0.2 + r() * 0.65, tw: r() < 0.12, d: r() * 5 }))
})()

function Sky() {
  const ref = useRef(null)
  const [box, setBox] = useState(null)
  const k = useId().replace(/:/g, '')
  useLayoutEffect(() => {
    const band = ref.current?.parentElement
    if (!band) return
    const fit = () => setBox(b => (b && b.w === band.clientWidth && b.h === band.clientHeight ? b : { w: band.clientWidth, h: band.clientHeight }))
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(band)
    return () => ro.disconnect()
  }, [])
  if (!box || !box.w || !box.h) return <svg ref={ref} className="lm-sky" aria-hidden="true" />
  const { w, h } = box
  const n = Math.min(STAR_POOL.length, Math.round((w * h) / PX_PER_STAR))
  return (
    <svg ref={ref} className="lm-sky" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <defs>
        <linearGradient id={`sk${k}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={SKY[0]} /><stop offset=".5" stopColor={SKY[1]} /><stop offset="1" stopColor={SKY[2]} />
        </linearGradient>
        {BLOOMS.map(([c, al, x, y, rr], i) => (
          <radialGradient key={i} id={`nb${k}${i}`} gradientUnits="userSpaceOnUse" cx={x * w} cy={y * h} r={rr * h}>
            <stop offset="0" stopColor={c} stopOpacity={al} /><stop offset="1" stopColor={c} stopOpacity="0" />
          </radialGradient>
        ))}
      </defs>
      <rect width={w} height={h} fill={`url(#sk${k})`} />
      {BLOOMS.map((_, i) => <rect key={i} width={w} height={h} fill={`url(#nb${k}${i})`} />)}
      <g fill="#fff">
        {STAR_POOL.slice(0, n).map((s, i) => (
          <circle key={i} cx={(s.x * w).toFixed(1)} cy={(s.y * h).toFixed(1)} r={s.r.toFixed(2)} fillOpacity={s.o.toFixed(2)}
            className={s.tw ? 'tw' : undefined} style={s.tw ? { animationDelay: `${s.d.toFixed(2)}s` } : undefined} />
        ))}
      </g>
    </svg>
  )
}

/* ---------------- Lit spheres ---------------- */

// [base, rim] for each state
const ORB = { done: ['#B81C2B', '#FF6B6B'], current: ['#6B38DB', '#B885FF'], ahead: ['#524D6B', '#9994B8'] }
const R = 24, R_CURRENT = 26.5   // the current stop is about 10% larger, no more
// A colour with every channel multiplied by k: 1.9 is the lit side, 0.35 the shadowed edge.
const shade = (hex, k) => '#' + [1, 3, 5].map(i => Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * k)).toString(16).padStart(2, '0')).join('')

function Sphere({ state, r = state === 'current' ? R_CURRENT : R }) {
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
      {state === 'done' && <g transform={`translate(${0.74 * r} ${-0.74 * r})`}>
        <circle r={0.38 * r} fill="#22C55E" stroke="#1A1238" strokeWidth="2" />
        <path d={`M ${-0.17 * r} 0 L ${-0.04 * r} ${0.13 * r} L ${0.18 * r} ${-0.13 * r}`} fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      </g>}
    </svg>
  )
}

/* ---------------- 1. Hero ---------------- */

// A small dim purple moon with craters and a soft glow, about 86px across.
function Moon() {
  const k = useId().replace(/:/g, '')
  const r = 43, g = 62
  return (
    <svg className="lm-moon" width={2 * g} height={2 * g} viewBox={`${-g} ${-g} ${2 * g} ${2 * g}`} aria-hidden="true">
      <defs>
        <radialGradient id={`mgl${k}`} gradientUnits="userSpaceOnUse" cx="0" cy="0" r={g}>
          <stop offset=".55" stopColor="#9A86E0" stopOpacity=".35" /><stop offset="1" stopColor="#9A86E0" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`mbd${k}`} gradientUnits="userSpaceOnUse" cx={-0.34 * r} cy={-0.4 * r} r={1.5 * r}>
          <stop offset="0" stopColor="#A496D6" /><stop offset=".55" stopColor="#5E4F93" /><stop offset="1" stopColor="#241B42" />
        </radialGradient>
      </defs>
      <circle r={g} fill={`url(#mgl${k})`} />
      <circle r={r} fill={`url(#mbd${k})`} stroke="#B3A3EB" strokeOpacity=".45" strokeWidth="1.4" />
      <g fill="#2A2050" fillOpacity=".45">
        <ellipse cx="-14" cy="-6" rx="8" ry="6.5" /><ellipse cx="12" cy="10" rx="6" ry="5" /><ellipse cx="-4" cy="22" rx="4.5" ry="3.6" />
        <ellipse cx="20" cy="-16" rx="3.6" ry="3" /><ellipse cx="-24" cy="14" rx="3" ry="2.5" />
      </g>
      <ellipse cx={-0.3 * r} cy={-0.42 * r} rx={0.17 * r} ry={0.1 * r} fill="#fff" fillOpacity=".22" />
    </svg>
  )
}

function Ring({ percent }) {
  const k = useId().replace(/:/g, '')
  const RR = 52, C = 2 * Math.PI * RR
  const p = Math.max(0, Math.min(100, percent))
  return (
    <div className="lm-ring" role="img" aria-label={`${p}% of the book done`}>
      <svg viewBox="0 0 128 128">
        <defs>
          <linearGradient id={`rg${k}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#61C7FF" /><stop offset="1" stopColor="#B885FF" />
          </linearGradient>
        </defs>
        <circle cx="64" cy="64" r={RR} fill="none" stroke="rgba(255,255,255,.12)" strokeWidth="11" />
        <circle cx="64" cy="64" r={RR} fill="none" stroke={`url(#rg${k})`} strokeWidth="11" strokeLinecap="round"
          strokeDasharray={C} strokeDashoffset={C * (1 - p / 100)} transform="rotate(-90 64 64)" />
      </svg>
      <b>{p}%</b>
    </div>
  )
}

function Hero({ data, passed, tests, minutes }) {
  return (
    <section className="lm-hero lm-band">
      <Sky />
      <Link className="lm-red" to="/student/progress">View details</Link>
      <div className="lm-hero-eddie">
        <div className="lm-perch">
          <Moon />
          <Eddie pose="meditate" className="lm-sitter" />
        </div>
        <div className="lm-say">Let's build your skills!</div>
      </div>
      <div className="lm-hero-progress">
        <h2>Your Progress</h2>
        <Ring percent={data.percent} />
        <dl className="lm-stats">
          <div><dt>Stops done</dt><dd>{data.done}<small> / {data.total}</small></dd></div>
          {tests > 0 && <div><dt>Unit tests passed</dt><dd>{passed}<small> / {tests}</small></dd></div>}
          {minutes != null && <div><dt>Time spent</dt><dd>{spent(minutes)}</dd></div>}
        </dl>
      </div>
    </section>
  )
}

/* ---------------- 2. The journey ---------------- */

// The road between two sphere centres: it leaves each planet heading slightly up and arrives at the next slightly down.
// The handles are 80px long, or 35% of the gap when the stops are closer than that allows, so it never overshoots.
function curve(p, q) {
  const d = Math.min(80, (q.x - p.x) * 0.35)
  return `M ${p.x},${p.y} C ${p.x + d},${p.y - 18} ${q.x - d},${q.y + 18} ${q.x},${q.y}`
}

// Thick and glowing where the student has been, a dim dotted line ahead.
function Segment({ d, lit }) {
  return lit ? <>
    <path d={d} fill="none" stroke="rgba(97,199,255,.22)" strokeWidth="13" strokeLinecap="round" />
    <path d={d} fill="none" stroke="rgba(199,240,255,.95)" strokeWidth="4" strokeLinecap="round" />
  </> : <path d={d} fill="none" stroke="rgba(179,163,235,.55)" strokeWidth="5" strokeDasharray="2 15" strokeLinecap="round" />
}

function Trophy() {
  const k = useId().replace(/:/g, '')
  return (
    <svg className="lj-trophy" viewBox="0 0 64 72" aria-hidden="true">
      <defs>
        <linearGradient id={`tg${k}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#FFF0A8" /><stop offset=".45" stopColor="#FFC83D" /><stop offset="1" stopColor="#C98A12" />
        </linearGradient>
      </defs>
      <path d="M14 10h36v12c0 12-8 21-18 21S14 34 14 22z" fill={`url(#tg${k})`} />
      <path d="M14 14H6c0 10 5 15 11 16M50 14h8c0 10-5 15-11 16" fill="none" stroke={`url(#tg${k})`} strokeWidth="4" strokeLinecap="round" />
      <rect x="28" y="42" width="8" height="10" fill="#D99A1E" />
      <path d="M18 52h28l3 10H15z" fill={`url(#tg${k})`} />
      <rect x="12" y="62" width="40" height="6" rx="2" fill="#B97D10" />
      <path d="M22 14c0 8 2 14 6 18" fill="none" stroke="#fff" strokeOpacity=".55" strokeWidth="3" strokeLinecap="round" />
    </svg>
  )
}

/* The book's name in the journey band, and the way to switch books: a button that opens a listbox of the student's
   books (the picker's own list). Enter or Space opens it, the arrows move, Enter or Space chooses, Escape closes. The
   list is placed against the button outside the band, which clips. With one book it is the plain pill, not a control. */
function BookSwitch({ id, title, books, onPick, refocus }) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [pos, setPos] = useState(null)
  const btn = useRef(null), list = useRef(null)
  const k = 'bk' + useId().replace(/:/g, '')
  const sel = books.findIndex(b => String(b.id) === String(id))

  useEffect(() => { if (refocus) btn.current?.focus({ preventScroll: true }) }, [])   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) list.current?.focus() }, [open])
  useEffect(() => { if (open) list.current?.querySelector(`#${k}-${active}`)?.scrollIntoView({ block: 'nearest' }) }, [open, active, k])
  // It is placed against the button, so a click elsewhere, a scroll of the page or a resize closes it.
  useEffect(() => {
    if (!open) return
    const down = e => { if (!list.current?.contains(e.target) && !btn.current?.contains(e.target)) setOpen(false) }
    const away = e => { if (!list.current?.contains(e.target)) setOpen(false) }
    const resize = () => setOpen(false)
    document.addEventListener('mousedown', down)
    addEventListener('scroll', away, true)
    addEventListener('resize', resize)
    return () => { document.removeEventListener('mousedown', down); removeEventListener('scroll', away, true); removeEventListener('resize', resize) }
  }, [open])

  if (books.length < 2) return <span className="lj-pill">{title}</span>

  const show = () => {
    const r = btn.current.getBoundingClientRect()
    const up = r.bottom + 340 > innerHeight && r.top > 340
    setPos({ left: r.left, top: up ? r.top - 6 : r.bottom + 6, up, min: r.width })
    setActive(Math.max(0, sel))
    setOpen(true)
  }
  const close = () => { setOpen(false); btn.current?.focus() }
  const choose = i => { close(); const b = books[i]; if (b && String(b.id) !== String(id)) onPick?.(String(b.id)) }
  const onKey = e => {
    const last = books.length - 1
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(last, a + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(0, a - 1)) }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0) }
    else if (e.key === 'End') { e.preventDefault(); setActive(last) }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(active) }
    else if (e.key === 'Escape') { e.preventDefault(); close() }
    else if (e.key === 'Tab') setOpen(false)
  }

  return <>
    <button ref={btn} type="button" className="lj-pill lj-pill-btn" aria-haspopup="listbox" aria-expanded={open}
      aria-controls={open ? k : undefined} aria-label={`Book: ${title}. Switch book`}
      onClick={() => (open ? setOpen(false) : show())}
      onKeyDown={e => { if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !open) { e.preventDefault(); show() } }}>
      <span className="lj-pill-t">{title}</span>
      <svg className="lj-chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </button>
    {open && pos && createPortal(
      <ul ref={list} id={k} className={'lj-menu' + (pos.up ? ' up' : '')} role="listbox" tabIndex={-1} aria-label="Choose a book"
        aria-activedescendant={`${k}-${active}`} onKeyDown={onKey} style={{ left: pos.left, top: pos.top, minWidth: pos.min }}>
        {books.map((b, i) => (
          <li key={b.id} id={`${k}-${i}`} role="option" aria-selected={i === sel}
            className={(i === active ? 'active' : '') + (i === sel ? ' sel' : '')}
            onMouseEnter={() => setActive(i)} onMouseDown={e => e.preventDefault()} onClick={() => choose(i)}>
            <span className="lj-menu-tick" aria-hidden="true">{i === sel && <Tick />}</span>
            <span className="lj-menu-t">{b.title}</span>
            <small>{[b.board, b.grade && 'Class ' + b.grade, b.subject].filter(Boolean).join(' · ')}</small>
          </li>
        ))}
      </ul>, document.body)}
  </>
}

function Journey({ id, data, stops, books, onPick, refocus }) {
  const nav = useNavigate()
  const track = useRef(null)
  const n = stops.length
  // Where the student is: the current stop, or past the last one when the book is finished.
  const cur = stops.findIndex(s => s.current)
  const at = cur < 0 ? n : cur
  // At most five stops, centred on the student and clamped at the ends of the book.
  const start = n <= WINDOW ? 0 : Math.max(0, Math.min(at - 2, n - WINDOW))
  const shown = stops.slice(start, start + WINDOW)
  const after = n - (start + shown.length)
  // The trophy only when the window reaches the last stop: anywhere else it would say the end is one step away.
  const trophy = after === 0

  // Segment k runs from the k-th shown stop to the next one (or to the trophy). It is lit when the stop it leads to is
  // at or before the student, so the cyan runs unbroken up to the current planet and never past it. The segment into
  // the trophy (index n) is lit only when every stop is done, not merely the last one.
  const allDone = n > 0 && stops.every(s => s.done)
  const lit = k => (start + k + 1 < n ? start + k + 1 <= at : allDone)

  // The road is drawn from the spheres' measured centres (relative to the track, scroll included), so it follows the
  // layout at any width. Nothing is drawn until they are measured. The same pass decides whether the track needs a
  // scrollbar: only when its content is genuinely wider than it.
  const row = useRef(null)
  const [pts, setPts] = useState(null)
  const [scrolls, setScrolls] = useState(false)
  const ids = shown.map(s => s.id).join('|')
  useLayoutEffect(() => {
    const el = track.current, r = row.current
    if (!el || !r) return
    const measure = () => {
      const t = el.getBoundingClientRect()
      setPts({
        c: [...r.querySelectorAll('.lj-slot')].map(s => {
          const b = s.getBoundingClientRect()
          return { x: Math.round(b.left + b.width / 2 - t.left + el.scrollLeft), y: Math.round(b.top + b.height / 2 - t.top + el.scrollTop) }
        }),
        h: r.offsetTop + r.offsetHeight,
      })
      setScrolls(el.scrollWidth > el.clientWidth + 2)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el); ro.observe(r)
    addEventListener('resize', measure)
    return () => { ro.disconnect(); removeEventListener('resize', measure) }
  }, [ids, id])   // a different book can have the same section ids, so the book is part of the key

  // On a narrow screen the track scrolls sideways; open it with the student's stop in view.
  useLayoutEffect(() => {
    const el = track.current
    const me = el?.querySelector('.lj-stop.current')
    if (!el) return
    el.scrollLeft = 0
    if (me && scrolls) el.scrollLeft = me.offsetLeft + me.offsetWidth / 2 - el.clientWidth / 2
  }, [start, scrolls, id])

  return (
    <section className="lm-journey lm-band">
      <Sky />
      <div className="lj-intro">
        <BookSwitch id={id} title={data.book.title} books={books} onPick={onPick} refocus={refocus} />
        <h2>Your Learning Journey</h2>
        <p>Each section you read lights up the road a little further towards the trophy.</p>
        <Link className="lm-btn" to={{ search: `?book=${id}&view=road` }}>View full roadmap</Link>
      </div>
      <div className="lj-track" ref={track} style={{ overflowX: scrolls ? 'auto' : 'hidden' }}>
        {pts && pts.c.length > 1 && (
          <svg className="lj-road" width={pts.c[pts.c.length - 1].x + 10} height={pts.h} aria-hidden="true">
            {pts.c.slice(1).map((q, i) => <Segment key={i} d={curve(pts.c[i], q)} lit={lit(i)} />)}
          </svg>
        )}
        <div className="lj-row" ref={row}>
          {start > 0 && <div className="lj-edge"><small className="lj-more">+{start} earlier</small></div>}
          {shown.map((s, i) => {
            const st = stopState(s)
            const j = start + i
            return [
              i > 0 && <i key={'g' + j} className="lj-gap" />,
              <div key={s.id} className={'lj-stop ' + st}>
                <div className="lj-card">
                  <small>Unit {s.ch.number} · {s.number}</small>
                  <b title={s.title}>{s.title}</b>
                  {st === 'current' && (
                    <button className="lm-btn sm" onClick={() => nav(readUrl(id, s))}>Continue</button>
                  )}
                </div>
                <div className="lj-slot">
                  <button className="lj-orb" onClick={() => nav(readUrl(id, s))}
                    aria-label={`${s.number} ${s.title}: ${st === 'done' ? 'done' : st === 'current' ? 'you are here' : 'still ahead'}. Open it`}>
                    <Sphere state={st} />
                  </button>
                </div>
              </div>,
            ]
          })}
          {trophy && <>
            <i className="lj-gap" />
            <div className="lj-stop end">
              <div className="lj-card"><b>End of the book</b></div>
              <div className="lj-slot"><Trophy /></div>
            </div>
          </>}
          {after > 0 && <div className="lj-edge"><small className="lj-more">+{after} more</small></div>}
        </div>
      </div>
    </section>
  )
}

/* ---------------- 3. Three cards ---------------- */

function Tick() {
  return <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
}

function unitState(ch, data) {
  if (ch.complete) return 'done'
  if (ch.number === data.current?.chapter) return 'current'
  return 'ahead'
}

function Units({ data }) {
  return (
    <section className="card lm-card">
      <h3>Roadmap overview</h3>
      <div className="lu-track">
        <ol className="lu-steps">
          {data.chapters.map(ch => {
            const st = unitState(ch, data)
            return (
              <li key={ch.number} className={st} title={`Unit ${ch.number}: ${ch.title} · ${ch.done} of ${ch.total} done`}>
                <span className="lu-dot">{st === 'done' ? <Tick /> : ch.number}</span>
                <span className="lu-name">Unit {ch.number}</span>
              </li>
            )
          })}
        </ol>
      </div>
    </section>
  )
}

// What to do next. The current section's video would come first, but the map's data carries no video for a section
// (Videos is the student's own played list, not tied to the book), so this is always the section itself.
function Next({ id, here, allDone }) {
  const nav = useNavigate()
  if (!here) return <section className="card lm-card"><h3>Recommended next</h3><p className="muted">Nothing to read in this book yet.</p></section>
  return (
    <section className="card lm-card ln">
      <h3>Recommended next</h3>
      <div className="ln-body">
        <span className="ln-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M4 5.5C4 4.7 4.7 4 5.5 4H11v16H5.5c-.8 0-1.5-.7-1.5-1.5zM13 4h5.5c.8 0 1.5.7 1.5 1.5v13c0 .8-.7 1.5-1.5 1.5H13z" fill="currentColor" /></svg>
        </span>
        <div>
          <small>Unit {here.ch.number} · Section {here.number}</small>
          <b>{here.title}</b>
          <span className="muted">{here.ch.title}</span>
        </div>
      </div>
      <button className="btn primary" onClick={() => nav(readUrl(id, here))}>
        {allDone ? 'Read it again' : here.done ? 'Open section' : 'Continue reading'}
      </button>
    </section>
  )
}

function cheer(data, passed) {
  const { done, total, percent, streak } = data
  if (!total) return 'This book has no sections to read yet.'
  if (done === 0) return 'Your first stop is ready. One section is all it takes to get going.'
  if (done >= total) return `Every stop in this book is done${passed ? `, with ${plural(passed, 'unit test')} passed` : ''}. What a journey!`
  const bits = [plural(done, 'stop') + ' done']
  if (passed) bits.push(plural(passed, 'unit test') + ' passed')
  if (streak > 1) bits.push(`a ${streak}-day streak`)
  const list = bits.length > 1 ? bits.slice(0, -1).join(', ') + ' and ' + bits[bits.length - 1] : bits[0]
  return `${list[0].toUpperCase() + list.slice(1)}. You're ${percent}% of the way there, keep going!`
}

function Cheer({ data, passed }) {
  return (
    <section className="card lm-card lc">
      <div>
        <h3>You're doing great</h3>
        <p>{cheer(data, passed)}</p>
      </div>
      <Eddie pose="hero" className="lc-eddie" />
    </section>
  )
}
