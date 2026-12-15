/* The Knowledge Universe in 3D (WebGL through three.js). Same interface as engine.js, the Canvas 2D fallback.

   Geography comes from the server's pinned layout, so every learner sees the same universe: each galaxy is a disc
   around its anchor, tilted by a fixed angle derived from its key, and its stars keep their server positions inside
   the disc. Only the look of each star changes with the learner's state.

   Draw calls: background stars, galaxy dust, nebula sprites, links, flowing light, stars, and the landing effect.
   Star glow is done in the star shader (additive points), so there is no post-processing pass to cost a phone.
   Labels are a pooled HTML overlay, placed by priority and never overlapping. */
import * as THREE from 'three'

const RED = '#E0212F'
const LIT = new Set([2, 3, 4])
const CAP = { universe: 3, galaxy: 8, constellation: 999 }

const hash = s => { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619) } return (h >>> 0) / 4294967295 }
const ease = t => t < 0 ? 0 : t > 1 ? 1 : 1 - Math.pow(1 - t, 3)
const clamp = (v, a, b) => Math.max(a, Math.min(b, v))

function radialTexture(stops, size = 128) {
  const c = document.createElement('canvas'); c.width = c.height = size
  const g = c.getContext('2d'), r = size / 2, grd = g.createRadialGradient(r, r, 0, r, r, r)
  for (const [o, col] of stops) grd.addColorStop(o, col)
  g.fillStyle = grd; g.fillRect(0, 0, size, size)
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace
  return t
}

function ringTexture(col, size = 128) {
  const c = document.createElement('canvas'); c.width = c.height = size
  const g = c.getContext('2d'); g.strokeStyle = col; g.lineWidth = size * 0.06
  g.beginPath(); g.arc(size / 2, size / 2, size * 0.4, 0, Math.PI * 2); g.stroke()
  return new THREE.CanvasTexture(c)
}

const STAR_VS = `
  attribute vec3 color; attribute float size; attribute float bright; attribute float core; attribute float seed;
  uniform float uTime; uniform float uScale; uniform float uTwinkle;
  varying vec3 vColor; varying float vBright; varying float vCore;
  void main(){
    vColor = color; vBright = bright * (1.0 - uTwinkle * 0.12 + uTwinkle * 0.12 * sin(uTime * 1.4 + seed * 6.283));
    vCore = core;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = clamp(size * uScale / -mv.z, 2.5 + bright * 9.0, 130.0);
    gl_Position = projectionMatrix * mv;
  }`
const STAR_FS = `
  varying vec3 vColor; varying float vBright; varying float vCore;
  void main(){
    vec2 p = gl_PointCoord - 0.5; float d = length(p) * 2.0;
    if (d > 1.0) discard;
    float halo = exp(-d * d * 7.0) * 0.85 + exp(-d * 3.2) * 0.25;
    float c = smoothstep(vCore, vCore * 0.35, d) * step(0.001, vCore);
    vec3 col = vColor * halo + vec3(1.0) * c;
    gl_FragColor = vec4(col * vBright, 1.0);
  }`

const DUST_VS = `
  attribute vec3 color; attribute float size; uniform float uScale; varying vec3 vColor;
  void main(){ vColor = color; vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = clamp(size * uScale / -mv.z, 1.0, 9.0); gl_Position = projectionMatrix * mv; }`
const DUST_FS = `varying vec3 vColor; void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; if (d > 1.0) discard;
  gl_FragColor = vec4(vColor * (1.0 - d) , 1.0); }`

const FLOW_VS = `
  attribute vec3 a; attribute vec3 b; attribute float off; attribute vec3 color; uniform float uTime; uniform float uScale;
  varying vec3 vColor;
  void main(){ float k = fract(uTime * 0.09 + off); vColor = color * sin(k * 3.14159);
    vec4 mv = modelViewMatrix * vec4(mix(a, b, k), 1.0); gl_PointSize = clamp(16.0 * uScale / -mv.z, 2.0, 12.0); gl_Position = projectionMatrix * mv; }`
const FLOW_FS = `varying vec3 vColor; void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; if (d > 1.0) discard;
  gl_FragColor = vec4(vColor * exp(-d * d * 5.0), 1.0); }`

