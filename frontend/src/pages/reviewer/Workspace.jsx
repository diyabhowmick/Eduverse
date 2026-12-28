import { useCallback, useEffect, useRef, useState } from 'react'
import CropTool from './CropTool'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import katex from 'katex'
import 'katex/contrib/mhchem'
import 'katex/dist/katex.min.css'
import { api, auth } from '../../api'
import { Modal, Field, useToast, Icon, ask, BookImg } from '../../ui'
import { listShape } from '../../listlabels'

const tex = l => { try { return katex.renderToString(l, { displayMode: true, throwOnError: false }) } catch { return l } }

function Marked({ text, marks, kws }) {
  if (!marks?.length) return text
  const out = []; let at = 0
  marks.forEach(([s, e, id], i) => { out.push(text.slice(at, s)); out.push(<span key={i} className="rv-kw" title={kws[id]?.term}>{text.slice(s, e)}</span>); at = e })
  out.push(text.slice(at)); return out
}

function Editable({ value, multiline = true, onSave, children }) {
  const [edit, setEdit] = useState(false); const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  if (!edit) return <div className="rv-editable">{children}<button className="rv-pen" onClick={() => setEdit(true)} title="Edit">Edit</button></div>
  return <div className="rv-editbox">{multiline ? <textarea className="input" rows={Math.min(10, Math.max(2, Math.ceil(v.length / 70)))} value={v} onChange={e => setV(e.target.value)} autoFocus />
    : <input className="input" value={v} onChange={e => setV(e.target.value)} autoFocus />}
    <div style={{ display: 'flex', gap: 6, marginTop: 6 }}><button className="btn primary sm" onClick={async () => { if (await onSave(v)) setEdit(false) }}>Save</button><button className="btn sm" onClick={() => { setV(value); setEdit(false) }}>Cancel</button></div></div>
}

const METHOD = { svg: 'SVG redraw', openai: 'OpenAI', gemini: 'Gemini', local: 'Local model', enhance: 'No AI' }

function FigureM2({ b, bookId, act }) {
  const m = b.m2; const [edit, setEdit] = useState(false); const [desc, setDesc] = useState(b.desc?.summary || ''); const [busy, setBusy] = useState(false)
  useEffect(() => setDesc(b.desc?.summary || ''), [b.desc?.summary])
  const url = `/api/review/books/${bookId}/figures/${b.id}`
  const choose = c => act(() => api(url + '/choice', { method: 'POST', body: { choice: c } }), c === 'generated' ? 'Students will see the new picture' : 'Students will see the original')
  const redraw = async body => { setBusy(true); const ok = await act(() => api(url + '/regenerate', { method: 'POST', body }), 'New picture made. Choose which one students see.'); setBusy(false); if (ok) setEdit(false) }
  const made = m?.status === 'generated'
  const pill = !made ? null : m.choice === 'pending' ? <span className="tag warn">Choose one</span> : m.choice === 'generated' ? <span className="tag ok">New picture in use</span> : <span className="tag">Original in use</span>
  return <>
    {made ? <div className="m2-cmp">
      <figure className={m.choice === 'original' ? 'on' : ''}><figcaption>Original from the book</figcaption><BookImg src={`/api/content/${bookId}/${m.original}`} alt="Original figure" /></figure>
      <figure className={m.choice === 'generated' ? 'on' : ''}><figcaption>{m.method === 'enhance' ? 'Original, cleaned up' : m.mode === 'replica' ? 'Exact clean copy' : 'New, from the description'}<span className="muted">{METHOD[m.method] || m.method}{m.model ? ' ' + m.model : ''}</span></figcaption><BookImg src={`/api/content/${bookId}/${m.image}`} alt="Regenerated figure" /></figure>
    </div> : <BookImg className="rv-img" src={`/api/content/${bookId}/${b.image}`} alt="" />}
    <div className="m2-bar">{pill}
      {made && m.choice !== 'generated' && <button className="btn primary sm" onClick={() => choose('generated')}>Use new picture</button>}
      {made && m.choice !== 'original' && <button className="btn sm" onClick={() => choose('original')}>Keep original</button>}
      <button className="btn ghost sm" onClick={() => setEdit(e => !e)}>{made ? 'Edit description and redraw' : 'Describe and draw'}</button>
      <button className="btn ghost sm" disabled={busy} onClick={async () => { setBusy(true); await act(() => api(url + '/enhance', { method: 'POST' }), 'Cleaned-up copy made. Choose which one students see.'); setBusy(false) }}>Clean up original (no AI)</button>
      {!made && m && <span className="m2-err">M2: {m.error || 'no new picture'}</span>}</div>
    {m?.note && <div className="m2-note">{m.note}</div>}
    {edit && <div className="rv-editbox" style={{ marginTop: 8 }}><textarea className="input" rows="5" value={desc} onChange={e => setDesc(e.target.value)} placeholder="Describe the figure: layout, every part, labels" />
      <div style={{ display: 'flex', gap: 6, marginTop: 6 }}><button className="btn primary sm" disabled={busy || !desc.trim()} onClick={() => redraw({ summary: desc })}>{busy ? 'Drawing' : 'Redraw from this description'}</button>
        <button className="btn sm" onClick={() => setEdit(false)}>Cancel</button></div></div>}
  </>
}

