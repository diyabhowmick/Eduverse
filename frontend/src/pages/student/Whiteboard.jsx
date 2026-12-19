// Whiteboard (v58, v60): scribble pages for a pen tablet, stylus, finger or mouse. Pressure changes the line width, a
// pen's eraser end (or the eraser tool) removes whole strokes, and once a pen is seen the palm is ignored and fingers
// move the page instead. Pen, highlighter, line, arrow, box, circle and text. Zoom with the buttons, Ctrl and the
// mouse wheel or two fingers; move the page with the hand, the space bar, the middle mouse button or the wheel.
// Strokes are vectors on a 1600 x 1100 page, so they stay sharp at any zoom. Boards save themselves.
// v69: pictures (paste with Ctrl+V, drop a file, or pick one), moved and resized with the Select tool; and Speak to type,
// which writes what the learner says onto the page as text (the browser's own speech recognition).
import { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate, useParams } from 'react-router-dom'
import { api, when } from '../../api'
import { Page, Icon, useToast, useLayer, ask } from '../../ui'
import '../../whiteboard.css'

const W = 1600, H = 1100
const INKS = ['#1b1d22', '#e0212f', '#ff7a59', '#2f6fde', '#1fa774', '#8b5cf6', '#e83e8c']
const MARKS = ['#ffd84d', '#7ee0a0', '#7cc4ff', '#ff9ec4', '#c9a7ff']
const SIZES = { pen: [2, 4, 8], hl: [14, 24, 36], text: [24, 36, 56], shape: [2, 4, 8] }
const PAPERS = [['plain', 'Plain'], ['lines', 'Lines'], ['grid', 'Grid'], ['dots', 'Dots']]
const SHAPES = ['line', 'arrow', 'rect', 'ellipse']
const TOOLS = [['select', 'select', 'Select and move pictures (V)'], ['pen', 'pen', 'Pen (P)'], ['hl', 'marker', 'Highlighter (H)'], ['line', 'shline', 'Line (L)'], ['arrow', 'sharrow', 'Arrow (A)'],
  ['rect', 'shrect', 'Box (R)'], ['ellipse', 'shcircle', 'Circle (O)'], ['text', 'textT', 'Text (T)'], ['erase', 'eraser', 'Eraser (E)'], ['hand', 'hand', 'Move the page (space)']]
const KEYS = { v: 'select', p: 'pen', h: 'hl', l: 'line', a: 'arrow', r: 'rect', o: 'ellipse', t: 'text', e: 'erase' }
const SR = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null

// ---------- pictures: loaded once, drawn when ready; the editor redraws when one arrives ----------
const IMGS = new Map(), imgWaiters = new Set()
function imgFor(src) {
  let im = IMGS.get(src)
  if (!im) { im = new Image(); im.onload = () => imgWaiters.forEach(f => f()); im.src = src; IMGS.set(src, im) }
  return im.complete && im.naturalWidth ? im : null
}
const box = s => { const [x1, y1, , x2, y2] = s.p; return [Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)] }
// shrink a picture in the browser before it is sent: at most 1600 px on its long side
async function shrink(file) {
  const url = URL.createObjectURL(file)
  try {
    const im = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url })
    const k = Math.min(1, 1600 / Math.max(im.naturalWidth, im.naturalHeight))
    const w = Math.round(im.naturalWidth * k), h = Math.round(im.naturalHeight * k)
    if (k === 1 && file.size < 1.5e6 && /png|jpeg|webp|gif/.test(file.type)) return { blob: file, w, h }
    const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(im, 0, 0, w, h)
    const png = file.type === 'image/png'
    const blob = await new Promise(ok => c.toBlob(ok, png ? 'image/png' : 'image/jpeg', 0.86))
    return { blob: blob.size > 3.8e6 ? await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.8)) : blob, w, h }
  } finally { URL.revokeObjectURL(url) }
}
const ERASE_R = 14, PAD = 14
const sizeKind = t => SHAPES.includes(t) ? 'shape' : t === 'hl' ? 'hl' : t === 'text' ? 'text' : 'pen'

// ---------- drawing ----------
function paper(ctx, kind) {
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H)
  ctx.strokeStyle = '#dfe3ea'; ctx.fillStyle = '#c9ced6'; ctx.lineWidth = 1.2
  if (kind === 'lines') {
    ctx.beginPath(); for (let y = 110; y < H; y += 44) { ctx.moveTo(0, y); ctx.lineTo(W, y) } ctx.stroke()
    ctx.strokeStyle = '#f2b8bd'; ctx.beginPath(); ctx.moveTo(110, 0); ctx.lineTo(110, H); ctx.stroke()
  } else if (kind === 'grid') {
    ctx.beginPath()
    for (let x = 40; x < W; x += 40) { ctx.moveTo(x, 0); ctx.lineTo(x, H) }
    for (let y = 40; y < H; y += 40) { ctx.moveTo(0, y); ctx.lineTo(W, y) }
    ctx.stroke()
  } else if (kind === 'dots') {
    for (let x = 40; x < W; x += 40) for (let y = 40; y < H; y += 40) ctx.fillRect(x - 1.6, y - 1.6, 3.2, 3.2)
  }
}

const widthAt = (s, pr) => s.s * (0.35 + 1.1 * pr)
const LINE_H = 1.25
const textLines = s => String(s.x || '').split('\n')

// One piece of a pen stroke: from the midpoint before point i-1 to the midpoint after it (to the end for the last),
// curving through point i-1. Its width slides between the two pressures, in a few steps only when they differ.
function penPiece(ctx, s, i, last) {
  const p = s.p
  const x = p[i * 3 - 3], y = p[i * 3 - 2], nx = p[i * 3], ny = p[i * 3 + 1]
  const mx = i === 1 ? x : (p[i * 3 - 6] + x) / 2, my = i === 1 ? y : (p[i * 3 - 5] + y) / 2
  const mw = widthAt(s, i === 1 ? p[2] : (p[i * 3 - 4] + p[i * 3 - 1]) / 2)
  const ex = last ? nx : (x + nx) / 2, ey = last ? ny : (y + ny) / 2
  const ew = widthAt(s, last ? p[i * 3 + 2] : (p[i * 3 - 1] + p[i * 3 + 2]) / 2)
  const cx = i === 1 ? (mx + ex) / 2 : x, cy = i === 1 ? (my + ey) / 2 : y
  const k = Math.max(1, Math.min(8, Math.ceil(Math.abs(ew - mw) / 0.35)))
  if (k === 1) { ctx.lineWidth = (mw + ew) / 2; ctx.beginPath(); ctx.moveTo(mx, my); ctx.quadraticCurveTo(cx, cy, ex, ey); ctx.stroke(); return }
  let px = mx, py = my
  for (let j = 1; j <= k; j++) {
    const t = j / k, u = 1 - t
    const qx = u * u * mx + 2 * u * t * cx + t * t * ex, qy = u * u * my + 2 * u * t * cy + t * t * ey
    ctx.lineWidth = mw + (ew - mw) * t; ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(qx, qy); ctx.stroke(); px = qx; py = qy
  }
}

