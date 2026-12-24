// Cuts a big model into sectors that a game can load around the player, and builds lighter and lighter versions for the distance.
// Out comes world.json (what is where), kit.glb (materials and shapes that repeat), near/, far/ and wide/ (geometry), data/ (collision, objects, places).
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { Document, NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS, EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions'
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer'
import { launch } from './chrome.mjs'

const REPEAT = 4, WHOLE = 0.75 // a shape used this often becomes one that repeats, a mesh up to this share of a sector stays in one piece
// Ground, glass and paint of a cobblecat map throw no shadow.
const FLAT = new Set(['pavement', 'asphalt', 'stone', 'grass', 'paint', 'sign', 'mark', 'pane'])
const round = (v, d = 1000) => Math.round(v * d) / d, key = (x, z, s) => `${Math.floor(x / s)}_${Math.floor(z / s)}`
const empty = () => [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
const grow = (b, x, y, z) => { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.min(b[2], z); b[3] = Math.max(b[3], x); b[4] = Math.max(b[4], y); b[5] = Math.max(b[5], z) }
const both = (a, b) => { grow(a, b[0], b[1], b[2]); grow(a, b[3], b[4], b[5]); return a }
const point = (m, x, y, z) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]]
const multiply = (a, b) => { const o = Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[r + 4] * b[c * 4 + 1] + a[r + 8] * b[c * 4 + 2] + a[r + 12] * b[c * 4 + 3]; return o }
const compose = ([x, y, z], [a, b, c, w], [i, j, k]) => [(1 - 2 * (b * b + c * c)) * i, 2 * (a * b + w * c) * i, 2 * (a * c - w * b) * i, 0, 2 * (a * b - w * c) * j, (1 - 2 * (a * a + c * c)) * j, 2 * (b * c + w * a) * j, 0, 2 * (a * c + w * b) * k, 2 * (b * c - w * a) * k, (1 - 2 * (a * a + b * b)) * k, 0, x, y, z, 1]

let io
async function open() {
  if (io) return io
  await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready])
  return io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder })
}

