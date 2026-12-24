#!/usr/bin/env node
import { existsSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { launch } from './chrome.mjs'
import { serve } from './server.mjs'
import { hunt } from './hunt.mjs'
import { check, judge, explain } from './check.mjs'
import { report } from './report.mjs'
import { readRoute, PHONE } from './run.mjs'
import { huntGodot, reportGodot, checkGodot, keepGodot } from './godot.mjs'
import { frameLogs } from './logs.mjs'
import { load, save, copy, drop, has, HOME } from './store.mjs'
import { cut, widenWorld } from './cut.mjs'
import { install } from './install.mjs'
import { mb, num, software } from './words.mjs'

const HELP = `ferret: finds what slows a game down and proves that a fix helped

  hunt <address or folder>   play the game, find the slow parts, try cures in the running game
  check                      after a change: old and new version side by side
  check --first              the same, against the very first version
  keep                       accept the change: the next check compares with it
  cut <model.glb>            cut a big map into sectors that load around the player, with lighter versions for the distance
        --out <folder>       where to write (default: a folder next to the model)      --size 64  side of a sector in metres
  cut <world.json>           add the far distance to a world that is already in sectors
  install <source folder>    copy the modules for three.js into <source folder>/ferret: sectors, choice of drawing mode
  frames <log> [<log>]       read frame logs of any other game (PresentMon, CapFrameX, MangoHud)

A folder with project.godot is played in Godot 4 (set FERRET_GODOT if it is not found).

Options for hunt:  --route <file.json>  what the player does (kept for check)
                   --phone              phone screen and a 4 times slower processor
                   --size 1280x720      window size      --scale 2  pixels per point
                   --spots 3            places on the route where cures are tried
                   --show               open a visible window
                   --isolate            headers for games that need shared memory
Set FERRET_BROWSER to use a certain browser.`

async function withGame(game, show, work) {
  const local = !/^https?:/.test(game.target), site = local ? await serve(game.target, { isolate: game.isolate }) : null
  const browser = await launch({ show, ...game.view })
  try { return await work(browser, { ...game, url: site?.url ?? game.target, route: readRoute(game.routeFile) }) }
  finally { await browser.stop(); site?.stop() }
}
function summary({ world: w, props, shapes, solids, meshes, bytes, name, left }, out) {
  const sum = (k, f) => w.sectors.reduce((s, x) => s + (x[k]?.[f] ?? 0), 0), xs = w.sectors.map(s => s.id.split('_').map(Number)), span = i => (Math.max(...xs.map(x => x[i])) - Math.min(...xs.map(x => x[i])) + 1) * w.size, near = sum('near', 'triangles')
  const lines = [`${name}: ${mb(bytes)}, ${num(meshes)} meshes. Now ${w.sectors.length} sectors of ${w.size} m on ${num(span(0))} x ${num(span(1))} m in ${out}`,
    `  in full       ${num(near)} triangles, ${mb(sum('near', 'bytes'))}`, `  light         ${num(sum('far', 'triangles'))} triangles, ${mb(sum('far', 'bytes'))}`,
    ...(w.wide ?? []).map(l => `  ${`${l.size} m tiles`.padEnd(13)} ${num(l.sectors.reduce((s, x) => s + (x.triangles ?? 0), 0))} triangles in ${l.sectors.length} files`),
    `  shared        ${shapes} shapes that repeat (${num(props)} places) and all textures, ${mb(w.kitBytes)}`]
  if (solids) lines.push(`  collision     ${num(solids)} boxes`); else lines.push('  No collision boxes were found next to the model. The game has to bring its own ground.')
  if (left.length) lines.push(`Left out, because it moves by itself. Keep loading it as before: ${[...new Set(left)].slice(0, 8).join(', ')}`)
  if (near < 4e5 && bytes < 15e6 && Math.max(span(0), span(1)) < 400) lines.push('This map is small. Loading it whole is simpler and just as fast, sectors are not worth it here.')
  return lines.join('\n')
}
export async function main(argv, say = console.log) {
  const { values: o, positionals: [cmd, target, second] } = parseArgs({ args: argv, allowPositionals: true, options: { route: { type: 'string' }, phone: { type: 'boolean' }, size: { type: 'string' }, scale: { type: 'string' }, spots: { type: 'string' }, seconds: { type: 'string' }, show: { type: 'boolean' }, isolate: { type: 'boolean' }, out: { type: 'string' }, first: { type: 'boolean' }, json: { type: 'boolean' }, help: { type: 'boolean' } } })
  if (o.help || !['hunt', 'check', 'keep', 'frames', 'cut', 'install'].includes(cmd)) { say(HELP); return o.help || !cmd ? 0 : 1 }
  if (cmd === 'install') { say(await install(target)); return 0 }
  if (cmd === 'cut') {
    if (!target || !existsSync(target)) throw new Error('Which map? Give a .glb or .gltf file, or a world.json.')
    if (/\.json$/i.test(target)) { const { world: w } = await widenWorld(resolve(target), { say }); say(`Done: ${w.wide.map(l => `${l.sectors.length} tiles of ${l.size} m`).join(', ')}`); return 0 }
    const out = resolve(o.out ?? target.replace(/\.gl(b|tf)$/i, '-world')), size = Number(o.size ?? 64), r = await cut(resolve(target), out, { size, say }); say(summary(r, out)); return 0
  }
  const old = await load('game.json')
  if (cmd === 'frames') { say(await frameLogs(target, second)); return 0 }
  if (cmd === 'keep' && old?.godot) { if (!await has('godot-after/project.godot')) throw new Error('Nothing was checked yet.'); await keepGodot(); say('Kept. The next check compares with this version.'); return 0 }
  if (cmd === 'keep') { if (!await has('after/index.json')) throw new Error('Nothing was checked yet.'); await copy('after', 'before'); say('Kept. The next check compares with this version.'); return 0 }
  if (cmd === 'check') {
    if (!old) throw new Error('Run hunt first.')
    const from = o.first ? 'first' : 'before'
    if (old.godot) { const [A, B] = await checkGodot({ ...old, route: readRoute(old.routeFile) }, say, from), browser = await launch({}); try { const c = await judge(browser, A, B); await save('check.json', c); say(`\n${explain(c)}`) } finally { await browser.stop() } return 0 }
    const c = await withGame(old, o.show ?? old.show, (b, g) => check(b, g, say, { from })); await save('check.json', c)
    say(`\n${explain(c)}`); return 0
  }
  const game = { ...(target ? {} : old) }
  if (target) game.target = /^https?:/.test(target) ? target : /^localhost[:/]/.test(target) ? `http://${target}` : resolve(target)
  if (!game.target) throw new Error('Which game? Give its address, like http://localhost:5173, or the folder with index.html.')
  game.godot = !/^https?:/.test(game.target) && existsSync(join(game.target, 'project.godot'))
  if (!game.godot && !/^https?:/.test(game.target) && !(existsSync(game.target) && statSync(game.target).isDirectory() && existsSync(join(game.target, 'index.html')))) throw new Error(`${game.target} has no index.html. If the game needs building, start its dev server and give the address.`)
  game.view = o.phone ? PHONE : game.view ?? { width: 1280, height: 720, scale: 1 }
  if (o.size) { const m = o.size.match(/^(\d+)x(\d+)$/); if (!m) throw new Error('--size looks like 1280x720'); game.view = { ...game.view, width: +m[1], height: +m[2] } }
  if (o.scale) game.view = { ...game.view, scale: Number(o.scale) }
  if (o.route) game.routeFile = resolve(o.route); else if (!game.routeFile && existsSync(join(HOME, 'route.json'))) game.routeFile = resolve(HOME, 'route.json')
  game.isolate = o.isolate ?? game.isolate ?? false; game.show = o.show ?? game.show ?? false; game.epoch = old?.epoch ?? Date.now()
  game.spots = Math.min(6, Math.max(1, Number(o.spots ?? 3))); game.seconds = Number(o.seconds ?? 90)
  readRoute(game.routeFile); await save('game.json', game)
  await drop('after', 'godot-after', ...(old && old.target !== game.target ? ['first', 'godot-first', 'before', 'godot-before'] : []))
  if (game.godot) { const r = await huntGodot({ ...game, route: readRoute(game.routeFile) }, say), text = reportGodot(r, game); await save('hunt.txt', text); say(`\n${text}`); return 0 }
  const r = await withGame(game, game.show, (b, g) => hunt(b, g, say)); await save('hunt.json', r); const text = report(r); await save('hunt.txt', text)
  say(`\n${text}`); if (software(r.facts.card) && !game.show) say('\nIf this computer has a graphics card, run it once more with --show.')
  return 0
}
main(process.argv.slice(2)).then(c => { process.exitCode = c }, e => { console.error(e.message); process.exitCode = 1 })
