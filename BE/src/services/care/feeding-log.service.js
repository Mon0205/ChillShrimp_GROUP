import { parseDate, parsePagination } from '../../utils/list-query.js'
import { scopedTankWhere } from './scoped-tank-where.js'
import { Prisma } from '@prisma/client'
import { prisma } from '../../config/prisma.js'
import { createHttpError } from '../../utils/http.js'
import { normalizeFeedingLogInput } from '../../utils/feeding-log.validation.js'
import { lockCareLogTank } from '../farms/pond-tank.service.js'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function parseUuid(value, label) {
  if (!UUID_PATTERN.test(value || '')) throw createHttpError(400, `${label} không hợp lệ.`)
}

function asDecimal(value) {
  return value === null ? null : new Prisma.Decimal(String(value))
}

export async function listFeedingLogs(operation) {
  const { farmId } = operation
  const { page, limit, skip } = parsePagination(operation.filters)
  const tankId = operation.filters.tankId
  const from = parseDate(operation.filters.from, 'Ngày bắt đầu')
  const to = parseDate(operation.filters.to, 'Ngày kết thúc')
  if (from && to && from > to) throw createHttpError(400, 'Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.')

  const where = {
    tank: { is: scopedTankWhere(operation, tankId ? { id: tankId } : {}) },
    ...(from || to ? { feedingTime: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
  }
  if (tankId) parseUuid(tankId, 'Mã ao/bể')

  const [items, total, totalsByUnit] = await prisma.$transaction([
    prisma.feedingLog.findMany({
      where,
      include: {
        tank: { select: { id: true, code: true, name: true } },
        performer: { select: { id: true, displayName: true, email: true } },
        supply: { select: { id: true, name: true, unit: true } },
      },
      orderBy: [{ feedingTime: 'desc' }, { createdAt: 'desc' }],
      skip,
      take: limit,
    }),
    prisma.feedingLog.count({ where }),
    prisma.feedingLog.groupBy({ by: ['unit'], where, _sum: { amount: true } }),
  ])

  return {
    items,
    pagination: { page, limit, total, pageCount: Math.ceil(total / limit) },
    summary: {
      amountsByUnit: totalsByUnit.map((item) => ({
        unit: item.unit,
        actualAmount: item._sum.amount?.toString() || '0',
      })),
    },
  }
}

export async function createFeedingLog(operation) {
  const { farmId } = operation
  parseUuid(operation.input.tankId, 'Mã ao/bể')
  let normalized
  try {
    normalized = normalizeFeedingLogInput(operation.input)
  } catch (error) {
    throw createHttpError(400, error.message)
  }

  const amount = asDecimal(normalized.amount)
  const log = await prisma.$transaction(async (tx) => {
    const tank = await lockCareLogTank(tx, operation, operation.input.tankId, { activeOnly: true })
    let supply = null
    if (normalized.supplyId) {
      supply = await tx.inventorySupply.findFirst({
        where: { id: normalized.supplyId, farmId, category: 'feed' },
      })
      if (!supply) throw createHttpError(404, 'Không tìm thấy sản phẩm thức ăn trong trang trại.')
      if (supply.unit.trim().toLowerCase() !== normalized.unit.trim().toLowerCase()) {
        throw createHttpError(400, `Đơn vị ghi nhận phải khớp với đơn vị tồn kho (${supply.unit}).`)
      }
    }

    const created = await tx.feedingLog.create({
      data: {
        tankId: tank.id,
        performedBy: operation.actor.id,
        supplyId: supply?.id || null,
        feedName: supply?.name || normalized.feedName,
        amount,
        unit: supply?.unit || normalized.unit,
        feedCheckStatus: normalized.feedCheckStatus,
        feedingTime: normalized.feedingTime,
        notes: normalized.notes,
      },
      include: {
        tank: { select: { id: true, code: true, name: true } },
        performer: { select: { id: true, displayName: true, email: true } },
        supply: { select: { id: true, name: true, unit: true } },
      },
    })

    return created
  })
  return log
}
