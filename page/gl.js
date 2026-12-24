// Watches WebGL: what is drawn, what it uses and what sits in graphics memory.
import { real, frames, hooks } from './clock.js'
import { state, now, totals, caller } from './trial.js'

const FB = 0x8d40, DRAW_FB = 0x8ca9, READ_FB = 0x8ca8, SCISSOR = 0x0c11, TEX2D = 0x0de1, BASE_LEVEL = 0x813c, ANY_SAMPLES = 0x8c2f, PACK = 0x88eb, UNPACK_BUFFER = 0x88ec
const BYTES = { 0x8229: 1, 0x822b: 2, 0x8d62: 2, 0x8056: 2, 0x8057: 2, 0x81a5: 2, 0x822d: 2, 0x881a: 8, 0x881b: 8, 0x8814: 16, 0x8815: 16, 0x8230: 8, 0x8cad: 8, 0x1903: 1, 0x1909: 1, 0x1906: 1, 0x190a: 2 }
export const contexts = new Map(), ids = new WeakMap()
let serial = 0
export const id = o => { if (!o) return 0; let n = ids.get(o); if (!n) ids.set(o, n = ++serial); return n }
const gone = new FinalizationRegistry(([map, key]) => map.delete(key))

function context(gl) {
  let c = contexts.get(gl)
  if (!c) contexts.set(gl, c = { gl, two: typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext, program: null, fb: null, vao: null, unit: 0, units: [], buffers: {}, scissor: false, box: null, pass: -1, passFb: undefined, drew: false, textures: new Map(), memory: new Map(), targets: new WeakMap() })
  return c
}
// Compressed formats take 1 byte per pixel, the small ones half of that.
const perPixel = f => BYTES[f] ?? ([0x83f0, 0x83f1, 0x9274, 0x9275, 0x9276, 0x9277, 0x8d64].includes(f) ? 0.5 : f >= 0x83f2 && f <= 0x83f3 || f >= 0x8e8c && f <= 0x8e8f || f >= 0x9270 && f <= 0x93dd ? 1 : 4)
const each = (w, h, f) => w * h * perPixel(f)
const patch = (proto, names, make) => { for (const n of [].concat(names)) if (proto?.[n]) { const f = proto[n]; proto[n] = make(f, n) } }
const triangles = (mode, n) => mode === 4 ? n / 3 : mode === 5 || mode === 6 ? Math.max(0, n - 2) : 0

function draw(gl, tris, copies, native, args) {
  const c = context(gl), i = now.draws++
  c.drew = true; now.triangles += tris * copies; if (copies > 1) now.copies += copies
  if (c.passFb !== c.fb) { c.passFb = c.fb; c.pass++ }
  const { trial, list } = state
  if (!trial && !list) return native.apply(gl, args)
  const who = state.who ?? { key: `${id(c.program)}/${id(c.vao)}`, label: '' }
  const d = { i, tris: tris * copies, copies, pass: c.pass, target: id(c.fb), shadow: state.shadow || (c.fb !== null && c.targets.get(c.fb)?.color === false), program: id(c.program), key: who.key, label: who.label }
  if (list) { const v = gl.getParameter(0x0ba2); list.push({ ...d, w: v[2], h: v[3], textures: c.units.flat().filter(Boolean).map(id) }) }
  if (trial?.skip?.(d)) { now.skipped++; return }
  if (trial?.ask && c.two && gl.getQuery(ANY_SAMPLES, 0x8865)) trial.ask.push(null) // the game asks for this one itself
  else if (trial?.ask && c.two) {
    const q = gl.createQuery(); gl.beginQuery(ANY_SAMPLES, q); native.apply(gl, args); gl.endQuery(ANY_SAMPLES); trial.ask.push([gl, q, d]); return
  }
  return native.apply(gl, args)
}

// Calls that make the processor wait for the graphics card.
const stall = (f, name) => function (...a) {
  if (!state.playing || (name === 'readPixels' && context(this).buffers[PACK])) return f.apply(this, a)
  const t = real.now(), r = f.apply(this, a), ms = real.now() - t, from = `${name} ${caller()}`, s = totals.stalls.get(from) ?? { name, n: 0, ms: 0 }
  s.n++; s.ms += ms; totals.stalls.set(from, s); now.stalls++
  return r
}
const heavy = (what, f, size) => function (...a) {
  if (!state.playing) return f.apply(this, a)
  const t = real.now(), r = f.apply(this, a), ms = real.now() - t
  if (ms > 2 && totals.hitches.length < 400) totals.hitches.push({ frame: frames.count, ms, what, size: size?.(a, this) ?? '', from: caller() })
  return r
}

