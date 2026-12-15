import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import 'katex/dist/katex.min.css'
import { splitMath, parseArray, cellPlain, figureMarks } from './mathParse'
import { api, auth } from './api'

const P = {
  home: 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  admins: 'M16 11a4 4 0 1 0-8 0M4 20c0-3.3 3.6-6 8-6s8 2.7 8 6M12 3a4 4 0 1 1 0 8',
  school: 'M3 9l9-5 9 5-9 5zM6 11v5c0 1.5 2.7 3 6 3s6-1.5 6-3v-5',
  price: 'M3 12l9-9h8v8l-9 9zM15.5 8.5h.01',
  book: 'M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2zM4 21V5M8 7h7',
  job: 'M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01',
  ai: 'M12 3v3M12 18v3M3 12h3M18 12h3M6 6l2 2M16 16l2 2M6 18l2-2M16 8l2-2M9 9h6v6H9z',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  audit: 'M9 4h6l1 2h3v15H5V6h3zM9 11h6M9 15h6',
  plus: 'M12 5v14M5 12h14', x: 'M6 6l12 12M18 6L6 18', menu: 'M4 6h16M4 12h16M4 18h16',
  sun: 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4',
  moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z', out: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  upload: 'M12 16V4M7 9l5-5 5 5M4 20h16',
  shline: 'M5 19L19 5',
  sharrow: 'M5 19L19 5M10 5h9v9',
  shrect: 'M4 6h16v12H4z',
  shcircle: 'M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16',
  hand: 'M8 13V6a1.5 1.5 0 0 1 3 0v5M11 11V4.5a1.5 1.5 0 0 1 3 0V11M14 11V6a1.5 1.5 0 0 1 3 0v7a7 7 0 0 1-7 7c-2.5 0-4-1.2-5.3-3L3 13.6a1.5 1.5 0 0 1 2.4-1.8L8 15',
  textT: 'M5 6V4h14v2M12 4v16M9 20h6',
  zoomin: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14M20 20l-4-4M8 11h6M11 8v6',
  zoomout: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14M20 20l-4-4M8 11h6',
  share: 'M16 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6M8 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M16 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6M10.6 13.5l2.8 1.7M13.4 6.8l-2.8 1.7',
  pen: 'M4 20l4-1 11-11-3-3L5 16zM14 6l3 3',
  marker: 'M5 20h6M8 17l-2-2 8-8 4 4-8 8zM14 7l2-2 4 4-2 2',
  eraser: 'M8 20h12M4 15l9-9 6 6-7 7H8zM9 10l6 6',
  undo: 'M9 6L4 11l5 5M4 11h10a5 5 0 0 1 0 10h-4',
  redo: 'M15 6l5 5-5 5M20 11H10a5 5 0 0 0 0 10h4',
  camera: 'M4 8h3l2-3h6l2 3h3v11H4zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8',
  inbox: 'M4 13l2-8h12l2 8v6H4zM4 13h5l1 2h4l1-2h5',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  download: 'M12 4v12M7 11l5 5 5-5M4 20h16',
  scan: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M7 12h10',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.5 9.5h.01',
  star: 'M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  flag: 'M5 21V4M5 4h11l-2 4 2 4H5',
  play: 'M7 4l13 8-13 8z',
  speaker: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11',
  grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7',
  check: 'M4 12l5 5L20 6',
  target: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 12h.01',
  text: 'M4 7V5h16v2M9 19h6M12 5v14',
  select: 'M5 3l13 6.5-5.6 1.6L10 17z M13 13l5 5',
  mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3',
  note: 'M5 4h10l4 4v12H5zM15 4v4h4M8 12h8M8 16h5',
  repeat: 'M4 12a8 8 0 0 1 14-5l2 2M20 4v5h-5M20 12a8 8 0 0 1-14 5l-2-2M4 20v-5h5',
  bookmark: 'M6 4h12v17l-6-4-6 4z',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  fire: 'M12 21c4 0 7-3 7-7 0-5-5-6-4-11-4 2-6 5-6 8-1-1-2-2-2-4-2 2-2 4-2 7 0 4 3 7 7 7z',
}
export const Icon = ({ n, s = 18 }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={P[n]} /></svg>
)

