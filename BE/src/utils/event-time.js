// A log or stock entry records something that just happened, so its time has to be close to now.
// - Not ahead: a time in the future would make "measured in the last 24 hours" checks, reports and stock
//   history wrong for as long as it lies ahead. The margin lets a device clock that runs a little fast still save.
// - Not far behind: a time long past would let someone claim work that was never done on the day it was due.
//   A week is enough to write up a few days afterwards.
export const MAX_FUTURE_MS = 10 * 60 * 1000
export const MAX_PAST_DAYS = 7
const MAX_PAST_MS = MAX_PAST_DAYS * 24 * 60 * 60 * 1000

export function assertEventTime(date, label) {
  const now = Date.now()
  if (date.getTime() > now + MAX_FUTURE_MS) throw new Error(`${label} không được ở tương lai.`)
  if (date.getTime() < now - MAX_PAST_MS) throw new Error(`${label} không được cũ hơn ${MAX_PAST_DAYS} ngày.`)
}
