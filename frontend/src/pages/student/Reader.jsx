import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import katex from 'katex'
import 'katex/contrib/mhchem'
import 'katex/dist/katex.min.css'
import { api } from '../../api'
import ExplainPanel from '../../ExplainPanel'
import WordPop from './WordPop'
import Sketch from '../../Sketch'
import ReaderEddie from '../../ReaderEddie'
import { EddieBot } from '../../Eddie'
import { Sheet, Icon, useNarrow, useToast, MathText, BookImg } from '../../ui'
import { NoteCard, Composer } from '../../Study'
import { listShape } from '../../listlabels'
import PageView from './PageView'
import { KeyPoints, pointsMinutes, pointsText } from './Recap'
import { BoardEditor, boardFor } from './Whiteboard'
import '../../pageview.css'
import '../../readerpanel.css'

const SIZES = [['17px', 'Small'], ['19px', 'Medium'], ['21px', 'Large'], ['23.5px', 'Extra large']]
// The scale moved up one step. A size saved from the old scale keeps its place on the new one (Medium stays Medium).
const OLD_SIZES = ['15.5px', '17.5px', '19.5px', '22px']
const onScale = look => (OLD_SIZES.includes(look.size) ? { ...look, size: SIZES[OLD_SIZES.indexOf(look.size)][0] } : look)
const LEADS = [['1.6', 'Close'], ['1.8', 'Normal'], ['2.05', 'Loose']]
const THEMES = [['', 'Light'], ['warm', 'Warm paper'], ['night', 'Night']]
// `big` is "always open explanations in the large view" — it sits with the student's other
// reader settings because that is where text size and colour already live.
const loadLook = () => { try { return onScale({ size: '19px', lead: '1.8', theme: '', big: false, ...JSON.parse(localStorage.getItem('ev_reader') || '{}') }) } catch { return { size: '19px', lead: '1.8', theme: '', big: false } } }

// Desktop split between the book and the side panel (explain, notes, saved, mistakes): the share of their combined
// width the panel takes. It opens wider than the book, since the explanation is what a tap asked for, and the
// divider can move it. Remembered per device, next to the 'ev_reader' look settings.
// While the panel is open the topic list gives way to a narrow spine (SPINE_W), so the room it frees goes to the two.
const SPLIT_KEY = 'ev_reader_split', SPLIT_DEFAULT = .56, MIN_SIDE = 340, RAIL_W = 270, SPINE_W = 150
// The book's floor is a line length, not a width: 45 characters at the student's text size. Measured in the reader, the
// book's serif sets about 0.46em a character; 80px is the page's padding. Medium (19px) gives 473px.
const bookFloor = size => Math.round(45 * .46 * (parseFloat(size) || 19)) + 80
const loadSplit = () => { try { const v = parseFloat(localStorage.getItem(SPLIT_KEY)); return v > 0 && v < 1 ? v : SPLIT_DEFAULT } catch { return SPLIT_DEFAULT } }
const saveSplit = v => { try { localStorage.setItem(SPLIT_KEY, String(Math.round(v * 1000) / 1000)) } catch { /* private mode */ } }
// Panel width in px for a split, keeping both panes above their minimums (the panel wins on a small screen).
const sidePx = (split, room, minBook) => room > 0 ? Math.round(Math.min(Math.max(MIN_SIDE, room - minBook), Math.max(MIN_SIDE, split * room))) : 400

function LookSheet({ look, set, onClose }) {
  const row = (label, opts, k) => <div><div className="muted" style={{ fontSize: 13, marginBottom: 6 }}>{label}</div>
    <div className="seg">{opts.map(([v, l]) => <button key={v} type="button" className={look[k] === v ? 'on' : ''} onClick={() => set({ ...look, [k]: v })}>{l}</button>)}</div></div>
  return <Sheet title="Reading comfort" onClose={onClose}><div className="rset">{row('Text size', SIZES, 'size')}{row('Line spacing', LEADS, 'lead')}{row('Page colour', THEMES, 'theme')}
    {row('Explanations open', [[false, 'Beside the book'], [true, 'Large']], 'big')}
    <div className="muted" style={{ fontSize: 12.5, marginTop: -4 }}>Either way, press F to swap while you are reading, or drag the divider to resize.</div>
  </div></Sheet>
}

const tex = l => { try { return katex.renderToString(l, { displayMode: true, throwOnError: false }) } catch { return l } }
const scrollToSec = (page, id) => { const el = page?.querySelector(`[data-sec="${id}"]`); if (el) page.scrollTop += el.getBoundingClientRect().top - page.getBoundingClientRect().top - 12 }
const DEPTH = { exam: 'Exam', concept_clarity: 'Concept clarity', curiosity: 'Curiosity', research: 'Research' }

function Text({ text, marks, onWord }) {
  if (!marks?.length) return text
  const out = []; let at = 0
  marks.forEach(([s, e, id], i) => {
    out.push(text.slice(at, s))
    out.push(<span key={i} className="kw" role="button" tabIndex={0} data-k={id} onClick={ev => onWord(id, ev.currentTarget)} onKeyDown={ev => (ev.key === 'Enter' || ev.key === ' ') && (ev.preventDefault(), onWord(id, ev.currentTarget))}>{text.slice(s, e)}</span>)
    at = e
  })
  out.push(text.slice(at)); return out
}

function Blk({ b, bookId, onWord, onFig }) {
  const a = { 'data-sec': b.section, id: b.id }
  const [sk, setSk] = useState(0)        // a figure being sketched in front of the student (v65)
  switch (b.type) {
    case 'heading': return b.level === 3 ? <h3 className="sec" {...a}><span className="n">{b.number}</span>{b.text}</h3> : <h2 className="sec" {...a}>{b.number && <span className="n">{b.number}</span>}{b.text}</h2>
    case 'subheading': return <p {...a}><b>{b.text}</b></p>
    case 'paragraph': return <p {...a}><Text text={b.text} marks={b.marks} onWord={onWord} />{(b.math || []).map((m, i) => <span key={i} dangerouslySetInnerHTML={{ __html: tex(m) }} />)}</p>
    case 'list': { const L = b.ordered ? 'ol' : 'ul'; const sh = listShape(b.items); return <L {...a} className={sh.own ? 'own-labels' : undefined}>{b.items.map((it, i) => <li key={i} className={sh.sub[i] ? 'sub' : undefined}><Text text={it.text} marks={it.marks} onWord={onWord} /></li>)}</L> }
    case 'equation': return <div className="eq" {...a} dangerouslySetInnerHTML={{ __html: b.latex.map(tex).join('') }} />
    case 'figure': return <figure {...a}>{sk ? <Sketch key={sk} bookId={bookId} image={b.image} alt={b.desc?.summary || b.caption} />
      : <BookImg src={`/api/content/${bookId}/${b.image}`} alt={b.desc?.summary || b.caption} loading="lazy" onClick={e => e.currentTarget.classList.toggle('big')} />}
      <figcaption>{b.number && <b>Figure {b.number} </b>}{b.caption}
        <button type="button" className="fig-ask" onClick={() => setSk(n => n + 1)} title="Watch this picture being drawn, line by line"><Icon n="pen" s={15} />{sk ? 'Sketch again' : 'Sketch it'}</button>
        {onFig && <button type="button" className="fig-ask" onClick={() => onFig(b)} title="Ask Eddie about this figure"><EddieBot size={18} jet={false} />Ask Eddie</button>}</figcaption></figure>
    case 'table': return <div className="tbl" {...a}>{(b.caption || b.number) && <div className="tcap"><b>{b.label || 'Table'} {b.number}</b> {b.caption}</div>}<table><tbody>{b.rows.map((r, i) => <tr key={i}>{r.map((c, j) => i === 0 ? <th key={j}>{c}</th> : <td key={j}>{c}</td>)}</tr>)}</tbody></table></div>
    case 'marker': return null
    case 'box': return <div className={'box ' + b.kind} {...a}><div className="bt">{b.title}</div>{b.children.map(c => <Blk key={c.id} b={c} bookId={bookId} onWord={onWord} onFig={onFig} />)}</div>
    default: return null
  }
}

