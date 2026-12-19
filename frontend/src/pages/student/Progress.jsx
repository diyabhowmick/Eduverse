import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useLoad, Page, Icon } from '../../ui'
import '../../progress.css'

// Progress in the student design language (ev.css): four figures as cards, the days and the subjects in one wide card,
// reading and tests beside it, and the page ends on what to do next, as a banner. Every figure here comes from
// /api/student/progress; where the data cannot carry something, the page leaves it out rather than guess.
const RANGES = [['30d', '30 days', 'last 30 days'], ['12w', '12 weeks', 'last 12 weeks'], ['year', 'All year', 'last 52 weeks']]
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten']
const word = (n, cap) => n <= 10 ? (cap ? WORDS[n] : WORDS[n].toLowerCase()) : String(n)
const hm = m => m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}` : `${m} min`
const band = a => a >= 75 ? 'hi' : a >= 50 ? 'mid' : 'lo'
const D = s => new Date(s + 'T00:00:00')
const dayMonth = s => D(s).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', ...(D(s).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) })
const level = m => !m ? 0 : m < 15 ? 1 : m < 30 ? 2 : m < 60 ? 3 : 4
const LEVELS = ['nothing', 'under 15 min', '15 to 30 min', '30 min to an hour', 'an hour or more']
const SUBJECT_TINTS = ['#9E1B20', '#B8935A', '#5E7F96', '#6E8F7D', '#7A6A9B', '#55504A']

// The heatmap's geometry: one column a week, Monday at the top; days before the window are left out, not drawn as empty
function heatGrid(days, since) {
  const lead = (D(since).getDay() + 6) % 7
  const cells = [...Array(lead).fill(null), ...days]
  const cols = Math.ceil(cells.length / 7), c = cols > 20 ? 12 : cols > 8 ? 22 : 30, g = cols > 20 ? 3 : 4
  return { lead, cells, cols, c, g, W: cols * (c + g) - g, H: 7 * (c + g) - g }
}

function Heatmap({ days, since }) {
  const { lead, cells, c, g, W, H } = heatGrid(days, since)
  const months = []
  cells.forEach((x, i) => { if (x && (i === lead || x.day.endsWith('-01'))) months.push([Math.floor(i / 7), D(x.day).toLocaleDateString('en-IN', { month: 'short' })]) })
  const studied = days.filter(x => x.minutes).length
  return <div className="ps-heat" style={{ maxWidth: W }}>
    <div className="ps-months" aria-hidden="true">{months.map(([col, m], k) => <span key={k} style={{ left: (col * (c + g) / W * 100) + '%' }}>{m}</span>)}</div>
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Minutes studied each day since ${dayMonth(since)}: ${studied} of ${days.length} days`}>
      {cells.map((x, i) => x && <rect key={x.day} className={'l' + level(x.minutes)} x={Math.floor(i / 7) * (c + g)} y={(i % 7) * (c + g)} width={c} height={c} rx={2.5}>
        <title>{`${D(x.day).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}: ${x.minutes ? x.minutes + ' min' : 'nothing'}`}</title></rect>)}
    </svg>
    <div className="ps-scale"><span className="ps-cap-light">darker is longer</span><span className="ps-cap-dark">brighter is longer</span><span className="ps-swatches" aria-label="from nothing to an hour or more">{LEVELS.map((l, k) => <i key={k} className={'l' + k} title={l} />)}</span></div>
  </div>
}

function Dots({ subjects }) {
  return <div className="ps-dots">{subjects.map(s => <div key={s.subject} className={'ps-dot ' + band(s.accuracy)}>
    <span className="ps-name">{s.subject}</span>
    <span className="ps-track" role="img" aria-label={`${s.subject}: ${s.accuracy}% right from ${s.tried} questions`}>
      <i className="fill" style={{ width: s.accuracy + '%' }} /><i className="half" /><i className="dot" style={{ left: s.accuracy + '%' }} /></span>
    <b>{s.accuracy}%</b></div>)}
    <div className="ps-dotkey"><span><i className="hi" />75% and up</span><span><i className="mid" />50 to 74%</span><span><i className="lo" />under 50%</span><span><i className="tick" />half right</span></div>
  </div>
}

