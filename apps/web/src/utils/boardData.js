// 首页数据层方法：读存档/写回/后续日期。
// 这一组方法以 `this` = Classworks 作业板实例的方式挂到页面上
import dataProvider from '@/utils/dataProvider'import {
  buildSegments as buildSubjectSegments,
  storedSubjectNames as collectStoredSubjectNames,
} from '@/utils/boardView'
import { emptySubjectNames, hasAnyHomework } from '@/utils/boardStore'
import { dayDataKey, dayFromKey, FUTURE_DAY } from '@/utils/storageKeys'

export const boardDataMethods = {
  // 一次换天要改的东西先全部读到局部变量，最后同一个同步块里提交，
  // 免得中间那版错位/闪跳
  async commitSnapshot(dateString) {
    const snapshot = await this.readSnapshot(dateString)
    this.state.dateString = dateString
    this.state.boardData = snapshot.boardData
    this.state.otherDays = snapshot.otherDays
    this.state.availableSubjects = snapshot.subjects
  },

  async readSnapshot(dateString) {
    const response = await dataProvider.loadData(dayDataKey(dateString))
    let boardData = { homework: {} }
    if (!response.ok) {
      // NOT_FOUND 是压根没记录，读失败是未知状态，两种都不记进 storedDates
      if (response.error?.code === 'NOT_FOUND') this.storedDates.delete(dateString)
    } else if (!Array.isArray(response.data)) {
      this.storedDates.add(dateString)
      boardData = { homework: response.data.homework || response.data || {} }
    }
    // 旧版数组格式认不出内容，不记在册，免得被当成空记录删掉
    const [otherDays, subjects] = await Promise.all([
      this.readOtherDays(dateString),
      subjectStore.loadSubjects(this.state.availableSubjects),
    ])
    return { boardData, otherDays, subjects }
  },

  // 当天和未来视图把更后面的作业一并读出来；查看过去日期时不启用
  async readOtherDays(dateString) {
    if (dateString < this.todayString) return []
    try {
      const res = await dataProvider.loadKeys({ limit: 1000 })
      if (!res.ok || !Array.isArray(res.data)) return []
      const dates = res.data
        .map(dayFromKey)
        .filter((ds) => ds && ds > dateString)
        .sort()
      const days = []
      for (const ds of dates) {
        const data = await this.readStoredDay(ds)
        if (!data) continue
        this.storedDates.add(ds)
        days.push({ dateString: ds, homework: data.homework || {} })
      }
      // 未来作业不占日期的一栏，排在所有日期之后
      const future = await this.readStoredDay(FUTURE_DAY)
      if (future) {
        this.storedDates.add(FUTURE_DAY)
        days.push({ dateString: FUTURE_DAY, homework: future.homework || {} })
      }
      return days
    } catch (error) {
      console.warn('加载后续日期作业失败:', error)
      return []
    }
  },

  // 取某一天的作业表（进 otherDays 缓存）；展示板没读进内存的那天先从存档读
  async ensureDayHomework(dateString) {
    if (!dateString) return null
    if (dateString === this.state.dateString) return this.state.boardData.homework
    let day = this.state.otherDays.find((d) => d.dateString === dateString)
    if (!day) {
      this.state.otherDays.push({ dateString, homework: {} })
      this.state.otherDays.sort((a, b) => a.dateString.localeCompare(b.dateString))
      // 重新从数组里取，拿的是响应式代理
      day = this.state.otherDays.find((d) => d.dateString === dateString)
      await this.loadOtherDay(day)
    }
    return day.homework
  },

  async loadOtherDay(day) {
    try {
      const data = await this.readStoredDay(day.dateString)
      if (!data) return
      const homework = data.homework || data
      if (homework && typeof homework === 'object') {
        day.homework = homework
        this.storedDates.add(day.dateString)
      }
    } catch (error) {
      console.warn('读取作业失败:', error)
    }
  },

  // 读一天的存档；读不到/读失败/旧版数组格式都返回 null
  async readStoredDay(dateString) {
    const response = await dataProvider.loadData(dayDataKey(dateString))
    if (!response.ok || Array.isArray(response.data)) return null
    return response.data
  },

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

  // 落盘一天，顺手清掉空壳（content 为空的条目直接删掉）
  async saveDayData(dateString = this.state.dateString) {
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
        const response = await dataProvider.saveData(dayDataKey(dateString), payload)
        if (!response.ok) throw new Error(response.error.message)
        this.storedDates.add(dateString)
      } else if (this.storedDates.has(dateString)) {
        // 这天一门作业都不剩：记录删掉，不留空壳
        const response = await dataProvider.deleteData(dayDataKey(dateString))
        if (!response.ok) throw new Error(response.error.message)
        this.storedDates.delete(dateString)
      }
    } catch (error) {
      this.$message.error('保存失败', error.message || '请重试')
    } finally {
      this.pendingSaves.delete(dateString)
    }
  },
}
