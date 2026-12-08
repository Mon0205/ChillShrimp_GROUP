import { asyncHandler } from '../../../middlewares/async-handler.js'
import { loginRateLimit } from '../../../middlewares/rate-limit.middleware.js'
import { login, logout } from '../../../controllers/auth/auth/index.js'
import { createExpressRequestContext, withAuthContext } from '../../../middlewares/auth-context.js'
import { issueAlertSocketTicket } from '../../../realtime/alert-socket-ticket.js'
import { getMe } from '../../../services/auth/auth.service.js'

export function registerLogin(router) {
  router.post('/login', loginRateLimit, asyncHandler(login))
}

export function registerLogout(router) {
  router.post('/logout', asyncHandler(logout))
}

export function registerAlertSocketTicket(router) {
  router.post('/socket-ticket', asyncHandler(async (req, res) => {
    const ticket = await withAuthContext(req, res, async () => {
      await getMe()
      return issueAlertSocketTicket(createExpressRequestContext().getCookies())
    })
    res.set('Cache-Control', 'no-store').json({ data: { ticket } })
  }))
}
