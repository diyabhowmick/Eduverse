import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, auth } from '../../api'
import { Icon, Sheet, useToast } from '../../ui'
import { AVATARS, Avatar, MyAvatar, chooseAvatar, useMyAvatars, refreshMyAvatars } from '../../avatars'
import '../../portrait.css'

/* My avatar: the student picks the picture classmates see. Opened from the avatar in the top bar, as a sheet on
   phones and a centred panel on larger screens; /student/picture opens it too, over Home, so old links still work.
   A tap chooses and saves. Pictures still to earn stay on show, dimmed but recognisably themselves, with how far the
   student is from each: a locked picture is a goal with a distance, not a wall. */

const Lock = () => <svg className="pic-lock" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" fill="none" /></svg>
const Tick = () => <svg className="av-tick" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 12.5l4 4L18 8.5" /></svg>
// "1 of 7" for a count; the stars rule is a high-water mark, so "best so far 2" (and "no stars yet" before any)
const figure = r => r.kind === 'best' ? (r.value ? `best so far ${r.value}` : 'no stars yet') : r.target ? `${Math.min(r.value, r.target)} of ${r.target}` : 'not started yet'

export function AvatarPanel({ onClose }) {
  const v = useMyAvatars(); const toast = useToast(); const user = auth.user()
  useEffect(() => { const was = document.title; document.title = 'My avatar · EduVerse'; return () => { document.title = was } }, [])
  const open = new Set(v?.unlocked || [])
  const rules = v ? Object.entries(v.rules) : []
  const free = AVATARS.filter(a => !a.unlock), earned = AVATARS.filter(a => a.unlock && open.has(a.id)), toEarn = AVATARS.filter(a => a.unlock && !open.has(a.id))
  async function pick(a) {
    if (!open.has(a.id)) { toast(v.rules[a.unlock].words + ' to earn this avatar.'); return }
    if (a.id === v.avatar) return
    try { await chooseAvatar(a.id) } catch (e) { toast(e.message, true) }
  }
  const tile = a => {
    const locked = !open.has(a.id), on = v?.avatar === a.id, won = !!a.unlock && !locked
    return <button key={a.id} type="button" className={'pic-tile' + (on ? ' on' : '') + (locked ? ' locked' : '')} onClick={() => pick(a)}
      aria-pressed={on} aria-label={locked ? `Locked. ${v.rules[a.unlock].words}` : on ? 'My avatar' : 'Choose this avatar'}>
      <span className="pic-face"><Avatar id={a.id} /></span>{locked && <Lock />}{won && !on && <Tick />}</button>
  }
  return <Sheet onClose={onClose} className="av-sheet" label="My avatar">
    <div className="av-head">
      <span className="pic-big av-me"><MyAvatar /></span>
      <div className="av-who"><div className="av-k">My avatar</div><h2>{user?.name}</h2><p className="muted">Classmates see this picture, never your name.</p></div>
      {v && <span className="av-count">{earned.length} of {earned.length + toEarn.length} earned</span>}
      <button type="button" className="btn ghost av-close" onClick={onClose} aria-label="Close"><Icon n="x" /></button>
    </div>
    <div className="av-body">{!v ? <div className="empty">Loading</div> : <>
      <FromPhoto v={v} onPick={id => id !== v.avatar && chooseAvatar(id).catch(e => toast(e.message, true))} />
      <section><h3 className="av-h">Available now<span>· {free.length}</span></h3>
        <div className="pic-grid" role="group" aria-label="Available now">{free.map(tile)}</div></section>
      {earned.length > 0 && <section><h3 className="av-h">Earned{rules.filter(([, r]) => r.earned).map(([k, r]) => <span key={k} className="av-ok">{r.words}</span>)}</h3>
        <div className="pic-grid" role="group" aria-label="Earned">{earned.map(tile)}</div></section>}
      {toEarn.length > 0 && <section><h3 className="av-h">Still to earn<span>· {toEarn.length}</span></h3>
        <div className="av-goals">{rules.filter(([, r]) => !r.earned).map(([k, r]) => {
          const pct = r.target ? Math.min(100, Math.round(r.value / r.target * 100)) : 0
          return <div key={k} className="av-goal">
            <div className="av-goal-h"><b>{r.words}</b><span>{figure(r)}</span></div>
            <div className="bar-track" role="progressbar" aria-label={r.words} aria-valuemin={0} aria-valuemax={r.target || 1} aria-valuenow={Math.min(r.value, r.target)}><i style={{ width: pct + '%' }} /></div>
            <div className="av-goal-row" role="group" aria-label={r.words}>{AVATARS.filter(a => a.unlock === k).map(tile)}</div>
          </div>
        })}</div></section>}
    </>}</div>
  </Sheet>
}

