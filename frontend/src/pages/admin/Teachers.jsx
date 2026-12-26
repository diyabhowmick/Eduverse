import { useState } from 'react'
import { api, when } from '../../api'
import { useLoad, Page, Modal, Field, Tag, useToast, useForm, Icon, Confirm } from '../../ui'

// The school's teacher accounts, as Students is for students. A teacher sees the classes linked to them on Classes
// (Edit class, Teacher), and nothing else.
function TeacherForm({ onClose, onSaved }) {
  const [v, , bind] = useForm({ name: '', email: '', phone: '' })
  const [err, setErr] = useState(''); const [made, setMade] = useState(null)
  async function save() {
    try { setMade(await api('/api/school/teachers', { method: 'POST', body: v })) } catch (e) { setErr(e.message) }
  }
  if (made) return <Modal title="Teacher added" onClose={() => onSaved('Teacher added')} footer={<button className="btn primary" onClick={() => onSaved('Teacher added')}>Done</button>}>
    <p style={{ margin: 0 }}>Give these sign in details to {made.name}. The password is shown once. Link them to their classes on Classes.</p><div className="secret">{made.email}<br />{made.temp_password}</div></Modal>
  return (
    <Modal title="Add teacher" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save}>Add teacher</button></>}>
      {err && <div className="err">{err}</div>}
      <Field label="Full name"><input className="input" {...bind('name')} /></Field>
      <div className="grid2">
        <Field label="Email" hint="They sign in with this"><input className="input" type="email" {...bind('email')} /></Field>
        <Field label="Phone"><input className="input" {...bind('phone')} /></Field>
      </div>
    </Modal>)
}

export default function Teachers() {
  const { data, reload } = useLoad('/api/school/teachers')
  const [adding, setAdding] = useState(false); const [del, setDel] = useState(null); const [pw, setPw] = useState(null)
  const toast = useToast()
  const act = async (fn, m) => { try { await fn(); toast(m); reload() } catch (e) { toast(e.message, true) } }
  return (
    <Page title="Teachers" sub="Teacher accounts for your school. Link each one to their classes on Classes"
      actions={<button className="btn primary" onClick={() => setAdding(true)}><Icon n="plus" s={16} />Add teacher</button>}>
      <div className="card">
        <table className="t"><thead><tr><th>Teacher</th><th>Classes</th><th>Last sign in</th><th>Status</th><th /></tr></thead>
          <tbody>{data?.map(t => (
            <tr key={t.id}>
              <td><b>{t.name}</b><div className="muted">{t.email}{t.phone ? ` · ${t.phone}` : ''}</div></td>
              <td>{t.classes ? <><b>{t.classes}</b><div className="muted">{t.class_names.join(', ')}</div></> : <span className="tag warn">No class yet</span>}</td>
              <td className="muted">{when(t.last_login) || 'Not yet'}</td>
              <td><Tag s={t.status} /></td>
              <td className="acts">
                <button className="btn ghost sm" onClick={() => act(async () => setPw(await api(`/api/school/teachers/${t.id}/reset-password`, { method: 'POST' })), 'Password reset')}>Reset password</button>
                <button className="btn ghost sm" onClick={() => act(() => api('/api/school/teachers/' + t.id, { method: 'PATCH', body: { status: t.status === 'active' ? 'suspended' : 'active' } }), t.status === 'active' ? 'Teacher suspended' : 'Teacher activated')}>{t.status === 'active' ? 'Suspend' : 'Activate'}</button>
                <button className="btn ghost sm" style={{ color: 'var(--red)' }} disabled={t.classes > 0} title={t.classes > 0 ? 'Give their classes to another teacher first' : 'Delete this teacher'} onClick={() => setDel(t)}>Delete</button></td>
            </tr>))}</tbody></table>
        {data && !data.length && <div className="empty">No teachers yet. Add one, then link them to their classes on Classes.</div>}
      </div>
      {adding && <TeacherForm onClose={() => setAdding(false)} onSaved={m => { setAdding(false); toast(m); reload() }} />}
      {del && <Confirm text={`Delete ${del.name}? They can no longer sign in. Assignments they set stay with their classes.`} yes="Delete teacher" onClose={() => setDel(null)} onYes={() => { act(() => api('/api/school/teachers/' + del.id, { method: 'DELETE' }), 'Teacher deleted'); setDel(null) }} />}
      {pw && <Modal title="New password" onClose={() => setPw(null)} footer={<button className="btn primary" onClick={() => setPw(null)}>Done</button>}><p style={{ margin: 0 }}>Shown once.</p><div className="secret">{pw.email}<br />{pw.temp_password}</div></Modal>}
    </Page>
  )
}
