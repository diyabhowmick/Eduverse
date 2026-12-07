import { useState } from 'react'
import { api, auth } from '../../api'
import { Sheet, Icon } from '../../ui'
import { MyAvatar } from '../../avatars'

// What the avatar in the student's top bar opens: their avatar, and their data. A copy of their data and a request to
// delete their account are rights under the DPDP Act, and many students are minors, so both are one tap from every
// page; they used to sit inside Home's study-goal sheet, a mis-tap away from "Minutes of study a day".
export default function YouMenu({ onClose, onAvatar, onSignOut }) {
  const user = auth.user(); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(''); const [sure, setSure] = useState(false)
  async function download() {
    setBusy('data'); setMsg('')
    try {
      const d = await api('/api/student/me/data')
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' }))
      a.download = 'my-eduverse-data.json'; a.click(); setMsg('Your data is downloading as my-eduverse-data.json.')
    } catch (e) { setMsg(e.message) } finally { setBusy('') }
  }
  // The check before deleting is asked here, inside the menu: the app's confirm dialog sits under a sheet, out of reach.
  async function remove() {
    setSure(false); setBusy('delete'); setMsg('')
    try { const r = await api('/api/student/me/delete-request', { method: 'POST' }); setMsg(r.message) } catch (e) { setMsg(e.message) } finally { setBusy('') }
  }
  return <Sheet onClose={onClose} className="you-sheet" label="You">
    <div className="you-h"><span className="avatar you-av"><MyAvatar /></span><div><b>{user?.name}</b><small>{user?.email}</small></div>
      <button type="button" className="btn ghost" onClick={onClose} aria-label="Close"><Icon n="x" /></button></div>
    <div className="menu-list">
      <button type="button" onClick={() => { onClose(); onAvatar() }}><Icon n="image" /><span>My avatar</span></button>
      <div className="grp">Your data</div>
      <button type="button" onClick={download} disabled={!!busy}><Icon n="download" /><span>Download my data<small>A copy of everything EduVerse keeps about you</small></span></button>
      <button type="button" onClick={() => { setSure(true); setMsg('') }} disabled={!!busy} aria-expanded={sure}><Icon n="trash" /><span>Delete my account<small>Ask EduVerse to delete your account and study data</small></span></button>
      {sure && <div className="you-sure" role="group" aria-label="Delete my account">
        <p>Ask EduVerse to delete your account and all your study data? Once it is done it cannot be undone.</p>
        <div><button type="button" className="btn" onClick={() => setSure(false)} autoFocus>Keep my account</button>
          <button type="button" className="btn danger" onClick={remove}>Ask to delete</button></div></div>}
      {msg && <div className="you-msg" role="status">{msg}</div>}
      <div className="grp">Account</div>
      <button type="button" onClick={onSignOut}><Icon n="out" /><span>Sign out</span></button>
    </div>
  </Sheet>
}
