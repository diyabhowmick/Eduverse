import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useLoad, Page } from '../../ui'
import { api } from '../../api'
import { MyAvatar } from '../../avatars'
import MapOverview, { stopState } from './MapOverview'
import { useBlink } from '../../blink'
import { currentIndex, PLANET_HUES, RingedPlanet, Rocket, SpaceMoon, Sphere, Trophy } from './mapArt'
import '../../learning-map.css'

/* The book as a road.

   One stretch of road per chapter, one stop per section, and the chapter test
   at the end of the stretch. Everything shown here comes from progress the
   reader already records — the sections opened, the chapter tests taken and
   the daily rows — so the map never disagrees with the percentage on Home.

   The road is drawn as one cubic segment between each pair of stops rather
   than a single path, so how much of it is finished needs no path-length
   arithmetic: a segment is simply red when the stop it leads to is done. */

// One row per marker (a section stop or a unit test trophy), ROW apart; unit cards take no row of their own but sit
// beside their unit's first stop. The road snakes across the canvas: x = centre + 0.25 × width × sin(row × π / 3), a
// period of six rows with two stops on each side of the centre. Only below ROAD_MIN, narrower than any phone, is the
// road scaled to fit.
const ROW = 128, TOP = 96, PAD = 150, ROAD_MIN = 280

