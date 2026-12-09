// An invitation is waiting only while it is still pending AND not past its expiry. The expiry is never written
// to the status column (it is worked out from expiresAt), so every place that asks "is anyone invited?" uses this.
export function pendingInvitation(extra = {}) {
  return { status: 'pending', expiresAt: { gt: new Date() }, ...extra }
}
