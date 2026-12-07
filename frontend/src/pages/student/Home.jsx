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

// Continue: one row. The ring and the button sit together, two halves of one fact; the line under the title says when,
// not the percent again.
function ContinueCard({ b }) {
  return <Link className="card home-cont" to={openPath(b)}>
    <Book3D b={b} size="sm" />
    <div className="hc-t"><div className="k">Continue reading</div><h2>{b.title}</h2><div className="muted">{ago(b.last_read) || 'Pick up where you stopped'}</div></div>
    <Ring value={b.progress} max={100} size={52} stroke={5}><span>{b.progress}%</span></Ring>
    <span className="btn primary">Continue</span></Link>
}

// Due today names what is due, from the cards' own topics (study.due_groups): a mistake "4 wrong", a saved explanation
// "not sure", a word to recall, notes.
const DUE = { mistake: ['mistake', n => `${n} wrong`], saved: ['saved', n => n === 1 ? 'not sure' : `${n} not sure`],
  word: ['word', n => n === 1 ? 'to recall' : `${n} to recall`], note: ['note', n => n === 1 ? '1 note' : `${n} notes`] }
function DueToday({ r }) {
  const due = r?.due || 0, groups = r?.groups || []
  return <div className="card hc"><div className="card-h"><h3>Due today</h3><span className="sub">{due ? plural(due, 'card') : ''}</span></div>
    <div className="card-b">{!due ? <div className="muted">Nothing to revise today.</div> : <>
      {groups.length > 0 ? <ul className="due-list">{groups.map(g => <li key={g.kind + g.where}><i className={'due-dot ' + (DUE[g.kind] || DUE.note)[0]} />
        <span className="due-w">{g.where}</span><span className="due-n">{(DUE[g.kind] || DUE.note)[1](g.count)}</span></li>)}</ul>
        : <div className="muted">{plural(due, 'card')} to revise</div>}
      <Link className="btn primary sm" to="/student/revise">Revise now · about {Math.max(2, Math.round(Math.min(due, 20) * 1.3))} min</Link></>}</div></div>
}

// The exam date, as its own card under Today's plan: a countdown once it is set, an invitation until then. It used to be
// a small button on the greeting line, beside the day's numbers.
function ExamCard({ date, onSet }) {
  const left = daysTo(date)
  const when = date ? new Date(date + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) : ''
  const ahead = left != null && left >= 0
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
function Week({ week }) {
  const total = week.reduce((a, w) => a + w.minutes, 0), max = Math.max(10, ...week.map(w => w.minutes))
  return <div className="card hc"><div className="card-h"><h3>This week</h3><span className="sub">{total} minutes</span></div>
    <div className="card-b">{total > 0 ? <div className="weekbars wk">{week.map((w, i) => {
      const day = new Date(w.day + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short' })
      return <div key={w.day} title={w.minutes ? `${day}: ${w.minutes} min` : `${day}: no study`}>
        {w.minutes ? <i style={{ height: (w.minutes / max * 70 + 4) + 'px', '--i': i }} /> : <i className="none" />}<span>{day}</span></div>
    })}</div>
      : <div className="muted">Nothing yet this week. A few minutes today starts the chart.</div>}</div></div>
}

// My books, as a shelf: the books the student has, then the ones on the way for their class marked Coming soon (as the
// store marks them). home() already sends both; nothing needs uploading for the row to fill.
function MyBooks({ d }) {
  const soon = d.upcoming || []
  return <div className="card home-books"><div className="card-h"><h3>My books</h3><Link className="linkbtn" to="/student/books">All</Link></div>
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

        {running ? <Link className="hero" to={`/student/exam/${running.bid}?tab=tests`}><div className="hero-body"><div className="k">Test in progress</div><h2>{running.title}</h2>
            <div className="muted">{Object.keys(running.answers || {}).length} of {running.questions.length} answered. Your answers are saved on this device.</div></div>
            <span className="btn primary lg inline"><Icon n="play" s={16} />Resume test</span></Link>
          : reading ? <ContinueCard b={reading} />
          : x ? <Link className="hero" to={`/student/exam/${x.id}?tab=practice`}><div className="hero-body"><div className="k">Keep practising</div><h2>{x.title}</h2>
            <div className="muted">{x.practised ? `${plural(x.practised, 'question')} practised so far. Pick up where you left off.` : 'Start with a few questions. Every answer shows you the solution.'}</div></div>
            <span className="btn primary lg inline">{x.practised ? 'Continue' : 'Start practising'}</span></Link>
          : startBook ? <Link className="hero" to={'/student/read/' + startBook.id}><Book3D b={startBook} size="sm" /><div className="hero-body"><div className="k">{startBook.owned === 'school' ? 'From your school' : 'Your book'}</div><h2>{startBook.title}</h2>
            <div className="muted">Start with Unit 1. Tap any highlighted word and Eddie explains it.</div></div>
            <span className="btn primary lg inline">Start reading</span></Link>
          : <Link className="hero" to={d.store_on ? '/student/store' : '/student/books'}><div className="hero-body"><div className="k">Start here</div><h2>Find your textbooks and exam packs</h2>
            <div className="muted">Pick your board and class, or the exam you are preparing for.</div></div><span className="btn primary lg inline">Browse</span></Link>}
        {/* the rest of today's plan, under the card that is its first step (it was in Eddie's card, which has gone: the
            walking Eddie opens his chat box instead) */}
        {/* without the steps the cards around it already show: the hero's own step, and the exam date (its card is next) */}
        <PlanList plan={plan} onGoal={() => setGoalOpen(true)} skip={['exam', ...(running ? ['test'] : reading && reading === c ? ['read'] : [])]} />

        <ExamCard date={d.exam_date} onSet={() => setGoalOpen(true)} />

        {/* two columns of their own heights in a row of fixed height; on a phone, in this order, one under another */}
        <div className="home-cols">
          <DueToday r={d.revise} />
          <Week week={d.week} />
        </div>
        <MyBooks d={d} />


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
