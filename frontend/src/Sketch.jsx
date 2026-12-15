// Sketch a picture (v65, v66): the screen draws a book picture the way an artist would, and what appears is the
// picture itself, not traced shapes:
//   1. lines   pencil strokes along the picture's outlines uncover a pencil drawing made from the picture;
//   2. shading hatching uncovers that drawing's light and shade, cell by cell;
//   3. colour  broad brush strokes paint the real colours in over the cells that have colour;
// then the picture itself settles in. The server makes the pencil drawing and the stroke order (sketch.py): plain
// image processing, no AI, the same every time. Nothing here reads the picture's pixels (it may come from another
// server), the grid of cell darkness and colour comes with the strokes.
// A picture with no strokes, or a reader who asked for less motion, sees the picture, with Sketch it to play anyway.
import { useEffect, useRef, useState } from 'react'
import { api } from './api'
import { BookImg, Icon } from './ui'

const calm = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches } catch { return false } }
const loadImg = src => new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = src })

// Cells to work over, in a snake from top to bottom, so the hand sweeps across the picture as an artist's would.
function snake(g, keep) {
  const out = []
  for (let r = 0; r < g.rows; r++) {
    const row = []
    for (let c = 0; c < g.cols; c++) if (keep(r * g.cols + c)) row.push(c)
    if (r % 2) row.reverse()
    row.forEach(c => out.push([r, c]))
  }
  return out
}
// Hatching inside one cell: diagonal lines, back and forth, as one stroke.
function hatch(x0, y0, s, gap) {
  const p = []
  for (let k = 0, flip = false; k <= 2 * s; k += gap, flip = !flip) {
    const a = [x0 + Math.max(0, k - s), y0 + Math.min(k, s)], b = [x0 + Math.min(k, s), y0 + Math.max(0, k - s)]
    p.push(...(flip ? [b, a] : [a, b]))
  }
  return p
}
// Brush strokes over a run of cells in one row: a wide zig-zag, left to right or back.
function brush(y0, xa, xb, s, back) {
  const p = [], step = s / 3
  for (let y = y0 + step / 2, i = 0; y < y0 + s + 1; y += step, i++) {
    const L = [xa, y], R = [xb, y]
    p.push(...((i + (back ? 1 : 0)) % 2 ? [R, L] : [L, R]))
  }
  return p
}

function plan(d) {
  const g = d.grid, s = g.cell
  const lines = d.strokes.map(st => { const p = []; for (let i = 0; i < st.length; i += 2) p.push([st[i], st[i + 1]]); return p })
  const shade = snake(g, i => g.dark[i] > 22).map(([r, c]) => hatch(c * s, r * s, s, 7))
  const runs = []
  for (let r = 0; r < g.rows; r++) {
    let start = -1
    for (let c = 0; c <= g.cols; c++) {
      const on = c < g.cols && g.colour[r * g.cols + c] > 16
      if (on && start < 0) start = c
      if (!on && start >= 0) { runs.push(brush(r * s, start * s, Math.min(d.w, c * s), s, r % 2 === 1)); start = -1 }
    }
  }
  return { lines, shade, paint: runs }
}

