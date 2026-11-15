// 改日期操作：单行摘出、多选改日期、并入已有小节。都是正文变换，不碰面板和存盘
import {
  headingAbove,
  headingAboveStart,
  isBodyLine,
  isHeadingLine,
  lineIndexAt,
  lineStarts,
  ownerAt,
  sectionEnd,
  splitLines,
  tidyBlankLines,
} from './homeworkText'
import {
  parseReserveLine,
  resolveReserveDay,
  retargetDayHeading,
  scopeTitle,
} from './homeworkReserve'

// 落在 [start, end) 范围里的 # 行，起始位置各是多少
export function selectionHeadings(content, start, end) {
  const { lines, starts } = splitLines(content)
  const found = []
  for (let index = 0; index < lines.length; index++) {
    if (isHeadingLine(lines[index]) && starts[index] >= start && starts[index] + lines[index].length <= end) {
      found.push(starts[index])
    }
  }
  return found
}

// 选区里每一行实际归哪天（去重）：有日期按日期，没日期的就是正在编辑的那天
function selectionDays(content, start, end, today, currentDate) {
  const { lines, starts } = splitLines(content)
  const days = []
  const add = (date) => {
    if (date && !days.includes(date)) days.push(date)
  }
  const dayOf = (from) => {
    const nl = content.indexOf('\n', from)
    const parsed = parseReserveLine(content.slice(from, nl < 0 ? content.length : nl))
    add(resolveReserveDay(parsed?.word, today) || currentDate)
  }

  for (const at of selectionHeadings(content, start, end)) dayOf(at)
  const first = lineIndexAt(starts, start)
  const last = lineIndexAt(starts, end - 1)
  let owner = headingAboveStart(content, starts[first])
  for (let index = first; index <= last; index++) {
    if (isHeadingLine(lines[index])) {
      owner = starts[index]
      continue
    }
    if (lines[index].trim() === '') {
      owner = -1
      continue
    }
    if (owner < 0) {
      add(currentDate)
      continue
    }
    const nl = content.indexOf('\n', owner)
    const parsed = parseReserveLine(content.slice(owner, nl < 0 ? content.length : nl))
    add(resolveReserveDay(parsed?.word, today) || currentDate)
  }
  return days
}

export function commonDayInSelection(content, start, end, today, currentDate) {
  const days = selectionDays(content, start, end, today, currentDate)
  return days.length === 1 ? days[0] : ''
}

export function hasMixedDaysInSelection(content, start, end, today, currentDate) {
  return selectionDays(content, start, end, today, currentDate).length > 1
}

// 单行操作 # 行之后：下一行是文末或 # 行就在它下面空出一行
export function blankAfterHeading(content, lineStart, next) {
  const { lines, starts } = splitLines(content)
  const index = lineIndexAt(starts, lineStart)
  const start = starts[index]
  const before = content.slice(0, start)
  const after = content.slice(start + lines[index].length)
  if (after === '') return before + next + '\n'
  const firstBelow = after.slice(1).split('\n', 1)[0]
  if (isHeadingLine(firstBelow)) return before + next + '\n' + after
  return before + next + after
}

// 单行点「正在编辑的那天」但那天没有可并的现成小节时的兜底（和 insertReservation 同一套动作）
export function stripLineToEnd(content, lineStart) {
  const { lines, starts } = splitLines(content)
  const index = lineIndexAt(starts, lineStart)
  if (!isBodyLine(lines[index])) return null
  const ownerStart = headingAboveStart(content, starts[index])
  if (ownerStart < 0) return null
  const owner = lines[lineIndexAt(starts, ownerStart)]
  const parsed = parseReserveLine(owner)
  if (!parsed) return null
  const cutStart = starts[index]
  const cutEnd = cutStart + lines[index].length
  const line = lines[index]
  let end = cutEnd
  let start = cutStart
  if (content[end] === '\n') end += 1
  else if (start > 0 && content[start - 1] === '\n') start -= 1
  let rest = pruneDayHeading(content.slice(0, start) + content.slice(end), start)
  rest = tidyBlankLines(rest)
  const heading = parsed.heading ? `#${parsed.heading}` : ''
  const body = rest.replace(/\n+$/, '')
  const head = body.trim() ? body + '\n\n' : ''
  // 摘走那一行的行首按拼好的位置算就行；不能拿 text.length 当光标
  const pre = heading ? head + heading + '\n' + line : head + line
  return { text: tidyBlankLines(pre), blockStart: head.length + (heading ? heading.length + 1 : 0) }
}

// 选区跨的行按空行和 # 行切成若干段
function splitIntoBlocks(lines, first, last) {
  const blocks = []
  for (let index = first; index <= last; ) {
    if (lines[index].trim() === '') {
      index++
      continue
    }
    const begin = index
    const headed = isHeadingLine(lines[index])
    if (headed) index++
    while (index <= last && isBodyLine(lines[index])) index++
    blocks.push({ begin, end: index - 1, headed })
  }
  return blocks
}

