// 作业面板的词表，以及「这一行现在该给哪一层、该给哪几个键」。
// 面板三层，一次只显示当前这一层；层由光标所在这一行的内容推出来，不另记状态：
//   'pick'     起手层：订正 / 卷 / 本；写完了回到这一层接着写
//   'autoLast' 自动建议最后一层：正反面、怎么收尾、预定；量词不算汉字（见 pageLetters）
//   'hash'     小标题层：只有「作为…的作业」那一栏，点的是这个标题的目标日期
import { formatDayName, shiftDateString } from './date'
import { isHeadingLine } from './homeworkText'
import { parseReserveLine, resolveReserveDay, scopeTitle } from './homeworkReserve'
import { FUTURE_DAY } from './storageKeys'

const TASKS = ['订正']
const RECITE = ['默写', '早读默写', '课前默写']
const PAPERS = ['卷子', '练习卷', '周末卷']
const BOOKS = ['小白', '作业册', '练习册', '课本']

// 小键盘底下那排量词；敲完数字才需要（见 hints）
export const BOTTOM_KEYS = ['张', '页', '课', '题']

const MEASURE_CHARS = new RegExp(`[${BOTTOM_KEYS.join('')}]`, 'g')

const CONTENT_ROW = ['正面', '反面', '不做', '做完']
// 不带逗号：逗号由行级 comma 标记补（见 insertWord）
const SUGGEST_WORDS = ['明天上课对答案', '核对群里或板报的答案']
export { SUGGEST_WORDS }

// 这一行剩下的中英文字（数字/标点/空格/前后缀全摘掉）
function lettersOnly(line) {
  return line.replace(/[^\p{Script=Han}a-zA-Z]/gu, '')
}

// 量词不算汉字：「1题」摘掉后和光一个「1」是一回事
function pageLetters(line) {
  return lettersOnly(line).replace(MEASURE_CHARS, '')
}

function onlyDone(letters) {
  return letters === '完成'
}

// 小键盘上那两个格子，按光标前面停在哪动态换内容；空串 = 不给东西
export function contextKeys(before) {
  const text = before.replace(/[ 　]+$/, '')
  if (/[第pP~-]$/.test(text)) return ['', '']
  const digits = /(\d+)$/.exec(text)
  if (!digits) return ['P', '第']
  const head = text.slice(0, text.length - digits[1].length)
  if (/第$/.test(head)) return ['~', '.']
  if (/[pP]$/.test(head)) return ['~', '第']
  if (/[~-]$/.test(head)) return ['', '第']
  if (/\d$/.test(head.replace(/[ 　]+$/, ''))) return ['~', '第']
  return ['~', '.']
}

// 紧挨光标的是个阿拉伯数字就该出现量词那一排
export function hints(before) {
  return /\d$/.test(before)
}

const has = (line, words) => words.some((word) => line.includes(word))

const lineTail = (line) => line.replace(/[ 　]+$/, '')

function taskOf(line) {
  const text = lineTail(line)
  return TASKS.find((task) => text.endsWith(task)) || ''
}

function isRecite(line) {
  return line.includes('订正') && line.includes('默写')
}

// 订正按下后、还没说是默写还是哪本之前
function recitePending(line) {
  if (taskOf(line) !== '订正') return false
  return !isRecite(line) && !has(line, [...PAPERS, ...BOOKS])
}

// 有汉字或者字母就算内容；量词这一层仍算内容
function hasContent(line) {
  return lettersOnly(line) !== ''
}

function phaseOf(line) {
  if (isHeadingLine(line)) return 'hash'
  const letters = pageLetters(line)
  if (!letters) return 'pick'
  // 整行就写了「完成」：这一条齐了，回首页
  if (onlyDone(letters)) return 'pick'
  // 「订正」刚落下、还没说是哪种，留在起手层
  if (recitePending(line)) return 'pick'
  return 'autoLast'
}

// 「作为…的 xx」那一栏；lit 传了就用它（选区那一页自己算）
function reserveRow(today, currentDate, scope, lit) {
  const title = scope ? scopeTitle(scope).replace(/[：:]+$/, '') : ''
  const chips = headingDayEntries(today)
  const target = resolveReserveDay(scope ? parseReserveLine(scope)?.word : '', today) || currentDate
  return {
    prefix: '预定为',
    groups: [chips],
    suffix: title ? `的${title}` : '的作业',
    reserve: true,
    lit: lit ?? (chips.some((chip) => chip.date === target) ? [target] : []),
  }
}

// 面板上按钮显示的字；面板组件和父级的 tapChip 都要用
export function chipLabel(chip) {
  return typeof chip === 'string' ? chip : chip.word
}

// 面板固定四行，哪一层都正好四行
export function panelRows(line, today, scope, currentDate, selection) {
  if (selection) {
    // 点亮选区里那些行实际归的那天；混着多天就一个都不点
    return [
      { groups: [] },
      { groups: [] },
      reserveRow(today, currentDate, '', selection.mixed ? [] : [selection.day || currentDate]),
      { groups: [] },
    ]
  }
  const phase = phaseOf(line)
  if (phase === 'hash') {
    return [
      { groups: [] },
      { groups: [] },
      reserveRow(today, currentDate, scope || line),
      { groups: [] },
    ]
  }
  if (phase !== 'autoLast') {
    return [
      { groups: [recitePending(line) ? RECITE : TASKS] },
      { groups: [PAPERS] },
      { groups: [BOOKS] },
      { groups: [] },
    ]
  }
  return [
    { groups: [CONTENT_ROW] },
    // 收尾建议要接在已有内容后面，所以带 comma 标记
    hasContent(line) ? { groups: [SUGGEST_WORDS], comma: true } : { groups: [] },
    reserveRow(today, currentDate, scope),
    { groups: [] },
  ]
}

// 日期按钮：今天起往后三天，第五格是「未来」（存 classworks-data-future）；
// 按「解出来是哪天」来比，不是按按钮上的字
function headingDayEntries(today) {
  const entries = []
  for (let offset = 0; offset <= 3; offset++) {
    const date = shiftDateString(today, offset)
    entries.push({ word: offset === 0 ? '今天' : formatDayName(date), date })
  }
  entries.push({ word: '未来', date: FUTURE_DAY })
  return entries
}
