// A small three.js test scene with mistakes planted on purpose. globalThis.fixed turns single ones off.
import * as THREE from 'three'
const fixed = new Set((globalThis.fixed ?? '').split(' '))
const renderer = new THREE.WebGLRenderer({ antialias: true }); renderer.setSize(innerWidth, innerHeight); renderer.shadowMap.enabled = true; document.body.append(renderer.domElement)
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 200); scene.background = new THREE.Color('#9cc3e0'); camera.position.set(0, 4, 26); camera.lookAt(0, 2, 0)
scene.add(new THREE.HemisphereLight('#ffffff', '#445533', 1.2))
const sun = new THREE.DirectionalLight('#fff2d0', 2.4); sun.position.set(20, 30, 14); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024); Object.assign(sun.shadow.camera, { left: -25, right: 25, top: 25, bottom: -25, far: 90 }); scene.add(sun)
const add = (g, m, x, y, z, name, cast = true) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.name = name; o.castShadow = cast; o.receiveShadow = true; scene.add(o); return o }
add(new THREE.PlaneGeometry(200, 200).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#5d7f3c' }), 0, 0, 0, 'Ground', false)

const rnd = Math.random, trunk = new THREE.CylinderGeometry(0.2, 0.3, 2, 8), leaf = new THREE.MeshStandardMaterial({ color: '#2f6b2a' })
if (fixed.has('trees')) { const cone = new THREE.InstancedMesh(new THREE.ConeGeometry(1.2, 3, 9), leaf, 300), m = new THREE.Matrix4(); for (let i = 0; i < 300; i++) cone.setMatrixAt(i, m.makeTranslation(rnd() * 44 - 22, 2.5, rnd() * -30 + 6)); cone.name = 'Tree'; cone.castShadow = cone.receiveShadow = true; scene.add(cone) }
else for (let i = 0; i < 300; i++) add(new THREE.ConeGeometry(1.2, 3, 9), new THREE.MeshStandardMaterial({ color: '#2f6b2a' }), rnd() * 44 - 22, 2.5, rnd() * -30 + 6, `Tree_${i}`)

// Rocks: all different, one material. A statue far too fine for its size. Barrels nobody can see behind the wall.
const stone = new THREE.MeshStandardMaterial({ color: '#8a8780' })
for (let i = 0; i < 60; i++) { const g = new THREE.IcosahedronGeometry(0.4 + rnd() * 0.4, 1), p = g.attributes.position; for (let k = 0; k < p.count; k++) p.setY(k, p.getY(k) * (0.6 + (i % 7) * 0.05)); add(g, stone, rnd() * 40 - 20, 0.3, 8 + rnd() * 8, `Rock_${i}`) }
add(new THREE.TorusKnotGeometry(0.7, 0.24, fixed.has('statue') ? 120 : 900, fixed.has('statue') ? 12 : 90), new THREE.MeshStandardMaterial({ color: '#b08d57', roughness: 0.6 }), -5, 2, 12, 'Statue')
add(new THREE.BoxGeometry(14, 6, 0.5), stone, 8, 3, 8, 'Wall')
if (!fixed.has('barrels')) for (let i = 0; i < 40; i++) add(new THREE.SphereGeometry(0.4, 48, 32), new THREE.MeshStandardMaterial({ color: new THREE.Color().setHSL(i / 40, 0.6, 0.5) }), 4 + (i % 10) * 0.9, 1 + Math.floor(i / 10), 5, `Barrel_${i}`, false)
// A crate with a huge picture on it.
const size = fixed.has('crate') ? 256 : 2048, c = document.createElement('canvas'); c.width = c.height = size; const g = c.getContext('2d'); g.fillStyle = '#a9793f'; g.fillRect(0, 0, size, size); g.strokeStyle = '#6b4a22'; g.lineWidth = size / 16; g.strokeRect(0, 0, size, size); g.beginPath(); g.moveTo(0, 0); g.lineTo(size, size); g.stroke()
const wood = new THREE.CanvasTexture(c); wood.name = 'crate.png'; wood.colorSpace = THREE.SRGBColorSpace; add(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ map: wood }), 0, 0.5, 18, 'Crate')

const animals = Array.from({ length: 420 }, () => ({ x: rnd() * 100, y: rnd() * 100, near: 0 })), hero = add(new THREE.CapsuleGeometry(0.4, 0.9, 6, 12), new THREE.MeshStandardMaterial({ color: '#c23b30' }), 0, 0.9, 16, 'Hero')
export function countNeighbours() { for (const a of animals) { a.near = 0; for (const b of animals) if (Math.hypot(a.x - b.x, a.y - b.y) < 5) a.near++ } }
function countNeighboursFast() { const grid = new Map(); for (const a of animals) { const k = (a.x / 5 | 0) * 1000 + (a.y / 5 | 0); (grid.get(k) ?? grid.set(k, []).get(k)).push(a) } for (const a of animals) { a.near = 0; const X = a.x / 5 | 0, Y = a.y / 5 | 0; for (let x = X - 1; x <= X + 1; x++) for (let y = Y - 1; y <= Y + 1; y++) for (const b of grid.get(x * 1000 + y) ?? []) if (Math.hypot(a.x - b.x, a.y - b.y) < 5) a.near++ } }
const keys = new Set(); addEventListener('keydown', e => keys.add(e.code)); addEventListener('keyup', e => keys.delete(e.code))
let last = performance.now(), n = 0; const old = []
function frame(t) {
  const dt = Math.min(0.1, (t - last) / 1000); last = t; n++
  fixed.has('neighbours') ? countNeighboursFast() : countNeighbours()
  if (keys.has('KeyD')) hero.position.x += 4 * dt
  if (!fixed.has('leak') && n % 10 === 0) { const d = new THREE.DataTexture(new Uint8Array(64 * 64 * 4).fill(200), 64, 64); d.needsUpdate = true; renderer.initTexture(d); old.push(d) }
  renderer.render(scene, camera); requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
