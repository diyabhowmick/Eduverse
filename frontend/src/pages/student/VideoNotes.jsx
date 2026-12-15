// Notes beside a video (v69): a notepad or a whiteboard next to the playing video, filed under the book, unit and topic
// the learner is studying. Each note and board keeps the video it was made beside, so the Notebook can play it again.
// No timestamps: the page's CSP keeps YouTube's script out, so the player's time cannot be read.
import { useEffect, useRef, useState } from 'react'
import { api } from '../../api'
import { Icon, useToast } from '../../ui'
import { BoardEditor } from './Whiteboard'

const vkey = v => v.id || v.list

export default function VideoNotes({ video, onClose, onBoard }) {
  const toast = useToast()
  const [tab, setTab] = useState('notepad')
  const [places, setPlaces] = useState(null)
  const [place, setPlace] = useState({ book_id: null, chapter: null, section: '' })
  const [text, setText] = useState(''), [noteId, setNoteId] = useState(null), [state, setState] = useState('')
  const [earlier, setEarlier] = useState([]), [boards, setBoards] = useState([])
  const [board, setBoard] = useState(null)
  const timer = useRef(null), saving = useRef(Promise.resolve()), noteIdRef = useRef(null)
  const v = { id: video.id || '', list: video.list || '', title: video.title || '' }

  useEffect(() => {
    api('/api/student/study/places').then(p => { setPlaces(p); if (p.here) setPlace({ book_id: p.here.book_id, chapter: p.here.chapter ?? null, section: p.here.section || '' }) }).catch(() => setPlaces({ books: [] }))
  }, [])
  const loadEarlier = () => {
    api(`/api/student/study/notes?video_id=${encodeURIComponent(vkey(v))}&kind=note`).then(x => setEarlier(x.notes)).catch(() => {})
    api(`/api/student/boards?video_id=${encodeURIComponent(vkey(v))}`).then(setBoards).catch(() => {})
  }
  useEffect(() => { setText(''); setNoteId(null); setState(''); loadEarlier() }, [vkey(v)]) // eslint-disable-line react-hooks/exhaustive-deps

  const book = places?.books.find(b => b.book_id === place.book_id)
  const unit = book?.chapters.find(c => c.number === place.chapter)
  const where = { book_id: place.book_id || null, chapter: place.book_id ? place.chapter : null, section: place.book_id ? place.section || '' : '' }

  // autosave one second after typing stops; the first save creates the note, later ones update it
  function save(body, at = where) {
    saving.current = saving.current.then(async () => {
      if (!body.trim()) return
      setState('saving')
      try {
        if (!noteIdRef.current) {
          const n = await api('/api/student/study/notes', { method: 'POST', body: { kind: 'note', body, video: v, ...at } })
          noteIdRef.current = n.id; setNoteId(n.id)
        } else await api(`/api/student/study/notes/${noteIdRef.current}`, { method: 'PUT', body: { body, place: at } })
        setState('saved')
      } catch (e) { setState(''); toast(e.message, true) }
    })
  }
  useEffect(() => { noteIdRef.current = noteId }, [noteId])
  function type(t) { setText(t); setState('typing'); clearTimeout(timer.current); timer.current = setTimeout(() => save(t), 1000) }
  function move(p) { const nx = { ...place, ...p }; setPlace(nx); if (noteIdRef.current && text.trim()) save(text, { book_id: nx.book_id || null, chapter: nx.book_id ? nx.chapter : null, section: nx.book_id ? nx.section || '' : '' }) }
  async function finish() { clearTimeout(timer.current); if (text.trim()) save(text); await saving.current; setText(''); setNoteId(null); noteIdRef.current = null; setState(''); loadEarlier() }
  useEffect(() => () => { clearTimeout(timer.current) }, [])

  async function openBoard() {
    try {
      const have = boards[0]
      const id = have ? have.id : (await api('/api/student/boards', { method: 'POST', body: { title: ('Notes: ' + (v.title || 'YouTube video')).slice(0, 120), book_id: where.book_id, chapter: where.chapter, video: v } })).id
      setBoard(id); onBoard?.(true)
    } catch (e) { toast(e.message, true) }
  }

  return <aside className="vn" aria-label="Notes beside the video">
    <div className="vn-h"><b>Notes</b>
      <div className="vn-tabs" role="tablist">{[['notepad', 'note', 'Notepad'], ['board', 'pen', 'Whiteboard']].map(([k, i, l]) =>
        <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}><Icon n={i} s={14} />{l}</button>)}</div>
      <button className="btn ghost sm" onClick={async () => { await finish(); onClose() }} aria-label="Close notes"><Icon n="x" s={16} /></button></div>

    <div className="vn-place">
      <span className="vn-k">Studying</span>
      {places && !places.books.length ? <span className="muted">No books yet: notes are kept with this video.</span> : <>
        <select className="input" value={place.book_id || ''} onChange={e => { const b = places.books.find(x => x.book_id === +e.target.value); move({ book_id: b ? b.book_id : null, chapter: b?.chapters[0]?.number ?? null, section: '' }) }} aria-label="Book">
          <option value="">No book</option>{places?.books.map(b => <option key={b.book_id} value={b.book_id}>{b.title}</option>)}</select>
        {book && <select className="input" value={place.chapter ?? ''} onChange={e => move({ chapter: +e.target.value, section: '' })} aria-label="Unit">
          {book.chapters.map(c => <option key={c.number} value={c.number}>Unit {c.number}: {c.title}</option>)}</select>}
        {unit?.sections.length > 0 && <select className="input" value={place.section} onChange={e => move({ section: e.target.value })} aria-label="Topic">
          <option value="">Whole unit</option>{unit.sections.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}</select>}
      </>}
    </div>

    {tab === 'notepad' ? <div className="vn-pad">
      <textarea className="input" value={text} onChange={e => type(e.target.value)} placeholder={'Note down points from "' + (v.title || 'this video') + '"'} aria-label="Notepad" />
      <div className="vn-row"><span className="muted">{{ typing: 'Typing…', saving: 'Saving…', saved: 'Saved to your Notebook' }[state] || 'Saves as you type'}</span>
        <button className="btn sm" disabled={!text.trim()} onClick={finish}><Icon n="plus" s={14} />New note</button></div>
      {earlier.filter(n => n.id !== noteId).length > 0 && <div className="vn-earlier"><div className="vn-k">Earlier notes on this video</div>
        {earlier.filter(n => n.id !== noteId).slice(0, 6).map(n => <div key={n.id} className="vn-note">{n.body}<small>{n.book ? n.book + (n.chapter ? ` · unit ${n.chapter}` : '') : 'Not filed under a book'}</small></div>)}</div>}
    </div> : <div className="vn-board">
      <p className="muted">The whiteboard opens full screen, and the video keeps playing in the corner.</p>
      <button className="btn primary" onClick={openBoard}><Icon n="pen" s={16} />{boards.length ? 'Open my board for this video' : 'Start a board for this video'}</button>
      {boards[0]?.thumb && <img className="vn-thumb" src={boards[0].thumb} alt="" />}
    </div>}
    {board && <BoardEditor id={board} onClose={() => { setBoard(null); onBoard?.(false); loadEarlier() }} />}
  </aside>
}
