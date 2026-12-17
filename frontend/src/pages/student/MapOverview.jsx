import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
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

export default function MapOverview({ id, data, minutes }) {
  const stops = useMemo(() => data.chapters.flatMap(ch => ch.sections.map(s => ({
    ...s, ch, current: s.id === data.current?.section,
  }))), [data])
  const tests = data.chapters.filter(c => c.test.questions > 0)
  // A unit test counts as passed once it earns a star, the same line the road draws between gold and "attempted".
  const passed = tests.filter(c => c.test.stars > 0).length
  const here = stops.find(s => stopState(s) === 'current') || stops.find(s => s.current) || stops[stops.length - 1]

  return (
    <div className="page lm">
      <Hero data={data} passed={passed} tests={tests.length} minutes={minutes} />
      <Journey id={id} data={data} stops={stops} />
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

/* ---------------- 1. Hero ---------------- */

// A fixed star field: seeded, so it is the same on every visit and every render.
function starField(n) {
  let a = 1234567
  const r = () => { a = (a * 16807) % 2147483647; return a / 2147483647 }
  return Array.from({ length: n }, (_, i) => ({ x: r() * 1000, y: r() * 320, s: 0.6 + r() * 1.6, o: 0.35 + r() * 0.6, tw: i % 4 === 0, d: r() * 4 }))
}
const STARS = starField(70)

function Stars() {
  return (
    <svg className="lm-stars" viewBox="0 0 1000 320" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {STARS.map((s, i) => (
        <circle key={i} cx={s.x} cy={s.y} r={s.s} fill="#fff" opacity={s.o}
          className={s.tw ? 'tw' : undefined} style={s.tw ? { animationDelay: `${s.d}s` } : undefined} />
      ))}
    </svg>
  )
}

function Moon() {
  const k = useId().replace(/:/g, '')
  return (
    <svg className="lm-moon" viewBox="0 0 200 200" aria-hidden="true">
      <defs>
        <radialGradient id={`mg${k}`} cx="38%" cy="35%" r="75%">
          <stop offset="0" stopColor="#FFF6D6" /><stop offset=".55" stopColor="#FFD877" /><stop offset="1" stopColor="#E9A73B" />
        </radialGradient>
        <mask id={`mm${k}`}>
          <rect width="200" height="200" fill="#fff" />
          <circle cx="128" cy="72" r="82" fill="#000" />
        </mask>
      </defs>
      <circle cx="100" cy="100" r="90" fill={`url(#mg${k})`} mask={`url(#mm${k})`} />
      <g fill="#D9932C" opacity=".35" mask={`url(#mm${k})`}>
        <circle cx="38" cy="120" r="7" /><circle cx="70" cy="165" r="5" /><circle cx="52" cy="150" r="3.5" />
      </g>
    </svg>
  )
}

function Ring({ percent }) {
  const k = useId().replace(/:/g, '')
  const R = 52, C = 2 * Math.PI * R
  const p = Math.max(0, Math.min(100, percent))
  return (
    <div className="lm-ring" role="img" aria-label={`${p}% of the book done`}>
      <svg viewBox="0 0 128 128">
        <defs>
          <linearGradient id={`rg${k}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#5EE7FF" /><stop offset="1" stopColor="#B57BFF" />
          </linearGradient>
        </defs>
        <circle cx="64" cy="64" r={R} fill="none" stroke="rgba(255,255,255,.12)" strokeWidth="11" />
        <circle cx="64" cy="64" r={R} fill="none" stroke={`url(#rg${k})`} strokeWidth="11" strokeLinecap="round"
          strokeDasharray={C} strokeDashoffset={C * (1 - p / 100)} transform="rotate(-90 64 64)" />
      </svg>
      <span><b>{p}%</b><small>complete</small></span>
    </div>
  )
}

function Hero({ data, passed, tests, minutes }) {
  return (
    <section className="lm-hero">
      <Stars />
      <div className="lm-hero-eddie">
        <div className="lm-say">Let's build your skills!</div>
        <div className="lm-perch">
          <Moon />
          <Eddie pose="waving" className="lm-sitter" />
        </div>
      </div>
      <div className="lm-hero-progress">
        <h2>Your Progress</h2>
        <div className="lm-hero-row">
          <Ring percent={data.percent} />
          <dl className="lm-stats">
            <div><dt>Stops done</dt><dd>{data.done}<small> / {data.total}</small></dd></div>
            {tests > 0 && <div><dt>Unit tests passed</dt><dd>{passed}<small> / {tests}</small></dd></div>}
            {minutes != null && <div><dt>Time spent</dt><dd>{spent(minutes)}</dd></div>}
          </dl>
        </div>
        <Link className="lm-btn ghost" to="/student/progress">View details</Link>
      </div>
    </section>
  )
}

/* ---------------- 2. The journey ---------------- */

function Tick() {
  return <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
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

function Journey({ id, data, stops }) {
  const nav = useNavigate()
  const track = useRef(null)
  const n = stops.length
  // Where the student is: the current stop, or past the last one when every stop is done.
  const cur = stops.findIndex(s => stopState(s) === 'current')
  const at = cur < 0 ? n : cur
  // Five stops centred on the student, clamped at the ends of the book.
  const start = Math.max(0, Math.min(at - Math.floor(WINDOW / 2), n - WINDOW))
  const shown = stops.slice(start, start + WINDOW)
  const after = n - (start + shown.length)

  // On a narrow screen the track scrolls sideways; open it with the student's stop in view.
  useLayoutEffect(() => {
    const el = track.current
    const me = el?.querySelector('.lj-stop.current')
    if (el && me && el.scrollWidth > el.clientWidth) el.scrollLeft = me.offsetLeft + me.offsetWidth / 2 - el.clientWidth / 2
  }, [start])

  // The line into stop j glows once the student has reached it.
  const behind = j => j <= at

  return (
    <section className="lm-journey">
      <div className="lj-intro">
        <span className="lj-pill">{data.book.title}</span>
        <h2>Your Learning Journey</h2>
        <p>Each section you read lights up the road a little further towards the trophy.</p>
        <Link className="lm-btn" to={{ search: "?view=road" }}>View full roadmap</Link>
      </div>
      <div className="lj-track" ref={track}>
        <div className="lj-row">
          {shown.map((s, i) => {
            const st = stopState(s)
            const j = start + i
            return [
              i > 0 && <i key={'l' + j} className={'lj-link' + (behind(j) ? ' lit' : '')} />,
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
                    {st === 'done' && <span className="lj-badge"><Tick /></span>}
                    {st === 'current' && <svg className="lj-play" viewBox="0 0 20 20" aria-hidden="true"><path d="M7 4.5v11l9-5.5z" fill="#fff" /></svg>}
                  </button>
                </div>
              </div>,
            ]
          })}
          <i className={'lj-link' + (behind(n) ? ' lit' : '')}>{after > 0 && <em>+{after} more</em>}</i>
          <div className="lj-stop end">
            <div className="lj-card ghost"><small>End of the book</small></div>
            <div className="lj-slot"><Trophy /></div>
          </div>
        </div>
      </div>
    </section>
  )
}

/* ---------------- 3. Three cards ---------------- */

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
      <p className="lu-key"><span><i className="done" />Done</span><span><i className="current" />Now</span><span><i className="ahead" />Ahead</span></p>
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
