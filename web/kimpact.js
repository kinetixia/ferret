// Makes the sectors around the player solid in a kimpact world and takes them away again behind the player.
//   import { addCity } from './kimpact/map.js'
//   const ground = solidWorld(world, physics, { addCity, look, scene })
//   every frame after physics.advance(dt):     ground.update(camera)
// Without kimpact do the same by hand: make fixed boxes in world.on('data', ...) and remove them in world.on('gone', ...).
export function solidWorld(world, physics, { addCity = null, each = 80, ...options } = {}) {
  const parts = new Map(), waits = new Map(), size = world.sectors.size
  const wait = t => { if (waits.has(t.id)) return; const box = { min: { x: t.i * size, z: t.j * size }, max: { x: (t.i + 1) * size, z: (t.j + 1) * size } }; waits.set(t.id, box); physics.pause(box) }
  const go = t => { const box = waits.get(t.id); if (box) { waits.delete(t.id); physics.resume(box) } }
  // Further away than the loaded ground everything has to rest.
  physics.reach = Math.min(physics.reach, Math.max(size, world.reach.data * 0.9))
  const data = (t, { solids, props }) => {
    const part = { ground: physics.addGround(solids, { each, done: () => go(t) }) }; parts.set(t.id, part)
    if (addCity && props.some(p => p.box)) part.city = addCity(physics, { solids: [], props: props.filter(p => p.box), sync: (...l) => world.sync(...(l.length ? l : props)), get weather() { return world.weather } }, { ...options, solids: false })
  }
  const gone = t => { const part = parts.get(t.id); if (!part) return; wait(t); part.city?.remove(); physics.removeGround(part.ground); parts.delete(t.id) }
  world.on('data', data); world.on('gone', gone)
  return {
    update(camera) {
      const f = physics.focus; if (f && !world.ready(f.x, f.z)) { const t = world.sectors.tile(Math.floor(f.x / size), Math.floor(f.z / size), size); if (t) wait(t) }
      for (const p of parts.values()) p.city?.update(camera)
    },
    get cars() { return new Map([...parts.values()].flatMap(p => [...p.city?.cars ?? []])) },
    remove() { world.off('data', data); world.off('gone', gone); for (const p of parts.values()) { p.city?.remove(); physics.removeGround(p.ground) } parts.clear(); for (const b of waits.values()) physics.resume(b); waits.clear() },
  }
}
