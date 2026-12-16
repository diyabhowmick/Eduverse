// Page Eddie: the rendered Eddie in the bottom-right corner of every page, in a pose that suits the page, with a line
// in a bubble above his shoulder. Rendered once, in Layout, so every login has him.
//  - The page behind stays clickable: the wrapper takes no pointer events; only Eddie and his bubble do.
//  - The only thing in the tab order is Eddie's button. The bubble's dismiss is pointer-only; Escape on Eddie does it
//    from the keyboard. The bubble's line is the button's description for screen readers.
//  - Only the current page's pose is loaded. No preloading.
//  - Motion is transform and opacity only (page-eddie.css). With reduced motion he only fades.
import { Suspense, lazy, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { api } from './api'
import './page-eddie.css'

// EddieBuddy already has an Eddie on these pages: student Home (its chat Eddie; /picture shows Home underneath), the
// reader (ReaderEddie) and the test result. While this is false Page Eddie stays off them, so two never overlap.
export const REPLACE_BUDDY = false
const BUDDY_PAGES = { student: ['', 'picture', 'read', 'result'] }
// While a test is being taken he is gone altogether. The chapter test is its own route; the mock exam runner opens over
// the exam pack page and marks <body data-immersive> for as long as it is on screen (it hides the menus the same way).
const TEST_PAGES = { student: ['test'] }
function useImmersive() {
  const get = () => 'immersive' in document.body.dataset
  const [on, setOn] = useState(get)
  useEffect(() => {
    const o = new MutationObserver(() => setOn(get()))
    o.observe(document.body, { attributes: true, attributeFilter: ['data-immersive'] })
    setOn(get())
    return () => o.disconnect()
  }, [])
  return on
}

// Blinking: closed for 110ms, open for a random 2.6 to 4.4 s, and about one blink in three is a double (the second
// starts 220ms after the first). Irregular on purpose: a fixed interval looks mechanical.
const SHUT_MS = 110, OPEN_MIN = 2600, OPEN_MAX = 4400, DOUBLE_EVERY = 1 / 3, DOUBLE_GAP = 220
function useMedia(q) {
  const [on, setOn] = useState(() => matchMedia(q).matches)
  useEffect(() => { const m = matchMedia(q); const f = () => setOn(m.matches); m.addEventListener('change', f); f(); return () => m.removeEventListener('change', f) }, [q])
  return on
}
function useTabVisible() {
  const [on, setOn] = useState(() => document.visibilityState === 'visible')
  useEffect(() => { const f = () => setOn(document.visibilityState === 'visible'); document.addEventListener('visibilitychange', f); return () => document.removeEventListener('visibilitychange', f) }, [])
  return on
}
function useBlink(active) {
  const [shut, setShut] = useState(false)
  useEffect(() => {
    if (!active) return
    let t
    const rest = () => { t = setTimeout(() => blink(false), OPEN_MIN + Math.random() * (OPEN_MAX - OPEN_MIN)) }
    const blink = second => {
      setShut(true)
      t = setTimeout(() => {
        setShut(false)
        if (!second && Math.random() < DOUBLE_EVERY) t = setTimeout(() => blink(true), DOUBLE_GAP - SHUT_MS)
        else rest()
      }, SHUT_MS)
    }
    rest()
    return () => { clearTimeout(t); setShut(false) }   // tab hidden, pose changed, or he left: stop, eyes open
  }, [active])
  return shut
}

// [pose, line], keyed by portal, then by the first path segment after the portal ('' is the portal's home).
const PAGES = {
  student: {
    universe: ['hologram', 'Every star is something you have learned. Tap one to see what it links to.'],
    map: ['detective', "Let's track down what to learn next."],
    books: ['books-hug', 'All your books in one place. Pick up where you left off?'],
    notebook: ['reading-open', 'Your notes live here. Read them again and they stick.'],
    board: ['teaching', 'Sketch it out. Drawing an idea is a great way to learn it.'],
    videos: ['video', 'Watch a video, then note down one thing you learned.'],
    revise: ['question', 'A few quick questions keep what you learned fresh.'],
    progress: ['chart', 'Look how far you have come. All of this is your own work.'],
    store: ['wizard', 'Looking for a new book? Find the one for your class or exam.'],
  },
  teacher: {
    classes: ['teaching', 'Your classes. See who is keeping up and who needs a hand.'],
    analytics: ['chart', 'How your classes are doing, chapter by chapter.'],
  },
  admin: {
    '': ['hologram', 'Your school at a glance. Anything that needs you is at the top.'],
    students: ['thumbs-up', 'Your students, and the classes they are in.'],
    rules: ['meditate', 'Set the school rules once. They apply everywhere.'],
    analytics: ['chart', 'How your school is learning, class by class.'],
  },
  review: {
    '': ['laptop-glasses', 'Books waiting for review. Open one to start checking pages.'],
    explanations: ['reading', 'Check the explanations before students see them.'],
    tests: ['question', 'Is each question fair, clear and right?'],
    universe: ['hologram', 'New stars and links from the books. Approve what is right.'],
    papers: ['reading-open', 'Question papers to check against the originals.'],
  },
  sa: {
    '': ['drone', 'Everything across EduVerse, from up here.'],
    catalogue: ['books-hug', 'Every book on the platform, and where each one stands.'],
    schools: ['thumbs-up', 'The schools on EduVerse, all in one place.'],
    audit: ['detective', 'Who did what, and when. Every change is on the record.'],
    demo: ['wizard', 'Get the demo ready, or put it back as new with Start over.'],
  },
}
const FALLBACK = ['waving', "Hi! I'm Eddie. I'm here if you need me."]

// Students tap him for the same chat the Eddie on Home opens. Loaded only when first opened.
const EddieBuddy = lazy(() => import('./EddieBuddy'))

const HIDDEN = 'ev_pe_hidden'   // pages whose bubble was dismissed, for this session
const hiddenSet = () => { try { return new Set(JSON.parse(sessionStorage.getItem(HIDDEN) || '[]')) } catch { return new Set() } }

// A test left running on this device (the same check Home makes), so the chat's plan offers to resume it.
function openTest() {
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)
    if (k?.startsWith('ev_test_')) { try { const t = JSON.parse(localStorage.getItem(k)); if (t && !t.done) return t } catch { /* ignore */ } }
  }
  return null
}

