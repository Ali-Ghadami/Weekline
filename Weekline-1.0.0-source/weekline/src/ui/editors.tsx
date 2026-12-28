import { useState, type FormEvent } from 'react'
import {
  Archive,
  Check,
  Plus,
  CalendarPlus,
  Copy,
  Trash2,
  PanelLeft,
  PanelRight,
  Pin,
  Expand,
  Shrink,
  ArrowUpRight,
} from 'lucide-react'
import type { NodeFields, Mission, Slot, Session } from '../shared/model'
import { addDays, timeLabel, parseDay } from '../shared/time'
import { usePlan, Dialog, type Editor, type Entry, allMissions, shortDate, rangeLabel } from './context'
import { BoxCheck } from './tree'
const palette = ['#7154dc', '#167e72', '#347ac6', '#d8862d', '#d54e7d', '#518733', '#ad509d', '#637080']
const typeName = (s: string) => s[0].toUpperCase() + s.slice(1)
function stamp(ms: number, zone: string) {
  return new Date(ms).toLocaleString('en-US', {
    timeZone: zone,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}
export function Editors({ editor }: { editor: Editor }) {
  switch (editor.type) {
    case 'node':
      return <NodeEditor key={editor.entry?.version} {...editor} />
    case 'booking':
      return <Booking key={editor.session?.version ?? 'new'} {...editor} />
    case 'week':
      return <WeekEditor {...editor} />
    case 'widgetOptions':
      return <WidgetOptions />
  }
}
function Conflict({
  latest,
  keep,
  reload,
}: {
  latest?: Entry | Session
  keep: () => void
  reload: () => void
}) {
  if (!latest)
    return (
      <p role="alert">
        This item was archived, cancelled or moved out of this week. Your draft is still visible below.
      </p>
    )
  return (
    <div className="conflict" role="alert">
      <strong>Changed in another window</strong>
      <p>Latest saved version · {latest.title}</p>
      {'date' in latest ? (
        <p>
          {latest.date} · {timeLabel(latest.start)} – {timeLabel(latest.end)} · {latest.status}
        </p>
      ) : (
        <>
          <p>{latest.description}</p>
          {'target' in latest && (
            <p>
              {latest.color} · {latest.target} sessions/week
            </p>
          )}
          {'priority' in latest && (
            <p>
              {latest.estimate ?? 'No estimate'} {latest.estimate ? 'min' : ''} ·{' '}
              {latest.priority ?? 'No'} priority
            </p>
          )}
        </>
      )}
      <div className="row">
        <button type="button" className="btn" onClick={reload}>
          Load latest
        </button>
        <button type="button" className="btn" onClick={keep}>
          Keep my draft
        </button>
      </div>
    </div>
  )
}
function NodeEditor({ kind, parentId, entry }: Extract<Editor, { type: 'node' }>) {
  const { data, edit, submit } = usePlan()
  const [color, setColor] = useState(
    entry && 'color' in entry ? entry.color : palette[data.activities.length % palette.length],
  )
  const [busy, wait] = useState(false)
  const [version, accept] = useState(entry?.version)
  const latest: Entry | undefined =
    entry &&
    (kind === 'activity'
      ? data.activities
      : kind === 'stage'
        ? data.activities.flatMap((a) => a.stages)
        : data.activities.flatMap(allMissions)
    ).find((n) => n.id === entry.id)
  const stale = !!entry && latest?.version !== version
  const m = entry && 'completedAt' in entry ? entry : undefined
  const a = entry && 'target' in entry ? entry : undefined
  const close = () => edit(null)
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (stale || busy) return
    const form = new FormData(e.currentTarget)
    const fields: NodeFields = {
      title: String(form.get('title')),
      description: String(form.get('description')),
    }
    if (kind === 'activity') {
      fields.target = Number(form.get('target'))
      fields.color = color
    }
    if (kind === 'mission') {
      fields.estimate = Number(form.get('estimate')) || null
      fields.priority = (form.get('priority') || null) as Mission['priority']
    }
    wait(true)
    const ok = await submit(
      entry
        ? { type: 'edit', kind, fields, id: entry.id, version: version! }
        : { type: 'create', kind, parentId, fields },
    )
    wait(false)
    if (ok) close()
  }
  async function archive() {
    if (!entry) return
    wait(true)
    if (await submit({ type: 'archive', kind, id: entry.id, version: version!, confirm: false })) close()
    wait(false)
  }
  return (
    <Dialog title={(entry ? 'Edit ' : 'Add ') + kind} close={close}>
      <form onSubmit={save}>
        {stale && (
          <Conflict
            latest={latest}
            reload={() => edit({ type: 'node', kind, parentId, entry: latest })}
            keep={() => accept(latest?.version)}
          />
        )}
        <label>
          {typeName(kind)} name
          <input
            data-focus
            required
            name="title"
            defaultValue={entry?.title}
            maxLength={180}
            placeholder={
              kind === 'activity'
                ? 'e.g. Learn Spanish'
                : kind === 'stage'
                  ? 'e.g. Conversation'
                  : 'e.g. Practice greetings'
            }
          />
        </label>
        <label>
          Description <small>Optional</small>
          <textarea
            name="description"
            rows={3}
            maxLength={5000}
            defaultValue={entry?.description}
            placeholder="Details, notes, or a next step"
          />
        </label>
        {kind === 'activity' && (
          <>
            <fieldset>
              <legend>Activity color</legend>
              <div className="colors">
                {palette.map((cl) => (
                  <button
                    type="button"
                    aria-label={'Color ' + cl}
                    aria-pressed={cl === color}
                    key={cl}
                    style={{ background: cl }}
                    onClick={() => setColor(cl)}
                  >
                    {cl === color && <Check size={14} />}
                  </button>
                ))}
                <input
                  aria-label="Custom color"
                  type="color"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                />
              </div>
            </fieldset>
            <label>
              Weekly target <small>Sessions</small>
              <input
                type="number"
                min={1}
                max={999}
                required
                name="target"
                defaultValue={a?.target ?? 3}
              />
            </label>
            <small>Changes apply to this week and future weeks.</small>
          </>
        )}
        {kind === 'mission' && (
          <div className="fields">
            <label>
              Minutes
              <input
                name="estimate"
                type="number"
                min={1}
                max={1440}
                placeholder="Optional"
                defaultValue={m?.estimate ?? ''}
              />
            </label>
            <label>
              Priority
              <select name="priority" defaultValue={m?.priority ?? ''}>
                <option value="">None</option>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </select>
            </label>
          </div>
        )}
        {entry && (
          <small>
            Created {stamp(entry.createdAt, data.settings.zone)}
            {m?.completedAt && ' · Completed ' + stamp(m.completedAt, data.settings.zone)}
          </small>
        )}
        <div className="actions">
          {entry && (
            <button
              type="button"
              disabled={busy || stale}
              className="link destructive"
              onClick={archive}
            >
              <Archive />
              Archive
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="btn" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy || stale}>
            {entry ? 'Save changes' : 'Create ' + kind}
          </button>
        </div>
      </form>
    </Dialog>
  )
}
function minute(text: string) {
  const [h, m] = text.split(':').map(Number)
  return h * 60 + m
}
function foldOptions(date: string, minutes: number, zone: string) {
  try {
    const time = parseDay(date).toPlainDateTime().add({ minutes })
    const a = time.toZonedDateTime(zone, { disambiguation: 'earlier' }),
      b = time.toZonedDateTime(zone, { disambiguation: 'later' })
    if (a.offset !== b.offset && time.equals(a.toPlainDateTime())) return [a.offset, b.offset]
  } catch {}
  return null
}
function Booking({ session: original, slot, missionId }: Extract<Editor, { type: 'booking' }>) {
  const { data, edit, submit, go, widget } = usePlan()
  const [session, accept] = useState(original)
  const latest = session && data.sessions.find((v) => v.id === session.id)
  const stale = !!session && session.version !== latest?.version
  const [offsetDirty, flagOffset] = useState(false)
  const { settings, today, start, end, nowMinute } = data
  const list = data.activities.flatMap(allMissions)
  const [selected, select] = useState(session?.missionId ?? missionId ?? list[0]?.id)
  const [busy, wait] = useState(false),
    [cancelling, confirmCancel] = useState(false)
  const defaultDate = today >= start && today < end ? today : start
  const step = settings.interval
  const initStart =
    session?.start ??
    slot?.start ??
    Math.max(
      settings.fromHour * 60,
      Math.min(
        settings.toHour * 60 - step,
        defaultDate === today ? Math.ceil(nowMinute / step) * step : 540,
      ),
    )
  function proposed(id: string, at: number) {
    return Math.min(
      1440,
      at + Math.ceil((list.find((m) => m.id === id)?.estimate || step) / step) * step,
    )
  }
  const [date, setDate] = useState(session?.date ?? slot?.date ?? defaultDate)
  const [from, setFrom] = useState(timeLabel(initStart))
  const [to, setTo] = useState(
    timeLabel(session?.end ?? slot?.end ?? proposed(selected, initStart)).replace('24:00', '00:00'),
  )
  const toMin = to === '00:00' ? 1440 : minute(to)
  const fromMin = minute(from)
  const dirty =
    !!session &&
    (offsetDirty || session.date !== date || session.start !== fromMin || session.end !== toMin)
  const close = () => edit(null)
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (stale || busy || cancelling) return
    const form = new FormData(e.currentTarget)
    const next: Slot = {
      date,
      start: fromMin,
      end: toMin,
      startFold: (form.get('startFold') || undefined) as Slot['startFold'],
      endFold: (form.get('endFold') || undefined) as Slot['endFold'],
    }
    wait(true)
    const ok = await submit(
      session
        ? { type: 'move', id: session.id, version: session.version, slot: next }
        : { type: 'schedule', missionId: selected, slot: next },
    )
    if (ok) {
      close()
      if (!widget && (date < start || date >= end)) go(date)
    }
    wait(false)
  }
  const active = list.some((m) => m.id === selected)
  const firstActivity = data.activities[0],
    firstStage = firstActivity?.stages[0]
  if (!session && !list.length)
    return (
      <Dialog title="Add session" close={close}>
        <p>
          Create a mission to schedule your first session. A mission belongs to a stage inside an
          activity.
        </p>
        <div className="actions">
          <button
            className="btn primary"
            onClick={() =>
              edit(
                firstStage
                  ? { type: 'node', kind: 'mission', parentId: firstStage.id }
                  : firstActivity
                    ? { type: 'node', kind: 'stage', parentId: firstActivity.id }
                    : { type: 'node', kind: 'activity' },
              )
            }
          >
            <Plus />
            Add {firstStage ? 'mission' : firstActivity ? 'stage' : 'activity'}
          </button>
        </div>
      </Dialog>
    )
  return (
    <Dialog title={session ? 'Edit session' : 'Add session'} close={close}>
      <form onSubmit={save}>
        {stale && (
          <Conflict
            latest={latest}
            reload={() => edit({ type: 'booking', session: latest })}
            keep={() => accept(latest)}
          />
        )}
        {session ? (
          <div className="booking-title">
            <i className="dot" style={{ background: session.color }} />
            <div>
              <strong>{session.title}</strong>
              <small>
                {session.activityTitle} · {session.duration} min · {typeName(session.status)}
              </small>
            </div>
          </div>
        ) : (
          <label>
            Mission
            <select
              data-focus
              required
              value={selected}
              onChange={(e) => {
                select(e.target.value)
                if (from) setTo(timeLabel(proposed(e.target.value, fromMin)).replace('24:00', '00:00'))
              }}
            >
              {data.activities.flatMap((a) =>
                a.stages
                  .filter((s) => s.missions.length)
                  .map((s) => (
                    <optgroup key={s.id} label={a.title + ' / ' + s.title}>
                      {s.missions.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.title}
                        </option>
                      ))}
                    </optgroup>
                  )),
              )}
            </select>
          </label>
        )}
        <label>
          Date
          <input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <div className="fields">
          <label>
            Start time
            <input
              type="time"
              required
              value={from}
              onChange={(e) => {
                const next = minute(e.target.value)
                if (Number.isFinite(next) && Number.isFinite(fromMin) && toMin > fromMin)
                  setTo(timeLabel(Math.min(1440, next + toMin - fromMin)).replace('24:00', '00:00'))
                setFrom(e.target.value)
              }}
            />
          </label>
          <label>
            End time
            <input type="time" required value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
        </div>
        {(['startFold', 'endFold'] as const).map((f) => {
          const offsets = foldOptions(date, f === 'startFold' ? fromMin : toMin, settings.zone)
          return (
            offsets && (
              <label key={f}>
                {f === 'startFold' ? 'Start' : 'End'} occurs twice
                <select
                  onChange={() => flagOffset(true)}
                  required
                  name={f}
                  defaultValue={session?.[f] ?? ''}
                >
                  <option value="">Select UTC offset</option>
                  <option value="earlier">Earlier ({offsets[0]})</option>
                  <option value="later">Later ({offsets[1]})</option>
                </select>
              </label>
            )
          )
        })}
        <small>{settings.zone} · An end time of 00:00 means midnight at day’s end.</small>
        {dirty && <p>Save your time changes before using other session actions.</p>}
        {session && !active && <p>This mission is archived. Its historical booking cannot be moved.</p>}
        {session && !dirty && !stale && !cancelling && (
          <div className="session-actions">
            <button
              className="link"
              type="button"
              disabled={busy}
              onClick={async () => {
                wait(true)
                if (
                  await submit({
                    type: 'sessionDone',
                    id: session.id,
                    version: session.version,
                    done: session.completedAt === null,
                  })
                )
                  close()
                wait(false)
              }}
            >
              <Check />
              {session.completedAt === null ? 'Mark session complete' : 'Reopen session'}
            </button>
            {active && (
              <button
                className="link"
                type="button"
                onClick={() =>
                  edit({
                    type: 'booking',
                    missionId: selected,
                    slot: { date: addDays(session.date, 1), start: session.start, end: session.end },
                  })
                }
              >
                <Copy />
                Schedule again
              </button>
            )}
          </div>
        )}
        {cancelling && session ? (
          <div className="actions">
            <button className="btn" type="button" onClick={() => confirmCancel(false)}>
              Keep
            </button>
            <button
              type="button"
              className="btn danger"
              onClick={async () => {
                if (await submit({ type: 'cancel', id: session.id, version: session.version })) close()
              }}
            >
              Confirm cancellation
            </button>
          </div>
        ) : (
          <div className="actions">
            {session && !dirty && !stale && session.completedAt === null && (
              <button type="button" className="link destructive" onClick={() => confirmCancel(true)}>
                <Trash2 />
                Cancel session
              </button>
            )}
            <span className="spacer" />
            <button type="button" className="btn" onClick={close}>
              Back
            </button>
            <button className="btn primary" type="submit" disabled={busy || stale || !active}>
              {session ? 'Save changes' : 'Schedule'}
            </button>
          </div>
        )}
      </form>
    </Dialog>
  )
}
export function SessionRow({ s }: { s: Session }) {
  const { edit, submit } = usePlan()
  return (
    <div className="session-row">
      <BoxCheck
        active={s.completedAt !== null}
        label={(s.completedAt === null ? 'Complete session ' : 'Reopen session ') + s.title}
        click={() =>
          submit({ type: 'sessionDone', id: s.id, version: s.version, done: s.completedAt === null })
        }
      />
      <button onClick={() => edit({ type: 'booking', session: s })}>
        <strong>{s.title}</strong>
        <small>
          {shortDate(s.date, { weekday: 'short', month: 'short', day: 'numeric' })} ·{' '}
          {timeLabel(s.start)} – {timeLabel(s.end)} · {typeName(s.status)}
        </small>
      </button>
    </div>
  )
}
function WeekEditor({ activityId }: { activityId: string }) {
  const { data, edit } = usePlan()
  const w = data.weekly.find((w) => w.activityId === activityId)
  const mission = data.activities.find((a) => a.id === activityId)?.stages.flatMap((s) => s.missions)[0]
  const sessions = data.sessions.filter((s) => s.activityId === activityId)
  return (
    <Dialog title={w?.title ?? 'Weekly progress'} close={() => edit(null)}>
      <p>
        {rangeLabel(data)} · {w?.completed} / {w?.target} completed
      </p>
      {!sessions.length && <p>No sessions this week.</p>}
      {sessions.map((s) => (
        <SessionRow key={s.id} s={s} />
      ))}
      {mission && (
        <div className="actions">
          <button className="btn" onClick={() => edit({ type: 'booking', missionId: mission.id })}>
            <CalendarPlus />
            Add session
          </button>
        </div>
      )}
    </Dialog>
  )
}
function WidgetOptions() {
  const { shell, desktop, edit } = usePlan()
  return (
    <Dialog title="Widget options" close={() => edit(null)}>
      <div className="widget-options">
        {(
          [
            ['togglePin', shell.pinned ? 'Unpin from top' : 'Always on top', Pin],
            [
              'toggleCompact',
              shell.compact ? 'Expand widget' : 'Compact mode',
              shell.compact ? Expand : Shrink,
            ],
            ['dockLeft', 'Dock left', PanelLeft],
            ['dockRight', 'Dock right', PanelRight],
            ['openMain', 'Open Weekline', ArrowUpRight],
          ] as const
        ).map(([action, label, I]) => (
          <button
            key={action}
            className="btn"
            onClick={() => {
              edit(null)
              desktop(action)
            }}
          >
            <I />
            {label}
          </button>
        ))}
      </div>
    </Dialog>
  )
}
