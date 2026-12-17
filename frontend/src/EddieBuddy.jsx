// Eddie on the student home: his chat box (opened by tapping the Eddie on Home's ledge), and today's plan, which Home
// shows in its Today's plan card. He says hello, reads out the plan, listens to a question and talks back.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api } from './api'
import { EddieBot } from './Eddie'
import { speak, hush, mayTalkNow, serverVoice, nowSaying } from './voice'
import { vocabulary, correct, isEcho, decided, STOP_Q } from './hearing'
import { sound, play } from './sound'
import { callName } from './callname'
import './buddy.css'

const SR = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null
const greet = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening' }
const PLAN_Q = /(pending|plan|today|to ?do|what (should|shall|do|can) i (study|do|learn)|where (do|should) i start)/i
const HI_Q = /^(hi|hello|hey|hai|good (morning|afternoon|evening))\b/i

export function planFor(d, running) {
  const items = [], c = d.continue, x = d.last_exam
  if (running) items.push({ id: 'test', to: `/student/exam/${running.bid}?tab=tests`, t: `Finish your test: ${running.title}`,
    s: `${Object.keys(running.answers || {}).length} of ${running.questions.length} answered`, say: `finish your ${running.title} test` })
  const dy = d.daily
  if (dy && !dy.done && dy.count) {
    const bits = [dy.mistakes && `${dy.mistakes} to revise`, dy.reading && `${dy.reading} from your reading`].filter(Boolean)
    items.push({ id: 'daily', to: `/student/test/${dy.book_id}/daily`, t: "Eddie's Daily 5", s: bits.length ? bits.join(', ') : `${dy.count} quick questions`,
      say: dy.mistakes ? `do your Daily 5. I put in ${dy.mistakes === 1 ? 'one question' : dy.mistakes + ' questions'} you missed before` : 'do your Daily 5, five quick questions I picked for you' })
  } else if (dy?.done) items.push({ id: 'daily', done: true, to: `/student/result/${dy.attempt_id}`, t: 'Daily 5 done', s: `${dy.score} of ${dy.total} right` })
  const lt = d.last_test
  if (lt?.untaught) items.push({ id: 'mistakes', to: `/student/result/${lt.id}?teach=1`, t: `Go through ${lt.untaught === 1 ? 'your mistake' : lt.untaught + ' mistakes'} with Eddie`,
    s: `Last test: ${lt.score} of ${lt.total}`, say: `go through your last test ${lt.untaught === 1 ? 'mistake' : 'mistakes'} with me` })
  const tn = d.test_next
  if (tn && !tn.done_today) items.push({ id: 'qc', to: `/student/test/${tn.book_id}/${tn.chapter}?level=quick`, t: `Quick check: ${tn.chapter_title || 'Unit ' + tn.chapter}`,
    s: `${Math.min(5, tn.count)} questions from ${tn.book_title}`, say: `take a ${Math.min(5, tn.count)} question quick check on ${tn.chapter_title || 'unit ' + tn.chapter}` })
  else if (tn?.done_today) items.push({ id: 'qc', done: true, t: 'Quick check done', s: tn.book_title })
  if (c) items.push({ id: 'read', to: '/student/read/' + c.id, t: `Continue ${c.title}`, s: `${c.progress}% read`,
    say: c.progress ? `continue ${c.title}, you are ${c.progress} percent through` : `open ${c.title} and read the first chapter` })
  const rem = Math.max(0, d.goal_minutes - d.today_minutes)
  items.push(rem ? { id: 'goal', to: c ? '/student/read/' + c.id : '/student/books', t: `Study ${rem} more minutes`, s: `${d.today_minutes} of ${d.goal_minutes} min done today`, say: `study ${rem} more minutes to reach today's goal` }
    : { id: 'goal', done: true, t: 'Daily goal reached', s: `${d.today_minutes} min today` })
  const p = d.practice?.[0]
  if (p) items.push({ id: 'prac', to: `/student/exam/${p.book_id}?tab=practice&chapter=${encodeURIComponent(p.chapter)}`, t: `Practise ${p.chapter}`, s: `${p.accuracy}% right so far`, say: `practise ${p.chapter}, that is where you are losing marks` })
  else if (x) items.push(d.today_questions ? { id: 'prac', done: true, t: `${d.today_questions} questions practised`, s: x.title }
    : { id: 'prac', to: `/student/exam/${x.id}?tab=practice`, t: `Practise a few questions`, s: x.title, say: `practise a few ${x.title} questions` })
  if (!d.exam_date) items.push({ id: 'exam', act: 'goal', t: 'Set your exam date', s: 'So I can plan your days', say: 'set your exam date so I can plan your days for you' })
  return items
}

