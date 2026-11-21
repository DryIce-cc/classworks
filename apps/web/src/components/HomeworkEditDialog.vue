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

            <!-- 滚动只发生在这一列：标题粘滞吸顶，吸住的那天就是当前日期 -->
            <div
              ref="stackEl"
              class="hw-stack"
              :class="{ 'hw-stack--navigating': _navAnim }"
              :style="stackH ? { height: stackH + 'px' } : {}"
              @scroll="onStackScroll"
              @scrollend="onStackScrollEnd"
              @focusin="onStackFocusin"
            >
              <div
                v-for="day in visibleDays"
                  :key="day"
                  class="hw-day-section"
                  :class="{
                    'hw-day-section--today': day === todayString,
                    'hw-day-section--empty': day !== todayString && day !== editingDate && !(drafts[day] || '').trim(),
                  }"
                  :data-date="day"
                >
                  <div class="hw-day-label" @click="scrollDayIntoView(day)">{{ dayLabel(day) }}</div>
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

              <!-- 尾部占位：让最后一天也能被磁吸到栈顶 -->
              <div class="hw-stack-spacer" aria-hidden="true" :style="{ height: spacerH + 'px' }" />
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
      // 正在写的那一天：焦点停在哪个编辑框就是哪天；没聚焦过退回 currentDate
      editDate: '',
      // 栈高 = 今天编辑框高度（视口不够则压到可用高度），由 measureStackHeight 填
      stackH: 0,
      spacerH: 0,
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
    // 导航平滑滚动期间不理会滚动事件（否则滚到一半就把日期改掉）
    this._navAnim = false
    this._navTimer = 0
    this._snapTimer = 0
    // 滚动过程中的速度/锚点，用于过坎反馈和停稳后的落位判定
    this._stackScrollRaf = 0
    this._lastScrollTop = 0
    this._lastScrollTime = 0
    this._scrollVelocity = 0
    this._anchorSec = null
    this._crossSec = null
    this._settling = false
    this._stackObserver = null
    this._stackMutation = null
    // 初始打开不做折叠动画：enter 把高度设 0 会让栈高测量读到 0 而定位失败。定位完成后才置 true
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
      this.updateOtherDayBars()
    })
  },
  beforeUnmount() {
    this.stopHoldRepeat()
    this.detachArrowScroll()
    this.teardownStackObserver()
    if (this._stackScrollRaf) cancelAnimationFrame(this._stackScrollRaf)
    window.clearTimeout(this._zoomFocusTimer)
    window.clearTimeout(this._navTimer)
    window.clearTimeout(this._snapTimer)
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
    // 焦点换到别的日子：空日折叠/展开后 DOM 变了，重算栈高与尾部占位（栈高基准固定为今天，不受影响）
    editingDate() {
      if (!this.dialogVisible || !this._foldReady) return
      this.$nextTick(() => {
        if (!this.dialogVisible) return
        this.setupStackObserver()
        this.measureStackHeight()
      })
    },
    visibleDays() {
      if (!this.dialogVisible) return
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
        this.editDate = this.startDate
        await this.loadStackDays()
        this.pendingCaretToEnd = true
        this._pendingCaret = this.resolveInitialCaret()
        this.$nextTick(() => {
          this.setupStackObserver?.()
          this.measureDateNoteFork()
          // CodeMirror 的高度要等它自己 measure 完才稳定，单点 rAF 太早。
          // 逐帧测量+定位直到栈高就绪、目标段落存在，避免偶发停在今天
          this._navAnim = true
          this.settleOpenPosition(this.startDate, 0)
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

    // 打开后逐帧等待布局稳定再定位（CodeMirror 高度异步稳定，单点测量太早）
    settleOpenPosition(day, tries) {
      if (!this.dialogVisible) return
      const stack = this.$refs.stackEl
      const target = stack?.querySelector(`.hw-day-section[data-date="${day}"]`)
      this.measureStackHeight()
      if ((!target || !this.stackH) && tries < 12) {
        requestAnimationFrame(() => this.settleOpenPosition(day, tries + 1))
        return
      }
      // 定位期间锁住日期反写，否则等待途中 syncStickyDate 会把目标日改掉
      this.scrollDayIntoView(day, true)
      this.currentDate = day
      this.editDate = day
      this._navAnim = false
      this.focusAndSync()
      // 定位完成后才允许折叠动画，避免初始渲染的 enter 把高度设 0 干扰测量
      this._foldReady = true
    },
    // 折叠动画：段落高度不定，用 JS 量真实高度做过渡；css=false 时须手动 done 收尾
    beforeFoldEnter(el) {
      el.style.overflow = 'hidden'
      el.style.height = '0px'
      el.style.opacity = '0'
    },
    foldEnter(el, done) {
      if (!this._foldReady) return done()
      const target = el.scrollHeight
      el.style.transition = 'height 0.18s ease, opacity 0.18s ease'
      requestAnimationFrame(() => {
        el.style.height = `${target}px`
        el.style.opacity = '1'
      })
      const end = (e) => {
        if (e.propertyName !== 'height') return
        el.removeEventListener('transitionend', end)
        done()
      }
      el.addEventListener('transitionend', end)
    },
    afterFold(el) {
      el.style.height = ''
      el.style.opacity = ''
      el.style.transition = ''
      el.style.overflow = ''
    },
    beforeFoldLeave(el) {
      el.style.overflow = 'hidden'
      el.style.height = `${el.scrollHeight}px`
      el.style.opacity = '1'
    },
    foldLeave(el, done) {
      if (!this._foldReady) return done()
      void el.offsetHeight
      el.style.transition = 'height 0.16s ease, opacity 0.16s ease'
      el.style.height = '0px'
      el.style.opacity = '0'
      const end = (e) => {
        if (e.propertyName !== 'height') return
        el.removeEventListener('transitionend', end)
        done()
      }
      el.addEventListener('transitionend', end)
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
      this.focusAndSync()
    },
    // 聚焦等一拍；有点卡片带来的光标位置就用它，否则落正文末尾。
    // 先定位再聚焦：focus() 里会把光标滚进视口，顺序反了滚的还是旧光标
    focusAndSync() {
      this.$nextTick(() => {
        const caret = this._pendingCaret ?? this.content.length
        const editor = this.getEditor()
        if (!editor) {
          // 编辑框还没挂好，保留光标位置稍后重试，别把待处理光标清掉落回末尾；
          // 面板已经关了就别再进场重试
          if (!this.dialogVisible) return
          requestAnimationFrame(() => this.focusAndSync())
          return
        }
        this._pendingCaret = null
        editor.setCaret?.(caret)
        this.focusInput()
        this.updateCurrentLine()
        requestAnimationFrame(() => this.ensureCaretVisible())
      })
    },
    // 把光标滚进栈的可视区（多日滚动容器），日期标题仍保持吸附
    ensureCaretVisible() {
      const editor = this.getEditor()
      const stack = this.$refs.stackEl
      if (!editor || !stack) return
      const rect = editor.getCaretRect?.()
      if (!rect) return
      const zoom = this.editorZoom / 100
      const sRect = stack.getBoundingClientRect()
      const margin = 6
      let delta = 0
      if (rect.top < sRect.top + margin) delta = rect.top - (sRect.top + margin)
      else if (rect.bottom > sRect.bottom - margin) delta = rect.bottom - (sRect.bottom - margin)
      if (delta) stack.scrollTop += delta / zoom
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
      if (day === this.editingDate) this.updateCurrentLine()
      this.$nextTick(() => this.measureStackHeight())
    },
    onDaySelection(day) {
      if (day !== this.editingDate) return
      this.updateCurrentLine()
    },
    onDayCoach(day, payload) {
      if (day !== this.editingDate) return
      this.onEditorCoach(payload)
    },
    dayLabel(day) {
      return day === FUTURE_DAY ? '未来的作业' : `${formatDayName(day)}的作业`
    },
    // 把目标日的标题滚到栈顶。优先用浏览器原生平滑滚动（通用、bug 少），避免自定义
    // rAF 与 CSS scroll-snap 互相打架导致的闪/跳。instant=打开时瞬时到位。
    // 返回 Promise，调用方可等滚动落位后再聚焦，避免 focus() 的 scrollCaretIntoView
    // 与栈滚动互相干扰。
    scrollDayIntoView(day, instant = false) {
      const stack = this.$refs.stackEl
      if (!stack || !day) return Promise.resolve()
      this._navAnim = true
      let tries = 0
      const locate = () => {
        this.measureStackHeight()
        const el = stack.querySelector(`.hw-day-section[data-date="${day}"]`)
        if (!el && tries < 15) {
          tries++
          return new Promise((resolve) => requestAnimationFrame(() => resolve(locate())))
        }
        return Promise.resolve(el || null)
      }
      return locate().then((el) => {
        if (!el) {
          this._navAnim = false
          return
        }
        const max = Math.max(0, stack.scrollHeight - stack.clientHeight)
        const target = Math.max(0, Math.min(el.offsetTop, max))
        // 收尾：导航结束（无论瞬时落地还是平滑滚动完）统一复位状态，避免各路径行为不一致
        const prevSnap = stack.style.scrollSnapType
        stack.style.scrollSnapType = 'none'
        const settle = () => {
          this._navAnim = false
          // 滚动期间临时关掉 CSS snap，落地后再恢复，避免 snap 与平滑滚动互相抢
          stack.style.scrollSnapType = prevSnap || ''
          this.syncStickyDate()
          if (day) this.currentDate = day
        }
        if (instant || Math.abs(stack.scrollTop - target) < 1) {
          if (instant) stack.scrollTop = target
          settle()
          return
        }
        return new Promise((resolve) => {
          let done = false
          const finish = () => {
            if (done) return
            done = true
            stack.removeEventListener('scrollend', onEnd)
            window.clearTimeout(fallback)
            const prevScrollTop = stack.scrollTop
            const emptySections = [...stack.querySelectorAll('.hw-day-section--empty')]
            let removedAbove = 0
            for (const sec of emptySections) {
              const secTop = sec.offsetTop
              const secH = sec.offsetHeight
              if (secTop + secH <= prevScrollTop) removedAbove += secH
              else if (secTop < prevScrollTop) removedAbove += (prevScrollTop - secTop)
            }
            settle()
            // 空日折叠后内容上移，scrollTop 要相应往前补偿，否则落点会错
            this.$nextTick(() => {
              stack.scrollTop = Math.max(0, prevScrollTop - removedAbove)
            })
            resolve()
          }
          const onEnd = () => finish()
          stack.addEventListener('scrollend', onEnd, { once: true })
          // scrollend 兜底：部分浏览器/场景不触发
          const fallback = window.setTimeout(finish, Math.max(600, Math.abs(target - stack.scrollTop) * 0.5 + 300))
          stack.scrollTo({ top: target, behavior: 'smooth' })
        })
      })
    },
    // 吸在栈顶的那根标题 = 当前日期；只换日期，不抢焦点
    syncStickyDate() {
      const stack = this.$refs.stackEl
      if (!stack) return
      // 用滚动位置判定当前粘滞日，比 getBoundingClientRect 更稳定（不受缩放/过渡影响）
      const scrollTop = stack.scrollTop
      const sections = [...stack.querySelectorAll('.hw-day-section')]
      let day = ''
      let anchor = null
      for (const section of sections) {
        if (section.offsetTop > scrollTop + 8) break
        if (section.classList.contains('hw-day-section--empty')) continue
        day = section.dataset.date || day
        anchor = section
      }
      if (!day) {
        anchor = sections.find((sec) => !sec.classList.contains('hw-day-section--empty')) || sections[0]
        day = anchor?.dataset?.date || ''
      }
      if (this._anchorSec && this._anchorSec !== anchor) {
        this._anchorSec.classList.remove('hw-day-section--anchor')
      }
      anchor?.classList.add('hw-day-section--anchor')
      this._anchorSec = anchor
      if (day && day !== this.currentDate) this.currentDate = day
    },
    // 段落几何：空日折叠为 0 高，不参与落点判定；今天即使暂时空着也占高度，要算进去
    readStackGeometry() {
      const stack = this.$refs.stackEl
      if (!stack) return null
      const nodes = [...stack.querySelectorAll('.hw-day-section')]
        .filter((el) => !el.classList.contains('hw-day-section--empty'))
      if (!nodes.length) return null
      const view = stack.clientHeight
      const top = stack.scrollTop
      const max = Math.max(0, stack.scrollHeight - view)
      let index = 0
      for (let i = 0; i < nodes.length; i++) {
        if (nodes[i].offsetTop > top + 8) break
        index = i
      }
      const sections = nodes.map((el, i) => {
        const t = el.offsetTop
        const h = el.offsetHeight
        const tall = h > view + 1
        // 长日的「仍吸顶」最远位置是它底边贴住视口底；短日只有标题吸顶一个落点
        const pin = tall ? Math.max(t, Math.min(t + h - view, max)) : Math.min(t, max)
        const pinNext = i + 1 < nodes.length ? Math.min(nodes[i + 1].offsetTop, max) : pin
        return { el, day: el.dataset.date, top: t, height: h, tall, pin, pinNext }
      })
      return { stack, sections, index, view, top, max }
    },
    // 滚动中的过坎反馈：0 = 稳在当天，1 = 下一天即将吸顶。直接写 DOM，不走响应式每帧重渲染
    updateStackCrossFeedback() {
      if (this._navAnim) return
      const geom = this.readStackGeometry()
      const sec = geom?.sections[geom.index]
      if (!sec) return
      if (this._crossSec && this._crossSec !== sec.el) {
        this._crossSec.style.removeProperty('--day-cross')
      }
      this._crossSec = sec.el
      const span = sec.pinNext - sec.pin
      const cross = span > 2 && geom.top > sec.pin - 2
        ? Math.max(0, Math.min(1, (geom.top - sec.pin) / span))
        : 0
      sec.el.style.setProperty('--day-cross', cross.toFixed(3))
    },
    clearStackCrossFeedback() {
      this._crossSec?.style.removeProperty('--day-cross')
      this._crossSec = null
    },
    // 停稳纠偏：短日只许吸顶；长日内部自由滚，一旦越过底边就二选一——进下一天或弹回当天
    settleStackPosition() {
      if (this._navAnim || this._settling) return
      const geom = this.readStackGeometry()
      if (!geom) return
      const sec = geom.sections[geom.index]
      if (!sec) return
      // 长日内部（标题仍吸顶的那一段）完全不干预，否则会破坏「当天内自由滚」
      if (sec.tall && geom.top < sec.pin - 2) return
      const span = sec.pinNext - sec.pin
      let target = sec.pin
      if (span > 2) {
        const p = Math.max(0, Math.min(1, (geom.top - sec.pin) / span))
        // 速度只在刚停下的瞬间有效，久了按 0 处理；向下滑更容易过坎，向上滑更容易弹回
        const age = performance.now() - this._lastScrollTime
        const v = age > 120 ? 0 : this._scrollVelocity
        const bias = Math.max(-0.25, Math.min(0.25, v * 0.12))
        target = p > 0.5 - bias ? sec.pinNext : sec.pin
      }
      target = Math.max(0, Math.min(target, geom.max))
      if (Math.abs(geom.top - target) <= 2) {
        this.clearStackCrossFeedback()
        return
      }
      this.animateStackTo(target)
    },
    // 轻量落位动画：只动 scrollTop，不重做空日折叠/日期导航那套重活
    animateStackTo(target) {
      const stack = this.$refs.stackEl
      if (!stack) return
      this._settling = true
      const prevSnap = stack.style.scrollSnapType
      stack.style.scrollSnapType = 'none'
      const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      let done = false
      const finish = () => {
        if (done) return
        done = true
        stack.removeEventListener('scrollend', onEnd)
        window.clearTimeout(fallback)
        stack.style.scrollSnapType = prevSnap || ''
        this._settling = false
        this.clearStackCrossFeedback()
        this.syncStickyDate()
      }
      const onEnd = () => finish()
      stack.addEventListener('scrollend', onEnd, { once: true })
      const fallback = window.setTimeout(finish, reduce ? 0 : 520)
      stack.scrollTo({ top: target, behavior: reduce ? 'auto' : 'smooth' })
    },
    // 用户滚动：记录速度、更新过坎反馈；落点纠偏交给 scrollend 或静止兜底
    onStackScroll() {
      if (this._navAnim) return
      const stack = this.$refs.stackEl
      if (!stack) return
      const top = stack.scrollTop
      const now = performance.now()
      // 自纠偏期间不算速度、也不再排队新的落位，但进度条继续跟着回位动画走
      if (!this._settling) {
        const dt = now - this._lastScrollTime
        if (dt > 0 && dt < 200) {
          const v = (top - this._lastScrollTop) / dt
          this._scrollVelocity = this._scrollVelocity * 0.55 + v * 0.45
        }
        this._lastScrollTop = top
        this._lastScrollTime = now
      }

      this.syncStickyDate()
      if (!this._stackScrollRaf) {
        this._stackScrollRaf = requestAnimationFrame(() => {
          this._stackScrollRaf = 0
          this.updateStackCrossFeedback()
        })
      }
      if (!this._settling) {
        // 部分浏览器不触发 scrollend，静止 160ms 后兜底跑一次落位规则
        window.clearTimeout(this._snapTimer)
        this._snapTimer = window.setTimeout(() => this.settleStackPosition(), 160)
      }
    },
    onStackScrollEnd() {
      window.clearTimeout(this._snapTimer)
      // _navAnim 由 scrollDayIntoView 收尾，自纠偏的 scrollend 由 animateStackTo 收尾
      if (this._navAnim || this._settling) return
      this.settleStackPosition()
    },
    // 点进别的编辑框：写入目标跟着焦点走，日期栏/高亮也跟过去
    onStackFocusin(event) {
      const day = event.target?.closest?.('.hw-day-section')?.dataset?.date
      if (!day) return
      // 顶栏按钮日期跟 sticky 标题走，不跟焦点走；这里只切编辑目标日
      this.editDate = day
      this.updateCurrentLine()
    },
    // 栈高 = 今天的作业编辑框高度（屏幕高度不够时压到可用高度）；今天高度变化时同步更新
    measureStackHeight() {
      if (!this.dialogVisible) return
      const stack = this.$refs.stackEl
      const col = stack?.parentElement
      const today = stack?.querySelector('.hw-day-section--today')
      if (!stack || !col || !today) return
      const zoom = this.editorZoom / 100
      let used = 0
      for (const el of col.children) {
        if (el === stack || el === this.$refs.dateCaption || el.classList.contains('hw-stack-spacer')) continue
        const style = getComputedStyle(el)
        used += el.offsetHeight + parseFloat(style.marginTop) + parseFloat(style.marginBottom)
      }
      // 可用高度按视口上限算，避免用当前栈高造成「长不高」的死循环
      const available = Math.max(0, (window.innerHeight - 48) / zoom - used / zoom)
      const want = today.offsetHeight / zoom
      this.stackH = Math.max(0, Math.min(want, available))
      const sections = [...stack.querySelectorAll('.hw-day-section')]
      const last = [...sections].reverse().find((sec) => !sec.classList.contains('hw-day-section--empty')) || sections[sections.length - 1]
      const lastH = last ? last.offsetHeight / zoom : 0
      this.spacerH = Math.max(0, this.stackH - lastH)
    },
    setupStackObserver() {
      this.teardownStackObserver()
      const stack = this.$refs.stackEl
      if (!stack) return
      const col = stack.parentElement
      this._stackObserver = new ResizeObserver(() => {
        if (this._navAnim) return
        this.measureStackHeight()
      })
      stack.querySelectorAll('.hw-day-section').forEach((section) => {
        this._stackObserver.observe(section)
      })
      if (col) this._stackObserver.observe(col)
      this._stackMutation = new MutationObserver(() => {
        this.$nextTick(() => this.setupStackObserver())
        this.measureStackHeight()
      })
      this._stackMutation.observe(stack, { childList: true })
    },
    teardownStackObserver() {
      this._stackObserver?.disconnect()
      this._stackObserver = null
      this._stackMutation?.disconnect()
      this._stackMutation = null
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