function Block({ b, kws, bookId, onChange, onRemove, act, onMove, onCrop }) {
  const save = body => onChange(b.id, body)
  const tools = <span className="rv-tools">
    {onMove && <><button className="rv-mv" title="Move up: put the text back in the printed order" onClick={() => onMove(b, 'up')}>&#8593;</button>
      <button className="rv-mv" title="Move down" onClick={() => onMove(b, 'down')}>&#8595;</button></>}
    <button className="rv-x" title="Remove this block" onClick={() => onRemove(b)}><Icon n="x" s={14} /></button></span>
  const wrap = (inner, cls = '') => <div className={'rv-block ' + cls} data-edited={b.edits?.length ? '1' : undefined}>{tools}{inner}{b.edits?.length ? <span className="rv-edited">edited</span> : null}</div>
  switch (b.type) {
    case 'heading': return wrap(<Editable value={b.text} multiline={false} onSave={t => save({ text: t })}><div className={b.level === 3 ? 'rv-h3' : 'rv-h2'}>{b.number && <span className="n">{b.number}</span>}{b.text}</div></Editable>)
    case 'subheading': return wrap(<Editable value={b.text} multiline={false} onSave={t => save({ text: t })}><b>{b.text}</b></Editable>)
    case 'paragraph': return wrap(<Editable value={b.text} onSave={t => save({ text: t })}><p><Marked text={b.text} marks={b.marks} kws={kws} /></p></Editable>)
    case 'list': { const L = b.ordered ? 'ol' : 'ul'; const sh = listShape(b.items); return wrap(<L className={sh.own ? 'own-labels' : undefined}>{b.items.map((it, i) => <li key={i} className={sh.sub[i] ? 'sub' : undefined}><Editable value={it.text} onSave={t => save({ text: t, item: i })}><Marked text={it.text} marks={it.marks} kws={kws} /></Editable></li>)}</L>) }
    case 'equation': return wrap(<Editable value={b.latex.join('\n')} onSave={t => save({ latex: t.split('\n') })}><div className="rv-eq" dangerouslySetInnerHTML={{ __html: b.latex.map(tex).join('') }} /></Editable>, 'eq')
    case 'figure': return wrap(<><FigureM2 b={b} bookId={bookId} act={act} />
      {onCrop && <div className="m2-bar"><button className="btn sm" onClick={() => onCrop(b)} title="Cut off, too tight, in pieces or the wrong part: draw the right box on the printed page">Crop again on the original page</button></div>}
      <Editable value={b.caption || ''} multiline={false} onSave={t => save({ caption: t })}><div className="rv-cap">{b.number ? <b>Figure {b.number} </b> : null}{b.caption || <i className="muted">No caption</i>}</div></Editable>
      {b.desc ? <details className="rv-desc"><summary>Image description for the AI</summary>{b.desc.summary}</details> : <div className="tag warn">No description</div>}
      {b.restored && <div className="rv-back muted">Put back from what the converter removed, by {b.restored.by}</div>}
      {b.joined && <div className="rv-back muted">Joined from two pictures ({b.joined.method}) by {b.joined.by}.
        {onMove && <button className="btn ghost sm" style={{ marginLeft: 8 }} onClick={() => act(() => api(`/api/review/books/${bookId}/figures/${b.id}/unjoin`, { method: 'POST' }), 'Join undone: both pictures are back')}>Undo join</button>}</div>}</>)
    case 'table': return wrap(<>
      <Editable value={b.caption || ''} multiline={false} onSave={t => save({ caption: t })}><div className="rv-cap">{b.number ? <b>{b.label || 'Table'} {b.number} </b> : null}{b.caption || <i className="muted">No caption</i>}</div></Editable>
      <div style={{ overflowX: 'auto' }}><table className="rv-table"><tbody>{b.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} title="Click to edit" onClick={() => { const v = prompt('Cell text', c); if (v !== null) save({ cell: [i, j], text: v }) }}>{c}</td>)}</tr>)}</tbody></table></div></>)
    case 'marker': return wrap(<div className="rv-marker">{b.text} <span className="muted">(label only: the converter could not find this box's text)</span></div>, 'flag')
    case 'box': return wrap(<div className="rv-box"><div className="rv-boxt">{b.title}</div>{b.children.map(c => <Block key={c.id} b={c} kws={kws} bookId={bookId} onChange={onChange} onRemove={onRemove} act={act} />)}</div>)
    default: return null
  }
}

