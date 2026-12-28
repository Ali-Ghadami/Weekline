import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fit, readPreferences, replaceFile, startupEntry } from '../src/desktop/preferences'

test('restore windows on displays with negative coordinates and taskbar insets', () => {
  const area = { x: -1400, y: 32, width: 1400, height: 960 }
  assert.deepEqual(fit('main', area), { x: -1365, y: 80, width: 1330, height: 865 })
  assert.deepEqual(fit('expanded', area), { x: -370, y: 56, width: 370, height: 675 })
  assert.deepEqual(fit('compact', area, { x: 2100, y: -1000, width: 10, height: 220 }), {
    x: -300,
    y: 32,
    width: 300,
    height: 220,
  })
  assert.deepEqual(fit('main', area, { x: 0, y: 0, width: 2000, height: 1450 }), area)
})

test('a wider monitor preserves the docked side but leaves free positions alone', () => {
  const area = { x: 200, y: 0, width: 1600, height: 920 }
  const saved = { x: 750, y: 150, width: 360, height: 400 }
  assert.deepEqual(fit('compact', area, saved), saved)
  assert.equal(fit('compact', area, { ...saved, dock: 'right' }).x, 1440)
  assert.equal(fit('compact', area, { ...saved, dock: 'left' }).x, 200)
})

test('login entry quotes paths, escapes field codes and refuses control characters', () => {
  const entry = startupEntry(['/opt/Weekline 100%/weekline', '--widget'])
  assert.match(entry, /^Exec="\/opt\/Weekline 100%%\/weekline" "--widget"$/m)
  assert.equal(startupEntry(['/bin/$foo"']).split('\n')[3], 'Exec="/bin/\\\\$foo\\\\""')
  assert.throws(() => startupEntry(['evil\nExec=bad']))
})

test('bad preference fields cannot hide the app or restore invalid bounds', (t) => {
  const profile = mkdtempSync(join(tmpdir(), 'weekline-settings-'))
  t.after(() => rmSync(profile, { recursive: true, force: true }))
  const path = join(profile, 'windows.json')
  const defaults = readPreferences(path)
  assert.equal(defaults.widget, false)
  assert.equal(defaults.pinned, true)
  replaceFile(
    path,
    JSON.stringify({
      widget: 'true',
      tray: 0,
      pinned: false,
      windows: {
        main: { x: 5, y: 9, width: 'bad' },
        compact: { display: 1, width: 310, height: 480, x: 100, y: 5, dock: 'left' },
      },
    }),
  )
  const saved = readPreferences(path)
  assert.equal(saved.widget, false)
  assert.equal(saved.tray, true)
  assert.equal(saved.pinned, false)
  assert.equal(saved.windows.main, undefined)
  assert.equal(saved.windows.compact?.dock, 'left')
  replaceFile(path, JSON.stringify(defaults))
  assert.deepEqual(readPreferences(path), defaults)
})
