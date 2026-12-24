import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'esbuild'
import { Sectors } from '../web/sectors.js'
import { Pilot } from '../web/pilot.js'
import { cut, widenWorld } from '../src/cut.mjs'
import { install } from '../src/install.mjs'
import { launch } from '../src/chrome.mjs'
import { serve } from '../src/server.mjs'
import { difference } from '../page/picture.js'
import { town } from './scenes/town.mjs'

const box = (i, j, s) => [i * s, 0, j * s, (i + 1) * s, 20, (j + 1) * s], wait = () => new Promise(r => setTimeout(r, 0))
function map(n, size = 64) { const sectors = [], wide = []; for (let i = -n; i < n; i++) for (let j = -n; j < n; j++) sectors.push({ id: `${i}_${j}`, box: box(i, j, size), near: { file: 'n', bytes: 1000 }, far: { file: 'f', bytes: 100 }, data: { file: 'd', bytes: 10 } }); for (let s = 2; s <= n * 2; s *= 2) { const l = []; for (let i = -n / s; i < n / s; i++) for (let j = -n / s; j < n / s; j++) l.push({ id: `${i}_${j}`, box: box(i, j, size * s), file: 'w', bytes: 100 }); wide.push({ size: size * s, sectors: l }) } return { size, sectors, wide } }
// Every point of the map must be covered exactly once, whatever is loaded.
function covered(s, n, size = 64) { const seen = new Map(); for (const q of s.shown) { const k = q.tile.size / size; for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) { const id = `${q.tile.i * k + a}_${q.tile.j * k + b}`; seen.set(id, (seen.get(id) ?? 0) + 1) } } return { holes: 4 * n * n - seen.size, twice: [...seen.values()].filter(v => v > 1).length } }

test('a fast ride leaves no holes, draws nothing twice, and frees what is behind', async () => {
  const n = 16, alive = new Set(), on = new Set(); let aborted = 0
  const s = new Sectors({ world: map(n), memory: 200000, reach: { near: 70, data: 96 }, load: async (t, level, signal) => { signal.addEventListener('abort', () => aborted++); for (let k = 0; k < 1 + (t.i * 7 + t.j * 3 & 3); k++) await wait(); const o = { level, key: t.key }; alive.add(o); return o }, show: (o, yes) => { assert.ok(alive.has(o)); assert.notEqual(on.has(o), yes); yes ? on.add(o) : on.delete(o) }, drop: o => { assert.ok(!on.has(o)); assert.ok(alive.delete(o)) } })
  for (let i = 0; i < 200 && s.missing; i++) { s.update({ x: -900, y: 2, z: 5 }, 1 / 60); await wait() }
  assert.equal(s.missing, 0); assert.deepEqual(covered(s, n), { holes: 0, twice: 0 })
  let bare = 0
  for (let i = 0; i < 2400; i++) { const x = -900 + i * 0.75; s.update({ x, y: 2, z: 5 }, 1 / 60, { x: 1, z: 0 }); await wait(); if (i % 5 === 0) assert.deepEqual(covered(s, n), { holes: 0, twice: 0 }); if (!s.solid(x, 5)) bare++ }
  assert.equal(bare, 0, 'the ground was always there'); assert.ok(s.bytes < 260000, `${s.bytes} bytes in memory`)
  s.dispose(); await wait(); assert.equal(alive.size, 0)
})
test('files that fail are asked for again, and one that never comes does not stop the rest', async () => {
  const asked = new Map(), s = new Sectors({ world: map(2), load: async (t, level) => { const k = `${level}${t.key}`; asked.set(k, (asked.get(k) ?? 0) + 1); if (level === 'near' && t.id === '0_0') throw new Error('gone'); if (asked.get(k) === 1 && level === 'data') throw new Error('once'); return {} } })
  for (let i = 0; i < 400; i++) { s.update({ x: 10, y: 2, z: 10 }, 0.1); await wait() }
  assert.equal(asked.get('near64/0_0') ?? asked.get('nearundefined'), 5); assert.ok(s.solid(10, 10)); assert.equal(s.missing, 0)
})
test('a world without an end keeps the same number of sectors wherever the player goes', async () => {
  const s = new Sectors({ size: 32, reach: { near: 60, end: 300 }, world: (i, j, size) => ({ box: box(i, j, size), near: { bytes: 1e5 }, far: { bytes: 1e4 } }), memory: 3e6, load: async () => ({}) }), sizes = []
  for (const x of [0, 5e4, -3e5]) { for (let i = 0; i < 400 && (i < 3 || s.missing); i++) { s.update({ x, y: 2, z: x / 3 }, 1 / 60); await wait() } sizes.push(s.shown.size) }
  assert.ok(sizes[0] > 200 && Math.max(...sizes) - Math.min(...sizes) < 25, sizes.join()); assert.ok(s.slots.size < 900)
  assert.throws(() => new Sectors({ size: 32, world: () => null, load: async () => ({}) }).update({ x: 0, y: 0, z: 0 }), /reach.end/)
})

