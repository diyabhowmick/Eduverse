import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../../api'
import { openPath } from './common'
import '../../topbar-student.css'

// The student's top bar: a search field and a bell (App.jsx's StudentShell; Layout's tools and topbar).

const glyph = d => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"
  strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={d} /></svg>

/* Search, on Home's bar: what a student can really search today, and nothing that only looks searchable.
   - Their books, by title or subject (the home payload's books, what My Books shows), each opening the book.
   - Every section title in their readable books (study/places: each book's units and sections), each opening the
     reader at that section.
   - Their own notes, through the search the Notebook uses (study/notes?q=: a note's text, a highlight's quote, a voice
     note's transcript), each opening where it was made in the book, as the Notebook does; a note made nowhere in a
     book opens the Notebook.
   The books and sections load once, when the field is first used; notes are asked for as the student types. */
const MAX = { book: 5, section: 6, note: 5 }
const GROUP = { book: 'Books', section: 'Sections', note: 'Notes' }
const KIND = { note: 'Note', highlight: 'Highlight', voice: 'Voice note' }
const find = (text, t) => String(text || '').toLowerCase().indexOf(t)
// the matched part of a label in bold
const Hit = ({ text, t }) => { const i = find(text, t); return i < 0 ? text : <>{text.slice(0, i)}<b>{text.slice(i, i + t.length)}</b>{text.slice(i + t.length)}</> }
// a note's text cut to the words around the match
const snippet = (text, t) => { const s = String(text || '').replace(/\s+/g, ' ').trim(), i = find(s, t)
  if (s.length <= 70) return s; const a = Math.max(0, i - 25); return (a ? '\u2026' : '') + s.slice(a, a + 70) + (a + 70 < s.length ? '\u2026' : '') }

