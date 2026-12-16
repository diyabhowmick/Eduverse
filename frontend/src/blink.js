// Eddie's blink, shared by the drawn Eddie (EddieBot in Eddie.jsx) and the rendered one (PageEddie.jsx) so they feel
// like the same character. Closed for 110ms, open for a random 2.6 to 4.4 s, and about one blink in three is a double
// (the second starts 220ms after the first). Irregular on purpose: a fixed interval looks mechanical.
import { useEffect, useRef, useState } from 'react'

export const SHUT_MS = 110, OPEN_MIN = 2600, OPEN_MAX = 4400, DOUBLE_EVERY = 1 / 3, DOUBLE_GAP = 220

export function useMedia(q) {
  const [on, setOn] = useState(() => matchMedia(q).matches)
  useEffect(() => { const m = matchMedia(q); const f = () => setOn(m.matches); m.addEventListener('change', f); f(); return () => m.removeEventListener('change', f) }, [q])
  return on
}

export function useTabVisible() {
  const [on, setOn] = useState(() => document.visibilityState === 'visible')
  useEffect(() => { const f = () => setOn(document.visibilityState === 'visible'); document.addEventListener('visibilitychange', f); return () => document.removeEventListener('visibilitychange', f) }, [])
  return on
}

// Runs the blink while active, calling apply(true) to close the eyes and apply(false) to open them. Stops, eyes open,
// as soon as active goes false. Never runs while the tab is hidden or with prefers-reduced-motion.
export function useBlinker(active, apply) {
  const still = useMedia('(prefers-reduced-motion: reduce)')
  const looking = useTabVisible()
  const fn = useRef(apply); fn.current = apply
  const on = active && !still && looking
  useEffect(() => {
    if (!on) return
    let t
    const set = v => fn.current(v)
    const rest = () => { t = setTimeout(() => blink(false), OPEN_MIN + Math.random() * (OPEN_MAX - OPEN_MIN)) }
    const blink = second => {
      set(true)
      t = setTimeout(() => {
        set(false)
        if (!second && Math.random() < DOUBLE_EVERY) t = setTimeout(() => blink(true), DOUBLE_GAP - SHUT_MS)
        else rest()
      }, SHUT_MS)
    }
    rest()
    return () => { clearTimeout(t); set(false) }
  }, [on])
}

// The same, as state: true while the eyes are shut.
export function useBlink(active) {
  const [shut, setShut] = useState(false)
  useBlinker(active, setShut)
  return shut
}
