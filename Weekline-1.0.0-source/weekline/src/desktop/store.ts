import { createHash, randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import type { Command, Kind, NodeFields, Settings, Slot, Snapshot } from '../shared/model'
import { resolveInterval, timeLabel } from '../shared/time'
import { context, project, TreeReader, type Context } from './projections'
import { initialize } from './schema'
import { weekAt } from './weeks'
import { loadExample } from './sample'

/** One connection per worker. A receipt and the mutations it identifies always
 * commit together, including any changes made to dependent rows. */
export class Store {
  private readonly db: DatabaseSync
  private readonly reader = new TreeReader()

  constructor(
    path: string,
    private readonly clock: () => number = Date.now,
    initialZone = Intl.DateTimeFormat().resolvedOptions().timeZone,
  ) {
    this.db = new DatabaseSync(path)
    try {
      initialize(this.db, path, initialZone)
    } catch (error) {
      this.db.close()
      throw error
    }
  }

  close() {
    this.db.close()
  }

  private transaction<T>(write: boolean, fn: () => T) {
    this.db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK')
      throw error
    }
  }

  snapshot(anchor?: string): Snapshot {
    return this.transaction(false, () => project(this.db, this.reader, this.clock(), anchor))
  }

  execute(command: Command): void {
    if (!command || typeof command.type !== 'string') throw new Error('Invalid command.')
    checkId(command.requestId)
    const fingerprint = createHash('sha256').update(JSON.stringify(command)).digest('hex')
    this.transaction(true, () => {
      const previous = this.db
        .prepare('SELECT fingerprint FROM changes WHERE requestId=?')
        .get(command.requestId)
      if (previous) {
        if (previous.fingerprint !== fingerprint)
          throw new Error('Request ID already used for a different change.')
        return
      }
      const ctx = context(this.db, this.clock())
      const receipt = this.db
        .prepare('INSERT INTO changes(requestId,fingerprint,kind,committedAt) VALUES (?,?,?,?)')
        .run(command.requestId, fingerprint, command.type, ctx.now)
      new Editor(this.db, ctx, Number(receipt.lastInsertRowid)).apply(command)
    })
  }
}

function checkId(id: unknown): asserts id is string {
  if (typeof id !== 'string' || !id.trim() || id.length > 128 || id.includes('\0'))
    throw new Error('Invalid identifier.')
}

function checkVersion(current: number, version: number) {
  if (current !== version)
    throw new Error('This item changed in another window. Review the latest version before saving.')
}

function integer(n: unknown, min: number, max: number): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max
}

