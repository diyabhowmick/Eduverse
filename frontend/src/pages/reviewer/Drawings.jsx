import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api, day } from '../../api'
import { useLoad, Page, Tag, useToast } from '../../ui'

// Drawings written for explanations, and recaps (the key points of a section): one queue for both, kind picks which.
// The gate checks what can be checked (a drawing is consistent; a recap uses only its section's text); the reviewer
// checks the rest. Nothing reaches a student until it is approved here (routers/drawings.py, routers/recaps.py).
const VIEWS = [['pending', 'Waiting for you'], ['gate', 'Rejected by the gate'], ['rejected', 'Rejected by a reviewer'], ['approved', 'Approved']]
const EMPTY = {
  pending: 'Nothing is waiting. Drawings appear here once the explanation writer starts drawing (pass 4), or when the drawing eval is run against this database.',
  gate: 'The gate has rejected nothing.', rejected: 'No reviewer has rejected a drawing.', approved: 'Nothing approved yet.',
}
const RECAPS_EMPTY = {
  pending: 'Nothing is waiting. Recaps appear here once writing ahead writes the key points of each section (pass 5).',
  gate: 'The gate has refused no recap.', rejected: 'No reviewer has rejected a recap.', approved: 'Nothing approved yet.',
}
const dot = d => d.status === 'approved' ? 'ok' : d.status === 'rejected' ? 'bad' : 'wait'
// The image is a data: URI in an <img>, so even a drawing that slipped past the gate cannot run anything here.
// The compiler paints its own white background: on a dark page the drawing sits on a white plate, as printed.
const src = svg => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)

function Findings({ list, passed, fix = 'Edit the script below and recompile until there are none.' }) {
  if (!list.length) return <p className="muted dr-none">No findings: the gate passed it with nothing to report.</p>
  return <ul className="dr-find">{list.map((f, i) => <li key={i}><Tag s={f.severity === 'error' ? 'bad' : 'warn'}>{f.severity}</Tag><span><b>{f.code}</b> {f.message}</span></li>)}
    {!passed && <li className="muted">Errors block approval. {fix}</li>}</ul>
}

// The decision bar, the same for a drawing and a recap: approve, reject with a reason, reopen.
function DecisionBar({ d, noun, redo, note, setNote, busy, decide, canApprove, fresh, ok, dirty }) {
  return <div className="rv-bar">
    <Tag s={d.status === 'approved' ? 'ok' : d.status === 'rejected' ? 'bad' : ''}>{d.status === 'approved' ? 'Approved' : d.status === 'rejected' ? (d.reviewed_by ? 'Rejected' : 'Rejected by the gate') : 'Waiting'}</Tag>
    {d.status !== 'rejected' || !d.reviewed_by ? <input className="input dr-note" placeholder="Why, if you reject it" value={note} onChange={e => setNote(e.target.value)} /> : null}
    {d.reviewed_by && d.status !== 'pending' && <button className="btn" disabled={busy} onClick={() => decide('reopen')}>Reopen</button>}
    {!(d.status === 'rejected' && d.reviewed_by) && <button className="btn" disabled={busy || !note.trim()} title={note.trim() ? '' : 'Say why first'} onClick={() => decide('reject')}>Reject</button>}
    {d.status !== 'approved' && <button className="btn primary" disabled={busy || !canApprove} onClick={() => decide('approve')}
      title={!fresh ? `${redo} your edits first` : !ok ? 'The gate finds an error' : ''}>{dirty ? `Approve edited ${noun}` : 'Approve'}</button>}
  </div>
}

