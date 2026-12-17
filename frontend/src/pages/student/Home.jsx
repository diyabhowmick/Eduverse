import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../api'
import { useLoad, Page, Icon, Sheet, Field, useToast, plural } from '../../ui'
import { openPath } from './common'
import Book3D, { CoverArt, tintOf } from '../../Book3D'
import '../../study.css'
import EddieBuddy from '../../EddieBuddy'
import { useBlink } from '../../blink'
import { callName } from '../../callname'
import '../../home.css'

const greet = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening' }
const daysTo = d => d ? Math.ceil((new Date(d + 'T00:00:00') - new Date(new Date().toDateString())) / 86400000) : null

// A test left running on this device, so Home can offer to resume it.
function openTest() {
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)
    if (k?.startsWith('ev_test_')) { try { const t = JSON.parse(localStorage.getItem(k)); if (t && !t.done) return t } catch { /* ignore */ } }
  }
  return null
}

const ago = t => { if (!t) return ''; const n = Math.floor((new Date(new Date().toDateString()) - new Date(new Date(t + (String(t).endsWith('Z') ? '' : 'Z')).toDateString())) / 86400000)
  return n <= 0 ? 'Last read today' : n === 1 ? 'Last read yesterday' : `Last read ${n} days ago` }

/* The hero: the book being read, on a red banner (public/home/hero-bg.png, 7:1). Everything is placed in percentages of
   the hero's width (cqw: it is a size container) so it scales as one picture. On the left the book's cover stands on a
   glowing pedestal (public/home/pedestal.png), the dark generic cover when it has no image, so the pedestal is never
   empty. The book is turned in space in CSS, on whichever cover it has (home.css: the hero's book): a spine in a dark
   shade of the book's tint, a shadow falling right, and the pedestal's light on it; then what to continue, and when it was last read; the book's progress as a donut over the Continue button;
   and Eddie, thumbs up, free to overhang the bottom edge rather than be cut off by it (hidden below 1100px). */
const PED = 1100 / 340                                   // pedestal.png's width over its height
function Hero({ b, at }) {
  const sec = at?.section, unit = at?.chapter ?? b.position?.chapter
  const book = b.grade && b.subject ? `Class ${b.grade} ${b.subject}` : b.title
  const pct = Math.max(0, Math.min(100, Math.round(b.progress || 0)))
  // CoverArt's type is sized by --k (1 at a 150px cover); the cover here is 7% of the hero's width
  const el = useRef(null), [k, setK] = useState(.5)
  useLayoutEffect(() => {
    const h = el.current; if (!h) return
    const fit = () => setK(h.clientWidth * .07 / 150)
    fit(); const ro = new ResizeObserver(fit); ro.observe(h); return () => ro.disconnect()
  }, [])
  const C = 2 * Math.PI * 50
  return <Link ref={el} className="hm-heroc" to={openPath(b)} aria-label={`Continue ${sec ? `${sec.number} ${sec.title}` : b.title}, ${pct}% of ${b.title} read`}>
    <img className="hm-ped" src="/home/pedestal.png" alt="" draggable="false" style={{ '--ped': PED }} />
    <span className="hm-bk" style={{ '--k': k, '--tint': tintOf(b).c }} aria-hidden="true"><span className="hm-cover"><span className="hm-face"><CoverArt b={b} /></span></span></span>
    <span className="hm-hero-t">
      <span className="hm-hero-k">Continue Learning</span>
      <span className="hm-hero-h">{sec ? `${sec.number} ${sec.title}` : b.title}</span>
      <span className="hm-hero-m">{[book, unit != null && `Unit ${unit}`, ago(b.last_read) || 'Pick up where you stopped'].filter(Boolean).join('  •  ')}</span>
    </span>
    <span className="hm-hero-go" aria-hidden="true">
      <svg className="hm-donut" viewBox="0 0 109 109"><circle cx="54.5" cy="54.5" r="50" fill="none" stroke="rgba(255,255,255,.3)" strokeWidth="9" />
        <circle cx="54.5" cy="54.5" r="50" fill="none" stroke="#fff" strokeWidth="9" strokeLinecap="round" strokeDasharray={`${C * pct / 100} ${C}`} transform="rotate(-90 54.5 54.5)" />
        <text x="54.5" y="54.5" textAnchor="middle" dominantBaseline="central" fill="#fff" fontSize="22" fontWeight="700">{pct}%</text></svg>
      <span className="hm-hero-btn">Continue</span>
    </span>
    <img className="hm-hero-eddie" src="/eddie/eddie-thumbs-up.webp" alt="" draggable="false" />
  </Link>
}

