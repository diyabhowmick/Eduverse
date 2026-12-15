import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../api'
import { useLoad, Page, Ring, Icon, Sheet, Field, useToast, plural } from '../../ui'
import { openPath } from './common'
import Book3D from '../../Book3D'
import '../../study.css'
import EddieBuddy, { PlanList, planFor } from '../../EddieBuddy'
import { EddieBot } from '../../Eddie'
import { callName } from '../../callname'

const greet = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening' }
// minutes left are quoted only from this many up: under it the sections alone ("1 section left"), on the strip and
// the exam card alike; a minute or two is not worth quoting
const QUOTE_MIN = 5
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

// Continue: one row, and the lead of the page: the deepest surface and its one red button. The headline is the section
// the student stopped in ("2.1 Rest and Motion", home()'s reading.section) with the book as the eyebrow; a unit's
// opening has no number, so there the book's title stays the headline. Under it the unit and when, and how often the
// unit came up in past papers when there are enough of them to say (past_topics.unit_papers).
function ContinueCard({ b, at }) {
  const sec = at?.section, unit = at?.chapter ?? b.position?.chapter, pp = at?.past_papers
  return <Link className="card home-cont" to={openPath(b)}>
    <Book3D b={b} size="sm" />
    <div className="hc-t"><div className="k">Continue reading{sec ? ` · ${b.title}` : unit != null ? ` · Unit ${unit}` : ''}</div>
      <h2>{sec ? `${sec.number} ${sec.title}` : b.title}</h2>
      <div className="muted">{[sec && unit != null && `Unit ${unit}`, ago(b.last_read) || 'Pick up where you stopped'].filter(Boolean).join(' · ')}</div>
      {pp && <div className="hc-pp">Unit {unit} came up in <b>{pp.hits} of the last {pp.of}</b> {pp.exam} papers</div>}</div>
    <Ring value={b.progress} max={100} size={52} stroke={5}><span>{b.progress}%</span></Ring>
    <span className="btn primary">Continue</span></Link>
}

// Due today names what is due, from the cards' own topics (study.due_groups): a mistake "4 wrong", a saved explanation
// "not sure", a word to recall, notes.
const revMin = due => Math.max(2, Math.round(Math.min(due, 20) * 1.3))   // a session is at most 20 cards
const DUE = { mistake: ['mistake', n => `${n} wrong`], saved: ['saved', n => n === 1 ? 'not sure' : `${n} not sure`],
  word: ['word', n => n === 1 ? 'to recall' : `${n} to recall`], note: ['notes', n => n === 1 ? '1 note' : `${n} notes`] }
// The first card Revise would deal (study.summary's first), face up above the topics: its question, and its answer
// a tap away. Grading stays on Revise, where the whole session is.
function FirstCard({ c }) {
  const [shown, setShown] = useState(false)
  return <div className="due-first"><div className="df-k">{c.where || 'First card'}</div>
    <p className="df-q">{c.front}</p>
    {shown ? <p className="df-a">{c.back || 'No answer saved on this card.'}</p>
      : <button type="button" className="linkbtn" onClick={() => setShown(true)} aria-expanded="false">Show the answer</button>}</div>
}
function DueToday({ r }) {
  const due = r?.due || 0, groups = r?.groups || [], first = r?.first?.[0]
  return <div className="card hc"><div className="card-h"><h3>Due today</h3><span className="sub">{due ? plural(due, 'card') : ''}</span></div>
    <div className="card-b">{!due ? <div className="muted">Nothing to revise today.</div> : <>
      {first && <FirstCard key={first.id} c={first} />}
      {groups.length > 0 ? <ul className="due-list">{groups.map(g => <li key={g.kind + g.where}><i className={'due-dot ' + (DUE[g.kind] || DUE.note)[0]} />
        <span className="due-w">{g.where}</span><span className="due-n">{(DUE[g.kind] || DUE.note)[1](g.count)}</span></li>)}</ul>
        : <div className="muted">{plural(due, 'card')} to revise</div>}
      <Link className="btn sm" to="/student/revise">{due > 1 ? `Do all ${due}` : 'Revise it'} · about {revMin(due)} min</Link></>}</div></div>
}

