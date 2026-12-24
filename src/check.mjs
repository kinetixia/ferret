// Before against after: both versions play the same route in turns on this computer, frame by frame.
import { open } from './run.mjs'
import { recorder, recording, save } from './store.mjs'
import { ms, mb, num, pct, median, mean, share, software } from './words.mjs'
import PAGE from 'ferret-page'

async function once(browser, game, extra, pictures) {
  const run = await open(browser, { ...game, ...extra })
  try {
    await run.ready(); const frames = [], shots = [], stops = pictures ? [0.1, 0.4, 0.7, 1] : [1]
    for (const s of stops) { frames.push(...await run.play(Math.round(run.length * s))); if (pictures) shots.push(await run.picture()) }
    const facts = await run.facts(), t = frames.map(f => f[1])
    return { mean: mean(t), median: median(t), slow: share(t, 0.99), script: mean(frames.map(f => f[0])), draws: mean(frames.map(f => f[2])), triangles: mean(frames.map(f => f[3])), graphics: facts.textureBytes + facts.otherBytes, heap: await run.heap(), errors: run.errors, missing: [...run.missing].filter(u => !/favicon\.ico/.test(u)).length, shots, facts, frames: t }
  } finally { await run.close() }
}
async function comparePictures(browser, pairs) {
  const tab = await browser.tab()
  try {
    await tab.send('Page.enable'); await tab.run(`globalThis.__ferretCompare = true; ${PAGE}; 0`)
    const out = []
    for (const [a, b, sheet] of pairs) out.push(await tab.run(`(async () => {
      const load = async s => { const i = await createImageBitmap(await (await fetch('data:image/png;base64,' + s)).blob()), c = new OffscreenCanvas(i.width, i.height), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(i, 0, 0); return { i, w: i.width, h: i.height, d: g.getImageData(0, 0, i.width, i.height).data } }
      const [a, b] = await Promise.all([load(${JSON.stringify(a)}), load(${JSON.stringify(b)})])
      const r = a.w === b.w && a.h === b.h ? __ferretDiff.difference(a.d, b.d, a.w, a.h) : { changed: 1, worst: 255, x: 0, y: 0 }
      if (!${!!sheet}) return r
      const k = Math.min(1, 800 / a.w), w = Math.round(a.w * k), h = Math.round(a.h * k), c = new OffscreenCanvas(w * 2 + 8, h), g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, h); g.drawImage(a.i, 0, 0, w, h); g.drawImage(b.i, w + 8, 0, w, h)
      if (r.worst > 6) { g.strokeStyle = '#ff2d55'; g.lineWidth = 3; for (const o of [0, w + 8]) g.strokeRect(o + r.x * k - 30, r.y * k - 30, 60, 60) }
      const u = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.85 })).arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); r.sheet = btoa(s); return r
    })()`))
    return out
  } finally { await tab.close() }
}

export async function check(browser, game, say, { from = 'before' } = {}) {
  const old = await recording(from); if (!old) throw new Error('There is nothing to compare with yet. Run hunt first, then change the game.')
  const A = [], B = [], record = recorder(game.url), before = { url: old.url, replay: old }
  say('Before and after take turns:')
  const a = async p => { A.push(await once(browser, game, before, p)); say(`  before  ${ms(A.at(-1).mean)} per frame`) }
  let after = { record }
  const b = async p => { B.push(await once(browser, game, after, p)); if (after.record) { await record.save('after'); const r = await recording('after'); after = { url: r.url, replay: r } } say(`  after   ${ms(B.at(-1).mean)} per frame`) }
  await a(true); await b(true); await b(false); await a(true)
  for (let i = 0; i < 2; i++) { const s = stats(A, B)('mean'); if (Math.abs(s.change) > s.noise * 1.5 || s.noise < 0.03) break; await a(false); await b(false) }
  const size = async files => { const m = new Set(); let n = 0; for (const f of files.values()) if (!m.has(f.name)) { m.add(f.name); n += Buffer.from(await old.body(f.name), 'base64').length } return n }
  const download = { before: await size(old.files), after: [...record.bodies.values()].reduce((s, x) => s + x.length, 0) }; download.change = download.after / download.before - 1
  return judge(browser, A, B, download)
}
const stats = (A, B) => k => { const x = A.map(r => r[k]), y = B.map(r => r[k]), p = median(x), q = median(y), noise = Math.max((Math.max(...x) - Math.min(...x)) / p, (Math.max(...y) - Math.min(...y)) / q, 0.01) || 0.01; return { before: p, after: q, change: p ? q / p - 1 : 0, noise } }

