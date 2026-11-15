// 缩放条与焦点保持、日期按钮测量
import { ZOOM_MIN, ZOOM_MAX, ZOOM_FOCUS_GUARD, ZOOM_BAR_SELECTOR } from './constants'
import { setSetting } from '@/utils/settings'

export const zoomMethods = {
  setEditorZoom(value) {
    const zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Number(value) || 100))
    this.editorZoom = zoom
    setSetting('editor.zoom', zoom)
    this.keepFocusDuringZoom()
    this.$nextTick(() => this.updateArrow())
  },

  // 兜底：焦点掉到 body（或从缩放条上被 blur），松手后再看一眼
  restoreEditorFocus() {
    if (!this.dialogVisible) return
    this.$refs.editorRef?.focus?.({ preventScroll: true })
  },

  // 焦点一掉进缩放条就立刻还给正文；focusin 是同步事件，在这里还焦点光标位置也不会动
  keepFocusDuringZoom() {
    if (!this.dialogVisible) return
    const restore = () => {
      if (!this.dialogVisible) return
      const active = document.activeElement
      const lost =
        !active || active === document.body || !!active.closest?.(ZOOM_BAR_SELECTOR)
      if (!lost) return
      this.$refs.editorRef?.focus?.({ preventScroll: true })
    }
    this.$nextTick(restore)
    window.clearTimeout(this._zoomFocusTimer)
    this._zoomFocusTimer = window.setTimeout(restore, ZOOM_FOCUS_GUARD)
  },

  // 量左右两个日期按钮的中心，给「编辑日期」三叉线布线
  measureDateNoteFork() {
    const caption = this.$refs.dateCaption
    const prev = this.$refs.dateBtnPrev?.$el ?? this.$refs.dateBtnPrev
    const next = this.$refs.dateBtnNext?.$el ?? this.$refs.dateBtnNext
    if (!caption || !prev || !next) return
    const captionRect = caption.getBoundingClientRect()
    const width = captionRect.width || 1
    const center = (el) => {
      const r = el.getBoundingClientRect()
      return Math.round((((r.left + r.width / 2) - captionRect.left) / width) * 1000) / 10
    }
    this.noteFork = [center(prev), center(next)]
  },
}