// Due today names what is due, from the cards' own topics (study.due_groups): a mistake "4 wrong", a saved explanation
// "not sure", a word to recall, notes.
const revMin = due => Math.max(2, Math.round(Math.min(due, 20) * 1.3))   // a session is at most 20 cards
const DUE = { mistake: ['mistake', n => `${n} wrong`], saved: ['saved', n => n === 1 ? 'not sure' : `${n} not sure`],
  word: ['word', n => n === 1 ? 'to recall' : `${n} to recall`], note: ['notes', n => n === 1 ? '1 note' : `${n} notes`] }
// The glyphs the new cards use that ui.jsx's Icon set does not have, drawn the same way (24px box, 2px round stroke).
const GLYPH = {
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v5M16 3v5',
  trophy: 'M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 20h8M10 17h4',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  chevron: 'M9 5l7 7-7 7',
  pin: 'M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  progress: 'M4 20V10M10 20V4M16 20v-7M22 20H2',   // a bar chart
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  flame: 'M12 21c4 0 7-3 7-7 0-5-5-6-4-11-4 2-6 5-6 8-1-1-2-2-2-4-2 2-2 4-2 7 0 4 3 7 7 7z',
  check: 'M4 12l5 5L20 6',
}
const Glyph = ({ n, s = 18, w = 2 }) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w}
  strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={GLYPH[n]} /></svg>
// A pink square with a red glyph, the icon every new card leads with.
// The stat row's icons stand on the card itself: the clock and the check as thin outlines, the flame in full colour.
const Flame = () => <svg className="hm-flame" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
  <defs><linearGradient id="hm-fl" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stopColor="#FF5A1F" /><stop offset="1" stopColor="#FFA41B" /></linearGradient></defs>
  <path fill="url(#hm-fl)" d={GLYPH.flame} /><path fill="#FFD25A" d="M12 21c-2 0-3.5-1.5-3.5-3.4 0-2 1.6-3 2.3-4.6.9 1.3 2.4 1.6 2.4 0 1.6 1.2 2.3 2.7 2.3 4.6 0 1.9-1.5 3.4-3.5 3.4z" /></svg>
const Sq = ({ n, white }) => <span className={'hm-sq' + (white ? ' white' : '')}><Glyph n={n} /></span>
const cards = n => `${n} ${n === 1 ? 'Card' : 'Cards'}`

// The first card Revise would deal (study.summary's first), face up: its question in bold, any further lines of it (the
// options) as plain lines, and its answer a tap away. Grading stays on Revise, where the whole session is.
function QuickCheck({ c }) {
  const [shown, setShown] = useState(false)
  const [q, ...opts] = String(c.front || '').split('\n').map(l => l.trim()).filter(Boolean)
  return <div className="hm-qc">
    {/* the card's own label already starts "Quick check" for a quick-check card: say it once */}
    <div className="hm-muted">{/^quick check/i.test(c.where || '') ? c.where : `Quick check - ${c.where || 'first card'}`}</div>
    <p className="hm-q">{q}</p>
    {opts.map((o, i) => <div key={i} className="hm-opt">{o}</div>)}
    {shown ? <p className="hm-a">{c.back || 'No answer saved on this card.'}</p>
      : <button type="button" className="hm-reveal" onClick={() => setShown(true)} aria-expanded="false">Show the answer</button>}
  </div>
}

/* Due today, with what "Worth fixing first" used to offer folded into its rows. The rows are the due cards' topics
   (study.due_groups): red for mistakes, grey for words to recall (and notes), amber for "not sure". A mistakes row
   carries Quick fix, Worth fixing's own target (Revise's weak topics). The topic with the most open mistakes (home()'s
   worst) is that row when it is one of them, else a row of its own. Worth fixing's other row, the untested unit's Take it,
   is the Unit Test quick action above (the same test, the same count). Nothing else gets an action: there was none. */
