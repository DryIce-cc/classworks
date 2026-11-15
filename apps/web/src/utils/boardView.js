// 展示板的选择器：从「所看的这一天 + 后续日期 + 编辑中的预览」里挑出要显示什么。全是纯函数

// 某一天某个科目的预览正文；没有就返回 null。用 in 而不是真值判断：删空时预览是空串也得算数，
// 不然会回落到存档旧内容，把刚删掉的又显示出来
function previewContent(preview, dateString, subjectName) {
  const day = preview[dateString]
  if (!day || !(subjectName in day)) return null
  return day[subjectName]
}

// 存档里出现过且确实有内容的科目（含后续日期）。同一天同科目以预览为准：正在编辑时存档还是改之前的，
// 且预览空串算「这天没有内容了」，否则底部「点击添加作业」卡片要等存盘才出现
export function storedSubjectNames({ homework, preview, dateString, laterDays }) {
  const names = new Set()
  const collect = (dayHomework, dayString) => {
    // 预览里的科目存档里可能还没有（那天记录都还没存过），只扫存档的键会漏掉刚敲的第一个字
    const keys = new Set([
      ...Object.keys(dayHomework || {}),
      ...Object.keys(preview[dayString] || {}),
    ])
    for (const key of keys) {
      const own = previewContent(preview, dayString, key)
      const content = own != null ? own : dayHomework?.[key]?.content
      if (content?.trim()) names.add(key)
    }
  }
  collect(homework, dateString)
  // laterDays 已把预览里各天补成占位项，跟着它走就都算到了
  for (const day of laterDays) collect(day.homework, day.dateString)
  return names
}

// 同一科目的作业分块：当日在前，后续日期按日期升序，分隔线由渲染层处理；每块带 dateString 供「点哪块进哪天」。
// dayName/todayString 由调用方传入：纯函数里不自己取当前时间，测试/缓存口径才稳定；所看的不是今天时，当天段也挂小标题（非今天一律黄色小标题）
export function buildSegments({ subjectName, homework, preview, dateString, laterDays, dayName, todayString }) {
  const segments = []
  const own = previewContent(preview, dateString, subjectName)
  const currentContent = own != null ? own : homework[subjectName]?.content
  // 空白不算有作业（否则会出一张空卡片）；口径和 storedSubjectNames 一致
  if (currentContent?.trim()) {
    segments.push({
      dateString,
      label: dateString === todayString ? null : dayName(dateString),
      content: currentContent,
    })
  }
  for (const day of laterDays) {
    const ownLater = previewContent(preview, day.dateString, subjectName)
    const content = ownLater != null ? ownLater : day.homework?.[subjectName]?.content
    if (content?.trim()) {
      segments.push({
        dateString: day.dateString,
        label: dayName(day.dateString),
        content,
      })
    }
  }
  return segments
}
