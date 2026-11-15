// 小键盘入口：插入、删除、换行、粘贴
import { HOLD_REPEAT_DELAY, HOLD_REPEAT_INTERVAL } from './constants'

export const editTextMethods = {
  // 选中了字就替换那一段，位置直接取自编辑器
  insertAtCursor(text) {
    if (!text) return false
    const editor = this.getEditor()
    if (!editor) return false
    const sel = editor.getSelection()
    const start = Math.min(sel.anchor, sel.head)
    const end = Math.max(sel.anchor, sel.head)
    const before = this.listMap
    const insert = this.spaceAfterBareMarker(start, text)
    this.content = this.content.slice(0, start) + insert + this.content.slice(end)
    // 光标这一行刚由空变成有字：补上编号（和写字时同一个规矩）
    this.commitNumber(this.currentLineIndex, before)
    this.settleNumbers()
    this.syncEditor(this.caretAfterInsert(before, start, insert))
    return false
  },

  // 手动换行：和键盘上的回车完全同一个语义，直接调编辑器的回车
  startNextItem() {
    const editor = this.getEditor()
    if (!editor) return
    editor.focus?.()
    editor.keyEnter()
  },

  deleteAtCursor() {
    const editor = this.getEditor()
    if (!editor) return
    editor.focus?.()
    editor.keyBackspace()
  },

  // 按住删除键：按下先删一个，然后按 Windows 的默认重复速度连着删
  startHoldRepeat() {
    this.stopHoldRepeat()
    this.deleteAtCursor()
    // 收尾监听挂 window 捕获阶段，触屏上手指挪开再抬起 pointerup 就送不到按钮上了
    window.addEventListener('pointerup', this.stopHoldRepeat, true)
    window.addEventListener('pointercancel', this.stopHoldRepeat, true)
    window.addEventListener('blur', this.stopHoldRepeat, true)
    this._holdDelay = window.setTimeout(() => {
      this._holdRepeat = window.setInterval(() => this.deleteAtCursor(), HOLD_REPEAT_INTERVAL)
    }, HOLD_REPEAT_DELAY)
  },

  stopHoldRepeat() {
    if (this._holdDelay) window.clearTimeout(this._holdDelay)
    if (this._holdRepeat) window.clearInterval(this._holdRepeat)
    window.removeEventListener('pointerup', this.stopHoldRepeat, true)
    window.removeEventListener('pointercancel', this.stopHoldRepeat, true)
    window.removeEventListener('blur', this.stopHoldRepeat, true)
    this._holdDelay = 0
    this._holdRepeat = 0
  },

  async pasteFromClipboard() {
    try {
      await this.pasteClipboard()
    } catch (error) {
      console.error('Failed to read clipboard:', error)
    }
  },

  async pasteClipboard() {
    const text = await navigator.clipboard.readText()
    if (text == null || text === '') return false
    return !!this.getEditor()?.pasteText?.(text)
  },
}
