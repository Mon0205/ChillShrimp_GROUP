import { randomBytes } from 'node:crypto'

const lifetime = 30_000
const tickets = new Map()

export function issueAlertSocketTicket(cookie) {
  const ticket = randomBytes(32).toString('base64url')
  const timer = setTimeout(() => tickets.delete(ticket), lifetime)
  timer.unref()
  tickets.set(ticket, { cookie, timer, expiresAt: Date.now() + lifetime })
  return ticket
}

export function takeAlertSocketTicket(ticket) {
  if (typeof ticket !== 'string') return
  const entry = tickets.get(ticket)
  if (!entry) return
  tickets.delete(ticket)
  clearTimeout(entry.timer)
  if (entry.expiresAt > Date.now()) return entry.cookie
}