// The exam date, its own card at the top of the right column: a plan once a future date is set (the days left, large,
// the date, and how far through the book being read the student is), an invitation until then, and the passed date
// as it was. With what is left of the book (reading.left: unread sections at the reader's pace) and the daily goal, one
// sentence of arithmetic: the days to spare, or the minutes a day that would finish it in time.
function planLine(left, mins, goal, title) {
  if (!mins || !goal || left == null || left < 1) return ''
  const need = Math.ceil(mins / goal)
  return need <= left ? `At ${goal} minutes a day you finish ${title} ${need === left ? 'just in time' : `with ${plural(left - need, 'day')} to spare`}.`
    : `At ${goal} minutes a day ${title} takes ${plural(need, 'day')}. ${Math.ceil(mins / left)} minutes a day finishes it in time.`
}
function ExamCard({ date, onSet, book, rest, goal }) {
  const left = daysTo(date)
  const when = date ? new Date(date + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) : ''
  const ahead = left != null && left >= 0
  if (ahead) return <div className="card home-exam hx-plan">
    <div className="hx-top"><div className="k">Your exam</div><button type="button" className="btn sm" onClick={onSet}>Change</button></div>
    <div className="hx-days">{left === 0 ? 'It is today. Good luck!' : <><b>{left}</b> {left === 1 ? 'day' : 'days'} to go</>}</div>
    <div className="muted">{when}</div>
    {book && <div className="hx-read"><div className="hx-bar" role="progressbar" aria-valuenow={book.progress} aria-valuemin={0} aria-valuemax={100} aria-label={book.title + ' read'}>
      <i style={{ width: book.progress + '%' }} /></div><small>{book.progress}% of {book.title} read{rest?.sections ? ` · ${plural(rest.sections, 'section')} left${rest.minutes >= QUOTE_MIN ? `, about ${rest.minutes} min` : ''}` : ''}</small></div>}
    {book && left > 0 && planLine(left, rest?.minutes, goal, book.title) && <p className="hx-say">{planLine(left, rest.minutes, goal, book.title)}</p>}
  </div>
  return <div className="card home-exam">
    <span className="hx-ic" aria-hidden="true"><Icon n="clock" s={20} /></span>
    <div className="hx-t"><div className="k">Your exam</div>
      {ahead ? <><h3>{left === 0 ? 'It is today. Good luck!' : <><b>{plural(left, 'day')}</b> to go</>}</h3><div className="muted">{when}</div></>
        : date ? <><h3>That date has passed</h3><div className="muted">It was {when}. Set the next one and Home counts down to it.</div></>
        : <><h3>Set your exam date</h3><div className="muted">Home counts down to it, so Eddie can plan your days.</div></>}</div>
    <button type="button" className="btn" onClick={onSet}>{ahead ? 'Change' : 'Set date'}</button>
  </div>
}