export class Universe3D {
  static supported() {
    try { const c = document.createElement('canvas'); return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl'))) } catch { return false }
  }

  constructor(canvas, { graph, onPick, reduced = false, font }) {
    this.cv = canvas; this.onPick = onPick; this.reduced = reduced; this.font = font || 'Arial, sans-serif'
    this.host = canvas.parentElement
    // A sharp screen (2x) needs no smoothing of edges, and smoothing costs a slow graphics chip the most.
    this.prMax = Math.min(2, window.devicePixelRatio || 1); this.pr = this.prMax; this.prBase = this.prMax
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: this.prMax < 1.5, alpha: false, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(this.pr)
    this.perf = { n: 0, sum: 0, last: 0, cut: -1e9, drawn: 0 }
    this.renderer.setClearColor(0x04050a, 1)
    this.scene = new THREE.Scene()
    this.scene.fog = new THREE.FogExp2(0x04050a, 0.00011)
    this.camera = new THREE.PerspectiveCamera(50, 1, 10, 40000)
    this.orbit = { target: new THREE.Vector3(), r: 4200, theta: 0.0, phi: 0.82 }
    this.fly = null; this.idleAt = performance.now(); this.t0 = performance.now()
    this.sel = null; this.here = null; this.landings = []; this.landing = null
    this.labels = document.createElement('div'); this.labels.className = 'uv-labels'; this.host.appendChild(this.labels)
    this.pool = []
    this.setGraph(graph)
    this._bind(); this.resize(); this.fit(false)
    this._raf = requestAnimationFrame(t => this._frame(t))
  }

  // ---------------- geography ----------------
  setGraph(graph) {
    this.graph = graph
    const doms = graph.domains.map(d => {
      // each galaxy is a disc lying nearly flat, with a gentle fixed tilt from its key, so it faces the viewer
      const tx = (hash(d.key + 'x') - 0.5) * 0.55, tz = (hash(d.key + 'z') - 0.5) * 0.55
      const lift = d.key === 'life' ? 300 : (hash(d.key + 'y') - 0.5) * 360
      const m = new THREE.Matrix4().makeRotationX(tx).premultiply(new THREE.Matrix4().makeRotationZ(tz))
      return { ...d, col: new THREE.Color(d.colour), anchor: new THREE.Vector3(d.x, lift, d.y), m }
    })
    this.domains = doms
    this.domById = Object.fromEntries(doms.map(d => [d.id, d]))
    const place = (dom, x, y, z = 0) => {     // a point of the server layout, inside its galaxy's tilted disc
      const v = new THREE.Vector3(x - dom.x, z, y - dom.y).applyMatrix4(dom.m)
      return v.add(dom.anchor)
    }
    this.place = place
    this.areas = graph.areas.map(a => { const dom = this.domById[a.d]; return { ...a, dom, pos: place(dom, a.x, a.y) } })
    this.areaById = Object.fromEntries(this.areas.map(a => [a.id, a]))
    this.stars = graph.concepts.map((c, i) => {
      const area = this.areaById[c.a], dom = area?.dom
      return { ...c, i, area, dom, pos: place(dom, c.x, c.y, (c.z || 0) * 40), st: -1, m: 0, lit: null }
    }).filter(s => s.dom)
    this.starById = Object.fromEntries(this.stars.map(s => [s.id, s]))
    this.areaHasStars = new Set(this.stars.map(s => s.a))
    this.edges = graph.edges.map(([a, b, t, w], i) => {
      const A = this.starById[a], B = this.starById[b]
      return A && B ? { a: A, b: B, type: graph.edge_types[t], w, i, cross: A.dom !== B.dom } : null
    }).filter(Boolean)
    this.adj = new Map()
    for (const e of this.edges) for (const s of [e.a, e.b]) { if (!this.adj.has(s.id)) this.adj.set(s.id, []); this.adj.get(s.id).push(e) }
    for (const l of this.adj.values()) l.sort((x, y) => y.w - x.w)
    this._buildStatic()
    this._buildStars()
    this._edgeKey = null
  }

  _buildStatic() {
    const S = this.scene
    // far star field
    {
      const n = 3500, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n)
      for (let i = 0; i < n; i++) {
        const u = hash(i + 'u'), v = hash(i + 'v'), r = 9000 + hash(i + 'r') * 9000
        const th = u * Math.PI * 2, ph = Math.acos(2 * v - 1)
        pos.set([r * Math.sin(ph) * Math.cos(th), r * Math.cos(ph), r * Math.sin(ph) * Math.sin(th)], i * 3)
        const w = 0.35 + hash(i + 'w') * 0.5; col.set([w * 0.9, w * 0.93, w], i * 3); size[i] = 30 + hash(i + 's') * 60
      }
      this.bg = this._points(pos, col, size, DUST_VS, DUST_FS)
      S.add(this.bg)
    }
    // each galaxy: a two-armed spiral of dust in its disc, and a soft nebula
    {
      const per = 1300, n = per * this.domains.length, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n)
      let k = 0
      for (const d of this.domains) {
        const busy = this.stars.some(s => s.dom === d)
        for (let i = 0; i < per; i++, k++) {
          const arm = i % 2, t = hash(d.key + i + 't'), rr = 30 + Math.pow(t, 0.85) * 380 + (hash(d.key + i + 'q') - 0.5) * 70
          const ang = arm * Math.PI + t * 3.6 + (hash(d.key + i + 'j') - 0.5) * 1.7
          const x = d.x + Math.cos(ang) * rr, y = d.y + Math.sin(ang) * rr, z = (hash(d.key + i + 'h') - 0.5) * 26 * (1 - t)
          const p = this.place(d, x, y, z); pos.set([p.x, p.y, p.z], k * 3)
          const glow = (busy ? 0.26 : 0.16) * (0.35 + 0.65 * (1 - t)) * (0.4 + hash(d.key + i + 'b'))
          const c = d.col.clone().lerp(new THREE.Color(1, 1, 1), 0.25 + 0.5 * (1 - t))
          col.set([c.r * glow, c.g * glow, c.b * glow], k * 3); size[k] = 14 + hash(d.key + i + 'z') * 22
        }
      }
      this.dust = this._points(pos, col, size, DUST_VS, DUST_FS)
      S.add(this.dust)
    }
    this.nebTex = radialTexture([[0, 'rgba(255,255,255,0.55)'], [0.3, 'rgba(255,255,255,0.18)'], [1, 'rgba(255,255,255,0)']])
    this.nebulas = new THREE.Group()
    for (const d of this.domains) {
      const m = new THREE.SpriteMaterial({ map: this.nebTex, color: d.col, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false })
      const sp = new THREE.Sprite(m); sp.position.copy(d.anchor); sp.scale.setScalar(1100); this.nebulas.add(sp)
      const core = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.nebTex, color: new THREE.Color(1, 1, 1).lerp(d.col, 0.5), transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false }))
      core.position.copy(d.anchor); core.scale.setScalar(260); this.nebulas.add(core)
    }
    for (const a of this.areas) {
      if (!this.areaHasStars.has(a.id)) continue
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.nebTex, color: a.dom.col, transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false }))
      sp.position.copy(a.pos); sp.scale.setScalar(380); this.nebulas.add(sp)
    }
    S.add(this.nebulas)
    // links, flowing light, You are here and the selection ring
    this.links = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }))
    S.add(this.links)
    this.flowMat = new THREE.ShaderMaterial({ uniforms: { uTime: { value: 0 }, uScale: { value: 1 } }, vertexShader: FLOW_VS, fragmentShader: FLOW_FS, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })
    this.flow = new THREE.Points(new THREE.BufferGeometry(), this.flowMat); S.add(this.flow)
    this.hereRing = new THREE.Sprite(new THREE.SpriteMaterial({ map: ringTexture(RED), transparent: true, depthTest: false, sizeAttenuation: false }))
    this.hereRing.scale.setScalar(0.05); this.hereRing.visible = false; this.hereRing.renderOrder = 10; S.add(this.hereRing)
    this.hereGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.nebTex, color: new THREE.Color(RED), transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false }))
    this.hereGlow.visible = false; S.add(this.hereGlow)
    this.selRing = new THREE.Sprite(new THREE.SpriteMaterial({ map: ringTexture('rgba(255,255,255,0.9)'), transparent: true, depthTest: false, sizeAttenuation: false }))
    this.selRing.scale.setScalar(0.06); this.selRing.visible = false; this.selRing.renderOrder = 11; S.add(this.selRing)
    // the landing: a flare sprite and growing link lines
    this.flare = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.nebTex, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }))
    S.add(this.flare)
    this.landLines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }))
    S.add(this.landLines)
  }

  _points(pos, col, size, vs, fs) {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('size', new THREE.BufferAttribute(size, 1))
    const m = new THREE.ShaderMaterial({ uniforms: { uScale: { value: 1 } }, vertexShader: vs, fragmentShader: fs, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })
    return new THREE.Points(g, m)
  }

  _buildStars() {
    const n = this.stars.length, g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.stars.flatMap(s => [s.pos.x, s.pos.y, s.pos.z])), 3))
    for (const [name, k] of [['color', 3], ['size', 1], ['bright', 1], ['core', 1], ['seed', 1]]) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(n * k), k))
    this.stars.forEach((s, i) => { g.attributes.seed.array[i] = hash(s.id) })
    this.starMat = new THREE.ShaderMaterial({ uniforms: { uTime: { value: 0 }, uScale: { value: 1 }, uTwinkle: { value: this.reduced ? 0 : 1 } },
      vertexShader: STAR_VS, fragmentShader: STAR_FS, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })
    if (this.starPts) this.scene.remove(this.starPts)
    this.starPts = new THREE.Points(g, this.starMat); this.starPts.renderOrder = 5; this.scene.add(this.starPts)
    this._paintStars()
  }

  // how each state looks: [size, brightness, core]
  _look(s) {
    const major = s.t === 1, k = major ? 1.35 : 1
    switch (s.st) {
      case 2: return [95 * k, 1.05, 0.2]
      case 3: return [135 * k, 1.3, 0.2]
      case 4: return [60 * k, 0.55, 0.14]
      case 1: return [64 * k, 0.6, 0]
      case 0: return [38 * k, 0.45, 0]
      default: return [26 * k, 0.28, 0]
    }
  }

  _paintStars(hide = null) {
    const g = this.starPts.geometry, white = new THREE.Color(1, 1, 1)
    this.stars.forEach((s, i) => {
      const [size, bright, core] = this._look(s)
      const c = s.st >= 2 && s.st !== 4 ? s.dom.col.clone().lerp(white, 0.25) : s.dom.col
      g.attributes.color.array.set([c.r, c.g, c.b], i * 3)
      g.attributes.size.array[i] = s === hide ? 0 : size
      g.attributes.bright.array[i] = bright
      g.attributes.core.array[i] = core
    })
    for (const k of ['color', 'size', 'bright', 'core']) g.attributes[k].needsUpdate = true
  }

  setStates(view) {
    for (const s of this.stars) { s.st = -1; s.m = 0; s.lit = null }
    for (const r of view.states || []) { const s = this.starById[r.id]; if (s) { s.st = r.s; s.m = r.m; s.lit = r.lit } }
    this.here = view.here ? this.starById[view.here] : null
    this._paintStars(); this._edgeKey = null
  }

  litCount(domId) { return this.stars.filter(s => (domId == null || s.dom.id === domId) && (s.st === 2 || s.st === 3)).length }

  // ---------------- links ----------------
  level() { return this.orbit.r > 2600 ? 'universe' : this.orbit.r > 1100 ? 'galaxy' : 'constellation' }

  _buildEdges(level) {
    const key = level + ':' + (this.landing ? this.landing.star.id : '')
    if (key === this._edgeKey) return
    this._edgeKey = key
    const keep = new Set(), cap = CAP[level]
    for (const list of this.adj.values()) {
      let n = 0
      for (const e of list) {
        if (e.a.st < 0 || e.b.st < 0) continue
        if (e.cross && e.w > 0.6) { keep.add(e); continue }
        if (n < cap) { keep.add(e); n++ }
      }
    }
    const pos = [], col = [], fa = [], fb = [], fo = [], fc = []
    for (const e of keep) {
      if (this.landing && (e.a === this.landing.star || e.b === this.landing.star)) continue
      const both = LIT.has(e.a.st) && LIT.has(e.b.st), fade = e.a.st === 4 || e.b.st === 4
      const k = both ? (fade ? 0.35 : 0.75) : 0.16
      pos.push(e.a.pos.x, e.a.pos.y, e.a.pos.z, e.b.pos.x, e.b.pos.y, e.b.pos.z)
      col.push(e.a.dom.col.r * k, e.a.dom.col.g * k, e.a.dom.col.b * k, e.b.dom.col.r * k, e.b.dom.col.g * k, e.b.dom.col.b * k)   // blended along a cross-subject link
      if (both && !fade) for (let j = 0; j < 2; j++) {
        fa.push(e.a.pos.x, e.a.pos.y, e.a.pos.z); fb.push(e.b.pos.x, e.b.pos.y, e.b.pos.z); fo.push(hash(e.i + ':' + j)); fc.push(0.9, 0.95, 1)
      }
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
    this.links.geometry.dispose(); this.links.geometry = g
    const f = new THREE.BufferGeometry()
    f.setAttribute('position', new THREE.Float32BufferAttribute(fa, 3)); f.setAttribute('a', new THREE.Float32BufferAttribute(fa, 3))
    f.setAttribute('b', new THREE.Float32BufferAttribute(fb, 3)); f.setAttribute('off', new THREE.Float32BufferAttribute(fo, 1)); f.setAttribute('color', new THREE.Float32BufferAttribute(fc, 3))
    this.flow.geometry.dispose(); this.flow.geometry = f; this.flow.visible = !this.reduced
  }

  // ---------------- camera ----------------
  resize() {
    const r = this.host.getBoundingClientRect()
    this.w = r.width; this.h = r.height
    this.renderer.setSize(r.width, r.height, false)
    this.camera.aspect = r.width / Math.max(1, r.height); this.camera.updateProjectionMatrix()
  }

  _applyCamera() {
    const o = this.orbit, sp = Math.sin(o.phi)
    this.camera.position.set(o.target.x + o.r * sp * Math.sin(o.theta), o.target.y + o.r * Math.cos(o.phi), o.target.z + o.r * sp * Math.cos(o.theta))
    this.camera.lookAt(o.target)
  }

  flyTo(target, r, animate = true) {
    if (!animate || this.reduced) { this.orbit.target.copy(target); this.orbit.r = r; this.fly = null; return }
    this.fly = { from: this.orbit.target.clone(), fr: this.orbit.r, to: target.clone(), tr: r, t0: performance.now(), d: 1100 }
  }

  fit(animate = true) {
    const pts = this.domains.filter(d => d.key !== 'life' || this.stars.some(s => s.dom === d)).map(d => d.anchor)
    const c = pts.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(1 / pts.length)
    const rad = Math.max(...pts.map(p => p.distanceTo(c))) + 420
    const half = Math.tan(this.camera.fov * Math.PI / 360), tall = this.camera.aspect < 0.8
    c.y -= 120   // a little room for the counter at the top
    this.flyTo(c, rad / half / Math.min(1, this.camera.aspect) * (tall ? 0.72 : 0.9), animate)
  }

  focusDomain(id) { const d = this.domById[id]; if (d) this.flyTo(d.anchor, 1500) }
  focusStar(id, r = 560) { const s = this.starById[id]; if (s) this.flyTo(s.pos, Math.min(this.orbit.r, r)) }
  zoomAt(f) { this.orbit.r = clamp(this.orbit.r / f, 160, 16000); this.fly = null; this.idleAt = performance.now() }
  select(id) { this.sel = id ? this.starById[id] : null }

  // ---------------- input ----------------
  _bind() {
    const cv = this.cv, ptrs = new Map()
    let rotating = true, moved = 0
    this._on = {
      down: e => { cv.setPointerCapture?.(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); moved = 0; rotating = !(e.button === 2 || e.shiftKey); this.fly = null; this.idleAt = performance.now() },
      move: e => {
        const p = ptrs.get(e.pointerId)
        if (!p) { const s = this._pick(e.offsetX, e.offsetY); cv.style.cursor = s ? 'pointer' : 'grab'; return }
        const dx = e.clientX - p.x, dy = e.clientY - p.y; moved += Math.abs(dx) + Math.abs(dy)
        if (ptrs.size === 2) {
          const [a, b] = [...ptrs.values()], d0 = Math.hypot(a.x - b.x, a.y - b.y)
          p.x = e.clientX; p.y = e.clientY
          const [a2, b2] = [...ptrs.values()], d1 = Math.hypot(a2.x - b2.x, a2.y - b2.y)
          if (d0 > 0) this.zoomAt(d1 / d0)
          return
        }
        p.x = e.clientX; p.y = e.clientY
        if (rotating) { this.orbit.theta -= dx * 0.005; this.orbit.phi = clamp(this.orbit.phi - dy * 0.004, 0.12, 1.5) }
        else this._pan(dx, dy)
        this.idleAt = performance.now()
      },
      up: e => {
        ptrs.delete(e.pointerId)
        if (moved < 6) { const s = this._pick(e.offsetX, e.offsetY); this.select(s ? s.id : null); this.onPick?.(s ? s.id : null) }
      },
      wheel: e => { e.preventDefault(); this.zoomAt(Math.exp(-e.deltaY * 0.0012)) },
      ctx: e => e.preventDefault(),
      dbl: e => { const s = this._pick(e.offsetX, e.offsetY); if (s) this.focusStar(s.id, 420) },
      resize: () => this.resize(),
    }
    cv.addEventListener('pointerdown', this._on.down); cv.addEventListener('pointermove', this._on.move)
    cv.addEventListener('pointerup', this._on.up); cv.addEventListener('pointercancel', this._on.up)
    cv.addEventListener('wheel', this._on.wheel, { passive: false }); cv.addEventListener('contextmenu', this._on.ctx); cv.addEventListener('dblclick', this._on.dbl)
    this._ro = new ResizeObserver(this._on.resize); this._ro.observe(this.host)
  }

  _pan(dx, dy) {
    const k = this.orbit.r * 0.0011, right = new THREE.Vector3(), up = new THREE.Vector3()
    this.camera.matrix.extractBasis(right, up, new THREE.Vector3())
    this.orbit.target.addScaledVector(right, -dx * k).addScaledVector(up, dy * k)
  }

  _screen(v) {
    const p = v.clone().project(this.camera)
    return { x: (p.x + 1) / 2 * this.w, y: (1 - p.y) / 2 * this.h, front: p.z < 1 && p.z > -1 }
  }

  _pick(x, y) {
    let best = null, bd = 20 * 20
    for (const s of this.stars) {
      const p = this._screen(s.pos)
      if (!p.front) continue
      const d = (p.x - x) ** 2 + (p.y - y) ** 2
      if (d < bd) { bd = d; best = s }
    }
    return best
  }

  destroy() {
    cancelAnimationFrame(this._raf); this._ro?.disconnect()
    const cv = this.cv
    cv.removeEventListener('pointerdown', this._on.down); cv.removeEventListener('pointermove', this._on.move)
    cv.removeEventListener('pointerup', this._on.up); cv.removeEventListener('pointercancel', this._on.up)
    cv.removeEventListener('wheel', this._on.wheel); cv.removeEventListener('contextmenu', this._on.ctx); cv.removeEventListener('dblclick', this._on.dbl)
    this.labels.remove()
    this.scene.traverse(o => { o.geometry?.dispose?.(); o.material?.map?.dispose?.(); o.material?.dispose?.() })
    this.renderer.dispose()
  }

  // ---------------- landing ----------------
  playLandings(list) { if (!this.reduced) this.landings.push(...list.map(x => ({ star: this.starById[x.id] })).filter(x => x.star)) }

  _landingFrame(now) {
    if (!this.landing && this.landings.length) {
      const L = this.landings.shift(); L.t0 = now
      L.links = (this.adj.get(L.star.id) || []).map(e => e.a === L.star ? e.b : e.a).filter(o => LIT.has(o.st) && (!o.lit || !L.star.lit || o.lit <= L.star.lit))
      this.landing = L; this._paintStars(L.star); this._edgeKey = null
    }
    const L = this.landing
    if (!L) { this.flare.material.opacity = 0; this.landLines.visible = false; return }
    const k = (now - L.t0) / 1000
    if (k > 0.45 && !L.shown) { L.shown = true; this._paintStars() }
    const f = ease(k / 0.6)
    this.flare.position.copy(L.star.pos); this.flare.material.color.copy(new THREE.Color(1, 1, 1).lerp(L.star.dom.col, 0.4))
    this.flare.scale.setScalar(40 + 420 * f); this.flare.material.opacity = k < 0.9 ? 0.9 * (1 - k / 0.9) : 0
    const pos = [], col = []
    for (const o of L.links) {
      const g = ease((k - 0.4) / 0.7); if (g <= 0) continue
      const tip = o.pos.clone().lerp(L.star.pos, g), glow = k > 1.1 ? Math.max(0.3, 1 - (k - 1.1) / 1.2) : 1
      pos.push(o.pos.x, o.pos.y, o.pos.z, tip.x, tip.y, tip.z)
      col.push(o.dom.col.r * glow, o.dom.col.g * glow, o.dom.col.b * glow, L.star.dom.col.r * glow * 1.4, L.star.dom.col.g * glow * 1.4, L.star.dom.col.b * glow * 1.4)
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3))
    this.landLines.geometry.dispose(); this.landLines.geometry = geo; this.landLines.visible = true
    if (k > 2.6) { this.landing = null; this._edgeKey = null; this.landLines.visible = false }
  }

  // ---------------- frame ----------------
  _frame(now) {
    this._raf = requestAnimationFrame(t => this._frame(t))
    if (document.hidden) return
    // Idle (nobody has touched it for 5 s, nothing flying in): 30 frames a second is plenty for the slow drift.
    const P = this.perf, idle = !this.fly && !this.landing && now - this.idleAt > 5000
    if (idle && now - P.drawn < 30) return
    this._adapt(now); P.drawn = now
    const t = (now - this.t0) / 1000
    if (this.fly) {
      const k = ease((now - this.fly.t0) / this.fly.d)
      this.orbit.target.lerpVectors(this.fly.from, this.fly.to, k)
      this.orbit.r = Math.exp(Math.log(this.fly.fr) + (Math.log(this.fly.tr) - Math.log(this.fly.fr)) * k)
      if (k >= 1) this.fly = null
    }
    if (!this.reduced && !this.fly && now - this.idleAt > 5000) this.orbit.theta += 0.00045   // a slow drift when nobody touches it
    this._applyCamera()
    const scale = this.h / (2 * Math.tan(this.camera.fov * Math.PI / 360)) * (this.pr / this.prBase)   // points keep their size on screen at any resolution
    for (const m of [this.starMat, this.flowMat, this.dust.material, this.bg.material]) m.uniforms.uScale.value = scale   // pixels per world unit at distance 1
    this.starMat.uniforms.uTime.value = t; this.flowMat.uniforms.uTime.value = t
    this._landingFrame(now)
    this._buildEdges(this.level())
    if (this.here) {
      this.hereRing.visible = this.hereGlow.visible = true
      this.hereRing.position.copy(this.here.pos); this.hereGlow.position.copy(this.here.pos)
      const pulse = this.reduced ? 0.5 : (t % 2) / 2
      this.hereRing.scale.setScalar(0.034 + 0.03 * pulse); this.hereRing.material.opacity = 1 - pulse * 0.8
      this.hereGlow.scale.setScalar(Math.max(120, this.orbit.r * 0.06)); this.hereGlow.material.opacity = 0.35
    }
    this.selRing.visible = !!this.sel
    if (this.sel) this.selRing.position.copy(this.sel.pos)
    this.renderer.render(this.scene, this.camera)
    this._labels()
  }

  // Slow frames (a weak graphics chip, a big screen): draw at a lower resolution, in steps; come back up later if the
  // frames have room again. Checked over each 40 frames drawn while something moves.
  _adapt(now) {
    const P = this.perf, dt = P.last ? now - P.last : 0; P.last = now
    if (!dt || dt > 250 || now - this.idleAt > 5000) return       // a stall or the idle pace says nothing about the chip
    P.n++; P.sum += dt
    if (P.n < 40) return
    const avg = P.sum / P.n; P.n = 0; P.sum = 0
    let pr = this.pr
    if (avg > 24 && pr > 0.6) { pr = Math.max(0.6, pr * 0.75); P.cut = now }
    else if (avg < 15 && pr < this.prMax && now - P.cut > 8000) pr = Math.min(this.prMax, pr / 0.85)
    if (pr !== this.pr) { this.pr = pr; this.renderer.setPixelRatio(pr); this.resize() }
  }

  // ---------------- labels ----------------
  _label(i) {
    if (!this.pool[i]) { const d = document.createElement('div'); d.className = 'uv-label'; this.labels.appendChild(d); this.pool[i] = d }
    return this.pool[i]
  }

  _labels() {
    const lvl = this.level(), boxes = [], out = []
    const fits = (x, y, w, h) => {
      if (x < 4 || y < 4 || x + w > this.w - 4 || y + h > this.h - 4) return false
      for (const b of boxes) if (x < b[0] + b[2] && x + w > b[0] && y < b[1] + b[3] && y + h > b[1]) return false
      boxes.push([x, y, w, h]); return true
    }
    const est = (txt, px) => txt.length * px * 0.56 + 6
    const push = (txt, p, cls, px, dx = 0, color) => {
      const w = est(txt, px), h = px + 8, x = p.x + dx - (dx ? 0 : w / 2), y = p.y - h / 2
      if (fits(x, y, w, h)) out.push({ txt, x, y, cls, color })
    }
    if (this.here) {
      const p = this._screen(this.here.pos)
      if (p.front) { const w = 96; boxes.push([p.x - w / 2, p.y - 40, w, 20]); out.push({ txt: 'YOU ARE HERE', x: p.x - w / 2, y: p.y - 40, cls: 'here' }) }
    }
    const up = new THREE.Vector3(); this.camera.matrix.extractBasis(new THREE.Vector3(), up, new THREE.Vector3())
    if (lvl === 'universe') for (const d of this.domains) {
      const p = this._screen(d.anchor.clone().addScaledVector(up, -330))     // under the disc, whichever way the camera turns
      if (!p.front) continue
      const lit = this.litCount(d.id)
      push(d.name.toUpperCase() + (lit ? `  ·  ${lit} lit` : ''), { x: p.x, y: p.y }, 'galaxy', 13, 0, d.colour)
    }
    if (lvl !== 'universe') for (const a of this.areas) {
      if (!this.areaHasStars.has(a.id)) continue
      const p = this._screen(a.pos); if (!p.front) continue
      push(a.name.toUpperCase(), { x: p.x, y: p.y - 26 }, 'area', 11, 0, a.dom.colour)
    }
    const pri = s => (LIT.has(s.st) ? 0 : s.st >= 0 ? 2 : 4) + (s.t === 1 ? 0 : 1)
    const want = this.stars.filter(s => lvl === 'constellation' ? true : lvl === 'galaxy' ? s.st >= 0 || s.t === 1 : LIT.has(s.st) && s.t === 1)
      .map(s => ({ s, p: this._screen(s.pos) })).filter(x => x.p.front)
      .sort((a, b) => pri(a.s) - pri(b.s) || (b.s.lit || '').localeCompare(a.s.lit || ''))
    let n = 0
    for (const { s, p } of want) {
      if (n >= 55) break
      const cls = LIT.has(s.st) ? (s.st === 4 ? 'star fading' : 'star lit') : s.st >= 0 ? 'star seen' : 'star dim'
      const before = out.length; push(s.n, { x: p.x, y: p.y }, cls, s.t === 1 ? 13 : 12, 12)
      if (out.length > before) n++
    }
    out.forEach((o, i) => {
      const el = this._label(i)
      if (el._t !== o.txt) { el.textContent = o.txt; el._t = o.txt }
      if (el._c !== o.cls) { el.className = 'uv-label ' + o.cls; el._c = o.cls }
      el.style.transform = `translate(${Math.round(o.x)}px,${Math.round(o.y)}px)`
      el.style.color = o.color || ''
      el.style.display = ''
    })
    for (let i = out.length; i < this.pool.length; i++) if (this.pool[i].style.display !== 'none') this.pool[i].style.display = 'none'
  }
}
