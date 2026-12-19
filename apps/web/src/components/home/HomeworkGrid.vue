<template>
  <div
    class="grid-body"
    :class="{ 'grid-body-pending': bodyHidden, 'grid-resizing': resizing, 'grid-live': paused }"
  >
    <div
      ref="gridContainer"
      class="grid-masonry"
      :class="{ 'grid-initial': !layoutReady }"
      :style="gridStyle"
    >
      <!-- 换列时卡片 key 不挪组，换位就是同一批节点改位置 -->
      <TransitionGroup name="grid" @before-leave="holdLeavingBox">
        <div
          v-for="item in sortedItems"
          :key="item.key"
          class="grid-item"
          :class="{ 'grid-item-unplaced': !isPlaced(item), 'grid-item-snap-w': snapWidth(item) }"
          :data-key="item.key"
          :style="itemStyle(item)"
        >
          <v-card
            border
            class="hw-card"
            height="100%"
            rounded="md"
            @click="openCard(item, $event)"
          >
            <v-card-title class="hw-card-title" :class="{ 'hw-card-title--other': titleOther(item) }" :style="contentStyle">
              <span class="hw-card-subject">{{ item.name }}</span>
              <span v-if="titleHeading(item)" class="segment-label hw-card-heading">
                <span class="label-name">
                  <span v-if="titleHeading(item).day" class="label-date">{{ titleHeading(item).day }}</span><span :class="{ 'label-date': titleAuto(item) }">{{ titleHeading(item).gap + titleHeading(item).title }}</span>
                </span>
              </span>
            </v-card-title>
            <v-card-text :style="contentStyle" class="hw-card-text">
              <div
                v-for="(day, di) in buildDays(item)"
                :key="di"
                class="hw-day"
                @click.stop="openDay(item, day, $event)"
              >
                <template v-for="(block, bi) in day.blocks" :key="bi">
                  <v-divider v-if="di > 0 || bi > 0" class="hw-divider" :class="{ 'hw-divider--with-heading': !block.inTitle && !!(day.date || block.custom), 'hw-divider--other': block.other && day.blocks[bi - 1]?.other && block.run === day.blocks[bi - 1]?.run }" />
                  <div class="hw-block" :class="{ 'hw-block--other': block.other }">
                    <div v-if="!block.inTitle && (day.date || block.custom)" class="segment-label" :data-line="block.headingLine">
                      <span class="label-date">{{ day.date }}</span>
                      <span class="label-de">{{ day.date ? '的' : '' }}</span>
                      <span class="label-name">
                        <span v-if="block.day" class="label-date">{{ block.day }}</span><span :class="{ 'label-date': block.auto }">{{ block.title }}</span>
                      </span>
                    </div>
                    <div class="hw-paragraph">
                      <div
                        v-for="(line, ti) in block.lines"
                        :key="ti"
                        class="hw-line"
                        :data-line="line.index"
                        :class="{ 'hw-line-num': line.number && !block.hideNumber }"
                        :style="line.number && !block.hideNumber ? { '--hw-line-num-col': `${line.col}em` } : null"
                      ><span v-if="line.number && !block.hideNumber" class="hw-num">{{ line.number }}.</span>{{ line.text }}</div>
                    </div>
                  </div>
                </template>
              </div>
            </v-card-text>
          </v-card>
        </div>
      </TransitionGroup>
    </div>

    <div ref="emptySubjects" class="empty-subjects">
      <div class="empty-subjects-grid">
        <TransitionGroup
          name="v-list"
          @before-leave="holdLeavingBox"
        >
          <v-card
            v-for="subject in addableSubjects"
            :key="subject.name"
            :data-key="subject.name"
            border
            rounded="md"
            class="empty-subject-card"
            @click="openAddDialog(subject, $event)"
          >
            <v-card-title class="text-subtitle-1">
              {{ subject.name }}
            </v-card-title>
            <v-card-text class="text-center">
              <v-icon color="grey" size="small"> mdi-plus </v-icon>
              <div class="text-caption text-grey">点击添加作业</div>
            </v-card-text>
          </v-card>
        </TransitionGroup>
      </div>
    </div>
  </div>
</template>

<script>
import { holdLeavingBox } from '@/utils/domHold'
import { captureElement } from '@/utils/screenshot'
import { FUTURE_DAY } from '@/utils/storageKeys'
import { cardModelMethods } from './gridCardModel'
import { layoutEngineMethods } from './gridLayoutEngine'

const IDLE_SCROLL_DELAY = 3000

