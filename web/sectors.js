// Decides which pieces of a big or endless world are needed right now, in which quality, and in what order they are loaded.
// It knows nothing about the engine: load, show and drop come from outside. For three.js use openWorld from three.js, which does all that.
//   const sectors = new Sectors({ world, load: async (tile, level, signal) => thing, show: (thing, on) => {}, drop: thing => {} })
//   every frame: sectors.update({ x, y, z }, dt, { x, z })          the second point is the direction of view
// `world` is a world.json made by `ferret cut`, or for a world without an end a function (i, j, size) => ({ box, near, far }) or null.
// Levels: near (everything), far (light), wide (tiles of 2, 4, 8... sectors), data (collision, objects).
const never = Infinity
const distance = (b, p) => Math.hypot(Math.max(b[0] - p.x, 0, p.x - b[3]), Math.max(b[1] - p.y, 0, p.y - b[4]), Math.max(b[2] - p.z, 0, p.z - b[5]))

export class Sectors {
  constructor({ world, load, show = () => {}, drop = () => {}, prepare = null, weigh = null, size = world.size ?? 64, top = null, reach = {}, memory = 512e6, loads = 6, budget = 2, now = () => performance.now(), onError = () => {} }) {
    Object.assign(this, { load, show, drop, prepare, weigh, size, memory, loads, budget, now, onError })
    this.endless = typeof world === 'function'
    if (this.endless) { this.make = world; this.known = new Map(); this.top = top ?? size }
    else { this.maps = new Map([[size, new Map(world.sectors.map(s => [s.id, s]))], ...(world.wide ?? []).map(w => [w.size, new Map(w.sectors.map(s => [s.id, s]))])]); this.top = Math.max(...this.maps.keys()) }
    // near: up to here everything is drawn in full. data: collision and objects. fine: a tile of size S gives way to smaller ones closer than S * fine. end: nothing beyond.
    this.reach = { near: 70, data: 96, fine: 2, end: never, ...reach }
    this.slots = new Map(); this.squeeze = 1; this.time = 0; this.speed = { x: 0, y: 0, z: 0 }; this.eye = null; this.planned = null; this.dirty = true; this.running = 0; this.bytes = 0; this.shown = new Set(); this.split = new Set(); this.close = new Set(); this.queue = []; this.waiting = 0; this.gone = false
  }
  tile(i, j, size) {
    if (!this.endless) { const e = this.maps.get(size)?.get(`${i}_${j}`); return e ? e.tile ??= { i, j, size, id: e.id, box: e.box, entry: e, key: `${size}/${e.id}` } : null }
    const key = `${size}/${i}_${j}`; if (this.known.has(key)) return this.known.get(key)
    const e = this.make(i, j, size), t = e ? { i, j, size, id: `${i}_${j}`, box: e.box ?? [i * size, -1e4, j * size, (i + 1) * size, 1e4, (j + 1) * size], entry: e, key } : null
    this.known.set(key, t); return t
  }
  parts(t) { const out = []; for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) { const c = this.tile(t.i * 2 + a, t.j * 2 + b, t.size / 2); if (c) out.push(c) } return out }
  *tops(eye) {
    const S = this.top, end = Math.min(this.reach.end, this.endless ? this.reach.end : never)
    if (!this.endless && end === never) { for (const id of this.maps.get(S).keys()) { const [i, j] = id.split('_'); yield this.tile(+i, +j, S) } return }
    if (end === never) throw new Error('An endless world needs reach.end: how far the player can see, in metres.')
    for (let i = Math.floor((eye.x - end) / S); i <= Math.floor((eye.x + end) / S); i++) for (let j = Math.floor((eye.z - end) / S); j <= Math.floor((eye.z + end) / S); j++) { const t = this.tile(i, j, S); if (t && distance(t.box, { ...eye, y: Math.min(Math.max(eye.y, t.box[1]), t.box[4]) }) < end) yield t }
  }

  /** Call once per frame with the place of the camera. */
  update(eye, dt = 1 / 60, view = null) {
    if (this.gone) return
    this.time += dt; this.room = Math.max(this.budget, dt * 100) // when frames are long anyway, a tenth of them goes into loading
    if (this.eye) {
      const k = Math.min(1, dt * 4), jump = Math.hypot(eye.x - this.eye.x, eye.y - this.eye.y, eye.z - this.eye.z) > this.size * 1.5
      for (const a of ['x', 'y', 'z']) this.speed[a] = jump ? 0 : this.speed[a] + ((eye[a] - this.eye[a]) / Math.max(dt, 1e-3) - this.speed[a]) * k
    }
    this.eye = { x: eye.x, y: eye.y, z: eye.z }; this.view = view
    const p = this.planned
    if (this.dirty || !p || this.time - p.time > 0.5 || Math.hypot(eye.x - p.x, eye.y - p.y, eye.z - p.z) > this.size / 16) this.plan()
    this.pump()
  }
  far(t) { return Math.min(distance(t.box, this.eye), distance(t.box, this.ahead)) }
  want(t, level, d, first) {
    if (!t.entry[level] && t.size === this.size) return
    const key = `${level}/${t.key}`; let s = this.slots.get(key)
    if (!s) this.slots.set(key, s = { key, tile: t, level, state: 'idle', tries: 0, after: 0, bytes: 0, used: 0 })
    s.used = this.time; s.wanted = this.round
    let look = 1; if (this.view && d > this.size / 2) { const x = (t.box[0] + t.box[3]) / 2 - this.eye.x, z = (t.box[2] + t.box[5]) / 2 - this.eye.z; look = 1.5 - 0.5 * (x * this.view.x + z * this.view.z) / (Math.hypot(x, z) * Math.hypot(this.view.x, this.view.z) || 1) }
    s.order = first ? -1 : (d + this.size / 8) * look * (level === 'data' ? 0.5 : level === 'far' ? 0.7 : 1)
  }
  has(t, level) { return this.slots.get(`${level}/${t.key}`)?.state === 'ready' }
  lost(t, level) { const s = this.slots.get(`${level}/${t.key}`); return s?.state === 'lost' }

  // Walks down from the biggest tiles. Whatever is not loaded yet stays covered by the next coarser tile, so no hole ever opens.
  plan() {
    this.round = (this.round ?? 0) + 1; this.dirty = false; this.planned = { ...this.eye, time: this.time }
    const { reach, speed, eye } = this, q = this.squeeze; this.ahead = { x: eye.x + speed.x * 1.5, y: eye.y + speed.y * 1.5, z: eye.z + speed.z * 1.5 }
    const out = [], keep = (set, k, on) => { on ? set.add(k) : set.delete(k); return on }
    const visit = t => {
      const d = this.far(t)
      if (t.size === this.size) {
        if (d < reach.data) this.want(t, 'data', d)
        const e = t.entry, near = e.near && (keep(this.close, t.key, d < reach.near * q * (this.close.has(t.key) ? 1.12 : 1)) || !e.far), level = near ? 'near' : 'far', other = near ? 'far' : 'near'
        if (!e.near && !e.far) return []
        this.want(t, level, d)
        return this.has(t, level) ? [[t, level]] : e[other] && this.has(t, other) ? [[t, other]] : this.lost(t, level) ? [] : null
      }
      const finer = keep(this.split, t.key, d < Math.max(t.size * reach.fine * q, reach.near * q, reach.data) * (this.split.has(t.key) ? 1.1 : 1)), parts = this.parts(t)
      if (t.size === this.top) this.want(t, 'wide', d, true)
      if (!finer) { this.want(t, 'wide', d); if (this.has(t, 'wide')) return [[t, 'wide']] }
      if (!finer) { const got = parts.map(c => this.cover(c)); return got.length && got.every(Boolean) ? got.flat() : null } // the light tile is still on its way
      const got = parts.map(visit)
      return got.every(Boolean) ? got.flat() : this.has(t, 'wide') ? [[t, 'wide']] : t.size === this.top || !parts.length ? got.filter(Boolean).flat() : null
    }
    for (const t of this.tops(eye)) { const got = visit(t); if (got) out.push(...got) }
    const next = new Set(out.map(([t, level]) => this.slots.get(`${level}/${t.key}`)))
    for (const s of next) { s.used = this.time; if (s.thing && !this.shown.has(s)) this.show(s.thing, true, s.tile, s.level) }
    for (const s of this.shown) if (s.thing && !next.has(s)) this.show(s.thing, false, s.tile, s.level)
    this.shown = next; this.queue = []; this.waiting = 0
    for (const s of this.slots.values()) {
      if (s.wanted === this.round) { if (s.state !== 'ready' && s.state !== 'lost') this.waiting++; if (s.state === 'idle' && s.after <= this.time) this.queue.push(s) }
      else if (s.state === 'loading') { s.stop.abort(); this.slots.delete(s.key) }
      else if (s.state === 'idle' || s.state === 'lost') this.slots.delete(s.key)
      else if (s.level === 'data' && this.far(s.tile) > reach.data * 1.2 + 8) this.free(s)
    }
    this.queue.sort((a, b) => b.order - a.order); this.tidy()
    if (this.endless && this.known.size > 20000) { this.known.clear(); this.split.clear(); this.close.clear() }
  }
  // What is already here for a place, without asking for anything.
  cover(t) {
    if (t.size === this.size) { if (!t.entry.near && !t.entry.far) return []; const l = ['far', 'near'].find(l => this.has(t, l)); return l ? [[t, l]] : null }
    if (this.has(t, 'wide')) return [[t, 'wide']]
    const got = this.parts(t).map(c => this.cover(c)); return got.length && got.every(Boolean) ? got.flat() : null
  }
  free(s) { if (s.state === 'ready' || s.state === 'working') { this.bytes -= s.bytes; const on = this.shown.delete(s); if (s.thing) { if (on) this.show(s.thing, false, s.tile, s.level); this.drop(s.thing, s.tile, s.level) } } s.state = 'free'; this.slots.delete(s.key) }
  // Things that were left behind stay in memory until it is needed, so turning back costs nothing. If even the needed ones do not fit, the player sees a little less far in full quality.
  tidy() {
    if (this.bytes > this.memory) for (const s of [...this.slots.values()].filter(s => s.state === 'ready' && s.wanted !== this.round && !this.shown.has(s)).sort((a, b) => a.used - b.used)) { if (this.bytes <= this.memory * 0.9) break; this.free(s) }
    const q = this.squeeze
    if (this.bytes > this.memory && !this.waiting) this.squeeze = Math.max(0.25, q * 0.9)
    else if (q < 1 && this.bytes < this.memory * 0.6 && !this.waiting) this.squeeze = Math.min(1, q * 1.05)
  }
  pump() {
    while (this.running < this.loads && this.queue.length) {
      const s = this.queue.pop(); if (s.state !== 'idle' || this.slots.get(s.key) !== s) continue
      s.state = 'loading'; s.stop = new AbortController(); this.running++
      Promise.resolve().then(() => this.load(s.tile, s.level, s.stop.signal)).then(thing => {
        if (this.gone || s.stop.signal.aborted) { if (thing) this.drop(thing, s.tile, s.level); return }
        s.thing = thing; s.bytes = this.weigh?.(thing, s.tile, s.level) ?? (s.tile.entry[s.level]?.bytes ?? s.tile.entry.bytes ?? 0) * 3; this.bytes += s.bytes; s.state = 'working'; s.steps = thing && this.prepare?.(thing, s.tile, s.level); (this.work ??= []).push(s)
      }, e => { if (this.gone || s.stop.signal.aborted) return; s.tries++; s.state = s.tries > 4 ? 'lost' : 'idle'; s.after = this.time + 2 ** s.tries / 2; this.onError(e, s.tile, s.level); this.dirty = true }).finally(() => { this.running-- })
    }
    // Handing things to the graphics card is cut into small steps, a few per frame.
    const end = this.now() + (this.room ?? this.budget)
    while (this.work?.length) {
      const s = this.work[0]; if (s.state !== 'working') { this.work.shift(); continue }
      if (s.steps && !s.steps.next().done) { if (this.now() >= end) return; continue }
      this.work.shift(); s.state = 'ready'; this.dirty = true
      if (this.now() >= end) return
    }
  }
  /** True when the ground under this place is loaded, or when there is none to load. */
  solid(x, z) { const t = this.tile(Math.floor(x / this.size), Math.floor(z / this.size), this.size); return !t?.entry.data || this.has(t, 'data') || this.lost(t, 'data') }
  /** Things still missing for the picture around the player. 0 means that everything is there. */
  get missing() { return this.dirty || !this.planned ? Math.max(1, this.waiting) : this.waiting }
  dispose() { for (const s of [...this.slots.values()]) { s.stop?.abort(); this.free(s) } this.gone = true }
}
