import { useEffect, useState } from 'react'
import { api, auth } from '../../api'
import { Sheet, Icon, ask } from '../../ui'
import { MyAvatar } from '../../avatars'

// What the avatar in the student's top bar opens: their avatar, and their data. A copy of their data and a request to
// delete their account are rights under the DPDP Act, and many students are minors, so both are one tap from every
// page; they used to sit inside Home's study-goal sheet, a mis-tap away from "Minutes of study a day".
export default function YouMenu({ onClose, onAvatar, onSignOut }) {
  const user = auth.user(); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState('')
  const [demo, setDemo] = useState(false)
  useEffect(() => { api('/api/demo/status').then(s => setDemo(!!s.is_demo_student)).catch(() => {}) }, [])
  // Demo mode only: put the demo account back as it was seeded (EDUVERSE_DEMO=1)
  async function resetDemo() {
    if (!(await ask('Put the demo account back to its starting state? Everything done in it since the last reset is removed.', { title: 'Reset demo', yes: 'Reset demo', no: 'Cancel', danger: true }))) return
    setBusy('demo'); setMsg('')
    try { await api('/api/demo/reset', { method: 'POST' }); try { Object.keys(localStorage).filter(k => k.startsWith('ev_test_') || k.startsWith('ev:uv:seen')).forEach(k => localStorage.removeItem(k)) } catch { /* */ } location.assign('/student') }
    catch (e) { setMsg(e.message); setBusy('') }
  }
  async function download() {
    setBusy('data'); setMsg('')
    try {
      const d = await api('/api/student/me/data')
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' }))
      a.download = 'my-eduverse-data.json'; a.click(); setMsg('Your data is downloading as my-eduverse-data.json.')
    } catch (e) { setMsg(e.message) } finally { setBusy('') }
  }
  // The app's own confirm: it opens above this sheet now (ui.jsx useLayer), so the check is no longer drawn inside the menu.
  async function remove() {
    setMsg('')
    if (!(await ask('Ask EduVerse to delete your account and all your study data? Once it is done it cannot be undone.', { title: 'Delete my account', yes: 'Ask to delete', no: 'Keep my account', danger: true }))) return
    setBusy('delete')
    try { const r = await api('/api/student/me/delete-request', { method: 'POST' }); setMsg(r.message) } catch (e) { setMsg(e.message) } finally { setBusy('') }
  }
  return <Sheet onClose={onClose} className="you-sheet" label="You">
    <div className="you-h"><span className="avatar you-av"><MyAvatar /></span><div><b>{user?.name}</b><small>{user?.email}</small></div>
      <button type="button" className="btn ghost" onClick={onClose} aria-label="Close"><Icon n="x" /></button></div>
    <div className="menu-list">
      <button type="button" onClick={() => { onClose(); onAvatar() }}><Icon n="image" /><span>My avatar</span></button>
      <div className="grp">Your data</div>
      <button type="button" onClick={download} disabled={!!busy}><Icon n="download" /><span>Download my data<small>A copy of everything EduVerse keeps about you</small></span></button>
      <button type="button" onClick={remove} disabled={!!busy}><Icon n="trash" /><span>Delete my account<small>Ask EduVerse to delete your account and study data</small></span></button>
      {msg && <div className="you-msg" role="status">{msg}</div>}
      {demo && <><div className="grp">Demo</div>
        <button type="button" onClick={resetDemo} disabled={!!busy}><Icon n="repeat" /><span>Reset demo<small>Back to the starting state, ready to show again</small></span></button></>}
      <div className="grp">Account</div>
      <button type="button" onClick={onSignOut}><Icon n="out" /><span>Sign out</span></button>
    </div>
  </Sheet>
}