export default function Sketch({ bookId, image, alt = '', auto = true, className = '' }) {
  const [data, setData] = useState(null)
  const [phase, setPhase] = useState('idle')     // idle | drawing | done
  const [run, setRun] = useState(0)
  const cv = useRef(), wrap = useRef(), pen = useRef(), raf = useRef(0)
  useEffect(() => {
    let live = true
    setData(null); setPhase('idle')
    api(`/api/sketch/${bookId}/${image}`).then(d => { if (!live) return; setData(d); if (auto && !calm() && d.strokes?.length && d.pencil) setRun(1); else setPhase('done') })
      .catch(() => live && setPhase('done'))
    return () => { live = false }
  }, [bookId, image, auto])

  useEffect(() => {
    if (!run || !data?.strokes?.length || !data.pencil) return
    let stop = false
    const go = async () => {
      let pencil, colour
      try { [pencil, colour] = await Promise.all([loadImg(data.pencil), loadImg(`/api/content/${bookId}/${image}`)]) } catch { setPhase('done'); return }
      if (stop) return
      const c = cv.current, box = wrap.current; if (!c || !box) return
      const W = box.clientWidth, H = Math.round(W * data.h / data.w), dpr = Math.min(devicePixelRatio || 1, 2)
      const pw = Math.round(W * dpr), ph = Math.round(H * dpr), k = pw / data.w
      c.width = pw; c.height = ph; c.style.width = W + 'px'; c.style.height = H + 'px'
      const off = () => { const o = document.createElement('canvas'); o.width = pw; o.height = ph; return o }
      const maskP = off(), maskC = off(), layer = off()
      const mp = maskP.getContext('2d'), mc = maskC.getContext('2d'), ly = layer.getContext('2d'), out = c.getContext('2d')
      for (const m of [mp, mc]) { m.setTransform(k, 0, 0, k, 0, 0); m.lineCap = 'round'; m.lineJoin = 'round'; m.strokeStyle = '#000' }
      const P = plan(data)
      // how much of the time each pass gets, by how much it has to draw
      const n = { lines: P.lines.reduce((a, p) => a + p.length, 0), shade: P.shade.length * 6, paint: P.paint.reduce((a, p) => a + p.length, 0) }
      const share = { lines: 0.45, shade: P.shade.length ? 0.3 : 0, paint: P.paint.length ? 0.25 : 0 }
      const sum = share.lines + share.shade + share.paint; Object.keys(share).forEach(key => { share[key] /= sum })
      const dur = Math.min(11000, Math.max(6000, 4500 + n.lines * 0.2 + P.shade.length * 12 + P.paint.length * 30))
      const passes = [['lines', mp, 5], ['shade', mp, 9], ['paint', mc, data.grid.cell / 2.2]]
      const pos = { lines: 0, shade: 0, paint: 0 }       // points drawn so far in each pass
      const flat = { lines: P.lines, shade: P.shade, paint: P.paint }
      const total = { lines: n.lines, shade: P.shade.reduce((a, p) => a + p.length, 0), paint: n.paint }
      // draw up to `upto` points of one pass onto its mask, from where it stopped
      const advance = (name, ctx, width, upto) => {
        let i = 0, done = 0, last = null
        ctx.lineWidth = width; ctx.beginPath()
        for (const st of flat[name]) {
          for (let j = 1; j < st.length; j++) {
            done++
            if (done <= pos[name]) continue
            if (done > upto) { pos[name] = upto; ctx.stroke(); return last }
            ctx.moveTo(st[j - 1][0], st[j - 1][1]); ctx.lineTo(st[j][0], st[j][1]); last = st[j]
          }
          i++
        }
        pos[name] = upto; ctx.stroke(); return last
      }
      const t0 = performance.now(); let at = null
      setPhase('drawing')
      const frame = now => {
        if (stop) return
        let f = Math.min(1, (now - t0) / dur), from = 0
        for (const [name, ctx, width] of passes) {
          const sh = share[name]; if (!sh) continue
          const local = Math.max(0, Math.min(1, (f - from) / sh)); from += sh
          const want = Math.ceil(total[name] * local)
          if (want > pos[name]) { const p = advance(name, ctx, width, want); if (p) at = p }
        }
        // the picture so far: pencil where the pencil has been, colour where the brush has been
        out.setTransform(1, 0, 0, 1, 0, 0); out.globalCompositeOperation = 'source-over'; out.fillStyle = '#fff'; out.fillRect(0, 0, pw, ph)
        for (const [mask, img] of [[maskP, pencil], [maskC, colour]]) {
          ly.globalCompositeOperation = 'source-over'; ly.clearRect(0, 0, pw, ph); ly.drawImage(mask, 0, 0)
          ly.globalCompositeOperation = 'source-in'; ly.drawImage(img, 0, 0, pw, ph)
          out.drawImage(layer, 0, 0)
        }
        if (at && pen.current) pen.current.style.transform = `translate(${at[0] * k / dpr}px, ${at[1] * k / dpr - 22}px)`
        if (f < 1) raf.current = requestAnimationFrame(frame)
        else setPhase('done')
      }
      raf.current = requestAnimationFrame(frame)
    }
    go()
    return () => { stop = true; cancelAnimationFrame(raf.current) }
  }, [run, data, bookId, image])

  const replay = () => { cancelAnimationFrame(raf.current); setPhase('idle'); setRun(r => r + 1) }
  const skip = () => { cancelAnimationFrame(raf.current); setPhase('done') }
  const can = !!(data?.strokes?.length && data.pencil)
  return <div ref={wrap} className={'sk ' + phase + (className ? ' ' + className : '')} style={data?.w ? { aspectRatio: `${data.w} / ${data.h}` } : undefined}>
    <BookImg src={`/api/content/${bookId}/${image}`} alt={alt} className="sk-img" />
    {can && <canvas ref={cv} className="sk-cv" aria-hidden="true" />}
    {phase === 'drawing' && <svg ref={pen} className="sk-pen" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3 21l3.5-1 11-11-2.5-2.5-11 11zM14 6.5l2.5 2.5" fill="#f4c542" stroke="#2b2e35" strokeWidth="1.4" strokeLinejoin="round" /></svg>}
    {can && <div className="sk-bar">
      {phase === 'drawing'
        ? <button type="button" className="sk-btn" onClick={skip}>Show the picture</button>
        : <button type="button" className="sk-btn" onClick={replay}><Icon n="pen" s={13} />{run ? 'Sketch again' : 'Sketch it'}</button>}
    </div>}
  </div>
}
