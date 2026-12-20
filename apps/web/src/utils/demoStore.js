import { createDataProvider, openDataStore } from './dataProvider.js'
import { shiftDateString, toDateString } from './date.js'
import { dayDataKey } from './storageKeys.js'
import { cloneDefaultSubjects } from './subjects.js'

const DATASET_KEY = 'demo-dataset'
const openDemoDB = () => openDataStore('ClassworksDemoDB', 1)

const corpus = [
  '订正课堂练习。',
  '复习今天的笔记，标出还没弄懂的地方。',
  '完成练习册第 18 页第 1～4 题。',
  '把上次作业中的错题重新做一遍，每题写一句错因。',
  '1. 完成课后练习第 2、3 题。\n2. 预习下一节，记下一个想在课堂上讨论的问题。',
  '1. 阅读课本第 36～39 页。\n2. 用自己的话写下三个关键词。\n3. 选一个关键词，举一个生活中的例子。',
  '# 课后练习\n1. 独立完成讲义 A 面。\n2. 选一道最有把握的题，写出推理过程。\n\n# 下节课准备\n带上讲义和错题本。',
  '观察身边的一件小事，比如窗边的光线变化或放学路上的车流。先记录你看到的现象，再写出一个可能的解释，并想一想可以怎样验证。',
  '1. 小组四人各找一份与本单元有关的资料，注明作者和出处。\n2. 把资料整理成一页提纲，写清主要观点和支持它的例子。\n3. 准备两分钟分享，每位同学至少发言一次。讲完后留一个问题给听众。',
  '# 单元回顾\n1. 从本周学习内容中挑一个主题，画一张思维导图。除了概念名，还要写出它们的关系。\n2. 从课后练习里选两道题，用不同的思路各做一次，比较哪种方法更容易检查。\n\n# 拓展任务\n把思维导图讲给同桌听。如果对方提出的问题答不上来，把问题写在图的空白处，下节课一起讨论。',
]

export const DEMO_DATA_CHANNEL = 'classworks-demo-data'

export function demoDataProviderFor(dataset) {
  return createDataProvider(openDemoDB, { key: DATASET_KEY, value: dataset })
}

function generateDays(today) {
  const subjects = cloneDefaultSubjects()
  const days = []
  for (let offset = -30; offset <= 2; offset++) {
    const date = shiftDateString(today, offset)
    const blankChance = 0.15 + Math.random() * 0.6
    const homework = {}
    for (const { name } of subjects) {
      if (Math.random() < blankChance) continue
      const content = corpus[Math.floor(Math.random() * corpus.length)]
      homework[name] = { content }
    }
    days.push([dayDataKey(date), { homework }])
  }
  return days
}

export async function hasDemoData() {
  const db = await openDemoDB()
  try {
    return (await db.getKey('kv', DATASET_KEY)) !== undefined
  } finally {
    db.close()
  }
}

export async function generateDemoData({ replace = false } = {}) {
  const db = await openDemoDB()
  try {
    const transaction = db.transaction('kv', 'readwrite')
    const store = transaction.store
    const current = await store.get(DATASET_KEY)
    if (!replace && current !== undefined) {
      await transaction.done
      return current
    }
    const today = toDateString(new Date())
    const dataset = crypto.getRandomValues(new Uint32Array(4)).join('-')
    await Promise.all([
      store.clear(),
      ...generateDays(today).map(([key, data]) => store.put(JSON.stringify(data), key)),
      store.put(dataset, DATASET_KEY),
      transaction.done,
    ])
    return dataset
  } finally {
    db.close()
  }
}

export async function clearDemoData() {
  const db = await openDemoDB()
  try {
    await db.clear('kv')
  } finally {
    db.close()
  }
}
