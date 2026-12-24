// A world made of sectors for three.js: loads around the player, draws light versions far away, skips what stands behind houses, frees memory.
//   const world = await openWorld('/map/world.json', { scene, camera, renderer })
//   await world.settle()                      behind the loading screen
//   every frame, after moving the camera:     world.update(dt)
//   world.on('data', (sector, data) => {})    data.solids for the physics engine, also props and places
//   world.on('gone', sector => {})            take them away again
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { Sectors } from './sectors.js'

const HIDDEN = 30 // the layer of things that are drawn only into shadows
const weight = o => { let n = 0; o.traverse(m => { const g = m.geometry; if (!g) return; for (const a of Object.values(g.attributes)) n += (a.data ?? a).array.byteLength; n += g.index?.array.byteLength ?? 0 }); return n }
const get = async (url, signal) => { const r = await fetch(url, { signal }); if (!r.ok) throw new Error(`${url}: ${r.status}`); return r }

export async function openWorld(from, { scene, camera, renderer, reach, memory, budget, hide = true, cast = () => true, onProgress } = {}) {
  const base = typeof from === 'string' ? from.replace(/[^/]*(\?.*)?$/, '') : from.base ?? '', file = typeof from === 'string' ? await (await get(from)).json() : from
  if (file.format !== 'sectors' || file.version !== 1) throw new Error('This is not a world.json that this version can read.')
  const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder)
  const root = new THREE.Group(); root.name = file.info?.name ?? 'world'; scene.add(root)
  const listeners = new Map(), tell = (name, ...a) => { for (const f of listeners.get(name) ?? []) f(...a) }

  // Materials and repeated shapes are loaded once and shared by all sectors.
  const looks = new Map(), shapes = new Map(), variants = new Map(), size = renderer?.capabilities?.getMaxAnisotropy?.() ?? 1
  const own = o => o.userData.name ?? o.name
  if (file.kit) for (const o of (await loader.parseAsync(await (await get(base + file.kit)).arrayBuffer(), base)).scene.children) {
    if (own(o).startsWith('look:')) { const m = o.material; for (const t of [m.map, m.normalMap]) if (t) t.anisotropy = Math.min(8, size); looks.set(m.name, m); continue }
    o.updateMatrixWorld(true); const list = []; o.traverse(m => { if (m.isMesh) list.push({ geometry: m.geometry, name: m.material.name, local: m.matrixWorld.clone() }) }); shapes.set(own(o), { parts: list, size: o.userData.size ?? 1 })
  }
  const wide = new THREE.MeshStandardMaterial({ name: 'wide', vertexColors: true, flatShading: true, roughness: 0.95 })
  // three.js sets a material up again whenever it goes from a plain mesh to one with many copies, so each kind gets its own.
  function look(name, g, many = false) {
    if (name === 'wide') return wide
    const key = `${name}|${!!g.attributes.color}|${!g.attributes.normal}|${many}`; if (variants.has(key)) return variants.get(key)
    const m = (looks.get(name) ?? new THREE.MeshStandardMaterial({ name })).clone(); m.vertexColors = !!g.attributes.color; m.flatShading = !g.attributes.normal
    variants.set(key, m); tell('material', m); return m
  }
  const shade = m => { const c = m.material.userData.cast !== false && !(m.material.transparent && !m.material.alphaTest) && cast(m); m.castShadow = c; m.receiveShadow = true }

  // Ground and walls for walking without a physics engine. Boxes of a sector may reach into the next one, so all share one grid.
  const walk = grid()

  // Lamps, trees and other shapes that repeat are drawn in one go for all sectors together.
  const pools = new Map(), propsOf = new Map(), changed = new Map(), props = []; let stale = false
  const pool = (name, count) => {
    let p = pools.get(name)
    if (!p || p.room < count) {
      const s = shapes.get(name); if (!s) return null
      const room = Math.ceil(count * 1.5) + 4; p?.meshes.forEach(m => { root.remove(m); m.dispose() })
      p = { room, meshes: s.parts.map(q => { const m = new THREE.InstancedMesh(q.geometry, look(q.name, q.geometry, true), room); m.name = name; m.userData.local = q.local; m.frustumCulled = false; m.matrixAutoUpdate = false; shade(m); root.add(m); return m }) }; pools.set(name, p)
    }
    return p
  }
  const eye = new THREE.Vector3(), way = new THREE.Vector3(), placed = new THREE.Vector3(never, 0, 0), M = new THREE.Matrix4()
  function place() {
    placed.copy(eye); stale = false; const lists = new Map()
    for (const [id, list] of propsOf) {
      const out = hidden?.is(id)
      for (const p of list) {
        const s = shapes.get(p.shape); if (!s || !p.object.visible) continue
        const d = p.object.position.distanceTo(eye), big = s.size * p.object.scale.x
        if (d > big * 180 * world.props.reach || out && d > 40) continue // smaller than a few points on the screen
        const name = d > Math.max(12, big * 12) * world.props.reach && shapes.has(`${p.shape}-far`) ? `${p.shape}-far` : p.shape
        lists.has(name) ? lists.get(name).push(p) : lists.set(name, [p])
      }
    }
    for (const [name, list] of lists) for (const m of pool(name, list.length)?.meshes ?? []) { list.forEach((p, i) => m.setMatrixAt(i, M.multiplyMatrices(p.object.matrix, m.userData.local))); m.count = list.length; m.instanceMatrix.needsUpdate = true }
    for (const [name, p] of pools) if (!lists.has(name)) for (const m of p.meshes) m.count = 0
  }
  props.reach = 1

  const enter = (tile, data) => {
    data.solids ??= []; data.props ??= []; data.places ??= []
    walk.add(tile.id, data.solids)
    const list = data.props.map((p, i) => {
      const object = new THREE.Object3D(), id = `${tile.id}/${i}`, was = changed.get(id); object.name = p.kind; object.userData = { ...p.extras, kind: p.kind }
      if (was) { object.position.copy(was.position); object.quaternion.copy(was.quaternion); object.scale.copy(was.scale); object.visible = was.visible } else { object.position.fromArray(p.position); object.quaternion.fromArray(p.rotation); object.scale.fromArray(p.scale ?? [1, 1, 1]) }
      object.updateMatrix(); return { ...p.extras, id, object, kind: p.kind, shape: p.shape, model: p.shape, seen: object.visible }
    })
    propsOf.set(tile.id, list); props.push(...list); stale = true; tell('data', tile, { ...data, props: list })
  }
  const leave = tile => { walk.remove(tile.id); const gone = new Set(propsOf.get(tile.id)); propsOf.delete(tile.id); for (let i = props.length - 1; i >= 0; i--) if (gone.has(props[i])) props.splice(i, 1); stale = true; tell('gone', tile) }

  const blank = new THREE.Scene(), tiny = renderer?.isWebGLRenderer ? new THREE.WebGLRenderTarget(1, 1) : null, lens = new THREE.OrthographicCamera(), stand = new THREE.Mesh(undefined, new THREE.MeshBasicMaterial({ colorWrite: false })); stand.frustumCulled = false; blank.add(stand)
  const sectors = new Sectors({
    world: file, reach: { ...(scene.fog?.isFog ? { end: scene.fog.far * 1.05 } : {}), ...reach }, memory: memory ?? (Math.min(navigator.deviceMemory ?? 4, 8) >= 4 ? 512e6 : 224e6), budget,
    async load(tile, level, signal) {
      const e = level === 'wide' ? tile.entry : tile.entry[level]; if (!e?.file) return null
      const r = await get(base + e.file, signal); if (level === 'data') return { data: await r.json() }
      const group = (await loader.parseAsync(await r.arrayBuffer(), base)).scene; group.name = `${root.name} ${level} ${tile.size} ${tile.id}`; group.position.set(tile.i * tile.size, 0, tile.j * tile.size); group.updateMatrixWorld(true)
      group.traverse(o => { o.matrixAutoUpdate = false; if (!o.isMesh) return; const old = o.material; o.material = look(old.name, o.geometry); o.name = level === 'wide' ? 'wide world' : `${old.name || 'mesh'} (${level})`; if (old !== o.material) old.dispose(); shade(o); if (level === 'wide') o.castShadow = false }); group.matrixWorldAutoUpdate = false
      return group
    },
    weigh: (t, tile, level) => level === 'data' ? 0 : weight(t),
    // Sends the corners to the graphics card one mesh at a time, before the sector is shown.
    * prepare(t, tile, level) {
      if (level === 'data') { enter(tile, t.data); return }
      if (!tiny) return
      const list = []; t.traverse(o => { if (o.isMesh) list.push(o) })
      for (const o of list) {
        const g = o.geometry, was = [renderer.getRenderTarget(), renderer.shadowMap.enabled, renderer.info.autoReset], range = g.drawRange.count; g.setDrawRange(0, 3); stand.geometry = g
        renderer.shadowMap.enabled = false; renderer.info.autoReset = false; renderer.setRenderTarget(tiny); renderer.render(blank, lens)
        renderer.setRenderTarget(was[0]); renderer.shadowMap.enabled = was[1]; renderer.info.autoReset = was[2]; g.setDrawRange(0, range); yield
      }
    },
    show(t, on, tile, level) { if (level === 'data') return; if (on) root.add(t); else root.remove(t); hidden?.show(t, on, tile, level); tell('show', tile, level, on, t) },
    drop(t, tile, level) { if (level === 'data') { leave(tile); return } t.traverse(o => o.geometry?.dispose()) },
    onError: (e, tile, level) => { if (listeners.has('error')) tell('error', e, tile, level); else console.warn(`ferret: sector ${tile.id} (${level}): ${e.message}`) },
  })
  let hidden = hide && renderer?.isWebGLRenderer ? new Hidden(renderer, camera, root, () => { stale = true }) : null

  const world = {
    root, sectors, info: file.info ?? {}, props, wide, renderer, camera, scene,
    start: file.info?.start ? new THREE.Vector3(...file.info.start) : null, look: file.info?.look ? new THREE.Vector3(...file.info.look) : null,
    materials: variants, reach: sectors.reach,
    get hidden() { return hidden }, set hidden(on) { if (!!on === !!hidden) return; if (on) { hidden = new Hidden(renderer, camera, root, () => { stale = true }); for (const s of sectors.shown) if (s.thing) hidden.show(s.thing, true, s.tile, s.level) } else { hidden.dispose(); hidden = null } stale = true },
    on(name, f) { listeners.set(name, [...listeners.get(name) ?? [], f]); if (name === 'data') for (const s of sectors.slots.values()) if (s.level === 'data' && s.state === 'ready' && s.thing) f(s.tile, { ...s.thing.data, props: propsOf.get(s.tile.id) }); if (name === 'material') for (const m of variants.values()) f(m); return world },
    off(name, f) { listeners.set(name, (listeners.get(name) ?? []).filter(g => g !== f)); return world },
    update(dt = 1 / 60) {
      camera.updateMatrixWorld(); eye.setFromMatrixPosition(camera.matrixWorld); camera.getWorldDirection(way)
      sectors.update(eye, dt, way); hidden?.update(eye)
      if (stale || eye.distanceTo(placed) > 4) place()
    },
    /** Waits until everything around the camera is loaded. Call it behind the loading screen. */
    async settle({ timeout = 60 } = {}) {
      const until = performance.now() + timeout * 1000; let most = 1
      for (;;) { const b = sectors.budget; sectors.budget = 30; world.update(0.1); sectors.budget = b; const n = sectors.missing; most = Math.max(most, n); onProgress?.(1 - n / most); if (!n || performance.now() > until) return !n; await new Promise(r => setTimeout(r, 8)) }
    },
    /** After moving, hiding or resizing the `object` of a prop. The world remembers it when the player comes back. */
    sync(...list) {
      for (const p of list.length ? list : props) {
        const o = p.object, same = M.compose(o.position, o.quaternion, o.scale).equals(o.matrix); if (same && o.visible === p.seen) continue
        o.matrix.copy(M); p.seen = o.visible; stale = true
        changed.set(p.id, { position: o.position.clone(), quaternion: o.quaternion.clone(), scale: o.scale.clone(), visible: o.visible })
      }
    },
    refresh() { stale = true },
    groundAt: walk.groundAt, pushOut: walk.pushOut, ready: (x, z) => sectors.solid(x, z),
    get solids() { return walk.all() },
    facts() { const shown = [...sectors.shown], n = l => shown.filter(s => s.level === l).length; return { near: n('near'), far: n('far'), wide: n('wide'), hidden: hidden?.count ?? 0, loading: sectors.waiting, memory: sectors.bytes, reach: sectors.reach.near * sectors.squeeze } },
    dispose() { hidden?.dispose(); hidden = null; sectors.dispose(); scene.remove(root); for (const p of pools.values()) p.meshes.forEach(m => m.dispose()); for (const s of shapes.values()) s.parts.forEach(p => p.geometry.dispose()); for (const m of [...looks.values(), ...variants.values(), wide]) { for (const v of Object.values(m)) if (v?.isTexture) v.dispose(); m.dispose() } tiny?.dispose(); blank.clear(); stand.material.dispose() },
  }
  return world
}
const never = Infinity

