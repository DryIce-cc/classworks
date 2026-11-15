// 本地存档键集中在这；键名是持久化约定。dayDataKey 和 dayFromKey 必须成对使用

export const SUBJECT_CONFIG_KEY = 'classworks-config-subject'

const DAY_DATA_PREFIX = 'classworks-data-'

// 「未来的作业」不绑日期，存 classworks-data-future，每天都显示；内部走和「某一天」一样的链路，拼键时认它
export const FUTURE_DAY = 'future'
export const FUTURE_DATA_KEY = 'classworks-data-future'

export const dayDataKey = (dateString) =>
  dateString === FUTURE_DAY ? FUTURE_DATA_KEY : `${DAY_DATA_PREFIX}${dateString}`

// 从存档键取日期；不是某天的存档返回 null。只认八位日期，旧版本残留一律当不认识
export function dayFromKey(key) {
  if (typeof key !== 'string' || !key.startsWith(DAY_DATA_PREFIX)) return null
  const dateString = key.slice(DAY_DATA_PREFIX.length)
  return /^\d{8}$/.test(dateString) ? dateString : null
}