function helloText(d, first, plan) {
  const todo = plan.filter(i => !i.done)
  let s = `${greet()}, ${first}! Eddie here, your guide through the EduVerse.`
  if (d.streak > 1) s += ` You're on a ${d.streak} day streak, nice!`
  if (!todo.length) return s + ` You're all caught up for today. Ask me anything you're curious about.`
  const weak = d.memory?.weak?.find(w => w.open)
  if (weak && d.daily?.mistakes) s += ` Last time, ${weak.title} tripped you up a little, so I put it in your Daily 5.`
  s += ` You have ${todo.length === 1 ? 'one thing' : todo.length + ' things'} for today. First, ${todo[0].say}.`
  if (todo[1]) s += ` Then ${todo[1].say}.`
  return s + ` Tap the mic and ask me anything.`
}

function planText(plan) {
  const todo = plan.filter(i => !i.done)
  if (!todo.length) return `Nothing pending! You've done everything for today. Want to learn something new? Ask me a doubt.`
  return `Here's your plan. ` + todo.map((i, n) => `${['First', 'Next', 'Then', 'After that', 'And'][n] || 'And'}, ${i.say}.`).join(' ') + ` You've got this.`
}

// Listening. A thirteen-year-old asking out loud stops to think mid-sentence, so the recogniser runs continuously and
// we decide when they have finished: SILENCE_MS after the last word they said. Until the first word they get longer.
const SILENCE_MS = 2600, FIRST_WORD_MS = 8000
const MIC = { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
const wordList = s => s.toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').split(/\s+/).filter(Boolean)

// The talking part of Eddie, shared by Home's chat box and the reader: speech out, mic in, chat with the AI.
// vocab: the keywords of the chapter on screen, so a misheard "displace mint" comes back as "displacement".
// keep: a sessionStorage key to hold the thread under for the sitting, so closing the box, maximising it or going to
// another page and back does not lose it. Nothing is stored on the server: a transcript of a child's questions would
// bring retention and deletion duties with it, and that is a decision to take on purpose. auth.clear() drops it.
const kept = key => { try { return key ? JSON.parse(sessionStorage.getItem(key) || '[]') : [] } catch { return [] } }
export function useEddieChat({ getContext, local, first, send, vocab, keep }) {
  const [thread, setThread] = useState(() => kept(keep))      // [{who, text}]
  const last = thread[thread.length - 1]?.who === 'eddie' ? thread[thread.length - 1].text : ''
  const [say, setSay] = useState(last)          // what Eddie is saying right now (on reopening, his last answer)
  const [shown, setShown] = useState(last.length) // how much of it is typed out
  const [talking, setTalking] = useState(false)
  const [mood, setMood] = useState('happy')
  const [q, setQ] = useState('')
  const [listening, setListening] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [soundOn, setSoundOn] = useState(sound.on)
  const [heardAt, setHeardAt] = useState(0)    // restarts the "still listening" bar each time they say something
  const [barging, setBarging] = useState(false) // the mic is open while he talks, so they can cut in
  const typer = useRef(null), threadEl = useRef(null)
  const mic = useRef(null)                      // the open microphone: { mode: 'ask' | 'barge', said, ... }
  const byVoice = useRef(false)                 // the question in hand was spoken, so he can be interrupted by voice
  const words = useMemo(() => vocabulary(vocab), [vocab])

  useEffect(() => sound.sub(setSoundOn), [])
  useEffect(() => () => { hush(); clearInterval(typer.current); closeMic() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { threadEl.current?.scrollTo({ top: 1e6 }) }, [thread, busy])
  useEffect(() => { if (keep) try { sessionStorage.setItem(keep, JSON.stringify(thread)) } catch { /* full or blocked: the thread lives as long as the box */ } }, [keep, thread])

  function typeOut(text) { setSay(text); setShown(0); clearInterval(typer.current); typer.current = setInterval(() => setShown(n => n >= text.length ? (clearInterval(typer.current), n) : n + 2), 22) }

  // Eddie says something: the words type out, in step with his voice when sound is on.
  function talk(text, { mood: m = 'happy', log = true } = {}) {
    clearInterval(typer.current); hush()
    setSay(text); setShown(0); setMood(m)
    if (log) setThread(t => [...t, { who: 'eddie', text }].slice(-12))
    let spoken = false
    const tick = () => { typer.current = setInterval(() => setShown(n => { if (n >= text.length) { clearInterval(typer.current); return n } return n + 2 }), spoken ? 55 : 22) }
    const voiced = byVoice.current; byVoice.current = false
    const ok = soundOn && speak(text, {
      // an answer to a spoken question: keep listening while he talks, so the student can cut in
      onStart: () => { spoken = true; setTalking(true); clearInterval(typer.current); tick(); if (voiced) openMic('barge') },
      onWord: i => setShown(n => Math.max(n, i)),
      onEnd: () => { setTalking(false); setShown(text.length); clearInterval(typer.current); if (mic.current?.mode === 'barge') closeMic() },
    })
    if (!ok) tick()
    else setTimeout(() => { if (!spoken) tick() }, serverVoice() ? 5000 : 700)   // wait for his voice; some devices never fire onstart
  }

  async function ask(text, { voice = false } = {}) {
    const question = text.trim(); if (!question || busy) return
    setQ(''); setNote('')
    setThread(t => [...t, { who: 'me', text: question }].slice(-12))
    if (STOP_Q.test(question)) { hush(); setTalking(false); return talk('Okay, I will be quiet. Tap the mic when you need me.', { mood: 'idle' }) }
    byVoice.current = voice
    if (!send && HI_Q.test(question) && question.split(/\s+/).length <= 3) return talk(`Hi ${first}! What shall we learn today?`)
    const mine = local?.(question); if (mine) return talk(mine)
    setBusy(true); setMood('look'); setSay(''); setShown(0)
    try {
      const r = send ? await send(question) : await api('/api/learn/buddy', { method: 'POST', body: { question, context: getContext(), history: thread.slice(-6) } })
      if (r.credits_left != null && r.credits_left <= 3) setNote(r.credits_left ? `${r.credits_left} questions left today` : 'That was your last question for today')
      talk(r.text)
    } catch (e) {
      talk(/credit/i.test(e.message) ? `We've used all of today's questions. Let's pick up again tomorrow!` : `Hmm, my brain is taking a short break. Try me again in a minute.`, { mood: 'sad' })
    } finally { setBusy(false) }
  }

  // The mic button: start listening; while they talk, send what they said now; while he talks, cut in.
  function listen() {
    const m = mic.current
    if (m?.mode === 'ask') return finish(m)
    setNote('')
    if (m?.mode === 'barge') return heardStudent(m, '')
    hush(); setTalking(false)
    openMic('ask')
  }

  async function openMic(mode) {
    if (!SR) { if (mode === 'ask') setNote('Voice works in Chrome and Edge. You can type to Eddie here.'); return }
    closeMic()
    const m = { mode, before: '', said: '', skip: 0, live: true }
    mic.current = m
    // A question asked while he is quiet starts listening at once: opening a stream first took up to 7 seconds in
    // testing, and the first words would be lost.
    if (mode === 'ask') { showListening(m); return begin(m) }
    setBarging(true)
    // While he talks, echo cancellation on: on a phone speaker the microphone hears Eddie. Where the browser lets
    // recognition use this stream (start(track)) it hears the cancelled sound; where not, holding the stream still
    // switches the phone's own echo cancelling on. Without permission or support it carries on with the recogniser's
    // own microphone.
    try { m.stream = await navigator.mediaDevices?.getUserMedia({ audio: MIC }) } catch (e) {
      if (e?.name === 'NotAllowedError') { if (mic.current === m) { closeMic(); if (mode === 'ask') { stopListening(); setNote('Allow the microphone to talk to Eddie.') } } return }
    }
    if (mic.current !== m) { m.stream?.getTracks().forEach(t => t.stop()); return }
    begin(m)
  }

  function begin(m) {
    const r = new SR(); m.r = r; m.skip = 0
    r.lang = 'en-IN'; r.interimResults = true; r.continuous = true; r.maxAlternatives = 1
    r.onresult = e => {
      if (mic.current !== m) return
      let text = '', last = false
      for (let i = m.skip; i < e.results.length; i++) { text += e.results[i][0].transcript + ' '; last = e.results[i].isFinal }
      text = text.trim(); if (!text) return
      if (m.mode === 'barge') {
        if (!decided(text)) return                                                       // a word or two: wait for more
        if (isEcho(text, nowSaying())) { if (last) m.skip = e.results.length; return }   // his own voice coming back: drop it
        return heardStudent(m, text)
      }
      m.said = (m.before + ' ' + text).trim(); setQ(m.said); heard(m)
      if (STOP_Q.test(m.said)) finish(m)
    }
    r.onerror = e => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { const ask = m.mode === 'ask'; closeMic(); if (ask) { stopListening(); setNote('Allow the microphone to talk to Eddie.') } }
      else if (e.error === 'audio-capture' && m.stream) { m.stream.getTracks().forEach(t => t.stop()); m.stream = null }   // some phones give the mic to one at a time: the recogniser has it
    }
    // Some phones end a session at a pause even in continuous mode: carry on until we decide they have finished.
    r.onend = () => { if (mic.current === m && m.live) { m.before = m.said; setTimeout(() => { if (mic.current === m && m.live) begin(m) }, 120) } }
    try { const tr = m.stream?.getAudioTracks()[0]; if (tr) r.start(tr); else r.start() } catch { try { r.start() } catch { const ask = m.mode === 'ask'; closeMic(); if (ask) stopListening() } }
  }

  // The student spoke over Eddie: he stops at once, and what they said starts their question. Any of his own words the
  // recogniser caught first are taken off the front.
  function heardStudent(m, text) {
    const his = new Set(wordList(nowSaying()))
    hush(); setTalking(false); setBarging(false)
    const mine = text.split(/\s+/).filter(Boolean)
    while (mine.length && his.has(wordList(mine[0])[0])) mine.shift()
    m.mode = 'ask'; m.before = ''; m.said = mine.join(' '); setQ(m.said)
    showListening(m)
    if (STOP_Q.test(m.said)) finish(m)
  }

  function showListening(m) { setListening(true); setMood('look'); setSay('I am listening. Take your time.'); setShown(99); play('tap', .6); heard(m) }
  function heard(m) {
    clearTimeout(m.timer); setHeardAt(Date.now())
    m.timer = setTimeout(() => finish(m), m.said ? SILENCE_MS : FIRST_WORD_MS)
  }
  function finish(m) {
    if (mic.current !== m) return
    const fixed = correct(m.said, words).text
    closeMic(); stopListening()
    if (fixed.trim()) ask(fixed, { voice: true })
    else { setNote('I did not catch that. Tap the mic and try again.'); setSay('Tap the mic and ask me anything.') }
  }
  function stopListening() { setListening(false); setMood('happy') }
  function closeMic() {
    const m = mic.current; mic.current = null; setBarging(false)
    if (!m) return
    m.live = false; clearTimeout(m.timer)
    try { m.r?.abort() } catch { /* gone */ }
    m.stream?.getTracks().forEach(t => t.stop())
  }

  function stop() { hush(); closeMic(); stopListening(); setTalking(false); setShown(say.length); clearInterval(typer.current) }
  const past = thread[thread.length - 1]?.who === 'eddie' ? thread.slice(0, -1) : thread
  const reset = () => { setThread([]); if (keep) try { sessionStorage.removeItem(keep) } catch { /* */ } }
  return { reset, say, shown, text: say.slice(0, shown), talking, mood, setMood, thread, past, q, setQ, listening, heardAt, hearing: barging && talking,
    busy, note, soundOn, threadEl, talk, typeOut, ask, listen, stop }
}

// The ask bar both Eddies use.
export function AskBar({ c, placeholder }) {
  return <form className="bd-ask" onSubmit={e => { e.preventDefault(); c.ask(c.q) }}>
    <button type="button" className={'bd-mic' + (c.listening ? ' on' : c.hearing ? ' hear' : '')} onClick={c.listen}
      aria-label={c.listening ? 'Done, send what I said' : c.hearing ? 'Talk to interrupt Eddie' : 'Talk to Eddie'} title={c.listening ? 'Done, send what I said' : c.hearing ? 'Talk to interrupt Eddie' : 'Talk to Eddie'}>
      <svg viewBox="0 0 24 24"><path d="M12 15a3 3 0 0 0 3-3V7a3 3 0 0 0-6 0v5a3 3 0 0 0 3 3zM6.5 11.5a5.5 5.5 0 0 0 11 0M12 17v3" /></svg>
      {/* still listening: this ring empties over the pause it waits before deciding they have finished, and refills each time they speak */}
      {c.listening && <i key={c.heardAt} className="bd-wait" style={{ animationDuration: (c.q ? SILENCE_MS : FIRST_WORD_MS) + 'ms' }} />}
    </button>
    <input className="input" value={c.q} onChange={e => c.setQ(e.target.value)} placeholder={c.listening ? 'Listening…' : placeholder} disabled={c.busy} />
    <button className="btn primary" disabled={c.busy || !c.q.trim()}>Ask</button>
  </form>
}

export function Talk({ c }) {
  const has = c.past.length > 0
  // The answer bubble grows as it types, which squeezes the thread: keep the newest message in view.
  useEffect(() => {
    const el = c.threadEl.current; if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => { el.scrollTop = el.scrollHeight }); ro.observe(el); return () => ro.disconnect()
  }, [has]) // eslint-disable-line react-hooks/exhaustive-deps
  return <>
    {c.past.length > 0 && <div className="bd-thread" ref={c.threadEl}>
      {c.past.map((m, i) => <div key={i} className={'bd-m ' + (m.who === 'me' ? 'me' : 'bot')}>{m.text}</div>)}
    </div>}
    <div className="bd-bubble" aria-live="polite">
      {c.busy ? <span className="bd-dots"><i /><i /><i /></span> : <>{c.text}{c.shown < c.say.length && <i className="bd-caret" />}</>}
    </div>
  </>
}