function memory(P, two) {
  const texture = (gl, target) => { const c = context(gl), t = c.units[c.unit]?.[target === TEX2D ? 0 : 1]; return t ? c.textures.get(id(t)) : null }
  const filled = (gl, target) => { const r = texture(gl, target); if (r) r.filled = true }
  const level0 = (r, target, bytes, w, h, format) => { if (!r) return; r.faces[target] = bytes; r.w = w; r.h = h; r.format = format; r.fresh = true }
  patch(P, 'createTexture', f => function () { const t = f.call(this), c = context(this); if (t) { c.textures.set(id(t), { id: id(t), faces: {}, w: 0, h: 0, mips: false, uses: 0, fresh: true, ref: new WeakRef(t), from: caller() }); gone.register(t, [c.textures, id(t)]) } return t })
  patch(P, 'deleteTexture', f => function (t) { context(this).textures.delete(id(t)); return f.call(this, t) })
  patch(P, 'activeTexture', f => function (u) { context(this).unit = u - 0x84c0; return f.call(this, u) })
  patch(P, 'bindTexture', f => function (target, t) {
    const c = context(this), slot = c.units[c.unit] ??= [null, null]; slot[target === TEX2D ? 0 : 1] = t; slot[target === TEX2D ? 1 : 0] = null
    if (t) { const r = c.textures.get(id(t)); if (r) { r.uses++; r.target = target } }
    return f.call(this, target, t)
  })
  patch(P, 'texImage2D', f => heavy('texture upload', function (...a) {
    if (a[1] === 0) { const s = a[5]; if (a.length < 9 || a[8]) filled(this, a[0]); a.length >= 9 ? level0(texture(this, a[0]), a[0], each(a[3], a[4], a[2]), a[3], a[4], a[2]) : s && level0(texture(this, a[0]), a[0], each(s.videoWidth || s.naturalWidth || s.width || 0, s.videoHeight || s.naturalHeight || s.height || 0, a[2]), s.videoWidth || s.naturalWidth || s.width, s.videoHeight || s.naturalHeight || s.height, a[2]) }
    else { const r = texture(this, a[0]); if (r) r.mips = true }
    now.uploads++; return f.apply(this, a)
  }, a => a.length >= 9 ? `${a[3]}x${a[4]}` : `${a[5]?.width ?? '?'}x${a[5]?.height ?? '?'}`))
  patch(P, 'texSubImage2D', f => heavy('texture upload', function (...a) { filled(this, a[0]); now.uploads++; return f.apply(this, a) }, a => a.length >= 9 ? `${a[4]}x${a[5]}` : `${a[6]?.width ?? '?'}x${a[6]?.height ?? '?'}`))
  patch(P, 'compressedTexImage2D', f => function (...a) { if (a[1] === 0) { const r = texture(this, a[0]); level0(r, a[0], a[6]?.byteLength ?? a[6] ?? 0, a[3], a[4], 'compressed') } else { const r = texture(this, a[0]); if (r) r.mips = true } return f.apply(this, a) })
  patch(P, 'texStorage2D', f => function (target, levels, format, w, h) { const r = texture(this, target); level0(r, target, each(w, h, format) * (target === 0x8513 ? 6 : 1), w, h, format); if (r) r.mips = levels > 1; return f.call(this, target, levels, format, w, h) })
  patch(P, 'texStorage3D', f => function (target, levels, format, w, h, d) { const r = texture(this, target); level0(r, target, each(w, h, format) * d, w, h, format); if (r) r.mips = levels > 1; return f.call(this, target, levels, format, w, h, d) })
  patch(P, 'texImage3D', f => function (...a) { if (a[1] === 0) level0(texture(this, a[0]), a[0], each(a[3], a[4], a[2]) * a[5], a[3], a[4], a[2]); return f.apply(this, a) })
  patch(P, 'generateMipmap', f => function (target) { const r = texture(this, target); if (r) r.mips = true; return f.call(this, target) })
  patch(P, 'bindBuffer', f => function (target, b) { context(this).buffers[target] = b; return f.call(this, target, b) })
  patch(P, 'bufferData', f => heavy('geometry upload', function (...a) {
    const c = context(this), b = c.buffers[a[0]], bytes = typeof a[1] === 'number' ? a[1] : a[4] ? a[4] * (a[1].BYTES_PER_ELEMENT ?? 1) : a[1]?.byteLength ?? 0
    if (b) { if (!c.memory.has(id(b))) gone.register(b, [c.memory, id(b)]); c.memory.set(id(b), bytes) }
    now.uploads++; return f.apply(this, a)
  }, a => `${((a[1]?.byteLength ?? a[1]) / 1e6).toFixed(1)} MB`))
  patch(P, 'bufferSubData', f => function (...a) { now.uploads++; return f.apply(this, a) })
  patch(P, 'deleteBuffer', f => function (b) { context(this).memory.delete(id(b)); return f.call(this, b) })
  patch(P, ['bindRenderbuffer'], f => function (t, r) { context(this).render = r; return f.call(this, t, r) })
  const store = samples => f => function (...a) { const c = context(this), s = samples ? a[1] : 1, [format, w, h] = a.slice(samples ? 2 : 1); if (c.render) c.memory.set(id(c.render), each(w, h, format) * Math.max(1, s)); return f.apply(this, a) }
  patch(P, 'renderbufferStorage', store(false)); patch(P, 'renderbufferStorageMultisample', store(true))
  patch(P, 'deleteRenderbuffer', f => function (r) { context(this).memory.delete(id(r)); return f.call(this, r) })
}

