import { Router } from 'express'
import { requireAuth, requireFarmMember } from '../../middlewares/auth.middleware.js'
import { registerGetChatHistory } from './get.js'
import { registerChatTool, registerSendChat } from './post.js'

export const chatRouter = Router({ mergeParams: true })
chatRouter.use(requireAuth, requireFarmMember)
registerGetChatHistory(chatRouter)
registerSendChat(chatRouter)

export const chatToolRouter = Router()
registerChatTool(chatToolRouter)