function setup(ctx, s) { ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = s.c; ctx.fillStyle = s.c }

export function drawStroke(ctx, s) {
  const p = s.p, n = p.length / 3
  if (!n) return
  ctx.save(); setup(ctx, s)
  if (s.t === 'img') {
    const [x, y, w, h] = box(s), im = imgFor(s.u)
    if (im) ctx.drawImage(im, x, y, w, h)
    else { ctx.fillStyle = '#f1f3f7'; ctx.fillRect(x, y, w, h); ctx.strokeStyle = '#d5d9e2'; ctx.lineWidth = 2; ctx.strokeRect(x, y, w, h) }
  } else if (s.t === 'text') {
    ctx.font = `${s.s}px Arial, Helvetica, sans-serif`; ctx.textBaseline = 'top'
    textLines(s).forEach((l, i) => ctx.fillText(l, p[0], p[1] + i * s.s * LINE_H))
  } else if (SHAPES.includes(s.t)) {
    const [x1, y1, , x2, y2] = p
    ctx.lineWidth = s.s; ctx.beginPath()
    if (s.t === 'rect') ctx.rect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1))
    else if (s.t === 'ellipse') ctx.ellipse((x1 + x2) / 2, (y1 + y2) / 2, Math.abs(x2 - x1) / 2 || .1, Math.abs(y2 - y1) / 2 || .1, 0, 0, 7)
    else {
      ctx.moveTo(x1, y1); ctx.lineTo(x2, y2)
      if (s.t === 'arrow') {
        const a = Math.atan2(y2 - y1, x2 - x1), L = Math.max(14, s.s * 4)
        ctx.moveTo(x2, y2); ctx.lineTo(x2 - L * Math.cos(a - .45), y2 - L * Math.sin(a - .45))
        ctx.moveTo(x2, y2); ctx.lineTo(x2 - L * Math.cos(a + .45), y2 - L * Math.sin(a + .45))
      }
    }
    ctx.stroke()
  } else if (s.t === 'hl') {
    ctx.globalAlpha = 0.38; ctx.globalCompositeOperation = 'multiply'; ctx.lineWidth = s.s
    ctx.beginPath(); ctx.moveTo(p[0], p[1])
    if (n === 1) ctx.lineTo(p[0] + 0.1, p[1])
    for (let i = 1; i < n; i++) ctx.lineTo(p[i * 3], p[i * 3 + 1])
    ctx.stroke()
  } else if (n === 1) { ctx.beginPath(); ctx.arc(p[0], p[1], widthAt(s, p[2]) / 2, 0, 7); ctx.fill() }
  else for (let i = 1; i < n; i++) penPiece(ctx, s, i, i === n - 1)
  ctx.restore()
}

// ---------- the eraser ----------
const segHit = (ax, ay, bx, by, x, y, r2) => {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy
  const t = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l)) : 0
  return (ax + t * dx - x) ** 2 + (ay + t * dy - y) ** 2 <= r2
}
function hits(s, x, y) {
  const r = ERASE_R + s.s / 2, r2 = r * r, p = s.p
  if (s.t === 'img') { const [bx, by, bw, bh] = box(s); return x >= bx && x <= bx + bw && y >= by && y <= by + bh }
  if (s.t === 'text') {
    const ls = textLines(s), w = Math.max(...ls.map(l => l.length)) * s.s * .56, h = ls.length * s.s * LINE_H
    return x >= p[0] - ERASE_R && x <= p[0] + w + ERASE_R && y >= p[1] - ERASE_R && y <= p[1] + h + ERASE_R
  }
  let pts
  if (s.t === 'rect') { const [x1, y1, , x2, y2] = p; pts = [x1, y1, x2, y1, x2, y2, x1, y2, x1, y1] }
  else if (s.t === 'ellipse') {
    const [x1, y1, , x2, y2] = p, cx = (x1 + x2) / 2, cy = (y1 + y2) / 2, rx = Math.abs(x2 - x1) / 2, ry = Math.abs(y2 - y1) / 2
    pts = []; for (let i = 0; i <= 40; i++) pts.push(cx + rx * Math.cos(i / 40 * 2 * Math.PI), cy + ry * Math.sin(i / 40 * 2 * Math.PI))
  } else { pts = []; for (let i = 0; i < p.length; i += 3) pts.push(p[i], p[i + 1]) }
  if (pts.length === 2) return (pts[0] - x) ** 2 + (pts[1] - y) ** 2 <= r2
  for (let i = 2; i < pts.length; i += 2) if (segHit(pts[i - 2], pts[i - 1], pts[i], pts[i + 1], x, y, r2)) return true
  return false
}

export function renderPage(strokes, kind, w = W, h = H, type = 'image/png', q) {
  const c = document.createElement('canvas'); c.width = w; c.height = h
  const ctx = c.getContext('2d'); ctx.scale(w / W, h / H); paper(ctx, kind); strokes.forEach(s => drawStroke(ctx, s))
  return c.toDataURL(type, q)
}

