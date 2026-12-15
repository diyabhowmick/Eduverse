/* The Knowledge Universe renderer (spec section 7).

   The server sends a precomputed layout; this file only draws it and changes each star's look by the learner's state,
   so every learner sees the same geography. Canvas 2D with pre-rendered glow sprites: one drawImage per star, no
   per-frame gradients except for the few links that cross subjects. Kept outside React so a frame never re-renders
   components.

   Zoom levels by camera scale: universe < 0.55 <= galaxy < 1.25 <= constellation. Labels are placed by priority (lit
   before unlit, major before sub, recent before old) and never overlap; at most 60 at once. */

export const STATE = { unseen: -1, seen: 0, learning: 1, understood: 2, strong: 3, fading: 4 }
const LIT = new Set([2, 3, 4])
const RED = '#E0212F'
const LEVELS = { universe: 0.55, galaxy: 1.25 }
const CAP = { universe: 4, galaxy: 8, constellation: 999 }

const hex = h => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255] }
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`
const ease = t => t < 0 ? 0 : t > 1 ? 1 : 1 - Math.pow(1 - t, 3)
const clamp = (v, a, b) => Math.max(a, Math.min(b, v))

function glowSprite(rgb, size = 96) {
  const c = document.createElement('canvas'); c.width = c.height = size
  const g = c.getContext('2d'), r = size / 2
  const grd = g.createRadialGradient(r, r, 0, r, r, r)
  grd.addColorStop(0, rgba(rgb, 1)); grd.addColorStop(0.18, rgba(rgb, 0.55)); grd.addColorStop(0.45, rgba(rgb, 0.14)); grd.addColorStop(1, rgba(rgb, 0))
  g.fillStyle = grd; g.fillRect(0, 0, size, size)
  return c
}

function nebulaSprite(rgb, size = 256) {
  const c = document.createElement('canvas'); c.width = c.height = size
  const g = c.getContext('2d'), r = size / 2
  const grd = g.createRadialGradient(r, r, 0, r, r, r)
  grd.addColorStop(0, rgba(rgb, 0.55)); grd.addColorStop(0.4, rgba(rgb, 0.22)); grd.addColorStop(1, rgba(rgb, 0))
  g.fillStyle = grd; g.fillRect(0, 0, size, size)
  return c
}

function dustTile(size = 512, n = 260, seed = 7) {
  const c = document.createElement('canvas'); c.width = c.height = size
  const g = c.getContext('2d')
  let s = seed
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647
  for (let i = 0; i < n; i++) {
    const a = 0.08 + rnd() * 0.32, r = rnd() < 0.92 ? 0.6 : 1.1
    g.fillStyle = `rgba(220,226,240,${a})`
    g.beginPath(); g.arc(rnd() * size, rnd() * size, r, 0, Math.PI * 2); g.fill()
  }
  return c
}

export class Universe {
  constructor(canvas, { graph, onPick, reduced = false, font }) {
    this.cv = canvas; this.g = canvas.getContext('2d'); this.onPick = onPick; this.reduced = reduced
    this.font = font || 'Arial, sans-serif'
    this.cam = { x: 0, y: 0, s: 0.4 }; this.anim = null
    this.sel = null; this.here = null
    this.landings = []; this.landing = null
    this.t0 = performance.now(); this.dirty = true
    this.setGraph(graph)
    this.dust = dustTile()
    this._pointers = new Map(); this._bind()
    this.resize()
    this.fit(false)
    this._raf = requestAnimationFrame(t => this._frame(t))
  }

  // ---------------- data ----------------
  setGraph(graph) {
    this.graph = graph
    this.domains = graph.domains.map(d => ({ ...d, rgb: hex(d.colour) }))
    this.domById = Object.fromEntries(this.domains.map(d => [d.id, d]))
    this.areas = graph.areas.map(a => ({ ...a, dom: this.domById[a.d] }))
    this.areaById = Object.fromEntries(this.areas.map(a => [a.id, a]))
    this.stars = graph.concepts.map((c, i) => ({ ...c, i, area: this.areaById[c.a], dom: this.areaById[c.a]?.dom, st: -1, m: 0, lit: null, tw: (c.id * 2.399) % 6.28 }))
    this.starById = Object.fromEntries(this.stars.map(s => [s.id, s]))
    this.areaHasStars = new Set(this.stars.map(s => s.a))
    this.edges = graph.edges.map(([a, b, t, w], i) => {
      const A = this.starById[a], B = this.starById[b]
      return A && B ? { a: A, b: B, type: graph.edge_types[t], w, i, cross: A.dom !== B.dom } : null
    }).filter(Boolean)
    this.adj = new Map()
    for (const e of this.edges) {
      for (const s of [e.a, e.b]) { if (!this.adj.has(s.id)) this.adj.set(s.id, []); this.adj.get(s.id).push(e) }
    }
    for (const list of this.adj.values()) list.sort((x, y) => y.w - x.w)
    this.glow = Object.fromEntries(this.domains.map(d => [d.id, glowSprite(d.rgb)]))
    this.glowWhite = glowSprite([255, 255, 255])
    this.neb = Object.fromEntries(this.domains.map(d => [d.id, nebulaSprite(d.rgb)]))
    this._edgeCache = {}
    this.dirty = true
  }

  setStates(view) {
    for (const s of this.stars) { s.st = -1; s.m = 0; s.lit = null }
    for (const r of view.states || []) {
      const s = this.starById[r.id]
      if (s) { s.st = r.s; s.m = r.m; s.lit = r.lit }
    }
    this.here = view.here ? this.starById[view.here] : null
    this._edgeCache = {}
    this.dirty = true
  }

  litCount(domId) { return this.stars.filter(s => (domId == null || s.dom?.id === domId) && (s.st === 2 || s.st === 3)).length }

  // ---------------- camera ----------------
  resize() {
    const r = this.cv.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1)
    this.w = r.width; this.h = r.height; this.dpr = dpr
    this.cv.width = Math.round(r.width * dpr); this.cv.height = Math.round(r.height * dpr)
    this.dirty = true
  }

  bounds(list) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const p of list) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y) }
    return { x0, y0, x1, y1 }
  }

  fit(animate = true) {
    const b = this.bounds([...this.domains, ...this.stars])
    const pad = 160
    const s = Math.min(this.w / (b.x1 - b.x0 + pad * 2), this.h / (b.y1 - b.y0 + pad * 2))
    this.flyTo((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, clamp(s, 0.12, 3), animate)
  }

  focusDomain(id) {
    const d = this.domById[id]; if (!d) return
    const pts = [d, ...this.areas.filter(a => a.d === id)]
    const b = this.bounds(pts), pad = 170
    const s = Math.min(this.w / (b.x1 - b.x0 + pad * 2), this.h / (b.y1 - b.y0 + pad * 2))
    this.flyTo((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, clamp(s, LEVELS.universe + 0.05, 1.2))
  }

  focusStar(id, scale = 1.7) {
    const s = this.starById[id]; if (!s) return
    this.flyTo(s.x, s.y, Math.max(this.cam.s, scale))
  }

  flyTo(x, y, s, animate = true) {
    if (!animate || this.reduced) { this.cam = { x, y, s }; this.anim = null; this.dirty = true; return }
    this.anim = { from: { ...this.cam }, to: { x, y, s }, t0: performance.now(), d: 700 }
  }

  zoomAt(f, sx = this.w / 2, sy = this.h / 2) {
    const before = this.toWorld(sx, sy)
    this.cam.s = clamp(this.cam.s * f, 0.12, 4)
    const after = this.toWorld(sx, sy)
    this.cam.x += before.x - after.x; this.cam.y += before.y - after.y
    this.anim = null; this.dirty = true
  }

  level() { return this.cam.s < LEVELS.universe ? 'universe' : this.cam.s < LEVELS.galaxy ? 'galaxy' : 'constellation' }

  toScreen(x, y, z = 0) {
    const par = z * 0.04
    return { x: (x - this.cam.x * (1 + par)) * this.cam.s + this.w / 2, y: (y - this.cam.y * (1 + par)) * this.cam.s + this.h / 2 }
  }

  toWorld(sx, sy) { return { x: (sx - this.w / 2) / this.cam.s + this.cam.x, y: (sy - this.h / 2) / this.cam.s + this.cam.y } }

  // ---------------- input ----------------
  _bind() {
    const cv = this.cv
    this._on = {
      down: e => { cv.setPointerCapture?.(e.pointerId); this._pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY, x0: e.offsetX, y0: e.offsetY, t: performance.now() }) },
      move: e => {
        const p = this._pointers.get(e.pointerId)
        if (!p) { this.hover = this.pick(e.offsetX, e.offsetY); cv.style.cursor = this.hover ? 'pointer' : 'grab'; return }
        if (this._pointers.size === 2) {
          const [a, b] = [...this._pointers.values()]
          const d0 = Math.hypot(a.x - b.x, a.y - b.y)
          p.x = e.offsetX; p.y = e.offsetY
          const [a2, b2] = [...this._pointers.values()]
          const d1 = Math.hypot(a2.x - b2.x, a2.y - b2.y)
          if (d0 > 0) this.zoomAt(d1 / d0, (a2.x + b2.x) / 2, (a2.y + b2.y) / 2)
          return
        }
        this.cam.x -= (e.offsetX - p.x) / this.cam.s; this.cam.y -= (e.offsetY - p.y) / this.cam.s
        p.x = e.offsetX; p.y = e.offsetY; this.anim = null; this.dirty = true
      },
      up: e => {
        const p = this._pointers.get(e.pointerId); this._pointers.delete(e.pointerId)
        if (p && Math.hypot(e.offsetX - p.x0, e.offsetY - p.y0) < 6 && performance.now() - p.t < 500) {
          const s = this.pick(e.offsetX, e.offsetY)
          this.select(s ? s.id : null)
          this.onPick?.(s ? s.id : null)
        }
      },
      wheel: e => { e.preventDefault(); this.zoomAt(Math.exp(-e.deltaY * 0.0015), e.offsetX, e.offsetY) },
      dbl: e => this.zoomAt(1.8, e.offsetX, e.offsetY),
      resize: () => this.resize(),
      vis: () => { if (!document.hidden) this.dirty = true },
    }
    cv.addEventListener('pointerdown', this._on.down); cv.addEventListener('pointermove', this._on.move)
    cv.addEventListener('pointerup', this._on.up); cv.addEventListener('pointercancel', this._on.up)
    cv.addEventListener('wheel', this._on.wheel, { passive: false }); cv.addEventListener('dblclick', this._on.dbl)
    this._ro = new ResizeObserver(this._on.resize); this._ro.observe(cv)
    document.addEventListener('visibilitychange', this._on.vis)
  }

  destroy() {
    cancelAnimationFrame(this._raf); this._ro?.disconnect()
    const cv = this.cv
    cv.removeEventListener('pointerdown', this._on.down); cv.removeEventListener('pointermove', this._on.move)
    cv.removeEventListener('pointerup', this._on.up); cv.removeEventListener('pointercancel', this._on.up)
    cv.removeEventListener('wheel', this._on.wheel); cv.removeEventListener('dblclick', this._on.dbl)
    document.removeEventListener('visibilitychange', this._on.vis)
  }

  select(id) { this.sel = id ? this.starById[id] : null; this.dirty = true }

  pick(sx, sy) {
    let best = null, bd = 18 * 18
    const lvl = this.level()
    for (const s of this.stars) {
      if (lvl === 'universe' && s.st < 0 && s.t !== 1) continue
      const p = this.toScreen(s.x, s.y, s.z)
      const d = (p.x - sx) ** 2 + (p.y - sy) ** 2
      if (d < bd) { bd = d; best = s }
    }
    return best
  }

  // ---------------- landing animation ----------------
  playLandings(list) {
    if (this.reduced) return
    this.landings.push(...list.map(x => ({ ...x, star: this.starById[x.id] })).filter(x => x.star))
  }

  // ---------------- drawing ----------------
  visibleEdges(level) {
    if (this._edgeCache[level]) return this._edgeCache[level]
    const keep = new Set(), cap = CAP[level]
    for (const [id, list] of this.adj) {
      let n = 0
      for (const e of list) {
        if (e.a.st < 0 || e.b.st < 0) continue          // a link shows only when both ends are at least seen
        if (e.cross && e.w > 0.6) { keep.add(e); continue }
        if (n < cap) { keep.add(e); n++ }
      }
    }
    return (this._edgeCache[level] = [...keep])
  }

  _frame(now) {
    this._raf = requestAnimationFrame(t => this._frame(t))
    if (document.hidden) return
    if (this.anim) {
      const k = ease((now - this.anim.t0) / this.anim.d), f = this.anim.from, to = this.anim.to
      const s = Math.exp(Math.log(f.s) + (Math.log(to.s) - Math.log(f.s)) * k)
      this.cam = { x: f.x + (to.x - f.x) * k, y: f.y + (to.y - f.y) * k, s }
      if (k >= 1) this.anim = null
    }
    if (!this.landing && this.landings.length) {
      this.landing = { ...this.landings.shift(), t0: now }
      const L = this.landing
      L.links = (this.adj.get(L.star.id) || []).map(e => e.a === L.star ? e.b : e.a).filter(o => LIT.has(o.st) && (!o.lit || !L.star.lit || o.lit <= L.star.lit))
      const q = this.toScreen(L.star.x, L.star.y, L.star.z)    // keep the view; pan only if the star is off screen
      if (q.x < 60 || q.y < 60 || q.x > this.w - 60 || q.y > this.h - 60) this.flyTo(L.star.x, L.star.y, this.cam.s)
    }
    this.draw(now)
  }

  draw(now) {
    const g = this.g, w = this.w, h = this.h, t = (now - this.t0) / 1000, lvl = this.level(), S = this.cam.s
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    // space
    g.fillStyle = '#05060A'; g.fillRect(0, 0, w, h)
    // dust, with a slow parallax
    const tile = 512, ox = -((this.cam.x * S * 0.12) % tile) - tile, oy = -((this.cam.y * S * 0.12) % tile) - tile
    for (let x = ox; x < w; x += tile) for (let y = oy; y < h; y += tile) g.drawImage(this.dust, x, y)
    // galaxy nebulas, constellation clouds as the camera comes in
    g.globalCompositeOperation = 'lighter'
    for (const d of this.domains) {
      const p = this.toScreen(d.x, d.y), r = 520 * S
      g.globalAlpha = 0.16; g.drawImage(this.neb[d.id], p.x - r, p.y - r, r * 2, r * 2)
    }
    if (lvl !== 'universe') {
      for (const a of this.areas) {
        const p = this.toScreen(a.x, a.y), r = 150 * S
        if (p.x < -r || p.y < -r || p.x > w + r || p.y > h + r) continue
        g.globalAlpha = 0.09; g.drawImage(this.neb[a.d], p.x - r, p.y - r, r * 2, r * 2)
      }
    }
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'

    // links: straight; one subject's colour, or the two colours blended along a cross-subject link
    const L = this.landing, Lk = L ? (now - L.t0) / 1000 : 0
    const edges = this.visibleEdges(lvl)
    g.lineCap = 'round'
    for (const e of edges) {
      if (L && (e.a === L.star || e.b === L.star) && Lk < 1.1) continue   // drawn by the landing below
      const A = this.toScreen(e.a.x, e.a.y, e.a.z), B = this.toScreen(e.b.x, e.b.y, e.b.z)
      if ((A.x < 0 && B.x < 0) || (A.y < 0 && B.y < 0) || (A.x > w && B.x > w) || (A.y > h && B.y > h)) continue
      const both = LIT.has(e.a.st) && LIT.has(e.b.st), fade = e.a.st === 4 || e.b.st === 4
      const al = both ? (fade ? 0.32 : 0.55) : 0.16
      if (e.cross) {
        const gr = g.createLinearGradient(A.x, A.y, B.x, B.y)
        gr.addColorStop(0, rgba(e.a.dom.rgb, al)); gr.addColorStop(1, rgba(e.b.dom.rgb, al))
        g.strokeStyle = gr
      } else g.strokeStyle = rgba(e.a.dom.rgb, al)
      g.lineWidth = both ? 1.4 : 0.8
      g.beginPath(); g.moveTo(A.x, A.y); g.lineTo(B.x, B.y); g.stroke()
      if (both && !this.reduced) {        // a faint light travelling along a lit link
        const k = ((t * 0.12 + e.i * 0.37) % 1)
        const x = A.x + (B.x - A.x) * k, y = A.y + (B.y - A.y) * k
        g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.55
        g.drawImage(this.glowWhite, x - 4, y - 4, 8, 8)
        g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'
      }
    }

    // stars
    const zoomR = clamp(Math.sqrt(S / 0.6), 0.7, 2.4)
    g.globalCompositeOperation = 'lighter'
    for (const s of this.stars) {
      const p = this.toScreen(s.x, s.y, s.z)
      if (p.x < -40 || p.y < -40 || p.x > w + 40 || p.y > h + 40) continue
      if (L && L.star === s && Lk < 0.5) continue
      const major = s.t === 1, base = (major ? 3.5 : 2.3) * zoomR
      const tw = this.reduced ? 1 : 0.9 + 0.1 * Math.sin(t * 1.3 + s.tw)
      const sp = this.glow[s.dom.id]
      let glowR = 0, glowA = 0, coreR = 0, coreA = 0
      switch (s.st) {
        case -1: coreR = base * 0.45; coreA = lvl === 'universe' ? 0.12 : 0.2; break
        case 0: coreR = base * 0.55; coreA = 0.45; glowR = base * 2.5; glowA = 0.18; break
        case 1: glowR = base * 4.5; glowA = 0.5 * tw; coreR = base * 0.5; coreA = 0.55; break
        case 2: glowR = base * 7; glowA = 0.9 * tw; coreR = base; coreA = 1; break
        case 3: glowR = base * 10; glowA = 1 * tw; coreR = base * 1.25; coreA = 1; break
        case 4: glowR = base * 3.6; glowA = 0.38 * tw; coreR = base * 0.75; coreA = 0.55; break
      }
      if (glowR) { g.globalAlpha = glowA; g.drawImage(sp, p.x - glowR, p.y - glowR, glowR * 2, glowR * 2) }
      if (s.st === 3) { g.globalAlpha = 0.25 * tw; g.drawImage(this.glowWhite, p.x - glowR * 0.7, p.y - glowR * 0.7, glowR * 1.4, glowR * 1.4) }
      g.globalAlpha = coreA
      g.fillStyle = s.st >= 2 ? '#FFFFFF' : rgba(s.dom.rgb, 1)
      g.beginPath(); g.arc(p.x, p.y, coreR, 0, Math.PI * 2); g.fill()
    }
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'

    // the landing: the star flares, then each link to an already lit star draws out from the old star with a spark
    if (L) this._drawLanding(L, Lk, zoomR)

    // You are here, and the selected star
    if (this.here) {
      const p = this.toScreen(this.here.x, this.here.y, this.here.z), pulse = this.reduced ? 0 : (t % 2) / 2
      g.strokeStyle = RED; g.lineWidth = 2; g.globalAlpha = 1
      g.beginPath(); g.arc(p.x, p.y, 9 * zoomR, 0, Math.PI * 2); g.stroke()
      if (!this.reduced) { g.globalAlpha = 1 - pulse; g.beginPath(); g.arc(p.x, p.y, (9 + 14 * pulse) * zoomR, 0, Math.PI * 2); g.stroke() }
      g.globalAlpha = 1
    }
    if (this.sel) {
      const p = this.toScreen(this.sel.x, this.sel.y, this.sel.z)
      g.strokeStyle = 'rgba(255,255,255,.9)'; g.lineWidth = 1.5
      g.setLineDash([3, 3]); g.beginPath(); g.arc(p.x, p.y, 13 * zoomR, 0, Math.PI * 2); g.stroke(); g.setLineDash([])
    }
    this._labels(lvl)
  }

  _drawLanding(L, k, zoomR) {
    const g = this.g, s = L.star, p = this.toScreen(s.x, s.y, s.z), sp = this.glow[s.dom.id]
    g.globalCompositeOperation = 'lighter'
    if (k < 0.6) {                                    // flare
      const f = ease(k / 0.5), r = (4 + 40 * f) * zoomR
      g.globalAlpha = 1 - k / 0.6
      g.drawImage(this.glowWhite, p.x - r, p.y - r, r * 2, r * 2)
      g.drawImage(sp, p.x - r * 1.4, p.y - r * 1.4, r * 2.8, r * 2.8)
    }
    const d0 = 0.4
    for (const o of L.links) {
      const q = this.toScreen(o.x, o.y, o.z), f = ease((k - d0) / 0.6)
      if (f <= 0) continue
      const x = q.x + (p.x - q.x) * f, y = q.y + (p.y - q.y) * f
      const glow = k > d0 + 0.6 ? Math.max(0, 1 - (k - d0 - 0.6) / 1.2) : 1
      const gr = g.createLinearGradient(q.x, q.y, p.x, p.y)
      gr.addColorStop(0, rgba(o.dom.rgb, 0.9)); gr.addColorStop(1, rgba(s.dom.rgb, 0.9))
      g.globalAlpha = 0.55 + 0.45 * glow; g.strokeStyle = gr; g.lineWidth = 1.4 + 2 * glow
      g.beginPath(); g.moveTo(q.x, q.y); g.lineTo(x, y); g.stroke()
      if (f < 1) { g.globalAlpha = 1; g.drawImage(this.glowWhite, x - 9, y - 9, 18, 18) }
    }
    g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'
    if (k > 2.4) this.landing = null
  }

  _labels(lvl) {
    const g = this.g, w = this.w, h = this.h, boxes = []
    const fits = (x, y, bw, bh) => {
      if (x < 4 || y < 4 || x + bw > w - 4 || y + bh > h - 4) return false
      for (const b of boxes) if (x < b[0] + b[2] && x + bw > b[0] && y < b[1] + b[3] && y + bh > b[1]) return false
      boxes.push([x, y, bw, bh]); return true
    }
    g.textBaseline = 'middle'
    // galaxy names in the universe view, constellation names further in
    if (lvl === 'universe') {
      g.font = `600 ${clamp(15 * Math.sqrt(this.cam.s / 0.35), 12, 20)}px ${this.font}`
      for (const d of this.domains) {
        const p = this.toScreen(d.x, d.y), lit = this.litCount(d.id)
        const text = d.name.toUpperCase(), tw = g.measureText(text).width
        const y = p.y - 400 * this.cam.s - 10
        if (fits(p.x - tw / 2, y - 10, tw, 20)) {
          g.fillStyle = rgba(d.rgb, 0.92); g.textAlign = 'center'; g.fillText(text, p.x, y)
          if (lit) { g.font = `500 11px ${this.font}`; g.fillStyle = 'rgba(230,233,240,.6)'; g.fillText(`${lit} lit`, p.x, y + 16); g.font = `600 ${clamp(15 * Math.sqrt(this.cam.s / 0.35), 12, 20)}px ${this.font}` }
        }
      }
    } else {
      g.font = `600 11px ${this.font}`; g.textAlign = 'center'
      for (const a of this.areas) {
        if (!this.areaHasStars.has(a.id)) continue
        const p = this.toScreen(a.x, a.y), text = a.name.toUpperCase(), tw = g.measureText(text).width + 10
        const y = p.y - 128 * this.cam.s
        if (fits(p.x - tw / 2, y - 8, tw, 16)) { g.fillStyle = rgba(a.dom.rgb, 0.62); g.fillText(text, p.x, y) }
      }
    }
    if (this.here) {
      const p = this.toScreen(this.here.x, this.here.y, this.here.z)
      g.font = `700 10px ${this.font}`; g.textAlign = 'center'
      const text = 'YOU ARE HERE', tw = g.measureText(text).width + 12
      boxes.push([p.x - tw / 2, p.y - 34, tw, 16])   // the pin always shows, whatever it covers
      g.fillStyle = RED; g.beginPath()
      if (g.roundRect) g.roundRect(p.x - tw / 2, p.y - 34, tw, 16, 8); else g.rect(p.x - tw / 2, p.y - 34, tw, 16)
      g.fill(); g.fillStyle = '#fff'; g.fillText(text, p.x, p.y - 26)
    }
    g.textBaseline = 'middle'
    // star names, by priority
    const pri = s => (LIT.has(s.st) ? 0 : s.st >= 0 ? 2 : 4) + (s.t === 1 ? 0 : 1)
    const want = this.stars.filter(s => lvl === 'constellation' ? true : lvl === 'galaxy' ? s.st >= 0 : (LIT.has(s.st) && s.t === 1))
      .sort((a, b) => pri(a) - pri(b) || (b.lit || '').localeCompare(a.lit || ''))
    let n = 0
    g.textAlign = 'left'
    const zoomR = clamp(Math.sqrt(this.cam.s / 0.6), 0.7, 2.4)
    for (const s of want) {
      if (n >= 60) break
      const p = this.toScreen(s.x, s.y, s.z)
      const size = s.t === 1 ? 12.5 : 11.5
      g.font = `${LIT.has(s.st) ? 600 : 500} ${size}px ${this.font}`
      const tw = g.measureText(s.n).width, x = p.x + 8 * zoomR, y = p.y
      if (!fits(x - 2, y - 8, tw + 4, 16)) continue
      g.fillStyle = LIT.has(s.st) ? (s.st === 4 ? 'rgba(235,237,243,.62)' : 'rgba(245,247,250,.95)') : s.st >= 0 ? 'rgba(220,224,232,.62)' : 'rgba(200,205,215,.38)'
      g.fillText(s.n, x, y); n++
    }
  }
}
