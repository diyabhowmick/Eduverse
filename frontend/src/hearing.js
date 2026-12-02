// What the microphone heard, made sense of. Plain functions, no browser APIs, so they can be tested on their own.

// ---- the book's own words: near-misses put right ----
// The browser's recogniser has no custom vocabulary, so a chapter's keywords come back as near-misses:
// "displacement" as "displace mint", "velocity" as "velocit e". After a transcript arrives, every run of one to three
// words is compared with the keywords of the chapter on screen, letters only, so a word split in two counts as one.
// A run is replaced only when it is close: same first letter, five letters or more, and at most one letter in five
// different (one in seven for a single word, which is likelier to be a real word of its own). A word that is not a
// keyword and is not that close to one is never touched, and nothing is ever changed into a word the chapter does
// not have.

const letters = s => s.toLowerCase().normalize('NFKD').replace(/[^a-z]/g, '')
// how the recogniser tends to spell what it half-heard: f for ph, s for z, k for ck, "shun" for -tion, no doubled letters
const sound = s => s.replace(/ph/g, 'f').replace(/ck/g, 'k').replace(/z/g, 's').replace(/[ts]ion|shun|shon/g, 'shn').replace(/(.)\1+/g, '$1')

function distance(a, b) {          // Levenshtein, two rows
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = cur
  }
  return prev[b.length]
}

export function vocabulary(keywords = []) {
  const out = []
  for (const k of keywords) {
    const term = (k.term || k.key || '').trim()
    if (!term) continue
    for (const form of new Set([k.key || term, term].map(letters))) {
      if (form.length >= 5) out.push({ term, form, heard: sound(form), words: term.split(/\s+/).length })
    }
  }
  return out
}

function closest(run, vocab) {
  const l = letters(run); if (l.length < 5) return null
  const h = sound(l); let best = null
  for (const v of vocab) {
    if (v.form === l || v.form + 's' === l || v.form + 'es' === l) return { v, d: 0 }     // already right
    if (v.form[0] !== l[0] || Math.abs(v.form.length - l.length) > 3) continue
    const d = Math.min(distance(l, v.form), distance(h, v.heard))
    if (!best || d < best.d) best = { v, d }
  }
  return best
}

export function correct(text, vocab) {
  if (!text || !vocab?.length) return { text, fixes: [] }
  const toks = text.split(/(\s+)/)                  // words and the spaces between them, so spacing is kept
  const words = toks.map((t, i) => [t, i]).filter(([t]) => t.trim())
  const out = [], fixes = []
  for (let i = 0; i < words.length;) {
    let took = null
    for (let n = Math.min(3, words.length - i); n >= 1 && !took; n--) {
      const run = words.slice(i, i + n).map(w => w[0]).join(' ')
      const c = closest(run, vocab); if (!c) continue
      const len = letters(run).length, limit = n === 1 ? Math.floor(len / 7) : Math.floor(len / 5)
      const same = letters(run) === c.v.form || n === 1 && c.d === 0   // already the book's word (or its plural): leave it
      if (same && n === 1) break
      if (same || c.d <= limit) {
        const tail = (words[i + n - 1][0].match(/[^A-Za-z]+$/) || [''])[0]   // keep "?" or "," after the word
        const spelt = run.replace(/[^A-Za-z\s]+$/, '').toLowerCase() === c.v.term.toLowerCase()
        took = { n, text: spelt ? run : c.v.term + tail }
        if (!spelt) fixes.push({ from: run, to: c.v.term })
      }
    }
    if (took) { out.push(took.text); i += took.n } else { out.push(words[i][0]); i += 1 }
  }
  return { text: out.join(' '), fixes }
}

// ---- Eddie's own voice coming back through the microphone ----
// On a phone speaker the microphone hears Eddie and the recogniser writes him down as if the student had spoken.
// We know what he is saying, so a transcript is compared with the sentence playing and its neighbours. Not word by
// word: a student asking about the same thing uses his words ("what is displacement?" while he explains
// displacement). His own voice comes back in his order, so it is pairs of neighbouring words that are compared: if
// most of the transcript's pairs are pairs he is saying, it is him. The recogniser lags the speaker and
// mishears him ("walk fine" for "walk five"), writes numbers as digits and "meters" for "metres", so words are
// matched loosely and the sentences either side count too. Seven pairs in ten: his own voice, even misheard, came back
// at 0.86 to 1.0 in testing, while a question that borrows a phrase of his ("wait, what is the shortest distance") is 0.6.

const NUM = { zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
  eleven: '11', twelve: '12', twenty: '20', thirty: '30', forty: '40', fifty: '50', hundred: '100' }
const wordsOf = s => (s || '').toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').split(/\s+/).filter(Boolean)
  .map(w => NUM[w] || w.replace(/re(s?)$/, 'er$1'))
// loosely: one letter off, or the end of a longer word of his ("this placement" for "displacement")
const tail = (a, b) => a.length > 4 && b.length > a.length && b.endsWith(a)
const same = (a, b) => a === b || (a.length > 3 && b.length > 3 && distance(a, b) <= 1) || tail(a, b) || tail(b, a)

export function isEcho(heard, saying) {
  const h = wordsOf(heard); if (!h.length) return true            // nothing usable: not the student
  const s = wordsOf(saying)
  if (h.length === 1) return s.some(w => same(w, h[0]))
  let his = 0
  for (let i = 0; i + 1 < h.length; i++) {
    if (s.some((w, j) => j + 1 < s.length && same(w, h[i]) && same(s[j + 1], h[i + 1]))) his++
  }
  return his / (h.length - 1) >= 0.7
}

// Enough words to tell? One stray word ("the", "okay") is no reason to cut him off; a stop word always is.
export const STOP_Q = /^(stop|quiet|be quiet|shh+|enough)\b/i
export const decided = heard => STOP_Q.test(heard.trim()) || wordsOf(heard).length >= 3