const DOT = { mistake: 'red', saved: 'amber', word: 'grey', note: 'grey' }
function DueCard({ r, worst }) {
  const due = r?.due || 0, groups = r?.groups || [], first = r?.first?.[0]
  const w = (worst || [])[0]
  const fix = <Link className="hm-act" to="/student/revise?tab=weak">Quick fix</Link>
  const rows = groups.map(g => ({ key: g.kind + g.where, dot: DOT[g.kind] || 'grey', name: g.where,
    count: (DUE[g.kind] || DUE.note)[1](g.count), act: g.kind === 'mistake' ? fix : null }))
  if (w && !groups.some(g => g.kind === 'mistake' && g.where === w.topic)) rows.push({ key: 'worst', dot: 'red',
    name: w.to.startsWith('/student/revise') ? w.topic : <Link to={w.to}>{w.topic}</Link>, count: `${plural(w.count, 'mistake')} open`, act: fix })
  return <section className="hm-card hm-due" aria-label="Due today">
    <div className="hm-head"><Sq n="calendar" /><div className="hm-ht"><b>Due Today</b><span className="hm-muted">{due ? cards(due) : 'Nothing due'}</span></div>
      <Link className="hm-pill" to="/student/revise">View All <span aria-hidden="true">→</span></Link></div>
    {first ? <QuickCheck c={first} /> : !due && <div className="hm-muted hm-gap">Nothing to revise today.</div>}
    {rows.length > 0 && <><hr className="hm-rule" /><ul className="hm-rows">{rows.map(x => <li key={x.key}><i className={'hm-dot ' + x.dot} />
      <span className="hm-name">{x.name}</span><span className="hm-count">{x.count}</span>{x.act}</li>)}</ul></>}
    {due > 0 && <Link className="hm-pill wide" to="/student/revise"><Glyph n="clock" s={15} />{due > 1 ? `Do all ${due}` : 'Revise it'} - about {revMin(due)} min</Link>}
  </section>
}

// The exam date, the top half of the middle column's card: the days left and the date once a future date is set; an
// invitation until then, and the passed date as it was. With
// what is left of the book (reading.left: unread sections at the reader's pace) and the daily goal, one
// sentence of arithmetic: the days to spare, or the minutes a day that would finish it in time.
function planLine(left, mins, goal, title) {
  if (!mins || !goal || left == null || left < 1) return ''
  const need = Math.ceil(mins / goal)
  return need <= left ? `At ${goal} minutes a day you finish ${title} ${need === left ? 'just in time' : `with ${plural(left - need, 'day')} to spare`}.`
    : `At ${goal} minutes a day ${title} takes ${plural(need, 'day')}. ${Math.ceil(mins / left)} minutes a day finishes it in time.`
}
/* Your exam and this week, one card split by a hairline. The exam half keeps everything the exam card had: the countdown
   (or the passed / not set lines), the date, Change, and the plan line. How much of the book is read is the hero's
   donut, so it is not said again here. */
function ExamWeek({ date, onSet, book, rest, goal, week, streak }) {
  const left = daysTo(date)
  const when = date ? new Date(date + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) : ''
  const ahead = left != null && left >= 0
  const line = ahead ? (left === 0 ? 'It is today. Good luck!' : `${plural(left, 'day')} to go`)
    : date ? 'That date has passed' : 'Set your exam date'
  const sub = ahead ? when : date ? `It was ${when}. Set the next one and Home counts down to it.` : 'Home counts down to it, so Eddie can plan your days.'
  const plan = book && ahead && left > 0 ? planLine(left, rest?.minutes, goal, book.title) : ''
  return <section className="hm-card hm-ew">
    <div className="hm-exam">
      <div className="hm-head"><Sq n="calendar" /><div className="hm-ht"><div className="hm-exam-top"><b>Your Exam</b>
          <button type="button" className="hm-chip" onClick={onSet}>{ahead ? 'Change' : 'Set date'}</button></div>
        <div className="hm-exam-body"><div className="hm-exam-txt"><span className="hm-line">{line}</span>
          <span className="hm-muted hm-when">{ahead && <Glyph n="clock" s={13} />}{sub}</span></div></div></div></div>
      {plan && <p className="hm-say">{plan}</p>}
    </div>
    <hr className="hm-rule" />
    <Week week={week} streak={streak} />
  </section>
}

