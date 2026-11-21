// 推荐面板点词、日期整块移动、预定标记的各种落位逻辑
import { FUTURE_DAY } from '@/utils/storageKeys'
import { chipLabel } from '@/utils/homeworkPanel'
import {
  applyDayToSelection,
  blankAfterHeading,
  mergeLinesInto,
  pruneDayHeading,
  selectionHeadings,
  stripLineToEnd,
} from '@/utils/homeworkDayOps'
import {
  findDayBlockEnd,
  headingTitleStart,
  isPlainReserveHeading,
  parseReserveLine,
  retargetDayHeading,
  retargetHeading,
  retargetScopeHeading,
  resolveReserveDay,
  reserveLine,
} from '@/utils/homeworkReserve'
import {
  headingAbove,
  headingAboveStart,
  headingBlockSize,
  isHeadingLine,
  tidyBlankLines,
  dropHeadingLine,
  ownerAt,
} from '@/utils/homeworkText'
import { lineColumn, positionAt } from '@/utils/homeworkList'

export const reserveMethods = {
  readSelectedRange() {
    const editor = this.getEditor()
    if (!editor) return null
    const sel = editor.getSelection()
    const from = Math.min(sel.anchor, sel.head)
    const to = Math.max(sel.anchor, sel.head)
    if (from >= to) return null
    const content = this.content
    const start = content.lastIndexOf('\n', from - 1) + 1
    const nl = content.indexOf('\n', to - 1)
    const end = nl < 0 ? content.length : nl
    if (!content.slice(start, end).includes('\n')) return null
    return { start, end }
  },

  // 从 from 起数 count 行，最后一行末尾在哪儿
  lineRangeEnd(content, from, count) {
    let at = from
    for (let index = 1; index < count; index++) {
      const nl = content.indexOf('\n', at)
      if (nl < 0) return content.length
      at = nl + 1
    }
    const nl = content.indexOf('\n', at)
    return nl < 0 ? content.length : nl
  },

  // 面板上点一个词：「作为…的 xx」那一栏按光标/选区分派到 chooseDay，其余直接写字
  async tapChip(chip, row) {
    const word = chipLabel(chip)
    if (row?.reserve) {
      const before = this.content
      this.chooseDay(word, chip.date)
      // 点的是正在编辑的那天 = 去掉日期，不算「预定」
      if (chip.date === this.editingDate || this.content === before) return
      // 直接移动：标记刚落好，立刻就地落实（只搬这一天，不碰人工输入的标记），并导航到目标日
      await this.switchDate(chip.date, [chip.date])
      if (!this.dialogVisible) return
      this.$nextTick(() => {
        if (!this.dialogVisible) return
        const bottom =
          chip.date === FUTURE_DAY
            ? [{ text: '作业会显示在' }, { text: '未来的每一天', yellow: true }]
            : [{ text: '作业会显示到' }, { text: word, yellow: true }, { text: '结束' }]
        this.showCoach('reserve', this.currentLineIndex, '已预定作业', bottom)
      })
      return
    }
    // 否则就是普通推荐词：直接插进正文
    this.insertWord(word, row, chip)
  },

  // 选一个日期。点的是正在编辑的那天就摘掉日期，点别的就加上/换成那天
  chooseDay(day, date) {
    const editor = this.getEditor()
    if (!editor) return
    const strip = date === this.editingDate
    if (this.selectedRange) {
      this.applySelectedDay(day, strip)
      return
    }
    if (isHeadingLine(this.currentLine)) {
      this.retitleHeading(day, strip)
      return
    }
    const ownerStart = headingAboveStart(this.content, this.currentLineStart)
    if (ownerStart < 0) {
      if (!strip) this.insertReservation(day)
      return
    }
    if (headingBlockSize(this.content, ownerStart) <= 1) {
      if (this.mergeSelectedLines(day, strip)) return
      this.retitleOwner(ownerStart, day, strip)
      return
    }
    if (strip) {
      const owner = headingAbove(this.content, this.currentLineStart)
      const ownerDate = resolveReserveDay(parseReserveLine(owner)?.word, this.todayString)
      if (!ownerDate || ownerDate === this.editingDate) return
      if (this.mergeSelectedLines(day, true)) return
      const result = stripLineToEnd(this.content, this.currentLineStart)
      if (!result) return
      this.content = result.text
      this.renumberNow({ from: result.blockStart + this.caretInLine })
      return
    }
    if (this.mergeSelectedLines(day, false)) return
    const owner = headingAbove(this.content, this.currentLineStart)
    if (retargetHeading(owner, day) === owner) return
    this.insertReservation(day)
  },

  // 整块选区改日期。有 # 行就只改那些 # 行；没有就整段新起一节
  applySelectedDay(word, strip) {
    const range = this.selectedRange
    if (!range) return
    const before = this.content
    const target = resolveReserveDay(word, this.todayString)
    // 这一片本来就归那一天：什么都不做
    const owner = ownerAt(before, range.start)
    if (owner && target) {
      const ownerDate = resolveReserveDay(parseReserveLine(owner)?.word, this.todayString)
      if (ownerDate === target) return
    }
    // 只有「就在一节里」才并；跨了好几节交给 applyDayToSelection
    const oneSection = selectionHeadings(before, range.start, range.end).every(
      (at) => at === range.start,
    )
    let result = oneSection
      ? mergeLinesInto(
          before,
          range.start,
          range.end,
          this.todayString,
          target || this.editingDate,
          strip,
        )
      : null
    if (!result) result = applyDayToSelection(before, range.start, range.end, word, strip)
    if (!result || result.text === before) return
    this.content = result.text
    // 重编号会改动前面几行的长度，选区得按「第几行」重新框
    this.renumberNow({
      from: result.blockStart,
      to: this.lineRangeEnd(result.text, result.blockStart, result.blockLines),
    })
  },

  // 把光标这一行并进那天已有的某一节；没地方可并返回 false，调用方照原样新起一节
  mergeSelectedLines(day, allowPlain) {
    const target = resolveReserveDay(day, this.todayString)
    if (!target) return false
    const merged = mergeLinesInto(this.content, this.currentLineStart, this.currentLineEnd, this.todayString, target, allowPlain)
    if (!merged) return false
    this.content = merged.text
    this.renumberNow({ from: merged.blockStart + this.caretInLine })
    return true
  },

  // 光标停在 # 行上：改的就是这个标题本身
  retitleHeading(day, strip) {
    const editor = this.getEditor()
    if (!editor) return
    const column = editor.getSelection().head - this.currentLineStart
    const offsetInName = column - headingTitleStart(this.currentLine)
    const wasEmpty = /^[ \t　]*#[ \t　]*$/.test(this.currentLine)
    const next = wasEmpty || (strip && isPlainReserveHeading(this.currentLine))
      ? retargetHeading(this.currentLine, day)
      : retargetDayHeading(this.currentLine, day, strip)
    if (next === this.currentLine) return
    if (!next) {
      const dropped = dropHeadingLine(this.content, this.currentLineStart)
      this.content = dropped.text
      this.renumberNow({ from: dropped.caretAt })
      return
    }
    this.content = blankAfterHeading(this.content, this.currentLineStart, next)
    let caret = wasEmpty
      ? this.currentLineStart + next.length
      : this.currentLineStart + headingTitleStart(next) + offsetInName
    const lineEnd = this.currentLineStart + next.length
    if (/^\n[ \t　]*(\n|$)/.test(this.content.slice(lineEnd))) caret = lineEnd + 1
    this.$nextTick(() => this.placeBodyCaret(caret))
  },

  // 小标题下面只有光标这一行：直接改那个标题，不另开一节
  retitleOwner(ownerStart, day, strip) {
    const editor = this.getEditor()
    if (!editor) return
    const column = editor.getSelection().head - this.currentLineStart
    const ownerEnd = this.content.indexOf('\n', ownerStart)
    const end = ownerEnd < 0 ? this.content.length : ownerEnd
    const owner = this.content.slice(ownerStart, end)
    const next = retargetScopeHeading(owner, day, strip)
    if (next === owner) return
    if (!next) {
      const dropped = dropHeadingLine(this.content, ownerStart)
      this.content = dropped.text
      this.renumberNow({ from: dropped.caretAt + column })
      return
    }
    this.content = this.content.slice(0, ownerStart) + next + this.content.slice(end)
    // 标题变长了，正文那一行跟着往后挪
    const caret = ownerStart + next.length + 1 + column
    this.$nextTick(() => this.placeBodyCaret(caret))
  },

  // 预定：把光标所在这一行摘下来，挪到那天「的作业」那一节的最后接着写
  insertReservation(day) {
    const editor = this.getEditor()
    if (!editor) return
    const line = this.currentLine
    if (isHeadingLine(line)) return

    // 摘掉这一行，连带一个换行，不然原地会留下一个空行
    let cutStart = this.currentLineStart
    let cutEnd = this.currentLineEnd
    if (this.content[cutEnd] === '\n') cutEnd += 1
    else if (cutStart > 0 && this.content[cutStart - 1] === '\n') cutStart -= 1
    const owner = headingAbove(this.content, cutStart)
    let rest = pruneDayHeading(
      this.content.slice(0, cutStart) + this.content.slice(cutEnd),
      cutStart,
    )

    // 新一节的标题跟着原来那个标题走，只有「某天的xx」才跟
    const heading = (owner && retargetHeading(owner, day)) || reserveLine(day)

    rest = tidyBlankLines(rest)
    const blockEnd = findDayBlockEnd(rest, day)
    // caretInLine 是光标在正文里的第几个字，行带编号，两边差着一个编号的长度
    const prefix = line.length - this.listMap.bodies[this.currentLineIndex].length
    let text = ''
    let caret = 0
    if (blockEnd >= 0) {
      const glue = blockEnd > 0 && rest[blockEnd - 1] !== '\n' ? '\n' : ''
      text = rest.slice(0, blockEnd) + glue + line + '\n' + rest.slice(blockEnd)
      caret = blockEnd + glue.length + prefix + this.caretInLine
    } else {
      // 末尾新起一节；板上一条内容都没有时不补「今天的作业」
      const body = rest.replace(/\n+$/, '')
      const head = body.trim() ? body + '\n\n' : ''
      text = head + heading + '\n' + line
      caret = text.length - line.length + prefix + this.caretInLine
    }
    text = tidyBlankLines(text)
    this.content = text
    this.renumberNow({ from: caret })
  },

  // 往光标处写一个按钮上的字；只补剩下的那几个（已经敲了一半时）
  insertWord(word, row, chip) {
    const editor = this.getEditor()
    if (!editor) return
    const sel0 = editor.getSelection()
    if (sel0.anchor !== sel0.head) {
      this.insertAtCursor(word)
      return
    }
    const before = this.listMap
    const at = sel0.head
    const typed = this.typedPrefix(this.content.slice(this.currentLineStart, at), word)
    const rest = typed ? word.slice(typed.length) : word
    // 光标后面紧挨着逗号/句尾就补逗号隔开
    const tail = at > 0 ? this.content[at - 1] : ''
    const wantsComma = chip?.comma !== false
    const needsComma = wantsComma && !!row?.comma && !typed && !!tail && !/^[,，\n]$/.test(tail)
    const insert = this.spaceAfterBareMarker(at, (needsComma ? '，' : '') + rest)
    this.content = this.content.slice(0, at) + insert + this.content.slice(at)
    // 这一行刚由空变成有字：把编号补上
    this.commitNumber(this.currentLineIndex, before)
    this.settleNumbers()
    const caret = this.caretAfterInsert(before, at, insert)
    this.$nextTick(() => this.placeBodyCaret(caret))
  },

  // 改完正文之后光标该落回哪儿；补号会让整行往后挪，按「第几行第几个字」重算
  caretAfterInsert(before, at, insert) {
    const { line, column } = lineColumn(before, at)
    const rows = String(insert).split('\n')
    const caretLine = line + rows.length - 1
    const caretColumn = rows.length > 1 ? rows[rows.length - 1].length : column + insert.length
    return positionAt(this.listMap, caretLine, caretColumn)
  },

  // 光标正压在光杆编号「1.」的末尾时，接着写的内容前面补一个空格
  spaceAfterBareMarker(at, text) {
    if (!text || /^[ 　]/.test(text)) return text
    const lineStart = this.content.lastIndexOf('\n', at - 1) + 1
    const before = this.content.slice(lineStart, at)
    return /^[ \t]*\d+\.$/.test(before) ? ' ' + text : text
  },

  // 光标前面已经敲进去的、又是这个词开头的，最长能对上几个字；整个词都敲进去了不算补全
  typedPrefix(before, word) {
    if (before.endsWith(word)) return ''
    for (let len = Math.min(before.length, word.length - 1); len > 0; len--) {
      const prefix = word.slice(0, len)
      if (before.endsWith(prefix)) return prefix
    }
    return ''
  },
}
