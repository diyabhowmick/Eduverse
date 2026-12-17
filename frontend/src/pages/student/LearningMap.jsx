import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useLoad, Page } from '../../ui'
import { api } from '../../api'
import { MyAvatar } from '../../avatars'
import MapOverview, { stopState } from './MapOverview'
import { currentIndex, Sphere, Trophy } from './mapArt'
import '../../learning-map.css'

/* The book as a road.

   One stretch of road per chapter, one stop per section, and the chapter test
   at the end of the stretch. Everything shown here comes from progress the
   reader already records — the sections opened, the chapter tests taken and
   the daily rows — so the map never disagrees with the percentage on Home.

   The road is drawn as one cubic segment between each pair of stops rather
   than a single path, so how much of it is finished needs no path-length
   arithmetic: a segment is simply red when the stop it leads to is done. */

// The road is laid out at the width there is, from ROAD_MIN up to ROAD_MAX, so the curves swing across a large
// screen instead of sitting in a strip. EDGE keeps the widest stop and its label clear of the sides. Below
// ROAD_W (a phone) the swing narrows with the width, down to EDGE_MIN, so stops and text keep their full size
// instead of the whole road being scaled down; ROAD_W and up is laid out exactly as it always was. Only below
// ROAD_MIN, narrower than any phone, is the road scaled to fit.
const ROW = 112, EDGE = 150, TOP = 76, PAD = 150, ROAD_W = 620, ROAD_MAX = 1040, ROAD_MIN = 280, EDGE_MIN = 80

function layout(chapters, roadW = ROAD_W) {
  const edge = roadW >= ROAD_W ? EDGE : Math.max(EDGE_MIN, roadW * EDGE / ROAD_W)
  const LEFT = edge, RIGHT = roadW - edge
  const nodes = []
  let row = 0
  chapters.forEach(ch => {
    nodes.push({ kind: 'banner', ch, row: row++ })
    ch.sections.forEach(s => nodes.push({ kind: 'sec', ch, s, row: row++ }))
    nodes.push({ kind: 'test', ch, row: row++ })
  })
  nodes.forEach(n => {
    const wobble = Math.sin(n.row * 0.8)
    const half = (RIGHT - LEFT) / 2
    n.x = (LEFT + RIGHT) / 2 + wobble * (n.kind === 'banner' ? half - 56 : half)
    n.y = TOP + n.row * ROW
  })
  return nodes
}

/* An S-curve between two stops, so the road bends instead of zig-zagging. */
const link = (a, b) => `M ${a.x} ${a.y} C ${a.x} ${(a.y + b.y) / 2}, ${b.x} ${(a.y + b.y) / 2}, ${b.x} ${b.y}`

const stars = k => '★★★☆☆☆'.slice(3 - k, 6 - k)

