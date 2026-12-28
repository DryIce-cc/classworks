import { test, expect } from '@playwright/test'

test('组字时展示实际序号，取消后恢复虚拟序号，提交后补末尾空行', async ({ page }) => {
  await page.goto('/classworks/')
  await page.evaluate(async () => {
    const { default: db } = await import('/classworks/src/utils/dataProvider.js')
    const { shiftDateString, toDateString } = await import('/classworks/src/utils/date.js')
    const today = toDateString(new Date())
    await db.saveData('classworks-data-' + today, {
      homework: { 语文: { content: '1. 背诵\n2. 练习\n' } },
    })
    await db.saveData('classworks-data-' + shiftDateString(today, -1), {
      homework: { 语文: { content: '1. 昨日作业' } },
    })
  })
  await page.reload()
  await page.locator('.hw-line:visible').filter({ hasText: '练习' }).first().click()
  const editor = page.locator('.hw-day-section--today .cm-editor')
  const lines = editor.locator('.cm-line')
  await expect(lines).toHaveCount(3)
  await expect(lines.last()).toHaveText('')
  const pastLines = page.locator('.hw-day-section').filter({ hasText: '昨日作业' }).locator('.cm-line')
  await expect(pastLines).toHaveCount(2)
  await expect(pastLines.last()).toHaveText('')
  await lines.last().click()

  const marker = editor.locator('.hwe-gutter .cm-gutterElement:not([aria-hidden]) .hwe-mark').nth(2)
  const previewLine = page.locator('.hw-line').filter({ hasText: 'bei' })
  await expect(marker).toHaveText('3.')
  await expect(marker).toHaveClass(/hwe-ghost/)

  const cdp = await page.context().newCDPSession(page)
  for (const { text, selectionStart, selectionEnd } of [
    { text: 'b', selectionStart: 1, selectionEnd: 1 },
    { text: 'bei', selectionStart: 0, selectionEnd: 3 },
    { text: '', selectionStart: 0, selectionEnd: 0 },
  ]) {
    await cdp.send('Input.imeSetComposition', { text, selectionStart, selectionEnd })
    await expect(editor.locator('.cm-line').nth(2)).toHaveText(text)
    await expect(marker).toHaveText('3.')
    await expect(marker).toHaveClass(text ? /hwe-on/ : /hwe-ghost/)
    if (text === 'bei') {
      await expect(previewLine.locator('.hw-num')).toHaveText('3.')
      const content = editor.locator('.cm-content')
      for (const options of [{ isComposing: true }, { keyCode: 229 }]) {
        const handledByIme = await content.evaluate((element, eventOptions) => element.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...eventOptions }),
        ), options)
        expect(handledByIme).toBe(true)
        await expect(content).toBeFocused()
      }
    }
    if (!text) await expect(previewLine).toHaveCount(0)
  }

  await cdp.send('Input.imeSetComposition', { text: 'bei', selectionStart: 3, selectionEnd: 3 })
  await expect(editor.locator('.cm-line').nth(2)).toHaveText('bei')
  await expect(marker).toHaveText('3.')
  await expect(marker).toHaveClass(/hwe-on/)
  await cdp.send('Input.insertText', { text: '背' })
  await expect(editor.locator('.cm-line').nth(2)).toHaveText('背')
  await expect(marker).toHaveText('3.')
  await expect(marker).toHaveClass(/hwe-on/)
  await expect(lines).toHaveCount(4)
  await expect(lines.last()).toHaveText('')
})

for (const offset of [0, 1]) {
  test(`日期偏移 ${offset} 的末行连续组字只更新当前行`, async ({ page }) => {
    await page.goto('/classworks/')
    const date = await page.evaluate(async offset => {
      const { default: db } = await import('/classworks/src/utils/dataProvider.js')
      const { shiftDateString, toDateString } = await import('/classworks/src/utils/date.js')
      const date = shiftDateString(toDateString(new Date()), offset)
      await db.saveData('classworks-data-' + date, { homework: { 语文: { content: '1. 练习' } } })
      return date
    }, offset)
    await page.reload()
    await page.locator('.hw-line:visible').filter({ hasText: '练习' }).first().click()
    const editor = page.locator(`.hw-day-section[data-date="${date}"] .cm-editor`)
    const lines = editor.locator('.cm-line')
    await expect(lines).toHaveText(['练习', ''])
    await lines.last().click()

    const cdp = await page.context().newCDPSession(page)
    for (const [updates, committed, previous] of [
      [['a', "a'w", "a'wd", "aw'da"], '伟大', ['练习']],
      [['a', "a'w", "a'wd", "aw'da", "aw'da'w", "aw'da'wd", "a'wd'aw'da", "aw'da'wd'aw"], '伟大外围', ['练习', '伟大']],
    ]) {
      for (const text of updates) {
        await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length })
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        await expect(lines).toHaveText([...previous, text])
      }
      await cdp.send('Input.insertText', { text: committed })
      await expect(lines).toHaveText([...previous, committed, ''])
      await lines.last().click()
    }
  })
}