function watch(P) {
  memory(P)
  patch(P, 'bindFramebuffer', f => function (t, fb) { if (t === FB || t === DRAW_FB) context(this).fb = fb; return f.call(this, t, fb) })
  const attach = f => function (...a) { const c = context(this); if (c.fb && a[0] !== READ_FB) { const t = c.targets.get(c.fb) ?? { color: false }; if (a[1] >= 0x8ce0 && a[1] <= 0x8cef) t.color = true; c.targets.set(c.fb, t) } return f.apply(this, a) }
  patch(P, ['framebufferTexture2D', 'framebufferRenderbuffer', 'framebufferTextureLayer'], attach)
  patch(P, 'useProgram', f => function (p) { const c = context(this); if (c.program !== p) { c.program = p; now.programs++ } return f.call(this, p) })
  patch(P, 'bindVertexArray', f => function (v) { context(this).vao = v; return f.call(this, v) })
  patch(P, ['enable', 'disable'], (f, n) => function (what) { if (what === SCISSOR) { context(this).scissor = n === 'enable'; if (state.trial?.pixel) return } return f.call(this, what) })
  patch(P, 'scissor', f => function (...a) { context(this).box = a; if (!state.trial?.pixel) return f.apply(this, a) })
  for (const n of Object.getOwnPropertyNames(P)) if (/^uniform(Matrix)?\d/.test(n)) patch(P, n, f => function (...a) { now.uniforms++; return f.apply(this, a) })
  patch(P, 'drawArrays', f => function (...a) { return draw(this, triangles(a[0], a[2]), 1, f, a) })
  patch(P, 'drawElements', f => function (...a) { return draw(this, triangles(a[0], a[1]), 1, f, a) })
  patch(P, 'drawRangeElements', f => function (...a) { return draw(this, triangles(a[0], a[3]), 1, f, a) })
  patch(P, 'drawArraysInstanced', f => function (...a) { return draw(this, triangles(a[0], a[2]), a[3], f, a) })
  patch(P, 'drawElementsInstanced', f => function (...a) { return draw(this, triangles(a[0], a[1]), a[4], f, a) })
  patch(P, ['readPixels', 'finish', 'getError', 'getTexParameter', 'getBufferSubData', 'checkFramebufferStatus'], stall)
  const shader = f => function (...a) { const t = real.now(), r = f.apply(this, a), ms = real.now() - t; totals.shaderMs += ms; if (state.playing && ms > 2) totals.hitches.push({ frame: frames.count, ms, what: 'shader build', size: '', from: caller() }); return r }
  patch(P, ['compileShader', 'getShaderParameter', 'getShaderInfoLog', 'getProgramInfoLog', 'getProgramParameter'], shader)
  patch(P, 'linkProgram', f => { const g = shader(f); return function (p) { totals.shaders++; return g.call(this, p) } })
  const seen = new WeakSet()
  patch(P, 'getExtension', f => function (name) {
    const x = f.call(this, name), gl = this, proto = x && Object.getPrototypeOf(x)
    if (!x || seen.has(proto)) return x
    seen.add(proto)
    const sum = (list, from, n, mode, by, byFrom) => { let t = 0; for (let k = 0; k < n; k++) t += triangles(mode, list[from + k]) * (by ? by[byFrom + k] : 1); return t }
    patch(proto, 'drawArraysInstancedANGLE', g => function (...a) { return draw(gl, triangles(a[0], a[2]), a[3], g.bind(this), a) })
    patch(proto, 'drawElementsInstancedANGLE', g => function (...a) { return draw(gl, triangles(a[0], a[1]), a[4], g.bind(this), a) })
    patch(proto, 'bindVertexArrayOES', g => function (v) { context(gl).vao = v; return g.call(this, v) })
    patch(proto, 'multiDrawArraysWEBGL', g => function (...a) { return draw(gl, sum(a[3], a[4], a[5], a[0]), 1, g.bind(this), a) })
    patch(proto, 'multiDrawElementsWEBGL', g => function (...a) { return draw(gl, sum(a[1], a[2], a[6], a[0]), 1, g.bind(this), a) })
    patch(proto, 'multiDrawElementsInstancedWEBGL', g => function (...a) { return draw(gl, sum(a[1], a[2], a[8], a[0], a[6], a[7]), 1, g.bind(this), a) })
    patch(proto, 'multiDrawArraysInstancedWEBGL', g => function (...a) { return draw(gl, sum(a[3], a[4], a[7], a[0], a[5], a[6]), 1, g.bind(this), a) })
    return x
  })
}

