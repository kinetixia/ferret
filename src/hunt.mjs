// The whole examination: what the player gets, where the time goes, and which cures work in the running game.
import { gzipSync } from 'node:zlib'
import { open } from './run.mjs'
import { recorder, recording, save, copy, has } from './store.mjs'
import { functions, cpuWeights, heapNodes } from './profile.mjs'
import { median, mean, share } from './words.mjs'

export async function hunt(browser, game, say) {
  const { url, view, route, epoch, spots: wanted, seconds } = game, result = { url, when: new Date().toISOString(), view, route: route.seconds }
  say('1/3  Playing normally: loading and real frame rate')
  let run = await open(browser, { url, mode: 'live', view, route, epoch })
  try {
    await run.ready(); const ready = run.took(), before = (await run.tab.run('__ferret.live()')).frames.length
    await run.playLive()
    const { first, frames } = await run.tab.run('__ferret.live()'), part = frames.slice(before + 1), gaps = part.slice(1).map((f, i) => f[0] - part[i][0]).filter(g => g > 0)
    const files = [...run.net.values()].filter(r => r.done && r.status < 400), from = Math.min(...files.map(f => f.at))
    result.lost = [...run.net.values()].filter(r => r.status >= 400 && !/favicon\.ico/.test(r.url)).map(r => r.url)
    result.live = { firstPicture: first, ready, fps: gaps.length > 5 ? 1000 / median(gaps) : part.length / route.seconds, low: gaps.length > 5 ? 1000 / share(gaps, 0.99) : 0, stutters: gaps.filter(g => g > Math.max(50, median(gaps) * 2.5)).length, seconds: route.seconds, errors: run.errors }
    result.load = { bytes: files.reduce((s, f) => s + f.bytes, 0), files: files.length, biggest: files.sort((a, b) => b.bytes - a.bytes).slice(0, 6).map(f => ({ url: f.url, bytes: f.bytes, from: (f.at - from) * 1000, took: (f.end - f.at) * 1000 })) }
  } finally { await run.close() }

  say('2/3  Playing the same route frame by frame: scripts, memory, recording the files')
  const record = recorder(url); let frames, facts
  run = await open(browser, { url, view, route, epoch, record })
  try {
    await run.ready(); const { tab } = run, half = Math.floor(run.length / 2), marks = []
    const mark = async () => { const f = await run.facts(); marks.push({ heap: await run.heap(), graphics: f.textureBytes + f.otherBytes, things: f.textures + f.others, files: run.net.size }) }
    await tab.send('Profiler.enable'); await tab.send('Profiler.setSamplingInterval', { interval: 250 })
    frames = await run.play(Math.min(30, run.length)); await mark()
    await tab.send('HeapProfiler.startSampling', { samplingInterval: 32768, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true }); await tab.send('Profiler.start')
    const a = frames.length; frames.push(...await run.play(half)); await mark(); frames.push(...await run.play())
    const cpu = (await tab.send('Profiler.stop')).profile, heap = (await tab.send('HeapProfiler.stopSampling')).profile; await mark()
    const n = frames.length - a, text = u => { const f = record.files.get(`GET ${u}`); return f ? record.bodies.get(f.name).toString('utf8') : null }
    const scripts = await functions(cpu.nodes, cpuWeights(cpu), text), h = heapNodes(heap.head), made = await functions(h.nodes, h.weights, text)
    result.scripts = { perFrame: mean(frames.slice(a).map(f => f[0])), garbage: scripts.garbage / n, parts: scripts.parts.map(p => ({ ...p, time: p.time / n })), functions: scripts.list.map(f => ({ ...f, self: f.self / n, total: f.total / n })), allocated: [...h.weights.values()].reduce((x, y) => x + y, 0) / n, makers: made.list.map(f => ({ ...f, self: f.self / n, total: f.total / n })).sort((x, y) => y.self - x.self).slice(0, 6) }
    facts = await run.facts()
    const steps = [half - 30, run.length - half].map(f => f / 60), growing = k => { const [p, q, r] = marks.map(m => m[k]); const a = (q - p) / steps[0], b = (r - q) / steps[1]; return a > 0 && b > a / 3 && r - p > (k === 'things' ? 10 : 1e5) ? b : 0 }, much = v => v > 1e5 ? v : 0
    result.memory = { heap: marks.at(-1).heap, heapPerSecond: much(growing('heap')), graphicsPerSecond: growing('graphics'), thingsPerSecond: growing('things'), loading: marks.at(-1).files > marks[0].files }
    result.facts = facts; result.errors = run.errors
    const plain = /\.(m?js|json|css|svg|wasm|glb|gltf|bin|obj|fbx|txt|html?)(\?|$)/i; result.load.packed = [...record.files].map(([k, f]) => { const body = record.bodies.get(f.name), live = [...run.net.values()].find(r => k === `GET ${r.url}`); return plain.test(k) && !live?.encoding && body.length > 60000 ? { url: k.slice(4), bytes: body.length, gzip: gzipSync(body).length } : null }).filter(f => f && f.gzip < f.bytes * 0.85).sort((x, y) => (y.bytes - y.gzip) - (x.bytes - x.gzip)).slice(0, 6)
  } finally { await run.close() }
  const total = frames.map(f => f[1]), smooth = total.map((_, i) => median(total.slice(Math.max(0, i - 4), i + 5)))
  result.frames = { median: median(total), slow: share(total, 0.99), worst: Math.max(...total), draws: median(frames.map(f => f[2])), triangles: median(frames.map(f => f[3])), programs: median(frames.map(f => f[6])), uniforms: median(frames.map(f => f[7])), stalls: mean(frames.map(f => f[5])) }
  await record.save('now'); await copy('now', 'before'); if (!await has('first/index.json')) await copy('now', 'first')

  say('3/3  Trying things in the running game')
  const spots = new Set([smooth.indexOf(Math.max(...smooth.slice(Math.min(30, frames.length >> 2))))]); for (const at of [0.15, 0.85, 0.5, 0.33, 0.67]) { if (spots.size >= wanted) break; const f = Math.round(at * frames.length); if ([...spots].every(s => Math.abs(s - f) > frames.length * 0.1)) spots.add(f) }
  run = await open(browser, { url, view, route, epoch, replay: await recording('before') }); const seen = []
  try {
    await run.ready()
    for (const at of [...spots].sort((a, b) => a - b)) {
      await run.play(at); await run.picture().then(p => save(`spots/${at}.png`, Buffer.from(p, 'base64'))).catch(() => {})
      const s = await run.tab.run(`__ferret.survey({ seconds: ${seconds} })`); say(`     at ${(at / 60).toFixed(1)} s: ${s.nothing ? 'nothing was drawn' : `${s.trials.length} trials`}`)
      if (!s.nothing) seen.push({ at: at / 60, ...s })
    }
  } finally { await run.close() }
  result.spots = seen.map(({ trials, textures, models, ...s }) => s)
  Object.assign(result, together(seen))
  return result
}

