<template>
  <v-toolbar color="surface" elevation="4">
    <v-toolbar-title class="text-h6" :class="isToday ? '' : 'text-yellow'">
      {{ titleText }}的作业
    </v-toolbar-title>

    <v-spacer />

    <template #append>
      <Transition name="fade">
        <v-btn
          v-if="!isToday"
          class="mr-2"
          prepend-icon="mdi-calendar-today"
          variant="tonal"
          @click="goToday"
        >
          回到今天
        </v-btn>
      </Transition>
      <span v-if="state.screenshotMatched" class="text-caption text-grey ml-1">已截图</span>
      <v-btn
        ref="btnScreenshot"
        :disabled="!sortedItems.length"
        icon="mdi-camera-outline"
        variant="text"
        title="截图并复制到剪贴板（Ctrl+C）"
        :loading="state.capturing"
        @click="captureBoard"
      />

      <v-btn ref="btnDatePrev" icon="mdi-chevron-left" variant="text" title="查看昨天" :disabled="!canGoPrev" @click="navigateDay(-1)" />
      <v-menu :close-on-content-click="false" location="bottom">
        <template #activator="{ props }">
          <v-btn ref="btnDateCalendar" v-bind="props" icon="mdi-calendar" variant="text" title="选择日期" />
        </template>
        <v-card border>
          <v-date-picker
            :model-value="state.selectedDateObj"
            color="primary"
            @update:model-value="handleDateSelect"
          />
        </v-card>
      </v-menu>
      <v-btn ref="btnDateNext" icon="mdi-chevron-right" variant="text" title="查看明天" :disabled="!canGoNext" @click="navigateDay(1)" />

      <v-btn
        ref="btnFontOut"
        icon="mdi-format-font-size-decrease"
        variant="text"
        title="缩小字体"
        @click="zoom('out')"
      />
      <v-btn
        ref="btnFontIn"
        icon="mdi-format-font-size-increase"
        variant="text"
        title="增大字体"
        @click="zoom('up')"
      />

      <v-btn ref="btnSettings"
             icon="mdi-cog"
             variant="text"
             title="设置"
             @click="$router.push('/settings')" />
    </template>
  </v-toolbar>

  <div class="d-flex board-body board-body--annotated">
    <!-- Apple 风格的按钮注释层：线从按钮底下拉到作业展示区，卡片靠近时隐藏 -->
    <div
      ref="annotationLayer"
      class="toolbar-annotations"
      :class="{ 'toolbar-annotations--visible': state.annotationsVisible }"
      aria-hidden="true"
    >
      <svg class="toolbar-annotations__svg" width="100%" height="100%" preserveAspectRatio="none">
        <template v-for="group in state.annotationGeometry" :key="group.key">
          <g
            class="toolbar-annotations__group"
            :class="{ 'toolbar-annotations__group--hidden': !group.visible }"
          >
            <line
              v-for="(line, index) in group.lines"
              :key="index"
              :x1="line.x1"
              :y1="line.y1"
              :x2="line.x2"
              :y2="line.y2"
              class="toolbar-annotations__line"
            />
          </g>
        </template>
      </svg>
      <template v-for="group in state.annotationGeometry" :key="group.key + '-label'">
        <div
          class="toolbar-annotations__label"
          :class="{ 'toolbar-annotations__label--hidden': !group.visible }"
          :style="{ left: group.labelX + 'px', top: group.labelY + 'px' }"
        >
          {{ group.label }}
        </div>
      </template>
    </div>
    <v-container class="main-window flex-grow-1 bloom-container" fluid>
      <!-- 数据没读完不挂载，避免先挂空板再重排的闪 -->
      <homework-grid
        v-if="state.dataReady"
        ref="homeworkGrid"
        :sorted-items="sortedItems"
        :addable-subjects="addableSubjects"
        :content-style="state.contentStyle"
        :paused="state.dialogVisible"
        :ready="state.dataReady"
        :day-key="state.dateString"
        :today-string="todayString"
        @open-dialog="openDialog"
      />
    </v-container>
  </div>

  <homework-edit-dialog
    v-model="state.dialogVisible"
    :title="currentEditSubject"
    :initial-date="state.editDate"
    :initial-caret="state.editCaret"
    :extra-subjects="currentEditExtraSubjects"
    :origin="state.dialogOrigin"
    @save="handleHomeworkSave"
    @preview="handleHomeworkPreview"
  />
</template>

<script>
import { defineAsyncComponent } from 'vue'

