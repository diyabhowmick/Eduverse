import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, NavLink, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api, day, num } from '../../api'
import { Field, Icon, Modal, ask, plural, useLoad, useToast } from '../../ui'
import { Universe as Flat } from './universe/engine'
import { Universe3D } from './universe/engine3d'
import '../../universe.css'
import '../../brain.css'

/* Falak, the second brain: goals, and a map of only what the learner studied, each thing inside its topic. A star turns bright when they
   explain it to Eddy (teach-back), brightest when they used it in real work, and fades when they do not come back to it.
   Private to the learner. Talks to /api/brain; the AI runs on the learner's own key. */

const LEVELS = ['Not started', 'Saved', 'Understood', 'Applied']
const KIND = { youtube: ['play', 'YouTube'], reel: ['camera', 'Reel'], link: ['share', 'Link'], text: ['text', 'Text'], note: ['note', 'Note'], chat: ['mic', 'Talk with Eddy'], work: ['target', 'Real work'] }
const SR = window.SpeechRecognition || window.webkitSpeechRecognition
const B = '/student/brain'

// ---------- shared pieces ----------
const Level = ({ n, fading }) => <span className={'br-level l' + n + (fading ? ' fading' : '')}><i /><i /><i /><b>{fading ? 'Fading' : LEVELS[n]}</b></span>
const count = t => t.trim() ? t.trim().split(/\s+/).length : 0

function Mic({ onText }) {
  const [on, setOn] = useState(false), rec = useRef(null), cb = useRef(onText), toast = useToast()
  cb.current = onText
  useEffect(() => () => rec.current?.abort(), [])
  if (!SR) return null
  function go() {
    if (on) return rec.current?.stop()
    const r = new SR(); rec.current = r; r.lang = 'en-IN'; r.continuous = true; r.interimResults = false
    r.onresult = e => { for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) cb.current(e.results[i][0].transcript.trim()) }
    r.onerror = e => { if (e.error === 'not-allowed') toast('Allow the microphone to speak to Eddy', true) }
    r.onend = () => setOn(false)
    try { r.start(); setOn(true) } catch { setOn(false) }
  }
  return <button type="button" className={'btn br-mic' + (on ? ' on' : '')} onClick={go} aria-pressed={on} aria-label={on ? 'Stop listening' : 'Speak'} title={on ? 'Stop listening' : 'Speak'}><Icon n="mic" s={17} /></button>
}
const join = (a, b) => (a.trim() ? a.trimEnd() + ' ' : '') + b

const Problem = ({ text }) => text ? <div className="err" role="alert">{text}{/API key|AI settings|monthly limit/.test(text) && <> <Link to={B + '/ai'}>Open AI settings</Link></>}</div> : null

// Ideas Eddy suggests. Nothing reaches the map until it is kept here.
function Review({ ideas, skills, onDone, onChange }) {
  const [rows, setRows] = useState(ideas), [busy, setBusy] = useState(false), toast = useToast()
  useEffect(() => setRows(ideas), [ideas])
  const edit = (id, k, v) => setRows(r => r.map(x => x.id === id ? { ...x, [k]: v } : x))
  const gone = ids => { const left = rows.filter(x => !ids.includes(x.id)); setRows(left); onChange?.(); if (!left.length) onDone?.() }
  const keepOne = i => api(`/api/brain/ideas/${i.id}/keep`, { method: 'POST', body: { text: i.text, skill: i.skill || '' } })
  async function keep(list) {
    setBusy(true); const done = []
    try { for (const i of list) { await keepOne(i); done.push(i.id) } toast(done.length === 1 ? 'On your map' : `${done.length} ideas on your map`) }
    catch (e) { toast(e.message, true) } finally { setBusy(false); if (done.length) gone(done) }
  }
  const sure = rows.filter(i => !i.unsure && i.skill)
  async function drop(i) { try { await api(`/api/brain/ideas/${i.id}`, { method: 'DELETE' }); gone([i.id]) } catch (e) { toast(e.message, true) } }
  if (!rows.length) return null
  return <div className="br-review">
    <datalist id="br-skills">{skills.map(s => <option key={s.id} value={s.path} />)}</datalist>
    {rows.map(i => <div className="br-idea" key={i.id}>
      <textarea className="input" rows={2} value={i.text} maxLength={500} aria-label="Idea" onChange={e => edit(i.id, 'text', e.target.value)} />
      {i.kind === 'work' && <span className="tag ok">Used in real work</span>}
      {i.unsure && <b className="br-ask">Where does this go? Eddy could not tell.</b>}
      <div className="br-row"><input className="input" list="br-skills" value={i.skill || ''} maxLength={300} aria-label="Where it goes" placeholder="AWS > ECS" onChange={e => { edit(i.id, 'skill', e.target.value); if (i.unsure) edit(i.id, 'unsure', false) }} />
        <button className="btn" disabled={busy} onClick={() => drop(i)}>Drop</button><button className="btn" disabled={busy || !i.skill?.trim()} onClick={() => keep([i])}><Icon n="check" s={15} />Keep</button></div>
    </div>)}
    {rows.length > 1 && sure.length > 0 && <button className="btn primary" disabled={busy} onClick={() => keep(sure)}>{busy ? 'Saving' : sure.length === rows.length ? `Keep all ${rows.length}` : `Keep the ${sure.length} Eddy is sure about`}</button>}
  </div>
}