function device(model, { clock = true, frames = 9000 } = {}) {
  const v = {}, sw = (name, steps, helps, loss, start = 0) => ({ name, steps, helps, loss, start, set: x => { v[name] = x } }), p = new Pilot({ remember: null, switches: [sw('sharp', [1, 0.85, 0.72, 0.6, 0.5], 'gpu', 3), sw('near', [1.6, 1.25, 1, 0.75, 0.5, 0.35], 'both', 2, 2), sw('crowd', [60, 40, 20], 'cpu', 2)] })
  let seed = 1; const noise = () => 0.96 + ((seed = seed * 16807 % 2147483647) / 2147483647) * 0.08
  for (let i = 0; i < frames; i++) { const m = model(v), k = noise(), c = Math.max(m.cpu, m.gpu) * k; p.frame++; p.sample({ cpu: m.cpu * k, gpu: clock ? m.gpu * k : undefined, gap: Math.max(1, Math.ceil(c / 16.67 - 0.02)) * 16.67 }) }
  const m = model(v); return { ...v, cost: Math.max(m.cpu, m.gpu) }
}
test('the pilot turns down what is really slow on a device, and only that', () => {
  const pixels = device(v => ({ cpu: 4, gpu: 3 + v.sharp ** 2 * 22 + v.near * 2 })); assert.ok(pixels.sharp < 1 && pixels.crowd === 60 && pixels.near >= 1 && pixels.cost < 17.5, JSON.stringify(pixels))
  const scripts = device(v => ({ cpu: 6 + v.crowd * 0.25 + v.near * 3, gpu: 5 })); assert.ok(scripts.crowd < 60 && scripts.sharp === 1 && scripts.cost < 17.5, JSON.stringify(scripts))
  const shapes = device(v => ({ cpu: 5, gpu: 3 + v.sharp ** 2 * 0.5 + v.near * 24 })); assert.ok(shapes.near < 1 && shapes.sharp === 1 && shapes.cost < 17.5, JSON.stringify(shapes))
  const strong = device(v => ({ cpu: 3, gpu: 3 + v.near })); assert.ok(strong.near === 1.6 && strong.sharp === 1, JSON.stringify(strong))
  const blind = device(v => ({ cpu: 4, gpu: 3 + v.sharp ** 2 * 22 + v.near * 2 }), { clock: false }); assert.ok(blind.sharp < 1 && blind.crowd === 60 && blind.cost < 18, JSON.stringify(blind))
  const lost = device(() => ({ cpu: 40, gpu: 5 })); assert.ok(lost.sharp === 1 && lost.crowd === 60, 'nothing helps, so nothing is made uglier')
})

