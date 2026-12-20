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
    scroll-strategy="block"
    persistent
  >
    <v-card
      class="hw-card"
      :class="{ 'hw-card-closing': closeWarn }"
      :style="{ maxHeight: cardMaxHeight }"
      border
      @mousedown="holdFocus"
      @contextmenu="blockMenu"
      @wheel.capture="onStackWheel"
      @touchstart.capture.passive="onDialogTouchStart"
      @touchmove.capture="onDialogTouchMove"
      @touchend.capture.passive="onDialogTouchEnd($event, true)"
      @touchcancel.capture.passive="onDialogTouchEnd($event, false)"
    >
      <v-card-title class="hw-title">
        {{ title }}
      </v-card-title>

      <v-card-text class="hw-panel">
        <div ref="editorRow" class="d-flex hw-row">
          <div class="hw-editor-col flex-grow-1">
            <div ref="dateCaption" class="date-caption">
              <v-spacer />
              <v-btn
                ref="dateBtnPrev"
                icon="mdi-chevron-left"
                size="small"
                variant="text"
                title="上一天"
                :disabled="!canGoPrev"
                @mousedown.prevent
                @click="shiftDate(-1)"
              />
              <v-btn
                size="small"
                variant="text"
                rounded="pill"
                :disabled="isToday"
                @mousedown.prevent
                @click="goToday"
              >
                今天
              </v-btn>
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
                    :model-value="pickerModelValue"
                    color="primary"
                    @update:model-value="selectDate"
                  />
                </v-card>
              </v-menu>
              <v-btn
                ref="dateBtnNext"
                icon="mdi-chevron-right"
                variant="text"
                size="small"
                title="下一天"
                :disabled="!canGoNext"
                @mousedown.prevent
                @click="shiftDate(1)"
              />
              <div v-if="dialogVisible && !closing" class="date-note" :class="{ 'date-note--on': showDateNote }" aria-hidden="true">
                <span class="date-note__label" :style="{ left: forkStem + '%' }">编辑日期</span>
                <svg class="date-note__fork" viewBox="0 0 100 20" preserveAspectRatio="none">
                  <line :x1="noteFork[0]" y1="20" :x2="noteFork[0]" y2="10" class="date-note__stroke" />
                  <line :x1="noteFork[1]" y1="20" :x2="noteFork[1]" y2="10" class="date-note__stroke" />
                  <line :x1="noteFork[0]" y1="10" :x2="noteFork[1]" y2="10" class="date-note__stroke" />
                  <line :x1="forkStem" y1="10" :x2="forkStem" y2="0" class="date-note__stroke" />
                </svg>
              </div>
            </div>

            <!-- 触屏沿用原生滚动和惯性，滚轮由 onStackWheel 接管并缓动。 -->
            <div
              ref="stackEl"
              class="hw-stack"
              @scroll="onStackScroll"
              @focusin="onStackFocusin"
            >
              <div
                v-for="day in visibleDays"
                  :key="day"
                  class="hw-day-section"
                  :class="{
                    'hw-day-section--today': day === todayString,
                    'hw-day-section--past': day < todayString,
                    'hw-day-section--empty': day !== todayString && day !== editingDate && !(drafts[day] || '').trim(),
                  }"
                  :data-date="day"
                >
                  <div class="hw-day-label">{{ dayLabel(day) }}</div>
                  <div class="hw-day-section__body">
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
import { BOTTOM_KEYS, contextKeys, hints, panelRows, SUGGEST_WORDS } from '@/utils/homeworkPanel'
import { lineReserveDays } from '@/utils/homeworkReserve'
import { headingAbove, isHeadingLine, withTrailingBlankLine } from '@/utils/homeworkText'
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
    initialContents: { type: Object, default: () => ({}) },
    storage: { type: Object, default: () => dataProvider },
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
      closing: false,
      zoomBarVisible: false,
      sloganVisible: false,
      pendingCaretToEnd: false,
      // 日期 -> 正文；翻日子再翻回来时改动还在
      drafts: {},
      initialDrafts: {},
      currentDate: '',
      // 正在写的那一天：焦点停在哪个编辑框就是哪天；没聚焦过退回 currentDate
      editDate: '',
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
    this._openAnim = null
    this._arrowScrollers = null
    this.editorRefs = {}
    this._navigatedDays = new Set()
    this._touchScrolling = false
    // 程序化滚动动画的状态；动画期间 onStackScroll 不反写日期
    this._navToken = 0
    // 程序化定位（scrollDayIntoView）期间：suppress height sync，避免切日/开窗时高度被撑大导致闪跳
    this._suppressHeightSync = false
    this._navRaf = 0
    this._navFinish = null
    this._scrollAnimActive = false
    this._wheelTargetTop = null
    this._wheelRaf = 0
    this._touchFlingRaf = 0
    this._dialogTouch = null
    this._lastBounds = null
    // 滚动只改栈的 DOM 高度，避免逐帧触发各天编辑器重渲染。
    this._stackHeight = 0
    this._lastStackScrollTop = 0
    this._caretScrollRaf = 0
    // 存档内容缓存只在同一科目内复用；改过的日子关窗时作废
    this._baseCacheTitle = ''
    this._stackObserver = null
    // 打开定位完成前 watch 不重测栈高，避免测到未稳定的高度；定位完成后才置 true
    this._foldReady = false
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
    })
    // 异步组件挂载前用户可能已经点开，初始为 true 时不会触发监听器。
    if (this.modelValue) this.onDialogVisibilityChange(true)
  },
  beforeUnmount() {
    this._cancelScrollAnim?.()
    cancelAnimationFrame(this._caretScrollRaf)
    this.stopHoldRepeat()
    this.detachArrowScroll()
    this.teardownStackObserver()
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
        return this.drafts[this.editingDate] || ''
      },
      set(value) {
        if (this.editingDate) this.drafts[this.editingDate] = value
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
    // 正在写的那一天（内容与光标都跟它走）
    editingDate() {
      return this.editDate || this.currentDate
    },
    // 渲染所有已加载的日期（含空日），避免空日进出 DOM 导致滚动位置跳变/闪 today；
    // 空日仅通过样式渐隐，不再移除节点
    visibleDays() {
      return this.stackDays || []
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
    // 未来作业（FUTURE_DAY）没有具体日期：日期选择器不把它画成「今天」的选中值
    pickerModelValue() {
      return this.currentDate === FUTURE_DAY ? null : this.currentDateObj
    },
    dayName() {
      return this.currentDate === FUTURE_DAY ? '未来' : formatDayName(this.currentDate)
    },
    nextDayName() {
      return formatDayName(shiftDateString(this.anchorDate, 1))
    },
    isToday() {
      return !!this.currentDate && this.currentDate === this.todayString
    },
    // 导航停靠点：有内容的日子 + 今天；未来作业（FUTURE_DAY，无截止日、可编辑、放最后）
    navStops() {
      const stops = new Set([this.todayString, this.editingDate])
      for (const day of this.stackDays || []) {
        if (day === this.todayString || this.isContentDay(day)) stops.add(day)
      }
      // 未来作业可添加/可编辑，且无截止日：恒排最后；因此停在它上面时「下一天」必然禁用
      if (this.currentDate === FUTURE_DAY) stops.add(FUTURE_DAY)
      return [...stops].filter(Boolean).sort()
    },
    navIndex() {
      return this.navStops.indexOf(this.editingDate)
    },
    // 「<」在最早的有内容日子（或今天之后没有任何内容）禁用；「>」在未来桶（无后一天）禁用。
    // 今天之后的日子（FUTURE 除外）是逐日规划日：两个按钮都开，不看内容
    canGoPrev() {
      const from = this.editingDate
      if (from && from > this.todayString && from !== this.FUTURE_DAY) return true
      return this.navIndex > 0
    },
    canGoNext() {
      const from = this.editingDate
      if (from && from >= this.todayString && from !== this.FUTURE_DAY) return true
      const stops = this.navStops
      const index = this.navIndex
      return index >= 0 && index + 1 < stops.length
    },
    forkStem() {
      const f = this.noteFork
      return Math.round((f[0] + f[1]) / 2)
    },
    // 「编辑日期」注释要的：面板不是今天、或光标段归别的日子时才出现
    showDateNote() {
      if (!this.editingDate) return false
      if (this.editingDate !== this.todayString) return true
      const rows = this.content.split('\n')
      const owners = lineReserveDays(rows, this.editingDate, this.todayString)
      const owner = owners[this.currentLineIndex]
      return !!owner && owner !== this.editingDate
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
        this.editingDate,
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
        this.editingDate,
      )
    },
    selectionMixedDays() {
      if (!this.selectedRange) return false
      return hasMixedDaysInSelection(
        this.content,
        this.selectedRange.start,
        this.selectedRange.end,
        this.todayString,
        this.editingDate,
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
    // 焦点换到别的日子：空日折叠/展开后 DOM 变了，重算栈高（栈高基准固定为今天，不受影响）
    editingDate() {
      if (!this.dialogVisible || !this._foldReady) return
      this.$nextTick(() => {
        if (!this.dialogVisible) return
        this.measureStackHeight()
      })
    },
    visibleDays() {
      if (!this.dialogVisible || !this._foldReady) return
      this.$nextTick(() => {
        if (!this.dialogVisible) return
        this.setupStackObserver()
        this.measureStackHeight()
      })
    },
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
        if (!this._foldReady && this.morphHidden) return
        this.pushPreview()
      },
    },
    modelValue: 'onDialogVisibilityChange',
  },
  methods: {
    async onDialogVisibilityChange(newValue) {
      if (newValue) {
        this.closing = false
        this.morphHidden = true
        this.zoomBarVisible = false
        this.sloganVisible = false
        this.drafts = {}
        this.initialDrafts = {}
        // 同一科目的存档内容缓存留着（改过的日子关窗时已作废），换科目才重读
        if (this._baseCacheTitle !== this.title) {
          this._baseCache = {}
          this._baseCacheTitle = this.title
        }
        // 上次会话的栈高/滚动位置一并清掉，定位完成前不让旧画面有机会露出来
        this._foldReady = false
        this._touchScrolling = false
        this._stackHeight = 0
        this._lastStackScrollTop = 0
        this._lastBounds = null
        // 开窗定位期间保持栈的基准高度，不按虚拟位置先撑大导致闪跳
        this._suppressHeightSync = true
        const stack = this.$refs.stackEl
        if (stack) {
          stack.style.height = ''
          stack.style.removeProperty('--hw-stack-end-space')
          stack.scrollTop = 0
        }
        this.startCloseCountdown()
        const startDay = this.startDate
        this.currentDate = startDay
        this.editDate = startDay
        const session = this.drafts
        this.stackDays = []
        this._navigatedDays.clear()
        // 首次显示前把相关日期和正文一次性挂好，再按点击位置落位。
        await this.loadStackDays({ opening: true })
        if (session !== this.drafts) return
        if (!this.dialogVisible || this.closing) return
        this.pendingCaretToEnd = true
        this._pendingCaret = this.resolveInitialCaret()
        // 面板层级先按落位光标摆好，别露着上次会话那一行的层级闪一下
        this.markCaretAt(this.content, this._pendingCaret ?? this.content.length)
        this.$nextTick(async () => {
          if (!this.dialogVisible) return
          this.setupStackObserver?.()
          this.measureDateNoteFork()
          // CodeMirror 的高度要等它自己 measure 完才稳定，单点 rAF 太早。
          // 逐帧测量+定位直到栈高就绪、目标段落存在，避免偶发停在今天。
          // morphHidden 还没放开，先在不可见状态把栈滚到落位那天，再播开场动画，
          // 否则 morph 先露脸时会闪一帧停在别的日子上的画面
          await this.settleOpenPosition(startDay)
          if (!this.dialogVisible || this.closing || session !== this.drafts) return
          await this.startOpenMorph()
          requestAnimationFrame(() => {
            if (this.dialogVisible && !this.closing && session === this.drafts) this.pushPreview()
          })
        })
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
    ...morphMethods,
    ...idleMethods,
    ...pressMethods,
    ...dayOpsMethods,
    ...reserveMethods,
    ...numberingMethods,
    ...coachMethods,
    ...editTextMethods,
    ...zoomMethods,

    // 打开后逐帧等待布局稳定再定位（CodeMirror 高度异步稳定，单点测量太早）；
    // 返回 Promise，定位完成后落地，调用方才放开开场动画
    async settleOpenPosition(day) {
      const session = this.drafts
      for (let frame = 0; frame < 12; frame++) {
        await new Promise((resolve) => requestAnimationFrame(resolve))
        if (!this.dialogVisible || this.closing || session !== this.drafts) return
        this.measureStackHeight()
        if (this._stackHeight && this.getEditor()) break
      }
      await this.scrollDayIntoView(day, { instant: true, opening: true })
      await this.focusAndSync({ opening: true })
      this._foldReady = true
    },
    getEditor() {
      return this.editorRefs?.[this.editingDate] || null
    },
    // 打开面板就是来接着写的；动画收尾才轮到聚焦，期间用户自己点了控件就别再抢
    focusIfPending() {
      if (!this.pendingCaretToEnd) return
      this.pendingCaretToEnd = false
      if (!this.dialogVisible) return
      const active = document.activeElement
      if (active && active !== document.body && active.closest?.(FOCUS_KEEP_SELECTOR)) return
      this.getEditor()?.focus?.({ preventScroll: true })
    },
    // 聚焦等一拍；有点卡片带来的光标位置就用它，否则落正文末尾。
    focusAndSync({ opening = false } = {}) {
      return this.$nextTick(async () => {
        if (!this.dialogVisible || this.closing) return
        const caret = this._pendingCaret ?? this.content.length
        const editor = this.getEditor()
        if (!editor) return
        editor.setCaret?.(caret)
        editor.focus?.({ preventScroll: true })
        this.updateCurrentLine()
        if (!opening) await new Promise((resolve) => requestAnimationFrame(resolve))
        if (this.dialogVisible && !this.closing && this.getEditor() === editor) this.ensureCaretVisible()
      })
    },
    // 把光标滚进多日滚动区的可视范围。
    ensureCaretVisible(afterEdit = false) {
      const editor = this.getEditor()
      const stack = this.$refs.stackEl
      if (!editor || !stack) return
      const rect = editor.getCaretRect?.()
      if (!rect) return
      const zoom = this.editorZoom / 100
      const sRect = stack.getBoundingClientRect()
      const margin = 6
      let delta = 0
      const section = stack.querySelector(`.hw-day-section[data-date="${this.editingDate}"]`)
      const label = section?.querySelector('.hw-day-label')
      const visibleTop = Math.max(sRect.top, label?.getBoundingClientRect().bottom ?? sRect.top)
      const visibleMargin = afterEdit ? -1 : margin
      if (rect.top < visibleTop - 1) delta = rect.top - visibleTop
      else if (rect.bottom > sRect.bottom - visibleMargin) delta = rect.bottom - (sRect.bottom - margin)
      if (!delta) return
      // 光标在当天第一行时，向上校正至标题所在位置就够了。
      const top = Math.max(Math.min(stack.scrollTop, section?.offsetTop ?? 0), stack.scrollTop + delta / zoom)
      if (!afterEdit || this._touchScrolling) {
        stack.scrollTop = top
        return
      }
      const b = this._freshBounds()
      if (!b) return
      this._cancelScrollAnim()
      this._applyVirtualScroll(top > b.top ? top + b.maxExtra : top)
      this.syncScrollDate()
    },
    queueCaretScroll(day) {
      if (!this._foldReady) return
      cancelAnimationFrame(this._caretScrollRaf)
      this._caretScrollRaf = requestAnimationFrame(() => {
        this._caretScrollRaf = 0
        const stack = this.$refs.stackEl
        const active = document.activeElement
        if (!this.dialogVisible || this._suppressHeightSync || this._scrollAnimActive ||
          day !== this.editingDate || !stack?.contains(active) ||
          active.closest('.hw-day-section')?.dataset.date !== day) return
        this.ensureCaretVisible(true)
      })
    },
    // { line, column } → 正文偏移；换不出来返回 null（面板按旧行为放末尾）
    resolveInitialCaret() {
      const caret = this.initialCaret
      if (!caret || !Number.isInteger(caret.line) || caret.line < 0) return null
      const column = Number.isFinite(caret.column) ? caret.column : 0
      const offset = positionAt(splitContent(this.content), caret.line, column)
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
      if (day === this.editingDate) {
        this.updateCurrentLine()
        this.queueCaretScroll(day)
      }
      this.$nextTick(() => this.measureStackHeight())
    },
    onDaySelection(day) {
      if (day !== this.editingDate) return
      this.updateCurrentLine()
      this.queueCaretScroll(day)
    },
    onDayCoach(day, payload) {
      if (day !== this.editingDate) return
      this.onEditorCoach(payload)
    },
    dayLabel(day) {
      return day === FUTURE_DAY ? '未来的作业' : `${formatDayName(day)}的作业`
    },
    // 收掉正在跑的程序化滚动：标记作废、取消帧回调，并让等待它的 Promise 落地
    _cancelScrollAnim() {
      if (this._navRaf) cancelAnimationFrame(this._navRaf)
      this._navRaf = 0
      if (this._wheelRaf) cancelAnimationFrame(this._wheelRaf)
      this._wheelRaf = 0
      this._wheelTargetTop = null
      cancelAnimationFrame(this._touchFlingRaf)
      this._touchFlingRaf = 0
      this._navToken++
      this._scrollAnimActive = false
      const finish = this._navFinish
      this._navFinish = null
      finish?.(false)
    },
    // 日期导航同时过渡滚动位置和高度，开窗定位直接落位。
    scrollDayIntoView(day, options = {}) {
      const stack = this.$refs.stackEl
      this._cancelScrollAnim()
      this._touchScrolling = false
      const el = stack?.querySelector(`.hw-day-section[data-date="${day}"]`)
      if (!el) {
        this._suppressHeightSync = false
        return Promise.resolve(false)
      }
      this._suppressHeightSync = true
      const b = this._stackBounds()
      this._lastBounds = b
      const from = stack.scrollTop
      const fromHeight = stack.clientHeight
      const targetPos = el.offsetTop
      const needsVirtual = b && targetPos > b.top
      const alignBottom = options.opening && needsVirtual && day !== FUTURE_DAY
      const targetVt = alignBottom
        ? Math.max(b.top, targetPos + el.offsetHeight - Math.min(b.baseH, b.maxH))
        : needsVirtual ? targetPos + b.maxExtra : targetPos
      let height = b ? this._heightFromBounds(b, targetVt) : fromHeight
      if (b && !options.opening && day === this.todayString) {
        height = Math.min(height, this._remainingStackHeight(b, b.top))
      }
      const pos = b ? Math.min(targetVt, b.posMax) : targetPos
      const physical = b ? pos - Math.min(Math.max(0, pos - b.top), b.maxExtra) : pos
      const max = b ? Math.max(b.top, b.contentHeight - height) : stack.scrollHeight - fromHeight
      const target = Math.min(physical, Math.max(0, max))
      const writeFrame = (progress) => {
        if (b) this._setStackHeight(b, fromHeight + (height - fromHeight) * progress)
        stack.scrollTop = from + (target - from) * progress
        this._lastStackScrollTop = stack.scrollTop
      }
      const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      const distance = Math.max(Math.abs(target - from), Math.abs(height - fromHeight))
      this.currentDate = day
      if (options.instant || reduceMotion || distance < 2) {
        writeFrame(1)
        this._suppressHeightSync = false
        return Promise.resolve(true)
      }
      const token = this._navToken
      const duration = Math.min(340, Math.max(150, Math.round(distance * 0.22)))
      this._scrollAnimActive = true
      return new Promise((resolve) => {
        let done = false
        const finish = (completed) => {
          if (done) return
          done = true
          if (this._navFinish === finish) {
            this._navRaf = 0
            this._navFinish = null
            this._scrollAnimActive = false
          }
          this._suppressHeightSync = false
          if (!completed) this.syncScrollDate()
          resolve(completed)
        }
        this._navFinish = finish
        const startedAt = performance.now()
        const tick = (now) => {
          if (this._navToken !== token) return
          const t = Math.min(1, (now - startedAt) / duration)
          const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
          writeFrame(eased)
          if (t < 1) {
            this._navRaf = requestAnimationFrame(tick)
            return
          }
          finish(true)
        }
        this._navRaf = requestAnimationFrame(tick)
      })
    },
    // 栈内手势保留原生滚动，栈外手势则转发给同一个滚动区域。
    onDialogTouchStart(event) {
      const inStack = this.$refs.stackEl?.contains(event.target)
      this._dialogTouch = null
      this._cancelScrollAnim()
      if (event.touches.length !== 1) return
      if (!inStack) {
        this._dialogTouch = { y: event.touches[0].clientY, time: event.timeStamp, velocity: 0 }
      }
      this._touchScrolling = inStack
      if (this._foldReady) this._suppressHeightSync = false
    },
    onDialogTouchMove(event) {
      const touch = this._dialogTouch
      if (!touch || event.touches.length !== 1 || !event.cancelable) return
      const y = event.touches[0].clientY
      const delta = (touch.y - y) / (this.editorZoom / 100)
      const elapsed = event.timeStamp - touch.time
      touch.y = y
      touch.time = event.timeStamp
      if (!delta) return
      event.preventDefault()
      if (elapsed > 0) {
        const velocity = Math.max(-2.5, Math.min(2.5, delta / elapsed))
        touch.velocity = velocity * touch.velocity > 0 && elapsed < 80
          ? touch.velocity * 0.35 + velocity * 0.65 : velocity
      }
      const bounds = this._freshBounds()
      if (bounds) this.queueStackScroll(bounds, delta, true)
    },
    onDialogTouchEnd(event, fling) {
      const touch = this._dialogTouch
      this._dialogTouch = null
      if (!fling || !touch || event.timeStamp - touch.time > 100 || Math.abs(touch.velocity) < 0.08) return
      let previous = null
      let velocity = touch.velocity
      const tick = (now) => {
        this._touchFlingRaf = 0
        if (!this.dialogVisible || this.closing) return
        const b = this._freshBounds()
        if (!b) return
        const elapsed = previous == null ? 16 : Math.min(32, now - previous)
        previous = now
        if (!this.queueStackScroll(b, velocity * elapsed, true)) return
        velocity *= Math.exp(-elapsed / 150)
        if (Math.abs(velocity) >= 0.04) this._touchFlingRaf = requestAnimationFrame(tick)
      }
      this._touchFlingRaf = requestAnimationFrame(tick)
    },
    onStackWheel(event) {
      if (event.ctrlKey) return
      if (!event.deltaY || Math.abs(event.deltaX || 0) >= Math.abs(event.deltaY)) return
      event.preventDefault()
      const b = this._freshBounds()
      if (!b) return
      if (this._touchFlingRaf) this._cancelScrollAnim()
      const unit = event.deltaMode === 1 ? 33 : event.deltaMode === 2 ? b.stack.clientHeight : 1
      this.queueStackScroll(b, event.deltaY * unit)
    },
    queueStackScroll(b, delta, immediate = false) {
      if (this._scrollAnimActive) this._cancelScrollAnim()
      this._touchScrolling = false
      this._suppressHeightSync = false
      const current = b.stack.scrollTop
      const pending = this._wheelTargetTop ?? current
      const base = !immediate && (pending - current) * delta < 0 ? current : pending
      const limit = Math.max(b.top, b.contentHeight - b.stack.clientHeight)
      this._wheelTargetTop = Math.max(0, Math.min(limit, base + delta))
      if (!this._wheelRaf) this._wheelRaf = requestAnimationFrame(() => this._wheelTick(immediate))
      return this._wheelTargetTop !== current
    },
    _wheelTick(immediate = false) {
      this._wheelRaf = 0
      if (this._wheelTargetTop == null || this._scrollAnimActive) {
        this._wheelTargetTop = null
        return
      }
      const b = this._freshBounds()
      if (!b) { this._wheelTargetTop = null; return }
      const current = b.stack.scrollTop
      const target = Math.min(this._wheelTargetTop, Math.max(b.top, b.contentHeight - b.stack.clientHeight))
      const diff = target - current
      // 小于一个像素的缓动步长可能被浏览器取整，直接落到目标。
      const done = immediate || Math.abs(diff) <= 2
      const next = done ? target : current + diff * 0.58
      // 向下的滚动量先用来从可视区底边展开，余下的距离再移动正文。
      const consumed = this._downwardGrowth(b, current, next - current)
      const physical = next - consumed
      const height = diff > 0 ? this._stackHeight + consumed : this._heightFromBounds(b, physical)
      this._setStackHeight(b, this._limitHeightToContent(b, height, physical, Math.sign(diff)))
      b.stack.scrollTop = physical
      this._lastStackScrollTop = b.stack.scrollTop
      this.syncScrollDate()
      this._wheelTargetTop = done ? null : target - consumed
      if (!done) this._wheelRaf = requestAnimationFrame(() => this._wheelTick())
    },
    _downwardGrowth(b, scrollTop, delta) {
      const room = Math.min(b.maxH, b.todayAndLaterH, b.contentHeight - scrollTop) - this._stackHeight
      return Math.max(0, Math.min(delta, room))
    },
    _freshBounds() {
      const c = this._lastBounds
      if (c && c.zoom === this.editorZoom / 100 && c.stack === this.$refs.stackEl) return c
      return this._stackBounds()
    },
    _setStackHeight({ stack, todayAndLaterH }, value) {
      this._stackHeight = value
      const height = value ? `${value}px` : ''
      const endSpace = `${Math.max(0, value - todayAndLaterH)}px`
      if (stack.style.height !== height) stack.style.height = height
      if (stack.style.getPropertyValue('--hw-stack-end-space') !== endSpace) {
        stack.style.setProperty('--hw-stack-end-space', endSpace)
      }
    },
    // 超出今天顶部的虚拟滚动先撑高栈，余量再换成实际滚动距离。
    _applyVirtualScroll(vt) {
      const b = this._freshBounds()
      if (!b) return
      this._lastBounds = b
      const pos = Math.max(0, Math.min(vt, b.posMax))
      const extra = pos > b.top ? Math.min(pos - b.top, b.maxExtra) : 0
      const physical = pos - extra
      const height = this._heightFromBounds(b, pos)
      this._setStackHeight(b, height)
      b.stack.scrollTop = physical
      this._lastStackScrollTop = b.stack.scrollTop
    },
    onStackScroll() {
      const top = this.$refs.stackEl?.scrollTop ?? 0
      if (top === this._lastStackScrollTop) return
      const direction = this._touchScrolling ? Math.sign(top - this._lastStackScrollTop) : 0
      if (!this._scrollAnimActive && !this._wheelRaf && !this._suppressHeightSync) {
        this.measureStackHeight(this._freshBounds(), direction)
        this.syncScrollDate()
      }
      this._lastStackScrollTop = top
    },
    syncScrollDate() {
      const stack = this.$refs.stackEl
      if (!stack) return
      // 用布局坐标判定滚动区顶端对应的日期。
      const scrollTop = stack.scrollTop
      const sections = [...stack.querySelectorAll('.hw-day-section')]
        .filter((sec) => !sec.classList.contains('hw-day-section--empty'))
      if (!sections.length) return
      const max = Math.max(0, stack.scrollHeight - stack.clientHeight)
      // 已到底：最后一天的标题到不了栈顶时也算当前日期
      let anchor = sections[sections.length - 1]
      if (max === 0 || scrollTop < max - 1) {
        anchor = sections[0]
        for (const section of sections) {
          if (section.offsetTop > scrollTop + 8) break
          anchor = section
        }
      }
      const day = anchor?.dataset?.date || ''
      if (day && day !== this.currentDate) this.currentDate = day
    },
    // 点进别的编辑框：写入目标跟着焦点走，日期栏/高亮也跟过去
    onStackFocusin(event) {
      const day = event.target?.closest?.('.hw-day-section')?.dataset?.date
      if (!day) return
      // 顶栏按钮日期跟随滚动位置；这里只切编辑目标日。
      this.editDate = day
      this.updateCurrentLine()
    },
    // offsetTop、scrollTop 和计算样式都用布局像素，能直接和栈的 CSS 高度换算。
    _stackBounds() {
      if (!this.dialogVisible) return null
      const stack = this.$refs.stackEl
      const col = stack?.parentElement
      const today = stack?.querySelector('.hw-day-section--today')
      const card = col?.closest('.hw-card')
      const overlay = card?.closest('.homework-dialog-content')
      if (!stack || !col || !today || !overlay?.parentElement) return null
      const zoom = this.editorZoom / 100
      let used = 0
      for (const el of col.children) {
        if (el === stack || el === this.$refs.dateCaption) continue
        const style = getComputedStyle(el)
        used += el.offsetHeight + parseFloat(style.marginTop) + parseFloat(style.marginBottom)
      }
      // 编辑列已扣掉卡片标题、边距和上下留白。只加回卡片还能长高的空间。
      const cardMaxHeight = parseFloat(getComputedStyle(card).maxHeight)
      const overlayStyle = getComputedStyle(overlay)
      const overlayMaxHeight = overlay.parentElement.clientHeight / zoom
        - parseFloat(overlayStyle.marginTop) - parseFloat(overlayStyle.marginBottom)
      const remaining = Math.max(0, Math.min(cardMaxHeight, overlayMaxHeight) - card.offsetHeight)
      const stackMaxHeight = parseFloat(getComputedStyle(stack).maxHeight)
      const maxH = Math.max(0, Math.min(stackMaxHeight, col.clientHeight - used + remaining))
      const top = today.offsetTop
      // 保留原来的五行空间给滚动区，每天的输入框本身随正文行数撑开。
      const labelHeight = today.querySelector('.hw-day-label').offsetHeight
      const editorMinSpace = 8 * parseFloat(getComputedStyle(today).fontSize)
      const minH = labelHeight + editorMinSpace
      const baseH = Math.max(today.offsetHeight, minH)
      const last = stack.lastElementChild
      const contentHeight = last.offsetTop + last.offsetHeight
      const todayAndLaterH = contentHeight - top
      const contentBelow = Math.max(0, todayAndLaterH - baseH)
      const maxExtra = Math.min(Math.max(0, maxH - baseH), contentBelow)
      return {
        stack,
        zoom,
        top,
        minH,
        baseH,
        contentHeight,
        todayAndLaterH,
        maxH,
        maxExtra,
        posMax: Math.max(top, contentHeight - Math.min(baseH, maxH)),
      }
    },
    measureStackHeight(b = this._stackBounds(), direction = 0) {
      if (!b) return
      this._lastBounds = b
      if (this._suppressHeightSync && this._foldReady) return
      const scrollTop = b.stack.scrollTop
      const height = direction > 0
        ? this._stackHeight + this._downwardGrowth(b, scrollTop, scrollTop - this._lastStackScrollTop)
        : this._suppressHeightSync
        ? Math.min(Math.max(b.baseH, this._stackHeight), b.maxH)
        : this._heightFromBounds(b, scrollTop)
      // 原生滑动时，增高不能让浏览器把已滚过的位置钳回今天。
      const available = b.contentHeight - scrollTop
      const nextHeight = this._touchScrolling ? Math.min(height, Math.max(this._stackHeight, available)) : height
      this._setStackHeight(b, this._limitHeightToContent(b, nextHeight, scrollTop, direction))
    },
    _heightFromBounds(b, vt) {
      const pos = Math.max(0, Math.min(vt, b.posMax))
      const dist = Math.abs(pos - b.top)
      return Math.min(Math.max(b.baseH + dist, this._stackHeight), b.maxH)
    },
    _limitHeightToContent(b, height, scrollTop, direction) {
      if (!direction) return height
      // 两个方向都按同一条内容底边算可用高度。向上时，让空白区域随滚动逐步展开。
      const moved = direction > 0 ? Math.max(0, scrollTop - this._lastStackScrollTop) : 0
      return Math.min(height, Math.max(this._remainingStackHeight(b, scrollTop), this._stackHeight - moved))
    },
    _remainingStackHeight(b, scrollTop) {
      return Math.max(b.minH, b.contentHeight - scrollTop)
    },
    setupStackObserver() {
      this.teardownStackObserver()
      const stack = this.$refs.stackEl
      if (!stack) return
      const col = stack.parentElement
      this._stackObserver = new ResizeObserver(() => {
        this.measureStackHeight()
      })
      stack.querySelectorAll('.hw-day-section').forEach((section) => {
        this._stackObserver.observe(section)
      })
      // 编辑列会随栈高逐帧变化，只观察决定可用空间的外层和同列控件。
      const viewport = col?.closest('.homework-dialog-content')?.parentElement
      if (viewport) this._stackObserver.observe(viewport)
      for (const el of col?.children || []) {
        if (el !== stack && el !== this.$refs.dateCaption) this._stackObserver.observe(el)
      }
    },
    teardownStackObserver() {
      this._stackObserver?.disconnect()
      this._stackObserver = null
    },
    // 某天底稿的加载：过去日期一般不需要编辑，结尾空行不留、自动建议行全部去掉
    async _initDayDraft(dateString) {
      const session = this.drafts
      const trimmed = (await this.ensureBase(dateString)).trim()
      if (session !== this.drafts || this.drafts[dateString] != null) return
      if (dateString < this.todayString) {
        // 过去日期：自动建议（明天上课对答案等）这类指向未来天的行全部去掉
        const kept = String(trimmed)
          .split('\n')
          .filter((line) => {
            // 建议行的正文带编号（如「1. 明天上课对答案」），先取正文再比
            const text = line.replace(/^\d+\.[ \t]*/, '')
            return !SUGGEST_WORDS.includes(text.trim())
          })
          .join('\n')
          .trim()
        this.initialDrafts[dateString] = kept
        this.drafts[dateString] = withTrailingBlankLine(kept)
        return
      }
      this.initialDrafts[dateString] = trimmed
      this.drafts[dateString] = withTrailingBlankLine(trimmed)
    },
    async loadStackDays({ opening = false } = {}) {
      const session = this.drafts
      const days = new Set()
      days.add(this.todayString)
      days.add(FUTURE_DAY)
      for (const d of Object.keys(this.drafts || {})) days.add(d)
      days.add(this.startDate)
      for (const d of this._navigatedDays || []) days.add(d)
      if (opening) {
        const storedDays = new Set()
        for (const [day, content] of Object.entries(this.initialContents)) {
          if (content == null) storedDays.add(day)
          else {
            this._baseCache[day] = content
            if (content.trim()) days.add(day)
          }
        }
        try {
          const res = await this.storage.loadKeys({ limit: 1000 })
          if (res?.ok && Array.isArray(res.data)) {
            for (const day of res.data.map(dayFromKey).filter(Boolean)) storedDays.add(day)
          }
        } catch (error) {
          console.warn('加载多日列表失败:', error)
        }
        if (!this.dialogVisible || session !== this.drafts) return
        await Promise.all([...storedDays].map(async (day) => {
          if ((await this.ensureBase(day)).trim()) days.add(day)
        }))
      }
      if (session !== this.drafts) return
      const past = [...days].filter((d) => d !== FUTURE_DAY && d < this.todayString).sort()
      const future = [...days].filter((d) => d !== FUTURE_DAY && d > this.todayString).sort()
      const nextDays = [...new Set([...past, this.todayString, ...future, FUTURE_DAY])]
      const sameDays = nextDays.length === (this.stackDays || []).length
        && nextDays.every((d, i) => d === this.stackDays[i])

      // 先把草稿补齐再挂栈：避免空白日子先挂上去再逐个长高，把今天顶走
      await Promise.all(nextDays.map((day) => this._initDayDraft(day)))
      if (!this.dialogVisible || session !== this.drafts) return

      // 补齐上方日期会把已有内容往下推：先记住锚点日的可视偏移，DOM 更新后原位补回，避免开窗闪跳/滚到前几天
      const stack = this.$refs.stackEl
      const anchorDay = this.editingDate || this.currentDate || this.todayString
      const anchorEl = !sameDays ? stack?.querySelector(`.hw-day-section[data-date="${anchorDay}"]`) : null
      const anchorDelta = anchorEl ? anchorEl.offsetTop - stack.scrollTop : null
      const prevSuppress = this._suppressHeightSync
      if (anchorDelta != null) this._suppressHeightSync = true

      this.stackDays = nextDays

      if (anchorDelta != null && stack) {
        await this.$nextTick()
        const newAnchor = stack.querySelector(`.hw-day-section[data-date="${anchorDay}"]`)
        if (newAnchor) {
          stack.scrollTop = Math.max(0, newAnchor.offsetTop - anchorDelta)
          this.syncScrollDate()
        }
        this._suppressHeightSync = prevSuppress
        this.measureStackHeight()
      }
    },
  },
}
</script>

<style scoped src="./editDialog/homework-edit-dialog.scss" lang="scss"></style>
