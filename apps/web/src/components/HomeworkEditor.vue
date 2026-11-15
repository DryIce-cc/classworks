<template>
  <!-- 编辑器的 doc 里只有用户看得见的字：编号和 # 这些「记号」都不在正文中，
       每行的记号状态（无 / 编号 / 小标题 / 不要编号）挂在 lineStateField 上。
       存盘、上板、上卡片时才按存储口径（「N. 正文」「# 标题」）拼回去；
       对外接口（selection、modelValue）一律按存储口径换算，外面那层不用知道内部长啥样 -->
  <div ref="host" class="hwe-root" />
</template>

<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  Annotation,
  EditorSelection,
  EditorState,
  Prec,
  StateEffect,
  StateField,
} from '@codemirror/state'
import { Decoration, EditorView, GutterMarker, ViewPlugin, gutter, keymap } from '@codemirror/view'
import { defaultKeymap, deleteCharBackward, history, historyKeymap } from '@codemirror/commands'
import { splitContent } from '@/utils/homeworkList'
import { smartPaste } from '@/utils/homeworkPaste'
import { isHeadingLine } from '@/utils/homeworkText'
import { HEADING_PREFIX, parseHeadingLine } from '@/utils/homeworkReserve'
import { toDateString } from '@/utils/date'
import { FUTURE_DAY } from '@/utils/storageKeys'
import { otherDayRuns } from '@/utils/otherDayRuns'

const props = defineProps({
  // 存储文本。行首「N. 」编号、「#」小标题记号都在里面，怎么解析完全照
  // homeworkList / homeworkReserve 的既有口径，编辑框这边不另立一套
  modelValue: { type: String, default: '' },
  // 正在编辑的是哪一天（YYYYMMDD）。黄线判断用：这一行归非今天的作业就刷线。
  // 不传就当「正在编辑今天」
  ownDate: { type: String, default: '' },
})
const emit = defineEmits(['update:modelValue', 'selection-change', 'coach'])

// ===== 共享状态 =====

const host = ref(null)
let view = null
let lastEmitted = ''

// ===== 每行的记号状态 =====

// 一行的记号：NONE 普通 / NUMBER 编号（具体数值不存，序号是位置推出来的）/
// HEADING 小标题 / REFUSED 用户明说这行不编号（空行上的「点一下」）
const LINE_NONE = 0
const LINE_NUMBER = 1
const LINE_HEADING = 2
const LINE_REFUSED = 3

// 下面两个 effect：一个是「改动传播出来的整篇记号表」，一个是「局部覆盖几行」
const setAllLineMeta = StateEffect.define() // { metas } 整篇换（载入、setValue 用）
const setLineMeta = StateEffect.define() // { fromLine, metas } 覆盖从 fromLine 起的若干行

// 劈行时两半的记号：第一半继承原行，后面的行一律 REFUSED（劈出来的下半截不是新的一条，
// 敲上字也不补）。整块插入的行也是 REFUSED，粘贴那种口径自己会覆盖一遍
function mapLineMetas(metas, tr) {
  const startDoc = tr.startState.doc
  // 当前文本和 metas 平行维护，逐个 change 往前挪；正文极小（几 KB），整条切开重拼也没什么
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

const lineStateField = StateField.define({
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
      }
    }
    return metas
  },
})

function lineMetaOf(state, index) {
  return state.field(lineStateField)[index] ?? LINE_NONE
}

// ===== 正文拆解：每行的可见正文、编号、存储行 =====

// 每一节从上到下连号：空行和小标题断节；没挂 NUMBER / 挂了但行是空的都不占号
function computeNumbers(bodies, metas) {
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

// lineInfo(state)：拆一遍给好几个地方用，按 doc 引用缓存（选区抖动不重算）
let infoDoc = null
let infoMetas = null
let info = null
function lineInfo(state) {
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
      if (meta === LINE_HEADING) return body ? `# ${body}` : '#'
      if (meta === LINE_NUMBER && numbers[i] > 0) return `${numbers[i]}. ${body}`
      return body
    })
    info = { bodies, metas, numbers, storageLines }
  }
  return info
}

// 存盘/上板用的整份文本
function joinedValue(state) {
  return lineInfo(state).storageLines.join('\n')
}

// ===== 坐标：正文里的位置 ↔ 存储正文里的位置 =====

// 正文里的位置 → 存储正文里的位置（光标、选区一律按这个报给外面）
function storageOffset(state, pos) {
  const { storageLines } = lineInfo(state)
  const line = state.doc.lineAt(pos)
  const index = line.number - 1
  let offset = 0
  for (let i = 0; i < index; i++) offset += storageLines[i].length + 1
  const prefix = storageLines[index].length - lineInfo(state).bodies[index].length
  return offset + prefix + (pos - line.from)
}

