// Super admin: the demo school (EDUVERSE_DEMO=1). Who signs in where, what is ready to show, and Reset demo.
import { useEffect, useState } from 'react'
import { api } from '../api'
import { Page, Icon, useToast, ask } from '../ui'

export default function Demo() {
  const toast = useToast()
  const [d, setD] = useState(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [last, setLast] = useState(null)
  const load = () => api('/api/demo').then(setD).catch(e => setErr(e.message))
  useEffect(() => { load() }, [])
  async function reset() {
    if (!(await ask('Reset the showcase school? Everything its accounts did since the last reset is removed and the starting data is put back. Books and stored explanations are kept.', { title: 'Reset showcase', yes: 'Reset', danger: true }))) return
    setBusy(true)
    try { const r = await api('/api/demo/reset', { method: 'POST' }); setLast(r); toast(`Reset in ${r.seconds} s`) } catch (e) { toast(e.message, true) } finally { setBusy(false) }
  }
  if (err) return <Page title="Showcase"><div className="card"><div className="card-b"><b>The showcase is off.</b><p className="muted">Start the server with EDUVERSE_DEMO=1 (on AWS: deploy with -Demo on) to create the showcase school, its accounts and its content. Real books and the live AI are not touched.</p></div></div></Page>
  if (!d) return <Page title="Showcase"><div className="empty">Loading</div></Page>
  return <Page title="Showcase" sub={`${d.school?.name || 'Showcase school'} · ${d.book?.title || 'no live book yet'}`}
    actions={<button className="btn primary" disabled={busy} onClick={reset}><Icon n="repeat" s={16} />{busy ? 'Resetting' : 'Reset showcase'}</button>}>
    {last && <div className="note" role="status">Reset done in {last.seconds} s: {last.deleted} items its accounts made were removed and the starting data put back.</div>}
    <div className="card"><div className="card-h"><h3>Sign-ins</h3><span className="sub">Password for all: <b>{d.password}</b></span></div>
      <div className="card-b"><table className="table"><thead><tr><th>Role</th><th>Name</th><th>Email</th><th>Sign in at</th></tr></thead>
        <tbody>{d.accounts.map(a => <tr key={a.email}><td style={{ textTransform: 'capitalize' }}>{a.role}</td><td>{a.name}</td><td><code>{a.email}</code></td><td><code>{a.login}</code></td></tr>)}</tbody></table>
        <p className="muted" style={{ fontSize: 13 }}>Use a normal window for the student and a private window for the teacher or admin, so the sign-ins do not replace each other.</p></div></div>
    <div className="card"><div className="card-h"><h3>Ready to show</h3></div><div className="card-b"><ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.8 }}>
      <li><b>Eddy's showcase:</b> {d.showcase.join(' and ')} in Unit 1, all four depths, with a drawing. Served from storage, no AI call. Edit them in Explanations.</li>
      <li><b>Unit test:</b> {d.test.length} fixed questions, from the student's Home. Every wrong option has its reason; "Ask Eddy about this" uses the live AI.</li>
      <li><b>Universe journeys:</b> {d.journeys.map(j => j.title).join(' and ')}, on the student's My universe.</li>
      <li><b>Notes beside a video:</b> Videos, Take notes. Three videos are already in Played recently.</li>
      <li><b>Store:</b> Coming soon shelves for the state boards, NEET and UPSC. Placeholders: edit them in Catalogue. A Coming soon book cannot be bought or opened.</li>
    </ul></div></div>
  </Page>
}
