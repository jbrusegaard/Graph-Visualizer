import { expect, test, type Page } from '@playwright/test'

async function connect(page: Page) {
  await page.goto('/')
  await page.getByLabel('Server URL').fill('ws://127.0.0.1:18182/gremlin')
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.locator('.sidebar').getByRole('button', { name: /gvperson/ })).toBeVisible()
}

async function runScript(page: Page, script: string) {
  const editor = page.locator('.cm-content')
  await editor.click()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.type(script)
  await page.getByRole('button', { name: 'Run' }).click()
}

test('lands on the query workspace, shows graph by default and keeps the editor in table view', async ({ page }) => {
  await connect(page)
  await expect(page.locator('.landing')).toContainText('Write a Gremlin query above')
  await page.locator('.landing').getByRole('button', { name: 'Sample vertices' }).click()
  await expect(page.locator('.graph .legend')).toContainText('7 nodes')
  await expect(page.locator('.graph .legend')).toContainText('gvperson')
  await page.getByRole('button', { name: 'Table', exact: true }).click()
  await expect(page.locator('.result-table tbody tr')).toHaveCount(7)
  await expect(page.locator('.cm-content')).toBeVisible()
  await runScript(page, "g.V().hasLabel('gvperson').count()")
  await expect(page.locator('.result-table')).toContainText('3')
})

test('non-graphable results fall back to table, errors reset to landing, and history/options work', async ({ page }) => {
  await connect(page)
  await page.locator('.landing').getByRole('button', { name: 'Count vertices' }).click()
  await expect(page.locator('.graph-note')).toContainText('No vertices or edges in this result')
  await expect(page.getByRole('button', { name: 'Graph', exact: true })).toBeDisabled()
  await expect(page.locator('.result-table')).toContainText('7')

  await runScript(page, 'g.V().nope()')
  await expect(page.locator('.console-error')).toContainText('nope')
  await expect(page.locator('.landing')).toBeVisible()

  await page.getByRole('button', { name: /Options/ }).click()
  await page.getByLabel('Max results').fill('2')
  await runScript(page, "g.V().hasLabel('gvperson')")
  await expect(page.locator('.truncated')).toBeVisible()
  await page.getByRole('button', { name: 'Table', exact: true }).click()
  await expect(page.locator('.result-table tbody tr')).toHaveCount(2)
  await page.getByRole('button', { name: 'Raw JSON', exact: true }).click()
  await expect(page.locator('.raw')).toContainText('"type": "vertex"')

  await page.getByRole('button', { name: /History/ }).click()
  await expect(page.locator('.history-popover')).toContainText("g.V().hasLabel('gvperson')")
  await expect(page.locator('.history-popover')).toContainText('g.V().nope()')
  await page.locator('.history-item', { hasText: 'g.V().nope()' }).click()
  await expect(page.locator('.cm-content')).toContainText('g.V().nope()')
})

test('sidebar label browse keeps graph/table, search, pager and detail navigation', async ({ page }) => {
  await connect(page)
  await page.locator('.sidebar').getByRole('button', { name: /gvperson/ }).click()
  await expect(page.locator('.graph .legend')).toContainText('3 nodes')
  await page.getByRole('button', { name: 'Table', exact: true }).click()
  const rows = page.locator('.element-table tbody tr')
  await expect(rows).toHaveCount(3)
  await page.getByLabel('Search elements').fill('Ali')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(rows).toHaveCount(1)
  await expect(page.locator('.element-table')).toContainText('Alice')
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect(rows).toHaveCount(3)
  await rows.filter({ hasText: 'Alice' }).click()
  const detail = page.locator('.detail')
  await expect(detail.locator('.detail-id')).toHaveText('alice')
  await expect(detail).toContainText('alpha')
  await expect(detail).toContainText('beta')
  await detail.getByRole('button', { name: 'Bob' }).first().click()
  await expect(detail.locator('.detail-id')).toHaveText('bob')
  await page.getByRole('button', { name: '← Back' }).click()
  await expect(detail.locator('.detail-id')).toHaveText('alice')
})

test('query graph selection syncs with the table and expands neighbors', async ({ page }) => {
  await connect(page)
  await runScript(page, "g.V().hasLabel('gvperson')")
  await expect(page.locator('.graph .legend')).toContainText('3 nodes')
  await page.waitForFunction(() => {
    const host = document.querySelector('.graph-canvas') as any
    return host && host.__cy && host.__cy.nodes().length === 3
  })
  const edgeCount = await page.evaluate(() => {
    const host = document.querySelector('.graph-canvas') as any
    return host.__cy.edges().length
  })
  expect(edgeCount).toBe(2)

  const pos = await page.evaluate(() => {
    const host = document.querySelector('.graph-canvas') as any
    const rect = host.getBoundingClientRect()
    const p = host.__cy.getElementById('string:alice').renderedPosition()
    return { x: rect.left + p.x, y: rect.top + p.y }
  })
  await page.mouse.click(pos.x, pos.y)
  await expect(page.locator('.detail .detail-id')).toHaveText('alice')

  await page.getByRole('button', { name: 'Expand' }).click()
  await expect(page.locator('.graph .legend')).toContainText('4 nodes')
  await expect(page.locator('.graph .legend')).toContainText('gvproject')

  await page.getByRole('button', { name: 'Table', exact: true }).click()
  await expect(page.locator('.result-table tbody tr.selected')).toContainText('alice')
  await page.locator('.result-table tbody tr').filter({ hasText: 'bob' }).first().click()
  await expect(page.locator('.detail .detail-id')).toHaveText('bob')
  await page.getByRole('button', { name: 'Graph', exact: true }).click()
  await expect(page.locator('.graph .legend')).toContainText('4 nodes')
  const bobSelected = await page.evaluate(() => {
    const host = document.querySelector('.graph-canvas') as any
    return host.__cy.getElementById('string:bob').selected()
  })
  expect(bobSelected).toBe(true)
})
