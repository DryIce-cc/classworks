<template>
  <v-dialog
    v-model="dialogVisible"
    class="homework-dialog"
    :transition="false"
    eager
    no-click-animation
    :fullscreen="false"
    :width="dialogBaseWidth"
    :max-width="dialogMaxWidth"
    content-class="homework-dialog-content"
    :content-props="{ style: dialogZoomStyle }"
    scroll-strategy="none"
    persistent
  >
    <v-card
      class="hw-card"
      :class="{ 'hw-card-closing': closeWarn }"
      :style="{ maxHeight: cardMaxHeight }"
      border
      @mousedown="holdFocus"
      @contextmenu="blockMenu"
    >
      <v-card-title class="hw-title">
        {{ title }}
      </v-card-title>

      <v-card-text class="hw-panel">
        <div ref="editorRow" class="d-flex hw-row">
          <div class="hw-editor-col flex-grow-1">
            <div ref="dateCaption" class="date-caption">
              <span class="day-label" :class="canGoToday ? 'text-yellow' : 'text-medium-emphasis'">{{ dayName }}的作业</span>
              <v-spacer />
              <Transition name="fade">
                <v-btn
                  v-if="canGoToday"
                  size="small"
                  variant="tonal"
                  prepend-icon="mdi-calendar-today"
                  @mousedown.prevent
                  @click="goToday"
                >
                  回到今天
                </v-btn>
              </Transition>
              <v-btn
                ref="dateBtnPrev"
                icon="mdi-chevron-left"
                size="small"
                variant="text"
                title="上一天"
                @mousedown.prevent
                @click="shiftDate(-1)"
              />
              <v-menu v-model="pickerOpen" :close-on-content-click="false" location="bottom">
                <template #activator="{ props: activatorProps }">
                  <v-btn
                    v-bind="activatorProps"
                    icon="mdi-calendar"
                    size="small"
                    variant="text"
                    title="选择日期"
                  />
                </template>
                <v-card border :style="pickerZoomStyle">
                  <v-date-picker
                    :model-value="currentDateObj"
                    color="primary"
                    @update:model-value="selectDate"
                  />
                </v-card>
              </v-menu>
              <v-btn
                ref="dateBtnNext"
                prepend-icon="mdi-chevron-right"
                rounded="pill"
                variant="text"
                size="small"
                @mousedown.prevent
                @click="shiftDate(1)"
              >
                {{ nextDayName }}
              </v-btn>
              <div class="date-note" :class="{ 'date-note--on': showDateNote }" aria-hidden="true">
                <span class="date-note__label" :style="{ left: forkStem + '%' }">编辑日期</span>
                <svg class="date-note__fork" viewBox="0 0 100 20" preserveAspectRatio="none">
                  <line :x1="noteFork[0]" y1="20" :x2="noteFork[0]" y2="10" class="date-note__stroke" />
                  <line :x1="noteFork[1]" y1="20" :x2="noteFork[1]" y2="10" class="date-note__stroke" />
                  <line :x1="noteFork[0]" y1="10" :x2="noteFork[1]" y2="10" class="date-note__stroke" />
                  <line :x1="forkStem" y1="10" :x2="forkStem" y2="0" class="date-note__stroke" />
                </svg>
              </div>
            </div>

            <!-- 滚动只发生在这一列：滚动到哪天就把焦点/日期转到哪天 -->
            <div ref="stackEl" class="hw-stack" @scroll="onStackScroll" @focusin="onStackFocusin">
              <div
                v-for="day in stackDays"
                :key="day"
                class="hw-day-section"
                :class="{
                  'hw-day-section--active': day === currentDate,
                  'hw-day-section--today': day === todayString,
                }"
                :data-date="day"
              >
                <div class="hw-day-label">{{ dayLabel(day) }}</div>
                <homework-editor
                  :ref="(el) => setEditorRef(day, el)"
                  class="hw-field"
                  :model-value="drafts[day] || ''"
                  :own-date="day"
                  @update:model-value="onDayUpdate(day, $event)"
                  @selection-change="onDaySelection(day, $event)"
                  @coach="onDayCoach(day, $event)"
                />
              </div>
            </div>

            <!-- 附加科目：只在光标停在这天的空行上摆出来；不摆时用 visibility 留着位置 -->
            <div
              v-if="extraSubjects.length"
              class="extra-subjects vis-fade mt-4"
              :class="{ 'vis-fade-off': !showExtraSubjects }"
            >
              <div class="d-flex flex-wrap ga-2">
                <v-chip
                  v-for="name in extraSubjects"
                  :key="name"
                  size="small"
                  variant="outlined"
                  @mousedown.prevent
                  @click="insertExtraSubject(name)"
                >#{{ name }}：</v-chip>
              </div>
            </div>

            <homework-phrase-panel :rows="panel" @tap="tapChip" />
          </div>

          <homework-keypad
            :bottom-keys="bottomKeys"
            :show-bottom-keys="showBottomKeys"
            :pad-keys="padKeys"
            :caret-at-line-start="caretAtLineStart"
            @insert="insertAtCursor"
            @paste="pasteFromClipboard"
            @next-line="startNextItem"
            @toggle-heading="toggleHeading"
            @hold-start="startHoldRepeat"
          />
        </div>
      </v-card-text>
    </v-card>

    <!-- 非今天段落的黄线：盖在卡片最外侧 -->
    <TransitionGroup name="hwe-bar" tag="div" class="hwe-other-day-col" aria-hidden="true">
      <div
        v-for="(bar, index) in otherDayBars"
        :key="index"
        class="hwe-other-day-bar"
        :style="{ top: bar.top + 'px', height: bar.height + 'px' }"
      />
    </TransitionGroup>

    <div
      ref="arrowCol"
      class="homework-arrow-col"
      :class="{ 'homework-arrow-off': !arrowVisible }"
      :style="{ left: arrowLeft + 'px' }"
    >
      <div ref="arrowZone" class="homework-arrow-zone" :style="{ top: arrowTop + 'px' }">
        <div :class="['homework-arrow', { play: arrowPlaying }]">
          <svg width="208" height="88" viewBox="0 0 208 88">
            <defs>
              <path id="hwArrowTextTop" d="M12,46 Q104,26 196,26" />
              <path id="hwArrowTextBottom" d="M12,76 Q104,56 196,56" />
              <path id="hwArrowRibbonTop" d="M26.72,42.93 Q94.8,29.31 162.88,26.65" />
              <path id="hwArrowRibbonBottom" d="M26.72,72.93 Q94.8,59.31 162.88,56.65" />
              <filter id="hwArrowRibbonBlur" x="-30%" y="-350%" width="160%" height="800%" color-interpolation-filters="sRGB">
                <feGaussianBlur stdDeviation="5.5" />
              </filter>
            </defs>
            <g class="homework-arrow-fade homework-arrow-fade-top">
              <use href="#hwArrowRibbonTop" class="homework-arrow-ribbon" filter="url(#hwArrowRibbonBlur)" />
            </g>
            <g class="homework-arrow-fade homework-arrow-fade-bottom">
              <use href="#hwArrowRibbonBottom" class="homework-arrow-ribbon" filter="url(#hwArrowRibbonBlur)" />
            </g>
            <path class="homework-arrow-shaft" d="M12,56 Q104,36 196,36" pathLength="1" />
            <path class="homework-arrow-head" d="M182,28 L196,36 L182,44" pathLength="1" />
            <g class="homework-arrow-fade homework-arrow-fade-top">
              <text class="homework-arrow-hint">
                <textPath href="#hwArrowTextTop" startOffset="43%" text-anchor="middle"><tspan
                  v-for="(seg, i) in arrowHintTop"
                  :key="i"
                  :class="{ 'homework-arrow-hint-yellow': seg.yellow }"
                >{{ seg.text }}</tspan></textPath>
              </text>
            </g>
            <g class="homework-arrow-fade homework-arrow-fade-bottom">
              <text class="homework-arrow-hint">
                <textPath href="#hwArrowTextBottom" startOffset="45%" text-anchor="middle"><tspan
                  v-for="(seg, i) in arrowHintBottom"
                  :key="i"
                  :class="{ 'homework-arrow-hint-yellow': seg.yellow }"
                >{{ seg.text }}</tspan></textPath>
              </text>
            </g>
          </svg>
        </div>
      </div>
    </div>

    <!-- 缩放条 teleport 到 body，见模板底部 EditorZoomBar -->
    <div class="dialog-slogan" :class="{ 'dialog-slogan-on': sloganVisible }">
      <span>点击任意位置完成编辑</span>
      <span class="dialog-slogan-keys">Esc / Ctrl+S </span>
    </div>
  </v-dialog>

  <editor-zoom-bar
    :visible="zoomBarVisible"
    :value="editorZoom"
    :min="zoomMin"
    :max="zoomMax"
    @update:value="setEditorZoom"
    @steal-focus="restoreEditorFocus"
  />
