// 空行 ↔ 有字的对账、手敲记号的领养、更新收尾
import {
  LINE_NONE,
  LINE_NUMBER,
  LINE_HEADING,
  lineStateField,
  setAllLineMeta,
  setLineMeta,
  joinedValue,
  storageOffset,
  NUMBER_PREFIX,
} from './lineState'
import { HEADING_PREFIX } from '@/utils/homeworkReserve'
import { editorCtx, armHeadDelete, adopting, fromOutside } from './context'

// 「空行输入了字就补号」「正文删光了就摘号」
export function settleBlanks(oldDoc, changes) {
  const view = editorCtx.view
  const doc = view.state.doc
  const metas = view.state.field(lineStateField)
  const inv = changes.invert(oldDoc)
  const edits = []
  for (let i = 1; i <= doc.lines; i++) {
    const line = doc.line(i)
    const from = line.from
    const probe = inv.mapPos(from, -1)
    if (changes.mapPos(probe, -1) !== from) continue
    const oldLine = oldDoc.lineAt(probe)
    const wasBlank = oldLine.text.trim() === ''
    const nowBlank = line.text.trim() === ''
    const meta = metas[i - 1] ?? LINE_NONE
    let next = meta
    if (!nowBlank && wasBlank && meta === LINE_NONE) next = LINE_NUMBER
    else if (nowBlank && meta === LINE_NUMBER) next = LINE_NONE
    if (next !== meta) edits.push({ fromLine: i - 1, metas: [next] })
  }
  if (edits.length) view.dispatch({ effects: edits.map((e) => setLineMeta.of(e)) })
}

// 用户手敲了「1. 」或「# 」：把前缀从正文里拿掉、给这一行挂上记号
export function adoptTypedMarkers() {
  const view = editorCtx.view
  const state = view.state
  const doc = state.doc
  const metas = state.field(lineStateField)
  const removals = []
  const nextMetas = metas.slice()
  let changed = false
  for (let i = 1; i <= doc.lines; i++) {
    const line = doc.line(i)
    const meta = metas[i - 1] ?? LINE_NONE
    if (meta === LINE_HEADING) continue
    const text = line.text
    const mNum = NUMBER_PREFIX.exec(text)
    if (mNum) {
      removals.push({ from: line.from, to: line.from + mNum[0].length })
      nextMetas[i - 1] = LINE_NUMBER
      changed = true
      continue
    }
    if (meta !== LINE_NONE) continue
    const mHead = HEADING_PREFIX.exec(text)
    if (mHead) {
      removals.push({ from: line.from, to: line.from + mHead[0].length })
      nextMetas[i - 1] = LINE_HEADING
      changed = true
    }
  }
  if (!changed) return
  const selection = state.selection.map(state.changes(removals))
  view.dispatch({
    changes: removals,
    selection,
    effects: setAllLineMeta.of({ metas: nextMetas }),
    annotations: adopting.of(true),
  })
}

function settleBlanksFromUpdate(update) {
  settleBlanks(update.startState.doc, update.changes)
}

// 组字结束后补一次收尾
export function flushCompositionSettle() {
  const view = editorCtx.view
  if (!view || editorCtx.composingDoc === null || view.composing) return
  const oldDoc = editorCtx.composingDoc
  editorCtx.composingDoc = null
  editorCtx.compositionStartEmptyLine = -1
  let changes = null
  for (const u of editorCtx.composingUpdates) {
    changes = changes ? changes.compose(u.changes) : u.changes
  }
  editorCtx.composingUpdates = []
  if (changes) settleBlanks(oldDoc, changes)
  adoptTypedMarkers()
}

export function selectionPayload() {
  const view = editorCtx.view
  if (!view) return { anchor: 0, head: 0, from: 0, to: 0, empty: true }
  const main = view.state.selection.main
  const anchor = storageOffset(view.state, main.anchor)
  const head = storageOffset(view.state, main.head)
  return {
    anchor,
    head,
    from: Math.min(anchor, head),
    to: Math.max(anchor, head),
    empty: main.empty,
  }
}

export function handleUpdate(update) {
  const view = update.view
  const txs = update.transactions
  if (
    editorCtx.headDeletePending &&
    txs &&
    txs.length > 0 &&
    !txs.some((tr) => tr.annotation(armHeadDelete))
  ) {
    editorCtx.headDeletePending = false
  }
  if (update.view.composing) {
    editorCtx.composingUpdates.push(update)
    if (editorCtx.composingDoc === null) {
      editorCtx.composingDoc = update.startState.doc.toString()
      const caret = view.state.doc.lineAt(view.state.selection.main.head)
      editorCtx.compositionStartEmptyLine = caret.text.trim() === '' ? caret.number - 1 : -1
    }
  } else if (editorCtx.composingDoc !== null) {
    flushCompositionSettle()
  } else if (
    update.docChanged &&
    !update.transactions.some((tr) => tr.annotation(fromOutside)) &&
    !update.transactions.some((tr) => tr.annotation(adopting))
  ) {
    settleBlanksFromUpdate(update)
    adoptTypedMarkers()
  }
  const value = joinedValue(view.state)
  if (value !== editorCtx.lastEmitted) {
    editorCtx.lastEmitted = value
    editorCtx.emit?.('update:modelValue', value)
  }
  if (update.selectionSet) editorCtx.emit?.('selection-change', selectionPayload())
}
