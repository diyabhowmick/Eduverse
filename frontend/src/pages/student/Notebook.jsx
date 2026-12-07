import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../../api'
import { Icon, Sheet, MathText, useToast, ask } from '../../ui'
import { NoteCard, Composer, when } from '../../Study'

// Every note, highlight, voice note and saved explanation from every book, private to the learner. A quiet rail of
// filters on the left, the notes on the right.
const KINDS = [['', 'All'], ['note', 'Notes'], ['highlight', 'Highlights'], ['voice', 'Voice'], ['saved', 'Saved']]
const RANGES = [['any', 'Any'], ['7', '7 days'], ['30', '30 days'], ['term', 'Term']]
const iso = d => d.toLocaleDateString('en-CA')   // YYYY-MM-DD, local
const ago = n => { const d = new Date(); d.setDate(d.getDate() - n); return iso(d) }
// Tamil Nadu's three terms begin in June, October and January; "Term" is the one we are in
const termStart = () => { const d = new Date(), m = d.getMonth(); return iso(new Date(d.getFullYear(), m >= 9 ? 9 : m >= 5 ? 5 : 0, 1)) }
const short = s => s ? new Date(s + 'T00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : ''

function DateField({ label, value, empty, max, onChange }) {
  return <label className="nb-date"><span>{value ? (value === iso(new Date()) ? 'today' : short(value)) : empty}</span>
    <input type="date" aria-label={label} value={value} max={max || iso(new Date())} onChange={e => onChange(e.target.value)} /></label>
}

export default function Notebook() {
  const nav = useNavigate(); const toast = useToast()
  const [kind, setKind] = useState(''); const [q, setQ] = useState(''); const [book, setBook] = useState(''); const [tag, setTag] = useState('')
  const [topic, setTopic] = useState(null); const [allTopics, setAllTopics] = useState(false)
  const [range, setRange] = useState('any'); const [since, setSince] = useState(''); const [until, setUntil] = useState('')
  const [data, setData] = useState(null); const [saved, setSaved] = useState(null); const [compose, setCompose] = useState(null); const [making, setMaking] = useState(false)
  const load = () => {
    const f = { q, tag, since, until, kind: kind === 'saved' ? '' : kind, ...(topic ? { book_id: topic.book_id, chapter: topic.chapter ?? '' } : { book_id: book }) }
    const p = new URLSearchParams(Object.entries(f).filter(([, v]) => v !== '' && v != null))
    if (topic) p.set('section', topic.section)   // an empty section is a real filter: the notes in no section
    api('/api/student/study/notes?' + p).then(setData).catch(e => toast(e.message, true))
    const sp = new URLSearchParams(Object.entries({ book_id: topic ? topic.book_id : book, since, until }).filter(([, v]) => v))
    api('/api/student/study/saved?' + sp).then(setSaved).catch(() => {})
  }
  useEffect(() => { const t = setTimeout(load, q ? 250 : 0); return () => clearTimeout(t) }, [q, book, tag, kind, topic, since, until])
  function pickRange(r) {
    setRange(r); setUntil('')
    setSince(r === '7' ? ago(7) : r === '30' ? ago(30) : r === 'term' ? termStart() : '')
  }
  const open = n => nav(`/student/read/${n.book_id}?ch=${n.chapter ?? ''}${n.section ? '&sec=' + encodeURIComponent(n.section) : ''}`)
  async function del(n) { if (!(await ask('Delete this ' + (n.kind === 'voice' ? 'voice note' : n.kind) + '?', { yes: 'Delete', danger: true }))) return
    try { await api('/api/student/study/notes/' + n.id, { method: 'DELETE' }); load() } catch (e) { toast(e.message, true) } }
  async function card(n) { try { await api('/api/student/study/cards/from-note', { method: 'POST', body: { note_id: n.id } }); toast('Added to Revise'); load() } catch (e) { toast(e.message, true) } }
  async function unsave(s) { try { await api('/api/student/study/saved/' + s.id, { method: 'DELETE' }); load() } catch (e) { toast(e.message, true) } }
  async function makeCards() {
    const todo = notes.filter(n => !n.carded); let made = 0
    setMaking(true)
    try { for (const n of todo) { await api('/api/student/study/cards/from-note', { method: 'POST', body: { note_id: n.id } }); made++ } }
    catch (e) { toast(e.message, true) }
    finally { setMaking(false); if (made) toast(made === 1 ? 'Made 1 card. It is in Revise.' : `Made ${made} cards. They are in Revise.`); load() }
  }
  const notes = data?.notes || []
  const qs = (saved || []).filter(s => !q || (s.term + s.text).toLowerCase().includes(q.toLowerCase()))
  const kinds = data?.kinds || {}
  const count = k => k === 'saved' ? qs.length : k ? kinds[k] || 0 : (kinds.note || 0) + (kinds.highlight || 0) + (kinds.voice || 0) + qs.length
  const showSaved = (kind === '' || kind === 'saved') && !tag && !topic
  const items = [...(kind === 'saved' ? [] : notes.map(n => ({ t: 'n', at: n.created_at, n }))),
    ...(showSaved ? qs.map(s => ({ t: 's', at: s.created_at, s })) : [])]
    .sort((a, b) => String(b.at).localeCompare(String(a.at)))
  const topics = data?.topics || []
  const isTopic = t => topic && topic.book_id === t.book_id && topic.chapter === t.chapter && topic.section === t.section
  const uncarded = kind === 'saved' ? 0 : data?.uncarded || 0
  return <div className="page nb">
    <div className="nb-head">
      <h1>Notebook</h1><p>Your notes, highlights and voice notes from every book. Only you can see them.</p>
      <div className="nb-search"><input placeholder="Search notes and transcripts" value={q} onChange={e => setQ(e.target.value)} aria-label="Search notes" /></div>
      <button className="btn primary" onClick={() => setCompose({})}><Icon n="plus" s={16} />New note</button>
    </div>
    <div className="nb-body">
      <aside className="nb-rail" aria-label="Filters">
        <section className="nb-pan">
          <h2 className="nb-cap">Everything</h2>
          {KINDS.map(([k, l]) => <button key={k} type="button" className={'nb-row' + (kind === k ? ' on' : '')} aria-pressed={kind === k} onClick={() => setKind(k)}>
            <i className={'nb-dot k-' + (k || 'all')} />{l}<em>{count(k)}</em></button>)}
        </section>
        <section className="nb-pan">
          <h2 className="nb-cap">When you saved it</h2>
          <div className="nb-seg" role="group" aria-label="When you saved it">{RANGES.map(([r, l]) =>
            <button key={r} type="button" className={range === r ? 'on' : ''} aria-pressed={range === r} onClick={() => pickRange(r)}>{l}</button>)}</div>
          <div className="nb-dates"><DateField label="From" value={since} empty="the start" max={until} onChange={v => { setSince(v); setRange('custom') }} />
            <span>to</span><DateField label="To" value={until || iso(new Date())} empty="today" onChange={v => { setUntil(v === iso(new Date()) ? '' : v); setRange('custom') }} /></div>
        </section>
        {topics.length > 0 && <section className="nb-pan">
          <h2 className="nb-cap">Topics</h2>
          {(allTopics ? topics : topics.slice(0, 3)).map(t => <button key={t.book_id + '/' + t.chapter + '/' + t.section} type="button" className={'nb-row' + (isTopic(t) ? ' on' : '')}
            aria-pressed={!!isTopic(t)} onClick={() => { setBook(''); setTopic(isTopic(t) ? null : t) }}><span className="nb-name">{t.title}</span><em>{t.count}</em></button>)}
          {topics.length > 3 && <button type="button" className="nb-all" onClick={() => setAllTopics(!allTopics)}>{allTopics ? 'Show fewer' : `Show all ${topics.length}`}</button>}
        </section>}
        {data?.books?.length > 0 && <section className="nb-pan">
          <h2 className="nb-cap">Books</h2>
          {data.books.map(b => { const on = !topic && String(book) === String(b.id)
            return <button key={b.id} type="button" className={'nb-row' + (on ? ' on' : '')} aria-pressed={on} onClick={() => { setTopic(null); setBook(on ? '' : b.id) }}>
              <span className="nb-name">{b.title}</span><em>{b.count}</em></button> })}
        </section>}
        {data?.tags?.length > 0 && <section className="nb-pan">
          <h2 className="nb-cap">Your tags</h2>
          <div className="nb-tags">{data.tags.map(t => <button key={t} type="button" className={tag === t ? 'on' : ''} aria-pressed={tag === t} onClick={() => setTag(tag === t ? '' : t)}>#{t}</button>)}</div>
        </section>}
        {uncarded > 0 && <section className="nb-pan nb-cardup">
          <p><b>{uncarded}</b> of these {uncarded === 1 ? 'has' : 'have'} never been turned into a revision card</p>
          <button type="button" className="btn nb-make" disabled={making} onClick={makeCards}>{making ? 'Making cards' : 'Make cards from them'}</button>
        </section>}
      </aside>
      <div className="nb-main">
        {data && !items.length && <div className="card empty nb-empty"><Icon n="note" s={28} /><b>Nothing here yet</b>
          <span>In any book, select words and choose Note, Highlight or Voice. Tap the star on an explanation to save it.</span></div>}
        <div className="nb-grid">{items.map(it => it.t === 'n'
          ? <NoteCard key={'n' + it.n.id} n={it.n} onOpen={open} onDelete={del} onCard={card} onSaved={() => { toast('Saved'); load() }} />
          : <div key={'s' + it.s.id} className="sv-card">
            <div className="sv-where"><b className="k-saved">Saved explanation</b><span>{it.s.path.join(' › ') || it.s.term}</span></div>
            <div className="sv-body"><b>{it.s.term}</b> <MathText text={it.s.text.length > 260 ? it.s.text.slice(0, 260) + '...' : it.s.text} /></div>
            <div className="sv-foot"><span>Saved {when(it.s.created_at)}</span><button type="button" className="linkbtn" onClick={() => unsave(it.s)}>Remove</button>
              {it.s.book_id && <button type="button" className="sv-go" onClick={() => open(it.s)}>Open in the book</button>}</div></div>)}</div>
      </div>
    </div>
    {compose && <Sheet title="New note" onClose={() => setCompose(null)}>
      <Composer at={{ book_id: (topic ? topic.book_id : book) || null }} onCancel={() => setCompose(null)} onSaved={() => { setCompose(null); toast('Saved'); load() }} /></Sheet>}
  </div>
}
