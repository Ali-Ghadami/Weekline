// Run after building with a real display or Xvfb. Set WEEKLINE_EXE to test an installed build.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { _electron } from 'playwright-core'

const packaged = process.env.WEEKLINE_EXE
const executablePath = packaged ? resolve(packaged) : createRequire(import.meta.url)('electron')
const args = packaged ? [] : [resolve(import.meta.dirname, '..')]
const profile = await mkdtemp(join(tmpdir(), 'weekline-shell-'))
const login = join(profile, 'autostart', 'weekline.desktop')
const env = { ...process.env, WEEKLINE_DATA_DIR: profile }
let app

async function launch(extra = []) {
  app = await _electron.launch({ executablePath, args: [...args, ...extra], env, timeout: 45000 })
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile)
  const page = await app.firstWindow()
  await page.waitForFunction(() => !!window.weekline)
  await page.evaluate(() => window.weekline.snapshot())
  return (action) => page.evaluate((action) => window.weekline.shell(action), action)
}

async function checkWindows(description, ready) {
  const end = Date.now() + 12000
  do {
    const status = await app.evaluate(({ BrowserWindow, screen }) => {
      const windows = BrowserWindow.getAllWindows()
      const widget = windows.find((win) => win.webContents.getURL().endsWith('?widget=1'))
      const main = windows.find((win) => win.webContents.getURL().endsWith('/index.html'))
      const bounds = widget?.getBounds()
      return {
        count: windows.length,
        main: main?.isVisible(),
        widget: widget?.isVisible(),
        pinned: widget?.isAlwaysOnTop(),
        bounds,
        area: bounds && screen.getDisplayMatching(bounds).workArea,
      }
    })
    if (ready(status)) return status
    if (Date.now() >= end) assert.fail(description + ' — ' + JSON.stringify(status))
    await delay(100)
  } while (true)
}

try {
  const shell = await launch()
  await checkWindows('Main-only launch', (s) => s.count === 1 && s.main)
  await assert.rejects(shell('unknown'), /Unknown window action/)
  const flags = app.process().spawnargs.includes('--no-sandbox') ? ['--no-sandbox'] : []
  await promisify(execFile)(executablePath, [...flags, ...args, '--widget'], { env, timeout: 30000 })
  const expanded = await checkWindows(
    'Second launch should notify the first instance',
    (s) => s.count === 2 && s.widget && s.pinned,
  )
  assert.equal((await shell()).widget, true)

  const widget = app.windows().find((page) => page.url().endsWith('?widget=1'))
  const planner = app.windows().find((page) => page.url().endsWith('/index.html'))
  await widget.evaluate(() => {
    window.weekline.subscribe(async () => {
      window.observedRevision = (await window.weekline.snapshot()).revision
    })
  })
  const revision = await planner.evaluate(async () => {
    await window.weekline.execute({
      requestId: crypto.randomUUID(),
      type: 'create',
      kind: 'activity',
      fields: { title: 'Shell check', description: '', color: '#887766', target: 2 },
    })
    return (await window.weekline.snapshot()).revision
  })
  await widget.waitForFunction((expected) => window.observedRevision === expected, revision)

  await shell('togglePin')
  await shell('dockRight')
  await shell('toggleCompact')
  await checkWindows(
    'Compact mode should keep the right edge aligned',
    (s) =>
      !s.pinned &&
      s.bounds.height < expanded.bounds.height &&
      s.bounds.x + s.bounds.width === s.area.x + s.area.width,
  )
  await shell('dockLeft')
  await checkWindows('Left dock', (s) => s.bounds.x === s.area.x)
  await shell('toggleStartup')
  assert.doesNotMatch(await readFile(login, 'utf8'), /--widget/)
  await shell('toggleStartupWidget')
  assert.match(await readFile(login, 'utf8'), /^Exec=.*"--widget"$/m)

  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.close()))
  await checkWindows('Closing to tray', (s) => !s.main && !s.widget && s.count === 2)
  await shell('openWidget')
  await checkWindows('Show only widget', (s) => !s.main && s.widget)
  await app.close()
  app = undefined

  const widgetShell = await launch(['--widget'])
  await checkWindows(
    'Restore only the widget in its saved position',
    (s) => s.count === 1 && s.widget && !s.pinned && s.bounds.x === s.area.x,
  )
  assert.equal(
    await app.windows()[0].evaluate(async () => (await window.weekline.snapshot()).revision),
    revision,
  )
  assert.equal((await widgetShell()).compact, true)
  assert.equal((await widgetShell()).startupWidget, true)
  await widgetShell('toggleStartup')
  await assert.rejects(readFile(login), { code: 'ENOENT' })
  await widgetShell('openMain')
  await checkWindows('Reopen from widget', (s) => s.main && s.widget)
  await widgetShell('hideWidget')
  await checkWindows('Hide widget', (s) => s.main && !s.widget)
  assert.equal((await widgetShell('toggleTray')).tray, false)
  const exited = app.waitForEvent('close', { timeout: 15000 })
  await app.evaluate(({ BrowserWindow }) => {
    setTimeout(
      () =>
        BrowserWindow.getAllWindows()
          .find((w) => w.isVisible())
          .close(),
      50,
    )
  })
  await exited
  app = undefined
  console.log('Shell checks passed for', executablePath)
} finally {
  await app?.close()
  await rm(profile, { recursive: true, force: true })
}