// The old route: the panel over Home, closing back to Home.
export default function Picture() {
  const go = useNavigate()
  return <AvatarPanel onClose={() => go('/student')} />
}

/* An avatar drawn from the student's own photo, made once. The photo goes to the school's image service and is not
   kept; only the drawing is. */
function FromPhoto({ v, onPick }) {
  const toast = useToast()
  const [st, setSt] = useState(null), [flow, setFlow] = useState(null)
  const load = () => api('/api/student/portrait').then(setSt).catch(() => setSt(null))
  useEffect(() => { load() }, [])
  if (!st) return null
  if (st.avatar) {
    const on = v.avatar === st.avatar
    return <section className="pp-own"><h3 className="av-h">From your photo</h3>
      <div className="pp-own-row">
        <button type="button" className={'pic-tile' + (on ? ' on' : '')} onClick={() => onPick(st.avatar)} aria-pressed={on} aria-label={on ? 'My avatar' : 'Use my own avatar'}>
          <span className="pic-face"><Avatar id={st.avatar} /></span></button>
        <div><b>Your own avatar</b><p className="muted">Drawn from your photo{st.mock ? ' (sample drawing: the image service is not connected)' : ''}. It can be made only once.</p>
          <button type="button" className="btn ghost pp-del" onClick={async () => {
            if (!window.confirm('Delete your own avatar? You cannot make another one from a photo.')) return
            await api('/api/student/portrait', { method: 'DELETE' }); refreshMyAvatars(); load(); toast('Deleted')
          }}>Delete it</button></div></div></section>
  }
  if (st.used || st.blocked === 'school') return null
  return <section className="pp-card">
    {!flow && <div className="pp-intro">
      <span className="pp-spark" aria-hidden="true"><Icon n="ai" s={20} /></span>
      <div><b>Make an avatar from your photo</b><p className="muted">{st.available ? 'Take a selfie or pick a photo. Eddy draws you in the same style as these avatars. You can do this once.'
        : st.blocked === 'consent' ? "First, your school needs your parent's permission. Ask your parent to tell your teacher; once your school records it, you can make yours here." : st.why}</p></div>
      {st.available && <div className="pp-btns"><button type="button" className="btn primary" onClick={() => setFlow({ step: 'camera' })}><Icon n="camera" s={16} />Take a selfie</button>
        <label className="btn"><Icon n="upload" s={16} />Upload a photo<input type="file" accept="image/*" hidden onChange={e => {
          const f = e.target.files?.[0]; e.target.value = ''
          if (f) { const url = URL.createObjectURL(f); setFlow({ step: 'crop', url }) }
        }} /></label></div>}
    </div>}
    {flow?.step === 'camera' && <Camera onShot={url => setFlow({ step: 'crop', url })} onCancel={() => setFlow(null)} />}
    {flow?.step === 'crop' && <Crop url={flow.url} service={st.service} adultCheck={st.confirm === 'adult'} onCancel={() => setFlow(null)} onDone={async (blob, adult) => {
      setFlow({ step: 'drawing', url: flow.url })
      const form = new FormData(); form.append('photo', blob, 'photo.jpg'); form.append('consent', 'true'); form.append('adult', adult ? 'true' : 'false')
      try { const r = await api('/api/student/portrait', { method: 'POST', form }); setSt(r); refreshMyAvatars(); setFlow(null); toast('Your avatar is ready') }
      catch (e) { setFlow({ step: 'crop', url: flow.url }); toast(e.message, true) }
    }} />}
    {flow?.step === 'drawing' && <div className="pp-drawing" role="status"><img src={flow.url} alt="" /><div><b>Eddy is drawing you</b>
      <p className="muted">This takes up to a minute. Keep this open.</p><div className="xp-think"><i /><i /><i /></div></div></div>}
  </section>
}

