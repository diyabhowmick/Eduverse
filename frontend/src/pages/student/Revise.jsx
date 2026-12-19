import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../../api'
import { Page, Icon, MathText, Modal, useToast, plural } from '../../ui'
import { when } from '../../Study'
import '../../universe.css'
import '../../revise.css'

// One place to fix weak spots: today's cards, the Mistake book, "not sure" answers, flashcards and weak topics.
const TABS = [['today', 'Today'], ['mistakes', 'Mistake book'], ['not_sure', 'Not sure'], ['cards', 'Flashcards'], ['weak', 'Weak topics']]
const KIND = { mistake: 'From your Mistake book', word: 'A word you keep opening', saved: 'A saved explanation', note: 'From your notes' }
const GRADES = [['again', 'Again', 'Soon'], ['hard', 'Hard', ''], ['good', 'Good', ''], ['easy', 'Easy', '']]
// When a grade brings the card back, from the card's own preview (study.schedule on the server: the schedule's only copy).
const comesBack = n => !n ? '' : n.retired ? 'Learned for good' : n.days === 0 ? 'Later today' : n.days === 1 ? 'Tomorrow'
  : n.days < 7 ? `In ${n.days} days` : n.days < 28 ? `In ${Math.round(n.days / 7)} ${n.days < 14 ? 'week' : 'weeks'}` : n.days < 45 ? 'In a month' : `In ${Math.round(n.days / 30)} months`

// Grading a card: the one way a revision card is answered, from the session or from Up first on Today.
const rateCard = (c, g) => api(`/api/student/study/cards/${c.id}/rate`, { method: 'POST', body: { grade: g } })
function Grades({ c, on, busy, onRate, keys = true }) {
  return <div className={'rv-rate' + (on ? ' on' : '')}>{GRADES.map(([g, l], k) => { const when = comesBack(c.next?.[g])
    return <button key={g} className={'btn' + (g === 'good' ? ' primary' : '') + (when ? ' rv-g' : '')} disabled={!on || busy} onClick={() => onRate(g)}
      aria-label={when ? `${l}: ${when.toLowerCase()}` : undefined}>
      {when ? <><span className="rv-when">{when}</span><small>{l}</small></> : l}{keys && <kbd>{k + 1}</kbd>}</button> })}</div>
}

// The session is a stage: a dark warm ground with the card lit in the middle, and nothing else on it but where you are
// in the session and what each grade means for the card.
function Session({ cards, onDone, onStop, flank }) {
  const [i, setI] = useState(0); const [flip, setFlip] = useState(false); const [busy, setBusy] = useState(false); const toast = useToast()
  const [res, setRes] = useState([])   // per card: 'ok' (right first time) or 'again'
  const c = cards[i]
  useEffect(() => {
    const k = e => { if (e.target.tagName === 'INPUT') return
      if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); setFlip(true) }
      if (flip && ['1', '2', '3', '4'].includes(e.key)) rate(GRADES[+e.key - 1][0]) }
    addEventListener('keydown', k); return () => removeEventListener('keydown', k)
  })
  async function rate(g) {
    if (busy) return; setBusy(true)
    try { await rateCard(c, g) } catch (e) { toast(e.message, true) }
    setBusy(false); setFlip(false); setRes(r => { const n = [...r]; n[i] = g === 'again' ? 'again' : 'ok'; return n })
    if (i + 1 >= cards.length) onDone(); else setI(i + 1)
  }
  if (!c) return null
  return <div className={'rv-stage' + (flank ? ' has-flank' : '')}><div className="rv-session">
    <div className="rv-stage-top"><span>Card {i + 1} of {cards.length} · {KIND[c.kind] || ''}</span>
      <button type="button" className="linkbtn rv-stop" onClick={onStop}>End for now</button></div>
    <div className="rv-dots" role="img" aria-label={`Card ${i + 1} of ${cards.length}: ${res.filter(x => x === 'ok').length} right first time, ${res.filter(x => x === 'again').length} to see again`}>
      {cards.map((x, k) => <i key={x.id + '-' + k} className={res[k] || (k === i ? 'now' : '')} />)}</div>
    <div className={'rv-flip' + (flip ? ' on' : '')} onClick={() => setFlip(true)} role="button" tabIndex={0} aria-label="Show the answer">
      <div className="rv-face rv-front"><div className="rv-q"><MathText text={c.front} /></div>{c.where && <div className="muted rv-where">{c.where}</div>}
        <span className="ev-btn-red rv-show">Show answer</span></div>
      <div className="rv-face rv-back"><div className="rv-a"><MathText text={c.back} /></div></div>
    </div>
    <Grades c={c} on={flip} busy={busy} onRate={rate} />
  </div>{flank}</div>
}