// Text with maths between $ signs, as the AI paper reader writes it. $$...$$ is a block of its own, and a
// $$\begin{array}...\end{array}$$ table is drawn as a real table so long cells wrap (see mathParse.js).
// KaTeX is half the size of the rest of the app, so it loads only when some maths is on screen (v60). Until it has
// loaded, the formula shows as its plain source for a moment, then MathText draws it again.
let katex = null, katexP = null
const katexWait = new Set()
export const loadKatex = () => katexP || (katexP = import('katex').then(async m => {
  await import('katex/contrib/mhchem')                         // \ce{H2SO4} chemistry formulas
  katex = m.default; katexWait.forEach(f => f()); katexWait.clear(); return katex
}))
function useKatex(needed) {
  const [, redraw] = useState(0)
  useEffect(() => {
    if (!needed || katex) return
    const f = () => redraw(n => n + 1); katexWait.add(f); loadKatex()
    return () => katexWait.delete(f)
  }, [needed])
}
// For a screen that checks formulas itself (mathError): true once KaTeX is ready, and redraws the caller then.
export function useKatexReady() { useKatex(true); return !!katex }
const escapeHtml = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const tex = s => ({ __html: katex ? katex.renderToString(s, { throwOnError: false }) : escapeHtml(s) })
// Printed papers set fractions, limits, sums and integrals at full size even inside a sentence; KaTeX shrinks them
// unless asked, which made options such as 31/11x hard to read.
const BIG = /\\(?:d?frac|tfrac|lim|sum|int|prod|binom|sqrt\[)/
const inlineTex = s => tex(BIG.test(s) && !/\\displaystyle|\\textstyle/.test(s) ? '\\displaystyle ' + s : s)
// A long displayed formula can only wrap at top-level = + and the like. \left \right make one unbreakable group, so a
// long one (a set written over a whole line) drops them and keeps plain brackets.
const unpaired = s => s.length > 70 && !/\\begin\{/.test(s)
  ? s.replace(/\\(?:left|right)\s*\./g, '').replace(/\\(?:left|right)(?![a-z])\s*/g, '') : s
function Cell({ c, figure }) {
  const f = /\[\[fig:(\d+)\]\]/.exec(c)
  if (f && figure) { // a picture in a table cell, as printed
    const rest = c.replace(f[0], '').replace(/\\text\{\s*\}/g, '').trim()
    return <>{rest && <Cell c={rest} />}{figure(+f[1])}</>
  }
  const p = cellPlain(c); return p != null ? p : <span dangerouslySetInnerHTML={inlineTex(c)} />
}
function MathBlock({ value, figure }) {
  const t = parseArray(value)
  // A displayed formula is drawn at display size but in inline mode, so a long one can wrap after = or + instead of
  // running off the side; scrolling stays as the fallback for one that cannot.
  if (!t) return <div className="mt-display" dangerouslySetInnerHTML={tex('\\displaystyle ' + unpaired(value))} />
  return <div className="mt-table"><table><tbody>{t.rows.map((r, i) => <tr key={i}>{r.map((c, j) => t.header && i === 0
    ? <th key={j}><Cell c={c} figure={figure} /></th> : <td key={j}><Cell c={c} figure={figure} /></td>)}</tr>)}</tbody></table></div>
}
// figure(n) draws figure n where [[fig:n]] stands in the text. Without it, the marks are simply not shown.
export function MathText({ text, style, figure }) {
  const parts = useMemo(() => splitMath(text), [text])
  useKatex(parts.some(p => p.kind === 'inline' || p.kind === 'display'))
  const block = p => p?.kind === 'display' || p?.kind === 'figure'
  return <span className="mt" style={{ whiteSpace: 'pre-wrap', ...style }}>{parts.map((p, i) => p.kind === 'display' ? <MathBlock key={i} value={p.value} figure={figure} />
    : p.kind === 'figure' ? (figure ? <span key={i} className="mt-figure">{figure(p.value)}</span> : null)
    : p.kind === 'inline' ? <span key={i} dangerouslySetInnerHTML={inlineTex(p.value)} />
    // a block already breaks the line, so the line breaks around it in the text would show as blank lines
    : <span key={i}>{p.value.replace(block(parts[i - 1]) ? /^[ \t]*\n/ : /(?!)/, '').replace(block(parts[i + 1]) ? /\n[ \t]*$/ : /(?!)/, '')}</span>)}</span>
}

// The first piece of maths in the texts that cannot be drawn (it would show as red code), as {formula, reason}, so a
// reviewer sees exactly what to fix. null when everything draws.
export function mathError(...texts) {
  if (!katex) { loadKatex(); return null }                    // checked again once it has loaded and the page redraws
  for (const t of texts) for (const p of splitMath(t)) {
    if (p.kind !== 'inline' && p.kind !== 'display') continue
    const cells = p.kind === 'display' && parseArray(p.value)
    for (const s of cells ? cells.rows.flat().filter(c => cellPlain(c) == null && !/\[\[fig:\d+\]\]/.test(c)) : [p.value]) {
      try { katex.renderToString(s, { throwOnError: true }) } catch (e) {
        return { formula: s.length > 80 ? s.slice(0, 80) + '…' : s, reason: String(e.message || e).replace(/^KaTeX parse error:\s*/, '').slice(0, 120) }
      }
    }
  }
  return null
}

// A question's text with each figure where the paper prints it ([[fig:N]]), and any figure the text does not place
// shown after it, as before. Figure 1 is q.has_figure, figures 2, 3, ... are q.more_figures.
export function QuestionText({ q, stamp }) {
  const have = [...(q.has_figure ? [1] : []), ...(q.more_figures || [])]
  const placed = figureMarks(q.text)
  // Figures are shown at the size they are printed (they are cut at 200 dpi), never squeezed to a fixed height.
  const img = n => have.includes(n) ? <AuthImg stamp={stamp} printed src={n === 1 ? `/api/exams/questions/${q.id}/figure` : `/api/exams/questions/${q.id}/figures/${n}`}
    alt={`Figure ${n} for this question`} style={{ margin: '8px 0' }} /> : null
  return <>{q.text ? <MathText text={q.text} figure={img} /> : null}
    {have.filter(n => !placed.has(n)).map(n => <div key={n}>{img(n)}</div>)}</>
}

// A picture behind sign in. A plain img tag cannot send the sign in token.
// printed: a figure cut from a paper at 200 dpi is shown at its printed size, a quarter larger for the screen
// (200 dpi to 96 css px is 0.48; x1.25 = 0.6), and never wider than its column.
export function AuthImg({ src, alt = '', style, stamp, printed }) {
  const [url, setUrl] = useState(''); const [failed, setFailed] = useState(false); const [w, setW] = useState(0)
  useEffect(() => {
    let live = true, made = ''
    setUrl(''); setFailed(false)
    fetch(src, { cache: 'no-store', headers: { Authorization: 'Bearer ' + auth.token } }).then(r => { if (!r.ok) throw new Error(); return r.blob() })
      .then(b => { if (live) { made = URL.createObjectURL(b); setUrl(made) } }).catch(() => live && setFailed(true))
    return () => { live = false; if (made) URL.revokeObjectURL(made) }
  }, [src, stamp])
  if (failed) return <div className="muted" style={{ padding: 12 }}>Picture not available</div>
  return url ? <img src={url} alt={alt} onLoad={printed ? e => setW(Math.round(e.currentTarget.naturalWidth * 0.6)) : undefined}
    style={{ maxWidth: '100%', display: 'block', ...(printed && w ? { width: w, height: 'auto' } : {}), ...style }} /> : <div className="muted" style={{ padding: 12 }}>Loading picture</div>
}

export function Dropzone({ file, onFile, accept, label, hint, small }) {
  const input = useRef(); const [over, setOver] = useState(false)
  return <div className={'dropzone' + (small ? ' small' : '') + (over ? ' over' : '') + (file ? ' has' : '')} role="button" tabIndex={0}
    onClick={() => input.current.click()} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), input.current.click())}
    onDragOver={e => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
    onDrop={e => { e.preventDefault(); setOver(false); e.dataTransfer.files[0] && onFile(e.dataTransfer.files[0]) }}>
    <Icon n="upload" s={small ? 16 : 26} />
    <div><b>{file ? file.name : label}</b>{!small && <div className="muted">{file ? (file.size / 1048576).toFixed(1) + ' MB. Click to change.' : hint}</div>}</div>
    {file && <button type="button" className="btn ghost sm" style={{ marginLeft: 'auto' }} onClick={e => { e.stopPropagation(); input.current.value = ''; onFile(null) }}>Remove</button>}
    <input ref={input} type="file" accept={accept} hidden onChange={e => e.target.files[0] && onFile(e.target.files[0])} />
  </div>
}