export default function LearningMap() {
  const { id: pathId } = useParams()
  const nav = useNavigate()
  const [params] = useSearchParams()
  const road = params.get('view') === 'road'
  // The books, and which one is being read, come from Home's list: the same list the picker always used (textbooks
  // only), sorted newest-read first by the server, with the same last_read the top bar's "reading" book is chosen by.
  const { data: home, error: homeError } = useLoad('/api/student/home', [])
  const books = useMemo(() => (home?.books || []).filter(b => b.track !== 'exam'), [home])

  // Which book: ?book= if it is one of theirs (an old /map/<id> link counts too), else the one they are reading, else
  // the first. Anything else falls through silently.
  const asked = params.get('book') ?? pathId
  const bookId = useMemo(() => {
    const has = x => x != null && books.some(b => String(b.id) === String(x))
    if (has(asked)) return String(asked)
    const reading = books.find(b => b.last_read && b.readable)
    return books.length ? String((reading || books[0]).id) : null
  }, [books, asked])

  // Keep the URL on the book shown, as /student/map?book=<id>, replacing the entry so Back never walks through them.
  const url = id => `/student/map?book=${id}${road ? '&view=road' : ''}`
  useEffect(() => {
    if (bookId && (pathId || params.get('book') !== bookId)) nav(url(bookId), { replace: true })
  }, [bookId, pathId, params])   // eslint-disable-line react-hooks/exhaustive-deps
  // After a switch the overview remounts; it hands focus back to the book switch so the keyboard is not dropped.
  const [switched, setSwitched] = useState(false)
  const pick = id => { setSwitched(true); nav(url(id), { replace: true }) }

  // The map for that book. Fetched here rather than through useLoad so a reply for the previous book that lands late
  // is dropped, and so nothing of the previous book is shown while the next one loads.
  const [map, setMap] = useState({ id: null, data: null, error: '' })
  useEffect(() => {
    if (!bookId) return
    let live = true
    setMap({ id: bookId, data: null, error: '' })
    api(`/api/student/books/${bookId}/map`).then(d => live && setMap({ id: bookId, data: d, error: '' }),
      e => live && setMap({ id: bookId, data: null, error: e.message }))
    return () => { live = false }
  }, [bookId])

  if (homeError) return <Page title="Your learning map"><div className="card empty">{homeError}</div></Page>
  if (!home) return <Page title="Your learning map"><div className="card empty">Loading the road…</div></Page>
  // No books at all: the picker's own empty state.
  if (!books.length) return <PickBook home={home} nav={nav} />
  const data = map.id === bookId ? map.data : null
  if (map.id === bookId && map.error) return <Page title="Your learning map"><div className="card empty">{map.error}</div></Page>
  if (!data) return <Page title="Your learning map"><div className="card empty">Loading the road…</div></Page>

  // Keyed on the book, so switching remounts it: the stops, the window, the measured road and the scroll all start over.
  if (road) return <RoadMap key={bookId} id={bookId} data={data} />
  const book = books.find(b => String(b.id) === bookId)
  return <MapOverview key={bookId} id={bookId} data={data} books={books} onPick={pick} refocus={switched}
    minutes={typeof book?.minutes === 'number' ? book.minutes : null} />
}

/* The book picker. Nothing routes here any more: the map opens on a book and switches books from the journey band.
   It is kept, unlinked, so that is easy to undo; it is still what a student with no books sees (its empty state). */
function PickBook({ home, nav }) {
  const books = (home?.books || []).filter(b => b.track !== 'exam')
  if (books.length === 1) return <Navigateish to={`/student/map/${books[0].id}`} nav={nav} />
  return (
    <Page title="Your learning map" sub="Pick a book to see its road">
      {home && !books.length && <div className="card empty">No textbooks yet. Get one from the store and its map appears here.</div>}
      <div className="map-pick">
        {books.map(b => (
          <Link key={b.id} className="map-pick-card" to={`/student/map/${b.id}`}>
            <b>{b.title}</b>
            <span>{[b.board, b.grade && 'Class ' + b.grade, b.subject].filter(Boolean).join(' · ')}</span>
            <div className="map-pick-bar"><i style={{ width: Math.round(b.progress || 0) + "%" }} /></div>
            <span className="muted">{Math.round(b.progress || 0)}% of the road travelled</span>
          </Link>
        ))}
      </div>
    </Page>
  )
}

/* ---------------- The whole road, in the overview's space theme ---------------- */

// The road's own sizes. Its colours come from learning-map.css (the --lm-* variables the overview shares) and its
// planets and trophy from mapArt.jsx, the overview's own.
const RADIUS = { done: 34, current: 36, ahead: 30 }
const BADGE = { r: 12, x: 25, y: -24, fill: '#2EC76B', w: 2.8 }
const LABEL_W = 206, UNIT_W = 214, SIDE = 62      // a card's near edge sits SIDE px from its stop's centre

