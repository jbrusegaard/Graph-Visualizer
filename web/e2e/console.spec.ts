import { expect, test } from '@playwright/test'

test('console runs queries, shows errors, truncation and history', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Server URL').fill('ws://127.0.0.1:18182/gremlin')
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByRole('button', { name: /gvperson/ })).toBeVisible()

  await page.getByRole('button', { name: 'Console' }).click()
  await expect(page.locator('.notice')).toContainText('mutations apply immediately')
  await expect(page.locator('.notice')).toContainText('maxResults only limits what is shown')

  const editor = page.locator('.cm-content')
  await editor.click()
  await page.keyboard.type("g.V().hasLabel('gvperson').count()")
  await page.getByRole('button', { name: 'Run' }).click()
  await expect(page.locator('.result-table')).toContainText('3')

  // Bad script surfaces the server error text.
  await editor.click()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.type('g.V().nope()')
  await page.getByRole('button', { name: 'Run' }).click()
  await expect(page.locator('.console-error')).toContainText('nope')

  // maxResults caps the displayed rows and shows the truncated banner.
  await page.getByLabel('Max results').fill('2')
  await editor.click()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.type("g.V().hasLabel('gvperson')")
  await page.getByRole('button', { name: 'Run' }).click()
  await expect(page.locator('.truncated')).toBeVisible()
  await expect(page.locator('.result-table tbody tr')).toHaveCount(2)

  // History keeps the executed scripts.
  await expect(page.locator('.history')).toContainText("g.V().hasLabel('gvperson').count()")
  await expect(page.locator('.history')).toContainText('g.V().nope()')
})
