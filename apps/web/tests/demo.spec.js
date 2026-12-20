import { expect, test } from '@playwright/test'

async function readDemo(page) {
  return page.evaluate(async () => {
    const { openDataStore } = await import('/classworks/src/utils/dataProvider.js')
    const { shiftDateString, toDateString } = await import('/classworks/src/utils/date.js')
    const today = toDateString(new Date())
    const dates = Array.from({ length: 33 }, (_, i) => shiftDateString(today, i - 30))
    const db = await openDataStore('ClassworksDemoDB', 1)
    try {
      const store = db.transaction('kv').store
      const [keys, days] = await Promise.all([
        store.getAllKeys(),
        Promise.all(dates.map(async date => {
          const value = await store.get('classworks-data-' + date)
          return value ? JSON.parse(value).homework : undefined
        })),
      ])
      return { keys, dates, days }
    } finally {
      db.close()
    }
  })
}

test('Demo 首次生成、刷新保留、重新生成和清空都与正式作业隔离', async ({ page, context }) => {
  await page.goto('/classworks/')
  await page.evaluate(async () => {
    const { default: storage } = await import('/classworks/src/utils/dataProvider.js')
    const { toDateString } = await import('/classworks/src/utils/date.js')
    await storage.saveData('classworks-data-' + toDateString(new Date()), {
      homework: { 数学: { content: '正式作业仅在首页可见' } },
    })
  })
  await page.reload()
  const realHomework = page.locator('.grid-item .hw-line').filter({ hasText: '正式作业仅在首页可见' })
  const clear = page.getByRole('button', { name: '清空 Demo 数据' })
  await expect(realHomework).toBeVisible()
  await expect(clear).toHaveCount(0)

  const demo = await context.newPage()
  await demo.goto('/classworks/demo')
  const regenerate = demo.getByRole('button', { name: '重新生成 Demo 数据' })
  await expect(regenerate).toBeEnabled()
  for (const [button, label] of [
    [regenerate, '重新生成 Demo 数据'],
    [clear, '清空 Demo 数据'],
    [demo.getByRole('link', { name: '返回作业板' }), '返回作业板'],
  ]) {
    await expect(button.locator('svg path')).toHaveAttribute('d', /.+/)
    await expect(button.getByText(label, { exact: true })).toBeVisible()
    await expect(button).toHaveClass(/v-btn--variant-tonal/)
  }
  await expect(demo.locator('.hw-line').first()).toBeVisible()
  await expect(demo.getByText('正式作业仅在首页可见')).toHaveCount(0)
  await expect(clear).toBeVisible()

  const original = await readDemo(demo)
  expect(original.keys.filter(key => key.startsWith('classworks-data-'))).toEqual(
    original.dates.map(date => 'classworks-data-' + date),
  )
  const filled = original.days.flatMap(homework => Object.values(homework))
  expect(filled.length).toBeGreaterThan(0)
  expect(filled.length).toBeLessThan(33 * 10)

  await demo.goto('/classworks/demo/')
  await expect(regenerate).toBeEnabled()
  expect(await readDemo(demo)).toEqual(original)

  await demo.evaluate(async () => {
    const { demoDataProviderFor, generateDemoData } = await import('/classworks/src/utils/demoStore.js')
    const { toDateString } = await import('/classworks/src/utils/date.js')
    const storage = demoDataProviderFor(await generateDemoData())
    const key = 'classworks-data-' + toDateString(new Date())
    const { data } = await storage.loadData(key)
    data.homework.数学 = { content: '演示编辑验证' }
    await storage.saveData(key, data)
  })
  await demo.reload()
  await demo.locator('.grid-item .hw-line').filter({ hasText: '演示编辑验证' }).click()
  await expect(demo.locator('.hw-day-section--today .cm-focused')).toBeVisible()
  await expect(demo.locator('.hw-stack').getByText('正式作业仅在首页可见')).toHaveCount(0)
  await demo.keyboard.press('End')
  await demo.keyboard.insertText('，再写一题')
  await demo.mouse.click(5, 5)
  await expect.poll(async () => (await readDemo(demo)).days[30].数学.content).toContain('，再写一题')
  await expect(realHomework).toBeVisible()

  await regenerate.click()
  await expect(demo.getByText('Demo 数据已重新生成')).toBeVisible()
  expect((await readDemo(demo)).days).not.toEqual(original.days)

  const dataset = await demo.evaluate(async () => {
    const { generateDemoData } = await import('/classworks/src/utils/demoStore.js')
    return generateDemoData()
  })
  await clear.click()
  await expect(clear).toHaveCount(0)
  const staleWrite = await demo.evaluate(async id => {
    const { demoDataProviderFor } = await import('/classworks/src/utils/demoStore.js')
    return demoDataProviderFor(id).saveData('classworks-data-20990101', {
      homework: { 数学: { content: '旧标签页写回' } },
    })
  }, dataset)
  expect(staleWrite.ok).toBe(false)
  expect((await readDemo(page)).keys).toEqual([])
  await expect(realHomework).toBeVisible()
  await page.reload()
  await expect(realHomework).toBeVisible()
  await expect(clear).toHaveCount(0)
})