// This week, a bar a day in its own colour (red is kept for what to do next; the time studied is a record, not a task).
// A day with study grows its bar on first paint; a day with none is a flat line and a muted dot, quiet rather than an
// empty gap that reads as missing data.
// The streak line shows only when the streak is at risk: studied yesterday, nothing yet today. Home's streak counts
// back from today and stops at a day without a second of study, so it is 0 exactly when today has none; yesterday's
// bar then says whether there was a streak to keep.
function Week({ week, streak }) {
  const total = week.reduce((a, w) => a + w.minutes, 0), max = Math.max(10, ...week.map(w => w.minutes))
  const atRisk = !streak && week.length === 7 && week[5].minutes > 0
  return <div className="card hc"><div className="card-h"><h3>This week</h3><span className="sub">{total} minutes</span></div>
    <div className="card-b">{total > 0 ? <div className="weekbars wk">{week.map((w, i) => {
      const day = new Date(w.day + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short' })
      return <div key={w.day} title={w.minutes ? `${day}: ${w.minutes} min` : `${day}: no study`}>
        {w.minutes ? <i style={{ height: (w.minutes / max * 70 + 4) + 'px', '--i': i }} /> : <i className="none" />}<span>{day}</span></div>
    })}</div>
      : <div className="muted">Nothing yet this week. A few minutes today starts the chart.</div>}
      {atRisk && <div className="hw-streak">10 minutes today keeps your streak alive.</div>}</div></div>
}

// Worth fixing first: the topic with the most open mistakes (home()'s worst, the same count the Progress page shows) and
// what fixes it. The topic links to where it is taught (the section in the book, or the pack's practice on it); Quick
// fix is on Revise's weak topics. The strip may already name a topic: then this card takes the runner-up. A second
// row: the first unit up to the one being read that has a test the student has not taken (reading.untested).
function WorthFixing({ worst, skip, untested, book }) {
  const w = (worst || []).find(t => t.topic !== skip)
  if (!w && !untested) return null
  return <div className="card hc hw-fix"><div className="card-h"><h3>Worth fixing first</h3></div>
    <div className="card-b">
      {w && <div className="hw-row"><div className="hw-t">{w.to.startsWith('/student/revise') ? <b>{w.topic}</b> : <Link to={w.to}><b>{w.topic}</b></Link>}
        <small>{plural(w.count, 'mistake')} still open</small></div>
        <Link className="btn sm" to="/student/revise?tab=weak">Quick fix</Link></div>}
      {untested && book && <div className="hw-row"><div className="hw-t"><b>Unit {untested.chapter}{untested.title ? ` · ${untested.title}` : ''}</b>
        <small>Test not taken yet · {plural(untested.questions, 'question')}</small></div>
        <Link className="btn sm" to={`/student/test/${book.id}/${untested.chapter}`}>Take it</Link></div>}</div></div>
}

// Eddie's strip: one thing he would say, filled from what Home already has (a template, never a model call on load),
// and a way into his chat box. The first that can be filled: the topic of the book being read that the student found
// hardest in tests (reading.hard, the unit being read first) and what is left of that unit; the cards due today; the
// section they stopped in. None: no strip. The Eddie is EddieBot, the same drawing the old Eddie card used, small; his
// blink and bob here are the strip's own (polish.css). Links carry the reader's section id, which is what it scrolls to.
const readTo = (id, ch, sec) => `/student/read/${id}` + (ch != null ? `?ch=${ch}` + (sec ? '&sec=' + encodeURIComponent(sec) : '') : '')
function stripSay(d, b, at) {
  const unit = at?.chapter, hard = at?.hard, rest = at?.left
  if (hard) {
    const left = unit != null && rest ? (rest.unit_sections ? ` Unit ${unit} has ${plural(rest.unit_sections, 'section')} left${rest.unit_minutes >= QUOTE_MIN ? `, about ${rest.unit_minutes} minutes` : ''}.` : ` You have read all of Unit ${unit}.`) : ''
    const name = <Link to={readTo(b.id, hard.chapter, hard.section_id)}>{hard.name}</Link>
    return hard.chapter === unit ? <>In Unit {unit} you found {name} hard last time. Start there?{left}</>
      : <>You found {name} hard {hard.chapter != null ? `in Unit ${hard.chapter} ` : ''}last time.{left}</>
  }
  const due = d.revise?.due || 0
  if (due) return <>{plural(due, 'card')} due today, about {revMin(due)} minutes.</>
  const sec = at?.section
  if (sec) return <>You stopped in <Link to={readTo(b.id, unit, sec.id)}>{sec.number} {sec.title}</Link> of {b.title}. Pick up from there?</>
  return null
}
function EddieStrip({ say, onAsk }) {
  return <div className="card eh-strip">
    <span className="eh-bot" aria-hidden="true"><EddieBot size={44} jet={false} /></span>
    <div className="eh-t"><div className="k">Eddie · your EduVerse guide</div><p>{say}</p></div>
    <button type="button" className="btn sm" onClick={onAsk}>Ask Eddie</button>
  </div>
}

// My books, as a shelf: the books the student has, then the ones on the way for their class marked Coming soon (as the
// store marks them). home() already sends both; nothing needs uploading for the row to fill. With one or two, the covers
// and the store button share a row, so the card is as tall as one cover rather than a shelf with gaps.
function MyBooks({ d }) {
  const soon = d.upcoming || [], n = d.books.length + soon.length
  return <div className={'card home-books' + (n > 0 && n <= 2 ? ' few' : '')}><div className="card-h"><h3>My books</h3><Link className="linkbtn" to="/student/books">All</Link></div>
    <div className="card-b">{d.books.length + soon.length ? <div className="hb-shelf">
      {d.books.map(b => <Link key={b.id} className="hb-item" to={b.readable && b.owned ? openPath(b) : '/student/books'}>
        <Book3D b={b} size="sm" /><b>{b.track === 'exam' ? b.title : b.subject || b.title}</b>
        <small>{b.track === 'exam' ? 'Exam pack' : !b.readable ? 'Being prepared' : b.progress ? b.progress + '% read' : 'Not started'}</small></Link>)}
      {soon.map(b => <div key={b.id} className="hb-item soon">
        <Book3D b={b} size="sm" /><b>{b.subject || b.title}</b><small>Coming soon</small></div>)}
    </div> : <div className="muted">{d.me.individual ? 'Nothing yet. Pick your textbooks or an exam pack from the store.' : 'No books yet. Your school assigns books to your class, or get one from the store.'}</div>}
      {d.store_on && <Link className="btn sm" to="/student/store">Browse the store</Link>}</div></div>
}

// Eddie on a ledge along the bottom of Home, the one Eddie on the page. He has no legs, so he waddles (EddieBot's
// walking): in from off the left edge to the middle, stops, happy eyes, waves and says hello with an offer of help,
// holds it about ten seconds, the words fade, and he carries on off the right edge. Out of sight he goes back to the
// left, so the loop reads as crossing the page, never pacing back. About 25 seconds a loop. Tap him and his chat box
// opens; the mic opens it already listening. Reduced motion: he stands at the middle, waving, the words shown, nothing
// moving. On a phone only the mic stays (a character covering the page is worse than none), and it opens the box too.
const WALK = 4200, TALK = 10000, FADE = 400, REST = 3400
function Ledge({ first, onTap, onMic }) {
  const calm = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
  const [st, setSt] = useState(calm ? 'talk' : 'start')            // start (off the left) | in | talk | fade | out (to off the right) | gone
  useEffect(() => {
    if (calm) return
    let t, alive = true
    const go = (s, ms, next) => { if (alive) { setSt(s); t = setTimeout(next, ms) } }
    const loop = () => go('in', WALK, () => go('talk', TALK, () => go('fade', FADE, () => go('out', WALK, () => go('start', REST, loop)))))
    t = setTimeout(loop, 800)
    return () => { alive = false; clearTimeout(t) }
  }, [calm])
  const mid = st === 'in' || st === 'talk' || st === 'fade', walking = st === 'in' || st === 'out'
  // 'start' snaps him back off the left edge with no transition, while he is out of sight past the right one
  const left = mid ? 'calc(50% - 30px)' : st === 'out' ? 'calc(100% + 24px)' : '-84px'
  return <div className="ledge">
    <div className="ledge-ed" style={{ left, transitionDuration: walking ? WALK + 'ms' : '0ms' }}>
      {(st === 'talk' || st === 'fade') && <div className={'ed-bubble peek ledge-say' + (st === 'fade' ? ' out' : '')} role="status">Hi {first}! Need a hand with anything? Tap me.</div>}
      <button type="button" className="ledge-bot" onClick={onTap} aria-label="Chat with Eddie" tabIndex={mid ? 0 : -1}>
        <EddieBot size={56} jet={false} walking={walking} waving={st === 'talk'} mood={st === 'talk' || st === 'fade' ? 'happy' : ''} /></button>
    </div>
    <button type="button" className="bd-mic ledge-mic" onClick={onMic} aria-label="Talk to Eddie" title="Talk to Eddie">
      <svg viewBox="0 0 24 24"><path d="M12 15a3 3 0 0 0 3-3V7a3 3 0 0 0-6 0v5a3 3 0 0 0 3 3zM6.5 11.5a5.5 5.5 0 0 0 11 0M12 17v3" /></svg></button>
  </div>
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

// Explore: every board and exam on the store's shelves, one tap to that shelf (v69)
function Explore() {
  const [seg, setSeg] = useState(null)
  useEffect(() => { api('/api/student/store/segments').then(setSeg).catch(() => {}) }, [])
  if (!seg || !(seg.boards.length || seg.exams.length)) return null
  const chip = (to, label, n, soon) => <Link key={label} className="ex-chip" to={to}><b>{label}</b><small>{soon && soon === n ? 'Coming soon' : plural(n, 'book')}</small></Link>
  return <div className="explore"><div className="section-h"><h3>Explore</h3><Link className="muted" style={{ fontSize: 13 }} to="/student/store">Open the store</Link></div>
    {seg.boards.length > 0 && <div className="ex-row"><span className="ex-k">School boards</span>{seg.boards.map(b => chip(`/student/store?board=${encodeURIComponent(b.board)}`, b.board, b.books, b.upcoming))}</div>}
    {seg.exams.length > 0 && <div className="ex-row"><span className="ex-k">Competitive exams</span>{seg.exams.map(x => chip(`/student/store?exam=${encodeURIComponent(x.exam)}`, x.exam, x.packs, x.upcoming))}</div>}
  </div>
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
  // the goal ring fills once, the first time Home is opened on the day the goal is passed
  const day = new Date().toDateString(), [filled] = useState(() => localStorage.getItem('ev_goal_fill'))
  const fill = !!d && d.today_minutes >= d.goal_minutes && filled !== day
  useEffect(() => { if (fill) localStorage.setItem('ev_goal_fill', day) }, [fill, day])
  // Eddie's chat box: closed | open | max | min. hear: bumped by the ledge's mic, so the box opens listening.
  const [chat, setChatState] = useState('closed'); const [hear, setHear] = useState(0)
  const setChat = s => { setChatState(s); if (s === 'closed') { setHear(0); setTimeout(() => document.querySelector('.ledge-mic')?.focus(), 0) } }
  if (!d) return <Page title="Home"><div className="empty">Loading</div></Page>
  const first = callName(d.me.name, d.me.profile || {})
  const running = openTest()
  const c = d.continue, x = d.last_exam
  // the book to carry on with: the one read last, or else any half-read one
  const reading = c || d.books.find(b => b.track !== 'exam' && b.readable && b.owned && b.progress > 0 && b.progress < 100)
  const startBook = !reading && d.books.find(b => b.track !== 'exam' && b.readable && b.owned)   // given a book, not started yet
  const plan = planFor(d, running)
  // what home() says about the book being read; Home and home() choose it alike, and this keeps them from disagreeing
  const at = reading && d.reading?.book_id === reading.id ? d.reading : null
  const say = stripSay(d, reading, at)
  // Today's plan without what the page already shows; an empty plan is no card at all
  const planSkip = ['exam', 'goal', ...(running ? ['test'] : reading && reading === c ? ['read'] : [])]
  const planRows = plan.filter(i => !planSkip.includes(i.id))
  const ask = () => setChat(chat === 'max' ? 'max' : 'open')    // the same as tapping the walking Eddie
  return (
    <div className="page home">
      <div className="hello">
        <div><h1>{greet()}, {first}</h1><div className="muted">{[d.me.class, d.me.school || d.me.board || d.me.profile?.exam].filter(Boolean).join(' · ') || 'Welcome to EduVerse'}</div></div>
        {/* the day in three numbers, on the greeting's line: they were three full-width cards with one number each */}
        <div className="hs-stats">
          <button type="button" className={'hs-stat hs-goal' + (fill ? ' fill' : '')} onClick={() => setGoalOpen(true)} title="Change today's goal">
            <Ring value={d.today_minutes} max={d.goal_minutes} size={30} stroke={4} /><span><b>{d.today_minutes}</b> of {d.goal_minutes} min<small>today's goal</small></span></button>
          <div className="hs-stat"><span className={'hs-ic' + (d.streak ? ' lit' : '')}><Icon n="fire" s={18} /></span><span><b>{d.streak ? plural(d.streak, 'day') : 'Start today'}</b><small>{d.streak ? 'streak' : 'a streak starts with one day'}</small></span></div>
          <div className="hs-stat"><span className="hs-ic"><Icon n="check" s={18} /></span><span><b>{d.today_questions}</b><small>practised today</small></span></div>
        </div>
      </div>
      <div className="stack">
        {d.nudge && <div className="note" role="status"><b>{d.nudge.from}</b> is checking in on your reading. Pick up where you left off today{c ? <> with <Link to={`/student/read/${c.id}`}>{c.title}</Link></> : ''}.</div>}
        {d.rules.exam_mode && <div className="note" style={{ borderLeft: '3px solid var(--red)' }}><b>{d.rules.exam_mode}</b> is on for your class. Explanations are short and exam focused until it ends.</div>}

        {/* two columns: what to do now on the left, the longer view on the right; one column below 1100px, in this order */}
        <div className="home-grid">
          <div className="hg-l">
            {running ? <Link className="hero" to={`/student/exam/${running.bid}?tab=tests`}><div className="hero-body"><div className="k">Test in progress</div><h2>{running.title}</h2>
                <div className="muted">{Object.keys(running.answers || {}).length} of {running.questions.length} answered. Your answers are saved on this device.</div></div>
                <span className="btn primary lg inline"><Icon n="play" s={16} />Resume test</span></Link>
              : reading ? <ContinueCard b={reading} at={at} />
              : x ? <Link className="hero" to={`/student/exam/${x.id}?tab=practice`}><div className="hero-body"><div className="k">Keep practising</div><h2>{x.title}</h2>
                <div className="muted">{x.practised ? `${plural(x.practised, 'question')} practised so far. Pick up where you left off.` : 'Start with a few questions. Every answer shows you the solution.'}</div></div>
                <span className="btn primary lg inline">{x.practised ? 'Continue' : 'Start practising'}</span></Link>
              : startBook ? <Link className="hero" to={'/student/read/' + startBook.id}><Book3D b={startBook} size="sm" /><div className="hero-body"><div className="k">{startBook.owned === 'school' ? 'From your school' : 'Your book'}</div><h2>{startBook.title}</h2>
                <div className="muted">Start with Unit 1. Tap any highlighted word and Eddie explains it.</div></div>
                <span className="btn primary lg inline">Start reading</span></Link>
              : <Link className="hero" to={d.store_on ? '/student/store' : '/student/books'}><div className="hero-body"><div className="k">Start here</div><h2>Find your textbooks and exam packs</h2>
                <div className="muted">Pick your board and class, or the exam you are preparing for.</div></div><span className="btn primary lg inline">Browse</span></Link>}
            <DemoStart />
            {say && <EddieStrip say={say} onAsk={ask} />}
            <DueToday r={d.revise} />
            {/* the rest of today's plan (the old Eddie card's checklist), without what the page already shows: the hero's
                own step, the exam date (its card) and the minutes goal (the greeting line's ring) */}
            {planRows.length > 0 && <PlanList plan={plan} onGoal={() => setGoalOpen(true)} skip={planSkip} />}
          </div>
          <div className="hg-r">
            <ExamCard date={d.exam_date} onSet={() => setGoalOpen(true)} book={reading} rest={at?.left} goal={d.goal_minutes} />
            <WorthFixing worst={d.worst} skip={say && at?.hard ? at.hard.title : undefined} untested={at?.untested} book={reading} />
            <Week week={d.week} streak={d.streak} />
            <MyBooks d={d} />
          </div>
        </div>


        {d.store_on && <Explore />}
        {d.practice.length > 0 && <div><div className="section-h"><h3>Practise next</h3><span className="muted" style={{ fontSize: 13 }}>Chapters where you are losing marks</span></div>
          <div className="suggest">{d.practice.map(s => <Link key={s.book_id + s.chapter} to={`/student/exam/${s.book_id}?tab=practice&chapter=${encodeURIComponent(s.chapter)}`}>
            <b>{s.chapter}</b><span className="muted" style={{ fontSize: 12.5 }}>{s.pack}</span><span className="pct">{s.accuracy}% right in {plural(s.tried, 'try', 'tries')}</span></Link>)}</div></div>}
      </div>
      <Ledge first={first} onTap={() => setChat(chat === 'max' ? 'max' : 'open')} onMic={() => { setChat(chat === 'max' ? 'max' : 'open'); setHear(n => n + 1) }} />
      {chat !== 'closed' && <EddieBuddy d={d} running={running} onNamed={reload} size={chat} setSize={setChat} listen={hear} />}
      {goalOpen && <GoalSheet d={d} onClose={() => setGoalOpen(false)} onSaved={() => { setGoalOpen(false); toast('Saved'); reload() }} />}
    </div>
  )
}
