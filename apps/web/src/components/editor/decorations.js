// 行内着色、空行分割线、gutter 编号单元格
import { Decoration, GutterMarker, ViewPlugin } from '@codemirror/view'
import { parseHeadingLine } from '@/utils/homeworkReserve'
import {
  LINE_NONE,
  LINE_NUMBER,
  LINE_HEADING,
  LINE_REFUSED,
  lineInfo,
  lineStateField,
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
          if (update.docChanged || update.viewportChanged || update.selectionSet ||
            update.startState.field(lineStateField) !== update.state.field(lineStateField)) {
            plugin.sets = buildDecorations(update.state, plugin.ctx?.ownDate || '')
          }
        },
      }
      return plugin
    },
    { decorations: (value) => value.sets.decorations },
  )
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

export function cellFor(view, block) {
  const state = view.state
  const line = state.doc.lineAt(block.from)
  const index = line.number - 1
  const { bodies, numbers, metas } = lineInfo(state)
  const meta = metas[index] ?? LINE_NONE
  const text = bodies[index]
  if (meta === LINE_HEADING) return text.trim() ? new CellMarker('#', 'hwe-mark-head') : new CellMarker('', 'hwe-mark-head')
  if (!text.trim()) {
    const sel = state.selection.main
    const onCursor = sel.empty && sel.head >= line.from && sel.head <= line.to
    if (view.hasFocus && onCursor && meta !== LINE_REFUSED) {
      const ghost = numbers[index] || nextGhostNumber(bodies, metas, index)
      return new CellMarker(`${ghost}.`, 'hwe-ghost')
    }
    return new CellMarker('·', 'hwe-dot')
  }
  if (meta === LINE_NUMBER && numbers[index] > 0) {
    return new CellMarker(`${numbers[index]}.`, 'hwe-on')
  }
  return new CellMarker('·', 'hwe-dot')
}
