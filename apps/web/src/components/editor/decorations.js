// 行内着色、空行分割线、黄线覆盖层、gutter 编号单元格
import { Decoration, GutterMarker, ViewPlugin } from '@codemirror/view'
import { parseHeadingLine } from '@/utils/homeworkReserve'
import { toDateString } from '@/utils/date'
import { FUTURE_DAY } from '@/utils/storageKeys'
import { otherDayRuns } from '@/utils/otherDayRuns'
import {
  LINE_NONE,
  LINE_NUMBER,
  LINE_HEADING,
  LINE_REFUSED,
  computeNumbers,
  lineInfo,
} from './lineState'

export class CellMarker extends GutterMarker {
  constructor(text, cls) {
    super()
    this.text = text
    this.cls = cls
  }

  eq(other) {
    return other.text === this.text && other.cls === this.cls
  }

  toDOM() {
    const el = document.createElement('span')
    el.className = `hwe-mark ${this.cls}`
    el.textContent = this.text
    return el
  }
}

const DAY_MARK = Decoration.mark({ class: 'hwe-date' })
const HEAD_MARK = Decoration.mark({ class: 'hwe-head' })
const DIVIDER_LINE = Decoration.line({ class: 'hwe-divider-line' })

function buildDecorations(state, ownDate) {
  const marks = []
  const { bodies, storageLines, metas } = lineInfo(state)
  for (let i = 0; i < bodies.length; i++) {
    if ((metas[i] ?? LINE_NONE) !== LINE_HEADING) continue
    const line = state.doc.line(i + 1)
    const parsed = parseHeadingLine(storageLines[i])
    if (!parsed) continue
    const dayLen = parsed.day.length
    if (dayLen) marks.push(DAY_MARK.range(line.from, line.from + dayLen))
    const restStart = dayLen + parsed.gap.length
    if (restStart < line.to - line.from) marks.push(HEAD_MARK.range(line.from + restStart, line.to))
  }
  const doc = state.doc
  const lines = []
  for (let i = 1; i <= doc.lines; i++) lines.push(doc.line(i))
  const blank = (i) => lines[i].text.trim() === ''
  const hasContent = (line, i) => !blank(i)
  const onLine = (i) =>
    state.selection.main.empty &&
    state.selection.main.head >= lines[i].from &&
    state.selection.main.head <= lines[i].to
  const inSelection = (i) =>
    state.selection.ranges.some((r) => !r.empty && r.from <= lines[i].to && r.to >= lines[i].from)
  let cursor = 0
  while (cursor < lines.length) {
    if (!blank(cursor)) {
      cursor++
      continue
    }
    const start = cursor
    while (cursor < lines.length && blank(cursor)) cursor++
    if (!lines.slice(0, start).some(hasContent)) continue
    if (!lines.slice(cursor).some(hasContent)) continue
    if (onLine(start) || inSelection(start)) continue
    marks.push(DIVIDER_LINE.range(lines[start].from))
  }
  return { decorations: Decoration.set(marks, true) }
}

export function createDecorationPlugin(ctx) {
  return ViewPlugin.define(
    (view) => {
      const plugin = {
        ctx,
        sets: buildDecorations(view.state, ctx?.ownDate || ''),
        update(update) {
          if (update.docChanged || update.viewportChanged || update.selectionSet) {
            plugin.sets = buildDecorations(update.state, plugin.ctx?.ownDate || '')
          }
        },
      }
      return plugin
    },
    { decorations: (value) => value.sets.decorations },
  )
}

// 「非今天段落」的行范围
export function otherDayParagraphs(state, ownDate) {
  const texts = lineInfo(state).storageLines
  const own = ownDate || toDateString(new Date())
  const today = toDateString(new Date())
  const editDay = own === FUTURE_DAY ? today : own
  const selfDay = own === FUTURE_DAY ? FUTURE_DAY : undefined
  return otherDayRuns(texts, editDay, selfDay).map((run) => [run.from, run.to])
}

// 「非今天段落」的视口矩形
export function getOtherDayBlocks(ctx) {
  const view = ctx?.view
  if (!view) return []
  const state = view.state
  const doc = state.doc
  const runs = otherDayParagraphs(state, ctx?.ownDate || '')
  return runs
    .map(([from, to]) => {
      const a = view.coordsAtPos(doc.line(from + 1).from)
      const b = view.coordsAtPos(doc.line(to + 1).to)
      if (!a || !b) return null
      return { top: a.top, bottom: b.bottom }
    })
    .filter(Boolean)
}

// 虚拟序号：光标停在未编号的空行时，按「真敲下去以后的连续号」显示（只影响编号栏）
let ghostCacheState = null
let ghostCache = null
export function ghostNumbers(state, ctx) {
  if (ghostCacheState === state) return ghostCache
  ghostCacheState = state
  const view = ctx?.view
  const sel = state.selection.main
  if (!sel.empty || state.selection.ranges.length !== 1) {
    ghostCache = null
    return null
  }
  const i = state.doc.lineAt(sel.head).number - 1
  const { bodies, metas } = lineInfo(state)
  const text = bodies[i]
  const meta = metas[i] ?? LINE_NONE
  const composing =
    i === (ctx?.compositionStartEmptyLine ?? -1) && view !== null && view.composing
  if ((text.trim() && !composing) || meta === LINE_REFUSED || meta === LINE_HEADING) {
    ghostCache = null
    return null
  }
  const simBodies = bodies.map((b, j) => (j === i ? 'x' + b : b))
  const simMetas = metas.slice()
  simMetas[i] = LINE_NUMBER
  ghostCache = computeNumbers(simBodies, simMetas)
  return ghostCache
}

export function nextGhostNumber(bodies, metas, index) {
  let begin = index
  while (begin > 0) {
    const m = metas[begin - 1] ?? LINE_NONE
    if (m === LINE_HEADING || !bodies[begin - 1].trim()) break
    begin--
  }
  let seq = 0
  for (let i = begin; i <= index; i++) {
    const m = metas[i] ?? LINE_NONE
    if (m === LINE_NUMBER && bodies[i].trim()) seq++
  }
  return seq + 1
}

export function cellFor(ctx, view, block) {
  const state = view.state
  const line = state.doc.lineAt(block.from)
  const index = line.number - 1
  const { bodies, numbers, metas } = lineInfo(state)
  const meta = metas[index] ?? LINE_NONE
  const text = bodies[index]
  const ghostNums = ghostNumbers(state, ctx)
  const isComposingEmpty =
    index === (ctx?.compositionStartEmptyLine ?? -1) && view.composing
  if (meta === LINE_HEADING) return new CellMarker('#', 'hwe-mark-head')
  if (!text.trim() || isComposingEmpty) {
    const sel = state.selection.main
    const onCursor = sel.empty && sel.head >= line.from && sel.head <= line.to
    if (onCursor && meta !== LINE_REFUSED) {
      const ghost =
        (ghostNums && ghostNums[index]) ||
        (numbers[index] > 0 ? numbers[index] : nextGhostNumber(bodies, metas, index))
      return new CellMarker(`${ghost}.`, 'hwe-ghost')
    }
    return new CellMarker('·', 'hwe-dot')
  }
  if (meta === LINE_NUMBER && numbers[index] > 0) {
    return new CellMarker(`${ghostNums ? ghostNums[index] : numbers[index]}.`, 'hwe-on')
  }
  return new CellMarker('·', 'hwe-dot')
}
