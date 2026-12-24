// Chooses how the world is drawn while the game runs: sharpness, how far everything is drawn in full, shadows, skipping hidden sectors, and any switch of your own.
// It does not follow a table of graphics cards. It changes one thing, measures, and takes it back when it did not help in this place on this device.
//   const pilot = new Pilot({ renderer, world, goal: 60 })
//   every frame instead of renderer.render(scene, camera):     pilot.draw(() => renderer.render(scene, camera))
// A switch of your own: { name: 'crowd', steps: [60, 40, 20], set: n => {}, helps: 'cpu', loss: 2 }     steps go from best to cheapest
const middle = a => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1] ?? 0 }
const WINDOW = 36

export class Pilot {
  constructor({ renderer = null, world = null, goal = 60, switches = [], pixels = null, shadows = true, remember = 'ferret-pilot', now = () => performance.now(), onChange = null } = {}) {
    Object.assign(this, { renderer, world, goal, remember, now, onChange })
    const base = renderer?.getPixelRatio?.() ?? 1, reach = world ? { ...world.reach } : null
    this.switches = [
      ...(renderer ? [{ name: 'sharpness', steps: [1, 0.85, 0.72, 0.6, 0.5].map(v => v * base), set: pixels ?? (v => renderer.setPixelRatio(v)), helps: 'gpu', loss: 3 }] : []),
      ...(shadows && renderer?.shadowMap?.enabled && renderer.shadowMap.autoUpdate ? [{ name: 'shadows', steps: [1, 2, 4], set: v => { this.shade = v; renderer.shadowMap.autoUpdate = v === 1 }, helps: 'both', loss: 1.5 }] : []),
      ...(world ? [
        { name: 'full detail', steps: [1.6, 1.25, 1, 0.75, 0.5, 0.35].map(v => v * reach.near), start: 2, set: v => { world.reach.near = v; world.sectors.dirty = true }, helps: 'both', loss: 2 },
        { name: 'far detail', steps: [3, 2.4, 2, 1.6, 1.2].map(v => v * reach.fine / 2), start: 2, set: v => { world.reach.fine = v; world.sectors.dirty = true }, helps: 'both', loss: 1.5 },
        { name: 'small objects', steps: [1.5, 1, 0.7, 0.45], start: 1, set: v => { world.props.reach = v; world.refresh() }, helps: 'both', loss: 1 },
      ] : []),
      ...switches,
    ].map(s => ({ helps: 'both', loss: 1, start: 0, ...s }))
    this.scenes = new Map(); this.scene = 'street'; this.cpu = []; this.gpu = []; this.gap = []; this.last = null; this.trial = null; this.calm = 0; this.slow = 0; this.patience = 1; this.skip = 20; this.frame = 0; this.shade = 1; this.log = []; this.timers = []; this.hide = !!world?.hidden
    this.gl = renderer?.isWebGLRenderer ? renderer.getContext() : null; this.clock = this.gl?.getExtension('EXT_disjoint_timer_query_webgl2') ?? null
    this.levels = this.first(); this.load(); this.apply(true)
  }
  // Where to begin before anything was measured.
  first() {
    const nav = globalThis.navigator, weak = (globalThis.matchMedia?.('(pointer:coarse)').matches ? 1 : 0) + ((nav?.hardwareConcurrency ?? 8) <= 4 ? 1 : 0) + ((nav?.deviceMemory ?? 8) <= 4 ? 1 : 0)
    return Object.fromEntries(this.switches.map(s => [s.name, Math.min(s.steps.length - 1, s.start + (weak > 1 ? 1 : 0))]))
  }
  state(name = this.scene) { if (!this.scenes.has(name)) this.scenes.set(name, { levels: { ...this.levels }, gain: {}, rest: {} }); return this.scenes.get(name) }
  apply(all = false) { const { levels } = this.state(); for (const s of this.switches) if (all || levels[s.name] !== this.levels[s.name]) s.set(s.steps[levels[s.name]]); this.levels = { ...levels } }
  load() { try { const all = JSON.parse(localStorage.getItem(this.remember)); if (all?.goal !== this.goal) return; for (const [name, levels] of Object.entries(all.scenes)) { const s = this.state(name); for (const k of this.switches) if (Number.isInteger(levels[k.name]) && k.steps[levels[k.name]] !== undefined) s.levels[k.name] = levels[k.name] } } catch {} }
  save() { if (!this.remember) return; try { localStorage.setItem(this.remember, JSON.stringify({ goal: this.goal, scenes: Object.fromEntries([...this.scenes].map(([k, s]) => [k, s.levels])) })) } catch {} }

