import { Temporal } from '@js-temporal/polyfill'
import { addDays, period } from '../shared/time'

export type WeekRule = { effective: string; firstDay: 1 | 6 }

/** Sorted rules partition all local dates. A switched rule starts with a short
 * period, so no session ever belongs to two weeks or falls between them. */
export function weekAt(date: string, rules: WeekRule[]) {
  const rule = rules.findLast((r) => r.effective <= date) ?? rules[0]
  const nominal = period(date, rule.firstDay)
  const start = nominal < rule.effective ? rule.effective : nominal
  const end = addDays(nominal, 7)
  return { start, end, firstDay: rule.firstDay }
}

export function calendarNow(ms: number, zone: string) {
  const local = Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(zone)
  return { now: ms, today: local.toPlainDate().toString(), nowMinute: local.hour * 60 + local.minute }
}
