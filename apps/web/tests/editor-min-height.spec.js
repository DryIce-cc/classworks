import { test, expect } from '@playwright/test'

test.use({ viewport: { width: 859, height: 637 } })

test('对话框保留五行空间，今天的空编辑框至少两行，明天的空编辑框一行', async ({ page }) => {
  await page.goto('/classworks/')
  await page.locator('.empty-subject-card[data-key="数学"]').click()
  const stack = page.locator('.hw-stack')
  const today = stack.locator('.hw-day-section--today .cm-content')

  async function expectSingleLine(content) {
    await expect(content).toBeFocused()
    await expect(content.locator('.cm-line')).toHaveCount(1)
    await expect.poll(() => content.evaluate(el =>
      el.offsetHeight - el.querySelector('.cm-line').offsetHeight,
    )).toBeLessThanOrEqual(1)
  }

  async function expectMinimumSpace() {
    await expect.poll(() => stack.evaluate(el => {
      const label = el.querySelector('.hw-day-section--today .hw-day-label')
      const fontSize = parseFloat(getComputedStyle(el).fontSize)
      return el.clientHeight - label.offsetHeight - fontSize * 8
    })).toBeGreaterThanOrEqual(-1)
  }

  await expect(today).toBeFocused()
  await expect.poll(() => today.evaluate(el =>
    el.clientHeight / parseFloat(getComputedStyle(el).lineHeight),
  )).toBeGreaterThanOrEqual(1.98)
  await expectMinimumSpace()
  await page.getByTitle('下一天').click()
  const tomorrow = stack.locator('.hw-day-section').filter({ hasText: '明天的作业' })
  await expectSingleLine(tomorrow.locator('.cm-content'))
  await expectMinimumSpace()
})

test('滚动区展开后保持高度，并在大窗口中封顶', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1200 })
  await page.goto('/classworks/')
  await page.locator('.empty-subject-card[data-key="数学"]').click()
  const stack = page.locator('.hw-stack')
  const today = stack.locator('.hw-day-section--today .cm-content')
  await expect(today).toBeFocused()
  const initialHeight = await stack.evaluate(el => el.clientHeight)
  await page.keyboard.insertText(Array.from({ length: 60 }, (_, i) => `练习 ${i}`).join('\n'))
  await expect.poll(() => stack.evaluate(el => el.clientHeight)).toBe(480)
  expect(initialHeight).toBeLessThan(480)
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Backspace')
  await expect(today).toHaveText('')
  await page.waitForFunction(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))))
  expect(await stack.evaluate(el => el.clientHeight)).toBe(480)
})

test('没有未来作业时，打开短作业稳定停在今天，向上滚动才看到过去', async ({ page }) => {
  await page.goto('/classworks/')
  await page.evaluate(async () => {
    const { default: db } = await import('/classworks/src/utils/dataProvider.js')
    const { shiftDateString, toDateString } = await import('/classworks/src/utils/date.js')
    const today = toDateString(new Date())
    for (const [day, content] of [
      [shiftDateString(today, -2), '前天的练习'],
      [shiftDateString(today, -1), '昨天的练习\n昨天的试卷'],
      [today, '今天的练习'],
    ]) {
      await db.saveData(`classworks-data-${day}`, { homework: { 数学: { content } } })
    }
  })
  await page.reload()
  await page.evaluate(() => {
    window.openFrames = new Set()
    function sample() {
      const stack = document.querySelector('.hw-stack')
      const today = stack?.querySelector('.hw-day-section--today')
      if (today && stack.checkVisibility({ opacityProperty: true })) {
        window.openFrames.add(`${stack.scrollTop - today.offsetTop},${stack.clientHeight}`)
      }
      requestAnimationFrame(sample)
    }
    sample()
  })

  await page.locator('.hw-line').filter({ hasText: '今天的练习' }).first().click()
  await expect.poll(() => page.evaluate(() => window.openFrames.size)).toBeGreaterThan(0)
  await expect(page.locator('.hw-dialog-morphing')).toHaveCount(0)
  const frames = await page.evaluate(() => [...window.openFrames])
  expect(frames).toHaveLength(1)
  expect(Math.abs(Number(frames[0].split(',')[0]))).toBeLessThanOrEqual(1)

  const stack = page.locator('.hw-stack')
  await expect(stack.locator('.hw-day-section--today .hw-day-label')).toHaveCSS('color', 'rgba(255, 255, 255, 0.7)')
  for (const label of await stack.locator('.hw-day-section--past .hw-day-label').all()) {
    await expect(label).toHaveCSS('color', 'rgba(255, 220, 130, 0.95)')
  }
  await stack.hover()
  await page.mouse.wheel(0, -200)
  await expect.poll(() => stack.evaluate(el => el.scrollTop)).toBeLessThanOrEqual(1)
  const expanded = await stack.evaluate(el => el.clientHeight)
  expect(expanded).toBeGreaterThan(Number(frames[0].split(',')[1]))
  await page.mouse.wheel(0, 200)
  await expect.poll(() => stack.evaluate(el => Math.abs(el.scrollTop - el.querySelector('.hw-day-section--today').offsetTop))).toBeLessThanOrEqual(1)
  await expect.poll(() => stack.evaluate(el => el.clientHeight)).toBe(Number(frames[0].split(',')[1]))
  const scrolledHeight = await stack.evaluate(el => el.clientHeight)

  await page.getByTitle('上一天').click()
  await expect(stack.locator('.hw-day-section--past .cm-content').last()).toBeFocused()
  await expect.poll(() => stack.evaluate(el => el.clientHeight)).toBeGreaterThan(scrolledHeight)
  await page.locator('.date-caption').getByRole('button', { name: '今天', exact: true }).click()
  await expect(stack.locator('.hw-day-section--today .cm-content')).toBeFocused()
  await expect.poll(() => stack.evaluate(el => el.clientHeight)).toBe(scrolledHeight)
})
