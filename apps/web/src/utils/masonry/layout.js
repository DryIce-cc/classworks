// 统一列宽 + 跨列卡片的分列求解器（beam search）。
// 列数只按内容宽度分档；跨 s 列时高度查 heights[i][s]；
// 跨列卡放在被覆盖列最高点，比 y 矮的列留洞，洞按面积计入 waste。
export const COLUMN_GAP = 10
export const ROW_GAP = 11

// 列数分档：宽度达到 minWidth 就用对应的列数，都不满足就是单列
const COLUMN_BREAKPOINTS = [
  { minWidth: 1440, columns: 4 },
  { minWidth: 1024, columns: 3 },
  { minWidth: 600, columns: 2 },
]
// 跨列上限：一张卡最多跨 2 列
export const MAX_SPAN = 2
// 跨列门槛：自然宽要达到目标跨列总宽的 80% 才允许跨，太窄硬跨会变成一条
// 宽扁横条、右侧空白、邻列留洞
const SPAN_WIDTH_FILL = 0.8
// 跨列至少要省下这么多高度才值得
const SPAN_MIN_SAVE = 0.06
const EPS = 1e-9
const WASTE_WEIGHT = 0.5
// 跨列卡最多允许桥接多深的高度差
const MAX_SPAN_HOLE = 72
// 跨列卡上方的洞平均摊给该列底部最多这几张卡
const MAX_STRETCH_CARDS = 4
// 每层保留的候选状态数
const BEAM_WIDTH = 300
// 最高资格分那张的奖励：资格分 = 省下的高度 × 自然宽/跨列宽（封顶 2），
// 两者相乘正好把「又长又窄」的卡和「刚好填满两列」的卡拉开；
// 0.5 表示愿意为一张高资格分的卡多付半张卡的高度
const SPAN_GAIN_WEIGHT = 0.5

export function columnsForWidth(W) {
  for (const bp of COLUMN_BREAKPOINTS) {
    if (W >= bp.minWidth) return bp.columns
  }
  return 1
}

export function columnWidth(W, C, gap = COLUMN_GAP) {
  if (C <= 1) return W
  return (W - (C - 1) * gap) / C
}

export function spanWidth(span, W, C, gap = COLUMN_GAP) {
  return span * columnWidth(W, C, gap) + (span - 1) * gap
}

// 卡片比视口列数少、排成一行时每张卡占几列：自然宽向上取整到整列，
// 从左到右分配，给后面的卡留 1 列（卡数一定小于列数）
function rowSpans(naturalWidths, W, C, gap = COLUMN_GAP) {
  const n = naturalWidths.length
  const spans = new Array(n)
  const colW = columnWidth(W, C, gap)
  let remaining = C
  for (let i = 0; i < n; i++) {
    const reserve = n - 1 - i
    const maxSpan = Math.max(1, Math.min(C, remaining - reserve))
    const need = Math.max(naturalWidths[i] || 0, colW)
    let span = 1
    while (span < maxSpan && spanWidth(span, W, C, gap) < need) span++
    spans[i] = span
    remaining -= span
  }
  return spans
}

// 上面那份列数换成实际宽度，交给 buildRowLayout
export function rowWidths(naturalWidths, W, C, gap = COLUMN_GAP) {
  return rowSpans(naturalWidths, W, C, gap).map(function (span) {
    return spanWidth(span, W, C, gap)
  })
}

// 父状态链表串起来，不复制落位数组
function expandState(state, i, ctx, out) {
  const { C, heights, naturalWidths, spanWidths, colW, rowGap } = ctx

  for (let c = 0; c < C; c++) {
    // 列只从左往右开：左边还有空列时不在更右的列落卡
    let closed = false
    for (let k = 0; k < c; k++) {
      if (state.heights[k] <= 0) {
        closed = true
        break
      }
    }
    if (closed) continue

    for (let s = 1; s <= MAX_SPAN && c + s <= C; s++) {
      if (s > 1) {
        // 短卡不跨
        if (naturalWidths[i] < spanWidths[s] * SPAN_WIDTH_FILL) continue
        if (heights[i][s] > heights[i][1] * (1 - SPAN_MIN_SAVE)) continue
      }

      let y = 0
      let minCovered = Infinity
      for (let k = c; k < c + s; k++) {
        if (state.heights[k] > y) y = state.heights[k]
        if (state.heights[k] < minCovered) minCovered = state.heights[k]
      }
      if (s > 1 && y - minCovered > MAX_SPAN_HOLE) continue

      let addedWaste = 0
      for (let k = c; k < c + s; k++) addedWaste += (y - state.heights[k]) * colW

      const next = new Float64Array(C)
      let max = 0
      for (let k = 0; k < C; k++) {
        const v = k >= c && k < c + s ? y + heights[i][s] + rowGap : state.heights[k]
        next[k] = v
        if (v > max) max = v
      }

      const waste = state.waste + addedWaste
      // 跨列奖励只取最高资格分，不累加（累加会把多张卡都排成横条）
      const gain = s > 1 ? ctx.spanGains[i] : 0
      out.push({
        heights: next,
        waste: waste,
        max: max,
        gain: Math.max(state.gain, gain),
        score:
          max +
          (WASTE_WEIGHT * waste) / Math.max(1, ctx.W) -
          SPAN_GAIN_WEIGHT * Math.max(state.gain, gain),
        prev: state,
        card: i,
        col: c,
        span: s,
        y: y,
      })
    }
  }
}

