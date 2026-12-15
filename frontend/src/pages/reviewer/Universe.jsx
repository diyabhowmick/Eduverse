import { useEffect, useMemo, useState } from 'react'
import { api } from '../../api'
import { Page, Tag, Sheet, Icon, Switch, useToast, ask } from '../../ui'
import '../../universe.css'
import { moment } from '../../EddieMoment'

/* Knowledge Universe review (spec section 10, step 8). A book's proposed stars, moons and links, chapter by chapter,
   with a mini map. Nothing reaches a learner until it is approved here and a version is published. */

const TYPES = ['prereq', 'builds_on', 'applies_in', 'part_of', 'related', 'contrasts']
// the link read as a sentence: src VERB dst
const TYPE_LABEL = { prereq: 'comes before', builds_on: 'grows into', applies_in: 'is used in', part_of: 'is part of', related: 'is related to', contrasts: 'is often confused with' }
const STATUS_TONE = { approved: 'ok', draft: 'warn', rejected: 'bad', moon: '', retired: '' }

export default function UniverseReview() {
  const toast = useToast()
  const [books, setBooks] = useState(null), [sel, setSel] = useState(null), [map, setMap] = useState(null)
  const [st, setSt] = useState(null), [open, setOpen] = useState(null), [busy, setBusy] = useState(false), [note, setNote] = useState('')
  const loadBooks = () => api('/api/universe/review/books').then(b => { setBooks(b); if (!sel && b.length) setSel(b[0].id) })
  const loadStatus = () => api('/api/universe/review/status').then(setSt)
  const loadMap = (id = sel) => id && api(`/api/universe/review/books/${id}`).then(setMap).catch(e => toast(e.message, true))
  useEffect(() => { loadBooks(); loadStatus() }, [])
  useEffect(() => { setMap(null); loadMap() }, [sel])
  const book = books?.find(b => b.id === sel)
  const running = book?.run?.status === 'running'
  useEffect(() => {
    if (!running) return
    const t = setInterval(() => { loadBooks().then(() => {}); }, 1500)
    return () => clearInterval(t)
  }, [running])
  useEffect(() => { if (book?.run?.status === 'done') { loadMap(); loadStatus() } }, [book?.run?.status, book?.run?.id])

  const refresh = () => Promise.all([loadMap(), loadStatus(), loadBooks()])
  async function extract(rules) {
    setBusy(true)
    try { await api(`/api/universe/review/books/${sel}/extract`, { method: 'POST', body: { rules_only: rules } }); await loadBooks() }
    catch (e) { toast(e.message, true) } finally { setBusy(false) }
  }
  async function approveAll() {
    if (!await ask('Approve every draft star, moon and link this book proposed? Links that would make a cycle stay as drafts.', { yes: 'Approve all' })) return
    const r = await api(`/api/universe/review/books/${sel}/approve_all`, { method: 'POST' })
    toast(`Approved ${r.concepts} stars, ${r.moons} moons, ${r.links} links${r.cycle_skipped ? `; ${r.cycle_skipped} links left as drafts (cycle)` : ''}`)
    if (r.concepts || r.moons || r.links) moment('batch-approved')
    refresh()
  }
  async function publish() {
    setBusy(true)
    try {
      const r = await api('/api/universe/review/publish', { method: 'POST', body: { note } })
      toast(`Published version ${r.version}: ${r.concepts} stars and ${r.edges} links changed, ${r.placed} placed on the map`)
      setNote(''); refresh()
    } catch (e) { toast(e.message, true) } finally { setBusy(false) }
  }
  const act = async (id, action, value) => {
    try { await api(`/api/universe/review/concepts/${id}`, { method: 'POST', body: { action, value } }); refresh() } catch (e) { toast(e.message, true) }
  }
  const pending = st ? st.concepts + st.edges : 0

  return <Page title="Knowledge Universe" sub="Stars, moons and links proposed from each book. Approve them, then publish a version for learners.">
    {st && <div className="ur-top">
      <span>Graph version <b>{st.version}</b></span><span className="muted">·</span>
      <span><b>{st.published_stars}</b> stars on the map</span><span className="muted">·</span>
      <span><b>{st.drafts}</b> draft stars, <b>{st.draft_edges}</b> draft links</span>
      {st.cycles.length > 0 && <Tag s="bad">{st.cycles.length} link cycle{st.cycles.length > 1 ? 's' : ''}: {st.cycles[0].join(' → ')}</Tag>}
      <span className="sp" />
      <input className="input" style={{ width: 220 }} placeholder="Note for this version" value={note} onChange={e => setNote(e.target.value)} />
      <button className="btn primary" disabled={busy || !pending} onClick={publish} title={pending ? '' : 'Nothing approved since the last version'}>
        Publish{pending ? ` ${pending} change${pending > 1 ? 's' : ''}` : ''}</button>
    </div>}
    <div className="ur-grid">
      <div className="ur-books">
        {!books && <p className="muted">Loading</p>}
        {books?.length === 0 && <p className="muted">No extracted textbooks yet.</p>}
        {books?.map(b => <button key={b.id} className={'ur-book' + (b.id === sel ? ' on' : '')} onClick={() => setSel(b.id)}>
          <b>{b.title || 'Untitled book'}</b>
          <small>{[b.subject, b.grade && 'Class ' + b.grade, b.board].filter(Boolean).join(' · ')} · <Tag s={b.status} /></small>
          <small>{b.run ? (b.run.status === 'running' ? `Finding concepts: ${b.run.progress || 'starting'}` : b.run.status === 'failed' ? 'Last run failed' :
            `${b.stars} stars · ${b.drafts} waiting · ${b.run.mode === 'llm' ? 'model' : 'book headings'}`) : 'Not read for concepts yet'}</small>
        </button>)}
      </div>
      <div>
        {book && <div className="ur-top" style={{ marginBottom: 12 }}>
          <b>{book.title}</b><span className="muted" style={{ textTransform: 'capitalize' }}>{book.galaxy} galaxy</span><span className="sp" />
          <button className="btn" disabled={busy || running} onClick={() => extract(false)} title="Uses the AI model set in AI settings; falls back to the book's own headings">
            <Icon n="ai" s={15} />{book.run ? 'Find concepts again' : 'Find concepts'}</button>
          <button className="btn" disabled={busy || running} onClick={() => extract(true)} title="No model: the book's section headings and important words">Book headings only</button>
          <button className="btn primary" disabled={!book.drafts} onClick={approveAll}>Approve all</button>
        </div>}
        {book?.run?.status === 'failed' && <div className="err">{book.run.error}</div>}
        {running && <p className="muted">Reading the book: {book.run.progress}</p>}
        {map && <BookMap map={map} onOpen={setOpen} act={act} />}
      </div>
    </div>
    {open && <ConceptSheet id={open} onClose={() => setOpen(null)} onChanged={refresh} />}
  </Page>
}

