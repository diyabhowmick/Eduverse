import DemoJourneys from './DemoJourneys'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, auth } from '../../../api'
import { Icon, MathText, plural } from '../../../ui'
import { Universe as Flat } from './engine'
import { Universe3D } from './engine3d'
import '../../../universe.css'

/* My universe: every important idea the learner has shown they understand, lit as a star on one map shared by
   every learner (spec: EduVerse Knowledge Universe). The graph comes cached by version; only the learner's states
   are fetched each visit. Stars lit since the last visit play the landing animation once. */

const GRAPH_KEY = 'ev:ugraph'
const STATE_LABEL = { unseen: 'Not yet', seen: 'Seen', learning: 'Learning', understood: 'Understood', strong: 'Strong', fading: 'Fading: review it' }
const LINK_LABEL = {
  'prereq:in': 'Learn first', 'prereq:out': 'Leads to', 'builds_on:in': 'Builds on', 'builds_on:out': 'Grows into',
  'applies_in:in': 'Uses', 'applies_in:out': 'Used in', 'part_of:in': 'Inside it', 'part_of:out': 'Part of',
  'related:in': 'Related', 'related:out': 'Related', 'contrasts:in': 'Often confused with', 'contrasts:out': 'Often confused with',
}

async function loadGraph() {
  let cached = null
  try { cached = JSON.parse(localStorage.getItem(GRAPH_KEY) || 'null') } catch { /* */ }
  const headers = { Authorization: 'Bearer ' + auth.token }
  if (cached?.version) headers['If-None-Match'] = `"u${cached.version}"`
  try {
    const r = await fetch('/api/universe/graph', { headers })
    if (r.status === 304 && cached) return cached
    if (!r.ok) throw new Error()
    const g = await r.json()
    try { localStorage.setItem(GRAPH_KEY, JSON.stringify(g)) } catch { /* storage full: draw from memory */ }
    return g
  } catch {
    if (cached) return cached          // offline: the map still opens
    return api('/api/universe/graph')
  }
}

