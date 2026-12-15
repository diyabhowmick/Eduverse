// Eddie moments: a pose shown for about 1.2 seconds over the page, then gone. Only for earned moments, never for
// ordinary navigation. A page calls moment('test-finished') after the thing succeeded; the Layout renders <EddieMoment>.
// Decorative only: no pointer events, hidden from screen readers, nothing focusable, so it never blocks a click or
// takes focus. Animates transform and opacity only (eddie-moment.css); with reduced motion it just fades.
import { useEffect, useState } from 'react'
import { eddie } from './eddieBus'
import './eddie-moment.css'

export const MOMENTS = {
  'test-finished': 'eddie-graduate',     // student finishes a chapter test
  'video-opened': 'eddie-video',         // student opens a video
  'batch-approved': 'eddie-thumbs-up',   // reviewer approves a batch
  'book-published': 'eddie-hero',        // super admin publishes a book
}

// The moments each portal can earn, so a login preloads only the poses it can actually see.
const BY_PORTAL = {
  student: ['test-finished', 'video-opened'],
  review: ['batch-approved'],
  sa: ['batch-approved', 'book-published'],
}

const DURATION = 1200
const src = pose => `/eddie/${pose}.webp`

export const moment = kind => { if (MOMENTS[kind]) eddie.emit('moment', { kind }) }

export default function EddieMoment({ portal }) {
  const [shown, setShown] = useState(null)   // { pose, n }: n restarts the animation if another moment comes mid-way

  // Preload after the page has settled, so the poses never compete with the first paint.
  useEffect(() => {
    const kinds = BY_PORTAL[portal] || []
    if (!kinds.length) return
    const load = () => kinds.forEach(k => { const i = new Image(); i.decoding = 'async'; i.src = src(MOMENTS[k]) })
    const idle = window.requestIdleCallback
    const h = idle ? idle(load, { timeout: 3000 }) : setTimeout(load, 1500)
    return () => (idle ? window.cancelIdleCallback(h) : clearTimeout(h))
  }, [portal])

  useEffect(() => eddie.on('moment', ({ kind }) => setShown(s => ({ pose: MOMENTS[kind], n: (s?.n || 0) + 1 }))), [])

  useEffect(() => {
    if (!shown) return
    const t = setTimeout(() => setShown(null), DURATION + 50)
    return () => clearTimeout(t)
  }, [shown])

  if (!shown) return null
  return (
    <div className="eddie-moment" aria-hidden="true">
      <img key={shown.n} src={src(shown.pose)} alt="" draggable="false" decoding="async" />
    </div>
  )
}
