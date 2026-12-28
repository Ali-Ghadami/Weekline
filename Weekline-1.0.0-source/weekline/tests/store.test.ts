import assert from 'node:assert/strict'
import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { test, type TestContext } from 'node:test'
import { Store } from '../src/desktop/store'
import { weekAt } from '../src/desktop/weeks'
import { addDays, period, resolveInterval, timeLabel } from '../src/shared/time'
import type { Action, Command, NodeFields, Session, Slot } from '../src/shared/model'
import { progress } from '../src/ui/context'

const monday = '2026-06-01'
const morning = Date.parse('2026-06-01T08:00:00Z')
const root: NodeFields = {
  title: 'Software',
  description: 'Build a web app.',
  target: 5,
  color: '#6543ab',
}
const details = (title: string) => ({ title, description: '' })
function temp(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'weekline-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
function fixture(t: TestContext, path = ':memory:', zone = 'UTC') {
  const time = { now: morning }
  const store = new Store(path, () => time.now, zone)
  t.after(() => store.close())
  const send = (action: Action) => store.execute({ ...action, requestId: randomUUID() })
  const read = (anchor?: string) => store.snapshot(anchor)
  const tree = () => read().activities[0]
  const stage = () => tree().stages[0]
  const mission = () => stage().missions[0]
  send({ type: 'create', kind: 'activity', fields: root })
  send({ type: 'create', kind: 'stage', fields: details('Backend'), parentId: tree().id })
  send({
    type: 'create',
    kind: 'mission',
    fields: { ...details('Study ORM'), priority: 'high', estimate: 60 },
    parentId: stage().id,
  })
  const id = mission().id
  const book = (start: number, end: number, date = monday) =>
    send({ type: 'schedule', missionId: id, slot: { date, start, end } })
  const done = (s: Session, value = true) =>
    send({ type: 'sessionDone', id: s.id, version: s.version, done: value })
  return { store, time, send, read, tree, stage, mission, book, done }
}

test('calendar arithmetic honors leap years, Saturday and Monday boundaries, and 24:00', () => {
  assert.equal(addDays('2024-02-28', 1), '2024-02-29')
  assert.equal(period('2026-01-01', 6), '2025-12-27')
  assert.equal(period('2026-01-01', 1), '2025-12-29')
  assert.equal(timeLabel(0), '00:00')
  assert.equal(timeLabel(1440), '24:00')
  assert.throws(() => addDays('2026-02-29', 1), /calendar date/)
  assert.throws(() => resolveInterval(monday, 120, 120, 'UTC'), /later end/)
  assert.throws(() => resolveInterval(monday, 90, 1441, 'UTC'), /later end/)
  assert.equal(resolveInterval(monday, 1380, 1440, 'UTC').endUtc, Date.parse('2026-06-02T00:00:00Z'))
})

test('DST gaps and folds require a valid instant, elapsed time uses both offsets', () => {
  const zone = 'America/New_York'
  assert.throws(() => resolveInterval('2026-03-08', 135, 180, zone), /does not exist/)
  const spring = resolveInterval('2026-03-08', 90, 210, zone)
  assert.equal(spring.endUtc - spring.startUtc, 60 * 60000)
  assert.throws(() => resolveInterval('2026-11-01', 75, 105, zone), /occurs twice/)
  assert.throws(
    () => resolveInterval('2026-11-01', 75, 105, zone, 'later', 'earlier'),
    /after the start/,
  )
  const fall = resolveInterval('2026-11-01', 75, 105, zone, 'earlier', 'later')
  assert.equal(fall.startOffset, '-04:00')
  assert.equal(fall.endOffset, '-05:00')
  assert.equal(fall.endUtc - fall.startUtc, 90 * 60000)
})

test('two edits in one week, both transition lengths and all boundary dates', (t) => {
  const { read, time, send } = fixture(t)
  const firstDay = (value: 1 | 6) =>
    send({ type: 'settings', settings: { ...read().settings, firstDay: value } })
  firstDay(6)
  assert.equal(read().end, '2026-06-08')
  assert.equal(read('2026-06-08').end, '2026-06-13')
  firstDay(1)
  assert.equal(read('2026-06-08').end, '2026-06-15')
  firstDay(6)
  time.now = Date.parse('2026-06-13T00:00:00Z')
  assert.equal(read().end, '2026-06-20')
  firstDay(1)
  assert.equal(read('2026-06-20').end, '2026-06-22')
  assert.equal(read('2026-06-22').end, '2026-06-29')
  const rules = [
    { effective: '0001-01-01', firstDay: 1 },
    { effective: '2026-06-08', firstDay: 6 },
    { effective: '2026-06-20', firstDay: 1 },
  ] as const
  for (let i = 0; i < 28; i++) {
    const date = addDays(monday, i)
    const expected = weekAt(date, [...rules])
    assert.ok(expected.start <= date && expected.end > date)
    assert.equal(read(date).start, expected.start)
    assert.equal(read(addDays(expected.start, -1)).end, expected.start)
    assert.equal(read(expected.end).start, expected.end)
  }
})

test('mission completion, repeated practice, two windows, replay and reopening are independent', (t) => {
  const { store, send, read, mission, book, done } = fixture(t)
  const m = mission()
  send({ type: 'missionDone', id: m.id, version: m.version, done: true })
  assert.equal(mission().completedAt, morning)
  assert.equal(read().weekly[0].completed, 0)
  book(540, 600)
  book(600, 630)
  assert.equal(read().weekly[0].planned, 2)
  const [a, b] = read().sessions
  const command: Command = {
    type: 'sessionDone',
    id: a.id,
    version: a.version,
    done: true,
    requestId: randomUUID(),
  }
  store.execute(command)
  const committed = read().revision
  store.execute(command)
  assert.equal(read().revision, committed)
  assert.throws(() => store.execute({ ...command, done: false }), /already used/)
  assert.throws(() => done(a), /another window/)
  assert.equal(read().weekly[0].completed, 1)
  assert.equal(read().history!.filter((e) => e.action === 'Completed').length, 1)
  done(b)
  send({ type: 'missionDone', id: m.id, version: mission().version, done: false })
  assert.equal(mission().completedAt, null)
  assert.equal(read().weekly[0].completed, 2)
  done(read().sessions[0], false)
  assert.equal(read().weekly[0].completed, 1)
})

test('a conflict rolls back all changes, adjacent sessions and resizing in place are allowed', (t) => {
  const { book, send, read, done } = fixture(t)
  book(540, 600)
  book(600, 660)
  const [a, b] = read().sessions
  const move = (slot: Slot) => send({ type: 'move', id: a.id, version: a.version, slot })
  const before = read()
  assert.throws(() => move({ date: monday, start: 550, end: 630 }), /overlaps/)
  assert.throws(() => book(560, 580), /overlaps/)
  assert.throws(() => book(480, 720), /overlaps/)
  assert.throws(() => book(540, 600), /overlaps/)
  assert.deepEqual(read(), before)
  move({ date: monday, start: 500, end: 590 })
  assert.equal(read().sessions[0].duration, 90)
  done(b)
  assert.throws(() => send({ type: 'cancel', id: b.id, version: read().sessions[1].version }), /Reopen/)
  done(read().sessions[1], false)
  send({ type: 'cancel', id: b.id, version: read().sessions[1].version })
  assert.equal(read().sessions.length, 1)
  book(600, 660)
  assert.notEqual(read().sessions[1].id, b.id)
})

test('missed sessions, late checkoffs and confirmed transfers conserve credit with auditable labels', (t) => {
  const { time, read, book, done, send, tree } = fixture(t)
  book(480, 540)
  book(540, 600)
  book(600, 660)
  time.now = morning + 3600000
  assert.equal(read().sessions[0].status, 'missed')
  done(read().sessions[1])
  send({
    type: 'edit',
    kind: 'activity',
    id: tree().id,
    version: tree().version,
    fields: { ...root, title: 'Engineering', color: '#000000' },
  })
  assert.deepEqual(
    read().sessions.map((s) => s.activityTitle),
    ['Software', 'Software', 'Engineering'],
  )
  assert.deepEqual(
    read().sessions.map((s) => s.color),
    ['#6543ab', '#6543ab', '#000000'],
  )
  time.now = morning + 14 * 86400000
  done(read(monday).sessions[0])
  assert.equal(read().weekly[0].completed, 0)
  assert.equal(read(monday).weekly[0].completed, 2)
  const s = read(monday).sessions[0]
  const transfer: Action = {
    type: 'move',
    id: s.id,
    version: s.version,
    slot: { date: '2026-06-08', start: 540, end: 600 },
  }
  assert.throws(() => send(transfer), /CONFIRM:.*lose one credit/)
  send({ ...transfer, confirm: true })
  const next = read('2026-06-08')
  assert.equal(next.sessions[0].id, s.id)
  assert.equal(next.sessions[0].completedAt, time.now)
  assert.equal(next.sessions[0].activityTitle, 'Software')
  assert.equal(next.weekly[0].completed, 1)
  assert.equal(read(monday).weekly[0].completed, 1)
  assert.equal(next.history![0].action, 'Rescheduled')
  assert.equal(read(monday).history![0].action, 'Rescheduled')
  assert.deepEqual(
    read()
      .trend.slice(-3)
      .map((w) => w.completed),
    [1, 1, 0],
  )
})

test('targets change from the current period forward, capped bars may show uncapped counts', (t) => {
  const { tree, book, read, send, time, done } = fixture(t)
  time.now = morning + 7 * 86400000
  for (let i = 0; i < 3; i++) book(480 + i * 60, 540 + i * 60, read().today)
  for (const s of read().sessions) done(s)
  const edit = (target: number) =>
    send({
      type: 'edit',
      kind: 'activity',
      id: tree().id,
      version: tree().version,
      fields: { ...root, target },
    })
  edit(3)
  assert.equal(read().weekly[0].target, 3)
  assert.equal(read().weekly[0].completed, 3)
  edit(2)
  assert.equal(read().weekly[0].completed, 3)
  assert.equal(read(monday).weekly[0].target, 5)
  assert.equal(read('2026-06-15').weekly[0].target, 2)
  assert.equal(read('2026-06-15').weekly[0].completed, 0)
  assert.equal(read('2026-05-30').weekly.length, 0)
  assert.throws(() => edit(0), /target/)
})

test('archive requires review, cancels only outstanding bookings and keeps historical or completed records', (t) => {
  const { tree, read, send, book, done, time, mission } = fixture(t)
  const original = mission()
  book(420, 480)
  book(600, 660)
  book(480, 540, '2026-06-08')
  done(read('2026-06-08').sessions[0])
  const archive: Action = {
    type: 'archive',
    kind: 'activity',
    id: tree().id,
    version: tree().version,
    confirm: false,
  }
  assert.throws(() => send(archive), /CONFIRM:.*1 outstanding session.*Study ORM/)
  assert.equal(read().sessions.length, 2)
  send({ ...archive, confirm: true })
  assert.equal(read().activities.length, 0)
  assert.equal(read().sessions.length, 1)
  assert.equal(read().weekly[0].missed, 1)
  assert.equal(read('2026-06-08').weekly[0].completed, 1)
  assert.throws(
    () =>
      send({ type: 'schedule', missionId: original.id, slot: { date: monday, start: 600, end: 660 } }),
    /active mission/,
  )
  time.now += 14 * 86400000
  assert.equal(read().weekly.length, 0)
  assert.equal(read().trend.at(-2)!.completed, 1)
})

test('sibling order, soft deletion and stale parent checks respect branch boundaries', (t) => {
  const { read, stage, mission, send, tree } = fixture(t)
  const m = mission()
  send({ type: 'create', kind: 'stage', parentId: tree().id, fields: details('Frontend') })
  send({ type: 'create', kind: 'mission', parentId: stage().id, fields: details('Tests') })
  send({ type: 'reorder', kind: 'mission', id: m.id, version: m.version, index: 1 })
  assert.deepEqual(
    stage().missions.map((s) => s.title),
    ['Tests', 'Study ORM'],
  )
  assert.throws(
    () => send({ type: 'reorder', kind: 'mission', id: m.id, version: m.version, index: 0 }),
    /another window/,
  )
  assert.throws(
    () =>
      send({ type: 'reorder', kind: 'mission', id: mission().id, version: mission().version, index: 2 }),
    /position/,
  )
  const old = stage()
  send({ type: 'archive', kind: 'stage', id: old.id, version: old.version, confirm: true })
  assert.equal(read().activities[0].stages.length, 1)
  assert.equal(stage().missions.length, 0)
  assert.throws(
    () => send({ type: 'create', kind: 'mission', parentId: old.id, fields: details('Orphan') }),
    /no longer/,
  )
})

test('relaunch preserves the pinned zone, completed missions and all weekly credits through offline rollover', (t) => {
  const path = join(temp(t), 'weekline.sqlite')
  let now = morning
  const initial = new Store(path, () => now, 'America/New_York')
  initial.execute({ type: 'example', requestId: 'example' })
  const a = initial.snapshot()
  assert.equal(a.nowMinute, 240)
  assert.equal(a.activities.length, 4)
  assert.equal(a.sessions.length, 18)
  assert.equal(a.sessions.filter((s) => s.completedAt !== null).length, 0)
  const s = a.sessions[0]
  initial.execute({
    type: 'sessionDone',
    id: s.id,
    version: s.version,
    done: true,
    requestId: 'complete',
  })
  initial.close()

  now += 21 * 86400000
  const reopened = new Store(path, () => now, 'Europe/Paris')
  assert.equal(reopened.snapshot().settings.zone, 'America/New_York')
  assert.ok(reopened.snapshot().activities[0].stages[0].missions[0].completedAt)
  assert.equal(
    reopened.snapshot(monday).weekly.reduce((sum, a) => sum + a.completed, 0),
    1,
  )
  assert.equal(
    reopened.snapshot().weekly.reduce((sum, a) => sum + a.completed, 0),
    0,
  )
  assert.equal(
    reopened.snapshot(monday).weekly.reduce((sum, a) => sum + a.missed, 0),
    17,
  )
  assert.equal(reopened.snapshot().trend.at(-4)!.completed, 1)
  reopened.close()

  const db = new DatabaseSync(path)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
  assert.equal(db.prepare('PRAGMA integrity_check').get()!.integrity_check, 'ok')
  db.close()
})

test('the store rejects invalid commands atomically even if the renderer bypasses field validation', (t) => {
  const { store, read, send, mission } = fixture(t)
  const before = read()
  for (const action of [
    { type: 'create', kind: 'activity', fields: { ...root, title: ' ' } },
    { type: 'create', kind: 'activity', fields: { ...root, color: '#abc' } },
    { type: 'create', kind: 'unsupported', fields: details('x') },
    { type: 'missionDone', id: mission().id, version: mission().version, done: 'true' },
    { type: 'settings', settings: { ...before.settings, zone: 'Elsewhere' } },
    { type: 'settings', settings: { ...before.settings, interval: 17 } },
    { type: 'settings', settings: { ...before.settings, fromHour: 13, toHour: 11 } },
    { type: 'example' },
    { type: 'unknown' },
  ])
    assert.throws(() => send(action as Action))
  assert.throws(() => store.snapshot('invalid'))
  assert.deepEqual(read(), before)
})

test('a migration error leaves the original file intact and a readable SQLite backup', (t) => {
  const dir = temp(t)
  const path = join(dir, 'plan.sqlite')
  const db = new DatabaseSync(path)
  db.exec("CREATE TABLE activities(record TEXT); INSERT INTO activities VALUES ('preserve me')")
  db.close()
  assert.throws(() => new Store(path), /already exists/)
  const backup = readdirSync(dir).find((name) => name.endsWith('.bak'))
  assert.ok(backup)
  for (const file of [path, join(dir, backup)]) {
    const check = new DatabaseSync(file, { readOnly: true })
    assert.equal(check.prepare('SELECT record FROM activities').get()!.record, 'preserve me')
    assert.equal(check.prepare('PRAGMA user_version').get()!.user_version, 0)
    assert.equal(check.prepare("SELECT 1 FROM sqlite_schema WHERE name='changes'").get(), undefined)
    check.close()
  }
})

test('an archive confirmation cannot silently cancel bookings added in another window', (t) => {
  const { send, book, tree, read } = fixture(t)
  const preview: Action = {
    type: 'archive',
    kind: 'activity',
    id: tree().id,
    version: tree().version,
    confirm: false,
  }
  const reviewedRevision = read().revision
  assert.throws(() => send(preview), /0 outstanding sessions/)
  book(600, 660)
  assert.throws(
    () => send({ ...preview, confirm: true, reviewedRevision }),
    /changed during confirmation/,
  )
  assert.equal(read().sessions.length, 1)
  send({ ...preview, confirm: true, reviewedRevision: read().revision })
  assert.equal(read().canLoadExample, false)
  assert.equal(read().sessions.length, 0)
})

test('read snapshots cannot alter the stored tree and other connections invalidate cached data', (t) => {
  const path = join(temp(t), 'plan.sqlite')
  const { read, mission } = fixture(t, path)
  const other = new Store(path, () => morning)
  t.after(() => other.close())
  const m = mission()
  m.title = 'Renderer draft'
  assert.equal(mission().title, 'Study ORM')
  other.execute({
    type: 'edit',
    kind: 'mission',
    version: m.version,
    id: m.id,
    fields: details('Build API'),
    requestId: randomUUID(),
  })
  assert.equal(read().activities[0].stages[0].missions[0].title, 'Build API')
})

test('a SQLite full-disk error leaves neither a partial edit nor a request receipt', (t) => {
  const path = join(temp(t), 'plan.sqlite')
  const { store, read } = fixture(t, path)
  const db = Reflect.get(store, 'db') as DatabaseSync
  const pages = db.prepare('PRAGMA page_count').get()!.page_count
  db.exec(`PRAGMA max_page_count=${pages}`)
  const before = read()
  const command: Command = {
    type: 'create',
    kind: 'activity',
    fields: { ...root, description: '字'.repeat(5000) },
    requestId: randomUUID(),
  }
  assert.throws(() => store.execute(command), /full/)
  assert.deepEqual(read(), before)
  db.exec('PRAGMA max_page_count=100000')
  store.execute(command)
  assert.equal(read().activities.length, 2)
  assert.equal(read().revision, before.revision + 1)
})

test('an abrupt process exit on either side of COMMIT preserves atomicity and request replay', (t) => {
  const path = join(temp(t), 'plan.sqlite')
  new Store(path, () => morning, 'UTC').close()
  const create: Command = { type: 'example', requestId: 'crash-recovery' }
  const actor = `
    const {Store}=require('./src/desktop/store.ts')
    const [path,stopAt,request]=process.argv.slice(1)
    const store=new Store(path,()=>Date.parse('2026-06-01T08:00:00Z'))
    const db=store.db
    const exec=db.exec.bind(db)
    db.exec=sql=>{
      if (sql==='COMMIT' && stopAt==='before') process.exit(41)
      exec(sql)
      if (sql==='COMMIT' && stopAt==='after') process.exit(42)
    }
    store.execute(JSON.parse(request))
  `
  for (const at of ['before', 'after']) {
    const result: SpawnSyncReturns<string> = spawnSync(
      process.execPath,
      ['--require', 'tsx/cjs', '--eval', actor, path, at, JSON.stringify(create)],
      { encoding: 'utf8' },
    )
    assert.equal(result.status, at === 'before' ? 41 : 42, result.stderr)
    const restored = new Store(path, () => morning)
    try {
      const state = restored.snapshot()
      assert.equal(state.revision, at === 'before' ? 0 : 1)
      assert.equal(state.activities.length, at === 'before' ? 0 : 4)
      assert.equal(state.sessions.length, at === 'before' ? 0 : 18)
      if (at === 'after') {
        restored.execute(create)
        assert.deepEqual(restored.snapshot(), state)
      }
    } finally {
      restored.close()
    }
  }
})

test('a repeated local midnight can create a conflict across two different dates', (t) => {
  const { send, mission, read } = fixture(t, ':memory:', 'America/Havana')
  const book = (slot: Slot) => send({ type: 'schedule', missionId: mission().id, slot })
  book({ date: '2026-10-31', start: 1380, end: 1440, endFold: 'later' })
  assert.throws(
    () => book({ date: '2026-11-01', start: 0, end: 30, startFold: 'earlier', endFold: 'earlier' }),
    /overlaps/,
  )
  book({ date: '2026-11-01', start: 0, end: 30, startFold: 'later', endFold: 'later' })
  const [first, second] = read('2026-11-01').sessions
  assert.equal(first.duration, 120)
  assert.equal(second.duration, 30)
  assert.equal(second.startFold, 'later')
})

test('rescheduled missed sessions and reopened future bookings regain their current labels', (t) => {
  const { send, mission, read, book, done } = fixture(t)
  book(420, 480)
  book(600, 660)
  done(read().sessions[1])
  send({
    type: 'edit',
    kind: 'mission',
    id: mission().id,
    version: mission().version,
    fields: details('New label'),
  })
  const [missed, future] = read().sessions
  assert.equal(missed.title, 'Study ORM')
  assert.equal(future.title, 'Study ORM')
  send({
    type: 'move',
    id: missed.id,
    version: missed.version,
    slot: { date: monday, start: 540, end: 600 },
  })
  done(future, false)
  assert.deepEqual(
    read().sessions.map((s) => s.title),
    ['New label', 'New label'],
  )
})

test('permanent progress weights individual missions and requires every stage to be nonempty and complete', (t) => {
  const { send, tree, read, stage, mission, book, done } = fixture(t)
  book(480, 540)
  done(read().sessions[0])
  assert.deepEqual(progress(stage()), { n: 0, total: 1, done: false })
  assert.deepEqual(progress(tree()), { n: 0, total: 1, done: false })
  send({ type: 'missionDone', id: mission().id, version: mission().version, done: true })
  assert.equal(progress(tree()).done, true)
  send({ type: 'create', kind: 'stage', parentId: tree().id, fields: details('Deployment') })
  const second = () => tree().stages[1]
  assert.deepEqual(progress(second()), { n: 0, total: 0, done: false })
  assert.deepEqual(progress(tree()), { n: 1, total: 1, done: false })
  for (const name of ['Set up CI', 'Deploy']) {
    send({ type: 'create', kind: 'mission', parentId: second().id, fields: details(name) })
  }
  for (const [index, m] of second().missions.entries()) {
    send({ type: 'missionDone', id: m.id, version: m.version, done: true })
    assert.deepEqual(progress(second()), { n: index + 1, total: 2, done: index === 1 })
    assert.deepEqual(progress(tree()), { n: index + 2, total: 3, done: index === 1 })
  }
  send({ type: 'missionDone', id: mission().id, version: mission().version, done: false })
  assert.equal(progress(stage()).done, false)
  assert.deepEqual(progress(tree()), { n: 2, total: 3, done: false })
  assert.equal(read().weekly[0].completed, 1)
})

test('independent preference edits merge without overwriting an earlier change', (t) => {
  const { send, read } = fixture(t)
  const before = read().settings
  send({ type: 'preferences', patch: { interval: 15 } })
  send({ type: 'preferences', patch: { fromHour: 6 } })
  const saved = read().settings
  assert.equal(saved.interval, 15)
  assert.equal(saved.fromHour, 6)
  assert.throws(
    () => send({ type: 'settings', settings: { ...before, theme: 'dark' } }),
    /another window/,
  )
  assert.throws(
    () => send({ type: 'preferences', patch: { zone: 'Pacific/Auckland' } } as unknown as Action),
    /Invalid/,
  )
  assert.deepEqual(read().settings, saved)
})
