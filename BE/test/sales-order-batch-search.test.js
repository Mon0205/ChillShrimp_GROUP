import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { resetPrismaClientForTests, setPrismaClientForTests } from '../src/config/prisma.js'
import { listSalesOrders } from '../src/services/sales/sales.service.js'

afterEach(() => resetPrismaClientForTests())

const FARM = '11111111-1111-4111-8111-111111111111'
const AREA = '22222222-2222-4222-8222-222222222222'

// Records every `where` sent to the database and answers with no rows.
function fakePrisma() {
  const wheres = []
  setPrismaClientForTests({
    salesOrder: { findMany: async ({ where }) => { wheres.push(where); return [] }, count: async () => 0 },
    $queryRaw: async () => [],
    $transaction: (queries) => Promise.all(queries),
  })
  return wheres
}

const list = (filters, role = 'OWNER') => listSalesOrders({
  farmId: FARM, membership: { role, areaId: role === 'AREA_MANAGER' ? AREA : null }, actor: { id: 'u' }, filters: { page: '1', limit: '10', ...filters },
})

test('the search also looks for the code of a lot in the order, ignoring capitals', async () => {
  const wheres = fakePrisma()
  await list({ q: 'demo-pl12' })
  const lot = wheres[0].OR.find((branch) => branch.items)
  assert.deepEqual(lot, { items: { some: { batch: { batchCode: { contains: 'demo-pl12', mode: 'insensitive' } } } } })
})

test('the old matches by order code, customer name and phone are still there', async () => {
  const wheres = fakePrisma()
  await list({ q: 'abc' })
  const keys = wheres[0].OR.map((branch) => Object.keys(branch)[0]).sort()
  assert.deepEqual(keys, ['customerName', 'customerPhone', 'items', 'orderCode'])
})

test('with no search text, nothing is added', async () => {
  const wheres = fakePrisma()
  await list({})
  assert.equal(wheres[0].OR, undefined)
})

test('the search keeps the status tab and the "still owing" filter', async () => {
  const wheres = fakePrisma()
  await list({ q: 'lot', status: 'confirmed,partially_delivered', payment: 'due' })
  assert.deepEqual(wheres[0].status, { in: ['confirmed', 'partially_delivered'] })
  assert.ok(wheres[0].id)
  assert.ok(wheres[0].OR.find((branch) => branch.items))
})

test('an area manager keeps the area limit next to the lot search, and the two do not overwrite each other', async () => {
  const wheres = fakePrisma()
  await list({ q: 'lot' }, 'AREA_MANAGER')
  const where = wheres[0]
  // The area limit is a condition on all the lots of the order; the search is one branch of OR: different keys.
  assert.deepEqual(where.items, { every: { batch: { tank: { areaId: AREA, farmId: FARM } } } })
  assert.ok(where.OR.find((branch) => branch.items?.some))
})