function cmpState(a, b) {
  if (Math.abs(a.score - b.score) > EPS) return a.score - b.score
  if (Math.abs(a.max - b.max) > EPS) return a.max - b.max
  return a.waste - b.waste
}

function dedupeAndSort(states) {
  // 列高取整当键：差不到 1px 的状态合并不会错过可见差别
  const map = new Map()
  for (const st of states) {
    let key = 'k'
    for (let k = 0; k < st.heights.length; k++) key += '|' + Math.round(st.heights[k])
    const prev = map.get(key)
    if (!prev || st.score < prev.score - EPS) map.set(key, st)
  }
  const arr = Array.from(map.values())
  arr.sort(cmpState)
  return arr.slice(0, BEAM_WIDTH)
}

// 跨列卡上方的洞平均摊到该列底部最多 MAX_STRETCH_CARDS 张单列卡上；多出来的
// 高度变成卡片自己的底部内边距（外框顶到 grid 行末，卡间仍是 rowGap）。
// 列底是跨列卡时整张卡加高才行，否则宁可不填。
export function fillSpanHoles(placements, columnCount, rowGap = ROW_GAP) {
  const out = placements.map(function (p) {
    return { ...p, naturalHeight: p.naturalHeight != null ? p.naturalHeight : p.height }
  })
  const byColumn = Array.from({ length: columnCount }, function () { return [] })
  const colBottom = new Float64Array(columnCount)
  function stretchTail(cards, gap, y) {
    const run = []
    for (let i = cards.length - 1; i >= 0 && run.length < MAX_STRETCH_CARDS; i--) {
      // 单列卡可以逐张分摊；碰到跨列卡就由上面的分支处理（或放弃）
      if (cards[i].span !== 1) break
      run.unshift(cards[i])
    }
    if (!run.length) return
    // 按整像素均分，保证外框、行号、11px 间距不带小数
    const base = Math.floor(gap / run.length)
    let extra = Math.round(gap - base * run.length)
    for (const card of run) {
      card.height += base
      if (extra > 0) {
        card.height += 1
        extra -= 1
      }
    }
    // 这一串卡原本一路排到列底，现在整体变高、最上面一张不动，下面依次下移，
    // 列底正好顶到跨列卡的上沿
    let cursor = run[0].y
    for (const card of run) {
      card.y = cursor
      card.bottom = card.y + card.height
      cursor = card.bottom + rowGap
    }
  }

  for (const p of out) {
    let y = colBottom[p.col]
    for (let k = p.col + 1; k < p.col + p.span; k++) {
      if (colBottom[k] > y) y = colBottom[k]
    }
    p.y = y
    p.bottom = y + p.height
    if (p.span > 1) {
      for (let k = p.col; k < p.col + p.span; k++) {
        const gap = y - colBottom[k]
        if (gap > 0.5) {
          stretchTail(byColumn[k], gap, y)
          colBottom[k] = y
        }
      }
    }
    for (let k = p.col; k < p.col + p.span; k++) {
      colBottom[k] = p.bottom + rowGap
      byColumn[k].push(p)
    }
  }
  // 单列卡分摊完以后再处理列底本身是跨列卡的情况：只有覆盖的每一列下一张卡
  // 都从同一个 y 开始，整张加高才能让底边一起下移；这一步只改高度不改 y
  const nextYByColumn = new Array(columnCount).fill(Infinity)
  const nextUniform = new Map()
  for (let i = out.length - 1; i >= 0; i--) {
    const p = out[i]
    let nextY = Infinity
    let uniform = true
    for (let c = p.col; c < p.col + p.span; c++) {
      const ny = nextYByColumn[c]
      if (nextY === Infinity) nextY = ny
      else if (Math.abs(ny - nextY) > 0.5) uniform = false
    }
    if (p.span > 1 && uniform && nextY !== Infinity) nextUniform.set(p, nextY)
    for (let c = p.col; c < p.col + p.span; c++) nextYByColumn[c] = p.y
  }
  for (const [p, nextY] of nextUniform) {
    const add = Math.floor(nextY - rowGap - p.bottom)
    if (add > 0) {
      p.height += add
      p.bottom += add
    }
  }

  // 多出来的高度不落在卡间，变成卡片自己的底部内边距，卡间始终是 rowGap
  return out.map(function (p) {
    return { ...p, stretch: Math.max(0, p.height - p.naturalHeight) }
  })
}