function Drawing({ d, onDone }) {
  const [script, setScript] = useState(d.script); const [preview, setPreview] = useState(null)
  const [note, setNote] = useState(''); const [busy, setBusy] = useState(false); const toast = useToast()
  const dirty = script !== d.script
  const shown = preview || { svg: d.svg, findings: d.checks, ok: !d.checks.some(f => f.severity === 'error') }
  const fresh = !dirty || (preview && preview.script === script)             // what is shown matches the text
  const canApprove = d.status !== 'approved' && fresh && shown.ok
  async function recompile() {
    setBusy(true)
    try { const r = await api('/api/review/drawings/compile', { method: 'POST', body: { script } }); setPreview({ ...r, script }) }
    catch (e) { toast(e.message, true) } finally { setBusy(false) }
  }
  async function decide(decision) {
    setBusy(true)
    try { await api(`/api/review/drawings/${d.id}/${decision}`, { method: 'POST', body: { note, ...(decision === 'approve' && dirty ? { script } : {}) } }); toast({ approve: 'Approved', reject: 'Rejected', reopen: 'Reopened' }[decision]); onDone() }
    catch (e) { toast(e.message, true) } finally { setBusy(false) }
  }
  return <div className="rv-detail">
    <div className="card"><div className="card-h"><h3>{d.term || 'Untitled drawing'}</h3>
      <span className="sub">{d.book ? `${d.book.title} · explanation ${d.explanation_id}` : d.explanation_id ? 'For explanation ' + d.explanation_id : 'Not attached to an explanation yet'}</span></div>
      <div className="card-b">
        <div className="dr-plate">{shown.svg ? <img src={src(shown.svg)} alt={'Drawing for ' + d.term} /> : <div className="dr-blank">Nothing could be drawn from this script.</div>}</div>
        {preview && <div className="dr-preview">{fresh ? 'Recompiled preview, not saved' : 'The script has changed since this preview. Recompile to see it.'}</div>}
        <div className="muted dr-meta">{[d.model ? 'Written by ' + d.model : 'Written by hand', d.attempts ? (d.attempts === 1 ? 'first try' : `${d.attempts} attempts`) : '',
          d.source === 'reused' && 'reused from the same concept elsewhere, no model call', d.edited && 'edited by a reviewer', 'made ' + day(d.created_at)].filter(Boolean).join(' · ')}
          {d.reviewed_by && <><br />{d.status === 'pending' ? 'Reopened' : d.status === 'approved' ? 'Approved' : 'Rejected'} by {d.reviewed_by}, {day(d.reviewed_at)}{d.review_note && <>: “{d.review_note}”</>}</>}</div>
      </div></div>
    <div className="card"><div className="card-h"><h3>What the gate found</h3><span className="sub">{preview ? 'for the recompiled script' : 'for the saved script'}</span></div>
      <div className="card-b"><Findings list={shown.findings} passed={shown.ok} /></div></div>
    <div className="card dr-scriptcard"><div className="card-h"><h3>Script</h3><span className="sub">Edit, then recompile. Nothing is saved until you approve.</span></div>
      <div className="card-b">
        <textarea className="input dr-script" spellCheck="false" aria-label="Drawing script (JSON)" value={script} onChange={e => setScript(e.target.value)} />
        <div className="row" style={{ gap: 8, marginTop: 8 }}>
          <button className="btn" disabled={busy || (fresh && !!preview) || (!dirty && !preview)} onClick={recompile}>Recompile</button>
          {(dirty || preview) && <button className="btn ghost" onClick={() => { setScript(d.script); setPreview(null) }}>Undo my edits</button>}</div>
        {d.original_script && <details className="dr-orig"><summary>The model's own script</summary><pre>{d.original_script}</pre></details>}
      </div></div>
    <DecisionBar d={d} noun="drawing" redo="Recompile" note={note} setNote={setNote} busy={busy} decide={decide} canApprove={canApprove} fresh={fresh} ok={shown.ok} dirty={dirty} />
  </div>
}

// A recap: its bullets beside the section's own text. Edited as plain text, one point per line; Check runs the same
// gate as the model's answer, on the server, and approving an edit runs it again before it is accepted.
function Recap({ d, onDone }) {
  const [text, setText] = useState(d.bullets.join('\n')); const [preview, setPreview] = useState(null)
  const [note, setNote] = useState(''); const [busy, setBusy] = useState(false); const toast = useToast()
  const bullets = text.split('\n').map(s => s.trim()).filter(Boolean)
  const dirty = JSON.stringify(bullets) !== JSON.stringify(d.bullets)
  const shown = preview || { findings: d.checks, ok: !d.checks.some(f => f.severity === 'error') }
  const fresh = !dirty || (preview && preview.text === text)
  const canApprove = d.status !== 'approved' && fresh && shown.ok
  async function check() {
    setBusy(true)
    try { const r = await api(`/api/review/recaps/${d.id}/check`, { method: 'POST', body: { bullets } }); setPreview({ ...r, text }) }
    catch (e) { toast(e.message, true) } finally { setBusy(false) }
  }
  async function decide(decision) {
    setBusy(true)
    try { await api(`/api/review/recaps/${d.id}/${decision}`, { method: 'POST', body: { note, ...(decision === 'approve' && dirty ? { bullets } : {}) } }); toast({ approve: 'Approved', reject: 'Rejected', reopen: 'Reopened' }[decision]); onDone() }
    catch (e) { toast(e.message, true) } finally { setBusy(false) }
  }
  const name = [d.section.number, d.section.title].filter(Boolean).join(' ')
  return <div className="rv-detail">
    <div className="card"><div className="card-h"><h3>{name || 'Section'}</h3><span className="sub">{d.book ? `${d.book.title} · unit ${d.chapter}` : 'Unit ' + d.chapter}</span></div>
      <div className="card-b rc-review">
        <div><div className="rc-label">Key points<span className="muted"> · one per line</span></div>
          <textarea className="input rc-edit" aria-label={'Key points of ' + name} value={text} onChange={e => setText(e.target.value)} />
          <div className="row" style={{ gap: 8, marginTop: 8 }}>
            <button className="btn" disabled={busy || (fresh && !!preview) || (!dirty && !preview)} onClick={check}>Check</button>
            {(dirty || preview) && <button className="btn ghost" onClick={() => { setText(d.bullets.join('\n')); setPreview(null) }}>Undo my edits</button>}</div>
          {preview && <div className="dr-preview rc-preview">{fresh ? 'Checked, not saved' : 'The points have changed since this check. Check again.'}</div>}
          {d.original?.length > 0 && <details className="dr-orig"><summary>The model's own points</summary><ul>{d.original.map((b, i) => <li key={i}>{b}</li>)}</ul></details>}</div>
        <div><div className="rc-label">The section's own text<span className="muted"> · all a recap may use</span></div>
          <div className="rc-source" tabIndex={0}>{d.text || 'This section is no longer in the book.'}</div></div>
      </div>
      <div className="card-b muted dr-meta" style={{ paddingTop: 0 }}>{[d.model ? 'Written by ' + d.model : '', d.attempts ? (d.attempts === 1 ? 'first try' : `${d.attempts} attempts`) : '',
        d.edited && 'edited by a reviewer', 'made ' + day(d.created_at)].filter(Boolean).join(' · ')}
        {d.reviewed_by && <><br />{d.status === 'pending' ? 'Reopened' : d.status === 'approved' ? 'Approved' : 'Rejected'} by {d.reviewed_by}, {day(d.reviewed_at)}{d.review_note && <>: “{d.review_note}”</>}</>}</div></div>
    <div className="card"><div className="card-h"><h3>What the gate found</h3><span className="sub">{preview ? 'for your edited points' : 'for the saved points'}</span></div>
      <div className="card-b"><Findings list={shown.findings} passed={shown.ok} fix="Edit the points and check them until there are none." /></div></div>
    <DecisionBar d={d} noun="recap" redo="Check" note={note} setNote={setNote} busy={busy} decide={decide} canApprove={canApprove} fresh={fresh} ok={shown.ok} dirty={dirty} />
  </div>
}

const KINDS = {
  drawings: { title: 'Drawings', api: '/api/review/drawings', empty: EMPTY, Detail: Drawing, label: d => d.term || 'Untitled',
    sub: 'The gate checks that a drawing is consistent. You check that it answers the question: nothing reaches a student until you approve it.' },
  recaps: { title: 'Recaps', api: '/api/review/recaps', empty: RECAPS_EMPTY, Detail: Recap, label: r => [r.section.number, r.section.title].filter(Boolean).join(' ') || 'Section',
    sub: 'The key points of each section. The gate checks that a recap uses only its section\'s text. You check that it says what matters: nothing reaches a student until you approve it.' },
}

export default function Drawings({ kind = 'drawings' }) {
  const K = KINDS[kind]
  const [view, setView] = useState('pending'); const [at, setAt] = useState(0)
  const [params] = useSearchParams(); const book = params.get('book')    // set by the publish blocker in the book workspace
  const { data, reload } = useLoad(K.api + '?view=' + view + (book ? '&book=' + book : ''), [view, book, kind])
  useEffect(() => { setAt(0) }, [view, kind])
  const rows = data?.[kind] || []; const cur = rows[Math.min(at, rows.length - 1)]
  return <Page title={K.title} sub={K.sub}>
    {book && <div className="rv-note" style={{ marginBottom: 12 }}>Only the {kind} for <b>{data?.book?.title || 'this book'}</b>. <Link to="?">Show every {kind === 'recaps' ? 'recap' : 'drawing'}</Link></div>}
    <div className="seg" style={{ flexWrap: 'wrap', marginBottom: 12 }}>{VIEWS.map(([k, l]) => <button key={k} className={view === k ? 'on' : ''} onClick={() => setView(k)}>{l}{data ? ` (${data.counts[k]})` : ''}</button>)}</div>
    {data && !rows.length ? <div className="card empty">{K.empty[view]}</div> : <div className="rv-split dr-split">
      <div className="card rv-list" role="listbox" aria-label={K.title}>{rows.map((d, i) => <button key={d.id} type="button" role="option" aria-selected={i === at} className={i === at ? 'on' : ''} onClick={() => setAt(i)}>
        <i className={'rv-dot ' + dot(d)} /><span>{K.label(d)}{d.book && !book && <small className="dr-book"> · {d.book.title}</small>}</span><small>{d.checks.filter(f => f.severity === 'error').length ? 'errors' : d.checks.length ? 'warnings' : ''}</small></button>)}</div>
      {cur && <K.Detail key={kind + cur.id + ':' + cur.status} d={cur} onDone={reload} />}
    </div>}
  </Page>
}
