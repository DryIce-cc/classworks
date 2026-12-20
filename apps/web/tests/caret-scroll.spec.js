import { test, expect } from '@playwright/test'

test.use({ viewport: { width: 859, height: 637 } })

test('输入和移动光标时，滚动栈显示被遮住的光标', async ({ page }) => {
  await page.goto('/classworks/')
  await page.evaluate(async () => {
    const { default: db } = await import('/classworks/src/utils/dataProvider.js')
    const { toDateString } = await import('/classworks/src/utils/date.js')
    const content = Array.from({ length: 45 }, (_, i) => `${i + 1}. 第${i + 1}项作业`).join('\n')
    await db.saveData('classworks-data-' + toDateString(new Date()), {
      homework: { 语文: { content } },
    })
  })
  await page.reload()
  await page.locator('.hw-line:visible').filter({ hasText: /^1\.\s*第1项作业$/ }).first().click()
  const stack = page.locator('.hw-stack')
  const section = stack.locator('.hw-day-section--today')
  const content = section.locator('.cm-content')
  const caretVisible = () => section.evaluate(el => {
    const stackRect = el.parentElement.getBoundingClientRect()
    const label = el.querySelector('.hw-day-label').getBoundingClientRect()
    const selection = window.getSelection()
    if (!selection.rangeCount) return false
    const range = selection.getRangeAt(0)
    const caret = range.getBoundingClientRect()
    const line = selection.focusNode?.parentElement?.closest('.cm-line')
    const rect = caret.height ? caret : line?.getBoundingClientRect()
    return !!rect?.height && rect.top >= Math.max(stackRect.top, label.bottom) - 1 &&
      rect.bottom <= stackRect.bottom + 1
  })

  await expect(content).toBeFocused()
  await stack.evaluate(el => { el.scrollTop = 0 })
  await section.locator('.cm-line').filter({ hasText: /^第2项作业$/ }).click()
  await expect.poll(caretVisible).toBe(true)
  await stack.evaluate(el => { el.scrollTop = el.scrollHeight })
  await expect.poll(caretVisible).toBe(false)
  await page.keyboard.press('ArrowDown')
  await expect.poll(caretVisible).toBe(true)

  await page.keyboard.press('Control+End')
  await section.locator('.cm-line').filter({ hasText: /^第45项作业$/ }).click()
  await page.keyboard.press('End')
  await expect.poll(caretVisible).toBe(true)
  await stack.evaluate(el => { el.scrollTop = 0 })
  await expect.poll(caretVisible).toBe(false)
  await page.keyboard.insertText('补充')
  await expect(content).toContainText('第45项作业补充')
  await expect.poll(caretVisible).toBe(true)

  const scrollTop = await stack.evaluate(el => el.scrollTop)
  await page.keyboard.press('ArrowLeft')
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await expect.poll(caretVisible).toBe(true)
  expect(await stack.evaluate(el => el.scrollTop)).toBe(scrollTop)
})
