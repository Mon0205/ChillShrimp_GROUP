import { Router } from 'express'
import { releaseTankIfIdle } from '../services/farms/pond-tank.service.js'
import { setting, invoiceSnapshot } from '../services/sales/invoice.service.js'
import { Prisma } from '@prisma/client'
import { prisma } from '../config/prisma.js'
import { requireAuth, requireFarmMember } from '../middlewares/auth.middleware.js'
import { check, manager, scope, cycle, cycleInclude, transition } from '../services/operations.js'

export const operations = Router({ mergeParams: true })
operations.use(requireAuth, requireFarmMember)
const valid = (ok, msg = 'Dữ liệu không hợp lệ.') => check(ok, msg, 400)
function uuid(v) {
  valid(typeof v === 'string' && /^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(v))
  return v
}
function str(v, required = false) {
  valid(typeof v === 'string' && v.length <= 600 && (!required || v.trim()), 'Kiểm tra nội dung và lý do.')
  return v.trim()
}
function endpoint(method, path, handler) {
  operations[method](path, async (req, res) => {
    const m = req.membership
    check(m.status === 'active')
    const run = (tx) =>
      handler({
        tx,
        m,
        admin: manager(m.role),
        body: req.body,
        p: req.params,
        audit: (action, entityId, details = {}) =>
          tx.auditLog.create({
            data: { farmId: m.farmId, actorId: m.userId, role: m.role, action, entityId, details },
          }),
      })
    const data = method === 'get' ? await run(prisma) : await prisma.$transaction(run)
    res.json({ data })
  })
}
endpoint('get', '/audit', async ({ tx, m }) => {
  check(m.role === 'OWNER')
  return tx.auditLog.findMany({ where: { farmId: m.farmId }, orderBy: { createdAt: 'desc' }, take: 150 })
})
endpoint('get', '/ponds', async ({ tx, m }) => {
  const tanks = await tx.pondTank.findMany({ where: scope(m), include: cycleInclude, orderBy: { code: 'asc' } })
  return tanks.map((t) => ({ id: t.id, code: t.code, name: t.name, ...cycle(t) }))
})
endpoint('get', '/ponds/:id', async ({ tx, p, m, admin }) => {
  const t = await tx.pondTank.findFirst({
    where: { ...scope(m), id: uuid(p.id) },
    include: {
      repairs: {
        orderBy: { createdAt: 'desc' },
        include: {
          materials: {
            select: {
              quantity: true,
              status: true,
              supply: { select: { name: true, unit: true } },
              ...(admin ? { transaction: { select: { unitPrice: true } } } : {}),
            },
          },
        },
      },
      seedBatches: {
        orderBy: { stockedDate: 'desc' },
        include: {
          supplier: { select: { name: true } },
          salesItems: {
            select: {
              deliveredQuantity: true,
              ...(admin ? { unitPrice: true, order: { select: { orderCode: true } } } : {}),
            },
          },
          ...(admin
            ? {
                inventoryTransactions: {
                  where: { transactionType: 'usage' },
                  select: { quantity: true, unitPrice: true },
                },
              }
            : {}),
        },
      },
    },
  })
  check(t)
  const batches = t.seedBatches.map((b) => {
    const sold = b.salesItems.reduce((n, i) => n + i.deliveredQuantity, 0)
    const {
      id,
      batchCode,
      species,
      stockedDate,
      endedAt,
      endReason,
      initialQuantity,
      currentEstimatedQuantity,
      status,
      supplier,
    } = b
    const item = {
      id,
      batchCode,
      species,
      stockedDate,
      endedAt,
      endReason,
      initialQuantity,
      currentEstimatedQuantity,
      status,
      supplier,
      sold,
    }
    if (m.role !== 'TECHNICIAN') item.review = b.reviewRequest
    if (admin) {
      item.sales = b.salesItems.reduce(
        (n, i) => n.plus(i.unitPrice.times(i.deliveredQuantity)),
        new Prisma.Decimal(0),
      )
      item.cost = b.inventoryTransactions.reduce(
        (n, i) => n.plus(i.unitPrice.times(i.quantity)),
        new Prisma.Decimal(0),
      )
      item.orders = b.salesItems.map((i) => i.order.orderCode)
    }
    return item
  })
  const repairs = t.repairs.map(({ cost, ...r }) => (admin ? { ...r, cost } : r))
  const supplies =
    m.role === 'AREA_MANAGER'
      ? await tx.inventorySupply.findMany({
          where: { farmId: m.farmId },
          select: { id: true, name: true, unit: true },
        })
      : []
  return {
    policy: t.maintenancePolicy,
    summary: cycle(t),
    repairs,
    batches,
    assignee: t.responsibleUserId,
    supplies,
  }
})
endpoint('get', '/ponds/:id/:batch', async ({ tx, p, m, admin }) => {
  const b = await tx.seedBatch.findFirst({
    where: { tankId: uuid(p.id), id: uuid(p.batch), tank: scope(m) },
    include: {
      historyFeedingLog: true,
      historyTreatmentLog: true,
      historyWaterChangeLog: true,
      historyWaterParameterLog: true,
      aiInspections: { select: { inspectedAt: true, detectedCount: true, mediaUrl: true } },
      ...(admin
        ? {
            salesItems: {
              include: {
                deliveryItems: {
                  include: { delivery: { include: { invoices: { select: { code: true, status: true } } } } },
                },
              },
            },
          }
        : {}),
    },
  })
  check(b)
  const events = [
    ...b.historyFeedingLog.map((l) => [
      l.feedingTime,
      'Cho ăn',
      l.feedName + ' · ' + l.amount + ' ' + l.unit,
      l.notes,
    ]),
    ...b.historyTreatmentLog.map((l) => [
      l.performedAt,
      'Điều trị',
      l.productName + ' · ' + l.amount + ' ' + l.unit + ' · ' + l.purpose,
      l.notes,
    ]),
    ...b.historyWaterChangeLog.map((l) => [l.performedAt, 'Thay nước', l.waterChangePercentage + '%', l.notes]),
    ...b.historyWaterParameterLog.map((l) => [
      l.recordedAt,
      'Môi trường',
      Object.entries(l)
        .filter(
          ([k, v]) =>
            v != null &&
            !['id', 'tankId', 'batchId', 'recordedAt', 'recordedBy', 'notes', 'createdAt'].includes(k),
        )
        .map(([k, v]) => k + ' ' + v)
        .join(' · '),
      l.notes,
    ]),
    ...b.aiInspections.map((l) => [l.inspectedAt, 'Kiểm tra AI', l.detectedCount, null, l.mediaUrl]),
    ...(b.salesItems || []).flatMap((i) =>
      i.deliveryItems.map((l) => [
        l.delivery.createdAt,
        'Giao hàng',
        l.quantity,
        l.delivery.invoices.map((v) => v.code + ' (' + v.status + ')').join(', '),
      ]),
    ),
  ]
  return events.sort((a, b) => b[0] - a[0])
})