// One primitive as plain arrays in world space.
function flatten(prim, m) {
  if (prim.getMode() !== 4) return null
  const at = prim.getAttribute('POSITION'), n = at.getCount(), names = prim.listSemantics().filter(s => /^(NORMAL|TANGENT|TEXCOORD_\d|COLOR_\d)$/.test(s)), out = { n, material: prim.getMaterial(), attrs: {}, box: empty() }
  const pos = out.pos = new Float32Array(n * 3), v = []
  for (let i = 0; i < n; i++) { at.getElement(i, v); const p = point(m, v[0], v[1], v[2]); pos.set(p, i * 3); grow(out.box, ...p) }
  const mirrored = m[0] * (m[5] * m[10] - m[9] * m[6]) - m[4] * (m[1] * m[10] - m[9] * m[2]) + m[8] * (m[1] * m[6] - m[5] * m[2]) < 0
  // Normals need the inverse transpose, which for a rotated and stretched box is the matrix divided by the squared lengths of its axes.
  const l = [0, 4, 8].map(c => m[c] ** 2 + m[c + 1] ** 2 + m[c + 2] ** 2 || 1)
  for (const s of names) {
    const a = prim.getAttribute(s), size = a.getElementSize(), way = s === 'NORMAL' || s === 'TANGENT', raw = !way && s.startsWith('TEX') && !a.getNormalized() ? a.getArray().constructor : Float32Array, arr = new raw(n * size)
    for (let i = 0; i < n; i++) {
      a.getElement(i, v)
      if (way) { const [x, y, z] = s === 'NORMAL' ? [v[0] / l[0], v[1] / l[1], v[2] / l[2]] : v, X = m[0] * x + m[4] * y + m[8] * z, Y = m[1] * x + m[5] * y + m[9] * z, Z = m[2] * x + m[6] * y + m[10] * z, d = Math.hypot(X, Y, Z) || 1; arr[i * size] = X / d; arr[i * size + 1] = Y / d; arr[i * size + 2] = Z / d; if (size > 3) arr[i * size + 3] = v[3] } else for (let c = 0; c < size; c++) arr[i * size + c] = v[c]
    }
    out.attrs[s] = { arr, size }
  }
  const ix = prim.getIndices()?.getArray(), idx = out.index = ix ? Uint32Array.from(ix) : Uint32Array.from({ length: n }, (_, i) => i)
  if (mirrored) for (let i = 0; i < idx.length; i += 3) { const t = idx[i]; idx[i] = idx[i + 1]; idx[i + 1] = t }
  return out
}
// Keeps only the corners that the given triangles use.
function pick(g, index) {
  const map = new Int32Array(g.n).fill(-1), back = []; const idx = new Uint32Array(index.length)
  for (let i = 0; i < index.length; i++) { const o = index[i]; if (map[o] < 0) { map[o] = back.length; back.push(o) } idx[i] = map[o] }
  const take = (a, s) => { const o = new a.constructor(back.length * s); for (let i = 0; i < back.length; i++) for (let c = 0; c < s; c++) o[i * s + c] = a[back[i] * s + c]; return o }
  const pos = take(g.pos, 3), box = empty(); for (let i = 0; i < pos.length; i += 3) grow(box, pos[i], pos[i + 1], pos[i + 2])
  return { ...g, n: back.length, index: idx, pos, box, attrs: Object.fromEntries(Object.entries(g.attrs).map(([k, a]) => [k, { size: a.size, arr: take(a.arr, a.size) }])) }
}
// A mesh much bigger than a sector, like the ground, is split by triangles.
function* split(g, size) {
  if (g.box[3] - g.box[0] <= size * WHOLE && g.box[5] - g.box[2] <= size * WHOLE) { yield [key((g.box[0] + g.box[3]) / 2, (g.box[2] + g.box[5]) / 2, size), g]; return }
  const lists = new Map()
  for (let i = 0; i < g.index.length; i += 3) { const [a, b, c] = [g.index[i] * 3, g.index[i + 1] * 3, g.index[i + 2] * 3], k = key((g.pos[a] + g.pos[b] + g.pos[c]) / 3, (g.pos[a + 2] + g.pos[b + 2] + g.pos[c + 2]) / 3, size); if (!lists.has(k)) lists.set(k, []); lists.get(k).push(g.index[i], g.index[i + 1], g.index[i + 2]) }
  for (const [k, l] of lists) yield [k, pick(g, l)]
}
const print = g => `${g.material?.getName() ?? ''}|${Object.entries(g.attrs).map(([k, a]) => k + a.size + a.arr.constructor.name).sort()}`
function join_(list) {
  const n = list.reduce((s, g) => s + g.n, 0), first = list[0], out = { n, material: first.material, pos: new Float32Array(n * 3), index: new Uint32Array(list.reduce((s, g) => s + g.index.length, 0)), attrs: {}, box: empty() }
  for (const [k, a] of Object.entries(first.attrs)) out.attrs[k] = { size: a.size, arr: new a.arr.constructor(n * a.size) }
  let v = 0, i = 0
  for (const g of list) { out.pos.set(g.pos, v * 3); for (const k in out.attrs) out.attrs[k].arr.set(g.attrs[k].arr, v * out.attrs[k].size); for (const x of g.index) out.index[i++] = x + v; v += g.n; both(out.box, g.box) }
  return out
}
const merge = list => { const by = new Map(); for (const g of list) { const k = print(g); by.has(k) ? by.get(k).push(g) : by.set(k, [g]) } return [...by.values()].map(join_) }
const triangles = list => list.reduce((s, g) => s + g.index.length / 3, 0)
const lighter = (g, error, share = 0) => { const [index] = MeshoptSimplifier.simplify(g.index, g.pos, 3, Math.floor(g.index.length / 3 * share) * 3, error, ['ErrorAbsolute', 'Permissive', 'Prune']); return index.length ? pick(g, index) : null }