function figuresOf(ch) { const out = []; const w = bs => bs.forEach(b => { if (b.type === 'figure') out.push(b); if (b.type === 'box') w(b.children) }); w(ch.blocks); return out }
// The figures beside a tapped word, best first, two at most. A figure whose caption names the word is the strongest
// claim, then one whose description does; then a figure printed in the same section as the word, which a name match
// misses when the figure teaches the idea without naming it ("Motion along a straight path" for displacement). Scored,
// not filtered: a caption match in the word's own section beats one elsewhere. Each says why it was picked (why:
// 'names' | 'section'), so the panel can tell the two claims apart.
function figuresFor(ch, key, section) {
  const k = (key || '').toLowerCase()
  return figuresOf(ch).map((f, i) => {
    const cap = !!k && (f.caption || '').toLowerCase().includes(k), desc = !!k && (f.desc?.summary || '').toLowerCase().includes(k)
    // nearby only counts for a figure the converter could say something about: one with neither caption nor
    // description is a QR code, a rule or a logo, and teaches nothing. M1's "No description available: ..." is the
    // note it leaves when its model failed, not a description.
    const described = !!(f.desc?.summary || '').trim() && !/^no description available/i.test(f.desc.summary.trim())
    const same = !!section && f.section === section && (!!(f.caption || '').trim() || described)
    return { f, i, score: (cap ? 4 : 0) + (desc ? 2 : 0) + (same ? 1 : 0), why: cap || desc ? 'names' : 'section' }
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score || a.i - b.i).slice(0, 2).map(x => ({ ...x.f, why: x.why }))
}

// A block's words, a box's included: for the minutes left in a unit and for finding a word elsewhere in the book.
const textOf = b => b.type === 'list' ? b.items.map(i => i.text).join(' ') : b.type === 'box' ? b.children.map(textOf).join(' ') : (b.text || '')
const WPM = 130   // the pace Recap's key points are timed at
// Every other paragraph or list in the book that uses the word, in reading order, with the words around it.
function placesFor(chapters, key, skip) {
  const k = (key || '').trim(); if (k.length < 2) return []
  const re = new RegExp('(?<![A-Za-z])' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:s|es)?(?![A-Za-z])', 'i')
  const out = []
  for (const c of chapters) {
    const names = Object.fromEntries(c.sections.map(s => [s.id, s]))
    const walk = bs => bs.forEach(b => {
      if (b.type === 'box') return walk(b.children)
      if ((b.type !== 'paragraph' && b.type !== 'list') || b.id === skip) return
      const t = textOf(b), m = re.exec(t); if (!m) return
      const a = Math.max(0, t.lastIndexOf(' ', Math.max(0, m.index - 48)) + 1), z = t.indexOf(' ', Math.min(t.length, m.index + m[0].length + 56))
      out.push({ chapter: c.number, unit: c.number ? 'Unit ' + c.number : c.title, section: names[b.section], block: b.id,
        before: (a > 0 ? '…' : '') + t.slice(a, m.index), hit: m[0], after: t.slice(m.index + m[0].length, z < 0 ? t.length : z) + (z > 0 ? '…' : '') })
    })
    walk(c.blocks)
  }
  return out
}
// The unit's other highlighted words, nearest first by where the book first uses them: the two before this one and the
// two after. For words a student selected (no keyword), the highlighted words of the section they were in.
function nearWords(ch, kid, section) {
  const order = {}, secOf = {}; let i = 0
  const walk = bs => bs.forEach(b => { order[b.id] = i++; secOf[b.id] = b.section; if (b.type === 'box') walk(b.children) }); walk(ch.blocks)
  const ks = (ch.keywords || []).filter(k => k.first_block in order).sort((a, b) => order[a.first_block] - order[b.first_block])
  const at = ks.findIndex(k => String(k.id) === String(kid))
  if (at >= 0) return [...ks.slice(Math.max(0, at - 2), at), ...ks.slice(at + 1, at + 3)]
  return ks.filter(k => secOf[k.first_block] === section).slice(0, 4)
}

export default function Reader() {
  const { id } = useParams(); const [sp] = useSearchParams()
  const [bk, setBk] = useState(null); const [err, setErr] = useState('')
  const [chNo, setChNo] = useState(null); const [cur, setCur] = useState(null)
  const [figAsk, setFigAsk] = useState(null)
  const [sel, setSel] = useState(null); const [selBtn, setSelBtn] = useState(null)
  const [pop, setPop] = useState(null)   // the word pop-up on a wide screen (v62)
  // The side panel: Explain, Notes, Saved and Mistakes for this chapter. panel is null when it is closed.
  const [panel, setPanel] = useState(null); const [mine, setMine] = useState({ notes: [], saved: [], mistakes: [] }); const [draft, setDraft] = useState(null)
  const toast = useToast()
  const [look, setLookState] = useState(loadLook); const [lookOpen, setLookOpen] = useState(false); const [boardId, setBoardId] = useState(null)
  const setLook = l => { setLookState(l); localStorage.setItem('ev_reader', JSON.stringify(l)) }
  const narrow = useNarrow(1000)
  // The large view. The panel never moves in the tree — see focus.css — so ExplainPanel
  // keeps its trail, its chat and its votes when the student grows or shrinks it. The
  // divider's split is untouched by it and is still there on the way back.
  const [focus, setFocus] = useState(false)
  const sideRef = useRef(null), cameFrom = useRef(null)
  // Page view (the printed page) on a wide screen when this book has it; Reading view on a phone. The choice is remembered.
  const [viewPick, setViewPick] = useState(() => { try { return localStorage.getItem('ev_view') || '' } catch { return '' } })
  const pickView = v => { setViewPick(v); try { localStorage.setItem('ev_view', v) } catch { /* private mode */ } }
  const [split, setSplit] = useState(loadSplit); const [dragging, setDragging] = useState(false)
  const readerRef = useRef(); const [readerW, setReaderW] = useState(0)
  useEffect(() => {
    const el = readerRef.current; if (!el || narrow) return
    const ro = new ResizeObserver(([e]) => setReaderW(e.contentRect.width)); ro.observe(el); return () => ro.disconnect()
  }, [narrow, !!bk, chNo])   // the reader element exists once the book and its chapter are in
  const pageRef = useRef(); const lastPing = useRef(Date.now()); const curRef = useRef(null)
  // The spine's "You, here": minutes read today (the reader's pings are the only thing that adds to them), fetched when
  // the panel opens, plus what this page has sent since. barRef is the 2px bar under the top bar: how far down the unit.
  const [today, setToday] = useState(null); const [sent, setSent] = useState(0); const barRef = useRef(null), jumpRef = useRef(null)
  const [allPlaces, setAllPlaces] = useState(false)
  useEffect(() => { api('/api/student/books/' + id).then(b => { setBk(b); const qc = sp.get('ch'); setChNo(qc != null && b.chapters.some(c => String(c.number) === qc) ? +qc : (b.progress.position?.chapter ?? (b.chapters.find(c => c.number > 0) || b.chapters[0])?.number)) }).catch(e => setErr(e.message)) }, [id])
  const ch = useMemo(() => bk?.chapters.find(c => c.number === chNo), [bk, chNo])
  const loadMine = () => ch && api(`/api/student/study/chapter?book_id=${id}&chapter=${ch.number}`).then(setMine).catch(() => {})
  useEffect(() => { loadMine() }, [ch?.number])
  // Past paper questions matched to each subtopic, precomputed on the server (past_topics.py). Only asked for when
  // the setting is on, and only for packs this student owns, so every number shown can be opened and checked.
  const [past, setPast] = useState({})
  useEffect(() => { setPast({}); if (bk?.past_topics && ch) api(`/api/student/books/${id}/past-topics?chapter=${ch.number}`).then(setPast).catch(() => {}) }, [bk?.past_topics, ch?.number])
  // The key points of each section (recaps.py), when students may see them: one request for the whole book, with the
  // sections each printed page holds. They open from a button beside the words, as a word opens its explanation: the
  // page in view (Page view) or the topic being read (Reading view). points is what the panel shows, fixed when opened.
  const [recaps, setRecaps] = useState({ sections: {}, pages: {} })
  useEffect(() => { if (bk?.recaps) api(`/api/student/books/${id}/recaps`).then(setRecaps).catch(() => {}) }, [bk?.recaps, id])
  const [curPage, setCurPage] = useState(null); const [points, setPoints] = useState(null); const [savingPoints, setSavingPoints] = useState(false)
  const pastHref = sid => `/student/exam/${past[sid].pack}?tab=matched&book=${id}&chapter=${ch.number}&section=${encodeURIComponent(sid)}`
  const pastWords = p => `${p.n} related question${p.n === 1 ? '' : 's'} in past ${p.exam} papers`
  // Highlights and note markers painted onto the page after it renders.
  useEffect(() => {
    const page = pageRef.current; if (!page || !ch) return
    if (page.querySelector('.pv-wrap')) return   // Page view paints its own highlights; editing its text here would break it
    // Rejoin only the text a mark split. normalize() on the whole page also merged text nodes React owns side by side
    // ("My notes" and " (6)"), and the next change of unit threw removeChild and blanked the reader.
    const split = new Set(); page.querySelectorAll('mark.uhl').forEach(m => { split.add(m.parentNode); m.replaceWith(...m.childNodes) }); page.querySelectorAll('.note-mk').forEach(m => m.remove())
    split.forEach(n => n.normalize())
    const inner = page.querySelector('.inner'); const seen = {}
    for (const n of mine.notes) {
      const el = n.block_id && page.querySelector(`[id="${CSS.escape(n.block_id)}"]`); if (!el) continue
      if (n.quote) {
        const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let t
        while ((t = w.nextNode())) { const k = t.data.indexOf(n.quote); if (k >= 0) { const r = document.createRange(); r.setStart(t, k); r.setEnd(t, k + n.quote.length)
          const m = document.createElement('mark'); m.className = 'uhl hl-' + n.color; m.dataset.note = n.id; try { r.surroundContents(m) } catch { /* crosses an element */ } break } }
      }
      if (n.kind !== 'highlight' && inner && !seen[n.block_id]) {
        seen[n.block_id] = 1; const mk = document.createElement('button'); mk.type = 'button'; mk.className = 'note-mk' + (n.kind === 'voice' ? ' voice' : '')
        mk.textContent = n.kind === 'voice' ? '\u25B6' : '\u270E'; mk.title = 'Your note'; mk.style.top = (el.offsetTop + 4) + 'px'; mk.onclick = () => setPanel('notes'); inner.appendChild(mk)
      }
    }
  }, [mine.notes, ch, look.size, look.lead, viewPick])
  const kws = useMemo(() => Object.fromEntries((ch?.keywords || []).map(k => [k.id, k])), [ch])
  // progress: on topic change and every 30 seconds while reading
  const ping = (section) => {
    if (!ch) return
    const secs = Math.round((Date.now() - lastPing.current) / 1000); lastPing.current = Date.now()
    const n = document.hidden ? 0 : Math.min(secs, 300)
    api(`/api/student/books/${id}/progress`, { method: 'POST', body: { chapter: ch.number, section: section || curRef.current || '', seconds: n } })
      .then(p => { setSent(x => x + n); return p })
      .then(p => setBk(b => b && { ...b, progress: { ...b.progress, percent: p.percent, sections: p.sections } })).catch(() => {})
  }
  useEffect(() => { const t = setInterval(() => ping(), 30000); return () => clearInterval(t) }, [ch])
  useEffect(() => {
    if (!ch || !pageRef.current) return
    const pos = bk.progress.position
    const qs = sp.get('sec')
    if (jumpRef.current) { const j = jumpRef.current; jumpRef.current = null; setTimeout(() => flashTo(j.block, j.sec), 60) }
    else if (qs && String(ch.number) === sp.get('ch')) { setTimeout(() => { scrollToSec(pageRef.current, qs); pageRef.current?.querySelectorAll(`[data-sec="${qs}"]`).forEach(e => { e.classList.add('flash'); setTimeout(() => e.classList.remove('flash'), 2400) }) }, 60) }
    else if (pos?.chapter === ch.number && pos.section) scrollToSec(pageRef.current, pos.section); else pageRef.current.scrollTop = 0
    onScroll()
    // First time in the reader: the first highlighted word gently pulses until one is tapped.
    let first = null
    try { if (localStorage.getItem('ev_hint_kw') !== '1') { first = pageRef.current.querySelector('.kw'); first?.classList.add('kw-pulse') } } catch { /* private mode */ }
    return () => first?.classList.remove('kw-pulse')
  }, [ch])
  function onScroll() {
    const page = pageRef.current; if (!page) return
    const top = page.getBoundingClientRect().top + 90; let s = null
    for (const el of page.querySelectorAll('[data-sec]')) { if (el.getBoundingClientRect().top < top) s = el.dataset.sec; else break }
    s = s || ch?.sections[0]?.id
    if (s !== curRef.current) { curRef.current = s; setCur(s); ping(s) }
    if (barRef.current) { const room = page.scrollHeight - page.clientHeight; barRef.current.style.transform = `scaleX(${room > 0 ? Math.min(1, page.scrollTop / room) : 1})` }
    if (bk?.recaps) {     // the printed page in view: the one that reaches the upper third of the reader
      let n = null
      for (const el of page.querySelectorAll('[data-pv-page]')) { if (el.getBoundingClientRect().top < top + page.clientHeight / 3) n = +el.dataset.pvPage; else break }
      if (n !== null) setCurPage(n)
    }
    setSelBtn(null)
  }
  // chapter: the unit the word is in, which is not the open one after "Where this comes up" has moved to another unit
  // The reading screen: right of the book's section list, to the window's right edge, from the reader's top down.
  const readingArea = useCallback(() => {
    const r = readerRef.current?.getBoundingClientRect(); if (!r) return null
    const rail = readerRef.current.querySelector('.srail')?.getBoundingClientRect()
    const left = rail && rail.width ? rail.right : r.left, top = Math.max(0, r.top)
    return { left, top, width: innerWidth - left, height: innerHeight - top }
  }, [])
  function explain(term, paragraph, definition, figs, keyword_id, block_id, chapter = ch.number, anchor = null) {
    // A highlighted word on a wide screen opens next to the word, unless the side panel is already showing an
    // explanation: then the panel just moves on to the new word.
    if (anchor && !narrow && !(panel === 'explain' && sel)) {
      setPop({ term, paragraph, definition, figs, keyword_id, block_id, chapter, anchor, key: [chapter, keyword_id, block_id, term].join('|') }); return
    }
    setPop(null)
    setPanel('explain'); setAllPlaces(false)
    setSel({ term, paragraph, definition, figs, keyword_id, block_id, chapter, key: [chapter, keyword_id, block_id, term].join('|') })
  }
  // A block in the open unit, scrolled to the top and flashed; in Page view, where the words are the printed page, its section.
  function flashTo(block, sec) {
    const page = pageRef.current, el = block && page?.querySelector(`[id="${CSS.escape(block)}"]`)
    if (!el) return sec && scrollToSec(page, sec)
    page.scrollTop += el.getBoundingClientRect().top - page.getBoundingClientRect().top - 72
    el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 2400)
  }
  function jump(p) {
    if (p.chapter === ch.number) return flashTo(p.block, p.section?.id)
    jumpRef.current = { block: p.block, sec: p.section?.id }; setChNo(p.chapter)
  }
  // A word from "Words near this one": opened as if tapped where the book first uses it.
  function openNear(c, k) {
    let b = null; const w = bs => bs.forEach(x => { if (x.id === k.first_block) b = x; if (x.type === 'box') w(x.children) }); w(c.blocks)
    document.querySelectorAll('.kw.sel').forEach(x => x.classList.remove('sel'))
    if (c.number === ch.number) pageRef.current?.querySelector(`[id="${CSS.escape(k.first_block)}"] .kw[data-k="${k.id}"]`)?.classList.add('sel')
    explain(k.term, b ? textOf(b) : '', k.definition || '', figuresFor(c, k.key, b?.section), String(k.id), k.first_block, c.number)
  }
  function onWord(kid, el) {
    const k = kws[kid]; if (!k) return
    try { localStorage.setItem('ev_hint_kw', '1') } catch { /* private mode */ }
    document.querySelectorAll('.kw-pulse').forEach(x => x.classList.remove('kw-pulse'))
    document.querySelectorAll('.kw.sel').forEach(x => x.classList.remove('sel')); el.classList.add('sel')
    const figs = figuresFor(ch, k.key, el.closest('[data-sec]')?.dataset.sec || cur)
    explain(k.term, el.closest('p,li')?.textContent || '', k.definition || '', figs, String(kid), el.closest('[id]')?.id || '', ch.number, el)
  }
  // The digital block on printed page n that holds this text: gives Page view the same context the Reading view has.
  function blockFor(n, text) {
    const want = (text || '').toLowerCase(); let first = null, hit = null
    const walk = bs => bs.forEach(b => {
      if (hit) return
      if (b.type === 'box') return walk(b.children)
      const on = b.page === n || b.page_end === n
      if (!on) return
      const tx = b.type === 'list' ? b.items.map(i => i.text).join(' ') : (b.text || b.caption || '')
      if (!first && tx) first = { ...b, tx }
      if (want && tx.toLowerCase().includes(want.slice(0, 60))) hit = { ...b, tx }
    })
    walk(ch.blocks)
    return hit || first
  }
  function onPageWord(kid, el, n) {
    const k = kws[kid]; if (!k) return
    try { localStorage.setItem('ev_hint_kw', '1') } catch { /* private mode */ }
    document.querySelectorAll('.kw.sel').forEach(x => x.classList.remove('sel')); el.classList.add('sel')
    const b = blockFor(n, k.key)
    const figs = figuresFor(ch, k.key, b?.section || cur)
    explain(k.term, b?.tx || '', k.definition || '', figs, String(kid), b?.id || '', ch.number, el)
  }
  function onMouseUp() {
    setTimeout(() => {
      const s = getSelection(); const t = s.toString().trim()
      if (!t || t.length < 2 || t.length > 400) return setSelBtn(null)
      const r = s.getRangeAt(0).getBoundingClientRect()
      const host = s.anchorNode?.parentElement
      const pv = host?.closest('[data-pv-page]')
      if (pv) {   // Page view: the text is laid over the printed page, so find the block it came from
        const b = blockFor(+pv.dataset.pvPage, t)
        return setSelBtn({ t, x: r.left, y: r.bottom + 6, para: b?.tx || '', block: b?.id || '', section: b?.section || cur || '' })
      }
      setSelBtn({ t, x: r.left, y: r.bottom + 6, para: host?.closest('p,li')?.textContent || '', block: host?.closest('[id]')?.id || '', section: host?.closest('[data-sec]')?.dataset.sec || cur || '' })
    }, 0)
  }
  useEffect(() => { if (bk?.recaps) onScroll() }, [viewPick])      // a different view has different pages
  function close() { setPanel(null); setSel(null); setDraft(null); setFocus(false); document.querySelectorAll('.kw.sel').forEach(x => x.classList.remove('sel')) }

  /* ---- the large view ---- */
  const grow = on => {
    if (narrow) return                       // the phone already has the full-screen sheet
    if (on && !focus) cameFrom.current = document.activeElement
    setFocus(on)
  }
  // Open large straight away when the student has asked for that.
  useEffect(() => { if (panel === 'explain' && sel && look.big && !narrow) grow(true) }, [sel?.key, panel])
  useEffect(() => { if (narrow && focus) setFocus(false) }, [narrow, focus])

  // F grows and shrinks it, Esc shrinks it. Never while the student is typing to Eddie.
  useEffect(() => {
    if (!panel || narrow) return
    const k = e => {
      const t = e.target, typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)
      if (e.key === 'Escape' && focus) { e.preventDefault(); grow(false) }
      else if ((e.key === 'f' || e.key === 'F') && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); grow(!focus) }
    }
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [panel, focus, narrow])

  // While it is a window it behaves like one: the page behind does not scroll, Tab stays
  // inside it, and focus goes back to the word that opened it.
  useEffect(() => {
    if (!focus) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    // .route-fx keeps an identity transform forever (mv-rise with fill-mode both ends at
    // transform:none, which computes to matrix(1,0,0,1,0,0) rather than none). A transform
    // makes an element the containing block for position:fixed, so without this the window
    // centres on the content area and sits ~68px right of where it should. focus.css clears
    // it while the window is open; the entrance animation is long finished by then.
    document.body.classList.add('ev-focus')
    const el = sideRef.current
    const sel1 = 'a[href],button:not([disabled]),input,textarea,select,[tabindex]:not([tabindex="-1"])'
    const trap = e => {
      if (e.key !== 'Tab' || !el) return
      const f = [...el.querySelectorAll(sel1)].filter(x => x.offsetParent !== null)
      if (!f.length) return
      const first = f[0], last = f[f.length - 1]
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
      else if (!el.contains(document.activeElement)) { e.preventDefault(); first.focus() }
    }
    addEventListener('keydown', trap)
    return () => {
      removeEventListener('keydown', trap)
      document.body.style.overflow = prev
      document.body.classList.remove('ev-focus')
      const back = cameFrom.current || document.querySelector('.kw.sel')
      if (back && document.contains(back)) try { back.focus() } catch { /* gone from the page */ }
    }
  }, [focus])

  // On a phone the explanation is a sheet, so the back button should close it rather than
  // leave the book.
  useEffect(() => {
    if (!narrow || !panel) return
    history.pushState({ evPanel: 1 }, '')
    const pop = () => close()
    addEventListener('popstate', pop)
    return () => {
      removeEventListener('popstate', pop)
      if (history.state?.evPanel) history.back()
    }
  }, [narrow, !!panel])   // open or closed, not which tab: a tab change used to run the cleanup, go back, and close the sheet
  function noteAt(b) { setDraft({ book_id: +id, chapter: ch.number, section: b.section || cur || '', block_id: b.block || '', quote: b.t.slice(0, 1200) }); setPanel('notes') }
  async function highlight(b) {
    try { await api('/api/student/study/notes', { method: 'POST', body: { kind: 'highlight', book_id: +id, chapter: ch.number, section: b.section || '', block_id: b.block || '', quote: b.t.slice(0, 1200), color: 'yellow' } }); loadMine() }
    catch (e) { toast(e.message, true) }
  }
  async function delNote(n) { try { await api('/api/student/study/notes/' + n.id, { method: 'DELETE' }); loadMine() } catch (e) { toast(e.message, true) } }
  const spineOn = !!panel && !narrow
  useEffect(() => { if (spineOn) api('/api/student/home').then(d => { setSent(0); setToday(d.today_minutes) }).catch(() => setToday(null)) }, [spineOn])
  const selCh = (sel && bk?.chapters.find(c => c.number === sel.chapter)) || ch
  const selKey = sel && ((selCh?.keywords || []).find(k => String(k.id) === String(sel.keyword_id))?.key || sel.term)
  const places = useMemo(() => sel && bk ? placesFor(bk.chapters, selKey, sel.block_id) : [], [sel?.key, bk?.chapters])
  const near = useMemo(() => sel && selCh ? nearWords(selCh, sel.keyword_id, (selCh.blocks.find(b => b.id === sel.block_id) || {}).section) : [], [sel?.key, selCh])
  // Words per section of the open unit, for the minutes left.
  const words = useMemo(() => { const out = {}; const w = bs => bs.forEach(b => { if (b.type === 'box') return w(b.children); out[b.section] = (out[b.section] || 0) + textOf(b).split(/\s+/).filter(Boolean).length }); if (ch) w(ch.blocks); return out }, [ch])
  if (err) return <div className="page"><div className="card empty">{err} <Link to="/student">Back to home</Link></div></div>
  if (!bk || !ch) return <div className="page"><div className="empty">Opening your book</div></div>
  const tail = s => !s.number && !s.id.endsWith('-intro')
  const secs = ch.sections.filter(s => !s.id.endsWith('-intro') || ch.blocks.some(b => b.section === s.id))
  let sepShown = false
  const counts = { notes: mine.notes.length, saved: mine.saved.length, mistakes: mine.mistakes.length }
  const secTitle = ch.sections.find(x => x.id === cur)?.title || ch.title
  // The spine: the unit's teaching sections (not Points to remember, the glossary and the rest at the end), each under
  // the top-level section it belongs to. "Section N of M" counts the numbered top-level ones.
  const spineSecs = secs.filter(s => s.kind === 'section' && !tail(s))
  const groupOf = {}; let g = null
  for (const s of ch.sections) { if (s.level <= 2) g = s.id; groupOf[s.id] = g }
  const curSec = ch.sections.find(x => x.id === cur) || ch.sections[0], group = groupOf[curSec?.id]
  const tops = spineSecs.filter(s => s.level <= 2 && s.number), topAt = tops.findIndex(s => s.id === group)
  const fromHere = ch.sections.slice(Math.max(0, ch.sections.findIndex(s => s.id === group)))
  const minsLeft = Math.max(1, Math.round(fromHere.filter(s => s.kind === 'section').reduce((a, s) => a + (words[s.id] || 0), 0) / WPM))
  const where = curSec?.kind !== 'section' ? curSec?.title : topAt >= 0 ? `Section ${topAt + 1} of ${tops.length}` : tops.length ? `Before section ${tops[0].number}` : ''
  const inGroup = n => groupOf[n.section] === group
  const notesHere = mine.notes.filter(n => n.kind !== 'highlight' && inGroup(n)).length, hlHere = mine.notes.filter(n => n.kind === 'highlight' && inGroup(n)).length
  const readSet = new Set(bk.progress.sections)
  const hasPages = !!bk.layout?.available
  const pageMode = hasPages && (viewPick ? viewPick === 'page' : !narrow)
  // Key points for where the student is now, or null: then there is no button and no tab, never one that leads nowhere.
  const herePage = pageMode && (curPage ?? Math.min(...ch.blocks.map(b => b.page).filter(Number.isFinite)))
  const hereItems = !bk.recaps ? [] : pageMode ? (recaps.pages[herePage] || []).filter(sid => recaps.sections[sid]).map(sid => ({ id: sid, ...recaps.sections[sid] }))
    : recaps.sections[cur] ? [{ id: cur, ...recaps.sections[cur] }] : []
  const here = hereItems.length ? { mode: pageMode ? 'page' : 'topic', page: herePage, items: hereItems } : null
  const pointsTab = bk.recaps && (here || points) ? ((here || points).mode === 'page' ? 'This page' : 'This topic') : null
  const scribble = () => boardFor(+id, ch.number).then(setBoardId).catch(e => toast(e.message, true))
  const openPoints = () => { if (here) setPoints(here); setPanel('points') }
  const pointsSaved = !!points && mine.notes.some(n => n.body === pointsText(points))
  async function savePoints() {
    setSavingPoints(true)
    try { await api('/api/student/study/notes', { method: 'POST', body: { kind: 'note', book_id: +id, chapter: ch.number, section: points.items[0].id, body: pointsText(points), tags: ['key-points'] } }); loadMine(); toast('Saved to your Notebook') }
    catch (e) { toast(e.message, true) } finally { setSavingPoints(false) }
  }
  // Once a word is open, Explain stays mounted behind every other tab (hidden, not unmounted), so its trail, Eddie chat and
  // votes are there on the way back. The wrapper below keeps the word's key for the same reason.
  const xpHide = panel !== 'explain'
  // While the panel is open the topic list is the narrow spine (readerpanel.css), in either view; the rest is the two's.
  const room = Math.max(0, readerW - (panel ? SPINE_W : RAIL_W))
  const minBook = bookFloor(look.size), sideW = sidePx(split, room, minBook)
  const bookPct = room ? Math.round(100 * (room - sideW) / room) : 50
  const setSide = px => { const s = room ? sidePx(px / room, room, minBook) / room : split; setSplit(s); return s }
  function dragStart(e) {
    if (e.button !== 0 || !room) return
    e.preventDefault()
    const el = e.currentTarget, right = readerRef.current.getBoundingClientRect().right
    el.setPointerCapture(e.pointerId); setDragging(true)
    let last = split
    const move = ev => { last = setSide(right - ev.clientX) }
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); setDragging(false); saveSplit(last) }
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up)
  }
  function dragKey(e) {
    const step = e.shiftKey ? 80 : 24
    const px = { ArrowLeft: sideW + step, ArrowRight: sideW - step, Home: room, End: 0 }[e.key]
    if (px === undefined) return
    e.preventDefault(); saveSplit(setSide(px))
  }
  const side = <>
    <div className="sside-h">{panel === 'points' && points ? <div><div className="k">Key points</div><h2>{points.mode === 'page' ? 'This page' : 'This topic'}</h2>
      <div className="pp-meta">{[points.mode === 'page' ? 'Page ' + points.page : [points.items[0].number, points.items[0].title].filter(Boolean).join(' '),
        points.mode === 'page' && (points.items.length === 1 ? '1 topic' : points.items.length + ' topics'), `about ${pointsMinutes(points)} min`].filter(Boolean).join(' · ')}</div></div>
      : <div><div className="k">{panel === 'explain' && sel ? 'Explained for you' : 'Unit ' + ch.number}</div><h2>{panel === 'explain' && sel ? sel.term : secTitle}</h2></div>}
      {!narrow && <button type="button" className="btn ghost sm xp-grow" onClick={() => grow(!focus)}
        aria-label={focus ? 'Back to the side panel' : 'Open large'} title={focus ? 'Back to side (Esc)' : 'Open large (F)'}>
        <Icon n="scan" s={17} /></button>}
      {!narrow && <button className="btn ghost sm" aria-label="Close" onClick={close}><Icon n="x" s={18} /></button>}</div>
    <div className="rd-tabs" role="tablist">{[['explain', 'Explain'], ['notes', 'Notes'], ['saved', 'Saved'], ['mistakes', 'Mistakes'], ...(pointsTab ? [['points', pointsTab]] : [])].map(([k, l]) =>
      <button key={k} role="tab" aria-selected={panel === k} className={panel === k ? 'on' : ''} onClick={() => k === 'points' ? openPoints() : setPanel(k)}>{l}{counts[k] ? <em>{counts[k]}</em> : null}</button>)}</div>
    {(panel === 'explain' || sel) && (!sel ? <div className="empty" style={{ marginTop: 30 }}><b>Tap a highlighted word</b><br />or select any words and choose Explain.</div> : <>
      {bk.rules.exam_mode && <div className="note" hidden={xpHide} style={{ marginBottom: 10 }}>{bk.rules.exam_mode}: exam answers only</div>}
      <div className="scard" hidden={xpHide}><div className="h">What your book says</div>{sel.definition || 'Your book uses this word without defining it here.'}</div>
      <div className="scard ai" hidden={xpHide}><div className="h">Explanation</div>
        <ExplainPanel key={sel.key} layout={focus ? 'wide' : 'side'} styles={bk.rules.allowed_depths} onSaved={loadMine} drawings={!!bk.drawings} request={{ scope: 'book', book_id: +id, chapter: sel.chapter ?? ch.number, keyword_id: sel.keyword_id || null, block_id: sel.block_id || null,
          term: sel.term, paragraph: sel.paragraph, definition: sel.definition, figures: sel.figs.filter(f => f.why !== 'section').map(f => [f.number && 'Figure ' + f.number, f.caption, f.desc?.summary].filter(Boolean).join(': ')) }} /></div>
      {sel.figs.map(f => <div className="scard" key={f.id} hidden={xpHide}><div className="h">{f.number ? 'Figure ' + f.number : 'Figure'}
        <span className="fig-why">{f.why === 'section' ? 'printed in this section' : 'about ' + sel.term}</span></div><Sketch bookId={id} image={f.image} alt={f.caption || ''} /><div className="muted" style={{ fontSize: 13 }}>{f.caption}</div></div>)}
      {places.length > 0 && <div className="scard rp-where" hidden={xpHide}><div className="h">Where this comes up<span className="fig-why">{places.length === 1 ? '1 other place' : places.length + ' other places'} in this book</span></div>
        <ul>{(allPlaces ? places : places.slice(0, 5)).map(p => <li key={p.block}><button type="button" onClick={() => jump(p)}>
          <span className="rp-at">{[p.chapter !== ch.number && p.unit, p.section && p.section.kind === 'section' && !p.section.id.endsWith('-intro') ? [p.section.number, p.section.title].filter(Boolean).join(' ') : p.section?.title].filter(Boolean).join(' · ')}</span>
          <span className="rp-q">{p.before}<b>{p.hit}</b>{p.after}</span></button></li>)}</ul>
        {places.length > 5 && <button type="button" className="btn ghost sm" onClick={() => setAllPlaces(!allPlaces)}>{allPlaces ? 'Show fewer' : `Show all ${places.length}`}</button>}</div>}
      {near.length > 0 && <div className="scard rp-near" hidden={xpHide}><div className="h">Words near this one<span className="fig-why">{sel.keyword_id && near.length && (selCh.keywords || []).some(k => String(k.id) === String(sel.keyword_id)) ? 'highlighted just before and after it' : 'highlighted in this section'}</span></div>
        <div className="rp-chips">{near.map(k => <button key={k.id} type="button" className="rp-chip" onClick={() => openNear(selCh, k)}>{k.term}</button>)}</div></div>}</>)}
    {panel === 'notes' && <div className="rd-list">
      {draft ? <Composer key={draft.quote} at={draft} onCancel={() => setDraft(null)} onSaved={() => { setDraft(null); loadMine(); toast('Saved to your Notebook') }} />
        : <button className="btn rd-new" onClick={() => setDraft({ book_id: +id, chapter: ch.number, section: cur || '', block_id: '', quote: '' })}><Icon n="note" s={15} />New note on this unit</button>}
      {mine.notes.map(n => <NoteCard key={n.id} n={n} compact onDelete={delNote} onOpen={x => { const el = x.block_id && pageRef.current?.querySelector(`[id="${CSS.escape(x.block_id)}"]`); if (el) { pageRef.current.scrollTop += el.getBoundingClientRect().top - pageRef.current.getBoundingClientRect().top - 40; el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 2400) } }} />)}
      {!mine.notes.length && !draft && <div className="muted rd-empty">Select words in the book and choose Note, Highlight or Voice.</div>}</div>}
    {panel === 'saved' && <div className="rd-list">{mine.saved.map(x => <div key={x.id} className="sv-card compact"><div className="sv-where"><b className="k-saved">Saved</b><span>{x.path.join(' › ')}</span></div>
      <div className="sv-body"><b>{x.term}</b> <MathText text={x.text.length > 300 ? x.text.slice(0, 300) + '...' : x.text} /></div></div>)}
      {!mine.saved.length && <div className="muted rd-empty">Tap the star on an explanation to keep it here and in your Notebook.</div>}</div>}
    {panel === 'mistakes' && <div className="rd-list">{mine.mistakes.map(m => <div key={m.id} className="sv-card compact"><div className="sv-where"><b className="k-mistake">{m.origin || 'Test'}</b><span>{m.topic}</span></div>
      <div className="sv-body"><MathText text={m.text} /></div>
      <div className="mk-ans"><div className={m.wrong_count ? 'bad' : 'good'}><small>You</small><MathText text={m.my_answer || 'Blank'} /></div><div className="good"><small>Right</small><MathText text={m.right} /></div></div></div>)}
      {!mine.mistakes.length && <div className="muted rd-empty">No open mistakes from this unit's tests.</div>}
      {mine.mistakes.length > 0 && <Link className="btn sm" to="/student/revise?tab=mistakes">Open the Mistake book</Link>}</div>}
    {panel === 'points' && points && <KeyPoints p={points} saved={pointsSaved} busy={savingPoints} onSave={savePoints} />}
  </>
  return (
    <div ref={readerRef} className={'sreader' + (panel && !narrow ? ' has-side sp-on' : '') + (pageMode ? ' pv-on' : '') + (dragging ? ' dragging' : '')} style={narrow ? undefined : { '--sw': sideW + 'px' }}>
      <nav className="srail" aria-label={spineOn ? 'Sections of this unit' : undefined}>
        {spineOn ? <div className="rspine">
          <div className="rs-unit"><span>{ch.number ? `Unit ${ch.number}` : 'Before Unit 1'}</span>{ch.title}</div>
          <ol className="rs-line">{spineSecs.map(s => { const st = s.id === group || s.id === cur ? 'now' : readSet.has(s.id) ? 'done' : 'ahead'
            return <li key={s.id} className={'rs-' + st + (s.level > 2 ? ' sub' : '')}><button type="button" onClick={() => scrollToSec(pageRef.current, s.id)} aria-current={st === 'now' ? 'location' : undefined}
              aria-label={`${[s.number, s.title].filter(Boolean).join(' ')}, ${st === 'now' ? 'you are here' : st === 'done' ? 'read' : 'not read yet'}`}><i aria-hidden="true" /><span>{s.number && <b>{s.number}</b>}{s.title}</span></button></li> })}</ol>
          <div className="rs-you"><div className="k">You, here</div>
            {today != null && <div className="rs-n"><b>{today + Math.round(sent / 60)}</b><span>min read today</span></div>}
            <div className="rs-n"><b>{notesHere}</b><span>{notesHere === 1 ? 'note' : 'notes'} in this section</span></div>
            <div className="rs-n"><b>{hlHere}</b><span>{hlHere === 1 ? 'highlight' : 'highlights'} in this section</span></div></div>
        </div> : <>
        <Link to="/student" className="btn ghost sm">My books</Link>
        <div className="sbook">{bk.title}<div className="bar-track" style={{ marginTop: 6 }}><i style={{ width: bk.progress.percent + '%' }} /></div><span className="muted" style={{ fontSize: 12 }}>{bk.progress.percent}% of the book read</span></div>
        <select className="input" value={chNo} onChange={e => setChNo(+e.target.value)}>{bk.chapters.map(c => <option key={c.number} value={c.number}>{c.number ? `Unit ${c.number}: ` : ''}{c.title}</option>)}</select>
        <div className="stopics">{secs.map(s => { const sep = tail(s) && !sepShown; if (sep) sepShown = true; return <div key={s.id} className={past[s.id] ? 'has-past' : undefined}>{sep && <div className="sep" />}
          <a className={'l' + s.level + (cur === s.id ? ' cur' : '') + (bk.progress.sections.includes(s.id) ? ' done' : '')} onClick={() => scrollToSec(pageRef.current, s.id)}>
            {s.number && <span className="num">{s.number}</span>}{s.title}</a>
            {past[s.id] && <Link className="past-n" to={pastHref(s.id)} title={pastWords(past[s.id])} aria-label={pastWords(past[s.id])}>{past[s.id].n} past Q{past[s.id].n === 1 ? '' : 's'}</Link>}</div> })}</div></>}
      </nav>
      <article className={'spage ' + look.theme} style={{ '--rs': look.size, '--rl': look.lead }} ref={pageRef} onScroll={onScroll} onMouseUp={onMouseUp}>
        <div className="rbar"><Link to="/student" className="btn ghost sm" aria-label="Back to home"><Icon n="left" s={18} /></Link>
          <select className="input" aria-label="Chapter" value={chNo} onChange={e => setChNo(+e.target.value)}>{bk.chapters.map(c => <option key={c.number} value={c.number}>{c.number ? `Unit ${c.number}: ` : ''}{c.title}</option>)}</select>
          <button className="btn ghost sm" onClick={scribble} aria-label="Scribble on a whiteboard for this unit"><Icon n="pen" s={18} /></button>
          <button className="btn ghost sm" onClick={() => setLookOpen(true)} aria-label="Reading comfort"><Icon n="text" s={18} /></button></div>
        <div className="rtop">
          <div className="rt-where"><div className="rt-book">{bk.title}</div>
            <div className="rt-sec">{curSec?.number && <span className="n">{curSec.number}</span>}{curSec && curSec.kind === 'section' && !curSec.id.endsWith('-intro') ? curSec.title : (ch.number ? `Unit ${ch.number}: ` : '') + ch.title}</div>
            <div className="rt-meta" title={`From the start of this section to the end of the unit, at ${WPM} words a minute`}>{[where, curSec?.kind === 'section' && `about ${minsLeft} min left`].filter(Boolean).join(' · ')}</div></div>
          {here && <button type="button" className="btn sm rt-btn" onClick={openPoints}><Icon n="note" s={15} />{here.mode === 'page' ? 'Explain this page' : 'Key points of this topic'}</button>}
          <button type="button" className="btn ghost sm rt-aa" onClick={scribble} aria-label="Scribble on a whiteboard for this unit" title="Scribble on a whiteboard for this unit"><Icon n="pen" s={17} /></button>
          {!pageMode && <button type="button" className="btn ghost sm rt-aa" onClick={() => setLookOpen(true)} aria-label="Text size and colour" title="Text size and colour">Aa</button>}
          <div className="rt-bar" aria-hidden="true"><i ref={barRef} /></div>
        </div>
        <div className="inner">
          <div className="chap-head"><span className="u">{ch.number ? `Unit ${ch.number}` : 'Before Unit 1'}</span><h1>{ch.title}</h1><span className="muted chap-tip">Tap a <span className="kw demo">highlighted word</span> to have it explained, or select any words.</span>
            <span style={{ marginLeft: 'auto', display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            {hasPages && <span className="seg pv-switch" role="group" aria-label="How to show the book">
              <button type="button" className={pageMode ? 'on' : ''} onClick={() => pickView('page')} title="The printed page, exactly as in the textbook">Page view</button>
              <button type="button" className={!pageMode ? 'on' : ''} onClick={() => pickView('flow')} title="Flowing text you can resize">Reading view</button></span>}
            <button className="btn ghost sm" onClick={() => setPanel('notes')}><Icon n="note" s={16} />My notes{mine.notes.length ? ` (${mine.notes.length})` : ''}</button>
            <button className="btn ghost sm" onClick={scribble} title="A whiteboard for this unit, for a pen tablet, stylus or mouse"><Icon n="pen" s={16} />Scribble</button>
            {!pageMode && <button className="btn ghost sm" onClick={() => setLookOpen(true)}><Icon n="text" s={16} />Text size and colour</button>}</span></div>
          {here && <div className="pp-dock"><button type="button" className="btn pp-btn" onClick={openPoints}><Icon n="note" s={17} />{here.mode === 'page' ? 'Explain this page' : 'Key points of this topic'}</button></div>}
          {pageMode ? <PageView bookId={id} layout={bk.layout} ch={ch} notes={mine.notes} onWord={onPageWord} />
            : ((seen = new Set()) => ch.blocks.flatMap(b => {
              const blk = <Blk key={b.id} b={b} bookId={id} onWord={onWord} onFig={f => setFigAsk({ f, n: Date.now() })} />
              // after the first heading of a subtopic that has matches: the full wording, and the way to check it
              if (b.type !== 'heading' || !past[b.section] || seen.has(b.section)) return [blk]
              seen.add(b.section)
              return [blk, <Link key={'past-' + b.id} className="past-chip" to={pastHref(b.section)}><Icon n="note" s={14} />{pastWords(past[b.section])}</Link>]
            }))()}
          <div className="chap-end">
            <div style={{ flex: 1, minWidth: 200 }}><b>{ch.number ? `End of unit ${ch.number}` : `End of ${ch.title || "the opening pages"}`}</b><div className="muted" style={{ fontSize: 13 }}>{bk.tests?.[ch.number] ? 'Check what stayed with you. Eddie will go through anything you miss.' : bk.practice_packs?.length ? 'Check what stayed with you: try past exam questions from this chapter.' : bk.chapters.find(c => c.number > ch.number) ? 'Well done. On to the next one.' : 'Well done. You have reached the end of this book.'}</div></div>
            {bk.tests?.[ch.number] > 0 && <div className="chap-test"><EddieBot size={34} jet={false} />
              <Link className="btn primary" to={`/student/test/${id}/${ch.number}?level=quick`}>Quick check ({Math.min(5, bk.tests[ch.number])})</Link>
              {bk.tests[ch.number] > 5 && <Link className="btn" to={`/student/test/${id}/${ch.number}?level=chapter`}>Chapter test ({Math.min(15, bk.tests[ch.number])})</Link>}</div>}
            {bk.practice_packs?.map(p => p.owned ? <Link key={p.id} className="btn" to={`/student/exam/${p.id}?tab=practice&chapter=${encodeURIComponent(ch.title)}`}>Practise this chapter</Link>
              : <Link key={p.id} className="btn" to="/student/store">Get {p.title} to practise</Link>)}
            {bk.chapters.find(c => c.number > ch.number) && <button className="btn primary lg inline" onClick={() => setChNo(bk.chapters.find(c => c.number > ch.number).number)}>Next unit<Icon n="right" s={18} /></button>}</div>
        </div>
      </article>
      {focus && <div className="focus-veil" onMouseDown={() => grow(false)} aria-hidden="true" />}
      <aside ref={sideRef} className={'sside' + (focus ? ' focus' : '')} id="reader-side" aria-hidden={!panel || narrow}
        {...(focus ? { role: 'dialog', 'aria-modal': true, 'aria-label': (panel === 'explain' && sel?.term) || 'This unit' } : {})}>
        {panel && !narrow && <div className="sside-in" key={sel ? sel.key : 'study'}>{side}</div>}
      </aside>
      {/* the divider has nothing to resize while the panel is a centred window, and it must
          not sit in the window's tab order, so it is not rendered then */}
      {panel && !narrow && !focus && <div className="sdivider" role="separator" tabIndex={0} aria-orientation="vertical" aria-controls="reader-side"
        aria-label="Resize the book and the side panel" aria-valuemin={0} aria-valuemax={100} aria-valuenow={bookPct} aria-valuetext={`Book ${bookPct}%, panel ${100 - bookPct}%`}
        title="Drag to resize, or use the arrow keys. Double-click to reset." onPointerDown={dragStart} onKeyDown={dragKey}
        onDoubleClick={() => { setSplit(SPLIT_DEFAULT); saveSplit(SPLIT_DEFAULT) }}><i /></div>}
      {narrow && panel && <Sheet title={panel === 'explain' ? sel?.term : panel === 'points' ? 'Key points' : 'This unit'} onClose={close}>{side}</Sheet>}
      <ReaderEddie bk={bk} ch={ch} section={ch.sections.find(s => s.id === cur)} focus={figAsk} bookId={id}
        figures={() => figuresOf(ch).filter(f => f.section === (cur || ch.sections[0]?.id))}
        sectionText={() => [...(pageRef.current?.querySelectorAll(`[data-sec="${cur || ch.sections[0]?.id}"]`) || [])].map(e => e.innerText).join(' ').replace(/\s+/g, ' ')} />
      {pop && <WordPop pop={pop} bookId={id} area={readingArea} styles={bk.rules.allowed_depths} drawings={!!bk.drawings} onSaved={loadMine}
        onClose={() => { setPop(null); document.querySelectorAll('.kw.sel').forEach(x => x.classList.remove('sel')) }}
        onMore={() => { const q = pop; setPop(null); explain(q.term, q.paragraph, q.definition, q.figs, q.keyword_id, q.block_id, q.chapter) }} />}
      {boardId && <BoardEditor id={boardId} onClose={() => setBoardId(null)} />}
      {lookOpen && <LookSheet look={look} set={setLook} onClose={() => setLookOpen(false)} />}
      {selBtn && <div className="seltools" style={{ left: Math.min(selBtn.x, innerWidth - 330), top: selBtn.y }} onMouseDown={e => e.preventDefault()}>
        {selBtn.t.length <= 60 && <button onClick={() => { explain(selBtn.t, selBtn.para, '', [], null, selBtn.block); setSelBtn(null); getSelection().removeAllRanges() }}>Explain</button>}
        <button className="on" onClick={() => { noteAt(selBtn); setSelBtn(null) }}><Icon n="note" s={14} />Note</button>
        <button onClick={() => { highlight(selBtn); setSelBtn(null); getSelection().removeAllRanges() }}><span className="hl-dot" />Highlight</button>
        <button onClick={() => { noteAt(selBtn); setSelBtn(null) }}><Icon n="mic" s={14} />Voice</button></div>}
    </div>
  )
}
