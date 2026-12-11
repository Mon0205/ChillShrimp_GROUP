import { randomUUID } from 'node:crypto'
import { createHttpError, sendData } from '../../utils/http.js'
import { recentTurns, saveChatTurn } from '../../services/chat/history.service.js'
import { careDraft, toolRequest } from '../../services/chat/tools.js'

const requests = new Map()
const activeConversations = new Set()

async function readExisting(context, tool, args = {}) {
  const path = toolRequest(tool, args, context.farmId)
  if (!path) throw createHttpError(400, 'Chức năng tra cứu không hợp lệ.')
  const response = await fetch('http://127.0.0.1:' + Number(process.env.PORT || 8000) + path, {
    headers: context.headers,
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  })
  if (!response.ok) throw createHttpError(response.status, 'Không thể tra cứu dữ liệu này.')
  return (await response.json()).data
}

export async function handleChatTool(req, res) {
  const token = req.get('authorization')
  const context = requests.get(token)
  if (!context || context.calls >= 12) throw createHttpError(403, 'Yêu cầu tra cứu đã hết hiệu lực.')
  context.calls++
  const tool = req.body?.name
  if (tool === 'authorize') return sendData(res, true)
  const data = await readExisting(context, tool, req.body?.args ?? {})
  if (tool === 'tanks') return sendData(res, data.map(({ id, code, name }) => ({ id, code, name })))
  if (tool === 'batches') return sendData(res, data.items.map(({ id, batchCode, supplier, tank }) => ({
    id, batchCode, supplier: supplier?.name, tank: tank?.name,
  })))
  if (tool === 'inspections') return sendData(res, data.items.map(({ detectedCount, manualCount, status, createdAt }) => ({
    detectedCount, manualCount, status, createdAt,
  })))
  if (tool === 'today') return sendData(res, { role: data.role, cards: data.cards, scope: data.scope, careScope: data.stats?.scope, tankRows: data.stats?.tankRows })
  return sendData(res, data)
}

export async function handleChat(req, res) {
  const { message } = req.body ?? {}
  if (typeof message !== 'string' || !message.trim() || message.length > 2000) {
    throw createHttpError(400, 'Tin nhắn không hợp lệ hoặc dài quá 2.000 ký tự.')
  }
  if (!process.env.CHAT_SERVICE_URL) throw createHttpError(503, 'Chat AI chưa được cấu hình.')
  const identity = { farmId: req.params.farmId, userId: req.auth.id }
  const key = JSON.stringify([identity.farmId, identity.userId])
  if (activeConversations.has(key)) throw createHttpError(409, 'Vui lòng chờ câu trả lời trước.')
  activeConversations.add(key)
  const token = 'Bearer ' + randomUUID()
  const headers = { cookie: req.headers.cookie || '' }
  if (req.headers.origin) headers.origin = req.headers.origin
  const context = { farmId: identity.farmId, headers, calls: 0 }
  requests.set(token, context)
  try {
    const history = await recentTurns(identity, 6)
    const messages = history.flatMap(({ question, answer }) => [
      { role: 'user', content: question }, { role: 'assistant', content: answer },
    ])
    messages.push({ role: 'user', content: message.trim() })
    const result = await fetch(new URL('/chat', process.env.CHAT_SERVICE_URL), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', authorization: token },
      redirect: 'error',
      signal: AbortSignal.timeout(55000),
      body: JSON.stringify({ messages }),
    })
    if (!result.ok) throw createHttpError(503, 'Chat AI hiện chưa trả lời được. Vui lòng thử lại.')
    const { answer, draft, usage } = await result.json()
    if (typeof answer !== 'string' || !answer.trim()) throw createHttpError(502, 'Chat AI chưa trả về câu trả lời.')
    const canRecord = ['OWNER', 'FARM_MANAGER', 'AREA_MANAGER', 'TECHNICIAN'].includes(req.membership?.role)
    const prefill = draft && canRecord ? careDraft(draft, await readExisting(context, 'tanks')) : null
    const savedAnswer = answer.trim().slice(0, 2000)
    const tokenCount = value => Number.isInteger(value) && value >= 0 && value <= 2147483647 ? value : null
    const inputTokens = tokenCount(usage?.inputTokens)
    const outputTokens = tokenCount(usage?.outputTokens)
    const turn = await saveChatTurn({
      ...identity, question: message.trim(), answer: savedAnswer, inputTokens, outputTokens,
      usageReported: usage?.reported === true && inputTokens !== null && outputTokens !== null,
    })
    return sendData(res, { id: turn.id, answer: savedAnswer, draft: prefill })
  } catch (error) {
    if (error.status) throw error
    throw createHttpError(503, 'Không thể kết nối Chat AI. Vui lòng thử lại.')
  } finally {
    requests.delete(token)
    activeConversations.delete(key)
  }
}
