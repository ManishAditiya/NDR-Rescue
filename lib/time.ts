export const SLOTS = ['morning', 'afternoon', 'evening'] as const
export type Slot = (typeof SLOTS)[number]

const IST_MS = 5.5 * 3600_000
const DAY_MS = 86_400_000
export const MAX_DAYS_AHEAD = 3

/** Hour (IST) after which a slot can no longer be booked for the same day. */
const SAME_DAY_CUTOFF: Record<Slot, number> = { morning: 10, afternoon: 14, evening: 18 }

/** Dates are plain YYYY-MM-DD strings in IST; arithmetic runs on UTC midnights so it never drifts. */
export const istToday = (now: Date) => new Date(now.getTime() + IST_MS).toISOString().slice(0, 10)
export const istHour = (now: Date) => new Date(now.getTime() + IST_MS).getUTCHours()
export const addDays = (date: string, n: number) => new Date(Date.parse(date) + n * DAY_MS).toISOString().slice(0, 10)
export const dayDiff = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS)
export const weekday = (date: string) => new Date(date).getUTCDay()
export const isSunday = (date: string) => weekday(date) === 0

export type Adjustment = 'sunday' | 'too_far' | 'slot_passed' | null

/**
 * Turns what the customer asked for into something the TMS accepts, and says why it moved.
 * The result is only ever a proposal: the customer still has to confirm it.
 */
export function fitToPolicy(date: string, slot: Slot, now: Date): { date: string; adjusted: Adjustment } {
  const today = istToday(now)
  const last = addDays(today, MAX_DAYS_AHEAD)
  let adjusted: Adjustment = null
  let d = date
  if (dayDiff(today, d) > MAX_DAYS_AHEAD) { d = last; adjusted = 'too_far' }
  if (d <= today) {
    d = today
    if (istHour(now) >= SAME_DAY_CUTOFF[slot]) { d = addDays(today, 1); adjusted = 'slot_passed' }
  }
  if (isSunday(d)) {
    const next = addDays(d, 1)
    d = next <= last ? next : addDays(d, -1)
    adjusted ??= 'sunday'
  }
  return { date: d, adjusted }
}