export default function UniversePage() {
  const cv = useRef(null), eng = useRef(null)
  const [graph, setGraph] = useState(null), [view, setView] = useState(null), [err, setErr] = useState('')
  const [pick, setPick] = useState(null), [news, setNews] = useState(0), [hud, setHud] = useState(null)
  const [flash, setFlash] = useState(null), [finale, setFinale] = useState(null)   // demo journeys: why links exist, and the end card
  const flashT = useRef(0)
  const reduced = useMemo(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches, [])
  const uid = auth.user()?.id

  useEffect(() => {
    let live = true
    Promise.all([loadGraph(), api('/api/universe/me')]).then(([g, v]) => { if (live) { setGraph(g); setView(v) } }).catch(e => live && setErr(e.message))
    return () => { live = false }
  }, [])

  useEffect(() => {
    if (!graph || !view || !cv.current || !graph.concepts.length) return
    const font = getComputedStyle(document.body).fontFamily
    // 3D where WebGL works; the flat Canvas map otherwise, or with ?flat in the address
    const Engine = Universe3D.supported() && !/[?&]flat\b/.test(location.search) ? Universe3D : Flat
    let e
    try { e = new Engine(cv.current, { graph, reduced, font, onPick: id => setPick(id) }) }
    catch { e = new Flat(cv.current, { graph, reduced, font, onPick: id => setPick(id) }) }
    e.setStates(view)
    eng.current = e
    // stars lit since the last visit land one after another; a first visit shows the three most recent
    const key = `ev:uv:seen:${uid}`
    let last = null
    try { last = localStorage.getItem(key) } catch { /* */ }
    const lit = view.states.filter(s => s.lit && (s.s === 2 || s.s === 3)).sort((a, b) => a.lit.localeCompare(b.lit))
    const fresh = (last ? lit.filter(s => s.lit > last) : lit.slice(-3)).slice(-6)
    if (fresh.length) {
      setNews(last ? fresh.length : 0)
      setTimeout(() => e.playLandings(fresh.map(s => ({ id: s.id }))), 900)
    }
    try { localStorage.setItem(key, new Date().toISOString()) } catch { /* */ }
    return () => { e.destroy(); eng.current = null }
  }, [graph, view])

  const domains = graph?.domains || []
  const litBy = useMemo(() => {
    if (!graph || !view) return {}
    const area = Object.fromEntries(graph.areas.map(a => [a.id, a.d])), dom = Object.fromEntries(graph.concepts.map(c => [c.id, area[c.a]]))
    const out = {}
    for (const s of view.states) if (s.s === 2 || s.s === 3) out[dom[s.id]] = (out[dom[s.id]] || 0) + 1
    return out
  }, [graph, view])
  // a demo journey step: new states straight into the running map (no rebuild), then the star lands with its links
  async function journeyStep(st) {
    const v = await api('/api/universe/me')
    eng.current?.setStates(v); setHud(v); setFinale(null)
    clearTimeout(flashT.current)
    if (!st?.concept_id) { setFlash(null); return }
    const links = st.new_links || [], cross = links.find(l => l.cross)
    if (cross) {
      // the big moment: pull back to show both subjects, say it, then fly into the new star
      eng.current?.fit(); setFlash({ cross, links })
      setTimeout(() => eng.current?.playLandings([{ id: st.concept_id }]), 900)
      flashT.current = setTimeout(() => { eng.current?.focusStar(st.concept_id); setFlash({ links }) ; flashT.current = setTimeout(() => setFlash(null), 3000) }, 4200)
    } else {
      eng.current?.focusStar(st.concept_id); setTimeout(() => eng.current?.playLandings([{ id: st.concept_id }]), 500)
      setFlash(links.length ? { links } : null)
      flashT.current = setTimeout(() => setFlash(null), links.length ? 4000 : 0)
    }
  }
  const shown = hud || view
  const hereName = view?.here && graph?.concepts.find(c => c.id === view.here)?.n

  if (err) return <div className="uv-wrap"><div className="uv-empty"><h2>The map could not open</h2><p>{err}</p></div></div>
  if (graph && !graph.concepts.length) return <div className="uv-wrap"><div className="uv-empty">
    <h2>Your universe is getting ready</h2><p>It opens once the first textbook's ideas are approved by a reviewer. Keep reading: everything you understand now will light up here.</p>
    <Link className="btn" to="/student/books">My books</Link></div></div>

  return <div className="uv-wrap">
    <canvas ref={cv} className="uv-canvas" aria-label="Your knowledge universe: a star map of every idea you understand" role="img" />
    {!view && <div className="uv-loading">Opening your universe</div>}
    {view && <>
      <div className="uv-hud">
        <div className="uv-count"><b>{shown.ideas_understood}</b><span>{shown.ideas_understood === 1 ? 'idea understood' : 'ideas understood'}</span></div>
        <p className="uv-line">Today you don't know what you know. Here, you do.</p>
        <div className="uv-actions">
          {view.fading > 0 && <Link className="uv-chip warn" to="/student/revise"><Icon n="repeat" s={14} />{plural(view.fading, 'star')} fading: review</Link>}
          {hereName && <button className="uv-chip here" onClick={() => eng.current?.focusStar(view.here)}><i />You are here: {hereName}</button>}
          {news > 0 && <span className="uv-chip new">{plural(news, 'new star')} since last time</span>}
        </div>
      </div>
      <nav className="uv-galaxies" aria-label="Galaxies">
        <button onClick={() => eng.current?.fit()}>All</button>
        {domains.map(d => <button key={d.id} onClick={() => eng.current?.focusDomain(d.id)}><i style={{ background: d.colour }} />{d.name}{litBy[d.id] ? <em>{litBy[d.id]}</em> : null}</button>)}
      </nav>
      <div className="uv-zoom">
        <button aria-label="Zoom in" onClick={() => eng.current?.zoomAt(1.4)}><Icon n="plus" s={16} /></button>
        <button aria-label="Zoom out" onClick={() => eng.current?.zoomAt(1 / 1.4)}><span aria-hidden="true">−</span></button>
        <button aria-label="Show everything" onClick={() => eng.current?.fit()}><Icon n="grid" s={15} /></button>
      </div>
      <div className="uv-legend" aria-hidden="true">
        <span><i className="l-lit" />Understood</span><span><i className="l-strong" />Strong</span><span><i className="l-learn" />Learning</span>
        <span><i className="l-fade" />Fading</span><span><i className="l-none" />Not yet</span>
      </div>
    </>}
    {view && <DemoJourneys onStep={journeyStep} onDone={x => { setFlash(null); eng.current?.fit(); setFinale(x) }} />}
    {flash?.cross && <div className="uv-cross" role="status"><div className="k">New link across subjects</div>
      <h2>Your {flash.cross.other_subject} just helped you in {flash.cross.subject}</h2>
      <p><b>{flash.cross.from_name}</b> → <b>{flash.cross.to_name}</b>{flash.cross.why ? `: ${flash.cross.why}` : ''}</p></div>}
    {flash && !flash.cross && flash.links?.length > 0 && <div className="uv-why" role="status">{flash.links.slice(0, 4).map((l, i) =>
      <div key={i} style={{ animationDelay: i * 0.35 + 's' }}><b>{l.from_name}</b><span>→</span><b>{l.to_name}</b>{l.why && <em>{l.why}</em>}</div>)}</div>}
    {finale && <div className="uv-finale" role="dialog" aria-label="Journey complete"><div className="k">Journey complete</div><h2>{finale.title}</h2>
      <div className="uv-fin-n"><span><b>{finale.ideas}</b>ideas understood</span><span><b>{finale.links}</b>links made</span></div>
      <p>{finale.steps.map(x => x.name).join(' → ')}</p>
      <div className="uv-fin-acts"><button className="btn primary" onClick={() => setFinale(null)}>See my universe</button>
        <button className="btn ghost" onClick={() => { setFinale(null); dispatchEvent(new CustomEvent('ev:journey-reset', { detail: finale.key })) }}>Play again</button></div></div>}
    {pick && <StarPanel id={pick} onClose={() => { setPick(null); eng.current?.select(null) }} onGo={id => { setPick(id); eng.current?.select(id); eng.current?.focusStar(id) }} />}
  </div>
}

