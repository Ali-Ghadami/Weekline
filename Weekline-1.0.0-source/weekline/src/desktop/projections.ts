import { DatabaseSync } from 'node:sqlite'
import type { Activity, Mission, Settings, Snapshot, Stage, Session, Weekly } from '../shared/model'
import { addDays, timeLabel } from '../shared/time'
import { calendarNow, weekAt, type WeekRule } from './weeks'
import { hierarchyChange } from './schema'

export function context(db: DatabaseSync, now: number) {
  const prefs = db
    .prepare('SELECT zone,theme,interval,fromHour,toHour,autoAdvance,version FROM settings')
    .get() as unknown as Settings
  const rules = db
    .prepare('SELECT effective,firstDay FROM weekRules ORDER BY effective')
    .all() as unknown as WeekRule[]
  const settings = {
    ...prefs,
    autoAdvance: !!prefs.autoAdvance,
    firstDay: rules[rules.length - 1].firstDay,
  }
  const clock = calendarNow(now, settings.zone)
  const current = weekAt(clock.today, rules)
  return { ...clock, current, rules, settings }
}

export type Context = ReturnType<typeof context>

// The first target also applies to sessions entered retrospectively, before
// this activity existed. A week with no bookings still has a denominator.
const targetAt = `COALESCE(
  (SELECT target FROM weeklyTargets t WHERE t.activityId=a.id AND t.effective<=? ORDER BY effective DESC LIMIT 1),
  (SELECT target FROM weeklyTargets t WHERE t.activityId=a.id ORDER BY effective LIMIT 1)
) AS target`

function tree(db: DatabaseSync, start: string): Activity[] {
  const rows = db
    .prepare(
      `SELECT id,title,description,createdAt,color,version,${targetAt}
    FROM activities a WHERE archivedAt IS NULL ORDER BY sortOrder`,
    )
    .all(start) as unknown as Activity[]
  const roots = rows.map((root) => ({ ...root, stages: [] as Stage[] }))
  const activities = new Map(roots.map((a) => [a.id, a]))
  const byStage = new Map<string, Stage>()
  const stages = db
    .prepare(
      `SELECT id,title,description,createdAt,version,activityId
    FROM stages WHERE archivedAt IS NULL ORDER BY activityId,sortOrder`,
    )
    .all() as unknown as (Stage & { activityId: string })[]
  for (const { activityId, ...stage } of stages) {
    stage.missions = []
    activities.get(activityId)!.stages.push(stage)
    byStage.set(stage.id, stage)
  }
  // One JSON array per stage keeps the number of JS/SQLite row conversions
  // independent of the number of missions. Preserve each sibling's order.
  const groups = db
    .prepare(
      `
    SELECT stageId, json_group_array(json_object(
      'id',id,'title',title,'description',description,'createdAt',createdAt,
      'version',version,'completedAt',completedAt,'estimate',estimate,'priority',priority
    ) ORDER BY sortOrder) AS missions FROM missions
    WHERE archivedAt IS NULL GROUP BY stageId`,
    )
    .all() as { stageId: string; missions: string }[]
  for (const group of groups)
    byStage.get(group.stageId)!.missions = JSON.parse(group.missions) as Mission[]
  return roots
}

/** Booking changes can trigger a refresh of both windows. Reuse only the tree
 * for an identical committed hierarchy and target week. Each caller receives
 * its own copy, and session numbers always come directly from the database. */
export class TreeReader {
  private cached?: { week: string; revision: number; json: string }

  read(db: DatabaseSync, week: string): Activity[] {
    const revision = db
      .prepare(`SELECT COALESCE(MAX(revision),0) AS revision FROM changes WHERE ${hierarchyChange}`)
      .get()!.revision as number
    if (this.cached?.week === week && this.cached.revision === revision)
      return JSON.parse(this.cached.json)
    const activities = tree(db, week)
    this.cached = { week, revision, json: JSON.stringify(activities) }
    return activities
  }
}

function bookings(db: DatabaseSync, start: string, end: string, now: number) {
  const sessions = db
    .prepare(
      `
    SELECT id,version,missionId,activityId,stageId,title,activityTitle,color,
           date,start,end,startFold,endFold,completedAt,
           (endUtc-startUtc)/60000 AS duration,
           CASE WHEN completedAt IS NOT NULL THEN 'completed' WHEN endUtc<=? THEN 'missed' ELSE 'planned' END AS status
      FROM bookings WHERE date>=? AND date<? ORDER BY date,startUtc`,
    )
    .all(now, start, end) as unknown as Session[]
  for (const session of sessions) {
    if (!session.startFold) delete session.startFold
    if (!session.endFold) delete session.endFold
  }
  return sessions
}

