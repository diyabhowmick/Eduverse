import { useLayoutEffect, useRef, useState } from 'react'
import { CoverArt, tintOf } from '../../Book3D'

// The book standing on the hero banner's pedestal (ev.css: .ev-hero-book), on the student pages that have the banner
// (Home, My books): its own cover, or the dark generic cover. CoverArt's type is sized by --k, 1 at a 150px cover; the
// cover here is 7% of the banner's width, so --k follows the banner's.
export default function HeroBook({ b }) {
  const el = useRef(null), [k, setK] = useState(.5)
  useLayoutEffect(() => {
    const banner = el.current?.parentElement; if (!banner) return
    const fit = () => setK(banner.clientWidth * .07 / 150)   // the cover is 7cqw: 7% of the banner
    fit(); const ro = new ResizeObserver(fit); ro.observe(banner); return () => ro.disconnect()
  }, [])
  return <span ref={el} className="ev-hero-book" style={{ '--k': k, '--tint': tintOf(b).c }} aria-hidden="true">
    <span className="ev-hero-cover"><span className="ev-hero-face"><CoverArt b={b} /></span></span></span>
}
