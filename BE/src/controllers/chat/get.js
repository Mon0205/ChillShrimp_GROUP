import { recentTurns } from '../../services/chat/history.service.js'
import { sendData } from '../../utils/http.js'

export async function getChatHistory(req, res) {
  const history = await recentTurns({ farmId: req.params.farmId, userId: req.auth.id }, 30)
  return sendData(res, { history })
}
