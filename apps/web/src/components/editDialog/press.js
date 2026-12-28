// 关闭手势：按下—抬起判定、点空白关闭、Esc/Ctrl+S、beforeunload
import {
  INTERACTIVE_SELECTOR,
  ZOOM_BAR_SELECTOR,
  TAP_SLOP,
  NEAR_PADDING,
} from './constants'

export const pressMethods = {
  handlePressStart(event) {
    if (!this.dialogVisible || event.button > 0) return
    // 多指触摸：只认第一根手指
    if (this._press && this._press.pointerId !== event.pointerId) return
    const content = this.dialogContent()
    this._press = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      inside: !!content?.contains(event.target),
      pickerOpen: this.pickerOpen,
      // 按下时落在缩放条上就记一笔：拖滑块拖出去的这一下不算「点了外面」
      onZoomBar: !!event.target?.closest?.(ZOOM_BAR_SELECTOR),
    }
  },

  handlePressEnd(event) {
    const press = this._press
    this._press = null
    if (!this.dialogVisible || !press || press.pointerId !== event.pointerId) return
    if (press.onZoomBar) return
    // 触屏滚动：按下到抬起之间移动过就不是点击
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > TAP_SLOP) return
    // 这一下是专门收起日期选择器的，别顺带把面板也关了
    if (press.pickerOpen && !this.insideFloatingOverlay(event.clientX, event.clientY)) return
    // NEAR_PADDING 容错只给卡片里面，遮罩上不给
    if (this.nearInteractive(event.clientX, event.clientY, press.inside)) return
    this.handleClose()
  },

  cancelPress() {
    this._press = null
  },

  // v-dialog 的根是 Fragment，$el 拿不到元素，靠 content-class 定位
  dialogContent() {
    return document.querySelector('.homework-dialog-content')
  },

  insideFloatingOverlay(x, y) {
    const ownContent = this.dialogContent()
    for (const el of document.elementsFromPoint(x, y) || []) {
      const overlay = el.closest?.('.v-overlay__content')
      if (overlay && overlay !== ownContent) return true
    }
    return false
  },

  nearInteractive(x, y, slack) {
    if (this.insideFloatingOverlay(x, y)) return true
    for (const el of document.elementsFromPoint(x, y) || []) {
      if (el.closest?.(INTERACTIVE_SELECTOR) || el.closest?.(ZOOM_BAR_SELECTOR)) return true
    }
    if (!slack) return false
    const own = this.dialogContent()
    for (const el of own?.querySelectorAll(INTERACTIVE_SELECTOR) || []) {
      const rect = el.getBoundingClientRect()
      if (rect.width === 0 && rect.height === 0) continue
      if (
        x >= rect.left - NEAR_PADDING &&
        x <= rect.right + NEAR_PADDING &&
        y >= rect.top - NEAR_PADDING &&
        y <= rect.bottom + NEAR_PADDING
      ) {
        return true
      }
    }
    return false
  },

  // Esc / Tab / Ctrl/Cmd/Alt+S 都当「完成编辑」
  handleKeydown(event) {
    if (!this.dialogVisible || event.isComposing || event.keyCode === 229) return
    const isSave = (event.ctrlKey || event.metaKey || event.altKey) && event.key.toLowerCase() === 's'
    if (event.key !== 'Escape' && event.key !== 'Tab' && !isSave) return
    // 日期选择器开着时，Esc/Tab 只收选择器
    if (this.pickerOpen && (event.key === 'Escape' || event.key === 'Tab')) {
      this.pickerOpen = false
      event.stopPropagation()
      return
    }
    event.preventDefault()
    event.stopPropagation()
    this.handleClose()
  },

  // 有没存盘的改动时关页面/刷新前先拦一下
  handleBeforeUnload(event) {
    if (!this.dialogVisible) return
    if (!this.changedDrafts().length) return
    event.preventDefault()
    event.returnValue = ''
  },

  // 关闭：先落实预定，存盘成功后再缩回卡片。
  async handleClose() {
    // 只关一次
    if (this.closing) return
    this.closing = true
    let restoreFocus = false
    try {
      this.stopHoldRepeat()
      await this.settleReservations()
      const entries = this.changedDrafts()
      if (entries.length && !(await this.saveDrafts(entries))) {
        restoreFocus = true
        return
      }
      for (const { dateString, content } of entries) {
        this.initialDrafts[dateString] = content
      }
      await this.playCloseMorph()
    } finally {
      this.closing = false
      if (restoreFocus) this.$nextTick(() => this.focusInput())
    }
  },

  // 卡片上按空白不抢焦点（在这里掐掉 mousedown 默认行为）；真控件放行
  holdFocus(event) {
    if (!this.dialogVisible) return
    if (event.target?.closest?.('.cm-content, input, textarea, .v-btn, .v-chip, [role="button"]')) return
    event.preventDefault()
  },

  // 卡片上不是正文的地方一律不出右键菜单；.cm-content 放行
  blockMenu(event) {
    if (!this.dialogVisible) return
    if (event.target?.closest?.('.cm-content')) return
    event.preventDefault()
  },
}
