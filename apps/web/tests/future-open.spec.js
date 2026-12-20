import { test, expect } from '@playwright/test'

test.use({ viewport: { width: 1367, height: 948 } })

for (const lines of [3, 35, 2]) {
  test(`点击未来日期的作业后首帧稳定，光标可见（${lines} 行）`, async ({ page }) => {
    await page.goto('/classworks/')
    const targetDate = await page.evaluate(async lines => {
      const { default: db } = await import('/classworks/src/utils/dataProvider.js')
      const { shiftDateString, toDateString } = await import('/classworks/src/utils/date.js')
      const today = toDateString(new Date())
      const contents = ['# 复习提纲\n练习\n试卷\n背诵', Array.from({ length: lines }, (_, i) => '练习题' + i).join('\n'), '后天']
      if (lines === 2) contents.splice(1, 0, '中间日期\n\n另一段')
      for (const [i, content] of contents.entries()) {
        await db.saveData('classworks-data-' + shiftDateString(today, i), { homework: { 数学: { content } } })
      }
      await db.saveData('classworks-data-' + shiftDateString(today, -1), { homework: { 数学: { content: '昨天' } } })
      return shiftDateString(today, lines === 2 ? 2 : 1)
    }, lines)
    await page.reload()
    const clickedText = '练习题' + Math.min(lines - 1, 4)
    const line = page.locator('.hw-line').filter({ hasText: new RegExp(clickedText + '$') }).first()
    await line.waitFor()
    if (lines === 2) {
      const divider = page.locator('.hw-day').filter({ hasText: '中间日期' }).locator('.hw-block + .hw-divider')
      await expect(divider).toHaveCount(1)
      expect(await divider.evaluate(el => getComputedStyle(el, '::after').opacity)).toBe('0.35')
      expect(await divider.evaluate(el => getComputedStyle(el, '::before').content)).toBe('none')
    }
    await page.evaluate(async () => {
      // 模拟慢存档，确认其它日期不会在对话框显示后才补进来。
      const providerUrl = performance.getEntriesByType('resource').find(({ name }) =>
        new URL(name).pathname === '/classworks/src/utils/dataProvider.js',
      ).name
      const { default: db } = await import(providerUrl)
      const loadKeys = db.loadKeys.bind(db)
      const gate = new Promise(resolve => { window.releaseHistory = resolve })
      window.loadingHistory = false
      db.loadKeys = async options => {
        window.loadingHistory = true
        await gate
        return loadKeys(options)
      }
      window.framesSeen = new Set()
      window.fadedIn = false
      function sample() {
        const stack = document.querySelector('.hw-stack')
        if (stack && stack.checkVisibility({ opacityProperty: true })) {
          const opacity = Number(getComputedStyle(stack.closest('.homework-dialog-content')).opacity)
          if (opacity > 0 && opacity < 1) window.fadedIn = true
          const today = stack.querySelector('.hw-day-section--today')
          window.framesSeen.add([stack.scrollTop - today.offsetTop, stack.clientHeight].join(','))
        }
        requestAnimationFrame(sample)
      }
      sample()
    })
    const point = await line.evaluate(el => {
      const range = document.createRange()
      range.selectNodeContents(el)
      const rect = [...range.getClientRects()].at(-1)
      return { x: rect.right - 2, y: rect.top + rect.height / 2 }
    })
    await page.mouse.click(point.x, point.y)
    const target = page.locator(`.hw-day-section[data-date="${targetDate}"]`)
    await expect.poll(() => page.evaluate(() => window.loadingHistory)).toBe(true)
    expect(await page.evaluate(() => window.framesSeen.size)).toBe(0)
    await page.evaluate(() => window.releaseHistory())
    await expect(target.locator('.cm-focused')).toBeVisible()
    await expect(target.locator('.hw-day-label')).toHaveCSS('color', 'rgba(255, 255, 255, 0.7)')
    await expect(page.locator('.hw-day-section--today .hwe-head')).toHaveText('复习提纲')
    if (lines === 2) await expect(page.locator('.hw-stack')).toContainText('中间日期')
    await expect(page.locator('.hw-stack .cm-line').filter({ hasText: '昨天' })).toHaveCount(1)
    await expect.poll(() => page.evaluate(() => window.framesSeen.size)).toBeGreaterThan(0)
    await expect(page.locator('.hw-dialog-morphing')).toHaveCount(0)
    expect(await page.evaluate(() => window.fadedIn)).toBe(true)
    const result = await target.evaluate(el => {
      const stack = el.parentElement
      const cursor = window.getSelection().getRangeAt(0).getBoundingClientRect()
      return {
        frames: [...window.framesSeen],
        selectedLine: window.getSelection().anchorNode.textContent,
        bottom: el.offsetTop + el.offsetHeight - stack.scrollTop - stack.clientHeight,
        top: stack.scrollTop - stack.querySelector('.hw-day-section--today').offsetTop,
        visible: cursor.top >= el.querySelector('.hw-day-label').getBoundingClientRect().bottom &&
          cursor.bottom <= stack.getBoundingClientRect().bottom,
      }
    })
    expect(result.frames).toHaveLength(1)
    expect(result.selectedLine).toContain(clickedText)
    expect(result.visible, JSON.stringify(result)).toBe(true)
    if (lines <= 3) {
      expect(Math.abs(result.top)).toBeLessThanOrEqual(1)
      expect(Math.abs(result.bottom)).toBeLessThanOrEqual(1)
    }
    if (lines === 3) {
      await expect(page.locator('.date-note')).toHaveClass(/date-note--on/)
      await page.keyboard.press('Escape')
      const closing = page.locator('.homework-dialog-content.hw-dialog-closing')
      await expect(closing).toHaveCount(1)
      await expect(closing.locator('.date-note')).toHaveCount(0)
      const keyframes = await closing.evaluate(el => el.getAnimations()
        .flatMap(animation => animation.effect.getKeyframes())
        .map(frame => frame.opacity))
      expect(keyframes).toEqual(['1', '0'])
      await expect(page.locator('.homework-dialog-content')).toBeHidden()
    }
  })
}