// ---------- the editor ----------
export function BoardEditor({ id, onClose, readOnly = false, source }) {
  const z = useLayer(() => close())
  const toast = useToast()
  const [b, setB] = useState(null)
  const [pages, setPages] = useState([{ strokes: [] }])
  const [pg, setPg] = useState(0)
  const [tool, setToolState] = useState(readOnly ? 'hand' : 'pen')
  const [ink, setInk] = useState(INKS[0]), [mark, setMark] = useState(MARKS[0])
  const [size, setSize] = useState(1)
  const [penSeen, setPenSeen] = useState(false), [finger, setFinger] = useState(false)
  const [state, setState] = useState('saved')
  const [zoom, setZoom] = useState(1)
  const [typing, setTyping] = useState(null)          // {x, y} on the page while a text box is open
  const [sel, setSel] = useState(-1)                   // the picture picked with Select, by its index on the page
  const [voice, setVoice] = useState(null)             // Speak to type: { text } while listening
  const [dropping, setDropping] = useState(false)
  const rec = useRef(null), fileIn = useRef(), lastAt = useRef(null)
  const [, bump] = useState(0)
  const hist = useRef({ undo: [], redo: [] })
  const stage = useRef(), bgC = useRef(), inkC = useRef(), liveC = useRef(), textRef = useRef()
  const view = useRef({ k: 1, base: 1, tx: 0, ty: 0, dpr: 1, cw: 0, ch: 0, fitted: true })
  const live = useRef(null)
  const touches = useRef(new Map())
  const pinch = useRef(null)
  const space = useRef(false)
  const drawn = useRef({ pg: -1, arr: null })          // the strokes now on the ink canvas, to add one without redrawing all
  const rev = useRef(0), timer = useRef(), dirty = useRef(false), saving = useRef(null), frame = useRef(0)
  const pagesRef = useRef(pages); pagesRef.current = pages
  const pgRef = useRef(pg); pgRef.current = pg
  const paperRef = useRef('plain')
  const setTool = t => { commitText(); setSel(-1); setToolState(t) }

  useEffect(() => {
    api(source || `/api/student/boards/${id}`).then(x => { setB(x); rev.current = x.rev; paperRef.current = x.paper; setPages(x.data?.length ? x.data : [{ strokes: [] }]) })
      .catch(e => { toast(e.message, true); onClose() })
  }, [id])

  // ---- view: the page at scale k, its top-left corner at (tx, ty) on the stage ----
  const ctxOf = (c, page = true) => {
    const ctx = c.getContext('2d'), v = view.current
    if (page) ctx.setTransform(v.k * v.dpr, 0, 0, v.k * v.dpr, v.tx * v.dpr, v.ty * v.dpr); else ctx.setTransform(v.dpr, 0, 0, v.dpr, 0, 0)
    return ctx
  }
  const redrawBg = () => {
    const c = bgC.current; if (!c) return
    const v = view.current, ctx = ctxOf(c, false); ctx.clearRect(0, 0, v.cw, v.ch)
    ctx.save(); ctx.shadowColor = 'rgba(20,22,28,.16)'; ctx.shadowBlur = 18; ctx.shadowOffsetY = 4; ctx.fillStyle = '#fff'
    ctx.fillRect(v.tx, v.ty, W * v.k, H * v.k); ctx.restore()
    const p = ctxOf(c); p.save(); p.beginPath(); p.rect(0, 0, W, H); p.clip(); paper(p, paperRef.current); p.restore()
  }
  const redrawInk = useCallback(() => {
    const c = inkC.current; if (!c) return
    const v = view.current, strokes = pagesRef.current[pgRef.current]?.strokes || []
    let ctx = ctxOf(c, false)
    const d = drawn.current
    // One new stroke at the end of the same page: draw just that one.
    if (d.pg === pgRef.current && d.arr && strokes.length === d.arr.length + 1 && (!d.arr.length || strokes[d.arr.length - 1] === d.arr[d.arr.length - 1])) {
      ctx = ctxOf(c); ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip(); drawStroke(ctx, strokes[strokes.length - 1]); ctx.restore()
    } else {
      ctx.clearRect(0, 0, v.cw, v.ch); ctx = ctxOf(c); ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip()
      strokes.forEach(s => drawStroke(ctx, s)); ctx.restore()
    }
    drawn.current = { pg: pgRef.current, arr: strokes }
  }, [])
  const redrawAll = () => {
    drawn.current = { pg: -1, arr: null }; redrawBg(); redrawInk()
    const c = liveC.current, v = view.current
    if (c) ctxOf(c, false).clearRect(0, 0, v.cw, v.ch)
    if (live.current?.stroke?.t === 'pen') live.current.painted = 0
    drawLive()
  }
  const clamp = () => {
    const v = view.current, m = 60
    v.tx = Math.min(v.cw - m, Math.max(m - W * v.k, v.tx)); v.ty = Math.min(v.ch - m, Math.max(m - H * v.k, v.ty))
  }
  const fitView = () => {
    const v = view.current
    v.base = Math.max(0.05, Math.min((v.cw - 2 * PAD) / W, (v.ch - 2 * PAD) / H))
    v.k = v.base; v.tx = (v.cw - W * v.k) / 2; v.ty = (v.ch - H * v.k) / 2; v.fitted = true
    setZoom(1); redrawAll()
  }
  const zoomAt = (f, sx, sy) => {
    const v = view.current, k = Math.min(v.base * 6, Math.max(v.base * 0.5, v.k * f))
    if (k === v.k) return
    v.tx = sx - (sx - v.tx) * (k / v.k); v.ty = sy - (sy - v.ty) * (k / v.k); v.k = k; v.fitted = false
    clamp(); setZoom(k / v.base); requestDraw(true)
  }
  const panBy = (dx, dy) => { const v = view.current; v.tx += dx; v.ty += dy; v.fitted = false; clamp(); requestDraw(true) }
  const full = useRef(false)
  const requestDraw = (all = false) => {
    full.current = full.current || all
    if (frame.current) return
    frame.current = requestAnimationFrame(() => { frame.current = 0; if (full.current) { full.current = false; redrawAll() } else drawLive() })
  }
  const size_ = useCallback(() => {
    const el = stage.current; if (!el) return
    const v = view.current, dpr = Math.min(window.devicePixelRatio || 1, 2.5), cw = el.clientWidth, ch = el.clientHeight
    if (!cw || !ch) return
    const was = { cw: v.cw, ch: v.ch }
    Object.assign(v, { cw, ch, dpr })
    for (const c of [bgC.current, inkC.current, liveC.current]) {
      c.style.width = cw + 'px'; c.style.height = ch + 'px'; c.width = Math.round(cw * dpr); c.height = Math.round(ch * dpr)
    }
    if (v.fitted || !was.cw) fitView()
    else { v.base = Math.max(0.05, Math.min((cw - 2 * PAD) / W, (ch - 2 * PAD) / H)); v.tx += (cw - was.cw) / 2; v.ty += (ch - was.ch) / 2; clamp(); redrawAll() }
  }, [])
  useLayoutEffect(() => {
    if (!b) return
    size_(); const ro = new ResizeObserver(size_); ro.observe(stage.current); return () => ro.disconnect()
  }, [b, size_])
  useLayoutEffect(() => { redrawInk() }, [pages, pg, redrawInk])
  useEffect(() => { const f = () => { drawn.current = { pg: -1, arr: null }; redrawInk() }; imgWaiters.add(f); return () => imgWaiters.delete(f) }, [redrawInk])

  // ---- saving ----
  const save = useCallback(async (extra = {}) => {
    if (readOnly) return
    if (saving.current) { await saving.current }
    dirty.current = false; setState('saving')
    const ps = pagesRef.current
    const run = api(`/api/student/boards/${id}`, { method: 'PUT', body: { data: ps, rev: rev.current, thumb: renderPage(ps[0]?.strokes || [], paperRef.current, 240, 165, 'image/jpeg', 0.7), ...extra } })
      .then(r => { rev.current = r.rev; setState(dirty.current ? 'unsaved' : 'saved') })
      .catch(e => { setState('error'); toast(e.message, true) })
    saving.current = run; await run; saving.current = null
  }, [id, readOnly])
  const changed = () => { dirty.current = true; setState('unsaved'); clearTimeout(timer.current); timer.current = setTimeout(() => save(), 1200) }
  async function close() { commitText(); clearTimeout(timer.current); if (dirty.current) await save(); onClose() }

  const setStrokes = (strokes, record = true, before) => {
    const p = pgRef.current, old = pagesRef.current[p].strokes
    if (record) { hist.current.undo.push({ pg: p, strokes: before ?? old }); hist.current.redo = []; if (hist.current.undo.length > 200) hist.current.undo.shift() }
    const next = pagesRef.current.map((x, i) => i === p ? { strokes } : x); pagesRef.current = next; setPages(next); changed()
  }
  const step = (from, to) => {
    const h = hist.current[from].pop(); if (!h) return
    hist.current[to].push({ pg: h.pg, strokes: pagesRef.current[h.pg].strokes })
    const next = pagesRef.current.map((p, i) => i === h.pg ? { strokes: h.strokes } : p); pagesRef.current = next
    setPages(next); setPg(h.pg); changed(); bump(n => n + 1)
  }
  const undo = () => step('undo', 'redo'), redo = () => step('redo', 'undo')

  // ---- text ----
  function commitText() {
    const t = textRef.current, at = typing
    if (!at || !t) { setTyping(null); return }
    const x = t.value.replace(/\s+$/, '')
    setTyping(null)
    if (x.trim()) setStrokes([...pagesRef.current[pgRef.current].strokes, { t: 'text', c: ink, s: SIZES.text[size], p: [at.x, at.y, 0.5], x: x.slice(0, 500) }])
  }
  useEffect(() => { if (typing) setTimeout(() => textRef.current?.focus(), 0) }, [typing])

  // ---- pointer input ----
  const local = e => { const r = liveC.current.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] }
  const pos = e => { const [sx, sy] = local(e), v = view.current; return [(sx - v.tx) / v.k, (sy - v.ty) / v.k] }
  const pressure = e => e.pointerType === 'pen' ? (e.pressure > 0 ? e.pressure : 0.5) : 0.5
  function drawLive() {
    const c = liveC.current; if (!c) return
    const v = view.current, L = live.current
    if (L?.stroke?.t === 'pen') {
      // Pen strokes grow piece by piece on the live layer: only the new pieces are drawn each frame.
      const ctx = ctxOf(c), s = L.stroke, n = s.p.length / 3
      if (L.painted === 0 && n === 1) { ctx.save(); setup(ctx, s); ctx.beginPath(); ctx.arc(s.p[0], s.p[1], widthAt(s, s.p[2]) / 2, 0, 7); ctx.fill(); ctx.restore() }
      ctx.save(); setup(ctx, s)
      for (let i = L.painted + 1; i <= n - 2; i++) penPiece(ctx, s, i, false)
      ctx.restore(); L.painted = Math.max(L.painted, n - 2)
      return
    }
    const ctx = ctxOf(c, false); ctx.clearRect(0, 0, v.cw, v.ch)
    if (!L) return
    const p = ctxOf(c)
    if (L.stroke) drawStroke(p, L.stroke)
    if (L.erase && L.at) { p.strokeStyle = '#7d838f'; p.lineWidth = 1.5 / v.k; p.beginPath(); p.arc(L.at[0], L.at[1], ERASE_R, 0, 7); p.stroke() }
  }
  const handle = () => 22 / view.current.k              // the resize corner, in page units
  // the picked picture: a dashed outline and a corner to drag
  useEffect(() => {
    const c = liveC.current; if (!c || live.current) return
    const v = view.current; ctxOf(c, false).clearRect(0, 0, v.cw, v.ch)
    const s = pages[pg]?.strokes[sel]; if (!s || s.t !== 'img') return
    const p = ctxOf(c), [x, y, w, h] = box(s), hs = handle()
    p.save(); p.strokeStyle = '#e0212f'; p.lineWidth = 2 / v.k; p.setLineDash([8 / v.k, 6 / v.k]); p.strokeRect(x, y, w, h); p.setLineDash([])
    p.fillStyle = '#fff'; p.beginPath(); p.arc(x + w, y + h, hs / 2, 0, 7); p.fill(); p.stroke(); p.restore()
  })
  const eraseAt = (x, y) => {
    const L = live.current, cur = pagesRef.current[pgRef.current].strokes, kept = cur.filter(s => !hits(s, x, y))
    if (kept.length !== cur.length) { L.hit = true; const next = pagesRef.current.map((p, i) => i === pgRef.current ? { strokes: kept } : p); pagesRef.current = next; setPages(next) }
  }
  const startPinch = () => {
    const [a, b2] = [...touches.current.values()]
    pinch.current = { d: Math.hypot(a.x - b2.x, a.y - b2.y), mx: (a.x + b2.x) / 2, my: (a.y + b2.y) / 2 }
  }
  const down = e => {
    if (e.pointerType === 'pen' && !penSeen) setPenSeen(true)
    const [sx, sy] = local(e)
    // A palm: a wide contact, or any touch while the pen is on the page. It does nothing at all.
    if (e.pointerType === 'touch' && (Math.max(e.width || 0, e.height || 0) >= 40 || (live.current && !live.current.touch && !live.current.pan))) return
    // The pen lands while a resting palm had started to move the page: put the page back and draw.
    if (e.pointerType === 'pen' && live.current?.touch && live.current.pan) {
      const v = view.current, L = live.current; v.tx = L.from[0]; v.ty = L.from[1]; live.current = null; touches.current.clear(); pinch.current = null; requestDraw(true)
    }
    if (e.pointerType === 'touch') {
      touches.current.set(e.pointerId, { x: sx, y: sy })
      if (touches.current.size === 2) {
        // Two fingers: zoom and move. A stroke the first finger began is taken back.
        if (live.current?.touch) { live.current = null; drawLive() }
        startPinch(); return
      }
      if (touches.current.size > 2) return
    }
    if (live.current || typing) { if (typing) commitText(); return }
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1) return
    e.preventDefault(); try { liveC.current.setPointerCapture(e.pointerId) } catch { }
    const palm = e.pointerType === 'touch' && penSeen && !finger
    if (readOnly || tool === 'hand' || space.current || e.button === 1 || palm) { live.current = { id: e.pointerId, pan: [sx, sy], from: [view.current.tx, view.current.ty], touch: e.pointerType === 'touch' }; return }
    const [x, y] = pos(e), rubber = tool === 'erase' || (e.buttons & 32) || e.button === 5
    lastAt.current = [x, y]
    if (tool === 'select') {
      const strokes = pagesRef.current[pg].strokes, cur = strokes[sel]
      if (cur?.t === 'img') {
        const [bx, by, bw, bh] = box(cur)
        if (Math.hypot(x - (bx + bw), y - (by + bh)) <= handle()) { live.current = { id: e.pointerId, resize: sel, from: [x, y], orig: cur, touch: e.pointerType === 'touch' }; return }
      }
      let i = strokes.length - 1; while (i >= 0 && !(strokes[i].t === 'img' && hits(strokes[i], x, y))) i--
      setSel(i)
      if (i >= 0) live.current = { id: e.pointerId, drag: i, from: [x, y], orig: strokes[i], touch: e.pointerType === 'touch' }
      return
    }
    if (rubber) { live.current = { id: e.pointerId, erase: true, before: pagesRef.current[pg].strokes, at: [x, y], touch: e.pointerType === 'touch' }; eraseAt(x, y) }
    else if (tool === 'text') { live.current = null; setTyping({ x, y }); return }
    else if (SHAPES.includes(tool)) live.current = { id: e.pointerId, touch: e.pointerType === 'touch', stroke: { t: tool, c: ink, s: SIZES.shape[size], p: [x, y, 0.5, x, y, 0.5] } }
    else live.current = { id: e.pointerId, painted: 0, touch: e.pointerType === 'touch', stroke: { t: tool, c: tool === 'hl' ? mark : ink, s: SIZES[tool === 'hl' ? 'hl' : 'pen'][size], p: [x, y, pressure(e)] } }
    requestDraw()
  }
  const move = e => {
    if (e.pointerType === 'touch' && touches.current.has(e.pointerId)) {
      const [sx, sy] = local(e); touches.current.set(e.pointerId, { x: sx, y: sy })
      if (pinch.current && touches.current.size >= 2) {
        const [a, b2] = [...touches.current.values()], d = Math.hypot(a.x - b2.x, a.y - b2.y), mx = (a.x + b2.x) / 2, my = (a.y + b2.y) / 2
        const P = pinch.current; panBy(mx - P.mx, my - P.my); if (P.d > 10) zoomAt(d / P.d, mx, my)
        pinch.current = { d, mx, my }; return
      }
    }
    const L = live.current; if (!L || L.id !== e.pointerId) return
    e.preventDefault()
    if (L.pan) { const [sx, sy] = local(e); panBy(sx - L.pan[0], sy - L.pan[1]); L.pan = [sx, sy]; return }
    if (L.drag !== undefined || L.resize !== undefined) {
      const [x, y] = pos(e), o = L.orig, [x1, y1, , x2, y2] = o.p
      let np
      if (L.drag !== undefined) { const dx = x - L.from[0], dy = y - L.from[1]; np = [x1 + dx, y1 + dy, .5, x2 + dx, y2 + dy, .5] }
      else { const [bx, by, bw, bh] = box(o), w = Math.max(40, bw + (x - L.from[0])); np = [bx, by, .5, bx + w, by + w * bh / bw, .5] }
      const i = L.drag ?? L.resize, strokes = pagesRef.current[pgRef.current].strokes.slice(); strokes[i] = { ...o, p: np.map(n => +(+n).toFixed(1)) }
      const next = pagesRef.current.map((pp, j) => j === pgRef.current ? { strokes } : pp); pagesRef.current = next; setPages(next); L.moved = true
      return
    }
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : []
    for (const ev of (evs.length ? evs : [e])) {
      const [x, y] = pos(ev)
      if (L.erase) { L.at = [x, y]; eraseAt(x, y) }
      else if (SHAPES.includes(L.stroke.t)) { L.stroke.p[3] = +x.toFixed(1); L.stroke.p[4] = +y.toFixed(1) }
      else {
        const p = L.stroke.p, lx = p[p.length - 3], ly = p[p.length - 2]
        if ((x - lx) ** 2 + (y - ly) ** 2 >= 0.6) p.push(+x.toFixed(1), +y.toFixed(1), +pressure(ev).toFixed(2))
      }
    }
    requestDraw()
  }
  const up = e => {
    if (e.pointerType === 'touch') { touches.current.delete(e.pointerId); if (touches.current.size < 2) pinch.current = null }
    const L = live.current; if (!L || L.id !== e.pointerId) return
    live.current = null
    const c = liveC.current, v = view.current; ctxOf(c, false).clearRect(0, 0, v.cw, v.ch)
    if (L.pan) return
    if (L.drag !== undefined || L.resize !== undefined) { if (L.moved) { const before = pagesRef.current[pg].strokes.map((s, i) => i === (L.drag ?? L.resize) ? L.orig : s); setStrokes(pagesRef.current[pg].strokes, true, before) } bump(n => n + 1); return }
    if (L.erase) { if (L.hit) setStrokes(pagesRef.current[pg].strokes, true, L.before) }
    else if (SHAPES.includes(L.stroke.t)) { const p = L.stroke.p; if (Math.hypot(p[3] - p[0], p[4] - p[1]) > 3) setStrokes([...pagesRef.current[pg].strokes, L.stroke]) }
    else setStrokes([...pagesRef.current[pg].strokes, L.stroke])
  }
  const wheel = e => {
    e.preventDefault()
    const [sx, sy] = local(e)
    if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0025)), sx, sy)
    else panBy(-(e.shiftKey ? e.deltaY : e.deltaX), e.shiftKey ? 0 : -e.deltaY)
  }
  useEffect(() => {   // wheel must not be passive, or the browser zooms the whole app
    const c = liveC.current; if (!c) return
    c.addEventListener('wheel', wheel, { passive: false }); return () => c.removeEventListener('wheel', wheel)
  })

  // ---- keys ----
  useEffect(() => {
    const k = e => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA') return
      const mod = e.ctrlKey || e.metaKey, key = e.key.toLowerCase()
      if (e.key === ' ') { space.current = true; e.preventDefault(); return }
      if (mod && key === 'z' && !readOnly) { e.preventDefault(); e.shiftKey ? redo() : undo() }
      else if (mod && key === 'y' && !readOnly) { e.preventDefault(); redo() }
      else if (mod && (key === '=' || key === '+')) { e.preventDefault(); zoomAt(1.25, view.current.cw / 2, view.current.ch / 2) }
      else if (mod && key === '-') { e.preventDefault(); zoomAt(0.8, view.current.cw / 2, view.current.ch / 2) }
      else if (mod && key === '0') { e.preventDefault(); fitView() }
      else if (!mod && !readOnly && (e.key === 'Delete' || e.key === 'Backspace') && sel >= 0) { e.preventDefault(); setStrokes(pagesRef.current[pg].strokes.filter((_, i) => i !== sel)); setSel(-1) }
      else if (!mod && !readOnly && KEYS[key]) setTool(KEYS[key])
    }
    const ku = e => { if (e.key === ' ') space.current = false }
    addEventListener('keydown', k); addEventListener('keyup', ku); return () => { removeEventListener('keydown', k); removeEventListener('keyup', ku) }
  })
  useEffect(() => {
    const leave = e => { if (dirty.current) { save(); e.preventDefault(); e.returnValue = '' } }
    addEventListener('beforeunload', leave); return () => removeEventListener('beforeunload', leave)
  }, [save])
  useEffect(() => { const prev = document.body.style.overflow; document.body.style.overflow = 'hidden'; return () => { document.body.style.overflow = prev; cancelAnimationFrame(frame.current) } }, [])

  // ---- pictures: paste, drop or pick ----
  const centre = () => { const v = view.current; return [(v.cw / 2 - v.tx) / v.k, (v.ch / 2 - v.ty) / v.k] }
  async function addPicture(file, at) {
    if (readOnly || !file || !/^image\//.test(file.type)) return
    if (pagesRef.current.reduce((n, p) => n + p.strokes.filter(s => s.t === 'img').length, 0) >= 40) return toast('A board can hold up to 40 pictures', true)
    setState('saving')
    try {
      const { blob, w, h } = await shrink(file)
      const f = new FormData(); f.append('file', blob, 'picture')
      const r = await api(`/api/student/boards/${id}/images`, { method: 'POST', form: f })
      const [cx, cy] = at || centre(), k = Math.min(1, (W * 0.5) / w, (H * 0.5) / h), bw = w * k, bh = h * k
      const s = { t: 'img', c: '#000000', s: 1, p: [cx - bw / 2, cy - bh / 2, .5, cx + bw / 2, cy + bh / 2, .5].map(n => +n.toFixed(1)), u: r.src }
      const strokes = [...pagesRef.current[pgRef.current].strokes, s]
      setStrokes(strokes); setToolState('select'); setSel(strokes.length - 1)
    } catch (e) { setState('error'); toast(e.message, true) }
  }
  useEffect(() => {
    if (readOnly) return
    const onPaste = e => {
      if (typing || e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return
      const items = [...(e.clipboardData?.items || [])], img = items.find(i => i.type.startsWith('image/'))
      if (img) { e.preventDefault(); addPicture(img.getAsFile()); return }
      const text = e.clipboardData?.getData('text/plain')
      if (text?.trim()) { e.preventDefault(); placeText(text, lastAt.current || centre()) }
    }
    addEventListener('paste', onPaste); return () => removeEventListener('paste', onPaste)
  })
  const onDrop = e => { e.preventDefault(); setDropping(false); const f = [...(e.dataTransfer?.files || [])].find(x => x.type.startsWith('image/')); if (f) { const [sx, sy] = local(e), v = view.current; addPicture(f, [(sx - v.tx) / v.k, (sy - v.ty) / v.k]) } }

  // ---- Speak to type: what the learner says goes on the page as text ----
  function placeText(text, at) {
    const x = String(text).trim().slice(0, 500); if (!x) return
    const [px, py] = at
    setStrokes([...pagesRef.current[pgRef.current].strokes, { t: 'text', c: ink, s: SIZES.text[size], p: [+px.toFixed(1), +py.toFixed(1), 0.5], x }])
    lastAt.current = [px, py + SIZES.text[size] * LINE_H * (x.split('\n').length + 0.4)]   // the next one goes underneath
  }
  function speak() {
    if (voice) { rec.current?.stop(); return }
    if (!SR) return toast('Speak to type works in Chrome and Edge. Type with the Text tool instead.', true)
    commitText()
    const r = new SR(); rec.current = r
    r.lang = 'en-IN'; r.interimResults = true; r.continuous = true
    let done = '', at = lastAt.current || [W * 0.08, H * 0.1]
    r.onresult = e => {
      let interim = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript
        if (e.results[i].isFinal) { done += t; placeText(t.charAt(0).toUpperCase() + t.slice(1).trim(), at); at = lastAt.current } else interim += t
      }
      setVoice({ text: interim, said: done })
    }
    r.onerror = e => { if (e.error !== 'no-speech' && e.error !== 'aborted') toast(e.error === 'not-allowed' ? 'Allow the microphone to speak to type' : 'Could not hear that. Try again.', true) }
    r.onend = () => { setVoice(null); rec.current = null }
    setVoice({ text: '', said: '' })
    try { r.start() } catch { setVoice(null) }
  }
  useEffect(() => () => rec.current?.abort(), [])

  // ---- pages, paper, title, sharing, export ----
  const addPage = () => { commitText(); const next = [...pagesRef.current, { strokes: [] }]; if (next.length > 30) return toast('A board can have up to 30 pages', true); pagesRef.current = next; setPages(next); setPg(next.length - 1); changed() }
  const dropPage = async () => {
    if (pages.length === 1) { if (pages[0].strokes.length && await ask('Clear this page?', { yes: 'Clear', danger: true })) setStrokes([]); return }
    if (!await ask(`Delete page ${pg + 1}? This cannot be undone.`, { yes: 'Delete page', danger: true })) return
    const next = pagesRef.current.filter((_, i) => i !== pg); pagesRef.current = next; hist.current = { undo: [], redo: [] }
    setPages(next); setPg(Math.max(0, pg - 1)); changed()
  }
  const goPage = n => { commitText(); setSel(-1); setPg(n) }
  const setPaper = k => { paperRef.current = k; setB(x => ({ ...x, paper: k })); redrawBg(); clearTimeout(timer.current); save({ paper: k }) }
  const commitTitle = () => { clearTimeout(timer.current); save({ title: b.title }) }
  const share = on => { setB(x => ({ ...x, shared: on })); clearTimeout(timer.current); save({ shared: on }).then(() => toast(on ? 'Your class teacher can see this board now' : 'This board is private again')) }
  const download = () => {
    const a = document.createElement('a'); a.href = renderPage(pages[pg].strokes, paperRef.current)
    a.download = `${(b.title || 'board').replace(/[^\w\- ]+/g, '').trim() || 'board'} page ${pg + 1}.png`; a.click()
  }

  const kind = sizeKind(tool)
  const colours = tool === 'hl' ? MARKS : INKS
  const colour = tool === 'hl' ? mark : ink
  const setColour = tool === 'hl' ? setMark : setInk
  const v = view.current
  return createPortal(<div className="wb" style={{ zIndex: z }} role="dialog" aria-modal="true" aria-label={b?.title || 'Whiteboard'}>
    <div className="wb-top">
      <button className="btn ghost sm" onClick={close} aria-label="Close the board"><Icon n="left" s={18} /></button>
      {readOnly ? <div className="wb-title ro">{b?.title}{b?.student ? <span> · {b.student}</span> : null}</div>
        : <input className="wb-title" value={b?.title || ''} onChange={e => setB(x => ({ ...x, title: e.target.value }))} onBlur={commitTitle} onKeyDown={e => e.key === 'Enter' && e.target.blur()} aria-label="Board name" maxLength={120} />}
      {!readOnly && <span className={'wb-state ' + state}>{{ saved: 'Saved', saving: 'Saving…', unsaved: 'Not saved yet', error: 'Could not save' }[state]}</span>}
      <span className="wb-pages">
        <button className="btn ghost sm" disabled={pg === 0} onClick={() => goPage(pg - 1)} aria-label="Previous page"><Icon n="left" s={16} /></button>
        <span>Page {pg + 1} of {pages.length}</span>
        <button className="btn ghost sm" disabled={pg >= pages.length - 1} onClick={() => goPage(pg + 1)} aria-label="Next page"><Icon n="right" s={16} /></button>
        {!readOnly && <button className="btn ghost sm" onClick={addPage}><Icon n="plus" s={16} />Page</button>}
      </span>
      {!readOnly && <label className="wb-share" title="Your class teacher can open this board, but cannot change it">
        <input type="checkbox" checked={!!b?.shared} onChange={e => share(e.target.checked)} /><Icon n="share" s={15} /><span className="wb-hide-sm">Share with teacher</span></label>}
      <button className="btn ghost sm" onClick={download} title="Save this page as a picture"><Icon n="download" s={16} /><span className="wb-hide-sm">PNG</span></button>
    </div>
    <div className="wb-tools" role="toolbar" aria-label="Drawing tools">
      {!readOnly && <div className="wb-seg">
        {TOOLS.map(([k, ic, l]) => <button key={k} className={tool === k ? 'on' : ''} onClick={() => setTool(k)} aria-pressed={tool === k} title={l} aria-label={l}><Icon n={ic} s={19} /></button>)}
      </div>}
      {!readOnly && tool !== 'erase' && tool !== 'hand' && tool !== 'select' && <>
        <div className="wb-seg wb-colours">{colours.map(c => <button key={c} className={colour === c ? 'on' : ''} onClick={() => setColour(c)} aria-label={'Colour ' + c} aria-pressed={colour === c}><i style={{ background: c }} /></button>)}</div>
        <div className="wb-seg">{SIZES[kind].map((_, i) => <button key={i} className={size === i ? 'on' : ''} onClick={() => setSize(i)} aria-label={['Thin', 'Medium', 'Thick'][i]} title={kind === 'text' ? ['Small', 'Medium', 'Large'][i] : ['Thin', 'Medium', 'Thick'][i]}>
          {kind === 'text' ? <b style={{ fontSize: 11 + i * 4, color: colour }}>A</b> : <i className="wb-dot" style={{ width: 4 + i * 5, height: 4 + i * 5, background: colour, opacity: tool === 'hl' ? .6 : 1 }} />}</button>)}</div></>}
      {!readOnly && <div className="wb-seg wb-extra">
        <button onClick={() => fileIn.current?.click()} aria-label="Add a picture" title="Add a picture (or paste one with Ctrl+V)"><Icon n="image" s={19} /></button>
        <button className={voice ? 'on rec' : ''} onClick={speak} aria-pressed={!!voice} aria-label={voice ? 'Stop speaking' : 'Speak to type'} title="Speak to type: say it and it is written on the page"><Icon n="mic" s={19} /></button>
        <input ref={fileIn} type="file" accept="image/*" hidden onChange={e => { addPicture(e.target.files[0]); e.target.value = '' }} />
      </div>}
      {!readOnly && <div className="wb-seg">
        <button onClick={undo} disabled={!hist.current.undo.length} aria-label="Undo" title="Undo (Ctrl+Z)"><Icon n="undo" s={18} /></button>
        <button onClick={redo} disabled={!hist.current.redo.length} aria-label="Redo" title="Redo (Ctrl+Y)"><Icon n="redo" s={18} /></button>
        <button onClick={dropPage} aria-label={pages.length > 1 ? 'Delete this page' : 'Clear this page'} title={pages.length > 1 ? 'Delete this page' : 'Clear this page'}><Icon n="trash" s={17} /></button>
      </div>}
      <div className="wb-seg wb-zoom">
        <button onClick={() => zoomAt(0.8, v.cw / 2, v.ch / 2)} aria-label="Zoom out" title="Zoom out (Ctrl -)"><Icon n="zoomout" s={18} /></button>
        <button className="wb-pct" onClick={fitView} title="Fit the page (Ctrl 0)" aria-label="Fit the page">{Math.round(zoom * 100)}%</button>
        <button onClick={() => zoomAt(1.25, v.cw / 2, v.ch / 2)} aria-label="Zoom in" title="Zoom in (Ctrl +)"><Icon n="zoomin" s={18} /></button>
      </div>
      {!readOnly && <select className="wb-paper" value={b?.paper || 'plain'} onChange={e => setPaper(e.target.value)} aria-label="Paper">{PAPERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}
      {!readOnly && penSeen && <label className="wb-finger" title="With a pen in use, one finger moves the page and your palm is ignored, unless this is on">
        <input type="checkbox" checked={finger} onChange={e => setFinger(e.target.checked)} />Finger draws too</label>}
    </div>
    <div className={'wb-stage' + (dropping ? ' drop' : '')} ref={stage} onDragOver={e => { if (!readOnly && [...(e.dataTransfer?.items || [])].some(i => i.kind === 'file')) { e.preventDefault(); setDropping(true) } }}
      onDragLeave={() => setDropping(false)} onDrop={readOnly ? undefined : onDrop}>
      {dropping && <div className="wb-dropmsg"><Icon n="image" s={28} />Drop the picture on the page</div>}
      {voice && <div className="wb-voice" role="status"><span className="wb-voice-dot" /><b>Listening…</b><span>{voice.text || 'Say what to write. It goes on the page as you speak.'}</span>
        <button className="btn sm" onClick={speak}>Done</button></div>}
      {sel >= 0 && pages[pg]?.strokes[sel]?.t === 'img' && !readOnly && <div className="wb-selbar">Drag to move · corner to resize
        <button className="btn sm" onClick={() => { setStrokes(pagesRef.current[pg].strokes.filter((_, i) => i !== sel)); setSel(-1) }}><Icon n="trash" s={14} />Remove</button></div>}
      {!b && <div className="wb-loading">Opening board…</div>}
      <canvas ref={bgC} /><canvas ref={inkC} />
      <canvas ref={liveC} className={'wb-live tool-' + (readOnly ? 'hand' : tool)} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
        onContextMenu={e => e.preventDefault()} aria-label="Drawing area" />
      {typing && <textarea ref={textRef} className="wb-text" defaultValue="" aria-label="Text to place on the page"
        style={{ left: v.tx + typing.x * v.k, top: v.ty + typing.y * v.k, fontSize: SIZES.text[size] * v.k, color: ink }}
        onBlur={commitText} onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); commitText() } }}
        placeholder="Type, then click outside" rows={1} onInput={e => { e.target.style.height = 'auto'; e.target.style.height = e.target.scrollHeight + 'px' }} />}
    </div>
  </div>, document.body)
}

