import { useEffect, useRef, useState } from 'react'
import '../../topbar-student.css'

// The student's top bar: a search field and a bell (App.jsx's StudentShell; Layout's tools and topbar).

const glyph = d => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"
  strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={d} /></svg>

/* Search. Nothing in the app searches courses and topics for a student yet: the only searches are the reviewers'
   Knowledge Universe concepts and a student's own notes (Notebook). A box that searches nothing would be a dead end,
   so it stays off: SEARCH is the place to wire one. Set it to a function that takes the typed text and goes to the
   results (e.g. q => navigate('/student/search?q=' + encodeURIComponent(q))) and the field appears on Home's bar. */
export const SEARCH = null
export function TopSearch({ onSearch }) {
  const [q, setQ] = useState('')
  return <form className="st-search" role="search" onSubmit={e => { e.preventDefault(); if (q.trim()) onSearch(q.trim()) }}>
    {glyph('M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4')}
    <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search courses, topics..." aria-label="Search courses and topics" />
  </form>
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