// Writes meshes as one small compressed file. Corners are stored relative to `at`, so nothing trembles far from the middle of the world.
async function pack(list, at, { doc = new Document(), shapes } = {}) {
  const buffer = doc.getRoot().listBuffers()[0] ?? doc.createBuffer(), scene = doc.createScene(), materials = new Map(doc.getRoot().listMaterials().map(m => [m.getName(), m]))
  doc.getRoot().setDefaultScene(scene)
  doc.createExtension(KHRMeshQuantization).setRequired(true); doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE })
  const look = m => { const name = m?.getName?.() ?? m ?? ''; if (!materials.has(name)) materials.set(name, doc.createMaterial(name)); return materials.get(name) }
  const add = (parent, g) => {
    const [remap, count] = MeshoptEncoder.reorderMesh(g.index, true, true), order = new Uint32Array(count); remap.forEach((to, from) => { if (to < count) order[to] = from })
    const mid = [0, 1, 2].map(k => (g.box[k] + g.box[k + 3]) / 2), half = Math.max(...[0, 1, 2].map(k => (g.box[k + 3] - g.box[k]) / 2), 1e-4), prim = doc.createPrimitive().setMaterial(look(g.material))
    const put = (name, type, Type, norm, f) => { const s = { VEC2: 2, VEC3: 3, VEC4: 4 }[type], arr = new Type(count * s); for (let i = 0; i < count; i++) for (let c = 0; c < s; c++) arr[i * s + c] = f(order[i], c); prim.setAttribute(name, doc.createAccessor().setType(type).setArray(arr).setNormalized(norm).setBuffer(buffer)) }
    put('POSITION', 'VEC3', Int16Array, true, (i, c) => Math.round((g.pos[i * 3 + c] - mid[c]) / half * 32767))
    for (const [k, { arr, size }] of Object.entries(g.attrs)) {
      if (k === 'NORMAL' || k === 'TANGENT') put(k, `VEC${size}`, Int8Array, true, (i, c) => Math.round(arr[i * size + c] * 127))
      else if (k.startsWith('COLOR')) put(k, `VEC${size}`, Uint8Array, true, (i, c) => Math.round(Math.min(1, Math.max(0, arr[i * size + c])) * 255))
      else put(k, `VEC${size}`, arr.constructor, false, (i, c) => arr[i * size + c])
    }
    prim.setIndices(doc.createAccessor().setType('SCALAR').setArray(count > 65535 ? g.index : Uint16Array.from(g.index)).setBuffer(buffer))
    const node = doc.createNode(g.name ?? '').setMesh(doc.createMesh(g.name ?? '').addPrimitive(prim)).setTranslation([mid[0] - at[0], mid[1], mid[2] - at[1]]).setScale([half, half, half]); parent.addChild(node)
  }
  for (const g of list) add(scene, g)
  for (const [name, { meshes, ...more }] of shapes ?? []) { const node = doc.createNode(name).setExtras(more); scene.addChild(node); for (const g of meshes) add(node, g) }
  return { doc, scene }
}
const bytes = async doc => (await open()).writeBinary(doc)

// The colour of every texture, 32 points wide, so the far world can do without textures. A browser reads all picture formats.
async function colours(textures) {
  const out = new Map(); if (!textures.length) return out
  let browser
  try {
    browser = await launch({ width: 64, height: 64 }); const tab = await browser.tab()
    for (const t of textures) {
      const url = `data:${t.getMimeType()};base64,${Buffer.from(t.getImage()).toString('base64')}`
      const got = await tab.run(`(async()=>{const i=await createImageBitmap(await (await fetch(${JSON.stringify(url)})).blob(),{resizeWidth:32,resizeHeight:32,resizeQuality:'high'}),c=new OffscreenCanvas(32,32).getContext('2d');c.drawImage(i,0,0);return btoa(String.fromCharCode(...c.getImageData(0,0,32,32).data))})()`).catch(() => null)
      if (got) out.set(t, Buffer.from(got, 'base64'))
    }
  } catch {} finally { await browser?.stop() }
  return out
}
const linear = v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4

