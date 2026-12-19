import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../../api'
import { Icon, Sheet, MathText, useToast, ask } from '../../ui'
import { Composer, Player, Tags } from '../../Study'
import { playVideo } from './Videos'
import '../../notebook.css'

// Every note, highlight, voice note and saved explanation from every book, private to the learner. A quiet rail of
// filters on the left, the notes on the right.
const KINDS = [['', 'All'], ['note', 'Notes'], ['highlight', 'Highlights'], ['voice', 'Voice'], ['saved', 'Saved']]
// Days are Indian days, whatever the device's clock is set to: the API cuts its date window at midnight IST, so the
// "7 days" filter and the This week group count the same days. A day is a 'YYYY-MM-DD' string.
const IST = 'Asia/Kolkata'
const istDay = t => new Date(t).toLocaleDateString('en-CA', { timeZone: IST })
const today = () => istDay(Date.now())
const ago = n => { const d = new Date(today() + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10) }
const short = s => s ? new Date(s + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : ''
// Tamil Nadu's three terms begin in June, October and January; no school stores its own dates, so this is a guess, and
// the button says the date it starts from ("Since 1 Oct") instead of claiming to know the term
const termStart = () => { const [y, m] = today().split('-').map(Number); return `${y}-${m >= 10 ? '10' : m >= 6 ? '06' : '01'}-01` }
const ranges = () => [['any', 'Any'], ['7', '7 days'], ['30', '30 days'], ['term', 'Since ' + short(termStart())]]

const LABEL = { note: 'Note', highlight: 'Highlight', voice: 'Voice', saved: 'Saved' }
const daysAgo = d => { const t = new Date(d + (String(d).endsWith('Z') ? '' : 'Z'))   // stored times are UTC
  return [Math.round((Date.parse(today()) - Date.parse(istDay(t))) / 86400000), t] }
const age = d => { const [n, t] = daysAgo(d); return n < 1 ? 'Today' : n < 2 ? 'Yesterday' : n < 7 ? `${n} days ago` : t.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: IST }) }
const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`
const secNo = n => (n.section || '').match(/-s([\d.]+)$/)?.[1]
const GROUPS = [[7, 'This week'], [30, 'This month'], [Infinity, 'Earlier']]

// One card on the wall: kind and place, the words, the tags, then the age and one action. Everything else (open,
// edit, delete) is behind More, so a short note stays short.
function WallCard({ it, onOpen, onCard, onDelete, onUnsave, onSaved }) {
  const n = it.n, s = it.s, kind = n ? n.kind : 'saved'
  const [more, setMore] = useState(false); const [edit, setEdit] = useState(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState('')
  const where = n ? [n.book, secNo(n) || (n.chapter != null ? 'Unit ' + n.chapter : '')].filter(Boolean).join(' · ') : (s.path.join(' › ') || s.term)
  async function save() {
    setBusy(true); setErr('')
    try { await api('/api/student/study/notes/' + n.id, { method: 'PUT', body: { body: edit.body, tags: edit.tags.split(/[\s,]+/).map(x => x.replace(/^#/, '')).filter(Boolean) } }); setEdit(null); onSaved() }
    catch (e) { setErr(e.message) } finally { setBusy(false) }
  }
  const act = n ? (!n.carded ? ['Make a card', () => onCard(n)] : n.book_id ? ['Open', () => onOpen(n)] : null) : s.book_id ? ['Open', () => onOpen(s)] : null
  const extra = n ? [n.book_id && act?.[0] !== 'Open' && ['Open in the book', () => onOpen(n)], ['Edit', () => { setMore(false); setEdit({ body: n.body || '', tags: (n.tags || []).map(x => '#' + x).join(' ') }) }], ['Delete', () => onDelete(n)]].filter(Boolean)
    : [['Remove', () => onUnsave(s)]]
  return <article className={'ev-card nb-card k-' + kind}>
    <div className="nb-top"><i className={'nb-dot k-' + kind} /><b>{LABEL[kind]}</b><span title={where}>{where}</span></div>
    {n?.video?.title !== undefined && (n.video.id || n.video.list) && <div className="nb-vid"><span className="tag"><Icon n="play" s={12} />From video</span>
      <span className="nb-vid-t" title={n.video.title}>{n.video.title || 'YouTube video'}</span>
      <button type="button" className="nb-act" onClick={() => playVideo(n.video)}>Replay</button></div>}
    {n?.quote && <blockquote className="nb-quote">{n.quote}</blockquote>}
    {n?.kind === 'voice' && <Player id={n.id} secs={n.audio_secs} />}
    {n?.transcript && <p className="nb-trans">{n.transcript}</p>}
    {edit ? <div className="nb-edit">
      <textarea className="input" rows="4" value={edit.body} onChange={e => setEdit({ ...edit, body: e.target.value })} aria-label="Note" autoFocus />
      <input className="input" value={edit.tags} onChange={e => setEdit({ ...edit, tags: e.target.value })} placeholder="Tags, for example #exam" aria-label="Tags" />
      {err && <div className="err">{err}</div>}
      <div className="nb-foot"><button type="button" className="btn sm" onClick={() => setEdit(null)}>Cancel</button>
        <button type="button" className="btn primary sm" disabled={busy} onClick={save}>{busy ? 'Saving' : 'Save'}</button></div></div>
      : n?.body ? <div className="nb-text"><MathText text={n.body} /></div> : null}
    {s && <div className="nb-text"><b>{s.term}</b> <MathText text={s.text.length > 260 ? s.text.slice(0, 260) + '...' : s.text} /></div>}
    {!edit && <Tags tags={n?.tags} />}
    {!edit && <div className="nb-foot">
      <span>{n?.kind === 'voice' ? `${mmss(n.audio_secs || 0)} · ${age(n.created_at)}` : age((n || s).created_at)}</span>
      {act && <button type="button" className="nb-act" onClick={act[1]}>{act[0]}</button>}
      <button type="button" className={'nb-more' + (act ? '' : ' alone')} aria-expanded={more} aria-label="More" onClick={() => setMore(!more)}>⋯</button>
    </div>}
    {more && !edit && <div className="nb-extra">{extra.map(([l, f]) => <button key={l} type="button" onClick={() => { setMore(false); f() }}>{l}</button>)}</div>}
  </article>
}

function DateField({ label, value, empty, max, onChange }) {
  return <label className="nb-date"><span>{value ? (value === today() ? 'today' : short(value)) : empty}</span>
    <input type="date" aria-label={label} value={value} max={max || today()} onChange={e => onChange(e.target.value)} /></label>
}

export default function Notebook() {
  const nav = useNavigate(); const toast = useToast()
  const [kind, setKind] = useState(''); const [q, setQ] = useState(''); const [book, setBook] = useState(''); const [tag, setTag] = useState('')
  const [topic, setTopic] = useState(null); const [allTopics, setAllTopics] = useState(false)
  const [range, setRange] = useState('any'); const [since, setSince] = useState(''); const [until, setUntil] = useState('')
  const [data, setData] = useState(null); const [saved, setSaved] = useState(null); const [compose, setCompose] = useState(null); const [making, setMaking] = useState(false); const [filters, setFilters] = useState(false)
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
    setSince(r === '7' ? ago(6) : r === '30' ? ago(29) : r === 'term' ? termStart() : '')   // 7 days: today and the six before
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
  const todo = notes.filter(n => !n.carded).length   // what Make cards turns into cards: the notes loaded (the API sends up to 300)
  const active = [since || until, topic, book, tag].filter(Boolean).length   // what the phone's Filters button hides
  const groups = GROUPS.map(([d, l], k) => [l, items.filter(it => { const n = daysAgo(it.at)[0]; return n < d && (k === 0 || n >= GROUPS[k - 1][0]) })]).filter(([, g]) => g.length)
  return <div className="page nb ev-page">
    <div className="nb-head">
      <h1>Notebook</h1><p>Your notes, highlights and voice notes from every book. Only you can see them.</p>
      <div className="nb-search"><input placeholder="Search notes and transcripts" value={q} onChange={e => setQ(e.target.value)} aria-label="Search notes" /></div>
      <button type="button" className="ev-btn-red nb-new" onClick={() => setCompose({})}><Icon n="plus" s={16} />New note</button>
    </div>
    {/* the nudge: notes that have never become revision cards. Gone at 0, never "0 notes". */}
    {uncarded > 0 && todo > 0 && <section className="ev-hero nb-banner" aria-label="Notes without revision cards">
      <div className="nb-banner-t">
        <b className="nb-banner-h">{uncarded === 1 ? '1 note has never become a revision card' : `${uncarded} notes have never become revision cards`}</b>
        <span className="nb-banner-m">Turning a note into a card is how it comes back in Revise, just before you forget it.</span>
      </div>
      <button type="button" className="ev-hero-btn nb-banner-btn" disabled={making} onClick={makeCards}>{making ? 'Making cards' : todo === 1 ? 'Make 1 card' : `Make ${todo} cards`}</button>
    </section>}
    <div className="nb-body">
      <aside className={'ev-card nb-rail' + (filters ? ' open' : '')} aria-label="Filters">
        <section className="nb-pan nb-kinds">
          <h2 className="nb-cap">Everything</h2>
          {KINDS.map(([k, l]) => <button key={k} type="button" className={'nb-row' + (kind === k ? ' on' : '')} aria-pressed={kind === k} onClick={() => setKind(k)}>
            <i className={'nb-dot k-' + (k || 'all')} />{l}<em>{count(k)}</em></button>)}
        </section>
        <button type="button" className="nb-filters" aria-expanded={filters} onClick={() => setFilters(!filters)}>
          <span>Filters{active > 0 && <em>{active} on</em>}</span><i className="nb-chev"><Icon n="right" s={16} /></i></button>
        <section className="nb-pan">
          <h2 className="nb-cap">When you saved it</h2>
          <div className="nb-seg" role="group" aria-label="When you saved it">{ranges().map(([r, l]) =>
            <button key={r} type="button" className={range === r ? 'on' : ''} aria-pressed={range === r} onClick={() => pickRange(r)}>{l}</button>)}</div>
          <div className="nb-dates"><DateField label="From" value={since} empty="the start" max={until} onChange={v => { setSince(v); setRange('custom') }} />
            <span>to</span><DateField label="To" value={until || today()} empty="today" onChange={v => { setUntil(v === today() ? '' : v); setRange('custom') }} /></div>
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
      </aside>
      <div className="nb-main">
        {data && !items.length && <div className="card empty nb-empty"><Icon n="note" s={28} /><b>Nothing here yet</b>
          <span>In any book, select words and choose Note, Highlight or Voice. Tap the star on an explanation to save it.</span></div>}
        {groups.map(([label, g], k) => <section key={label} className="nb-group" aria-label={label}>
          <div className="nb-wallhead"><h2>{label}</h2><i />{k === 0 && <span>{items.length} {items.length === 1 ? 'item' : 'items'} · newest first</span>}</div>
          <div className="nb-wall">{g.map(it => <WallCard key={it.t + (it.n || it.s).id} it={it} onOpen={open} onCard={card} onDelete={del} onUnsave={unsave}
            onSaved={() => { toast('Saved'); load() }} />)}</div>
        </section>)}
      </div>
    </div>
    {compose && <Sheet title="New note" onClose={() => setCompose(null)}>
      <Composer at={{ book_id: (topic ? topic.book_id : book) || null }} onCancel={() => setCompose(null)} onSaved={() => { setCompose(null); toast('Saved'); load() }} /></Sheet>}
  </div>
}