endpoint('post', '/ponds/:id/:action', async ({ tx, p, m, admin, body, audit }) => {
  const id = uuid(p.id),
    action = p.action
  const where = { ...scope(m), id }
  await tx.$queryRaw`SELECT id FROM ponds_tanks WHERE id=${id}::uuid FOR UPDATE`
  const tank = await tx.pondTank.findFirst({ where, include: cycleInclude })
  check(tank)
  const summary = cycle(tank)
  const policy = tank.maintenancePolicy || {}
  const save = (maintenancePolicy) => tx.pondTank.update({ where: { id }, data: { maintenancePolicy } })
  if (['propose', 'acceptReview', 'rejectReview'].includes(action)) {
    check(admin || m.role === 'AREA_MANAGER')
    const batchId = uuid(body.batchId)
    await tx.$queryRaw`SELECT id FROM seed_batches WHERE id=${batchId}::uuid FOR UPDATE`
    const b = await tx.seedBatch.findFirst({ where: { id: batchId, tankId: id } })
    check(b)
    const terminal = ['sold', 'failed', 'cancelled'].includes(b.status)
    const data = {}
    if (action === 'propose') {
      check(!b.reviewRequest, 'Vụ này đã có đề nghị chờ duyệt.', 409)
      valid(terminal || b.status === 'active', 'Chỉ đề xuất kết thúc lô đang nuôi.')
      data.reviewRequest = { kind: terminal ? 'note' : 'failed', reason: str(body.reason, true), by: m.userId }
    } else {
      check(admin && b.reviewRequest && (!terminal || m.role === 'OWNER'))
      data.reviewRequest = Prisma.DbNull
      if (action === 'acceptReview') {
        if (terminal) data.endReason = b.reviewRequest.reason
        else {
          check(b.status === 'active' && b.reservedQuantity === 0, 'Lô đang giữ hàng hoặc đã đổi trạng thái.', 409)
          Object.assign(data, { status: 'failed', endedBy: m.userId, endReason: b.reviewRequest.reason })
        }
      }
    }
    await tx.seedBatch.update({ where: { id: batchId }, data })
    if (data.status === 'failed') await releaseTankIfIdle(tx, id)
    await audit(action, batchId, {
      code: b.batchCode,
      previous: b.endReason,
      reason: b.reviewRequest?.reason || data.reviewRequest.reason,
    })
  } else if (action === 'policy') {
    check(admin)
    check(m.role === 'OWNER' || !summary.blocked, 'Chỉ chủ trại được thay đổi chu kỳ đang khóa.')
    const next = { block: body.block === true }
    for (const k of ['limit', 'days', 'warn', 'warnDays']) {
      valid(Number.isInteger(body[k]) && body[k] >= 0 && body[k] <= 36500)
      next[k] = body[k]
    }
    valid(next.limit || next.days, 'Cần ít nhất một chu kỳ.')
    await save(next)
    await audit(action, id, next)
  } else if (action === 'override') {
    check(m.role === 'OWNER' && ['due', 'overdue'].includes(summary.state) && !summary.jobId)
    await audit(action, id, { reason: str(body.reason, true) })
    await save({ ...policy, pass: true })
  } else if (action === 'report') {
    check(!summary.jobId, 'Ao đã có phiếu đang xử lý.', 409)
    const kind = body.kind === 'periodic' ? 'periodic' : 'repair'
    const job = await tx.pondMaintenance.create({
      data: {
        tankId: id,
        description: str(body.reason, true),
        kind,
        status: 'reported',
        assignee: tank.responsibleUserId,
      },
    })
    if (!tank.maintenancePolicy) await save({})
    await audit(action, job.id, { tankId: id })
  } else {
    const job = await tx.pondMaintenance.findFirst({ where: { id: uuid(body.jobId), tankId: id } })
    check(job && job.id === summary.jobId)
    if (action === 'supply') {
      check(m.role === 'AREA_MANAGER' && ['approved', 'working'].includes(job.status))
      const supplyId = uuid(body.supplyId)
      valid(await tx.inventorySupply.findFirst({ where: { id: supplyId, farmId: m.farmId } }))
      valid(
        /^\d{1,9}(\.\d{1,3})?$/.test(String(body.quantity)) && Number(body.quantity) > 0,
        'Số lượng vật tư không hợp lệ.',
      )
      const request = await tx.inventorySupplyRequest.create({
        data: {
          farmId: m.farmId,
          areaId: m.areaId,
          tankId: id,
          maintenanceId: job.id,
          supplyId,
          requestedBy: m.userId,
          quantity: String(body.quantity),
          notes: 'Bảo trì ' + tank.code + ' · ' + job.id,
        },
      })
      await audit('supply', job.id, { requestId: request.id })
      return true
    }
    const status = transition(job, action, m)
    if (['cancel', 'complete'].includes(action)) {
      check(
        !(await tx.inventorySupplyRequest.count({ where: { maintenanceId: job.id, status: 'pending' } })),
        'Còn yêu cầu vật tư chờ xử lý.',
        409,
      )
    }
    const data = { status }
    if (action === 'submit') {
      const assignee = tank.responsibleUserId
      if (assignee) {
        valid(typeof assignee === 'string')
        check(
          await tx.farmMember.findFirst({
            where: {
              farmId: m.farmId,
              status: 'active',
              role: 'TECHNICIAN',
              areaId: tank.areaId,
              userId: assignee,
            },
          }),
        )
        data.assignee = assignee
      }
    }
    if (action === 'approve') {
      check(
        ['cleaning', 'empty'].includes(tank.status) &&
          !tank.seedBatches.some((b) => ['active', 'ready_for_sale'].includes(b.status)),
        'Chỉ duyệt thi công khi ao trống hoặc đang vệ sinh.',
        409,
      )
      valid(/^\d{1,15}$/.test(String(body.cost)))
      const setting = await tx.farmBillingSetting.findUnique({ where: { farmId: m.farmId } })
      check(
        m.role === 'OWNER' || Number(body.cost) <= (setting?.settings.budget || 0),
        'Chi phí vượt hạn mức. Chủ trại cần duyệt.',
      )
      data.cost = String(body.cost)
    }
    if (action === 'finish') {
      valid(Array.isArray(body.tasks) && body.tasks.length > 0 && body.tasks.length <= 20)
      data.checklist = body.tasks.map((x) => str(x, true))
    }
    if (action === 'complete') {
      data.completedAt = new Date()
      if (tank.status === 'cleaning') await tx.pondTank.update({ where: { id }, data: { status: 'empty' } })
      if (job.kind === 'periodic') await save({ ...policy, pass: false })
    }
    const reason = str(body.reason || '', ['cancel', 'rework'].includes(action))
    await tx.pondMaintenance.update({ where: { id: job.id }, data })
    await audit(action, job.id, {
      tankId: id,
      from: job.status,
      status,
      reason,
      ...(data.cost ? { cost: data.cost } : {}),
    })
  }
  return true
})

