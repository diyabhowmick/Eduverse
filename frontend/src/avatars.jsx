/* Student avatars: illustrated portraits in frontend/public/avatars/<id>.webp (256 px, cut from the two avatar
   sheets). a01 to a30 are free; e01 to e10 are earned (the rules live in backend/app/avatars.py, and
   backend/tests/test_avatars.py fails if the two lists disagree).

   To replace a picture, replace its .webp file; the ids, unlock rules and every screen that shows a picture stay as they
   are. */
import { useEffect, useState } from 'react'
import { api, auth } from './api'

// One picture. Shown inside a circle, so the face sits in the middle of the square file.
function Pic({ id }) {
  return <img src={`/avatars/${id}.webp`} alt="" draggable="false" loading="lazy" decoding="async"
    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', borderRadius: 'inherit' }} />
}

// One component per picture.
export function A01() { return <Pic id="a01" /> }
export function A02() { return <Pic id="a02" /> }
export function A03() { return <Pic id="a03" /> }
export function A04() { return <Pic id="a04" /> }
export function A05() { return <Pic id="a05" /> }
export function A06() { return <Pic id="a06" /> }
export function A07() { return <Pic id="a07" /> }
export function A08() { return <Pic id="a08" /> }
export function A09() { return <Pic id="a09" /> }
export function A10() { return <Pic id="a10" /> }
export function A11() { return <Pic id="a11" /> }
export function A12() { return <Pic id="a12" /> }
export function A13() { return <Pic id="a13" /> }
export function A14() { return <Pic id="a14" /> }
export function A15() { return <Pic id="a15" /> }
export function A16() { return <Pic id="a16" /> }
export function A17() { return <Pic id="a17" /> }
export function A18() { return <Pic id="a18" /> }
export function A19() { return <Pic id="a19" /> }
export function A20() { return <Pic id="a20" /> }
export function A21() { return <Pic id="a21" /> }
export function A22() { return <Pic id="a22" /> }
export function A23() { return <Pic id="a23" /> }
export function A24() { return <Pic id="a24" /> }
export function A25() { return <Pic id="a25" /> }
export function A26() { return <Pic id="a26" /> }
export function A27() { return <Pic id="a27" /> }
export function A28() { return <Pic id="a28" /> }
export function A29() { return <Pic id="a29" /> }
export function A30() { return <Pic id="a30" /> }
export function E01() { return <Pic id="e01" /> }
export function E02() { return <Pic id="e02" /> }
export function E03() { return <Pic id="e03" /> }
export function E04() { return <Pic id="e04" /> }
export function E05() { return <Pic id="e05" /> }
export function E06() { return <Pic id="e06" /> }
export function E07() { return <Pic id="e07" /> }
export function E08() { return <Pic id="e08" /> }
export function E09() { return <Pic id="e09" /> }
export function E10() { return <Pic id="e10" /> }