// The chat box's conversation: his greeting first, then the thread, then what he is saying now (typing out, or the
// dots while he thinks). His messages carry his face on the left in a light bubble; the student's sit on the right in
// red. The same text, in the same order, as Talk shows; only the layout differs. Talk stays as it is for the reader.
function ChatThread({ c, face, hello }) {
  const list = useRef(null)
  // the newest message stays in view as an answer types out and grows
  useEffect(() => {
    const box = c.threadEl.current, el = list.current; if (!box || !el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => { box.scrollTop = box.scrollHeight }); ro.observe(el); return () => ro.disconnect()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const avatar = face ? <img className="bd-av" src={face} alt="" width="28" height="28" draggable="false" />
    : <span className="bd-av"><EddieBot size={22} jet={false} /></span>
  const last = c.thread[c.thread.length - 1]?.who
  const live = c.busy || !c.thread.length || last === 'eddie'   // otherwise his last words are already in the thread
  return <div className="bd-thread bd-chat" ref={c.threadEl}><div className="bd-list" ref={list}>
    {c.thread.length > 0 && hello && <div className="bd-row">{avatar}<div className="bd-m bot">{hello}</div></div>}
    {c.past.map((m, i) => m.who === 'me' ? <div key={i} className="bd-m me">{m.text}</div>
      : <div key={i} className="bd-row">{avatar}<div className="bd-m bot">{m.text}</div></div>)}
    {live && <div className="bd-row">{avatar}<div className="bd-m bot" aria-live="polite">
      {c.busy ? <span className="bd-dots"><i /><i /><i /></span> : <>{c.text}{c.shown < c.say.length && <i className="bd-caret" />}</>}</div></div>}
  </div></div>
}

// Today's plan, as a checklist: Home shows it under Continue reading. skip: ids of steps another card on the page
// already shows, so the list does not say them twice. Only the list hides them: plan keeps every step, which is what
// Eddie reads out and knows about. The count is of the rows shown, so it always matches what the student can see; with
// none to show, it says so in words rather than "0 of 0 done".
export function PlanList({ plan, onGoal, skip = [] }) {
  const nav = useNavigate()
  const open = i => i.act === 'goal' ? onGoal() : nav(i.to)
  const rows = plan.filter(i => !skip.includes(i.id))
  return <div className="bd-plan">
    <div className="bd-plan-h">Today's plan{rows.length > 0 && <span>{rows.filter(i => i.done).length} of {rows.length} done</span>}</div>
    {!rows.length && <div className="bd-plan-empty">Nothing else on the list for today.</div>}
    {rows.map(i => i.done
      ? <div key={i.id} className="bd-item done"><span className="bd-tick" /><div><b>{i.t}</b><small>{i.s}</small></div></div>
      : <button key={i.id} type="button" className="bd-item" onClick={() => open(i)}><span className="bd-tick" /><div><b>{i.t}</b><small>{i.s}</small></div><span className="bd-go">›</span></button>)}
  </div>
}

const ICON = { max: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5', unmax: 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5', min: 'M5 18h14', x: 'M6 6l12 12M18 6L6 18' }
const Svg = ({ d }) => <svg viewBox="0 0 24 24"><path d={d} /></svg>

// Eddie's chat box on Home. Tapping the Eddie who walks the ledge opens it; it can be maximised, minimised to a pill
// and closed. size: 'open' | 'max' | 'min', and setSize('closed') closes it. listen: bumped by the ledge's mic to open
// the box already listening. On a phone it is a full-height sheet. The thread and its sending are useEddieChat's, the
// same as the reader's Eddie; it is kept in sessionStorage for the sitting (see keep).
// face: the round head of the pose Page Eddie wore when he was tapped (/eddie/head/), so the chat is with that Eddie.
export default function EddieBuddy({ d, running, onNamed, size, setSize, listen, face }) {
  const [nick, setNick] = useState(null)
  const first = nick || callName(d.me.name, d.me.profile || {})
  const plan = useMemo(() => planFor(d, running), [d, running])
  const context = useMemo(() => [`Name ${first}`, d.me.class, d.me.board || d.me.profile?.exam, d.books.length ? 'Books: ' + d.books.map(b => b.title).join(', ') : '',
    'Today: ' + plan.map(i => i.t + (i.done ? ' (done)' : '')).join('; '), d.exam_date ? `Exam on ${d.exam_date}` : '', d.memory?.for_eddie || ''].filter(Boolean).join('. '), [d, plan, first])
  const c = useEddieChat({ first, keep: 'ev_eddie_thread', getContext: () => context, local: q => {
    const m = /^(?:please\s+)?(?:call me|my name is|you can call me)\s+(.{1,30}?)[.!]*$/i.exec(q.trim())
    if (m) {
      const n = m[1].trim()
      api('/api/student/profile', { method: 'PUT', body: { nickname: n } }).then(() => { setNick(n); callName('', { nickname: n }); onNamed?.() }).catch(() => {})
      return `Got it! From now on I'll call you ${n}. Nice to meet you properly, ${n}!`
    }
    return PLAN_Q.test(q) ? planText(plan) : null
  } })

  // Hello the first time the box opens with nothing in it. He speaks it once a sitting (opening the box is a tap, so
  // the browser lets him); after that it is typed. A box reopened on a thread carries on from his last answer.
  useEffect(() => {
    if (c.thread.length) return
    const text = helloText(d, first, plan)
    if (!sessionStorage.getItem('ev_buddy_hi') && mayTalkNow()) { sessionStorage.setItem('ev_buddy_hi', '1'); setTimeout(() => c.talk(text, { log: false }), 250) }
    else c.typeOut(text)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => { if (listen) c.listen() }, [listen]) // eslint-disable-line react-hooks/exhaustive-deps

  // Escape makes it smaller one step at a time: maximised to open, open to the pill. Opening puts the cursor in the ask box.
  const box = useRef(null)
  useEffect(() => {
    if (size === 'min') return
    if (!listen) box.current?.querySelector('.bd-ask input')?.focus({ preventScroll: true })
    const k = e => { if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('.sheet-wrap,.overlay')) setSize(size === 'max' ? 'open' : 'min') }
    addEventListener('keydown', k); return () => removeEventListener('keydown', k)
  }, [size]) // eslint-disable-line react-hooks/exhaustive-deps

  if (size === 'min') return <button type="button" className={'ebox-pill' + (c.talking ? ' is-talking' : '')} onClick={() => setSize('open')} aria-label="Open the chat with Eddie">
    <EddieBot size={30} jet={false} mood={c.mood} talking={c.talking} /><span>Eddie</span>{(c.busy || c.talking) && <i className="ebox-live" />}</button>
  const max = size === 'max'
  return (
    <section ref={box} className={'ebox' + (max ? ' max' : '') + (c.talking ? ' is-talking' : '') + (c.listening ? ' is-listening' : '')} role="dialog" aria-label="Chat with Eddie">
      <header className="eb-head">
        <span className="eb-face">{face ? <img className="eb-avatar" src={face} alt="" width="40" height="40" draggable="false" />
          : <EddieBot size={38} jet={false} mood={c.mood} talking={c.talking} />}</span>
        <div className="eb-who"><b>Eddie</b><span>your EduVerse guide</span></div>
        <Tools c={c} replay={() => c.talk(c.say || helloText(d, first, plan), { log: false })} />
        <div className="eb-win">
          <button type="button" className="bd-icon eb-max" onClick={() => setSize(max ? 'open' : 'max')} aria-label={max ? 'Make the chat smaller' : 'Maximise the chat'} title={max ? 'Make smaller' : 'Maximise'}><Svg d={max ? ICON.unmax : ICON.max} /></button>
          <button type="button" className="bd-icon" onClick={() => setSize('min')} aria-label="Minimise the chat" title="Minimise"><Svg d={ICON.min} /></button>
          <button type="button" className="bd-icon" onClick={() => setSize('closed')} aria-label="Close the chat" title="Close"><Svg d={ICON.x} /></button>
        </div>
      </header>
      <div className="eb-body"><ChatThread c={c} face={face} hello={helloText(d, first, plan)} /></div>
      <div className="eb-foot">
        {!c.thread.length && <div className="bd-chips">{['What should I study today?', 'Explain photosynthesis simply', 'Give me a quick quiz question'].map(s =>
          <button key={s} type="button" className="chip" onClick={() => c.ask(s)}>{s}</button>)}</div>}
        <AskBar c={c} placeholder='Ask Eddie a doubt, or "what should I study?"' />
        {c.note && <div className="bd-note">{c.note}</div>}
      </div>
    </section>
  )
}

export function Tools({ c, replay }) {
  return <div className="bd-tools">
    <button type="button" className="bd-icon" title="Hear it again" aria-label="Hear it again" onClick={replay} disabled={!c.say}>
      <svg viewBox="0 0 24 24"><path d="M4 12a8 8 0 1 0 2.5-5.8M4 4v4.5h4.5" /></svg></button>
    <button type="button" className={'bd-icon' + (c.soundOn ? '' : ' off')} title={c.soundOn ? "Eddie's voice is on" : "Eddie's voice is off"} aria-pressed={c.soundOn}
      onClick={() => { if (c.soundOn) c.stop(); sound.set(!c.soundOn) }}>
      {c.soundOn ? <svg viewBox="0 0 24 24"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" /></svg>
        : <svg viewBox="0 0 24 24"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4zM16 9.5l5 5m0-5l-5 5" /></svg>}</button>
  </div>
}
