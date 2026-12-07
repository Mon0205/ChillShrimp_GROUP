// Short-lived memory of Neon session lookups, so one person's page loads do not use up the provider's request
// limit for everyone (every user reaches Neon through this server's address).
// Permissions and account suspension are still read from the database on every request.
import { createHash } from 'node:crypto'
import { authRequestStorage, createExpressRequestContext } from '../../middlewares/auth-context.js'

const SESSION_COOKIE = '__Secure-neon-auth.session_token'
const MAX_ENTRIES = 1000
const entries = new Map()
const pending = new Map()

function ttlMs() {
  const value = process.env.SESSION_CACHE_SECONDS
  const seconds = value === undefined || value === '' ? 30 : Number(value)
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : 30_000
}

// Only a hash of the token is kept. No token (or no request context) means no caching.
export function currentSessionKey() {
  if (!authRequestStorage.getStore()) return null
  const pair = createExpressRequestContext().getCookies().split('; ').find((item) => item.startsWith(`${SESSION_COOKIE}=`))
  const token = pair?.slice(SESSION_COOKIE.length + 1)
  return token ? createHash('sha256').update(token).digest('hex') : null
}

// `load` must resolve to a valid session and throw otherwise: failures are never remembered.
// Requests that arrive together with the same token share one lookup.
export async function cachedSession(load) {
  const ttl = ttlMs()
  const key = ttl ? currentSessionKey() : null
  if (!key) return load()
  const entry = entries.get(key)
  if (entry && entry.until > Date.now()) return entry.session
  entries.delete(key)
  if (pending.has(key)) return pending.get(key)

  const lookup = load()
  pending.set(key, lookup)
  try {
    const session = await lookup
    // A sign-out that happened while we were waiting removed the pending lookup: do not remember it.
    if (pending.get(key) === lookup) {
      if (entries.size >= MAX_ENTRIES) entries.delete(entries.keys().next().value)
      entries.set(key, { session, until: Math.min(Date.now() + ttl, session.sessionExpiresAt.getTime()) })
    }
    return session
  } finally {
    if (pending.get(key) === lookup) pending.delete(key)
  }
}

export function forgetSession(key) {
  if (!key) return
  entries.delete(key)
  pending.delete(key)
}

export function forgetUserSessions(userId) {
  for (const [key, entry] of entries) if (entry.session.user.id === userId) entries.delete(key)
  pending.clear()
}
