import { createServer } from 'node:http'
import { tools } from './tools/index.js'
import { systemPrompt } from './system-prompt.js'

const { API_KEY, MODEL, BASE_URL = 'https://api.openai.com/v1',
  CHAT_BACKEND_URL = 'http://backend:8000' } = process.env

async function chat(messages, token, signal) {
  const conversation = [{ role: 'system', content: systemPrompt() }, ...messages]
  let draft = null
  const usage = { inputTokens: 0, outputTokens: 0, reported: true }
  for (let round = 0; round < 7; round++) {
    const response = await fetch(BASE_URL.replace(/\/$/, '') + '/chat/completions', {
      method: 'POST', signal, redirect: 'error',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + API_KEY },
      body: JSON.stringify({ model: MODEL, messages: conversation, tools,
        tool_choice: round === 6 ? 'none' : 'auto', parallel_tool_calls: false }),
    })
    if (!response.ok) throw new Error('LLM returned HTTP ' + response.status)
    const { choices, usage: counts } = await response.json()
    usage.inputTokens += counts?.prompt_tokens ?? 0
    usage.outputTokens += counts?.completion_tokens ?? 0
    usage.reported &&= Number.isInteger(counts?.prompt_tokens) && Number.isInteger(counts?.completion_tokens)
    const { content, tool_calls: calls } = choices[0].message
    if (!calls?.length) return { answer: content, draft, usage }
    conversation.push({ role: 'assistant', content, tool_calls: calls })
    for (const call of calls) {
      const { name, arguments: raw } = call.function
      let result
      try {
        const args = JSON.parse(raw)
        if (name === 'care_form') {
          draft = args
          result = { prepared: true, saved: false }
        } else {
          const lookup = await fetch(new URL('/api/internal/chat-tools', CHAT_BACKEND_URL), {
            method: 'POST', signal, redirect: 'error',
            headers: { 'Content-Type': 'application/json', Authorization: token },
            body: JSON.stringify({ name, args }),
          })
          result = lookup.ok ? await lookup.json() : { error: 'Tra cứu thất bại hoặc không có quyền.', status: lookup.status }
        }
      } catch {
        result = { error: 'Không thể hoàn thành tra cứu.' }
      }
      conversation.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) })
    }
  }
  throw new Error('Chat reached maximum tool rounds')
}

createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  if (req.method !== 'POST' || req.url !== '/chat') return res.writeHead(404).end('{}')
  if (!/^Bearer [0-9a-f-]{36}$/.test(req.headers.authorization ?? '')) return res.writeHead(403).end('{}')
  if (!API_KEY || !MODEL) return res.writeHead(503).end('{}')
  try {
    const signal = AbortSignal.timeout(50000)
    const authorization = await fetch(new URL('/api/internal/chat-tools', CHAT_BACKEND_URL), {
      method: 'POST', signal, redirect: 'error',
      headers: { 'Content-Type': 'application/json', Authorization: req.headers.authorization },
      body: JSON.stringify({ name: 'authorize' }),
    })
    if (!authorization.ok) return res.writeHead(403).end('{}')
    req.setEncoding('utf8')
    let body = ''
    for await (const chunk of req) {
      body += chunk.toString()
      if (body.length > 60000) return res.writeHead(413).end('{}')
    }
    const { messages } = JSON.parse(body)
    const data = await chat(messages, req.headers.authorization, signal)
    res.end(JSON.stringify(data))
  } catch (error) {
    console.error('Chat request failed:', error.name)
    res.writeHead(502).end('{}')
  }
}).listen(Number(process.env.PORT || 8002), '0.0.0.0')