function StarPanel({ id, onClose, onGo }) {
  const [d, setD] = useState(null), [err, setErr] = useState('')
  const nav = useNavigate()
  useEffect(() => { setD(null); setErr(''); api(`/api/universe/concepts/${id}`).then(setD).catch(e => setErr(e.message)) }, [id])
  useEffect(() => { const f = e => e.key === 'Escape' && onClose(); addEventListener('keydown', f); return () => removeEventListener('keydown', f) }, [onClose])
  const groups = useMemo(() => {
    const g = {}
    for (const l of d?.links || []) { const k = LINK_LABEL[`${l.type}:${l.out ? 'out' : 'in'}`]; (g[k] = g[k] || []).push(l) }
    return Object.entries(g)
  }, [d])
  const readable = d?.occurrences.find(o => o.readable)
  return <aside className="uv-panel" aria-label="Star">
    <button className="uv-x" onClick={onClose} aria-label="Close"><Icon n="x" s={16} /></button>
    {err && <p className="muted">{err}</p>}
    {!d && !err && <p className="muted">Loading</p>}
    {d && <>
      <div className="uv-kicker" style={{ color: d.colour }}>{d.domain} · {d.area}{d.tier === 'major' ? ' · core idea' : ''}</div>
      <h2>{d.name}</h2>
      <div className={'uv-state s-' + d.state}><b>{STATE_LABEL[d.state]}</b>
        {d.state !== 'unseen' && <span className="uv-bar"><i style={{ width: Math.round(d.mastery * 100) + '%' }} /></span>}</div>
      {d.next_review && (d.state === 'understood' || d.state === 'strong' || d.state === 'fading') &&
        <p className="uv-small">{d.state === 'fading' ? 'Due for a quick review now' : 'Next review ' + new Date(d.next_review).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</p>}
      {d.bridge && <p className="uv-bridge"><span aria-hidden="true">✦</span>{d.bridge}</p>}
      {d.summary && <p className="uv-sum">{d.summary}</p>}
      {d.needs_checks && d.state !== 'understood' && <p className="uv-small">This idea lights once its check questions are ready.</p>}
      {readable && <div className="uv-cta">
        <button className="btn primary" onClick={() => nav(`/student/read/${readable.book_id}?ch=${readable.chapter}&sec=${readable.section}`)}><Icon n="book" s={15} />Read it</button>
        <button className="btn" onClick={() => nav(`/student/test/${readable.book_id}/${readable.chapter}`)}><Icon n="check" s={15} />Check yourself</button>
      </div>}
      {d.occurrences.length > 0 && <section><h3>Where it is taught</h3><ul className="uv-list">
        {d.occurrences.map((o, i) => <li key={i}>{o.readable
          ? <Link to={`/student/read/${o.book_id}?ch=${o.chapter}&sec=${o.section}`}>{o.book}, Class {o.grade}</Link> : <span>{o.book}, Class {o.grade}</span>}
          <small>Unit {o.chapter} · {o.section_title}{o.pages[0] ? ` · page ${o.pages[0]}${o.pages[1] > o.pages[0] ? ' to ' + o.pages[1] : ''}` : ''}</small></li>)}</ul></section>}
      {groups.length > 0 && <section><h3>Connections</h3>{groups.map(([k, ls]) => <div key={k} className="uv-links"><span>{k}</span>
        {ls.map(l => <button key={l.id + k} className="uv-pill" onClick={() => onGo(l.id)} title={l.reason}>{l.name}</button>)}</div>)}</section>}
      {d.moons.length > 0 && <section><h3>Inside this idea</h3><ul className="uv-moons">
        {d.moons.slice(0, 12).map((m, i) => <li key={i}><em>{m.kind}</em>{m.kind === 'formula' ? <MathText text={`$${m.body}$`} /> : <span>{m.body}</span>}</li>)}</ul></section>}
      <StarNotes id={d.id} notes={d.star_notes} bookNotes={d.notes} />
    </>}
  </aside>
}

// My notes and videos on a star: private, kept with the idea rather than one page, so they follow it across books.
function StarNotes({ id, notes, bookNotes }) {
  const [list, setList] = useState(notes), [mode, setMode] = useState(null), [f, setF] = useState({ body: '', url: '', title: '', transcript: '' })
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false), [openT, setOpenT] = useState(null)
  useEffect(() => setList(notes), [notes])
  async function save() {
    setBusy(true); setErr('')
    try { const n = await api(`/api/universe/concepts/${id}/notes`, { method: 'POST', body: { kind: mode, ...f } }); setList(l => [n, ...l]); setMode(null); setF({ body: '', url: '', title: '', transcript: '' }) }
    catch (e) { setErr(e.message) } finally { setBusy(false) }
  }
  async function del(n) { try { await api(`/api/universe/notes/${n.id}`, { method: 'DELETE' }); setList(l => l.filter(x => x.id !== n.id)) } catch (e) { setErr(e.message) } }
  const bind = k => ({ value: f[k], onChange: e => setF(x => ({ ...x, [k]: e.target.value })) })
  return <section><h3>My notes and videos</h3>
    {!mode && <div className="uv-cta" style={{ marginTop: 0 }}><button className="btn" onClick={() => setMode('text')}><Icon n="note" s={15} />Add a note</button>
      <button className="btn" onClick={() => setMode('video')}><Icon n="play" s={14} />Add a video</button></div>}
    {mode && <div className="uv-form">
      {mode === 'video' && <><input className="uv-in" placeholder="Video link, https://..." {...bind('url')} autoFocus /><input className="uv-in" placeholder="Title (optional)" {...bind('title')} /></>}
      <textarea className="uv-in" rows={mode === 'text' ? 4 : 2} placeholder={mode === 'text' ? 'What you understood, in your own words' : 'Why this video helps (optional)'} {...bind('body')} autoFocus={mode === 'text'} />
      {mode === 'video' && <textarea className="uv-in" rows={3} placeholder="Transcript (optional): paste it to keep it with the video" {...bind('transcript')} />}
      {err && <p className="uv-small" style={{ color: '#F6A5A0' }}>{err}</p>}
      <div className="uv-cta" style={{ marginTop: 4 }}><button className="btn primary" disabled={busy} onClick={save}>Save</button><button className="btn" onClick={() => { setMode(null); setErr('') }}>Cancel</button></div>
    </div>}
    {(list.length > 0 || bookNotes.length > 0) && <ul className="uv-moons" style={{ marginTop: 10 }}>
      {list.map(n => <li key={'s' + n.id}><em>{n.kind === 'video' ? 'video' : 'my note'}</em>
        {n.kind === 'video' ? <span><a className="uv-video" href={n.url} target="_blank" rel="noopener noreferrer">{n.title || n.url.replace(/^https?:\/\//, '').slice(0, 48)}</a>
          {n.body && <><br />{n.body}</>}
          {n.transcript && <><br /><button className="uv-linkbtn" onClick={() => setOpenT(openT === n.id ? null : n.id)}>{openT === n.id ? 'Hide transcript' : 'Transcript'}</button>
            {openT === n.id && <span className="uv-transcript">{n.transcript}</span>}</>}</span> : <span>{n.body}</span>}
        <button className="uv-del" onClick={() => del(n)} aria-label="Delete"><Icon n="trash" s={13} /></button></li>)}
      {bookNotes.map(n => <li key={'b' + n.id}><em>{n.kind === 'voice' ? 'voice note in the book' : 'note in the book'}</em><span>{n.text || n.quote || n.transcript}</span></li>)}
    </ul>}
  </section>
}