// A card's topic, by the rule Home's "Due today" uses (study.py, _topic): a mistake's is after the " · " in its where,
// a saved explanation's is the first term of its path, a word card's is the word itself.
const topicOf = c => c.kind === 'mistake' ? (c.where || '').split(' · ').slice(1).join(' · ') : c.kind === 'saved' ? (c.where || '').split(' › ')[0] : c.kind === 'word' ? c.front : ''
const MIX = [['mistake', 'Mistakes'], ['not_sure', 'Marked not sure'], ['saved', 'Saved explanations'], ['word', 'Words you kept opening'], ['note', 'Your notes']]

// Beside the stage: what is in this session, the weak topics, and what comes after. Only data the page already has.
function Flank({ cards, mix, weak, tomorrow, onFix }) {
  const counts = mix || cards.reduce((o, c) => ({ ...o, [c.kind]: (o[c.kind] || 0) + 1 }), {})
  const top = weak[0]; const fromTop = top ? cards.filter(c => topicOf(c) === top.topic).length : 0
  return <aside className="rv-flank">
    <div className="ev-card rv-fl"><h3>In this session</h3>
      <ul className="rv-fl-mix">{MIX.filter(([k]) => counts[k]).map(([k, l]) => <li key={k}><span>{l}</span><b>{counts[k]}</b></li>)}</ul></div>
    <WeakTopics list={weak} onFix={onFix} flank />
    <div className="ev-card rv-fl"><h3>After this</h3>
      {fromTop > 0 && <p>{fromTop === cards.length ? 'Every card today is' : `${plural(fromTop, 'card')} today ${fromTop === 1 ? 'is' : 'are'}`} from <b>{top.topic}</b>, your weakest topic. A Quick fix there is the best next step.</p>}
      <p>{tomorrow > 0 ? `Tomorrow: ${plural(tomorrow, 'card')} come${tomorrow === 1 ? 's' : ''} back.` : 'Nothing is due tomorrow yet. The cards you grade now set what comes back.'}</p></div>
  </aside>
}

// Up first on Today: the next due card, answered where it is. Answer it turns it over and grades it exactly as the
// session does (rateCard); Skip moves on to the next due card for this visit and tells the server nothing.
function UpFirst({ due, gone, onGone }) {
  const [flip, setFlip] = useState(false); const [busy, setBusy] = useState(false); const toast = useToast()
  const c = due.find(x => !gone.includes(x.id))
  useEffect(() => { setFlip(false) }, [c?.id])
  async function rate(g) {
    if (busy) return; setBusy(true)
    try { await rateCard(c, g); onGone(c.id, true) } catch (e) { toast(e.message, true) }
    setBusy(false)
  }
  if (!c) return <div className="rv-peek"><Icon n="check" s={30} /><b>You're up to date</b></div>
  return <div className={'rv-peek' + (flip ? ' on' : '')}>
    <div className="muted" style={{ fontSize: 12 }}>Up first · {KIND[c.kind]}</div>
    <div className="rv-peek-q"><MathText text={flip ? c.front : c.front.split('\n')[0]} /></div>
    <div className="muted" style={{ fontSize: 12 }}>{c.where}</div>
    {flip ? <>
      <div className="rv-peek-a" aria-live="polite"><small>Answer</small><MathText text={c.back} /></div>
      <Grades c={c} on busy={busy} onRate={rate} keys={false} />
    </> : <div className="rv-peek-go">
      <button type="button" className="ev-btn-red" onClick={() => setFlip(true)}>Answer it</button>
      <button type="button" className="ev-pill-white" onClick={() => onGone(c.id)}>Skip</button>
    </div>}
  </div>
}

