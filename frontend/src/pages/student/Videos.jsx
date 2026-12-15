// YouTube player (v59). EduVerse only shows YouTube's own player (privacy-enhanced youtube-nocookie.com); nothing is
// uploaded or copied. One player lives at the shell level: on the Videos page it sits in the page, anywhere else it
// docks in a corner, so a video keeps playing while the learner reads or scribbles.
import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../../api'
import { Page, Icon, useToast, ask } from '../../ui'
import '../../videos.css'
import { moment } from '../../EddieMoment'

const VideoNotes = lazy(() => import('./VideoNotes'))   // the notepad and whiteboard load only when asked for

// ---------- one shared player state ----------
let state = { now: null, slot: null, ontop: false }
const subs = new Set()
const set = ch => { state = { ...state, ...ch }; subs.forEach(f => f()) }
const subscribe = f => { subs.add(f); return () => subs.delete(f) }
const useVideo = () => useSyncExternalStore(subscribe, () => state)
export const playVideo = v => { set({ now: { ...v, n: (state.now?.n || 0) + 1 } }); moment('video-opened') }
export const stopVideo = () => set({ now: null })

const keyOf = v => v.id || 'list:' + v.list
const embed = v => {
  const q = new URLSearchParams({ autoplay: '1', rel: '0', modestbranding: '1', playsinline: '1' })
  if (v.start) q.set('start', v.start)
  if (v.list) q.set('list', v.list)
  return `https://www.youtube-nocookie.com/embed/${v.id || 'videoseries'}?${q}`
}
export const watchUrl = v => v.id ? `https://www.youtube.com/watch?v=${v.id}${v.list ? '&list=' + v.list : ''}${v.start ? '&t=' + v.start + 's' : ''}` : `https://www.youtube.com/playlist?list=${v.list}`
const thumb = v => v.id ? `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg` : ''

// ---------- the player, mounted once in the student shell ----------
export function VideoDock() {
  const { now, slot, ontop } = useVideo()
  const nav = useNavigate()
  const [box, setBox] = useState(null)
  const [pos, setPos] = useState({ r: 16, b: 16 })     // distance from the right and bottom edges while docked
  const drag = e => {
    if (e.target.closest('button')) return
    const sx = e.clientX, sy = e.clientY, start = pos, el = e.currentTarget.parentElement, w = el.offsetWidth, h = el.offsetHeight
    e.currentTarget.setPointerCapture?.(e.pointerId)
    const move = ev => setPos({ r: Math.max(4, Math.min(innerWidth - w - 4, start.r - (ev.clientX - sx))), b: Math.max(4, Math.min(innerHeight - h - 4, start.b - (ev.clientY - sy))) })
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up) }
    addEventListener('pointermove', move); addEventListener('pointerup', up)
  }
  useLayoutEffect(() => {
    if (!slot) { setBox(null); return }
    let raf = 0
    const place = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        const r = slot.getBoundingClientRect(), m = slot.closest('.main')?.getBoundingClientRect() || { top: 0, bottom: innerHeight, left: 0, right: innerWidth }
        // Fixed over the page's slot, cut to the scrolling area so it never covers the top bar.
        const clip = `inset(${Math.max(0, m.top - r.top)}px ${Math.max(0, r.right - m.right)}px ${Math.max(0, r.bottom - m.bottom)}px ${Math.max(0, m.left - r.left)}px)`
        setBox({ top: r.top, left: r.left, width: r.width, height: r.height, clipPath: clip, visibility: r.bottom < m.top || r.top > m.bottom ? 'hidden' : 'visible' })
      })
    }
    place()
    const ro = new ResizeObserver(place); ro.observe(slot)
    addEventListener('scroll', place, true); addEventListener('resize', place)
    return () => { cancelAnimationFrame(raf); ro.disconnect(); removeEventListener('scroll', place, true); removeEventListener('resize', place) }
  }, [slot])
  if (!now) return null
  const docked = !slot
  return createPortal(<div className={'vd' + (docked ? ' docked' : '') + (docked && ontop ? ' ontop' : '')} style={docked ? { right: pos.r, bottom: pos.b } : box || { visibility: 'hidden' }} role="region" aria-label="Video player">
    {docked && <div className="vd-bar" onPointerDown={drag} title="Drag to move"><span title={now.title}>{now.title || 'YouTube video'}</span>
      {!ontop && <button onClick={() => nav('/student/videos?notes=1')} aria-label="Take notes" title="Take notes"><Icon n="note" s={15} /></button>}
      {!ontop && <button onClick={() => nav('/student/videos')} aria-label="Open in Videos" title="Open in Videos"><Icon n="grid" s={15} /></button>}
      <button onClick={stopVideo} aria-label="Close the video" title="Close"><Icon n="x" s={16} /></button></div>}
    <iframe key={keyOf(now) + now.n} src={embed(now)} title={now.title || 'YouTube video'} allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
      allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
  </div>, document.body)
}