let dir, made
before(async () => { dir = await mkdtemp(join(tmpdir(), 'ferret-town-')); made = await cut(await town(dir), join(dir, 'world'), { size: 64 }) })
after(() => rm(dir, { recursive: true, force: true }))
test('cut keeps every triangle, finds what repeats, and leaves out what moves', async () => {
  const { world: w } = made, sum = (l, k) => l.reduce((s, x) => s + (x[k]?.triangles ?? x.triangles ?? 0), 0)
  assert.equal(sum(w.sectors, 'near'), 40 * 40 * 12 + 100 * 6 * 36 * 2); assert.equal(made.props, 100); assert.equal(made.shapes, 1); assert.equal(made.solids, 101); assert.deepEqual(w.left, ['mill'])
  assert.ok(sum(w.sectors, 'far') < sum(w.sectors, 'near') / 10); assert.ok(w.wide.length >= 2 && w.wide.every(l => l.sectors.every(t => t.id && t.box.length === 6)))
  const before = w.wide.map(l => l.sectors.length), again = (await widenWorld(join(dir, 'world/world.json'))).world.wide; assert.deepEqual(again.map(l => l.sectors.length), before)
  await assert.rejects(cut(join(dir, 'town.glb'), join(dir, 'x'), { size: 1 }), /--size/)
})
test('in three.js the town in sectors looks like the whole town, also when hidden sectors are left out', async () => {
  await install(dir)
  await writeFile(join(dir, 'main.js'), `import * as THREE from 'three'; import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'; import { openWorld } from './ferret/three.js'
    const renderer = new THREE.WebGLRenderer({ preserveDrawingBuffer: true }); renderer.setSize(320, 180); renderer.shadowMap.enabled = true; const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 2000)
    const light = () => { const s = new THREE.Scene(), sun = new THREE.DirectionalLight(0xffffff, 3); s.background = new THREE.Color(0x88aacc); sun.position.set(180, 270, 120); sun.castShadow = true; sun.shadow.normalBias = 0.05; sun.shadow.bias = -0.003; sun.shadow.mapSize.set(1024, 1024); Object.assign(sun.shadow.camera, { left: -240, right: 240, top: 240, bottom: -240, far: 700 }); s.add(sun, new THREE.HemisphereLight(0xffffff, 0x888888, 1)); return s }
    const whole = light(), gltf = (await new GLTFLoader().loadAsync('town.glb')).scene; gltf.traverse(o => { if (o.isMesh) o.castShadow = o.receiveShadow = true }); gltf.getObjectByName('mill').visible = false; whole.add(gltf)
    const scene = light(), world = await openWorld('world/world.json', { scene, camera, renderer, reach: { near: 300, data: 200 } }), heard = []; world.on('data', s => heard.push(s.id))
    const take = () => { const gl = renderer.getContext(), px = new Uint8Array(320 * 180 * 4); gl.readPixels(0, 0, 320, 180, 6408, 5121, px); let s = ''; for (let i = 0; i < px.length; i += 4096) s += String.fromCharCode(...px.subarray(i, i + 4096)); return btoa(s) }
    window.look = async (x, y, z, yaw) => { camera.position.set(x, y, z); camera.rotation.set(0, yaw, 0, 'YXZ'); const full = await world.settle(); for (let i = 0; i < 30; i++) { world.update(1 / 60); renderer.render(scene, camera); take(); await new Promise(r => setTimeout(r, 2)) } const calls = renderer.info.render.triangles, a = take(); renderer.render(whole, camera); return { a, b: take(), full, triangles: calls, all: renderer.info.render.triangles, error: renderer.getContext().getError(), ...world.facts() } }
    window.use = async () => { const p = world.props[0], id = p.id; p.object.position.y += 3; world.sync(p); const g = world.groundAt(0, 0), w = world.pushOut(new THREE.Vector3(16, 0, 16.5), 0.3), n = heard.length; camera.position.set(5000, 2, 0); await world.settle(); const gone = world.props.length; camera.position.set(0, 2, 0); await world.settle(); const q = world.props.find(p => p.id === id); world.dispose(); return { ground: g.y, wall: Math.hypot(w.x - 16, w.z - 16), n, gone, kept: q.object.position.y, left: scene.children.length } }
    window.ok = true`)
  await build({ entryPoints: [join(dir, 'main.js')], bundle: true, format: 'esm', outfile: join(dir, 'game.js'), nodePaths: [new URL('../node_modules', import.meta.url).pathname], logLevel: 'error' }); await writeFile(join(dir, 'index.html'), '<!doctype html><script type="module" src="game.js"></script>')
  const site = await serve(dir), browser = await launch({ width: 320, height: 180 })
  try {
    const tab = await browser.tab(), errors = []; await tab.send('Runtime.enable'); await tab.send('Page.enable'); tab.on('Runtime.exceptionThrown', p => errors.push(p.exceptionDetails.exception?.description)); await tab.send('Page.navigate', { url: site.url })
    for (let i = 0; i < 200 && !await tab.run('!!window.ok').catch(() => false); i++) { assert.deepEqual(errors, []); await new Promise(r => setTimeout(r, 50)) }
    let hidden = 0
    for (const at of [[0.3, 1.7, 0.4, 0.1], [0.3, 1.7, 63, 2], [-95, 1.7, 0.4, -1.2], [0, 60, 150, 0]]) {
      const r = await tab.run(`look(${at})`), d = difference(Buffer.from(r.a, 'base64'), Buffer.from(r.b, 'base64'), 320, 180); hidden += r.hidden
      assert.ok(r.full); assert.equal(r.error, 0); assert.ok(d.changed < 0.01, `${at}: ${JSON.stringify(d)}`)
    }
    assert.ok(hidden > 3, `${hidden} sectors were hidden`)
    const u = await tab.run('use()'); assert.ok(Math.abs(u.ground) < 1e-3); assert.ok(u.wall > 9.9); assert.ok(u.n > 10); assert.equal(u.gone, 0); assert.ok(u.kept > 5, 'a moved lamp stays moved'); assert.equal(u.left, 2); assert.deepEqual(errors, [])
  } finally { await browser.stop(); site.stop() }
})