function checkFields(kind: Kind, f: NodeFields) {
  if (
    !f ||
    typeof f.title !== 'string' ||
    !f.title.trim() ||
    f.title.length > 180 ||
    f.title.includes('\0')
  )
    throw new Error('Enter a title of up to 180 characters.')
  if (typeof f.description !== 'string' || f.description.length > 5000 || f.description.includes('\0'))
    throw new Error('Descriptions can have up to 5,000 characters.')
  if (kind === 'activity') {
    if (typeof f.color !== 'string' || !/^#[a-f0-9]{6}$/i.test(f.color))
      throw new Error('Select an activity color.')
    if (!integer(f.target, 1, 999)) throw new Error('Set a weekly target of 1 to 999 sessions.')
  }
  if (kind === 'mission') {
    if (f.estimate != null && !integer(f.estimate, 1, 1440))
      throw new Error('Enter a duration of 1 to 1,440 minutes.')
    if (f.priority != null && !['low', 'medium', 'high'].includes(f.priority))
      throw new Error('Choose a valid priority.')
  }
}

// Only identifiers from this whitelist can become SQL syntax.
function metadata(kind: Kind) {
  switch (kind) {
    case 'activity':
      return { table: 'activities', parent: 'NULL', branch: 'activityId' }
    case 'stage':
      return { table: 'stages', parent: 'activityId', branch: 'stageId' }
    case 'mission':
      return { table: 'missions', parent: 'stageId', branch: 'missionId' }
    default:
      throw new Error('Unknown hierarchy level.')
  }
}

interface NodeRow {
  id: string
  parentId: string | null
  version: number
  title: string
}
interface SessionRow {
  id: string
  version: number
  missionId: string
  title: string
  activityTitle: string
  date: string
  completedAt: number | null
  start: number
  end: number
  stageTitle: string
  color: string
  endUtc: number
}

class Editor {
  constructor(
    private db: DatabaseSync,
    private ctx: Context,
    private revision: number,
  ) {}

  apply(c: Command) {
    switch (c.type) {
      case 'create':
        this.create(c.kind, c.fields, c.parentId)
        return
      case 'edit':
        this.edit(c.kind, this.checked(c.kind, c.id, c.version), c.fields)
        return
      case 'archive':
        if (c.confirm && c.reviewedRevision !== undefined && c.reviewedRevision !== this.revision - 1) {
          throw new Error(
            'The plan changed during confirmation. Review the affected sessions and try again.',
          )
        }
        this.archive(c.kind, this.checked(c.kind, c.id, c.version), c.confirm)
        return
      case 'reorder':
        this.reorder(c.kind, this.checked(c.kind, c.id, c.version), c.index)
        return
      case 'missionDone':
        this.checked('mission', c.id, c.version)
        this.markMission(c.id, c.done)
        return
      case 'schedule':
        this.schedule(c.missionId, c.slot)
        return
      case 'move':
        this.move(this.session(c.id, c.version), c.slot, c.confirm)
        return
      case 'sessionDone': {
        const row = this.session(c.id, c.version)
        if (typeof c.done !== 'boolean') throw new Error('Choose a completion state.')
        if ((row.completedAt !== null) === c.done) return
        const labels =
          !c.done && row.endUtc > this.ctx.now ? (this.activeLabels(row.missionId) ?? row) : row
        this.db
          .prepare(
            'UPDATE sessions SET completedAt=?,version=?,title=?,stageTitle=?,activityTitle=?,color=? WHERE id=?',
          )
          .run(
            c.done ? this.ctx.now : null,
            this.revision,
            labels.title,
            labels.stageTitle,
            labels.activityTitle,
            labels.color,
            c.id,
          )
        return
      }
      case 'cancel': {
        const session = this.session(c.id, c.version)
        if (session.completedAt !== null)
          throw new Error('Reopen this completed session before cancelling it.')
        this.db
          .prepare('UPDATE sessions SET cancelledAt=?,version=? WHERE id=?')
          .run(this.ctx.now, this.revision, c.id)
        return
      }
      case 'settings':
        this.configure(c.settings)
        return
      case 'preferences': {
        // Apply only the changed controls against the row read in this transaction.
        // Quick successive changes can originate from the same renderer revision.
        const editable = ['theme', 'interval', 'fromHour', 'toHour', 'firstDay', 'autoAdvance']
        if (
          !c.patch ||
          !Object.keys(c.patch).length ||
          Object.keys(c.patch).some((k) => !editable.includes(k))
        ) {
          throw new Error('Invalid planner preference.')
        }
        this.configure({ ...this.ctx.settings, ...c.patch })
        return
      }
      case 'example':
        if (this.db.prepare('SELECT 1 FROM activities').get())
          throw new Error('Example data requires an empty plan.')
        loadExample(this, this.ctx)
        return
      default:
        throw new Error('Unknown command.')
    }
  }

  private node(kind: Kind, id: string): NodeRow {
    checkId(id)
    const { table, parent } = metadata(kind)
    const row = this.db
      .prepare(
        `SELECT id,title,version,${parent} AS parentId FROM ${table} WHERE id=? AND archivedAt IS NULL`,
      )
      .get(id)
    if (!row) throw new Error('This item is no longer available.')
    return row as unknown as NodeRow
  }

  private checked(kind: Kind, id: string, version: number) {
    const row = this.node(kind, id)
    checkVersion(row.version, version)
    return row
  }

  create(kind: Kind, fields: NodeFields, parentId?: string): string {
    const { table, parent } = metadata(kind)
    checkFields(kind, fields)
    if (kind === 'activity') {
      if (parentId != null) throw new Error('Activities cannot have a parent.')
    } else {
      this.node(kind === 'stage' ? 'activity' : 'stage', parentId!)
    }
    const order = this.db
      .prepare(`SELECT COALESCE(MAX(sortOrder)+1,0) AS n FROM ${table} WHERE ${parent} IS ?`)
      .get(parentId ?? null)!.n
    const id = randomUUID()
    const base = [id, fields.title.trim(), fields.description, order, this.ctx.now, this.revision]
    const insert = `INSERT INTO ${table} (id,title,description,sortOrder,createdAt,version,`
    switch (kind) {
      case 'activity':
        this.db
          .prepare(insert + 'color,createdDay) VALUES(?,?,?,?,?,?,?,?)')
          .run(...base, fields.color!, this.ctx.today)
        this.setTarget(id, fields.target!)
        break
      case 'stage':
        this.db.prepare(insert + 'activityId) VALUES(?,?,?,?,?,?,?)').run(...base, parentId!)
        break
      case 'mission':
        this.db
          .prepare(insert + 'stageId,estimate,priority) VALUES(?,?,?,?,?,?,?,?,?)')
          .run(...base, parentId!, fields.estimate ?? null, fields.priority ?? null)
        break
    }
    return id
  }

  private setTarget(id: string, target: number) {
    this.db
      .prepare(
        `INSERT INTO weeklyTargets VALUES(?,?,?,?)
      ON CONFLICT(activityId,effective) DO UPDATE SET target=excluded.target,version=excluded.version`,
      )
      .run(id, this.ctx.current.start, target, this.revision)
  }

  private edit(kind: Kind, row: NodeRow, fields: NodeFields) {
    checkFields(kind, fields)
    const { table, branch } = metadata(kind)
    const title = fields.title.trim()
    this.db
      .prepare(`UPDATE ${table} SET title=?,description=?,version=? WHERE id=?`)
      .run(title, fields.description, this.revision, row.id)
    if (kind === 'activity') {
      this.db.prepare('UPDATE activities SET color=? WHERE id=?').run(fields.color!, row.id)
      this.setTarget(row.id, fields.target!)
    }
    if (kind === 'mission') {
      this.db
        .prepare('UPDATE missions SET estimate=?,priority=? WHERE id=?')
        .run(fields.estimate ?? null, fields.priority ?? null, row.id)
    }
    // Completed and expired bookings retain the exact labels visible at the time.
    const label = kind === 'activity' ? 'activityTitle' : kind === 'stage' ? 'stageTitle' : 'title'
    this.db
      .prepare(
        `UPDATE sessions SET ${label}=?,color=COALESCE(?,color),version=?
      WHERE id IN (SELECT id FROM bookings WHERE ${branch}=? AND completedAt IS NULL AND endUtc>?)
        AND (${label}<>? OR color<>COALESCE(?,color))`,
      )
      .run(
        title,
        kind === 'activity' ? fields.color! : null,
        this.revision,
        row.id,
        this.ctx.now,
        title,
        kind === 'activity' ? fields.color! : null,
      )
  }

  private reorder(kind: Kind, row: NodeRow, index: number) {
    const { table, parent } = metadata(kind)
    const siblings = this.db
      .prepare(
        `SELECT id,sortOrder FROM ${table} WHERE ${parent} IS ? AND archivedAt IS NULL ORDER BY sortOrder`,
      )
      .all(row.parentId)
    if (!integer(index, 0, siblings.length - 1)) throw new Error('Choose a position within this group.')
    const [item] = siblings.splice(
      siblings.findIndex((s) => s.id === row.id),
      1,
    )
    siblings.splice(index, 0, item)
    const update = this.db.prepare(`UPDATE ${table} SET sortOrder=?,version=? WHERE id=?`)
    siblings.forEach((item, i) => {
      if (item.sortOrder !== i) update.run(i, this.revision, item.id)
    })
  }

  private archive(kind: Kind, row: NodeRow, confirm: boolean) {
    const { branch } = metadata(kind)
    const open = `SELECT id FROM bookings WHERE ${branch}=? AND completedAt IS NULL AND endUtc>?`
    const { today, now } = this.ctx
    if (confirm !== true) {
      const count = Number(this.db.prepare(`SELECT COUNT(*) AS n FROM (${open})`).get(row.id, now)!.n)
      const examples = this.db
        .prepare(`SELECT title,date,start FROM sessions WHERE id IN (${open}) ORDER BY startUtc LIMIT 3`)
        .all(row.id, now)
      const list = examples
        .map((item) => `${item.title} (${item.date} at ${timeLabel(Number(item.start))})`)
        .join(', ')
      throw new Error(
        `CONFIRM:Archive “${row.title}” and its contents? This cancels ${count} outstanding session${count === 1 ? '' : 's'}${list ? ' including ' + list : ''}. Past and completed sessions stay in history.`,
      )
    }
    this.db
      .prepare(`UPDATE sessions SET cancelledAt=?,version=? WHERE id IN (${open})`)
      .run(now, this.revision, row.id, now)
    const filter =
      kind === 'activity'
        ? 'stageId IN (SELECT id FROM stages WHERE activityId=?)'
        : kind === 'stage'
          ? 'stageId=?'
          : 'id=?'
    this.db
      .prepare(`UPDATE missions SET archivedAt=?,version=? WHERE archivedAt IS NULL AND ${filter}`)
      .run(now, this.revision, row.id)
    if (kind !== 'mission') {
      this.db
        .prepare(
          `UPDATE stages SET archivedAt=?,version=? WHERE archivedAt IS NULL AND ${kind === 'activity' ? 'activityId' : 'id'}=?`,
        )
        .run(now, this.revision, row.id)
    }
    if (kind === 'activity') {
      this.db
        .prepare('UPDATE activities SET archivedDay=?,archivedAt=?,version=? WHERE id=?')
        .run(today, now, this.revision, row.id)
    }
  }

  markMission(id: string, done: boolean) {
    if (typeof done !== 'boolean') throw new Error('Choose a completion state.')
    this.db
      .prepare('UPDATE missions SET completedAt=?,version=? WHERE id=? AND (completedAt IS NULL)=?')
      .run(done ? this.ctx.now : null, this.revision, id, Number(done))
  }

  private session(id: string, version: number): SessionRow {
    checkId(id)
    const row = this.db
      .prepare('SELECT * FROM sessions WHERE id=? AND cancelledAt IS NULL')
      .get(id) as unknown as SessionRow
    if (!row) throw new Error('This session is no longer available.')
    checkVersion(row.version, version)
    return row
  }

  private times(slot: Slot, exceptId: string) {
    if (!slot) throw new Error('Select a session time.')
    const times = resolveInterval(
      slot.date,
      slot.start,
      slot.end,
      this.ctx.settings.zone,
      slot.startFold,
      slot.endFold,
    )
    // Adjacent local dates can overlap when a zone repeats midnight.
    const conflict = this.db
      .prepare(
        `SELECT title,start,end FROM sessions
      WHERE date BETWEEN date(?,'-1 day') AND date(?,'+1 day') AND cancelledAt IS NULL
      AND startUtc<? AND endUtc>? AND id<>? LIMIT 1`,
      )
      .get(slot.date, slot.date, times.endUtc, times.startUtc, exceptId)
    if (conflict)
      throw new Error(
        `This overlaps “${conflict.title}” at ${timeLabel(Number(conflict.start))}–${timeLabel(Number(conflict.end))}. Choose a different time.`,
      )
    return times
  }

  private activeLabels(missionId: string) {
    return this.db
      .prepare(
        `SELECT m.title,g.title AS stageTitle,a.title AS activityTitle,a.color
      FROM missions m JOIN stages g ON g.id=m.stageId JOIN activities a ON a.id=g.activityId
      WHERE m.id=? AND m.archivedAt IS NULL`,
      )
      .get(missionId)
  }

  schedule(missionId: string, slot: Slot, completeIfElapsed = false) {
    checkId(missionId)
    const labels = this.activeLabels(missionId)
    if (!labels) throw new Error('Choose an active mission.')
    const id = randomUUID()
    const times = this.times(slot, id)
    const completedAt = completeIfElapsed && times.endUtc <= this.ctx.now ? times.endUtc : null
    this.db
      .prepare(
        `INSERT INTO sessions(id,missionId,title,stageTitle,activityTitle,color,date,zone,start,end,
      startFold,endFold,startOffset,endOffset,startUtc,endUtc,createdAt,completedAt,version) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        id,
        missionId,
        labels.title,
        labels.stageTitle,
        labels.activityTitle,
        labels.color,
        slot.date,
        this.ctx.settings.zone,
        slot.start,
        slot.end,
        slot.startFold ?? null,
        slot.endFold ?? null,
        times.startOffset,
        times.endOffset,
        times.startUtc,
        times.endUtc,
        this.ctx.now,
        completedAt,
        this.revision,
      )
  }

  private move(row: SessionRow, slot: Slot, confirm?: boolean) {
    const active = this.activeLabels(row.missionId)
    if (!active) throw new Error('The mission was archived. Its past sessions stay in history.')
    const times = this.times(slot, row.id)
    const labels = row.completedAt === null && times.endUtc > this.ctx.now ? active : row
    if (row.completedAt !== null && confirm !== true) {
      const old = weekAt(row.date, this.ctx.rules).start
      const next = weekAt(slot.date, this.ctx.rules).start
      if (old !== next)
        throw new Error(
          `CONFIRM:Move this completed session? “${row.activityTitle}” will lose one credit in the week of ${old} and gain one in the week of ${next}. Its completion time will stay the same.`,
        )
    }
    this.db
      .prepare(
        `UPDATE sessions SET date=?,start=?,end=?,startFold=?,endFold=?,startOffset=?,endOffset=?,
      startUtc=?,endUtc=?,version=?,title=?,stageTitle=?,activityTitle=?,color=? WHERE id=?`,
      )
      .run(
        slot.date,
        slot.start,
        slot.end,
        slot.startFold ?? null,
        slot.endFold ?? null,
        times.startOffset,
        times.endOffset,
        times.startUtc,
        times.endUtc,
        this.revision,
        labels.title,
        labels.stageTitle,
        labels.activityTitle,
        labels.color,
        row.id,
      )
  }

  private configure(s: Settings) {
    const { settings, current } = this.ctx
    if (!s || s.zone !== settings.zone) throw new Error('The planner keeps its original time zone.')
    checkVersion(settings.version, s.version)
    if (
      !['dark', 'light', 'system'].includes(s.theme) ||
      ![15, 30, 60].includes(s.interval) ||
      ![1, 6].includes(s.firstDay) ||
      typeof s.autoAdvance !== 'boolean' ||
      !integer(s.fromHour, 0, 23) ||
      !integer(s.toHour, s.fromHour + 1, 24)
    )
      throw new Error('Check the theme, week start, interval and visible hours.')
    if (s.firstDay !== settings.firstDay) {
      this.db.prepare('DELETE FROM weekRules WHERE effective=?').run(current.end)
      if (s.firstDay !== current.firstDay)
        this.db
          .prepare('INSERT INTO weekRules VALUES(?,?,?)')
          .run(current.end, s.firstDay, this.revision)
    }
    this.db
      .prepare('UPDATE settings SET theme=?,interval=?,fromHour=?,toHour=?,autoAdvance=?,version=?')
      .run(s.theme, s.interval, s.fromHour, s.toHour, Number(s.autoAdvance), this.revision)
  }
}
