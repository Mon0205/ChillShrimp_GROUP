import { Prisma } from '@prisma/client'
import { guardStocking } from '../operations.js'
import { releaseTankIfIdle } from '../farms/pond-tank.service.js'
import { vietnamDay } from '../dashboard/summary.service.js'
import { prisma } from '../../config/prisma.js'
import { createHttpError } from '../../utils/http.js'
import { isSeedBatchEditable } from '../../utils/seed-batch-lifecycle.js'

const BATCH_STATUSES = ['active', 'ready_for_sale', 'sold', 'failed', 'cancelled']
const BATCH_STATUS_TRANSITIONS = {
  active: ['ready_for_sale', 'failed', 'cancelled'],
  ready_for_sale: [],
  sold: [],
  failed: [],
  cancelled: [],
}
const SPECIES = ['white_leg_shrimp', 'black_tiger_shrimp']
const TECHNICAL_FIELDS = ['species', 'developmentStage', 'notes']
// A batch may be planned ahead, but not indefinitely.
const MAX_STOCKING_LEAD_DAYS = 30
const EDITABLE_FIELDS = ['batchCode', 'supplierId', 'species', 'developmentStage', 'currentEstimatedQuantity', 'stockedDate', 'expectedSaleDate', 'notes']
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function scopedTankWhere(context) {
  if (!['OWNER', 'FARM_MANAGER'].includes(context.membership.role) && !context.membership.areaId) {
    throw createHttpError(403, 'Tài khoản chưa được gán khu vực.')
  }
  return {
    farmId: context.farmId,
    ...(['OWNER', 'FARM_MANAGER'].includes(context.membership.role) ? {} : { areaId: context.membership.areaId }),
  }
}

function parsePagination(query) {
  const page = query.page === undefined ? 1 : Number(query.page)
  const limit = query.limit === undefined ? 50 : Number(query.limit)
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw createHttpError(400, 'page phải từ 1; limit phải từ 1 đến 100.')
  }
  return { page, limit, skip: (page - 1) * limit }
}

function validateUuid(value, label, { optional = false } = {}) {
  if (optional && (value === null || value === undefined || value === '')) return null
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) throw createHttpError(400, `${label} không hợp lệ.`)
  return value
}

function text(value, label, max, { required = false, nullable = false } = {}) {
  if (value === null && nullable) return null
  if (typeof value !== 'string') throw createHttpError(400, `${label} phải là chuỗi${nullable ? ' hoặc null' : ''}.`)
  const normalized = value.trim()
  if ((required && !normalized) || normalized.length > max) {
    throw createHttpError(400, `${label} ${required ? 'bắt buộc và ' : ''}không được vượt quá ${max} ký tự.`)
  }
  return normalized || (nullable ? null : normalized)
}

function integer(value, label, { min = 0, required = false } = {}) {
  if (value === undefined && !required) return undefined
  if (!Number.isSafeInteger(value) || value < min || value > 2147483647) throw createHttpError(400, `${label} phải là số nguyên từ ${min} trở lên.`)
  return value
}

function dateOnly(value, label, { optional = false } = {}) {
  if ((value === null || value === undefined || value === '') && optional) return null
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw createHttpError(400, `${label} phải theo định dạng YYYY-MM-DD.`)
  const parsed = new Date(`${value}T00:00:00.000Z`)
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw createHttpError(400, `${label} không hợp lệ.`)
  return parsed
}