// This week, a bar a day. A day with practice is a red rounded bar with its label bold and dark, the only colour in the
// card; a day without is a small grey dot on the baseline, its label muted. The streak line shows only when the streak is
// at risk: studied yesterday, nothing yet today.
function Week({ week, streak }) {
  const total = week.reduce((a, w) => a + w.minutes, 0), max = Math.max(10, ...week.map(w => w.minutes))
  const atRisk = !streak && week.length === 7 && week[5].minutes > 0
  return <div className="hm-week">
    <div className="hm-wh"><b>This Week</b><span className="hm-muted">{total} minutes</span></div>
    <div className="hm-bars">{week.map(w => {
      const day = new Date(w.day + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short' })
      return <div key={w.day} className={w.minutes ? 'on' : ''} title={w.minutes ? `${day}: ${w.minutes} min` : `${day}: no study`}>
        {w.minutes ? <i style={{ height: (w.minutes / max * 64 + 6) + 'px' }} /> : <i className="none" />}<span>{day}</span></div>
    })}</div>
    {!total && <div className="hm-muted hm-gap">Nothing yet this week. A few minutes today starts the chart.</div>}
    {atRisk && <div className="hm-gap">10 minutes today keeps your streak alive.</div>}
  </div>
}

// My books: the covers in a row, flat (Book3D's own flat mode: the 3D book is the hero's alone), the subject beneath each and how far it is read under that (visible, not hover text:
// phones have no hover), then the ones on the way for their class, whose covers already say Coming soon.
function MyBooks({ d }) {
  const soon = d.upcoming || []
  return <section className="hm-card hm-books">
    <div className="hm-wh"><b>My Books</b><Link className="hm-link" to="/student/books">All</Link>
      {d.store_on && <Link className="hm-link red" to="/student/store">Browse the store <span aria-hidden="true">→</span></Link>}</div>
    {d.books.length + soon.length ? <div className="hm-shelf">
      {d.books.map(b => <Link key={b.id} className="hm-book" to={b.readable && b.owned ? openPath(b) : '/student/books'}>
        <Book3D b={b} size="sm" className="b3-flat" /><span>{b.track === 'exam' ? b.title : b.subject || b.title}</span>
        <small>{b.track === 'exam' ? 'Exam pack' : !b.readable ? 'Being prepared' : b.progress ? b.progress + '% read' : 'Not started'}</small></Link>)}
      {soon.map(b => <div key={b.id} className="hm-book soon" title="Coming soon"><Book3D b={b} size="sm" className="b3-flat" /><span>{b.subject || b.title}</span></div>)}
    </div> : <div className="hm-muted">{d.me.individual ? 'Nothing yet. Pick your textbooks or an exam pack from the store.' : 'No books yet. Your school assigns books to your class, or get one from the store.'}</div>}
  </section>
}

// The encouragement at the top of the right column: one line from the day's numbers, and the way to Progress.
function Cheer({ d }) {
  const sub = d.streak ? `${plural(d.streak, 'day')} in a row. Keep it going.`
    : d.today_minutes ? `${d.today_minutes} minutes today. Every one counts.` : 'A few minutes today is a great start.'
  return <section className="hm-card pink hm-cheer">
    <Sq n="trophy" white /><div className="hm-ht"><b>You're doing great!</b><span className="hm-muted">{sub}</span></div>
    <Link className="hm-round" to="/student/progress" aria-label="See your progress"><Glyph n="arrow" s={16} /></Link>
  </section>
}

// Eddie, at full size on the page, is Home's Ask Eddie: the same chat the old button and the corner Eddie open
// (EddieBuddy), opened here because the corner Eddie is off on Home (PageEddie.jsx's OWN_EDDIE). He blinks on the shared
// timer once his closed-eye frame has decoded. Closing the chat hands focus back to him.
const POSE = 'waving'
function AskEddie({ d, running, onNamed }) {
  const [chat, setChatState] = useState('closed')
  const me = useRef(null)
  const setChat = s => { setChatState(s); if (s === 'closed') setTimeout(() => me.current?.focus({ preventScroll: true }), 0) }
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let live = true
    const img = new Image()
    img.src = `/eddie/blink/eddie-${POSE}.webp`
    img.decode().then(() => live && setReady(true), () => {})
    return () => { live = false }
  }, [])
  const shut = useBlink(ready && chat === 'closed')
  return <>
    <button type="button" ref={me} className="hm-eddie" onClick={() => setChat(chat === 'max' ? 'max' : 'open')} aria-haspopup="dialog">
      <span className={'hm-eddie-img' + (shut ? ' shut' : '')} aria-hidden="true">
        <img className="hm-open" src={`/eddie/eddie-${POSE}.webp`} alt="" draggable="false" />
        <img className="hm-shut" src={`/eddie/blink/eddie-${POSE}.webp`} alt="" draggable="false" />
      </span>
      <span className="hm-eddie-label">Ask Eddie</span>
    </button>
    {chat !== 'closed' && <EddieBuddy d={d} running={running} onNamed={onNamed} size={chat} setSize={setChat} face={`/eddie/head/eddie-${POSE}.webp`} />}
  </>
}