const native = {}
export function install() {
  for (const K of ['WebGLRenderingContext', 'WebGL2RenderingContext']) {
    const P = globalThis[K]?.prototype; if (!P) continue
    native[K] = { readPixels: P.readPixels, bindFramebuffer: P.bindFramebuffer, bindBuffer: P.bindBuffer, enable: P.enable, disable: P.disable, scissor: P.scissor, bindTexture: P.bindTexture, getError: P.getError }
    watch(P)
  }
  hooks.begin.push(() => {
    for (const c of contexts.values()) {
      c.pass = -1; c.passFb = undefined; c.drew = false
      if (state.trial?.pixel) { const n = of(c); n.enable.call(c.gl, SCISSOR); n.scissor.call(c.gl, 0, 0, 1, 1); c.squeezed = true }
    }
  })
  hooks.sync.push(() => { for (const c of contexts.values()) if (c.drew) read(c, 1, 1) })
  hooks.end.push(() => { for (const c of contexts.values()) if (c.squeezed) { const n = of(c); n[c.scissor ? 'enable' : 'disable'].call(c.gl, SCISSOR); const b = c.box ?? [0, 0, c.gl.drawingBufferWidth, c.gl.drawingBufferHeight]; n.scissor.call(c.gl, ...b); c.squeezed = false } })
}
const of = c => native[c.two ? 'WebGL2RenderingContext' : 'WebGLRenderingContext']
// Reading a pixel back makes the browser finish all the drawing first.
export function read(c, w, h) {
  const { gl } = c, n = of(c), out = new Uint8Array(w * h * 4), target = c.two ? READ_FB : FB, kept = gl.getParameter(c.two ? 0x8caa : 0x8ca6), pack = c.two ? c.buffers[PACK] : null
  n.bindFramebuffer.call(gl, target, null); if (pack) n.bindBuffer.call(gl, PACK, null)
  n.readPixels.call(gl, 0, 0, w, h, 0x1908, 0x1401, out)
  if (pack) n.bindBuffer.call(gl, PACK, pack); n.bindFramebuffer.call(gl, target, kept)
  return out
}
export const main = () => [...contexts.values()].filter(c => c.gl.drawingBufferWidth > 1 && !c.gl.isContextLost()).sort((a, b) => b.drew - a.drew || b.gl.drawingBufferWidth * b.gl.drawingBufferHeight - a.gl.drawingBufferWidth * a.gl.drawingBufferHeight)[0]

// Shows a smaller step of a texture's mipmaps instead of the full size one.
export function shrink(c, tid, level) {
  const t = c.textures.get(tid)?.ref.deref(), n = of(c); if (!t) return
  const kept = c.gl.getParameter(0x8069), pack = c.buffers[UNPACK_BUFFER]
  n.bindTexture.call(c.gl, TEX2D, t); c.gl.texParameteri(TEX2D, BASE_LEVEL, level); n.bindTexture.call(c.gl, TEX2D, kept)
}
export const bytes = r => Object.values(r.faces).reduce((a, b) => a + b, 0) * (r.mips ? 4 / 3 : 1)
export function inventory(c) {
  const t = [...c.textures.values()]
  return { textures: t.length, textureBytes: t.reduce((s, r) => s + bytes(r), 0), others: c.memory.size, otherBytes: [...c.memory.values()].reduce((a, b) => a + b, 0) }
}
