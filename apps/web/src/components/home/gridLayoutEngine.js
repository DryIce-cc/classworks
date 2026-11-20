// 瀑布流布局引擎：排期、实时预览、完整求解、按天缓存
import {
  buildMasonryLayout,
  buildRowLayout,
  columnWidth,
  columnsForWidth,
  fillSpanHoles,
  rowWidths,
  measureCards,
  measureCardsAsync,
  COLUMN_GAP,
  ROW_GAP,
} from '@/utils/masonry'

// 这一组方法以 `this` = HomeworkGrid 实例的方式挂到组件上
export const layoutEngineMethods = {
  // 内容/宽度没变就不重算。签名只看会影响高度的输入
  layoutSignature(W) {
    const items = this.sortedItems || []
    const content = items
      .map(
        (item) =>
          item.key +
          ':' +
          (item.name || '') +
          ':' +
          (item.segments || []).map((segment) => segment.content || '').join('\u0001'),
      )
      .join('\u0002')
    const style = this.contentStyle ? JSON.stringify(this.contentStyle) : ''
    return `${W}|${style}|${content}`
  },

  // 这次求解有没有改动列结构（列数、每张卡的列和跨列数）
  layoutStructureChanged(placements, columns) {
    const layout = this._layout
    if (!layout || !layout.columns || !placements) return false
    if (!columns || columns.length !== layout.columns.length) return true
    for (const [key, next] of placements) {
      const prev = layout.placements.get(key)
      if (!prev || prev.col !== next.col || prev.span !== next.span) return true
    }
    return false
  },

  // 宽度变了先做便宜的实时预览：列数不动，列宽按旧宽度占比等比拉伸
  applyQuickResize() {
    const layout = this._layout
    const container = this.$refs.gridContainer
    if (!layout || !container || !layout.columns || !layout.columns.length) return false
    // 跨断点时别按旧列数把列宽等比压扁，等这次求解落地后一次性过渡
    if (this._solvedViewportColumns && columnsForWidth(window.innerWidth) !== this._solvedViewportColumns) {
      return false
    }
    const W = Math.round(container.clientWidth)
    if (!W || W === layout.W) return false
    const gap = layout.gap

    let columns
    if (layout.rowMode) {
      // 少卡一行时宽度由内容决定：自然宽对准视口列宽，不能整行均分拉伸
      const C = columnsForWidth(window.innerWidth)
      const byCol = new Map()
      layout.placements.forEach((placement) => byCol.set(placement.col, placement))
      const naturals = layout.columns.map((col, i) => {
        const natural = byCol.get(i)?.naturalWidth
        return natural != null ? natural : col.width
      })
      const widths = rowWidths(naturals, W, C, gap)
      let x = 0
      columns = layout.columns.map((col, i) => {
        const next = { ...col, x, width: widths[i] }
        x += widths[i] + gap
        return next
      })
    } else {
      const totalOld = layout.columns.reduce((sum, col) => sum + col.width, 0)
      const totalNew = W - gap * (layout.columns.length - 1)
      if (totalOld <= 0 || totalNew <= 0) return false
      let x = 0
      columns = layout.columns.map((col) => {
        const width = (col.width / totalOld) * totalNew
        const next = { ...col, x, width }
        x += width + gap
        return next
      })
    }

    this._layout = { ...layout, W, columns }
    this.layoutVersion++
    return true
  },

  itemSignature(item) {
    const segments = item.segments || []
    return (
      item.key +
      ':' +
      (item.name || '') +
      ':' +
      segments.map((segment) => segment.content || '').join('\u0001')
    )
  },

  snapshotFastSignatures() {
    const next = new Map()
    for (const item of this.sortedItems || []) {
      next.set(item.key, this.itemSignature(item))
    }
    this._fastSignatures = next
    this._fastStyleSignature = this.contentStyle ? JSON.stringify(this.contentStyle) : ''
  },

  // 布局对象每次都是整体替换，缓存里存的引用不会被后续的快速推演改脏
  cacheCurrentLayout() {
    if (!this._layout || this._layoutDayKey !== this.dayKey) return
    const key = this.dayKey || ''
    this._layoutCache.delete(key)
    this._layoutCache.set(key, {
      layout: this._layout,
      signatures: new Map(this._fastSignatures),
    })
    // 只留最近 24 天
    while (this._layoutCache.size > 24) {
      this._layoutCache.delete(this._layoutCache.keys().next().value)
    }
  },

  restoreCachedLayout() {
    if (this.dayKey === this._layoutDayKey) return false
    const entry = this._layoutCache.get(this.dayKey)
    if (!entry) {
      this._layoutDayKey = null
      return false
    }
    this._layout = entry.layout
    this._fastSignatures = new Map(entry.signatures)
    this._fastStyleSignature = this.contentStyle ? JSON.stringify(this.contentStyle) : ''
    this._layoutSignature = ''
    this._layoutDayKey = this.dayKey
    this.layoutVersion++
    return true
  },

  // 编辑预览的本地重排：不重新求解列数/列位，只按现有 col/span 从上往下重新摞
  applyFastPreview(force = false) {
    const layout = this._layout
    const container = this.$refs.gridContainer
    if (!layout || !container || !layout.placements) return false
    const W = Math.round(container.clientWidth)
    if (!W || W !== layout.W) return false

    const items = this.sortedItems || []
    if (!items.length) return false
    const styleSignature = this.contentStyle ? JSON.stringify(this.contentStyle) : ''
    const styleChanged = styleSignature !== this._fastStyleSignature
    // 字号/缩放这类纯样式变化也该进即时重算：它会影响卡高，还可能翻序号显隐
    if (styleChanged) this._fastSignatures = new Map()
    const signatures = new Map()
    const changed = []
    for (const item of items) {
      if (!layout.placements.has(item.key)) return false
      const signature = this.itemSignature(item)
      signatures.set(item.key, signature)
      if (force || this._fastSignatures.get(item.key) !== signature) changed.push(item)
    }
    if (signatures.size !== layout.placements.size) return false
    if (!changed.length) {
      this._fastSignatures = signatures
      this._fastStyleSignature = styleSignature
      return true
    }

    const heights = this.measurePreviewHeights(changed, layout, container)
    if (!heights) return false

    const columnCount = layout.columns.length
    const colBottom = new Float64Array(columnCount)
    const list = []
    // 按求解时的落位顺序重摞，而不是按科目顺序
    const itemIndex = new Map(items.map((item, index) => [item.key, index]))
    const byKey = new Map(items.map((item) => [item.key, item]))
    const order = Array.isArray(layout.order) && layout.order.length === items.length
      ? layout.order
      : items.map((item) => item.key)
    order.forEach((key) => {
      const item = byKey.get(key)
      const old = layout.placements.get(key)
      if (!item || !old) return
      const naturalHeight = heights.has(item.key)
        ? heights.get(item.key)
        : old.naturalHeight != null
          ? old.naturalHeight
          : old.height
      let y = colBottom[old.col]
      for (let k = old.col + 1; k < old.col + old.span; k++) {
        if (colBottom[k] > y) y = colBottom[k]
      }
      list.push({
        ...old,
        index: itemIndex.get(key),
        y,
        height: naturalHeight,
        naturalHeight,
        bottom: y + naturalHeight,
      })
      for (let k = old.col; k < old.col + old.span; k++) {
        colBottom[k] = y + naturalHeight + ROW_GAP
      }
    })

    // 跨列卡上方的洞按同一套规则重新分摊
    const filled = fillSpanHoles(list, columnCount, ROW_GAP)
    const placements = new Map()
    const colHeights = new Float64Array(columnCount)
    for (const placement of filled) {
      const item = items[placement.index]
      if (!item) return false
      placements.set(item.key, placement)
      for (let k = placement.col; k < placement.col + placement.span; k++) {
        if (placement.bottom > colHeights[k]) colHeights[k] = placement.bottom
      }
    }

    const columns = layout.columns.map((col, index) => ({
      ...col,
      height: colHeights[index],
    }))
    this._layout = {
      ...layout,
      columns,
      placements,
      max: Math.max(0, ...colHeights),
    }
    this._fastSignatures = signatures
    this._fastStyleSignature = styleSignature
    this.layoutVersion++
    return true
  },

  // 少卡一行时宽度由内容撑出来。只在内容变化（宽度没变）时走
  applyRowWidthPreview() {
    const layout = this._layout
    const container = this.$refs.gridContainer
    if (!layout?.rowMode || !container || !layout.placements?.size) return false
    if (this.resizing) return false
    const W = Math.round(container.clientWidth)
    if (!W || W !== layout.W) return false
    const items = this.sortedItems || []
    if (!items.length || items.length !== layout.columns.length) return false
    const gap = layout.gap
    const viewportColumns = this._solvedViewportColumns || columnsForWidth(window.innerWidth)
    const parent = container.parentElement || container
    const cards = items.map((item) =>
      container.querySelector(`.grid-item[data-key="${CSS.escape(item.key)}"] .hw-card`),
    )
    if (cards.some((card) => !card)) return false
    const measured = measureCards(cards, W, { columns: viewportColumns, gap, parent })
    if (!measured || measured.some((m) => !m)) return false
    const widths = rowWidths(
      measured.map((m) => m.naturalWidth),
      W,
      viewportColumns,
      gap,
    )
    const changed = items.some((item, i) => {
      const placement = layout.placements.get(item.key)
      return placement && Math.abs(this.placementBox(layout, placement).width - widths[i]) > 0.5
    })
    if (!changed) return false

    const sized = measureCards(cards, W, { columns: viewportColumns, gap, parent, widths })
    if (!sized || sized.some((m) => !m)) return false
    let x = 0
    let max = 0
    const columns = []
    const placements = new Map()
    items.forEach((item, i) => {
      const width = widths[i]
      const height = sized[i].heights[1]
      columns.push({ width, x, height })
      placements.set(item.key, {
        index: i,
        col: i,
        span: 1,
        y: 0,
        height,
        naturalHeight: height,
        bottom: height,
        textWidth: width,
        naturalWidth: sized[i].naturalWidth,
        snapWidth: true,
      })
      x += width + gap
      max = Math.max(max, height)
    })
    this._layout = { ...layout, columns, placements, max }
    this.layoutVersion++
    return true
  },

  // 只量改动过的卡片：克隆到隐藏容器里按当前列宽取自然高度
  measurePreviewHeights(changed, layout, container) {
    const cards = new Map()
    container.querySelectorAll('.grid-item[data-key]').forEach((el) => {
      const card = el.querySelector('.hw-card')
      if (card) cards.set(el.dataset.key, card)
    })
    const holder = document.createElement('div')
    holder.style.cssText =
      'position:absolute;left:-100000px;top:0;visibility:hidden;pointer-events:none;width:0;height:0;overflow:hidden;'
    ;(container.parentElement || container).appendChild(holder)
    const entries = []
    try {
      for (const item of changed) {
        const card = cards.get(item.key)
        const placement = layout.placements.get(item.key)
        if (!card || !placement) return null
        const clone = card.cloneNode(true)
        clone.style.height = 'auto'
        clone.style.width = this.placementBox(layout, placement).width + 'px'
        clone.style.maxWidth = 'none'
        clone.style.boxSizing = 'border-box'
        holder.appendChild(clone)
        entries.push([item.key, clone])
      }
      const result = new Map()
      for (const [key, clone] of entries) result.set(key, clone.offsetHeight)
      return result
    } finally {
      holder.remove()
    }
  },

  // 量卡片 → 求分列方案
  async updateLayout(token, request = this._layoutRequest) {
    const container = this.$refs.gridContainer
    if (!container) return false
    const W = Math.round(container.clientWidth)
    if (!W) return false

    const signature = this.layoutSignature(W)
    if (signature === this._layoutSignature) {
      if (request === this._layoutRequest) this._layoutDirty = false
      return false
    }

    const itemNodes = new Map()
    container.querySelectorAll('.grid-item[data-key]').forEach((el) => {
      const key = el.dataset.key
      const card = el.querySelector('.hw-card')
      if (key && card) itemNodes.set(key, card)
    })

    const items = this.sortedItems || []
    const cardElements = items.map((item) => itemNodes.get(item.key))
    if (!items.length || cardElements.some((el) => !el)) return false

    const viewportColumns = columnsForWidth(window.innerWidth)
    const columns = Math.max(1, Math.min(viewportColumns, items.length))
    const gap = COLUMN_GAP
    const parent = container.parentElement || container
    const shouldCancel = () =>
      (token != null && token !== this._layoutToken) ||
      W !== Math.round(container.clientWidth)

    const measurements = await measureCardsAsync(
      cardElements,
      W,
      { columns, gap, parent },
      { shouldCancel },
    )
    if (!measurements || measurements.some((m) => !m)) return false
    if (token != null && token !== this._layoutToken) return false

    let chosen = null
    let rowMode = false
    if (items.length < viewportColumns) {
      const widths = rowWidths(
        measurements.map((m) => m.naturalWidth),
        W,
        viewportColumns,
        gap,
      )
      const uniformWidth = columnWidth(W, columns, gap)
      const needRemeasure = widths.some((w) => Math.abs(w - uniformWidth) > 0.5)
      let rowMeasurements = measurements
      if (needRemeasure) {
        rowMeasurements = await measureCardsAsync(
          cardElements,
          W,
          { columns, gap, widths, parent },
          { shouldCancel },
        )
        if (!rowMeasurements || rowMeasurements.some((m) => !m)) return false
        if (token != null && token !== this._layoutToken) return false
      }
      chosen = buildRowLayout({
        widths,
        heights: rowMeasurements.map((m) => m.heights[1]),
        W,
        gap,
      })
      rowMode = !!chosen
    }
    if (!chosen) {
      chosen = buildMasonryLayout({
        heights: measurements.map((m) => m.heights),
        naturalWidths: measurements.map((m) => m.naturalWidth),
        W,
        columns,
        gap,
        rowGap: ROW_GAP,
      })
    }
    if (!chosen) return false
    if (signature !== this.layoutSignature(W)) return false
    // 测量期间窗口宽度又变了：标记补算，交给 .then 按最新宽度重新排
    if (W !== Math.round(container.clientWidth)) {
      this._layoutDirty = true
      this._layoutRequest++
      return false
    }

    const placements = new Map()
    const order = []
    chosen.placements.forEach((placement) => {
      const item = items[placement.index]
      if (!item) return
      let textWidth = chosen.columns[placement.col].width
      for (let k = 1; k < placement.span; k++) {
        textWidth += gap + chosen.columns[placement.col + k].width
      }
      const prev = this._layout?.placements?.get(item.key)
      let snapWidth = false
      if (this._solvedW === W && prev) {
        const delta = Math.abs(textWidth - this.placementBox(this._layout, prev).width)
        snapWidth = delta > 0.5 && delta <= 80
      }
      if (rowMode) {
        placement.naturalWidth = measurements[placement.index]?.naturalWidth
      }
      placements.set(item.key, { ...placement, textWidth, snapWidth, naturalWidth: measurements[placement.index]?.naturalWidth })
      order.push(item.key)
    })

    const viewportDriven = this._solvedW !== 0 && this._solvedW !== W
    const structureChanged = viewportDriven && this.layoutStructureChanged(placements, chosen.columns)
    if (viewportDriven) {
      const animating = performance.now() < this._structuralUntil
      this.resizing = !structureChanged && !animating
      if (structureChanged) this._structuralUntil = performance.now() + 320
    }
    if (structureChanged) {
      // 先让「放开横向过渡」这一帧落地，再强制结算样式，否则 left 从旧值直接跳过去
      await this.$nextTick()
      void container.offsetWidth
      if (W !== Math.round(container.clientWidth)) {
        this._layoutDirty = true
        this._layoutRequest++
        return false
      }
    }

    this._layout = {
      columns: chosen.columns,
      placements,
      order,
      max: chosen.max,
      gap,
      W,
      rowMode,
    }
    this._layoutSignature = signature
    this._layoutDayKey = this.dayKey
    this.snapshotFastSignatures()
    this.cacheCurrentLayout()
    if (request === this._layoutRequest) this._layoutDirty = false
    this.layoutVersion++
    this._solvedW = W
    this._solvedViewportColumns = viewportColumns
    // 结构变化时上面已经放开过渡；其余情况等这一帧画完再恢复
    if (this.resizing && !structureChanged) this.releaseResizing()
    return true
  },

  // 异步排期：同一时间只跑一份计算，算完先应用，如果算的过程中又来了输入再补算
  scheduleLayout(delay = 140) {
    this._layoutDirty = true
    this._layoutRequest++

    if (this._layoutRunning) return

    if (delay > 0 && this._layoutTimer) return
    if (delay <= 0) {
      window.clearTimeout(this._layoutTimer)
      this._layoutTimer = 0
    }

    const run = () => {
      this._layoutTimer = 0
      if (this._layoutRunning) return
      const token = ++this._layoutToken
      const request = this._layoutRequest
      this._layoutRunning = true
      this.$nextTick(() => {
        this.updateLayout(token, request)
          .then((changed) => {
            this._layoutRunning = false
            if (token !== this._layoutToken) return
            if (changed) this.armIdleScroll()
            if (this.ready) this.revealWhenSettled()
            if (this._layoutDirty && this._layoutRequest !== request) this.scheduleLayout(0)
          })
          .catch(() => {
            this._layoutRunning = false
          })
      })
    }

    this._layoutTimer = window.setTimeout(run, Math.max(0, delay))
  },
}