/* One stack for every sheet, dialog and confirm, so whatever opens last is drawn on top of whatever opened it,
   however deep. Each takes a z-index two above the highest one already open, from LAYER_BASE. They are all
   portalled to <body>: a dialog left inside a sheet sat in the sheet's own stacking context, and inside its
   transform, so it could neither rise above it nor centre on the screen.
   Confirms start at CONFIRM_FLOOR, above the full-screen panels that are not on the stack (the book opening at 70,
   the tour at 70, the reading focus window at 61). Toasts (900) stay above every layer, so a result or an error is
   never hidden by the dialog that caused it; the launch veil, the intro and Eddie's flight stay above that.
   Escape closes only the top layer, so dismissing a confirm no longer also closes the sheet under it. */
const LAYER_BASE = 60, CONFIRM_FLOOR = 80
const layers = []
const topLayer = () => layers.reduce((a, l) => (!a || l.z >= a.z ? l : a), null)
// Captured on the window, so it runs before any other Escape handler and the layers under it never see the key.
if (typeof window !== 'undefined') addEventListener('keydown', e => { if (e.key === 'Escape') { const t = topLayer(); if (t) { e.stopPropagation(); t.close.current() } } }, true)
export function useLayer(onClose, floor = LAYER_BASE) {
  const [z] = useState(() => Math.max(floor, ...layers.map(l => l.z + 2)))
  // Read while rendering, before an autoFocus inside the layer takes the focus: this is what opened it.
  const [back] = useState(() => document.activeElement)
  const close = useRef(onClose); close.current = onClose
  useEffect(() => {
    const me = { z, close }; layers.push(me)
    return () => { layers.splice(layers.indexOf(me), 1); if (back?.isConnected && back.focus) back.focus() }
  }, [z])
  return z
}