export default function PageEddie({ portal, base }) {
  const loc = useLocation()
  const seg = loc.pathname.slice(base.length + 1).split('/')[0]
  const key = portal + '/' + seg
  const [pose, line] = PAGES[portal]?.[seg] || FALLBACK
  const testing = useImmersive() || (TEST_PAGES[portal] || []).includes(seg)
  const off = testing || (!REPLACE_BUDDY && (BUDDY_PAGES[portal] || []).includes(seg))
  const student = portal === 'student'

  const [hidden, setHidden] = useState(hiddenSet)
  const showBubble = !hidden.has(key)
  const hide = (on = true) => setHidden(h => {
    const n = new Set(h); on ? n.add(key) : n.delete(key)
    try { sessionStorage.setItem(HIDDEN, JSON.stringify([...n])) } catch { /* private mode: it lasts until reload */ }
    return n
  })

  // He rises into place once the new pose has loaded, so a slow phone never shows an empty frame rising.
  const [ready, setReady] = useState('')
  const [broken, setBroken] = useState('')   // a pose that failed to load: no invisible button left in the corner
  const img = useRef(null)
  useEffect(() => { if (img.current?.complete && img.current.naturalWidth) setReady(pose) }, [pose])

  // The closed-eye frame sits on top of the open one in the same box; only opacity changes, never the src, so a blink
  // can never flash while an image decodes. The timer waits until both frames are decoded.
  const [shutReady, setShutReady] = useState('')
  const shutImg = useRef(null)
  useEffect(() => { shutImg.current?.decode?.().then(() => setShutReady(pose), () => {}) }, [pose])
  const still = useMedia('(prefers-reduced-motion: reduce)')
  const looking = useTabVisible()

  // The student chat: closed | open | max | min, as on Home. Home's data is fetched the first time it opens.
  const [chat, setChatState] = useState('closed')
  // closing the chat hands focus back to Eddie, as closing Home's chat hands it to the ledge
  const setChat = s => { setChatState(s); if (s === 'closed') setTimeout(() => document.querySelector('.pe-bot')?.focus({ preventScroll: true }), 0) }
  const [d, setD] = useState(null)
  const load = () => api('/api/student/home').then(setD)
  useEffect(() => { if (off) setChatState('closed') }, [off])   // a test starts, or the page's own Eddie takes over
  const tap = () => {
    if (!student) return hide(false)                      // staff have no chat: tapping brings the line back
    ;(d ? Promise.resolve() : load()).then(() => setChat('open')).catch(() => {})
  }

  const chatting = student && chat !== 'closed' && d
  const shut = useBlink(!off && !chatting && !still && looking && ready === pose && shutReady === pose)

  if (off || broken === pose) return null
  return <>
    {chatting && <Suspense fallback={null}><EddieBuddy d={d} running={openTest()} onNamed={load} size={chat} setSize={setChat} /></Suspense>}
    {!chatting && <div className="peddie" data-pose={pose}>
      <div className={'pe-rise' + (ready === pose ? ' in' : '')} key={pose}>
        {showBubble && <div className="pe-bubble" id="pe-line">
          <span>{line}</span>
          <button type="button" className="pe-x" tabIndex={-1} aria-hidden="true" title="Hide" onClick={() => hide()}>×</button>
        </div>}
        <button type="button" className="pe-bot" onClick={tap} onKeyDown={e => { if (e.key === 'Escape' && showBubble) { e.preventDefault(); hide() } }}
          aria-label={student ? 'Chat with Eddie' : 'Eddie'} aria-describedby={showBubble ? 'pe-line' : undefined}>
          <span className={'pe-float' + (shut ? ' shut' : '')}><img ref={img} className="pe-img pe-open" src={`/eddie/eddie-${pose}.webp`} alt="" draggable="false" decoding="async" onLoad={() => setReady(pose)} onError={() => setBroken(pose)} />
            <img ref={shutImg} className="pe-img pe-shut" src={`/eddie/blink/eddie-${pose}.webp`} alt="" draggable="false" decoding="async" /></span>
        </button>
      </div>
    </div>}
  </>
}