// The catalogue: free pictures first, then earned ones. `unlock` names a rule in backend/app/avatars.py RULES.
export const AVATARS = [
  { id: 'a01', Svg: A01, unlock: null }, { id: 'a02', Svg: A02, unlock: null }, { id: 'a03', Svg: A03, unlock: null },
  { id: 'a04', Svg: A04, unlock: null }, { id: 'a05', Svg: A05, unlock: null }, { id: 'a06', Svg: A06, unlock: null },
  { id: 'a07', Svg: A07, unlock: null }, { id: 'a08', Svg: A08, unlock: null }, { id: 'a09', Svg: A09, unlock: null },
  { id: 'a10', Svg: A10, unlock: null }, { id: 'a11', Svg: A11, unlock: null }, { id: 'a12', Svg: A12, unlock: null },
  { id: 'a13', Svg: A13, unlock: null }, { id: 'a14', Svg: A14, unlock: null }, { id: 'a15', Svg: A15, unlock: null },
  { id: 'a16', Svg: A16, unlock: null }, { id: 'a17', Svg: A17, unlock: null }, { id: 'a18', Svg: A18, unlock: null },
  { id: 'a19', Svg: A19, unlock: null }, { id: 'a20', Svg: A20, unlock: null }, { id: 'a21', Svg: A21, unlock: null },
  { id: 'a22', Svg: A22, unlock: null }, { id: 'a23', Svg: A23, unlock: null }, { id: 'a24', Svg: A24, unlock: null },
  { id: 'a25', Svg: A25, unlock: null }, { id: 'a26', Svg: A26, unlock: null }, { id: 'a27', Svg: A27, unlock: null },
  { id: 'a28', Svg: A28, unlock: null }, { id: 'a29', Svg: A29, unlock: null }, { id: 'a30', Svg: A30, unlock: null },
  { id: 'e01', Svg: E01, unlock: 'unit' }, { id: 'e02', Svg: E02, unlock: 'unit' }, { id: 'e03', Svg: E03, unlock: 'unit' },
  { id: 'e04', Svg: E04, unlock: 'unit' }, { id: 'e05', Svg: E05, unlock: 'streak7' }, { id: 'e06', Svg: E06, unlock: 'streak7' },
  { id: 'e07', Svg: E07, unlock: 'streak7' }, { id: 'e08', Svg: E08, unlock: 'stars3' }, { id: 'e09', Svg: E09, unlock: 'stars3' },
  { id: 'e10', Svg: E10, unlock: 'stars3' },
]
const BY_ID = Object.fromEntries(AVATARS.map(a => [a.id, a]))

// One picture, by id. An id this build does not know draws the first free picture rather than nothing.
export function Avatar({ id }) {
  if (id && id.startsWith('p-')) return <OwnPic token={id.slice(2)} />    // drawn from the student's own photo
  const { Svg } = BY_ID[id] || AVATARS[0]
  return <Svg />
}

function OwnPic({ token }) {
  return <img src={`/api/avatars/p/${token}.webp`} alt="" draggable="false" decoding="async"
    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', borderRadius: 'inherit' }} />
}

// After a photo avatar is made: reload the student's pictures everywhere (top bar, picker, map).
export function refreshMyAvatars() { mine = null; loading = null; load() }

// The signed-in student's pictures, loaded once and shared by the topbar, the map and the picker.
let mine = null, minesFor = null, loading = null
const subs = new Set()
const tell = () => subs.forEach(f => f(mine))
function load() {
  if (minesFor !== auth.token) { mine = null; minesFor = auth.token; loading = null }
  if (!mine && !loading) loading = api('/api/student/avatars').then(r => { mine = r; tell() }).catch(() => {}).finally(() => { loading = null })
}
export function useMyAvatars() {
  const [v, setV] = useState(mine && minesFor === auth.token ? mine : null)
  useEffect(() => { subs.add(setV); load(); if (mine) setV(mine); return () => subs.delete(setV) }, [])
  return v
}
// Choose a picture: shown at once, saved, and put back if the server refuses.
export async function chooseAvatar(id) {
  const was = mine
  mine = { ...mine, avatar: id, chosen: id }; tell()
  try { await api('/api/student/profile', { method: 'PUT', body: { avatar: id } }) }
  catch (e) { mine = was; tell(); throw e }
}

// Shown until the student's picture has loaded. Their default could be worked out from their id at once, but their
// own choice is only known to the server, so showing the default first would flash the wrong face. Not a placeholder:
// keep it when the artwork is replaced.
export function Silhouette() {
  return <svg viewBox="0 0 64 64" aria-hidden="true">
    <rect width="64" height="64" fill="#D5D9E0" />
    <path d="M10 64c2-11 11-16 22-16s20 5 22 16z" fill="#9AA1AD" />
    <ellipse cx="32" cy="30" rx="12" ry="13" fill="#9AA1AD" />
  </svg>
}

// The student's own picture, or the silhouette until it has loaded, so the circle is never empty.
export function MyAvatar() {
  const v = useMyAvatars()
  return v ? <Avatar id={v.avatar} /> : <Silhouette />
}
