import { lazy, Suspense, useEffect, useState } from 'react'
import { Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { auth, api, LOGIN } from './api'
import { ToastHost, Modal, Field, ConfirmHost } from './ui'
const AddContent = lazy(() => import('./pages/AddContent'))
const AiUsage = lazy(() => import('./pages/AiUsage'))
import Layout from './Layout'
import Login from './pages/Login'
import { LaunchHost } from './Launch'
import { HOME_CHUNKS } from './homeChunks'
import { MyAvatar } from './avatars'
import { Bell, TopSearch } from './pages/student/TopTools'
import StatusBar from './pages/student/StatusBar'
import YouMenu from './pages/student/YouMenu'
import { VideoDock, stopVideo } from './pages/student/Videos'
const Dashboard = lazy(HOME_CHUNKS['/sa'])
const Admins = lazy(() => import('./pages/Admins'))
const Schools = lazy(() => import('./pages/Schools'))
const Pricing = lazy(() => import('./pages/Pricing'))
const Catalogue = lazy(() => import('./pages/Catalogue'))
const Issues = lazy(() => import('./pages/Issues'))
const Processing = lazy(() => import('./pages/Processing'))
const AISettings = lazy(() => import('./pages/AISettings'))
const M1Settings = lazy(() => import('./pages/M1Settings'))
const M2Settings = lazy(() => import('./pages/M2Settings'))
const Analytics = lazy(() => import('./pages/Analytics'))
const Platform = lazy(() => import('./pages/Platform'))
const Audit = lazy(() => import('./pages/Audit'))
const Requests = lazy(() => import('./pages/Requests'))
const Reviewers = lazy(() => import('./pages/Reviewers'))
const AOverview = lazy(HOME_CHUNKS['/admin'])
const AStudents = lazy(() => import('./pages/admin/Students'))
const ATeachers = lazy(() => import('./pages/admin/Teachers'))
const AClasses = lazy(() => import('./pages/admin/Classes'))
const ABooks = lazy(() => import('./pages/admin/Books'))
const AAnalytics = lazy(() => import('./pages/admin/Analytics'))
const ARules = lazy(() => import('./pages/admin/Rules'))
const ARequests = lazy(() => import('./pages/admin/Requests'))
const AProfile = lazy(() => import('./pages/admin/Profile'))
const RQueue = lazy(HOME_CHUNKS['/review'])
const RHistory = lazy(() => import('./pages/reviewer/History'))
const RWorkspace = lazy(() => import('./pages/reviewer/Workspace'))
const SHome = lazy(HOME_CHUNKS['/student'])
const TOverview = lazy(HOME_CHUNKS['/teacher'])
const TClasses = lazy(() => import('./pages/teacher/Classes'))
const TClass = lazy(() => import('./pages/teacher/ClassDetail'))
const TAnalytics = lazy(() => import('./pages/teacher/Analytics'))
const TAssignments = lazy(() => import('./pages/teacher/Assignments'))
const SBooks = lazy(() => import('./pages/student/MyBooks'))
const SStore = lazy(() => import('./pages/student/Store'))
const SReader = lazy(() => import('./pages/student/Reader'))
const SExam = lazy(() => import('./pages/student/ExamPack'))
const SProgress = lazy(() => import('./pages/student/Progress'))
const Signup = lazy(() => import('./pages/Signup'))
const ExamPapers = lazy(() => import('./pages/ExamPapers'))
const RPapers = lazy(() => import('./pages/reviewer/Papers'))
const RTests = lazy(() => import('./pages/reviewer/Tests'))
const RExplain = lazy(() => import('./pages/reviewer/Explanations'))
const RDrawings = lazy(() => import('./pages/reviewer/Drawings'))
const RTestBooks = lazy(() => import('./pages/reviewer/Tests').then(m => ({ default: m.TestBooks })))
const SMap = lazy(() => import('./pages/student/LearningMap'))
const SADemo = lazy(() => import('./pages/Demo'))
const SBrain = lazy(() => import('./pages/student/Brain'))
const SUniverse = lazy(() => import('./pages/student/universe/Universe'))
const RUniverse = lazy(() => import('./pages/reviewer/Universe'))
const SPicture = lazy(() => import('./pages/student/Picture'))
const SAvatarPanel = lazy(() => import('./pages/student/Picture').then(m => ({ default: m.AvatarPanel })))
const SVideos = lazy(() => import('./pages/student/Videos'))
const SBoard = lazy(() => import('./pages/student/Whiteboard'))
const SNotebook = lazy(() => import('./pages/student/Notebook'))
const SRevise = lazy(() => import('./pages/student/Revise'))
const STest = lazy(() => import('./pages/student/ChapterTest'))
const SResult = lazy(() => import('./pages/student/TestResult'))

const SA_NAV = [
  ['', 'home', 'Overview'], ['add', 'upload', 'Add content'],
  ['__group', 'Content'], ['catalogue', 'book', 'Catalogue'], ['issues', 'shield', 'Flags and issues'], ['processing', 'job', 'Processing'], ['extraction', 'scan', 'Book reading (M1)'], ['figures', 'image', 'Figure redraw (M2)'],
  ['__group', 'People'], ['schools', 'school', 'Organisations'], ['requests', 'inbox', 'Organisation requests'], ['admins', 'admins', 'Admins'], ['reviewers', 'shield', 'Reviewers'],
  ['__group', 'Business'], ['pricing', 'price', 'Pricing'], ['analytics', 'chart', 'Analytics'], ['usage', 'target', 'AI usage'], ['explanations', 'book', 'Explanations'], ['drawings', 'image', 'Drawings'], ['recaps', 'note', 'Recaps'],
  ['__group', 'Settings'], ['demo', 'play', 'Showcase'], ['ai', 'ai', 'AI settings'], ['platform', 'settings', 'Platform settings'], ['audit', 'audit', 'Audit log'],
]
const AD_NAV = [
  ['', 'home', 'Overview'], ['students', 'admins', 'Students'], ['teachers', 'pen', 'Teachers'], ['classes', 'school', 'Classes'], ['books', 'book', 'Books'],
  ['analytics', 'chart', 'Analytics'], ['rules', 'shield', 'Learning rules'], ['requests', 'inbox', 'Requests'], ['profile', 'settings', 'Profile'],
]

function SuperShell() {
  const [c, setC] = useState({}); const loc = useLocation()
  useEffect(() => { api('/api/dashboard').then(d => setC({ catalogue: d.needs_attention.sent_back, processing: d.needs_attention.failed_jobs, requests: d.needs_attention.open_requests })).catch(() => {}) }, [loc.pathname])
  return (
    <Layout nav={SA_NAV} base="/sa" role="Super Admin" loginPath="/login/superadmin" counts={c}>
      <Routes>
        <Route index element={<Dashboard />} /><Route path="add" element={<AddContent />} /><Route path="admins" element={<Admins />} /><Route path="reviewers" element={<Reviewers />} /><Route path="schools" element={<Schools />} />
        <Route path="requests" element={<Requests />} /><Route path="pricing" element={<Pricing />} /><Route path="catalogue" element={<Catalogue />} /><Route path="issues" element={<Issues />} /><Route path="exams/:id" element={<ExamPapers />} />
        {/* The same workspace the reviewer uses. review.py already guards on
            require("reviewer", "super_admin"), so no new endpoint is involved;
            the page hides its review actions unless the book is in review. */}
        <Route path="books/:id" element={<RWorkspace />} />
        <Route path="processing" element={<Processing />} /><Route path="ai" element={<AISettings />} /><Route path="usage" element={<AiUsage />} /><Route path="explanations" element={<RExplain />} /><Route path="drawings" element={<RDrawings />} /><Route path="recaps" element={<RDrawings kind="recaps" />} /><Route path="extraction" element={<M1Settings />} /><Route path="figures" element={<M2Settings />} /><Route path="analytics" element={<Analytics />} />
        <Route path="platform" element={<Platform />} /><Route path="audit" element={<Audit />} /><Route path="demo" element={<SADemo />} />
      </Routes>
    </Layout>
  )
}

function AdminShell() {
  const [o, setO] = useState(null); const loc = useLocation()
  useEffect(() => { api('/api/school/overview').then(setO).catch(() => {}) }, [loc.pathname])
  const badge = o?.school.logo ? <img className="school-badge" src={o.school.logo} alt="" /> : null
  const counts = o ? { students: o.attention.unassigned_students, classes: o.attention.classes_without_books } : {}
  return (
    <Layout nav={AD_NAV} base="/admin" role={o?.school.name || 'Organisation Admin'} loginPath="/login/admin" counts={counts} badge={badge}>
      <Routes>
        <Route index element={<AOverview />} /><Route path="students" element={<AStudents />} /><Route path="teachers" element={<ATeachers />} /><Route path="classes" element={<AClasses />} />
        <Route path="books" element={<ABooks />} /><Route path="analytics" element={<AAnalytics />} /><Route path="rules" element={<ARules />} />
        <Route path="requests" element={<ARequests />} /><Route path="profile" element={<AProfile />} />
      </Routes>
    </Layout>
  )
}

const RV_NAV = [['', 'inbox', 'Review queue'], ['explanations', 'book', 'Explanations'], ['drawings', 'image', 'Drawings'], ['recaps', 'note', 'Recaps'], ['tests', 'check', 'Chapter tests'], ['universe', 'star', 'Knowledge Universe'], ['papers', 'job', 'Question papers'], ['history', 'audit', 'Reviewed books']]

function ReviewerShell() {
  const [n, setN] = useState(0); const loc = useLocation()
  useEffect(() => { api('/api/review/queue').then(q => setN(q.filter(b => b.status === 'in_review' && b.has_content).length)).catch(() => {}) }, [loc.pathname])
  return (
    <Layout nav={RV_NAV} base="/review" role="Reviewer" loginPath="/login/reviewer" counts={{ '': n }}>
      <Routes><Route index element={<RQueue />} /><Route path="papers" element={<RPapers />} /><Route path="history" element={<RHistory />} /><Route path="books/:id" element={<RWorkspace />} /><Route path="tests" element={<RTestBooks />} /><Route path="tests/:id" element={<RTests />} /><Route path="explanations" element={<RExplain />} /><Route path="drawings" element={<RDrawings />} /><Route path="recaps" element={<RDrawings kind="recaps" />} /><Route path="universe" element={<RUniverse />} /></Routes>
    </Layout>
  )
}

const TE_NAV = [['', 'home', 'Home'], ['assignments', 'check', 'Assignments'], ['classes', 'admins', 'My classes'], ['analytics', 'chart', 'Analytics']]

function TeacherShell() {
  const u = auth.user()
  return (
    <Layout nav={TE_NAV} base="/teacher" role={u?.school || 'Teacher'} loginPath="/login/teacher">
      <Routes><Route index element={<TOverview />} /><Route path="assignments" element={<TAssignments />} /><Route path="classes" element={<TClasses />} /><Route path="classes/:cid" element={<TClass />} /><Route path="analytics" element={<TAnalytics />} /></Routes>
    </Layout>
  )
}

const ST_NAV = [
  ['', 'home', 'Home'],
  ['__group', 'Learning'], ['universe', 'star', 'My universe'], ['map', 'target', 'Learning map'], ['progress', 'chart', 'Progress'],
  ['__group', 'Books & study'], ['books', 'book', 'My books'], ['notebook', 'note', 'Notebook'], ['revise', 'repeat', 'Revise'],
  ['__group', 'Tools'], ['board', 'pen', 'Whiteboard'], ['videos', 'play', 'Videos'],
  ['store', 'price', 'Store'],
]   // My avatar opens from the avatar in the top bar

function StudentShell() {
  // One request per page change, as the revise count always was: it also carries the topbar's book, streak and stars.
  const u = auth.user(); const loc = useLocation(); const [status, setStatus] = useState(null); const [avatarOpen, setAvatarOpen] = useState(false); const [youOpen, setYouOpen] = useState(false)
  useEffect(() => { api('/api/student/study/due').then(setStatus).catch(() => {}) }, [loc.pathname])
  // On Home the status bar would repeat the greeting line and the hero (the book, the streak); everywhere else it is the
  // way back to the book. On Home the bar keeps its place, with the mark a phone shows there when nothing else does.
  // Videos leave the menu, and any video stops, when the school turns them off or an exam window starts.
  useEffect(() => { if (status?.videos === false) stopVideo() }, [status?.videos])
  const base = status?.videos === false ? ST_NAV.filter(n => n[0] !== 'videos') : ST_NAV
  // Falak (the second brain) is for adults with their own account (the server decides: user.brain). A session from before it existed has no answer yet and gets the link.
  const own = !u?.school && u?.brain !== false
  const nav = own ? [base[0], ['brain', 'ai', 'Falak'], ...base.slice(1)] : base
  const home = loc.pathname.replace(/\/+$/, '') === '/student'
  // Home's bar also holds the search field: the student's books, their sections and notes (TopTools.jsx)
  const bar = home ? <div className="st-bar"><img className="topbar-mark" src="/brand/eduverse_mark.png" alt="EduVerse" /><TopSearch /></div> : <StatusBar s={status} />
  return (
    <Layout nav={nav} base="/student" role={u?.school || 'Learner'} loginPath="/login/student" collapse={loc.pathname.includes('/read/')} counts={{ revise: status?.due || 0 }} topbar={bar} avatar={<MyAvatar />} onAvatar={() => setYouOpen(true)} avatarLabel="You: my avatar and my data" tools={<Bell />} avatarMenu>
      <Routes><Route index element={u?.track === 'growth' && own ? <Navigate to="/student/brain" replace /> : <SHome />} /><Route path="brain/*" element={<SBrain />} /><Route path="universe" element={<SUniverse />} /><Route path="map" element={<SMap />} /><Route path="map/:id" element={<SMap />} /><Route path="books" element={<SBooks />} /><Route path="store" element={<SStore />} /><Route path="notebook" element={<SNotebook />} /><Route path="board" element={<SBoard />} /><Route path="board/:id" element={<SBoard />} /><Route path="videos" element={<SVideos />} /><Route path="revise" element={<SRevise />} /><Route path="progress" element={<SProgress />} /><Route path="picture" element={<><SHome /><SPicture /></>} /><Route path="read/:id" element={<SReader />} /><Route path="exam/:id" element={<SExam />} /><Route path="test/:bid/:ch" element={<STest />} /><Route path="result/:aid" element={<SResult />} /></Routes>
      <VideoDock />
      {youOpen && <YouMenu onClose={() => setYouOpen(false)} onAvatar={() => setAvatarOpen(true)} onSignOut={() => { auth.clear(); location.href = '/login/student' }} />}
      {avatarOpen && <Suspense fallback={null}><SAvatarPanel onClose={() => setAvatarOpen(false)} /></Suspense>}
    </Layout>
  )
}

// Sign in again over the page, so a half filled form and its chosen files stay where they are.
// One browser holds one sign-in, shared by all its tabs. When someone signs in as another account in another tab (a
// school admin switching on a setting, say), this tab is now that account too, and its pages fail with "Not allowed
// for your role". This tab notices at once and says so plainly instead (v68).
const HOME = { super_admin: '/sa', admin: '/admin', reviewer: '/review', teacher: '/teacher', student: '/student' }
const ROLE_NAME = { super_admin: 'Super Admin', admin: 'School Admin', reviewer: 'Reviewer', teacher: 'Teacher', student: 'Student' }
const LOGIN_OF = { super_admin: '/login/superadmin', admin: '/login/admin', reviewer: '/login/reviewer', teacher: '/login/teacher', student: '/login/student' }
function AccountSwitch() {
  const [now, setNow] = useState(null)        // {was, is}: the account this tab showed, and the one now signed in
  useEffect(() => {
    const f = e => {
      if (e.key !== 'ev_user') return
      const read = v => { try { return JSON.parse(v) } catch { return null } }
      const was = read(e.oldValue), is = read(e.newValue)   // the browser hands over both: before and after
      if (!was || (is && is.id === was.id)) return            // signed in from nothing, or the same person again
      if (!location.pathname.startsWith(HOME[was.role] || '/none')) return   // this tab was not showing that account
      setNow({ was, is })
    }
    addEventListener('storage', f); return () => removeEventListener('storage', f)
  }, [])
  if (!now) return null
  const { was, is } = now
  const go = path => { setNow(null); location.assign(path) }
  return <Modal title={is ? 'Signed in as someone else' : 'Signed out'} onClose={() => go(is ? HOME[is.role] || '/' : LOGIN_OF[was.role] || '/')}
    footer={<>
      {is && <button className="btn" onClick={() => go(LOGIN_OF[was.role] || '/')}>Sign in as {was.name} again</button>}
      <button className="btn primary" onClick={() => go(is ? HOME[is.role] || '/' : LOGIN_OF[was.role] || '/')}>{is ? `Go to ${ROLE_NAME[is.role] || 'your'} pages` : 'Sign in again'}</button>
    </>}>
    {is ? <p style={{ marginTop: 0, lineHeight: 1.6 }}><b>{is.name}</b> ({ROLE_NAME[is.role] || is.role}) just signed in in another tab. A browser keeps one sign-in for all its tabs, so this tab, which was showing <b>{was.name}</b> ({ROLE_NAME[was.role] || was.role}), cannot carry on as {was.name}.</p>
      : <p style={{ marginTop: 0, lineHeight: 1.6 }}>You signed out in another tab, so this tab is signed out too.</p>}
    <p className="muted" style={{ marginBottom: 0, fontSize: 13, lineHeight: 1.55 }}>To use two accounts at once, for example a school admin and a student, open the second one in a private (incognito) window or another browser.</p>
  </Modal>
}

function SessionGate() {
  const [open, setOpen] = useState(false); const [pw, setPw] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false)
  useEffect(() => { const f = () => setOpen(true); addEventListener('ev:session-expired', f); return () => removeEventListener('ev:session-expired', f) }, [])
  if (!open) return null
  const u = auth.user()
  const out = () => { auth.clear(); location.href = LOGIN[u?.role] || LOGIN.super_admin }
  async function go(e) {
    e.preventDefault(); setBusy(true); setErr('')
    try { const r = await api('/api/auth/login', { method: 'POST', body: { email: u.email, password: pw, portal: u.role } }); auth.set(r.token, r.user); setPw(''); setOpen(false) }
    catch (x) { setErr(x.message) } finally { setBusy(false) }
  }
  return <Modal title="Sign in to continue" onClose={() => setOpen(false)} footer={<><button className="btn" onClick={out}>Sign out</button><button className="btn primary" form="session-gate" disabled={busy}>{busy ? 'Signing in' : 'Sign in'}</button></>}>
    <form id="session-gate" onSubmit={go}>
      <p style={{ marginTop: 0 }}>Your session ended. Everything on this page is still here.</p>
      {err && <div className="err" role="alert">{err}</div>}
      <Field label={u?.email || 'Password'}><input className="input" type="password" autoFocus autoComplete="current-password" placeholder="Password" value={pw} onChange={e => setPw(e.target.value)} required /></Field>
    </form></Modal>
}