function Scores({ tests }) {
  const pts = [...tests].reverse().filter(t => t.pct != null)   // the API gives newest first; the line reads oldest to newest
  if (!pts.length) return <p className="ps-none">No tests yet. A mock test from any exam pack shows here.</p>
  const W = 320, H = 150, px = 6, x = i => pts.length === 1 ? W / 2 : px + i * (W - 2 * px) / (pts.length - 1), y = v => H - 8 - v / 100 * (H - 22)
  const last = pts[pts.length - 1]
  return <svg className="ps-line" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Test scores, oldest to newest: ${pts.map(t => t.pct + '%').join(', ')}`}>
    {[0, 50, 100].map(v => <line key={v} className={v === 50 ? 'mid' : 'grid'} x1={0} x2={W} y1={y(v)} y2={y(v)} />)}
    <text className="ax" x={0} y={y(50) - 4}>50%</text>
    <polyline points={pts.map((t, i) => `${x(i)},${y(t.pct)}`).join(' ')} />
    {pts.map((t, i) => <circle key={t.id} cx={x(i)} cy={y(t.pct)} r={i === pts.length - 1 ? 4 : 2.5}><title>{`${t.title || 'Test'}: ${t.pct}%`}</title></circle>)}
    <text className="last" x={x(pts.length - 1)} y={y(last.pct) - 10} textAnchor={pts.length === 1 ? 'middle' : 'end'}>{last.pct}%</text>
  </svg>
}

function Mix({ subjects, total }) {
  const parts = [...subjects].sort((a, b) => b.tried - a.tried)
  return <div className="ps-mix">
    <div className="ps-stack" role="img" aria-label={parts.map(s => `${s.subject} ${s.tried}`).join(', ')}>
      {parts.map((s, k) => <i key={s.subject} style={{ width: (s.tried / total * 100) + '%', background: SUBJECT_TINTS[k % SUBJECT_TINTS.length] }} />)}</div>
    <ul>{parts.map((s, k) => <li key={s.subject}><i style={{ background: SUBJECT_TINTS[k % SUBJECT_TINTS.length] }} />{s.subject}<b>{s.tried}</b></li>)}</ul>
  </div>
}

// What to do next, most pressing first: open mistakes, then the weakest subject, then the strongest one's next unit.
function nextItems(d) {
  const ranked = d.subjects.filter(s => s.tried >= 3).sort((a, b) => a.accuracy - b.accuracy)
  const weak = ranked.length > 1 ? ranked[0] : null, strong = ranked.length ? ranked[ranked.length - 1] : null
  const m = d.mistakes, items = []
  if (m.open)
    items.push({ k: 'mistakes', fact: `${word(m.open, true)} ${m.open === 1 ? 'mistake' : 'mistakes'} still open`,
      why: m.top_topic && m.top_count > 1 && m.top_count < m.open ? `${word(m.top_count)} of them in ${m.top_topic}` : m.top_topic ? `in ${m.top_topic}` : '', act: ['Revise now', '/student/revise'] })
  if (weak && weak.accuracy < strong.accuracy)
    items.push({ k: 'weak', fact: `${weak.subject} is ${weak.accuracy}%`, why: `your weakest subject, and ${strong.accuracy - weak.accuracy} points behind ${strong.subject}`,
      act: weak.book_id && ['Practise now', `/student/exam/${weak.book_id}?tab=practice`] })
  if (strong && strong.accuracy >= 50) {
    const u = strong.next_unit
    items.push({ k: 'strong', fact: `${strong.subject} is your strongest at ${strong.accuracy}%`, why: u ? `Unit ${u.chapter} is the next one you have not started` : '',
      act: u ? ['Open', `/student/read/${u.book_id}?ch=${u.chapter}`] : strong.book_id && ['Practise now', `/student/exam/${strong.book_id}?tab=practice`] })
  }
  return items.filter(it => it.act)
}

// The page ends on something to do: the first thing as the headline, its button right beside it on the left (the
// corner Eddie floats over the banner's right end until you scroll), the rest as links under it. Nothing to do, no banner.
function NextBanner({ d }) {
  const [first, ...rest] = nextItems(d)
  if (!first) return null
  return <section className="ev-hero ps-next-banner" aria-label="What to do next">
    <span className="ev-hero-k">What to do next</span>
    <div className="ps-next-row">
      <b className="ps-next-h">{first.fact}{first.why && <span> · {first.why}</span>}</b>
      <Link className="ev-hero-btn ps-next-btn" to={first.act[1]}>{first.act[0]}</Link>
    </div>
    {rest.length > 0 && <span className="ps-next-more">{rest.map(it => <Link key={it.k} to={it.act[1]}>{it.fact}{it.why && ' · ' + it.why}<i aria-hidden="true">→</i></Link>)}</span>}
  </section>
}

function Stat({ icon, value, label, sub }) {
  return <div className="ev-card ps-stat"><span className="ev-icon-sq"><Icon n={icon} s={18} /></span>
    <p className="ps-big">{value}</p><h2>{label}</h2><p>{sub}</p></div>
}

export default function Progress() {
  const [range, setRange] = useState('12w')
  const { data: d } = useLoad('/api/student/progress?range=' + range)
  if (!d) return <Page title="Progress"><div className="empty">Loading</div></Page>
  const label = RANGES.find(r => r[0] === d.range)?.[2] || ''
  const acc = d.practised_in_range ? Math.round(d.correct_in_range / d.practised_in_range * 100) : 0
  const best = d.best_streak, bestWhen = best.ended && D(best.ended).toLocaleDateString('en-IN', { month: 'long', ...(D(best.ended).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) })
  const reading = d.books.filter(b => b.track !== 'exam' && b.readable)
  const tried = d.subjects.reduce((a, s) => a + s.tried, 0)
  const subjects = [...d.subjects].sort((a, b) => b.accuracy - a.accuracy)
  const pills = <div className="ps-range" role="group" aria-label="Show">{RANGES.map(([k, l]) =>
    <button key={k} type="button" className={d.range === k ? 'ev-btn-red' : 'ev-pill-white'} aria-pressed={d.range === k} onClick={() => setRange(k)}>{l}</button>)}</div>
  return (
    <Page title="Progress" sub="How much you study, how you are scoring, and what to work on next" actions={pills}>
      <div className="ev-page ps">
        <section className="ps-figs">
          <Stat icon="clock" value={hm(d.studied_minutes)} label={'Studied, ' + label}
            sub={d.study_days ? `across ${d.study_days} ${d.study_days === 1 ? 'day' : 'days'} · about ${Math.round(d.studied_minutes / d.study_days)} min on a day you study` : 'Nothing read in this time yet'} />
          <Stat icon="fire" value={`${d.streak} ${d.streak === 1 ? 'day' : 'days'}`} label="Study streak"
            sub={!best.days ? 'Read on any day to start one' : d.streak >= best.days ? 'your best yet' : `your best is ${best.days}, in ${bestWhen}`} />
          <Stat icon="check" value={d.practised_in_range} label="Questions practised" sub={d.practised_in_range ? `${acc}% right` : 'None in this time'} />
          <Stat icon="flag" value={d.tests_in_range} label="Tests taken" sub={d.tests_in_range ? 'mock tests, submitted' : 'None in this time'} />
        </section>
        <div className="ps-cards">
          <section className="ev-card ps-wide">
            <div className="ps-heatbox" style={{ '--heat-w': heatGrid(d.days, d.since).W + 'px' }}><h3>Every day since {dayMonth(d.since)}</h3><Heatmap days={d.days} since={d.since} /></div>
            <div className="ps-subj"><h3>By subject <small>every answer so far</small></h3>
              {subjects.length ? <><Dots subjects={subjects} />
                {tried > 0 && <div className="ps-mixbox"><h3>Where your {tried} questions went</h3><Mix subjects={d.subjects} total={tried} /></div>}</>
                : <div className="ps-empty"><span className="ev-icon-sq"><Icon n="target" s={18} /></span><b>Nothing practised yet</b>
                  <p>Accuracy for each subject appears here once you answer questions from an exam pack.</p>
                  <Link className="ev-pill-white" to="/student/store">Find an exam pack</Link></div>}</div>
          </section>
          <section className="ev-card ps-side">
            <div><h3>Reading</h3>{reading.length ? <ul className="ps-read">{reading.map(b => <li key={b.id}><Link to={'/student/read/' + b.id}>{b.title}</Link>
              <span className="ps-bar"><i style={{ width: b.progress + '%' }} /></span><b>{b.progress}%</b></li>)}</ul> : <p className="ps-none">No textbooks yet.</p>}</div>
            <div className="ps-tests"><h3>Test scores, in order</h3><Scores tests={d.tests} /></div>
          </section>
        </div>
        <NextBanner d={d} />
      </div>
    </Page>
  )
}
