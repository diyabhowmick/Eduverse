import { auth } from '../../api'
import { Page, useToast } from '../../ui'
import { AVATARS, Avatar, chooseAvatar, useMyAvatars } from '../../avatars'

// The student picks the picture classmates see. A tap chooses and saves it; earned pictures stay on show,
// greyed and locked, with what earns them, so there is something to aim for.
const Lock = () => <svg className="pic-lock" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" fill="none" /></svg>

export default function Picture() {
  const v = useMyAvatars(); const toast = useToast(); const user = auth.user()
  const open = new Set(v?.unlocked || [])
  async function pick(a) {
    if (!open.has(a.id)) { toast(v.rules[a.unlock].words + ' to earn this picture.'); return }
    if (a.id === v.avatar) return
    try { await chooseAvatar(a.id) } catch (e) { toast(e.message, true) }
  }
  const tile = a => {
    const locked = !open.has(a.id), on = v?.avatar === a.id
    return <button key={a.id} type="button" className={'pic-tile' + (on ? ' on' : '') + (locked ? ' locked' : '')} onClick={() => pick(a)}
      aria-pressed={on} aria-label={locked ? `Locked. ${v.rules[a.unlock].words}` : on ? 'Your picture' : 'Choose this picture'}>
      <span className="pic-face"><Avatar id={a.id} /></span>{locked && <Lock />}</button>
  }
  const groups = v ? Object.entries(v.rules).map(([rule, r]) => [rule, r, AVATARS.filter(a => a.unlock === rule)]) : []
  return <Page title="Your picture">
    <div className="card pic-me">
      <span className="pic-big">{v ? <Avatar id={v.avatar} /> : (user?.name || 'U')[0]}</span>
      <div><h2>{user?.name}</h2><p className="muted">Classmates see this picture, never your name.</p></div>
    </div>
    {v && <>
      <div className="pic-grid" role="group" aria-label="Pictures">{AVATARS.filter(a => !a.unlock).map(tile)}</div>
      {groups.map(([rule, r, list]) => <section key={rule} className="pic-earn">
        <h3>{r.earned ? <>Earned: {r.words.toLowerCase()}</> : r.words}</h3>
        <div className="pic-grid" role="group" aria-label={r.words}>{list.map(tile)}</div></section>)}
    </>}
  </Page>
}
