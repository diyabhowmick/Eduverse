// Page Eddie: the rendered Eddie in the bottom-right corner of every page, in a pose that suits the page, with a line
// in a bubble above his shoulder. Rendered once, in Layout, so every login has him.
//  - The page behind stays clickable: the wrapper takes no pointer events; only Eddie and his bubble do.
//  - The only thing in the tab order is Eddie's button. The bubble's dismiss is pointer-only; Escape on Eddie does it
//    from the keyboard. The bubble's line is the button's description for screen readers.
//  - Only the current page's pose is loaded. No preloading.
//  - Motion is transform and opacity only (page-eddie.css). With reduced motion he only fades.
import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { api, auth } from './api'
import { callName } from './callname'
import { eddie } from './eddieBus'
import { useBlink } from './blink'
import './page-eddie.css'

// EddieBuddy already has an Eddie on these pages: the reader (ReaderEddie) and the test result. While this is false
// Page Eddie stays off them, so two never overlap. Home has its own Eddie again (its Ask Eddie, in the third column), so
// Page Eddie is off there too: see OWN_EDDIE.
export const REPLACE_BUDDY = false
const BUDDY_PAGES = { student: ['read', 'result'] }
// While a test is being taken he is gone altogether. The chapter test is its own route; the mock exam runner opens over
// the exam pack page and marks <body data-immersive> for as long as it is on screen (it hides the menus the same way).
const TEST_PAGES = { student: ['test'] }
// Pages that draw their own Eddies, as path prefixes after the portal. The whole Learning map (/map and /map/..., overview
// and road alike) has him on the moon and in its encouragement card, so a third in the corner would be too many.
const OWN_EDDIE = { student: ['map/', '/', 'picture/', 'brain/'] }   // '/' is Home itself (rest ''); picture/ is Home under its sheet
// How long he waits after a route change before rising, so a redirect beats him (see `due` below).
const APPEAR_MS = 350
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

