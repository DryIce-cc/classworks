// 预定与日期：日子词的解析、预定标记的拼装落实、单个标题的改日期
import { WEEKDAY_CHARS, parseDateString, shiftDateString, toDateString } from './date'
import { isBodyLine, isHeadingLine, sectionEnd, splitLines } from './homeworkText'
import { FUTURE_DAY } from './storageKeys'

function weekdayOf(dateString) {
  const day = parseDateString(dateString)?.getDay()
  return Number.isInteger(day) ? WEEKDAY_CHARS[day] : ''
}

// 日子词三组：相对词 / 周X / 日期；之外一律当普通正文
const REL_WORDS = '今天|今日|明天|明日|后天|大后天|昨天|昨日|前天|大前天|未来'
const WEEK_WORDS = '(?:(?:上+|本|下+)周|周)[日一二三四五六]'
const MD_WORDS = '\\d{1,2}月\\d{1,2}日'
const YMD_WORDS = '\\d{4}年\\d{1,2}月\\d{1,2}日'
const DAY_PATTERN = `((?:${REL_WORDS})|${WEEK_WORDS}|${YMD_WORDS}|${MD_WORDS})`

// 日子词后面可以跟的那一串，两个都可有可无：#明天 / #明天的 / #明天：
const DAY_TAIL = '[ 　]?的?[ 　]?[：:]?[ 　]?'

// 复制小标题用：只摘日子词和冒号，「的」留着
const DAY_ONLY = DAY_PATTERN + '[ 　]?[：:]?[ 　]?'

// 小标题行开头：缩进 + # + 最多一个空格
export const HEADING_PREFIX = /^[ \t]*#[ \t　]?/

function isDayHeading(line, word) {
  const head = parseHeadingLine(line)
  return !!head && head.word === word
}

// 按钮只往「的作业」那一节的末尾追加
function isPlainDayHeading(line, word) {
  const parsed = parseReserveLine(line)
  return !!parsed && parsed.heading === '' && isDayHeading(line, word)
}

// 那天已有正文里最后一个同名小标题那一节的末尾，没有同名返回 -1
function endOfNamedSection(day, heading) {
  for (let index = day.length - 1; index >= 0; index--) {
    if (!isHeadingLine(day[index]) || scopeTitle(day[index]) !== heading) continue
    return sectionEnd(day, index + 1)
  }
  return -1
}

// 那天已有正文里最后一个不受小标题管着的段落末尾
function endOfFreeParagraph(day) {
  let end = -1
  let start = 0
  for (let index = 0; index <= day.length; index++) {
    const atEnd = index === day.length
    if (!atEnd && isBodyLine(day[index])) continue
    if (index > start && !isHeadingLine(day[start - 1])) end = index
    start = index + 1
  }
  return end
}

// 把一段正文插进那天已有的正文里；空行统一交给 tidyBlankLines 理
function spliceIntoDay(day, heading, lines) {
  const at = heading ? endOfNamedSection(day, heading) : endOfFreeParagraph(day)
  if (at < 0) {
    const head = heading ? `#${heading}` : ''
    return [...day, '', ...(head ? [head] : []), ...lines]
  }
  return [...day.slice(0, at), ...lines, ...day.slice(at)]
}

// 把若干块预定内容接到那天已有正文后面，返回新正文；
// 落进草稿和拼进预览用的是同一个函数，两处必须一致
export function assembleDayContent(existing, blocks) {
  let lines = existing.trim().split('\n')
  for (const block of blocks) lines = spliceIntoDay(lines, block.heading, block.lines)
  return lines.join('\n')
}

