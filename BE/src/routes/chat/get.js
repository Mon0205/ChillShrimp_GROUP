import { asyncHandler } from '../../middlewares/async-handler.js'
import { getChatHistory } from '../../controllers/chat/index.js'

export function registerGetChatHistory(router) {
  router.get('/', asyncHandler(getChatHistory))
}
