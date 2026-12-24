// Knows what the game is still waiting for, so that a file always arrives in the same frame.
import { breathe, pause, real } from './clock.js'
const W = globalThis, open = new Set(), workers = new Map()
const track = p => { const job = { since: real.now() }; open.add(job); const done = () => open.delete(job); p.then(done, done); return p }
const wrap = (o, names) => { for (const n of names) { const f = o?.[n]; if (typeof f === 'function') o[n] = function (...a) { const r = f.apply(this, a); return r?.then ? track(r) : r } } }

export function install() {
  wrap(W, ['fetch', 'createImageBitmap']); wrap(W.Response?.prototype, ['arrayBuffer', 'blob', 'json', 'text']); wrap(W.Blob?.prototype, ['arrayBuffer', 'text'])
  wrap(W.WebAssembly, ['compile', 'instantiate', 'compileStreaming', 'instantiateStreaming']); wrap(W.HTMLImageElement?.prototype, ['decode'])
  wrap(W.BaseAudioContext?.prototype, ['decodeAudioData']); wrap(W.FontFace?.prototype, ['load'])
  const send = XMLHttpRequest.prototype.send
  XMLHttpRequest.prototype.send = function (...a) { track(new Promise(r => this.addEventListener('loadend', r, { once: true }))); return send.apply(this, a) }
  const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')
  Object.defineProperty(HTMLImageElement.prototype, 'src', { ...src, set(v) { if (v) track(new Promise(r => { this.addEventListener('load', r, { once: true }); this.addEventListener('error', r, { once: true }) })); src.set.call(this, v) } })
  if (W.Worker) {
    const post = W.Worker.prototype.postMessage
    W.Worker = class extends W.Worker { constructor(...a) { super(...a); workers.set(this, { owed: 0, silent: 0 }); this.addEventListener('message', () => { const w = workers.get(this); w.owed = 0; w.silent = 0 }) } }
    W.Worker.prototype.postMessage = function (...a) { const w = workers.get(this); if (w) w.owed = real.now(); return post.apply(this, a) }
  }
}
export const busy = () => {
  const t = real.now(); let n = 0
  for (const j of open) if (t - j.since < 15000) n++; else open.delete(j)
  // A worker that never answers is not waited for more than a few times.
  for (const w of workers.values()) if (w.owed && w.silent < 5) { if (t - w.owed < 60) n++; else { w.owed = 0; w.silent++ } }
  return n
}
export async function settled(limit = 15000) { for (const t = real.now(); busy() && real.now() - t < limit;) { await breathe(); if (busy()) await pause(1) } }