function finalize(state, ctx) {
  const { C, colW, gap, rowGap, W } = ctx
  const columns = []
  let x = 0
  for (let k = 0; k < C; k++) {
    columns.push({ width: colW, x: x })
    x += colW + gap
  }

  // 搜索状态用链表记录落位顺序，这里倒出来
  const seq = []
  for (let node = state; node && node.card != null; node = node.prev) {
    seq.push({ index: node.card, col: node.col, span: node.span, y: node.y })
  }
  seq.reverse()

  const placements = seq.map(function (p) {
    const height = ctx.heights[p.index][p.span]
    return {
      index: p.index,
      col: p.col,
      span: p.span,
      y: p.y,
      height: height,
      naturalHeight: height,
      bottom: p.y + height,
    }
  })

  const filled = fillSpanHoles(placements, C, rowGap)
  const colHeights = new Float64Array(C)
  for (const p of filled) {
    for (let k = p.col; k < p.col + p.span; k++) {
      if (p.bottom > colHeights[k]) colHeights[k] = p.bottom
    }
  }
  for (let k = 0; k < C; k++) columns[k].height = colHeights[k]

  const max = Math.max.apply(null, Array.from(colHeights))
  const min = Math.min.apply(null, Array.from(colHeights))
  let gain = 0
  for (const p of placements) {
    if (p.span > 1) gain = Math.max(gain, ctx.spanGains ? ctx.spanGains[p.index] || 0 : 0)
  }
  return {
    columnCount: C,
    columns: columns,
    placements: filled,
    gap: gap,
    W: W,
    max: max,
    min: min,
    range: max - min,
    waste: state.waste,
    gain: gain,
    spanCount: placements.reduce(function (n, p) { return n + (p.span > 1 ? 1 : 0) }, 0),
  }
}

// 科目顺序指标：逆序对。按“从上到下、从左往右”读出卡片，科目序号必须递增。
// 跨列卡只按起始列算，它本来就会盖住下一列
function orderRank(layout) {
  const sorted = layout.placements.slice().sort(function (a, b) {
    return a.y - b.y || a.col - b.col
  })
  let inversions = 0
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      if (sorted[i].index > sorted[j].index) inversions++
    }
  }
  return inversions
}

  // 兜底候选：LPT 贪心——高的卡先放，每次塞进当前最矮的列；
  // 跨列的卡再额外试一个「跨在最低两列顶上」的变体，取更矮的
function greedyChain(ctx, allowSpan) {
  const { C, heights, rowGap } = ctx
  const n = heights.length
  const order = []
  for (let i = 0; i < n; i++) order.push(i)
  order.sort(function (a, b) { return heights[b][1] - heights[a][1] || a - b })

  const colHeights = new Float64Array(C)
  let prev = null
  for (const i of order) {
    let c = 0
    for (let k = 1; k < C; k++) if (colHeights[k] < colHeights[c]) c = k
    let span = 1
    let y = colHeights[c]
    let bottom = y + heights[i][1] + rowGap
    if (allowSpan && allowSpan[i] && C >= 2) {
      // 只在相邻两列的中间点试：c 是最矮列，覆盖 c 和 c-1 / c+1
      for (const c0 of [Math.max(0, c - 1), Math.min(C - 2, c)]) {
        const y2 = Math.max(colHeights[c0], colHeights[c0 + 1])
        const bottom2 = y2 + heights[i][2] + rowGap
        if (bottom2 < bottom - EPS) {
          span = 2
          y = y2
          bottom = bottom2
          c = c0
        }
      }
    }
    for (let k = c; k < c + span; k++) colHeights[k] = bottom
    prev = { prev: prev, card: i, col: c, span: span, y: y }
  }
  return prev
}

