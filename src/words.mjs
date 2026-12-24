export const ms = v => `${Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2)} ms`
export const mb = v => v >= 1e6 ? `${(v / 1e6).toFixed(1)} MB` : `${Math.round(v / 1e3)} kB`
export const num = v => Math.round(v).toString().replace(/\B(?=(\d{3})+$)/g, ' ')
export const pct = v => `${Math.round(v * 100)}%`
export const median = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length ? s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 : 0 }
export const mean = a => a.reduce((x, y) => x + y, 0) / (a.length || 1)
export const share = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))] ?? 0 }
export const software = card => /swiftshader|llvmpipe|basic render|software/i.test(card)