// [pose, line], keyed by portal, then by the first path segment after the portal ('' is the portal's home). A line can
// be a function of the student's name.
const HOME = ['waving', name => `Hi ${name}! Tap me whenever you need a hand.`]
const PAGES = {
  student: {
    '': HOME,
    picture: HOME,   // Home, with the picture sheet over it
    universe: ['hologram', 'Every star is something you have learned. Tap one to see what it links to.'],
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

// His height follows how full the page is: the main area's scrollHeight over its clientHeight. Phones scale whichever
// size is chosen (page-eddie.css). Measured when the route changes, once more 700ms later for content that loads late,
// then frozen until the next route change: he never resizes while someone is reading, scrolling or writing a note.
const SIZES = { roomy: 210, normal: 160, tight: 118 }
const LATE_MS = 700
function fullness() {
  const ratio = el => (el && el.clientHeight ? el.scrollHeight / el.clientHeight : 1)
  // .main scrolls on desktop; where the document scrolls instead, that is the one that counts
  const r = Math.max(ratio(document.querySelector('.main')), ratio(document.scrollingElement))
  return r <= 1.05 ? 'roomy' : r <= 1.8 ? 'normal' : 'tight'
}
function usePageSize(path) {
  const [size, setSize] = useState('normal')
  useEffect(() => {
    let raf2
    const raf1 = requestAnimationFrame(() => { raf2 = requestAnimationFrame(() => setSize(fullness())) })   // after it has rendered
    const late = setTimeout(() => setSize(fullness()), LATE_MS)
    return () => { cancelAnimationFrame(raf1); cancelAnimationFrame(raf2); clearTimeout(late) }   // nothing after that
  }, [path])
  return size
}
const BUBBLE_GAP = 24   // bubble to the top of his head: the tail (10px) clears the float (8px) and the breathing (4px)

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
  const rest = loc.pathname.slice(base.length + 1)
  const seg = rest.split('/')[0]
  const key = portal + '/' + seg
  const [pose, said] = PAGES[portal]?.[seg] || FALLBACK
  const line = typeof said === 'function' ? said(callName(auth.user()?.name)) : said
  const testing = useImmersive() || (TEST_PAGES[portal] || []).includes(seg)
  const off = testing || (OWN_EDDIE[portal] || []).some(p => (rest + '/').startsWith(p)) || (!REPLACE_BUDDY && (BUDDY_PAGES[portal] || []).includes(seg))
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
  useEffect(() => { const i = img.current; if (i?.complete && i.naturalWidth) { setRatio(i.naturalWidth / i.naturalHeight); setReady(pose) } }, [pose])

  // He also waits a moment after arriving on a page (APPEAR_MS), so a page the student is only passing through, such as
  // the map picker redirecting to their one book, never shows him at all: the redirect lands first and the wait starts
  // again, or he is turned off there. Keyed on the pose, so moving between pages where he looks the same (Home and its
  // picture sheet) never hides him again. Cleared before paint, so coming back to a pose he wore a moment ago waits too.
  const [due, setDue] = useState('')
  useLayoutEffect(() => {
    setDue('')
    if (off) return
    const t = setTimeout(() => setDue(pose), APPEAR_MS)
    return () => clearTimeout(t)
  }, [pose, off])

  // The closed-eye frame sits on top of the open one in the same box; only opacity changes, never the src, so a blink
  // can never flash while an image decodes. The timer waits until both frames are decoded.
  const [shutReady, setShutReady] = useState('')
  const shutImg = useRef(null)
  useEffect(() => { shutImg.current?.decode?.().then(() => setShutReady(pose), () => {}) }, [pose])

  // The student chat: closed | open | max | min, as on Home. Home's data is fetched the first time it opens.
  const [chat, setChatState] = useState('closed')
  // closing the chat hands focus back to Eddie, as closing Home's chat hands it to the ledge
  const setChat = s => { setChatState(s); if (s === 'closed') setTimeout(() => document.querySelector('.pe-bot')?.focus({ preventScroll: true }), 0) }
  const [d, setD] = useState(null)
  const load = () => api('/api/student/home').then(setD)
  const [face, setFace] = useState(pose)   // the pose he wore when tapped: the chat carries that face
  useEffect(() => { if (off) setChatState('closed') }, [off])   // a test starts, or the page's own Eddie takes over
  const tap = () => {
    if (!student) return hide(false)                      // staff have no chat: tapping brings the line back
    setFace(pose)
    ;(d ? Promise.resolve() : load()).then(() => setChat(c => (c === 'max' ? 'max' : 'open'))).catch(() => {})
  }
  // Home's "Ask Eddie" opens the same chat as tapping him
  const tapRef = useRef(tap); tapRef.current = tap
  useEffect(() => eddie.on('chat', () => { if (student) tapRef.current() }), [student])

  const chatting = student && chat !== 'closed' && d
  const size = usePageSize(loc.pathname)
  // the pose's width over its height, so the bubble's tail can point at the middle of his head
  const [ratio, setRatio] = useState(1)
  const onLoad = e => { const i = e.currentTarget; if (i.naturalHeight) setRatio(i.naturalWidth / i.naturalHeight); setReady(pose) }

  // The bubble goes above him; if there is not room between the top of his head and the top of the window, to his left.
  // Worked out before paint, so it never shows in one place and jumps to the other.
  const wrap = useRef(null), bubble = useRef(null)
  const [side, setSide] = useState('above')
  const [vh, setVh] = useState(innerHeight)
  useEffect(() => { const f = () => setVh(innerHeight); addEventListener('resize', f); return () => removeEventListener('resize', f) }, [])
  useLayoutEffect(() => {
    if (!wrap.current || !bubble.current) return
    const room = wrap.current.getBoundingClientRect().top - BUBBLE_GAP - 8
    setSide(bubble.current.offsetHeight <= room ? 'above' : 'left')
  }, [size, line, showBubble, vh, ready, chatting, off])
  const shut = useBlink(!off && !chatting && ready === pose && shutReady === pose)   // blink.js adds: tab visible, no reduced motion

  if (off || broken === pose) return null
  return <>
    {chatting && <Suspense fallback={null}><EddieBuddy d={d} running={openTest()} onNamed={load} size={chat} setSize={setChat} face={`/eddie/head/eddie-${face}.webp`} /></Suspense>}
    {!chatting && <div className="peddie" ref={wrap} data-pose={pose} data-size={size} style={{ '--pe-h': SIZES[size] + 'px', '--pe-ratio': ratio }}>
      <div className={'pe-rise' + (ready === pose && due === pose ? ' in' : '')} key={pose}>
        {showBubble && <div className={'pe-bubble ' + side} id="pe-line" ref={bubble}>
          <span>{line}</span>
          <button type="button" className="pe-x" tabIndex={-1} aria-hidden="true" title="Hide" onClick={() => hide()}>×</button>
        </div>}
        <button type="button" className="pe-bot" onClick={tap} onKeyDown={e => { if (e.key === 'Escape' && showBubble) { e.preventDefault(); hide() } }}
          aria-label={student ? 'Chat with Eddie' : 'Eddie'} aria-describedby={showBubble ? 'pe-line' : undefined}>
          <span className={'pe-float' + (shut ? ' shut' : '')}><img ref={img} className="pe-img pe-open" src={`/eddie/eddie-${pose}.webp`} alt="" draggable="false" decoding="async" onLoad={onLoad} onError={() => setBroken(pose)} />
            <img ref={shutImg} className="pe-img pe-shut" src={`/eddie/blink/eddie-${pose}.webp`} alt="" draggable="false" decoding="async" /></span>
        </button>
      </div>
    </div>}
  </>
}
