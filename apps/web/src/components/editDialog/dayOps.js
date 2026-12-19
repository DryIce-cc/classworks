// 数据链路：读存档/草稿、预定落实、预览载荷、写回
import dataProvider from '@/utils/dataProvider'
import { dayDataKey } from '@/utils/storageKeys'
import { DEFAULT_BLANK_LINES } from './constants'
import { assembleDayContent, parseReservations } from '@/utils/homeworkReserve'
import { renumberContent } from '@/utils/homeworkList'
import { tidyBlankLines } from '@/utils/homeworkText'
import { shiftDateString, toDateString } from '@/utils/date'

export const dayOpsMethods = {
  async loadContent(dateString) {
    this.currentDate = dateString
    if (this.drafts[dateString] != null) return
    const trimmed = (await this.ensureBase(dateString)).trim()
    this.initialDrafts[dateString] = trimmed
    this.drafts[dateString] = this.padTrailingBlankLines(trimmed)
  },

  padTrailingBlankLines(content, want = DEFAULT_BLANK_LINES) {
    if (!content) return content
    const count = Math.max(0, want)
    const have = /(\n*)$/.exec(content)[1].length
    return have >= count ? content : content + '\n'.repeat(count - have)
  },

  // 追加一个附加科目小节：小标题独占一段，渲染层才认得出它是附加科目的作业
  insertExtraSubject(name) {
    const editor = this.getEditor()
    if (!editor || !name) return
    const sel = editor.getSelection()
    const start = Math.min(sel.anchor, sel.head)
    const end = Math.max(sel.anchor, sel.head)
    const before = this.content.slice(0, start)
    let prefix = ''
    if (before) {
      if (!before.endsWith('\n')) prefix = '\n\n'
      else if (!before.endsWith('\n\n')) prefix = '\n'
    } else if (this.content.startsWith('#')) {
      prefix = '\n\n'
    }
    const text = prefix + `#${name}：\n`
    this.content = this.content.slice(0, start) + text + this.content.slice(end)
    this.renumberNow({ from: start + text.length })
  },

  // 「<」/「>」：今天之后的日子（FUTURE 除外）只切一天不管有没有内容；今天往前只跳有内容的日子，
  // 今天往后进逐日规划才切一天——所以从今天按「<」要走停靠点，不能落进昨天的空日子
  shiftDate(offset) {
    const from = this.editingDate
    if (from && from !== this.FUTURE_DAY
      && (from > this.todayString || (offset > 0 && from === this.todayString))) {
      this.switchDate(shiftDateString(from, offset))
      return
    }
    const stops = this.navStops
    const index = stops.indexOf(from)
    const target = offset < 0 ? stops[index - 1] : stops[index + 1]
    if (!target) return
    this.switchDate(target)
  },

  goToday() {
    if (this.isToday) return
    this.switchDate(this.todayString)
  },

  // 有内容的日子；今天（今天可能还是空窗）也算合法停靠日
  isContentDay(day) {
    if (!day || day === this.FUTURE_DAY) return false
    if (day === this.todayString) return true
    return !!String(this.drafts[day] || '').trim()
  },

  selectDate(value) {
    const next = value instanceof Date ? toDateString(value) : value
    if (!/^\d{8}$/.test(next) || next === this.currentDate) return
    this.switchDate(next)
  },

  async switchDate(dateString, settleOnly = null) {
    await this.settleReservations(settleOnly)
    this._navigatedDays = this._navigatedDays || new Set()
    this._navigatedDays.add(dateString)
    // 立即反映到顶栏/日期选择器，避免滚动落位时才跳变
    this.editDate = dateString
    this.currentDate = dateString
    if (typeof this.loadStackDays === 'function') await this.loadStackDays()
    else await this.loadContent(dateString)
    // 切换日期后开场带来的精确光标作废，落点改回新的一天末尾
    this._pendingCaret = null
    // 目标日标题滚到栈顶后再聚焦，避免 focus 的 scrollCaretIntoView 与栈滚动打架；
    // 动画被新的导航顶掉时 editDate 已经变了，这次聚焦别再抢
    this.$nextTick(async () => {
      await this.scrollDayIntoView?.(dateString)
      if (!this.dialogVisible || this.editDate !== dateString) return
      this.focusAndSync()
    })
  },

  // 把手工写的预定标记落实到各个日期上，返回被搬进去的日期和它们的新正文；
  // only 传日期数组则只搬这些天的标记
  async settleReservations(only = null) {
    // ownDate 传正在编辑的那天：指回自己这天的标记就地规范化，不进 blocks
    const { blocks, rest } = parseReservations(this.content, this.todayString, this.editingDate, only)
    if (!blocks.length) {
      if (rest !== this.content) {
        this.content = rest
        this.markCaretAtEnd(rest)
      }
      return []
    }
    this.content = rest
    this.markCaretAtEnd(rest)
    // 同一天可能被预定好几块，按正文里的先后依次追加，别打乱
    const byDate = new Map()
    for (const block of blocks) {
      if (!byDate.has(block.dateString)) byDate.set(block.dateString, [])
      byDate.get(block.dateString).push(block)
    }
    const entries = []
    for (const [dateString, list] of byDate) {
      // 草稿也得立刻跟上：少了这一步，这次编辑里再翻回那天看到的还是旧的
      const content = this.padTrailingBlankLines(
        renumberContent(tidyBlankLines(assembleDayContent(await this.ensureBase(dateString), list))),
        DEFAULT_BLANK_LINES,
      )
      this.drafts[dateString] = content
      entries.push({ dateString, content: content.trim() })
    }
    return entries
  },

  // 那天的底稿：翻到过用草稿，没翻到才读存档；把 Promise 存下来共用同一次读取
  async ensureBase(dateString) {
    if (this.drafts[dateString] != null) return this.drafts[dateString]
    this._baseCache[dateString] ??= this.readStoredDay(dateString)
    return this._baseCache[dateString]
  },

  // 存档里那天本子的正文；读不出来返回空串，不 reject
  async readStoredDay(dateString) {
    try {
      const response = await dataProvider.loadData(dayDataKey(dateString))
      if (response.ok) {
        return (response.data?.homework?.[this.title]?.content || '').trim()
      }
    } catch (error) {
      console.error('读取作业失败:', error)
    }
    return ''
  },

  // 给展示板的实时预览：日期 -> 正文；预定标记解析掉后的「将会变成什么样」
  async buildPreviewPayload() {
    const payload = {}
    const byDate = new Map()
    for (const [dateString, draft] of Object.entries(this.drafts)) {
      const { blocks, rest } = parseReservations(draft || '', this.todayString, dateString)
      payload[dateString] = renumberContent(rest)
      for (const block of blocks) {
        if (!byDate.has(block.dateString)) byDate.set(block.dateString, [])
        byDate.get(block.dateString).push(block)
      }
    }
    await Promise.all(
      [...byDate].map(async ([dateString, list]) => {
        // 同一天的预定要以剥掉标记后的正文为底，不能拿含标记的草稿自身去拼
        const base =
          payload[dateString] != null ? payload[dateString] : await this.ensureBase(dateString)
        payload[dateString] = this.padTrailingBlankLines(
          renumberContent(tidyBlankLines(assembleDayContent(base, list))),
          DEFAULT_BLANK_LINES,
        )
      }),
    )
    return payload
  },

  // 每敲一个字都推一次预览；过期的那一轮直接扔掉
  async pushPreview() {
    const token = ++this._previewToken
    const payload = await this.buildPreviewPayload()
    if (token !== this._previewToken) return
    this.$emit('preview', payload, this.changedDrafts().length > 0)
  },

  // 改动过的日期（首尾空白不算改动）；存盘前重排编号
  changedDrafts() {
    const entries = []
    for (const dateString of Object.keys(this.drafts)) {
      const content = renumberContent((this.drafts[dateString] || '').trim())
      if (content !== (this.initialDrafts[dateString] || '').trim()) {
        entries.push({ dateString, content })
      }
    }
    return entries
  },
}
