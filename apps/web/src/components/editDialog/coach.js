// 行提示（coach）：瞄准当前行，显示/收掉提示气泡与箭头
import { lineAt } from '@/utils/homeworkText'
import { ARROW_TIP_OUTSIDE } from './constants'

export const coachMethods = {
  updateCurrentLine() {
    const editor = this.getEditor()
    if (!editor) return
    const sel = editor.getSelection()
    this.selectedRange = this.readSelectedRange()
    this.hasSelection = sel.anchor !== sel.head
    const caret = sel.head
    const { text, start, end, index } = lineAt(this.content, caret)
    this.currentLine = text
    this.currentLineIndex = index
    this.currentLineStart = start
    this.currentLineEnd = end
    const prefix = this.listMap.lines[index].length - this.listMap.bodies[index].length
    this.caretInLine = Math.max(
      0,
      Math.min(caret - start - prefix, this.listMap.bodies[index].length),
    )
    // 光标离开刚新建的空行后，标记作废（ctx 为实例级，经 editor 实例读取）
    const justCreated = this.getEditor()?.getJustCreatedLine?.() === index
    if (
      !this.hasSelection &&
      !this.coach &&
      !justCreated &&
      this.isDividerLine(index)
    ) {
      this.showCoach('divider', index, '空行会显示为分割线', '')
      return
    }
    this.syncCoach()
    this.updateArrow()
  },

  // 按给定的正文偏移把当前行摆好（面板层级跟着当前行算）。开窗时编辑器还没聚焦、
  // 光标还没落位，先摆这一手，避免动画露出来时面板停在上次会话那一行上闪一下
  markCaretAt(content, offset) {
    const text = content ?? ''
    const at = Math.max(0, Math.min(Number(offset) || 0, text.length))
    const { text: line, start, end, index } = lineAt(text, at)
    this.currentLine = line
    this.currentLineIndex = index
    this.currentLineStart = start
    this.currentLineEnd = end
    this.selectedRange = null
    this.hasSelection = false
    const map = this.listMap
    const prefix = (map.lines[index]?.length ?? 0) - (map.bodies[index]?.length ?? 0)
    this.caretInLine = Math.max(
      0,
      Math.min(at - start - prefix, map.bodies[index]?.length ?? 0),
    )
  },

  // 挂一条行提示；存的是挂上那一刻的光标和正文，之后拿它们比
  showCoach(type, line, top, bottom) {
    const sel = this.getEditor()?.getSelection?.()
    this.coach = {
      type,
      line,
      anchor: sel?.anchor ?? 0,
      caret: sel?.head ?? 0,
      content: this.content,
      numbered: this.listMap.numbers[line] > 0,
      refused: !!this.getEditor()?.isLineRefused?.(line),
      // 滚出去一次就收；收了不再回来
      dismissed: false,
    }
    // 提示文本一律归一成 [{ text, yellow? }]
    const asSegments = (value) =>
      Array.isArray(value) ? value : [{ text: String(value) }]
    this.arrowHintTop = asSegments(top)
    this.arrowHintBottom = asSegments(bottom)
    this.lastArrowLine = -1
    this.$nextTick(() => this.updateArrow())
  },

  clearCoach() {
    this.coach = null
    this.arrowVisible = false
  },

  // 第 index 行是不是「展示卡里会显示分割线」的空行
  isDividerLine(index) {
    const lines = String(this.content ?? '').split('\n')
    if (index < 0 || index >= lines.length) return false
    if (lines[index].trim() !== '') return false
    if (index > 0 && lines[index - 1].trim() === '') return false
    const above = lines.slice(0, index).some((l) => l.trim() !== '')
    const below = lines.slice(index + 1).some((l) => l.trim() !== '')
    return above && below
  },

  syncCoach() {
    const coach = this.coach
    const sel = this.getEditor()?.getSelection?.()
    if (!coach || !sel) return
    if (coach.type === 'number') {
      const atHead =
        this.currentLineIndex === coach.line && !this.hasSelection && this.caretInLine === 0
      if (!atHead) return this.clearCoach()
      const numbered = this.listMap.numbers[coach.line] > 0
      const refused = !!this.getEditor()?.isLineRefused?.(coach.line)
      if (numbered !== coach.numbered || refused !== coach.refused) this.clearCoach()
      return
    }
    if (coach.type === 'divider') {
      const still =
        this.currentLineIndex === coach.line &&
        !this.hasSelection &&
        this.currentLine.trim() === '' &&
        this.isDividerLine(this.currentLineIndex)
      if (!still) this.clearCoach()
      return
    }
    // 智能粘贴 / 预定：动光标或改字就算实质交互，收掉
    if (sel.anchor !== coach.anchor || sel.head !== coach.caret || this.content !== coach.content) {
      this.clearCoach()
    }
  },

  // 箭头跟着提示指向的那一行走；视口像素要除以 zoom
  updateArrow() {
    // 非今天段落的黄线跟着刷
    this.updateOtherDayBars()
    const col = this.$refs.arrowCol
    const editor = this.getEditor()
    if (!col || !editor || !editor.getLineRect) return
    if (!this.coach) {
      this.arrowVisible = false
      return
    }
    this.attachArrowScroll()
    const rect = editor.getLineRect(this.coach.line)
    const root = editor.$el
    if (!rect || !root) {
      this.arrowVisible = false
      return
    }

    const zoom = (this.editorZoom || 100) / 100
    const colRect = col.getBoundingClientRect()
    const centerInViewport = (rect.top + rect.bottom) / 2

    // 对话框比屏幕高时是卡片自己滚；指向的那一行被滚出可视范围：箭头收起
    if (this.coach.dismissed) {
      this.arrowVisible = false
      return
    }
    // 多日栈的滚动裁在 .hw-stack 里：被 stack 裁掉的行不再画箭头
    const stack = this.$refs.stackEl
    const clip = stack ? stack.getBoundingClientRect() : { top: 0, bottom: window.innerHeight }
    this.arrowVisible = centerInViewport >= clip.top && centerInViewport <= clip.bottom
    if (!this.arrowVisible) {
      // 滚出去一次就永久收起
      this.coach.dismissed = true
      return
    }

    // 箭头尖端在 SVG 局部坐标 y=36，对准目标行的垂直中心
    this.arrowTop = (centerInViewport - colRect.top) / zoom - 36

    // 尖端落在对话框左边框外侧一点；arrowCol 在 zoom 子树里，坐标要除回去
    const content = document.querySelector('.homework-dialog-content')
    if (content) {
      this.arrowLeft = -196 - ARROW_TIP_OUTSIDE / zoom
    }

    // 换了目标行才把描线动画重播一遍
    if (this.coach.line !== this.lastArrowLine) {
      this.lastArrowLine = this.coach.line
      this.arrowPlaying = false
      this.$nextTick(() => {
        if (this.$refs.arrowZone) void this.$refs.arrowZone.offsetWidth
        this.arrowPlaying = true
      })
    }
  },

  // 非今天段落的黄线：每天一根，盖在卡片最外侧；超出 stack 视口的部分裁掉
  updateOtherDayBars() {
    const editor = this.getEditor()
    const card = document.querySelector('.homework-dialog-content .hw-card')
    if (!editor || !editor.getOtherDayBlocks || !card) return
    const cardTop = card.getBoundingClientRect().top
    const stack = this.$refs.stackEl
    const clipTop = stack ? stack.getBoundingClientRect().top : -Infinity
    const clipBottom = stack ? stack.getBoundingClientRect().bottom : Infinity
    const zoom = (this.editorZoom || 100) / 100
    this.otherDayBars = editor
      .getOtherDayBlocks()
      .map((block) => {
        const top = Math.max(block.top, clipTop)
        const bottom = Math.min(block.bottom, clipBottom)
        if (bottom <= top) return null
        return {
          top: (top - cardTop) / zoom,
          height: Math.max(1, (bottom - top) / zoom),
        }
      })
      .filter(Boolean)
  },

  // 滚动时箭头跟着走；对话框比屏幕高时是卡片自己滚
  attachArrowScroll() {
    const root = this.getEditor()?.$el
    const scroller = root?.querySelector('.cm-scroller')
    const card = document.querySelector('.homework-dialog-content .hw-card')
    const targets = [scroller, this.$refs.stackEl, card].filter((el) => el && !this._arrowScrollers?.some((s) => s.el === el))
    if (!targets.length) return
    this._arrowScrollers = this._arrowScrollers || []
    for (const el of targets) {
      const handler = () => this.updateArrow()
      el.addEventListener('scroll', handler, { passive: true })
      this._arrowScrollers.push({ el, handler })
    }
  },

  detachArrowScroll() {
    for (const { el, handler } of this._arrowScrollers || []) {
      el.removeEventListener('scroll', handler)
    }
    this._arrowScrollers = null
  },

  // 用户在编辑框里改了什么：正文跟上来，当前行／选区跟着刷一遍
  onEditorUpdate(value) {
    if (this._programmatic) {
      this._programmatic = false
      return
    }
    this.content = value ?? ''
    this.updateCurrentLine()
  },

  onEditorSelection() {
    this.updateCurrentLine()
  },

  onEditorCoach(payload) {
    const line = payload?.line
    if (!Number.isInteger(line) || line < 0) return
    this.$nextTick(() => {
      if (!this.dialogVisible) return
      if (payload.type === 'number') {
        this.showCoach('number', line, '轻点即可切换编号', '（或按键盘Space键）')
      } else if (payload.type === 'paste') {
        this.showCoach('paste', line, '已智能粘贴', '“#”显示为小标题')
      }
    })
  },

  syncEditor(anchor) {
    const editor = this.getEditor()
    if (!editor) return
    this._programmatic = true
    if (anchor != null) editor.setValue(this.content, { anchor })
    else editor.setValue(this.content)
    this._programmatic = false
    this.updateCurrentLine()
  },
}
