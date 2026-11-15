// 本地存档键集中在这里：键名是持久化约定，散落在各组件里改一处漏一处。
// 两层门面：拼键（dayDataKey）和从键名认回日期（dayFromKey）必须成对使用。

export const SUBJECT_CONFIG_KEY = 'classworks-config-subject'

const DAY_DATA_PREFIX = 'classworks-data-'

// 「未来的作业」：不绑日期的作业，存 classworks-data-future，在之后的每一天都显示。
// 内部用伪日期 FUTURE_DAY 走和「某一天」一样的链路（drafts / preview / otherDays），
// 拼成存档键时认它，别的地方再各自特判
export const FUTURE_DAY = 'future'
export const FUTURE_DATA_KEY = 'classworks-data-future'

export const dayDataKey = (dateString) =>
  dateString === FUTURE_DAY ? FUTURE_DATA_KEY : `${DAY_DATA_PREFIX}${dateString}`

// 从存档键里取出日期；不是某天的作业存档就返回 null。
// 只认八位日期，别的前缀残留（旧版本写坏的数据）一律当不认识
export function dayFromKey(key) {
  if (typeof key !== 'string' || !key.startsWith(DAY_DATA_PREFIX)) return null
  const dateString = key.slice(DAY_DATA_PREFIX.length)
  return /^\d{8}$/.test(dateString) ? dateString : null
}