// 存储正文里的位置 → 正文里的位置（外面传进来的范围、光标都是这个口径）
function bodyOffset(state, storagePos) {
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
function parseStorage(text) {
  const content = String(text ?? '').replace(/\r\n?/g, '\n')
  const map = splitContent(content)
  const metas = new Array(map.lines.length).fill(LINE_NONE)
  for (let i = 0; i < map.lines.length; i++) {
    if (map.numbers[i] > 0) metas[i] = LINE_NUMBER
    else if (isHeadingLine(map.texts[i])) metas[i] = LINE_HEADING
  }
  return { bodies: map.bodies, metas, doc: map.bodies.join('\n') }
}

// ===== 收尾：空行 ↔ 有字的账 =====

// 「空行输入了字就补号」「正文删光了就摘号」。改动前后的行一一对得上
// （新劈出来的行、整块插入的行对不上，它们的记号在劈/贴的时候就定终身了）
function settleBlanks(oldDoc, changes) {
  const state = view.state
  const doc = state.doc
  const metas = state.field(lineStateField)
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

// 用户手敲了「1. 」或「# 」：正文里不该留着这些记号字符，
// 把这段前缀从正文里拿掉、给这一行挂上对应记号（粘贴走另一条路，它按自己的口径转）
function adoptTypedMarkers() {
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
    const mNum = /^(\d+)\.(?!\d)[ 　]?/.exec(text)
    if (mNum) {
      // 「N. 」前缀留在正文里会和编号栏画的号叠成两层：摘成编号记号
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
  // 位置映射：删掉的前缀在行首，光标整体前移即可（正文极小，复用 CM 的映射最稳）
  const selection = state.selection.map(state.changes(removals))
  view.dispatch({
    changes: removals,
    selection,
    effects: setAllLineMeta.of({ metas: nextMetas }),
    annotations: adopting.of(true),
  })
}


// ===== 装饰：行内着色、空行分割线 =====

class CellMarker extends GutterMarker {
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

// 小标题里的日子词刷黄、标题名换色（日子词和「的」刷黄，剩下的标题名换色），
// 普通正文不上色。
// 空行上的分割线：展示卡里「这一段到此为止」断在空行上；连续空行只画第一行，
// 篇首篇尾不画；光标停在这一行 / 选区盖住这一行时不画（纯 UI）
function buildDecorations(state) {
  const marks = []
  const { bodies, storageLines, metas } = lineInfo(state)
  // 小标题行：日子词刷黄，标题名换色（正文里没有隐藏记号字符了，坐标就是正文坐标）
  for (let i = 0; i < bodies.length; i++) {
    if ((metas[i] ?? LINE_NONE) !== LINE_HEADING) continue
    const line = state.doc.line(i + 1)
    const parsed = parseHeadingLine(storageLines[i])
    if (!parsed) continue
    // 正文里标题名一定是用户写的：不升「自动加的」那档黄，都按用户写的走
    const dayLen = parsed.day.length
    if (dayLen) marks.push(DAY_MARK.range(line.from, line.from + dayLen))
    const restStart = dayLen + parsed.gap.length
    if (restStart < line.to - line.from) marks.push(HEAD_MARK.range(line.from + restStart, line.to))
  }
  // 连续空行只在第一行摆线；光标停在/选区盖住这一行就不摆
  const doc = state.doc
  const lines = []
  for (let i = 1; i <= doc.lines; i++) lines.push(doc.line(i))
  // some() 传进来的第一个参数是元素本身，行号得用第二个参数取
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
    // 上方得有内容（否则是篇首）、下方得有内容（否则是篇尾）
    if (!lines.slice(0, start).some(hasContent)) continue
    if (!lines.slice(cursor).some(hasContent)) continue
    if (onLine(start) || inSelection(start)) continue
    marks.push(DIVIDER_LINE.range(lines[start].from))
  }
  return { decorations: Decoration.set(marks, true) }
}

// 标题里的日子词只可能是小标题行：行首不藏任何字符了，装饰只上色不隐藏
const decorationPlugin = ViewPlugin.fromClass(
  class {
    constructor(view) {
      this.sets = buildDecorations(view.state)
    }
    update(update) {
      if (update.docChanged || update.viewportChanged || update.selectionSet) {
        this.sets = buildDecorations(update.state)
      }
    }
  },
  { decorations: (value) => value.sets.decorations },
)

// ===== 黄线：非今天段落的覆盖条 =====

// 「非今天段落」的行范围。判地逻辑一律走 utils/otherDayRuns（和展示卡同一份口径）：
// 连续同归属日（含空行、# 标题行）连成一条，只有归属切换才断
function otherDayParagraphs(state) {
  const texts = lineInfo(state).storageLines
  const own = props.ownDate || toDateString(new Date())
  const today = toDateString(new Date())
  // 「未来」面板：所有未来段都刷黄，只有归属真正的「今天」那段不黄
  // （外面判地看的是今天，非本人日一律刷黄）
  const editDay = own === FUTURE_DAY ? today : own
  const selfDay = own === FUTURE_DAY ? FUTURE_DAY : undefined
  return otherDayRuns(texts, editDay, selfDay).map((run) => [run.from, run.to])
}

// 「非今天段落」的视口矩形。上下端都取文字实际最上下平面
function getOtherDayBlocks() {
  if (!view) return []
  const state = view.state
  const doc = state.doc
  const runs = otherDayParagraphs(state)
  return runs
    .map(([from, to]) => {
      const a = view.coordsAtPos(doc.line(from + 1).from)
      const b = view.coordsAtPos(doc.line(to + 1).to)
      if (!a || !b) return null
      return { top: a.top, bottom: b.bottom }
    })
    .filter(Boolean)
}

// ===== 左边的 gutter：每行一格 =====

// 虚拟序号的「假定用户在这一行敲字」效果：光标停在未编号的空行时，
// 把这一行当成填过一个字符（走整节编号推算），本节后续每一行都按
// 「真敲下去以后的连续号」显示——只影响编号栏，不动正文、不改存盘
// （展示卡预览先不动）
let ghostCacheState = null
let ghostCache = null
function ghostNumbers(state) {
  if (ghostCacheState === state) return ghostCache
  ghostCacheState = state
  const sel = state.selection.main
  if (!sel.empty || state.selection.ranges.length !== 1) {
    ghostCache = null
    return null
  }
  const i = state.doc.lineAt(sel.head).number - 1
  const { bodies, metas } = lineInfo(state)
  const text = bodies[i]
  const meta = metas[i] ?? LINE_NONE
  // 组字期间，原本是空的那一行还当它空行处理（里面躺着没提交的拼音字母）
  const composing = i === compositionStartEmptyLine && view !== null && view.composing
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

// 编号 / 暗点 / # / 虚拟序号都画在这里，编号不占正文一个字符
function cellFor(view, block) {
  const state = view.state
  const line = state.doc.lineAt(block.from)
  const index = line.number - 1
  const { bodies, numbers, metas } = lineInfo(state)
  const meta = metas[index] ?? LINE_NONE
  const text = bodies[index]
  const ghostNums = ghostNumbers(state)
  // 组字期间，原本是空的那一行还当它空行处理（里面躺着没提交的拼音字母）
  const isComposingEmpty = index === compositionStartEmptyLine && view.composing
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

// 空行上的虚拟序号：这一行写上字的话会编几号——按它所在节里前一个有编号的行 + 1
function nextGhostNumber(bodies, metas, index) {
  // 本节开始位置：往上找到空行/标题行之后的第一个正文行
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

// ===== 切换这一行的记号 =====

// 标题：行首按 # / 点编号栏，都在这里切换
function toggleHeadingAt(view, index) {
  const state = view.state
  const metas = state.field(lineStateField).slice()
  const meta = metas[index] ?? LINE_NONE
  metas[index] = meta === LINE_HEADING ? LINE_NONE : LINE_HEADING
  view.dispatch({ effects: setAllLineMeta.of({ metas }) })
}

// 多行选区里任意行的切换：选区内所有非空、非 # 的行改成同一个状态。
// 方向由被点那一行切换后的状态定（有号→全去掉，无号→全补齐）；空行、# 行不动
function toggleRangeAt(view, index) {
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

// 切换这一行的编号：
//   标题行   → 去掉 #
//   空行     → 光标这一行：切换「不要编号」；别的空行：把光标搬过去
//   正文行   → 挂上 / 摘掉编号
// 选区跨多行时改为统一切整段（见 toggleRangeAt）
function toggleLineAt(view, index) {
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
      // 「要」和「不要」之间切：编号栏显示虚拟序号 / 暗点两态
      metas[index] = meta === LINE_REFUSED ? LINE_NONE : LINE_REFUSED
    } else {
      // 光标搬过去（虚拟序号只画在光标那一行），顺手撤掉「不要编号」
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
    // 手动摘掉这行的编号：记一笔「不要编号」，清空时虚拟序号也不摆
    metas[index] = LINE_REFUSED
  } else {
    metas[index] = LINE_NUMBER
  }
  view.dispatch({ effects: setAllLineMeta.of({ metas }) })
}

// ===== 键盘语义 =====

// 光标在不在「行首」上（后面没选着字）。行首就是正文的第一个字符位置，
// 没有别处可停（正文里没有记号字符）
function lineHeadIndex(view) {
  const sel = view.state.selection.main
  if (!sel.empty) return -1
  const line = view.state.doc.lineAt(sel.head)
  return sel.head === line.from ? line.number - 1 : -1
}

// 提示：回车之后光标正好停在某一行的行首，就把「编号怎么切」这条报给面板
function emitNumberCoach() {
  const sel = view.state.selection.main
  const line = view.state.doc.lineAt(sel.head)
  if (sel.head !== line.from) return
  emit('coach', { type: 'number', line: line.number - 1 })
}

// 回车。行首回车 = 在这一行上面插一个空行（这就是「分段」）；别处回车 = 把这一行
// 劈成两半。新行不挂号：空行不算一条作业，编号栏上摆的是「写上字就是第几号」的
// 虚拟序号，真敲上字才把上一行的号接上来。
// 劈出来的下半截不是新的一条，标成「不要编号」，敲上字也不补
function enterAt(view) {
  const sel = view.state.selection.main
  if (!sel.empty) {
    // 劈出来的下半截由行记号映射顺手标成「不要编号」（见 mapLineMetas），
    // 这里直接换行即可
    view.dispatch(view.state.replaceSelection('\n'))
    return true
  }
  const line = view.state.doc.lineAt(sel.head)
  const index = line.number - 1
  const metas = view.state.field(lineStateField).slice()
  const meta = metas[index] ?? LINE_NONE
  // 上一次回格按在序号行行首上：这下车之后光标停在行首就该提示怎么切编号。
  // 只消费一次
  const afterHeadDelete = headDeletePending
  headDeletePending = false
  if (sel.head === line.from) {
    // 行首回车：这一行上面插一个空行（分段）。光标跟着这一行走，不动它的记号
    metas.splice(index, 0, LINE_NONE)
    view.dispatch({
      changes: { from: line.from, insert: '\n' },
      selection: EditorSelection.cursor(line.from + 1),
      effects: setAllLineMeta.of({ metas }),
    })
    if (afterHeadDelete) emitNumberCoach()
    return true
  }
  if (sel.head === line.to) {
    // 行末回车：新的一空行不挂号、不是任何记号
    metas.splice(index + 1, 0, LINE_NONE)
    view.dispatch({
      changes: { from: sel.head, insert: '\n' },
      selection: EditorSelection.cursor(sel.head + 1),
      effects: setAllLineMeta.of({ metas }),
    })
    if (afterHeadDelete) emitNumberCoach()
    return true
  }
  // 行中回车：劈成两半，下半截不挂号
  metas.splice(index + 1, 0, LINE_REFUSED)
  view.dispatch({
    changes: { from: sel.head, insert: '\n' },
    selection: EditorSelection.cursor(sel.head + 1),
    effects: setAllLineMeta.of({ metas }),
  })
  if (afterHeadDelete) emitNumberCoach()
  return true
}

// 「刚在序号行行首按过回格」这件事。回格摘不掉编号（那是设计如此：退格是删字，
// 不是改这一行要不要编号），用户按完往往会接着按回车；那时候补一条提示。
// 只记一个布尔：下一次回车（含小键盘「换行」按钮）消费掉，别的按键先把它清掉
let headDeletePending = false
// 连续按回格（上一次按键也是回格，含小键盘连按）时不再弹编号提示——
// 提示只留给单次回格的关键时刻
let lastKeyWasBackspace = false

// 退格在行首。这把键只额外认一件事：行首退格把这一行并到上一行。
// 小标题行在行首退格 = 去掉 #（不并行）。它不摘编号——用户按退格是想删东西，
// 不是想改这一行要不要编号，想要没编号的正文去点左栏那一格、或按空格
function deleteAt(view, forward, consecutiveBackspace = false) {
  const sel = view.state.selection.main
  if (!sel.empty) return false
  const line = view.state.doc.lineAt(sel.head)
  const index = line.number - 1
  const metas = view.state.field(lineStateField)
  const meta = metas[index] ?? LINE_NONE
  // 标题行：退格 = 去掉 #；删除键不动
  if (meta === LINE_HEADING && !forward && sel.head === line.from) {
    const next = metas.slice()
    next[index] = LINE_NONE
    view.dispatch({ effects: setAllLineMeta.of({ metas: next }) })
    return true
  }
  // 「序号行（有编号）/ 虚拟序号空行（没明说不要）」行首按了回格：记一笔，
  // 紧接着按回车时补一条「编号怎么切」的提示。删除键不作数。
  // 连续回格不算「那一笔」；不满足条件时把旧记录清掉
  const armed =
    !forward &&
    sel.head === line.from &&
    meta !== LINE_HEADING &&
    (meta === LINE_NUMBER ||
      (line.text.trim() === '' && meta !== LINE_REFUSED))
  headDeletePending = armed && !consecutiveBackspace
  // 首行行首按退格：吃掉这一下（没有可并的前一行）
  if (!forward && line.number === 1 && sel.head === line.from) {
    if (armed) {
      headDeletePending = false
      if (!consecutiveBackspace) emitNumberCoach()
    }
    return true
  }
  // 全文最开头按删除键：正文几乎是空的就吃掉这一下
  if (sel.head === 0) return view.state.doc.lines <= 1 && view.state.doc.length === 0
  // 退格在行首（非全文开头）：删掉前面的换行符，把这一行并到上一行后面
  if (!forward && sel.head === line.from && line.number > 1) {
    const prev = view.state.doc.line(line.number - 1)
    view.dispatch({
      changes: { from: prev.to, to: line.from },
      // 这一笔就是「回格并行」本身，标记留住提示记录；其余事务在 handleUpdate 里作废它
      ...(armed ? { annotations: armHeadDelete.of(true) } : {}),
    })
    return true
  }
  // 行末按删除键：删掉换行符，把下一行并上来（下一行的记号自动丢弃）
  if (forward && sel.head === line.to && line.number < view.state.doc.lines) {
    view.dispatch({ changes: { from: sel.head, to: sel.head + 1 } })
    return true
  }
  return false
}

// ===== 一行的记号怎么切（对外和对内用同一份坐标：一律存储口径） =====

// 「这一笔是触发提示记录的那次回格」的标记。别的事务一律把提示记录作废
const armHeadDelete = Annotation.define()
const adopting = Annotation.define()
const fromOutside = Annotation.define()
// 「这一笔是贴进来的，别当敲字补号」
const pastedFromClipboard = Annotation.define()

// 组字期间输入法把一次输入拆成好几笔事务，合攒起来一次性映射
let composingUpdates = []
let composingDoc = null
let compositionStartEmptyLine = -1

function selectionPayload() {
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

// 收尾：按更新前的旧文、更新后的新文，对「空行 ↔ 有字」的账
function settleBlanksFromUpdate(update) {
  const oldDoc = update.startState.doc
  settleBlanks(oldDoc, update.changes)
}

// 组字结束后补一次收尾。组字期间输入法把一次输入拆成好几笔事务，
// 这里先把攒下来的改动合成一整段，再和组字前的旧文做空行↔有字的对账
function flushCompositionSettle() {
  if (!view || composingDoc === null || view.composing) return
  const oldDoc = composingDoc
  composingDoc = null
  compositionStartEmptyLine = -1
  let changes = null
  for (const u of composingUpdates) {
    changes = changes ? changes.compose(u.changes) : u.changes
  }
  composingUpdates = []
  if (changes) settleBlanks(oldDoc, changes)
  adoptTypedMarkers()
}

function handleUpdate(update) {
  // 任何带 transactions 的 update 都是一次真实动作：
  // 其中没带 armHeadDelete 标记的一律作废提示记录
  const txs = update.transactions
  if (headDeletePending && txs && txs.length > 0 && !txs.some((tr) => tr.annotation(armHeadDelete))) {
    headDeletePending = false
  }
  if (update.view.composing) {
    composingUpdates.push(update)
    if (composingDoc === null) {
      composingDoc = update.startState.doc.toString()
      const caret = view.state.doc.lineAt(view.state.selection.main.head)
      compositionStartEmptyLine = caret.text.trim() === '' ? caret.number - 1 : -1
    }
  } else if (composingDoc !== null) {
    flushCompositionSettle()
  } else if (
    update.docChanged &&
    !update.transactions.some((tr) => tr.annotation(fromOutside)) &&
    !update.transactions.some((tr) => tr.annotation(adopting))
  ) {
    settleBlanksFromUpdate(update)
    adoptTypedMarkers()
  }
  // 嵌套 dispatch（补号、摘号、领养）在这里执行过：不能再用冻结的 update.state，
  // 它是这批事务结束时的快照，不含上面那些内部整理的结果
  const value = joinedValue(view.state)
  if (value !== lastEmitted) {
    lastEmitted = value
    emit('update:modelValue', value)
  }
  if (update.selectionSet) emit('selection-change', selectionPayload())
}

// ===== 复制 / 剪切 =====

// 复制出去的文本按存储口径拼（「1. 作业」「# 标题」）：从行首选起就带记号，
// 从行中间选起就只带可见正文——和「你能看到的」尽量一致
function clipboardFromSelection(event, view, cutting) {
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
    // 从行首开始选 → 带着这片记号一起复制；从行中间开始 → 只带选中的那段字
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

// ===== 粘贴 =====

// 剪贴板里那一段文字，先整理成正文该有的样子再进来：像标题的行转成小标题，
// 「N. 条目」的段落转成编号行，CRLF 和多余空格收拾掉（见 homeworkPaste）。
// 没有编号的不会凭空补号
function pasteText(text) {
  if (!view || text == null || text === '') return false
  const sel = view.state.selection.main
  // 光标停在行尾、这一行已有正文：这一笔是「追加到某一行后面」
  const line = view.state.doc.lineAt(sel.head)
  const body = line.text
  const lineMeta = lineMetaOf(view.state, line.number - 1)
  const atNonEmptyHead = sel.empty && sel.head === line.from && body.trim() !== ''
  const appending = sel.empty && sel.head === line.to
  const before = appending ? body.trim() : ''
  // 这一行挂着编号：追加上去的东西接在号后面
  const numbered = appending && lineMeta === LINE_NUMBER
  const next = atNonEmptyHead ? String(text).replace(/\r\n?/g, '\n') : smartPaste(text, before)
  let insert = next
  if (appending) {
    // 追加到已有正文、或挂着编号后面：头一行只是接着这一行往下写，
    // 剪贴板自带的 # 一并摘掉
    if (before || numbered) insert = next.replace(/^#[ \t　]?/, '')
  }
  // 插入之前先把「存储口径的记号」拆出来：# 行转成小标题记号，编号行转成编号记号
  const insertLines = insert.split('\n')
  const insertMetas = []
  const cleanLines = []
  for (const raw of insertLines) {
    let bodyLine = raw
    let meta = LINE_NONE
    const mNum = /^(\d+)\.(?!\d)[ 　]?/.exec(raw)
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
  // 第一段是不是顶在行首：顶在行首就说明原行的那一部分全部被换掉了，
  // 第一段的记号用贴进来的口径，不套原行
  const atHead = lo === view.state.doc.lineAt(lo).from
  const hi = Math.max(sel.anchor, sel.head)
  // 最后一段后面还有没有旧行尾巴：有的话，它归旧行管（记号跟旧行走）
  const suffixEmpty = hi === view.state.doc.lineAt(hi).to
  // 记下插入前后这段行号：第一行 = 插入内容起点所在行，跨行拆出来的部分算进去
  let firstIndex = view.state.doc.lineAt(lo).number - 1
  const oldMetas = view.state.field(lineStateField)
  const S_old = firstIndex
  const E_old = view.state.doc.lineAt(Math.max(sel.anchor, sel.head)).number - 1
  // 现拆现算这一笔的记号归属（对照 doc 改动后的行）
  const parts = bodyInsert.split('\n').length
  const metaEffects = []
  for (let i = 0; i < parts; i++) {
    let meta
    if (i === 0) {
      // 第一段：落在行首（原行不剩正文）就照贴进来的口径走，否则是旧行的延长
      meta = atHead ? insertMetas[0] : (S_old < oldMetas.length ? oldMetas[S_old] : LINE_NONE)
    } else if (i === parts - 1) {
      // 最后一段的尾巴连着旧行的后半：选区整到行尾就全算贴进来的，否则是旧行的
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
  // 智能粘贴把首行整理成 # 行了：报给面板，给这一行挂一条「作为小标题显示」的提示。
  // 只有首行真的落在行首才算
  if (isHeadingLine(insert.split('\n')[0])) {
    const at = view.state.doc.lineAt(sel.from)
    if (at.from === sel.from) emit('coach', { type: 'paste', line: at.number - 1 })
  }
  return true
}

// 原生 Ctrl+V / 右键粘贴走这一条，和外面那个粘贴按钮调的是同一个 pasteText
function pasteFromClipboardEvent(event) {
  const text = event.clipboardData?.getData('text/plain')
  return text ? pasteText(text) : false
}

// ===== 键盘拦截 =====

// 光标某一处几何。默认 assoc 量不出来的位置（正文行首也常如此）
// 换成贴左/贴右的偏置再量；还量不出才认输
function coordAt(view, pos) {
  let rect = view.coordsAtPos(pos)
  if (!rect || rect.x == null) rect = view.coordsAtPos(pos, -1)
  if (!rect || rect.x == null) rect = view.coordsAtPos(pos, 1)
  return rect && rect.x != null ? rect : null
}

// 光标某一处的横坐标。量不出就借旁边字的位置凑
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

// 别把光标丢进四字节字（emoji）两个半截的中间
function midSurrogate(state, pos) {
  const code = state.doc.sliceString(pos - 1, pos).charCodeAt(0)
  return code >= 0xd800 && code < 0xdc00
}

// 上下键自己接管。原生 moveVertically 拿光标处的横坐标去目标行找最近落点，
// 量不出坐标就等于没反应；这里按逻辑行走，落点在目标行的正文里逐位置量横坐标挑最近的
function moveVertically(view, down, extend) {
  const state = view.state
  const sel = state.selection.main
  const line = state.doc.lineAt(sel.head)
  const targetNumber = line.number + (down ? 1 : -1)
  // 顶边/底边没有去处：吃掉按键别交给原生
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
  // 目标行第一个能量出几何的位置当顶上那行的基准；折行第二行起不看——
  // 上下键的落点只该在目标行顶上那一行里挑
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

// 中文输入法组字中（event.isComposing）不插手；其余键交给 CM6 原生
function handleKeydown(event, view) {
  // 输入法组字中不插手：拼音不按 keydown 走，这些自定义键一个都不该在组字时生效。
  // 组字本身当普通输入处理（见 handleUpdate），只有「按键→动作」这一层让开
  if (event.isComposing) return false
  if (event.ctrlKey || event.metaKey || event.altKey) return false
  // 连续回格检测：先取「上一次按键也是回格」，再记录本次
  const consecutiveBackspace = event.key === 'Backspace' && lastKeyWasBackspace
  lastKeyWasBackspace = event.key === 'Backspace'
  // 回格之后没紧接着回车，这笔记录就作废
  if (event.key !== 'Enter') {
    headDeletePending = false
  }
  if (event.key === 'Home' && !event.shiftKey) {
    const line = view.state.doc.lineAt(view.state.selection.main.head)
    view.dispatch({ selection: EditorSelection.cursor(line.from) })
    return true
  }
  if (event.key === 'ArrowLeft') {
    const sel = view.state.selection.main
    const line = view.state.doc.lineAt(sel.head)
    // 光标压着行首：正文起点也是行首——这一下就该退到上一行末尾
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
    // 「1. 牛奶」的「1.」被采纳之后 / 小标题按了 # 之后，紧跟的空格本就是
    // 记号和正文之间的间隔——不能触发编号切换，吞掉它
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

// ===== CM 扩展 =====

onMounted(() => {
  const parsed = parseStorage(props.modelValue ?? '')
  view = new EditorView({
    state: EditorState.create({
      doc: parsed.doc,
      extensions: [
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        Prec.high(
          EditorView.domEventHandlers({
            // 组字一律不管：拼音不插事件、不参与 keydown；提交完再补一次收尾
            keydown: handleKeydown,
            compositionend: () => {
              setTimeout(flushCompositionSettle, 0)
            },
            paste: pasteFromClipboardEvent,
            copy: (event, view) => clipboardFromSelection(event, view, false),
            cut: (event, view) => clipboardFromSelection(event, view, true),
          }),
        ),
        EditorView.lineWrapping,
        decorationPlugin,
        gutter({
          class: 'hwe-gutter',
          lineMarker: (v, block) => cellFor(v, block),
          lineMarkerChange: (update) =>
            update.selectionSet ||
            update.docChanged ||
            update.startState.field(lineStateField) !== update.state.field(lineStateField),
          domEventHandlers: {
            mousedown: (v, block) => {
              const line = v.state.doc.lineAt(block.from)
              toggleLineAt(v, line.number - 1)
              return true
            },
          },
        }),
        lineStateField,
        EditorView.updateListener.of(handleUpdate),
      ],
    }),
    parent: host.value,
  })
  // 记号表跟正文对上：整篇换一遍（fromOutside，不触发收尾）
  view.dispatch({
    effects: setAllLineMeta.of({ metas: parsed.metas }),
    annotations: fromOutside.of(true),
  })
  lastEmitted = joinedValue(view.state)
})

onBeforeUnmount(() => {
  view?.destroy()
  view = null
})

// ===== 对外接口（坐标一律存储口径） =====

function focus() {
  view?.focus()
}

function getSelection() {
  return selectionPayload()
}

function setValue(text, range) {
  if (!view) return
  const next = text ?? ''
  const parsed = parseStorage(next)
  lastEmitted = next
  // 全文替换 + 记号表同一笔事务（fromOutside：不触发收尾、不回声）
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: parsed.doc },
    effects: setAllLineMeta.of({ metas: parsed.metas }),
    annotations: fromOutside.of(true),
  })
  if (range && Number.isInteger(range.anchor)) {
    const end = view.state.doc.length
    const clamp = (at) => {
      const body = bodyOffset(view.state, at)
      return Math.max(0, Math.min(body, end))
    }
    view.dispatch({
      selection: EditorSelection.single(
        clamp(range.anchor),
        Number.isInteger(range.head) ? clamp(range.head) : clamp(range.anchor),
      ),
    })
  }
  emit('update:modelValue', next)
}

// 只挪光标/选区，正文一个字都不动。坐标以存储口径进来，落到正文里的最终位置
function setCaret(at, to = at) {
  if (!view) return
  const end = view.state.doc.length
  const clamp = (v) => Math.max(0, Math.min(bodyOffset(view.state, v), end))
  view.dispatch({ selection: EditorSelection.single(clamp(at), clamp(to)) })
}

// ===== 小键盘入口 =====

// 小键盘上的回车／退格键走的入口：和键盘按键完全同一个语义
function keyEnter() {
  if (view) enterAt(view)
}

function keyBackspace() {
  if (!view) return
  // deleteAt 不想插手时会返回 false；按钮这条路没有后手，false 就等于什么都不做。
  // 所以这里自己把原生退格接上，两边才是同一个语义
  const consecutive = lastKeyWasBackspace
  lastKeyWasBackspace = true
  if (!deleteAt(view, false, consecutive)) deleteCharBackward(view)
}

// 第 index 行是不是被用户明说过「不要编号」
function isLineRefused(index) {
  if (!view) return false
  return lineMetaOf(view.state, index) === LINE_REFUSED
}

defineExpose({
  focus,
  setValue,
  getSelection,
  setCaret,
  keyEnter,
  keyBackspace,
  isLineRefused,
  pasteText,
  getCaretRect,
  getLineRect,
  getOtherDayBlocks,
})

// 光标所在行的行盒位置（视口坐标），外加点正文文字起始的左边线和行号栏左边线。
// 作业编辑对话框左边那支行指示箭头靠它对齐当前行
function getCaretRect() {
  if (!view) return null
  const coords = view.coordsAtPos(view.state.selection.main.head)
  if (!coords) return null
  const contentRect = view.contentDOM.getBoundingClientRect()
  const paddingLeft = parseFloat(getComputedStyle(view.contentDOM).paddingLeft) || 0
  const gutterEl = view.scrollDOM.querySelector('.cm-gutters')
  return {
    top: coords.top,
    bottom: coords.bottom,
    textLeft: contentRect.left + paddingLeft,
    gutterLeft: gutterEl ? gutterEl.getBoundingClientRect().left : contentRect.left,
  }
}

// 第 index 行第一行视觉行的上下沿（视口坐标）。行指示箭头指到某一行时用它：
// 要提示的那一行不一定是光标行（智能粘贴的 # 行常常在光标上面）
function getLineRect(index) {
  if (!view || index < 0 || index >= view.state.doc.lines) return null
  const line = view.state.doc.line(index + 1)
  const coords = view.coordsAtPos(line.from)
  if (!coords) return null
  const contentRect = view.contentDOM.getBoundingClientRect()
  const paddingLeft = parseFloat(getComputedStyle(view.contentDOM).paddingLeft) || 0
  const gutterEl = view.scrollDOM.querySelector('.cm-gutters')
  return {
    top: coords.top,
    bottom: coords.bottom,
    textLeft: contentRect.left + paddingLeft,
    gutterLeft: gutterEl ? gutterEl.getBoundingClientRect().left : contentRect.left,
  }
}

// ===== 模型值外部更新 =====

watch(
  () => props.modelValue,
  (value) => {
    if (!view) return
    const next = value ?? ''
    if (next === joinedValue(view.state)) return
    const parsed = parseStorage(next)
    lastEmitted = next
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: parsed.doc },
      effects: setAllLineMeta.of({ metas: parsed.metas }),
      annotations: fromOutside.of(true),
    })
  },
)

</script>

<style scoped>
.hwe-root {
  font-size: inherit;
  line-height: 1.5;
  /* 黄线覆盖层相对它定位 */
  position: relative;
}

.hwe-root :deep(.cm-editor) {
  background: transparent;
  font-family: inherit;
}

.hwe-root :deep(.cm-editor.cm-focused) {
  outline: none;
}

.hwe-root :deep(.cm-scroller) {
  font-family: inherit;
  line-height: inherit;
  overflow: auto;
}

.hwe-root :deep(.cm-content) {
  padding: 0 4px;
  caret-color: rgb(var(--v-theme-on-surface));
  /* 编辑框兜底高度。挂在 .cm-content 上而不是根元素上：正文短的时候下面那段
     空白要是编辑框自己的（点它 = 点编辑框，光标落到文末），悬在根元素上就
     成了一块「面板里的空白」，点一下等于点了外面，面板会关掉 */
  min-height: 8em;
}

.hwe-root :deep(.cm-line) {
  padding: 0;
  /* 每行都挂一个恒在的 ::after，空行预览线靠它的 opacity 淡入淡出 */
  position: relative;
}

/* 空行上预览「位置 = 展示卡里的分割线」：行高中线画一条淡线，纯装饰、不响应点击
   （光标停在当行时这条效果自己就消失了，见 buildDecorations）。
   ::after 一直挂着、靠 opacity 切换——装饰增删时才淡、不跳 */
.hwe-root :deep(.cm-line::after) {
  content: '';
  position: absolute;
  left: 2px;
  right: 2px;
  top: 50%;
  height: 1px;
  margin-top: -0.5px;
  background: rgba(255, 255, 255, 0.35);
  pointer-events: none;
  opacity: 0;
  transition: opacity 0.18s ease;
}

.hwe-root :deep(.cm-line.hwe-divider-line::after) {
  opacity: 1;
}

.hwe-root :deep(.cm-cursor) {
  border-left-color: currentColor;
}

/* 行内着色：只改颜色，不动字重字号——一动换行位置就跟正文对不上了 */
.hwe-root :deep(.hwe-date) {
  color: #ffeb3b;
}

.hwe-root :deep(.hwe-head) {
  color: rgba(var(--v-theme-on-surface), 0.55);
}

.v-theme--light .hwe-root :deep(.hwe-date) {
  color: #f9a825;
}

/* 编号栏 */
.hwe-root :deep(.cm-gutters) {
  background: transparent;
  border-right: none;
  color: rgba(var(--v-theme-on-surface), 0.55);
}

.hwe-root :deep(.hwe-gutter) {
  /* 编号栏给窄一点，正文跟着往左挪；编号靠右贴着栏的右缘 */
  min-width: 1.7em;
}

.hwe-root :deep(.hwe-gutter .cm-gutterElement) {
  position: relative;
  padding: 0;
  cursor: pointer;
}

.hwe-root :deep(.hwe-mark) {
  position: absolute;
  top: 0.3em;
  right: 6px;
  font-size: 0.8em;
  white-space: nowrap;
  user-select: none;
}

.hwe-root :deep(.hwe-dot) {
  color: rgba(var(--v-theme-on-surface), 0.3);
}

.hwe-root :deep(.hwe-ghost) {
  color: rgba(var(--v-theme-on-surface), 0.25);
}

.hwe-root :deep(.hwe-mark-head) {
  font-weight: 700;
}
</style>