// heights: [Float64Array(C+1) for 1..C]，与卡片顺序一致；naturalWidths 用于判断能不能跨列
export function buildMasonryLayout(options) {
  const {
    heights,
    naturalWidths,
    W,
    columns,
    gap = COLUMN_GAP,
    rowGap = ROW_GAP,
  } = options

  if (!W || !heights.length) return null

  const C = Math.max(1, Math.min(columns || columnsForWidth(W), heights.length))
  const colW = columnWidth(W, C, gap)
  const spanWidths = new Float64Array(C + 1)
  for (let s = 1; s <= C; s++) spanWidths[s] = spanWidth(s, W, C, gap)

  const ctx = {
    heights: heights,
    naturalWidths: naturalWidths || heights.map(function () { return W }),
    C: C,
    W: W,
    gap: gap,
    rowGap: rowGap,
    colW: colW,
    spanWidths: spanWidths,
  }

  const n = heights.length
  // 跨列资格分 = 省下的高度 × 自然宽/两列宽（封顶 2）
  const spanGains = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    if (heights[i][2] >= heights[i][1]) continue
    const overflow = Math.min(2, Math.max(1, naturalWidths[i] / spanWidths[2]))
    spanGains[i] = (heights[i][1] - heights[i][2]) * overflow
  }
  ctx.spanGains = spanGains
  const allowSpan = new Array(n)
  for (let i = 0; i < n; i++) {
    allowSpan[i] =
      spanGains[i] > 0 &&
      heights[i][2] <= heights[i][1] * (1 - SPAN_MIN_SAVE) &&
      naturalWidths[i] >= spanWidths[2] * SPAN_WIDTH_FILL
  }
  let states = [{
    heights: new Float64Array(C),
    waste: 0,
    max: 0,
    gain: 0,
    score: 0,
    prev: null,
    card: null,
    col: 0,
    span: 1,
    y: 0,
  }]

  for (let i = 0; i < n; i++) {
    const next = []
    for (const state of states) expandState(state, i, ctx, next)
    if (!next.length) return null
    states = dedupeAndSort(next)
  }

  // 验收：先比「总高 - 跨列资格分 × 权重」，分数相同再按逆序对取舍
  function rank(layout) {
    return [
      Math.round(layout.max - SPAN_GAIN_WEIGHT * layout.gain),
      orderRank(layout),
      layout.range > MAX_SPAN_HOLE ? 1 : 0,
      layout.range,
    ]
  }
  function better(x, y) {
    const a = rank(x)
    const b = rank(y)
    for (let j = 0; j < a.length; j++) {
      if (Math.abs(a[j] - b[j]) > EPS) return a[j] < b[j]
    }
    return false
  }
  let best = null
  for (const st of states) {
    const lay = finalize(st, ctx)
    if (!best || better(lay, best)) best = lay
  }
  const greedy = finalize(greedyChain(ctx, allowSpan), ctx)
  if (better(greedy, best)) best = greedy
  for (let k = 0; k < n; k++) {
    if (!allowSpan[k]) continue
    const lay = finalize(spanLateChain(ctx, k), ctx)
    if (better(lay, best)) best = lay
  }
  return best
}

// 卡片比视口列数少时改用这一版：每张卡宽 = max(自然宽, 视口列宽)，
// 一行左对齐，不再把卡片拉宽去撑满整行。
// widths 是每张卡的目标宽度，heights 是各自在该宽度下量到的高度。
export function buildRowLayout(options) {
  const { widths, heights, W, gap = COLUMN_GAP } = options
  const n = widths.length
  if (!n) return null
  let x = 0
  const columns = []
  const placements = []
  let max = 0
  for (let i = 0; i < n; i++) {
    const height = heights[i]
    columns.push({ width: widths[i], x: x, height: height })
    placements.push({
      index: i,
      col: i,
      span: 1,
      y: 0,
      height: height,
      naturalHeight: height,
      bottom: height,
    })
    if (height > max) max = height
    x += widths[i] + gap
  }
  return {
    columnCount: n,
    columns: columns,
    placements: placements,
    gap: gap,
    W: W,
    max: max,
    min: max,
    range: 0,
    waste: 0,
    gain: 0,
    spanCount: 0,
  }
}

// allowSpan[k] 为真时就排在最后（越晚跨，越不容易在矮列上方留洞）
function spanLateChain(ctx, k) {
  const { C, heights, rowGap } = ctx
  const n = heights.length
  const order = []
  for (let i = 0; i < n; i++) if (i !== k) order.push(i)
  order.sort(function (a, b) { return heights[b][1] - heights[a][1] || a - b })
  order.push(k)

  const colHeights = new Float64Array(C)
  let prev = null
  for (const i of order) {
    const span = i === k ? Math.min(MAX_SPAN, C) : 1
    let c = 0
    for (let j = 1; j + span <= C; j++) {
      if (Math.max(colHeights[j], colHeights[j + span - 1]) < Math.max(colHeights[c], colHeights[c + span - 1])) c = j
    }
    let y = 0
    for (let j = c; j < c + span; j++) if (colHeights[j] > y) y = colHeights[j]
    const bottom = y + heights[i][span] + rowGap
    for (let j = c; j < c + span; j++) colHeights[j] = bottom
    prev = { prev: prev, card: i, col: c, span: span, y: y }
  }
  return prev
}
