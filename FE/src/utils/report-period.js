// Groups a report's per-day rows ({ date: 'YYYY-MM-DD', unit, actualAmount, feedingCount }) into weeks or months.
// Dates are already Vietnamese calendar days, so they are handled as plain text and never as local time.
export const PERIODS = { day: 'Ngày', week: 'Tuần', month: 'Tháng' }

// Monday of the week that holds the day.
export function weekStart(date) {
  const noon = Date.parse(`${date}T12:00:00Z`)
  return new Date(noon - ((new Date(noon).getUTCDay() + 6) % 7) * 86400000).toISOString().slice(0, 10)
}

const keyOf = { day: (date) => date, week: weekStart, month: (date) => date.slice(0, 7) }

// Rows come back oldest first; the amount stays a number here because it is only shown or exported.
export function groupByPeriod(rows, period = 'day') {
  const key = keyOf[period] || keyOf.day
  const groups = new Map()
  for (const row of rows) {
    const id = `${key(row.date)}|${row.unit}`
    const group = groups.get(id) || { key: key(row.date), unit: row.unit, actualAmount: 0, feedingCount: 0 }
    group.actualAmount += Number(row.actualAmount)
    group.feedingCount += row.feedingCount
    groups.set(id, group)
  }
  return [...groups.values()].sort((a, b) => a.key.localeCompare(b.key) || a.unit.localeCompare(b.unit))
}

// "12/10/2026", "Tuần 12/10 – 18/10/2026" or "10/2026".
export function periodLabel(key, period) {
  const [y, m, d] = key.split('-')
  if (period === 'month') return `${m}/${y}`
  if (period === 'week') {
    const end = new Date(Date.parse(`${key}T12:00:00Z`) + 6 * 86400000).toISOString().slice(0, 10).split('-')
    return `Tuần ${d}/${m} – ${end[2]}/${end[1]}/${end[0]}`
  }
  return `${d}/${m}/${y}`
}

// ── Date range of a report that can be viewed by day, week or month ──
export const MAX_PERIODS = { day: 31, week: 26, month: 24 }
const DAY_MS = 86400000
const addDays = (day, count) => new Date(Date.parse(`${day}T00:00:00Z`) + count * DAY_MS).toISOString().slice(0, 10)

// The range shown first: the last 30 days, the last 12 weeks, or the last six months. `today` is a Vietnamese 'YYYY-MM-DD'.
export function defaultRange(period, today) {
  if (period === 'day') return { from: addDays(today, -29), to: today }
  if (period === 'week') return { from: addDays(weekStart(today), -77), to: today }
  const [year, month] = today.split('-').map(Number)
  const first = new Date(Date.UTC(year, month - 6, 1))
  return { from: `${first.getUTCFullYear()}-${String(first.getUTCMonth() + 1).padStart(2, '0')}`, to: today.slice(0, 7) }
}

// '' when the range can be asked for, otherwise the message to show.
export function rangeProblem(period, from, to) {
  const unit = period === 'month' ? 'tháng' : 'ngày'
  const valid = period === 'month' ? /^\d{4}-(0[1-9]|1[0-2])$/ : /^\d{4}-\d{2}-\d{2}$/
  if (!valid.test(from || '') || !valid.test(to || '')) return `Chọn đủ từ ${unit} và đến ${unit}.`
  let count
  if (period === 'month') {
    const [fy, fm] = from.split('-').map(Number)
    const [ty, tm] = to.split('-').map(Number)
    count = (ty - fy) * 12 + (tm - fm) + 1
  } else {
    const first = period === 'week' ? weekStart(from) : from
    count = Math.floor((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${first}T00:00:00Z`)) / (DAY_MS * (period === 'week' ? 7 : 1))) + 1
  }
  if (count < 1) return `Từ ${unit} phải trước hoặc bằng đến ${unit}.`
  if (count > MAX_PERIODS[period]) return `Chỉ xem tối đa ${MAX_PERIODS[period]} ${period === 'week' ? 'tuần' : unit} mỗi lần.`
  return ''
}