export function TopSearch() {
  const go = useNavigate()
  const [q, setQ] = useState(''), [open, setOpen] = useState(false), [hi, setHi] = useState(0)
  const [src, setSrc] = useState(null)                       // { books, places } once loaded
  const [notes, setNotes] = useState({ t: null, list: [] })  // the notes found for the term t
  const box = useRef(null), inp = useRef(null), loading = useRef(false)
  const t = q.trim().toLowerCase()
  function load() {
    if (src || loading.current) return
    loading.current = true
    Promise.all([api('/api/student/home'), api('/api/student/study/places')])
      .then(([h, p]) => setSrc({ books: h.books || [], places: p.books || [] }))
      .catch(() => { loading.current = false; setSrc({ books: [], places: [] }) })
  }
  useEffect(() => {
    if (!t) return
    let live = true
    const x = setTimeout(() => api('/api/student/study/notes?limit=' + MAX.note + '&q=' + encodeURIComponent(t))
      .then(r => live && setNotes({ t, list: r.notes || [] })).catch(() => live && setNotes({ t, list: [] })), 200)
    return () => { live = false; clearTimeout(x) }
  }, [t])
  useEffect(() => {
    if (!open) return
    const away = e => { if (!box.current?.contains(e.target)) setOpen(false) }
    document.addEventListener('pointerdown', away); return () => document.removeEventListener('pointerdown', away)
  }, [open])
  const results = useMemo(() => {
    if (!t || !src) return []
    const books = src.books.filter(b => find(b.title, t) >= 0 || find(b.subject, t) >= 0).slice(0, MAX.book).map(b => ({ kind: 'book', key: 'b' + b.id,
      label: b.title, sub: b.track === 'exam' ? 'Exam pack' : !b.readable ? 'Being prepared' : b.progress ? b.progress + '% read' : 'Not started',
      to: b.readable && b.owned ? openPath(b) : '/student/books' }))
    const sections = []
    for (const b of src.places) for (const ch of b.chapters || []) for (const sec of ch.sections || []) {
      if (sections.length < MAX.section && find(sec.title, t) >= 0) sections.push({ kind: 'section', key: 's' + b.book_id + sec.id, label: sec.title,
        sub: `${b.title} \u00b7 Unit ${ch.number}`, to: `/student/read/${b.book_id}?ch=${ch.number}&sec=${encodeURIComponent(sec.id)}` })
    }
    const found = notes.t === t ? notes.list.map(n => ({ kind: 'note', key: 'n' + n.id, label: snippet(n.body || n.quote || n.transcript, t) || KIND[n.kind] || 'Note',
      sub: [KIND[n.kind] || 'Note', n.book].filter(Boolean).join(' \u00b7 '),
      to: n.book_id ? `/student/read/${n.book_id}?ch=${n.chapter ?? ''}${n.section ? '&sec=' + encodeURIComponent(n.section) : ''}` : '/student/notebook' })) : []
    return [...books, ...sections, ...found]
  }, [t, src, notes])
  useEffect(() => setHi(0), [t])
  const busy = !!t && (!src || notes.t !== t)
  const shown = open && !!t
  function pick(r) { setOpen(false); setQ(''); inp.current?.blur(); go(r.to) }
  function key(e) {
    if (e.key === 'Escape') { if (shown) { e.preventDefault(); setOpen(false) } return }
    if (!shown && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { setOpen(true); return }
    if (!results.length) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setHi(i => (i + 1) % results.length) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(i => (i - 1 + results.length) % results.length) }
    else if (e.key === 'Enter') { e.preventDefault(); pick(results[Math.min(hi, results.length - 1)]) }
  }
  return <div className="st-search-box" ref={box}>
    <div className="st-search" role="search">
      {glyph('M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4')}
      <input ref={inp} type="search" value={q} placeholder="Search courses, topics..." aria-label="Search your books, sections and notes"
        role="combobox" aria-autocomplete="list" aria-expanded={shown} aria-controls="st-search-list"
        aria-activedescendant={shown && results[hi] ? 'st-sr-' + hi : undefined}
        onFocus={() => { load(); setOpen(true) }} onChange={e => { setQ(e.target.value); setOpen(true) }} onKeyDown={key} />
    </div>
    {shown && <div className="st-search-pop">
      <ul id="st-search-list" role="listbox" aria-label="Results">
        {results.map((r, i) => <Fragment key={r.key}>
          {(i === 0 || results[i - 1].kind !== r.kind) && <li role="presentation" className="st-sr-g">{GROUP[r.kind]}</li>}
          <li id={'st-sr-' + i} role="option" aria-selected={i === hi} className={'st-sr' + (i === hi ? ' on' : '')}
            onPointerEnter={() => setHi(i)} onMouseDown={e => e.preventDefault()} onClick={() => pick(r)}>
            <span className="st-sr-l"><Hit text={r.label} t={t} /></span><span className="st-sr-s">{r.sub}</span></li>
        </Fragment>)}
      </ul>
      {!results.length && (busy ? <div className="st-sr-empty" role="status">Searching…</div>
        : <div className="st-sr-empty" role="status">Nothing matches “{q.trim()}” in your books, their sections or your notes.</div>)}
    </div>}
  </div>
}

/* The bell. There is no notifications data anywhere in the app (no model, no endpoint), so it carries no badge and
   says so when opened; a count over nothing would mislead. When notifications exist, the badge and the list go here. */
export function Bell() {
  const [open, setOpen] = useState(false); const box = useRef(null), btn = useRef(null)
  useEffect(() => {
    if (!open) return
    const away = e => { if (!box.current?.contains(e.target)) setOpen(false) }
    const key = e => { if (e.key === 'Escape') { setOpen(false); btn.current?.focus() } }
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key) }
  }, [open])
  return <div className="st-bell" ref={box}>
    <button type="button" ref={btn} className="st-bell-btn" onClick={() => setOpen(o => !o)} aria-label="Notifications" aria-expanded={open} aria-haspopup="dialog">
      {glyph('M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0')}</button>
    {open && <div className="st-bell-pop" role="dialog" aria-label="Notifications"><b>Nothing new</b><span>You are all caught up.</span></div>}
  </div>
}
