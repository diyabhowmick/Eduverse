// Demo journeys (EDUVERSE_DEMO=1, demo student only): two short paths that light stars one step at a time through the
// real evidence rules, so a live demo can show the universe growing without waiting for a real book to pass review.
import { useEffect, useRef, useState } from 'react'
import { api } from '../../../api'
import { Icon, useToast } from '../../../ui'

export default function DemoJourneys({ onStep, onDone }) {
  const toast = useToast()
  const [on, setOn] = useState(false), [list, setList] = useState([]), [key, setKey] = useState('plant-food')
  const [open, setOpen] = useState(true), [busy, setBusy] = useState(false), [playing, setPlaying] = useState(false), [last, setLast] = useState(null)
  const stop = useRef(false)
  useEffect(() => {
    api('/api/demo/status').then(s => {
      if (!s.is_demo_student) return
      setOn(true); return api('/api/demo/universe').then(x => setList(x.journeys))
    }).catch(() => {})
  }, [])
  // the finale's Play again resets that journey from outside the card
  const resetRef = useRef(null)
  useEffect(() => { const f = e => resetRef.current?.(e.detail); addEventListener('ev:journey-reset', f); return () => removeEventListener('ev:journey-reset', f) }, [])
  if (!on || !list.length) return null
  const j = list.find(x => x.key === key) || list[0]
  const put = x => setList(l => l.map(y => y.key === x.key ? x : y))

  async function step() {
    const x = await api(`/api/demo/universe/${j.key}/step`, { method: 'POST' })
    put(x)
    if (x.step) { setLast(x.step); await onStep?.(x.step) }
    if (x.done) setTimeout(() => onDone?.(x), x.step?.new_links?.some(l => l.cross) ? 6500 : 3800)
    return x
  }
  async function one() { setBusy(true); try { await step() } catch (e) { toast(e.message, true) } finally { setBusy(false) } }
  async function all() {
    setBusy(true); setPlaying(true); stop.current = false
    try {
      for (let i = 0; i < 8 && !stop.current; i++) {
        const x = await step()
        if (x.done || !x.step) break
        const ls = x.step.new_links || []
        await new Promise(r => setTimeout(r, ls.some(l => l.cross) ? 7000 : ls.length ? 4200 : 2200))   // time to read the links
      }
    } catch (e) { toast(e.message, true) } finally { setBusy(false); setPlaying(false) }
  }
  resetRef.current = k => { setKey(k); reset(k) }
  async function reset(k = j.key) {
    setBusy(true)
    try { put(await api(`/api/demo/universe/${k}/reset`, { method: 'POST' })); setLast(null); await onStep?.(null) } catch (e) { toast(e.message, true) } finally { setBusy(false) }
  }
  const done = j.steps.filter(s => s.lit).length
  return <aside className={'uv-demo' + (open ? '' : ' shut')} aria-label="Learning journeys">
    <button type="button" className="uv-demo-h" onClick={() => setOpen(!open)} aria-expanded={open}><Icon n="star" s={15} /><b>Learning journeys</b><span>{done}/{j.steps.length}</span></button>
    {open && <>
      <div className="uv-demo-pick">{list.map(x => <button key={x.key} type="button" className={'chip' + (x.key === j.key ? ' on' : '')} disabled={busy} onClick={() => { setKey(x.key); setLast(null) }}>{x.title}</button>)}</div>
      <ol className="uv-demo-steps">{j.steps.map(s => <li key={s.i} className={s.lit ? 'lit' : j.next === s.i ? 'next' : ''}>
        <i />{s.name}<small>{s.lit ? 'lit' : s.does}</small></li>)}</ol>
      {last && <p className="uv-demo-last"><b>{last.name}</b> {last.lit ? 'lit up' : 'moved on'}{last.new_links?.length ? `, with ${last.new_links.length} new ${last.new_links.length === 1 ? 'link' : 'links'}` : ''}.</p>}
      <div className="uv-demo-acts">
        {playing ? <button type="button" className="btn sm" onClick={() => { stop.current = true }}>Stop</button>
          : <><button type="button" className="btn primary sm" disabled={busy || j.done} onClick={one}>Next step</button>
            <button type="button" className="btn sm" disabled={busy || j.done} onClick={all}><Icon n="play" s={14} />Play all</button></>}
        <button type="button" className="btn ghost sm" disabled={busy || !done} onClick={() => reset()}>Reset journey</button>
      </div>
    </>}
  </aside>
}
