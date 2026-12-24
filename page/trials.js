// Tries things in the running game: leaves a part out to see what it costs, or puts a cure in to see what it gives.
import { tick, hooks, real, frames } from './clock.js'
import { state, now, zero } from './trial.js'
import { difference, same } from './picture.js'
import * as gl from './gl.js'
import * as canvas from './canvas.js'
import * as gpu from './gpu.js'
import { three, redraw, trials as threeTrials, lighter, textureNames } from './three.js'
import { MeshoptSimplifier } from 'meshoptimizer/simplifier'

let shoot = false, picture = null
const surface = () => {
  const c = gl.main(), b = canvas.main(), area = x => x.width * x.height
  const all = [c?.drew && { kind: 'WebGL', w: c.gl.drawingBufferWidth, h: c.gl.drawingBufferHeight, read() { return gl.read(c, this.w, this.h) }, c }, b?.drew && { kind: 'canvas 2D', w: b.ctx.canvas.width, h: b.ctx.canvas.height, read: () => canvas.read(b) }, gpu.screen && { kind: 'WebGPU', w: gpu.screen.width, h: gpu.screen.height, read: gpu.read }].filter(Boolean)
  return all.sort((x, y) => area({ width: y.w, height: y.h }) - area({ width: x.w, height: x.h }))[0]
}
hooks.end.push(() => { if (shoot) { const s = surface(); picture = s && { w: s.w, h: s.h, kind: s.kind, data: s.read() }; shoot = false } })
const median = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length ? s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 : 0 }