// ---------- teach-back: explain it to Eddy. A recap is its short form ----------
const Points = ({ t, list }) => list?.length > 0 && <div><b>{t}</b><ul>{list.map((x, i) => <li key={i}>{x}</li>)}</ul></div>
function Teach({ name, t, onTurn, onAgain }) {
  const [text, setText] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState(''), opening = t.mode === 'teach' && !t.first, min = opening ? 20 : 5
  async function send() {
    setBusy(true); setErr('')
    try { const r = await api(`/api/brain/teach/${t.id}`, { method: 'POST', body: { text } }); setText(''); onTurn(r) } catch (e) { setErr(e.message) } finally { setBusy(false) }
  }
  return <div className="br-challenge br-teach"><h3>{t.mode === 'recap' ? 'Quick recap' : 'Explain it to Eddy'}</h3>
    {opening && <p>Explain {name} in your own words, as if Eddy joined your team today. He tells you if you have understood it correctly.</p>}
    {!t.result && !opening && t.first && <div className="br-verdict understood"><Points t="You got this right" list={t.right} /><Points t="Missing" list={t.gaps} /><Points t="Not correct" list={t.wrong} /></div>}
    {t.question && <p><b>Eddy asks:</b> {t.question}</p>}
    <Problem text={err} />
    {!t.result ? <><textarea className="input" rows={opening ? 7 : 4} value={text} maxLength={8000} aria-label={opening ? 'Your explanation' : 'Your answer'} placeholder={opening ? 'Speak or type' : 'Your answer'} onChange={e => setText(e.target.value)} />
      <div className="br-row"><Mic onText={x => setText(v => join(v, x))} /><button className="btn primary" disabled={busy || count(text) < min} onClick={send}>{busy ? 'Eddy is checking' : 'Send'}</button>{count(text) < min && <span className="muted">At least {min} words</span>}</div></>
      : <><div className={'br-verdict ' + (t.result === 'passed' ? 'applied' : '')}><b>{t.result === 'passed' ? 'You have understood it' : 'Not fully yet'}</b><p>{t.feedback}</p><Points t="Go back to" list={t.gaps} /></div>
        {t.result !== 'passed' && <button className="btn" onClick={onAgain}>Try again</button>}</>}
  </div>
}

// ---------- real work ----------
function Work({ o, onClose, onChange }) {
  const [text, setText] = useState(''), [r, setR] = useState(null), [busy, setBusy] = useState(false), [err, setErr] = useState(''), toast = useToast()
  async function send() {
    setBusy(true); setErr('')
    try { const d = await api('/api/brain/work', { method: 'POST', body: { text, source_id: r?.source_id } }); setR(d); onChange(); if (!d.ideas.length) toast('Eddy found nothing you used in this') } catch (e) { setErr(e.message) } finally { setBusy(false) }
  }
  return <Modal title="Log real work" onClose={onClose}><div className="br-sheet"><p>What did you do today, what did you choose, and why? Using something at work is the strongest proof you know it.</p><Problem text={err} />
    <textarea className="input" rows={5} value={text} maxLength={8000} aria-label="What you did" placeholder="I set up an ECS service today and picked T3 over T4 because..." onChange={e => setText(e.target.value)} />
    {r?.ask && <p><b>Eddy asks:</b> {r.ask} Add it to your text and send it again.</p>}
    <div className="br-row"><Mic onText={x => setText(v => join(v, x))} /><button className="btn primary" disabled={busy || count(text) < 8} onClick={send}>{busy ? 'Eddy is reading' : r ? 'Send again' : 'Send'}</button>{count(text) < 8 && <span className="muted">At least 8 words</span>}</div>
    {r?.ideas.length > 0 && <><h3>Put it on your map</h3><Review ideas={r.ideas} skills={o.skills} onChange={onChange} onDone={onClose} /></>}</div></Modal>
}

// where a topic sits, and its name: Eddy files it, the learner decides
function Place({ d, skills, onDone }) {
  const [name, setName] = useState(d.name), [inside, setInside] = useState(d.inside), [err, setErr] = useState('')
  async function save(e) { e.preventDefault(); setErr(''); try { await api(`/api/brain/skills/${d.id}`, { method: 'PUT', body: { ...(name.trim() !== d.name ? { name } : {}), ...(inside.trim() !== d.inside ? { inside } : {}) } }); onDone() } catch (x) { setErr(x.message) } }
  return <form className="br-form" onSubmit={save}><Problem text={err} /><datalist id="br-places">{skills.filter(s => s.id !== d.id).map(s => <option key={s.id} value={s.path} />)}</datalist>
    <Field label="Name"><input className="input" value={name} maxLength={80} onChange={e => setName(e.target.value)} /></Field><Field label="Sits inside" hint="Leave it empty if it stands on its own."><input className="input" list="br-places" value={inside} maxLength={300} placeholder="AWS > ECS" onChange={e => setInside(e.target.value)} /></Field><button className="btn" disabled={name.trim().length < 2}>Save</button></form>
}