function BookMap({ map, onOpen, act }) {
  const all = useMemo(() => {
    const m = {}
    for (const ch of map.chapters) for (const s of ch.sections) for (const c of s.concepts) m[c.id] = { ...c, ch: ch.number }
    for (const c of map.outside) m[c.id] = { ...c, outside: true }
    return m
  }, [map])
  const flags = map.flags || []
  return <>
    {flags.length > 0 && <ul className="ur-flags">{flags.map((f, i) => <li key={i}>Unit {f.chapter} {f.title}: {f.what}. Check it, or note why it breaks the budget.</li>)}</ul>}
    <MiniMap sections={map.chapters.flatMap(ch => ch.sections)} nodes={Object.values(all)} edges={map.edges} colour={map.galaxy?.colour || '#2FBF8F'} onOpen={onOpen} />
    {map.chapters.map(ch => <div key={ch.number} className="ur-chap"><h3>Unit {ch.number}: {ch.title}</h3>
      {ch.sections.map(s => <div key={s.id} className="ur-sec"><div>{s.number} {s.title}</div>
        <div className="ur-cards">{s.concepts.length === 0 && <span className="muted">No concepts proposed</span>}
          {s.concepts.map(c => <div key={c.id} className={'ur-card ' + c.status}>
            <div className="nm"><span className={'ur-tier ' + c.tier}>{c.tier}</span><button onClick={() => onOpen(c.id)}>{c.name}</button></div>
            <div className="meta"><Tag s={STATUS_TONE[c.status]}>{c.status}</Tag><span>{c.area}</span><span>score {c.score}</span><span>{c.items} moons</span>
              <span title="Approved check questions that test it">{c.checks} checks</span>{c.origin === 'curated' && <span>curated</span>}{c.published && <span>on the map</span>}</div>
            <div className="acts">
              {c.status !== 'approved' && c.status !== 'retired' && <button className="btn" onClick={() => act(c.id, 'approve')}>Approve</button>}
              {c.status === 'draft' && <button className="btn" onClick={() => act(c.id, 'reject')}>Reject</button>}
              {c.status === 'moon' && <button className="btn" onClick={() => act(c.id, 'restore')}>Make it a star</button>}
              {(c.status === 'draft' || c.status === 'approved') && <button className="btn" onClick={() => act(c.id, 'tier', c.tier === 'major' ? 'sub' : 'major')}>Make {c.tier === 'major' ? 'sub' : 'major'}</button>}
              <button className="btn" onClick={() => onOpen(c.id)}>Open</button>
            </div>
          </div>)}</div></div>)}</div>)}
  </>
}

