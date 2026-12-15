import { prisma } from '../../config/prisma.js'

const DAY_MS = 24 * 60 * 60 * 1000
const RUN_TIME_UTC_MS = 19 * 60 * 60 * 1000 // 02:00 the following day in Vietnam.

export function nextChatRetentionRun(now = new Date()) {
  const timestamp = now.getTime()
  const todayAtRunTime = Math.floor(timestamp / DAY_MS) * DAY_MS + RUN_TIME_UTC_MS
  return new Date(timestamp < todayAtRunTime ? todayAtRunTime : todayAtRunTime + DAY_MS)
}

export async function runChatRetention({ dryRun = true } = {}) {
  const [row] = await prisma.$queryRaw`
    SELECT public.maintain_chat_turn_partitions(${dryRun !== false}) AS report
  `
  return row.report
}

export function startChatRetention() {
  let stopped = false
  let timer
  const run = async () => {
    try {
      const report = await runChatRetention({ dryRun: process.env.CHAT_RETENTION_MODE !== 'delete' })
      if (report.partitions?.length) console.info('Chat retention:', JSON.stringify(report))
    } catch (error) {
      console.error('Chat retention failed:', error.code ?? error.name)
    } finally {
      if (!stopped) schedule()
    }
  }
  const schedule = () => {
    const now = new Date()
    timer = setTimeout(run, nextChatRetentionRun(now).getTime() - now.getTime())
    timer.unref()
  }

  // Every startup catches up missed maintenance. The database lock prevents concurrent runs.
  void run()
  return () => {
    stopped = true
    clearTimeout(timer)
  }
}
