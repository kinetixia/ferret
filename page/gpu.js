// Watches WebGPU: draws, passes and what sits in graphics memory.
import { real, frames, hooks } from './clock.js'
import { state, now, totals, caller } from './trial.js'
const W = globalThis, passes = new WeakMap(), queues = new Set(), names = new WeakMap(), bundles = new WeakMap()
export const memory = new Map()
export let screen = null, card = ''
let pass = -1, serial = 0, drew = false
const patch = (K, name, make) => { const P = W[K]?.prototype; if (P?.[name]) P[name] = make(P[name]) }
const name = (o, prefix) => { let n = names.get(o); if (!n) names.set(o, n = o.label || `${prefix} ${++serial}`); return n }

export function install() {
  if (!W.GPUDevice) return
  patch('GPU', 'requestAdapter', f => async function (o) { const a = await f.call(this, o), i = a?.info; if (i) card = [i.vendor, i.architecture, i.description].filter(Boolean).join(' '); return a })
  for (const n of ['configure', 'getCurrentTexture']) patch('GPUCanvasContext', n, f => function (...a) { screen = this.canvas; return f.apply(this, a) })
  patch('GPUDevice', 'createTexture', f => function (d) {
    const t = f.call(this, d), s = d.size, [w, h, l] = Symbol.iterator in s ? [...s, 1, 1] : [s.width, s.height ?? 1, s.depthOrArrayLayers ?? 1]
    memory.set(t, { bytes: w * h * l * (/bc1|etc2-rgb8unorm|bc4/.test(d.format) ? 0.5 : /bc|astc|etc|r8/.test(d.format) ? 1 : /rgba16|rg32/.test(d.format) ? 8 : /rgba32/.test(d.format) ? 16 : 4) * (d.sampleCount ?? 1) * ((d.mipLevelCount ?? 1) > 1 ? 4 / 3 : 1), w, h, label: d.label ?? '', texture: true }); return t
  })
  patch('GPUDevice', 'createBuffer', f => function (d) { const b = f.call(this, d); memory.set(b, { bytes: d.size, label: d.label ?? '' }); return b })
  for (const K of ['GPUTexture', 'GPUBuffer']) patch(K, 'destroy', f => function () { memory.delete(this); return f.call(this) })
  patch('GPUDevice', 'createRenderPipeline', f => function (d) { const t = real.now(), r = f.call(this, d), ms = real.now() - t; totals.shaders++; totals.shaderMs += ms; if (state.playing) totals.hitches.push({ frame: frames.count, ms, what: 'shader build', size: '', from: caller() }); return r })
  patch('GPUCommandEncoder', 'beginRenderPass', f => function (d) {
    const p = f.call(this, d), colour = [...d.colorAttachments ?? []].some(Boolean)
    passes.set(p, { index: ++pass, shadow: !colour, label: d.label || (colour ? '' : 'depth only'), pipeline: null }); return p
  })
  patch('GPURenderPassEncoder', 'setPipeline', f => function (p) { const s = passes.get(this); if (s && s.pipeline !== p) { s.pipeline = p; now.programs++ } return f.call(this, p) })
  const draw = (P, n, count) => patch(P, n, f => function (...a) {
    const s = passes.get(this); if (!s) return f.apply(this, a)
    drew = true; const i = now.draws++, copies = a[1] ?? 1, tris = count ? a[0] / 3 : 0; now.triangles += tris * copies; if (copies > 1) now.copies += copies
    if (state.trial || state.list) {
      const who = state.who ?? { key: name(s.pipeline ?? this, 'pipeline'), label: '' }, d = { i, tris: tris * copies, copies, pass: s.index, target: s.index, passLabel: s.label, shadow: s.shadow, key: who.key, label: who.label, textures: [] }
      state.list?.push(d); if (state.trial?.skip?.(d)) { now.skipped++; return }
    }
    return f.apply(this, a)
  })
  draw('GPURenderPassEncoder', 'draw', true); draw('GPURenderPassEncoder', 'drawIndexed', true); draw('GPURenderPassEncoder', 'drawIndirect'); draw('GPURenderPassEncoder', 'drawIndexedIndirect')
  for (const n of ['draw', 'drawIndexed']) patch('GPURenderBundleEncoder', n, f => function (...a) { const b = bundles.get(this) ?? { draws: 0, tris: 0 }; b.draws++; b.tris += a[0] / 3 * (a[1] ?? 1); bundles.set(this, b); return f.apply(this, a) })
  patch('GPURenderBundleEncoder', 'finish', f => function (d) { const r = f.call(this, d); bundles.set(r, bundles.get(this)); return r })
  patch('GPURenderPassEncoder', 'executeBundles', f => function (list) { drew = true; for (const b of list) { const n = bundles.get(b); if (n) { now.draws += n.draws; now.triangles += n.tris } } if (state.trial?.skip?.({ i: -1, bundle: true, tris: 0, key: 'bundle', pass: passes.get(this)?.index, shadow: passes.get(this)?.shadow })) return; return f.call(this, list) })
  patch('GPUQueue', 'submit', f => function (l) { queues.add(this); return f.call(this, l) })
  for (const n of ['writeBuffer', 'writeTexture', 'copyExternalImageToTexture']) patch('GPUQueue', n, f => function (...a) { now.uploads++; return f.apply(this, a) })
  hooks.begin.push(() => { pass = -1; drew = false })
  hooks.sync.push(() => drew && queues.size ? Promise.all([...queues].map(q => q.onSubmittedWorkDone())) : null)
}
export const inventory = () => { let t = 0, tb = 0, o = 0, ob = 0; for (const r of memory.values()) r.texture ? (t++, tb += r.bytes) : (o++, ob += r.bytes); return { textures: t, textureBytes: tb, others: o, otherBytes: ob } }
export function read() { const c = new OffscreenCanvas(screen.width, screen.height), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(screen, 0, 0); return g.getImageData(0, 0, c.width, c.height).data }
