import { useId, useState } from 'react'
import { Icon } from '../../ui'

/* The key points of a section (recaps.py): written from that section's own text, checked by the gate and approved
   by a reviewer before a student sees them. Always closed until the student opens them: key points placed ahead of
   the reading teach a student to skip the book, which is the opposite of the point. */

function Points({ bullets }) {
  return <ul className="rc-list">{bullets.map((b, i) => <li key={i}>{b}</li>)}</ul>
}

// Reading view: at the end of a section, its own key points.
export function RecapCard({ r }) {
  const [open, setOpen] = useState(false); const id = useId()
  return <section className={'rc' + (open ? ' open' : '')}>
    <button type="button" className="rc-h" aria-expanded={open} aria-controls={id} onClick={() => setOpen(o => !o)}>
      <Icon n="note" s={18} /><span className="rc-t">Key points<span className="rc-sec">{[r.number, r.title].filter(Boolean).join(' ')}</span></span>
      <span className="rc-chev"><Icon n="right" s={18} /></span></button>
    {open && <div className="rc-b" id={id}><Points bullets={r.bullets} /><p className="rc-note">From this section of your book, checked by a reviewer.</p></div>}
  </section>
}

// Page view: under a printed page, the key points of every section on it, each under its own heading.
export function PageRecaps({ n, items }) {
  const [open, setOpen] = useState(false); const id = useId()
  if (!items.length) return null
  return <section className={'rc rc-page' + (open ? ' open' : '')}>
    <button type="button" className="rc-h" aria-expanded={open} aria-controls={id} onClick={() => setOpen(o => !o)}>
      <Icon n="note" s={18} /><span className="rc-t">Key points on page {n}<span className="rc-sec">{items.length === 1 ? '1 section' : `${items.length} sections`}</span></span>
      <span className="rc-chev"><Icon n="right" s={18} /></span></button>
    {open && <div className="rc-b" id={id}>
      {items.map(r => <div key={r.id} className="rc-group"><h4>{[r.number, r.title].filter(Boolean).join(' ')}</h4><Points bullets={r.bullets} /></div>)}
      <p className="rc-note">From these sections of your book, checked by a reviewer.</p></div>}
  </section>
}