function MistakeCard({ m, onTry, onDismiss }) {
  return <div className="ev-card mk-card">
    <div className="mk-top"><div className="sv-where"><b className={m.wrong_count ? 'k-mistake' : 'k-unsure'}>{m.origin || 'Test'}</b><span>{[m.book, m.topic].filter(Boolean).join(' · ')}</span></div>
      {m.not_sure && !m.wrong_count ? <span className="mk-flag">Not sure</span> : <span className="mk-dots" title="Answer it right on two different days to clear it">Cleared <i className={m.right_days > 0 ? 'f' : ''} /><i className={m.right_days > 1 ? 'f' : ''} /></span>}</div>
    <div className="mk-q"><MathText text={m.text} /></div>
    <div className="mk-ans"><div className={m.wrong_count ? 'bad' : 'good'}><small>{m.wrong_count ? 'Your answer' : 'Your answer, right'}</small><MathText text={m.my_answer || 'Left blank'} /></div>
      <div className="good"><small>Right answer</small><MathText text={m.right} /></div></div>
    {m.solution && <div className="mk-sol"><MathText text={m.solution} /></div>}
    <div className="sv-foot"><span>{m.wrong_count ? `Wrong ${plural(m.wrong_count, 'time')}` : 'Marked not sure'} · {when(m.updated_at)}</span>
      <button type="button" className="ev-pill-white mk-know" onClick={() => onDismiss(m)}>I know this now</button>
      {m.options?.length > 0 && <button type="button" className="ev-btn-red" onClick={() => onTry(m)}>Try again</button>}</div>
  </div>
}

function TryAgain({ m, qs, title, onClose, onDone }) {
  const list = qs || [{ id: m.question_id, text: m.text, options: m.options, qsource: m.qsource }]
  const [i, setI] = useState(0); const [pick, setPick] = useState(''); const [res, setRes] = useState(null); const [unsure, setUnsure] = useState(false); const [score, setScore] = useState(0)
  const q = list[i]; const toast = useToast()
  async function check() {
    try { const r = await api('/api/student/study/answer', { method: 'POST', body: { qsource: q.qsource, question_id: q.id, given: pick, not_sure: unsure } }); setRes(r); if (r.correct) setScore(s => s + 1) } catch (e) { toast(e.message, true) }
  }
  function next() { if (i + 1 >= list.length) { onDone(score, list.length); return } setI(i + 1); setPick(''); setRes(null); setUnsure(false) }
  return <Modal title={title || 'Try it again'} onClose={onClose} footer={<>{!res ? <><button className={'notsure' + (unsure ? ' on' : '')} onClick={() => setUnsure(!unsure)}><span className="ns-box">{unsure ? '?' : ''}</span>Not sure</button>
      <button className="btn primary" disabled={!pick} onClick={check}>Check</button></>
    : <button className="btn primary" onClick={next}>{i + 1 >= list.length ? 'Done' : 'Next'}</button>}</>}>
    {list.length > 1 && <div className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>Question {i + 1} of {list.length}</div>}
    <div className="mk-q" style={{ marginBottom: 12 }}><MathText text={q.text} /></div>
    <div className="qf-opts">{(q.options || []).map(o => <button key={o.key} type="button" disabled={!!res}
      className={'qf-opt' + (pick === o.key ? ' on' : '') + (res && res.right.startsWith(`(${o.key})`) ? ' right' : '') + (res && pick === o.key && !res.correct ? ' wrong' : '')} onClick={() => setPick(o.key)}>
      <span>{o.key.toUpperCase()}</span><MathText text={o.text} /></button>)}</div>
    {res && <div className={'qf-res ' + (res.correct ? 'ok' : 'no')}><b>{res.correct ? 'Right!' : 'Not quite.'}</b> {res.correct ? '' : <>The answer is <MathText text={res.right} />.</>}
      {res.solution && <div style={{ marginTop: 6 }}><MathText text={res.solution} /></div>}</div>}
  </Modal>
}

