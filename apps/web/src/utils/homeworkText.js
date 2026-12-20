// 作业正文的行模型：分行、行号换算、小标题归属、空行整理。纯文本层，不懂日期和面板
// 位置 pos 所在的那一行正被哪个小标题管着，返回标题行起始位置（空行断开归属，没有就 -1）
export function headingAboveStart(content, pos) {
  const { lines, starts } = splitLines(content)
  // pos 正好落在行首时不算这一行（那是「上面」的位置），先退一格
  let index = lineIndexAt(starts, pos)
  if (starts[index] >= pos) index--
  for (; index >= 0; index--) {
    if (lines[index].trim() === '') return -1
    if (isHeadingLine(lines[index])) return starts[index]
  }
  return -1
}

// 位置 pos 所在的那一行正被哪个小标题管着。没有就返回空串
export function headingAbove(content, pos) {
  const start = headingAboveStart(content, pos)
  if (start < 0) return ''
  const end = content.indexOf('\n', start)
  return content.slice(start, end < 0 ? content.length : end)
}

// 这一片正文归哪个小标题管着；落点正好在小标题那一行上时就是它自己
export function ownerAt(content, pos) {
  const end = content.indexOf('\n', pos)
  const line = content.slice(pos, end < 0 ? content.length : end)
  return isHeadingLine(line) ? line : headingAbove(content, pos)
}

export function lineStarts(lines) {
  const starts = []
  let at = 0
  for (const line of lines) {
    starts.push(at)
    at += line.length + 1
  }
  return starts
}

// 切行并记下每行起始位置，全文件行号 ↔ 字符位置换算都走这个结构
export function splitLines(content) {
  const lines = content.split('\n')
  return { lines, starts: lineStarts(lines) }
}

// 位置 pos 落在第几行（0 起）。行尾换行算它自己那行：取「最后一个起点不超过 pos 的行」，
// 行首与前一行行尾两者都落到正确那一行。pos 落在正文之前时取最后一行
export function lineIndexAt(starts, pos) {
  if (pos < 0) return starts.length - 1
  let index = 0
  for (let i = 1; i < starts.length; i++) {
    if (starts[i] > pos) break
    index = i
  }
  return index
}

// 位置 pos 所在的那一行：行首、行尾（不含换行）、行号
export function lineAt(content, pos) {
  const { lines, starts } = splitLines(content)
  const index = lineIndexAt(starts, pos)
  const start = starts[index]
  return { text: lines[index], start, end: start + lines[index].length, index }
}

// 「正文行」：既非空行也非标题行的归属边界；全文件归属判断都走这一个定义
export function isBodyLine(line) {
  return line.trim() !== '' && !isHeadingLine(line)
}

// 从 from 往后扫到空行或下一个标题行为止，返回那一行的行号；「这一节管到哪儿」全靠它
export function sectionEnd(lines, from) {
  let end = from
  while (end < lines.length && isBodyLine(lines[end])) end++
  return end
}

// 行首是不是标题行（# 开头）；归属判断只看这个，不看能不能解析成预定
export function isHeadingLine(line) {
  return /^[ \t]*[#]/.test(line)
}

export function headingBlockSize(content, headingStart) {
  return sectionEnd(content.slice(headingStart).split('\n'), 1) - 1
}

export function withTrailingBlankLine(text) {
  return text.slice(text.lastIndexOf('\n') + 1).trim() ? text + '\n' : text
}

// 用完预定按钮后整理空行：开头不留、结尾留一个、中间不连续空行、# 行前空一行（# 行前空一行排在开头不留之后，故全文以 # 开头允许）
export function tidyBlankLines(text) {
  const kept = []
  for (const line of text.split('\n')) {
    if (line.trim() === '' && kept.length && kept[kept.length - 1].trim() === '') continue
    kept.push(line)
  }
  while (kept.length && kept[0].trim() === '') kept.shift()

  const out = []
  for (const line of kept) {
    // 前面本来空着就别再补，不然补出来的正是刚去掉的连续空行
    if (isHeadingLine(line) && out.length && out[out.length - 1].trim() !== '') out.push('')
    out.push(line)
  }
  while (out.length && out[out.length - 1].trim() === '') out.pop()
  if (out.length) out.push('')
  return out.join('\n')
}

// 删掉 ownerStart 处一整行。上面若是小标题得空一行隔开，不然那段正文会被顺手收进它里面；
// 上面本来空着或是正文就不用隔。返回新正文和并起来后第一行的位置
export function dropHeadingLine(content, ownerStart) {
  const ownerEnd = content.indexOf('\n', ownerStart)
  const end = ownerEnd < 0 ? content.length : ownerEnd
  const after = end < content.length ? end + 1 : content.length
  const head = content.slice(0, ownerStart).replace(/\n+$/, '')
  const rest = content.slice(after).replace(/^\n+/, '')
  // 问归属必须在「删掉之后」的正文里问，否则会问到正要删的标题自己
  const probe = head ? head + '\n' + rest : rest
  const governed = !!headingAbove(probe, head ? head.length + 1 : 0)
  const gap = !head ? '' : governed ? '\n\n' : '\n'
  return { text: tidyBlankLines(head + gap + rest), caretAt: (head + gap).length }
}
