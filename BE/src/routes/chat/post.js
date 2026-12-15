import { asyncHandler } from '../../middlewares/async-handler.js'
import { handleChat, handleChatTool } from '../../controllers/chat/index.js'

export function registerSendChat(router) {
  router.post('/', asyncHandler(handleChat))
}

export function registerChatTool(router) {
  router.post('/', asyncHandler(handleChatTool))
}
