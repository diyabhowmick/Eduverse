import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../api'
import { useLoad, Page, Icon, Sheet, Field, useToast, plural } from '../../ui'
import { openPath } from './common'
import Book3D from '../../Book3D'
import HeroBook from './HeroBook'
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

/* The hero: a red banner (public/home/hero-bg.png, 7:1), the same in each of its states. Everything is placed in
   percentages of the hero's width (cqw: it is a size container) so it scales as one picture. On the left a book stands
   on a glowing pedestal (public/home/pedestal.png): its cover, or the dark generic cover when it has no image, turned in
   space in CSS (home.css: the hero's book), with a spine in a dark shade of the book's tint, a shadow falling right and
   the pedestal's light on it. With no book (no books at all) the pedestal stands alone and still glows. Then the
   eyebrow, the title and a meta line; the progress as a donut over the button (no donut where there is no progress to
   show: the button takes its place); and Eddie, thumbs up, free to overhang the bottom edge rather than be cut off by
   it (hidden below 1100px). Each state below fills it in. */
const PED = 1100 / 340                                   // pedestal.png's width over its height
const DONUT = 2 * Math.PI * 50
function HeroBanner({ book, to, label, eyebrow, title, meta, pct, button }) {
  const p = pct == null ? null : Math.max(0, Math.min(100, Math.round(pct)))
  return <Link className="ev-hero" to={to} aria-label={label}>
    <img className="ev-ped" src="/home/pedestal.png" alt="" draggable="false" style={{ '--ped': PED }} />
    {book && <HeroBook b={book} />}
    <span className="hm-hero-t">
      <span className="ev-hero-k">{eyebrow}</span>
      <span className="ev-hero-h">{title}</span>
      <span className="ev-hero-m">{meta.filter(Boolean).join('  \u2022  ')}</span>
    </span>
    <span className="hm-hero-go" aria-hidden="true">
      {p != null && <svg className="hm-donut" viewBox="0 0 109 109"><circle cx="54.5" cy="54.5" r="50" fill="none" stroke="rgba(255,255,255,.3)" strokeWidth="9" />
        <circle cx="54.5" cy="54.5" r="50" fill="none" stroke="#fff" strokeWidth="9" strokeLinecap="round" strokeDasharray={`${DONUT * p / 100} ${DONUT}`} transform="rotate(-90 54.5 54.5)" />
        <text x="54.5" y="54.5" textAnchor="middle" dominantBaseline="central" fill="#fff" fontSize="22" fontWeight="700">{p}%</text></svg>}
      <span className="ev-hero-btn">{button}</span>
    </span>
    <img className="hm-hero-eddie" src="/eddie/eddie-thumbs-up.webp" alt="" draggable="false" />
  </Link>
}

// The book being read: the section to continue, the book, unit and when it was last read; the book's progress.
function Hero({ b, at }) {
  const sec = at?.section, unit = at?.chapter ?? b.position?.chapter
  const book = b.grade && b.subject ? `Class ${b.grade} ${b.subject}` : b.title
  const pct = Math.max(0, Math.min(100, Math.round(b.progress || 0)))
  const name = sec ? `${sec.number} ${sec.title}` : b.title
  return <HeroBanner book={b} to={openPath(b)} label={`Continue ${name}, ${pct}% of ${b.title} read`} eyebrow="Continue Learning" title={name}
    meta={[book, unit != null && `Unit ${unit}`, ago(b.last_read) || 'Pick up where you stopped']} pct={pct} button="Continue" />
}

/* To do: what the teacher has set for the class and this student has not done yet (/api/student/assignments, soonest
   due first). A row says what it is, the book and chapter and when it is due, red once the date has passed, as on the
   teacher's list; the teacher's note sits under it. Tapping opens the chapter, or starts its chapter test (the level that
   counts it done). Nothing set: no card at all. */
