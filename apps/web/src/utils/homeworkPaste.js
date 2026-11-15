// 粘贴的预处理：剪贴板文字先整理成正文该有的样子再进编辑器。
// 只做三件事：像标题的行补 #、拆开挤在一行的条目、收拾 CRLF/空格/多余空格。
import { isHeadingLine } from './homeworkText'

// 标题词：短句里有它才算标题；收得窄是有意的
const TITLE_WORDS = /作业|注意|通知/

// 冒号前面那一截最长多少算标题；再长就是一整句话
const HEAD_LIMIT = 20

// 没有冒号的标题最多这么长；定得比 HEAD_LIMIT 紧
const BARE_TITLE = 12

// 两条之间的连接符：空格、分号
const TRAILING_SEPARATOR = /[\s；;]+$/

const isDigit = (ch) => ch >= '0' && ch <= '9'

const TITLE_HEAD = new RegExp(`^([^：:]{1,${HEAD_LIMIT}})([：:])([\\s\\S]*)$`)

// 从第 i 个字开始是不是一个序号（「1.」「12.」），点后面是数字就不算
function markerWidth(line, i) {
  if (!isDigit(line[i])) return 0
  const digits = isDigit(line[i + 1]) ? 2 : 1
  if (line[i + digits] !== '.') return 0
  if (isDigit(line[i + digits + 1])) return 0
  return digits + 1
}

// 一行里所有序号的起点；「2026.10.」里的 26. 和 10. 都不是条目起点
function markers(line) {
  const at = []
  for (let i = 0; i < line.length; i++) {
    if (i > 0 && /[\d.]/.test(line[i - 1])) continue
    if (markerWidth(line, i)) at.push(i)
  }
  return at
}

// 一行里的条目拆成一行一条；只有一个序号就原样返回
function splitItems(line) {
  const at = markers(line)
  if (at.length < 2) return [line.trim()]
  const rows = []
  let from = 0
  for (let i = 1; i < at.length; i++) {
    rows.push(line.slice(from, at[i]).replace(TRAILING_SEPARATOR, '').trim())
    from = at[i]
  }
  rows.push(line.slice(from).trim())
  return rows
}

// 这一行是不是标题：是就返回 { title, rest }；已经有 # 或行首就是序号或上面也是标题，都返回 null
function splitTitle(line, prev) {
  if (isHeadingLine(line)) return null
  if (markerWidth(line, 0)) return null
  if (prev && !isHeadingLine(prev)) return null
  const colon = TITLE_HEAD.exec(line)
  if (colon) {
    // 冒号后面什么都没有，整行就是标题；还有内容，得靠标题词认
    if (colon[3].trim() !== '' && !TITLE_WORDS.test(colon[1])) return null
    return { title: colon[1] + colon[2], rest: colon[3] }
  }
  // 没有冒号：整行都得短、带标题词，且不像一整句话
  if (line.length > BARE_TITLE || !TITLE_WORDS.test(line)) return null
  if (/[。！？]$/.test(line)) return null
  return { title: line, rest: '' }
}

// before 是光标所在那一行（已剥掉前导编号）的正文：非空追加时头一行不补 #
export function smartPaste(text, before = '') {
  const rows = String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((row) => row.replace(/^[ \t　]+|[ \t　]+$/g, ''))
  while (rows.length && !rows[0]) rows.shift()
  while (rows.length && !rows[rows.length - 1]) rows.pop()
  const out = []
  for (const row of rows) {
    if (!row) {
      out.push('')
      continue
    }
    // 头一行的「上一行」是光标所在那一行；之后的行拿已经摆出去的上一行判
    const prev = out.length ? out[out.length - 1] : before
    const title = splitTitle(row, prev)
    const parts = title ? ['#' + title.title, ...splitItems(title.rest)] : splitItems(row)
    for (const part of parts) if (part) out.push(part)
  }
  // 编号后面的空格统一成一个
  return out.map((row) => row.replace(/^(\d+\.)[ \t　]+/, '$1 ')).join('\n')
}
