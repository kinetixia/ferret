// Frame logs of any game: PresentMon, CapFrameX and MangoHud write one line per frame.
import { readFile } from 'node:fs/promises'
import { ms, pct, median, mean, share } from './words.mjs'
const COLUMNS = ['msbetweenpresents', 'frametime', 'cpuframetime', 'betweenpresents', 'msbetweendisplaychange', 'frame time (ms)', 'frametimes']
async function read(file) {
  const rows = (await readFile(file, 'utf8')).split(/\r?\n/).filter(l => l && !l.startsWith('//')).map(l => l.split(/[,;\t]/).map(c => c.trim().replace(/^"|"$/g, '')))
  for (const [i, r] of rows.slice(0, 20).entries()) {
    const at = COLUMNS.map(c => r.findIndex(h => h.toLowerCase() === c)).find(k => k >= 0); if (at === undefined) continue
    let v = rows.slice(i + 1).map(x => Number(x[at])).filter(x => x > 0)
    if (median(v) > 1000) v = v.map(x => x / 1000)                                   // some versions write microseconds
    if (v.length > 50) return v
  }
  throw new Error(`${file}: no column with frame times found (looked for MsBetweenPresents, FrameTime, frametime)`)
}
const sum = v => ({ mean: mean(v), median: median(v), slow: share(v, 0.99), n: v.length, stutters: v.filter(x => x > Math.max(33, median(v) * 2.5)).length })
export async function frameLogs(a, b) {
  if (!a) throw new Error('Give one log, or two to compare: frames before.csv after.csv')
  const x = sum(await read(a)), y = b ? sum(await read(b)) : null, line = (n, k, f) => `- ${n}: ${f(x[k])}${y ? ` -> ${f(y[k])} (${pct(y[k] / (x[k] || 1) - 1)})` : ''}`
  return [line('Average frame', 'mean', ms), line('Middle frame', 'median', ms), line('Slowest 1%', 'slow', ms), line('Frames per second', 'median', v => (1000 / v).toFixed(0)).replace(/ \(-?\d+%\)$/, ''), line('Stutters', 'stutters', v => `${v}`).replace(/ \(.*\)$/, ''), `- Frames in the log: ${x.n}${y ? ` and ${y.n}` : ''}`, ...(y ? ['One log of each version is not proof. Record the same route two or three times each.'] : [])].join('\n')
}
