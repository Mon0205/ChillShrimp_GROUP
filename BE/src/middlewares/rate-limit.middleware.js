// Stops one client from using up the auth provider's request limit, which all users share through this server.
// Counters live in memory: the app runs as a single instance.
import { createHttpError } from '../utils/http.js'

const buckets = new Map()
const MAX_BUCKETS = 5000

export function resetRateLimits() { buckets.clear() }

// Behind Vercel and Render the first forwarded address is the visitor. It can be forged by calling the server
// directly, so this reduces abuse rather than guaranteeing security.
function clientIp(req) {
  return String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || 'unknown'
}

function recent(key, windowMs) {
  const since = Date.now() - windowMs
  return (buckets.get(key) || []).filter((time) => time > since)
}

// Checks every rule first, so a refused request is not counted anywhere.
function take(rules) {
  let waitMs = 0
  for (const { key, limit, windowMs } of rules) {
    const times = recent(key, windowMs)
    if (times.length >= limit) waitMs = Math.max(waitMs, times[0] + windowMs - Date.now())
  }
  if (waitMs > 0) {
    const seconds = Math.ceil(waitMs / 1000)
    const error = createHttpError(429, `Bạn thao tác quá nhanh. Vui lòng đợi ${seconds} giây rồi thử lại.`)
    error.retryAfter = seconds
    throw error
  }
  const now = Date.now()
  for (const { key, windowMs } of rules) {
    if (!buckets.has(key) && buckets.size >= MAX_BUCKETS) buckets.delete(buckets.keys().next().value)
    buckets.set(key, [...recent(key, windowMs), now])
  }
  // Gives one counted hit back.
  return (key) => buckets.get(key)?.splice(buckets.get(key).lastIndexOf(now), 1)
}

const emailOf = (value) => (typeof value === 'string' ? value.trim().toLowerCase().slice(0, 254) : '')

// 5 attempts per 10 seconds per address, and 5 wrong passwords per minute per account and address.
export function loginRateLimit(req, res, next) {
  const email = emailOf(req.body?.email)
  if (!email || typeof req.body?.password !== 'string') return next()
  const ip = clientIp(req)
  const failures = `login-failed:${ip}:${email}`
  try {
    const giveBack = take([
      { key: `login:${ip}`, limit: 5, windowMs: 10_000 },
      { key: failures, limit: 5, windowMs: 60_000 },
    ])
    res.once('finish', () => {
      if (res.statusCode === 200) buckets.delete(failures)
      else if (res.statusCode !== 401) giveBack(failures)
    })
    next()
  } catch (error) { next(error) }
}

// One code per minute per email, and 5 requests per 10 minutes per address.
export function otpRateLimit(req, res, next) {
  const email = emailOf(req.auth?.email || req.body?.email)
  if (!email) return next()
  const perEmail = `otp-email:${email}`
  try {
    const giveBack = take([
      { key: perEmail, limit: 1, windowMs: 60_000 },
      { key: `otp-ip:${clientIp(req)}`, limit: 5, windowMs: 600_000 },
    ])
    // A code that was not sent must not make the user wait.
    res.once('finish', () => { if (res.statusCode >= 400) giveBack(perEmail) })
    next()
  } catch (error) { next(error) }
}