// ---------- one topic: where it sits, how well it is known, and ways to prove it ----------
function SkillSheet({ id, o, go, onClose, onChange }) {
  const { data: d, error, reload } = useLoad(`/api/brain/skills/${id}`), nav = useNavigate(), toast = useToast()
  const [ch, setCh] = useState(null), [text, setText] = useState(''), [busy, setBusy] = useState(''), [err, setErr] = useState(''), [te, setTe] = useState(null), [move, setMove] = useState(false)
  async function teach(kind) { setBusy(kind); setErr(''); try { setTe(await api(`/api/brain/skills/${id}/${kind}`, { method: 'POST' })) } catch (e) { setErr(e.message) } finally { setBusy('') } }
  function turn(t) { setTe(t); if (t.result) { reload(); onChange?.(); if (t.bright) toast('Your star is bright') } }
  async function start() {
    setBusy('ask'); setErr('')
    try { setCh(await api(`/api/brain/skills/${id}/challenge`, { method: 'POST' })); setText('') } catch (e) { setErr(e.message) } finally { setBusy('') }
  }
  async function send() {
    setBusy('judge'); setErr('')
    try { const r = await api(`/api/brain/challenges/${ch.id}/answer`, { method: 'POST', body: { answer: text } }); setCh(r); reload(); onChange?.(); if (r.bright) toast('Your star is bright') }
    catch (e) { setErr(e.message) } finally { setBusy('') }
  }
  async function forget(i) { if (!await ask('Remove this idea from your map?', { yes: 'Remove', danger: true })) return; try { await api(`/api/brain/ideas/${i.id}`, { method: 'DELETE' }); reload(); onChange?.() } catch (e) { toast(e.message, true) } }
  return <Modal title={d?.name || 'Skill'} onClose={onClose}>
    {error && <p className="muted">{error}</p>}
    {d && <div className="br-sheet">
      {d.inside && <p className="br-path">{d.inside.split(' > ').map((n, i, a) => { const s = o.skills.find(x => x.path === a.slice(0, i + 1).join(' > ')); return <span key={i}><button onClick={() => s && go(s.id)}>{n}</button><Icon n="right" s={13} /></span> })}<b>{d.name}</b></p>}
      <div className="br-row"><Level n={d.level} fading={d.fading} />{d.goal_names.length > 0 && <span className="muted">For {d.goal_names.join(' and ')}</span>}</div>
      <Problem text={err} />
      {te && <Teach key={te.id} name={d.name} t={te} onTurn={turn} onAgain={() => teach('teach')} />}
      {!ch && !te && <div className="br-row">{d.fading && <button className="btn primary" disabled={!!busy} onClick={() => teach('recap')}><Icon n="star" s={16} />{busy === 'recap' ? 'Eddy is thinking' : 'Quick recap'}</button>}
        <button className={'btn' + (d.fading ? '' : ' primary')} disabled={!!busy} onClick={() => teach('teach')}><Icon n="mic" s={16} />Explain it to Eddy</button>
        <button className="btn" disabled={!!busy} onClick={start}><Icon n="target" s={16} />{busy === 'ask' ? 'Eddy is thinking' : 'Challenge'}</button>
        <button className="btn" onClick={() => nav(`${B}/talk?skill=${id}`)}>Talk about it</button></div>}
      {!ch && !te && <p className="muted">{d.fading ? 'You have not come back to this for a while. One question brings the star back.' : ['Learn something here first, or explain it if you already know it.', 'Explain it correctly and the star turns bright.', 'Your star is bright. Use it in real work and log it to make it strongest.', 'You have used this in real work.'][d.level]}</p>}
      {ch && <div className="br-challenge"><h3>Challenge</h3><p>{ch.question}</p>
        {!ch.result ? <><textarea className="input" rows={6} value={text} maxLength={8000} placeholder="Answer as you would at work. Be specific." aria-label="Your answer" onChange={e => setText(e.target.value)} />
          <div className="br-row"><Mic onText={t => setText(x => join(x, t))} /><button className="btn primary" disabled={!!busy || text.trim().split(/\s+/).length < 15} onClick={send}>{busy ? 'Eddy is reading' : 'Send answer'}</button>
            {text.trim().split(/\s+/).length < 15 && <span className="muted">At least 15 words</span>}</div></>
          : <><div className={'br-verdict ' + ch.result}><b>{{ not_yet: 'Not there yet', understood: 'Right idea, not applied yet', applied: 'Solved' }[ch.result]}</b><p>{ch.feedback}</p></div>
            {ch.push && <p><b>Think about this:</b> {ch.push}</p>}
            <button className="btn" disabled={!!busy} onClick={start}>{busy ? 'Eddy is thinking' : 'Another challenge'}</button></>}</div>}
      {o.goals.some(g => !d.goals.includes(g.id)) && <div className="br-row"><span className="muted">Count it towards</span>{o.goals.filter(g => !d.goals.includes(g.id)).map(g => <button key={g.id} className="br-chip" onClick={async () => { try { await api(`/api/brain/goals/${g.id}/skills`, { method: 'POST', body: { name: d.name } }); reload(); onChange?.() } catch (e) { toast(e.message, true) } }}><Icon n="plus" s={14} />{g.title}</button>)}</div>}
      {d.children.length > 0 && <><h3>Inside this</h3><div className="br-chips">{d.children.map(k => <button className="br-chip" key={k.id} onClick={() => go(k.id)}>{k.name}</button>)}</div></>}
      <h3>What you learned</h3>
      {!d.items.length && <p className="muted">Nothing yet. Talk about it with Eddy, or add something you watched or read.</p>}
      <ul className="br-list">{d.items.map(i => <li key={i.id}><div><p>{i.text}</p><small className="muted">{i.kind === 'work' ? 'Used in real work · ' : ''}{day(i.at)}{i.from ? <> · {i.from.url ? <a href={i.from.url} target="_blank" rel="noopener noreferrer">{i.from.title}</a> : i.from.title}</> : null}</small></div>
        <button className="btn ghost" aria-label="Remove idea" onClick={() => forget(i)}><Icon n="trash" s={15} /></button></li>)}</ul>
      {d.challenges.some(c => c.result) && <><h3>Past challenges</h3><ul className="br-list">{d.challenges.filter(c => c.result && c.id !== ch?.id).map(c => <li key={c.id}><details><summary>{{ not_yet: 'Not there yet', understood: 'Right idea', applied: 'Solved' }[c.result]}: {c.question}</summary><p>{c.answer}</p><p className="muted">{c.feedback}</p></details></li>)}</ul></>}
      {d.teach.some(t => t.result && t.id !== te?.id) && <><h3>Explained before</h3><ul className="br-list">{d.teach.filter(t => t.result && t.id !== te?.id).map(t => <li key={t.id}><details><summary>{day(t.at)}: {t.result === 'passed' ? 'Understood' : 'Not fully yet'}</summary>{t.first && <p>{t.first}</p>}<p><b>{t.question}</b></p><p>{t.second}</p><p className="muted">{t.feedback}</p></details></li>)}</ul></>}
      {move ? <Place d={d} skills={o.skills} onDone={() => { setMove(false); reload(); onChange?.() }} /> : <button className="btn ghost br-left" onClick={() => setMove(true)}>Move or rename</button>}
    </div>}
  </Modal>
}

