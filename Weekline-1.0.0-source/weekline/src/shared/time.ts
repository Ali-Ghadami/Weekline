import { Temporal } from '@js-temporal/polyfill'

/** Dates are calendar dates in the planner's pinned zone, never UTC day slices. */
export function parseDay(date: string): Temporal.PlainDate {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date))
    throw new Error('Choose a calendar date.')
  try {
    return Temporal.PlainDate.from(date)
  } catch {
    throw new Error('Choose a valid calendar date.')
  }
}

export function addDays(date: string, n: number): string {
  return parseDay(date).add({ days: n }).toString()
}

export function timeLabel(minutes: number): string {
  const hours = Math.floor(minutes / 60)
  return String(hours).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0')
}

export function localDate(epoch: number, zone: string): string {
  return Temporal.Instant.fromEpochMilliseconds(epoch).toZonedDateTimeISO(zone).toPlainDate().toString()
}

export type Fold = 'earlier' | 'later'

/** A fall-back hour can map to two instants. A skipped spring hour maps to none. */
function instantAt(day: Temporal.PlainDate, minutes: number, zone: string, fold?: Fold) {
  const wall = day.toPlainDateTime().add({ minutes })
  const earlier = wall.toZonedDateTime(zone, { disambiguation: 'earlier' })
  const later = wall.toZonedDateTime(zone, { disambiguation: 'later' })
  if (!wall.equals(earlier.toPlainDateTime())) {
    throw new Error(`${timeLabel(minutes)} does not exist on ${day} in ${zone}. Choose another time.`)
  }
  if (!earlier.equals(later) && !fold) {
    throw new Error(
      `${timeLabel(minutes)} occurs twice in ${zone}. Choose the earlier (${earlier.offset}) or later (${later.offset}) time.`,
    )
  }
  return fold === 'later' ? later : earlier
}

export function resolveInterval(
  date: string,
  start: number,
  end: number,
  zone: string,
  startFold?: Fold,
  endFold?: Fold,
) {
  const day = parseDay(date)
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > 1440) {
    throw new Error('Choose a start and a later end within one day, up to 24:00.')
  }
  if ([startFold, endFold].some((f) => f !== undefined && f !== 'earlier' && f !== 'later')) {
    throw new Error('Choose an earlier or later time.')
  }
  const from = instantAt(day, start, zone, startFold)
  const to = instantAt(day, end, zone, endFold)
  if (to.epochMilliseconds <= from.epochMilliseconds)
    throw new Error('The end must be after the start. Check both time offsets.')
  return {
    startUtc: from.epochMilliseconds,
    endUtc: to.epochMilliseconds,
    startOffset: from.offset,
    endOffset: to.offset,
  }
}

/** Nominal week start. The store also accounts for historical week rule changes. */
export function period(date: string, firstDay: 1 | 6): string {
  const day = parseDay(date)
  return day.subtract({ days: (day.dayOfWeek - firstDay + 7) % 7 }).toString()
}
