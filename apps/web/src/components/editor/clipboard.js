// 复制 / 剪切 / 粘贴（存储口径拼装）
import { editorCtx, pastedFromClipboard } from './context'
import {
  LINE_NONE,
  LINE_NUMBER,
  LINE_HEADING,
  lineInfo,
  lineMetaOf,
  lineStateField,
  setLineMeta,
  NUMBER_PREFIX,
} from './lineState'
import { smartPaste } from '@/utils/homeworkPaste'
import { HEADING_PREFIX } from '@/utils/homeworkReserve'
import { isHeadingLine } from '@/utils/homeworkText'

// 复制出去的文本按存储口径拼：从行首选起带记号，从行中间选起只带可见正文
export function clipboardFromSelection(event, view, cutting) {
  const sel = view.state.selection.main
  if (sel.empty) return false
  const state = view.state
  const info = lineInfo(state)
  const fromB = Math.min(sel.anchor, sel.head)
  const toB = Math.max(sel.anchor, sel.head)
  const firstIdx = state.doc.lineAt(fromB).number - 1
  const lastIdx = state.doc.lineAt(toB).number - 1
  const segments = []
  for (let i = firstIdx; i <= lastIdx; i++) {
    const lineNum = i + 1
    const lineFrom = state.doc.line(lineNum).from
    const lineTo = state.doc.line(lineNum).to
    const prefix = info.storageLines[i].length - info.bodies[i].length
    const segFrom = i === firstIdx ? fromB : lineFrom
    const segTo = i === lastIdx ? toB : lineTo
    const fromOff = segFrom === lineFrom ? 0 : prefix + (segFrom - lineFrom)
    const toOff = segTo === lineTo ? info.storageLines[i].length : prefix + (segTo - lineFrom)
    segments.push(info.storageLines[i].slice(fromOff, toOff))
  }
  const text = segments.join('\n')
  event.clipboardData?.setData('text/plain', text)
  event.preventDefault()
  if (cutting && !state.readOnly) {
    view.dispatch(state.replaceSelection(''))
  }
  return true
}

// 粘贴：像标题的行转小标题，「N. 条目」的转编号行
export function pasteText(text) {
  const view = editorCtx.view
  if (!view || text == null || text === '') return false
  const sel = view.state.selection.main
  const line = view.state.doc.lineAt(sel.head)
  const body = line.text
  const lineMeta = lineMetaOf(view.state, line.number - 1)
  const atNonEmptyHead = sel.empty && sel.head === line.from && body.trim() !== ''
  const appending = sel.empty && sel.head === line.to
  const before = appending ? body.trim() : ''
  const numbered = appending && lineMeta === LINE_NUMBER
  const next = atNonEmptyHead ? String(text).replace(/\r\n?/g, '\n') : smartPaste(text, before)
  let insert = next
  if (appending) {
    if (before || numbered) insert = next.replace(/^#[ \t　]?/, '')
  }
  const insertLines = insert.split('\n')
  const insertMetas = []
  const cleanLines = []
  for (const raw of insertLines) {
    let bodyLine = raw
    let meta = LINE_NONE
    const mNum = NUMBER_PREFIX.exec(raw)
    if (mNum) {
      meta = LINE_NUMBER
      bodyLine = raw.slice(mNum[0].length)
    } else if (HEADING_PREFIX.exec(raw)) {
      meta = LINE_HEADING
      bodyLine = raw.replace(HEADING_PREFIX, '')
    }
    cleanLines.push(bodyLine)
    insertMetas.push(meta)
  }
  const bodyInsert = cleanLines.join('\n')
  const lo = Math.min(sel.anchor, sel.head)
  const atHead = lo === view.state.doc.lineAt(lo).from
  const hi = Math.max(sel.anchor, sel.head)
  const suffixEmpty = hi === view.state.doc.lineAt(hi).to
  const firstIndex = view.state.doc.lineAt(lo).number - 1
  const oldMetas = view.state.field(lineStateField)
  const S_old = firstIndex
  const E_old = view.state.doc.lineAt(Math.max(sel.anchor, sel.head)).number - 1
  const parts = bodyInsert.split('\n').length
  const metaEffects = []
  for (let i = 0; i < parts; i++) {
    let meta
    if (i === 0) {
      meta = atHead ? insertMetas[0] : (S_old < oldMetas.length ? oldMetas[S_old] : LINE_NONE)
    } else if (i === parts - 1) {
      meta = suffixEmpty ? insertMetas[parts - 1] : (E_old < oldMetas.length ? oldMetas[E_old] : LINE_NONE)
    } else {
      meta = insertMetas[i]
    }
    metaEffects.push(meta)
  }
  const insertedLine = firstIndex
  view.dispatch({
    ...view.state.replaceSelection(bodyInsert),
    effects: [setLineMeta.of({ fromLine: insertedLine, metas: metaEffects })],
    annotations: bodyInsert.includes('\n') ? pastedFromClipboard.of(true) : undefined,
  })
  // 首行整理成 # 行了：报给面板挂提示
  if (isHeadingLine(insert.split('\n')[0])) {
    const at = view.state.doc.lineAt(sel.from)
    if (at.from === sel.from) editorCtx.emit?.('coach', { type: 'paste', line: at.number - 1 })
  }
  return true
}

export function pasteFromClipboardEvent(event) {
  const text = event.clipboardData?.getData('text/plain')
  return text ? pasteText(text) : false
}
