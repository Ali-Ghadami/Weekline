import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, DragEvent, KeyboardEvent, PointerEvent } from 'react'
import { Check, ChevronDown, CircleAlert, Clock3, Plus } from 'lucide-react'
import type { Action, Session, Slot, Snapshot } from '../shared/model'
import { addDays, timeLabel } from '../shared/time'
import './calendar.css'

interface CalendarProps {
  data: Snapshot
  onNew: (slot: Slot, missionId?: string) => void
  onEdit: (session: Session) => void
  submit: (action: Action) => Promise<boolean>
}

type Point = { x: number; y: number }
type Source = { id: string; estimate: number | null; title: string; color: string }
type Gesture =
  | { kind: 'schedule'; mission: Source }
  | { kind: 'move' | 'start' | 'end'; session: Session; origin: Point; grab: number; pointer: number }
type Preview = { slot: Slot; title: string; color: string; conflict: boolean }

const shortDay = new Intl.DateTimeFormat('en', { weekday: 'short', timeZone: 'UTC' })
const fullDay = new Intl.DateTimeFormat('en', { dateStyle: 'full', timeZone: 'UTC' })
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))
const range = (s: Slot) => timeLabel(s.start) + ' – ' + timeLabel(s.end)
const intersects = (a: Slot, b: Slot) => a.date === b.date && a.start < b.end && a.end > b.start
const sameSlot = (a: Slot, b: Slot) => a.date === b.date && a.start === b.start && a.end === b.end
const colorStyle = (color: string) => ({ '--event-color': color }) as CSSProperties
const pointAt = (e: PointerEvent | DragEvent) => ({ x: e.clientX, y: e.clientY })

/** Input and preview use local wall time. The store decides DST, overlaps and completion credit. */
function targetSlot(drag: Gesture, date: string, minute: number, step: number): Slot {
  if (drag.kind === 'schedule') {
    const start = Math.floor(minute / step) * step
    const duration = Math.ceil((drag.mission.estimate || step) / step) * step
    return { date, start, end: start + duration }
  }
  const session = drag.session
  const delta = Math.round((minute - drag.grab) / step) * step
  const duration = session.end - session.start
  let { start, end } = session
  if (drag.kind === 'move') {
    start = clamp(start + delta, 0, 1440 - duration)
    end = start + duration
  } else {
    date = session.date
    if (drag.kind === 'start') start = clamp(start + delta, 0, end - Math.min(step, duration))
    else end = clamp(end + delta, start + Math.min(step, duration), 1440)
  }
  return {
    date,
    start,
    end,
    startFold: date === session.date && start === session.start ? session.startFold : undefined,
    endFold: date === session.date && end === session.end ? session.endFold : undefined,
  }
}

function OutsideHours({ sessions, onEdit }: Pick<CalendarProps, 'onEdit'> & { sessions: Session[] }) {
  if (!sessions.length) return null
  return (
    <details className="cal-outside">
      <summary>
        <Clock3 size={14} /> {sessions.length} session{sessions.length === 1 ? '' : 's'} outside visible
        hours
        <ChevronDown size={14} />
      </summary>
      <div>
        {sessions.map((s) => (
          <button key={s.id} onClick={() => onEdit(s)}>
            <span>
              {shortDay.format(Date.parse(s.date))} · {range(s)}
            </span>
            <strong>{s.title}</strong>
          </button>
        ))}
      </div>
    </details>
  )
}

