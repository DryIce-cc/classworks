// 开/关面板的几何 morph 动画
import { cssTimeToMs } from '@/utils/css'

export const morphMethods = {
  // 面板最终位置的矩形。此刻还没挂任何动画，直接量卡片
  measureDialogRect() {
    const card = document.querySelector('.homework-dialog-content .hw-card')
    return card ? card.getBoundingClientRect() : null
  },

  // 一次开/关动画的起点：卡片矩形相对面板最终矩形的位移和非等比缩放
  measureMorph(cardRect, dialogRect) {
    if (!cardRect || !dialogRect) return null
    if (!cardRect.width || !cardRect.height || !dialogRect.width || !dialogRect.height) return null
    const zoom = this.editorZoom / 100
    return {
      x: (cardRect.x + cardRect.width / 2 - (dialogRect.x + dialogRect.width / 2)) / zoom,
      y: (cardRect.y + cardRect.height / 2 - (dialogRect.y + dialogRect.height / 2)) / zoom,
      // 宽高各缩各的才真从卡片矩形长成面板矩形；太小的卡片别缩成一个点
      sx: Math.max(0.12, cardRect.width / dialogRect.width),
      sy: Math.max(0.12, cardRect.height / dialogRect.height),
    }
  },

  // v-dialog 自己按默认 scale(.9) 起跑，改不了起点，等浮层真的挂上再量
  async waitDialogOverlay() {
    for (let i = 0; i < 20; i++) {
      if (document.querySelector('.homework-dialog-content .hw-card')) return true
      await new Promise((resolve) => requestAnimationFrame(resolve))
    }
    return false
  },

  // 打开：量出面板最终矩形，用 WAAPI 把它从卡片矩形非等比拉到原位
  async startOpenMorph() {
    if (!(await this.waitDialogOverlay())) {
      this.morphHidden = false
      if (this.dialogVisible) {
        this.zoomBarVisible = true
        this.sloganVisible = true
      }
      this.focusIfPending()
      return
    }
    await this.$nextTick()
    const content = document.querySelector('.homework-dialog-content')
    if (!content) {
      this.morphHidden = false
      if (this.dialogVisible) {
        this.zoomBarVisible = true
        this.sloganVisible = true
      }
      this.focusIfPending()
      return
    }
    // 同一帧内先藏住，量完再交给动画，避免露出最终尺寸的那一帧
    content.style.opacity = '0'
    const cardRect = this.origin || this.findCardRect(this.title)
    const dialogRect = this.measureDialogRect()
    const morph = this.measureMorph(cardRect, dialogRect)
    if (!morph) {
      this.morphHidden = false
      content.style.opacity = ''
      content.style.visibility = ''
      if (this.dialogVisible) {
        this.zoomBarVisible = true
        this.sloganVisible = true
      }
      this.focusIfPending()
      return
    }
    content.classList.add('hw-dialog-morphing')
    const root = getComputedStyle(document.documentElement)
    const duration = cssTimeToMs(root.getPropertyValue('--motion-dialog-open'), 520)
    const easing =
      root.getPropertyValue('--ease-dialog-open').trim() ||
      'cubic-bezier(0.4, 0, 0.2, 1)'
    const anim = content.animate(
      [
        { transform: `translate(${morph.x}px, ${morph.y}px) scale(${morph.sx}, ${morph.sy})` },
        { transform: 'none' },
      ],
      { duration, easing, fill: 'both' },
    )
    this.morphHidden = false
    content.style.opacity = ''
    content.style.visibility = ''
    this._openAnim = anim
    anim.finished
      .then(() => {
        // 收掉 fill，别把结束状态留在元素上
        anim.cancel()
        if (this._openAnim === anim) this._openAnim = null
        content.classList.remove('hw-dialog-morphing')
        if (this.dialogVisible) this.zoomBarVisible = true
        if (this.dialogVisible) this.sloganVisible = true
        this.focusIfPending()
      })
      .catch(() => {})
  },

  // 关面板时卡片可能已经被瀑布流挪走，按 key 现找一次
  findCardRect(key) {
    if (!key) return null
    const cards = document.querySelectorAll('.grid-item[data-key], .empty-subject-card[data-key]')
    for (const card of cards) {
      if (card.dataset.key === key) return card.getBoundingClientRect()
    }
    return null
  },

  // 关闭：先退字，再把面板缩回卡片；等几何到位才让 v-dialog 卸载
  async playCloseMorph() {
    const content = document.querySelector('.homework-dialog-content')
    const cardRect = this.findCardRect(this.title)
    if (!content || !cardRect) {
      this.dialogVisible = false
      return
    }
    if (this._openAnim) {
      this._openAnim.cancel()
      this._openAnim = null
    }
    content.classList.remove('hw-dialog-morphing')
    const morph = this.measureMorph(cardRect, this.measureDialogRect())
    if (!morph) {
      this.dialogVisible = false
      return
    }
    // 缩放条/提示各自先退，不参与面板缩放
    this.zoomBarVisible = false
    this.sloganVisible = false
    content.classList.add('hw-dialog-closing')
    const root = getComputedStyle(document.documentElement)
    const duration = cssTimeToMs(root.getPropertyValue('--motion-dialog-close'), 360)
    const easing =
      root.getPropertyValue('--ease-dialog-close').trim() || 'cubic-bezier(0.4, 0, 1, 1)'
    const anim = content.animate(
      [
        { transform: 'none' },
        { transform: `translate(${morph.x}px, ${morph.y}px) scale(${morph.sx}, ${morph.sy})` },
      ],
      { duration, easing, fill: 'both' },
    )
    // 背景和面板同步退
    const scrim = document.querySelector('.homework-dialog .v-overlay__scrim')
    if (scrim) {
      scrim.animate([{ opacity: getComputedStyle(scrim).opacity }, { opacity: 0 }], {
        duration,
        easing,
        fill: 'both',
      })
    }
    await anim.finished.catch(() => {})
    // 先藏住内容再收动画，否则会弹回居中的大图闪一帧
    content.style.visibility = 'hidden'
    this.dialogVisible = false
    await this.$nextTick()
    anim.cancel()
    content.classList.remove('hw-dialog-closing')
  },
}