// A panel that slides up from the bottom on phones and sits in the middle on larger screens. className sizes one
// sheet of its own; label names it for a screen reader when it has no title bar.
export function Sheet({ title, onClose, children, footer, className = '', label }) {
  const z = useLayer(onClose)
  useEffect(() => {
    const prev = document.body.style.overflow; document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [])
  return createPortal(<div className="sheet-wrap" style={{ zIndex: z }} onMouseDown={e => e.target === e.currentTarget && onClose()}>
    <div className={'sheet' + (className ? ' ' + className : '')} role="dialog" aria-modal="true" aria-label={label || title}><div className="grab" />
      {title && <div className="sheet-h"><h2>{title}</h2><button className="btn ghost" style={{ marginLeft: 'auto' }} onClick={onClose} aria-label="Close"><Icon n="x" /></button></div>}
      {children}{footer && <div className="sheet-f">{footer}</div>}</div></div>, document.body)
}

// ask('Delete this?') -> Promise<boolean>, shown as a proper dialog instead of the browser's own pop-up.
let askHandler = null
export const ask = (text, opts = {}) => askHandler ? askHandler(text, opts) : Promise.resolve(window.confirm(text))
export function ConfirmHost() {
  // A queue, not one slot: a second ask() while one is open used to replace it, and the first promise never settled.
  const [qs, setQs] = useState([])
  useEffect(() => { askHandler = (text, opts) => new Promise(res => setQs(x => [...x, { text, opts, res, id: Math.random() }])); return () => { askHandler = null } }, [])
  const q = qs[0]
  if (!q) return null
  const done = v => { q.res(v); setQs(x => x.slice(1)) }
  return <Modal key={q.id} floor={CONFIRM_FLOOR} title={q.opts.title || 'Please confirm'} onClose={() => done(false)} footer={<><button className="btn" autoFocus={!!q.opts.danger} onClick={() => done(false)}>{q.opts.no || 'Cancel'}</button>
    <button className={'btn ' + (q.opts.danger ? 'danger' : 'primary')} autoFocus={!q.opts.danger} onClick={() => done(true)}>{q.opts.yes || 'Confirm'}</button></>}><p style={{ margin: 0, lineHeight: 1.6 }}>{q.text}</p></Modal>
}

export function Ring({ value, max, size = 72, stroke = 7, children }) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r, f = Math.min(1, max ? value / max : 0)
  return <div className="ring" style={{ width: size, height: size }}><svg width={size} height={size} aria-hidden="true">
    <circle cx={size / 2} cy={size / 2} r={r} stroke="var(--line)" strokeWidth={stroke} fill="none" />
    <circle cx={size / 2} cy={size / 2} r={r} stroke={f >= 1 ? 'var(--ok)' : 'var(--red)'} strokeWidth={stroke} fill="none" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - f)} style={{ transition: 'stroke-dashoffset .6s' }} /></svg>
    <div className="ring-in">{children}</div></div>
}

