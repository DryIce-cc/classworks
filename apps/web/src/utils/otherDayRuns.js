// 黄线判定：把整份正文按「归属日切换」分段。
// 编辑器和展示卡片都走这一条口径：连续同归属日（含 # 标题行、空行）连成一条黄线，
// 只有归属日切换（这段指向另一天）才断开。
// 返回的是「落在别的日子」的那些段：[{ from, to, owner }]（行下标，0 起）。
import { lineReserveDays } from './homeworkReserve'
import { toDateString } from './date'

// lines: 整份内容按 \n 切开的行数组（含 # 标题行、空行）。
// viewer: 正在看的面板是哪一天（编辑面板的 ownDate / 展示板展示的日期）。
// self:   本段内容的默认归属日。卡片里不带标记的行都归这天；不传就等于 viewer。
// 返回的每个段里，owner !== viewer 都成立。
export function otherDayRuns(lines, viewer, self = viewer) {
  const today = toDateString(new Date())
  const owners = lineReserveDays(lines, self || viewer, today)
  const runs = []
  let start = -1
  let owner = null
  const close = (end) => {
    if (start >= 0) runs.push({ from: start, to: end, owner })
    start = -1
    owner = null
  }
  for (let i = 0; i < lines.length; i++) {
    const o = owners[i]
    if (o === viewer) {
      close(i - 1)
      continue
    }
    if (start === -1 || o !== owner) {
      close(i - 1)
      start = i
      owner = o
    }
  }
  close(lines.length - 1)
  return runs
}
