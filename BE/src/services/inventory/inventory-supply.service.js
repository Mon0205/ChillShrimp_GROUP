import { Prisma } from '@prisma/client'
import { prisma } from '../../config/prisma.js'
import { createHttpError } from '../../utils/http.js'
import { INVENTORY_CATEGORIES, normalizeInventorySupplyInput } from '../../utils/inventory-supply.validation.js'
import { assertInventorySupplyDeletable } from '../../utils/inventory-supply.lifecycle.js'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function parsePagination(query) {
  const page = query.page === undefined ? 1 : Number(query.page)
  const limit = query.limit === undefined ? 50 : Number(query.limit)
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw createHttpError(400, 'Tham số page/limit không hợp lệ; limit phải từ 1 đến 100.')
  }
  return { page, limit, skip: (page - 1) * limit }
}

function serializeSupply(supply) {
  return {
    ...supply,
    quantity: supply.quantity.toString(),
    unitPrice: supply.unitPrice.toString(),
    minThreshold: supply.minThreshold.toString(),
    isBelowThreshold: supply.quantity.lessThan(supply.minThreshold),
  }
}

function parseInput(body, options) {
  try {
    return normalizeInventorySupplyInput(body, options)
  } catch (error) {
    throw createHttpError(400, error.message)
  }
}

function toDecimal(value) {
  return new Prisma.Decimal(String(value))
}

export async function listInventorySupplies(operation) {
  const { page, limit, skip } = parsePagination(operation.filters)
  const q = typeof operation.filters.q === 'string' ? operation.filters.q.trim() : ''
  const category = operation.filters.category || ''
  const lowStock = operation.filters.lowStock || 'false'
  if (q.length > 150) throw createHttpError(400, 'Từ khóa tìm kiếm tối đa 150 ký tự.')
  if (category && !INVENTORY_CATEGORIES.includes(category)) throw createHttpError(400, 'Loại vật tư không hợp lệ.')
  if (!['true', 'false'].includes(lowStock)) throw createHttpError(400, 'Bộ lọc dưới ngưỡng không hợp lệ.')

  const conditions = [Prisma.sql`"farm_id" = CAST(${operation.farmId} AS UUID)`]
  if (q) conditions.push(Prisma.sql`"name" ILIKE ${`%${q}%`}`)
  if (category) conditions.push(Prisma.sql`"category" = ${category}`)
  if (lowStock === 'true') conditions.push(Prisma.sql`"quantity" < "min_threshold"`)
  const where = Prisma.join(conditions, ' AND ')
  const [rows, countRows] = await prisma.$transaction([
    prisma.$queryRaw(Prisma.sql`
      SELECT "id", "farm_id" AS "farmId", "name", "category", "unit", "quantity",
        "unit_price" AS "unitPrice", "min_threshold" AS "minThreshold", "description",
        "created_at" AS "createdAt", "updated_at" AS "updatedAt"
      FROM "inventory_supplies" WHERE ${where}
      ORDER BY "name" ASC LIMIT ${limit} OFFSET ${skip}
    `),
    prisma.$queryRaw(Prisma.sql`SELECT COUNT(*)::integer AS "total" FROM "inventory_supplies" WHERE ${where}`),
  ])
  const items = rows.map(serializeSupply)
  const total = countRows[0]?.total || 0
  return { items, pagination: { page, limit, total, pageCount: Math.ceil(total / limit) } }
}

export async function getInventorySupply(operation) {
  if (!UUID_PATTERN.test(operation.supplyId || '')) throw createHttpError(400, 'Mã vật tư không hợp lệ.')
  const supply = await prisma.inventorySupply.findFirst({ where: { id: operation.supplyId, farmId: operation.farmId } })
  if (!supply) throw createHttpError(404, 'Không tìm thấy vật tư trong trang trại.')
  return serializeSupply(supply)
}