// ---------- goals ----------
function Goals({ o, reload, open }) {
  const [add, setAdd] = useState(false), [work, setWork] = useState(false), toast = useToast(), by = useMemo(() => Object.fromEntries(o.skills.map(s => [s.id, s])), [o])
  async function removeGoal(g) {
    if (!await ask(`Remove the goal ${g.title}? What you learned stays on your map.`, { yes: 'Remove', danger: true })) return
    try { await api(`/api/brain/goals/${g.id}`, { method: 'DELETE' }); reload() } catch (e) { toast(e.message, true) }
  }
  return <>
    {!o.goals.length && <section className="card br-first"><h2>Who do you want to become?</h2><p>Pick as many as you like. The skills listed are only a guide. Your map shows just what you really study.</p>
      <GoalForm have={[]} onDone={reload} inline /></section>}
    {o.gap && <section className="card br-gap"><div><span className="br-k">Work on this next</span><h2>{o.gap.name}</h2>
      <p>{o.gap.goals.length > 1 ? `${o.gap.goals.length} of your goals need it. ` : ''}{['You have not started it yet.', 'You have saved ideas. Explain them to Eddy and the star turns bright.', 'You understand it. Use it in real work and log it.'][o.gap.level]}</p></div>
      <div className="br-row"><Link className="btn" to={`${B}/talk?skill=${o.gap.id}`}><Icon n="mic" s={16} />Talk with Eddy</Link><button className="btn primary" onClick={() => open(o.gap.id)}>Open</button></div></section>}
    {o.fading.length > 0 && <section className="card"><h2>Fading</h2><p className="muted">You knew these well. One question each brings the star back.</p><div className="br-chips">{o.fading.map(s => <button className="br-chip" key={s.id} onClick={() => open(s.id)}><Icon n="star" s={14} />{s.name}</button>)}</div></section>}
    {o.goals.length > 0 && <div className="br-row"><button className="btn" onClick={() => setWork(true)}><Icon n="target" s={16} />Log real work</button><span className="muted">Used something today? It becomes your strongest star.</span></div>}
    {work && <Work o={o} onClose={() => setWork(false)} onChange={reload} />}
    {o.waiting > 0 && <Link className="card br-wait" to={B + '/add'}><Icon n="inbox" />{plural(o.waiting, 'idea')} waiting for you to keep or drop<Icon n="right" s={16} /></Link>}
    <div className="br-goals">{o.goals.map(g => <GoalCard key={g.id} g={g} skills={g.skills.map(i => by[i])} open={open} reload={reload} onRemove={() => removeGoal(g)} />)}</div>
    {o.goals.length > 0 && <button className="btn" onClick={() => setAdd(true)}><Icon n="plus" s={16} />Add a goal</button>}
    {add && <Modal title="Add a goal" onClose={() => setAdd(false)}><GoalForm have={o.goals.map(g => g.title.toLowerCase())} onDone={() => { setAdd(false); reload() }} /></Modal>}
  </>
}

function GoalForm({ have, onDone }) {
  const [t, setT] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  async function save(title) {
    setBusy(true); setErr('')
    try { await api('/api/brain/goals', { method: 'POST', body: { title } }); setT(''); onDone() } catch (e) { setErr(e.message) } finally { setBusy(false) }
  }
  return <div className="br-goalform"><Problem text={err} />
    <div className="br-chips">{['CTO', 'CMO', 'CEO', 'COO', 'Sales', 'Content writer'].filter(x => !have.includes(x.toLowerCase())).map(x => <button key={x} className="br-chip" disabled={busy} onClick={() => save(x)}><Icon n="plus" s={14} />{x}</button>)}</div>
    <form className="br-row" onSubmit={e => { e.preventDefault(); save(t) }}><input className="input" value={t} maxLength={80} placeholder="Or type your own goal" aria-label="Goal" onChange={e => setT(e.target.value)} /><button className="btn primary" disabled={busy || t.trim().length < 2}>{busy ? 'Listing the skills' : 'Add'}</button></form></div>
}

function GoalCard({ g, skills, open, reload, onRemove }) {
  const [edit, setEdit] = useState(false), [n, setN] = useState(''), toast = useToast()
  const run = async (p, o) => { try { await api(p, o); reload() } catch (e) { toast(e.message, true) } }
  return <section className="card br-goal"><header><div><h2>{g.title}</h2><span className="muted">{g.bright} of {skills.length} skills bright</span></div>
    <button className="btn ghost" onClick={() => setEdit(x => !x)}>{edit ? 'Done' : 'Edit'}</button></header>
    <div className="br-bar" role="img" aria-label={`${g.bright} of ${skills.length} skills bright`}>{skills.map(s => <i key={s.id} className={'l' + s.level} />)}</div>
    <ul>{[...skills].sort((a, b) => b.level - a.level || b.ideas - a.ideas).map(s => <li key={s.id}>
      <button onClick={() => open(s.id)}><span>{s.name}{s.goals.length > 1 && <small>shared by {s.goals.length} goals</small>}</span><Level n={s.level} fading={s.fading} /></button>
      {edit && <button className="btn ghost" aria-label={'Remove ' + s.name} onClick={() => run(`/api/brain/goals/${g.id}/skills/${s.id}`, { method: 'DELETE' })}><Icon n="x" s={15} /></button>}</li>)}</ul>
    {(edit || !skills.length) && <form className="br-row" onSubmit={e => { e.preventDefault(); run(`/api/brain/goals/${g.id}/skills`, { method: 'POST', body: { name: n } }); setN('') }}>
      <input className="input" value={n} maxLength={80} placeholder="Add a skill" aria-label="Add a skill" onChange={e => setN(e.target.value)} /><button className="btn" disabled={n.trim().length < 2}>Add</button></form>}
    {edit && <button className="btn ghost br-danger" onClick={onRemove}>Remove this goal</button>}
  </section>
}

