import { test, expect } from '@playwright/test'

test.use({ hasTouch: true, viewport: { width: 859, height: 950 } })

async function openStack(page, tomorrowLines = 35) {
  await page.goto('/classworks/')
  await page.evaluate(async tomorrowLines => {
    const { default: db } = await import('/classworks/src/utils/dataProvider.js')
    const { shiftDateString, toDateString } = await import('/classworks/src/utils/date.js')
    const today = toDateString(new Date())
    for (const [offset, heading] of [[-1, '昨天'], [0, '今天'], [1, '明天']]) {
      const lines = offset === 0 ? 2 : offset > 0 ? tomorrowLines : 35
      const homework = Array.from({ length: lines }, (_, i) => `${heading}第${i + 1}题`)
      if (offset === -1) homework.splice(1, 0, '')
      const content = homework.join('\n')
      await db.saveData(`classworks-data-${shiftDateString(today, offset)}`, { homework: { 数学: { content } } })
    }
  }, tomorrowLines)
  await page.reload()
  await page.locator('.grid-item[data-key="数学"] .hw-line').filter({ hasText: /^今天第1题$/ }).tap()
  await expect(page.locator('.hw-day-section--today .cm-content')).toBeFocused()
  await expect(page.locator('.homework-dialog-content')).toHaveCSS('opacity', '1')
  return page.locator('.hw-stack')
}

test('从今天向下滚动先展开滚动区底边，日期标题随后跟正文一起滚出', async ({ page }) => {
  const stack = await openStack(page)
  await stack.hover()
  const position = () => stack.evaluate(el => {
    const label = el.querySelector('.hw-day-section--today .hw-day-label')
    return {
      top: el.scrollTop,
      height: el.clientHeight,
      labelTop: label.getBoundingClientRect().top - el.getBoundingClientRect().top,
      labelAboveButtons: Number(getComputedStyle(label).zIndex) >
        Number(getComputedStyle(el.previousElementSibling).zIndex),
    }
  })
  const initial = await position()
  expect(initial.labelAboveButtons).toBe(true)
  await page.mouse.wheel(0, 40)
  await expect.poll(async () => (await position()).height).toBeGreaterThan(initial.height + 30)
  expect((await position()).top).toBe(initial.top)
  await page.mouse.wheel(0, 600)
  await expect.poll(async () => (await position()).labelTop).toBeLessThan(-40)
})

test('日期导航同时过渡滚动位置和滚动区高度', async ({ page }) => {
  const stack = await openStack(page)
  const initial = await stack.evaluate(el => ({ top: el.scrollTop, height: el.clientHeight }))
  await stack.evaluate(el => {
    const frames = []
    window.navigationFrames = frames
    function sample() {
      frames.push({ top: el.scrollTop, height: el.clientHeight })
      if (frames.length < 120) requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  })
  await page.getByTitle('下一天').click()
  const tomorrow = stack.locator('.hw-day-section').filter({ hasText: '明天的作业' })
  await expect(tomorrow.locator('.cm-content')).toBeFocused()
  const height = await stack.evaluate(el => el.clientHeight)
  expect(height).toBeGreaterThan(initial.height + 20)
  const frames = await page.evaluate(() => window.navigationFrames)
  expect(frames.some(frame => frame.top > initial.top && frame.height > initial.height + 5 &&
    frame.height < height - 5)).toBe(true)
})

test('栈已撑高时滚轮可以往返穿过今天', async ({ page }) => {
  const stack = await openStack(page)
  const top = await stack.evaluate(el => {
    const today = el.querySelector('.hw-day-section--today').offsetTop
    el.scrollTop = today - 450
    return today
  })
  await expect.poll(() => stack.evaluate(el => el.clientHeight)).toBeGreaterThan(350)
  await stack.evaluate((el, top) => { el.scrollTop = top - 45 }, top)
  await stack.hover()
  const offset = () => stack.evaluate((el, top) => el.scrollTop - top, top)
  await page.mouse.wheel(0, 100)
  await expect.poll(offset).toBeGreaterThan(45)
  await page.mouse.wheel(0, -100)
  await expect.poll(offset).toBeLessThan(-35)
  for (let i = 0; i < 20; i++) await page.mouse.wheel(0, 5)
  await expect.poll(offset).toBeGreaterThan(40)
})

test('短作业在今天附近反向滚动时高度逐步变化', async ({ page }) => {
  const stack = await openStack(page, 0)
  await stack.hover()
  await page.mouse.wheel(0, -90)
  const position = () => stack.evaluate(el => ({ top: el.scrollTop, height: el.clientHeight }))
  const today = await stack.locator('.hw-day-section--today').evaluate(el => el.offsetTop)
  await expect.poll(async () => (await position()).top).toBe(today - 90)
  const before = await position()
  await page.mouse.wheel(0, 16)
  await expect.poll(async () => (await position()).top).toBe(before.top + 16)
  const after = await position()
  expect(before.height - after.height).toBeLessThanOrEqual(17)
})

for (const input of ['滚轮', '触屏']) test(`${input}向下滚动时跟随最后一份作业的底边收缩`, async ({ page, context }) => {
  const stack = await openStack(page, 8)
  const remainingHeight = await stack.evaluate(el => {
    const today = el.querySelector('.hw-day-section--today')
    const last = el.lastElementChild
    el.scrollTop = today.offsetTop - 260
    return last.offsetTop + last.offsetHeight - today.offsetTop
  })
  const height = () => stack.evaluate(el => el.clientHeight)
  await expect.poll(height).toBeGreaterThan(remainingHeight)
  if (input === '滚轮') {
    await stack.hover()
    await page.mouse.wheel(0, 225)
  } else {
    const box = await stack.boundingBox()
    const x = Math.round(box.x + box.width / 2)
    const y = Math.floor(box.y + box.height - 16)
    const cdp = await context.newCDPSession(page)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    for (let step = 1; step <= 10; step++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - step * 30 }] })
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  await expect.poll(height).toBeLessThanOrEqual(remainingHeight + 35)
  await expect.poll(() => stack.evaluate(el => {
    const last = el.lastElementChild
    return Math.abs(el.scrollTop + el.clientHeight - last.offsetTop - last.offsetHeight)
  })).toBeLessThanOrEqual(1)
})

