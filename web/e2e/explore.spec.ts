import { expect, test } from '@playwright/test'

test('browse a label, inspect an element and navigate history', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Server URL').fill('ws://127.0.0.1:18182/gremlin')
  await page.getByRole('button', { name: 'Connect' }).click()

  const personRow = page.getByRole('button', { name: /gvperson/ })
  await expect(personRow).toBeVisible()
  await personRow.click()

  const rows = page.locator('.element-table tbody tr')
  await expect(rows).toHaveCount(3)
  const table = page.locator('.element-table')
  await expect(table).toContainText('Alice')
  await expect(table).toContainText('Bob')
  await expect(table).toContainText('Carol')

  // Search narrows the table.
  await page.getByLabel('Search elements').fill('Ali')
  await page.getByRole('button', { name: 'Search' }).click()
  await expect(rows).toHaveCount(1)
  await expect(table).toContainText('Alice')

  // Clear brings the full page back.
  await page.getByRole('button', { name: 'Clear' }).click()
  await expect(rows).toHaveCount(3)

  // Open Alice and check both values of the multi-valued tags property.
  await rows.filter({ hasText: 'Alice' }).click()
  const detail = page.locator('.detail')
  await expect(detail.locator('.detail-id')).toHaveText('alice')
  await expect(detail).toContainText('alpha')
  await expect(detail).toContainText('beta')

  // Follow a neighbor chip to Bob.
  await detail.getByRole('button', { name: 'Bob' }).first().click()
  await expect(detail.locator('.detail-id')).toHaveText('bob')

  // Back returns to Alice.
  await page.getByRole('button', { name: '← Back' }).click()
  await expect(detail.locator('.detail-id')).toHaveText('alice')
})
