// 在隐藏容器里量每张卡：自然行宽（不折行需要多宽）+ 每个跨列数下的高度。
// cardElements 必须与 heights 的顺序一致。
// 同步版（measureCards）一次量完，异步版（measureCardsAsync）每量一个跨列宽度
// 就让出一次主线程；编辑时它会慢一点，但不会占着输入/预览的主线程。
// 异步版用 shouldCancel 丢弃过期结果（调用方判断）。
import { COLUMN_GAP, MAX_SPAN, columnsForWidth, spanWidth } from './layout'

function yieldToIdle() {
  return new Promise(function (resolve) {
    setTimeout(resolve, 0)
  })
}

function createHolder(parent) {
  const holder = document.createElement('div')
  holder.style.cssText =
    'position:absolute;left:-100000px;top:0;visibility:hidden;pointer-events:none;width:0;height:0;overflow:hidden;'
  parent.appendChild(holder)
  return holder
}

// 先把所有克隆都挂上、统一设成 max-content，再一次性读自然宽。
function mountClones(cardElements, holder, maxSpan) {
  const entries = []
  for (const card of cardElements) {
    if (!card) {
      entries.push(null)
      continue
    }
    const clone = card.cloneNode(true)
    clone.style.height = 'auto'
    clone.style.width = 'max-content'
    clone.style.maxWidth = 'none'
    clone.style.boxSizing = 'border-box'
    const nowrapNodes = []
    clone.querySelectorAll('.hw-line, .hw-card-title, .segment-label, .label-name').forEach(function (node) {
      nowrapNodes.push([node, node.style.whiteSpace])
      node.style.whiteSpace = 'pre'
    })
    holder.appendChild(clone)
    entries.push({ clone, nowrapNodes, heights: new Float64Array(maxSpan + 1) })
  }
  return entries
}

// 同一帧里所有克隆都是 max-content：一次布局就能量完全部自然宽
function measureNaturalWidths(entries, W) {
  for (const entry of entries) {
    if (!entry) continue
    // 向上取整：offsetWidth 是取整值，差半像素就会把最后一个字挤到下一行
    let naturalWidth = Math.min(W, Math.ceil(entry.clone.getBoundingClientRect().width))
    if (!Number.isFinite(naturalWidth) || naturalWidth <= 0) naturalWidth = W
    entry.naturalWidth = Math.max(120, naturalWidth)
    for (const [node, original] of entry.nowrapNodes) node.style.whiteSpace = original
  }
}

// 各卡宽度不同时（少卡一行），各自按自己的宽度量高
function measureOwnWidths(entries, widths) {
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    if (entry) entry.clone.style.width = widths[i] + 'px'
  }
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    if (entry) entry.heights[1] = entry.clone.offsetHeight
  }
}

function toResults(entries) {
  return entries.map(function (entry) {
    if (!entry) return null
    return { heights: entry.heights, naturalWidth: entry.naturalWidth }
  })
}

function measureContext(W, options) {
  const C = options.columns || columnsForWidth(W)
  const gap = options.gap ?? COLUMN_GAP
  const maxSpan = Math.min(C, MAX_SPAN)
  const parent = options.parent || document.body
  if (!parent) return null
  return { C, gap, maxSpan, holder: createHolder(parent) }
}

export function measureCards(cardElements, W, options = {}) {
  const ctx = measureContext(W, options)
  if (!ctx) return null
  const { C, gap, maxSpan, holder } = ctx
  try {
    const entries = mountClones(cardElements, holder, maxSpan)
    measureNaturalWidths(entries, W)

    const widths = options.widths
    if (widths) {
      measureOwnWidths(entries, widths)
    } else {
      for (let s = 1; s <= maxSpan; s++) {
        const width = spanWidth(s, W, C, gap)
        for (const entry of entries) {
          if (entry) entry.clone.style.width = width + 'px'
        }
        for (const entry of entries) {
          if (entry) entry.heights[s] = entry.clone.offsetHeight
        }
      }
    }
    return toResults(entries)
  } finally {
    holder.remove()
  }
}

export async function measureCardsAsync(cardElements, W, options = {}, hooks = {}) {
  const ctx = measureContext(W, options)
  if (!ctx) return null
  const { C, gap, maxSpan, holder } = ctx
  try {
    if (hooks.shouldCancel && hooks.shouldCancel()) return null

    const entries = mountClones(cardElements, holder, maxSpan)
    measureNaturalWidths(entries, W)

    await yieldToIdle()
    if (hooks.shouldCancel && hooks.shouldCancel()) return null

    const widths = options.widths
    if (widths) {
      measureOwnWidths(entries, widths)
    } else {
      for (let s = 1; s <= maxSpan; s++) {
        const width = spanWidth(s, W, C, gap)
        for (const entry of entries) {
          if (entry) entry.clone.style.width = width + 'px'
        }
        for (const entry of entries) {
          if (entry) entry.heights[s] = entry.clone.offsetHeight
        }
        if (s < maxSpan) {
          await yieldToIdle()
          if (hooks.shouldCancel && hooks.shouldCancel()) return null
        }
      }
    }
    return toResults(entries)
  } finally {
    holder.remove()
  }
}
