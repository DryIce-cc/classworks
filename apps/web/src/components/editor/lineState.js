// 每行的记号状态 + 正文/存储口径的坐标换算
import { StateEffect, StateField } from '@codemirror/state'
import { splitContent } from '@/utils/homeworkList'
import { isHeadingLine } from '@/utils/homeworkText'

export const LINE_NONE = 0
// 手敲的「N. 」前缀（可无空格），领养/拆分共用
export const NUMBER_PREFIX = /^(\d+)\.(?!\d)[ 　]?/
export const LINE_NUMBER = 1
export const LINE_HEADING = 2
export const LINE_REFUSED = 3

export const setAllLineMeta = StateEffect.define() // { metas } 整篇换
export const setLineMeta = StateEffect.define() // { fromLine, metas } 覆盖从 fromLine 起的若干行
const restoreLineMeta = StateEffect.define()

// 劈行时第一半继承原行，后面的行一律 REFUSED
function mapLineMetas(metas, tr) {
  const startDoc = tr.startState.doc
  let cur = startDoc.toString().split('\n')
  let m = metas.slice()
  let shift = 0
  tr.changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
    const f = fromA + shift
    const len = toA - fromA
    const lineStarts = []
    {
      let p = 0
      for (const l of cur) {
        lineStarts.push(p)
        p += l.length + 1
      }
    }
    let firstLine = cur.length - 1
    for (let i = 0; i < cur.length; i++) {
      if (f <= lineStarts[i] + cur[i].length) {
        firstLine = i
        break
      }
    }
    let lastLine = cur.length - 1
    for (let i = firstLine; i < cur.length; i++) {
      if (f + len <= lineStarts[i] + cur[i].length) {
        lastLine = i
        break
      }
    }
    const fOff = f - lineStarts[firstLine]
    const tOff = f + len - lineStarts[lastLine]
    const prefixPart = cur[firstLine].slice(0, fOff)
    const suffixPart = cur[lastLine].slice(tOff)
    const parts = inserted.toString().split('\n')
    const replacement = parts.map((p, i) =>
      i === 0 ? prefixPart + p : i === parts.length - 1 ? p + suffixPart : p,
    )
    const firstMeta = m[firstLine] ?? LINE_NONE
    const replacementMetas = replacement.map((_, i) => (i === 0 ? firstMeta : LINE_REFUSED))
    cur.splice(firstLine, lastLine - firstLine + 1, ...replacement)
    m.splice(firstLine, lastLine - firstLine + 1, ...replacementMetas)
    shift += inserted.length - len
  })
  return m
}

export const lineStateField = StateField.define({
  create: () => [],
  update(value, tr) {
    let metas = value
    if (tr.docChanged) metas = mapLineMetas(metas, tr)
    for (const e of tr.effects) {
      if (e.is(setLineMeta)) {
        const { fromLine, metas: part } = e.value
        if (fromLine < 0 || fromLine >= tr.state.doc.lines) continue
        metas = metas.slice()
        for (let i = 0; i < part.length; i++) {
          if (fromLine + i >= tr.state.doc.lines) break
          metas[fromLine + i] = part[i]
        }
      } else if (e.is(setAllLineMeta)) {
        if (e.value.metas.length === tr.state.doc.lines) metas = e.value.metas.slice()
      } else if (e.is(restoreLineMeta)) {
        // 自动补在末尾的空行不进历史，恢复其余行在本次编辑之前的记号。
        metas = e.value.slice(0, tr.newDoc.lines)
        while (metas.length < tr.newDoc.lines) metas.push(LINE_NONE)
      }
    }
    return metas
  },
})

export function invertLineMeta(tr) {
  const before = tr.startState.field(lineStateField)
  if (!tr.docChanged && before === tr.state.field(lineStateField)) return []
  return [restoreLineMeta.of(before)]
}

export function lineMetaOf(state, index) {
  return state.field(lineStateField)[index] ?? LINE_NONE
}

// 每一节从上到下连号：空行和小标题断节
export function computeNumbers(bodies, metas) {
  const numbers = new Array(bodies.length).fill(0)
  let i = 0
  while (i < bodies.length) {
    if ((metas[i] ?? LINE_NONE) === LINE_HEADING || !bodies[i].trim()) {
      i++
      continue
    }
    let seq = 0
    while (i < bodies.length) {
      const meta = metas[i] ?? LINE_NONE
      if (meta === LINE_HEADING || !bodies[i].trim()) break
      if (meta === LINE_NUMBER) {
        seq++
        numbers[i] = seq
      }
      i++
    }
  }
  return numbers
}

// 拆一遍供多处用，按 doc 引用缓存
let infoDoc = null
let infoMetas = null
let info = null
export function lineInfo(state) {
  const metas = state.field(lineStateField)
  if (infoDoc !== state.doc || infoMetas !== metas) {
    infoDoc = state.doc
    infoMetas = metas
    const doc = state.doc
    const bodies = []
    for (let i = 1; i <= doc.lines; i++) bodies.push(doc.line(i).text)
    const numbers = computeNumbers(bodies, metas)
    const storageLines = bodies.map((body, i) => {
      const meta = metas[i] ?? LINE_NONE
      // 空标题只有一个存储记号「#」，不作为内容展示或保存。
      if (meta === LINE_HEADING) return body ? `# ${body}` : ''
      if (meta === LINE_NUMBER && numbers[i] > 0) return `${numbers[i]}. ${body}`
      return body
    })
    info = { bodies, metas, numbers, storageLines }
  }
  return info
}

// 存盘/上板用的整份文本
export function joinedValue(state) {
  return lineInfo(state).storageLines.join('\n')
}

export function storageOffset(state, pos) {
  const { storageLines, bodies } = lineInfo(state)
  const line = state.doc.lineAt(pos)
  const index = line.number - 1
  let offset = 0
  for (let i = 0; i < index; i++) offset += storageLines[i].length + 1
  const prefix = storageLines[index].length - bodies[index].length
  return offset + prefix + (pos - line.from)
}

export function bodyOffset(state, storagePos) {
  const { storageLines, bodies } = lineInfo(state)
  let rest = Math.max(0, storagePos)
  for (let i = 0; i < storageLines.length; i++) {
    const lineLen = storageLines[i].length
    const line = state.doc.line(i + 1)
    if (rest <= lineLen || i === storageLines.length - 1) {
      const prefix = lineLen - bodies[i].length
      const col = Math.max(0, rest - prefix)
      return Math.min(line.from + col, line.to)
    }
    rest -= lineLen + 1
  }
  return state.doc.length
}

// 存储文本 → 正文 + 记号表
export function parseStorage(text) {
  const content = String(text ?? '').replace(/\r\n?/g, '\n')
  const map = splitContent(content)
  const metas = new Array(map.lines.length).fill(LINE_NONE)
  for (let i = 0; i < map.lines.length; i++) {
    if (map.numbers[i] > 0) metas[i] = LINE_NUMBER
    else if (isHeadingLine(map.texts[i])) metas[i] = LINE_HEADING
  }
  return { bodies: map.bodies, metas, doc: map.bodies.join('\n') }
}
