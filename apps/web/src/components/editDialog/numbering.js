// 编号 / 小标题记号的收尾与切换
import {
  joinContent,
  lineColumn,
  positionAt,
  renumberAll,
  splitContent,
} from '@/utils/homeworkList'

export const numberingMethods = {
  // 把「光标在末尾那一行」记下来给面板看（这时候 DOM 还没跟上，照新正文直接算）
  markCaretAtEnd(content) {
    const map = splitContent(content)
    const index = map.texts.length - 1
    this.currentLine = map.lines[index]
    this.currentLineIndex = index
    this.currentLineStart = map.starts[index]
    this.currentLineEnd = content.length
    this.caretInLine = 0
    this.hasSelection = false
  },

  toggleHeading() {
    const editor = this.getEditor()
    editor?.focus()
    editor?.keyHeading()
  },

  // 行搬动之后按每节自动连续编号重对一遍；光标和选区按「第几行第几个字」放回去
  renumberNow(range) {
    const map = this.listMap
    const numbers = map.numbers.slice()
    renumberAll(map.texts, numbers)
    this.content = joinContent(map.texts, numbers)
    const end = this.content.length
    const from = lineColumn(map, range?.from ?? end)
    const to = lineColumn(map, range?.to ?? range?.from ?? end)
    this.$nextTick(() => {
      const after = this.listMap
      this.placeBodyCaret(
        positionAt(after, from.line, from.column),
        positionAt(after, to.line, to.column),
      )
    })
  },

  // 把编辑器的值和光标一起摆正；编辑器的 doc 就是正文，坐标系是同一套
  placeBodyCaret(at, to = at) {
    const editor = this.getEditor()
    if (!editor) return
    editor.focus?.()
    this._programmatic = true
    editor.setValue(this.content, { anchor: at, head: to })
    this._programmatic = false
    this.updateCurrentLine()
  },
}
