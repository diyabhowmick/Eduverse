import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api, day } from '../../api'
import { useLoad, Page, Tag, useToast } from '../../ui'

// Drawings written for explanations. The gate checks that a drawing is consistent; the reviewer checks that it
// answers the question. Nothing reaches a student until it is approved here (routers/drawings.py).
const VIEWS = [['pending', 'Waiting for you'], ['gate', 'Rejected by the gate'], ['rejected', 'Rejected by a reviewer'], ['approved', 'Approved']]
const EMPTY = {
  pending: 'Nothing is waiting. Drawings appear here once the explanation writer starts drawing (pass 4), or when the drawing eval is run against this database.',
  gate: 'The gate has rejected nothing.', rejected: 'No reviewer has rejected a drawing.', approved: 'Nothing approved yet.',
}
const dot = d => d.status === 'approved' ? 'ok' : d.status === 'rejected' ? 'bad' : 'wait'
// The image is a data: URI in an <img>, so even a drawing that slipped past the gate cannot run anything here.
// The compiler paints its own white background: on a dark page the drawing sits on a white plate, as printed.
const src = svg => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)

function Findings({ list, passed }) {
  if (!list.length) return <p className="muted dr-none">No findings: the gate passed it with nothing to report.</p>
  return <ul className="dr-find">{list.map((f, i) => <li key={i}><Tag s={f.severity === 'error' ? 'bad' : 'warn'}>{f.severity}</Tag><span><b>{f.code}</b> {f.message}</span></li>)}
    {!passed && <li className="muted">Errors block approval. Edit the script below and recompile until there are none.</li>}</ul>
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
    <div className="rv-bar">
      <Tag s={d.status === 'approved' ? 'ok' : d.status === 'rejected' ? 'bad' : ''}>{d.status === 'approved' ? 'Approved' : d.status === 'rejected' ? (d.reviewed_by ? 'Rejected' : 'Rejected by the gate') : 'Waiting'}</Tag>
      {d.status !== 'rejected' || !d.reviewed_by ? <input className="input dr-note" placeholder="Why, if you reject it" value={note} onChange={e => setNote(e.target.value)} /> : null}
      {d.reviewed_by && d.status !== 'pending' && <button className="btn" disabled={busy} onClick={() => decide('reopen')}>Reopen</button>}
      {!(d.status === 'rejected' && d.reviewed_by) && <button className="btn" disabled={busy || !note.trim()} title={note.trim() ? '' : 'Say why first'} onClick={() => decide('reject')}>Reject</button>}
      {d.status !== 'approved' && <button className="btn primary" disabled={busy || !canApprove} onClick={() => decide('approve')}
        title={!fresh ? 'Recompile your edits first' : !shown.ok ? 'The gate finds an error' : ''}>{dirty ? 'Approve edited drawing' : 'Approve'}</button>}
    </div>
  </div>
}

export default function Drawings() {
  const [view, setView] = useState('pending'); const [at, setAt] = useState(0)
  const [params] = useSearchParams(); const book = params.get('book')    // set by the publish blocker in the book workspace
  const { data, reload } = useLoad('/api/review/drawings?view=' + view + (book ? '&book=' + book : ''), [view, book])
  useEffect(() => { setAt(0) }, [view])
  const rows = data?.drawings || []; const cur = rows[Math.min(at, rows.length - 1)]
  return <Page title="Drawings" sub="The gate checks that a drawing is consistent. You check that it answers the question: nothing reaches a student until you approve it.">
    {book && <div className="rv-note" style={{ marginBottom: 12 }}>Only the drawings for <b>{data?.book?.title || 'this book'}</b>. <Link to="?">Show every drawing</Link></div>}
    <div className="seg" style={{ flexWrap: 'wrap', marginBottom: 12 }}>{VIEWS.map(([k, l]) => <button key={k} className={view === k ? 'on' : ''} onClick={() => setView(k)}>{l}{data ? ` (${data.counts[k]})` : ''}</button>)}</div>
    {data && !rows.length ? <div className="card empty">{EMPTY[view]}</div> : <div className="rv-split dr-split">
      <div className="card rv-list" role="listbox" aria-label="Drawings">{rows.map((d, i) => <button key={d.id} type="button" role="option" aria-selected={i === at} className={i === at ? 'on' : ''} onClick={() => setAt(i)}>
        <i className={'rv-dot ' + dot(d)} /><span>{d.term || 'Untitled'}{d.book && !book && <small className="dr-book"> · {d.book.title}</small>}</span><small>{d.checks.filter(f => f.severity === 'error').length ? 'errors' : d.checks.length ? 'warnings' : ''}</small></button>)}</div>
      {cur && <Drawing key={cur.id + ':' + cur.status} d={cur} onDone={reload} />}
    </div>}
  </Page>
}
