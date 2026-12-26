import { useEffect, useState } from 'react'
import { api } from '../../api'
import { useLoad, Page, Modal, Field, Tag, Icon, Confirm, useToast, useForm } from '../../ui'

// "2026-12-30" -> "30 Dec 2026", read as a local date (new Date("2026-12-30") would be midnight UTC)
const day = iso => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) }
const inDays = n => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
// The chapter as a teacher knows it, "5 — Laws of Motion" (just "Chapter 5" if the book has no title for it), and where it is
const chap = a => a.chapter_title ? `${a.chapter} — ${a.chapter_title}` : `Chapter ${a.chapter}`
const where = a => `${a.book_title} · Chapter ${a.chapter}`

function NewAssignment({ classes, onClose, onSaved }) {
  const [v, setV, bind] = useForm({ class_id: classes[0]?.id ?? '', book_id: classes[0]?.books[0]?.id ?? '', chapter: '', kind: 'read', due_on: inDays(7), note: '' })
  const [err, setErr] = useState('')
  const books = classes.find(c => String(c.id) === String(v.class_id))?.books || []
  // the chosen book's chapters, for the dropdown; the first one is picked when the book changes
  const [chapters, setChapters] = useState(null)
  useEffect(() => {
    let live = true
    setChapters(null); setV(x => ({ ...x, chapter: '' }))
    if (!v.book_id) return
    api(`/api/teacher/books/${v.book_id}/chapters`).then(r => { if (live) { setChapters(r); setV(x => ({ ...x, chapter: r[0]?.number ?? '' })) } })
      .catch(e => { if (live) { setChapters([]); setErr(e.message) } })
    return () => { live = false }
  }, [v.book_id, setV])
  const pickClass = e => { const c = classes.find(x => String(x.id) === e.target.value); setV(x => ({ ...x, class_id: e.target.value, book_id: c?.books[0]?.id ?? '' })) }
  // what the server says about setting this chapter's test (teacher.test_check): no approved questions blocks it, too few warns
  const ch = chapters?.find(c => String(c.number) === String(v.chapter))
  const testErr = v.kind === 'test' ? ch?.test_error : '', testWarn = v.kind === 'test' ? ch?.test_warning : ''
  async function save() {
    if (!v.class_id || !v.book_id || !v.chapter || !v.due_on) return setErr('Choose a class, a book, a chapter and a due date')
    try {
      const r = await api('/api/teacher/assignments', { method: 'POST', body: { ...v, class_id: +v.class_id, book_id: +v.book_id, chapter: +v.chapter } })
      onSaved(r.warning)
    } catch (e) { setErr(e.message) }
  }
  return <Modal title="New assignment" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save} disabled={!!testErr}>Set assignment</button></>}>
    {err && <div className="err">{err}</div>}
    <div className="grid2">
      <Field label="Class"><select className="input" value={v.class_id} onChange={pickClass}>{classes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      <Field label="Book"><select className="input" {...bind('book_id')} disabled={!books.length}>
        {books.length ? books.map(b => <option key={b.id} value={b.id}>{b.title}</option>) : <option value="">No book assigned to this class</option>}</select></Field>
    </div>
    <div className="grid2">
      <Field label="Chapter" hint={testErr ? <span style={{ color: 'var(--red)' }}>{testErr}</span> : testWarn ? <span style={{ color: 'var(--warn-ink)' }}>{testWarn}</span> : null}><select className="input" {...bind('chapter')} disabled={!chapters?.length}>
        {!v.book_id ? <option value="">Choose a book first</option> : !chapters ? <option value="">Loading chapters</option>
          : chapters.length ? chapters.map(c => <option key={c.number} value={c.number}>{c.title ? `${c.number} — ${c.title}` : `Chapter ${c.number}`}</option>)
          : <option value="">This book has no chapters yet</option>}</select></Field>
      <Field label="What to do"><select className="input" {...bind('kind')}><option value="read">Read the chapter</option><option value="test">Take the chapter test</option></select></Field>
    </div>
    <Field label="Due"><input className="input" type="date" {...bind('due_on')} /></Field>
    <Field label="Note" hint="Optional, one line your students will read"><input className="input" maxLength={200} placeholder="Finish before Friday's class" {...bind('note')} /></Field>
  </Modal>
}