export default function Revise() {
  const [sp, setSp] = useSearchParams(); const tab = sp.get('tab') || 'today'; const toast = useToast()
  const [d, setD] = useState(null); const [ms, setMs] = useState(null); const [cards, setCards] = useState(null)
  const [session, setSession] = useState(null); const [tryM, setTryM] = useState(null); const [fix, setFix] = useState(null)
  const [stars, setStars] = useState(null); const [gone, setGone] = useState([])   // Up first: cards graded or skipped on this visit
  const loadStars = () => api('/api/universe/me/review/today').then(setStars).catch(() => setStars(null))
  useEffect(() => { loadStars() }, [])
  const load = () => api('/api/student/study/revise').then(setD).catch(e => toast(e.message, true))
  useEffect(() => { load() }, [])
  useEffect(() => {
    if (tab === 'mistakes' || tab === 'not_sure') { setMs(null); api('/api/student/study/mistakes?show=' + (tab === 'mistakes' ? 'open' : 'not_sure')).then(setMs).catch(() => {}) }
    if (tab === 'cards') api('/api/student/study/cards').then(setCards).catch(() => {})
  }, [tab])
  const go = t => setSp(t === 'today' ? {} : { tab: t })
  async function dismiss(m) { try { await api(`/api/student/study/mistakes/${m.id}/dismiss`, { method: 'POST' }); setMs(x => ({ ...x, items: x.items.filter(y => y.id !== m.id) })); load() } catch (e) { toast(e.message, true) } }
  async function quickfix(w) {
    try { const r = await api(`/api/student/study/quickfix?book_id=${w.book_id}&topic=${encodeURIComponent(w.topic)}`); setFix({ title: 'Quick fix: ' + w.topic, qs: r.questions.map(q => ({ ...q, qsource: r.qsource })) }) }
    catch (e) { toast(e.message, true) }
  }
  const count = { mistakes: d?.counts.open, not_sure: d?.counts.not_sure, cards: d?.counts.cards }
  const mixText = d ? Object.entries(d.mix).map(([k, n]) => `${n} ${{ mistake: n === 1 ? 'mistake' : 'mistakes', not_sure: 'not sure', word: n === 1 ? 'word' : 'words', saved: 'saved', note: n === 1 ? 'note' : 'notes' }[k]}`) : []
  const weakList = (d?.weak || [])
  return <Page title="Revise" sub={session ? null : 'Your mistakes, the answers you were not sure about and what you saved, brought back just before you forget them.'}>
    <div className={'ev-page rvp' + (session ? ' rvp-session' : '')}>
    {session ? <Session cards={session} onDone={() => { setSession(null); toast('Revision done. See you tomorrow!'); load() }} onStop={() => { setSession(null); load() }}
      flank={d && <Flank cards={session} mix={session === d.due ? d.mix : null} weak={weakList} tomorrow={d.tomorrow} onFix={quickfix} />} /> : <>
    <div className="rv-pills" role="group" aria-label="Show">{TABS.map(([k, l]) => <button key={k} type="button" className={tab === k ? 'ev-btn-red' : 'ev-pill-white'} aria-pressed={tab === k}
      onClick={() => go(k)}>{l}{count[k] ? <em>{count[k]}</em> : null}</button>)}</div>
    {tab === 'today' && d && <>
      <div className="rv-hero">
        <div className="ev-hero rv-banner"><div className="ev-hero-k">Today's revision</div>
          <h2 className="rv-today-h">{d.due_total ? `${plural(Math.min(d.due_total, 20), 'card')}, about ${Math.max(2, Math.round(Math.min(d.due_total, 20) * 1.3))} minutes` : 'All caught up'}</h2>
          {d.due_total > 0 && <div className="rv-mix">{mixText.map(t => <span key={t}>{t}</span>)}</div>}
          <div className="rv-cta">{d.due_total > 0 ? <button type="button" className="ev-hero-btn" onClick={() => setSession(d.due)}>Start revision</button>
            : <span>Nothing due today. Take a test or a Quick fix to find what needs work.</span>}
            {d.tomorrow > 0 && <span className="rv-next">Tomorrow: {plural(d.tomorrow, 'card')}</span>}</div>
          <div><div className="rv-streak-l">Revision streak: {plural(d.streak, 'day')}</div><div className="rv-streak">{d.week.map((x, i) => <i key={i} className={x ? 'd' : ''} />)}</div></div>
        </div>
        <UpFirst due={d.due} gone={gone} onGone={(id, graded) => { setGone(g => [...g, id]); if (graded) load() }} />
      </div>
      <FadingStars r={stars} onStart={(qs, title) => setFix({ title, qs, stars: true })} />
      <WeakTopics list={weakList} onFix={quickfix} />
    </>}
    {(tab === 'mistakes' || tab === 'not_sure') && <>
      {ms && !ms.items.length && <div className="ev-card empty nb-empty"><Icon n="check" s={28} /><b>{tab === 'mistakes' ? 'No open mistakes' : 'Nothing marked not sure'}</b>
        <span>{tab === 'mistakes' ? 'Wrong answers from tests, practice and past papers appear here, and clear themselves once you get them right twice.' : 'Tap "Not sure" when you answer a question you guessed.'}</span></div>}
      <div className="mk-grid">{ms?.items.map(m => <MistakeCard key={m.id} m={m} onTry={setTryM} onDismiss={dismiss} />)}</div></>}
    {tab === 'cards' && <>
      {cards && !cards.length && <div className="ev-card empty nb-empty"><Icon n="repeat" s={28} /><b>No flashcards yet</b><span>Save an explanation, or tap "Make a card" on a note.</span></div>}
      <div className="fc-grid">{cards?.map(c => <div key={c.id} className="ev-card fc-card"><div className="fc-k">{KIND[c.kind]}</div><div className="fc-front"><MathText text={c.front.split('\n')[0]} /></div>
        <div className="muted" style={{ fontSize: 12 }}>Next: {c.due <= new Date().toISOString().slice(0, 10) ? 'today' : c.due}</div></div>)}</div>
      {cards?.length > 0 && <button type="button" className="ev-btn-red rv-practise" onClick={() => setSession(cards.slice(0, 20))}>Practise these now</button>}</>}
    {tab === 'weak' && d && <WeakTopics list={weakList} onFix={quickfix} full />}
    </>}
    </div>
    {tryM && <TryAgain m={tryM} onClose={() => setTryM(null)} onDone={() => { setTryM(null); go(tab); api('/api/student/study/mistakes?show=' + (tab === 'mistakes' ? 'open' : 'not_sure')).then(setMs); load() }} />}
    {fix && <TryAgain qs={fix.qs} title={fix.title} onClose={() => setFix(null)} onDone={async (s, n) => {
      const before = stars?.fading.length || 0; setFix(null); load()
      if (fix.stars) { const after = await api('/api/universe/me/review/today').catch(() => null); setStars(after)
        const back = before - (after?.fading.length ?? before); toast(back > 0 ? `${plural(back, 'star')} shining again` : `${s} of ${n} right`) }
      else toast(`${s} of ${n} right`) }} />}
  </Page>
}

