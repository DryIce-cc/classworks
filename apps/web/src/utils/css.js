// 读 CSS 变量里的时间值。注意压缩后的 CSS 会把 280ms 写成 .28s，
// parseFloat 只拿到 0.28，交给 WAAPI 就是 0.28ms——线上动画会整个消失
export function cssTimeToMs(value, fallback) {
  const match = /^(\d*\.?\d+)(ms|s)$/.exec(String(value || '').trim())
  if (!match) return fallback
  const n = parseFloat(match[1])
  if (!Number.isFinite(n) || n <= 0) return fallback
  return match[2] === 's' ? n * 1000 : n
}