// ---------- the Videos page ----------
export default function Videos() {
  const toast = useToast()
  const { now } = useVideo()
  const [data, setData] = useState(null)
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const [sp, setSp] = useSearchParams()
  const [notes, setNotes] = useState(sp.get('notes') === '1')
  const [boardOpen, setBoardOpen] = useState(false)
  const slot = useRef()
  const load = () => api('/api/student/videos').then(setData).catch(e => toast(e.message, true))
  useEffect(() => { load() }, [])
  // while the whiteboard is open full screen the video docks in the corner above it, so it keeps playing in view
  useLayoutEffect(() => { if (!data?.enabled) return; set({ slot: boardOpen ? null : slot.current, ontop: boardOpen }); return () => set({ slot: null, ontop: false }) }, [data?.enabled, boardOpen])
  useEffect(() => { if (sp.get('notes')) { setNotes(true); sp.delete('notes'); setSp(sp, { replace: true }) } }, [sp]) // eslint-disable-line react-hooks/exhaustive-deps

  const looksLikeLink = t => /^(https?:\/\/)?([\w-]+\.)?(youtube(-nocookie)?\.com|youtu\.be)\//i.test(t) || /^[A-Za-z0-9_-]{11}$/.test(t)
  const search = t => window.open('https://www.youtube.com/results?search_query=' + encodeURIComponent(t), '_blank', 'noopener')
  const go = async (url, title) => {
    setBusy(true)
    try {
      const v = await api('/api/student/videos', { method: 'POST', body: { url } })
      playVideo({ ...v, title: v.title || title || '' }); setLink(''); load()
    } catch (e) { toast(e.message, true) } finally { setBusy(false) }
  }
  const submit = e => {
    e.preventDefault(); const t = link.trim(); if (!t) return
    if (looksLikeLink(t)) go(t); else search(t)
  }
  const forget = async v => { await api(`/api/student/videos/${encodeURIComponent(keyOf(v))}`, { method: 'DELETE' }); load() }
  const clear = async () => { if (await ask('Clear the list of videos you played?', { yes: 'Clear list', danger: true })) { await api('/api/student/videos', { method: 'DELETE' }); load() } }

  if (data && !data.enabled) return <Page title="Videos"><div className="card vd-off"><Icon n="play" s={28} /><h3>Videos are turned off</h3><p>{data.why === 'exam' ? `Videos are off during ${data.exam}. They come back when it ends.` : 'Your school has turned off YouTube videos in EduVerse.'}</p></div></Page>
  return <Page title="Videos" sub="Watch YouTube videos here, and keep one playing in the corner while you read or scribble">
    <form className="vd-form" onSubmit={submit}>
      <input className="input" value={link} onChange={e => setLink(e.target.value)} placeholder="Paste a YouTube link, or type words to search YouTube" aria-label="YouTube link or search words" />
      <button className="btn primary" disabled={busy || !link.trim()}>{looksLikeLink(link.trim()) ? <><Icon n="play" s={16} />Play</> : <><Icon n="scan" s={16} />Search YouTube</>}</button>
    </form>
    <p className="vd-hint">Search opens YouTube in a new tab. Copy the link of the video you want, paste it here, and it plays inside EduVerse.</p>
    <div className={'vd-stage' + (notes && now ? ' with-notes' : '')}>
      <div className="vd-left">
        <div className="vd-slot" ref={slot}>{!now && <div className="vd-empty"><Icon n="play" s={34} /><span>Paste a YouTube link to start</span></div>}</div>
        {now && <div className="vd-now"><b>{now.title || 'YouTube video'}</b>
          <span>{!notes && <><button type="button" className="btn sm primary vd-notes-btn" onClick={() => setNotes(true)}><Icon n="note" s={14} />Take notes</button> · </>}
            <a href={watchUrl(now)} target="_blank" rel="noopener noreferrer">Open on YouTube</a> · <button type="button" className="vd-link" onClick={stopVideo}>Stop</button></span></div>}
      </div>
      {notes && now && <Suspense fallback={<aside className="vn">Opening notes</aside>}><VideoNotes video={now} onClose={() => setNotes(false)} onBoard={setBoardOpen} /></Suspense>}
    </div>
    {data?.recent?.length > 0 && <section className="vd-recent">
      <div className="vd-recent-h"><h2>Played recently</h2><button className="btn ghost sm" onClick={clear}>Clear list</button></div>
      <div className="vd-grid">{data.recent.map(v => <div key={keyOf(v)} className={'vd-card' + (now && keyOf(now) === keyOf(v) ? ' on' : '')}>
        <button className="vd-open" onClick={() => go(watchUrl(v), v.title)} disabled={busy}>
          {thumb(v) ? <img src={thumb(v)} alt="" loading="lazy" /> : <div className="vd-pl"><Icon n="play" s={26} />Playlist</div>}
          <b>{v.title || (v.id ? 'YouTube video' : 'YouTube playlist')}</b></button>
        <button className="btn ghost sm vd-x" onClick={() => forget(v)} aria-label={'Remove ' + (v.title || 'this video')}><Icon n="x" s={14} /></button>
      </div>)}</div>
    </section>}
  </Page>
}