</template>

<script>
import HomeworkEditor from '@/components/HomeworkEditor.vue'
import HomeworkKeypad from '@/components/home/HomeworkKeypad.vue'
import HomeworkPhrasePanel from '@/components/home/HomeworkPhrasePanel.vue'
import EditorZoomBar from '@/components/home/EditorZoomBar.vue'
import { getSetting, watchSettings } from '@/utils/settings'
import dataProvider from '@/utils/dataProvider'
import { dayDataKey, dayFromKey, FUTURE_DAY } from '@/utils/storageKeys'
import { formatDayName, parseDateString, shiftDateString, toDateString } from '@/utils/date'
import { BOTTOM_KEYS, contextKeys, hints, panelRows } from '@/utils/homeworkPanel'
import { lineReserveDays } from '@/utils/homeworkReserve'
import { headingAbove, isHeadingLine } from '@/utils/homeworkText'
import {
  commonDayInSelection,
  hasMixedDaysInSelection,
} from '@/utils/homeworkDayOps'
import { splitContent, positionAt } from '@/utils/homeworkList'
import { DIALOG_BASE_WIDTH, ZOOM_MIN, ZOOM_MAX, FOCUS_KEEP_SELECTOR } from '@/components/editDialog/constants'
import { morphMethods } from '@/components/editDialog/morph'
import { idleMethods } from '@/components/editDialog/idle'
import { pressMethods } from '@/components/editDialog/press'
import { dayOpsMethods } from '@/components/editDialog/dayOps'
import { reserveMethods } from '@/components/editDialog/reserve'
import { numberingMethods } from '@/components/editDialog/numbering'
import { coachMethods } from '@/components/editDialog/coach'
import { editTextMethods } from '@/components/editDialog/editText'
import { zoomMethods } from '@/components/editDialog/zoom'