function layout(chapters, w) {
  const nodes = []
  chapters.forEach(ch => {
    ch.sections.forEach((s, k) => nodes.push({ kind: 'sec', ch, s, first: k === 0 }))
    nodes.push({ kind: 'test', ch, first: !ch.sections.length })
  })
  nodes.forEach((n, row) => {
    n.row = row
    n.x = w / 2 + 0.25 * w * Math.sin(row * Math.PI / 3)
    n.y = TOP + row * ROW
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
// planets, trophy and sky props from mapArt.jsx.
const RADIUS = { done: 34, current: 36, ahead: 30 }
const BADGE = { r: 12, x: 25, y: -24, fill: '#2EC76B', w: 2.8 }
const LABEL_W = 206, LABEL_H = 34, TAG_H = 70, UNIT_W = 214, UNIT_H = 52, SIDE = 62   // a card's near edge sits SIDE px from its stop's centre
const MARGIN = 8                                                                     // nothing is placed closer than this to the canvas's sides
// Eddie: the drone pose (385×320) at 150px tall, his bubble above him, and the glow behind him.
const EDDIE_H = 150, EDDIE_W = Math.round(EDDIE_H * 385 / 320), BUB_W = 238, BUB_H = 56, TAIL = 18, GLOW_R = 150

/* ---- where everything on the road goes ---- */

const box = (l, t, w, h) => ({ l, t, r: l + w, b: t + h })
const hits = (a, b, m = 0) => a.l < b.r + m && b.l < a.r + m && a.t < b.b + m && b.t < a.b + m
const within = (a, W, H) => a.l >= MARGIN && a.r <= W - MARGIN && a.t >= 4 && a.b <= H - 4

// What a marker covers: a planet with its tick or ring, or a trophy with its stars above and its label below.
function markerBox(n, st) {
  if (n.kind === 'test') { const w = n.ch.test.questions ? 150 : 190; return box(n.x - w / 2, n.y - 48, w, 106) }
  return st === 'current' ? box(n.x - 57, n.y - 40, 114, 80) : box(n.x - 40, n.y - 40, 80, 80)
}

/* Which side of its stop a card prefers: right (1) if the road heads left (the next stop's x is at or left of this one),
   otherwise left (-1), so it sits off the curve. The last stop looks at the one before it instead. */
function sideOf(nodes, i) {
  const n = nodes[i]
  if (nodes[i + 1]) return nodes[i + 1].x <= n.x ? 1 : -1
  if (nodes[i - 1]) return nodes[i - 1].x > n.x ? 1 : -1
  return 1
}

// Eddie beside node n on the given side: the drone, and the bubble with its tail above him. gap is from the stop's
// centre to his near edge, dy moves him down from level with the stop, shift moves the bubble outwards along side.
function eddieAt(n, side, gap, dy, shift, W) {
  const l = Math.max(MARGIN, Math.min(W - MARGIN - EDDIE_W, side > 0 ? n.x + gap : n.x - gap - EDDIE_W))
  const t = n.y + dy - EDDIE_H / 2
  const bl = Math.max(MARGIN, Math.min(W - MARGIN - BUB_W, l + EDDIE_W / 2 - BUB_W / 2 + shift * side))
  const bt = t - TAIL - BUB_H
  return {
    fig: box(l, t, EDDIE_W, EDDIE_H), bub: box(bl, bt, BUB_W, BUB_H),
    // what nothing may overlap: the pose without its transparent margin, and the bubble down to the tail's tip
    rects: [box(l + 8, t + 4, EDDIE_W - 16, EDDIE_H - 8), box(bl, bt, BUB_W, BUB_H + TAIL)],
    tail: Math.max(24, Math.min(BUB_W - 24, l + EDDIE_W / 2 - bl)),
  }
}

/* Places the section labels and unit cards around the markers, the "You" pill and Eddie (if any), none overlapping
   another. Labels try their preferred side, then the other, then a little up or down; unit cards try the side opposite
   their first stop's label, then stacked above or below that label. Each unit's first label and its card go before the
   other labels, which have more places to go. A card with nowhere free (a phone-width road) is clamped into the box at
   whichever choice overlaps least, never on Eddie, and counted in rough; if every choice is on him it counts in fails.
   lo..hi limits it to some rows (used to try Eddie out). */
function placeCards(nodes, sts, W, H, hereAt, eddie, sides, lo = 0, hi = nodes.length - 1) {
  const marks = nodes.map((n, i) => markerBox(n, sts[i]))
  const taken = hereAt >= 0 ? [box(nodes[hereAt].x - 37, nodes[hereAt].y + RADIUS.current + 12, 74, 36)] : []
  const onEddie = b => !!eddie && eddie.rects.some(e => hits(b, e, 6))
  // A label tucked in close to its own planet (b.own, below) is checked against the planet's actual shape instead of
  // its box: the sphere, and the ring's two tips, up on the right and down on the left.
  const shape = n => [box(n.x - 38, n.y - 38, 76, 76), box(n.x + 42, n.y - 30, 18, 20), box(n.x - 60, n.y + 10, 18, 20)]
  const free = (b, gap = 6) => within(b, W, H) && !onEddie(b) && !taken.some(p => hits(b, p, gap)) &&
    !marks.some((m, j) => j !== b.own && hits(b, m, 4)) &&
    (b.own == null || !shape(nodes[b.own]).some(x => hits(box(b.l, b.t, LABEL_W, LABEL_H), x, 3)))
  const tags = {}, units = {}
  let fails = 0, rough = 0
  // how much of b lies on things already placed or on markers: how a card with nowhere free picks the least bad spot
  const clash = b => [...taken, ...marks].reduce((s, f) => s + Math.max(0, Math.min(b.r, f.r) - Math.max(b.l, f.l)) * Math.max(0, Math.min(b.b, f.b) - Math.max(b.t, f.t)), 0)
  const settle = (cands, strict) => {
    const c = cands.filter(Boolean)
    // somewhere free with room around it, else somewhere free at all (just touching another card)
    let b = c.find(b => free(b)) || c.find(b => free(b, 0))
    if (!b && strict) { b = c[0]; fails++ }
    if (!b) {
      const fit = f => { const w = f.r - f.l; return box(Math.max(MARGIN, Math.min(W - MARGIN - w, f.l)), f.t, w, f.b - f.t) }
      b = c.map(fit).filter(x => !onEddie(x)).reduce((best, x) => (!best || clash(x) < clash(best) ? x : best), null)
      if (!b) { b = fit(c[0]); fails++ } else if (clash(b) > 0) rough++
    }
    taken.push(b)
    return b
  }
  const tag = i => {
    const n = nodes[i], s = sides[i] ?? sideOf(nodes, i), h = i === hereAt ? TAG_H : LABEL_H
    const at = (side, dy) => box(side > 0 ? n.x + SIDE : n.x - SIDE - LABEL_W, n.y - 17 + dy, LABEL_W, h)
    // The current stop's label (with its Continue) keeps its side, since Eddie is on the other one, and must find a
    // free spot there, or this placement of Eddie fails. Where SIDE leaves no room (a canvas under ~1000px) it may tuck
    // in closer, a little above or below the planet's middle, clear of the sphere, its ring and the "You" pill.
    const tight = (side, dy) => Object.assign(box(side > 0 ? n.x + 44 : n.x - 44 - LABEL_W, n.y - 17 + dy, LABEL_W, h), { own: i })
    tags[i] = sides[i] != null ? settle([at(s, 0), at(s, -24), at(s, 24), tight(s, 24), tight(s, -40), tight(s, 40), tight(s, -24)], true)
      : settle([at(s, 0), at(-s, 0), at(s, -24), at(s, 24), at(-s, -24), at(-s, 24), at(s, -44), at(s, 44), at(-s, -44), at(-s, 44)])
  }
  const unit = i => {
    const n = nodes[i], t = tags[i]
    const ls = t ? (t.l >= n.x ? 1 : -1) : sideOf(nodes, i), mid = n.y - UNIT_H / 2
    const at = (side, top) => box(side > 0 ? n.x + SIDE : n.x - SIDE - UNIT_W, top, UNIT_W, UNIT_H)
    units[i] = settle([at(-ls, mid), t && at(ls, t.t - 8 - UNIT_H), at(-ls, mid - 44), at(-ls, mid + 44),
      t && at(ls, t.b + 8), !t && at(ls, mid), at(-ls, mid - 80), at(-ls, mid + 80), t && at(ls, t.t - 3 - UNIT_H), t && at(ls, t.b + 3)])
  }
  if (hereAt >= lo && hereAt <= hi) tag(hereAt)
  for (let i = lo; i <= hi; i++) if (nodes[i].first) { if (nodes[i].kind === 'sec' && !tags[i]) tag(i); unit(i) }
  for (let i = lo; i <= hi; i++) if (nodes[i].kind === 'sec' && !tags[i]) tag(i)
  return { tags, units, fails, rough, taken, marks }
}

// Points along the road between nodes[from] and nodes[to], on the same S-curves as link().
function roadPoints(nodes, from, to) {
  const pts = []
  for (let i = Math.max(0, from); i < Math.min(nodes.length - 1, to); i++) {
    const a = nodes[i], b = nodes[i + 1], my = (a.y + b.y) / 2
    for (let k = 0; k <= 16; k++) {
      const t = k / 16, u = 1 - t
      pts.push({ x: u * u * u * a.x + 3 * u * u * t * a.x + 3 * u * t * t * b.x + t * t * t * b.x,
        y: u * u * u * a.y + 3 * u * u * t * my + 3 * u * t * t * my + t * t * t * b.y })
    }
  }
  return pts
}

/* Everything on the road at once. Eddie stands beside the anchor (the current stop, else the final trophy) on the side
   opposite its label: every spot he could take is tried, nearest first, and of those that cover no marker and leave every
   nearby card somewhere off him, the one that leaves them all somewhere free, then sits on the least road, wins. If his side has none, the label and Eddie swap
   sides; if neither does (a phone-width road has no room beside a stop), he is left out rather than covering anything. */
function arrange(nodes, sts, W, H, hereAt, anchor) {
  const a = nodes[anchor]
  const lo = Math.max(0, anchor - 3), hi = Math.min(nodes.length - 1, anchor + 3)
  const road = roadPoints(nodes, anchor - 3, anchor + 3)
  const marks = nodes.map((n, i) => markerBox(n, sts[i]))
  const you = hereAt >= 0 ? box(a.x - 37, a.y + RADIUS.current + 12, 74, 36) : null
  const fits = side => side > 0 ? a.x + SIDE + LABEL_W <= W - MARGIN : a.x - SIDE - LABEL_W >= MARGIN
  let s = sideOf(nodes, anchor)
  if (!fits(s) && fits(-s)) s = -s
  let best = null
  for (const side of [s, -s]) {
    const sides = a.kind === 'sec' ? { [anchor]: side } : {}
    let order = 0
    for (const dy of [0, 24, -24, 48, -48, 72, -72, 96, -96]) for (const gap of [62, 84, 110, 140]) for (const shift of [0, 40, -40]) {
      order++
      const e = eddieAt(a, -side, gap, dy, shift, W)
      if (!e.rects.every(r => within(r, W, H))) continue
      if (e.rects.some(r => marks.some(m => hits(r, m, 6)) || (you && hits(r, you, 6)))) continue
      const { fails, rough } = placeCards(nodes, sts, W, H, hereAt, e, sides, lo, hi)
      if (fails) continue
      const onRoad = road.filter(p => e.rects.some(r => p.x > r.l - 6 && p.x < r.r + 6 && p.y > r.t - 6 && p.y < r.b + 6)).length
      const score = rough * 1e6 + onRoad * 1000 + order
      if (!best || score < best.score) best = { score, e, sides }
    }
    if (best && best.score < 1e6) break
  }
  const eddie = best ? best.e : null
  const cards = placeCards(nodes, sts, W, H, hereAt, eddie, best ? best.sides : {})
  // the road itself, as small boxes, so the sky's props keep off it too
  const path = roadPoints(nodes, 0, nodes.length - 1).filter((p, i) => i % 4 === 0).map(p => box(p.x - 12, p.y - 12, 24, 24))
  return { eddie, tags: cards.tags, units: cards.units, fails: cards.fails, fg: [...cards.marks, ...cards.taken, ...(eddie ? eddie.rects : []), ...path] }
}

/* Eddie's line, from the data: how many stops are left in the current unit. Anything it cannot work out falls back to a
   line with no number in it. */
const WORDS = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine']
function eddieSays(nodes, hereAt) {
  const fallback = ['Pick up where you', 'left off.']
  if (hereAt < 0 || !nodes[hereAt]) return fallback
  const ch = nodes[hereAt].ch
  const left = (ch.sections || []).filter(s => !s.done).length
  if (!Number.isInteger(left) || left < 1 || ch.number == null || ch.number === '') return fallback
  const n = left <= WORDS.length ? WORDS[left - 1] : String(left)
  return [`${n} more ${left === 1 ? 'stop' : 'stops'} and`, `Unit ${ch.number} is done!`]
}

/* ---- the sky ---- */

function prng(seed) {
  let a = seed
  return () => {
    a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Nebula colours at the alphas the canvas has always used: [variable, alpha].
const BLOOMS = [['--lm-violet', 0.38], ['--lm-blue', 0.22], ['--lm-pink', 0.18], ['--lm-violet', 0.2]]
const TILE = 1200, STAR_A = 8, STAR_R = 5               // stars are merged into one path per alpha step and size step per tile
const starAlpha = k => +(0.18 + ((k + 0.5) / STAR_A) * 0.70).toFixed(3)
const starWidth = k => +(2 * (0.4 + ((k + 0.5) / STAR_R) * 1.4)).toFixed(2)

/* The whole field behind the road, for a W×H canvas whose viewport is VH tall, from one seeded generator, so it is the
   same on every render. Built once per canvas size (useMemo in RoadMap), never on scroll. fg is what is on the canvas
   (the road, markers, cards, Eddie): the planets, moons and rocket each take the least covered of a few seeded spots. */
function field(W, H, VH, fg) {
  const rnd = prng(0x5EED5)
  const tiles = Array.from({ length: Math.max(1, Math.ceil(H / TILE)) }, () => ({ stars: {}, glows: [], blooms: [] }))
  const tileOf = y => Math.max(0, Math.min(tiles.length - 1, Math.floor(y / TILE)))
  const spread = (y, r, item, key) => { for (let t = tileOf(y - r); t <= tileOf(y + r); t++) tiles[t][key].push(item) }

  // Stars: one per 640 square pixels, radius 0.4 to 1.8, alpha 0.18 to 0.88.
  for (let i = 0, n = Math.round((W * H) / 640); i < n; i++) {
    const x = rnd() * W, y = rnd() * H, r = rnd(), o = rnd()
    const key = Math.min(STAR_A - 1, Math.floor(o * STAR_A)) * STAR_R + Math.min(STAR_R - 1, Math.floor(r * STAR_R))
    const s = tiles[tileOf(y)].stars
    s[key] = (s[key] || '') + `M${x.toFixed(1)} ${y.toFixed(1)}h0`
  }
  // Glow-stars: one per 36,000 square pixels, radius 5 to 11.
  for (let i = 0, n = Math.round((W * H) / 36000); i < n; i++) {
    const x = rnd() * W, y = rnd() * H, r = 5 + rnd() * 6
    spread(y, r, { x, y, r }, 'glows')
  }
  // Nebula blooms: a jittered grid of cells at most 560px, jittered only so far that no 600×600 square of the canvas is
  // without a bloom's centre (six on a 1600×900 canvas). Radius 0.5 to 0.8 of a screen height.
  const cols = Math.max(1, Math.ceil(W / 560)), rows = Math.max(1, Math.ceil(H / 560)), cw = W / cols, chh = H / rows
  const jx = Math.min(cw / 2, Math.max(0, (600 - cw) / 2)), jy = Math.min(chh / 2, Math.max(0, (600 - chh) / 2))
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const x = (c + 0.5) * cw + (rnd() * 2 - 1) * jx, y = (r + 0.5) * chh + (rnd() * 2 - 1) * jy
    const rad = (0.5 + rnd() * 0.3) * VH, kind = Math.floor(rnd() * BLOOMS.length)
    spread(y, rad, { x, y, r: rad, kind }, 'blooms')
  }

  // Per screen height: two ringed planets, two moons and a rocket, each at the least covered of 14 seeded spots.
  const props = []
  const bands = Math.max(1, Math.round(H / VH)), bh = H / bands
  const cover = (b, list) => list.reduce((s, f) => s + Math.max(0, Math.min(b.r, f.r) - Math.max(b.l, f.l)) * Math.max(0, Math.min(b.b, f.b) - Math.max(b.t, f.t)), 0)
  const spot = (y0, r, x0, x1) => {
    const near = fg.filter(f => f.b > y0 - r && f.t < y0 + bh + r)
    let best = null
    for (let k = 0; k < 14; k++) {
      const x = x0 + r + rnd() * Math.max(0, x1 - x0 - 2 * r), y = y0 + Math.min(bh / 2, r) + rnd() * Math.max(0, bh - 2 * r)
      const b = box(x - r, y - r, 2 * r, 2 * r)
      const s = cover(b, near) + 3 * cover(box(b.l - 24, b.t - 24, 2 * r + 48, 2 * r + 48), props.map(p => p.box))
      if (!best || s < best.s) best = { s, x, y, box: b }
    }
    return best
  }
  for (let b = 0; b < bands; b++) {
    const y0 = b * bh
    for (const [r, alpha] of [[50, 0.5], [40, 0.42]]) {
      const p = spot(y0, 1.75 * r, 0, W)
      props.push({ kind: 'planet', x: p.x, y: p.y, r, alpha, hue: Math.floor(rnd() * PLANET_HUES.length), box: p.box })
    }
    for (const r of [66, 28]) {
      const p = spot(y0, 1.2 * r, 0, W)
      props.push({ kind: 'moon', x: p.x, y: p.y, r, box: p.box })
    }
    // the rocket goes in the emptier half of this stretch
    const half = W / 2, inBand = fg.filter(f => f.b > y0 && f.t < y0 + bh)
    const left = cover(box(0, y0, half, bh), inBand), right = cover(box(half, y0, half, bh), inBand)
    const p = spot(y0, 60, left <= right ? 0 : half, left <= right ? half : W)
    props.push({ kind: 'rocket', x: p.x, y: p.y, angle: rnd() * 360, box: p.box })
  }
  return { tiles, props }
}

function Sky({ sky, w }) {
  const k = 'sk' + useId().replace(/:/g, '')
  return <>
    <svg className="lmr-defs" width="0" height="0" aria-hidden="true" focusable="false">
      <defs>
        {BLOOMS.map(([c, a], i) => (
          <radialGradient key={i} id={`${k}b${i}`}>
            <stop offset="0" style={{ stopColor: `rgba(var(${c}),${a})` }} /><stop offset="1" style={{ stopColor: `rgba(var(${c}),0)` }} />
          </radialGradient>
        ))}
        <radialGradient id={`${k}g`}>
          <stop offset="0" stopColor="rgb(217,230,255)" stopOpacity=".5" /><stop offset=".4" stopColor="rgb(217,230,255)" stopOpacity=".22" />
          <stop offset="1" stopColor="rgb(217,230,255)" stopOpacity="0" />
        </radialGradient>
      </defs>
    </svg>
    {sky.tiles.map((t, i) => (
      <svg key={i} className="lmr-sky" width={w} height={TILE} viewBox={`0 ${i * TILE} ${w} ${TILE}`} style={{ top: i * TILE }}
        aria-hidden="true" focusable="false">
        {t.blooms.map((b, j) => <circle key={'b' + j} cx={b.x.toFixed(1)} cy={b.y.toFixed(1)} r={b.r.toFixed(1)} fill={`url(#${k}b${b.kind})`} />)}
        {Object.entries(t.stars).map(([key, d]) => (
          <path key={key} d={d} stroke="#fff" strokeOpacity={starAlpha(Math.floor(key / STAR_R))} strokeWidth={starWidth(key % STAR_R)}
            strokeLinecap="round" fill="none" />
        ))}
        {t.glows.map((g, j) => <circle key={'g' + j} cx={g.x.toFixed(1)} cy={g.y.toFixed(1)} r={g.r.toFixed(1)} fill={`url(#${k}g)`} />)}
      </svg>
    ))}
    {sky.props.map((p, i) => p.kind === 'planet' ? <RingedPlanet key={i} x={p.x} y={p.y} r={p.r} alpha={p.alpha} hue={PLANET_HUES[p.hue]} />
      : p.kind === 'moon' ? <SpaceMoon key={i} x={p.x} y={p.y} r={p.r} />
      : <Rocket key={i} x={p.x} y={p.y} angle={p.angle} />)}
  </>
}

// Eddie in the drone pose, blinking on the shared timer (blink.js) once his closed-eye frame has decoded, as the
// overview's Eddie does.
function DroneEddie({ style }) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let live = true
    const img = new Image()
    img.src = '/eddie/blink/eddie-drone.webp'
    img.decode().then(() => live && setReady(true), () => {})
    return () => { live = false }
  }, [])
  const shut = useBlink(ready)
  return (
    <span className={'lm-eddie lmr-eddie' + (shut ? ' shut' : '')} style={style} aria-hidden="true">
      <img className="lm-open" src="/eddie/eddie-drone.webp" alt="" draggable="false" />
      <img className="lm-shut" src="/eddie/blink/eddie-drone.webp" alt="" draggable="false" />
    </span>
  )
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
  // The canvas's width and the viewport's height, measured before the first paint so the road is laid out, and
  // scrolled to the student, before anything is seen.
  const [size, setSize] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const fit = () => setSize(s => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }))
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const scale = size.w ? Math.min(1, size.w / ROAD_MIN) : 1
  const roadW = Math.max(ROAD_MIN, size.w)
  const nodes = useMemo(() => (size.w ? layout(data.chapters, roadW) : []), [data, roadW, size.w])

  // Where the student is, by the overview's rule (mapArt.jsx), over the sections in road order.
  const secs = useMemo(() => nodes.map((n, i) => (n.kind === 'sec' ? i : -1)).filter(i => i >= 0), [nodes])
  const ci = currentIndex(secs.map(i => nodes[i].s))
  const hereAt = ci >= 0 ? secs[ci] : -1
  const allDone = secs.length > 0 && secs.every(i => nodes[i].s.done)
  // The road is lit from the start to the current stop. With no current stop it is lit to the last section, and on
  // into the final unit test only when every section is done.
  const litTo = hereAt >= 0 ? hereAt : allDone ? nodes.length - 1 : secs.length ? secs[secs.length - 1] : 0
  // Eddie stands by, and the page opens on, the current stop; with none, the final trophy.
  const anchor = hereAt >= 0 ? hereAt : nodes.length - 1
  const sts = useMemo(() => nodes.map((n, i) => (n.kind === 'sec' ? stopState({ done: n.s.done, current: i === hereAt }) : null)), [nodes, hereAt])

  const height = (nodes.length ? nodes[nodes.length - 1].y : TOP) + PAD
  const canvasH = Math.round(height * scale)
  const plan = useMemo(() => (nodes.length ? arrange(nodes, sts, roadW, height, hereAt, anchor) : null), [nodes, sts, roadW, height, hereAt, anchor])
  const sky = useMemo(() => (plan ? field(roadW, height, (size.h || 700) / scale, plan.fg) : null), [plan, roadW, height, size.h, scale])
  const says = eddieSays(nodes, hereAt)

  // Open on the student: once per book (this is keyed on it), set directly so nothing visibly jumps, and not if they
  // have already scrolled.
  const opened = useRef(false)
  useLayoutEffect(() => {
    const el = scroller.current
    if (opened.current || !el || !nodes.length) return
    opened.current = true
    if (el.scrollTop > 0) return
    el.scrollTop = Math.max(0, nodes[anchor].y * scale - el.clientHeight / 2)
  }, [nodes, anchor, scale])

  const read = n => nav(`/student/read/${id}?ch=${n.ch.number}&sec=${encodeURIComponent(n.s.id)}`)
  const e = plan?.eddie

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
        <div className="map-fit" style={{ height: canvasH }}>
        {plan && <div className="map-road" style={{ height, width: roadW, marginLeft: -roadW / 2, transform: `scale(${scale})` }}>
          <Sky sky={sky} w={roadW} />
          {e && <div className="lmr-eddie-glow" style={{ left: e.fig.l + EDDIE_W / 2 - GLOW_R, top: e.fig.t + EDDIE_H / 2 - GLOW_R }} />}
          <svg className="lmr-road" width={roadW} height={height} aria-hidden="true">
            {litTo > 0 && <>
              <path className="glow-1" d={through(nodes, 0, litTo)} />
              <path className="glow-2" d={through(nodes, 0, litTo)} />
              <path className="core" d={through(nodes, 0, litTo)} />
            </>}
            {litTo < nodes.length - 1 && <path className="ahead" d={through(nodes, litTo, nodes.length - 1)} />}
          </svg>

          {nodes.map((n, i) => {
            const unit = plan.units[i] && (
              <div key={'u' + i} className={'lmr-unit' + (n.ch.complete ? ' done' : '')} style={{ left: plan.units[i].l, top: plan.units[i].t }}>
                <span className="num">{n.ch.number}</span>
                <span className="tt"><b>{n.ch.title}</b><span>{n.ch.done} of {n.ch.total} done</span></span>
              </div>
            )
            if (n.kind === 'test') {
              const t = n.ch.test
              // Lit gold for a test that went well; any other state is the muted trophy, as gold always meant passed.
              const passed = t.taken && t.stars > 0
              return [unit,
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
                </button>,
              ]
            }
            const st = sts[i], tag = plan.tags[i]
            return [unit,
              <button key={i} className={'lmr-stop ' + st} style={{ left: n.x, top: n.y, width: 2 * RADIUS[st], height: 2 * RADIUS[st] }}
                aria-label={`${n.s.number} ${n.s.title}: ${st === 'done' ? 'done' : st === 'current' ? 'you are here' : 'not read yet'}. Open it`}
                onClick={() => read(n)}>
                <Sphere state={st} r={RADIUS[st]} badge={BADGE} />
              </button>,
              <div key={'t' + i} className={'lmr-tag' + (st === 'current' ? ' current' : '')} style={{ left: tag.l, top: tag.t }}>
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

          {e && <>
            <div className="lmr-bubble" style={{ left: e.bub.l, top: e.bub.t, '--tail': e.tail + 'px' }}>
              <span>{says[0]}</span><span>{says[1]}</span>
            </div>
            <DroneEddie style={{ left: e.fig.l, top: e.fig.t }} />
          </>}
        </div>}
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