function GoalSheet({ d, onClose, onSaved }) {
  const [goal, setGoal] = useState(d.goal_minutes); const [date, setDate] = useState(d.exam_date); const [err, setErr] = useState('')
  const [nick, setNick] = useState(d.me.profile?.nickname || '')
  async function save() {
    try { await api('/api/student/profile', { method: 'PUT', body: { goal_minutes: +goal, exam_date: date || '', nickname: nick } }); onSaved() } catch (e) { setErr(e.message) }
  }
  return <Sheet title="You and your goals" onClose={onClose} footer={<button className="btn primary lg block" onClick={save}>Save</button>}>
    {err && <div className="err">{err}</div>}
    <Field label="What should Eddie call you?" hint="Leave empty to use your first name"><input className="input" value={nick} maxLength={30} onChange={e => setNick(e.target.value)} placeholder={d.me.name.split(' ')[0]} /></Field>
    <Field label="Minutes of study a day"><div className="chips">{[10, 20, 30, 45, 60, 90].map(m => <button key={m} type="button" className={'chip' + (+goal === m ? ' on' : '')} onClick={() => setGoal(m)}>{m} min</button>)}</div></Field>
    <Field label="Exam date (optional)" hint="Home counts down to it"><input className="input" type="date" value={date} onChange={e => setDate(e.target.value)} /></Field>
  </Sheet>
}

// The demo student's quick start (EDUVERSE_DEMO=1): the fixed Unit 1 test
function DemoStart() {
  const [s, setS] = useState(null)
  useEffect(() => { api('/api/demo/status').then(setS).catch(() => {}) }, [])
  if (!s?.is_demo_student || !s.test) return null
  return <div className="card demo-start"><div><div className="k">Unit test</div><b>Unit 1 · {s.test.title}</b><div className="muted">Three questions. Eddy explains every answer that goes wrong.</div></div>
    <Link className="btn primary" to={`/student/test/${s.test.book_id}/${s.test.chapter}?level=demo`}><Icon n="play" s={15} />Take the test</Link></div>
}

