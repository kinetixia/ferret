// Compares two pictures the way an eye would: small noise is forgiven, a changed patch is not.
export function difference(a, b, w, h) {
  const W = w >> 1, H = h >> 1, T = 16, tw = Math.ceil(W / T), tiles = new Float32Array(tw * Math.ceil(H / T)), sizes = new Uint16Array(tiles.length)
  let changed = 0
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * 2 * w + x * 2) * 4, j = i + w * 4
    let d = 0
    for (let c = 0; c < 3; c++) { const e = Math.abs(a[i + c] + a[i + 4 + c] + a[j + c] + a[j + 4 + c] - b[i + c] - b[i + 4 + c] - b[j + c] - b[j + 4 + c]) / 4; if (e > d) d = e }
    if (d > 12) changed++
    const t = Math.floor(y / T) * tw + Math.floor(x / T); tiles[t] += d; sizes[t]++
  }
  let worst = 0, at = 0
  for (let t = 0; t < tiles.length; t++) if (sizes[t] > 60 && tiles[t] / sizes[t] > worst) { worst = tiles[t] / sizes[t]; at = t }
  return { changed: changed / (W * H || 1), worst, x: (at % tw + 0.5) * T * 2, y: (Math.floor(at / tw) + 0.5) * T * 2 }
}
export const same = (d, noise = { changed: 0, worst: 0 }) => d.worst <= Math.max(6, noise.worst * 1.3 + 2) && d.changed <= noise.changed + 0.0015
