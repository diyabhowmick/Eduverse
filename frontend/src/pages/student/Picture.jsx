import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { auth } from '../../api'
import { Icon, Sheet, useToast } from '../../ui'
import { AVATARS, Avatar, MyAvatar, chooseAvatar, useMyAvatars } from '../../avatars'

/* My avatar: the student picks the picture classmates see. Opened from the avatar in the top bar, as a sheet on
   phones and a centred panel on larger screens; /student/picture opens it too, over Home, so old links still work.
   A tap chooses and saves. Pictures still to earn stay on show, dimmed but recognisably themselves, with how far the
   student is from each: a locked picture is a goal with a distance, not a wall. */

const Lock = () => <svg className="pic-lock" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" fill="none" /></svg>
const Tick = () => <svg className="av-tick" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12.5l4 4L18 8.5" /></svg>
// "1 of 7" for a count; the stars rule is a high-water mark, so "best so far 2" (and "no stars yet" before any)
const figure = r => r.kind === 'best' ? (r.value ? `best so far ${r.value}` : 'no stars yet') : r.target ? `${Math.min(r.value, r.target)} of ${r.target}` : 'not started yet'

export function AvatarPanel({ onClose }) {
  const v = useMyAvatars(); const toast = useToast(); const user = auth.user()
  useEffect(() => { const was = document.title; document.title = 'My avatar · EduVerse'; return () => { document.title = was } }, [])
  const open = new Set(v?.unlocked || [])
  const rules = v ? Object.entries(v.rules) : []
  const free = AVATARS.filter(a => !a.unlock), earned = AVATARS.filter(a => a.unlock && open.has(a.id)), toEarn = AVATARS.filter(a => a.unlock && !open.has(a.id))
  async function pick(a) {
    if (!open.has(a.id)) { toast(v.rules[a.unlock].words + ' to earn this avatar.'); return }
    if (a.id === v.avatar) return
    try { await chooseAvatar(a.id) } catch (e) { toast(e.message, true) }
  }
  const tile = a => {
    const locked = !open.has(a.id), on = v?.avatar === a.id, won = !!a.unlock && !locked
    return <button key={a.id} type="button" className={'pic-tile' + (on ? ' on' : '') + (locked ? ' locked' : '')} onClick={() => pick(a)}
      aria-pressed={on} aria-label={locked ? `Locked. ${v.rules[a.unlock].words}` : on ? 'My avatar' : 'Choose this avatar'}>
      <span className="pic-face"><Avatar id={a.id} /></span>{locked && <Lock />}{won && !on && <Tick />}</button>
  }
  return <Sheet onClose={onClose} className="av-sheet" label="My avatar">
    <div className="av-head">
      <span className="pic-big av-me"><MyAvatar /></span>
      <div className="av-who"><div className="av-k">My avatar</div><h2>{user?.name}</h2><p className="muted">Classmates see this picture, never your name.</p></div>
      {v && <span className="av-count">{earned.length} of {earned.length + toEarn.length} earned</span>}
      <button type="button" className="btn ghost av-close" onClick={onClose} aria-label="Close"><Icon n="x" /></button>
    </div>
    <div className="av-body">{!v ? <div className="empty">Loading</div> : <>
      <section><h3 className="av-h">Available now<span>· {free.length}</span></h3>
        <div className="pic-grid" role="group" aria-label="Available now">{free.map(tile)}</div></section>
      {earned.length > 0 && <section><h3 className="av-h">Earned{rules.filter(([, r]) => r.earned).map(([k, r]) => <span key={k} className="av-ok">{r.words}</span>)}</h3>
        <div className="pic-grid" role="group" aria-label="Earned">{earned.map(tile)}</div></section>}
      {toEarn.length > 0 && <section><h3 className="av-h">Still to earn<span>· {toEarn.length}</span></h3>
        <div className="av-goals">{rules.filter(([, r]) => !r.earned).map(([k, r]) => {
          const pct = r.target ? Math.min(100, Math.round(r.value / r.target * 100)) : 0
          return <div key={k} className="av-goal">
            <div className="av-goal-h"><b>{r.words}</b><span>{figure(r)}</span></div>
            <div className="bar-track" role="progressbar" aria-label={r.words} aria-valuemin={0} aria-valuemax={r.target || 1} aria-valuenow={Math.min(r.value, r.target)}><i style={{ width: pct + '%' }} /></div>
            <div className="av-goal-row" role="group" aria-label={r.words}>{AVATARS.filter(a => a.unlock === k).map(tile)}</div>
          </div>
        })}</div></section>}
    </>}</div>
  </Sheet>
}

// The old route: the panel over Home, closing back to Home.
export default function Picture() {
  const go = useNavigate()
  return <AvatarPanel onClose={() => go('/student')} />
}