// 把 [start, end) 按空行和 # 行切成若干段，逐段改：跨空行选中的一段一段来
export function applyDayToSelection(content, start, end, word, strip) {
  const { lines, starts } = splitLines(content)
  const first = lineIndexAt(starts, start)
  const last = lineIndexAt(starts, end - 1)

  const out = []
  // 没改动的块也得框进去，不然选区会缩到只剩真正动过的那几块
  const marked = (chunkLines, inSelection) => ({ lines: chunkLines, inSelection })
  let selFrom = -1
  let selTo = -1
  let touched = false
  // 选区正好在文首时尾部提不上来，只能留在原地
  let hasContentBefore = false
  let cursor = 0

  const emit = (chunk) => {
    if (chunk.inSelection) {
      if (selFrom < 0) selFrom = out.length
      selTo = out.length + chunk.lines.length
    }
    if (!hasContentBefore) hasContentBefore = chunk.lines.some((line) => line.trim() !== '')
    out.push(...chunk.lines)
  }

  // 这一段改成什么样：六种情形，取决于段本身有没有标题、点的是不是正在编辑的那天、
  // 段前是不是紧贴着一个小标题
  const rewrite = (block) => {
    const tailEnd = sectionEnd(lines, block.end + 1)
    const tail = lines.slice(block.end + 1, tailEnd)
    const body = lines.slice(block.begin, block.end + 1)
    const scopeAbove = headingAbove(content, starts[block.begin])
    // 作用域名：有标题的段用它自己那个标题，光秃秃的段才去问上面那一节叫什么
    const title = block.headed ? scopeTitle(body[0]) : scopeTitle(scopeAbove || '')
    // 尾部没被选中，不该跟着这一段改；标题要用作用域名，不带日期
    const ownHead = title ? `#${title}` : ''
    // 段前就是一个小标题
    const skipHead = !block.headed && block.begin > 0 && isHeadingLine(lines[block.begin - 1])
    const sectionHead = ['', `#${word}的${title || '作业'}`]
    const prevHead = skipHead ? lines[block.begin - 1] : ''

    if (block.headed) {
      const head = body[0]
      const parsed = parseReserveLine(head)
      // 点编辑日 + 「的作业」这种没名字的 → 标题是废话，删掉，正文留下
      const drop = !!(strip && parsed && !parsed.heading)
      const next = drop ? head : retargetDayHeading(head, word, strip)
      // 拆出去的标题不能跟改完那个标题重名
      const keepTail = !!tail.length && !!ownHead && ownHead !== next.trim()
      const chunks = [
        marked(drop ? body.slice(1) : next === head ? body : [next, ...body.slice(1)], true),
      ]
      if (tail.length) chunks.push(marked(keepTail ? ['', ownHead, ...tail] : tail, false))
      return { chunks, touched: drop || next !== head }
    }

    if (strip) {
      if (!scopeAbove) return { chunks: [marked([...body, ...tail], true)], touched: false }
      const scopeParsed = parseReserveLine(scopeAbove)
      if (scopeParsed && scopeParsed.heading) {
        // 新标题是配出来的，选区保持，不扩到标题上
        return {
          chunks: [
            marked(['', ownHead], false),
            marked(body, true),
            ...(tail.length ? [marked(['', scopeAbove, ...tail], false)] : []),
          ],
          touched: true,
        }
      }
      if (!scopeParsed) return { chunks: [marked([...body, ...tail], true)], touched: false }
      return { chunks: [marked(tail, false), marked(['', ...body], true)], touched: true }
    }

    // 整节一起搬走：段前就是那个标题且没有别的行
    if (!tail.length && skipHead && scopeAbove) {
      const next = retargetDayHeading(prevHead, word, false)
      return {
        chunks:
          next === prevHead
            ? [marked(body, false)]
            : [marked([next], false), marked(body, true)],
        touched: next !== prevHead,
      }
    }

    if (skipHead) {
      return {
        chunks: [
          marked(sectionHead, false),
          marked(body, true),
          ...(tail.length ? [marked(['', prevHead, ...tail], false)] : []),
        ],
        touched: true,
      }
    }

    if (hasContentBefore) {
      return {
        chunks: [marked(tail, false), marked(sectionHead, false), marked(body, true)],
        touched: true,
      }
    }

    // 选区就在文首：留在原处、用空行隔开
    return {
      chunks: [
        marked(sectionHead, false),
        marked(body, true),
        ...(tail.length ? [marked(['', ...tail], false)] : []),
      ],
      touched: true,
    }
  }

  for (const block of splitIntoBlocks(lines, first, last)) {
    // 段前那个小标题不输出：整节一起搬走的时候上面会重新输出一个改过日期的
    const gapEnd = block.begin - (!block.headed && block.begin > 0 && isHeadingLine(lines[block.begin - 1]) ? 1 : 0)
    for (let k = cursor; k < gapEnd; k++) emit(marked([lines[k]], false))
    const result = rewrite(block)
    for (const chunk of result.chunks) emit(chunk)
    touched = touched || result.touched
    cursor = sectionEnd(lines, block.end + 1)
  }
  for (let k = cursor; k < lines.length; k++) emit(marked([lines[k]], false))

  if (!touched) return null
  const text = tidyBlankLines(out.join('\n'))
  const rank = (index) => out.slice(0, index).filter((line) => line.trim() !== '').length
  const wanted = [rank(selFrom), rank(selTo) - 1]
  const tidied = text.split('\n')
  const at = [-1, -1]
  let seen = 0
  for (let i = 0; i < tidied.length; i++) {
    if (tidied[i].trim() === '') continue
    for (let slot = 0; slot < 2; slot++) {
      if (at[slot] < 0 && wanted[slot] === seen) at[slot] = i
    }
    seen++
  }
  if (at[0] < 0) at[0] = 0
  if (at[1] < 0) at[1] = tidied.length - 1
  return { text, blockStart: lineStarts(tidied)[at[0]], blockLines: at[1] - at[0] + 1 }
}