// A cure only counts when the picture stayed the same at every spot.
function together(seen) {
  const trials = new Map(), textures = new Map(), models = new Map()
  for (const s of seen) {
    for (const t of s.trials) { const k = `${t.id.replace(/^(object|pass)-.*/, '$1')}|${t.title}`, r = trials.get(k) ?? { ...t, gains: [], same: true, spots: 0 }; r.gains.push({ at: s.at, gain: t.gain, error: t.error, sure: t.sure, share: t.gain / s.base }); r.spots++; if (t.picture && !t.picture.same || t.assume === 'moving') r.same = false; if ((t.objects ?? 0) > (r.objects ?? 0)) { r.what = t.what; r.objects = t.objects; r.into = t.into } trials.set(k, r) }
    for (const t of s.textures) { const r = textures.get(t.id) ?? { ...t }; r.level = Math.min(r.level, t.level); if (t.name) r.name = t.name; textures.set(t.id, r) }
    for (const m of s.models) { const k = `${m.name}|${m.triangles}`, r = models.get(k) ?? { ...m }; r.share = Math.max(r.share, m.share); models.set(k, r) }
  }
  const list = [...trials.values()].map(({ gain, error, sure, picture, ...t }) => ({ ...t, gain: mean(t.gains.map(g => g.gain)) * t.spots / seen.length, share: mean(t.gains.map(g => g.share)) * t.spots / seen.length, sure: t.gains.some(g => g.sure) })).sort((a, b) => b.gain - a.gain)
  return { trials: list, textures: [...textures.values()].filter(t => t.level).sort((a, b) => b.bytes - a.bytes), models: [...models.values()].filter(m => m.share < 1) }
}
