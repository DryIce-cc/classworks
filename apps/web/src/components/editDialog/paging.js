// 编辑框栈的跨日翻页：一次手势最多跨一个日期边界；长日内部仍走原生自由滚动。
// 三种输入各走各的意图识别：
//   鼠标滚轮——离散格，一格一步；朝今天连滚多格直接回今天；靠虚拟落点连续推进；
//   触控板——一次手势只走一格，手势内的惯性尾巴不再触发新步；
//   触摸——按下到抬起算一次手势，位移直接驱动 scrollTop，不跟原生惯性抢。
const PAD_QUIET = 130          // 触控板静默多久算这次手势结束
const TOUCH_QUIET = 140
const NOTCH_PIXEL = 48         // 像素模式下视为「一格」的最小 delta
const TOUCH_DIR_THRESHOLD = 6
const TOUCH_SELECT_GUARD = 300
const WHEEL_BURST = 400        // 滚轮连击的锚点保持时长，这段时间内算同一次手势
// 同一次连击里格数到这个数、且方向是朝今天走，就直接落回今天，不再逐格推进。
// 按格数而不是按速度判定：格数就是同一手势里的确定性计数，不用再设速度阈值。
const NOTCH_JUMP_TODAY = 8
// 触控板累计满这个像素数才触发一格（鼠标一格≈80px）：低于它就是死区，避免轻扫就翻一整天
const PAD_NOTCH = 80
// 翻页补间的时长：单格对齐原生平滑的手感，距离越远平均速度越快（时长上限），
// 避免滚轮连击 3 格以上时越滚越慢、跟不上手。
const PAGE_DURATION_BASE = 200
const PAGE_DURATION_SLOPE = 0.18
const PAGE_DURATION_MAX = 460