// ---------- talking with Eddy ----------
function Talk({ o, reload }) {
  const { tid } = useParams(), [sp] = useSearchParams(), nav = useNavigate(), toast = useToast()
  const { data: list, reload: reloadList } = useLoad('/api/brain/threads')
  const [t, setT] = useState(null), [text, setText] = useState(''), [sent, setSent] = useState(''), [err, setErr] = useState(''), [ideas, setIdeas] = useState(null), [mining, setMining] = useState(false)
  const end = useRef(null), skill = o.skills.find(s => s.id === +(sp.get('skill') || t?.skill_id || 0))
  const cur = useRef(tid); cur.current = tid
  useEffect(() => {
    setIdeas(null); setErr('')
    if (!tid) { setT(null); return }
    let live = true
    api(`/api/brain/threads/${tid}`).then(d => live && setT(d)).catch(e => live && setErr(e.message))
    return () => { live = false }
  }, [tid])
  const box = useRef(null)
  useEffect(() => { ideas ? box.current?.scrollIntoView({ block: 'start' }) : end.current?.scrollIntoView({ block: 'nearest' }) }, [t?.messages?.length, sent, ideas])
  async function say(e) {
    e?.preventDefault(); const q = text.trim(); if (!q || sent) return
    setSent(q); setText(''); setErr('')
    let id = tid, made = false
    try {
      if (!id) { id = String((await api('/api/brain/threads', { method: 'POST', body: { skill_id: skill?.id || null } })).id); made = true }
      const r = await api(`/api/brain/threads/${id}/say`, { method: 'POST', body: { text: q } })
      if (made) nav(`${B}/talk/${id}`, { replace: true })
      else if (cur.current === id) setT(x => ({ ...x, title: r.title, messages: [...x.messages, ...r.messages], fresh: (x.fresh || 0) + 2 }))
      reloadList()
    } catch (x) {
      setErr(x.message); setText(v => v || q)          // what was typed comes back, nothing is lost
      if (made) api(`/api/brain/threads/${id}`, { method: 'DELETE' }).catch(() => {})
    } finally { setSent('') }
  }
  async function mine() {
    setMining(true); setErr('')
    try { const r = await api(`/api/brain/threads/${tid}/ideas`, { method: 'POST' }); setT(x => ({ ...x, fresh: 0 })); if (r.ideas.length) setIdeas(r.ideas); else toast('Nothing new to keep from this talk'); reload() }
    catch (e) { setErr(e.message) } finally { setMining(false) }
  }
  async function del() { if (!await ask('Delete this talk? Ideas you kept stay on your map.', { yes: 'Delete', danger: true })) return; try { await api(`/api/brain/threads/${tid}`, { method: 'DELETE' }); reloadList(); nav(B + '/talk') } catch (e) { toast(e.message, true) } }
  const ms = t?.messages || []
  return <div className="br-talk">
    <aside className="br-threads"><Link className="btn" to={B + '/talk'}><Icon n="plus" s={16} />New talk</Link>
      <nav aria-label="Past talks">{(list || []).map(x => <NavLink key={x.id} to={`${B}/talk/${x.id}`}>{x.title}</NavLink>)}</nav></aside>
    <section className="card br-chat">
      <header><div><b>{t?.title || (skill ? skill.name : 'New talk')}</b>{skill && <Level n={skill.level} />}</div>
        {list?.length > 0 && <select className="input br-pick" aria-label="Past talks" value={tid || ''} onChange={e => nav(e.target.value ? `${B}/talk/${e.target.value}` : B + '/talk')}><option value="">New talk</option>{list.map(x => <option key={x.id} value={x.id}>{x.title}</option>)}</select>}
        {tid && <button className="btn ghost" onClick={del} aria-label="Delete this talk"><Icon n="trash" s={16} /></button>}</header>
      <div className="br-msgs" aria-live="polite">
        {!ms.length && !sent && <div className="br-hello"><h2>{skill ? `Let's talk about ${skill.name}` : 'What are you learning today?'}</h2><p>Tell Eddy what you watched, read or thought. He remembers it, and asks you to use it.</p>
          <div className="br-chips">{(skill ? [`Teach me ${skill.name} from the start`, `Test what I know about ${skill.name}`, `How does ${skill.name} help my goals?`] : ['What should I learn next?', 'I watched something today. Let me tell you', 'Ask me something hard']).map(x => <button key={x} className="br-chip" onClick={() => setText(x)}>{x}</button>)}</div></div>}
        {ms.map(m => <div key={m.id} className={'br-msg ' + m.who}>{m.text}</div>)}
        {sent && <><div className="br-msg me">{sent}</div><div className="br-msg eddy wait">Eddy is thinking</div></>}
        {ideas && <div className="br-box" ref={box}><h3>Keep what you learned</h3><Review ideas={ideas} skills={o.skills} onChange={reload} onDone={() => setIdeas(null)} /></div>}
        <div ref={end} />
      </div>
      <Problem text={err} />
      {tid && t?.fresh >= 2 && !ideas && <button className="btn br-mine" disabled={mining || !!sent} onClick={mine}><Icon n="star" s={16} />{mining ? 'Eddy is picking the key ideas' : 'Save what I learned to my map'}</button>}
      <form className="br-say" onSubmit={say}><textarea className="input" rows={2} value={text} maxLength={6000} placeholder="Say it in your own words" aria-label="Message to Eddy" onChange={e => setText(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) say(e) }} /><Mic onText={x => setText(v => join(v, x))} /><button className="btn primary" disabled={!text.trim() || !!sent}>Send</button></form>
    </section></div>
}

