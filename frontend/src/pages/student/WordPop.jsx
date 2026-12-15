// Word pop-up (v62, v63): tapping a highlighted word on a wide screen opens its explanation large, in the middle of the
// screen (about 60% of it), with room for the explanation, its figures and a question. Esc, a click outside it or the
// side button tucks it into the side panel on the right, so the student reads on with the explanation beside the
// page. The X closes it. On a phone the explanation already slides up as a sheet.
import { useEffect, useLayoutEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import ExplainPanel from '../../ExplainPanel'
import { Icon, useLayer } from '../../ui'
import Sketch from '../../Sketch'

export default function WordPop({ pop, bookId, styles, drawings, onSaved, onMore, onClose, area }) {
  const z = useLayer(onMore)            // Esc: to the side panel, not gone
  // Only over the reading screen: the app's menu and the book's section list stay as they are (v64).
  const [box, setBox] = useState(null)
  useLayoutEffect(() => {
    const place = () => { const r = area?.(); if (r) setBox(r) }
    place(); addEventListener('resize', place); return () => removeEventListener('resize', place)
  }, [area])
  useEffect(() => { const prev = document.body.style.overflow; document.body.style.overflow = 'hidden'; return () => { document.body.style.overflow = prev } }, [])
  const figs = pop.figs || []
  return createPortal(<div className="wpop-back" style={{ zIndex: z, ...(box ? { left: box.left, top: box.top, width: box.width, height: box.height, right: 'auto', bottom: 'auto' } : {}) }} onMouseDown={e => e.target === e.currentTarget && onMore()}>
    <div className="wpop" role="dialog" aria-modal="true" aria-label={`Explanation of ${pop.term}`}>
      <div className="wpop-h">
        <div><div className="k">Explained for you</div><h2>{pop.term}</h2></div>
        <button className="btn ghost sm" onClick={onMore} title="Keep it beside the page (Esc)"><Icon n="right" s={16} /><span>Side panel</span></button>
        <button className="btn ghost sm" onClick={onClose} aria-label="Close" title="Close"><Icon n="x" s={18} /></button>
      </div>
      <div className="wpop-b">
        <div className="wpop-main">
          <div className="wpop-book"><span>What your book says</span>{pop.definition || 'Your book uses this word without defining it here.'}</div>
          <ExplainPanel key={pop.key} layout="wide" styles={styles} onSaved={onSaved} drawings={drawings} request={{ scope: 'book', book_id: +bookId, chapter: pop.chapter, keyword_id: pop.keyword_id || null,
            block_id: pop.block_id || null, term: pop.term, paragraph: pop.paragraph, definition: pop.definition,
            figures: figs.filter(f => f.why !== 'section').map(f => [f.number && 'Figure ' + f.number, f.caption, f.desc?.summary].filter(Boolean).join(': ')) }} />
        </div>
        {figs.length > 0 && <aside className="wpop-figs">{figs.map(f => <figure key={f.id}>
          <div className="h">{f.number ? 'Figure ' + f.number : 'Figure'}<span>{f.why === 'section' ? 'printed in this section' : 'about ' + pop.term}</span></div>
          <Sketch bookId={bookId} image={f.image} alt={f.caption || ''} /><figcaption>{f.caption}</figcaption></figure>)}</aside>}
      </div>
      <div className="wpop-f muted">Esc or a click outside keeps it in the side panel, next to the page.</div>
    </div>
  </div>, document.body)
}
