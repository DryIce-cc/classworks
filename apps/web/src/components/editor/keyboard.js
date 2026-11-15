// 键盘语义：回车、退格、上下键、行首/#/空格切换
import { EditorSelection } from '@codemirror/state'
import { editorCtx, armHeadDelete } from './context'
import {
  LINE_NONE,
  LINE_NUMBER,
  LINE_HEADING,
  LINE_REFUSED,
  lineMetaOf,
  lineStateField,
  setAllLineMeta,
} from './lineState'
import { toggleHeadingAt, toggleLineAt } from './lineToggle'

export function lineHeadIndex(view) {
  const sel = view.state.selection.main
  if (!sel.empty) return -1
  const line = view.state.doc.lineAt(sel.head)
  return sel.head === line.from ? line.number - 1 : -1
}

// 回车之后光标正好停在某一行的行首：报给面板，提示「编号怎么切」
function emitNumberCoach(view) {
  const sel = view.state.selection.main
  const line = view.state.doc.lineAt(sel.head)
  if (sel.head !== line.from) return
  editorCtx.emit?.('coach', { type: 'number', line: line.number - 1 })
}

// 回车。行首回车 = 在这一行上面插一个空行；别处 = 劈成两半
export function enterAt(view) {
  const sel = view.state.selection.main
  if (!sel.empty) {
    view.dispatch(view.state.replaceSelection('\n'))
    return true
  }
  const line = view.state.doc.lineAt(sel.head)
  const index = line.number - 1
  const metas = view.state.field(lineStateField).slice()
  const meta = metas[index] ?? LINE_NONE
  const afterHeadDelete = editorCtx.headDeletePending
  editorCtx.headDeletePending = false
  if (sel.head === line.from) {
    metas.splice(index, 0, LINE_NONE)
    view.dispatch({
      changes: { from: line.from, insert: '\n' },
      selection: EditorSelection.cursor(line.from + 1),
      effects: setAllLineMeta.of({ metas }),
    })
    if (afterHeadDelete) emitNumberCoach(view)
    return true
  }
  if (sel.head === line.to) {
    metas.splice(index + 1, 0, LINE_NONE)
    // 新建的空行：光标正停在上面；dispatch 是同步的，提示判定会在里面跑，标记必须先于 dispatch 立好
    editorCtx.justCreatedLine = index + 1
    view.dispatch({
      changes: { from: sel.head, insert: '\n' },
      selection: EditorSelection.cursor(sel.head + 1),
      effects: setAllLineMeta.of({ metas }),
    })
    if (afterHeadDelete) emitNumberCoach(view)
    return true
  }
  // 行中回车：上半行继承原记号，下半行若是编号行就续上号（连号重算自动跟过来）
  const splitMeta = meta === LINE_NUMBER ? LINE_NUMBER : LINE_REFUSED
  metas.splice(index + 1, 0, splitMeta)
  view.dispatch({
    changes: { from: sel.head, insert: '\n' },
    selection: EditorSelection.cursor(sel.head + 1),
    effects: setAllLineMeta.of({ metas }),
  })
  if (afterHeadDelete) emitNumberCoach(view)
  return true
}

// 退格在行首。标题行退格 = 去掉 #（不并行）；编号不摘
export function deleteAt(view, forward, consecutiveBackspace = false) {
  const sel = view.state.selection.main
  if (!sel.empty) return false
  const line = view.state.doc.lineAt(sel.head)
  const index = line.number - 1
  const metas = view.state.field(lineStateField)
  const meta = metas[index] ?? LINE_NONE
  if (meta === LINE_HEADING && !forward && sel.head === line.from) {
    const next = metas.slice()
    next[index] = LINE_NONE
    view.dispatch({ effects: setAllLineMeta.of({ metas: next }) })
    return true
  }
  const armed =
    !forward &&
    sel.head === line.from &&
    meta !== LINE_HEADING &&
    (meta === LINE_NUMBER || (line.text.trim() === '' && meta !== LINE_REFUSED))
  editorCtx.headDeletePending = armed && !consecutiveBackspace
  if (!forward && line.number === 1 && sel.head === line.from) {
    if (armed) {
      editorCtx.headDeletePending = false
      if (!consecutiveBackspace) emitNumberCoach(view)
    }
    return true
  }
  if (sel.head === 0) return view.state.doc.lines <= 1 && view.state.doc.length === 0
  if (!forward && sel.head === line.from && line.number > 1) {
    const prev = view.state.doc.line(line.number - 1)
    view.dispatch({
      changes: { from: prev.to, to: line.from },
      ...(armed ? { annotations: armHeadDelete.of(true) } : {}),
    })
    return true
  }
  if (forward && sel.head === line.to && line.number < view.state.doc.lines) {
    view.dispatch({ changes: { from: sel.head, to: sel.head + 1 } })
    return true
  }
  return false
}

