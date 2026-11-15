// 行记号的切换（点编号栏 / # 键 / 多行选区）
import { EditorSelection } from '@codemirror/state'
import { LINE_NONE, LINE_NUMBER, LINE_HEADING, LINE_REFUSED, lineInfo, lineStateField, setAllLineMeta } from './lineState'

export function toggleHeadingAt(view, index) {
  const state = view.state
  const metas = state.field(lineStateField).slice()
  const meta = metas[index] ?? LINE_NONE
  metas[index] = meta === LINE_HEADING ? LINE_NONE : LINE_HEADING
  view.dispatch({ effects: setAllLineMeta.of({ metas }) })
}

// 多行选区里任意行的切换：选区内所有非空、非 # 的行改成同一个状态
export function toggleRangeAt(view, index) {
  const state = view.state
  const sel = state.selection.main
  const first = state.doc.lineAt(Math.min(sel.anchor, sel.head)).number - 1
  const last = state.doc.lineAt(Math.max(sel.anchor, sel.head)).number - 1
  const metas = state.field(lineStateField).slice()
  const { bodies } = lineInfo(state)
  const targetMeta = metas[index] ?? LINE_NONE
  const direction = targetMeta === LINE_NUMBER ? LINE_NONE : LINE_NUMBER
  for (let i = first; i <= last; i++) {
    if ((metas[i] ?? LINE_NONE) === LINE_HEADING) continue
    if (!bodies[i].trim()) continue
    metas[i] = direction
  }
  view.dispatch({ effects: setAllLineMeta.of({ metas }) })
}

export function toggleLineAt(view, index) {
  const state = view.state
  const sel = state.selection.main
  const fromLine = !sel.empty ? state.doc.lineAt(Math.min(sel.anchor, sel.head)).number : -1
  const toLine = !sel.empty ? state.doc.lineAt(Math.max(sel.anchor, sel.head)).number : -1
  if (fromLine !== toLine) return toggleRangeAt(view, index)
  const line = state.doc.line(index + 1)
  const { bodies } = lineInfo(state)
  const text = bodies[index]
  const metas = state.field(lineStateField).slice()
  const meta = metas[index] ?? LINE_NONE
  if (meta === LINE_HEADING) {
    metas[index] = LINE_NONE
    view.dispatch({ effects: setAllLineMeta.of({ metas }) })
    return
  }
  if (!text.trim()) {
    const onCursor = sel.empty && sel.head >= line.from && sel.head <= line.to
    if (onCursor) {
      metas[index] = meta === LINE_REFUSED ? LINE_NONE : LINE_REFUSED
    } else {
      // 光标搬过去，顺手撤掉「不要编号」
      metas[index] = LINE_NONE
      view.dispatch({
        selection: EditorSelection.cursor(line.from),
        effects: setAllLineMeta.of({ metas }),
      })
      view.focus()
      return
    }
    view.dispatch({ effects: setAllLineMeta.of({ metas }) })
    return
  }
  if (meta === LINE_NUMBER) {
    metas[index] = LINE_REFUSED
  } else {
    metas[index] = LINE_NUMBER
  }
  view.dispatch({ effects: setAllLineMeta.of({ metas }) })
}