function normalizeInput(body, { partial = false, allowedFields = EDITABLE_FIELDS, allowTankId = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw createHttpError(400, 'Dữ liệu lô giống không hợp lệ.')
  const unknown = Object.keys(body).filter((field) => !allowedFields.includes(field))
  if (unknown.length) throw createHttpError(400, `Trường không được hỗ trợ: ${unknown.join(', ')}.`)
  if (!allowTankId && Object.hasOwn(body, 'tankId')) throw createHttpError(400, 'Không hỗ trợ chuyển ao/bể qua cập nhật thông tin.')
  const data = {}
  const has = (key) => Object.hasOwn(body, key)
  for (const [key, label, max, options] of [
    ['batchCode', 'Mã lô', 50, { required: true }],
    ['developmentStage', 'Giai đoạn phát triển', 50, { required: true }],
    ['notes', 'Ghi chú', 4000, { nullable: true }],
  ]) if (has(key)) data[key] = text(body[key], label, max, options)
  if (has('batchCode')) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{1,49}$/.test(data.batchCode)) throw createHttpError(400, 'Mã lô phải có 2-50 ký tự chữ, số, gạch ngang hoặc gạch dưới.')
    data.batchCode = data.batchCode.toUpperCase()
  }
  if (has('species')) {
    if (!SPECIES.includes(body.species)) throw createHttpError(400, 'Loài tôm không hợp lệ.')
    data.species = body.species
  }
  if (has('supplierId')) data.supplierId = validateUuid(body.supplierId, 'Mã nhà cung cấp', { optional: true })
  if (has('currentEstimatedQuantity')) data.currentEstimatedQuantity = integer(body.currentEstimatedQuantity, 'Số lượng hiện tại', { required: true })
  for (const [key, label] of [['stockedDate', 'Ngày thả'], ['expectedSaleDate', 'Ngày dự kiến bán']]) {
    if (has(key)) data[key] = dateOnly(body[key], label)
  }
  if (!partial) {
    for (const key of ['batchCode', 'species', 'developmentStage', 'stockedDate', 'expectedSaleDate']) {
      if (!data[key]) throw createHttpError(400, `Trường ${key} là bắt buộc.`)
    }
    data.notes ??= null
  }
  if (partial && !Object.keys(data).length) throw createHttpError(400, 'Không có thông tin hợp lệ để cập nhật.')
  return data
}

function validateDateOrder(data, existing = {}) {
  const stockedDate = data.stockedDate ?? existing.stockedDate
  const expectedSaleDate = data.expectedSaleDate ?? existing.expectedSaleDate
  if (expectedSaleDate < stockedDate) throw createHttpError(400, 'Ngày dự kiến bán không được trước ngày thả.')
  // Only a new or changed date is limited, so an older record can still be edited.
  const changed = data.stockedDate && data.stockedDate.getTime() !== existing.stockedDate?.getTime()
  const latest = vietnamDay().today.getTime() + MAX_STOCKING_LEAD_DAYS * 24 * 60 * 60 * 1000
  if (changed && data.stockedDate.getTime() > latest) {
    throw createHttpError(400, `Ngày thả không được quá ${MAX_STOCKING_LEAD_DAYS} ngày so với hôm nay.`)
  }
}

function scopedBatchWhere(context) {
  return { tank: scopedTankWhere(context) }
}

async function findBatch(context, batchId) {
  validateUuid(batchId, 'Mã lô giống')
  const batch = await prisma.seedBatch.findFirst({
    where: { id: batchId, ...scopedBatchWhere(context) },
    include: { tank: { include: { area: { select: { id: true, code: true, name: true } } } }, supplier: true },
  })
  if (!batch) throw createHttpError(404, 'Không tìm thấy lô giống trong phạm vi được cấp quyền.')
  return batch
}

export async function listSeedBatches(context) {
  const q = typeof context.filters.q === 'string' ? context.filters.q.trim() : ''
  if (q.length > 100) throw createHttpError(400, 'Từ khóa tìm kiếm không được vượt quá 100 ký tự.')
  const status = context.filters.status
  if (status && !BATCH_STATUSES.includes(status)) throw createHttpError(400, 'Trạng thái lô giống không hợp lệ.')
  const { page, limit, skip } = parsePagination(context.filters)
  const tankWhere = scopedTankWhere(context)
  if (context.filters.tankId) tankWhere.id = validateUuid(context.filters.tankId, 'Mã ao/bể')
  const supplierId = context.filters.supplierId ? validateUuid(context.filters.supplierId, 'Mã nhà cung cấp') : undefined
  const where = {
    tank: tankWhere,
    ...(status ? { status } : {}),
    ...(supplierId ? { supplierId } : {}),
    ...(q ? { OR: [{ batchCode: { contains: q, mode: 'insensitive' } }, { species: { contains: q, mode: 'insensitive' } }] } : {}),
  }
  const [items, total] = await prisma.$transaction([
    prisma.seedBatch.findMany({
      where,
      include: { tank: { include: { area: { select: { id: true, code: true, name: true } } } }, supplier: true },
      orderBy: [{ createdAt: 'desc' }], skip, take: limit,
    }),
    prisma.seedBatch.count({ where }),
  ])
  return { items, pagination: { page, limit, total, pageCount: Math.ceil(total / limit) } }
}

export async function getSeedBatch(context) {
  return await findBatch(context, context.batchId)
}

function normalizeSeedBatchReceipt(input) {
  const data = normalizeInput(input, {
    partial: false,
    allowedFields: [...EDITABLE_FIELDS.filter(field => field !== 'currentEstimatedQuantity'), 'initialQuantity', 'tankId'],
    allowTankId: true,
  })
  const tankId = validateUuid(input.tankId, 'Mã ao/bể')
  const initialQuantity = integer(input.initialQuantity, 'Số lượng tiếp nhận', { min: 1, required: true })
  validateDateOrder(data)
  return { data, tankId, initialQuantity }
}