// 「作为…的 xx」里那个 xx；挑不出名字就退回「作业」
export function scopeTitle(scope) {
  const parsed = parseReserveLine(scope)
  if (parsed) return parsed.heading || '作业'
  const head = parseHeadingLine(scope)
  return head ? head.title : scope.replace(/^[ \t]*#[ \t]?/, '').trim()
}

// 预定标记行 = 小标题那种写法，直到完成编辑/翻日期才连着下面几行搬走
export function reserveLine(day) {
  return `#${day}的作业`
}

// 标题名从第几个字开始（改完标题要把光标放回原来的相对位置）
export function headingTitleStart(line) {
  const head = parseHeadingLine(line)
  return head ? head.titleStart : line.length
}

// 复制小标题并把日子换成目标那天
export function retargetHeading(line, word) {
  const head = parseHeadingLine(line)
  if (!head) return ''
  const rest = line.slice(head.prefix.length)
  if (/^[ \t　]*$/.test(rest)) return head.prefix + word + '的作业'
  // 摘掉原来那个日子词（连带冒号空格），换上新的；还剩「的」则不补
  const title = rest.replace(new RegExp('^' + DAY_ONLY), '')
  const named = (title === rest ? rest : title.replace(/^的/, '')).replace(/^[ 　]/, '')
  return head.prefix + word + (named.startsWith('的') ? named : '的' + named)
}

// 改一个小标题自己的目标日期；strip = 点了正在编辑的那天
export function retargetDayHeading(line, word, strip) {
  const head = parseHeadingLine(line)
  if (!head) return line
  if (!strip) return retargetHeading(line, word)
  const rest = line.slice(head.prefix.length)
  const title = rest.replace(new RegExp('^' + DAY_PATTERN + DAY_TAIL), '')
  return title === rest ? line : head.prefix + title
}

export const PLAIN_RESERVE = new RegExp(
  HEADING_PREFIX.source +
    DAY_PATTERN +
    '[ 　]?的?[ 　]?[：:]?[ 　]*作业[：:]?[ \\t]*$',
)

// 是不是「某天的作业」及其变种写法
export function isPlainReserveHeading(line) {
  return PLAIN_RESERVE.test(line)
}

export function retargetScopeHeading(line, word, strip) {
  if (strip && PLAIN_RESERVE.test(line)) return ''
  return retargetDayHeading(line, word, strip)
}

// 小标题行拆成几段：prefix / word / day(黄的日子词加上「的」) / gap / title / titleStart
export function parseHeadingLine(line) {
  const prefix = HEADING_PREFIX.exec(line)
  if (!prefix) return null
  const rest = line.slice(prefix[0].length)
  const word = new RegExp('^' + DAY_PATTERN).exec(rest)?.[1] || ''
  const tail = word ? new RegExp('^' + DAY_TAIL).exec(rest.slice(word.length))?.[0] || '' : ''
  const particle = (/^[ 　]?的/.exec(tail) || [])[0] || ''
  const titleStart = prefix[0].length + word.length + tail.length
  return {
    prefix: prefix[0],
    word,
    day: word + particle,
    gap: tail.slice(particle.length),
    title: rest.slice(word.length + tail.length).replace(/[ \t　]+$/, ''),
    titleStart,
  }
}

// 预定标记行：{ word, heading }；不是标记返回 null
export function parseReserveLine(line) {
  const head = parseHeadingLine(line)
  if (!head || !head.word) return null
  return {
    word: head.word,
    heading: /^作业[：:]?$/.test(head.title.trim()) ? '' : head.title.trim(),
  }
}

// 「未来」不解出具体日期，统一落到 FUTURE_DAY；相对词一律相对「今天」解
export function resolveReserveDay(word, today) {
  if (!word) return ''
  if (word === '未来') return FUTURE_DAY
  const rel = REL_OFFSETS[word]
  if (rel !== undefined) return shiftDateString(today, rel)
  // 带上/本/下前缀的周X：按日历周算（周一起算），各「上」往前一整周、各「下」往后一整周
  const week = WEEK_PREFIXED.exec(word)
  if (week) {
    const index = mondayFirstIndex(week[2])
    const delta = [...week[1]].reduce(
      (sum, ch) => sum + (ch === '上' ? -1 : ch === '下' ? 1 : 0),
      0,
    )
    return shiftDateString(mondayOf(today), delta * 7 + index)
  }
  // 不带前缀的「周X」：严格往后最近那天
  const plain = WEEK_PLAIN.exec(word)
  if (plain) {
    const name = plain[1]
    for (let offset = 1; offset <= 7; offset++) {
      const dateString = shiftDateString(today, offset)
      if (weekdayOf(dateString) === name) return dateString
    }
    return ''
  }
  const ymd = YMD_FULL.exec(word)
  if (ymd) return makeDateString(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]))
  // 「11月3日」：今天往前往后六个月内的那一年
  const md = MD_FULL.exec(word)
  if (md) {
    const month = Number(md[1])
    const day = Number(md[2])
    if (month < 1 || month > 12 || day < 1 || day > 31) return ''
    const now = parseDateString(today)
    const year = now.getFullYear()
    const candidate = makeDateString(year, month, day)
    if (!candidate) return ''
    const back = shiftMonths(now, -6)
    const forward = shiftMonths(now, 6)
    if (parseDateString(candidate) > forward) return makeDateString(year - 1, month, day)
    if (parseDateString(candidate) < back) return makeDateString(year + 1, month, day)
    return candidate
  }
  return ''
}