// The verdict from several runs of both versions. The first runs of each carry pictures.
export async function judge(browser, A, B, download = null) {
  const stat = stats(A, B)

  const time = stat('mean'), slow = stat('slow'), script = stat('script'), clear = (s, least = 0.03) => Math.abs(s.change) > Math.max(least, s.noise) ? Math.sign(s.change) : 0
  const exact = { draws: stat('draws'), triangles: stat('triangles'), graphics: stat('graphics') }
  const calm = await comparePictures(browser, A[0].shots.map((s, i) => [s, A[1].shots[i]])), pics = await comparePictures(browser, A[0].shots.map((s, i) => [s, B[0].shots[i], true])), sheets = []
  let picture = 'same'
  for (const [i, p] of pics.entries()) { const n = calm[i]; p.same = p.worst <= Math.max(6, n.worst * 1.3 + 2) && p.changed <= n.changed + 0.0015; sheets.push(await save(`check/${i + 1}.jpg`, Buffer.from(p.sheet, 'base64'))); delete p.sheet; if (!p.same) picture = 'changed' }
  const restless = calm.some(n => n.worst > 12)
  const faster = clear(time) < 0, slower = clear(time) > 0 || clear(slow, 0.15) > 0 && !(clear(time) < 0), lighter = [exact.graphics.change, download?.change ?? 0].some(c => c < -0.03), heavier = [exact.graphics.change, download?.change ?? 0].some(c => c > 0.1)
  const broken = B[0].errors.filter(e => !A[0].errors.includes(e))
  const verdict = broken.length ? 'UNDO' : slower && !lighter ? 'UNDO' : slower || heavier && faster ? 'TRADE' : !faster && !lighter ? 'UNDO' : picture === 'changed' ? 'LOOK' : 'KEEP'
  return { verdict, time, slow, script, exact, download, picture, pictures: pics, restless, broken, sheets, missing: A[0].missing, card: B[0].facts.card, runs: A.length + B.length }
}
export function explain(c) {
  const out = [], row = (n, s, f) => out.push(`- ${n}: ${f(s.before)} -> ${f(s.after)} (${s.change > 0 ? '+' : ''}${pct(s.change)}${s.noise !== undefined && Math.abs(s.change) <= Math.max(0.03, s.noise) ? ', within noise' : ''})`)
  const why = { KEEP: 'It helps and the picture is the same.', LOOK: 'It helps, but the picture changed. Look at the pictures below before keeping it.', TRADE: 'One thing got better and another got worse. Decide by the numbers.', UNDO: c.broken.length ? 'The game now reports errors.' : c.time.change > c.time.noise ? 'It got slower.' : 'No gain that could be measured. Undo it, simpler code is worth more.' }
  out.push(`${c.verdict}. ${why[c.verdict]}`)
  row('Work per frame', c.time, ms); row('Slowest 1% of frames', c.slow, ms); if (c.script.before) row('Scripts', c.script, ms)
  row('Draws', c.exact.draws, num); row('Triangles', c.exact.triangles, num); row('Graphics memory', c.exact.graphics, mb); if (c.download) row('Files', c.download, mb)
  out.push(`- Picture: ${c.picture === 'same' ? 'the same at 4 places' : `changed at ${c.pictures.map((p, i) => p.same ? 0 : i + 1).filter(Boolean).join(', ')} of 4`}. Before left, after right: ${c.sheets.join(', ')}`)
  if (c.restless) out.push('- Even two runs of the old version look different here, so the picture check is weak. Look at the pictures yourself.')
  for (const e of c.broken) out.push(`- New error: ${e}`)
  if (c.missing) out.push(`- ${c.missing} files of the old version were not in the recording and came from the network.`)
  if (software(c.card)) out.push('- Measured without a real graphics card: drawing counts for too much here.')
  return out.join('\n')
}
