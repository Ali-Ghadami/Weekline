// npm run build && node tests/calendar.mjs   (on a Linux desktop or Xvfb)
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright-core'

const profile = await mkdtemp(join(tmpdir(), 'weekline-calendar-'))
const project = fileURLToPath(new URL('../', import.meta.url))
const packaged = process.env.WEEKLINE_EXE || process.env.WEEKLINE_EXECUTABLE
const executablePath = packaged ? resolve(packaged) : createRequire(import.meta.url)('electron')
const args = packaged ? [] : [project]
if (process.env.CI || process.env.WEEKLINE_TEST_NO_SANDBOX) args.unshift('--no-sandbox')
let app
try {
  app = await electron.launch({
    executablePath,
    args,
    cwd: project,
    env: { ...process.env, WEEKLINE_DATA_DIR: profile },
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  const snapshot = () => page.evaluate(() => window.weekline.snapshot())
  const cell = (day, start) => page.locator(`[data-cell="${day}-${start}"]`)
  const card = page.locator('.cal-block').filter({ hasText: 'User interviews' })
  const edit = card.locator('.cal-edit')
  const dialog = (name) => page.getByRole('dialog', { name })
  const closeDialog = async (name) => {
    await dialog(name).waitFor()
    await page.keyboard.press('Escape')
    await dialog(name).waitFor({ state: 'hidden' })
  }
  await page.getByText('Load an example week').click()
  await edit.waitFor()
  const initial = await snapshot()
  const original = initial.sessions.find((s) => s.title === 'User interviews')
  const saved = async () => (await snapshot()).sessions.find((s) => s.id === original.id)
  assert.equal(await page.locator('.cal-day').count(), 7)
  assert.equal(await page.locator('.cal-slot').count(), 7 * 19 * 2)
  await edit.click()
  await closeDialog('Edit session')
  await cell(1, 600).focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowRight')
  assert.equal(await page.locator(':focus').getAttribute('data-cell'), '2-630')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Enter')
  await closeDialog('Add session')

  // Use real HTML drag events. Booking another practice never changes the mission.
  await page.locator('.mission').filter({ hasText: 'Map insights' }).first().dragTo(cell(0, 540))
  await page
    .locator('.cal-day')
    .first()
    .locator('.cal-block')
    .filter({ hasText: 'Map insights' })
    .waitFor()
  const booked = await snapshot()
  const added = booked.sessions.find((s) => !initial.sessions.some((i) => i.id === s.id))
  assert.equal(added.date, initial.start)
  assert.deepEqual([added.start, added.end, added.completedAt], [540, 600, null])
  assert.deepEqual(booked.activities, initial.activities)

  // Each drag uses measured columns and slot height, independent of display scaling.
  const source = await cell(0, 600).boundingBox()
  const destination = await cell(4, 630).boundingBox()
  const shift = destination.x - source.x
  const step = source.height
  const drag = async (target, dx, dy, cancel = false) => {
    const rect = await target.boundingBox()
    const x = rect.x + rect.width / 2,
      y = rect.y + rect.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 10 })
    await page.locator('.cal-preview').waitFor()
    if (cancel) await page.keyboard.press('Escape')
    await page.mouse.up()
    await page.locator('.cal-preview').waitFor({ state: 'hidden' })
    assert.equal(await page.getByRole('dialog').count(), 0)
  }
  async function checkTimes(start, end) {
    await page
      .locator('.cal-day')
      .nth(4)
      .locator('.cal-edit[aria-label*="User interviews"]')
      .filter({
        hasText: [start, end]
          .map(
            (n) => String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0'),
          )
          .join(' – '),
      })
      .waitFor()
    const s = await saved()
    assert.deepEqual([s.start, s.end, s.completedAt], [start, end, original.completedAt])
  }
  await drag(edit, shift, step, true)
  assert.deepEqual(await saved(), original)
  await drag(edit, shift, step)
  await checkTimes(630, 720)
  await drag(card.locator('[data-edge=end]'), 0, -step)
  await checkTimes(630, 690)
  await drag(card.locator('[data-edge=start]'), 0, -step)
  await checkTimes(600, 690)

  // Moving into the 08:30–10:00 block must leave the prior transaction intact.
  await drag(edit, 0, -2 * step)
  await page
    .getByRole('alert')
    .filter({ hasText: /overlap/i })
    .waitFor()
  await checkTimes(600, 690)
  const check = card.locator('.cal-check')
  await check.click()
  await card.locator(`.cal-check[aria-pressed="${!original.completedAt}"]`).waitFor()
  assert.equal(!!(await saved()).completedAt, !original.completedAt)
  assert.deepEqual((await snapshot()).activities, initial.activities)
  // The example can start on any day of the week. Ensure we transfer a completed booking.
  if (original.completedAt) {
    await check.click()
    await card.locator('.cal-check[aria-pressed=true]').waitFor()
  }
  const completed = await saved()
  const credits = (state) => state.weekly.find((w) => w.activityId === completed.activityId).completed
  const before = credits(await snapshot())
  await edit.click()
  const editor = dialog('Edit session')
  const confirm = dialog('Move completed session?')
  await editor.locator('input[type=date]').fill(initial.end)
  await editor.getByRole('button', { name: 'Save changes' }).click()
  await confirm.getByRole('button', { name: 'Cancel' }).click()
  assert.deepEqual(await saved(), completed)
  await editor.getByRole('button', { name: 'Save changes' }).click()
  await confirm.getByRole('button', { name: 'Move session' }).click()
  await editor.waitFor({ state: 'hidden' })
  await page.locator('.cal-day').first().locator('.cal-edit[aria-label*="User interviews"]').waitFor()
  const next = await page.evaluate((date) => window.weekline.snapshot(date), initial.end)
  assert.equal(credits(next), 1)
  assert.equal(credits(await snapshot()), before - 1)
  assert.equal(await saved(), undefined)
  assert.equal(next.sessions.find((s) => s.id === completed.id).completedAt, completed.completedAt)
  assert.deepEqual(errors, [])
  console.log(
    'Passed calendar input, scheduling, movement, resizing, cancellation, overlap, completion and cross-week transfer.',
  )
} finally {
  await app?.close()
  await rm(profile, { recursive: true, force: true })
}
