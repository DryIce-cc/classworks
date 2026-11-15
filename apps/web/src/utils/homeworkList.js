// 编号行：编号怎么存在正文里、正文怎么拆成「编号」和「正文」两份。
//
// 存储口径：编号写在这一行最前面，形如「1. 订正」——数字、句点、一个空格。
// 那个空格是硬条件，省不得：省了「1.5米」这种开头就分不清是编号行还是普通文字。
//
// 编辑器（CM）的 doc 就是正文，编号和 # 都真在 doc 里，只用 Decoration 藏起来画到编号栏；
// 所以 bodies / bodyStarts 是同一份正文的另一种切法，不是另一套坐标系

import { isBodyLine, isHeadingLine, lineIndexAt } from './homeworkText'

// 存储口径的行首编号。只吃「数字 + 句点」（空格用前瞻），句点后必须紧跟空格或行尾，
// 否则「1.5米」会被当成编号行；编辑框判断行首编号也复用这一份
export const STORED_NUMBER = /^(\d+)\.(?=[ 　]|$)/

// 一行开头的编号字符数（含紧随空格）和编号本身；不是编号行返回 { number: 0, prefix: 0 }。
// 正文以空格开头也得原样留着（只摘一个），不然还原不回去；展示板悬挂对齐也拿这个
export function storedNumber(line) {
  const found = STORED_NUMBER.exec(line)
  if (!found) return { number: 0, prefix: 0 }
  const space = /^[ 　]/.test(line.slice(found[0].length)) ? 1 : 0
  return { number: Number(found[1]), prefix: found[0].length + space }
}

// 「# 加空白」记号：标题行的开头标记，存档里也带着（判标题、归属、预定都靠它）。
// 这个正则从 homeworkReserve 借过来，两边各写一份早晚会切出两条不一样的线
import { HEADING_PREFIX } from './homeworkReserve'

// 摘掉行首记号，得到界面上看得见的那一行
function stripHeadingMark(text) {
  return text.replace(HEADING_PREFIX, '')
}

// 正文拆成每行的编号和正文，外加两套行首偏移：starts 带记号，bodyStarts 摘掉 # 和编号。
// texts 带记号（存档、判标题、重拼用），bodies 是界面上看得见的那一行；
// 一趟拆完，别处各拆一遍——两套算法改一处漏一处
export function splitContent(content) {
  const lines = String(content ?? '').split('\n')
  const numbers = []
  const texts = []
  const bodies = []
  const starts = []
  const bodyStarts = []
  let at = 0
  let bodyAt = 0
  for (const line of lines) {
    const { number, prefix } = storedNumber(line)
    const text = prefix ? line.slice(prefix) : line
    const body = stripHeadingMark(text)
    numbers.push(number)
    texts.push(text)
    bodies.push(body)
    starts.push(at)
    bodyStarts.push(bodyAt)
    at += line.length + 1
    bodyAt += body.length + 1
  }
  return { lines, numbers, texts, bodies, starts, bodyStarts }
}

// 正文拼回去：编号行拼成「N. 正文」，没编号的行原样。
// 正文为空也留「N.」（不补空格），不然读回来认不得
export function joinContent(texts, numbers) {
  return texts
    .map((text, index) => {
      const n = numbers[index]
      if (!n) return text
      return text ? `${n}. ${text}` : `${n}.`
    })
    .join('\n')
}

// 一行开头的记号（编号 / #）有多长；位置换算要让出这一截，否则偏移会往右偏
function prefixAt(map, index) {
  return map.lines[index].length - map.bodies[index].length
}

// 第 index 行归在第几节：连续正文行一段，空行和标题行断节。返回 [起, 止)
function sectionBounds(texts, index) {
  let begin = index
  while (begin > 0 && isBodyLine(texts[begin - 1])) begin--
  let end = index + 1
  while (end < texts.length && isBodyLine(texts[end])) end++
  return [begin, end]
}