async function receiveSeedBatch(tx, { farmId, tankScope }, { data, tankId, initialQuantity }) {
  const supplierId = data.supplierId
  await tx.$queryRaw`SELECT id FROM ponds_tanks WHERE id = ${tankId}::uuid FOR UPDATE`
  const tank = await tx.pondTank.findFirst({
    where: { id: tankId, ...tankScope, deletedAt: null },
    include: { area: { select: { status: true } } },
  })
  if (!tank) throw createHttpError(404, 'Không tìm thấy ao/bể trong phạm vi được cấp quyền hoặc ao/bể đã lưu trữ.')
  if (tank.status !== 'empty') throw createHttpError(409, 'Ao/bể phải ở trạng thái trống để tiếp nhận lô giống.')
  if (tank.areaId && tank.area?.status !== 'active') throw createHttpError(409, 'Khu vực của ao/bể đã ngừng hoạt động.')

  await guardStocking(tx,tank,data.stockedDate)
  if (supplierId) {
    const supplier = await tx.seedSupplier.findFirst({ where: { id: supplierId, farmId }, select: { id: true } })
    if (!supplier) throw createHttpError(400, 'Nhà cung cấp không tồn tại trong trang trại này.')
  }

  const created = await tx.seedBatch.create({
    data: { ...data, tankId, initialQuantity, currentEstimatedQuantity: initialQuantity, status: 'active' },
    include: { tank: { include: { area: { select: { id: true, code: true, name: true } } } }, supplier: true },
  })
  await tx.pondTank.update({ where: { id: tankId }, data: { status: 'active' } })
  return created
}

function receiptError(error) {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    return createHttpError(409, 'Mã lô đã tồn tại hoặc ao/bể đã có lô đang hoạt động.')
  }
  return error
}

export async function createSeedBatch(context) {
  const receipt = normalizeSeedBatchReceipt(context.input)
  const scope = { farmId: context.farmId, tankScope: scopedTankWhere(context) }
  try {
    return await prisma.$transaction(tx => receiveSeedBatch(tx, scope, receipt))
  } catch (error) {
    throw receiptError(error)
  }
}

export async function createSeedBatches(context) {
  const { rows } = context.input ?? {}
  if (!Array.isArray(rows) || !rows.length || rows.length > 20) {
    throw createHttpError(400, 'Mỗi lượt tiếp nhận phải có từ 1 đến 20 lô giống.')
  }
  const scope = { farmId: context.farmId, tankScope: scopedTankWhere(context) }
  const tanks = new Set()
  const codes = new Set()
  const entries = rows.map((row, index) => {
    try {
      const receipt = normalizeSeedBatchReceipt(row)
      const tankKey = receipt.tankId.toLowerCase()
      if (tanks.has(tankKey)) throw createHttpError(400, 'Ao/bể đã được chọn ở dòng khác.')
      if (codes.has(receipt.data.batchCode)) throw createHttpError(400, 'Mã lô đã được dùng ở dòng khác.')
      tanks.add(tankKey)
      codes.add(receipt.data.batchCode)
      return { receipt, index }
    } catch (error) {
      throw createHttpError(400, 'Dòng ' + (index + 1) + ': ' + error.message)
    }
  })

  // Lock tanks in a consistent order across concurrent receipts.
  entries.sort((a, b) => a.receipt.tankId.toLowerCase().localeCompare(b.receipt.tankId.toLowerCase()))
  return prisma.$transaction(async (tx) => {
    for (const { receipt, index } of entries) {
      try {
        await receiveSeedBatch(tx, scope, receipt)
      } catch (error) {
        const failure = receiptError(error)
        if (!failure.status) throw failure
        throw createHttpError(failure.status, 'Dòng ' + (index + 1) + ': ' + failure.message)
      }
    }
    return { receivedCount: entries.length }
  }, { timeout: 30000 })
}

