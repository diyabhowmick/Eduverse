/* Student avatars.

   PLACEHOLDER ARTWORK. Every picture below is a stand-in drawn by <Placeholder>, waiting for real artwork.

   To replace a picture, change only the body of its component (A01 ... E10) to return the new drawing:
   an <svg viewBox="0 0 64 64"> that fills the square (it is shown inside a circle, so keep the face in the
   middle). Nothing else changes: the ids, the unlock rules and every screen that shows a picture stay as they
   are. When every component has been replaced, Placeholder and TONES can be deleted.

   Which pictures are earned, and how, is decided on the server (backend/app/avatars.py). `unlock` here only
   says which rule the picker shows; backend/tests/test_avatars.py fails if the two lists disagree. */
import { useEffect, useState } from 'react'
import { api, auth } from './api'

// Skin tones, mostly medium to deep brown: the students are in Tamil Nadu.
const TONES = ['#4A2C1D', '#5C3A24', '#6B4428', '#7A4E2D', '#8A5A33', '#9A663C', '#A97346', '#B98356', '#C69466']
const INK = '#24160F'

function Placeholder({ bg, skin, hair = INK, cut = 'short', shirt = '#33415C', extra }) {
  const s = TONES[skin]
  return <svg viewBox="0 0 64 64" aria-hidden="true">
    <rect width="64" height="64" fill={bg} />
    {(cut === 'long' || cut === 'braid') && <path d="M17 31c0-12 7-19 15-19s15 7 15 19v19H17z" fill={hair} />}
    {cut === 'braid' && <g fill={hair}><ellipse cx="46" cy="49" rx="3.4" ry="4" /><ellipse cx="46" cy="56" rx="3" ry="3.6" /></g>}
    <path d="M10 64c2-11 11-16 22-16s20 5 22 16z" fill={shirt} />
    <rect x="28" y="39" width="8" height="10" rx="3" fill={s} />
    <ellipse cx="32" cy="30" rx="12" ry="13" fill={s} />
    {cut === 'bun' && <circle cx="32" cy="13" r="5.5" fill={hair} />}
    {cut === 'curly' ? <g fill={hair}>{[[21, 24], [24, 19], [29, 16], [35, 16], [40, 19], [43, 24]].map(([x, y]) => <circle key={x} cx={x} cy={y} r="5" />)}</g>
      : cut === 'side' ? <path d="M20 29c0-10 5-15 12-15s12 5 12 13c-6-1-12-4-15-8-2 4-5 7-9 10z" fill={hair} />
      : cut === 'buzz' ? <path d="M21 26c1-8 6-12 11-12s10 4 11 12c-3-3-7-4-11-4s-8 1-11 4z" fill={hair} />
      : <path d="M20 28c0-9 5-14 12-14s12 5 12 14c-3-4-7-6-12-6s-9 2-12 6z" fill={hair} />}
    <circle cx="27.5" cy="31" r="1.6" fill={INK} /><circle cx="36.5" cy="31" r="1.6" fill={INK} />
    <path d="M28 36.5q4 3 8 0" stroke={INK} strokeWidth="1.6" fill="none" strokeLinecap="round" />
    {extra === 'glasses' && <g stroke={INK} strokeWidth="1.3" fill="none"><circle cx="27.5" cy="31" r="4" /><circle cx="36.5" cy="31" r="4" /><path d="M31.5 31h1" /></g>}
    {extra === 'flower' && <g fill="#FFF8E7"><circle cx="42" cy="20" r="2.2" /><circle cx="44.5" cy="23" r="2.2" /><circle cx="42.5" cy="26" r="2.2" /></g>}
    {extra === 'cap' && <path d="M19 24c1-8 6-12 13-12s12 4 13 12zM43 22h9v3H43z" fill="#C8372D" />}
    {extra === 'grad' && <g fill={INK}><path d="M14 17l18-7 18 7-18 7z" /><path d="M23 20v5c5 3 13 3 18 0v-5l-9 4z" /><path d="M48 18v8" stroke="#E6B422" strokeWidth="1.6" /></g>}
    {extra === 'flame' && <path d="M32 62c4 0 6-3 6-6 0-4-4-5-3-9-3 2-5 4-5 7-1-1-2-2-2-3-2 2-2 3-2 5 0 3 2 6 6 6z" fill="#F08A24" />}
    {extra === 'medal' && <g><path d="M27 48l5 7 5-7" stroke="#2F6FDB" strokeWidth="2.4" fill="none" /><circle cx="32" cy="58" r="4.5" fill="#E6B422" /><path d="M32 55.4l.9 1.8 2 .3-1.5 1.4.4 2-1.8-1-1.8 1 .4-2-1.5-1.4 2-.3z" fill="#FFF3C4" /></g>}
  </svg>
}