// The book's stars laid out in reading order: one column per section, stars from elsewhere (other books, the starter
// registry) in the last column. Draft links are dashed; "used in" links are gold.
function MiniMap({ sections, nodes, edges, colour, onOpen }) {
  const { pos, W, H, heads } = useMemo(() => {
    const cols = [], seen = new Set()
    for (const s of sections) {
      const here = s.concepts.filter(c => !seen.has(c.id)); here.forEach(c => seen.add(c.id))
      if (here.length) cols.push({ title: s.number, ids: here.map(c => c.id) })
    }
    const outside = nodes.filter(n => n.outside).map(n => n.id)
    if (outside.length) cols.push({ title: 'Elsewhere', ids: outside })
    const CW = 150, RH = 34, rows = Math.max(1, ...cols.map(c => c.ids.length))
    const pos = {}
    cols.forEach((c, x) => c.ids.forEach((id, y) => { pos[id] = [24 + x * CW, 48 + y * RH + (x % 2) * 12] }))
    return { pos, W: Math.max(600, 24 + cols.length * CW + 20), H: 48 + rows * RH + 28, heads: cols.map((c, x) => [24 + x * CW, c.title]) }
  }, [sections, nodes])
  const byId = Object.fromEntries(nodes.map(n => [n.id, n]))
  if (!nodes.length) return null
  return <div style={{ overflowX: 'auto', borderRadius: 14, background: '#05060A', marginBottom: 14 }}>
    <svg className="ur-mini" style={{ width: W, height: H, margin: 0 }} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Mini map of this book's stars">
      <defs><marker id="ur-arrow" viewBox="0 0 10 10" refX="14" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="rgba(237,239,244,.6)" /></marker></defs>
      {heads.map(([x, t]) => <text key={x} x={x - 4} y={24} opacity={0.5} style={{ fontSize: 10, letterSpacing: '.5px' }}>{t}</text>)}
      {edges.map(e => pos[e.src] && pos[e.dst] && <line key={e.id} x1={pos[e.src][0]} y1={pos[e.src][1]} x2={pos[e.dst][0]} y2={pos[e.dst][1]}
        stroke={e.type === 'applies_in' ? '#F5C445' : 'rgba(237,239,244,.38)'} strokeWidth={e.status === 'approved' ? 1.3 : 1} strokeDasharray={e.status === 'draft' ? '4 4' : ''}
        markerEnd={['prereq', 'builds_on', 'applies_in', 'part_of'].includes(e.type) ? 'url(#ur-arrow)' : ''}><title>{byId[e.src]?.name} {TYPE_LABEL[e.type]} {byId[e.dst]?.name}{e.reason ? `: ${e.reason}` : ''}</title></line>)}
      {nodes.map(n => pos[n.id] && <g key={n.id} transform={`translate(${pos[n.id][0]},${pos[n.id][1]})`} style={{ cursor: 'pointer' }} onClick={() => onOpen(n.id)}>
        <circle r={n.tier === 'major' ? 6.5 : 4.2} fill={n.outside ? 'rgba(237,239,244,.4)' : colour} stroke="#fff" strokeWidth={n.status === 'draft' ? 1.2 : 0} strokeDasharray={n.status === 'draft' ? '2 2' : ''} opacity={n.status === 'moon' || n.status === 'rejected' ? 0.3 : 1} />
        <text x={10} y={4} opacity={n.outside ? 0.6 : 0.95}>{n.name.length > 18 ? n.name.slice(0, 17) + '…' : n.name}</text></g>)}
    </svg></div>
}

