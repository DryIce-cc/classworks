// 科目配置的读写：存档键、规整、默认清单兜底集中在这，页面不必各自拼「读 → 判失败 → 用默认」
import dataProvider from './dataProvider.js'
import { SUBJECT_CONFIG_KEY } from './storageKeys.js'
import { cloneDefaultSubjects, normalizeSubjects, toStoredSubjects } from './subjects.js'

// 读配置并附带状态：ok=存档即清单；missing=没存过；invalid=存了但不是清单；error=读失败。任何失败都回默认清单
export async function readSubjects() {
  const response = await dataProvider.loadData(SUBJECT_CONFIG_KEY)
  if (!response.ok) {
    return {
      subjects: cloneDefaultSubjects(),
      status: response.error?.code === 'NOT_FOUND' ? 'missing' : 'error',
    }
  }
  if (!Array.isArray(response.data)) {
    return { subjects: cloneDefaultSubjects(), status: 'invalid', raw: response.data }
  }
  // 规整顺带补齐附加属性，旧存档也能用上附加科目
  return { subjects: normalizeSubjects(response.data), status: 'ok' }
}

// 只要清单：没存过/读失败都回默认清单；传了 fallback 就回落 fallback——读失败不该把已读到的配置重置成默认
export async function loadSubjects(fallback) {
  const { subjects, status } = await readSubjects()
  if (status === 'ok') return subjects
  return fallback ?? subjects
}

// 规整后落盘，返回 dataProvider 的信封
export async function saveSubjects(subjects) {
  return dataProvider.saveData(SUBJECT_CONFIG_KEY, toStoredSubjects(normalizeSubjects(subjects)))
}
