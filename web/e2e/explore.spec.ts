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

test('selecting a label from the Console tab loads it in Explore', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Server URL').fill('ws://127.0.0.1:18182/gremlin')
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByRole('button', { name: /gvperson/ })).toBeVisible()

  await page.getByRole('button', { name: 'Console' }).click()
  await page.getByRole('button', { name: /gvproject/ }).click()
  await page.getByRole('button', { name: 'Explore' }).click()

  const table = page.locator('.element-table')
  await expect(table).toContainText('Apollo')
  await expect(table).toContainText('Borealis')
})

test('graph view plots a page, expands a node and selects nodes', async ({ page }) => {
  await page.goto('/')
  await page.getByLabel('Server URL').fill('ws://127.0.0.1:18182/gremlin')
  await page.getByRole('button', { name: 'Connect' }).click()
  await page.getByRole('button', { name: /gvperson/ }).click()
  const rows = page.locator('.element-table tbody tr')
  await expect(rows).toHaveCount(3)
  // Select Alice in the table so the graph starts with her selected.
  await rows.filter({ hasText: 'Alice' }).click()
  await expect(page.locator('.detail-id')).toHaveText('alice')

  await page.getByRole('button', { name: 'Graph' }).click()
  const legend = page.locator('.graph .legend')
  await expect(legend).toContainText('gvperson')
  await expect(legend).toContainText('3 nodes')

  // Expand Alice: adds Apollo (project) via gvcreated.
  await page.getByRole('button', { name: 'Expand' }).click()
  await expect(legend).toContainText('4 nodes')
  await expect(legend).toContainText('gvproject')

  // Click the Apollo node on the canvas; its detail opens.
  await page.waitForFunction(() => {
    const host = document.querySelector('.graph-canvas') as any
    return host && host.__cy && host.__cy.nodes().length === 4
  })
  const pos = await page.evaluate(() => {
    const host = document.querySelector('.graph-canvas') as any
    const rect = host.getBoundingClientRect()
    const p = host.__cy.getElementById('string:p1').renderedPosition()
    return { x: rect.left + p.x, y: rect.top + p.y }
  })
  await page.mouse.click(pos.x, pos.y)
  await expect(page.locator('.detail-id')).toHaveText('p1')
})
