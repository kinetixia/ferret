// Extra knowledge about three.js games. three.js announces its scenes and renderers to developer tools,
// so nothing has to be added to the game.
import { state } from './trial.js'
export const three = { version: '', scenes: new Set(), renderers: new Set(), scene: null, camera: null, calls: [], deep: 0 }
const label = o => { let n = o; for (let i = 0; n && i < 4; i++, n = n.parent) if (n.name) return (n === o ? n.name : `${o.type} in ${n.name}`); return o.geometry?.name || `${o.type} (${o.geometry?.type ?? '?'})` }
const keys = new WeakMap(); let serial = 0
const uid = o => { let k = keys.get(o); if (!k) keys.set(o, k = ++serial); return k }

export function install() {
  const hub = globalThis.__THREE_DEVTOOLS__ ??= new EventTarget()
  hub.addEventListener('register', e => { three.version = e.detail.revision })
  hub.addEventListener('observe', e => {
    const o = e.detail
    if (o.isScene) three.scenes.add(o)
    else if (o.isWebGLRenderer || o.isWebGPURenderer || o.isRenderer) {
      three.renderers.add(o)
      const direct = o.renderBufferDirect, render = o.render, shadows = o.shadowMap?.render
      if (direct) o.renderBufferDirect = function (camera, scene, geometry, material, object, group) {
        const kept = state.who
        if (state.trial || state.list) state.who = { key: `${uid(geometry)}/${uid(material)}`, label: label(object) }
        try { return direct.call(this, camera, scene, geometry, material, object, group) } finally { state.who = kept }
      }
      o.render = function (scene, camera, ...a) {
        if (scene?.isScene && !camera?.isOrthographicCamera || !three.scene) { three.scene = scene; three.camera = camera; three.renderer = o }
        if (!three.deep) three.calls.push([o, this.getRenderTarget?.() ?? null, scene, camera])
        three.deep++
        try { return render.call(this, scene, camera, ...a) } finally { three.deep-- }
      }
      if (shadows) o.shadowMap.render = function (...a) { state.shadow = true; try { return shadows.apply(this, a) } finally { state.shadow = false } }
    }
  })
}
// Draws the last frame again without running the game's code.
export function redraw() { const calls = three.calls.slice(); return calls.length ? () => { for (const [r, target, scene, camera] of calls) { r.setRenderTarget?.(target); r.render(scene, camera) } calls.at(-1)[0].setRenderTarget?.(null) } : null }
const meshes = () => { const out = []; three.scene?.traverseVisible(o => { if (o.isMesh && o.geometry?.attributes?.position) out.push(o) }); return out }