// The same mesh with its colours painted into the corners instead of textures.
function painted(g, looks) {
  const m = g.material; if (m && m.getAlphaMode() === 'BLEND') return null
  const f = m?.getBaseColorFactor() ?? [1, 1, 1, 1], t = m?.getBaseColorTexture(), px = t && looks.get(t), glow = m?.getEmissiveFactor() ?? [0, 0, 0], uv = g.attrs.TEXCOORD_0, own = g.attrs.COLOR_0, move = m?.getBaseColorTextureInfo()?.getExtension('KHR_texture_transform'), S = move?.getScale() ?? [1, 1], O = move?.getOffset() ?? [0, 0]
  const n = g.index.length, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), w = i => ((i % 32) + 32) % 32
  let k = 0
  for (let i = 0; i < n; i += 3) {
    const c = [0, 0, 0]; let sum = 0
    if (px && uv) for (const [a, b] of [[1 / 3, 1 / 3], [0.6, 0.2], [0.2, 0.6], [0.2, 0.2], [0.45, 0.45], [0.1, 0.8], [0.8, 0.1]]) {
      const U = x => uv.arr[g.index[i] * uv.size + x] * (1 - a - b) + uv.arr[g.index[i + 1] * uv.size + x] * a + uv.arr[g.index[i + 2] * uv.size + x] * b, p = (w(Math.floor((U(1) * S[1] + O[1]) * 32)) * 32 + w(Math.floor((U(0) * S[0] + O[0]) * 32))) * 4, q = px[p + 3] / 255
      for (let j = 0; j < 3; j++) c[j] += linear(px[p + j] / 255) * q; sum += q
    }
    if (px && uv && sum < 1) continue // a hole in a picture of leaves
    for (let e = 0; e < 3; e++, k++) { const v = g.index[i + e]; for (let j = 0; j < 3; j++) { pos[k * 3 + j] = g.pos[v * 3 + j]; col[k * 3 + j] = (sum ? c[j] / sum : 1) * f[j] * (own ? own.arr[v * own.size + j] : 1) + glow[j] * 0.2 } }
  }
  return k ? { n: k, pos: pos.slice(0, k * 3), col: col.slice(0, k * 3) } : null
}
// Joins corners that share a place and a colour, then takes away what is too small to be seen from far.
function coarse(list, error) {
  const n = list.reduce((s, g) => s + g.n, 0); if (!n) return null
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), index = new Uint32Array(list.reduce((s, g) => s + (g.index?.length ?? g.n), 0)), seen = new Map(); let v = 0, k = 0
  for (const g of list) for (let i = 0; i < (g.index?.length ?? g.n); i++) {
    const j = (g.index ? g.index[i] : i) * 3, id = `${Math.round(g.pos[j] * 100)},${Math.round(g.pos[j + 1] * 100)},${Math.round(g.pos[j + 2] * 100)},${Math.round(g.col[j] * 24)},${Math.round(g.col[j + 1] * 24)},${Math.round(g.col[j + 2] * 24)}`
    let at = seen.get(id); if (at === undefined) { at = v++; seen.set(id, at); pos.set(g.pos.subarray(j, j + 3), at * 3); col.set(g.col.subarray(j, j + 3), at * 3) } index[k++] = at
  }
  const [out] = MeshoptSimplifier.simplify(index.subarray(0, k), pos.subarray(0, v * 3), 3, 0, error, ['ErrorAbsolute', 'Permissive', 'Prune'])
  if (!out.length) return null
  const g = pick({ n: v, pos: pos.subarray(0, v * 3), attrs: { COLOR_0: { size: 3, arr: col.subarray(0, v * 3) } }, box: null }, out)
  return { ...g, col: g.attrs.COLOR_0.arr, material: 'wide', name: 'wide' }
}

const corner = (id, s) => id.split('_').map(v => v * s), tight = b => b.map((v, i) => i < 3 ? Math.floor(v * 100) / 100 : Math.ceil(v * 100) / 100)