// Asks the graphics card which sectors are behind something else and leaves those out, like caves in a block game that nobody can see into.
// The answer comes one or two frames late, so boxes are a little bigger than their contents and anything close is always drawn.
export class Hidden {
  constructor(renderer, camera, root, changed = () => {}) {
    Object.assign(this, { renderer, camera, root, changed, gl: renderer.getContext(), list: new Map(), frame: 0, count: 0, ids: new Set() })
    this.box = new THREE.BoxGeometry(); this.paint = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide, transparent: true, fog: false, toneMapped: false })
    const map = this.map = renderer.shadowMap, plain = this.plain = map.render
    // Hidden houses still throw their shadow into the street.
    this.wrap = map.render = function (lights, scene, view) { const mask = view.layers.mask; view.layers.enable(HIDDEN); try { return plain.call(map, lights, scene, view) } finally { view.layers.mask = mask } }
  }
  show(thing, on, tile, level) {
    if (!on) { const e = this.list.get(thing); if (!e) return; this.set(e, false); this.root.remove(e.probe); if (e.query) this.gl.deleteQuery(e.query); this.list.delete(thing); return }
    const meshes = []; thing.traverse(o => { if (o.isMesh) meshes.push(o) })
    const b = tile.box, e = { thing, tile, level, meshes, hidden: false, unseen: 0, query: null, waiting: false, asked: -9, turn: this.list.size % 6 }, probe = e.probe = new THREE.Mesh(this.box, this.paint), pad = 0.6
    probe.position.set((b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2); probe.scale.set(b[3] - b[0] + pad, b[4] - b[1] + pad, b[5] - b[2] + pad); probe.updateMatrix(); probe.matrixAutoUpdate = false; probe.renderOrder = 1e6; probe.name = 'ferret probe'; probe.visible = false; probe.raycast = () => {}
    const { gl } = this
    probe.onBeforeRender = (r, s, view) => { if (view !== this.camera || e.waiting || this.open) return; e.query ??= gl.createQuery(); gl.beginQuery(gl.ANY_SAMPLES_PASSED, e.query); this.open = e }
    probe.onAfterRender = () => { if (this.open !== e) return; gl.endQuery(gl.ANY_SAMPLES_PASSED); this.open = null; e.waiting = true; e.asked = this.frame }
    this.root.add(probe); probe.updateMatrixWorld(true); this.list.set(thing, e)
  }
  set(e, on) { if (e.hidden === on) return; e.hidden = on; for (const m of e.meshes) on ? m.layers.set(HIDDEN) : m.layers.set(0); this.count += on ? 1 : -1; const id = e.tile.id; if (e.level !== 'wide') { on ? this.ids.add(id) : this.ids.delete(id); this.changed() } }
  is(id) { return this.ids.has(id) }
  update(eye) {
    this.frame++; const { gl } = this
    for (const e of this.list.values()) {
      const b = e.tile.box, close = eye.x > b[0] - 6 && eye.x < b[3] + 6 && eye.z > b[2] - 6 && eye.z < b[5] + 6 && eye.y > b[1] - 6 && eye.y < b[4] + 6
      if (e.waiting && gl.getQueryParameter(e.query, gl.QUERY_RESULT_AVAILABLE)) { e.waiting = false; if (gl.getQueryParameter(e.query, gl.QUERY_RESULT)) { e.unseen = 0; this.set(e, false) } else if (++e.unseen > 1) this.set(e, true) }
      if (close) { e.unseen = 0; this.set(e, false) }
      // Hidden ones are asked again every frame, so that they come back at once. Visible ones only now and then.
      e.probe.visible = !close && !e.waiting && (e.hidden || e.unseen > 0 || (this.frame + e.turn) % 6 === 0)
    }
  }
  dispose() { for (const e of [...this.list.values()]) this.show(e.thing, false); if (this.map.render === this.wrap) this.map.render = this.plain; this.box.dispose(); this.paint.dispose() }
}

