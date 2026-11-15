// 黄线判定：整份正文按「归属日切换」分段，连续同归属日（含 # 行、空行）连成一条黄线，归属日切换才断开。
// 返回落在别的日子的那些段：[{ from, to, owner }]（行下标，0 起）
import { lineReserveDays } from './homeworkReserve'
import { toDateString } from './date'

// lines 整份内容按 \n 切分；viewer 正在看的面板哪天；self 不带标记行的默认归属日（不传等于 viewer）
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
