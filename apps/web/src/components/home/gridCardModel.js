// 卡片正文的解析：分段、小标题、按天分块
import { splitContent } from '@/utils/homeworkList'
import { parseHeadingLine } from '@/utils/homeworkReserve'
import { isBodyLine, isHeadingLine } from '@/utils/homeworkText'
import { toDateString } from '@/utils/date'
import { otherDayRuns } from '@/utils/otherDayRuns'

// 一个序号占多宽（em）。宁可让框比字宽一点，也不能让序号折行
function numColEm(number) {
  return String(number).length * 0.62 + 0.42
}

// 这一组方法以 `this` = HomeworkGrid 实例的方式挂到组件上
export const cardModelMethods = {
  // 正文分段：空行断段，标题行永远另起一段
  parseParagraphs(content) {
    if (content == null) return []
    const map = splitContent(String(content).replace(/\r\n?/g, '\n'))
    const paras = []
    let current = null
    let seq = 0
    const push = () => {
      if (current && (current.heading !== null || current.lines.length)) {
        paras.push(current)
      }
      current = null
      seq = 0
    }
    for (let index = 0; index < map.lines.length; index++) {
      const raw = map.lines[index]
      if (!isBodyLine(raw)) {
        push()
        if (!isHeadingLine(raw)) continue
        const head = parseHeadingLine(raw)
        current = head
          ? { heading: head, lines: [], startLine: index }
          : { heading: { day: '', gap: '', title: raw.replace(/^[ \t]*#+/, '').trim() }, lines: [], startLine: index }
        continue
      }
      if (!current) current = { heading: null, lines: [], startLine: index }
      const number = map.numbers[index]
      const text = map.texts[index]
      // 光秃秃一个号的行不在板上摆出来
      if (!text.trim()) continue
      // 板上编号每段从上到下连续，不沿用存档里可能留下的乱号
      const seqNumber = number ? ++seq : 0
      // index = 这行在正文里的下标：点卡片某行时用来换算编辑框光标位置
      current.lines.push({ number: seqNumber, text, col: seqNumber ? numColEm(seqNumber) : 0, index })
    }
    push()
    return paras
  },

  // 一天一块（不是一段一块）：同一天的几段连同分隔线点哪儿都进那一天
  buildDays(item) {
    const days = []
    const segments = item.segments || []
    const today = this.todayString || toDateString(new Date())
    const parsed = this.parsedSegments(item)
    for (let index = 0; index < segments.length; index++) {
      const segment = segments[index]
      const rawLines = String(segment.content ?? '')
        .replace(/\r\n?/g, '\n')
        .split('\n')
      // 卡片语义：这一段的默认归属日就是 segment.dateString
      const otherRuns = otherDayRuns(rawLines, this.dayKey || today, segment.dateString)
      const runAt = (line) => {
        for (let r = 0; r < otherRuns.length; r++) {
          if (line >= otherRuns[r].from && line <= otherRuns[r].to) return r
        }
        return -1
      }
      const blocks = (parsed[index] || []).map((para, paraIndex) => {
        const head = para.heading || { day: '', gap: '', title: '作业' }
        const run = runAt(para.startLine)
        return {
          custom: para.heading !== null,
          auto: para.heading === null,
          day: head.day,
          title: head.gap + head.title,
          lines: para.lines,
          // 这一小节起始行在正文里的下标：点小标题标签时光标落回那一行行首
          headingLine: para.startLine,
          // 首段的 # 行标题已并到科目名后面，不再重复出小标题
          inTitle: index === 0 && paraIndex === 0 && (para.heading !== null || !!segment.label),
          other: run !== -1,
          run,
        }
      })
      const visible = blocks.filter((block) => block.lines.length || block.custom)
      if (!visible.length) continue
      // 只有单行且不自动换行时才藏序号；文本超宽会折成多行，那就要显示
      const allLines = visible.flatMap((block) => block.lines)
      const hideNumber = allLines.length === 1 && !!allLines[0].number && !this.lineAutoWraps(allLines[0], item)
      for (const block of visible) block.hideNumber = hideNumber
      days.push({
        date: segment.label || '',
        dateString: segment.dateString,
        blocks: visible,
      })
    }
    return days
  },

  titleHeading(item) {
    const parsed = this.parsedSegments(item)
    const first = parsed[0]?.[0]
    const label = item.segments?.[0]?.label || ''
    if (first?.heading) {
      if (!first.heading.day && label) {
        return { ...first.heading, day: `${label}的` }
      }
      return first.heading
    }
    if (label) return { day: `${label}的`, gap: '', title: '作业' }
    return null
  },

  titleAuto(item) {
    const parsed = this.parsedSegments(item)
    const first = parsed[0]?.[0]
    return !first?.heading && !!item.segments?.[0]?.label
  },

  titleOther(item) {
    const parsed = this.parsedSegments(item)
    const first = parsed[0]?.[0]
    if (!first || !this.titleHeading(item)) return false
    const segment = item.segments?.[0]
    const lines = String(segment?.content ?? '')
      .replace(/\r\n?/g, '\n')
      .split('\n')
    return otherDayRuns(lines, this.dayKey || this.todayString, segment?.dateString).some(
      (run) => first.startLine >= run.from && first.startLine <= run.to,
    )
  },

  // 正常走 parsedCards 缓存；缓存里没有就现解析兜底
  parsedSegments(item) {
    const cached = this.parsedCards.get(item)
    if (cached) return cached
    return (item.segments || []).map((segment) => this.parseParagraphs(segment.content))
  },
}