const Guard = ({ role, to, children }) => auth.token && auth.user()?.role === role ? children : <Navigate to={to} replace />

// A link shared into the installed app before signing in waits here until the Add page opens (pages/student/Brain.jsx).
try { if (!auth.token && location.pathname === '/student/brain/add' && location.search) sessionStorage.setItem('ev_brain_share', location.search.slice(1)) } catch { /* private mode */ }

export default function App() {
  return (
    <ToastHost>
      <SessionGate />
      <AccountSwitch />
      <ConfirmHost />
      <LaunchHost />
      <Suspense fallback={<div className="empty" style={{ padding: 40 }}>Loading</div>}>
      <Routes>
        <Route path="/login/superadmin" element={<Login portal="super_admin" />} />
        <Route path="/login/admin" element={<Login portal="admin" />} />
        <Route path="/sa/*" element={<Guard role="super_admin" to="/login/superadmin"><SuperShell /></Guard>} />
        <Route path="/admin/*" element={<Guard role="admin" to="/login/admin"><AdminShell /></Guard>} />
        <Route path="/login/reviewer" element={<Login portal="reviewer" />} />
        <Route path="/login/student" element={<Login portal="student" />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="/login/teacher" element={<Login portal="teacher" />} />
        <Route path="/student/*" element={<Guard role="student" to="/login/student"><StudentShell /></Guard>} />
        <Route path="/teacher/*" element={<Guard role="teacher" to="/login/teacher"><TeacherShell /></Guard>} />
        <Route path="/review/*" element={<Guard role="reviewer" to="/login/reviewer"><ReviewerShell /></Guard>} />
        <Route path="*" element={<Navigate to={{ admin: '/admin', reviewer: '/review', student: '/student', teacher: '/teacher' }[auth.user()?.role] || '/sa'} replace />} />
      </Routes>
      </Suspense>
    </ToastHost>
  )
}
