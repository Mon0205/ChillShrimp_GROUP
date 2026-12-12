import { createInvitation, acceptInvitation, changePassword, requestPasswordOtp, resetPasswordWithOtp, resendInvitation } from '../../../controllers/users/user/index.js'
import { asyncHandler } from '../../../middlewares/async-handler.js'
import { otpRateLimit } from '../../../middlewares/rate-limit.middleware.js'
import { requireFarmManager } from '../../../middlewares/auth.middleware.js'

export function registerAcceptInvitation(router) {
  router.post('/accept-invitation', asyncHandler(acceptInvitation))
}

export function registerPublicPasswordOtp(router) {
  router.post('/password-otp', otpRateLimit, asyncHandler(requestPasswordOtp))
}

export function registerPublicPasswordReset(router) {
  router.post('/password-otp/reset', asyncHandler(resetPasswordWithOtp))
}

export function registerChangePassword(router) {
  router.post('/me/change-password', asyncHandler(changePassword))
}

export function registerProfilePasswordOtp(router) {
  router.post('/me/password-otp', otpRateLimit, asyncHandler(requestPasswordOtp))
}

export function registerProfilePasswordReset(router) {
  router.post('/me/password-otp/reset', asyncHandler(resetPasswordWithOtp))
}

export function registerCreateInvitation(router) {
  router.post('/invitations', requireFarmManager, asyncHandler(createInvitation))
}

// No requireFarmManager: the request names no farm. The service loads the right from the invitation's farm, as revoking does.
export function registerResendInvitation(router) {
  router.post('/invitations/:invitationId/resend', asyncHandler(resendInvitation))
}
