// 科目清单的默认取值与规整；附加科目（正文里「# 附加科目名的作业」）挂在本卡片下
const DEFAULT_SUBJECTS = [
  { name: '语文', order: 0 },
  { name: '数学', order: 1 },
  { name: '英语', order: 2 },
  { name: '物理', order: 3 },
  { name: '化学', order: 4 },
  { name: '生物', order: 5 },
  { name: '政治', order: 6, extraSubjects: ['历史合格作业'] },
  { name: '历史', order: 7, extraSubjects: ['政治合格作业'] },
  { name: '地理', order: 8 },
  { name: '其他', order: 9, extraSubjects: ['通知'] },
]

// 规整单个科目：附加科目去空白、去空串、去重；字段缺失一律按默认值补（旧版本配置可能缺字段）
function normalizeSubject(subject, index = 0) {
  const extra = Array.isArray(subject?.extraSubjects) ? subject.extraSubjects : []
  return {
    name: String(subject?.name ?? '').trim() || '未命名',
    order: subject?.order ?? index,
    extraSubjects: [...new Set(extra.map((n) => String(n).trim()).filter(Boolean))],
  }
}

// 规整整份配置并按 order 排序；返回全新对象，不污染默认值
export function normalizeSubjects(list) {
  if (!Array.isArray(list)) return []
  const ordered = list
    .map((subject, index) => normalizeSubject(subject, index))
    .sort((a, b) => a.order - b.order)
  const byName = new Map()
  for (const subject of ordered) {
    const existing = byName.get(subject.name)
    if (existing) existing.extraSubjects = [...new Set([...existing.extraSubjects, ...subject.extraSubjects])]
    else byName.set(subject.name, subject)
  }
  return [...byName.values()]
}

export function cloneDefaultSubjects() {
  return normalizeSubjects(DEFAULT_SUBJECTS)
}

// 会话内递增的 uid：视图模型的身份标识，不落盘，刷新重新编号
let uidSeq = 0
export const nextSubjectUid = () => `subject-${++uidSeq}`

// 存档 → 视图模型：补 uid（拖拽身份，不进存档）；名字去空白补占位名，免得空科目名反复存空
export function toViewSubjects(list) {
  return list.map((subject) => ({
    name: String(subject?.name ?? '').trim() || '未命名',
    extraSubjects: [...(subject?.extraSubjects || [])],
    uid: nextSubjectUid(),
  }))
}

// 视图模型 → 存档：order 按数组下标重算（不和人手改的 order 打架），uid 不进存档
export function toStoredSubjects(list) {
  return list.map((subject, index) => ({
    name: subject.name,
    order: index,
    extraSubjects: [...(subject?.extraSubjects || [])],
  }))
}