import HomeworkGrid from '@/components/home/HomeworkGrid.vue'
import boardData from '@/pages/mixins/boardData.js'
import toolbarAnnotations from '@/pages/mixins/toolbarAnnotations.js'

const HomeworkEditDialog = defineAsyncComponent({
  loader: () => import('@/components/HomeworkEditDialog.vue'),
  delay: 0,
})
import {
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  getSetting,
  setSetting,
  watchSettings,
} from '@/utils/settings'
import { formatDayName, parseDateString, shiftDateString, toDateString } from '@/utils/date'
import { dayDataKey, dayFromKey, FUTURE_DAY } from '@/utils/storageKeys'
import { copyImageToClipboard, hashBoard } from '@/utils/screenshot'
import { cloneDefaultSubjects } from '@/utils/subjects'
import { emptySubjectNames, hasAnyHomework } from '@/utils/boardStore'
import dataProvider from '@/utils/dataProvider'
import * as subjectStore from '@/utils/subjectStore'

// 不在科目列表里的科目统一排在这个位置，即所有列表科目之后
const LAST_ORDER = 9998

// 焦点在输入框或可编辑区域里：Ctrl+C 交给它们做复制
function isEditableTarget(target) {
  return !!target?.closest?.(
    'input, textarea, select, [contenteditable]:not([contenteditable="false"])',
  )
}