for (const lines of [2, 35]) test('一次触屏滑动可以穿过今天的作业，明天行数 ' + lines, async ({ page, context }) => {
  const stack = await openStack(page, lines)
  const todayOffset = await stack.evaluate((el, lines) => {
    const top = el.querySelector('.hw-day-section--today').offsetTop
    el.scrollTop = lines === 2 ? top : top - 45
    return top
  }, lines)
  await expect.poll(() => stack.evaluate(el => el.clientHeight)).toBeGreaterThan(150)
  const box = await stack.boundingBox()
  const x = Math.round(box.x + box.width / 2)
  const y = Math.floor(box.y + box.height - 16)
  const cdp = await context.newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  for (let step = 1; step <= 9; step++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - step * 16 }] })
  }
  if (lines === 2) {
    await expect.poll(() => stack.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThanOrEqual(1)
    expect(await stack.evaluate(el => el.scrollTop)).toBeGreaterThan(todayOffset)
  } else {
    await expect.poll(() => stack.evaluate(el => el.scrollTop)).toBeGreaterThan(todayOffset + 35)
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
})

test('过去作业保留正文内的空行，标题栏的滚轮和滑动都滚动多日区域', async ({ page, context }) => {
  const stack = await openStack(page)
  const title = page.locator('.homework-dialog-content .hw-title')
  const scrollTop = () => stack.evaluate(el => el.scrollTop)
  const initialTop = await scrollTop()
  const pageTop = await page.evaluate(() => window.scrollY)
  const box = await title.boundingBox()
  const x = Math.round(box.x + box.width / 2)
  const y = Math.round(box.y + 4)
  await page.mouse.move(x, y)
  await page.mouse.wheel(0, -120)
  await expect.poll(scrollTop).toBeLessThan(initialTop - 90)
  const beforeSwipe = await scrollTop()
  await stack.evaluate(el => {
    document.addEventListener('touchend', () => {
      el.dataset.scrollAtRelease = el.scrollTop
    }, { once: true })
  })
  const cdp = await context.newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  for (let step = 1; step <= 6; step++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + step * 15 }] })
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  const beforeRelease = Number(await stack.getAttribute('data-scroll-at-release'))
  await expect.poll(scrollTop).toBeLessThan(beforeSwipe - 60)
  await expect.poll(scrollTop).toBeLessThan(beforeRelease - 15)
  expect(await page.evaluate(() => window.scrollY)).toBe(pageTop)

  await stack.evaluate(el => { el.scrollTop = 0 })
  const pastLines = stack.locator('.hw-day-section--past .cm-line')
  await expect(pastLines.nth(0)).toHaveText('昨天第1题')
  await expect(pastLines.nth(1)).toHaveText('')
  await expect(pastLines.nth(2)).toHaveText('昨天第2题')
})

test.describe('移动端缩放', () => {
  test.use({ isMobile: true })

  test('从编辑框内双指捏合可以缩放页面', async ({ page, context }) => {
    const stack = await openStack(page)
    const box = await stack.locator('.hw-day-section--today .cm-content').boundingBox()
    const cdp = await context.newCDPSession(page)
    const initialScale = await page.evaluate(() => window.visualViewport.scale)
    const x = Math.round(box.x + box.width / 2)
    const y = Math.round(box.y + box.height / 2)
    const touchPoints = distance => [{ x: x - distance, y, id: 1 }, { x: x + distance, y, id: 2 }]
    expect(await page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('.cm-content')), { x, y })).toBe(true)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: touchPoints(40) })
    for (let step = 1; step <= 8; step++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: touchPoints(40 + step * 9) })
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect.poll(() => page.evaluate(() => window.visualViewport.scale)).toBeGreaterThan(initialScale + 0.1)
  })
})