function ConceptSheet({ id, onClose, onChanged }) {
  const toast = useToast()
  const [c, setC] = useState(null), [areas, setAreas] = useState([]), [name, setName] = useState(''), [sum, setSum] = useState(''), [noteTxt, setNoteTxt] = useState('')
  const [q, setQ] = useState(''), [hits, setHits] = useState([]), [ltype, setLtype] = useState('prereq')
  const load = () => api(`/api/universe/review/concepts/${id}`).then(d => { setC(d); setName(d.name); setSum(d.summary || ''); setNoteTxt(d.note || ''); setAreas(d.areas) })
  useEffect(() => { load() }, [id])
  const edges = c?.links || []
  useEffect(() => { if (q.trim().length < 2) { setHits([]); return } const t = setTimeout(() => api(`/api/universe/review/search?q=${encodeURIComponent(q)}`).then(h => setHits(h.filter(x => x.id !== id))), 250); return () => clearTimeout(t) }, [q])
  const act = async (action, value) => { try { await api(`/api/universe/review/concepts/${id}`, { method: 'POST', body: { action, value } }); await load(); onChanged() } catch (e) { toast(e.message, true) } }
  const moon = async (mid, action) => { await api(`/api/universe/review/items/${mid}`, { method: 'POST', body: { action } }); load(); onChanged() }
  const edgeAct = async (eid, action) => { try { await api(`/api/universe/review/edges/${eid}`, { method: 'POST', body: { action } }); await load(); onChanged() } catch (e) { toast(e.message, true) } }
  const addLink = async to => { try { await api('/api/universe/review/edges', { method: 'POST', body: { src: id, dst: to, type: ltype } }); setQ(''); toast('Link added'); await load(); onChanged() } catch (e) { toast(e.message, true) } }
  const merge = async to => { if (!await ask(`Merge "${c.name}" into "${to.name}"? Its name becomes an alias, and its moons, pages, links and every learner's progress move across.`, { yes: 'Merge' })) return; await act('merge', to.id); onClose() }
  if (!c) return <Sheet title="Concept" onClose={onClose}><p className="muted">Loading</p></Sheet>
  return <Sheet title={c.name} onClose={onClose} className="wide">
    <div style={{ display: 'grid', gap: 14 }}>
      <div className="meta" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <Tag s={STATUS_TONE[c.status]}>{c.status}</Tag><span className={'ur-tier ' + c.tier}>{c.tier}</span><span>score {c.score}</span>
        <span className="muted">R {c.signals.R ?? '-'} · C {c.signals.C ?? '-'} · A {c.signals.A ?? '-'}{c.signals.renormalised ? ' (exam and goal data not in yet)' : ''}</span>
        <span>{c.checks} checks</span><span>{c.learners} learners</span>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {c.status !== 'approved' && c.status !== 'retired' && <button className="btn primary" onClick={() => act('approve')}>Approve</button>}
        {c.status === 'draft' && <button className="btn" onClick={() => act('reject')}>Reject</button>}
        {c.status === 'moon' && <button className="btn" onClick={() => act('restore')}>Make it a star</button>}
        {c.status === 'approved' && !c.published && <button className="btn" onClick={() => act('reopen')}>Back to draft</button>}
        <button className="btn" onClick={() => act('tier', c.tier === 'major' ? 'sub' : 'major')}>Make {c.tier === 'major' ? 'sub' : 'major'}</button>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Switch checked={c.core} onChange={v => act('core', v)} label="Chapter core concept" /> Chapter core concept</label>
      </div>
      <div className="field"><label>Name</label><div style={{ display: 'flex', gap: 8 }}><input className="input" style={{ flex: 1, minWidth: 0 }} value={name} onChange={e => setName(e.target.value)} />
        <button className="btn" disabled={name.trim() === c.name} onClick={() => act('rename', name)}>Rename</button></div>
        <span className="hint">Also known as: {c.aliases.join(', ')}</span></div>
      <div className="field"><label>Summary, one line</label><div style={{ display: 'flex', gap: 8 }}><input className="input" style={{ flex: 1, minWidth: 0 }} value={sum} onChange={e => setSum(e.target.value)} />
        <button className="btn" disabled={sum === (c.summary || '')} onClick={() => act('summary', sum)}>Save</button></div></div>
      {!c.published && <div className="field"><label>Constellation</label><select className="input" value={c.area_id} onChange={e => act('area', +e.target.value)}>
        {areas.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>}
      {!c.occurrences.length && <div className="field"><label>Reviewer note</label><div style={{ display: 'flex', gap: 8 }}><input className="input" style={{ flex: 1, minWidth: 0 }} value={noteTxt} onChange={e => setNoteTxt(e.target.value)} placeholder="Needed to publish a concept with no book page" />
        <button className="btn" onClick={() => act('note', noteTxt)}>Save</button></div></div>}
      <section><h3 style={{ margin: '4px 0 8px' }}>Where it is taught</h3>
        {c.occurrences.length ? c.occurrences.map((o, i) => <div key={i} className="muted" style={{ fontSize: 13 }}>{o.book}, Class {o.grade}: Unit {o.chapter} · {o.section_title} · pages {o.pages[0]} to {o.pages[1]} · {o.depth}</div>) : <p className="muted">No book page yet.</p>}</section>
      <section><h3 style={{ margin: '4px 0 8px' }}>Moons ({c.moons.length})</h3><div className="ur-moons">
        {c.moons.map(m => <div key={m.id} className={'ur-moon ' + m.status}><em>{m.kind}</em><span>{m.body}</span>
          {m.status !== 'rejected' ? <button className="btn ghost" onClick={() => moon(m.id, 'reject')} aria-label="Reject moon"><Icon n="x" s={14} /></button>
            : <button className="btn ghost" onClick={() => moon(m.id, 'reopen')}>Undo</button>}</div>)}</div></section>
      <section><h3 style={{ margin: '4px 0 8px' }}>Links</h3><div className="ur-edges">
        {edges.map(e => <div key={e.id} className="ur-edge"><Tag s={STATUS_TONE[e.status]}>{e.status}</Tag>
          <span>{e.src === id ? <>this <b>{TYPE_LABEL[e.type]}</b> {e.other?.name}</> : <>{e.other?.name} <b>{TYPE_LABEL[e.type]}</b> this</>}</span>
          <span className="why" title={e.reason}>{e.reason}</span>
          {e.status !== 'approved' && <button className="btn" onClick={() => edgeAct(e.id, 'approve')}>Approve</button>}
          {e.status !== 'rejected' && <button className="btn ghost" onClick={() => edgeAct(e.id, 'reject')}>Reject</button>}</div>)}
        {!edges.length && <span className="muted">No links yet.</span>}</div></section>
      <section><h3 style={{ margin: '4px 0 8px' }}>Link to, or merge into, another star</h3>
        <div style={{ display: 'flex', gap: 8 }}><select className="input" style={{ width: 160 }} value={ltype} onChange={e => setLtype(e.target.value)}>
          {TYPES.map(t => <option key={t} value={t}>this {TYPE_LABEL[t]}</option>)}</select>
          <input className="input" placeholder="Search stars" value={q} onChange={e => setQ(e.target.value)} /></div>
        {hits.map(h => <div key={h.id} className="ur-edge"><span style={{ flex: 1 }}>{h.name} <span className="muted">· {h.area} · {h.status}</span></span>
          <button className="btn" onClick={() => addLink(h.id)}>Link</button><button className="btn ghost" onClick={() => merge(h)}>Merge into</button></div>)}
      </section>
    </div>
  </Sheet>
}
