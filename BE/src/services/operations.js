import { createHttpError } from '../utils/http.js'
import { Prisma } from '@prisma/client'

export function check(ok, message = 'Bạn không có quyền thực hiện thao tác này.', code = 403) {
  if (!ok) throw createHttpError(code, message)
}
export const manager = (role) => ['OWNER', 'FARM_MANAGER'].includes(role)
export function scope({ farmId, role, areaId, userId }) {
  const where = { farmId, deletedAt: null }
  if (manager(role)) return where
  check(areaId && ['AREA_MANAGER', 'TECHNICIAN'].includes(role))
  return { ...where, areaId, ...(role === 'TECHNICIAN' ? { responsibleUserId: userId } : {}) }
}

export function cycle(tank, now = new Date()) {
  const policy = tank.maintenancePolicy || {}
  const finished = tank.seedBatches.filter((b) => ['sold', 'failed'].includes(b.status))
  const completedMaintenance = tank.repairs.filter((r) => r.status === 'completed' && r.kind === 'periodic')
  const reset = completedMaintenance[0]
  const since = reset?.completedAt || tank.createdAt
  const count = reset ? finished.filter((b) => b.endedAt && b.endedAt > since).length : finished.length
  const left = policy.limit ? policy.limit - count : null
  const deadline = policy.days ? new Date(+since + policy.days * 86400000) : null
  const days = deadline && Math.ceil((deadline - now) / 86400000)
  const overdue = (left !== null && left < 0) || (days !== null && days < 0)
  const due = overdue || left === 0 || days === 0
  const soon = (left !== null && left <= policy.warn) || (days !== null && days <= policy.warnDays)
  const job = tank.repairs.find((r) => !['completed', 'cancelled'].includes(r.status))
  const locked = job && !['reported', 'pending'].includes(job.status)
  return {
    total: finished.length,
    completedMaintenance: completedMaintenance.length,
    count,
    left,
    days,
    deadline,
    since,
    state: overdue ? 'overdue' : due ? 'due' : soon ? 'soon' : deadline || policy.limit ? 'ok' : 'unset',
    blocked: Boolean(locked || (due && policy.block && !policy.pass)),
    jobId: job?.id,
  }
}

export const cycleInclude = {
  seedBatches: { select: { status: true, endedAt: true } },
  repairs: { orderBy: { createdAt: 'desc' }, select: { id: true, status: true, kind: true, completedAt: true } },
}

export async function guardStocking(tx, tank, stockedDate) {
  if (!tank.maintenancePolicy) return
  const current = await tx.pondTank.findUnique({ where: { id: tank.id }, include: cycleInclude })
  const at = new Date(Math.max(Date.now(), +new Date(stockedDate)))
  check(!cycle(current, at).blocked, 'Ao đến hạn hoặc đang bảo trì. Hãy kiểm tra phiếu bảo trì.', 409)
  if (tank.maintenancePolicy.pass)
    await tx.pondTank.update({
      where: { id: tank.id },
      data: { maintenancePolicy: { ...tank.maintenancePolicy, pass: false } },
    })
}

export function invoiceRate(value) {
  const rate = typeof value === 'string' ? value.trim().toUpperCase().replace(',', '.') : ''
  if (rate === 'KCT') return rate
  check(/^\d{1,2}(?:\.\d{1,2})?%?$/.test(rate), 'Nhập thuế suất từ 0 đến 99,99% hoặc KCT cho từng dòng.', 400)
  return String(Number(rate.replace('%', '')))
}

export function amounts(price, quantity, rate) {
  const gross = new Prisma.Decimal(price).times(quantity)
  const net = rate === 'KCT' ? gross : gross.times(100).div(new Prisma.Decimal(rate).plus(100)).toDecimalPlaces(2)
  return { gross: gross.toFixed(2), net: net.toFixed(2), tax: gross.minus(net).toFixed(2) }
}

export function transition(job, action, member) {
  const admin = manager(member.role)
  const supervisor = admin || member.role === 'AREA_MANAGER'
  const worker = supervisor || (member.role === 'TECHNICIAN' && member.userId === job.assignee)
  const rule = {
    submit: ['reported', 'pending', supervisor],
    approve: ['pending', 'approved', admin],
    start: ['approved', 'working', worker],
    finish: ['working', 'review', worker],
    rework: ['review', 'working', supervisor],
    inspect: ['review', 'inspected', supervisor],
    complete: ['inspected', 'completed', admin],
  }[action]
  if (action === 'cancel') {
    check(admin && !['completed', 'cancelled'].includes(job.status))
    return 'cancelled'
  }
  check(rule && rule[2])
  check(job.status === rule[0], 'Trạng thái phiếu đã thay đổi.', 409)
  return rule[1]
}