// The wide world: tiles that double in size and keep about the same weight, with colours instead of textures.
async function widen(sectors, { looks, shapes, size, save }) {
  const paint = await colours([...new Set(looks.map(m => m.getBaseColorTexture()).filter(Boolean))]), wide = [], span = Math.max(1, ...sectors.map(s => Math.max(...s.id.split('_').map(v => Math.abs(+v + 0.5) + 0.5)))) * size * 2
  const baked = new Map([...shapes].filter(([, s]) => s.big > 2.5).map(([k, s]) => [k, (s.far?.length ? s.far : s.meshes).map(g => painted(g, paint)).filter(Boolean)]))
  let tiles = new Map()
  for (const s of sectors) {
    const list = s.far.map(g => painted(g, paint)).filter(Boolean)
    for (const p of s.props) for (const g of baked.get(p.shape) ?? []) { const m = compose(p.position, p.rotation, p.scale ?? [1, 1, 1]), pos = new Float32Array(g.pos.length); for (let i = 0; i < pos.length; i += 3) pos.set(point(m, g.pos[i], g.pos[i + 1], g.pos[i + 2]), i); list.push({ ...g, pos }) }
    const id = key(...corner(s.id, size).map(v => v + 1e-6), size * 2), t = tiles.get(id) ?? { list: [], box: empty() }; t.list.push(...list); both(t.box, s.box); tiles.set(id, t)
  }
  for (let S = size * 2; ; S *= 2) {
    const level = { size: S, sectors: [] }, next = new Map()
    for (const [id, { list, box }] of tiles) {
      const g = coarse(list, S / 400)
      level.sectors.push({ id, box, ...(g ? { ...await save(`wide/${S}_${id}.glb`, await bytes((await pack([g], corner(id, S))).doc)), triangles: g.index.length / 3 } : {}) })
      const up = key(...corner(id, S).map(v => v + 1e-6), S * 2), t = next.get(up) ?? { list: [], box: empty() }; if (g) t.list.push(g); both(t.box, box); next.set(up, t)
    }
    wide.push(level); tiles = next
    if (S >= span || level.sectors.length === 1) return wide
  }
}
const saver = out => async (name, data) => { await writeFile(join(out, name), data); return { file: name, bytes: data.length ?? Buffer.byteLength(data) } }

/** Adds the wide world to a world.json that another program wrote. */
export async function widenWorld(file, { say = () => {} } = {}) {
  const read = await open(), out = dirname(file), world = JSON.parse(await readFile(file, 'utf8')); if (world.format !== 'sectors') throw new Error(`${file} is not a world made of sectors.`)
  const load = async (name, [x, z] = [0, 0]) => { const d = await read.read(join(out, name)), list = []; (d.getRoot().getDefaultScene() ?? d.getRoot().listScenes()[0]).traverse(n => { for (const p of n.getMesh()?.listPrimitives() ?? []) { const m = [...n.getWorldMatrix()]; m[12] += x; m[14] += z; const g = flatten(p, m); if (g) list.push(g) } }); return { d, list } }
  const kit = (await read.read(join(out, world.kit))).getRoot(), looks = kit.listMaterials(), named = new Map(looks.map(m => [m.getName(), m])), shapes = new Map()
  for (const n of (kit.getDefaultScene() ?? kit.listScenes()[0]).listChildren()) if (!n.getName().startsWith('look:')) { const meshes = []; n.traverse(c => { for (const p of c.getMesh()?.listPrimitives() ?? []) { const g = flatten(p, c.getWorldMatrix()); if (g) meshes.push(g) } }); const b = meshes.reduce((b, g) => both(b, g.box), empty()); shapes.set(n.getName(), { meshes, big: Math.max(b[3] - b[0], b[4] - b[1], b[5] - b[2]) }) }
  for (const [k, s] of shapes) s.far = shapes.get(`${k}-far`)?.meshes
  const sectors = []; say(`Reading ${world.sectors.length} sectors...`)
  for (const s of world.sectors) { const g = s.far ?? s.near, list = g ? (await load(g.file, corner(s.id, world.size))).list : []; for (const x of list) x.material = named.get(x.material?.getName()) ?? x.material; sectors.push({ id: s.id, box: s.box, far: list, props: s.data ? JSON.parse(await readFile(join(out, s.data.file), 'utf8')).props ?? [] : [] }) }
  await rm(join(out, 'wide'), { recursive: true, force: true }); await mkdir(join(out, 'wide'), { recursive: true }); say('Building the wide world...')
  world.wide = await widen(sectors, { looks, shapes, size: world.size, save: saver(out) }); await writeFile(file, JSON.stringify(world)); return { world }
}

