import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useLoad, Page, Icon } from '../../ui'
import Book3D from '../../Book3D'
import HeroBook from './HeroBook'
import { openPath } from './common'
import '../../mybooks.css'

// My books, in the student design language (ev.css). The book being read is the hero banner, as on Home, with the other
// started books on it; then the shelves as cards; then the exam packs on their own, so a pack is never listed twice.
const FILTERS = [['all', 'All'], ['text', 'Textbooks'], ['exam', 'Exam packs'], ['done', 'Finished']]
const keep = { all: () => true, text: b => b.track !== 'exam', exam: b => b.track === 'exam', done: b => b.progress >= 100 }
const sub = b => b.track === 'exam' ? (b.exam || 'Exam pack') : b.grade ? 'Class ' + b.grade + (b.medium && b.medium !== 'English' ? ' · ' + b.medium : '') : (b.board || '')
const readable = b => b.readable && b.owned
const pctOf = b => Math.max(0, Math.min(100, b.progress || 0))

function Banner({ b, others }) {
  const pos = b.position || {}
  return <section className="mb-hero" aria-label="Reading now">
    <Link className="ev-hero" to={openPath(b)} aria-label={'Continue ' + b.title}>
      <img className="ev-ped" src="/home/pedestal.png" alt="" draggable="false" />
      <HeroBook b={b} />
      <span className="mb-hero-t">
        <span className="ev-hero-k">Reading now</span>
        <span className="ev-hero-h">{b.title}</span>
        <span className="ev-hero-m">{[pos.chapter ? 'Stopped in unit ' + pos.chapter : 'Not started yet', b.minutes ? b.minutes + ' min so far' : ''].filter(Boolean).join(' · ')}</span>
        <span className="mb-hero-prog"><span className="mb-bar on-hero"><i style={{ width: pctOf(b) + '%' }} /></span><span>{pctOf(b)}% read</span></span>
      </span>
      <span className="mb-hero-go"><span className="ev-hero-btn">Continue</span></span>
    </Link>
    {/* the other started books sit on the banner's right, each its own link (a link can't hold links, so they lie over it) */}
    {others.length > 0 && <div className={'mb-also' + (others.length > 2 ? ' two' : '')}>
      <span className="mb-also-k">Also started</span>
      <div className="mb-also-list">{others.map(o => <Link key={o.id} className="mb-also-card" to={openPath(o)} aria-label={'Continue ' + o.title + ', ' + pctOf(o) + '% read'}>
        <span className="mb-also-row"><b>{o.title}</b><small>{pctOf(o)}%</small></span>
        <span className="mb-bar on-hero" aria-hidden="true"><i style={{ width: pctOf(o) + '%' }} /></span></Link>)}</div>
    </div>}
  </section>
}

function Status({ b, soon }) {
  if (soon) return <span className="mb-muted-pill">Coming soon</span>
  if (!b.readable) return <span className="mb-muted-pill">Being prepared</span>
  if (b.track === 'exam') return <span className="mb-status">{b.progress ? pctOf(b) + '% done' : 'Not started'}</span>
  return <>
    <span className="mb-bar" aria-hidden="true"><i style={{ width: pctOf(b) + '%' }} /></span>
    <span className="mb-status">{b.progress >= 100 ? 'Finished' : b.progress ? pctOf(b) + '% read' : 'Not started'}</span>
  </>
}

function Shelf({ title, books, soon }) {
  if (!books.length) return null
  return <section className={'mb-shelf' + (soon ? ' soon' : '')} aria-label={title}>
    <h3 className="mb-h">{title}<span>{books.length}</span></h3>
    <div className="mb-grid">{books.map(b => {
      const go = !soon && readable(b)
      const book = <Book3D b={b} size="md" />
      return <div key={b.id} className="ev-card mb-card">
        <div className="mb-stand">{go ? <Link to={openPath(b)} aria-label={'Open ' + b.title}>{book}</Link> : book}</div>
        <div className="mb-cap">
          <b title={b.track === 'exam' ? b.title : b.subject || b.title}>{b.track === 'exam' ? b.title : b.subject || b.title}</b>
          {sub(b) && <span className="mb-sub">{sub(b)}</span>}
          <Status b={b} soon={soon} />
        </div>
      </div>
    })}</div>
  </section>
}

function NoPacks({ store }) {
  return <div className="ev-card mb-empty">
    <span className="ev-icon-sq"><Icon n="flag" s={18} /></span>
    <span className="mb-empty-t"><b>No exam packs yet</b><span>Packs for exams like NEET and UPSC appear here once they're added.</span></span>
    {store && <Link className="ev-btn-red" to="/student/store">Browse the store</Link>}
  </div>
}

export default function MyBooks() {
  const { data } = useLoad('/api/student/home')
  const [f, setF] = useState('all')
  const books = data?.books || []
  const hero = data?.continue && readable(data.continue) ? books.find(b => b.id === data.continue.id) || data.continue : null
  // ContinueRow's rule for "started": readable, owned, partly read; the hero is shown on its own
  const others = books.filter(b => b.id !== hero?.id && b.track !== 'exam' && readable(b) && b.progress > 0 && b.progress < 100).sort((a, b) => b.progress - a.progress).slice(0, 4)
  const shown = books.filter(keep[f]), texts = shown.filter(b => b.track !== 'exam'), packs = shown.filter(b => b.track === 'exam')
  const soon = (data?.upcoming || []).filter(keep[f])
  // the Exam packs section: on All and Exam packs, and on Finished only when a pack is finished
  const showPacks = data && (f === 'all' || f === 'exam' || packs.length > 0)
  const nothing = data && books.length > 0 && !texts.length && !soon.length && !showPacks
  return (
    <Page title="My books and exams" sub="Textbooks and exam packs from your organisation or the store">
      <div className="ev-page mb">
        {hero && <Banner b={hero} others={others} />}
        {books.length > 0 && <div className="mb-tabs" role="group" aria-label="Show">{FILTERS.map(([k, l]) =>
          <button key={k} type="button" className={f === k ? 'ev-btn-red' : 'ev-pill-white'} aria-pressed={f === k} onClick={() => setF(k)}>{l}</button>)}</div>}
        <Shelf title="From your school" books={texts.filter(b => b.owned === 'school')} />
        <Shelf title="Bought from the store" books={texts.filter(b => b.owned !== 'school')} />
        {/* books the organisation has announced for this grade but not converted yet: empty, or [] with upcoming_books off, hides it */}
        <Shelf title="Coming soon" books={soon} soon />
        {nothing && <div className="ev-card mb-none">{f === 'done' ? 'No finished books yet' : 'Nothing here yet'}</div>}
        {data && !books.length && <div className="ev-card mb-none">No books yet</div>}
        {showPacks && (packs.length ? <Shelf title="Exam packs" books={packs} />
          : <section className="mb-shelf" aria-label="Exam packs"><h3 className="mb-h">Exam packs</h3><NoPacks store={data.store_on} /></section>)}
      </div>
    </Page>
  )
}