// 那一节里 index 之前最后一个编号是多少，没有就是 0
function numberBefore(texts, numbers, index) {
  for (let i = index - 1; i >= 0; i--) {
    if (!isBodyLine(texts[i])) return 0
    if (numbers[i] > 0) return numbers[i]
  }
  return 0
}

export function nextNumber(texts, numbers, index) {
  return numberBefore(texts, numbers, index) + 1
}

// 空行上的虚拟序号：写上字会编几号。自己已挂号（刚敲 `3.` 或刚回车）就用自己的，
// 否则同节里上一个有编号的行 + 1
export function ghostNumber(texts, numbers, index) {
  if (numbers[index] > 0) return numbers[index]
  return nextNumber(texts, numbers, index)
}

// 空行刚敲上字时的补号：0 → 补同节上一个有编号的行往下编；正数 → 已有号，一个字不动。
// 只认「刚变有字」这一下；「这一行不要号」由编辑器 refusedField 记着（不进正文），故无 -1 档
export function commitBlank(texts, numbers, index) {
  if (index < 0 || index >= texts.length) return
  if (!isBodyLine(texts[index]) || numbers[index] !== 0) return
  numbers[index] = nextNumber(texts, numbers, index)
}

// 按段落重排编号，就地改 numbers。同一段里从上到下，有编号的行依次 1. 2. 3. …，
// 中间没编号的行（说明文字）不占号也不断号，空行和标题行断段（空行还没成为一条作业；
// 标题行的号清掉）。用户手写的号一律归一化不留跳号——用户要的是「从 1 连续排下去」
function renumberRange(texts, numbers, begin, end) {
  let prev = 0
  for (let i = begin; i < end; i++) {
    if (isHeadingLine(texts[i])) {
      numbers[i] = 0
      continue
    }
    if (!isBodyLine(texts[i])) continue
    // 没编号不占号也不断号
    if (numbers[i] <= 0) continue
    numbers[i] = prev + 1
    prev = numbers[i]
  }
}

// 编号收尾：整篇重排，就地改 numbers（编号不进 texts，光标不用动）。排整篇而不是光标节——
// 插空行分两段时下一段也得从 1 数起。这里不凭空新增编号（补号归 commitBlank 管），
// 空行和标题行原样跳过不动号（可能挂着用户刚敲的号，见 renumberRange）
export function renumberAll(texts, numbers) {
  let index = 0
  while (index < texts.length) {
    if (!isBodyLine(texts[index])) {
      index++
      continue
    }
    const [begin, end] = sectionBounds(texts, index)
    renumberRange(texts, numbers, begin, end)
    index = end
  }
}

// 复制/剪切出去的正文里，光杆编号行（「2.」）去掉只留空行：这样的空行屏幕上无显示，
// 编号栏摆的是虚拟序号（见 ghostNumber），不在正文里，粘出去会是一串莫名其妙的「2.」
export function stripBareNumbers(text) {
  return String(text ?? '')
    .split('\n')
    .map((line) => (/^[ \t]*\d+\.[ 　]?$/.test(line) ? '' : line))
    .join('\n')
}

// 位置和「第几行第几个字」之间来回换；行搬动后绝对偏移会整体漂移，只有行列号还准
export function lineColumn(map, pos) {
  const index = lineIndexAt(map.starts, pos)
  return { line: index, column: pos - map.starts[index] - prefixAt(map, index) }
}

// 「第 index 行第 column 个字」在正文里的位置。行号越界就夹到最后一行的末尾
export function positionAt(map, index, column) {
  const at = Math.min(Math.max(index, 0), map.texts.length - 1)
  return map.starts[at] + prefixAt(map, at) + Math.min(column, map.bodies[at].length)
}

// 写盘、上板前的整篇重排：按节连号，空行/标题行挂的号清掉。行搬动后节范围变了，编号得跟着目的地重排
export function renumberContent(content) {
  const map = splitContent(content)
  renumberAll(map.texts, map.numbers)
  for (let i = 0; i < map.numbers.length; i++) {
    if (!isBodyLine(map.texts[i])) map.numbers[i] = 0
  }
  return joinContent(map.texts, map.numbers)
}