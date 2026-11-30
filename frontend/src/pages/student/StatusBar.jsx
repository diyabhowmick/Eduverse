import { Link } from 'react-router-dom'
import { Icon } from '../../ui'

// The student's topbar: where they are (the book and its unit, a tap away), their streak and their stars. Layout
// puts it where the other portals show the mark, the crumb and the email. s is /api/student/study/due; until it
// arrives the bar is empty rather than showing numbers that are about to change.
export default function StatusBar({ s }) {
  if (!s) return <div className="st-bar" />
  const r = s.reading
  return <div className="st-bar">
    {r ? <Link className="st-book" to={`/student/read/${r.book_id}`} title={'Continue ' + r.title}>
      <Icon n="book" s={18} /><span className="st-title">{r.title}</span>{r.unit ? <span className="st-unit">Unit {r.unit}</span> : null}</Link>
      : <Link className="st-book" to="/student/books"><Icon n="book" s={18} /><span className="st-title">Choose a book to read</span></Link>}
    <span className={'st-pill' + (s.streak ? ' on' : '')} title="Days in a row with some reading"><Icon n="fire" s={17} />
      <b>{s.streak}</b><span className="st-l">{s.streak === 1 ? 'day' : 'days'}</span></span>
    <span className={'st-pill star' + (s.stars ? ' on' : '')} title="Stars from your unit tests"><Icon n="star" s={17} />
      <b>{s.stars}</b><span className="st-l">{s.stars === 1 ? 'star' : 'stars'}</span></span>
  </div>
}
