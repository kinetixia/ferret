// Ordinary games made in Godot 4: the same idea, with Godot's own tools.
import { spawn, execFileSync } from 'node:child_process'
import { constants, existsSync } from 'node:fs'
import { cp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import SCRIPT from 'ferret-godot'
import { home, save, HOME, has } from './store.mjs'
import { median, mean, share, ms, mb, num, pct, software } from './words.mjs'

function find() {
  const given = process.env.FERRET_GODOT; if (given) { if (existsSync(given)) return given; throw new Error(`No Godot at ${given}`) }
  const places = process.platform === 'darwin' ? ['/Applications/Godot.app/Contents/MacOS/Godot', join(homedir(), 'Applications/Godot.app/Contents/MacOS/Godot')] : []
  const hit = places.find(p => existsSync(p)); if (hit) return hit
  for (const n of ['godot4', 'godot']) try { return execFileSync(process.platform === 'win32' ? 'where' : 'which', [n], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split(/\r?\n/)[0] } catch {}
  throw new Error('Godot 4 was not found. Give its path in FERRET_GODOT.')
}
const SKIP = new Set(['.git', HOME, '.import'])
async function keep(project, dir) {
  const to = resolve(await home(), dir); await rm(to, { recursive: true, force: true }); await mkdir(to, { recursive: true })
  for (const f of await readdir(project)) if (!SKIP.has(f)) await cp(join(project, f), join(to, f), { recursive: true, mode: constants.COPYFILE_FICLONE })
}
async function run(project, game, { name, tries = false }) {
  const dir = resolve(await home(), 'godot'); await mkdir(dir, { recursive: true })
  const script = join(dir, 'ferret.gd'), job = join(dir, `${name}.json`), out = join(dir, `${name}-out.json`); await writeFile(script, SCRIPT); await rm(out, { force: true })
  const steps = game.route.steps.map(s => ({ ...s })), more = []; for (const s of steps) if (s.action) more.push({ at: s.at + (s.for ?? 0.1), release: s.action })
  await writeFile(job, JSON.stringify({ out, dir, name, seconds: game.route.seconds, steps: [...steps, ...more], stops: [0.1, 0.4, 0.7, 1], try: tries, scene: game.scene ?? '' }))
  const exe = find(), said = []
  if (!existsSync(join(project, '.godot'))) await new Promise(r => spawn(exe, ['--headless', '--path', project, '--import'], { stdio: 'ignore' }).on('exit', r).on('error', r))
  const child = spawn(exe, ['--path', project, '--script', script, '--fixed-fps', '60', '--disable-vsync', '--resolution', `${game.view.width}x${game.view.height}`, '--', job], { stdio: ['ignore', 'pipe', 'pipe'] })
  for (const s of [child.stdout, child.stderr]) s.on('data', d => { if (said.length < 400) said.push(d.toString()) })
  const code = await new Promise((r, no) => { const t = setTimeout(() => child.kill('SIGKILL'), 15 * 60000); child.on('exit', c => { clearTimeout(t); r(c) }); child.on('error', no) })
  const errors = [...new Set(said.join('').split('\n').filter(l => /^(SCRIPT ERROR|ERROR):/.test(l) && !/status < 0|ObjectDB|resources? still in use|RID/.test(l)))].slice(0, 8)
  const r = await readFile(out, 'utf8').then(JSON.parse, () => null)
  if (!r) throw new Error(`Godot stopped without a result (${code}). ${errors.join(' ') || said.join('').slice(-400)}`)
  if (r.error) throw new Error(r.error)
  const t = r.frames.map(f => f[0]), col = i => median(r.frames.map(f => f[i])), secs = game.route.seconds / 2, grow = k => { const a = (r.middle[k] - r.start[k]) / secs, b = (r.end[k] - r.middle[k]) / secs; return a > 0 && b > a / 3 ? b : 0 }
  return { ...r, errors, mean: mean(t), median: median(t), slow: share(t, 0.99), process: col(1), physics: col(2), draws: col(3), primitives: col(4), grow: { nodes: grow('nodes'), orphans: grow('orphans'), memory: grow('memory'), graphics: grow('graphics') } }
}
export async function huntGodot(game, say) {
  say('1/2  Keeping a copy of this version'); await keep(game.target, 'godot-before'); if (!await has('godot-first/project.godot')) await keep(game.target, 'godot-first')
  say('2/2  Playing the route, then trying things in the running game'); const r = await run(game.target, game, { name: 'hunt', tries: true }); await save('hunt.json', r); return r
}
export function reportGodot(r, game) {
  const out = [], item = (s, more = []) => { out.push(`- ${s}`); more.forEach(m => out.push(`    ${m}`)) }
  const line = w => [w.name, w.objects && `${num(w.objects)} objects`, w.triangles && `${num(w.triangles)} triangles`, w.file].filter(Boolean).join(', ')
  out.push(`GAME  ${game.target}  Godot ${r.engine}, ${r.renderer}, ${r.w}x${r.h}`, `Graphics card: ${r.card}${software(r.card) ? '. This is no real card: drawing is far too slow here, so judge pixels and effects on a real one.' : ''}`)
  for (const e of r.errors) item(`The game reports: ${e.slice(0, 220)}`)
  out.push('', 'WHAT THE PLAYER GETS'); item(`${ms(r.median)} per frame, slowest 1%: ${ms(r.slow)}. For 60 frames per second it must stay under 16.7 ms`); item(`Physics ${ms(r.physics)}, ${num(r.draws)} draws, ${num(r.primitives)} triangles, ${mb(r.end.graphics)} graphics memory (textures ${mb(r.end.textures)}), ${num(r.end.nodes)} nodes`)
  const good = r.trials.filter(t => t.kind === 'cure' && t.same && t.sure && t.gain > 0).sort((a, b) => b.gain - a.gain), changed = r.trials.filter(t => t.kind === 'cure' && !t.same && t.sure && t.gain > 0), none = r.trials.filter(t => t.kind === 'cure' && !(t.sure && t.gain > 0))
  out.push('', 'CURES THAT WORKED (tried in the running game, picture unchanged)'); if (!good.length) item('none'); for (const t of good) item(`${t.title}: saves ${ms(t.gain)} of every frame (${pct(t.share)})`, t.what.map(line))
  if (changed.length) { out.push('', 'FASTER, BUT THE PICTURE CHANGED'); for (const t of changed) item(`${t.title}: ${ms(t.gain)} (${pct(t.share)})`, t.what.map(line)) }
  if (none.length) { out.push('', 'NOT WORTH IT (tried, no clear gain)'); for (const t of none) item(t.title) }
  out.push('', 'WHERE THE TIME GOES (time saved when this part is left out; parts overlap)'); const costs = r.trials.filter(t => t.kind === 'cost' && t.sure && t.gain > 0).sort((a, b) => b.gain - a.gain); if (!costs.length) item('nothing stands out'); for (const t of costs) item(`${t.title}: ${ms(t.gain)} (${pct(t.share)})${t.what[0] ? `, ${line(t.what[0])}` : ''}`)
  const g = r.grow; if (g.nodes > 0.5 || g.orphans > 0.5 || g.graphics > 5e4) { out.push('', 'MEMORY'); if (g.nodes > 0.5) item(`${g.nodes.toFixed(1)} nodes more every second`); if (g.orphans > 0.5) item(`${g.orphans.toFixed(1)} nodes per second are taken out of the scene and never freed`); if (g.graphics > 5e4) item(`Graphics memory grows by ${mb(g.graphics)} per second`) }
  return out.join('\n')
}
export async function checkGodot(game, say, from) {
  const old = resolve(HOME, `godot-${from}`); if (!existsSync(join(old, 'project.godot'))) throw new Error('There is nothing to compare with yet. Run hunt first, then change the game.')
  await stat(old); const A = [], B = []
  const a = async n => { A.push(await run(old, game, { name: `before${n}` })); say(`  before  ${ms(A.at(-1).mean)} per frame`) }, b = async n => { B.push(await run(game.target, game, { name: `after${n}` })); say(`  after   ${ms(B.at(-1).mean)} per frame`) }
  say('Before and after take turns:'); await a(1); await b(1); await b(2); await a(2); await keep(game.target, 'godot-after')
  const one = async r => ({ mean: r.mean, slow: r.slow, script: 0, draws: r.draws, triangles: r.primitives, graphics: r.end.graphics, errors: r.errors, facts: { card: r.card }, missing: 0, shots: await Promise.all(r.pictures.map(p => readFile(p, 'base64'))) })
  return Promise.all([A, B].map(l => Promise.all(l.map(one))))
}
export const keepGodot = async () => { await rm(join(HOME, 'godot-before'), { recursive: true, force: true }); await cp(join(HOME, 'godot-after'), join(HOME, 'godot-before'), { recursive: true, mode: constants.COPYFILE_FICLONE }) }