export function useNarrow(px = 900) {
  const q = `(max-width:${px}px)`
  const [n, setN] = useState(() => matchMedia(q).matches)
  useEffect(() => { const m = matchMedia(q); const f = () => setN(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f) }, [q])
  return n
}

export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`

const ToastCtx = createContext(() => {})
export function ToastHost({ children }) {
  const [items, set] = useState([])
  const push = useCallback((msg, bad) => {
    const id = Math.random(); set(x => [...x, { id, msg, bad }])
    setTimeout(() => set(x => x.filter(t => t.id !== id)), 3800)
  }, [])
  return <ToastCtx.Provider value={push}>{children}<div className="toasts" role="status">{items.map(t => <div key={t.id} className={'toast' + (t.bad ? ' bad' : '')}>{t.msg}</div>)}</div></ToastCtx.Provider>
}
export const useToast = () => useContext(ToastCtx)

export function useLoad(path, deps = []) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const reload = useCallback(() => path ? api(path).then(setData).catch(e => setError(e.message)) : Promise.resolve(), [path])
  useEffect(() => { reload() }, [reload, ...deps])
  return { data, error, reload, setData }
}

export function Modal({ title, onClose, children, footer, floor }) {
  const z = useLayer(onClose, floor)
  return createPortal(
    <div className="overlay" style={{ zIndex: z }} onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-h"><h2>{title}</h2><button className="btn ghost" style={{ marginLeft: 'auto' }} onClick={onClose} aria-label="Close"><Icon n="x" /></button></div>
        <div className="modal-b">{children}</div>
        {footer && <div className="modal-f">{footer}</div>}
      </div>
    </div>, document.body
  )
}

export const Field = ({ label, hint, children }) => (
  <div className="field"><label>{label}</label>{children}{hint && <span className="hint">{hint}</span>}</div>
)

export const Switch = ({ checked, onChange, label }) => (
  <label className="switch" title={label}><input type="checkbox" checked={!!checked} onChange={e => onChange(e.target.checked)} aria-label={label} /><i /></label>
)

const TONES = { active: 'ok', live: 'ok', done: 'ok', approved: 'info', in_review: 'warn', running: 'info', processing: 'info',
  queued: '', upcoming: '', rejected: 'bad', pending: '', suspended: 'bad', failed: 'bad', retired: '', cancelled: '', inactive: '' }
const LABELS = { in_review: 'In review', rejected: 'Sent back', live: 'Published' }
// `s` is normally a status ("live", "failed") and the tone is looked up. A
// tone passed straight in ("bad") used to fall through to no colour at all,
// which quietly greyed out every flag count on the issues screen.
const TONE_NAMES = new Set(['ok', 'warn', 'bad', 'info'])
export const Tag = ({ s, children }) => <span className={'tag ' + (TONE_NAMES.has(s) ? s : TONES[s] ?? '')}>{children || LABELS[s] || (s ? s[0].toUpperCase() + s.slice(1) : '')}</span>

export function Page({ title, sub, actions, children }) {
  return <div className="page"><div className="page-head"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div><div className="actions">{actions}</div></div>{children}</div>
}

export function useForm(init) {
  const [v, setV] = useState(init)
  const bind = k => ({ value: v[k] ?? '', onChange: e => setV(x => ({ ...x, [k]: e.target.value })) })
  return [v, setV, bind]
}

export function LineChart({ data, keys, height = 220 }) {
  if (!data?.length) return <div className="empty">No activity yet</div>
  const W = 760, H = height, pl = 44, pr = 12, pt = 12, pb = 26
  const max = Math.max(1, ...data.flatMap(d => keys.map(k => d[k.key])))
  const nice = Math.pow(10, Math.floor(Math.log10(max))); const top = Math.ceil(max / nice) * nice
  const x = i => pl + (i * (W - pl - pr)) / Math.max(1, data.length - 1)
  const y = v => pt + (1 - v / top) * (H - pt - pb)
  const ticks = [0, .25, .5, .75, 1].map(f => f * top)
  return (
    <div className="chart"><svg viewBox={`0 0 ${W} ${H}`} role="img">
      {ticks.map(t => <g key={t}><line className="gridline" x1={pl} x2={W - pr} y1={y(t)} y2={y(t)} /><text className="axis" x={pl - 6} y={y(t) + 4} textAnchor="end">{t >= 1000 ? (t / 1000) + 'k' : t}</text></g>)}
      {data.map((d, i) => i % Math.ceil(data.length / 8) === 0 && <text key={i} className="axis" x={x(i)} y={H - 6} textAnchor="middle">{new Date(d.day).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</text>)}
      {keys.map(k => <polyline key={k.key} fill="none" stroke={k.color} strokeWidth="2.2" strokeLinejoin="round" points={data.map((d, i) => `${x(i)},${y(d[k.key])}`).join(' ')} />)}
    </svg></div>
  )
}

export function HBars({ rows, label, value, fmt = v => v }) {
  const max = Math.max(1, ...rows.map(r => r[value]))
  return <div>{rows.map((r, i) => <div className="hbar" key={i}><span>{r[label]}</span><div className="bar-track"><i style={{ width: (r[value] / max * 100) + '%' }} /></div><span className="num">{fmt(r[value])}</span></div>)}</div>
}

export function Confirm({ text, onYes, onClose, yes = 'Confirm', danger }) {
  return <Modal title="Please confirm" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className={'btn ' + (danger ? 'primary' : 'primary')} onClick={onYes}>{yes}</button></>}><p style={{ margin: 0 }}>{text}</p></Modal>
}

/* A picture from a converted book. If it cannot be loaded (file missing from storage, a format the browser
   cannot draw, no access) it shows a plain "Picture not available" box instead of the browser's broken-image icon. */
export function BookImg({ src, alt = '', className, style, ...rest }) {
  const [bad, setBad] = useState(false)
  useEffect(() => setBad(false), [src])
  if (bad || !src || /\/(undefined|null)$/.test(src)) {
    return <div className={'img-missing' + (className ? ' ' + className : '')} role="img" aria-label={alt || 'Picture not available'}
      style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 120, padding: 16, border: '1px dashed var(--line, #ccc)', borderRadius: 8, color: 'var(--ink-3, #616264)', fontSize: 13, textAlign: 'center', ...style }}>
      Picture not available</div>
  }
  return <img src={src} alt={alt} className={className} style={style} onError={() => setBad(true)} {...rest} />
}
