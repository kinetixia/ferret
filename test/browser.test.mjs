// Plays small scenes with planted mistakes in a real browser and checks that ferret finds them.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findBrowser } from '../src/chrome.mjs'
import { forest, arcade, meadow } from './scenes.mjs'
let browser = ''; try { browser = findBrowser() } catch {}
const cli = fileURLToPath(new URL('../dist/ferret.mjs', import.meta.url)), dir = await mkdtemp(join(tmpdir(), 'ferret-test-'))
const ferret = (cwd, ...a) => new Promise(r => execFile(process.execPath, [cli, ...a], { cwd, timeout: 280000 }, (e, out, err) => r({ code: e?.code ?? 0, out: out + err })))
const json = async (cwd, f) => JSON.parse(await readFile(join(cwd, '.ferret', f), 'utf8'))
const work = async n => { const d = await mkdtemp(join(dir, n)); await writeFile(join(d, 'route.json'), '{"seconds":3,"steps":[{"at":0.3,"hold":"KeyD","for":0.5}]}'); return d }

test('three.js: finds the planted mistakes, then tells a good change from a useless one', { skip: !browser }, async () => {
  const w = await work('forest'), game = join(w, 'game'); await forest(game)
  const h = await ferret(w, 'hunt', game, '--size', '320x180', '--route', 'route.json', '--spots', '1'); assert.equal(h.code, 0, h.out)
  const r = await json(w, 'hunt.json'), cure = id => r.trials.find(t => t.id === id)
  assert.equal(r.spots[0].noise.worst, 0, 'the scene stands still between two frames')
  assert.equal(cure('instancing').what[0].objects, 300); assert.ok(cure('instancing').same)
  assert.match(JSON.stringify(cure('hidden').what), /Barrel x40/); assert.ok(cure('hidden').same)
  assert.ok(cure('lighter').what.some(m => m.name === 'Statue' && m.enough < m.triangles / 3)); assert.ok(cure('lighter').same && cure('lighter').sure)
  assert.ok(r.textures.some(t => t.name === 'crate.png' && t.level >= 2)); assert.ok(r.memory.thingsPerSecond > 3)
  assert.ok(r.scripts.functions.some(f => f.name === 'countNeighbours' && /main\.js:\d+$/.test(f.at)))
  assert.ok(r.spots.every(s => s.restored && !s.failed.length), JSON.stringify(r.spots[0].failed))

  await forest(game, 'statue barrels'); const good = await ferret(w, 'check'); assert.match(good.out, /KEEP\. /); assert.ok((await json(w, 'check.json')).exact.triangles.change < -0.5)
  assert.match((await ferret(w, 'keep')).out, /Kept/)
  await writeFile(join(game, 'note.txt'), 'no change'); const none = await ferret(w, 'check'); assert.match(none.out, /UNDO\. No gain/)
})
test('canvas 2D: finds glow, pictures that are too large and drawing outside the view', { skip: !browser }, async () => {
  const w = await work('arcade'), game = join(w, 'game'); await arcade(game)
  const h = await ferret(w, 'hunt', game, '--size', '640x360', '--route', 'route.json', '--spots', '1'); assert.equal(h.code, 0, h.out)
  const r = await json(w, 'hunt.json'), t = id => r.trials.find(t => t.id === id)
  assert.ok(t('hidden').objects > 1000 && t('hidden').same); assert.equal(t('fit').objects, 30); assert.ok(t('glow').what[0].at.includes('drawGlow'))
})
test('a folder without a game and a broken route are explained', async () => {
  const w = await work('none'); assert.match((await ferret(w, 'hunt', '.')).out, /no index\.html/); assert.match((await ferret(w, 'check')).out, /Run hunt first/)
  await arcade(join(w, 'game')); await writeFile(join(w, 'bad.json'), '{"steps":[{"at":1,"hold":"W"}]}'); assert.match((await ferret(w, 'hunt', 'game', '--route', 'bad.json')).out, /Unknown key W/)
})
test('Godot 4: finds the planted mistakes', { skip: !process.env.FERRET_GODOT }, async () => {
  const w = await work('meadow'), game = join(w, 'game'); await meadow(game)
  const h = await ferret(w, 'hunt', game, '--size', '320x180', '--route', 'route.json'); assert.equal(h.code, 0, h.out)
  const r = await json(w, 'hunt.json'), t = id => r.trials.filter(t => t.id === id)
  assert.ok(t('lods')[0].what.some(m => m.name === 'Statue')); assert.equal(t('multimesh')[0].what[0].objects, 600); assert.ok(t('script').some(s => s.title.endsWith('thinker.gd'))); assert.ok(r.grow.orphans > 30)
})