export default function Home() {
  const { data: d, reload } = useLoad('/api/student/home'); const toast = useToast()
  const [goalOpen, setGoalOpen] = useState(false)
  // the goal card fills once, the first time Home is opened on the day the goal is passed
  const day = new Date().toDateString(), [filled] = useState(() => localStorage.getItem('ev_goal_fill'))
  const fill = !!d && d.today_minutes >= d.goal_minutes && filled !== day
  useEffect(() => { if (fill) localStorage.setItem('ev_goal_fill', day) }, [fill, day])
  if (!d) return <Page title="Home"><div className="empty">Loading</div></Page>
  const first = callName(d.me.name, d.me.profile || {})
  const running = openTest()
  const c = d.continue, x = d.last_exam
  // the book to carry on with: the one read last, or else any half-read one
  const reading = c || d.books.find(b => b.track !== 'exam' && b.readable && b.owned && b.progress > 0 && b.progress < 100)
  const startBook = !reading && d.books.find(b => b.track !== 'exam' && b.readable && b.owned)   // given a book, not started yet
  // what home() says about the book being read; Home and home() choose it alike, and this keeps them from disagreeing
  const at = reading && d.reading?.book_id === reading.id ? d.reading : null
  // Your Progress is across all the student's books, the mean of the shelf's own "N% read" over the readable
  // textbooks (exam packs have no read percent); with fewer than two it would be the hero's donut again, so no number
  const texts = d.books.filter(b => b.track !== 'exam' && b.readable)
  const overall = texts.length > 1 ? Math.round(texts.reduce((a, b) => a + (b.progress || 0), 0) / texts.length) : null
  const untested = at?.untested
  // The quick actions: Unit test only when there is an untested unit (reading.untested). Due Today is not one: its card
  // is right below, with the same count and the same way in.
  const actions = [
    untested && reading && { k: 'test', to: `/student/test/${reading.id}/${untested.chapter}`, t: 'Unit Test', s: plural(untested.questions, 'Question'), g: 'calendar' },
    { k: 'progress', to: '/student/progress', t: 'Your Progress', s: overall != null ? `${overall}% across ${texts.length} books` : 'See how you are doing', g: 'progress' },
    { k: 'map', to: '/student/map', t: 'Learning Map', s: 'Explore', g: 'pin' },
  ].filter(Boolean)
  return (
    <div className="page home hm">
      <div className="hello">
        <div><h1>{greet()}, {first}</h1><div className="muted">{[d.me.class, d.me.school || d.me.board || d.me.profile?.exam].filter(Boolean).join(' · ') || 'Welcome to EduVerse'}</div></div>
      </div>
      {d.nudge && <div className="note hm-note" role="status"><b>{d.nudge.from}</b> is checking in on your reading. Pick up where you left off today{c ? <> with <Link to={`/student/read/${c.id}`}>{c.title}</Link></> : ''}.</div>}
      {d.rules.exam_mode && <div className="note hm-note" style={{ borderLeft: '3px solid var(--red)' }}><b>{d.rules.exam_mode}</b> is on for your class. Explanations are short and exam focused until it ends.</div>}

      {/* the day in three numbers, three small cards side by side */}
      <div className="hm-stats">
        <button type="button" className={'hm-card hm-stat' + (fill ? ' fill' : '')} onClick={() => setGoalOpen(true)} title="Change today's goal">
          <span className="hm-ic"><Glyph n="clock" s={22} w={1.6} /></span><span><b>{d.today_minutes} / {d.goal_minutes} min</b><small>Today's Goal</small></span></button>
        <div className="hm-card hm-stat"><span className="hm-ic"><Flame /></span><span><b>{d.streak ? plural(d.streak, 'day') : 'Start today'}</b><small>{d.streak ? 'streak' : 'a streak starts with one day'}</small></span></div>
        <div className="hm-card hm-stat"><span className="hm-ic"><Glyph n="check" s={22} w={1.6} /></span><span><b>{d.today_questions}</b><small>Practised today</small></span></div>
      </div>

      {/* the hero: still the old one (Part 2 replaces it), stretched to the content width */}
      <div className="hm-hero">
        {running ? <Link className="hero" to={`/student/exam/${running.bid}?tab=tests`}><div className="hero-body"><div className="k">Test in progress</div><h2>{running.title}</h2>
            <div className="muted">{Object.keys(running.answers || {}).length} of {running.questions.length} answered. Your answers are saved on this device.</div></div>
            <span className="btn primary lg inline"><Icon n="play" s={16} />Resume test</span></Link>
          : reading ? <Hero b={reading} at={at} />
          : x ? <Link className="hero" to={`/student/exam/${x.id}?tab=practice`}><div className="hero-body"><div className="k">Keep practising</div><h2>{x.title}</h2>
            <div className="muted">{x.practised ? `${plural(x.practised, 'question')} practised so far. Pick up where you left off.` : 'Start with a few questions. Every answer shows you the solution.'}</div></div>
            <span className="btn primary lg inline">{x.practised ? 'Continue' : 'Start practising'}</span></Link>
          : startBook ? <Link className="hero" to={'/student/read/' + startBook.id}><Book3D b={startBook} size="sm" /><div className="hero-body"><div className="k">{startBook.owned === 'school' ? 'From your school' : 'Your book'}</div><h2>{startBook.title}</h2>
            <div className="muted">Start with Unit 1. Tap any highlighted word and Eddie explains it.</div></div>
            <span className="btn primary lg inline">Start reading</span></Link>
          : <Link className="hero" to={d.store_on ? '/student/store' : '/student/books'}><div className="hero-body"><div className="k">Start here</div><h2>Find your textbooks and exam packs</h2>
            <div className="muted">Pick your board and class, or the exam you are preparing for.</div></div><span className="btn primary lg inline">Browse</span></Link>}
        <DemoStart />
      </div>

      <nav className="hm-actions" aria-label="Quick actions" style={{ '--n': actions.length }}>
        {actions.map(a => <Link key={a.k} className="hm-card hm-action" to={a.to}><Sq n={a.g} />
          <span className="hm-ht"><b>{a.t}</b><span className="hm-muted">{a.s}</span></span><span className="hm-chev"><Glyph n="chevron" s={16} /></span></Link>)}
      </nav>

      <div className="hm-grid">
        <div className="hm-col">
          <DueCard r={d.revise} worst={d.worst} />
        </div>
        <div className="hm-col">
          <ExamWeek date={d.exam_date} onSet={() => setGoalOpen(true)} book={reading} rest={at?.left} goal={d.goal_minutes} week={d.week} streak={d.streak} />
          <MyBooks d={d} />
        </div>
        <div className="hm-col hg-l">
          <Cheer d={d} />
          <AskEddie d={d} running={running} onNamed={reload} />
        </div>
      </div>

      {goalOpen && <GoalSheet d={d} onClose={() => setGoalOpen(false)} onSaved={() => { setGoalOpen(false); toast('Saved'); reload() }} />}
    </div>
  )
}
