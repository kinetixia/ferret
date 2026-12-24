// The game's clock. In step mode every frame lasts exactly 1/60 s of game time however long it really took,
// so two runs show the same scene and can be compared frame by frame.
const W = globalThis
export const real = {
  now: performance.now.bind(performance), raf: W.requestAnimationFrame.bind(W),
  setTimeout: W.setTimeout.bind(W), clearTimeout: W.clearTimeout.bind(W), random: Math.random,
}
export const STEP = 1000 / 60
export const hooks = { begin: [], end: [], sync: [], redraw: null }          // run around every frame
export const frames = { count: 0, live: [], errors: [], trying: false, broke: null }          // trying: a trial is on, its errors are ferret's fault
let now = 0, seed = 0x2f6e2b1, ids = 1e6
const timers = new Map(), waiting = new Map()

const random = () => { let t = seed += 0x6d2b79f5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296 }
const attempt = (f, ...a) => { try { typeof f === 'function' ? f.apply(W, a) : f?.handleEvent?.(...a) } catch (e) { frames.broke = e; if (frames.trying) return false; if (frames.errors.length < 20) frames.errors.push(String(e?.stack ?? e).slice(0, 400)); real.setTimeout(() => { throw e }) } return true }

// Lets promises and queued messages run between two frames.
const door = new MessageChannel(), through = []
door.port1.onmessage = () => through.shift()?.()
export const breathe = () => new Promise(r => { through.push(r); door.port2.postMessage(0) })
export const pause = ms => new Promise(r => real.setTimeout(r, ms))

export function install({ mode, epoch }) {
  if (mode === 'live') {
    let before = 0
    W.requestAnimationFrame = f => real.raf(ts => {
      if (ts !== before) { frames.live.push([ts, 0]); before = ts; frames.count++ }
      const t = real.now(); try { f(ts) } finally { frames.live[frames.live.length - 1][1] += real.now() - t }
    })
    return
  }
  const RealDate = W.Date
  RealDate.now = () => Math.floor(epoch + now)
  W.Date = new Proxy(RealDate, { construct: (D, a, to) => Reflect.construct(D, a.length ? a : [epoch + now], to), apply: () => new RealDate(epoch + now).toString() })
  performance.now = () => now
  Math.random = random
  W.requestAnimationFrame = f => { waiting.set(++ids, f); return ids }
  W.cancelAnimationFrame = id => { waiting.delete(id) }
  const timer = every => (f, ms = 0, ...a) => {
    if (typeof f !== 'function') return real.setTimeout(f, ms)
    const wait = Math.max(1, +ms || 0); timers.set(++ids, { at: now + wait, every: every ? Math.max(wait, 4) : 0, f, a }); return ids
  }
  const clear = id => { timers.delete(Number(id)) || real.clearTimeout(id) }
  W.setTimeout = timer(false); W.setInterval = timer(true); W.clearTimeout = clear; W.clearInterval = clear
  W.requestIdleCallback = f => W.setTimeout(() => f({ didTimeout: false, timeRemaining: () => 8 }), 1)
  W.cancelIdleCallback = clear
}

function runTimers(until) {
  for (let guard = 0; guard < 5000; guard++) {
    let id, next = null
    for (const [k, t] of timers) if (t.at <= until && (!next || t.at < next.at)) { next = t; id = k }
    if (!next) break
    now = Math.max(now, next.at)
    if (next.every) next.at = now + next.every; else timers.delete(id)
    attempt(next.f, ...next.a)
  }
  now = until
}

// One frame. With hold the clock stands still, so the same picture is drawn again.
// Returns [ms of the game's own code, ms until the graphics work was finished].
export async function tick(hold = false) {
  const kept = seed, callbacks = []
  for (const f of hooks.begin) f()
  const t0 = real.now()
  if (!hold) runTimers(now + STEP)
  // Some games move a little with every call, even when the clock stands. Then only the drawing is repeated.
  if (hold && hooks.redraw) hooks.redraw()
  else for (const [id, f] of waiting) { callbacks.push(f); waiting.delete(id) }
  // A game loop that a trial broke gets its next frame anyway.
  for (const f of callbacks) if (!attempt(f, now)) waiting.set(++ids, f)
  const t1 = real.now()
  for (const f of hooks.sync) { const p = f(); if (p) await p }
  const t2 = real.now()
  for (const f of hooks.end) f()
  if (hold) seed = kept
  frames.count++
  await breathe()
  return [t1 - t0, t2 - t0]
}