function Original({ bookId, page, orig, spot }) {
  const [zoom, setZoom] = useState(false)   // click the printed page to read fine print, subscripts and labels
  const mark = useRef()
  useEffect(() => setZoom(false), [page])
  useEffect(() => { spot && mark.current?.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' }) }, [spot, zoom])
  if (orig.pdf) return <div className={'rv-origw' + (zoom ? ' zoom' : '')}><img className={'rv-orig' + (zoom ? ' zoom' : '')} src={`/api/review/books/${bookId}/pages/${page}/original.png`} alt={'Original page ' + page}
    title={zoom ? 'Click to fit the page' : 'Click to zoom in'} onClick={() => setZoom(z => !z)} />
    {spot && <div ref={mark} className="rv-spot" style={{ left: spot[0] * 100 + '%', top: spot[1] * 100 + '%', width: (spot[2] - spot[0]) * 100 + '%', height: (spot[3] - spot[1]) * 100 + '%' }} />}</div>
  return <div className="rv-flow">{orig.flow.map((e, i) => {
    if (e.kind === 'image') return <BookImg key={i} src={`/api/content/${bookId}/${e.src}`} alt="" />
    if (e.kind === 'table') return <table key={i} className="rv-table"><tbody>{e.rows.map((r, j) => <tr key={j}>{r.map((c, k) => <td key={k}>{c}</td>)}</tr>)}</tbody></table>
    if (e.kind === 'desc') return <div key={i} className="rv-fdesc">{e.type}: {e.text}</div>
    if (e.kind === 'math') return <div key={i} className="rv-eq" dangerouslySetInnerHTML={{ __html: tex(e.latex) }} />
    return <div key={i} className={'rv-ft ' + (e.style || '')}>{e.text}</div>
  })}{!orig.flow.length && <div className="empty">Nothing extracted on this page</div>}</div>
}

const when = at => new Date(at + 'Z').toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
const NOUN = { furniture_header: ['a running header', 'running headers'], furniture_pageno: ['a page number', 'page numbers'],
  furniture_printmark: ["a printer's mark", "printer's marks"], empty: ['an empty block', 'empty blocks'], duplicate: ['a duplicate', 'duplicates'],
  outside_page: ['something outside the page', 'things outside the page'], converter: ['a figure label', 'figure labels'] }
const and = xs => xs.length < 2 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]
function quietLine(items, more) {
  const n = {}; items.forEach(r => { n[r.reason] = (n[r.reason] || 0) + 1 })
  return `${items.length} ${more ? 'more ' : ''}removed: ` + and(Object.entries(n).map(([k, c]) => c === 1 ? (NOUN[k] || ['one other'])[0] : `${c} ${(NOUN[k] || ['', 'others'])[1]}`))
}

/* What was taken off the page, cut from the printed page so it can be judged at a glance. The judgement calls each get
   a button; the reasons that are almost always right sit under one line (reviewtools.py, QUIET). */
function Removed({ items, bookId, status, spot, onSpot, onRestore, onRemove }) {
  const main = items.filter(r => !r.quiet); const quiet = items.filter(r => r.quiet)
  const item = r => {
    const thumb = r.box && (() => {
      const [x0, y0, x1, y1] = r.box; let ph = 66 / (y1 - y0)     // 66px tall, or 96px wide for a wide one
      if ((x1 - x0) * ph * r.aspect > 96) ph = 96 / ((x1 - x0) * r.aspect)
      return { width: Math.max(14, (x1 - x0) * ph * r.aspect), height: (y1 - y0) * ph, backgroundImage: `url(/api/review/books/${bookId}/pages/${r.page}/original.png)`,
        backgroundSize: `${ph * r.aspect}px ${ph}px`, backgroundPosition: `${-x0 * ph * r.aspect}px ${-y0 * ph}px` }
    })()
    const on = spot?.ref === r.ref
    return <div key={r.ref} className={'rv-rm' + (r.restored ? ' back' : '')}>
      <span className="rv-rm-t">{thumb && <button type="button" className={'rv-thumb' + (on ? ' on' : '')} style={thumb} onClick={() => onSpot(on ? null : { ref: r.ref, box: r.box })} aria-label={'See on the page: ' + r.label} />}</span>
      <div className="rv-rm-b">
        <div className="rv-rm-w"><b>{r.label[0].toUpperCase() + r.label.slice(1)}</b>{r.detail && <span className="muted">{r.detail}</span>}</div>
        {r.restored && <div className="rv-rm-done"><span className="tag ok">Put back</span> by {r.restored.by}, {when(r.restored.at)}</div>}
        {r.why_not && <div className="rv-rm-why">{r.why_not}</div>}
        {r.box && r.index != null && status !== 'in_review' && !r.restored && <div className="rv-rm-why">{status === 'live'
          ? 'This book is published. It must be reopened for review before anything is put back.' : 'This book is not in review, so nothing can be put back.'}</div>}
        {r.box && <div className="rv-rm-acts">
          {status === 'in_review' && r.index != null && !r.restored && <button className="btn sm" onClick={() => onRestore(r)}>Put it back</button>}
          {status === 'in_review' && r.restored && <button className="btn ghost sm" onClick={() => onRemove({ id: r.restored.block })}>Remove again</button>}
          <button className="btn ghost sm" onClick={() => onSpot(on ? null : { ref: r.ref, box: r.box })}>{on ? 'Hide on the page' : 'See on the page'}</button></div>}
      </div></div>
  }
  return <div className="rv-card"><div className="h">Removed from this page ({items.length})</div>
    {main.map(item)}
    {quiet.length > 0 && <details className="rv-quiet"><summary>{quietLine(quiet, main.length > 0)}</summary>{quiet.map(item)}</details>}</div>
}

/* One workspace, two readers.

   A reviewer opens it from their queue to approve pages. A super admin opens
   it from the catalogue to see what a book actually looks like — which was
   impossible before, short of signing in as a student who owned it.

   The review API already allows both (review.py: require("reviewer",
   "super_admin")), so the only difference here is where "back" goes and
   whether the finishing actions are offered. Those appear only while a book
   is in review, so a published book is read-only for everybody. */
// Pictures to check (v61): split, cut off or broken pictures, with the fixes next to each.
function PictureItem({ it, bookId, editable, onGo, act, compact }) {
  const [how, setHow] = useState(null)
  const other = it.partner || it.next
  const join = h => act(() => api(`/api/review/books/${bookId}/figures/join`, { method: 'POST', body: { a: it.id, b: other.id, how: h } }), null, r => { setHow(null); onGo && onGo(it.page, `Joined: ${r.method}`) })
  return <div className={'pc-item' + (it.serious ? ' bad' : '')}>
    <div className="pc-pics">
      <BookImg src={`/api/content/${bookId}/${it.image}`} alt="The picture to check" />
      {other && (it.partner || it.kinds.includes('edge')) && <><span className="pc-plus">+</span><BookImg src={`/api/content/${bookId}/${other.image}`} alt="The picture next to it" /></>}
    </div>
    <div className="pc-txt">
      {!compact && <b>Page {it.page}{it.chapter ? ` · Unit ${it.chapter}` : ''}</b>}
      {it.caption && <div className="muted pc-cap">{it.caption}</div>}
      <ul>{it.why.map((w, i) => <li key={i}>{w}</li>)}</ul>
      <div className="pc-acts">
        {!compact && onGo && <button className="btn sm" onClick={() => onGo(it.page)}>Go to page {it.page}</button>}
        {editable && other && !it.serious && (how === null
          ? <button className="btn sm" onClick={() => setHow('choose')} title={`Make this picture and the next one (page ${other.page}) one picture`}>Join with the next picture</button>
          : <span className="pc-how">
            <button className="btn primary sm" onClick={() => join('auto')} title="On one page: cut again from the page as one box. On two pages: one under the other, or side by side for a spread">Join</button>
            <button className="btn sm" onClick={() => join('below')}>One under the other</button>
            <button className="btn sm" onClick={() => join('beside')}>Side by side</button>
            <button className="btn ghost sm" onClick={() => setHow(null)}>Cancel</button></span>)}
        {editable && !it.serious && <button className="btn ghost sm" onClick={() => act(() => api(`/api/review/books/${bookId}/pictures/${it.id}/ok`, { method: 'POST' }), 'Marked as right')}>Looks right</button>}
      </div>
      {it.serious && <div className="muted pc-fix">Fix: crop it again on the original page, or remove it.</div>}
    </div>
  </div>
}

function PictureCheck({ bookId, items, editable, onGo, act, onClose }) {
  return <Modal title={`Pictures to check (${items.length})`} onClose={onClose} footer={<button className="btn" onClick={onClose}>Close</button>}>
    <p className="muted" style={{ marginTop: 0 }}>Pictures that may be missing, damaged, cut by the page or in pieces. Join two pieces, crop again on the page, or mark one as right.</p>
    {!items.length && <div className="empty">Nothing to check. Every picture looks whole.</div>}
    <div className="pc-list">{items.map(it => <PictureItem key={it.id} it={it} bookId={bookId} editable={editable} onGo={onGo} act={act} />)}</div>
  </Modal>
}

export default function Workspace() {
  const { id } = useParams(); const nav = useNavigate(); const toast = useToast()
  const [qs] = useSearchParams()
  // An issue links straight to its page, so land there instead of on page 1.
  const wanted = Number(qs.get('page')) || null
  const sa = auth.user()?.role === 'super_admin'
  const home = sa ? '/sa/catalogue' : '/review'
  const [book, setBook] = useState(null); const [page, setPage] = useState(null); const [pg, setPg] = useState(null)
  const [reject, setReject] = useState(null); const [comment, setComment] = useState(''); const [cat, setCat] = useState(''); const [fix, setFix] = useState(''); const [word, setWord] = useState('')
  const [final, setFinal] = useState(null); const [note, setNote] = useState('')
  const [bookErr, setBookErr] = useState(''); const [pageErr, setPageErr] = useState('')
  const [crop, setCrop] = useState(null)   // {mode: 'replace' | 'add', figure}
  const [spot, setSpot] = useState(null)   // {ref, box}: a removed item, shown on the original page
  const [pics, setPics] = useState(null)   // pictures to check, for the whole book
  const [picsOpen, setPicsOpen] = useState(false)
  const [ackOpen, setAckOpen] = useState(false); const [ackWhy, setAckWhy] = useState('')
  useEffect(() => setSpot(null), [page])
  const loadBook = useCallback(() => api('/api/review/books/' + id).then(b => { setBook(b); setPage(p => p ?? wanted ?? (b.pages.find(x => x.status !== 'approved') || b.pages[0])?.page) }), [id, wanted])
  const loadPage = useCallback(() => page != null && api(`/api/review/books/${id}/pages/${page}`).then(r => { setPageErr(''); setPg(r) }).catch(e => setPageErr(e.message || 'This page could not be loaded')), [id, page])
  useEffect(() => { loadBook().catch(e => { setBookErr(e.message || 'This book could not be loaded'); toast(e.message, true) }) }, [loadBook])
  useEffect(() => { setPg(null); loadPage() }, [loadPage])
  const loadPics = useCallback(() => api(`/api/review/books/${id}/pictures`).then(setPics).catch(() => {}), [id])
  useEffect(() => { loadPics() }, [loadPics])
  if (bookErr && !book) return <div className="page"><div className="empty"><b>This book could not be opened.</b><div className="muted" style={{ margin: '6px 0 12px' }}>{bookErr}</div><button className="btn sm" onClick={() => nav(home)}>{sa ? 'Back to the catalogue' : 'Back to the queue'}</button></div></div>
  if (!book) return <div className="page"><div className="empty">Loading book</div></div>
  if (!book.pages?.length) return <div className="page"><div className="empty"><b>This book has no pages to review.</b><div className="muted" style={{ margin: '6px 0 12px' }}>The conversion produced no content. Ask the super admin to check the job on the Processing screen and run it again.</div><button className="btn sm" onClick={() => nav(home)}>{sa ? 'Back to the catalogue' : 'Back to the queue'}</button></div></div>
  const kws = Object.fromEntries((pg?.chapters || []).flatMap(c => c.keywords.map(k => [k.id, k])))
  const onPageKws = pg ? [...new Set(pg.chapters.flatMap(c => JSON.stringify(c.blocks).match(/k\d+-[a-z0-9-]+/g) || []))].map(k => kws[k]).filter(Boolean) : []
  const chapterNo = pg?.chapters[0]?.number
  const idx = book.pages.findIndex(p => p.page === page)
  const next = () => { const n = book.pages.slice(idx + 1).find(p => p.status !== 'approved') || book.pages[idx + 1]; if (n) setPage(n.page) }
  const act = async (fn, msg, after = () => {}) => { try { const r = await fn(); msg && toast(msg); await loadBook(); await loadPage(); loadPics(); after(r); return true } catch (e) { toast(e.message, true); return false } }
  const change = (bid, body) => act(() => api(`/api/review/books/${id}/blocks/${bid}`, { method: 'PATCH', body }), 'Saved')
  const move = (b, dir) => act(() => api(`/api/review/books/${id}/blocks/${b.id}/move`, { method: 'POST', body: { dir } }), null)
  const remove = async b => (await ask('Remove this block from the digital book? The original stays in the source.', { yes: 'Remove' })) && act(() => api(`/api/review/books/${id}/blocks/${b.id}`, { method: 'DELETE' }), 'Block removed')
  const restore = r => act(() => api(`/api/review/books/${id}/removed/${r.index}/restore`, { method: 'POST' }), `Put back on page ${r.page}, as a picture where it was printed`)
  const decide = (d, c = '', extra = {}) => act(() => api(`/api/review/books/${id}/pages/${page}/${d}`, { method: 'POST', body: { comment: c, ...extra } }), d === 'approve' ? `Page ${page} approved` : d === 'reject' ? `Page ${page} rejected` : 'Page reopened', () => d === 'approve' && next())
  // Keep the printed picture wherever no choice is made yet. A choice already made stays; any picture can still be
  // switched to the new one afterwards. There is no bulk "use new pictures", on purpose.
  const keepOriginals = async (n, on) => (await ask(`Keep the original for the ${n} picture${n === 1 ? '' : 's'} still to choose${on ? ` on page ${on}` : ' in this book'}? Pictures you have already chosen stay as they are, and each one can still be switched to the new picture later.`, { yes: 'Keep originals' })) &&
    act(() => api(`/api/review/books/${id}/figures/keep-originals`, { method: 'POST', body: { page: on ?? null } }), null,
      r => toast(`Original kept for ${r.applied} picture${r.applied === 1 ? '' : 's'}${r.left ? `. ${r.left} already chosen, left alone` : ''}`))
  const p = book.progress; const allOk = p.total && p.approved === p.total
  const canCrop = book.status === 'in_review' && !!pg?.original?.pdf
  const pageBlocks = pg ? pg.chapters.flatMap(c => c.blocks) : []
  const pageFigs = []; const walkF = bs => bs.forEach(x => { if (x.type === 'figure') pageFigs.push(x); if (x.type === 'box') walkF(x.children) }); walkF(pageBlocks)
  const cur = book.pages[idx]
  // M1's own check on this run. A failed one is shown before anything else, and approving waits until somebody says
  // why the book is fine anyway (the server refuses too). A passing run, or no M1 run, shows nothing at all.
  const xc = book.extraction_check?.passed === false ? book.extraction_check : null
  const xcHold = !!xc && !xc.acknowledged
  const xcPages = Object.fromEntries((xc?.pages || []).map(x => [x.page, x.problems]))
  const holdTip = 'Acknowledge the extraction check first'
  const when = t => new Date(t + 'Z').toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
  return (
    <div className={'rv' + (book.status === 'in_review' ? '' : ' ro')}>
      <div className="rv-top">
        <Link to={home} className="btn ghost sm">{sa ? 'Catalogue' : 'Queue'}</Link>
        <div><b>{book.title}</b><div className="muted" style={{ fontSize: 12 }}>{book.board}, Class {book.grade}. Detected from the file: {book.detected.title}</div></div>
        {!sa && <Link to={'/review/tests/' + book.id} className="btn sm">Chapter tests</Link>}
        {pics && <button className={'btn sm' + (pics.serious ? ' danger' : '')} onClick={() => setPicsOpen(true)} title="Pictures that may be missing, damaged, cut by the page or in pieces">
          Pictures to check{pics.count ? ` (${pics.count})` : ': none'}</button>}
        <div className="rv-prog"><div className="bar-track" style={{ width: 180 }}><i style={{ width: (p.approved / Math.max(1, p.total) * 100) + '%' }} /></div><span className="muted">{p.approved} of {p.total} pages approved{p.rejected ? `, ${p.rejected} rejected` : ''}{book.to_choose ? `, ${book.to_choose} pictures to choose` : ''}</span></div>
        {book.status === 'in_review' ? <div className="rv-acts">
          <button className="btn sm" onClick={() => setFinal('back')}>Send back</button>
          <button className="btn sm" disabled={!book.to_choose} title={book.to_choose ? 'Keep the printed picture wherever no choice is made yet' : 'No pictures left to choose'} onClick={() => keepOriginals(book.to_choose)}>Keep all originals</button>
          <button className="btn sm" disabled={!p.pending || xcHold} title={xcHold ? holdTip : ''} onClick={async () => (await ask(`Approve the ${p.pending} pages still pending?`, { yes: 'Approve' })) && act(() => api(`/api/review/books/${id}/approve-all-remaining`, { method: 'POST' }), null, r => toast(r.held.length ? `${r.approved} pages approved. Still to choose a picture on page ${r.held.join(', ')}` : `${r.approved} pages approved`, !!r.held.length))}>Approve remaining</button>
          <button className="btn primary sm" disabled={xcHold || !allOk || book.missing_pages?.length > 0 || book.pending_drawings > 0 || book.pending_recaps > 0} title={xcHold ? holdTip : book.missing_pages?.length ? 'Some pages are missing from the digital book' : book.pending_drawings ? 'Some drawings are waiting for a reviewer' : book.pending_recaps ? 'Some recaps are waiting for a reviewer' : allOk ? '' : 'Approve every page first'} onClick={() => setFinal('publish')}>Approve and publish</button>
        </div> : <div style={{ marginLeft: 'auto' }} className="muted">Read only: this book is not in review</div>}
      </div>
      {xc && <div className={'rv-note rv-xc ' + (xcHold ? 'bad' : 'warn')}>
        {xcHold ? <><b>This book failed its extraction check.</b> Look at what is listed before approving anything.</>
          : <><b>Extraction check failed</b>, acknowledged by {xc.acknowledged_by}{xc.acknowledged_at ? ` on ${when(xc.acknowledged_at)}` : ''}: “{xc.acknowledgement}”</>}
        <ul>{xc.failures.map((f, i) => <li key={i} title={f.raw}>{f.text}</li>)}</ul>
        {xc.pages.length > 0 && <div>Pages with problems: {xc.pages.map(x => <button key={x.page} className={'rv-xcp' + (x.page === page ? ' cur' : '')} onClick={() => setPage(x.page)}
          title={x.problems.map(q => q.text).join('; ')}>{x.page}</button>)}
          {xc.pages_source === 'recomputed' && <span className="muted"> (worked out again from the saved run)</span>}</div>}
        {!xc.pages.length && xc.pages_source === 'none' && <div>This run did not keep which pages have problems. Check every page, or ask Super Admin to run the book again so they are listed.</div>}
        {xcHold && book.status === 'in_review' && <div style={{ marginTop: 6 }}><button className="btn sm" onClick={() => { setAckWhy(''); setAckOpen(true) }}>I have checked these — approve anyway</button></div>}
      </div>}
      {book.pending_drawings > 0 && <div className="rv-note bad">{book.pending_drawings} drawing{book.pending_drawings === 1 ? ' is' : 's are'} still waiting for a reviewer{book.status === 'in_review' ? ', so this book cannot be published yet' : ''}. <Link to={`${sa ? '/sa' : '/review'}/drawings?book=${book.id}`}>Open them in Drawings</Link></div>}
      {book.pending_recaps > 0 && <div className="rv-note bad">{book.pending_recaps} recap{book.pending_recaps === 1 ? ' is' : 's are'} still waiting for a reviewer{book.status === 'in_review' ? ', so this book cannot be published yet' : ''}. <Link to={`${sa ? '/sa' : '/review'}/recaps?book=${book.id}`}>Open them in Recaps</Link></div>}
      {book.missing_pages?.length > 0 && <div className="rv-note bad">Pages {book.missing_pages.join(', ')} of the uploaded file are not in the digital book, so they cannot be reviewed. Send the book back so it can be converted again.</div>}
      {book.status === 'rejected' && <div className="rv-note bad"><b>Sent back</b>{book.reviewed_by ? ` by ${book.reviewed_by}` : ''}{book.reviewed_at ? ` on ${new Date(book.reviewed_at + 'Z').toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}` : ''}{book.review_note ? `: ${book.review_note.replace(/\.+$/, '')}` : ''}. Every page can still be opened here; changes are made after Super Admin runs it again.</div>}
      {book.status === 'live' && <div className="rv-note">Published{book.reviewed_by ? ` by ${book.reviewed_by}` : ''}. This is the version students read.</div>}
      {book.updating_live && <div className="rv-note">{book.status === 'in_review' ? 'This is a new version of a live book. Students keep reading the published version until you publish this one.' : 'Students are still reading the published version of this book.'}</div>}
      <div className="rv-body">
        <nav className="rv-pages">{book.pages.map(x => <button key={x.page} className={'rv-p ' + x.status + (x.page === page ? ' cur' : '')} onClick={() => setPage(x.page)} title={`Page ${x.page}${xcPages[x.page] ? ', extraction check: ' + xcPages[x.page].map(q => q.text).join('; ') : ''}${x.flags ? `, ${x.flags} flagged` : ''}`}>
          {x.page}{xcPages[x.page] ? <i className="xc">check</i> : x.choose ? <i className="m2" title={`${x.choose} pictures to choose`}>{x.choose}</i> : x.flags ? <i>{x.flags}</i> : null}</button>)}</nav>
        <section className="rv-col"><div className="rv-colh">Original page {page}<span className="muted">{!pg ? '' : pg.original.pdf ? 'Uploaded PDF' : 'M1 extraction'}</span></div>
          <div className="rv-scroll">{pg ? <Original bookId={id} page={page} orig={pg.original} spot={spot?.box} /> : <div className="empty">{pageErr ? 'Page ' + page + ' could not be loaded: ' + pageErr : 'Loading'}</div>}</div></section>
        <section className="rv-col"><div className="rv-colh">Digital book, page {page}<span className="muted">{pg?.chapters.map(c => (c.number ? `Unit ${c.number} ` : 'Opening pages: ') + c.title).join(', ')}</span></div>
          <div className="rv-scroll rv-digital">
            {canCrop && <div className="rv-addpic"><button className="btn ghost sm" onClick={() => setCrop({ mode: 'add' })} title="A picture is missing, or one picture should be two">+ Add a picture from this page</button></div>}
            {pg?.chapters.flatMap(c => c.blocks).map(b => <Block key={b.id} b={b} kws={kws} bookId={id} onChange={change} onRemove={remove} act={act}
              onMove={book.status === 'in_review' ? move : null} onCrop={canCrop ? f => setCrop({ mode: 'replace', figure: f }) : null} />)}
            {pg && !pg.chapters.length && <div className="empty">This page has no reading content (front matter or removed items only)</div>}</div></section>
        <aside className="rv-side">
          <div className="rv-card"><div className="h">Page {page}</div>
            <div style={{ margin: '4px 0 10px' }}>{cur?.status === 'approved' ? <span className="tag ok">Approved by {cur.reviewer}</span> : cur?.status === 'rejected' ? <span className="tag bad">Rejected</span> : <span className="tag">Not reviewed</span>}</div>
            {cur?.status === 'rejected' && cur?.category && <div style={{ marginBottom: 6 }}>
              <span className="tag warn">{(book.flag_options?.categories || []).find(c => c.key === cur.category)?.label || cur.category}</span>
              {cur.rerun && <span className="muted" style={{ fontSize: 12, marginLeft: 8 }}>Fix: {(book.flag_options?.reruns || []).find(r => r.key === cur.rerun)?.label || cur.rerun}</span>}</div>}
            {cur?.comment && <div className="note" style={{ marginBottom: 10 }}>{cur.comment}</div>}
            {book.status === 'in_review' && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {cur?.status !== 'approved' && <button className="btn primary sm" disabled={xcHold} title={xcHold ? holdTip : ''} onClick={() => decide('approve')}>Approve page</button>}
              {cur?.status !== 'rejected' && <button className="btn sm" onClick={() => { setReject(page); setComment(''); setCat(''); setFix('') }}>Flag a problem</button>}
              {cur?.choose > 0 && <button className="btn sm" onClick={() => keepOriginals(cur.choose, page)}>Keep originals on this page</button>}
              {cur?.status !== 'pending' && <button className="btn ghost sm" onClick={() => decide('reopen')}>Reopen</button>}
              <button className="btn ghost sm" onClick={next}>Next page</button></div>}</div>
          {xcPages[page] && <div className="rv-card bad"><div className="h">Extraction check: problems on this page</div>
            {xcPages[page].map((q, i) => <div key={i} className="rv-flag" title={q.raw}>{q.text}</div>)}
            <details className="muted" style={{ fontSize: 12, marginTop: 6 }}><summary>Original messages</summary>{xcPages[page].map((q, i) => <div key={i}><code>{q.raw}</code></div>)}</details></div>}
          {pics?.items.filter(x => x.page === page).length > 0 && <div className="rv-card flag"><div className="h">Pictures to check on this page</div>
            {pics.items.filter(x => x.page === page).map(it => <PictureItem key={it.id} it={it} bookId={id} editable={book.status === 'in_review'} act={act} compact
              onGo={(p, msg) => { msg && toast(msg) }} />)}</div>}
          {pg?.flags.length > 0 && <div className="rv-card flag"><div className="h">Flagged by the converter ({pg.flags.length})</div>{pg.flags.map((f, i) => <div key={i} className="rv-flag"><b>{f.what}</b>{f.text && <div className="muted">{f.text}</div>}</div>)}</div>}
          <div className="rv-card"><div className="h">Important words on this page</div>
            <div className="chips">{onPageKws.map(k => <span key={k.id} className="chip on">{k.term}<button className="rv-chipx" title="Stop highlighting" onClick={() => act(() => api(`/api/review/books/${id}/keywords/${k.id}`, { method: 'DELETE' }), `${k.term} no longer highlighted`)}>×</button></span>)}
              {!onPageKws.length && <span className="muted">None highlighted here</span>}</div>
            {chapterNo != null && book.status === 'in_review' && <form onSubmit={e => { e.preventDefault(); word.trim() && act(() => api(`/api/review/books/${id}/keywords`, { method: 'POST', body: { chapter: chapterNo, term: word } }), `${word} highlighted`, () => setWord('')) }} style={{ display: 'flex', gap: 6, marginTop: 10 }}>
              <input className="input" placeholder={chapterNo ? `Add a word to Unit ${chapterNo}` : 'Add a word to the opening pages'} value={word} onChange={e => setWord(e.target.value)} /><button className="btn sm">Add</button></form>}</div>
          {pg?.removed.length > 0 && <Removed key={page} items={pg.removed.map(r => ({ ...r, page }))} bookId={id} status={book.status} spot={spot} onSpot={setSpot} onRestore={restore} onRemove={remove} />}
        </aside>
      </div>
      {picsOpen && pics && <PictureCheck bookId={id} items={pics.items} editable={book.status === 'in_review'} act={act} onClose={() => setPicsOpen(false)}
        onGo={(p, msg) => { setPicsOpen(false); setPage(p); msg && toast(msg) }} />}
      {crop && <CropTool bookId={id} page={page} mode={crop.mode} figure={crop.figure} figures={pageFigs} blocks={pageBlocks}
        onClose={() => setCrop(null)} onDone={msg => { setCrop(null); toast(msg); loadBook(); loadPage() }} />}
      {reject != null && <Modal title={`Flag page ${reject}`} onClose={() => setReject(null)} footer={<><button className="btn" onClick={() => setReject(null)}>Cancel</button><button className="btn primary" onClick={async () => { if (await decide('reject', comment, { category: cat, rerun: fix })) setReject(null) }}>Flag and reject</button></>}>
        {/* The category is the part that can be counted. One reviewer's sentence
            about a cut-off figure helps that page; "figure" counted across the
            catalogue tells you the pipeline has a figure problem. */}
        <Field label="What kind of problem" hint="Pick the closest. This is what gets counted across books.">
          <div className="chips">{(book.flag_options?.categories || []).map(c =>
            <button key={c.key} type="button" className={'chip' + (cat === c.key ? ' on' : '')} onClick={() => { setCat(c.key); setFix(c.fix) }}>{c.label}</button>)}</div>
        </Field>
        <Field label="What is wrong" hint="Say where on the page, so whoever fixes it does not have to hunt"><textarea className="input" rows="3" value={comment} onChange={e => setComment(e.target.value)} placeholder="Figure 1.4 is cut off at the right edge; the second half of the paragraph below it is missing" /></Field>
        <Field label="What would fix it" hint={cat ? 'Suggested from the problem you picked. Change it if you know better.' : 'Pick a problem above and this fills itself in.'}>
          <select className="input" value={fix} onChange={e => setFix(e.target.value)}>
            <option value="">Not sure</option>
            {(book.flag_options?.reruns || []).map(r => <option key={r.key} value={r.key}>{r.label}</option>)}
          </select></Field></Modal>}
      {ackOpen && xc && <Modal title="Approve a book that failed its check" onClose={() => setAckOpen(false)} footer={<><button className="btn" onClick={() => setAckOpen(false)}>Cancel</button>
        <button className="btn primary" disabled={!ackWhy.trim()} onClick={() => act(() => api(`/api/review/books/${id}/extraction-check/acknowledge`, { method: 'POST', body: { reason: ackWhy } }), 'Extraction check acknowledged', () => setAckOpen(false))}>Acknowledge</button></>}>
        <p style={{ marginTop: 0 }}>The extraction reported problems with this book:</p>
        <ul>{xc.failures.map((f, i) => <li key={i} title={f.raw}>{f.text}</li>)}</ul>
        {xc.pages.length > 0 && <p>On pages {xc.pages.map(x => x.page).join(', ')}.</p>}
        <p className="muted">Your name, the time and your reason are recorded. If the book is not fine, send it back instead.</p>
        <Field label="Why is this book fine to approve?"><input className="input" autoFocus value={ackWhy} onChange={e => setAckWhy(e.target.value)} placeholder="Checked each listed page against the printed book" /></Field></Modal>}
      {final && <Modal title={final === 'publish' ? 'Approve and publish' : 'Send the book back'} onClose={() => setFinal(null)} footer={<><button className="btn" onClick={() => setFinal(null)}>Cancel</button>
        <button className="btn primary" onClick={() => act(() => api(`/api/review/books/${id}/${final === 'publish' ? 'publish' : 'send-back'}`, { method: 'POST', body: { comment: note } }), final === 'publish' ? 'Book published' : 'Book sent back', () => nav(home))}>{final === 'publish' ? 'Publish book' : 'Send back'}</button></>}>
        {final === 'publish' ? <p style={{ margin: 0 }}>All {p.total} pages are approved. Publishing makes <b>{book.title}</b> available to schools and students straight away.</p>
          : <p style={{ margin: 0 }}>The book leaves the queue and is not published. Super Admin sees your note and reruns extraction.</p>}
        <Field label={final === 'publish' ? 'Note (optional)' : 'Why it is going back'}><textarea className="input" rows="3" value={note} onChange={e => setNote(e.target.value)} /></Field></Modal>}
    </div>
  )
}