endpoint('get', '/settings', async ({ tx, m }) => {
  check(m.role === 'OWNER')
  return setting(tx, m.farmId)
})
endpoint('post', '/settings', async ({ tx, m, body, audit }) => {
  check(m.role === 'OWNER')
  const farmId = m.farmId
  valid(
    Array.isArray(body.rates) &&
      body.rates.length > 0 &&
      body.rates.every((x) => typeof x === 'string' && /^(KCT|\d{1,2}(\.\d{1,2})?)$/.test(x)),
  )
  valid(Number.isSafeInteger(body.budget) && body.budget >= 0)
  const settings = {
    seller: str(body.seller, true),
    address: str(body.address, true),
    taxId: str(body.taxId || ''),
    rates: [...new Set(body.rates)],
    budget: body.budget,
  }
  await tx.farmBillingSetting.upsert({ where: { farmId }, create: { farmId, settings }, update: { settings } })
  await audit('settings', farmId, { rates: settings.rates, budget: settings.budget })
  return true
})
endpoint('get', '/billing/order/:id', async ({ tx, m, admin, p }) => {
  check(admin)
  const deliveries = await tx.salesDelivery.findMany({
    where: { orderId: uuid(p.id), order: { farmId: m.farmId } },
    select: {
      id: true,
      createdAt: true,
      order: {
        select: { orderCode: true, vatRate: true, customerName: true, deliveryAddress: true },
      },
      items: {
        include: { orderItem: { include: { batch: { select: { batchCode: true, species: true } } } } },
      },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  const config = await setting(tx, m.farmId)
  return {
    deliveries: deliveries.map(({ id, createdAt, order, items }) => ({
      id,
      createdAt,
      document: invoiceSnapshot(order, items, config),
    })),
  }
})
