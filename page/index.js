import * as clock from './clock.js'
import * as wait from './wait.js'
import * as gl from './gl.js'
import * as canvas from './canvas.js'
import * as gpu from './gpu.js'
import * as three from './three.js'
import { state, now, zero, totals } from './trial.js'
import { survey, surface } from './trials.js'
import { difference, same } from './picture.js'

const config = globalThis.__ferretConfig
if (config && globalThis.top === globalThis) {
  const { mode } = config, step = mode === 'step'
  clock.install(config); if (step) { wait.install(); lockPointer() }
  gl.install(); canvas.install(); gpu.install(); three.install()
  let first = 0
  if (!step) { const again = () => { if (!first && now.draws) first = clock.real.now(); else if (!first) clock.real.raf(again) }; clock.real.raf(again) }
  const api = {
    // Plays n frames and returns what each of them took.
    async play(n) {
      const out = []
      for (let i = 0; i < n; i++) { await wait.settled(); zero(); three.three.calls.length = 0; const [script, total] = await clock.tick(); three.watchMoves(); out.push([+script.toFixed(3), +total.toFixed(3), now.draws, Math.round(now.triangles), now.uploads, now.stalls, now.programs, now.uniforms]) }
      return out
    },
    busy: () => wait.busy(),
    start() { state.playing = true; three.remember(); totals.hitches.length = 0 },
    survey,
    look: (x, y) => { const to = document.pointerLockElement ?? document.querySelector('canvas') ?? document.body; to.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, movementX: x, movementY: y, view: window })) },
    async settle() { for (const a of document.getAnimations?.() ?? []) try { a.pause(); a.currentTime = 0 } catch {} ; await new Promise(r => clock.real.raf(() => clock.real.raf(r))) },
    live: () => ({ first, frames: clock.frames.live, draws: now.draws }),
    facts() {
      const s = surface(), c = gl.main(), info = c?.gl.getExtension('WEBGL_debug_renderer_info')
      const web = [...gl.contexts.values()].filter(x => !canvas.isProbe(x.gl)).map(gl.inventory), all = [...web, gpu.inventory()], add = k => all.reduce((n, i) => n + i[k], 0)
      const idle = c ? [...c.textures.values()].filter(t => t.filled && t.w * t.h > 65536 && t.uses <= 2 && Object.keys(t.faces).length).map(t => ({ w: t.w, h: t.h, bytes: gl.bytes(t), from: t.from })) : []
      return { kind: s?.kind ?? '', w: s?.w ?? 0, h: s?.h ?? 0, dpr: devicePixelRatio, card: info ? c.gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gpu.card || canvas.card(), three: three.facts(), textures: add('textures'), textureBytes: add('textureBytes'), others: add('others'), otherBytes: add('otherBytes'), idle, stalls: [...totals.stalls].map(([from, v]) => ({ from, ...v })).sort((a, b) => b.ms - a.ms).slice(0, 5), hitches: totals.hitches, shaders: totals.shaders, shaderMs: totals.shaderMs, errors: clock.frames.errors, iframe: !s && document.querySelector('iframe')?.src || '', frames: clock.frames.count }
    },
  }
  Object.defineProperty(globalThis, '__ferret', { value: api, enumerable: false })
}
if (globalThis.__ferretCompare) globalThis.__ferretDiff = { difference, same }

// Games that hold the mouse get a stand-in, so that the same mouse moves work in every run.
function lockPointer() {
  let held = null
  const tell = () => document.dispatchEvent(new Event('pointerlockchange'))
  Object.defineProperty(Document.prototype, 'pointerLockElement', { configurable: true, get: () => held })
  Element.prototype.requestPointerLock = function () { held = this; tell(); return Promise.resolve() }
  Document.prototype.exitPointerLock = function () { held = null; tell() }
}
