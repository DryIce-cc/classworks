// 空闲自动关闭倒计时（一动就推导，只用一个轮询定时器）
import {
  IDLE_CLOSE_DELAY,
  IDLE_CLOSE_RESET_DELAY,
  CLOSE_WARN_DELAY,
  COUNTDOWN_TICK,
} from './constants'

export const idleMethods = {
  startCloseCountdown(delay = IDLE_CLOSE_DELAY) {
    this.stopCloseCountdown()
    this.closeWarn = false
    this._closeDeadline = performance.now() + delay
    this._closeTimer = window.setInterval(this.tickCloseCountdown, COUNTDOWN_TICK)
    this.tickCloseCountdown()
  },

  stopCloseCountdown() {
    if (this._closeTimer) window.clearInterval(this._closeTimer)
    this._closeTimer = 0
    this._closeDeadline = 0
  },

  tickCloseCountdown() {
    if (!this._closeTimer) return
    const left = this._closeDeadline - performance.now()
    if (left <= 0) {
      this.stopCloseCountdown()
      this.handleClose()
      return
    }
    const warn = left <= CLOSE_WARN_DELAY
    if (warn !== this.closeWarn) this.closeWarn = warn
  },

  // 有人动了：截止时刻推到 IDLE_CLOSE_RESET_DELAY 之后
  resetCloseCountdown() {
    if (!this._closeTimer) return
    this._closeDeadline = performance.now() + IDLE_CLOSE_RESET_DELAY
    this.closeWarn = false
  },

  // 页面看不见时不计表；回来从头给一整段
  handleVisibilityChange() {
    if (document.hidden) {
      this.stopCloseCountdown()
      return
    }
    if (this.dialogVisible) this.startCloseCountdown(IDLE_CLOSE_RESET_DELAY)
  },
}