function Camera({ onShot, onCancel }) {
  const video = useRef(null), [err, setErr] = useState('')
  useEffect(() => {
    let stream
    navigator.mediaDevices?.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 1280 } }, audio: false })
      .then(s => { stream = s; if (video.current) { video.current.srcObject = s; video.current.play().catch(() => {}) } })
      .catch(() => setErr('The camera is not available. Allow camera access, or upload a photo instead.'))
    if (!navigator.mediaDevices) setErr('This browser cannot open the camera. Upload a photo instead.')
    return () => stream?.getTracks().forEach(t => t.stop())
  }, [])
  function shoot() {
    const v = video.current, side = Math.min(v.videoWidth, v.videoHeight); if (!side) return
    const c = document.createElement('canvas'); c.width = c.height = side
    const g = c.getContext('2d'); g.translate(side, 0); g.scale(-1, 1)        // as the student saw it, like a mirror
    g.drawImage(v, (v.videoWidth - side) / 2, (v.videoHeight - side) / 2, side, side, 0, 0, side, side)
    c.toBlob(b => onShot(URL.createObjectURL(b)), 'image/jpeg', 0.92)
  }
  return <div className="pp-step">
    {err ? <p className="muted">{err}</p> : <div className="pp-frame"><video ref={video} playsInline muted /><i className="pp-guide" aria-hidden="true" /></div>}
    <p className="muted pp-tip">Face the light, look at the camera, and keep just your face in the circle.</p>
    <div className="pp-btns"><button type="button" className="btn" onClick={onCancel}>Cancel</button>
      {!err ? <button type="button" className="btn primary" onClick={shoot}><Icon n="camera" s={16} />Take photo</button>
        : <label className="btn primary"><Icon n="upload" s={16} />Upload a photo instead<input type="file" accept="image/*" hidden onChange={e => {
          const f = e.target.files?.[0]; e.target.value = ''; if (f) onShot(URL.createObjectURL(f)) }} /></label>}</div>
  </div>
}

function Crop({ url, service, adultCheck, onDone, onCancel }) {
  const [zoom, setZoom] = useState(1), [off, setOff] = useState({ x: 0, y: 0 }), [ok, setOk] = useState(false), [img, setImg] = useState(null), [adult, setAdult] = useState(false)
  const drag = useRef(null), BOX = 260
  useEffect(() => { const i = new Image(); i.onload = () => setImg(i); i.src = url }, [url])
  if (!img) return <div className="pp-step"><p className="muted">Opening the photo</p></div>
  const base = BOX / Math.min(img.width, img.height), s = base * zoom
  const w = img.width * s, h = img.height * s
  const clampOff = o => ({ x: Math.max(-(w - BOX) / 2, Math.min((w - BOX) / 2, o.x)), y: Math.max(-(h - BOX) / 2, Math.min((h - BOX) / 2, o.y)) })
  const o = clampOff(off)
  function send() {
    const c = document.createElement('canvas'); c.width = c.height = 1024
    const k = 1024 / BOX, g = c.getContext('2d')
    g.drawImage(img, ((BOX - w) / 2 + o.x) * k, ((BOX - h) / 2 + o.y) * k, w * k, h * k)
    c.toBlob(b => onDone(b, adult), 'image/jpeg', 0.92)
  }
  return <div className="pp-step">
    <div className="pp-frame crop" style={{ width: BOX, height: BOX }}
      onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, o } }}
      onPointerMove={e => { const d = drag.current; if (d) setOff(clampOff({ x: d.o.x + e.clientX - d.x, y: d.o.y + e.clientY - d.y })) }}
      onPointerUp={() => { drag.current = null }}>
      <img src={url} alt="Your photo" draggable="false" style={{ width: w, height: h, left: (BOX - w) / 2 + o.x, top: (BOX - h) / 2 + o.y }} />
      <i className="pp-guide" aria-hidden="true" /></div>
    <label className="pp-zoom">Zoom<input type="range" min="1" max="3" step="0.01" value={zoom} onChange={e => setZoom(+e.target.value)} /></label>
    <label className="pp-consent"><input type="checkbox" checked={ok} onChange={e => setOk(e.target.checked)} />
      <span>I agree that this photo is sent to {service || 'the image service'} to draw my avatar. EduVerse does not keep the photo, only the drawing.</span></label>
    {adultCheck && <label className="pp-consent"><input type="checkbox" checked={adult} onChange={e => setAdult(e.target.checked)} />
      <span>I am 18 or older. (Under 18, this is available through your school, with your parent's permission.)</span></label>}
    <div className="pp-btns"><button type="button" className="btn" onClick={onCancel}>Cancel</button>
      <button type="button" className="btn primary" disabled={!ok || (adultCheck && !adult)} onClick={send}>Make my avatar (once only)</button></div>
  </div>
}