// One component per picture. Replace a body to replace its artwork.
export function A01() { return <Placeholder bg="#F6D6C9" skin={3} cut="short" shirt="#2F6FDB" /> }
export function A02() { return <Placeholder bg="#D7E8F7" skin={5} cut="long" shirt="#C8372D" /> }
export function A03() { return <Placeholder bg="#DDF0D8" skin={1} cut="curly" shirt="#3F7D4E" /> }
export function A04() { return <Placeholder bg="#FBE7B5" skin={6} cut="braid" shirt="#7A4BC2" extra="flower" /> }
export function A05() { return <Placeholder bg="#E5DDF6" skin={2} cut="side" shirt="#E08A1E" /> }
export function A06() { return <Placeholder bg="#F9D8E4" skin={4} cut="bun" shirt="#147D7A" /> }
export function A07() { return <Placeholder bg="#D3EEEC" skin={0} cut="buzz" shirt="#D6492F" /> }
export function A08() { return <Placeholder bg="#FCE3CF" skin={7} cut="long" shirt="#2B4C8C" extra="glasses" /> }
export function A09() { return <Placeholder bg="#E2ECD0" skin={3} cut="side" shirt="#8C3B6E" extra="glasses" /> }
export function A10() { return <Placeholder bg="#DCE3F2" skin={5} cut="braid" shirt="#3F7D4E" /> }
export function A11() { return <Placeholder bg="#F4E1C1" skin={1} cut="short" shirt="#5B4BB7" extra="cap" /> }
export function A12() { return <Placeholder bg="#EBD9F0" skin={6} cut="curly" shirt="#C07A17" /> }
export function A13() { return <Placeholder bg="#D5ECF5" skin={8} cut="bun" shirt="#B23A48" extra="glasses" /> }
export function A14() { return <Placeholder bg="#F7DCCB" skin={2} cut="buzz" shirt="#1F7A5C" /> }
export function A15() { return <Placeholder bg="#E4F1DD" skin={4} cut="long" shirt="#3955A3" extra="flower" /> }
export function A16() { return <Placeholder bg="#FAE6C4" skin={0} cut="side" shirt="#6D4AA0" /> }
export function A17() { return <Placeholder bg="#DDE5F5" skin={7} cut="short" shirt="#C2482B" extra="glasses" /> }
export function A18() { return <Placeholder bg="#F5D8DD" skin={3} cut="braid" shirt="#24707A" /> }
export function A19() { return <Placeholder bg="#D9EFE6" skin={5} cut="curly" shirt="#8A4F1C" extra="cap" /> }
export function A20() { return <Placeholder bg="#ECE0F4" skin={1} cut="bun" shirt="#2F6FDB" /> }
export function A21() { return <Placeholder bg="#F3E6CC" skin={6} cut="buzz" shirt="#4E7A2F" extra="glasses" /> }
export function A22() { return <Placeholder bg="#D8E6F3" skin={2} cut="long" shirt="#A33B6B" /> }
export function E01() { return <Placeholder bg="#FFE9A8" skin={3} cut="short" shirt="#2B4C8C" extra="grad" /> }
export function E02() { return <Placeholder bg="#FFE9A8" skin={6} cut="long" shirt="#8C3B6E" extra="grad" /> }
export function E03() { return <Placeholder bg="#FFE9A8" skin={0} cut="curly" shirt="#1F7A5C" extra="grad" /> }
export function E04() { return <Placeholder bg="#FFE9A8" skin={8} cut="braid" shirt="#C2482B" extra="grad" /> }
export function E05() { return <Placeholder bg="#FFD9BF" skin={4} cut="side" shirt="#B23A48" extra="flame" /> }
export function E06() { return <Placeholder bg="#FFD9BF" skin={1} cut="bun" shirt="#3955A3" extra="flame" /> }
export function E07() { return <Placeholder bg="#FFD9BF" skin={7} cut="buzz" shirt="#5B4BB7" extra="flame" /> }
export function E08() { return <Placeholder bg="#D6E4FF" skin={2} cut="long" shirt="#24707A" extra="medal" /> }
export function E09() { return <Placeholder bg="#D6E4FF" skin={5} cut="short" shirt="#6D4AA0" extra="medal" /> }
export function E10() { return <Placeholder bg="#D6E4FF" skin={3} cut="curly" shirt="#C07A17" extra="medal" /> }

// The catalogue: free pictures first, then earned ones. `unlock` names a rule in backend/app/avatars.py RULES.
export const AVATARS = [
  { id: 'a01', Svg: A01, unlock: null }, { id: 'a02', Svg: A02, unlock: null }, { id: 'a03', Svg: A03, unlock: null },
  { id: 'a04', Svg: A04, unlock: null }, { id: 'a05', Svg: A05, unlock: null }, { id: 'a06', Svg: A06, unlock: null },
  { id: 'a07', Svg: A07, unlock: null }, { id: 'a08', Svg: A08, unlock: null }, { id: 'a09', Svg: A09, unlock: null },
  { id: 'a10', Svg: A10, unlock: null }, { id: 'a11', Svg: A11, unlock: null }, { id: 'a12', Svg: A12, unlock: null },
  { id: 'a13', Svg: A13, unlock: null }, { id: 'a14', Svg: A14, unlock: null }, { id: 'a15', Svg: A15, unlock: null },
  { id: 'a16', Svg: A16, unlock: null }, { id: 'a17', Svg: A17, unlock: null }, { id: 'a18', Svg: A18, unlock: null },
  { id: 'a19', Svg: A19, unlock: null }, { id: 'a20', Svg: A20, unlock: null }, { id: 'a21', Svg: A21, unlock: null },
  { id: 'a22', Svg: A22, unlock: null },
  { id: 'e01', Svg: E01, unlock: 'unit' }, { id: 'e02', Svg: E02, unlock: 'unit' }, { id: 'e03', Svg: E03, unlock: 'unit' },
  { id: 'e04', Svg: E04, unlock: 'unit' },
  { id: 'e05', Svg: E05, unlock: 'streak7' }, { id: 'e06', Svg: E06, unlock: 'streak7' }, { id: 'e07', Svg: E07, unlock: 'streak7' },
  { id: 'e08', Svg: E08, unlock: 'stars3' }, { id: 'e09', Svg: E09, unlock: 'stars3' }, { id: 'e10', Svg: E10, unlock: 'stars3' },
]
const BY_ID = Object.fromEntries(AVATARS.map(a => [a.id, a]))

// One picture, by id. An id this build does not know draws the first free picture rather than nothing.
export function Avatar({ id }) {
  const { Svg } = BY_ID[id] || AVATARS[0]
  return <Svg />
}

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