export default {
  name: 'Classworks 作业板',
  components: {
    HomeworkEditDialog,
    HomeworkGrid,
  },
  mixins: [boardData, toolbarAnnotations],
  data() {
    return {
      // 空字符串而非 null：对话框常驻挂载，title 是 required String
      currentEditSubject: '',
      state: {
        boardData: { homework: {} },
        // 首屏数据读完之前卡片一律不露面
        dataReady: false,
        dialogVisible: false,
        // 点开面板的卡片在视口里的位置，面板从这儿长出来、缩回这儿
        dialogOrigin: null,
        editCaret: null,
        dateString: '',
        // 本次打开编辑面板停在哪一天；卡片上点的是哪一天就进哪一天
        editDate: '',
        fontSize: getSetting('font.size'),
        contentStyle: { 'font-size': `${getSetting('font.size')}px` },
        selectedDateObj: new Date(),
        availableSubjects: cloneDefaultSubjects(),
        // 展示板所看的这一天以外的每一天，按日期升序
        otherDays: [],
        // 编辑面板开着时展示板看到的正文：日期 -> 科目 -> 正文。绝不落盘
        preview: {},
        // 正在截图：渲染 + 写剪贴板要一会儿，连按不重入
        capturing: false,
        // 最近一次截图的哈希（持久化在设置里）。判定当前内容是否已截过图
        lastScreenshotHash: getSetting('screenshot.lastHash'),
        // 本次会话里是否真实改过内容（打开面板不算）
        _editChanged: false,
        screenshotMatched: false,
        // Apple 风格按钮注释：几何数据与可见性
        annotationsVisible: false,
        annotationGeometry: [],
      },
    }
  },

  created() {
    // 所看的这一天必须在第一次渲染之前就定下来；日期解析是纯计算，挪到这里没有副作用
    this.resolveViewDate()
  },

  computed: {
    titleText() {
      return this.dayName(this.state.dateString)
    },
    sortedItems() {
      const items = []
      for (const subject of this.state.availableSubjects) {
        const segments = this.buildSegments(subject.name)
        if (segments.length) {
          items.push({
            key: subject.name,
            name: subject.name,
            order: subject.order,
            segments,
          })
        }
      }
      // 存档里有、科目列表里没有的科目也要显示，排在列表科目之后
      const known = new Set(this.state.availableSubjects.map((s) => s.name))
      for (const name of this.storedSubjectNames()) {
        if (known.has(name)) continue
        const segments = this.buildSegments(name)
        if (segments.length) {
          items.push({ key: name, name, order: LAST_ORDER, segments })
        }
      }
      items.sort((a, b) => a.order - b.order)
      return items
    },

    // 底部卡片：还没内容的科目
    addableSubjects() {
      const used = this.storedSubjectNames()
      return this.state.availableSubjects
        .filter((subject) => !used.has(subject.name))
        .sort((a, b) => a.order - b.order)
    },

    currentEditExtraSubjects() {
      const subject = this.state.availableSubjects.find((s) => s.name === this.currentEditSubject)
      return subject?.extraSubjects || []
    },
    todayString() {
      return this.formatDate(this.getToday())
    },
    isToday() {
      return this.state.dateString === this.todayString
    },
    // 往后看（含今天）要把所看的这一天之后的日子也摆上来
    showsFutureDays() {
      return this.state.dateString >= this.todayString
    },
    // 展示板只呈现「所看的这一天 + 更晚的日子」
    laterDays() {
      if (!this.showsFutureDays) return []
      const days = this.state.otherDays.slice()
      // 预览刚到、还没读进 otherDays 时先补一条占位
      for (const dateString of Object.keys(this.state.preview)) {
        if (days.some((day) => day.dateString === dateString)) continue
        days.push({ dateString, homework: {} })
      }
      return days
        .filter((day) => day.dateString > this.state.dateString)
        .sort((a, b) => a.dateString.localeCompare(b.dateString))
    },
    // 停靠点（有内容的日子 + 今天）：上一天/下一天只在这类日子之间跳，空日不停
    boardNavStops() {
      const stops = new Set([this.todayString])
      for (const day of this.storedDates || new Set()) {
        if (typeof day === 'string' && day !== FUTURE_DAY) stops.add(day)
      }
      const from = this.state.dateString
      if (from) stops.add(from)
      return [...stops].filter(Boolean).sort()
    },
    boardNavIndex() {
      return this.boardNavStops.indexOf(this.state.dateString)
    },
    // 停靠点之前还有更早的停靠日：才允许往上一天（今天之前没有内容就禁用）
    canGoPrev() {
      const from = this.state.dateString
      if (from && from > this.todayString && from !== FUTURE_DAY) return true
      return this.boardNavIndex > 0
    },
    // 还有更晚的停靠日：才允许往下一天（未来之后没有内容就禁用）
    canGoNext() {
      const from = this.state.dateString
      if (from && from >= this.todayString && from !== FUTURE_DAY) return true
      const stops = this.boardNavStops
      const index = this.boardNavIndex
      return index >= 0 && index + 1 < stops.length
    },
  },

  watch: {
    // 面板一关，预览就没意义了
    'state.dialogVisible'(value) {
      if (!value) {
        this.state.preview = {}
      } else {
        this.state._editChanged = false
      }
    },
  },

  async mounted() {
    window.addEventListener('keydown', this.handleScreenshotShortcut)
    try {
      await this.initializeData()
      this.refreshScreenshotMatch()
      this.unwatchSettings = watchSettings((settings, event) => {
        // 编辑器缩放只该生效在对话框里；board 的字号设置才重排布局
        if (event?.key && event.key !== 'editor.zoom') {
          this.state.fontSize = getSetting('font.size')
          this.state.contentStyle = { 'font-size': `${this.state.fontSize}px` }
        }
      })
    } catch (err) {
      console.error('初始化失败:', err)
      this.showError('初始化失败，请刷新页面重试')
    } finally {
      // 失败也要放行：这时显示的是默认科目
      this.state.dataReady = true
      this.$nextTick(() => this.refreshAnnotations())
    }
  },

  beforeUnmount() {
    window.removeEventListener('keydown', this.handleScreenshotShortcut)
    if (this.unwatchSettings) this.unwatchSettings()
  },

  methods: {
    ensureDate(dateInput) {
      if (dateInput instanceof Date) return dateInput
      if (typeof dateInput === 'string') {
        const date = new Date(dateInput)
        if (!isNaN(date.getTime())) return date
      }
      return new Date()
    },
    formatDate(dateInput) {
      return toDateString(this.ensureDate(dateInput))
    },
    getToday() {
      return new Date()
    },

    // 相对日期名。未来作业（FUTURE_DAY 伪日期）显示成「未来」
    dayName(dateString) {
      return dateString === FUTURE_DAY ? '未来' : formatDayName(dateString)
    },

    // URL 上带了 date 就用它，否则今天；不存在的日子回落到今天
    resolveViewDate() {
      const urlParams = new URLSearchParams(window.location.search)
      const dateFromUrl = urlParams.get('date')
      const today = this.getToday()
      let currentDate = today
      if (dateFromUrl) {
        if (/^\d{8}$/.test(dateFromUrl)) {
          const parsed = parseDateString(dateFromUrl)
          const month = Number(dateFromUrl.slice(4, 6))
          const day = Number(dateFromUrl.slice(6, 8))
          currentDate =
            parsed.getMonth() === month - 1 && parsed.getDate() === day ? parsed : today
        } else {
          currentDate = new Date(dateFromUrl)
        }
        if (isNaN(currentDate.getTime())) currentDate = today
      }
      this.state.dateString = this.formatDate(currentDate)
      this.state.selectedDateObj = currentDate
    },

    async initializeData() {
      this.resolveViewDate()
      await this.refreshStoredDates()
      await this.commitSnapshot(this.state.dateString)
    },

    showError(title, content = '') {
      this.$message.error(title, content)
    },

    // Ctrl/Alt+P 截图；Ctrl/Alt+C 看板状态下截图（编辑面板开着时那是复制）
    handleScreenshotShortcut(event) {
      if (!(event.ctrlKey || event.metaKey || event.altKey)) return
      if (event.shiftKey) return
      const key = event.key?.toLowerCase()
      if (key === 'p') {
        event.preventDefault()
        this.captureBoard()
        return
      }
      if (key !== 'c' || this.state.dialogVisible) return
      if (isEditableTarget(event.target)) return
      // 真的选中了一段文字也别抢
      const selection = window.getSelection()
      if (selection && !selection.isCollapsed) return
      event.preventDefault()
      this.captureBoard()
    },

    async captureBoard() {
      if (this.state.capturing) return
      if (!this.sortedItems.length) return
      const grid = this.$refs.homeworkGrid
      if (!grid) return
      this.state.capturing = true
      try {
        const blob = await grid.captureCards()
        await copyImageToClipboard(blob)
        this.state.lastScreenshotHash = hashBoard(this.sortedItems, this.state.dateString)
        setSetting('screenshot.lastHash', this.state.lastScreenshotHash)
        this.state.screenshotMatched = true
      } catch (error) {
        console.error('截图失败:', error)
        this.$message.error('截图失败', error?.message || '请重试')
      } finally {
        this.state.capturing = false
      }
    },

    zoom(direction) {
      const step = 2
      if (direction === 'up' && this.state.fontSize < FONT_SIZE_MAX)
        this.state.fontSize += step
      else if (direction === 'out' && this.state.fontSize > FONT_SIZE_MIN)
        this.state.fontSize -= step
      this.state.contentStyle = { 'font-size': `${this.state.fontSize}px` }
      setSetting('font.size', this.state.fontSize)
    },

    async handleDateSelect(newDate) {
      if (!newDate) return
      const selectedDate = this.ensureDate(newDate)
      const dateStr = this.formatDate(selectedDate)
      if (dateStr === this.state.dateString) return
      try {
        // 数据读完之前板上仍是旧的一天，读完后一次性换掉
        await this.commitSnapshot(dateStr)
        this.state.dateString = dateStr
        this.state.selectedDateObj = selectedDate
        this.refreshScreenshotMatch()
        await this.$nextTick()
      } catch (error) {
        console.error('日期处理错误:', error)
        this.$message.error('日期处理错误', '请重新选择日期')
      }
    },

    async navigateDay(offset) {
      const from = this.state.dateString
      // 今天之后的日子（FUTURE 除外）：只切一天不管有没有内容；今天往前只跳有内容的日子，
      // 今天往后进逐日规划才切一天——从今天按「<」不能落进昨天的空日子
      if (from && from !== FUTURE_DAY
        && (from > this.todayString || (offset > 0 && from === this.todayString))) {
        await this.handleDateSelect(parseDateString(shiftDateString(from, offset)))
        return
      }
      const stops = this.boardNavStops
      const index = this.boardNavIndex
      const target = offset < 0 ? stops[index - 1] : stops[index + 1]
      // 停靠点边缘（最早有内容的日子 / 未来）就停着，避免跳进空的日子
      if (!target || target === from) return
      await this.handleDateSelect(parseDateString(target))
    },

    goToday() {
      this.handleDateSelect(this.getToday())
    },
  },
}
</script>

<style scoped>
.board-body--annotated {
  position: relative;
}

.toolbar-annotations {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  height: 48px;
  pointer-events: none;
  opacity: 0;
  transition: opacity 0.2s ease;
  z-index: 0;
}

.toolbar-annotations--visible {
  opacity: 1;
}

.toolbar-annotations__svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
}

.toolbar-annotations__group {
  opacity: 1;
  transition: opacity 0.18s ease;
}

.toolbar-annotations__group--hidden {
  opacity: 0;
}

.toolbar-annotations__line {
  stroke: #666;
  stroke-width: 1;
}

.toolbar-annotations__label {
  position: absolute;
  transform: translateX(-50%);
  font-size: 11px;
  line-height: 1.2;
  color: #8b8b90;
  white-space: nowrap;
  padding: 2px 6px;
  opacity: 1;
  transition: opacity 0.18s ease;
}

.toolbar-annotations__label--hidden {
  opacity: 0;
}
</style>
