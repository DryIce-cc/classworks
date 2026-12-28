import { expect, test } from '@playwright/test'

test('同名科目无法再次添加或重命名，旧存档里的附加科目会合并', async ({ page }) => {
  await page.goto('/classworks/')
  await page.evaluate(async () => {
    const { default: storage } = await import('/classworks/src/utils/dataProvider.js')
    const { SUBJECT_CONFIG_KEY } = await import('/classworks/src/utils/storageKeys.js')
    await storage.saveData(SUBJECT_CONFIG_KEY, [
      { name: '数学', order: 0, extraSubjects: ['竞赛'] },
      { name: ' 数学 ', order: 1, extraSubjects: ['拓展', '竞赛'] },
      { name: '语文', order: 2 },
    ])
  })
  await page.reload()
  await expect(page.locator('.empty-subject-card')).toHaveCount(2)
  await expect(page.locator('.empty-subject-card').filter({ hasText: '数学' })).toHaveCount(1)
  await page.getByTitle('设置').click()
  const subjects = page.locator('.subject-card')
  await expect(subjects).toHaveCount(2)
  await expect(subjects.first().locator('.v-chip')).toHaveText(['竞赛', '拓展'])

  await page.getByRole('button', { name: '添加科目', exact: true }).click()
  const addDialog = page.getByRole('dialog')
  await addDialog.getByRole('textbox', { name: '科目名称' }).fill(' 数学 ')
  await addDialog.getByRole('button', { name: '添加', exact: true }).click()
  await expect(page.getByText('已有同名科目').first()).toBeVisible()
  await expect(addDialog).toBeVisible()
  await expect(subjects).toHaveCount(2)
  await addDialog.getByRole('button', { name: '取消' }).click()

  const rename = subjects.last().locator('.subject-name input')
  await rename.fill('数学')
  await rename.blur()
  await expect(rename).toHaveValue('语文')
  await expect(page.getByText('有未保存的更改')).toHaveCount(0)
})
