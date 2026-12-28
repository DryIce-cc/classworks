import { expect, test } from '@playwright/test'

const dialog = page => page.locator('.homework-dialog-content')
const card = (page, content) => page.locator('.grid-item .hw-line').filter({ hasText: content })

async function openEmptySubject(page, subject) {
  await page.locator('.empty-subject-card').filter({ hasText: subject }).click()
  await expect(dialog(page).locator('.cm-focused')).toBeVisible()
}

async function finishEditing(page) {
  await page.keyboard.press('Escape')
  await expect(dialog(page)).toBeHidden()
}

test('多个标签页增删同一天的不同科目，存档保留各自的更改', async ({ page, context }) => {
  const other = await context.newPage()
  await Promise.all([page.goto('/classworks/'), other.goto('/classworks/')])
  await openEmptySubject(other, '数学')
  await openEmptySubject(page, '语文')
  await page.keyboard.insertText('第一标签页的语文作业')
  await finishEditing(page)
  await other.keyboard.insertText('第二标签页的数学作业')
  await finishEditing(other)
  await page.reload()
  await expect(card(page, '第一标签页的语文作业')).toBeVisible()
  await expect(card(page, '第二标签页的数学作业')).toBeVisible()

  await card(page, '第一标签页的语文作业').click()
  await expect(dialog(page).locator('.cm-focused')).toBeVisible()
  await card(other, '第二标签页的数学作业').click()
  await expect(dialog(other).locator('.cm-focused')).toBeVisible()
  await dialog(other).locator('.cm-line').filter({ hasText: '第二标签页的数学作业' }).click()
  await other.keyboard.press('End')
  await other.keyboard.insertText('第二版')
  await finishEditing(other)
  await dialog(page).locator('.cm-line').filter({ hasText: '第一标签页的语文作业' }).click()
  await page.keyboard.press('End')
  await page.keyboard.press('Shift+Home')
  await page.keyboard.press('Backspace')
  await finishEditing(page)
  await page.reload()
  await expect(card(page, '第二标签页的数学作业第二版')).toBeVisible()
  await expect(card(page, '第一标签页的语文作业')).toHaveCount(0)
  await expect(page.locator('.empty-subject-card').filter({ hasText: '语文' })).toBeVisible()
})

test('旧标签页重新打开同科目时读取另一标签页的最新作业', async ({ page, context }) => {
  const other = await context.newPage()
  await Promise.all([page.goto('/classworks/'), other.goto('/classworks/')])
  await openEmptySubject(other, '数学')
  await finishEditing(other)
  await openEmptySubject(page, '数学')
  await page.keyboard.insertText('另一标签页的新数学作业')
  await finishEditing(page)

  await openEmptySubject(other, '数学')
  await expect(dialog(other).locator('.cm-line').filter({ hasText: '另一标签页的新数学作业' })).toBeVisible()
})

test('跨日期存盘失败时保留编辑内容，重试后一次写入两天', async ({ page }) => {
  await page.goto('/classworks/')
  await openEmptySubject(page, '数学')
  await page.keyboard.insertText('今天的留存内容')
  await dialog(page).getByTitle('下一天').click()
  const dates = await page.evaluate(async () => {
    const { shiftDateString, toDateString } = await import('/classworks/src/utils/date.js')
    const today = toDateString(new Date())
    return { today, tomorrow: shiftDateString(today, 1) }
  })
  await expect(dialog(page).locator(`[data-date="${dates.tomorrow}"] .cm-focused`)).toBeVisible()
  await page.keyboard.insertText('明天的留存内容')
  await page.evaluate(async ({ tomorrow }) => {
    const providerUrl = performance.getEntriesByType('resource').find(({ name }) =>
      new URL(name).pathname === '/classworks/src/utils/dataProvider.js',
    ).name
    const { default: storage, openDataStore } = await import(providerUrl)
    const updateData = storage.updateData
    storage.updateData = async updates => {
      storage.updateData = updateData
      await new Promise(resolve => { window.releaseSave = resolve })
      return updateData(updates)
    }
    const db = await openDataStore('ClassworksDB', 3)
    try {
      await db.put('kv', '{', 'classworks-data-' + tomorrow)
    } finally {
      db.close()
    }
  }, dates)

  await page.keyboard.press('Escape')
  await expect.poll(() => page.evaluate(() => typeof window.releaseSave)).toBe('function')
  await expect(dialog(page).locator('.hw-card')).toHaveJSProperty('inert', true)
  await page.keyboard.insertText('保存中继续输入')
  await expect(dialog(page)).not.toContainText('保存中继续输入')
  await page.evaluate(() => window.releaseSave())
  await expect(page.getByText('保存失败', { exact: true })).toBeVisible()
  await expect(dialog(page)).toBeVisible()
  await expect(dialog(page).locator('.cm-focused')).toBeVisible()
  await expect(dialog(page).locator('.cm-content').filter({ hasText: '今天的留存内容' })).toBeVisible()
  await expect(dialog(page).locator('.cm-content').filter({ hasText: '明天的留存内容' })).toBeVisible()
  const earlierRecord = await page.evaluate(async ({ today, tomorrow }) => {
    const { default: storage } = await import('/classworks/src/utils/dataProvider.js')
    const earlier = await storage.loadData('classworks-data-' + today)
    await storage.deleteData('classworks-data-' + tomorrow)
    return earlier
  }, dates)
  expect(earlierRecord.error?.code).toBe('NOT_FOUND')

  await finishEditing(page)
  await page.reload()
  await expect(card(page, '今天的留存内容')).toBeVisible()
  await expect(card(page, '明天的留存内容')).toBeVisible()
})