// ---------- adding from anywhere ----------
const SHARE = 'ev_brain_share'
function Add({ o, reload }) {
  const [sp, setSp] = useSearchParams(), toast = useToast()
  const { data: list, error, reload: again } = useLoad('/api/brain/sources'), { data: wait, reload: reWait } = useLoad('/api/brain/ideas/waiting')
  const [f, setF] = useState({ url: '', title: '', text: '' }), [err, setErr] = useState(''), [busy, setBusy] = useState(false), nav = useNavigate(), setOpen = id => nav(`${B}/watch/${id}`)
  useEffect(() => {
    // what another app shared: some apps put the link in text, not url. Kept over a sign in by App.jsx.
    let q = sp.toString(); try { q = q || sessionStorage.getItem(SHARE) || ''; sessionStorage.removeItem(SHARE) } catch { /* */ }
    if (!q) return
    const p = new URLSearchParams(q), all = `${p.get('url') || ''} ${p.get('text') || ''}`, url = all.match(/https?:\/\/\S+/)?.[0] || ''
    setF({ url, title: p.get('title') || '', text: (p.get('text') || '').replace(url, '').trim() }); setSp({}, { replace: true })
  }, [])
  const bind = k => ({ value: f[k], onChange: e => setF(x => ({ ...x, [k]: e.target.value })) })
  async function save(e) {
    e.preventDefault(); setBusy(true); setErr('')
    try { const s = await api('/api/brain/sources', { method: 'POST', body: f }); setF({ url: '', title: '', text: '' }); toast('Saved'); reload(); if (playerOf(s.url) || s.text.length >= 20) setOpen(s.id); else again() }
    catch (x) { setErr(x.message) } finally { setBusy(false) }
  }
  const changed = () => { reload(); reWait(); again() }
  return <>
    {wait?.length > 0 && <section className="card"><h2>Keep what you learned</h2><p className="muted">Eddy picked these. Fix the words or the skill, then keep what is true for you.</p><Review ideas={wait} skills={o.skills} onChange={changed} /></section>}
    <section className="card"><h2>Save something</h2><form onSubmit={save} className="br-form"><Problem text={err} />
      <Field label="Link"><input className="input" inputMode="url" placeholder="YouTube, Instagram or any page" {...bind('url')} /></Field>
      <Field label="Title (optional)"><input className="input" maxLength={200} {...bind('title')} /></Field>
      <Field label="Text or transcript (optional)" hint="A YouTube video or a reel plays here once it is saved, with your notes beside it."><textarea className="input" rows={3} {...bind('text')} /></Field>
      <div className="br-row"><Mic onText={x => setF(v => ({ ...v, text: join(v.text, x) }))} /><button className="btn primary" disabled={busy || (!f.url.trim() && !f.text.trim())}>{busy ? 'Saving' : 'Save'}</button></div></form></section>
    <section className="card"><h2>Saved</h2>{error && <p className="muted">{error}</p>}{list && !list.length && <p className="muted">Nothing saved yet.</p>}
      <ul className="br-list br-src">{(list || []).map(s => <li key={s.id}><button onClick={() => setOpen(s.id)}><Icon n={KIND[s.kind][0]} /><span><b>{s.title}</b><small className="muted">{KIND[s.kind][1]} · {day(s.at)} · {s.ideas ? plural(s.ideas, 'idea') + ' on your map' : playerOf(s.url) ? 'Ready to watch' : 'Saved'}</small></span><Icon n="right" s={16} /></button></li>)}</ul></section>
  </>
}

// The player's address for a saved link, or '' when the site has none for it (a page, or Instagram's short /share/ links).
function playerOf(url) {
  let u; try { u = new URL(url) } catch { return '' }
  const host = u.hostname.replace(/^(www|m|music)\./, ''), path = u.pathname
  if (host === 'youtu.be' || host === 'youtube.com') {
    const id = host === 'youtu.be' ? path.slice(1).split('/')[0] : u.searchParams.get('v') || path.match(/^\/(?:shorts|embed|live)\/([^/]+)/)?.[1]
    const t = (u.searchParams.get('t') || '').match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/), at = t ? (+t[1] || 0) * 3600 + (+t[2] || 0) * 60 + (+t[3] || 0) : 0
    return /^[\w-]{11}$/.test(id || '') ? `https://www.youtube-nocookie.com/embed/${id}?rel=0&playsinline=1${at ? '&start=' + at : ''}` : ''
  }
  const m = host === 'instagram.com' && !path.startsWith('/share/') && path.match(/\/(reel|reels|p|tv)\/([\w-]+)/)
  return m ? `https://www.instagram.com/${m[1] === 'reels' ? 'reel' : m[1]}/${m[2]}/embed/` : ''
}

// Something saved, open: it plays on one side, notes on the other. Notes save themselves.
function Watch({ o, reload }) {
  const { sid } = useParams(), nav = useNavigate(), toast = useToast(), { data: s, error } = useLoad(`/api/brain/sources/${sid}`)
  const [notes, setNotes] = useState(''), [text, setText] = useState(''), [state, setState] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [ideas, setIdeas] = useState(null), [cut, setCut] = useState(false)
  const now = useRef({}), saved = useRef(null), timer = useRef(0), line = useRef(Promise.resolve())
  now.current = { notes, text }
  useEffect(() => { if (s) { setNotes(s.notes); setText(s.text); saved.current = { notes: s.notes, text: s.text } } }, [s])
  // one save at a time, each with the newest words, so an older save can never land last
  function save() {
    clearTimeout(timer.current)
    line.current = line.current.catch(() => {}).then(async () => {
      const want = now.current, was = saved.current
      if (!was || (want.notes === was.notes && want.text === was.text)) return
      const body = {}; for (const k of ['notes', 'text']) if (want[k] !== was[k]) body[k] = want[k]
      setState('Saving')
      try { await api(`/api/brain/sources/${sid}`, { method: 'PUT', body }); saved.current = { ...want }; setState('Saved'); setErr('') } catch (e) { setState('Not saved'); setErr(e.message); throw e }
    })
    return line.current
  }
  const keep = useRef(save); keep.current = save
  useEffect(() => { if (!saved.current || (notes === saved.current.notes && text === saved.current.text)) return; timer.current = setTimeout(() => keep.current().catch(() => {}), 1000); return () => clearTimeout(timer.current) }, [notes, text])
  useEffect(() => () => { keep.current().catch(() => {}) }, [])
  async function find() {
    setBusy(true); setErr('')
    try { await save(); const r = await api(`/api/brain/sources/${sid}/ideas`, { method: 'POST' }); setCut(r.cut); if (r.ideas.length) setIdeas(r.ideas); else toast('Nothing new to keep here') } catch (e) { setErr(e.message) } finally { setBusy(false); reload() }
  }
  async function del() { if (!await ask('Delete this and its notes? Ideas you kept stay on your map.', { yes: 'Delete', danger: true })) return; try { saved.current = null; clearTimeout(timer.current); await api(`/api/brain/sources/${sid}`, { method: 'DELETE' }); reload(); nav(B + '/add') } catch (e) { toast(e.message, true) } }
  const play = s && playerOf(s.url), own = s && ['note', 'work'].includes(s.kind), enough = (own ? notes + text : notes).trim().length >= 20
  if (error) return <p className="muted">{error}</p>
  if (!s) return <p className="muted">Opening</p>
  return <><div className="br-row br-whead"><Link className="btn" to={B + '/add'}><Icon n="left" s={16} />Saved</Link><h2>{s.title}</h2>
      {s.url && <a className="btn" href={s.url} target="_blank" rel="noopener noreferrer">{s.kind === 'reel' ? 'Open in Instagram' : s.kind === 'youtube' ? 'Open in YouTube' : 'Open the page'}</a>}<button className="btn ghost" onClick={del} aria-label="Delete"><Icon n="trash" s={16} /></button></div>
    <div className={'br-watch ' + (play ? s.kind : 'plain')}>
      {play && <div className="br-player"><iframe src={play} title={s.title} allow="autoplay; encrypted-media; picture-in-picture; fullscreen; web-share" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
        {s.kind === 'reel' && <p className="muted">Private reels do not play here. Use Open in Instagram.</p>}</div>}
      <section className="card br-notes"><header><h3>My notes</h3><span className="muted" role="status">{state}</span></header><Problem text={err} />
        {s.kind === 'reel' && !play && <p className="muted">Instagram gives no player for this kind of link. Open the reel in Instagram, press Share, then Copy link, and save that one.</p>}
        <textarea className="input" value={notes} maxLength={50000} placeholder="Write while you watch. Notes save by themselves." aria-label="My notes" onChange={e => setNotes(e.target.value)} />
        <div className="br-row"><Mic onText={x => setNotes(v => join(v, x))} /><button className="btn primary" disabled={busy || !enough} onClick={find}><Icon n="star" s={16} />{busy ? 'Eddy is reading' : 'Find the key ideas'}</button><span className="muted">{enough ? 'Only your notes go on the map' : 'Write a line or two first'}</span></div>
        {ideas && <><h3>Keep what you learned</h3>{cut && <p className="muted">This is long, so Eddy read the first 60,000 characters.</p>}<Review ideas={ideas} skills={o.skills} onChange={reload} onDone={() => setIdeas(null)} /></>}
        <details open={!play && !!s.text}><summary>{own ? 'Your note' : s.url ? 'Transcript (optional)' : 'The text'}</summary><textarea className="input" rows={8} maxLength={200000} value={text} aria-label="Transcript or text" placeholder="Paste it here to help Eddy understand your notes. It does not go on your map by itself" onChange={e => setText(e.target.value)} /></details></section></div></>
}

