import { Icon } from '../../ui'

/* Key points (recaps.py) in the reader's side panel: written from the book's own sections, checked by the gate and
   approved by a reviewer. Opened from the button beside the words, the way a word opens its explanation: in Page view
   the sections printed on the page in view, in Reading view the topic being read. Each section keeps its own heading:
   a page that ends one topic and starts the next would muddle both if run together. */

// About how long the points take to read, at a careful student's 130 words a minute: whether to tap is a question of
// time, which a bullet count does not answer.
export const pointsMinutes = p => Math.max(1, Math.round(p.items.reduce((n, r) => n + r.bullets.join(' ').split(/\s+/).length, 0) / 130))

// The points as one Notebook note: the heading of each section, then its points.
export const pointsText = p => [`Key points · ${p.mode === 'page' ? 'Page ' + p.page : 'This topic'}`,
  ...p.items.flatMap(r => ['', [r.number, r.title].filter(Boolean).join(' '), ...r.bullets.map(b => '• ' + b)])].join('\n')

export function KeyPoints({ p, saved, busy, onSave }) {
  return <div className="kp">
    <p className="kp-free"><Icon n="check" s={14} />Written ahead from your book and checked by a reviewer. Always free: these use none of your AI credits.</p>
    {p.items.map(r => <section key={r.id} className="kp-group"><h3>{[r.number, r.title].filter(Boolean).join(' ')}</h3>
      <ul>{r.bullets.map((b, i) => <li key={i}>{b}</li>)}</ul></section>)}
    <button type="button" className="btn kp-save" disabled={saved || busy} onClick={onSave}>
      <Icon n={saved ? 'check' : 'bookmark'} s={16} />{saved ? 'Saved to your Notebook' : 'Save these'}</button>
  </div>
}
