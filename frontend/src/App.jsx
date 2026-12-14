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
  ['__group', 'Settings'], ['ai', 'ai', 'AI settings'], ['platform', 'settings', 'Platform settings'], ['audit', 'audit', 'Audit log'],
]
const AD_NAV = [
  ['', 'home', 'Overview'], ['students', 'admins', 'Students'], ['classes', 'school', 'Classes'], ['books', 'book', 'Books'],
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
        <Route path="platform" element={<Platform />} /><Route path="audit" element={<Audit />} />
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
        <Route index element={<AOverview />} /><Route path="students" element={<AStudents />} /><Route path="classes" element={<AClasses />} />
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

const TE_NAV = [['', 'home', 'Home'], ['classes', 'admins', 'My classes'], ['analytics', 'chart', 'Analytics']]

function TeacherShell() {
  const u = auth.user()
  return (
    <Layout nav={TE_NAV} base="/teacher" role={u?.school || 'Teacher'} loginPath="/login/teacher">
      <Routes><Route index element={<TOverview />} /><Route path="classes" element={<TClasses />} /><Route path="classes/:cid" element={<TClass />} /><Route path="analytics" element={<TAnalytics />} /></Routes>
    </Layout>
  )
}

const ST_NAV = [['', 'home', 'Home'], ['universe', 'star', 'My universe'], ['map', 'target', 'Learning map'], ['books', 'book', 'My books'], ['notebook', 'note', 'Notebook'], ['board', 'pen', 'Whiteboard'], ['videos', 'play', 'Videos'], ['revise', 'repeat', 'Revise'], ['progress', 'chart', 'Progress'], ['store', 'price', 'Store']]   // My avatar opens from the avatar in the top bar

function StudentShell() {
  // One request per page change, as the revise count always was: it also carries the topbar's book, streak and stars.
  const u = auth.user(); const loc = useLocation(); const [status, setStatus] = useState(null); const [avatarOpen, setAvatarOpen] = useState(false); const [youOpen, setYouOpen] = useState(false)
  useEffect(() => { api('/api/student/study/due').then(setStatus).catch(() => {}) }, [loc.pathname])
  // On Home the status bar would repeat the greeting line and the hero (the book, the streak); everywhere else it is the
  // way back to the book. On Home the bar keeps its place, with the mark a phone shows there when nothing else does.
  // Videos leave the menu, and any video stops, when the school turns them off or an exam window starts.
  useEffect(() => { if (status?.videos === false) stopVideo() }, [status?.videos])
  const nav = status?.videos === false ? ST_NAV.filter(n => n[0] !== 'videos') : ST_NAV
  const home = loc.pathname.replace(/\/+$/, '') === '/student'
  const bar = home ? <div className="st-bar"><img className="topbar-mark" src="/brand/eduverse_mark.png" alt="EduVerse" /></div> : <StatusBar s={status} />
  return (
    <Layout nav={nav} base="/student" role={u?.school || 'Learner'} loginPath="/login/student" collapse={loc.pathname.includes('/read/')} counts={{ revise: status?.due || 0 }} topbar={bar} avatar={<MyAvatar />} onAvatar={() => setYouOpen(true)} avatarLabel="You: my avatar and my data">
      <Routes><Route index element={<SHome />} /><Route path="universe" element={<SUniverse />} /><Route path="map" element={<SMap />} /><Route path="map/:id" element={<SMap />} /><Route path="books" element={<SBooks />} /><Route path="store" element={<SStore />} /><Route path="notebook" element={<SNotebook />} /><Route path="board" element={<SBoard />} /><Route path="board/:id" element={<SBoard />} /><Route path="videos" element={<SVideos />} /><Route path="revise" element={<SRevise />} /><Route path="progress" element={<SProgress />} /><Route path="picture" element={<><SHome /><SPicture /></>} /><Route path="read/:id" element={<SReader />} /><Route path="exam/:id" element={<SExam />} /><Route path="test/:bid/:ch" element={<STest />} /><Route path="result/:aid" element={<SResult />} /></Routes>
      <VideoDock />
      {youOpen && <YouMenu onClose={() => setYouOpen(false)} onAvatar={() => setAvatarOpen(true)} onSignOut={() => { auth.clear(); location.href = '/login/student' }} />}
      {avatarOpen && <Suspense fallback={null}><SAvatarPanel onClose={() => setAvatarOpen(false)} /></Suspense>}
    </Layout>
  )
}

// Sign in again over the page, so a half filled form and its chosen files stay where they are.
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

export default function App() {
  return (
    <ToastHost>
      <SessionGate />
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