  /** Runs the drawing of one frame and measures it. */
  draw(work) {
    const t = this.now(), gap = this.last === null ? null : t - this.last; this.last = t; this.frame++
    if (this.shade > 1) this.renderer.shadowMap.needsUpdate = this.frame % this.shade === 0
    const { gl, clock } = this; let q = null
    if (clock && this.timers.length < 4 && this.frame % 3 === 0) { q = gl.createQuery(); gl.beginQuery(clock.TIME_ELAPSED_EXT, q) }
    try { work() } finally { if (q) { gl.endQuery(clock.TIME_ELAPSED_EXT); this.timers.push(q) } }
    const cpu = this.now() - t; let gpu
    if (this.timers.length && gl.getQueryParameter(this.timers[0], gl.QUERY_RESULT_AVAILABLE)) { const r = this.timers.shift(); if (!gl.getParameter(clock.GPU_DISJOINT_EXT)) gpu = gl.getQueryParameter(r, gl.QUERY_RESULT) / 1e6; gl.deleteQuery(r) }
    this.look(); this.sample({ cpu, gpu, gap })
  }
  // The street, a fast ride and the view from above are different scenes. Each keeps what worked there.
  look() {
    const w = this.world; if (!w || this.frame % 15) return
    const eye = w.sectors.eye; if (!eye) return
    const ground = w.groundAt(eye.x, eye.z)?.y, high = eye.y - (ground ?? this.floor ?? 0); if (ground !== undefined) this.floor = ground
    const speed = Math.hypot(w.sectors.speed.x, w.sectors.speed.z), scene = high > 30 ? 'air' : speed > (this.scene === 'ride' ? 7 : 10) ? 'ride' : 'street'
    // From above hardly anything is hidden, so asking for it only costs time.
    if (w.hidden && scene === 'air') w.hidden = false; else if (this.hide && !w.hidden && scene !== 'air' && w.renderer?.isWebGLRenderer) w.hidden = true
    this.enter(scene)
  }
  enter(scene) {
    if (scene === this.scene) { this.next = null; return }
    if (this.next !== scene) { this.next = scene; this.since = this.frame; return }
    if (this.frame - this.since < 45) return
    this.drop(); this.scene = scene; this.next = null; this.state(); this.apply(); this.clear(20); this.note('scene', scene)
  }
  clear(skip = 8) { this.cpu = []; this.gpu = []; this.gap = []; this.span = 0; this.skip = skip }
  note(what, value, extra) { const e = { frame: this.frame, scene: this.scene, what, value, ...extra }; this.log.push(e); if (this.log.length > 200) this.log.shift(); this.onChange?.(e) }