// Two geometries or materials with the same content count as one, even if the game made a copy for every object.
const prints = new WeakMap()
function geometryPrint(g) {
  let p = prints.get(g); if (p) return p
  let h = 2166136261
  const eat = a => { const v = new Uint8Array(a.buffer, a.byteOffset, a.byteLength), step = Math.max(1, v.length >> 14); for (let i = 0; i < v.length; i += step) h = Math.imul(h ^ v[i], 16777619) }
  for (const n of Object.keys(g.attributes).sort()) { const a = g.attributes[n]; if (a.isInterleavedBufferAttribute || !a.array) return `one ${uid(g)}`; eat(a.array) }
  if (g.index) eat(g.index.array)
  prints.set(g, p = `${Object.keys(g.attributes).sort()}|${g.attributes.position.count}|${g.index?.count}|${g.drawRange.start}|${g.drawRange.count}|${h}`); return p
}
function materialPrint(m) {
  if (Array.isArray(m)) return `list ${uid(m)}`
  const out = [m.type]
  for (const k in m) { if (/^(uuid|name|id|version|userData|_.*)$/.test(k)) continue; const v = m[k]; if (v == null || typeof v === 'function') continue; out.push(k + ':' + (typeof v !== 'object' ? v : v.isTexture ? `t${uid(v.source ?? v)}${v.repeat?.x},${v.repeat?.y},${v.offset?.x},${v.offset?.y},${v.wrapS},${v.colorSpace}` : v.isColor ? v.getHex() : v.toArray ? v.toArray() : k === 'uniforms' ? uid(v) : JSON.stringify(v, (_, x) => typeof x === 'object' && x?.isTexture ? uid(x) : x))) }
  if (m.onBeforeCompile && !/^onBeforeCompile\(\s*\/?/.test(String(m.onBeforeCompile))) out.push(String(m.onBeforeCompile))
  return out.join('|')
}
const plain = o => !o.isSkinnedMesh && !o.isInstancedMesh && !o.isBatchedMesh && !o.morphTargetInfluences?.length && !Array.isArray(o.material) && o.children.every(c => !c.isLight)
const pose = o => o.matrixWorld.elements.join()
const poses = new Map()
export function remember() { for (const o of meshes()) if (!poses.has(o)) poses.set(o, { at: pose(o), moved: false }) }
export function watchMoves() { for (const [o, p] of poses) if (!p.moved && pose(o) !== p.at) p.moved = true }

function groups(least) {
  const by = new Map()
  for (const o of meshes()) if (plain(o)) { const k = `${geometryPrint(o.geometry)}#${materialPrint(o.material)}#${o.castShadow}${o.receiveShadow}${o.renderOrder}${o.layers.mask}`; by.set(k, [...by.get(k) ?? [], o]) }
  return [...by.values()].filter(g => g.length >= least).sort((a, b) => b.length - a.length)
}
const different = a => new Set(a).size
// The game's own three.js classes, found through the objects it made: the class that owns a certain method.
const classWith = (o, method) => { let p = Object.getPrototypeOf(o); while (p && !Object.hasOwn(p, method)) p = Object.getPrototypeOf(p); return p?.constructor }
const attributeClass = g => { for (const a of [g?.index, ...Object.values(g?.attributes ?? {})]) { const c = a && classWith(a, 'setUsage'); if (c && a.array) return c } for (const o of meshes()) if (o.geometry !== g && o.geometry.index) return classWith(o.geometry.index, 'setUsage') }
function bare(o, geometry) {
  let p = Object.getPrototypeOf(o); while (!Object.hasOwn(Object.getPrototypeOf(p), 'traverseVisible')) p = Object.getPrototypeOf(p)
  const m = new p.constructor(geometry, o.material)
  Object.assign(m, { frustumCulled: false, castShadow: o.castShadow, receiveShadow: o.receiveShadow, renderOrder: o.renderOrder, matrixAutoUpdate: false, name: `ferret ${label(o)}` }); m.layers.mask = o.layers.mask
  return m
}
// What an InstancedMesh is made of.
function instanced(list) {
  const data = new Float32Array(list.length * 16)
  list.forEach((m, i) => { m.updateWorldMatrix(true, false); m.matrixWorld.toArray(data, i * 16) })
  const a = new (attributeClass(list[0].geometry))(data, 16); a.isInstancedBufferAttribute = true; a.meshPerAttribute = 1
  return Object.assign(bare(list[0], list[0].geometry), { isInstancedMesh: true, instanceMatrix: a, instanceColor: null, morphTexture: null, previousInstanceMatrix: null, count: list.length, boundingBox: null, boundingSphere: null, computeBoundingSphere() { const g = this.geometry; if (!g.boundingSphere) g.computeBoundingSphere(); this.boundingSphere = g.boundingSphere.clone(); this.boundingSphere.radius = 1e6 } })
}
// Meshes with the same material and the same kind of data, joined into one.
function joined(list) {
  const first = list[0].geometry, names = Object.keys(first.attributes), g = new (classWith(first, 'setAttribute'))(), A = attributeClass(first)
  const count = list.reduce((s, o) => s + o.geometry.attributes.position.count, 0), idx = new Uint32Array(list.reduce((s, o) => s + (o.geometry.index?.count ?? o.geometry.attributes.position.count), 0)), out = {}
  for (const n of names) out[n] = new Float32Array(count * first.attributes[n].itemSize)
  let v = 0, k = 0
  const p = list[0].position.clone(), N = list[0].matrixWorld.clone()
  for (const o of list) {
    o.updateWorldMatrix(true, false); const a = o.geometry.attributes, n = a.position.count
    N.copy(o.matrixWorld).invert().transpose()
    for (const name of names) for (let i = 0; i < n; i++) {
      const at = a[name], s = at.itemSize
      if (name === 'position') { p.fromBufferAttribute(at, i).applyMatrix4(o.matrixWorld); p.toArray(out[name], (v + i) * 3) }
      else if (name === 'normal' || name === 'tangent') { p.fromBufferAttribute(at, i).transformDirection(name === 'normal' ? N : o.matrixWorld); p.toArray(out[name], (v + i) * s); if (s === 4) out[name][(v + i) * 4 + 3] = at.getW(i) }
      else for (let c = 0; c < s; c++) out[name][(v + i) * s + c] = at.getComponent(i, c)
    }
    if (o.geometry.index) for (let i = 0; i < o.geometry.index.count; i++) idx[k++] = v + o.geometry.index.getX(i)
    else for (let i = 0; i < n; i++) idx[k++] = v + i
    v += n
  }
  for (const n of names) g.setAttribute(n, new A(out[n], first.attributes[n].itemSize))
  g.setIndex(new A(idx, 1))
  return g
}
const swap = (scene, hide, show) => ({
  begin() { for (const o of hide) { o.ferretMask = o.layers.mask; o.layers.mask = 0 } for (const o of show) scene.add(o) },
  end() { for (const o of hide) { o.layers.mask = o.ferretMask; delete o.ferretMask } for (const o of show) scene.remove(o) },
})

export function trials() {
  const out = [], { scene, renderer } = three
  if (!scene) return out
  const again = groups(6), used = new Set()
  if (again.length && !renderer.isWebGPURenderer) {
    const list = again.slice(0, 40)
    list.flat().forEach(o => used.add(o))
    let made = null
    out.push({ id: 'instancing', kind: 'cure', title: 'Draw repeated objects with one InstancedMesh each', what: list.slice(0, 8).map(g => ({ name: label(g[0]), objects: g.length, geometries: different(g.map(o => o.geometry)), materials: different(g.map(o => o.material)), moving: g.filter(o => poses.get(o)?.moved).length })), objects: list.flat().length, into: list.length, settle: 3,
      begin() { made ??= list.map(instanced); this.x = swap(scene, list.flat(), made); this.x.begin() }, end() { this.x.end() }, done() { made?.forEach(m => m.dispatchEvent({ type: 'dispose' })) } })
  }
  if (!renderer.isWebGPURenderer) {
    const by = new Map()
    for (const o of meshes()) if (plain(o) && !used.has(o) && !poses.get(o)?.moved && !o.material.transparent && Object.values(o.geometry.attributes).every(a => a.array || a.data) && o.geometry.attributes.position.count < 60000 && o.matrixWorld.determinant() > 0 && o.geometry.drawRange.count === Infinity) { const k = `${materialPrint(o.material)}#${Object.entries(o.geometry.attributes).map(([n, a]) => n + a.itemSize + a.normalized)}#${o.castShadow}${o.receiveShadow}${o.renderOrder}${o.layers.mask}`; by.set(k, [...by.get(k) ?? [], o]) }
    const list = [...by.values()].filter(g => g.length > 3).sort((a, b) => b.length - a.length).slice(0, 30)
    if (list.length) {
      let show = null
      out.push({ id: 'merging', kind: 'cure', title: 'Join standing objects that share a material', what: list.slice(0, 8).map(g => ({ name: label(g[0]), objects: g.length, materials: different(g.map(o => o.material)) })), objects: list.flat().length, into: list.length, settle: 3,
        begin() { show ??= list.map(g => bare(g[0], joined(g))); this.x = swap(scene, list.flat(), show); this.x.begin() }, end() { this.x.end() }, done() { show?.forEach(m => m.geometry.dispose()) } })
    }
  }
  // three.js looks for the right shader again each time a material goes from a plain mesh to an instanced or skinned one.
  const kinds = new Map(); for (const o of meshes()) for (const m of [].concat(o.material)) { const k = o.isInstancedMesh ? 'instanced' : o.isSkinnedMesh ? 'skinned' : o.isBatchedMesh ? 'batched' : 'plain', by = kinds.get(m) ?? new Map(); by.set(k, [...by.get(k) ?? [], o]); kinds.set(m, by) }
  const torn = [...kinds].filter(([m, by]) => by.size > 1 && !m.isShaderMaterial)
  if (torn.length) {
    let swaps = null
    out.push({ id: 'own-material', kind: 'cure', title: 'Give instanced, skinned and plain objects a material of their own', what: torn.slice(0, 6).map(([m, by]) => ({ name: m.name || m.type, uses: [...by].map(([k, l]) => `${l.length} ${k}`).join(', ') })), objects: torn.length, settle: 3,
      begin() { swaps ??= torn.flatMap(([m, by]) => [...by].slice(1).flatMap(([, l]) => { const c = m.clone(); c.onBeforeCompile = m.onBeforeCompile; c.customProgramCacheKey = m.customProgramCacheKey; return l.map(o => ({ o, old: o.material, own: Array.isArray(o.material) ? o.material.map(x => x === m ? c : x) : c })) })); for (const s of swaps) s.o.material = s.own }, end() { for (const s of swaps) s.o.material = s.old }, done() { for (const s of swaps ?? []) [].concat(s.own).forEach(m => m !== s.old && ![].concat(s.old).includes(m) && m.dispose()) } })
  }
  const lights = []; scene.traverseVisible(o => { if (o.isLight) lights.push(o) })
  const map = renderer.shadowMap, casting = lights.filter(l => l.castShadow)
  if (map?.enabled && map.autoUpdate && casting.length) {
    const casters = meshes().filter(o => o.castShadow), moving = casters.filter(o => poses.get(o)?.moved || o.isSkinnedMesh)
    out.push({ id: 'still-shadows', kind: 'cure', title: 'Redraw shadows only when something moves', assume: moving.length ? 'moving' : 'still', what: [{ lights: casting.length, sizes: casting.map(l => `${l.shadow.mapSize.x}x${l.shadow.mapSize.y}`).join(', '), casters: casters.length, moving: moving.length, movers: moving.slice(0, 5).map(label).join(', ') }], settle: 2, begin() { map.autoUpdate = false }, end() { map.autoUpdate = true } })
  }
  const small = lights.filter(l => l.isPointLight || l.isSpotLight)
  if (small.length > 1) out.push({ id: 'small-lights', kind: 'cost', title: `${small.length} point and spot lights`, what: [{ lights: small.length }], settle: 4, begin() { small.forEach(l => { l.visible = false }) }, end() { small.forEach(l => { l.visible = true }) } })
  return out
}

// How many triangles can go before the picture changes? Tried on the heaviest models.
export function lighter(simplifier, limit = 8) {
  const seen = new Map()
  for (const o of meshes()) { const g = o.geometry, n = (g.index?.count ?? 0) / 3; if (n < 3000 || !g.attributes.position.array || g.attributes.position.isInterleavedBufferAttribute && !g.attributes.position.data || g.drawRange.count !== Infinity || g.groups.length > 1) continue; const s = seen.get(g) ?? { g, n, copies: 0, name: label(o) }; s.copies += o.isInstancedMesh ? o.count : 1; seen.set(g, s) }
  return [...seen.values()].sort((a, b) => b.n * b.copies - a.n * a.copies).slice(0, limit).map(({ g, n, copies, name }) => {
    const full = g.index, p = g.attributes.position, count = p.count; let flat = null
    const make = share => {
      if (!flat) { flat = new Float32Array(count * 3); for (let i = 0; i < count; i++) { flat[i * 3] = p.getX(i); flat[i * 3 + 1] = p.getY(i); flat[i * 3 + 2] = p.getZ(i) } }
      const [index] = simplifier.simplify(new Uint32Array(full.array), flat, 3, Math.floor(n * share) * 3, 1)
      return new (attributeClass(g))(count > 65535 ? index : new Uint16Array(index), 1)
    }
    return { name, triangles: n, copies, use(share) { g.index = share === 1 ? full : make(share); return g.index.count / 3 } }
  })
}
// Names for WebGL textures, taken from the materials that use them.
export function textureNames(id) {
  const names = new Map(), props = three.renderer?.properties
  if (!props) return names
  for (const o of meshes()) for (const m of [].concat(o.material)) for (const k in m) { const t = m[k]; if (t?.isTexture) { const g = props.get(t)?.__webglTexture; if (g && !names.has(id(g))) { const src = t.image?.currentSrc || t.image?.src || ''; names.set(id(g), `${t.name || (src.startsWith('blob:') || src.startsWith('data:') ? '' : src.split('/').pop()) || `${k} of ${m.name || label(o)}`}`) } } }
  return names
}
export const facts = () => { let n = 0, m = 0; three.scene?.traverse(o => { n++; if (o.isMesh) m++ }); return three.version ? { version: three.version, objects: n, meshes: m, pixelRatio: three.renderer?.getPixelRatio?.() ?? 0 } : null }
