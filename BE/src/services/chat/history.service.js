import { prisma } from '../../config/prisma.js'

export function recentTurns(where, take) {
  return prisma.chatTurn.findMany({
    where, take, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, question: true, answer: true },
  }).then(turns => turns.reverse())
}

export function saveChatTurn(data) {
  return prisma.chatTurn.create({ data, select: { id: true } })
}