// The canvas's four nebula blooms: [colour variable, alpha, x %, y %, radius as a multiple of the canvas height].
const NEBULA = [['--lm-violet', 0.38, 18, 22, 0.95], ['--lm-blue', 0.22, 72, 12, 0.7], ['--lm-pink', 0.18, 30, 92, 0.75], ['--lm-violet', 0.2, 88, 70, 0.6]]
const nebula = h => NEBULA.map(([c, a, x, y, k]) =>
  `radial-gradient(circle ${Math.round(k * h)}px at ${x}% ${y}%, rgba(var(${c}),${a}), rgba(var(${c}),0))`).join(',') + ',var(--lm-space-135)'

/* Stars: one per 900 square pixels, radius 0.4 to 1.7, alpha 0.20 to 0.85, from a seeded generator. Built once per
   canvas size (useMemo in RoadMap), never on scroll or hover. The canvas is tall, so they are merged into one path per
   alpha step per 1200px tile rather than a circle each: a long book is a few dozen elements, not thousands. */
const STAR_TILE = 1200, STAR_STEPS = 8
function starTiles(w, h) {
  let a = 0x5EED5
  const rnd = () => {
    a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const tiles = Array.from({ length: Math.max(1, Math.ceil(h / STAR_TILE)) }, () => Array(STAR_STEPS).fill(''))
  const n = Math.round((w * h) / 900)
  for (let i = 0; i < n; i++) {
    const x = rnd() * w, y = rnd() * h, r = 0.4 + rnd() * 1.3, o = rnd()
    const d = `M${(x - r).toFixed(1)} ${y.toFixed(1)}a${r.toFixed(2)} ${r.toFixed(2)} 0 1 0 ${(2 * r).toFixed(2)} 0a${r.toFixed(2)} ${r.toFixed(2)} 0 1 0 ${(-2 * r).toFixed(2)} 0`
    tiles[Math.min(tiles.length - 1, Math.floor(y / STAR_TILE))][Math.min(STAR_STEPS - 1, Math.floor(o * STAR_STEPS))] += d
  }
  return tiles
}
const starAlpha = step => (0.2 + ((step + 0.5) / STAR_STEPS) * 0.65).toFixed(3)

function Stars({ tiles, w }) {
  return tiles.map((steps, i) => (
    <svg key={i} className="lmr-stars" width={w} height={STAR_TILE} viewBox={`0 ${i * STAR_TILE} ${w} ${STAR_TILE}`}
      style={{ top: i * STAR_TILE }} aria-hidden="true" focusable="false">
      {steps.map((d, k) => d && <path key={k} d={d} fill="#fff" fillOpacity={starAlpha(k)} />)}
    </svg>
  ))
}

// A dim purple moon with four craters and a soft glow, centred at (x, y) on the canvas.
function SpaceMoon({ x, y, r }) {
  const k = 'mn' + useId().replace(/:/g, '')
  const g = 1.7 * r
  return (
    <svg className="lmr-moon" width={2 * g} height={2 * g} viewBox={`${-g} ${-g} ${2 * g} ${2 * g}`}
      style={{ left: x - g, top: y - g }} aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id={k + 'g'} gradientUnits="userSpaceOnUse" cx="0" cy="0" r={g}>
          <stop offset="0" stopColor="rgb(158,107,242)" stopOpacity=".30" /><stop offset="1" stopColor="rgb(158,107,242)" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={k + 'b'} cx="36%" cy="32%" r="75%">
          <stop offset="0" stopColor="#856BB3" /><stop offset="1" stopColor="#38295C" />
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

/* Which side of its stop a card goes: right if the road heads left (the next stop's x is at or left of this one),
   otherwise left, so it sits off the curve. The last stop looks at the one before it instead. flip puts it on the
   other side (unit cards go opposite their stop's label). A card that would leave the road's box tries the other side,
   and failing both is clamped inside it. Returns the card's left edge in road coordinates. */
function cardLeft(nodes, i, w, roadW, flip = false) {
  const n = nodes[i], other = nodes[i + 1] || nodes[i - 1]
  let right = other ? (nodes[i + 1] ? other.x <= n.x : other.x > n.x) : true
  if (flip) right = !right
  const at = r => (r ? n.x + SIDE : n.x - SIDE - w)
  const fits = l => l >= 0 && l + w <= roadW
  if (!fits(at(right)) && fits(at(!right))) right = !right
  return Math.max(0, Math.min(roadW - w, at(right)))
}

// One continuous road through nodes[from..to]: the same S-curves as link(), so the dashes run on unbroken.
function through(nodes, from, to) {
  let d = `M ${nodes[from].x} ${nodes[from].y}`
  for (let i = from; i < to; i++) {
    const a = nodes[i], b = nodes[i + 1], my = (a.y + b.y) / 2
    d += ` C ${a.x} ${my}, ${b.x} ${my}, ${b.x} ${b.y}`
  }
  return d
}

function RoadMap({ id, data }) {
  const nav = useNavigate()
  const scroller = useRef(null)
  // The road is laid out at the width there is (see ROAD_MIN above); scale stays 1
  // except on a box narrower than any phone.
  const [scale, setScale] = useState(1)
  const [roadW, setRoadW] = useState(ROAD_W)
  const [boxW, setBoxW] = useState(0)
  const nodes = useMemo(() => (data ? layout(data.chapters, roadW) : []), [data, roadW])

  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const fit = () => {
      const room = el.clientWidth - 16
      setScale(Math.min(1, room / ROAD_MIN))
      setRoadW(Math.round(Math.max(ROAD_MIN, Math.min(ROAD_MAX, room))))
      setBoxW(el.clientWidth)
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [data])

  // Where the student is, by the overview's rule (mapArt.jsx), over the sections in road order.
  const secs = useMemo(() => nodes.map((n, i) => (n.kind === 'sec' ? i : -1)).filter(i => i >= 0), [nodes])
  const ci = currentIndex(secs.map(i => nodes[i].s))
  const hereAt = ci >= 0 ? secs[ci] : -1
  const allDone = secs.length > 0 && secs.every(i => nodes[i].s.done)
  // The road is lit from the start to the current stop. With no current stop it is lit to the last section, and on
  // into the final unit test only when every section is done.
  const litTo = hereAt >= 0 ? hereAt : allDone ? nodes.length - 1 : secs.length ? secs[secs.length - 1] : 0

  // Open where the student actually is, not at the top of the book.
  useEffect(() => {
    if (!data || !scroller.current) return
    const at = nodes[hereAt >= 0 ? hereAt : secs[secs.length - 1]]
    const el = scroller.current
    el.scrollTop = Math.max(0, (at ? at.y : 0) * scale - el.clientHeight / 2)
  }, [data, nodes, scale])   // eslint-disable-line react-hooks/exhaustive-deps

  const height = (nodes.length ? nodes[nodes.length - 1].y : TOP) + PAD
  const canvasH = Math.round(height * scale)
  const sky = useMemo(() => (boxW ? starTiles(boxW, canvasH) : []), [boxW, canvasH])
  const read = n => nav(`/student/read/${id}?ch=${n.ch.number}&sec=${encodeURIComponent(n.s.id)}`)

  return (
    <Page
      title={data.book.title}
      sub={`${data.done} of ${data.total} stops · ${data.percent}% of the road`}
      actions={<>
        <span className="map-chip gold">★ {data.stars}</span>
        <span className="map-chip fire">🔥 {data.streak}</span>
        <Link className="btn" to={{ search: `?book=${id}` }}>Overview</Link>
        <Link className="btn" to={`/student/read/${id}`}>Open the book</Link>
      </>}>

      <div className="lmr">
      <div className="map-scroll" ref={scroller}>
        <div className="map-fit" style={{ height: canvasH, background: nebula(canvasH) }}>
          <Stars tiles={sky} w={boxW} />
          {boxW > 0 && <>
            <SpaceMoon r={58} x={Math.max(90, boxW * 0.08)} y={canvasH - 120} />
            <SpaceMoon r={30} x={boxW - Math.max(64, boxW * 0.09)} y={100} />
          </>}
        <div className="map-road" style={{ height, width: roadW, marginLeft: -roadW / 2, transform: `scale(${scale})` }}>
          <svg className="lmr-road" width={roadW} height={height} aria-hidden="true">
            {litTo > 0 && <>
              <path className="glow-1" d={through(nodes, 0, litTo)} />
              <path className="glow-2" d={through(nodes, 0, litTo)} />
              <path className="core" d={through(nodes, 0, litTo)} />
            </>}
            {litTo < nodes.length - 1 && <path className="ahead" d={through(nodes, litTo, nodes.length - 1)} />}
          </svg>

          {nodes.map((n, i) => {
            if (n.kind === 'banner') return (
              <div key={i} className={'lmr-unit' + (n.ch.complete ? ' done' : '')}
                style={{ left: cardLeft(nodes, i, UNIT_W, roadW, true), top: n.y - 26 }}>
                <span className="num">{n.ch.number}</span>
                <span className="tt"><b>{n.ch.title}</b><span>{n.ch.done} of {n.ch.total} done</span></span>
              </div>
            )
            if (n.kind === 'test') {
              const t = n.ch.test
              // Lit gold for a test that went well; any other state is the muted trophy, as gold always meant passed.
              const passed = t.taken && t.stars > 0
              return (
                <button key={i} className={'lmr-test' + (passed ? ' passed' : '')} style={{ left: n.x, top: n.y }}
                  disabled={!t.questions}
                  title={!t.questions ? 'No questions for this unit yet' : t.taken ? `Best ${t.score} of ${t.out_of}` : 'Take the unit test'}
                  onClick={() => nav(`/student/test/${id}/${n.ch.number}`)}>
                  {t.stars > 0 && <span className="map-stars">{stars(t.stars)}</span>}
                  <Trophy muted={!passed} />
                  <span className="lmr-test-label">
                    {t.questions ? `Unit ${n.ch.number} test` : 'Unit test — no questions yet'}
                    {t.taken && <i> · {t.score}/{t.out_of}</i>}
                  </span>
                </button>
              )
            }
            const st = stopState({ done: n.s.done, current: i === hereAt })
            return [
              <button key={i} className={'lmr-stop ' + st} style={{ left: n.x, top: n.y, width: 2 * RADIUS[st], height: 2 * RADIUS[st] }}
                aria-label={`${n.s.number} ${n.s.title}: ${st === 'done' ? 'done' : st === 'current' ? 'you are here' : 'not read yet'}. Open it`}
                onClick={() => read(n)}>
                <Sphere state={st} r={RADIUS[st]} badge={BADGE} />
              </button>,
              <div key={'t' + i} className={'lmr-tag' + (st === 'current' ? ' current' : '')}
                style={{ left: cardLeft(nodes, i, LABEL_W, roadW), top: n.y - 17 }}>
                <div className="lmr-label" title={`${n.s.number} ${n.s.title}`} onClick={() => read(n)}>{n.s.title}</div>
                {st === 'current' && <button className="lm-btn sm" onClick={() => read(n)}>Continue</button>}
              </div>,
            ]
          })}

          {hereAt >= 0 && (
            <div className="lmr-you" style={{ left: nodes[hereAt].x, top: nodes[hereAt].y + RADIUS.current + 12 }}>
              <span className="lmr-you-face"><MyAvatar /></span>You
            </div>
          )}
        </div>
        </div>
      </div>
      </div>

      <div className="note">
        A stop turns red once you have read that section. The trophy at the end of each unit is its chapter
        test, and the stars on it come from how well you did.
      </div>
    </Page>
  )
}

/* One book, so go straight to it rather than making them choose from a list of one. */
function Navigateish({ to, nav }) {
  useEffect(() => { nav(to, { replace: true }) }, [to, nav])
  return null
}
