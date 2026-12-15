import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { prisma } from '../../config/prisma.js'
import { createHttpError } from '../../utils/http.js'
import { normalizeInventoryImportInput } from '../../utils/inventory-import.validation.js'
import { normalizeInventoryAdjustmentInput } from '../../utils/inventory-request.validation.js'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function parsePagination(query) {
  const page = query.page === undefined ? 1 : Number(query.page)
  const limit = query.limit === undefined ? 50 : Number(query.limit)
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw createHttpError(400, 'Tham số page/limit không hợp lệ; limit phải từ 1 đến 100.')
  }
  return { page, limit, skip: (page - 1) * limit }
}

function parseDate(value, label) {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) throw createHttpError(400, `${label} không hợp lệ.`)
  return date
}

function areaScope(operation) {
  if (['OWNER', 'FARM_MANAGER'].includes(operation.membership.role)) return {}
  if (!operation.membership.areaId) throw createHttpError(403, 'Tài khoản chưa được gán khu vực.')
  return { areaId: operation.membership.areaId }
}

function serializeTransaction(transaction) {
  return {
    ...transaction,
    quantity: transaction.quantity.toString(),
    unitPrice: transaction.unitPrice.toString(),
  }
}

export async function listInventoryUsageTransactions(operation) {
  const { page, limit, skip } = parsePagination(operation.filters)
  const supplyId = operation.filters.supplyId || null
  const batchId = operation.filters.batchId || null
  const from = parseDate(operation.filters.from, 'Ngày bắt đầu')
  const to = parseDate(operation.filters.to, 'Ngày kết thúc')
  if (supplyId && !UUID_PATTERN.test(supplyId)) throw createHttpError(400, 'Mã vật tư không hợp lệ.')
  if (batchId && !UUID_PATTERN.test(batchId)) throw createHttpError(400, 'Mã lô giống không hợp lệ.')
  if (from && to && from > to) throw createHttpError(400, 'Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.')

  const where = {
    transactionType: 'usage',
    supply: { is: { farmId: operation.farmId } },
    ...(supplyId ? { supplyId } : {}),
    ...(batchId ? { batchId } : {}),
    ...(from || to ? { transactionDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
  }
  if (['TECHNICIAN', 'AREA_MANAGER'].includes(operation.membership.role)) {
    const scope = areaScope(operation)
    where.OR = [
      { supplyRequest: { is: { farmId: operation.farmId, ...scope } } },
      { supplyRequestId: null, batch: { is: { tank: { is: { farmId: operation.farmId, deletedAt: null, ...scope } } } } },
    ]
  }

  const [items, total] = await prisma.$transaction([
    prisma.inventoryTransaction.findMany({
      where,
      include: {
        supply: { select: { id: true, name: true, category: true, unit: true } },
        batch: { select: { id: true, batchCode: true, tank: { select: { id: true, code: true, name: true } } } },
        supplyRequest: { select: {
          id: true,
          area: { select: { id: true, name: true } },
          tank: { select: { id: true, code: true, name: true } },
          requester: { select: { id: true, displayName: true, email: true } },
        } },
        creator: { select: { id: true, displayName: true, email: true } },
      },
      orderBy: [{ transactionDate: 'desc' }, { createdAt: 'desc' }],
      skip,
      take: limit,
    }),
    prisma.inventoryTransaction.count({ where }),
  ])
  return { items: items.map(serializeTransaction), pagination: { page, limit, total, pageCount: Math.ceil(total / limit) } }
}

export async function listInventoryImports(operation) {
  const { page, limit, skip } = parsePagination(operation.filters)
  const supplyId = operation.filters.supplyId || null
  const from = parseDate(operation.filters.from, 'Ngày bắt đầu')
  const to = parseDate(operation.filters.to, 'Ngày kết thúc')
  if (supplyId && !UUID_PATTERN.test(supplyId)) throw createHttpError(400, 'Mã vật tư không hợp lệ.')
  if (from && to && from > to) throw createHttpError(400, 'Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.')

  const where = {
    transactionType: 'import',
    supply: { is: { farmId: operation.farmId } },
    ...(supplyId ? { supplyId } : {}),
    ...(from || to ? { transactionDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
  }
  const [items, total] = await prisma.$transaction([
    prisma.inventoryTransaction.findMany({
      where,
      include: {
        supply: { select: { id: true, name: true, category: true, unit: true } },
        creator: { select: { id: true, displayName: true, email: true } },
      },
      orderBy: [{ transactionDate: 'desc' }, { createdAt: 'desc' }],
      skip,
      take: limit,
    }),
    prisma.inventoryTransaction.count({ where }),
  ])
  return { items: items.map(serializeTransaction), pagination: { page, limit, total, pageCount: Math.ceil(total / limit) } }
}

export async function recordInventoryImport(operation) {
  let input
  try { input = normalizeInventoryImportInput(operation.input) }
  catch (error) { throw createHttpError(400, error.message) }

  const transaction = await prisma.$transaction((tx) => createImport(tx, operation.farmId, operation.actor.id, input))
  return serializeTransaction(transaction)
}

async function createImport(tx, farmId, actorId, input) {
  const quantity = new Prisma.Decimal(String(input.quantity))
  const unitPrice = new Prisma.Decimal(String(input.unitPrice))
  const lockedSupply = await tx.$queryRaw(Prisma.sql`
    SELECT "id" FROM "inventory_supplies"
    WHERE "id" = CAST(${input.supplyId} AS UUID)
      AND "farm_id" = CAST(${farmId} AS UUID)
    FOR UPDATE
  `)
  if (!lockedSupply.length) throw createHttpError(404, 'Không tìm thấy vật tư trong trang trại.')

  const supply = await tx.inventorySupply.findFirst({ where: { id: input.supplyId, farmId } })
  if (!supply) throw createHttpError(404, 'Không tìm thấy vật tư trong trang trại.')

  if (supply.quantity.plus(quantity).greaterThan('999999999.999')) {
    throw createHttpError(409, 'Số lượng nhập vượt quá giới hạn tồn kho.')
  }

  const stockUpdate = await tx.inventorySupply.updateMany({
    where: { id: supply.id, farmId },
    data: { quantity: { increment: quantity }, unitPrice },
  })
  if (!stockUpdate.count) throw createHttpError(409, 'Tồn kho vừa thay đổi; tải lại dữ liệu rồi thử lại.')

  return tx.inventoryTransaction.create({
    data: {
      supplyId: supply.id,
      createdBy: actorId,
      transactionType: 'import',
      quantity,
      unitPrice,
      transactionDate: input.transactionDate,
      notes: input.notes,
    },
    include: {
      supply: { select: { id: true, name: true, category: true, unit: true } },
      creator: { select: { id: true, displayName: true, email: true } },
    },
  })
}

const importSessions = new Map()
const IMPORT_SESSION_TTL_MS = 120_000

export async function previewInventoryImportBatch({ farmId, actor, input }) {
  const { rows, transactionDate } = input ?? {}
  validateImportRows(rows)

  const entries = rows.map((row, index) => {
    const name = typeof row?.name === 'string' ? row.name.trim() : ''
    if (!name || name.length > 150) throw createHttpError(400, 'Dòng dữ liệu ' + (index + 1) + ': Tên vật tư không hợp lệ.')
    return { name, index, quantity: row.quantity, unitPrice: row.unitPrice, notes: row.notes }
  })

  const supplies = await prisma.inventorySupply.findMany({
    where: { farmId, name: { in: [...new Set(entries.map(({ name }) => name))] } },
    select: { id: true, name: true },
  })
  const imports = entries.map(({ name, index, ...fields }) => {
    const matches = supplies.filter((supply) => supply.name === name)
    const prefix = 'Dòng dữ liệu ' + (index + 1) + ': '
    if (!matches.length) throw createHttpError(400, prefix + 'Không tìm thấy vật tư “' + name + '”.')
    if (matches.length > 1) throw createHttpError(400, prefix + 'Tên vật tư “' + name + '” bị trùng trong kho.')
    return { name, ...normalizeImportRow({ ...fields, supplyId: matches[0].id, transactionDate }, index) }
  })

  const sessionId = randomUUID()
  const expiresAt = Date.now() + IMPORT_SESSION_TTL_MS
  const key = JSON.stringify([farmId, actor.id])
  clearTimeout(importSessions.get(key)?.timer)
  const timer = setTimeout(() => importSessions.delete(key), IMPORT_SESSION_TTL_MS)
  timer.unref()
  importSessions.set(key, { sessionId, expiresAt, imports, timer })

  return {
    sessionId,
    expiresInMs: IMPORT_SESSION_TTL_MS,
    transactionDate: imports[0].input.transactionDate,
    rows: imports.map(({ name, input }) => ({
      name, quantity: input.quantity, unitPrice: input.unitPrice, notes: input.notes,
    })),
  }
}

export async function recordInventoryImportBatch({ farmId, actor, input }) {
  const key = JSON.stringify([farmId, actor.id])
  const session = importSessions.get(key)
  if (!session || session.sessionId !== input?.sessionId || session.expiresAt <= Date.now()) {
    throw createHttpError(410, 'Phiên nhập kho đã hết hạn. Hãy tạo bản xem trước mới.')
  }

  // Claim the session before starting the transaction to prevent duplicate submissions.
  importSessions.delete(key)
  clearTimeout(session.timer)
  return writeInventoryImports(farmId, actor.id, session.imports, session.expiresAt)
}

export async function recordManualInventoryImports({ farmId, actor, input }) {
  const { rows, transactionDate } = input ?? {}
  validateImportRows(rows)
  const imports = rows.map((row, index) => normalizeImportRow({ ...row, transactionDate }, index))
  return writeInventoryImports(farmId, actor.id, imports)
}

function validateImportRows(rows) {
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > 20) {
    throw createHttpError(400, 'Mỗi lượt nhập phải có từ 1 đến 20 dòng vật tư.')
  }
}

function normalizeImportRow(input, index) {
  const prefix = 'Dòng dữ liệu ' + (index + 1) + ': '
  try {
    return { prefix, input: normalizeInventoryImportInput(input) }
  } catch (error) {
    throw createHttpError(400, prefix + error.message)
  }
}

function writeInventoryImports(farmId, actorId, imports, expiresAt = Infinity) {
  return prisma.$transaction(async (tx) => {
    if (expiresAt <= Date.now()) throw createHttpError(410, 'Phiên nhập kho đã hết hạn. Hãy tạo bản xem trước mới.')

    // Acquire locks in the same order for concurrent imports.
    imports.sort((left, right) => left.input.supplyId.localeCompare(right.input.supplyId))
    for (const entry of imports) {
      try {
        await createImport(tx, farmId, actorId, entry.input)
      } catch (error) {
        if (![404, 409].includes(error.status)) throw error
        throw createHttpError(error.status, entry.prefix + error.message)
      }
    }
    return { importedCount: imports.length }
  }, { timeout: 30_000 })
}

export async function listInventoryAdjustments(operation) {
  const { page, limit, skip } = parsePagination(operation.filters)
  const supplyId = operation.filters.supplyId || null
  const from = parseDate(operation.filters.from, 'Ngày bắt đầu')
  const to = parseDate(operation.filters.to, 'Ngày kết thúc')
  if (supplyId && !UUID_PATTERN.test(supplyId)) throw createHttpError(400, 'Mã vật tư không hợp lệ.')
  if (from && to && from > to) throw createHttpError(400, 'Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.')
  const where = {
    transactionType: 'adjustment',
    supply: { is: { farmId: operation.farmId } },
    ...(supplyId ? { supplyId } : {}),
    ...(from || to ? { transactionDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
  }
  const [items, total] = await prisma.$transaction([
    prisma.inventoryTransaction.findMany({
      where,
      include: {
        supply: { select: { id: true, name: true, category: true, unit: true } },
        creator: { select: { id: true, displayName: true, email: true } },
      },
      orderBy: [{ transactionDate: 'desc' }, { createdAt: 'desc' }],
      skip,
      take: limit,
    }),
    prisma.inventoryTransaction.count({ where }),
  ])
  return { items: items.map(serializeTransaction), pagination: { page, limit, total, pageCount: Math.ceil(total / limit) } }
}

export async function recordInventoryAdjustment(operation) {
  let input
  try { input = normalizeInventoryAdjustmentInput(operation.input) }
  catch (error) { throw createHttpError(400, error.message) }
  const farmId = operation.farmId
  const delta = new Prisma.Decimal(String(input.quantity))
  const amount = delta.abs()
  const transaction = await prisma.$transaction(async (tx) => {
    const lockedSupply = await tx.$queryRaw(Prisma.sql`
      SELECT "id" FROM "inventory_supplies"
      WHERE "id" = CAST(${input.supplyId} AS UUID)
        AND "farm_id" = CAST(${farmId} AS UUID)
      FOR UPDATE
    `)
    if (!lockedSupply.length) throw createHttpError(404, 'Không tìm thấy vật tư trong trang trại.')
    const supply = await tx.inventorySupply.findFirst({ where: { id: input.supplyId, farmId } })
    if (!supply) throw createHttpError(404, 'Không tìm thấy vật tư trong trang trại.')
    if (delta.lessThan(0) && supply.quantity.lessThan(amount)) throw createHttpError(409, 'Điều chỉnh sẽ làm tồn kho âm.')
    if (delta.greaterThan(0) && supply.quantity.plus(amount).greaterThan('999999999.999')) throw createHttpError(409, 'Điều chỉnh vượt quá giới hạn tồn kho.')

    const stockUpdate = await tx.inventorySupply.updateMany({
      where: { id: supply.id, farmId, ...(delta.lessThan(0) ? { quantity: { gte: amount } } : {}) },
      data: { quantity: delta.greaterThan(0) ? { increment: amount } : { decrement: amount } },
    })
    if (!stockUpdate.count) throw createHttpError(409, 'Tồn kho vừa thay đổi; tải lại dữ liệu rồi thử lại.')

    return tx.inventoryTransaction.create({
      data: {
        supplyId: supply.id,
        createdBy: operation.actor.id,
        transactionType: 'adjustment',
        quantity: delta,
        unitPrice: supply.unitPrice,
        transactionDate: input.transactionDate,
        notes: input.reason,
      },
      include: {
        supply: { select: { id: true, name: true, category: true, unit: true } },
        creator: { select: { id: true, displayName: true, email: true } },
      },
    })
  })
  return serializeTransaction(transaction)
}