function grid(cell = 8) {
  const ground = new Map(), walls = new Map(), of = new Map(), v = new THREE.Vector3(), q = new THREE.Quaternion(), get = (map, x, z) => map.get(`${Math.floor(x / cell)},${Math.floor(z / cell)}`) ?? []
  const put = (map, o, r, used) => { const [x, , z] = o.position; for (let i = Math.floor((x - r) / cell); i <= Math.floor((x + r) / cell); i++) for (let j = Math.floor((z - r) / cell); j <= Math.floor((z + r) / cell); j++) { const k = `${i},${j}`; if (!map.has(k)) map.set(k, []); map.get(k).push(o); used.add(`${map === walls ? 'w' : 'g'}${k}`) } }
  return {
    all: () => [...of.values()].flatMap(e => e.solids),
    add(id, solids) {
      const used = new Set(); of.set(id, { solids, used })
      for (const s of solids) {
        q.fromArray(s.rotation ?? [0, 0, 0, 1])
        const X = v.set(1, 0, 0).applyQuaternion(q).toArray(), Y = v.set(0, 1, 0).applyQuaternion(q).toArray(), Z = v.set(0, 0, 1).applyQuaternion(q).toArray(), o = { ...s, id, X, Y, Z, top: s.position.map((p, k) => p + Y[k] * s.box[1] / 2) }
        put(s.tag === 'building' || s.tag === 'wall' ? walls : ground, o, Math.hypot(s.box[0], s.box[2]) / 2 + 1, used)
      }
    },
    remove(id) { for (const k of of.get(id)?.used ?? []) { const map = k[0] === 'w' ? walls : ground, key = k.slice(1), left = map.get(key).filter(o => o.id !== id); left.length ? map.set(key, left) : map.delete(key) } of.delete(id) },
    /** Height and surface of the ground at a point, or null where nothing is loaded. */
    groundAt(x, z) {
      let best = null
      for (const s of get(ground, x, z)) {
        const dx = x - s.top[0], dz = z - s.top[2], y = -(s.Y[0] * dx + s.Y[2] * dz) / s.Y[1]
        if (Math.abs(dx * s.X[0] + y * s.X[1] + dz * s.X[2]) > s.box[0] / 2 || Math.abs(dx * s.Z[0] + y * s.Z[1] + dz * s.Z[2]) > s.box[2] / 2) continue
        if (!best || y + s.top[1] > best.y) best = { y: y + s.top[1], surface: s.surface, tag: s.tag }
      }
      return best
    },
    /** Moves a round body out of the walls. */
    pushOut(p, radius = 0.35) {
      for (let turn = 0; turn < 3; turn++) for (const s of get(walls, p.x, p.z)) {
        const [w, h, d] = s.box, dx = p.x - s.position[0], dz = p.z - s.position[2]
        if (p.y + 1.6 < s.position[1] - h / 2 || p.y > s.position[1] + h / 2) continue
        const a = dx * s.X[0] + dz * s.X[2], b = dx * s.Z[0] + dz * s.Z[2], ca = Math.min(w / 2, Math.max(-w / 2, a)), cb = Math.min(d / 2, Math.max(-d / 2, b)), far = Math.hypot(a - ca, b - cb)
        if (far >= radius) continue
        let ma = 0, mb = 0
        if (far > 1e-6) { ma = (a - ca) / far * (radius - far); mb = (b - cb) / far * (radius - far) } else if (w / 2 - Math.abs(a) < d / 2 - Math.abs(b)) ma = Math.sign(a || 1) * (w / 2 - Math.abs(a) + radius); else mb = Math.sign(b || 1) * (d / 2 - Math.abs(b) + radius)
        p.x += ma * s.X[0] + mb * s.Z[0]; p.z += ma * s.X[2] + mb * s.Z[2]
      }
      return p
    },
  }
}