function coordAt(view, pos) {
  let rect = view.coordsAtPos(pos)
  if (!rect || rect.x == null) rect = view.coordsAtPos(pos, -1)
  if (!rect || rect.x == null) rect = view.coordsAtPos(pos, 1)
  return rect && rect.x != null ? rect : null
}

function visualX(view, pos) {
  const rect = coordAt(view, pos)
  if (rect) return rect.x
  const state = view.state
  if (pos < state.doc.length) {
    const next = coordAt(view, pos + 1)
    if (next) return next.x
  }
  if (pos > 0) {
    const prev = coordAt(view, pos - 1)
    if (prev) return prev.x
  }
  return null
}

function midSurrogate(state, pos) {
  const code = state.doc.sliceString(pos - 1, pos).charCodeAt(0)
  return code >= 0xd800 && code < 0xdc00
}

// 上下键按逻辑行走，落点在目标行的正文里逐位置量横坐标挑最近的
export function moveVertically(view, down, extend) {
  const state = view.state
  const sel = state.selection.main
  const line = state.doc.lineAt(sel.head)
  const targetNumber = line.number + (down ? 1 : -1)
  if (targetNumber < 1 || targetNumber > state.doc.lines) return true
  const target = state.doc.line(targetNumber)
  const start = target.from
  const x = visualX(view, sel.head)
  if (x == null) {
    view.dispatch({
      selection: extend ? EditorSelection.range(sel.anchor, start) : EditorSelection.cursor(start),
    })
    return true
  }
  let rowTop = null
  let rowLimit = Infinity
  let best = start
  let bestDist = Infinity
  for (let pos = start; pos <= target.to; pos++) {
    if (pos > start && midSurrogate(state, pos)) continue
    const rect = coordAt(view, pos)
    if (!rect) continue
    if (rowTop == null) {
      rowTop = rect.top
      rowLimit = rowTop + (rect.bottom - rect.top) * 0.5
    } else if (rect.top > rowLimit) {
      break
    }
    const dist = Math.abs(rect.x - x)
    if (dist < bestDist) {
      bestDist = dist
      best = pos
    }
  }
  view.dispatch({
    selection: extend ? EditorSelection.range(sel.anchor, best) : EditorSelection.cursor(best),
  })
  return true
}

export function handleKeydown(event, view) {
  // 组字中不插手；其余键交给 CM6 原生
  if (event.isComposing) return false
  if (event.ctrlKey || event.metaKey || event.altKey) return false
  const consecutiveBackspace = event.key === 'Backspace' && editorCtx.lastKeyWasBackspace
  editorCtx.lastKeyWasBackspace = event.key === 'Backspace'
  if (event.key !== 'Enter') {
    editorCtx.headDeletePending = false
  }
  if (event.key === 'Home' && !event.shiftKey) {
    const line = view.state.doc.lineAt(view.state.selection.main.head)
    view.dispatch({ selection: EditorSelection.cursor(line.from) })
    return true
  }
  if (event.key === 'ArrowLeft') {
    const sel = view.state.selection.main
    const line = view.state.doc.lineAt(sel.head)
    if (sel.head === line.from) {
      if (line.number > 1) {
        const prev = view.state.doc.line(line.number - 1)
        view.dispatch({
          selection: event.shiftKey
            ? EditorSelection.range(sel.anchor, prev.to)
            : EditorSelection.cursor(prev.to),
        })
      }
      return true
    }
  }
  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    return moveVertically(view, event.key === 'ArrowDown', event.shiftKey)
  }
  if (event.key === 'Enter') return enterAt(view)
  if (event.key === ' ' || event.key === '#') {
    const index = lineHeadIndex(view)
    if (index < 0) return false
    if (event.key === '#') {
      toggleHeadingAt(view, index)
      return true
    }
    // 记号和正文之间紧跟的空格本就是间隔，不能触发编号切换
    const meta = lineMetaOf(view.state, index)
    const text = view.state.doc.line(index + 1).text
    if (!text.trim() && (meta === LINE_NUMBER || meta === LINE_HEADING)) return true
    toggleLineAt(view, index)
    return true
  }
  if (event.key === 'Backspace') return deleteAt(view, false, consecutiveBackspace)
  if (event.key === 'Delete') return deleteAt(view, true)
  return false
}