  /** One measured frame in milliseconds. `gpu` may be missing: not every browser tells it. */
  sample({ cpu, gpu, gap }) {
    if (gap === null || gap > 1000 || this.world && this.world.sectors.waiting > 8) { this.clear(); return }
    if (this.skip-- > 0) return
    this.cpu.push(cpu); this.gap.push(gap); if (gpu !== undefined) this.gpu.push(gpu)
    this.span = (this.span ?? 0) + gap; if (this.gap.length < WINDOW && !(this.gap.length >= 8 && this.span > 1500)) return // a slow device does not wait long for the first help
    const c = middle(this.cpu), g = this.gpu.length >= Math.min(5, this.gap.length / 4) ? middle(this.gpu) : null, gaps = middle(this.gap); this.clear(0)
    this.judge({
      // The screen shows frames in whole beats, so the distance between two frames says little when the real work is known.
      cost: g === null ? gaps : gaps > 2.3 * Math.max(g, c, 1000 / this.goal) ? gaps : Math.max(g, c), known: g !== null, side: g === null ? null : g > c ? 'gpu' : 'cpu', gap: gaps, cpu: c, gpu: g })
  }
  judge(m) {
    this.now_ = m; const room = 1000 / this.goal, s = this.state()
    if (this.trial) { // did the last change help?
      const { sw, from, before, up } = this.trial, won = before.cost - m.cost; this.trial = null
      if (!up) {
        s.gain[sw.name] = won
        if (won < Math.max(0.25, before.cost * 0.03)) {
          // Without a clock on the graphics card a small gain does not show, because frames come in whole beats. So go on to the end of this switch before giving up.
          if (!m.known && this.levels[sw.name] < sw.steps.length - 1) { this.turn(sw, this.levels[sw.name] + 1); this.trial = { sw, from, before, up }; this.clear(6); return }
          this.turn(sw, from); s.rest[sw.name] = this.frame + 1800; this.note('took back', sw.name, { won }); this.clear(); return }
        this.note('kept', sw.name, { won, step: this.levels[sw.name] }); this.save()
      } else if (m.cost > room * 1.08) { this.turn(sw, from); s.gain[sw.name] = -won; this.patience = Math.min(16, this.patience * 2); this.note('took back', sw.name, { won }); this.clear(); return }
      else { this.patience = Math.max(1, this.patience / 2); this.note('better', sw.name, { step: this.levels[sw.name] }); this.save() }
    }
    this.slow = m.cost > room * 1.08 ? this.slow + 1 : 0; this.calm = m.cost < room * (m.known ? 0.72 : 1.04) ? this.calm + 1 : 0
    if (this.slow > 1) {
      const can = this.switches.filter(w => this.levels[w.name] < w.steps.length - 1 && !(s.rest[w.name] > this.frame) && (!m.side || w.helps === 'both' || w.helps === m.side))
      const worth = w => (s.gain[w.name] ?? m.cost * 0.12) / w.loss / (1 + this.levels[w.name] * 0.4), best = can.sort((a, b) => worth(b) - worth(a))[0]
      if (best) this.try(best, 1, m); this.slow = 0
    } else if (this.calm > (m.known ? 3 : 8) * this.patience) {
      const can = this.switches.filter(w => this.levels[w.name] > 0 && (!m.known || m.cost + (s.gain[w.name] ?? m.cost * 0.12) < room * 0.92)), best = can.sort((a, b) => b.loss * (1 + this.levels[b.name]) - a.loss * (1 + this.levels[a.name]))[0]
      if (best) this.try(best, -1, m); this.calm = 0
    }
  }
  turn(sw, level) { this.levels[sw.name] = this.state().levels[sw.name] = level; sw.set(sw.steps[level]) }
  try(sw, step, before) { const from = this.levels[sw.name]; this.trial = { sw, from, before, up: step < 0 }; this.turn(sw, from + step); this.clear(6) }
  drop() { if (this.trial) { this.turn(this.trial.sw, this.trial.from); this.trial = null } this.slow = this.calm = 0 }
  /** What is chosen now and why, for a debug line in the game. */
  get facts() { return { scene: this.scene, ...this.now_, ...Object.fromEntries(this.switches.map(s => [s.name, s.steps[this.levels[s.name]]])) } }
  dispose() { for (const q of this.timers) this.gl.deleteQuery(q); this.timers = [] }
}
