// 板子数据链路：读存档、落盘、保存/预览、截图核对
import {
  buildSegments as buildSubjectSegments,
  storedSubjectNames as collectStoredSubjectNames,
} from '@/utils/boardView'
import { hasAnyHomework, updateSubjectHomework } from '@/utils/boardStore'
import { hashBoard } from '@/utils/screenshot'
import { setSetting } from '@/utils/settings'
import { dayDataKey, dayFromKey, FUTURE_DAY } from '@/utils/storageKeys'
import * as subjectStore from '@/utils/subjectStore'

// 板上所有会写盘的功能，挂成 mixin 汇进 index 页
export default {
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
          days.push({ dateString: ds, homework: data.homework || data })
        }
        // 未来作业排在所有日期之后
        const future = await this.readStoredDay(FUTURE_DAY)
        if (future && this.dayHasContent(future)) {
          this.storedDates.add(FUTURE_DAY)
          days.push({ dateString: FUTURE_DAY, homework: future.homework || future })
        }
        return days
      } catch (error) {
        console.warn('加载后续日期作业失败:', error)
        return []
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
    },

    // 完成编辑：在一个事务内更新各天的当前科目，保留其他标签页写入的科目。
    async handleHomeworkSave(entries) {
      const key = this.currentEditSubject
      if (!key || !Array.isArray(entries)) return false
      const storage = this.boardStorage
      const updates = entries.map(({ dateString, content }) => [
        dayDataKey(dateString),
        record => updateSubjectHomework(record, key, content),
      ])
      const response = await storage.updateData(updates)
      if (!response.ok) {
        this.$message.error('保存失败', response.error?.message || '请重试')
        return false
      }
      if (storage !== this.boardStorage) return false
      for (const [index, { dateString }] of entries.entries()) {
        const homework = response.data[index]?.homework || {}
        if (hasAnyHomework(homework)) this.storedDates.add(dateString)
        else this.storedDates.delete(dateString)

        if (dateString === this.state.dateString) {
          this.state.boardData.homework = homework
          continue
        }
        const day = this.state.otherDays.find(item => item.dateString === dateString)
        if (day) day.homework = homework
        else this.state.otherDays.push({ dateString, homework })
      }
      this.state.otherDays.sort((a, b) => a.dateString.localeCompare(b.dateString))
      return true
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