export async function updateSeedBatch(context) {
  const existing = await findBatch(context, context.batchId)
  if (!isSeedBatchEditable(existing.status)) {
    throw createHttpError(409, 'Không thể cập nhật thông tin lô đã kết thúc.')
  }
  const fields = context.membership.role === 'TECHNICIAN' ? TECHNICAL_FIELDS : EDITABLE_FIELDS
  const forbidden = Object.keys(context.input).filter((field) => !fields.includes(field))
  if (forbidden.length) throw createHttpError(403, `Bạn không có quyền cập nhật trường: ${forbidden.join(', ')}.`)
  const data = normalizeInput(context.input, { partial: true, allowedFields: fields })
  validateDateOrder(data, existing)
  if (data.supplierId) {
    const supplier = await prisma.seedSupplier.findFirst({ where: { id: data.supplierId, farmId: context.farmId }, select: { id: true } })
    if (!supplier) throw createHttpError(400, 'Nhà cung cấp không tồn tại trong trang trại này.')
  }

  try {
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM ponds_tanks WHERE id = ${existing.tankId}::uuid FOR UPDATE`
      await tx.$queryRaw`SELECT id FROM seed_batches WHERE id = ${existing.id}::uuid FOR UPDATE`
      const current = await tx.seedBatch.findFirst({ where: { id: existing.id, ...scopedBatchWhere(context) } })
      if (!current) throw createHttpError(404, 'Không tìm thấy lô giống trong phạm vi được cấp quyền.')
      if (!isSeedBatchEditable(current.status)) throw createHttpError(409, 'Không thể cập nhật thông tin lô đã kết thúc.')
      validateDateOrder(data, current)
      if (data.currentEstimatedQuantity !== undefined && data.currentEstimatedQuantity < (current.reservedQuantity ?? 0)) throw createHttpError(409, 'Số lượng ước tính không được thấp hơn lượng đã giữ cho phiếu bán.')
      if (data.currentEstimatedQuantity === 0) {
        if (context.membership.role === 'AREA_MANAGER') throw createHttpError(403, 'Cần quản lý trại xác nhận kết thúc vụ.')
        data.status = 'failed'
        data.endedBy = context.membership.userId
      }
      const item = await tx.seedBatch.update({
        where: { id: current.id }, data,
        include: { tank: { include: { area: { select: { id: true, code: true, name: true } } } }, supplier: true },
      })
      if (data.currentEstimatedQuantity === 0) await releaseTankIfIdle(tx, current.tankId)
      return item
    })
    return updated
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw createHttpError(409, 'Mã lô đã tồn tại.')
    throw error
  }
}

export async function updateSeedBatchStatus(context) {
  if (!['OWNER', 'FARM_MANAGER', 'AREA_MANAGER'].includes(context.membership.role)) {
    throw createHttpError(403, 'Chỉ Chủ trại, Quản lý trại hoặc Quản lý khu vực được cập nhật trạng thái lô giống.')
  }
  const status = context.input.status
  if (['failed','cancelled'].includes(status) && context.membership.role === 'AREA_MANAGER') {
    throw createHttpError(403, 'Chỉ chủ trại hoặc quản lý trại được kết thúc vụ.')
  }
  if (!BATCH_STATUSES.includes(status)) throw createHttpError(400, 'Trạng thái lô giống không hợp lệ.')
  const existing = await findBatch(context, context.batchId)
  if (!BATCH_STATUS_TRANSITIONS[existing.status]?.includes(status)) {
    throw createHttpError(409, `Không thể chuyển lô từ trạng thái ${existing.status} sang ${status}.`)
  }
  const updated = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM ponds_tanks WHERE id = ${existing.tankId}::uuid FOR UPDATE`
    await tx.$queryRaw`SELECT id FROM seed_batches WHERE id = ${existing.id}::uuid FOR UPDATE`
    const current = await tx.seedBatch.findFirst({ where: { id: existing.id, ...scopedBatchWhere(context) } })
    if (!current) throw createHttpError(404, 'Không tìm thấy lô giống trong phạm vi được cấp quyền.')
    if (!BATCH_STATUS_TRANSITIONS[current.status]?.includes(status)) throw createHttpError(409, 'Trạng thái lô vừa thay đổi hoặc không được phép chuyển trực tiếp.')
    if (['failed', 'cancelled', 'sold'].includes(status) && current.reservedQuantity > 0) throw createHttpError(409, 'Không thể kết thúc lô đang giữ hàng cho phiếu bán.')
    await tx.seedBatch.update({ where: { id: current.id }, data: { status,
      ...(['failed','cancelled'].includes(status) ? { endedBy: context.membership.userId, endReason: String(context.input.reason || '').slice(0,500) || null } : {})
    } })
    if (['failed', 'cancelled'].includes(status)) await releaseTankIfIdle(tx, current.tankId)
    return tx.seedBatch.findFirst({ where: { id: current.id, ...scopedBatchWhere(context) }, include: { tank: { include: { area: { select: { id: true, code: true, name: true } } } }, supplier: true } })
  })
  return updated
}
