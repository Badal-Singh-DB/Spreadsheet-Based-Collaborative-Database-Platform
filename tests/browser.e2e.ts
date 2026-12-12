import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { chromium } from 'playwright-core'
import type { Browser } from 'playwright-core'
import { createHttp, DEMO_EMAIL, DEMO_PASSWORD, passwordHash } from '../server/http.ts'
import { openStore } from '../server/store.ts'
import { serveFrontend } from '../server/static.ts'

let browser: Browser
let server: ReturnType<typeof createHttp>
let store: Awaited<ReturnType<typeof openStore>>
let origin: string
const projectName = 'Portfolio QA record'

before(async () => {
  store = await openStore({ demo: true })
  await store.addMember({ role: 'owner', email: DEMO_EMAIL, name: 'Maya Chen' }, await passwordHash(DEMO_PASSWORD))
  server = createHttp(store, { demo: true, frontend: await serveFrontend() })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  origin = 'http://127.0.0.1:' + address.port
  const local = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || (process.platform === 'win32' && existsSync(local) ? local : undefined),
    headless: true,
  })
})

after(async () => {
  await browser?.close()
  if (server) await new Promise<void>(resolve => server.close(() => resolve()))
  await store?.close()
})

test('AC1 AC2 AC3 AC5 browser edits, cross-session sync, relations, graph, filter and export', { timeout: 35_000 }, async () => {
  const first = await browser.newPage({ viewport: { width: 1440, height: 960 } })
  first.setDefaultTimeout(6500)
  const errors: string[] = []
  first.on('pageerror', error => errors.push(error.message))
  first.on('console', msg => { if (msg.type() === 'error' && /content security policy|failed to decode|OTS parsing/i.test(msg.text())) errors.push(msg.text()) })
  const second = await browser.newPage()
  second.setDefaultTimeout(6500)
  try {
    const navigation = await first.goto(origin)
    assert.match(navigation?.headers()['content-security-policy'] ?? '', /frame-ancestors 'none'/)
    await first.getByRole('heading', { name: 'Projects' }).waitFor()
    await first.getByRole('button', { name: 'Brand identity refresh', exact: true }).waitFor()
    await first.evaluate(() => document.fonts.ready.then(() => null))
    assert.equal(await first.evaluate(() => document.fonts.check('800 38px Manrope')), true)
    if (process.env.LEDGER_SCREENSHOT_PATH) await first.screenshot({ path: process.env.LEDGER_SCREENSHOT_PATH })

    await second.goto(origin)
    await second.getByRole('button', { name: 'Brand identity refresh', exact: true }).waitFor()
    await first.getByRole('button', { name: 'New record', exact: true }).first().click()
    const dialog = first.getByRole('dialog')
    await dialog.getByRole('textbox', { name: 'Project name' }).fill(projectName)
    await dialog.getByLabel('Status').selectOption('Planned')
    await dialog.getByLabel('Client', { exact: true }).selectOption('kin')
    await dialog.getByLabel('Budget').fill('200')
    await dialog.getByRole('button', { name: 'Add record', exact: true }).click()
    await first.getByRole('button', { name: projectName, exact: true }).waitFor()
    await second.getByRole('button', { name: projectName, exact: true }).waitFor()
    const row = first.getByRole('row').filter({ hasText: projectName })
    await row.getByRole('button', { name: '$200', exact: true }).dblclick()
    await row.getByRole('spinbutton', { name: 'Budget' }).fill('300')
    await row.getByRole('spinbutton', { name: 'Budget' }).press('Enter')
    await row.getByRole('button', { name: '$30', exact: true }).waitFor()
    await row.getByRole('button', { name: /Open record/ }).click()
    await dialog.getByRole('button', { name: 'Kin Systems' }).click()
    await dialog.getByRole('heading', { name: 'Kin Systems' }).waitFor()
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await first.getByRole('button', { name: 'Formulas', exact: true }).click()
    await first.getByRole('heading', { name: 'Dependency graph' }).waitFor()
    assert.match(await first.locator('.graph-content').innerText(), /Budget[\s\S]*Service fee/)
    await first.getByRole('button', { name: 'Projects', exact: true }).click()
    await first.getByRole('button', { name: 'Filter', exact: true }).click()
    await first.getByLabel('Filter column').selectOption('status')
    await first.getByLabel('Filter value').selectOption('Completed')
    assert.equal(await first.getByRole('row').filter({ hasText: projectName }).count(), 0)
    const download = first.waitForEvent('download')
    await first.getByRole('button', { name: 'Export visible records to CSV' }).click()
    assert.equal((await download).suggestedFilename(), 'projects.csv')
    assert.deepEqual(errors, [])
  } finally { await Promise.all([first.close(), second.close()]) }
})

test('AC7 uses an in-grid scrollbar and operable navigation on mobile', { timeout: 15_000 }, async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  try {
    await page.goto(origin)
    await page.getByRole('button', { name: 'Brand identity refresh', exact: true }).waitFor()
    const metrics = await page.evaluate(() => {
      const grid = document.querySelector('.grid-scroll')!
      return { body: document.documentElement.scrollWidth, viewport: window.innerWidth, grid: grid.clientWidth, gridInner: grid.scrollWidth }
    })
    assert.equal(metrics.body, metrics.viewport)
    assert.ok(metrics.gridInner > metrics.grid)
    await page.getByRole('button', { name: 'Open navigation' }).tap()
    await page.getByRole('button', { name: 'Relationships', exact: true }).tap()
    await page.getByRole('heading', { name: 'Linked tables' }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Open navigation' }).isVisible(), true)
  } finally { await page.close() }
})


test('AC5 preserves a teammate edit when an older draft is submitted after background sync', { timeout: 24_000 }, async () => {
  const first = await browser.newPage()
  const second = await browser.newPage()
  first.setDefaultTimeout(7000)
  second.setDefaultTimeout(7000)
  try {
    await Promise.all([first.goto(origin), second.goto(origin)])
    const source = first.getByRole('row').filter({ hasText: 'Partner onboarding' })
    const rival = second.getByRole('row').filter({ hasText: 'Partner onboarding' })
    await source.getByRole('button', { name: '$18,000', exact: true }).dblclick()
    await source.getByRole('spinbutton', { name: 'Budget' }).fill('1200')
    await rival.getByRole('button', { name: '$18,000', exact: true }).dblclick()
    await rival.getByRole('spinbutton', { name: 'Budget' }).fill('2100')
    await rival.getByRole('spinbutton', { name: 'Budget' }).press('Enter')
    await source.getByRole('button', { name: '$210', exact: true }).waitFor()
    await source.getByRole('spinbutton', { name: 'Budget' }).press('Enter')
    await first.getByRole('alert').filter({ hasText: 'A teammate changed this workspace' }).waitFor()
    assert.equal(await source.getByRole('spinbutton', { name: 'Budget' }).inputValue(), '1200')
    assert.equal(await rival.getByRole('button', { name: '$2,100', exact: true }).count(), 1)
    await source.getByRole('button', { name: 'Cancel cell edit' }).click()
    await source.getByRole('button', { name: '$2,100', exact: true }).waitFor()
  } finally { await Promise.all([first.close(), second.close()]) }
})