const REL_OFFSETS = {
  今天: 0,
  今日: 0,
  明天: 1,
  明日: 1,
  后天: 2,
  大后天: 3,
  昨天: -1,
  昨日: -1,
  前天: -2,
  大前天: -3,
}

const WEEK_PREFIXED = /^((?:上+|本|下+))周([日一二三四五六])$/
const WEEK_PLAIN = /^周([日一二三四五六])$/
const YMD_FULL = /^(\d{4})年(\d{1,2})月(\d{1,2})日$/
const MD_FULL = /^(\d{1,2})月(\d{1,2})日$/

// 周几的下标（周一为首）
function mondayFirstIndex(name) {
  return (WEEKDAY_CHARS.indexOf(name) + 6) % 7
}

function mondayOf(dateString) {
  const date = parseDateString(dateString)
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7))
  return toDateString(date)
}

function shiftMonths(date, delta) {
  const shifted = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  shifted.setMonth(shifted.getMonth() + delta)
  return shifted
}

// 拼一个真实存在的日子；月份/日号越界返回空串
function makeDateString(year, month, day) {
  const date = new Date(year, month - 1, day)
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return ''
  }
  return toDateString(date)
}

// 那一天的小标题下面那一节在哪儿结束（最后一行内容之后）
export function findDayBlockEnd(content, word) {
  const { lines, starts } = splitLines(content)
  const index = lines.findIndex((line) => isPlainDayHeading(line, word))
  if (index < 0) return -1
  const end = sectionEnd(lines, index + 1)
  // 节的末尾就是最后一行内容之后；它下面不再有内容时，那就是正文末尾
  return end < lines.length ? starts[end] : content.length
}

// 每一行实际归着哪一天（归不出就空串）：给编辑器的黄线用
export function lineReserveDays(lines, editDay, today) {
  const owners = []
  let owner = editDay
  for (const line of lines) {
    if (isHeadingLine(line)) {
      const parsed = parseHeadingLine(line)
      owner = (parsed?.word && resolveReserveDay(parsed.word, today)) || editDay || ''
    } else if (line.trim() === '') {
      // 一节正文（# 小标题 + 它的正文）结束后回到默认日：没有#行的段本来就是编辑框的日期
      owner = editDay || ''
    }
    owners.push(owner)
  }
  return owners
}

// 完成编辑、或者翻日期时扫一遍正文，把预定标记落实到具体日期上；
// today 一律传「今天」；ownDate 传这份正文本身是哪一天；
// only 传日期数组时只搬这些天的标记，别家的原样留在正文里（人工输入的等编辑完成再搬）
export function parseReservations(content, today, ownDate = '', only = null) {
  const lines = content.split('\n')
  const blocks = []
  const rest = []
  let index = 0
  while (index < lines.length) {
    const markLine = lines[index]
    const parsed = parseReserveLine(markLine)
    const dateString = parsed ? resolveReserveDay(parsed.word, today) : ''
    if (!dateString) {
      rest.push(markLine)
      index++
      continue
    }
    // 不在本次落实范围里：标记行和它下面的正文都原样留下
    if (only && !only.includes(dateString)) {
      rest.push(markLine)
      index++
      continue
    }
    // 标记指回自己这天：不搬走，就地把日期去掉
    if (ownDate && dateString === ownDate) {
      if (parsed.heading) {
        rest.push((parseHeadingLine(markLine)?.prefix || '#') + parsed.heading)
      }
      index++
      continue
    }
    index++ // 跳过标记行本身，它不搬走
    const end = sectionEnd(lines, index)
    const moved = lines.slice(index, end)
    index = end
    // 搬走的那几行后面紧跟着的空行也吃掉
    if (index < lines.length && lines[index].trim() === '') index++
    blocks.push({
      dateString,
      lines: moved,
      heading: parsed.heading,
    })
  }
  return { blocks, rest: rest.join('\n') }
}
