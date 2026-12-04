import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useLoad, Page } from '../../ui'
import Book3D from '../../Book3D'
import { openPath } from './common'

// My books as a shelf. The book being read is the one large thing on the screen; every other book is the same size,
// standing on a ledge with its spine showing, and its caption under the ledge rather than inside the tile.
const FILTERS = [['all', 'All'], ['text', 'Textbooks'], ['exam', 'Exam packs'], ['done', 'Finished']]
const keep = { all: () => true, text: b => b.track !== 'exam', exam: b => b.track === 'exam', done: b => b.progress >= 100 }
const sub = b => b.track === 'exam' ? (b.exam || 'Exam pack') : b.grade ? 'Class ' + b.grade + (b.medium && b.medium !== 'English' ? ' · ' + b.medium : '') : (b.board || '')
const readable = b => b.readable && b.owned

function Hero({ b, others }) {
  const pos = b.position || {}
  return <div className="shelf-hero">
    <Link className="sh-book" to={openPath(b)} aria-label={'Continue ' + b.title}><Book3D b={b} size="lg" /></Link>
    <div className="sh-main">
      <div className="sh-k">Reading now</div>
      <h2>{b.title}</h2>
      <div className="sh-where">{[pos.chapter ? 'Stopped in unit ' + pos.chapter : 'Not started yet', b.minutes ? b.minutes + ' min so far' : ''].filter(Boolean).join(' · ')}</div>
      <div className="sh-prog"><div className="sh-bar"><i style={{ width: Math.min(100, b.progress) + '%' }} /></div><span>{b.progress}% read</span></div>
      <Link className="btn primary lg inline" to={openPath(b)}>Continue</Link>
    </div>
    {others.length > 0 && <div className="sh-also"><div className="sh-k">Also started</div>
      {others.map(o => <Link key={o.id} className="sh-also-row" to={openPath(o)}>
        <span><b>{o.title}</b><small>{o.progress}% read</small></span><i className="sh-bar"><i style={{ width: o.progress + '%' }} /></i></Link>)}</div>}
  </div>
}

function Shelf({ title, books, soon }) {
  if (!books.length) return null
  return <section className={'shelf' + (soon ? ' soon' : '')} aria-label={title}>
    <h3 className="shelf-h">{title}<span>{books.length}</span></h3>
    <div className="shelf-row">{books.map(b => {
      const go = !soon && readable(b)
      const book = <Book3D b={b} size="md" />
      return <div key={b.id} className="shelf-slot">
        <div className="shelf-stand">{go ? <Link to={openPath(b)} aria-label={'Open ' + b.title}>{book}</Link> : book}</div>
        <div className="shelf-ledge" aria-hidden="true" />
        <div className="shelf-cap"><b>{b.track === 'exam' ? b.title : b.subject || b.title}</b><span>{sub(b)}</span>
          {soon ? null
            : !b.readable ? <span className="tag warn">Being prepared</span>
            : b.track === 'exam' ? null
            : <span>{b.progress >= 100 ? 'Finished' : b.progress ? b.progress + '% read' : 'Not started'}</span>}</div>
      </div>
    })}</div>
  </section>
}

export default function MyBooks() {
  const { data } = useLoad('/api/student/home')
  const [f, setF] = useState('all')
  const books = data?.books || []
  const hero = data?.continue && readable(data.continue) ? books.find(b => b.id === data.continue.id) || data.continue : null
  // ContinueRow's rule for "started": readable, owned, partly read; the hero is shown on its own
  const others = books.filter(b => b.id !== hero?.id && b.track !== 'exam' && readable(b) && b.progress > 0 && b.progress < 100).sort((a, b) => b.progress - a.progress).slice(0, 4)
  const shown = books.filter(keep[f])
  return (
    <Page title="My books and exams" sub="Textbooks and exam packs from your organisation or the store">
      {hero && <Hero b={hero} others={others} />}
      {books.length > 0 && <div className="seg shelf-filter">{FILTERS.map(([k, l]) => <button key={k} className={f === k ? 'on' : ''} onClick={() => setF(k)}>{l}</button>)}</div>}
      <Shelf title="From your school" books={shown.filter(b => b.owned === 'school')} />
      <Shelf title="Bought from the store" books={shown.filter(b => b.owned !== 'school')} />
      {/* books the organisation has announced for this grade but not converted yet: empty, or [] with upcoming_books off, hides it */}
      <Shelf title="Coming soon" books={(data?.upcoming || []).filter(keep[f])} soon />
      {data && books.length > 0 && !shown.length && <div className="card empty">{f === 'done' ? 'No finished books yet' : 'Nothing here yet'}</div>}
      {data && !books.length && <div className="card empty">No books yet</div>}
    </Page>
  )
}
