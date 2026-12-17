import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useLoad, Page } from '../../ui'
import { api } from '../../api'
import { scenery, MapScene, labelRoom, BANNER_NUM } from './mapScenery'
import { MyAvatar } from '../../avatars'
import MapOverview from './MapOverview'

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

/* The whole road, as it has always been drawn. */
function RoadMap({ id, data }) {
  const nav = useNavigate()
  const scroller = useRef(null)
  // The road is laid out at the width there is (see ROAD_MIN above); scale stays 1
  // except on a box narrower than any phone.
  const [scale, setScale] = useState(1)
  const [roadW, setRoadW] = useState(ROAD_W)
  const [boxW, setBoxW] = useState(0)
  const nodes = useMemo(() => (data ? layout(data.chapters, roadW) : []), [data, roadW])
  // The landscape shares the road's coordinates and scale, but spans the whole box: at 2560 that is far wider
  // than the road. The height is the same sum as `height` below.
  const scene = useMemo(() => (data && boxW ? scenery({
    nodes, roadW, sceneW: Math.max(roadW, Math.ceil(boxW / scale)), bookId: id, here: data.current?.section, narrow: roadW < ROAD_W,
    height: (nodes.length ? nodes[nodes.length - 1].y : TOP) + PAD,
  }) : null), [data, nodes, roadW, boxW, scale, id])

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

  // Open where the student actually is, not at the top of the book.
  useEffect(() => {
    if (!data || !scroller.current) return
    const here = nodes.find(n => n.kind === 'sec' && n.s.id === data.current?.section)
    const el = scroller.current
    el.scrollTop = Math.max(0, (here ? here.y : 0) * scale - el.clientHeight / 2)
  }, [data, nodes, scale])

  // Motion is paused while the map scrolls, and for anything scrolled out of sight (styles.css). Classes are set
  // directly, not through state, so scrolling never re-renders the map.
  useEffect(() => {
    const el = scroller.current
    if (!el || !scene) return
    let t
    const onScroll = () => { el.classList.add('scrolling'); clearTimeout(t); t = setTimeout(() => el.classList.remove('scrolling'), 150) }
    el.addEventListener('scroll', onScroll, { passive: true })
    const io = new IntersectionObserver(es => es.forEach(e => e.target.classList.toggle('idle', !e.isIntersecting)), { root: el })
    el.querySelectorAll('.map-cloud, .map-node.here').forEach(n => io.observe(n))
    return () => { el.removeEventListener('scroll', onScroll); clearTimeout(t); io.disconnect() }
  }, [scene])

  const height = (nodes.length ? nodes[nodes.length - 1].y : TOP) + PAD
  const isHere = n => n.kind === 'sec' && n.s.id === data.current?.section
  const here = nodes.find(isHere)
  // How far along the road has actually been walked: up to the first stop
  // still to do. Everything past that is still grey, however much of it the
  // student may have dipped into out of order.
  const firstTodo = nodes.findIndex(n => (n.kind === 'sec' && !n.s.done) || (n.kind === 'test' && !n.ch.test.taken))
  const travelled = firstTodo < 0 ? nodes.length : firstTodo
  // On a phone a label may wrap to two lines (then "…"), no wider than its stop's distance to the nearer edge.
  // Wide screens get no class and no style, so they render exactly as before.
  const narrow = roadW < ROAD_W
  const fits = (n, less = 0) => (narrow ? { className: ' wrap', style: { maxWidth: labelRoom(n.x, roadW) - less } } : { className: '' })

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

      <div className="map-scroll" ref={scroller}>
        <div className="map-fit" style={{ height: height * scale }}>
        <div className="map-road" style={{ height, width: roadW, marginLeft: -roadW / 2, transform: `scale(${scale})` }}>
          <MapScene scene={scene} height={height} />
          <svg width={roadW} height={height} aria-hidden="true">
            {/* the road's edge: every segment once more, wider and darker, under all the surfaces */}
            {nodes.slice(0, -1).map((n, i) => <path key={'e' + i} className={'map-edge' + (i < travelled ? ' done' : '')} d={link(n, nodes[i + 1])} />)}
            {nodes.slice(0, -1).map((n, i) => {
              // Red is the road already travelled, so it stops at the first
              // stop not yet done. Without that the road runs red past a
              // section the student has not read, to a unit test they happen
              // to have taken early.
              const next = nodes[i + 1]
              return <path key={i} className={'map-seg' + (i < travelled ? ' done' : '')} d={link(n, next)} />
            })}
          </svg>

          {nodes.map((n, i) => {
            if (n.kind === 'banner') return (
              <div key={i} className={'map-banner' + (n.ch.complete ? ' done' : '')} style={{ left: n.x, top: n.y }}>
                <div className="num">{n.ch.number}</div>
                <div className={'tt' + fits(n).className} style={fits(n, BANNER_NUM).style}><b>{n.ch.title}</b><span>{n.ch.done} of {n.ch.total} done</span></div>
              </div>
            )
            if (n.kind === 'test') {
              const t = n.ch.test
              const open = n.ch.complete && t.questions > 0
              // Gold is for a test that went well. Sitting it and scoring
              // nothing is not a trophy, so that shows as attempted instead.
              const cls = t.taken ? (t.stars > 0 ? ' done' : ' attempted') : open ? ' open' : ''
              return (
                <button key={i} className={'map-node boss' + cls} style={{ left: n.x, top: n.y }}
                  disabled={!t.questions}
                  title={!t.questions ? 'No questions for this unit yet' : t.taken ? `Best ${t.score} of ${t.out_of}` : 'Take the unit test'}
                  onClick={() => nav(`/student/test/${id}/${n.ch.number}`)}>
                  {t.stars > 0 && <span className="map-stars">{stars(t.stars)}</span>}
                  <span className="disc">🏆</span>
                  <span className={'map-label' + fits(n).className} style={fits(n).style}>
                    {t.questions ? `Unit ${n.ch.number} test` : 'Unit test — no questions yet'}
                    {t.taken && <i> · {t.score}/{t.out_of}</i>}
                  </span>
                </button>
              )
            }
            const cls = n.s.done ? ' done' : isHere(n) ? ' here' : ''
            return (
              <button key={i} className={'map-node' + cls} style={{ left: n.x, top: n.y }}
                title={`${n.s.number} ${n.s.title}`}
                onClick={() => nav(`/student/read/${id}?ch=${n.ch.number}&sec=${encodeURIComponent(n.s.id)}`)}>
                <span className="disc">{n.s.done ? '✓' : n.s.number}</span>
                <span className={'map-label' + fits(n).className} style={fits(n).style}>{n.s.title}</span>
              </button>
            )
          })}

          {here && (
            <div className="map-hero" style={{ left: here.x + 46, top: here.y - 6 }}>
              <span className="map-hero-name">You</span>
              <span className="map-hero-face"><MyAvatar /></span>
            </div>
          )}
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
