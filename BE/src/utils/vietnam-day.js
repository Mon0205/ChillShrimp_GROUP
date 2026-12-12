// The calendar day in Vietnam (UTC+7, no daylight saving) of an instant, as 'YYYY-MM-DD'.
// Date-only fields (report days, threshold validity) are meant in this calendar, not in UTC.
export const VIETNAM_OFFSET_MS = 7 * 60 * 60 * 1000
export const vietnamDay = (now = new Date()) => new Date(now.getTime() + VIETNAM_OFFSET_MS).toISOString().slice(0, 10)