const dueLine = iso => {
  const n = daysTo(iso), on = new Date(iso + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
  return n < 0 ? `Overdue · was due ${on}` : n === 0 ? 'Due today' : n === 1 ? 'Due tomorrow' : n < 7 ? `Due in ${n} days` : `Due ${on}`
}
function ToDo({ items }) {
  if (!items?.length) return null
  return <section className="ev-card hm-card hm-todo" aria-label="To do">
    <div className="hm-head"><Sq n="check" /><div className="hm-ht"><b>To Do</b><span className="hm-muted">Set by your teacher · {items.length}</span></div></div>
    <ul className="hm-todo-rows">{items.map(a => {
      const title = a.chapter_title || `Chapter ${a.chapter}`
      const to = a.kind === 'test' ? `/student/test/${a.book_id}/${a.chapter}?level=chapter` : `/student/read/${a.book_id}?ch=${a.chapter}`
      return <li key={a.id}>
        <Link className={'hm-todo-row' + (a.overdue ? ' late' : '')} to={to}>
          <i className={'hm-dot' + (a.overdue ? ' red' : '')} />
          <span className="hm-todo-t"><b>{a.kind === 'test' ? `Chapter test: ${title}` : `Read ${title}`}</b>
            <span className="hm-muted">{a.book_title} · Chapter {a.chapter}</span></span>
          <span className="hm-todo-due">{dueLine(a.due_on)}</span>
          <span className="hm-chev"><Glyph n="chevron" s={16} /></span>
        </Link>
        {a.note && <p className="hm-todo-note">“{a.note}”</p>}
      </li>
    })}</ul>
  </section>
}

// When a test left running on this device was started: "Started 12 minutes ago", "Started yesterday".
const startedAgo = t => { if (!t) return ''; const m = Math.floor((Date.now() - t) / 60000)
  if (m < 1) return 'Started just now'; if (m < 60) return `Started ${plural(m, 'minute')} ago`
  const h = Math.floor(m / 60); if (h < 24) return `Started ${plural(h, 'hour')} ago`
  const d = Math.floor(h / 24); return d === 1 ? 'Started yesterday' : `Started ${d} days ago` }

// A test left running on this device (TestRunner keeps it in localStorage): the question it is on, when it began, and
// how much of it is answered; on the pedestal, the pack it belongs to.
function TestHero({ t, books }) {
  const n = t.questions?.length || 0, answered = Object.keys(t.answers || {}).length
  const at = Math.min((t.idx ?? 0) + 1, n || 1)
  return <HeroBanner book={books.find(b => b.id === t.bid)} to={`/student/exam/${t.bid}?tab=tests`} label={`Resume ${t.title}: ${answered} of ${n} answered`}
    eyebrow="Test in progress" title={t.title} meta={[n && `Question ${at} of ${n}`, startedAgo(t.started)]} pct={n ? answered / n * 100 : null} button="Resume test" />
}

// The exam pack practised last (home()'s last_exam): the chapter it was on and how far through that chapter's questions
// the student is (the pack as a whole when its questions have no chapter); the pack's cover on the pedestal.
function PracticeHero({ x }) {
  const total = x.total || 0, done = Math.min(x.done ?? x.practised ?? 0, total || Infinity)
  const to = `/student/exam/${x.id}?tab=practice${x.chapter ? '&chapter=' + encodeURIComponent(x.chapter) : ''}`
  return <HeroBanner book={x} to={to} label={`Continue practice: ${x.chapter || x.title}`} eyebrow="Continue practice" title={x.chapter || x.title}
    meta={[x.chapter && x.title, total ? `${done} of ${plural(total, 'question')} done` : x.practised ? `${plural(x.practised, 'question')} done` : 'Start with a few questions']}
    pct={total ? done / total * 100 : null} button="Continue practice" />
}

// A book the student has and has never opened, what a new student sees first: where it begins, the first unit and its
// first section (study/places, which lists each book's units and sections). No donut: an empty ring reading 0% is no
// welcome.
function StartHero({ b }) {
  const [first, setFirst] = useState(null)
  useEffect(() => {
    let live = true
    api('/api/student/study/places').then(r => {
      const bk = (r.books || []).find(x => x.book_id === b.id), ch = bk?.chapters?.find(c => c.number > 0) || bk?.chapters?.[0]
      if (live && ch) setFirst({ ch, sec: ch.sections?.find(s => /^\d/.test(s.title)) || ch.sections?.[0] })
    }).catch(() => {})
    return () => { live = false }
  }, [b.id])
  const meta = first ? [`Unit ${first.ch.number}${first.ch.title ? ': ' + first.ch.title : ''}`, first.sec?.title] : ['Start with Unit 1']
  const to = first?.sec ? `/student/read/${b.id}?ch=${first.ch.number}&sec=${encodeURIComponent(first.sec.id)}` : '/student/read/' + b.id
  return <HeroBanner book={b} to={to} label={`Start reading ${b.title}`} eyebrow="Start here" title={b.title} meta={meta} button="Start reading" />
}

// No books at all: the pedestal stands empty, and the way to the books.
const WelcomeHero = ({ store }) => <HeroBanner to={store ? '/student/store' : '/student/books'} label="Find your books" eyebrow="Welcome to EduVerse"
  title="Let's find your books" meta={['Pick your board and class, and your textbooks appear.']} button={store ? 'Browse the store' : 'My books'} />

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
const Sq = ({ n, white }) => <span className={'ev-icon-sq' + (white ? ' white' : '')}><Glyph n={n} /></span>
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
  return <section className="ev-card hm-card hm-due" aria-label="Due today">
    <div className="hm-head"><Sq n="calendar" /><div className="hm-ht"><b>Due Today</b><span className="hm-muted">{due ? cards(due) : 'Nothing due'}</span></div>
      <Link className="ev-pill-red" to="/student/revise">View All <span aria-hidden="true">→</span></Link></div>
    {first ? <QuickCheck c={first} /> : !due && <div className="hm-muted hm-gap">Nothing to revise today.</div>}
    {rows.length > 0 && <><hr className="hm-rule" /><ul className="hm-rows">{rows.map(x => <li key={x.key}><i className={'hm-dot ' + x.dot} />
      <span className="hm-name">{x.name}</span><span className="hm-count">{x.count}</span>{x.act}</li>)}</ul></>}
    {due > 0 && <Link className="ev-pill-red wide" to="/student/revise"><Glyph n="clock" s={15} />{due > 1 ? `Do all ${due}` : 'Revise it'} - about {revMin(due)} min</Link>}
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
  return <section className="ev-card hm-card hm-ew">
    <div className="hm-exam">
      <div className="hm-head"><Sq n="calendar" /><div className="hm-ht"><div className="hm-exam-top"><b>Your Exam</b>
          <button type="button" className="ev-pill-white" onClick={onSet}>{ahead ? 'Change' : 'Set date'}</button></div>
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

// My books: the covers in a row, the subject beneath each and how far it is read under that (visible, not hover text:
// phones have no hover), then the ones on the way for their class, whose covers already say Coming soon.
function MyBooks({ d }) {
  const soon = d.upcoming || []
  return <section className="ev-card hm-card hm-books">
    <div className="hm-wh"><b>My Books</b><Link className="hm-link" to="/student/books">All</Link>
      {d.store_on && <Link className="hm-link red" to="/student/store">Browse the store <span aria-hidden="true">→</span></Link>}</div>
    {d.books.length + soon.length ? <div className="hm-shelf">
      {d.books.map(b => <Link key={b.id} className="hm-book" to={b.readable && b.owned ? openPath(b) : '/student/books'}>
        <Book3D b={b} size="sm" /><span>{b.track === 'exam' ? b.title : b.subject || b.title}</span>
        <small>{b.track === 'exam' ? 'Exam pack' : !b.readable ? 'Being prepared' : b.progress ? b.progress + '% read' : 'Not started'}</small></Link>)}
      {soon.map(b => <div key={b.id} className="hm-book soon" title="Coming soon"><Book3D b={b} size="sm" /><span>{b.subject || b.title}</span></div>)}
    </div> : <div className="hm-muted">{d.me.individual ? 'Nothing yet. Pick your textbooks or an exam pack from the store.' : 'No books yet. Your school assigns books to your class, or get one from the store.'}</div>}
  </section>
}

// The encouragement at the top of the right column: one line from the day's numbers, and the way to Progress.
function Cheer({ d }) {
  const sub = d.streak ? `${plural(d.streak, 'day')} in a row. Keep it going.`
    : d.today_minutes ? `${d.today_minutes} minutes today. Every one counts.` : 'A few minutes today is a great start.'
  return <section className="ev-card ev-card-pink hm-card hm-cheer">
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
  const todo = useLoad('/api/student/assignments')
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
    <div className="page home hm ev-page">
      <div className="hello">
        <div><h1>{greet()}, {first}</h1><div className="muted">{[d.me.class, d.me.school || d.me.board || d.me.profile?.exam].filter(Boolean).join(' · ') || 'Welcome to EduVerse'}</div></div>
      </div>
      {d.nudge && <div className="note hm-note" role="status"><b>{d.nudge.from}</b> is checking in on your reading. Pick up where you left off today{c ? <> with <Link to={`/student/read/${c.id}`}>{c.title}</Link></> : ''}.</div>}
      {d.rules.exam_mode && <div className="note hm-note" style={{ borderLeft: '3px solid var(--red)' }}><b>{d.rules.exam_mode}</b> is on for your class. Explanations are short and exam focused until it ends.</div>}

      <ToDo items={todo.data} />

      {/* the day in three numbers, three small cards side by side */}
      <div className="hm-stats">
        <button type="button" className={'ev-card hm-card hm-stat' + (fill ? ' fill' : '')} onClick={() => setGoalOpen(true)} title="Change today's goal">
          <span className="hm-ic"><Glyph n="clock" s={22} w={1.6} /></span><span><b>{d.today_minutes} / {d.goal_minutes} min</b><small>Today's Goal</small></span></button>
        <div className="ev-card hm-card hm-stat"><span className="hm-ic"><Flame /></span><span><b>{d.streak ? plural(d.streak, 'day') : 'Start today'}</b><small>{d.streak ? 'streak' : 'a streak starts with one day'}</small></span></div>
        <div className="ev-card hm-card hm-stat"><span className="hm-ic"><Glyph n="check" s={22} w={1.6} /></span><span><b>{d.today_questions}</b><small>Practised today</small></span></div>
      </div>

      {/* the hero: still the old one (Part 2 replaces it), stretched to the content width */}
      <div className="hm-hero">
        {/* the same banner in every state, in the order they have always taken: a test running, the book being read, the
            exam pack practised last, a book not yet opened, no books */}
        {running ? <TestHero t={running} books={d.books} />
          : reading ? <Hero b={reading} at={at} />
          : x ? <PracticeHero x={x} />
          : startBook ? <StartHero b={startBook} />
          : <WelcomeHero store={d.store_on} />}
        <DemoStart />
      </div>

      <nav className="hm-actions" aria-label="Quick actions" style={{ '--n': actions.length }}>
        {actions.map(a => <Link key={a.k} className="ev-card hm-card hm-action" to={a.to}><Sq n={a.g} />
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
