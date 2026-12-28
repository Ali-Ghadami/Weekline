/**
 * Run with "npx tsx tests/store.bench.ts" after installing dependencies.
 * This measures the worker's database work only, excluding IPC and painting.
 * The bulk fixture uses SQL so setup does not measure thousands of UI actions.
 */
import { strict as assert } from 'node:assert'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { Store } from '../src/desktop/store'

const dir = mkdtempSync(join(tmpdir(), 'weekline-bench-'))
const path = join(dir, 'plan.sqlite')
const now = () => Date.parse('2026-06-07T18:00:00.000Z')

function fixture() {
  new Store(path, now, 'UTC').close()
  const db = new DatabaseSync(path)
  try {
    db.exec(`
      BEGIN;
      INSERT INTO changes VALUES (1,'benchmark','bulk','benchmark',0);
      WITH RECURSIVE series(x) AS (SELECT 0 UNION ALL SELECT x+1 FROM series WHERE x<24)
      INSERT INTO activities(id,title,description,sortOrder,createdAt,version,color,createdDay)
        SELECT 'a'||x,'Activity '||x,'',x,0,1,'#7254df','2010-01-01' FROM series;
      INSERT INTO weeklyTargets SELECT id,'2010-01-01',5,1 FROM activities;
      WITH RECURSIVE series(x) AS (SELECT 0 UNION ALL SELECT x+1 FROM series WHERE x<99)
      INSERT INTO stages(id,title,description,sortOrder,createdAt,version,activityId)
        SELECT 's'||x,'Stage '||x,'',x%4,0,1,'a'||(x/4) FROM series;
      WITH RECURSIVE series(x) AS (SELECT 0 UNION ALL SELECT x+1 FROM series WHERE x<9999)
      INSERT INTO missions(id,title,description,sortOrder,createdAt,version,stageId,estimate)
        SELECT 'm'||x,'Mission '||x,'Review notes and update plan.',x%100,0,1,'s'||(x/100),30 FROM series;
      WITH RECURSIVE series(x) AS (SELECT 0 UNION ALL SELECT x+1 FROM series WHERE x<99999),
        slots AS (
          SELECT x,DATE('2026-06-07','-'||(x/20)||' days') AS day,300+30*(x%20) AS start FROM series
        ),
        stamps AS (
          SELECT *,1000*unixepoch(day)+60000*start AS utc FROM slots
        )
      INSERT INTO sessions(id,missionId,title,stageTitle,activityTitle,color,date,zone,start,end,
        startOffset,endOffset,startUtc,endUtc,createdAt,completedAt,version)
        SELECT 'b'||x,'m'||(x%10000),'Mission '||(x%10000),'Stage '||((x%10000)/100),
          'Activity '||((x%10000)/400),'#7254df',day,'UTC',start,start+30,
          '+00:00','+00:00',utc,utc+1800000,0,CASE WHEN x%3=0 THEN NULL ELSE utc+1800000 END,1
        FROM stamps;
      COMMIT;
    `)
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions').get()!.n, 100000)
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
  } finally {
    db.close()
  }
}

function bench() {
  const started = performance.now()
  const store = new Store(path, now)
  try {
    const first = store.snapshot()
    const firstRead = performance.now() - started
    assert.equal(first.activities.flatMap((a) => a.stages.flatMap((s) => s.missions)).length, 10000)
    assert.equal(first.sessions.length, 140)
    const timings: number[] = []
    let current = first
    for (let i = 0; i < 50; i++) {
      const row = current.sessions[0]
      const start = performance.now()
      store.execute({
        type: 'sessionDone',
        id: row.id,
        version: row.version,
        requestId: randomUUID(),
        done: row.completedAt === null,
      })
      current = store.snapshot()
      timings.push(performance.now() - start)
      assert.notEqual(current.sessions[0].completedAt, row.completedAt)
    }
    timings.sort((a, b) => a - b)
    console.log('SQLite, 10,000 missions and 100,000 sessions')
    console.log('Open + first snapshot (warm filesystem cache)', firstRead.toFixed(1), 'ms')
    console.log(
      '50 commits and one full snapshot each, p50',
      timings[24].toFixed(1),
      'ms, p95',
      timings[47].toFixed(1),
      'ms',
    )
  } finally {
    store.close()
  }
}

try {
  fixture()
  bench()
} finally {
  rmSync(dir, { recursive: true, force: true })
}
