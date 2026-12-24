// A tiny town for the tests: ground, 100 houses, lamps that repeat, something that turns by itself. Made by code, so no model lies in the repository.
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Document, NodeIO } from '@gltf-transform/core'
const SIDES = [[0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]]
export async function town(dir, { blocks = 10, step = 32 } = {}) {
  await mkdir(dir, { recursive: true })
  const doc = new Document(), buffer = doc.createBuffer(), scene = doc.createScene('town').setExtras({ name: 'Test' }), arr = (type, a) => doc.createAccessor().setType(type).setArray(a).setBuffer(buffer)
  const box = (name, material, cuts = 1) => {
    const p = [], n = [], ix = []
    for (const d of SIDES) { const u = d[1] ? [1, 0, 0] : [0, 1, 0], v = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]]; for (let i = 0; i < cuts; i++) for (let j = 0; j < cuts; j++) { const b = p.length / 3; for (const [s, t] of [[0, 0], [1, 0], [1, 1], [0, 1]]) { const S = (i + s) / cuts - 0.5, T = (j + t) / cuts - 0.5; p.push(...[0, 1, 2].map(k => d[k] / 2 + u[k] * S + v[k] * T)); n.push(...d) } ix.push(b, b + 1, b + 2, b, b + 2, b + 3) } }
    return doc.createMesh(name).addPrimitive(doc.createPrimitive().setMaterial(material).setAttribute('POSITION', arr('VEC3', new Float32Array(p))).setAttribute('NORMAL', arr('VEC3', new Float32Array(n))).setIndices(arr('SCALAR', new Uint16Array(ix))))
  }
  const paint = (name, r, g, b) => doc.createMaterial(name).setBaseColorFactor([r, g, b, 1]).setRoughnessFactor(0.9).setMetallicFactor(0), walls = [paint('brick', 0.5, 0.12, 0.08), paint('plaster', 0.6, 0.5, 0.3), paint('blue', 0.1, 0.2, 0.5)], S = blocks * step
  const lamp = box('lamp', paint('metal', 0.05, 0.05, 0.06), 3), solids = []
  scene.addChild(doc.createNode('ground').setMesh(box('ground', paint('asphalt', 0.12, 0.12, 0.13), 40)).setScale([S, 1, S]).setTranslation([0, -0.5, 0])); solids.push({ name: 'ground', translation: [0, -0.5, 0], extras: { tag: 'road', surface: 'asphalt', box: [S, 1, S] } })
  for (let i = 0; i < blocks; i++) for (let j = 0; j < blocks; j++) {
    const x = (i + 0.5) * step - S / 2, z = (j + 0.5) * step - S / 2, h = 8 + (i * 7 + j * 5) % 11, w = step * 0.62
    scene.addChild(doc.createNode(`house_${i}_${j}`).setMesh(box(`house ${i} ${j}`, walls[(i + j * 2) % 3], 6)).setScale([w, h, w]).setTranslation([x, h / 2, z])); solids.push({ name: `house ${i} ${j}`, translation: [x, h / 2, z], extras: { tag: 'building', surface: 'brick', box: [w, h, w] } })
    scene.addChild(doc.createNode(`lamp_${i}_${j}`).setMesh(lamp).setScale([0.3, 5, 0.3]).setTranslation([x + step * 0.4, 2.5, z]))
  }
  const mill = doc.createNode('mill').setMesh(box('mill', walls[0])).setTranslation([0, 30, 0]); scene.addChild(mill)
  const sampler = doc.createAnimationSampler().setInput(arr('SCALAR', new Float32Array([0, 1]))).setOutput(arr('VEC4', new Float32Array([0, 0, 0, 1, 0, 1, 0, 0]))); doc.createAnimation('turn').addSampler(sampler).addChannel(doc.createAnimationChannel().setTargetNode(mill).setTargetPath('rotation').setSampler(sampler))
  await new NodeIO().write(join(dir, 'town.glb'), doc)
  const json = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: solids.map((_, i) => i) }], nodes: solids })), pad = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 32)]), head = Buffer.alloc(20); head.write('glTF'); head.writeUInt32LE(2, 4); head.writeUInt32LE(20 + pad.length, 8); head.writeUInt32LE(pad.length, 12); head.write('JSON', 16)
  await writeFile(join(dir, 'town-solid.glb'), Buffer.concat([head, pad])); return join(dir, 'town.glb')
}