// ---------- the map ----------
const narrow = () => matchMedia('(max-width:700px)').matches     // a tall screen needs to stand further back to see every goal
function BrainMap({ open, version }) {
  const cv = useRef(null), eng = useRef(null), { data: d, error, reload } = useLoad('/api/brain/map'), pick = useRef(open), [tree, setTree] = useState(() => { try { return localStorage.getItem('ev_brain_tree') === '1' } catch { return false } })
  const view = t => { setTree(t); try { localStorage.setItem('ev_brain_tree', t ? '1' : '0') } catch { /* */ } }
  pick.current = id => {
    if (!id) return
    if (id[0] === 's') open(+id.slice(1))
  }
  const shape = d && JSON.stringify([d.graph.concepts.map(c => [c.id, c.n, c.x | 0, c.y | 0]), d.graph.edges.length])
  useEffect(() => { if (version) reload() }, [version])
  useEffect(() => {
    if (!d || !cv.current || !d.graph.domains.length) return
    const font = getComputedStyle(document.body).fontFamily, reduced = matchMedia('(prefers-reduced-motion: reduce)').matches, o = { graph: d.graph, reduced, font, onPick: id => pick.current(id) }
    let e
    try { e = new (Universe3D.supported() && !/[?&]flat\b/.test(location.search) ? Universe3D : Flat)(cv.current, o) } catch { e = new Flat(cv.current, o) }
    e.setStates(d.view); eng.current = e; if (narrow()) e.zoomAt(0.5)
    return () => { e.destroy(); eng.current = null }
  }, [shape, tree])
  useEffect(() => { if (d) eng.current?.setStates(d.view) }, [d])
  if (error) return <p className="muted">{error}</p>
  if (d && !d.graph.domains.length) return <section className="card br-first"><h2>Nothing here yet, and that is right</h2><p>Your map shows only what you really study. Talk to Eddy, or watch something and take notes, and the first star appears.</p><div className="br-row"><Link className="btn primary" to={B + '/talk'}>Talk with Eddy</Link><Link className="btn" to={B + '/add'}>Save something</Link></div></section>
  const bright = d?.overview.skills.filter(s => s.level >= 2).length || 0
  return <><div className="br-seg" role="group" aria-label="How to show the map"><button aria-pressed={!tree} onClick={() => view(false)}>Sky</button><button aria-pressed={tree} onClick={() => view(true)}>Tree</button></div>
    {tree && d ? <Tree o={d.overview} open={open} /> : <div className="uv-wrap br-map"><canvas key={shape} ref={cv} className="uv-canvas" role="img" aria-label="Your mind map. Goals and skills are listed on the Goals tab." />
    {!d ? <div className="uv-loading">Opening your map</div> : <>
      <div className="uv-hud"><div className="uv-count"><b>{d.overview.ideas}</b><span>{d.overview.ideas === 1 ? 'idea kept' : 'ideas kept'}, {plural(bright, 'bright star')}</span></div></div>
      <nav className="uv-galaxies" aria-label="Goals"><button onClick={() => { eng.current?.fit(); if (narrow()) setTimeout(() => eng.current?.zoomAt(0.5), 1400) }}>All</button>{d.graph.domains.map(x => <button key={x.id} onClick={() => eng.current?.focusDomain(x.id)}><i style={{ background: x.colour }} />{x.name}</button>)}</nav>
      <div className="uv-zoom"><button aria-label="Zoom in" onClick={() => eng.current?.zoomAt(1.4)}><Icon n="plus" s={16} /></button><button aria-label="Zoom out" onClick={() => eng.current?.zoomAt(1 / 1.4)}><Icon n="zoomout" s={16} /></button></div>
      <div className="uv-legend" aria-hidden="true"><span><i className="l-strong" />Bright: understood or used</span><span><i className="l-learn" />Saved</span><span><i className="l-none" />Only holds other topics</span></div></>}
  </div>}</>
}

// The same map as a flow: each topic with what sits inside it.
function Tree({ o, open }) {
  const on = o.skills.filter(s => s.studied), ids = new Set(on.map(s => s.id)), kids = p => on.filter(s => (ids.has(s.parent) ? s.parent : null) === p)
  const node = s => <li key={s.id}><button onClick={() => open(s.id)}><span>{s.name}</span>{s.level > 0 && <Level n={s.level} fading={s.fading} />}</button>{kids(s.id).length > 0 && <ul>{kids(s.id).map(node)}</ul>}</li>
  return <section className="card br-tree"><ul>{kids(null).map(node)}</ul></section>
}