export default {
  name: 'HomeworkGrid',
  props: {
    sortedItems: { type: Array, required: true },
    // 尚无内容的科目
    addableSubjects: { type: Array, required: true },
    contentStyle: { type: Object, default: () => ({}) },
    // 编辑面板开着时页面不能动
    paused: { type: Boolean, default: false },
    ready: { type: Boolean, default: true },
    // 当前展示的日期（按天缓存布局）
    dayKey: { type: String, default: '' },
    todayString: { type: String, default: '' },
  },
  emits: ['open-dialog'],
  data() {
    return {
      // 卡片占的行数变化时才 +1，避免量高度触发无限重渲染
      layoutVersion: 0,
      layoutWidth: typeof window === 'undefined' ? 0 : window.innerWidth,
      layoutReady: false,
      // 拖窗口/缩放期间：几何直接到位，不追着窗口边缘慢慢爬
      resizing: false,
    }
  },
  created() {
    this._layout = null
    this._layoutSignature = ''
    this._layoutTimer = 0
    this._layoutToken = 0
    this._layoutRequest = 0
    this._layoutRunning = false
    this._layoutDirty = false
    this._fastSignatures = new Map()
    this._fastStyleSignature = this.contentStyle ? JSON.stringify(this.contentStyle) : ''
    this._layoutCache = new Map()
    this._layoutDayKey = null
    this._scrollTimer = 0
    this._revealRaf = 0
    // 上一帧已落位的卡片 key：首次落位不加过渡
    this._placedBefore = new Set()
    this._resizeRaf = 0
    this._solvedW = 0
    this._solvedViewportColumns = 0
    this._structuralUntil = 0
  },
  computed: {
    gridStyle() {
      void this.layoutVersion
      const layout = this._layout
      if (!layout || !layout.placements?.size || !this.sortedItems?.length) {
        return { height: '0px' }
      }
      return { height: `${Math.ceil(layout.max || 0)}px` }
    },
    bodyHidden() {
      return !this.layoutReady
    },
    // 按段解析结果只算一遍：buildDays 在模板里逐帧调用
    parsedCards() {
      const parsed = new Map()
      for (const item of this.sortedItems || []) {
        parsed.set(
          item,
          (item.segments || []).map((segment) => this.parseParagraphs(segment.content)),
        )
      }
      return parsed
    },
    // 序号显隐状态签名：单行不超宽才藏；任一处显隐变化都得立刻重排
    hideSignature() {
      const parts = []
      for (const item of this.sortedItems || []) {
        for (const day of this.buildDays(item)) {
          for (const block of day.blocks || []) {
            for (const line of block.lines || []) {
              parts.push(`${item.key}|${day.dateString}|${block.hideNumber ? 'h' : 's'}`)
            }
          }
        }
      }
      return parts.join('|')
    },
    // 卡片存在性签名：有卡的 key 列表。新增/删除的卡片要立刻重排，不能进暂停通道
    presenceSignature() {
      return (this.sortedItems || []).map((item) => item.key).join('|')
    },
  },
  mounted() {
    this.scheduleLayout(0)
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        this._layoutSignature = ''
        this.scheduleLayout(0)
      })
    }
    window.addEventListener('scroll', this.handleViewportChange, { passive: true })
    window.addEventListener('resize', this.handleWindowResize, { passive: true })
    document.addEventListener('pointerdown', this.cancelIdleScroll, true)
    this.armIdleScroll()
  },
  updated() {
    this.restoreCachedLayout()
    if (this._layoutDayKey === this.dayKey && this._layout) {
      this.applyQuickResize()
      this.applyFastPreview()
      this.applyRowWidthPreview()
      this.cacheCurrentLayout()
    }
    // 编辑面板开着时不重排整版布局；正文变化靠上面的快速预览响应高度，
    // 整版计算推迟到面板关闭后（保存后的卡片存在性变更随之接手）
    if (!this.paused || this._layoutDayKey !== this.dayKey) {
      this.scheduleLayout(this.paused ? 0 : 140)
    }
    this.armIdleScroll()
    this.syncPlacedKeys()
  },
  beforeUnmount() {
    this.cancelIdleScroll()
    window.clearTimeout(this._layoutTimer)
    this._layoutToken++
    if (this._resizeRaf) cancelAnimationFrame(this._resizeRaf)
    cancelAnimationFrame(this._revealRaf)
    window.removeEventListener('scroll', this.handleViewportChange)
    window.removeEventListener('resize', this.handleWindowResize)
    document.removeEventListener('pointerdown', this.cancelIdleScroll, true)
  },
  watch: {
    // 日期一变先把缓存布局换上，避免新一天先以「未定位」闪一帧
    dayKey() {
      this.restoreCachedLayout()
    },
    ready(value) {
      if (!value) {
        this.layoutReady = false
        return
      }
      this.scheduleLayout(0)
    },
    // 字号/缩放是离散变化：直接立刻重排，别等 updated 里的 140ms 防抖
    contentStyle() {
      this.scheduleLayout(0)
    },
    // 卡片显示/隐藏状态变化（如输入后号的显隐切换、新卡出现）即时重排
    hideSignature() {
      this.scheduleLayout(0)
    },
    // 卡片新增/删除（存在性变化）即时重排：不能进「编辑面板暂停」的防守逻辑
    presenceSignature() {
      this.scheduleLayout(0)
    },
    paused(value) {
      if (value) {
        this.cancelIdleScroll()
        return
      }
      this.scheduleLayout(0)
    },
  },
  methods: {
    ...layoutEngineMethods,
    ...cardModelMethods,

    handleViewportChange() {
      this.cancelIdleScroll()
      this.armIdleScroll()
    },

    handleWindowResize() {
      if (window.innerWidth === this.layoutWidth) {
        this.handleViewportChange()
        return
      }
      if (this._resizeRaf) {
        cancelAnimationFrame(this._resizeRaf)
        this._resizeRaf = 0
      }
      this.layoutWidth = window.innerWidth
      this.resizing = performance.now() >= this._structuralUntil
      this.applyQuickResize()
      this.applyFastPreview(true)
      this.scheduleLayout(0)
      this.handleViewportChange()
    },

    // 视口引起的那版布局已经摆好，画完这一帧再恢复过渡
    releaseResizing() {
      if (this._resizeRaf) cancelAnimationFrame(this._resizeRaf)
      this._resizeRaf = requestAnimationFrame(() => {
        this._resizeRaf = requestAnimationFrame(() => {
          this._resizeRaf = 0
          this.resizing = false
        })
      })
    },

    armIdleScroll() {
      if (this._scrollTimer || this.paused || !this.shouldHideEmptySubjects()) return
      this._scrollTimer = window.setTimeout(() => {
        this._scrollTimer = 0
        this.hideEmptySubjects()
      }, IDLE_SCROLL_DELAY)
    },

    cancelIdleScroll() {
      if (this._scrollTimer) window.clearTimeout(this._scrollTimer)
      this._scrollTimer = 0
    },

    openAddDialog(subject, event) {
      this.$emit('open-dialog', subject.name, { origin: this.cardRect(event) })
    },

    openCard(item, event) {
      this.$emit('open-dialog', item.key, { origin: this.cardRect(event) })
    },

    cardRect(event) {
      const card = event?.currentTarget?.closest?.('.empty-subject-card, .grid-item')
      if (!card) return null
      const rect = card.getBoundingClientRect()
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
    },

    isPlaced(item) {
      void this.layoutVersion
      return !!this._layout?.placements?.has(item.key)
    },

    placementBox(layout, placement) {
      const columns = layout?.columns || []
      if (!columns.length) return { x: 0, width: 0 }
      const col = Math.max(0, Math.min(placement.col, columns.length - 1))
      const span = Math.max(1, Math.min(placement.span, columns.length - col))
      let width = columns[col].width
      for (let k = col + 1; k < col + span; k++) {
        width += (layout.gap || 0) + columns[k].width
      }
      return { x: columns[col].x, width }
    },

    snapWidth(item) {
      return !!this._layout?.placements?.get(item.key)?.snapWidth
    },

    // 单行正文在当前卡宽度下是否会因超宽自动折行；折行了序号就要保留
    lineAutoWraps(line, item) {
      const layout = this._layout
      const placement = layout?.placements?.get(item?.key)
      const textWidth = placement?.naturalWidth
      const box = placement ? this.placementBox(layout, placement) : null
      if (!placement || !box || !line?.text?.trim() || !textWidth) return false
      // 编号藏掉时正文从 0 起排，可用宽度 = 卡宽 - 行距；超宽即自动折行
      const fontSize = parseFloat(this.contentStyle?.['font-size']) || 16
      const available = box.width - 0.3 * fontSize
      return textWidth > available
    },

    itemStyle(item) {
      void this.layoutVersion
      const layout = this._layout
      const placement = layout?.placements?.get(item.key)
      if (!placement) return {}
      const box = this.placementBox(layout, placement)
      const start = Math.ceil(placement.y)
      const end = Math.max(start + 1, Math.ceil(placement.y + placement.height))
      // 多出来的（填洞）高度落到卡片底部内边距，卡片外框仍占满给它的高度
      const stretch = Math.max(
        0,
        placement.height - (placement.naturalHeight != null ? placement.naturalHeight : placement.height),
      )
      const style = {
        left: `${box.x}px`,
        top: `${start}px`,
        width: `${box.width}px`,
        height: `${end - start}px`,
        '--hw-stretch': `${stretch}px`,
        // 文本按目标宽度排：宽度过渡期间正文不跟着重新折行
        '--hw-target-w': `${placement.textWidth ?? box.width}px`,
      }
      if (!this._placedBefore.has(item.key)) style.transition = 'none'
      return style
    },

    // 从 DOM 读已经落位的卡片 key，供下一次渲染判断首次落位
    syncPlacedKeys() {
      const container = this.$refs.gridContainer
      const keys = new Set()
      if (container) {
        container.querySelectorAll('.grid-item[data-key]').forEach((el) => {
          if (!el.classList.contains('grid-item-unplaced')) keys.add(el.dataset.key)
        })
      }
      this._placedBefore = keys
    },

    holdLeavingBox,

    openDay(item, day, event) {
      if (!day?.dateString) return
      const payload = { origin: this.cardRect(event), caret: this.caretAtPoint(event) }
      if (day.dateString === FUTURE_DAY) {
        this.$emit('open-dialog', item.key, { date: FUTURE_DAY, ...payload })
        return
      }
      this.$emit('open-dialog', item.key, { date: day.dateString, ...payload })
    },

    // 点在文字上：给出「第几行第几列」，编辑面板据此把光标落到那一行；
    // 点在空白（分隔线、行尾以外）返回 null，面板按原行为放末尾空行
    caretAtPoint(event) {
      const target = event?.target?.closest?.('.hw-line, .segment-label')
      if (!target) return null
      const line = Number(target.dataset.line)
      if (!Number.isInteger(line) || line < 0) return null
      // 小标题标签的展示文字和存档里的行不逐字对应，只给行首
      if (target.classList.contains('segment-label')) return { line, column: 0 }
      const x = event.clientX
      const y = event.clientY
      // 列 = 点击点在这一行正文文本里的偏移；浏览器支持两套 API
      let node = null
      let column = 0
      const range = document.caretRangeFromPoint?.(x, y)
      if (range) {
        node = range.startContainer
        column = range.startOffset
      } else {
        const pos = document.caretPositionFromPoint?.(x, y)
        if (pos) {
          node = pos.offsetNode
          column = pos.offset
        }
      }
      // 点在编号上（文本不在正文里）或点到的不是文本节点：退回行首
      const inNumber = node?.parentElement?.classList?.contains?.('hw-num')
      if (inNumber || (node && !target.contains(node))) column = 0
      // caretRangeFromPoint 有時回傳元素節點而非文字節點，offset 是子節點索引，不能當字元數用
      if (node && node.nodeType !== 3 && !inNumber) column = target.textContent?.length ?? 0
      // 点在行末空白不算点中这一行：caretRangeFromPoint 会把行末以外的点击吸附到行末，
      // 看起来就像点在了最后一个字的结尾。拿点击点和最后一个字的实际右边界比，
      // 超出容差（半个字宽，封顶 10px）的是随手点空白，回 null 让面板落末尾空行；
      // 真点在字尾边界附近的才落到行末
      const bodyNode = [...target.childNodes].find((n) => n.nodeType === 3 && n.textContent)
      if (bodyNode && !inNumber && column >= bodyNode.textContent.length) {
        const lastChar = document.createRange()
        lastChar.setStart(bodyNode, bodyNode.textContent.length - 1)
        lastChar.setEnd(bodyNode, bodyNode.textContent.length)
        const rects = lastChar.getClientRects()
        const lastRect = rects[rects.length - 1] || lastChar.getBoundingClientRect()
        if (lastRect?.width > 0) {
          const tolerance = Math.max(2, Math.min(10, lastRect.width / 2))
          if (x > lastRect.right + tolerance) return null
        }
      }
      return { line, column }
    },

    // 截图取景范围只到卡片区
    captureCards() {
      return captureElement(this.$refs.gridContainer)
    },

    shouldHideEmptySubjects() {
      const el = this.$refs.emptySubjects
      if (!el || !this.addableSubjects?.length) return false
      if (window.scrollY <= 0) return false
      const rect = el.getBoundingClientRect()
      return rect.bottom > 0 && rect.top < window.innerHeight
    },

    hideEmptySubjects() {
      const el = this.$refs.emptySubjects
      if (!el || !this.shouldHideEmptySubjects()) return
      const distance = Math.min(window.scrollY, window.innerHeight - el.getBoundingClientRect().top)
      if (distance <= 0) return
      window.scrollTo({ top: window.scrollY - distance, behavior: 'smooth' })
    },

    // 入场动画也得收尾才放行首屏
    revealWhenSettled() {
      if (!this.ready || this.layoutReady) return
      const container = this.$refs.gridContainer
      if (!container) return
      const busy = container.querySelector('.grid-enter-active, .grid-leave-active, .grid-move')
      if (busy) {
        cancelAnimationFrame(this._revealRaf)
        this._revealRaf = requestAnimationFrame(() => this.revealWhenSettled())
        return
      }
      this.layoutReady = true
    },
  },
}
</script>

<style scoped src="./homework-grid.scss"></style>
