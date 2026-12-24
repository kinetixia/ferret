// Watches the 2D canvas: glow, filters, pictures drawn outside the view or far too large.
import { real, hooks } from './clock.js'
import { state, now, totals, caller } from './trial.js'
export const boards = new Map()
let probe = null
const P = globalThis.CanvasRenderingContext2D?.prototype, native = {}
const board = c => { let b = boards.get(c); if (!b) boards.set(c, b = { ctx: c, drew: false }); return b }

// Is this box completely outside the canvas? Lines and glow get some room.
function outside(c, x, y, w, h) {
  if (![x, y, w, h].every(Number.isFinite)) return false
  const m = c.getTransform(), room = 4 + (c.shadowBlur || 0) * 2 + c.lineWidth * Math.hypot(m.a, m.b), xs = [], ys = []
  for (const [px, py] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]) { xs.push(m.a * px + m.c * py + m.e); ys.push(m.b * px + m.d * py + m.f) }
  return Math.max(...xs) < -room || Math.min(...xs) > c.canvas.width + room || Math.max(...ys) < -room || Math.min(...ys) > c.canvas.height + room
}
const small = new Map()      // ready-made smaller copies, made once per trial
function shrunk(img, w, h) {
  const key = `${Math.ceil(w)}x${Math.ceil(h)}`; let sizes = small.get(img); if (!sizes) small.set(img, sizes = new Map())
  let s = sizes.get(key)
  if (!s) { s = new OffscreenCanvas(Math.ceil(w), Math.ceil(h)); const g = s.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, s.width, s.height); sizes.set(key, s) }
  return s
}
export const forget = () => small.clear()

function draw(kind, f, box) {
  return function (...a) {
    const b = board(this), i = now.draws++; b.drew = true
    const { trial, list } = state
    if (!trial && !list) return f.apply(this, a)
    const glow = this.shadowBlur > 0 && !/^rgba\(.*, 0\)$/.test(this.shadowColor), filter = this.filter && this.filter !== 'none', at = box?.(a), d = { i, kind, tris: 0, copies: 1, key: kind, label: '', glow, filter, pass: 0, target: this.canvas.isConnected ? 0 : 1 }
    d.hidden = !!at && !filter && outside(this, ...at)
    if (kind === 'picture') {
      const s = a[0], sw = a.length > 5 ? a[3] : s.naturalWidth || s.videoWidth || s.width, sh = a.length > 5 ? a[4] : s.naturalHeight || s.videoHeight || s.height, m = this.getTransform(), dw = at[2] * Math.hypot(m.a, m.b), dh = at[3] * Math.hypot(m.c, m.d)
      d.waste = dw && dh ? sw * sh / Math.max(1, dw * dh) : 1; d.size = `${sw}x${sh}`; d.shown = `${Math.round(dw)}x${Math.round(dh)}`; d.source = (s.src ?? s.id ?? '').slice(-80)
      if (trial?.fit && a.length === 5 && d.waste > 4 && dw >= 1 && dh >= 1) return f.call(this, shrunk(s, dw, dh), ...at)
    }
    if (list) list.push({ ...d, from: caller() })
    if (trial?.skip?.(d) || (trial?.hidden && d.hidden)) { now.skipped++; return }
    const kept = this.shadowBlur, kf = this.filter
    if (trial?.glow && glow) this.shadowBlur = 0
    if (trial?.filter && filter) this.filter = 'none'
    const r = f.apply(this, a)
    if (trial?.glow && glow) this.shadowBlur = kept
    if (trial?.filter && filter) this.filter = kf
    return r
  }
}
export function install() {
  if (!P) return
  const set = (names, kind, box) => { for (const n of names) P[n] = draw(kind, native[n] = P[n], box) }
  set(['drawImage'], 'picture', a => a.length === 3 ? [a[1], a[2], a[0].naturalWidth || a[0].videoWidth || a[0].width, a[0].naturalHeight || a[0].videoHeight || a[0].height] : a.length === 5 ? a.slice(1) : a.slice(5))
  set(['fillRect', 'strokeRect', 'clearRect'], 'rectangle', a => a)
  set(['fill', 'stroke'], 'shape'); set(['fillText', 'strokeText'], 'text'); set(['putImageData'], 'raw pixels')
  native.getImageData = P.getImageData
  P.getImageData = function (...a) {
    if (!state.playing) return native.getImageData.apply(this, a)
    const t = real.now(), r = native.getImageData.apply(this, a), from = `getImageData ${caller()}`, s = totals.stalls.get(from) ?? { name: 'getImageData', n: 0, ms: 0 }
    s.n++; s.ms += real.now() - t; totals.stalls.set(from, s); now.stalls++
    return r
  }
  hooks.begin.push(() => { for (const b of boards.values()) b.drew = false })
  hooks.sync.push(() => {
    // The picture goes through a small WebGL texture, because reading a 2D canvas directly would switch it to slow mode.
    const b = main(); if (!b?.drew) return
    if (!probe) { const gl = new OffscreenCanvas(1, 1).getContext('webgl'); if (!gl) return; probe = gl; gl.bindTexture(3553, gl.createTexture()); gl.bindFramebuffer(36160, gl.createFramebuffer()) }
    const kept = state.trial, list = state.list, playing = state.playing; state.trial = state.list = null; state.playing = false
    probe.texImage2D(3553, 0, 6408, 6408, 5121, b.ctx.canvas); probe.framebufferTexture2D(36160, 36064, 3553, probe.getParameter(32873), 0); probe.readPixels(0, 0, 1, 1, 6408, 5121, new Uint8Array(4))
    state.trial = kept; state.list = list; state.playing = playing
  })
}
export const card = () => { const x = probe?.getExtension('WEBGL_debug_renderer_info'); return x ? probe.getParameter(x.UNMASKED_RENDERER_WEBGL) : '' }
export const isProbe = gl => gl === probe
export const main = () => [...boards.values()].filter(b => b.ctx.canvas.isConnected).sort((a, b) => b.ctx.canvas.width * b.ctx.canvas.height - a.ctx.canvas.width * a.ctx.canvas.height)[0]
export const read = b => { const { width, height } = b.ctx.canvas, c = new OffscreenCanvas(width, height), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(b.ctx.canvas, 0, 0); return g.getImageData(0, 0, width, height).data }
