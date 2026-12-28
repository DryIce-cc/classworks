// 空行 ↔ 有字的对账、手敲记号的领养、更新收尾
import { Transaction } from '@codemirror/state'
import {
  LINE_NONE,
  LINE_NUMBER,
  LINE_HEADING,
  lineMetaOf,
  lineStateField,
  setAllLineMeta,
  setLineMeta,
  joinedValue,
  storageOffset,
  NUMBER_PREFIX,
} from './lineState'
import { HEADING_PREFIX } from '@/utils/homeworkReserve'
import { armHeadDelete, adopting, fromOutside } from './context'

// 「空行输入了字就补号」「正文删光了就摘号」
export function settleBlanks(ctx, oldDoc, changes) {
  const view = ctx.view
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
  if (edits.length) {
    view.dispatch({
      effects: edits.map((edit) => setLineMeta.of(edit)),
      annotations: Transaction.addToHistory.of(false),
    })
  }
}

// 用户手敲了「1. 」或「# 」：把前缀从正文里拿掉、给这一行挂上记号
export function adoptTypedMarkers(ctx) {
  const view = ctx.view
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

function settleBlanksFromUpdate(ctx, update) {
  settleBlanks(ctx, update.startState.doc, update.changes)
}

function keepTrailingBlankLine(view) {
  const { state } = view
  const last = state.doc.line(state.doc.lines)
  if (!last.text.trim() && lineMetaOf(state, last.number - 1) !== LINE_HEADING) return
  view.dispatch({
    changes: { from: last.to, insert: '\n' },
    effects: setLineMeta.of({ fromLine: last.number, metas: [LINE_NONE] }),
    annotations: [fromOutside.of(true), Transaction.addToHistory.of(false)],
  })
}

// 组字结束后补一次收尾
export function flushCompositionSettle(ctx) {
  const view = ctx.view
  if (!view || ctx.composingDoc === null || view.composing) return
  const oldDoc = ctx.composingDoc
  ctx.composingDoc = null
  ctx.compositionStartEmptyLine = -1
  let changes = null
  for (const u of ctx.composingUpdates) {
    changes = changes ? changes.compose(u.changes) : u.changes
  }
  ctx.composingUpdates = []
  if (changes) settleBlanks(ctx, oldDoc, changes)
  adoptTypedMarkers(ctx)
  keepTrailingBlankLine(view)
}

export function selectionPayload(ctx) {
  const view = ctx.view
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

export function handleUpdate(ctx, update) {
  const view = update.view
  const txs = update.transactions
  if (
    ctx.headDeletePending &&
    txs &&
    txs.length > 0 &&
    !txs.some((tr) => tr.annotation(armHeadDelete))
  ) {
    ctx.headDeletePending = false
  }
  if (update.view.composing) {
    ctx.composingUpdates.push(update)
    if (ctx.composingDoc === null) {
      // 存 Text 原样：收尾对账要按行查旧文档（lineAt / invert 都认 Text），存字符串会抛错中断最终提交的同步
      ctx.composingDoc = update.startState.doc
    }
  } else if (ctx.composingDoc !== null) {
    if (update.docChanged) ctx.composingUpdates.push(update)
    flushCompositionSettle(ctx)
  } else if (
    update.docChanged &&
    !update.transactions.some((tr) => tr.isUserEvent('undo') || tr.isUserEvent('redo')) &&
    !update.transactions.some((tr) => tr.annotation(fromOutside)) &&
    !update.transactions.some((tr) => tr.annotation(adopting))
  ) {
    settleBlanksFromUpdate(ctx, update)
    adoptTypedMarkers(ctx)
  }
  if (!view.composing && (update.docChanged ||
    update.startState.field(lineStateField) !== update.state.field(lineStateField))) {
    keepTrailingBlankLine(view)
  }
  const value = joinedValue(view.state)
  if (value !== ctx.lastEmitted) {
    ctx.lastEmitted = value
    ctx.emit?.('update:modelValue', value)
  }
  if (update.selectionSet) ctx.emit?.('selection-change', selectionPayload(ctx))
}