// ---------- the learner's own AI keys ----------
function Ai({ reload }) {
  const { data: d, error, setData } = useLoad('/api/brain/ai'), toast = useToast()
  return <>{error && <p className="muted">{error}</p>}{d && <>
    <section className="card"><h2>Your AI</h2><p className="muted">Eddy runs on your own API key, so you control the cost. Keys are encrypted and never shown again. A ChatGPT Plus or Claude Pro plan is separate: API use needs its own credit.</p>
      <div className="br-keys">{d.providers.map(p => <KeyCard key={p.id} p={p} active={d.active === p.id} onData={x => { setData(x); reload() }} />)}</div></section>
    <Limit d={d} onData={x => { setData(x); toast('Saved') }} /></>}</>
}
const WHERE = { anthropic: ['https://platform.claude.com/settings/keys', 'sk-ant-...'], openai: ['https://platform.openai.com/api-keys', 'sk-...'] }
function KeyCard({ p, active, onData }) {
  const [k, setK] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [models, setModels] = useState(null)
  const run = async (path, o) => { setBusy(true); setErr(''); try { const r = await api(path, o); onData(r); if (r.models) setModels(r.models); setK('') } catch (e) { setErr(e.message) } finally { setBusy(false) } }
  const load = () => { if (!models && p.saved) api(`/api/brain/ai/models/${p.id}`).then(setModels).catch(e => setErr(e.message)) }
  return <div className={'br-key' + (active ? ' on' : '')}><header><h3>{p.name}</h3>{active ? <span className="tag ok">Eddy uses this</span> : p.saved && <button className="btn" disabled={busy} onClick={() => run('/api/brain/ai', { method: 'PUT', body: { provider: p.id } })}>Use this</button>}</header>
    {err && <div className="err" role="alert">{err}</div>}
    {p.saved && <div className="br-row"><span>Key ending in {p.hint}</span><button className="btn ghost" disabled={busy} onClick={async () => { if (await ask(`Remove your ${p.name} key?`, { yes: 'Remove', danger: true })) run(`/api/brain/ai/key/${p.id}`, { method: 'DELETE' }) }}>Remove</button></div>}
    {p.saved && <Field label="Model"><select className="input" value={p.model} onFocus={load} onPointerDown={load} disabled={busy} onChange={e => run('/api/brain/ai', { method: 'PUT', body: { provider: p.id, model: e.target.value } })}>{[...new Set([p.model, ...(models || [])])].map(m => <option key={m}>{m}</option>)}</select></Field>}
    <form className="br-row" onSubmit={e => { e.preventDefault(); run('/api/brain/ai/key', { method: 'PUT', body: { provider: p.id, key: k } }) }}><input className="input" type="password" autoComplete="off" spellCheck="false" value={k} placeholder={p.saved ? 'Replace the key' : WHERE[p.id][1]} aria-label={p.name + ' API key'} onChange={e => setK(e.target.value)} /><button className="btn primary" disabled={busy || k.trim().length < 10}>{busy ? 'Checking' : 'Save'}</button></form>
    {!p.saved && <a className="muted" href={WHERE[p.id][0]} target="_blank" rel="noopener noreferrer">Get a {p.name} API key</a>}
  </div>
}
function Limit({ d, onData }) {
  const [v, setV] = useState(String(d.token_limit)), [err, setErr] = useState('')
  async function save(e) { e.preventDefault(); setErr(''); try { onData(await api('/api/brain/ai', { method: 'PUT', body: { token_limit: +v || 0 } })) } catch (x) { setErr(x.message) } }
  return <section className="card"><h2>This month</h2><p>{num(d.used)} tokens used{d.token_limit ? ` of ${num(d.token_limit)}` : ''}.</p>
    {d.token_limit > 0 && <div className="br-meter"><i style={{ width: Math.min(100, d.used / d.token_limit * 100) + '%' }} /></div>}{err && <div className="err">{err}</div>}
    <form className="br-form" onSubmit={save}><Field label="Stop at this many tokens a month" hint="0 means no limit. Your provider's own page shows the cost in money."><input className="input" type="number" min="0" value={v} onChange={e => setV(e.target.value)} /></Field><button className="btn">Save limit</button></form></section>
}

// ---------- the page ----------
export default function Brain() {
  const { data: o, error, reload } = useLoad('/api/brain'), [skill, setSkill] = useState(null), [version, setVersion] = useState(0)
  const changed = () => { reload(); setVersion(v => v + 1) }
  return <div className="page br">
    <div className="page-head"><div><h1>Falak</h1><p>Know what you know.</p></div></div>
    <nav className="br-tabs" aria-label="Falak"><NavLink to={B} end>Goals</NavLink><NavLink to={B + '/talk'}>Talk</NavLink><NavLink to={B + '/add'}>Add{o?.waiting ? <em>{o.waiting}</em> : null}</NavLink><NavLink to={B + '/map'}>Map</NavLink><NavLink to={B + '/ai'}>AI settings</NavLink></nav>
    {error && <div className="err" role="alert">{error}</div>}
    {o && !o.has_key && !location.pathname.endsWith('/ai') && <div className="note br-nokey"><span>To talk with Eddy, add your own Claude or ChatGPT API key.</span><Link className="btn" to={B + '/ai'}>Add a key</Link></div>}
    {o && <Routes><Route index element={<Goals o={o} reload={changed} open={setSkill} />} /><Route path="talk" element={<Talk o={o} reload={changed} />} /><Route path="talk/:tid" element={<Talk o={o} reload={changed} />} />
      <Route path="add" element={<Add o={o} reload={changed} />} /><Route path="watch/:sid" element={<Watch o={o} reload={changed} />} /><Route path="map" element={<BrainMap open={setSkill} version={version} />} /><Route path="ai" element={<Ai reload={changed} />} /></Routes>}
    {skill && <SkillSheet key={skill} id={skill} o={o} go={setSkill} onClose={() => setSkill(null)} onChange={changed} />}
  </div>
}