function progress(db: DatabaseSync, start: string, end: string, sessions: Session[]) {
  const used = new Set(sessions.map((s) => s.activityId))
  const roots = db
    .prepare(
      `SELECT id AS activityId,title,color,${targetAt},createdDay,archivedDay
    FROM activities a ORDER BY archivedAt IS NOT NULL,sortOrder`,
    )
    .all(start) as unknown as (Weekly & { createdDay: string; archivedDay: string | null })[]
  const weekly = new Map<string, Weekly>()
  for (const { createdDay, archivedDay, ...goal } of roots) {
    if ((createdDay < end && (!archivedDay || archivedDay >= start)) || used.has(goal.activityId)) {
      weekly.set(goal.activityId, { ...goal, planned: 0, completed: 0, missed: 0 })
    }
  }
  for (const session of sessions) weekly.get(session.activityId)![session.status]++
  return [...weekly.values()]
}

function trend(db: DatabaseSync, start: string, end: string, ctx: Context): Snapshot['trend'] {
  const statement = db.prepare(`SELECT COUNT(completedAt) AS completed,
      COUNT(*) FILTER (WHERE completedAt IS NULL AND endUtc<=?) AS missed,
      COUNT(*) FILTER (WHERE completedAt IS NULL AND endUtc>?) AS planned
    FROM sessions WHERE date>=? AND date<? AND cancelledAt IS NULL`)
  const rows: Snapshot['trend'] = []
  for (let i = 0; i < 8; i++) {
    const counts = statement.get(ctx.now, ctx.now, start, end) as {
      completed: number
      missed: number
      planned: number
    }
    rows.unshift({ start, ...counts })
    end = start
    start = weekAt(addDays(start, -1), ctx.rules).start
  }
  return rows
}

interface EventState {
  title: string
  activityTitle: string
  stageTitle: string
  color: string
  date: string
  start: number
  end: number
  cancelledAt: number | null
  completedAt: number | null
}

function history(db: DatabaseSync, start: string, end: string) {
  const events = db
    .prepare(
      `
    SELECT c.committedAt AS at, e.action, e.previousState, e.newState FROM sessionEvents e
      JOIN changes c ON e.revision=c.revision
     WHERE (e.oldDate>=? AND e.oldDate<?) OR (e.newDate>=? AND e.newDate<?)
     ORDER BY e.revision DESC`,
    )
    .all(start, end, start, end) as {
    at: number
    action: string
    previousState: string | null
    newState: string
  }[]
  function summary(s: EventState) {
    return (
      s.date +
      ' · ' +
      timeLabel(s.start) +
      '–' +
      timeLabel(s.end) +
      (s.cancelledAt != null ? ' · Cancelled' : s.completedAt != null ? ' · Completed' : '')
    )
  }
  return events.map(({ at, action, previousState, newState }) => {
    const current: EventState = JSON.parse(newState)
    const old: EventState | null = previousState && JSON.parse(previousState)
    const show = (s: EventState) =>
      action === 'Updated'
        ? s.activityTitle + ' · ' + s.stageTitle + ' · ' + s.title + ' · ' + s.color
        : summary(s)
    return { at, action, title: current.title, before: old ? show(old) : '', after: show(current) }
  })
}

export function project(db: DatabaseSync, reader: TreeReader, now: number, anchor?: string): Snapshot {
  const ctx = context(db, now)
  const { today, nowMinute, settings } = ctx
  const { start, end } = weekAt(anchor === undefined ? today : anchor, ctx.rules)
  const revision = db.prepare('SELECT COALESCE(MAX(revision),0) AS revision FROM changes').get()!
    .revision as number
  const sessions = bookings(db, start, end, now)
  return {
    canLoadExample: !db.prepare('SELECT 1 FROM activities LIMIT 1').get(),
    revision,
    today,
    nowMinute,
    start,
    end,
    settings,
    activities: reader.read(db, ctx.current.start),
    sessions,
    weekly: progress(db, start, end, sessions),
    history: history(db, start, end),
    trend: trend(db, start, end, ctx),
  }
}