function AssignmentDetail({ id, onClose, onDeleted }) {
  const { data, error } = useLoad(`/api/teacher/assignments/${id}`)
  const toast = useToast()
  const [del, setDel] = useState(false)
  async function nudge(s) {
    try { await api(`/api/teacher/students/${s.id}/nudge`, { method: 'POST' }); toast(`${s.name} has been nudged`) } catch (e) { toast(e.message, true) }
  }
  const a = data
  return <Modal title={a ? `Class ${a.class_name} · ${a.kind === 'test' ? 'Chapter test' : 'Reading'}` : 'Assignment'} onClose={onClose}
    footer={<><button className="btn ghost" style={{ marginRight: 'auto' }} onClick={() => setDel(true)} disabled={!a}><Icon n="trash" s={15} /> Delete</button><button className="btn" onClick={onClose}>Close</button></>}>
    {error && <div className="err">{error}</div>}
    {!a && !error && <div className="empty">Loading</div>}
    {a && <>
      <p style={{ margin: '0 0 2px', fontSize: 16 }}><b>{chap(a)}</b></p>
      <p className="muted" style={{ margin: '0 0 4px' }}>{where(a)}</p>
      {!a.available && <div className="err" style={{ margin: '8px 0' }}>{a.book_title} is not available to students right now, so they cannot see this assignment and nobody can do it.</div>}
      <p className="muted" style={{ margin: '0 0 14px', color: a.overdue ? 'var(--red)' : undefined }}>
        Due {day(a.due_on)}{a.overdue ? ' · overdue' : ''} · {a.done_count} of {a.total_count} done{a.note ? ` · “${a.note}”` : ''}</p>
      <table className="t">
        <thead><tr><th>Student</th><th>Roll no</th><th>{a.kind === 'test' ? 'Test' : 'Read'}</th><th /></tr></thead>
        <tbody>{a.students.map(s => <tr key={s.id}>
          <td><b>{s.name}</b></td>
          <td className="muted">{s.roll_no || '—'}</td>
          <td>{s.done ? <Tag s="ok">{s.score != null ? `Done · ${s.score}/${s.total}` : 'Done'}</Tag> : <Tag s={a.overdue ? 'bad' : ''}>Not yet</Tag>}</td>
          <td className="acts">{!s.done && <button className="btn ghost sm" onClick={() => nudge(s)}>Nudge</button>}</td>
        </tr>)}</tbody>
      </table>
      {!a.students.length && <div className="empty">No students in this class yet</div>}
    </>}
    {del && <Confirm text="Delete this assignment? Your students' reading and test results stay as they are." yes="Delete assignment" danger onClose={() => setDel(false)}
      onYes={async () => { try { await api(`/api/teacher/assignments/${id}`, { method: 'DELETE' }); onDeleted() } catch (e) { toast(e.message, true) } setDel(false) }} />}
  </Modal>
}

export default function Assignments() {
  const { data, error, reload } = useLoad('/api/teacher/assignments')
  const classes = useLoad('/api/teacher/classes')
  const toast = useToast()
  const [adding, setAdding] = useState(false)
  const [open, setOpen] = useState(null)
  if (error) return <Page title="Assignments"><div className="empty">{error}</div></Page>
  if (!data) return <Page title="Assignments"><div className="empty">Loading</div></Page>
  const mine = classes.data || []

  return (
    <Page title="Assignments" sub="A chapter to read or a chapter test, set for a class by a date. Done is counted from what each student has read and taken."
      actions={<button className="btn primary" onClick={() => setAdding(true)} disabled={!mine.length}><Icon n="plus" s={16} /> New assignment</button>}>
      <div className="card">
        <table className="t">
          <thead><tr><th>Class</th><th>Book and chapter</th><th>Type</th><th>Due</th><th className="num">Done</th><th /></tr></thead>
          <tbody>{data.map(a => <tr key={a.id} onClick={() => setOpen(a.id)} style={{ cursor: 'pointer' }}>
            <td><b>{a.class_name}</b></td>
            <td><b>{chap(a)}</b><div className="muted">{where(a)}</div>{a.note && <div className="muted">“{a.note}”</div>}
              {!a.available && <div style={{ marginTop: 4 }}><Tag s="warn">Unavailable</Tag> <span className="muted">Book not available to students: they cannot see this</span></div>}</td>
            <td><Tag s={a.kind === 'test' ? 'info' : ''}>{a.kind === 'test' ? 'Test' : 'Read'}</Tag></td>
            <td style={a.overdue ? { color: 'var(--red)', fontWeight: 700 } : undefined}>{day(a.due_on)}{a.overdue && <> <Tag s="bad">Overdue</Tag></>}</td>
            <td className="num">{a.done_count} of {a.total_count} done</td>
            <td className="acts"><button className="btn ghost sm" onClick={e => { e.stopPropagation(); setOpen(a.id) }}>Open</button></td>
          </tr>)}</tbody>
        </table>
        {!data.length && <div className="empty">{mine.length ? 'No assignments yet. Set one with New assignment.' : 'You have no classes yet. Your school admin links you to your classes.'}</div>}
      </div>
      {adding && <NewAssignment classes={mine} onClose={() => setAdding(false)} onSaved={warning => { setAdding(false); toast(warning ? `Assignment set. ${warning}` : 'Assignment set'); reload() }} />}
      {open && <AssignmentDetail id={open} onClose={() => { setOpen(null); reload() }} onDeleted={() => { setOpen(null); toast('Assignment deleted'); reload() }} />}
    </Page>
  )
}
