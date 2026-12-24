// Puts the findings into words. Sorted by what was measured, never by a rule of thumb.
import { ms, mb, num, pct, software } from './words.mjs'
const range = t => { const g = t.gains.map(x => x.gain); return g.length > 1 && Math.max(...g) - Math.min(...g) > Math.abs(t.gain) * 0.4 ? `, ${ms(Math.min(...g))} to ${ms(Math.max(...g))} by spot` : '' }
const cut = (s, n = 90) => s.length > n ? `…${s.slice(-n)}` : s
function detail(t) {
  const w = t.what ?? []
  if (t.id === 'instancing' || t.id === 'merging') return [`${num(t.objects)} objects become ${t.into} draws`, ...w.map(g => `${g.name}: ${g.objects} objects${g.geometries > 1 ? `, ${g.geometries} identical copies of the geometry` : ''}${g.materials > 1 ? `, ${g.materials} identical copies of the material` : ''}${g.moving ? `, ${g.moving} of them move` : ''}`)]
  if (t.id === 'own-material') return w.map(m => `${m.name}: used by ${m.uses} objects`)
  if (t.id === 'still-shadows') return w.map(g => `${g.lights} light${g.lights > 1 ? 's' : ''} with shadow maps ${g.sizes}, ${g.casters} casters, ${g.moving ? `${g.moving} moved on the route (${g.movers}). Shadows can only rest while nothing moves` : 'none moved on the route'}`)
  if (t.id === 'hidden' && w[0]?.of) return [`${w[0].draws} of ${w[0].of} draws${w[0].inShadowPass ? `, ${w[0].inShadowPass} of them in the shadow pass` : ''}, ${num(w[0].triangles)} triangles`, ...(w[0].names.length ? [`Mostly: ${w[0].names.join(', ')}`] : [])]
  if (t.id === 'lighter') return w.map(m => `${m.name}: ${num(m.triangles)} triangles, ${num(m.enough)} look the same${m.copies > 1 ? `, used ${m.copies} times` : ''}`)
  if (t.id === 'fit') return w.map(p => `${cut(p.name || 'picture')} is ${p.size}, shown as ${p.shown} (${cut(p.at, 70)})`)
  return w.map(d => [d.draws && `${num(d.draws)} draws`, d.shadowDraws && `${num(d.shadowDraws)} of them for shadows`, d.triangles && `${num(d.triangles)} triangles`, d.at && `from ${cut(d.at, 100)}`].filter(Boolean).join(', ')).filter(Boolean)
}
export function report(r) {
  const out = [], line = (s = '') => out.push(s), item = (s, more = []) => { line(`- ${s}`); more.forEach(m => line(`    ${m}`)) }, f = r.facts, slow = software(f.card)
  line(`GAME  ${r.url}  ${f.kind} ${f.w}x${f.h}${f.three ? `, three.js r${f.three.version}` : ''}${r.view.cpu > 1 ? `, phone view with a ${r.view.cpu} times slower processor` : ''}`)
  line(`Graphics card: ${f.card || 'unknown'}${slow ? '. This is no real card: drawing is far too slow here, so judge pixels and effects on a real one. Counts, pictures and script times hold.' : ''}`)
  if (r.errors.length || r.live.errors.length) item(`The game reports errors: ${cut([...r.errors, ...r.live.errors][0], 200)}`)
  line(); line('WHAT THE PLAYER GETS')
  item(`${r.live.fps.toFixed(0)} frames per second, slowest 1%: ${r.live.low.toFixed(0)}, ${r.live.stutters} stutters in ${r.live.seconds} s`)
  item(`Work per frame: ${ms(r.frames.median)}, slowest 1%: ${ms(r.frames.slow)}. For 60 frames per second it must stay under 16.7 ms`)
  item(`${num(r.frames.draws)} draws, ${num(r.frames.triangles)} triangles, ${num(r.frames.programs)} shader changes, ${mb(f.textureBytes + f.otherBytes)} graphics memory (textures ${mb(f.textureBytes)}), ${mb(r.memory.heap)} script memory`)
  item(`Load: ${mb(r.load.bytes)} in ${r.load.files} files, first picture after ${(r.live.firstPicture / 1000).toFixed(1)} s on this computer. Download alone takes ${(r.load.bytes * 8 / 20e6).toFixed(1)} s at 20 Mbit/s`)

  const cures = r.trials.filter(t => t.kind === 'cure' && t.same && t.sure && t.gain > 0), changed = r.trials.filter(t => t.kind === 'cure' && !t.same && t.sure && t.gain > 0), useless = r.trials.filter(t => t.kind === 'cure' && !(t.sure && t.gain > 0))
  line(); line('CURES THAT WORKED (tried in the running game, picture unchanged)')
  if (!cures.length) line('- none')
  for (const t of cures) item(`${t.title}: saves ${ms(t.gain)} of every frame (${pct(t.share)}${range(t)})`, detail(t))
  if (r.textures.length) { const saved = r.textures.reduce((s, t) => s + t.bytes * (1 - 1 / 4 ** t.level), 0); item(`Smaller textures: ${mb(saved)} less graphics memory`, r.textures.slice(0, 10).map(t => `${t.name || `texture made at ${cut(t.from, 70)}`}: ${t.w}x${t.h}, ${t.w >> t.level}x${t.h >> t.level} looks the same`)) }
  if (r.textures.length || cures.some(t => t.id === 'lighter')) line(`  Judged at ${f.w}x${f.h} on this route. On a bigger screen or closer up, more detail may be needed.`)
  if (f.idle.length) item(`${f.idle.length} ${f.idle.length > 1 ? 'textures were' : 'texture was'} loaded but never shown on this route: ${mb(f.idle.reduce((s, t) => s + t.bytes, 0))}`, f.idle.slice(0, 5).map(t => `${t.w}x${t.h} from ${cut(t.from, 90)}`))
  if (changed.length) { line(); line('FASTER, BUT THE PICTURE CHANGED OR COULD NOT BE JUDGED'); for (const t of changed) item(`${t.title}: ${ms(t.gain)} (${pct(t.share)})`, detail(t)) }
  if (useless.length) { line(); line('NOT WORTH IT (tried, no clear gain)'); for (const t of useless) item(`${t.title}${t.objects ? ` (${num(t.objects)})` : ''}`) }

  line(); line('WHERE THE TIME GOES (time saved when this part is left out; parts overlap)')
  item(`The game's own scripts, with the drawing calls they make: ${ms(r.scripts.perFrame)} per frame`)
  const costs = r.trials.filter(t => t.kind === 'cost' && t.sure && t.gain > 0 && (t.share > 0.03 || t.id === 'drawing')).slice(0, 14); for (const t of costs) item(`${t.title}: ${ms(t.gain)} (${pct(t.share)}${range(t)})${detail(t).length === 1 ? `, ${detail(t)[0]}` : ''}`, detail(t).length > 1 ? detail(t) : [])
  line(); line('SCRIPTS (per frame; own time includes browser calls made directly)')
  if (r.scripts.parts?.length > 2) item(`By part: ${r.scripts.parts.filter(p => p.time > 0.02).map(p => `${p.name} ${ms(p.time)}`).join(', ')}`)
  const own = r.scripts.functions.filter(x => x.self > 0.02).sort((a, b) => b.self - a.self).slice(0, 8), game = r.scripts.functions.filter(x => !x.library && x.total > 0.05).sort((a, b) => b.total - a.total).slice(0, 8)
  for (const x of own) item(`${x.name}  ${cut(x.at)}: own ${ms(x.self)}, with everything it calls ${ms(x.total)}${x.library ? ' (library)' : ''}`)
  const rest = game.filter(x => !own.includes(x)); if (rest.length) line(`- Also long with everything they call: ${rest.map(x => `${x.name} ${cut(x.at, 60)} ${ms(x.total)}`).join('; ')}`)
  if (r.scripts.allocated > 20000 || r.scripts.garbage > 0.2) item(`${mb(r.scripts.allocated)} of new objects per frame, clearing them takes ${ms(r.scripts.garbage)}`, r.scripts.makers.slice(0, 4).map(x => `${x.name}  ${cut(x.at)}: ${mb(x.self)}`))
  const waits = f.stalls.filter(s => s.ms / f.frames > 0.05); if (waits.length) item('Scripts wait for the graphics card', waits.map(s => `${s.name} ${num(s.n)} times, ${ms(s.ms)} in total: ${cut(s.from, 100)}`))

  const h = f.hitches.filter(x => x.ms > 4), m = r.memory
  if (h.length || m.heapPerSecond || m.graphicsPerSecond || m.thingsPerSecond) {
    line(); line('STUTTERS AND MEMORY')
    const by = new Map(); for (const x of h) { const k = `${x.what}|${x.from}`, s = by.get(k) ?? { ...x, n: 0, sum: 0, top: 0 }; s.n++; s.sum += x.ms; s.top = Math.max(s.top, x.ms); by.set(k, s) }
    for (const s of [...by.values()].sort((a, b) => b.sum - a.sum).slice(0, 5)) item(`${s.what} during play${s.size ? ` (${s.size})` : ''}: ${s.n} times, up to ${ms(s.top)}, ${cut(s.from, 100)}`)
    if (m.heapPerSecond) item(`Script memory kept growing after cleaning: ${mb(m.heapPerSecond)} per second`)
    if (m.graphicsPerSecond || m.thingsPerSecond) item(`Graphics memory kept growing: ${mb(m.graphicsPerSecond)} and ${m.thingsPerSecond.toFixed(1)} textures or buffers per second. ${m.loading ? 'The game was still loading files during this time, so stand still for a while on the route before you call it a leak' : 'Something is made again and again and never freed'}`)
  }
  line(); line('LOADING')
  if (r.lost.length) item(`Not found: ${r.lost.slice(0, 5).map(u => cut(u)).join(', ')}`)
  for (const x of r.load.biggest.slice(0, 5)) item(`${cut(x.url)}: ${mb(x.bytes)}`)
  if (r.load.packed?.length) item(`Sent without compression. With gzip on the host: ${r.load.packed.map(p => `${cut(p.url, 50)} ${mb(p.bytes)} to ${mb(p.gzip)}`).join('; ')}`)
  if (f.shaderMs > 100) item(`Building ${f.shaders} shaders took ${ms(f.shaderMs)}`)
  const bad = r.spots.filter(s => s.restless)
  if (bad.length) { line(); line(`Note: at ${bad.map(s => `${s.at.toFixed(1)} s`).join(', ')} the picture changes by itself from frame to frame, so cures could not be judged by their picture there. Times still count.`) }
  const failed = [...new Set(r.spots.flatMap(s => s.failed))]; if (failed.length) line(`Could not be tried: ${failed.slice(0, 6).join('; ')}`)
  return out.join('\n')
}