export async function survey({ seconds = 60 } = {}) {
  const started = real.now(), left = () => seconds * 1000 - (real.now() - started)
  let hold = true
  const frame = async (trial = null) => { state.trial = trial; zero(); frames.broke = null; try { const t = (await tick(hold))[1]; if (frames.broke) throw frames.broke; return t } finally { state.trial = null } }
  // A trial costs a little work per draw. The frames it is compared with get the same work.
  const even = {}
  const look = async (trial = null) => { shoot = true; await frame(trial); return picture }
  const census = async () => { state.list = []; const ms = await frame(); const list = state.list.filter(d => d.label !== 'ferret probe'); state.list = null; return { list, ms, now: { ...now } } }

  hooks.redraw = null; const repeat = redraw(); three.calls.length = 0
  let c = await census()
  if (!c.list.length && repeat) { hooks.redraw = repeat; c = await census(); if (!c.list.length) hooks.redraw = null }
  if (!c.list.length) { hold = false; c = await census() }           // the game does not draw while its clock stands still
  if (!c.list.length) return { nothing: true }
  for (let i = 0; i < 3; i++) await frame()
  let a = await look(); const noise = { changed: 0, worst: 0 }
  if (!a) return { nothing: true }
  const calm = async () => { noise.changed = noise.worst = 0; a = await look(); for (let i = 0; i < 3; i++) { const d = difference(a.data, (await look()).data, a.w, a.h); noise.changed = Math.max(noise.changed, d.changed); noise.worst = Math.max(noise.worst, d.worst) } }
  await calm()
  if (noise.worst > 3 && hold && repeat && !hooks.redraw) { hooks.redraw = repeat; await frame(); c = await census(); if (c.list.length) await calm(); else { hooks.redraw = null; c = await census() } }
  const restless = noise.worst > 8
  const base = median([await frame(), await frame(), await frame(), await frame(), await frame()]), pairs = base > 80 ? 4 : base > 25 ? 6 : base > 8 ? 12 : 30

  async function measure(t) {
    const gains = [], settle = async n => { for (let i = 0; i < n; i++) await frame(t.during) }
    let before = await frame(even), pic = null
    for (let i = 0; i < pairs; i++) {
      if (t.begin) { t.begin(); await settle(t.settle ?? 2) }
      const x = t.begin ? median([await frame(t.during ?? even), await frame(t.during ?? even), await frame(t.during ?? even)]) : await frame(t.during)
      if (i === 0 && t.kind === 'cure') { pic = await look(t.during); pic = { w: pic.w, h: pic.h, data: pic.data } }
      if (t.begin) { t.end(); for (let k = 0; k < (t.settle ?? 2); k++) await frame() }
      const after = t.begin ? median([await frame(even), await frame(even), await frame(even)]) : await frame(even)
      gains.push((before + after) / 2 - x); before = after
    }
    const gain = median(gains), spread = 1.4826 * median(gains.map(g => Math.abs(g - gain))) / Math.sqrt(gains.length)
    const r = { id: t.id, kind: t.kind, title: t.title, what: t.what, assume: t.assume, objects: t.objects, into: t.into, gain, error: 2.5 * spread, sure: Math.abs(gain) > 2.5 * spread && Math.abs(gain) > base * 0.02 }
    if (pic) { const b = await look(), d = b.w === pic.w && b.h === pic.h ? difference(b.data, pic.data, b.w, b.h) : { changed: 1, worst: 255 }; r.picture = { ...d, same: !restless && same(d, noise) } }
    return r
  }
  const out = [], failed = []
  const run = async t => { if (left() < 0) { failed.push(`${t.title}: no time left`); return null } try { const r = await measure(t); out.push(r); return r } catch (e) { try { t.end?.() } catch {} ; failed.push(`${t.title}: ${e.message}`); return null } finally { t.done?.() } }

  frames.trying = true
  const kin = d => d.label ? d.label.replace(/[\s_.-]*\d+$/, '') || d.label : d.key
  const { list } = c, flat = a.kind === 'canvas 2D', g = gl.main(), sum = (l, f) => l.reduce((s, d) => s + f(d), 0)
  const cost = (id, title, skip, what) => run({ id, kind: 'cost', title, what, during: { skip } })
  await cost('drawing', 'Everything that is drawn', () => true)
  if (flat) {
    for (const k of new Set(list.map(d => d.kind))) await cost(`2d-${k}`, `Drawing: ${k}`, d => d.kind === k, [{ draws: list.filter(d => d.kind === k).length }])
    const from = l => { const m = new Map(); for (const d of l) m.set(d.from, (m.get(d.from) ?? 0) + 1); return [...m].sort((x, y) => y[1] - x[1]).slice(0, 4).map(([at, draws]) => ({ at, draws })) }
    const glow = list.filter(d => d.glow), filter = list.filter(d => d.filter), hidden = list.filter(d => d.hidden), big = list.filter(d => d.waste > 4)
    if (glow.length) await run({ id: 'glow', kind: 'cost', title: 'Glow and soft shadows (shadowBlur)', what: from(glow), during: { glow: true } })
    if (filter.length) await run({ id: 'filter', kind: 'cost', title: 'Canvas filters', what: from(filter), during: { filter: true } })
    if (hidden.length) await run({ id: 'hidden', kind: 'cure', title: 'Skip what lies outside the canvas', objects: hidden.length, what: from(hidden), during: { hidden: true } })
    if (big.length) { await run({ id: 'fit', kind: 'cure', title: 'Use pictures in the size they are shown', objects: big.length, what: [...new Map(big.map(d => [d.source + d.size, { name: d.source, size: d.size, shown: d.shown, at: d.from }])).values()].slice(0, 6), during: { fit: true } }); canvas.forget() }
  } else {
    if (g?.drew) await run({ id: 'pixels', kind: 'cost', title: 'Filling pixels', during: { pixel: true } })
    const shadow = list.filter(d => d.shadow)
    if (shadow.length) await cost('shadows', 'Shadow pass', d => d.shadow, [{ draws: shadow.length, triangles: sum(shadow, d => d.tris) }])
    const passes = new Map(); for (const d of list) if (!d.shadow) passes.set(d.pass, [...passes.get(d.pass) ?? [], d])
    if (passes.size > 1) for (const [p, l] of [...passes].slice(0, 14)) await cost(`pass-${p}`, l[0].passLabel || `${l.length === 1 && l[0].tris <= 2 ? 'Full-screen effect' : 'Pass'}${l[0].w ? ` ${l[0].w}x${l[0].h}` : ''}${l[0].target ? '' : ' to the screen'}`, d => d.pass === p, [{ draws: l.length, triangles: sum(l, d => d.tris) }])
    const by = new Map(); for (const d of list) { const s = by.get(kin(d)) ?? { key: kin(d), name: d.label ? kin(d) : '', draws: 0, triangles: 0, shadowDraws: 0 }; s.draws++; s.triangles += d.tris; if (d.shadow) s.shadowDraws++; by.set(s.key, s) }
    const some = [...by.values()], top = [...new Set([...[...some].sort((x, y) => y.triangles - x.triangles).slice(0, 5), ...[...some].sort((x, y) => y.draws - x.draws).slice(0, 4)])]
    if (some.length > 1) for (const s of top) await cost(`object-${s.key}`, s.name || `Shader and geometry ${s.key}`, d => kin(d) === s.key, [{ draws: s.draws, shadowDraws: s.shadowDraws, triangles: s.triangles }])

    if (g?.two && g.drew) {
      const ask = []; await frame({ ask }); for (let i = 0; i < 4; i++) await frame()
      const unseen = new Map(); for (const [G, q, d] of ask.filter(Boolean)) { if (G.getQueryParameter(q, 0x8867) && !G.getQueryParameter(q, 0x8866)) unseen.set(d.i, d); G.deleteQuery(q) }
      if (unseen.size && ask.length >= list.length) {
        const l = [...unseen.values()], names = new Map(); for (const d of l) if (!d.shadow) names.set(kin(d), (names.get(kin(d)) ?? 0) + 1)
        await run({ id: 'hidden', kind: 'cure', title: 'Skip objects that never reach the picture', objects: l.length, what: [{ draws: l.length, of: list.length, inShadowPass: l.filter(d => d.shadow).length, triangles: sum(l, d => d.tris), names: [...names].sort((x, y) => y[1] - x[1]).slice(0, 6).map(([n, k]) => `${n}${k > 1 ? ` x${k}` : ''}`) }], during: { skip: d => unseen.has(d.i) } })
      }
    }
    if (three.scene) for (const t of threeTrials()) await run(t)
  }

  // Smaller textures and lighter models: as far as the picture allows.
  const textures = [], models = []
  if (!flat && g?.two && g.drew && !restless) {
    const names = textureNames(gl.id), used = new Set(list.flatMap(d => d.textures))
    const big = [...g.textures.values()].filter(r => used.has(r.id) && r.target === 0x0de1 && r.mips && Math.min(r.w, r.h) >= 256 && gl.bytes(r) > 5e5).sort((x, y) => gl.bytes(y) - gl.bytes(x)).slice(0, 24)
    for (const r of big) {
      let level = 0
      while (level < 3 && Math.min(r.w, r.h) >> (level + 1) >= 64 && left() > 0) { gl.shrink(g, r.id, level + 1); await frame(); const p = await look(); gl.shrink(g, r.id, 0); await frame(); const d = difference((await look()).data, p.data, p.w, p.h); if (!same(d, noise)) break; level++ }
      textures.push({ id: r.id, name: names.get(r.id) ?? '', from: r.from, w: r.w, h: r.h, bytes: gl.bytes(r), level })
    }
  }
  if (!flat && three.scene && MeshoptSimplifier.supported && !restless) {
    await MeshoptSimplifier.ready
    const heavy = lighter(MeshoptSimplifier)
    for (const m of heavy) try {
      let share = 1
      for (const s of [0.5, 0.25, 0.1]) { if (left() < 0) break; m.use(s); await frame(); await frame(); const p = await look(); m.use(1); await frame(); const d = difference((await look()).data, p.data, p.w, p.h); if (!same(d, noise)) break; share = s }
      models.push({ name: m.name, triangles: m.triangles, copies: m.copies, share }); m.share = share
    } catch (e) { m.use(1); failed.push(`${m.name}: ${e.message}`) }
    const ok = heavy.filter(m => m.share < 1)
    if (ok.length) await run({ id: 'lighter', kind: 'cure', title: 'Lighter versions of heavy models', objects: ok.length, what: ok.map(m => ({ name: m.name, triangles: m.triangles, enough: Math.round(m.triangles * m.share), copies: m.copies })), settle: 3, begin() { ok.forEach(m => m.use(m.share)) }, end() { ok.forEach(m => m.use(1)) } })
  }
  frames.trying = false; const still = !!hooks.redraw; hooks.redraw = null
  const again = await census()
  return { kind: a.kind, w: a.w, h: a.h, hold, still, restless, base, noise, draws: list.length, triangles: sum(list, d => d.tris), programs: c.now.programs, uniforms: c.now.uniforms, passes: new Set(list.map(d => d.pass)).size, trials: out, textures, models, failed, restored: again.list.length === list.length }
}
export { surface }
