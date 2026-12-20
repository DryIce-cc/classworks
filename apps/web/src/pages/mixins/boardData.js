// 板子数据链路：读存档、落盘、保存/预览、截图核对
import {
  buildSegments as buildSubjectSegments,
  storedSubjectNames as collectStoredSubjectNames,
} from '@/utils/boardView'
import { emptySubjectNames, hasAnyHomework } from '@/utils/boardStore'
import { hashBoard } from '@/utils/screenshot'
import { setSetting } from '@/utils/settings'
import { dayDataKey, dayFromKey, FUTURE_DAY } from '@/utils/storageKeys'
import * as subjectStore from '@/utils/subjectStore'

// 板上所有会写盘的功能，挂成 mixin 汇进 index 页
export default {
  created() {
    // 正在写盘的日期，避免同一天并发写
    this.pendingSaves = new Set()
  },

  methods: {
    // 这天的存档是否真有作业内容（遗留空壳/空记录不算）
    dayHasContent(data) {
      const homework = data?.homework || data || {}
      if (!homework || typeof homework !== 'object') return false
      return Object.values(homework).some((entry) => entry?.content?.trim())
    },

    // 一次换天要改的东西（当天作业、后续日期、科目表）先全部读到局部变量，
    // 最后在同一个同步块里提交，避免中间那版错位
    async commitSnapshot(dateString) {
      const snapshot = await this.readSnapshot(dateString)
      this.state.dateString = dateString
      this.state.boardData = snapshot.boardData
      this.state.otherDays = snapshot.otherDays
      this.state.availableSubjects = snapshot.subjects
    },

    // 启动时把存档里有作业内容的日期登记在册：展示板往前导航只跳有作业的日子，
    // 不能靠「当前天 + 未来天读到过」拼停靠点（那样从没读过的过去日子全不在册）。
    // 只按日期键在不在不够：遗留的空记录/空壳日期不该成为停靠点（会导航到没有作业的空日期）
    async refreshStoredDates() {
      try {
        const res = await this.boardStorage.loadKeys({ limit: 1000 })
        if (!res.ok || !Array.isArray(res.data)) return
        const dates = res.data.map(dayFromKey).filter(Boolean)
        await Promise.all(
          dates.map(async (ds) => {
            const response = await this.boardStorage.loadData(dayDataKey(ds))
            if (!response.ok) {
              if (response.error?.code === 'NOT_FOUND') this.storedDates.delete(ds)
              return
            }
            if (Array.isArray(response.data)) return
            const homework = response.data?.homework || response.data || {}
            const hasContent = Object.values(homework).some((entry) => entry?.content?.trim())
            if (hasContent) this.storedDates.add(ds)
            else this.storedDates.delete(ds)
          }),
        )
      } catch (error) {
        console.warn('登记存档日期失败:', error)
      }
    },

    async readSnapshot(dateString) {
      const response = await this.boardStorage.loadData(dayDataKey(dateString))
      let boardData = { homework: {} }
      if (!response.ok) {
        // 在册的只在明确 NOT_FOUND 时才撤
        if (response.error?.code === 'NOT_FOUND') this.storedDates.delete(dateString)
      } else if (!Array.isArray(response.data)) {
        boardData = { homework: response.data.homework || response.data || {} }
        if (this.dayHasContent(boardData)) this.storedDates.add(dateString)
        else this.storedDates.delete(dateString)
      }
      // 旧版数组格式：内容认不出来，不记在册

      const [otherDays, subjects] = await Promise.all([
        this.readOtherDays(dateString),
        this.demo ? this.state.availableSubjects : subjectStore.loadSubjects(this.state.availableSubjects),
      ])
      return { boardData, otherDays, subjects }
    },

    // 当天和未来视图把更后面的作业一并读出来；查看过去日期时不启用
    async readOtherDays(dateString) {
      if (dateString < this.todayString) return []
      try {
        const res = await this.boardStorage.loadKeys({ limit: 1000 })
        if (!res.ok || !Array.isArray(res.data)) return []
        const dates = res.data
          .map(dayFromKey)
          .filter((ds) => ds && ds > dateString)
          .sort()
        const days = []
        for (const ds of dates) {
          const data = await this.readStoredDay(ds)
          if (!data || !this.dayHasContent(data)) continue
          this.storedDates.add(ds)
          days.push({ dateString: ds, homework: data.homework || {} })
        }
        // 未来作业排在所有日期之后
        const future = await this.readStoredDay(FUTURE_DAY)
        if (future && this.dayHasContent(future)) {
          this.storedDates.add(FUTURE_DAY)
          days.push({ dateString: FUTURE_DAY, homework: future.homework || {} })
        }
        return days
      } catch (error) {
        console.warn('加载后续日期作业失败:', error)
        return []
      }
    },

    // 取某一天的作业表；展示板没读进内存的先从存档读出来
    async ensureDayHomework(dateString) {
      if (!dateString) return null
      if (dateString === this.state.dateString) return this.state.boardData.homework
      let day = this.state.otherDays.find((d) => d.dateString === dateString)
      if (!day) {
        this.state.otherDays.push({ dateString, homework: {} })
        this.state.otherDays.sort((a, b) => a.dateString.localeCompare(b.dateString))
        day = this.state.otherDays.find((d) => d.dateString === dateString)
        await this.loadOtherDay(day)
      }
      return day.homework
    },

    async loadOtherDay(day) {
      try {
        const data = await this.readStoredDay(day.dateString)
        if (!data || !this.dayHasContent(data)) return
        const homework = data.homework || data
        if (homework && typeof homework === 'object') {
          day.homework = homework
          this.storedDates.add(day.dateString)
        }
      } catch (error) {
        console.warn('读取作业失败:', error)
      }
    },

    // 旧版数组格式的内容认不出来，返回 null
    async readStoredDay(dateString) {
      const response = await this.boardStorage.loadData(dayDataKey(dateString))
      if (!response.ok || Array.isArray(response.data)) return null
      return response.data
    },

    // 存档里出现过、且确实有内容的科目（含后续日期）
    storedSubjectNames() {
      return collectStoredSubjectNames({
        homework: this.state.boardData.homework,
        preview: this.state.preview,
        dateString: this.state.dateString,
        laterDays: this.laterDays,
      })
    },

    buildSegments(subjectName) {
      return buildSubjectSegments({
        subjectName,
        homework: this.state.boardData.homework,
        preview: this.state.preview,
        dateString: this.state.dateString,
        laterDays: this.laterDays,
        dayName: this.dayName,
        todayString: this.todayString,
      })
    },

    // 落盘一天，顺手清掉空壳；删之前必须 storedDates 在册
    async saveDayData(dateString = this.state.dateString, storage = this.boardStorage) {
      if (this.pendingSaves.has(dateString)) return
      let payload = null
      let day = null
      if (dateString === this.state.dateString) {
        payload = this.state.boardData
      } else {
        day = this.state.otherDays.find((d) => d.dateString === dateString)
        if (!day) return
        payload = { homework: day.homework }
      }
      for (const name of emptySubjectNames(payload.homework)) {
        delete payload.homework[name]
      }
      this.pendingSaves.add(dateString)
      try {
        if (hasAnyHomework(payload.homework)) {
          const response = await storage.saveData(dayDataKey(dateString), payload)
          if (!response.ok) throw new Error(response.error.message)
          this.storedDates.add(dateString)
        } else if (this.storedDates.has(dateString)) {
          const response = await storage.deleteData(dayDataKey(dateString))
          if (!response.ok) throw new Error(response.error.message)
          this.storedDates.delete(dateString)
        }
      } catch (error) {
        this.$message.error('保存失败', error.message || '请重试')
      } finally {
        this.pendingSaves.delete(dateString)
      }
    },

    // 编辑入口；key 就是科目名
    openDialog(key, options = {}) {
      if (this.demo && this.demoBusy) return
      this.currentEditSubject = key
      this.state.editDate = options.date || this.state.dateString
      // 点卡片文字时带来的光标位置（第几行第几列），没有就放末尾空行
      this.state.editCaret = options.caret || null
      this.state.dialogOrigin = options.origin || null
      this.state.dialogVisible = true
    },

    // 实时预览：只往 state.preview 里放，绝不碰 boardData/otherDays
    handleHomeworkPreview(entries, changed = false) {
      const key = this.currentEditSubject
      if (!key) return
      if (changed) {
        this.state._editChanged = true
        this.state.screenshotMatched = false
        if (this.state.lastScreenshotHash) {
          this.state.lastScreenshotHash = ''
          // 清掉存的哈希，避免残留旧标记
          if (!this.demo) setSetting('screenshot.lastHash', '')
        }
      }
      const preview = {}
      for (const [dateString, content] of Object.entries(entries || {})) {
        preview[dateString] = { [key]: content }
      }
      this.state.preview = preview
      // 预定标记指向的那天常常还不存在，先读进来省得完成编辑时现读闪一下
      for (const dateString of Object.keys(preview)) {
        if (dateString === this.state.dateString) continue
        this.ensureDayHomework(dateString)
      }
    },

    // 完成编辑：一次编辑可能改到多天，按各自的日期写回
    async handleHomeworkSave(entries) {
      const key = this.currentEditSubject
      if (!key || !Array.isArray(entries)) return
      const storage = this.boardStorage
      const touched = []
      for (const { dateString, content } of entries) {
        const homework = await this.ensureDayHomework(dateString)
        if (storage !== this.boardStorage) return
        if (!homework) continue
        homework[key] = { ...homework[key], content }
        touched.push(dateString)
      }
      for (const dateString of touched) {
        if (storage !== this.boardStorage) return
        await this.saveDayData(dateString, storage)
      }
    },

    // 按存档内容核对是否和上次截图一致；只在非编辑状态调用
    refreshScreenshotMatch() {
      const hash = this.sortedItems.length
        ? hashBoard(this.sortedItems, this.state.dateString)
        : ''
      this.state.screenshotMatched = !!this.state.lastScreenshotHash && hash === this.state.lastScreenshotHash
    },
  },
}
