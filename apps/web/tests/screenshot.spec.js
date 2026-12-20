import { test, expect } from '@playwright/test'

test.use({ viewport: { width: 390, height: 740 }, permissions: ['clipboard-read', 'clipboard-write'] })

test('截图按钮组合两个图标，复制成功后在按钮下预览截图', async ({ page }) => {
  await page.clock.install({ time: new Date(2026, 0, 14, 12) })
  await page.goto('/classworks/')
  await page.evaluate(async () => {
    const { default: storage } = await import('/classworks/src/utils/dataProvider.js')
    const { shiftDateString, toDateString } = await import('/classworks/src/utils/date.js')
    const today = toDateString(new Date())
    for (const [date, content] of [[today, '截图验证作业'], [shiftDateString(today, -1), '昨天的截图验证']]) {
      await storage.saveData(`classworks-data-${date}`, { homework: { 数学: { content } } })
    }
  })
  await page.reload()
  await expect(page.locator('.hw-line').filter({ hasText: '截图验证作业' }).first()).toBeVisible()
  const button = page.getByRole('button', { name: '截图并复制到剪贴板（Ctrl+C）' })
  await expect(button.locator('svg path')).toHaveCount(2)
  await expect(button.locator('.screenshot-button__frame')).toHaveCSS('opacity', '0.7')
  const glyph = await button.evaluate(el => {
    const frame = el.querySelector('.screenshot-button__frame')
    const camera = el.querySelector('.screenshot-button__camera')
    const { x, y, width, height } = frame.getBBox()
    const frameMatrix = frame.getScreenCTM()
    const start = new DOMPoint(x, y).matrixTransform(frameMatrix)
    const end = new DOMPoint(x + width, y + height).matrixTransform(frameMatrix)
    const cameraBox = camera.getBBox()
    const lens = new DOMPoint(cameraBox.x + cameraBox.width / 2, 16).matrixTransform(camera.getScreenCTM())
    const button = el.getBoundingClientRect()
    return {
      width: end.x - start.x,
      height: end.y - start.y,
      lensOffsetX: lens.x - (start.x + end.x) / 2,
      lensOffsetY: lens.y - (start.y + end.y) / 2,
      buttonOffsetX: lens.x - (button.left + button.width / 2),
      buttonOffsetY: lens.y - (button.top + button.height / 2),
    }
  })
  expect(glyph.width).toBeCloseTo(24)
  expect(glyph.height).toBeCloseTo(24)
  expect(glyph.lensOffsetX).toBeCloseTo(0)
  expect(glyph.lensOffsetY).toBeCloseTo(0)
  expect(glyph.buttonOffsetX).toBeCloseTo(0)
  expect(glyph.buttonOffsetY).toBeCloseTo(0)
  await button.click()

  const preview = page.locator('.screenshot-preview')
  const image = preview.getByRole('img', { name: '作业截图预览' })
  await expect(preview.getByRole('status')).toHaveText('已复制到剪贴板')
  await expect(page.getByText('已截图', { exact: true })).toBeVisible()
  await expect.poll(() => image.evaluate(el => el.naturalWidth)).toBeGreaterThan(0)
  expect(await image.evaluate(el => el.dispatchEvent(new MouseEvent('contextmenu', {
    bubbles: true, cancelable: true,
  })))).toBe(true)
  expect(await image.evaluate(el => el.parentElement.previousElementSibling.textContent.trim())).toBe('已复制到剪贴板')
  await expect(preview.getByRole('status')).toHaveCSS('justify-content', 'center')
  await expect(preview.getByRole('status').locator('svg path')).toHaveCount(1)
  const dimensions = await image.evaluate(el => [el.naturalWidth, el.naturalHeight])
  const clipboardDimensions = await page.evaluate(async () => {
    const items = await navigator.clipboard.read()
    const bitmap = await createImageBitmap(await items[0].getType('image/png'))
    try {
      return [bitmap.width, bitmap.height]
    } finally {
      bitmap.close()
    }
  })
  expect(clipboardDimensions).toEqual(dimensions)

  const [buttonBox, previewBox] = await Promise.all([button.boundingBox(), preview.boundingBox()])
  expect(previewBox.y).toBeGreaterThan(buttonBox.y + buttonBox.height)
  expect(previewBox.x).toBeGreaterThanOrEqual(0)
  expect(previewBox.x + previewBox.width).toBeLessThanOrEqual(390)
  await expect.poll(() => preview.evaluate(el => {
    const rect = el.getBoundingClientRect()
    const trigger = document.getElementById('board-screenshot').getBoundingClientRect()
    const arrow = parseFloat(getComputedStyle(el, '::before').left)
    return Math.abs(rect.left + arrow - trigger.left - trigger.width / 2)
  })).toBeLessThanOrEqual(2)
  await page.keyboard.press('Escape')
  await expect(preview).toBeHidden()

  await page.keyboard.press('Control+c')
  await expect(preview.getByRole('status')).toBeVisible()
  await page.clock.fastForward(1200)
  await image.dispatchEvent('pointermove')
  await page.clock.fastForward(1200)
  await expect(preview).toBeVisible()
  await page.clock.fastForward(900)
  await expect(preview).toBeHidden()
  await expect(page.getByText('已截图', { exact: true })).toBeVisible()

  await page.getByTitle('查看昨天').click()
  const today = page.getByRole('button', { name: '回到今天' })
  await expect(today.getByText('回到今天')).toBeVisible()
  await button.click()
  const downloadLink = preview.getByRole('link', { name: '下载 1月13日的作业.png' })
  const [download] = await Promise.all([page.waitForEvent('download'), downloadLink.click()])
  expect(download.suggestedFilename()).toBe('1月13日的作业.png')
  expect(await download.failure()).toBeNull()
  await expect(page.getByText('已截图', { exact: true })).toBeVisible()
  await today.click()
  await expect(today).toBeHidden()
  await expect(page.getByText('已截图', { exact: true })).toHaveCount(0)

  await page.evaluate(() => {
    navigator.clipboard.write = async () => { throw new DOMException('权限不足', 'NotAllowedError') }
  })
  await button.click()
  await expect(preview.getByRole('status')).toHaveText('复制失败，浏览器不允许写入剪贴板，请检查权限后重试')
  await expect(image).toBeVisible()

  await page.evaluate(() => {
    HTMLCanvasElement.prototype.toBlob = callback => callback(null)
  })
  await button.click()
  await expect(preview.getByRole('status')).toHaveText('截图失败，生成图片失败')
  await expect(image).toHaveCount(0)
})
