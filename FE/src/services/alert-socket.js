import { io } from 'socket.io-client'
import { api, baseUrl } from './api.js'
import { rewrites } from '../../vercel.json'

const subscribers = new Set()
const events = ['alert:created', 'alert:updated', 'alert:read', 'notification:created', 'notification:read']
let socket, userId, retryTimer

export function setAlertSocketUser(nextUserId) {
  if (userId === nextUserId) return
  userId = nextUserId
  clearTimeout(retryTimer)
  socket?.removeAllListeners()
  socket?.disconnect()
  socket = undefined
  if (!nextUserId) return

  const { origin: pageOrigin, hostname } = window.location
  const apiOrigin = new URL(baseUrl, pageOrigin).origin
  const onVercel = hostname.endsWith('.vercel.app') || Boolean(import.meta.env.VITE_VERCEL_ENV)
  const origin = onVercel && apiOrigin === pageOrigin
    ? new URL(rewrites.find(rewrite => rewrite.source === '/socket.io/').destination).origin
    : apiOrigin
  const needsTicket = origin !== apiOrigin
  const current = socket = io(origin, {
    transports: ['websocket'],
    withCredentials: true,
    autoConnect: false,
  })
  const notify = change => {
    if (socket !== current) return
    for (const listener of subscribers) listener(change)
  }
  const retry = () => {
    if (socket !== current || current.active) return
    clearTimeout(retryTimer)
    retryTimer = setTimeout(() => { if (socket === current) current.connect() }, 3000)
  }
  const expire = () => {
    if (socket !== current) return
    setAlertSocketUser(null)
    window.dispatchEvent(new Event('auth:session-expired'))
  }
  if (needsTicket) {
    current.auth = async callback => {
      try {
        const { data } = await api('/auth/socket-ticket', { method: 'POST' })
        if (socket === current) callback({ ticket: data.ticket })
      } catch (error) {
        if (socket !== current) return
        if ([401, 403].includes(error.status)) expire()
        else callback({ ticket: null })
      }
    }
  }
  for (const event of events) current.on(event, payload => notify({ ...payload, event }))
  let hasConnected = false
  current.on('connect', () => {
    const reconnected = hasConnected
    hasConnected = true
    notify({ event: 'connect', reconnected })
  })
  current.on('session:expired', expire)
  current.on('connect_error', error => [401, 403].includes(error.data?.status) ? expire() : retry())
  current.on('disconnect', retry)
  current.connect()
}

export function subscribeAlertChanges(listener) {
  subscribers.add(listener)
  return () => subscribers.delete(listener)
}