export const pagingMethods = {
  initPagingState() {
    this._pageAnim = false
    this._pageFinish = null
    this._pageRaf = 0
    this._pageTarget = 0
    this._step = null          // 当前正在夹住滚动的那一步
    this._stepTimer = 0
    this._touch = null
    this._touchScrolling = false
    this._touchScrollTimer = 0
    this._pad = null
    this._padTimer = 0
    this._virtualTop = 0       // 滚轮连击时的虚拟起点，不等上一格动画落地
    this._virtualSide = null   // 连击手势起手时站在今天的哪一侧：期间不许越过今天
    this._virtualPending = false
    this._virtualTimer = 0
    this._notchCount = 0       // 本次连击已经过了几格
    this._notchDir = 0         // 本次连击的滚动方向，反向就重新数格
    this._feedback = null      // 过坎进度线的起终点
  },

  teardownPaging() {
    window.clearTimeout(this._stepTimer)
    if (this._pageRaf) cancelAnimationFrame(this._pageRaf)
    window.clearTimeout(this._virtualTimer)
    window.clearTimeout(this._padTimer)
    this._stepTimer = 0
    this._pageRaf = 0
    this._padTimer = 0
    this._pageFinish = null
    this._pageAnim = false
    this._step = null
    this._touch = null
    this._pad = null
    window.clearTimeout(this._touchScrollTimer)
    this._touchScrollTimer = 0
    this._touchScrolling = false
    this._virtualPending = false
    this._virtualSide = null
    this._notchCount = 0
    this.clearDayCrossFeedback()
  },

  cancelPageAnim() {
    if (this._pageAnim) this._pageFinish?.()
    this._cancelStep()
    window.clearTimeout(this._padTimer)
    this._padTimer = 0
    this._pad = null
    this._virtualPending = false
    this._virtualSide = null
    window.clearTimeout(this._touchScrollTimer)
    this._touchScrollTimer = 0
    this._touchScrolling = false
    this._notchCount = 0
    this.clearDayCrossFeedback()
  },

  _cancelStep() {
    window.clearTimeout(this._stepTimer)
    this._stepTimer = 0
    this._step = null
  },

  _finishStep() {
    const step = this._step
    this._cancelStep()
    if (step?.kind === 'cross' && step.source === 'touch') this.animatePageTo(step.target, step.day)
  },

  _scheduleStepSettle(delay) {
    window.clearTimeout(this._stepTimer)
    const step = this._step
    if (!step || (step.source === 'touch' && step.touchDown)) return
    this._stepTimer = window.setTimeout(() => {
      if (this._step !== step) return
      if (step.source === 'touch' && step.touchDown) return
      this._finishStep()
    }, delay)
  },

  // 触控板手势的收尾：静默 PAD_QUIET 才算这一次手势结束。
  // 手势中途的 scrollend 不能清锁，否则惯性尾巴会被当成新手势再走一格。
  _schedulePadSettle() {
    window.clearTimeout(this._padTimer)
    this._padTimer = window.setTimeout(() => {
      this._padTimer = 0
      if (this._step?.source === 'pad') this._step = null
      this._pad = null
    }, PAD_QUIET)
  },

  // 落点几何：enter=顶边贴视口顶，bottom=底边贴视口底。
  readStackGeometry() {
    const stack = this.$refs.stackEl
    if (!stack) return null
    const nodes = [...stack.querySelectorAll('.hw-day-section')]
      .filter((el) => !el.classList.contains('hw-day-section--empty'))
    if (!nodes.length) return null
    const view = stack.clientHeight
    const top = stack.scrollTop
    const max = Math.max(0, stack.scrollHeight - view)
    const sections = nodes.map((el) => {
      const t = el.offsetTop
      const h = el.offsetHeight
      return {
        el,
        day: el.dataset.date,
        top: t,
        height: h,
        tall: h > view + 1,
        enter: Math.max(0, Math.min(t, max)),
        bottom: Math.max(0, Math.min(t + h - view, max)),
      }
    })
    return { stack, sections, view, top, max }
  },

  isFutureDay(day) {
    return day === 'future' || day > this.todayString
  },

  // 这一天的对齐落点：
  //   过去日 → 顶边贴视口顶，回来时从标题下方接着看；
  //   今天/未来日 → 底边贴视口底，新的一天从下方露出来；
  //   长日 → 先贴顶边，进去之后当天内部自由滚；
  //   最后一天 → 走到能到达的最大位置，spacer 保证它的标题吸顶。
  daySnap(sec, dir, isLast) {
    if (isLast) return Math.max(sec.enter, sec.bottom)
    if (sec.tall) return sec.enter
    const day = sec.day
    if (day === this.todayString) return dir > 0 ? sec.bottom : sec.enter
    if (this.isFutureDay(day)) return sec.bottom
    return sec.enter
  },

  // 位置落在今天的哪一侧。必须按几何判定，不能用粘滞日期：
  // 未来日贴底时吸在栈顶的标题还是今天，拿它当锚点会让连击一路滑进过去。
  sideOfToday(geom, pos) {
    const today = geom?.sections.find((sec) => sec.day === this.todayString)
    if (!today) return null
    if (pos < today.enter - 1) return 'past'
    if (pos > today.bottom + 1) return 'future'
    return 'today'
  },

  // 起手时在过去侧就只能滚到今天、在未来侧同理：跨过今天必须换一次手势。
  blocksCrossToday(anchorSide, targetDay) {
    if (!anchorSide || !targetDay) return false
    const today = this.todayString
    const targetSide = targetDay === 'future' || targetDay > today
      ? 'future'
      : (targetDay < today ? 'past' : 'today')
    return (anchorSide === 'past' && targetSide === 'future')
      || (anchorSide === 'future' && targetSide === 'past')
  },

  // 「回今天」的落点：和逐格翻页同一套对齐规则（上滚贴顶、下滚贴底）
  todaySnap(dir) {
    const geom = this.readStackGeometry()
    if (!geom) return null
    const index = geom.sections.findIndex((sec) => sec.day === this.todayString)
    if (index < 0) return null
    const sec = geom.sections[index]
    return { target: this.daySnap(sec, dir, index === geom.sections.length - 1), day: sec.day }
  },

  // 朝 dir 走一步：把每天的对齐落点排成一条单调序列，取前方最近的一格。
  // 起点只用来定位「现在站在序列的哪里」，不再依赖会滞后的顶栏日，
  // 因此不会出现手势中途锚点没更新导致的跳天，也不会连续跨过今天。
  // from 由滚轮连击的虚拟落点提供，保证一格一格接着走，不受动画进度影响。
  computePageStep(dir, from, anchorSide) {
    const geom = this.readStackGeometry()
    if (!geom) return null
    const start = Number.isFinite(from) ? from : geom.top
    const sections = geom.sections
    const lastIndex = sections.length - 1

    // 长日内部：先滚到该方向的日边界，不跨日（容差 1px，避免浮点落点抖动）。
    // 顶边/底边本身也算「在内部」，否则在长日顶边往下会直接跳到下一天。
    const tall = sections.find((sec) => {
      if (!sec.tall) return false
      if (dir > 0) return start >= sec.enter - 1 && start < sec.bottom - 1
      return start > sec.enter + 1 && start <= sec.bottom + 1
    })
    if (tall) {
      const target = dir > 0 ? tall.bottom : tall.enter
      return { kind: 'inside', target, day: tall.day }
    }

    // 落点序列：过去日贴顶、今天/未来日贴底、最后一天贴到栈底。
    const snaps = sections.map((sec, index) => ({
      pos: this.daySnap(sec, dir, index === lastIndex),
      day: sec.day,
      index,
    }))
    snaps.sort((a, b) => a.pos - b.pos)

    let pick = null
    if (dir > 0) {
      pick = snaps.find((s) => s.pos > start + 0.5) || null
    } else {
      for (let i = snaps.length - 1; i >= 0; i--) {
        if (snaps[i].pos < start - 0.5) {
          pick = snaps[i]
          break
        }
      }
    }
    if (!pick) {
      console.debug('[paging] blocked: no snap ahead', { dir, start })
      return null
    }

    const anchor = anchorSide || this.sideOfToday(geom, start)
    if (this.blocksCrossToday(anchor, pick.day)) {
      console.debug('[paging] blocked: cross-today', { dir, anchor, targetDay: pick.day, target: pick.pos })
      return null
    }
    console.debug('[paging] step', { dir, anchor, start, target: pick.pos, nextDay: pick.day })
    return { kind: 'cross', target: pick.pos, day: pick.day }
  },

  isDiscreteWheelNotch(event) {
    const mode = event.deltaMode || 0
    const delta = Math.abs(event.deltaY || 0)
    if (mode === 2) return true
    if (mode === 1) return delta >= 1
    return delta >= NOTCH_PIXEL
  },

  // 连击窗口：WHEEL_BURST 内没有新格子就算这次手势结束
  _armWheelBurst() {
    window.clearTimeout(this._virtualTimer)
    this._virtualTimer = window.setTimeout(() => {
      this._virtualPending = false
      this._virtualSide = null
      this._notchCount = 0
    }, WHEEL_BURST)
  },

  // 鼠标滚轮：每格立即一步；连击靠虚拟落点接力，不做合并也不限速。
  // 长日内部不拦原生滚动，一格一格自由滚。
  onWheelNotch(dir, event) {
    const stack = this.$refs.stackEl
    if (!stack) return
    this._pad = null
    this._cancelStep()
    const wasPending = this._virtualPending
    // 反向滚动是新的意图，格数从头数，别把之前的连击算成「回今天」
    if (!wasPending || this._notchDir !== dir) this._notchCount = 0
    this._notchDir = dir
    this._notchCount++
    // 平滑滚动还在路上时也用动画目标当起点，连击才不会因为读到中间位置而原地打转
    const inFlight = !wasPending && this._pageAnim
    const from = wasPending ? this._virtualTop : (inFlight ? this._pageTarget : stack.scrollTop)
    // 手势锚点看「起手时站在今天的哪一侧」，而不是粘滞日期：
    // 未来日贴底时吸在栈顶的标题还是今天，拿它当锚点会让连击一路滑进过去。
    const anchorSide = (wasPending && this._virtualSide)
      || this.sideOfToday(this.readStackGeometry(), from)

    // 朝今天连滚多格：直接回今天。落位后锚点仍是起手那一侧，
    // 本次连击剩下的格子会被挡在今天，不会顺势滑到对面。
    if (this._notchCount >= NOTCH_JUMP_TODAY
      && ((anchorSide === 'future' && dir < 0) || (anchorSide === 'past' && dir > 0))) {
      event.preventDefault()
      this._virtualPending = true
      this._virtualSide = anchorSide
      this._armWheelBurst()
      const snap = this.todaySnap(dir)
      if (!snap) return
      this._virtualTop = snap.target
      this.animatePageTo(snap.target, snap.day)
      return
    }

    const step = this.computePageStep(dir, from, anchorSide)

    if (step?.kind === 'inside') {
      // 长日内自由滚：交给浏览器原生滚动，只把当天边界夹住
      window.clearTimeout(this._virtualTimer)
      this._virtualPending = false
      this._virtualSide = null
      this._notchCount = 0
      this._step = { ...step, dir, source: 'wheel' }
      this._scheduleStepSettle(TOUCH_QUIET)
      return
    }

    event.preventDefault()
    // 同一次滚轮连击保持同一个锚点：期间可以到「今天」，但不能直接越过。
    // 锚点随落点更新：一旦落进过去/未来侧，后续反向滚动也不能借机跨过今天。
    this._virtualSide = anchorSide
    this._virtualPending = true
    if (!wasPending) this._virtualTop = from
    this._armWheelBurst()
    if (!step) return
    const targetSide = step.day === this.todayString
      ? 'today'
      : (this.isFutureDay(step.day) ? 'future' : 'past')
    this._virtualSide = targetSide === 'today' ? anchorSide : targetSide
    this._virtualTop = step.target
    this.animatePageTo(step.target, step.day)
  },

  // 触控板：累计满 PAD_NOTCH 才触发一格；手势内只走一格，避免轻扫就翻一整天。
  onPadDelta(dir, event) {
    const now = performance.now()
    const stack = this.$refs.stackEl
    if (!stack) return
    const pad = this._pad
    const active = !!pad && pad.dir === dir && (now - pad.lastTime) <= PAD_QUIET
    const delta = Math.abs(event.deltaY || 0)

    if (!active) {
      // 新一次手势：只认一格
      this._cancelStep()
      this._touchScrolling = false
      window.clearTimeout(this._touchScrollTimer)
      this._touchScrollTimer = 0
      window.clearTimeout(this._virtualTimer)
      this._virtualPending = false
      this._virtualSide = null
      this._notchCount = 0
      // 惯性尾巴刚过就接上的新手势沿用上一手势的锚点侧，别借机跨过今天
      const anchorSide = pad?.anchorSide
        || this.sideOfToday(this.readStackGeometry(), this._pageAnim ? this._pageTarget : stack.scrollTop)
      const step = this.computePageStep(dir, stack.scrollTop, anchorSide)
      if (step?.kind === 'inside') {
        // 长日内部：自由滚，不设阈值
        this._pad = { dir, lastTime: now, anchorSide, accumulated: 0, triggered: true }
        this._step = { ...step, dir, source: 'pad' }
        this._schedulePadSettle()
        return
      }
      // 跨日：累计到阈值才触发
      this._pad = { dir, lastTime: now, anchorSide, accumulated: delta, triggered: false }
      this._step = null
      if (delta >= PAD_NOTCH) {
        this._pad.accumulated = 0
        this._pad.triggered = true
        if (step) {
          this._step = { ...step, dir, source: 'pad' }
          if (step.kind === 'cross') {
            const targetSide = step.day === this.todayString
              ? 'today'
              : (this.isFutureDay(step.day) ? 'future' : 'past')
            this._pad.anchorSide = targetSide === 'today' ? anchorSide : targetSide
            this.animatePageTo(step.target, step.day)
          }
        }
        if (step?.kind === 'cross') event.preventDefault()
      } else {
        // 未达阈值：死区，阻止原生滚动，等待累积
        event.preventDefault()
      }
      this._schedulePadSettle()
      return
    }

    // 手势进行中
    pad.lastTime = now
    if (this._step?.kind === 'inside') {
      // 长日内部自由滚：允许原生，由 clamp 夹住
      this._schedulePadSettle()
      return
    }
    if (pad.triggered) {
      // 已触发过一格：本次手势不再推进
      event.preventDefault()
      this._schedulePadSettle()
      return
    }
    // 未触发：累积，达阈值才触发
    pad.accumulated += delta
    if (pad.accumulated >= PAD_NOTCH) {
      pad.accumulated = 0
      pad.triggered = true
      const step = this.computePageStep(dir, stack.scrollTop, pad.anchorSide)
      this._step = step ? { ...step, dir, source: 'pad' } : null
      if (step?.kind === 'cross') {
        const targetSide = step.day === this.todayString
          ? 'today'
          : (this.isFutureDay(step.day) ? 'future' : 'past')
        pad.anchorSide = targetSide === 'today' ? pad.anchorSide : targetSide
        this.animatePageTo(step.target, step.day)
        event.preventDefault()
      } else if (!step) {
        event.preventDefault()
      }
    } else {
      event.preventDefault()
    }
    this._schedulePadSettle()
  },

  onStackWheel(event) {
    if (!this.dialogVisible || this._navAnim) {
      event.preventDefault()
      return
    }
    this._touchScrolling = false
    window.clearTimeout(this._touchScrollTimer)
    this._touchScrollTimer = 0
    const dir = Math.sign(event.deltaY || 0)
    if (!dir || Math.abs(event.deltaX || 0) > Math.abs(event.deltaY || 0)) return
    if (this.isDiscreteWheelNotch(event)) this.onWheelNotch(dir, event)
    else this.onPadDelta(dir, event)
  },

  // touch: native scroll free; fling triggers back-to-today.
  onStackTouchStart(event) {
    if (!this.dialogVisible) return
    const touch = event.touches[0]
    if (!touch) return
    window.clearTimeout(this._touchScrollTimer)
    this._touchScrolling = true
    this._touch = {
      startY: touch.clientY,
      startTime: performance.now(),
      selecting: !!window.getSelection?.()?.toString(),
    }
  },

  onStackTouchEnd(event) {
    window.clearTimeout(this._touchScrollTimer)
    this._touchScrollTimer = window.setTimeout(() => {
      this._touchScrollTimer = 0
      this._touchScrolling = false
    }, 600)
    const state = this._touch
    this._touch = null
    if (!state || !this.dialogVisible) return
    if (state.selecting) return
    const touch = event.changedTouches?.[0]
    if (!touch) return
    const dy = state.startY - touch.clientY
    const dt = Math.max(1, performance.now() - state.startTime)
    const velocity = Math.abs(dy) / dt
    if (Math.abs(dy) < 40 || velocity < 0.45) return
    if (this._navAnim) return
    const dir = dy > 0 ? 1 : -1
    const snap = this.todaySnap(dir)
    if (!snap) return
    this.cancelPageAnim()
    this.animatePageTo(snap.target, snap.day)
  },

  // 触控板/滚轮在长日内自由滚时，把一次手势夹在当天边界
  clampGestureScroll(top) {
    const stack = this.$refs.stackEl
    const step = this._step
    if (!stack || this._pageAnim || this._navAnim || !step || step.target == null) return top
    const clamped = step.dir > 0 ? Math.min(top, step.target) : Math.max(top, step.target)
    if (Math.abs(clamped - top) > 0.5) stack.scrollTop = clamped
    return clamped
  },

  updateStackCrossFeedback() {
    if (this._navAnim) return
    const feedback = this._feedback
    if (!feedback) return
    const geom = this.readStackGeometry()
    const sec = geom?.sections.find((item) => item.day === feedback.day)
    if (!sec) return
    if (this._crossSec && this._crossSec !== sec.el) {
      this._crossSec.style.removeProperty('--day-cross')
    }
    this._crossSec = sec.el
    const span = feedback.to - feedback.from
    const progress = Math.abs(span) > 2
      ? Math.max(0, Math.min(1, (geom.top - feedback.from) / span))
      : 0
    sec.el.style.setProperty('--day-cross', progress.toFixed(3))
  },

  clearStackCrossFeedback() {
    this._crossSec?.style.removeProperty('--day-cross')
    this._crossSec = null
  },

  clearDayCrossFeedback() {
    this._feedback = null
    this.clearStackCrossFeedback()
  },

  // 翻页只动 scrollTop；已在跑的动画直接改目标，不排队、不限速。
  // 不用原生 smooth：浏览器每次改滚动目标都要重启缓动曲线，连击 3 格以上会明显滞后；
  // 自绘 rAF 补间从当前位置重新起跑（缓出＝起步即全速），改目标也不掉速。
  animatePageTo(target, feedbackDay = '') {
    const stack = this.$refs.stackEl
    if (!stack || this._navAnim) return
    const max = Math.max(0, stack.scrollHeight - stack.clientHeight)
    const to = Math.max(0, Math.min(Math.round(target), max))
    if (this._pageAnim) {
      // 目标没变就让现有补间继续跑，别打断（否则会停在半路）
      if (Math.abs(this._pageTarget - to) < 2) return
      this._pageFinish?.()
    }
    if (Math.abs(stack.scrollTop - to) < 2) {
      this.clearDayCrossFeedback()
      return
    }
    const from = stack.scrollTop
    const distance = Math.abs(to - from)
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    this._pageAnim = true
    this._pageTarget = to
    if (feedbackDay) {
      this._feedback = { day: feedbackDay, from, to }
    }
    const duration = reduce
      ? 0
      : Math.max(PAGE_DURATION_BASE, Math.min(PAGE_DURATION_MAX, PAGE_DURATION_BASE + distance * PAGE_DURATION_SLOPE))
    const startedAt = performance.now()
    let done = false
    const finish = () => {
      if (done) return
      done = true
      if (this._pageRaf) cancelAnimationFrame(this._pageRaf)
      this._pageRaf = 0
      this._pageAnim = false
      this._pageFinish = null
      this.clearDayCrossFeedback()
      this.syncStickyDate()
    }
    const tick = (now) => {
      if (done) return
      const t = duration ? Math.min(1, (now - startedAt) / duration) : 1
      // 缓出：起步速度最大，连击改目标时不会有重新加速的滞后感
      const eased = 1 - (1 - t) ** 3
      stack.scrollTop = from + (to - from) * eased
      if (t < 1) {
        this._pageRaf = requestAnimationFrame(tick)
        return
      }
      finish()
    }
    this._pageFinish = finish
    this._pageRaf = requestAnimationFrame(tick)
  },

  onStackScroll() {
    if (this._navAnim) return
    const stack = this.$refs.stackEl
    if (!stack) return
    this.clampGestureScroll(stack.scrollTop)
    const step = this._step
    if (step?.source === 'pad') this._schedulePadSettle()
    else if (step) this._scheduleStepSettle(TOUCH_QUIET)
    this.syncStickyDate()
    if (!this._stackScrollRaf) {
      this._stackScrollRaf = requestAnimationFrame(() => {
        this._stackScrollRaf = 0
        this.updateStackCrossFeedback()
      })
    }
  },

  onStackScrollEnd() {
    if (this._navAnim || this._pageAnim) return
    if (this._step?.source === 'touch') this._scheduleStepSettle(TOUCH_QUIET)
    // pad/wheel 的收尾交给静默计时器：手势中途的 scrollend 不能把锁解掉
  },
}