export default {
  name: 'HomeworkEditDialog',
  components: { HomeworkEditor, HomeworkKeypad, HomeworkPhrasePanel, EditorZoomBar },
  props: {
    modelValue: {
      type: Boolean,
      required: true,
    },
    // 既是卡片标题，也是存档里的 key
    title: {
      type: String,
      required: true,
    },
    // 打开时停在哪一天。展示板正在看的那天；FUTURE_DAY 是合法入口
    initialDate: {
      type: String,
      default: '',
    },
    // 点卡片某行带来的光标位置 { line, column }；没有就放末尾空行
    initialCaret: {
      type: Object,
      default: null,
    },
    extraSubjects: {
      type: Array,
      default: () => [],
    },
    // 点开面板的那张卡片在视口里的位置，面板从这儿长出来
    origin: {
      type: Object,
      default: null,
    },
  },
  emits: ['update:modelValue', 'save', 'preview'],
  data() {
    return {
      morphHidden: false,
      zoomBarVisible: false,
      sloganVisible: false,
      pendingCaretToEnd: false,
      // 日期 -> 正文；翻日子再翻回来时改动还在
      drafts: {},
      initialDrafts: {},
      currentDate: '',
      stackDays: [],
      FUTURE_DAY: FUTURE_DAY,
      currentLine: '',
      currentLineIndex: 0,
      currentLineStart: 0,
      currentLineEnd: 0,
      caretInLine: 0,
      arrowTop: 0,
      noteFork: [40, 60],
      arrowLeft: 0,
      arrowVisible: false,
      arrowPlaying: false,
      otherDayBars: [],
      arrowHintTop: [],
      arrowHintBottom: [],
      lastArrowLine: -1,
      coach: null,
      selectedRange: null,
      hasSelection: false,
      pickerOpen: false,
      editorZoom: getSetting('editor.zoom') || 100,
      zoomMin: ZOOM_MIN,
      zoomMax: ZOOM_MAX,
      closeWarn: false,
    }
  },
  created() {
    this._press = null
    this._programmatic = false
    this._closeTimer = 0
    this._closeDeadline = 0
    this._baseCache = {}
    this._previewToken = 0
    this._holdDelay = 0
    this._holdRepeat = 0
    this._zoomFocusTimer = 0
    this._closing = false
    this._openAnim = null
    this._arrowScrollers = null
    this.editorRefs = {}
    this._navigatedDays = new Set()
    // 程序性滚动的目标位置：用来把「导航滚动」和「用户滚动」分开
    this._stackTarget = null
    // 一次性光标位置（点卡片进来时用），focusAndSync 消费后清空
    this._pendingCaret = null
  },
  mounted() {
    document.addEventListener('pointerdown', this.handlePressStart, true)
    document.addEventListener('pointerup', this.handlePressEnd, true)
    document.addEventListener('pointercancel', this.cancelPress, true)
    document.addEventListener('pointerdown', this.resetCloseCountdown, true)
    document.addEventListener('keydown', this.resetCloseCountdown, true)
    document.addEventListener('wheel', this.resetCloseCountdown, { capture: true, passive: true })
    document.addEventListener('pointermove', this.resetCloseCountdown, { capture: true, passive: true })
    document.addEventListener('visibilitychange', this.handleVisibilityChange)
    document.addEventListener('keydown', this.handleKeydown, true)
    window.addEventListener('beforeunload', this.handleBeforeUnload)
    this.unwatchSettings = watchSettings((settings, event) => {
      if (event && event.key !== 'editor.zoom') return
      this.editorZoom = getSetting('editor.zoom') || 100
    })
    this.$nextTick(() => {
      this.attachArrowScroll()
      this.updateOtherDayBars()
    })
  },
  beforeUnmount() {
    this.stopHoldRepeat()
    this.detachArrowScroll()
    window.clearTimeout(this._zoomFocusTimer)
    document.removeEventListener('pointerdown', this.handlePressStart, true)
    document.removeEventListener('pointerup', this.handlePressEnd, true)
    document.removeEventListener('pointercancel', this.cancelPress, true)
    document.removeEventListener('pointerdown', this.resetCloseCountdown, true)
    document.removeEventListener('keydown', this.resetCloseCountdown, true)
    document.removeEventListener('wheel', this.resetCloseCountdown, true)
    document.removeEventListener('pointermove', this.resetCloseCountdown, true)
    document.removeEventListener('visibilitychange', this.handleVisibilityChange)
    document.removeEventListener('keydown', this.handleKeydown, true)
    window.removeEventListener('beforeunload', this.handleBeforeUnload)
    if (this.unwatchSettings) this.unwatchSettings()
  },
  computed: {
    dialogBaseWidth() {
      return DIALOG_BASE_WIDTH
    },
    // zoom 是真缩排版尺寸；transform: scale() 不行，缩出来的空白还留在对话框盒子里
    dialogZoomStyle() {
      return {
        zoom: `${this.editorZoom}%`,
        opacity: this.morphHidden ? 0 : 1,
      }
    },
    pickerZoomStyle() {
      return { zoom: `${this.editorZoom}%` }
    },
    // max-width 在「排版尺寸」这一层卡，要先把视口能让出的宽度放大回 1/缩放
    dialogMaxWidth() {
      const zoom = this.editorZoom / 100
      return `calc((100vw - 48px) / ${zoom})`
    },
    // 卡片高度封顶视口：超出部分只让编辑框栈自己滚，日期栏和按钮不动
    cardMaxHeight() {
      const zoom = this.editorZoom / 100
      return `calc((100dvh - 48px) / ${zoom})`
    },
    dialogVisible: {
      get() {
        return this.modelValue
      },
      set(value) {
        this.$emit('update:modelValue', value)
      },
    },
    content: {
      get() {
        return this.drafts[this.currentDate] || ''
      },
      set(value) {
        this.drafts[this.currentDate] = value
      },
    },
    listMap() {
      return splitContent(this.content)
    },
    currentBodyLine() {
      return this.listMap.bodies[this.currentLineIndex] ?? ''
    },
    todayString() {
      return toDateString(new Date())
    },
    startDate() {
      return this.initialDate === FUTURE_DAY || /^\d{8}$/.test(this.initialDate)
        ? this.initialDate
        : this.todayString
    },
    // FUTURE_DAY 没有具体日期，从「这一天」出算的地方都拿今天顶上
    anchorDate() {
      return this.currentDate === FUTURE_DAY ? this.todayString : this.currentDate
    },
    currentDateObj() {
      return parseDateString(this.anchorDate)
    },
    dayName() {
      return this.currentDate === FUTURE_DAY ? '未来' : formatDayName(this.currentDate)
    },
    nextDayName() {
      return formatDayName(shiftDateString(this.anchorDate, 1))
    },
    canGoToday() {
      return !!this.currentDate && this.currentDate !== this.todayString
    },
    forkStem() {
      const f = this.noteFork
      return Math.round((f[0] + f[1]) / 2)
    },
    // 「编辑日期」注释要的：面板不是今天、或光标段归别的日子时才出现
    showDateNote() {
      if (!this.currentDate) return false
      if (this.currentDate !== this.todayString) return true
      const rows = this.content.split('\n')
      const owners = lineReserveDays(rows, this.currentDate, this.todayString)
      const owner = owners[this.currentLineIndex]
      return !!owner && owner !== this.currentDate
    },
    // 「的 xx」那个 xx 用光标所在那一节的小标题名；都没有就空着，面板退回「的作业」
    reserveScope() {
      if (isHeadingLine(this.currentLine)) return this.currentLine
      return headingAbove(this.content, this.currentLineStart)
    },
    // 面板四行：哪一层都正好四行，高度才不变来变去
    panel() {
      const selection = this.selectedRange
        ? { day: this.selectionDay, mixed: this.selectionMixedDays }
        : null
      return panelRows(
        this.currentLine,
        this.todayString,
        this.reserveScope,
        this.currentDate,
        selection,
      )
    },
    selectionDay() {
      if (!this.selectedRange) return ''
      return commonDayInSelection(
        this.content,
        this.selectedRange.start,
        this.selectedRange.end,
        this.todayString,
        this.currentDate,
      )
    },
    selectionMixedDays() {
      if (!this.selectedRange) return false
      return hasMixedDaysInSelection(
        this.content,
        this.selectedRange.start,
        this.selectedRange.end,
        this.todayString,
        this.currentDate,
      )
    },
    bottomKeys() {
      return BOTTOM_KEYS
    },
    showExtraSubjects() {
      return !this.selectedRange && this.currentBodyLine.trim() === ''
    },
    padKeys() {
      return contextKeys(this.textBeforeCaret)
    },
    showBottomKeys() {
      return hints(this.textBeforeCaret)
    },
    textBeforeCaret() {
      return this.currentBodyLine.slice(0, this.caretInLine)
    },
    caretAtLineStart() {
      return !this.hasSelection && this.caretInLine === 0
    },
  },
  watch: {
    // 日期选择器收起来之后把焦点还给输入框
    pickerOpen(open) {
      if (open || !this.dialogVisible) return
      this.$nextTick(() => {
        this.getEditor()?.focus?.({ preventScroll: true })
      })
    },
    // 正文一动就把预览推给展示板；真写盘只发生在 handleClose
    drafts: {
      deep: true,
      handler() {
        this.pushPreview()
      },
    },
    async modelValue(newValue) {
      if (newValue) {
        this._closing = false
        this.morphHidden = true
        this.zoomBarVisible = false
        this.sloganVisible = false
        this.drafts = {}
        this.initialDrafts = {}
        this._baseCache = {}
        this.startCloseCountdown()
        this.currentDate = this.startDate
        await this.loadStackDays()
        this.pendingCaretToEnd = true
        this._pendingCaret = this.resolveInitialCaret()
        this.focusAndSync()
        this.$nextTick(() => {
          // 打开时把主焦点日滚到栈中间：过去的日子在上方、将来的在下方
          this.scrollDayIntoView(this.currentDate)
          this.measureDateNoteFork()
        })
        this.$nextTick(this.startOpenMorph)
        this.coach = null
        this.lastArrowLine = -1
        this.$nextTick(() => {
          this.attachArrowScroll()
          this.updateArrow()
        })
      } else {
        this.stopCloseCountdown()
      }
    },
  },
  methods: {
    ...morphMethods,
    ...idleMethods,
    ...pressMethods,
    ...dayOpsMethods,
    ...reserveMethods,
    ...numberingMethods,
    ...coachMethods,
    ...editTextMethods,
    ...zoomMethods,

    getEditor() {
      return this.editorRefs?.[this.currentDate] || null
    },
    // 打开面板就是来接着写的；动画收尾才轮到聚焦，期间用户自己点了控件就别再抢
    focusIfPending() {
      if (!this.pendingCaretToEnd) return
      this.pendingCaretToEnd = false
      if (!this.dialogVisible) return
      const active = document.activeElement
      if (active && active !== document.body && active.closest?.(FOCUS_KEEP_SELECTOR)) return
      this.focusAndSync()
    },
    // 聚焦等一拍；有点卡片带来的光标位置就用它，否则落正文末尾。
    // 先定位再聚焦：focus() 里会把光标滚进视口，顺序反了滚的还是旧光标
    focusAndSync() {
      this.$nextTick(() => {
        const caret = this._pendingCaret ?? this.content.length
        this._pendingCaret = null
        this.getEditor()?.setCaret?.(caret)
        this.focusInput()
        this.updateCurrentLine()
      })
    },
    // { line, column } → 正文偏移；换不出来返回 null（面板按旧行为放末尾）
    resolveInitialCaret() {
      const caret = this.initialCaret
      if (!caret || !Number.isInteger(caret.line) || caret.line < 0) return null
      const offset = positionAt(splitContent(this.content), caret.line, Number(caret.column) || 0)
      return Number.isFinite(offset) ? offset : null
    },
    focusInput() {
      this.getEditor()?.focus?.()
    },
    setEditorRef(day, el) {
      if (el) this.editorRefs[day] = el
      else delete this.editorRefs[day]
    },
    onDayUpdate(day, value) {
      this.drafts[day] = value ?? ''
      if (day === this.currentDate) this.updateCurrentLine()
    },
    onDaySelection(day) {
      if (day !== this.currentDate) return
      this.updateCurrentLine()
    },
    onDayCoach(day, payload) {
      if (day !== this.currentDate) return
      this.onEditorCoach(payload)
    },
    dayLabel(day) {
      return day === FUTURE_DAY ? '未来的作业' : formatDayName(day)
    },
    // 导航后把目标编辑框滚到栈中间（打开面板、编辑日期按钮、预定按钮都走这里）
    scrollDayIntoView(day) {
      const stack = this.$refs.stackEl
      if (!stack || !day) return
      const el = stack.querySelector(`.hw-day-section[data-date="${day}"]`)
      if (!el) return
      const top = el.offsetTop - Math.max(0, (stack.clientHeight - el.offsetHeight) / 2)
      const target = Math.max(0, Math.min(top, stack.scrollHeight - stack.clientHeight))
      if (Math.abs(stack.scrollTop - target) < 1) return
      this._stackTarget = target
      stack.scrollTop = target
    },
    // 栈视口中线正压着哪一天；一条缝都没压住就取最近的
    dayAtStackCenter(stack) {
      const rect = stack.getBoundingClientRect()
      const mid = rect.top + stack.clientHeight / 2
      let best = ''
      let bestDist = Infinity
      for (const el of stack.querySelectorAll('.hw-day-section')) {
        const r = el.getBoundingClientRect()
        if (mid >= r.top && mid < r.bottom) return el.dataset.date
        const dist = mid < r.top ? r.top - mid : mid - r.bottom
        if (dist < bestDist) {
          bestDist = dist
          best = el.dataset.date
        }
      }
      return best
    },
    // 用户滚动：滚到哪天就把日期和焦点转到哪天；焦点在按钮等控件上时不抢
    onStackScroll() {
      const stack = this.$refs.stackEl
      if (!stack) return
      if (this._stackTarget != null) {
        if (Math.abs(stack.scrollTop - this._stackTarget) < 2) {
          this._stackTarget = null
          return
        }
        this._stackTarget = null
      }
      const day = this.dayAtStackCenter(stack)
      if (!day || day === this.currentDate) return
      this.currentDate = day
      this.updateCurrentLine()
      const active = document.activeElement
      const inControl =
        active && active !== document.body && !active.closest?.('.cm-editor, .cm-content')
      if (!inControl) this.getEditor()?.focus?.()
    },
    // 点进别的编辑框：焦点到哪天，日期栏/coach 就跟到哪天（光标位置由编辑器实例自己保管）
    onStackFocusin(event) {
      const day = event.target?.closest?.('.hw-day-section')?.dataset?.date
      if (!day || day === this.currentDate) return
      this.currentDate = day
      this.updateCurrentLine()
    },
    async loadStackDays() {
      const days = new Set()
      days.add(this.todayString)
      days.add(FUTURE_DAY)
      for (const d of Object.keys(this.drafts || {})) days.add(d)
      if (this.initialDate) days.add(this.initialDate)
      for (const d of this._navigatedDays || []) days.add(d)
      try {
        const res = await dataProvider.loadKeys({ limit: 1000 })
        if (res?.ok && Array.isArray(res.data)) {
          const dates = res.data.map(dayFromKey).filter(Boolean)
          // readStoredDay 返回的是正文字符串（不是对象）：直接看有没有内容
          const contents = await Promise.all(dates.map((ds) => this.ensureBase(ds)))
          dates.forEach((ds, index) => {
            if ((contents[index] || '').trim()) days.add(ds)
          })
        }
      } catch (error) {
        console.warn('加载多日列表失败:', error)
      }
      const past = [...days].filter((d) => d !== FUTURE_DAY && d < this.todayString).sort()
      const future = [...days].filter((d) => d !== FUTURE_DAY && d > this.todayString).sort()
      this.stackDays = [...new Set([...past, this.todayString, ...future, FUTURE_DAY])]
      // 懒加载内容：有内容的日子才进 stack，这里补齐草稿（注意别走 loadContent：
      // 它内部会改 currentDate，遍历期间会互相覆盖）
      for (const d of this.stackDays) {
        if (this.drafts[d] != null) continue
        const trimmed = (await this.ensureBase(d)).trim()
        this.initialDrafts[d] = trimmed
        this.drafts[d] = this.padTrailingBlankLines(trimmed)
      }
    },
  },
}
</script>

<style scoped src="./editDialog/homework-edit-dialog.scss" lang="scss"></style>