// Stars in My universe that are fading: one quick check each brings them back (a spaced review). Plus the next star
// worth lighting. Questions come from the books the learner has.
function FadingStars({ r, onStart }) {
  if (!r || (!r.fading.length && !r.next.length)) return null
  const qs = r.fading.filter(f => f.question).map(f => f.question)
  return <div className="ev-card rv-stars"><div className="card-h"><h3>Your universe</h3>
    <span className="sub">{!r.fading.length ? 'Nothing is fading. Here is what to light next.'
      : qs.length === r.fading.length ? `${plural(r.fading.length, 'star')} fading. A quick check brings each one back.`
      : qs.length ? `${plural(r.fading.length, 'star')} fading. ${qs.length} can come back with a quick check now; the rest return with their chapter tests.`
      : `${plural(r.fading.length, 'star')} fading. They come back when you take their chapter tests again.`}</span>
    <Link className="sub" to="/student/universe" style={{ marginLeft: 'auto' }}>Open my universe</Link></div>
    {r.fading.length > 0 && <div className="rv-star-row">{r.fading.map(f => <span key={f.id} className="rv-star fading"><i style={{ background: f.colour }} />{f.name}<small>{f.subject}</small></span>)}</div>}
    {qs.length > 0 && <button type="button" className="ev-btn-red rv-stars-go" onClick={() => onStart(qs.map(q => ({ ...q })), 'Bring your stars back')}>Bring them back: {plural(qs.length, 'quick check')}</button>}
    {r.next.length > 0 && <div className="rv-next-stars"><span className="muted">Next to light</span>{r.next.map(n => <button key={n.id} className="rv-star"
      onClick={() => n.question && onStart([n.question], 'Light up ' + n.name)} title={n.why}><i style={{ background: n.colour }} />{n.name}<small>{n.why}</small></button>)}</div>}
  </div>
}

function WeakTopics({ list, onFix, full, flank }) {
  return <div className={(flank ? 'card rv-fl' : 'ev-card') + ' rv-weak'}>{flank ? <h3>Weak topics</h3> : <div className="card-h"><h3>Weak topics</h3><span className="sub">Where you lose the most marks, from tests, practice and "not sure"</span></div>}
    {!list.length ? <div className="empty">No weak topics yet. They appear once you have answered a few questions on a topic.</div>
      : <div>{(full ? list : list.slice(0, flank ? 3 : 5)).map(w => <div key={w.book_id + w.topic} className="wk-row">
        <div className="wk-name"><b>{w.topic}</b><span className="muted">{[w.book, w.open ? plural(w.open, 'open mistake') : ''].filter(Boolean).join(' · ')}</span></div>
        <div className="wk-meter"><i style={{ width: w.accuracy + '%' }} /></div><span className="wk-pct">{w.accuracy}% right</span>
        {flank ? <button className={'btn sm' + (w.accuracy < 60 ? ' primary' : '')} onClick={() => onFix(w)}>Quick fix</button>
          : <button type="button" className="ev-btn-red" onClick={() => onFix(w)}>Quick fix</button>}</div>)}
        {!full && !flank && list.length > 5 && <Link className="linkbtn" to="?tab=weak" style={{ display: 'inline-block', marginTop: 10 }}>See all {list.length}</Link>}</div>}
  </div>
}