/** Reads `<name>.glb` (with `-far`, `-solid` and `-places.json` next to it when they exist) and writes a world into `out`. */
export async function cut(file, out, { size = 64, say = () => {} } = {}) {
  if (!(size >= 8 && size <= 2048)) throw new Error('--size is the side of a sector in metres, from 8 to 2048.')
  const read = await open(), beside = s => file.replace(/\.gl(b|tf)$/i, s), doc = await read.read(file), root = doc.getRoot(), scene = root.getDefaultScene() ?? root.listScenes()[0]
  if (!scene) throw new Error(`${file} has no scene.`)
  const low = existsSync(beside('-far.glb')) ? await read.read(beside('-far.glb')) : null, lowScene = low && (low.getRoot().getDefaultScene() ?? low.getRoot().listScenes()[0])
  const info = scene.getExtras(), map = !!info.latitude, sectors = new Map(), at = id => { if (!sectors.has(id)) sectors.set(id, { id, near: [], far: [], data: { solids: [], props: [], places: [] } }); return sectors.get(id) }
  const put = (level, g) => { for (const [id, part] of split(g, size)) at(id)[level].push(part) }

  // What moves or bends by itself cannot be cut. It stays as it is and the game goes on loading it as before.
  const alive = new Set(); for (const a of root.listAnimations()) for (const c of a.listChannels()) if (c.getTargetNode()) alive.add(c.getTargetNode())
  const uses = new Map(); scene.traverse(n => { const m = n.getMesh(); if (m) uses.set(m, (uses.get(m) ?? 0) + 1); if (n.getSkin() || m?.listPrimitives().some(p => p.listTargets().length)) alive.add(n) })
  const shapes = new Map(), signs = new Map(), props = [], left = [], ID = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
  const inside = (n, m = ID, list = []) => { const mesh = n.getMesh(); if (mesh) for (const p of mesh.listPrimitives()) { const g = flatten(p, m); if (g) list.push(g) } for (const c of n.listChildren()) inside(c, multiply(m, c.getMatrix()), list); return list }
  const sign = n => `${n.getMesh() ? root.listMeshes().indexOf(n.getMesh()) : ''}(${n.listChildren().map(c => sign(c) + c.getMatrix().map(v => round(v))).join()})`
  const shape = (n, whole) => {
    const s = whole ? sign(n) : `mesh${root.listMeshes().indexOf(n.getMesh())}`
    if (!signs.has(s)) {
      const meshes = merge(whole ? inside(n) : n.getMesh().listPrimitives().map(p => flatten(p, ID)).filter(Boolean)), plain = (whole ? n.getName() : n.getMesh().getName() || n.getName()).replace(/[_.]\d+$/, '') || 'shape'; let name = plain
      for (let i = 2; shapes.has(name); i++) name = `${plain}~${i}`
      signs.set(s, name); shapes.set(name, { meshes, box: meshes.reduce((b, g) => both(b, g.box), empty()) })
    }
    return signs.get(s)
  }
  const place = (n, name) => { const [x, y, z] = n.getWorldTranslation(), extras = n.getExtras(); props.push({ shape: name, kind: extras.kind ?? name.replace(/[_~]\d+$/, ''), position: [x, y, z].map(v => round(v)), rotation: n.getWorldRotation().map(v => round(v, 1e5)), scale: n.getWorldScale().map(v => round(v, 1e4)), ...(Object.keys(extras).some(k => k !== 'kind') ? { extras } : {}) }) }
  const names = new Set(lowScene?.listChildren().map(n => n.getName())), solo = []
  const walk = (n, top) => {
    if (alive.has(n)) { left.push(n.getName() || 'unnamed'); return }
    if (n.getExtras().tag === 'prop') return place(n, shape(n, true))
    const mesh = n.getMesh()
    if (mesh && uses.get(mesh) >= REPEAT && n.getWorldScale().every(v => v > 0)) place(n, shape(n, false))
    else if (mesh) for (const p of mesh.listPrimitives()) { const g = flatten(p, n.getWorldMatrix()); if (g) { put('near', g); if (low && !names.has(top)) solo.push(g) } }
    for (const c of n.listChildren()) walk(c, top)
  }
  say('Cutting the near world...')
  for (const n of scene.listChildren()) walk(n, n.getName())
  if (!sectors.size && !props.length) throw new Error(`${file} has nothing that can be cut into sectors.`)

  // The far world: from the lighter file, or worked out from the near one.
  say('Building the far world...')
  const lowShapes = new Map()
  if (low) {
    const plain = new Map([...shapes.keys()].map(k => [k.replace(/~\d+$/, ''), k]))
    const down = n => { for (const p of n.getMesh()?.listPrimitives() ?? []) { const g = flatten(p, n.getWorldMatrix()); if (g) put('far', g) } n.listChildren().forEach(down) }
    for (const n of lowScene.listChildren()) plain.has(n.getName()) ? lowShapes.set(plain.get(n.getName()), merge(inside(n))) : down(n)
    for (const g of solo) { const l = lighter(g, 0.04); if (l) put('far', l) } // ground has no light version of its own
  }
  for (const s of sectors.values()) { s.near = merge(s.near); s.far = low ? merge(s.far) : s.near.map(g => lighter(g, size / 500)).filter(Boolean) }
  for (const [name, s] of shapes) { const h = Math.max(...[0, 1, 2].map(k => s.box[k + 3] - s.box[k])); s.big = h; s.far = lowShapes.get(name) ?? (triangles(s.meshes) > 60 ? s.meshes.map(g => lighter(g, h / 40)).filter(Boolean) : null) }

  for (const p of props) at(key(p.position[0], p.position[2], size)).data.props.push(p)
  let solids = 0
  if (existsSync(beside('-solid.glb'))) for (const n of (await read.read(beside('-solid.glb'))).getRoot().listNodes()) { const e = n.getExtras(), p = n.getTranslation(); if (!e.box) continue; solids++; at(key(p[0], p[2], size)).data.solids.push({ name: n.getName(), ...e, position: p.map(v => round(v)), rotation: n.getRotation().map(v => round(v, 1e5)) }) }
  if (existsSync(beside('-places.json'))) { const all = JSON.parse(await readFile(beside('-places.json'), 'utf8')); for (const p of Array.isArray(all) ? all : all.places ?? []) { const q = p.at ?? p.position ?? p.ring?.[0]; if (q) at(key(q[0], q[q.length > 2 ? 2 : 1], size)).data.places.push(p) } }

  // Files.
  for (const d of ['near', 'far', 'wide', 'data']) { await rm(join(out, d), { recursive: true, force: true }); await mkdir(join(out, d), { recursive: true }) }
  const world = { format: 'sectors', version: 1, size, kit: 'kit.glb', levels: ['near', 'far'], info, sectors: [] }, save = saver(out)
  say(`Writing ${sectors.size} sectors...`)
  for (const s of [...sectors.values()].sort((a, b) => a.id < b.id ? -1 : 1)) {
    const box = [...s.near, ...s.far].reduce((b, g) => both(b, g.box), empty()), entry = { id: s.id }, [x, z] = corner(s.id, size)
    for (const p of s.data.props) { const h = shapes.get(p.shape), m = compose(p.position, p.rotation, p.scale); for (let i = 0; i < 8; i++) grow(box, ...point(m, h.box[i & 1 ? 3 : 0], h.box[i & 2 ? 4 : 1], h.box[i & 4 ? 5 : 2])) }
    if (!Number.isFinite(box[0])) { box.splice(0, 6, x, 0, z, x + size, 0, z + size) }
    s.box = entry.box = tight(box)
    for (const level of ['near', 'far']) if (s[level].length) entry[level] = { ...await save(`${level}/${s.id}.glb`, await bytes((await pack(s[level], [x, z])).doc)), triangles: triangles(s[level]) }
    if (Object.values(s.data).some(l => l.length)) entry.data = await save(`data/${s.id}.json`, JSON.stringify(s.data))
    world.sectors.push(entry)
  }

  const looks = new Map(); for (const m of [...root.listMaterials(), ...low?.getRoot().listMaterials() ?? []]) if (!looks.has(m.getName())) looks.set(m.getName(), m)
  if (sectors.size > 4) { say('Building the wide world...'); world.wide = await widen([...sectors.values()].map(s => ({ ...s, props: s.data.props })), { looks: [...looks.values()], shapes, size, save }) }
  // The kit: every material with its textures, and the shapes that repeat. It is made last, because the model itself becomes the kit.
  const { scene: shelf } = await pack([], [0, 0], { doc: clear(doc), shapes: [...shapes].flatMap(([k, s]) => [[k, { meshes: s.meshes, size: round(s.big) }], ...(s.far?.length ? [[`${k}-far`, { meshes: s.far }]] : [])]) })
  stock(doc, shelf, looks, map); world.kitBytes = (await save('kit.glb', await bytes(doc))).bytes
  if (left.length) world.left = left
  await save('world.json', JSON.stringify(world))
  return { world, props: props.length, shapes: shapes.size, solids, meshes: [...uses.values()].reduce((a, b) => a + b, 0), bytes: readFileSync(file).length, name: basename(file), left }
}
// The kit keeps the materials of the model with every extension they use. Only its geometry makes room for the shapes.
function clear(doc) {
  const r = doc.getRoot(), textures = new Set(r.listMaterials().flatMap(m => doc.getGraph().listChildren(m)))
  for (const l of [r.listAnimations(), r.listSkins(), r.listCameras(), r.listNodes(), r.listMeshes(), r.listScenes(), r.listAccessors()]) for (const x of l) x.dispose()
  for (const t of r.listTextures()) if (!textures.has(t) && !doc.getGraph().listParents(t).some(p => p.propertyType !== 'Root')) t.dispose()
  return doc
}
function stock(doc, scene, looks, map) {
  const r = doc.getRoot(), own = new Map(r.listMaterials().map(m => [m.getName(), m])), buffer = r.listBuffers()[0]
  for (const [name, m] of looks) {
    let copy = own.get(name)
    if (!copy) {
      copy = doc.createMaterial(name).setBaseColorFactor(m.getBaseColorFactor()).setRoughnessFactor(m.getRoughnessFactor()).setMetallicFactor(m.getMetallicFactor()).setEmissiveFactor(m.getEmissiveFactor()).setAlphaMode(m.getAlphaMode()).setDoubleSided(m.getDoubleSided())
      const t = m.getBaseColorTexture(); if (t) copy.setBaseColorTexture(doc.createTexture(t.getName()).setImage(t.getImage()).setMimeType(t.getMimeType()))
    }
    if (map && FLAT.has(name)) copy.setExtras({ ...copy.getExtras(), cast: false })
    // A material that no shape uses still has to be in the file, so it gets a triangle without size.
    const flat = (type, n) => doc.createAccessor().setType(type).setArray(new Float32Array(n)).setBuffer(buffer)
    scene.addChild(doc.createNode(`look:${name}`).setMesh(doc.createMesh().addPrimitive(doc.createPrimitive().setAttribute('POSITION', flat('VEC3', 9)).setAttribute('NORMAL', flat('VEC3', 9).setArray(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]))).setAttribute('TEXCOORD_0', flat('VEC2', 6)).setMaterial(copy))))
  }
}
