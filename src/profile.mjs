// Turns the browser's sampling profile into time per function of the game, with the original file and line.
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
export function decodeMap(map) {
  const lines = []; let src = 0, line = 0, col = 0
  for (const l of map.mappings.split(';')) {
    const row = []; let out = 0
    for (const seg of l.split(',')) {
      if (!seg) continue
      const n = []; let v = 0, s = 0
      for (const ch of seg) { const d = B64.indexOf(ch); v += (d & 31) << s; if (d & 32) s += 5; else { n.push(v & 1 ? -(v >> 1) : v >> 1); v = 0; s = 0 } }
      out += n[0]; if (n.length > 1) { src += n[1]; line += n[2]; col += n[3]; row.push([out, src, line]) }
    }
    lines.push(row)
  }
  return (l, c) => { const row = lines[l]; if (!row?.length) return null; let hit = row[0]; for (const s of row) { if (s[0] > c) break; hit = s } return { file: map.sources[hit[1]], line: hit[2] + 1 } }
}
async function mapFor(url, text) {
  const m = text?.match(/\/\/[#@] sourceMappingURL=(\S+)\s*$/); if (!m) return null
  try {
    const where = new URL(m[1], url)
    const raw = where.protocol === 'data:' ? Buffer.from(m[1].slice(m[1].indexOf(',') + 1), m[1].includes(';base64') ? 'base64' : 'utf8').toString() : where.protocol === 'file:' ? await readFile(fileURLToPath(where), 'utf8') : await (await fetch(where, { signal: AbortSignal.timeout(5000) })).text()
    return decodeMap(JSON.parse(raw))
  } catch { return null }
}
const LIBRARY = /node_modules|\/(deps|vendor|libs?)\/|three(\.core|\.module|\.webgpu)?(\.min)?\.js|phaser|pixi|babylon|playcanvas|cannon|rapier|ammo|matter/i
const short = u => { try { const p = new URL(u, 'http://x/'); return decodeURIComponent(p.pathname).replace(/^\//, '') || 'page' } catch { return u } }

// Which part of the game a file belongs to. The plugins that build a city are told apart, so that the right one is turned down.
const PARTS = [['kimpact (physics)', /(^|\/)(kimpact|crashsmith)\/|rapier|gen3d/i], ['ruckus (people, police)', /(^|\/)ruckus\//i], ['cobblecat (map)', /(^|\/)(cobblecat|streetsmith)\/|(^|\/)(city|mood)\.js$/i], ['ferret (sectors)', /(^|\/)ferret\/(web\/)?[a-z]+\.js$/i], ['three.js (drawing)', /(^|\/)three([./]|$)|(^|\/)three\.\w+(\.min)?\.js/i]]
const partOf = file => PARTS.find(([, r]) => r.test(file))?.[0]

export async function functions(nodes, weights, textOf) {
  const byId = new Map(nodes.map(n => [n.id, n])), up = new Map(), maps = new Map()
  for (const n of nodes) for (const c of n.children ?? []) up.set(typeof c === 'object' ? c.id : c, n.id)
  const ours = n => n.callFrame.url.startsWith('ferret:') || !n.callFrame.url || n.callFrame.url.startsWith('native')
  const here = process.cwd().replace(/\\/g, '/').replace(/^\//, '') + '/'
  const place = async f => {
    if (!maps.has(f.url)) maps.set(f.url, await mapFor(f.url, textOf(f.url)))
    const at = maps.get(f.url)?.(f.lineNumber, f.columnNumber)
    return at ? { file: at.file.replace(/^(\.\.\/)+/, '').replace(/^webpack:\/\/\/?/, '').replace(here, ''), line: at.line } : { file: short(f.url), line: f.lineNumber + 1 }
  }
  const out = new Map(), parts = new Map(), files = new Map(); let garbage = 0
  for (const n of nodes) { const f = n.callFrame, k = `${f.url}:${f.lineNumber}:${f.columnNumber}`; if (!ours(n) && !files.has(k)) files.set(k, f.url.startsWith('wasm:') ? '' : (await place(f)).file) }
  for (const [id, w] of weights) {
    let n = byId.get(id); if (!n) continue
    if (n.callFrame.functionName === '(garbage collector)') { garbage += w; continue }
    // Browser functions and ferret's own wrappers count for the game function that called them.
    while (n && ours(n)) n = byId.get(up.get(n.id))
    if (!n) continue
    // A sample counts for the plugin nearest to it, for three.js only when no plugin called it.
    let part = null; for (let m = n; m; m = byId.get(up.get(m.id))) { if (ours(m)) continue; const f = m.callFrame, p = partOf(files.get(`${f.url}:${f.lineNumber}:${f.columnNumber}`)); if (p && (!part || part.startsWith('three'))) part = p; if (part && !part.startsWith('three')) break }
    part ??= 'the game itself'; parts.set(part, (parts.get(part) ?? 0) + w)
    const seen = new Set(); let self = true
    for (let m = n; m; m = byId.get(up.get(m.id))) {
      if (ours(m)) continue
      const f = m.callFrame, k = `${f.url}:${f.lineNumber}:${f.columnNumber}`; if (seen.has(k)) { self = false; continue } seen.add(k)
      const r = out.get(k) ?? { name: f.functionName || '(unnamed)', f, self: 0, total: 0 }; r.total += w; if (self) r.self += w; out.set(k, r); self = false
    }
  }
  const list = [...out.values()].sort((a, b) => b.self - a.self), keep = new Set([...list.slice(0, 30), ...[...list].sort((a, b) => b.total - a.total).slice(0, 30)]), done = []
  for (const r of keep) { const p = await place(r.f); done.push({ name: r.name, self: r.self, total: r.total, at: `${p.file}:${p.line}`, library: LIBRARY.test(p.file) }) }
  return { list: done, garbage, parts: [...parts].map(([name, time]) => ({ name, time })).sort((a, b) => b.time - a.time) }
}
export const cpuWeights = p => { const w = new Map(); p.samples.forEach((id, i) => w.set(id, (w.get(id) ?? 0) + (p.timeDeltas[i + 1] ?? 0) / 1000)); return w }
export function heapNodes(head) { const nodes = [], w = new Map(); const walk = n => { nodes.push(n); if (n.selfSize) w.set(n.id, n.selfSize); n.children.forEach(walk) }; walk(head); return { nodes, weights: w } }
