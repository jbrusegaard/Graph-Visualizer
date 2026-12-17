import { expect, test } from '@playwright/test'

async function openConsole(page: import('@playwright/test').Page) {
  await page.goto('/')
  await page.getByLabel('Server URL').fill('ws://127.0.0.1:18182/gremlin')
  await page.getByRole('button', { name: 'Connect' }).click()
  await expect(page.getByRole('button', { name: /gvperson/ })).toBeVisible()
  await page.getByRole('button', { name: 'Console' }).click()
}

test('console autocomplete suggests steps and schema values with return hints', async ({ page }) => {
  await openConsole(page)
  const editor = page.locator('.cm-content')
  const popup = page.locator('.cm-tooltip-autocomplete')

  await editor.click()
  await page.keyboard.type('g.V().ou')
  await expect(popup).toBeVisible()
  await expect(popup).toContainText('out')
  await expect(page.locator('.cm-completionDetail').first()).toContainText('Vertex')
  await expect(page.locator('.cm-completionInfo')).toContainText('out(...labels)')
  await expect(page.locator('.cm-completionInfo')).toContainText('outgoing edges')

  await page.keyboard.press('Enter')
  await expect(editor).toContainText('out()')

  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.type("g.V().hasLabel('gvper")
  await expect(popup).toBeVisible()
  await expect(popup).toContainText('gvperson')
  await page.keyboard.press('Enter')
  await expect(editor).toContainText("hasLabel('gvperson")

  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.type("g.V().hasLabel('gvperson')")
  await page.keyboard.press('Escape')
  await expect(page.locator('.cm-gremlin-hint')).toHaveText('→ Vertex')

  await page.keyboard.type('.count()')
  await page.keyboard.press('Escape')
  await expect(page.locator('.cm-gremlin-hint')).toHaveText('→ Number')
})