// ---------- open the board for a book unit (used by the reader) ----------
export async function boardFor(bookId, chapter) {
  const rows = await api(`/api/student/boards?book_id=${bookId}&chapter=${chapter}`)
  if (rows.length) return rows[0].id
  return (await api('/api/student/boards', { method: 'POST', body: { book_id: bookId, chapter } })).id
}

// ---------- the list of boards ----------
export default function Whiteboard() {
  const { id } = useParams()
  const nav = useNavigate()
  const toast = useToast()
  const [rows, setRows] = useState(null)
  const load = () => api('/api/student/boards').then(setRows).catch(e => toast(e.message, true))
  useEffect(() => { load() }, [id])
  const make = async () => { try { const b = await api('/api/student/boards', { method: 'POST', body: {} }); nav(`/student/board/${b.id}`) } catch (e) { toast(e.message, true) } }
  const drop = async r => {
    if (!await ask(`Delete "${r.title}"? Its pages cannot be brought back.`, { yes: 'Delete', danger: true })) return
    await api(`/api/student/boards/${r.id}`, { method: 'DELETE' }); load()
  }
  const open = r => nav(`/student/board/${r.id}`)
  const where = r => [r.book && r.book + (r.chapter ? ' · unit ' + r.chapter : ''), `${r.pages} ${r.pages === 1 ? 'page' : 'pages'}`, when(r.updated_at)].filter(Boolean).join(' · ')
  const last = rows?.[0]
  // The list in the student design language (whiteboard.css, wbl-): its own class names, because the teacher's class
  // page lists shared boards with the wb-grid / wb-card ones and keeps its look.
  return <Page title="Whiteboard" sub="Scribble and work things out with a pen tablet, stylus, finger or mouse"
    actions={<button type="button" className="ev-btn-red wbl-new" onClick={make}><Icon n="plus" s={16} />New board</button>}>
    <div className="ev-page wbl">
      {rows && (last ? <section className="ev-hero wbl-hero" aria-label="Last board">
        <button type="button" className="wbl-hero-tile" onClick={() => open(last)} aria-label={'Open ' + last.title}>{last.thumb ? <img src={last.thumb} alt="" /> : <span className="wbl-paper" />}</button>
        <div className="wbl-hero-t">
          <span className="ev-hero-k">Last board</span>
          <b className="ev-hero-h">{last.title}</b>
          <span className="ev-hero-m">{where(last)}</span>
        </div>
        <button type="button" className="ev-hero-btn wbl-hero-btn" onClick={() => open(last)}>Open the board</button>
      </section> : <section className="ev-hero wbl-hero" aria-label="Start a board">
        <span className="wbl-hero-tile wbl-hero-pen" aria-hidden="true"><Icon n="pen" s={34} /></span>
        <div className="wbl-hero-t">
          <b className="ev-hero-h wbl-invite">Sketching an idea is one of the best ways to learn it</b>
          <span className="wbl-hero-tip">Pressure from a pen tablet or stylus makes lines thicker and thinner, and the pen's eraser end rubs out strokes. While you read a book, Scribble opens a board for that unit.</span>
        </div>
        <button type="button" className="ev-hero-btn wbl-hero-btn" onClick={make}>New board</button>
      </section>)}
      {rows?.length > 0 && <div className="wbl-grid">{rows.map(r =>
        <div key={r.id} className="ev-card wbl-card">
          <button type="button" className="wbl-open" onClick={() => open(r)}>
            <span className="wbl-tile">{r.thumb ? <img src={r.thumb} alt="" /> : <span className="wbl-paper" />}</span>
            <b>{r.title}</b>
            {r.video?.title && <span className="wbl-vid"><Icon n="play" s={12} /> {r.video.title}</span>}
            {r.book && <span className="wbl-src">{r.book}{r.chapter ? ' · unit ' + r.chapter : ''}</span>}
            <span className="wbl-when">{r.pages} {r.pages === 1 ? 'page' : 'pages'} · {when(r.updated_at)}{r.shared ? ' · shared with teacher' : ''}</span>
          </button>
          <button type="button" className="wbl-del" onClick={() => drop(r)} aria-label={'Delete ' + r.title}><Icon n="trash" s={16} /></button>
        </div>)}
        <button type="button" className="wbl-add" onClick={make}><span className="wbl-add-plus"><Icon n="plus" s={22} /></span><b>New board</b><span>Start a fresh page</span></button>
      </div>}
    </div>
    {id && <BoardEditor id={+id} onClose={() => nav('/student/board')} />}
  </Page>
}