export async function createInventorySupply(operation) {
  const input = parseInput(operation.input, { partial: false })
  const supply = await prisma.inventorySupply.create({
    data: {
      ...input,
      farmId: operation.farmId,
      quantity: new Prisma.Decimal(0),
      unitPrice: toDecimal(input.unitPrice),
      minThreshold: toDecimal(input.minThreshold),
    },
  })
  return serializeSupply(supply)
}

export async function updateInventorySupply(operation) {
  if (!UUID_PATTERN.test(operation.supplyId || '')) throw createHttpError(400, 'Mã vật tư không hợp lệ.')
  const existing = await prisma.inventorySupply.findFirst({ where: { id: operation.supplyId, farmId: operation.farmId } })
  if (!existing) throw createHttpError(404, 'Không tìm thấy vật tư trong trang trại.')
  const input = parseInput(operation.input, { partial: true })
  if (input.unitPrice !== undefined) input.unitPrice = toDecimal(input.unitPrice)
  if (input.minThreshold !== undefined) input.minThreshold = toDecimal(input.minThreshold)
  // A new unit or category re-labels every quantity already recorded (100 kg would become 100 g) and changes
  // which logs may use the supply. Once the supply has stock or any history, only the other fields can change.
  const changesMeaning = (input.unit !== undefined && input.unit.toLowerCase() !== existing.unit.trim().toLowerCase())
    || (input.category !== undefined && input.category !== existing.category)
  const supply = await prisma.$transaction(async (tx) => {
    if (changesMeaning) {
      await tx.$queryRaw(Prisma.sql`
        SELECT "id" FROM "inventory_supplies"
        WHERE "id" = CAST(${existing.id} AS UUID) AND "farm_id" = CAST(${operation.farmId} AS UUID) FOR UPDATE`)
      const current = await tx.inventorySupply.findFirst({ where: { id: existing.id, farmId: operation.farmId } })
      if (!current) throw createHttpError(404, 'Không tìm thấy vật tư trong trang trại.')
      const used = { supplyId: existing.id }
      const [transactions, requests, feedings, treatments] = await Promise.all([
        tx.inventoryTransaction.count({ where: used }),
        tx.inventorySupplyRequest.count({ where: used }),
        tx.feedingLog.count({ where: used }),
        tx.treatmentLog.count({ where: used }),
      ])
      if (!current.quantity.isZero() || transactions || requests || feedings || treatments) {
        throw createHttpError(409, 'Vật tư đã có tồn kho hoặc lịch sử sử dụng nên không thể đổi đơn vị hoặc loại vật tư. Hãy tạo vật tư mới với đơn vị đúng.')
      }
    }
    return tx.inventorySupply.update({ where: { id: existing.id }, data: input })
  })
  return serializeSupply(supply)
}

export async function deleteInventorySupply(operation) {
  if (!UUID_PATTERN.test(operation.supplyId || '')) throw createHttpError(400, 'Mã vật tư không hợp lệ.')

  try {
    await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw(Prisma.sql`
        SELECT "id" FROM "inventory_supplies"
        WHERE "id" = CAST(${operation.supplyId} AS UUID)
          AND "farm_id" = CAST(${operation.farmId} AS UUID)
        FOR UPDATE
      `)
      if (!locked.length) throw createHttpError(404, 'Không tìm thấy vật tư trong trang trại.')

      const supply = await tx.inventorySupply.findFirst({
        where: { id: operation.supplyId, farmId: operation.farmId },
      })
      const transactionCount = await tx.inventoryTransaction.count({
        where: { supplyId: operation.supplyId },
      })
      assertInventorySupplyDeletable({ quantity: supply.quantity, transactionCount })
      await tx.inventorySupply.delete({ where: { id: supply.id } })
    })
  } catch (error) {
    if (error.status) throw error
    if (error.code === 'P2003') {
      throw createHttpError(409, 'Vật tư đã phát sinh giao dịch kho nên không thể xóa.')
    }
    throw error
  }

  return { id: operation.supplyId, deleted: true }
}