// 把 [start, end) 这几行并进 content 里已有的某一节，而不是新起一节
export function mergeLinesInto(content, start, end, today, target, allowPlain) {
  const { lines, starts } = splitLines(content)
  const first = lineIndexAt(starts, start)
  const last = lineIndexAt(starts, end - 1)

  // 这一行本来就归那一天了，没什么可并的
  const owner = ownerAt(content, start)
  if (owner && resolveReserveDay(parseReserveLine(owner)?.word, today) === target) return null

  // 选区第一行自己就是小标题的话，这一整节都是要挪走的，标题不带过去
  let picked = lines.slice(first, last + 1)
  if (isHeadingLine(picked[0])) picked = picked.slice(1)
  if (!picked.length) return null
  let rest = [...lines.slice(0, first), ...lines.slice(last + 1)]
  let cutAt = first

  // 原来那节被摘空了？空标题删掉
  if (!isHeadingLine(lines[first])) {
    const above = first > 0 ? rest[first - 1] : ''
    const below = rest[first] ?? ''
    const emptied = isHeadingLine(above) && !isBodyLine(below)
    if (emptied) {
      rest = [...rest.slice(0, first - 1), ...rest.slice(first)]
      cutAt = first - 1
    }
  }

  // 光秃秃的正文归那天的「的作业」管；有名字的节才往同名节并
  const from = owner ? scopeTitle(owner) : '作业'
  const at = findMergePoint(rest, today, target, allowPlain && from === '作业', from, cutAt)
  if (at < 0) return null
  const out = [...rest.slice(0, at), ...picked, ...rest.slice(at)]
  return {
    text: tidyBlankLines(out.join('\n')),
    blockStart: lineStarts(out)[at],
    blockLines: picked.length,
  }
}

// 返回该插到哪一行之前；-1 没找到可并的地方。
// allowPlain：本条本来就是这天的正文，并进离它最近的上面那一节（点别的日子时不找这种）
// from 是原来那一节的节名：只并进同名的那一节
function findMergePoint(lines, today, target, allowPlain, from, cutAt = -1) {
  const isTargetDay = (line) => {
    if (!isHeadingLine(line)) return false
    const parsed = parseReserveLine(line)
    if (!parsed || resolveReserveDay(parsed.word, today) !== target) return false
    return scopeTitle(line) === from
  }
  for (let index = lines.length - 1; index >= 0; index--) {
    if (isTargetDay(lines[index])) return sectionEnd(lines, index + 1)
  }
  let downward = -1
  for (let index = 0; index < lines.length; index++) {
    if (isTargetDay(lines[index])) {
      downward = sectionEnd(lines, index + 1)
      break
    }
  }
  if (!allowPlain) return downward
  // 紧跟在标题行后面那一段算标题的，不算
  let plain = -1
  let lastPlain = -1
  let index = 0
  while (index < lines.length) {
    if (!isBodyLine(lines[index])) {
      index++
      continue
    }
    const next = sectionEnd(lines, index)
    if (!isHeadingLine(lines[index - 1])) {
      lastPlain = next
      if (cutAt < 0 || next <= cutAt) plain = next
    }
    index = next
  }
  if (plain >= 0) return plain
  return lastPlain >= 0 ? lastPlain : downward
}

// 摘掉一行后它原来那一节被摘空了就把那个标题行也删掉
export function pruneDayHeading(content, cutAt) {
  const next = content.slice(cutAt).split('\n')[0]
  if (isBodyLine(next)) return content
  const head = content.slice(0, cutAt)
  const prevEnd = head.endsWith('\n') ? head.length - 1 : head.length
  const prevStart = head.lastIndexOf('\n', prevEnd - 1) + 1
  if (!isHeadingLine(content.slice(prevStart, prevEnd))) return content
  return content.slice(0, prevStart) + content.slice(prevEnd + 1)
}
