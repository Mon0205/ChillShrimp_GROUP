import { createHttpError } from './http.js'

// Being rate limited or the provider being down must not be reported as a wrong password or an ended session.
// Returns null for every other failure so the caller keeps its own message.
export function providerOutage(failure) {
  const status = Number(failure?.status)
  if (status === 429) return createHttpError(429, 'Bạn thao tác quá nhanh. Vui lòng đợi ít giây rồi thử lại.')
  if (!status || status >= 500) return createHttpError(503, 'Dịch vụ đăng nhập đang bận. Vui lòng thử lại.')
  return null
}

// Neon Auth answers in English; translate the failures a user can act on.
export function passwordProviderMessage(failure) {
  const text = `${failure?.code || ''} ${failure?.message || ''}`
  if (failure?.status === 429 || /too[ _]many/i.test(text)) return 'Bạn đã thử quá nhiều lần. Vui lòng thử lại sau.'
  if (/password[ _]too[ _]long/i.test(text)) return 'Mật khẩu mới quá dài.'
  if (/password[ _]too[ _]short/i.test(text)) return 'Mật khẩu mới quá ngắn.'
  if (/invalid[ _](current[ _])?password/i.test(text)) return 'Mật khẩu hiện tại không đúng.'
  return null
}