export function Calendar({ data, onNew, onEdit, submit }: CalendarProps) {
  const { sessions, today, nowMinute, settings } = data
  const { fromHour, toHour, interval } = settings
  const from = fromHour * 60,
    to = toHour * 60
  const hourHeight = interval === 15 ? 108 : 76
  const px = hourHeight / 60
  const columns = useRef<HTMLDivElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const header = useRef<HTMLDivElement>(null)
  const drag = useRef<Gesture | null>(null)
  const pointer = useRef<Point | null>(null)
  const frame = useRef<number | null>(null)
  const moved = useRef(false)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [cursor, setCursor] = useState({ day: 0, minute: 480 })

  const days = useMemo(
    () =>
      Array.from({ length: 7 }, (_, i) => {
        const date = addDays(data.start, i)
        return { date, label: shortDay.format(Date.parse(date)), full: fullDay.format(Date.parse(date)) }
      }),
    [data.start],
  )

  const missions = useMemo(() => {
    const items = new Map<string, Source>()
    for (const a of data.activities)
      for (const st of a.stages)
        for (const m of st.missions) {
          items.set(m.id, { id: m.id, estimate: m.estimate, title: m.title, color: a.color })
        }
    return items
  }, [data.activities])

  const outside = sessions.filter((s) => s.start < from || s.end > to)
  const slots = Array.from({ length: (to - from) / interval }, (_, i) => from + i * interval)
  const hourLabels = Array.from({ length: toHour - fromHour + 1 }, (_, i) => (fromHour + i) * 60)
  const dateVisible = (date: string) => date >= data.start && date < data.end
  const blockStyle = (s: Slot): CSSProperties => ({
    top: (Math.max(s.start, from) - from) * px,
    height: Math.max(2, (Math.min(s.end, to) - Math.max(s.start, from)) * px - 3),
  })

  useLayoutEffect(() => {
    // A little context above 08:00 keeps the hour label clear of the sticky header.
    if (viewport.current) viewport.current.scrollTop = Math.max(0, (8 - fromHour) * hourHeight - 14)
  }, [fromHour, toHour, hourHeight])

  function finishGesture() {
    if (frame.current !== null) cancelAnimationFrame(frame.current)
    drag.current = null
    pointer.current = null
    frame.current = null
    setPreview(null)
  }

  useEffect(() => {
    const escape = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape' && drag.current) {
        moved.current = true
        finishGesture()
      }
    }
    window.addEventListener('keydown', escape)
    window.addEventListener('dragend', finishGesture)
    window.addEventListener('blur', finishGesture)
    return () => {
      window.removeEventListener('keydown', escape)
      window.removeEventListener('dragend', finishGesture)
      window.removeEventListener('blur', finishGesture)
      finishGesture()
    }
  }, [data.start, fromHour, toHour, interval])

  function clockAt(y: number) {
    return from + (y - columns.current!.getBoundingClientRect().top) / px
  }

  function slotAt(gesture: Gesture, point: Point, final = false) {
    const rect = columns.current!.getBoundingClientRect()
    const area = viewport.current!.getBoundingClientRect()
    const top = header.current!.getBoundingClientRect().bottom
    const left = Math.max(area.left + header.current!.firstElementChild!.clientWidth, rect.left)
    const right = Math.min(area.left + viewport.current!.clientWidth, rect.right)
    const bottom = Math.min(area.top + viewport.current!.clientHeight, rect.bottom)
    if (final && (point.x < left || point.x >= right || point.y < top || point.y >= bottom)) return null
    const index = clamp(Math.floor(((point.x - rect.left) / rect.width) * 7), 0, 6)
    if (!dateVisible(days[index].date) && (gesture.kind === 'move' || gesture.kind === 'schedule'))
      return null
    const minute = clamp(clockAt(point.y), from, to - (gesture.kind === 'schedule' ? 0.01 : 0))
    return targetSlot(gesture, days[index].date, minute, interval)
  }

  function updatePreview(gesture: Gesture, point: Point) {
    const slot = slotAt(gesture, point)
    if (!slot) return setPreview(null)
    const source = gesture.kind === 'schedule' ? gesture.mission : gesture.session
    const conflict =
      slot.end > 1440 ||
      sessions.some(
        (s) => (gesture.kind === 'schedule' || s.id !== gesture.session.id) && intersects(slot, s),
      )
    setPreview((prev) =>
      prev && sameSlot(prev.slot, slot) && prev.conflict === conflict
        ? prev
        : { slot, title: source.title, color: source.color, conflict },
    )
  }

  // Scroll continuously even when the pointer is stationary at the edge.
  function scrollAtEdge() {
    frame.current = null
    if (!viewport.current || !header.current || !pointer.current || !drag.current) return
    const el = viewport.current
    const area = el.getBoundingClientRect()
    const { x, y } = pointer.current
    const speed = (d: number) => clamp((32 - d) / 3, 0, 12)
    const dy = speed(area.bottom - y) - speed(y - header.current.getBoundingClientRect().bottom)
    const dx =
      speed(area.right - x) - speed(x - area.left - header.current.firstElementChild!.clientWidth)
    const { scrollLeft, scrollTop } = el
    el.scrollBy(dx, dy)
    if (scrollLeft !== el.scrollLeft || scrollTop !== el.scrollTop) {
      updatePreview(drag.current, pointer.current)
      frame.current = requestAnimationFrame(scrollAtEdge)
    }
  }

  function track(gesture: Gesture, point: Point) {
    pointer.current = point
    updatePreview(gesture, point)
    if (frame.current === null) frame.current = requestAnimationFrame(scrollAtEdge)
  }

  function begin(e: PointerEvent<HTMLButtonElement>, session: Session) {
    if (e.button !== 0 || !e.isPrimary || drag.current) return
    const edge = (e.target as HTMLElement).dataset.edge
    const kind = edge === 'start' || edge === 'end' ? edge : 'move'
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { kind, session, origin: pointAt(e), grab: clockAt(e.clientY), pointer: e.pointerId }
    moved.current = false
  }

  function move(e: PointerEvent) {
    const gesture = drag.current
    if (!gesture || gesture.kind === 'schedule' || gesture.pointer !== e.pointerId) return
    if (!moved.current && Math.hypot(e.clientX - gesture.origin.x, e.clientY - gesture.origin.y) < 4)
      return
    moved.current = true
    track(gesture, pointAt(e))
  }

  function end(e: PointerEvent) {
    const gesture = drag.current
    if (!gesture || gesture.kind === 'schedule' || gesture.pointer !== e.pointerId) return
    const slot = moved.current && slotAt(gesture, pointAt(e), true)
    finishGesture()
    const { id, version } = gesture.session
    if (slot && !sameSlot(gesture.session, slot)) void submit({ type: 'move', id, version, slot })
  }

  function dragOver(e: DragEvent) {
    if (!e.dataTransfer.types.includes('text/mission-id')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    // Chromium protects payloads until drop, so only the internal format name carries a preview ID.
    const id = e.dataTransfer.types.find((t) => t.startsWith('weekline/'))?.slice('weekline/'.length)
    const mission = id ? missions.get(id) : undefined
    drag.current = {
      kind: 'schedule',
      mission: mission ?? {
        title: 'New session',
        color: 'var(--accent)',
        estimate: null,
        id: '',
      },
    }
    track(drag.current, pointAt(e))
  }

  function drop(e: DragEvent) {
    if (!e.dataTransfer.types.includes('text/mission-id')) return
    e.preventDefault()
    const mission = missions.get(e.dataTransfer.getData('text/mission-id'))
    finishGesture()
    if (!mission) return
    const slot = slotAt({ kind: 'schedule', mission }, pointAt(e), true)
    if (slot) void submit({ type: 'schedule', missionId: mission.id, slot })
  }

  function navigate(e: KeyboardEvent, day: number, minute: number) {
    switch (e.key) {
      case 'ArrowUp':
        minute -= interval
        break
      case 'ArrowDown':
        minute += interval
        break
      case 'ArrowLeft':
        day--
        break
      case 'ArrowRight':
        day++
        break
      case 'Home':
        minute = from
        break
      case 'End':
        minute = to - interval
        break
      default:
        return
    }
    e.preventDefault()
    const target = columns.current?.querySelector<HTMLButtonElement>(`[data-cell="${day}-${minute}"]`)
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  const cursorDay = days[cursor.day] && dateVisible(days[cursor.day].date) ? cursor.day : 0
  const cursorTime = clamp(Math.floor(cursor.minute / interval) * interval, from, to - interval)
  const dragging = preview && drag.current && drag.current.kind !== 'schedule' ? drag.current : null

  return (
    <section className="calendar" aria-label="Weekly calendar">
      <OutsideHours sessions={outside} onEdit={onEdit} />
      <div
        className="cal-viewport"
        ref={viewport}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={finishGesture}
        onDragOver={dragOver}
        onDrop={drop}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) finishGesture()
        }}
      >
        <div className="cal-matrix">
          <div className="cal-header" ref={header}>
            <div className="cal-zone" title={'Time zone: ' + settings.zone}>
              <Clock3 size={16} />
            </div>
            {days.map(({ date, label, full }) => (
              <div
                className="cal-day-heading"
                key={date}
                title={full}
                data-muted={!dateVisible(date)}
                aria-current={date === today ? 'date' : undefined}
              >
                <span>{label}</span>
                <strong>{Number(date.slice(-2))}</strong>
              </div>
            ))}
          </div>
          <div className="cal-body">
            <div className="cal-axis" aria-hidden="true">
              {hourLabels.map((minute) => (
                <span key={minute} style={{ top: (minute - from) * px }}>
                  {timeLabel(minute)}
                </span>
              ))}
            </div>
            <div className="cal-columns" ref={columns} style={{ height: (to - from) * px }}>
              {days.map(({ date, full }, i) => {
                const enabled = dateVisible(date)
                const active = date === today
                const booked = sessions.filter((s) => s.date === date && s.start < to && s.end > from)
                return (
                  <div key={date} className="cal-day" data-current={active} data-muted={!enabled}>
                    {slots.map((start) => {
                      const end = start + interval
                      const covering = booked.find((s) => s.start <= start && s.end > start)
                      const label = full + ', ' + timeLabel(start)
                      return (
                        <button
                          key={start}
                          className="cal-slot"
                          data-cell={i + '-' + start}
                          data-booked={!!covering}
                          style={{ height: interval * px }}
                          data-hour={start % 60 === 0}
                          disabled={!enabled}
                          aria-label={
                            covering ? 'Edit ' + covering.title + ', ' + label : 'Schedule at ' + label
                          }
                          tabIndex={i === cursorDay && start === cursorTime ? 0 : -1}
                          onKeyDown={(e) => navigate(e, i, start)}
                          onFocus={() => setCursor({ day: i, minute: start })}
                          onClick={() => (covering ? onEdit(covering) : onNew({ date, start, end }))}
                        >
                          {!covering && (
                            <span>
                              <Plus size={13} />
                              {timeLabel(start)}
                            </span>
                          )}
                        </button>
                      )
                    })}
                    {booked.map((s) => {
                      const height = (Math.min(s.end, to) - Math.max(s.start, from)) * px - 3
                      const done = s.status === 'completed'
                      const missed = s.status === 'missed'
                      const fold = s.startFold ?? s.endFold
                      const label = [
                        s.title,
                        s.activityTitle,
                        full,
                        range(s),
                        fold && fold + ' offset',
                        s.status,
                      ]
                        .filter(Boolean)
                        .join(' · ')
                      // Both occurrences of the same wall time may be booked during a fall-back hour.
                      const simultaneous = booked.filter((other) => intersects(other, s))
                      const lane =
                        simultaneous.length > 1
                          ? {
                              left: `calc(${(100 * simultaneous.indexOf(s)) / simultaneous.length}% + 2px)`,
                              width: `calc(${100 / simultaneous.length}% - 4px)`,
                            }
                          : {}
                      return (
                        <div
                          key={s.id}
                          className="cal-block"
                          data-status={s.status}
                          data-moving={dragging?.session.id === s.id}
                          data-short={height < 58}
                          data-tiny={height < 31}
                          data-wrap={height >= 73}
                          data-sliver={height < 16}
                          style={{ ...blockStyle(s), ...colorStyle(s.color), ...lane }}
                        >
                          <button
                            className="cal-edit"
                            title={label}
                            aria-label={'Edit ' + label}
                            onPointerDown={(e) => begin(e, s)}
                            onLostPointerCapture={(e) => {
                              const current = drag.current
                              if (
                                current &&
                                current.kind !== 'schedule' &&
                                current.pointer === e.pointerId
                              )
                                finishGesture()
                            }}
                            onClick={(e) => {
                              if (!e.detail || !moved.current) onEdit(s)
                            }}
                          >
                            <span className="cal-title">{s.title}</span>
                            {height >= 24 && <span className="cal-activity">{s.activityTitle}</span>}
                            {height >= 58 && <span className="cal-time">{range(s)}</span>}
                            {s.start >= from && <span className="cal-resize" data-edge="start" />}
                            {s.end <= to && <span className="cal-resize" data-edge="end" />}
                          </button>
                          <button
                            className="cal-check"
                            aria-pressed={done}
                            title={
                              missed
                                ? 'Missed · Mark complete'
                                : done
                                  ? 'Reopen session'
                                  : 'Complete session'
                            }
                            aria-label={(done ? 'Reopen ' : 'Complete ') + label}
                            onClick={() =>
                              void submit({
                                type: 'sessionDone',
                                id: s.id,
                                version: s.version,
                                done: !done,
                              })
                            }
                          >
                            {done ? (
                              <Check size={11} strokeWidth={3} />
                            ) : missed ? (
                              <CircleAlert size={16} />
                            ) : null}
                          </button>
                        </div>
                      )
                    })}
                    {active && nowMinute >= from && nowMinute < to && (
                      <div
                        className="cal-now"
                        aria-hidden="true"
                        style={{ top: (nowMinute - from) * px }}
                      />
                    )}
                    {preview?.slot.date === date && (
                      <div
                        className="cal-preview"
                        data-conflict={preview.conflict}
                        style={{ ...blockStyle(preview.slot), ...colorStyle(preview.color) }}
                      >
                        <strong>{preview.title}</strong>
                        <span>
                          {range(preview.slot)}
                          {preview.conflict ? ' · Conflict' : ''}
                        </span>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
