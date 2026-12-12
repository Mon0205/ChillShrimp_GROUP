import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { Prisma } from '@prisma/client'
import { resetPrismaClientForTests, setPrismaClientForTests } from '../src/config/prisma.js'
import { cancelSalesOrder, serializeOrder } from '../src/services/sales/sales.service.js'

afterEach(() => resetPrismaClientForTests())

const FARM = '11111111-1111-4111-8111-111111111111'
const ORDER = '55555555-5555-4555-8555-555555555555'
const BATCH = '66666666-6666-4666-8666-666666666666'
const TANK = '33333333-3333-4333-8333-333333333333'
const dec = (value) => new Prisma.Decimal(value)

function order({ status = 'confirmed', payments = [], delivered = 0 } = {}) {
  return {
    id: ORDER, status, totalAmount: dec('100'),
    items: [{ id: 'i1', batchId: BATCH, quantity: 500, deliveredQuantity: delivered, unitPrice: dec('0.2'), lineTotal: dec('100') }],
    payments: payments.map((amount) => ({ amount: dec(amount) })),
    deliveries: [],
  }
}

function fakePrisma(current) {
  const writes = { batch: [], order: [] }
  const client = {
    $queryRaw: async () => [],
    $transaction: async (run) => run(client),
    salesOrder: {
      findFirst: async () => current,
      update: async ({ data }) => { writes.order.push(data) },
    },
    seedBatch: {
      findMany: async () => [{ id: BATCH, tankId: TANK, tank: { areaId: null } }],
      update: async ({ data }) => { writes.batch.push(data) },
    },
  }
  setPrismaClientForTests(client)
  return writes
}

const cancel = (input, role = 'OWNER') => cancelSalesOrder({
  farmId: FARM, orderId: ORDER, membership: { role, areaId: role === 'AREA_MANAGER' ? 'a1' : null }, actor: { id: 'u' }, filters: {}, input,
})

test('an order that took a deposit is cancelled once the refund is acknowledged, and the held fish are released', async () => {
  const writes = fakePrisma(order({ payments: ['10'] }))
  const result = await cancel({ reason: 'Khách bỏ mua, đã hoàn tiền mặt', refundAcknowledged: true })
  assert.equal(writes.order[0].status, 'cancelled')
  assert.deepEqual(writes.batch, [{ reservedQuantity: { decrement: 500 } }])
  assert.ok(result)
})

test('without the acknowledgement an order with payments is refused and nothing changes', async () => {
  const writes = fakePrisma(order({ payments: ['10'] }))
  await assert.rejects(cancel({ reason: 'x' }), { status: 400, message: /hoàn lại toàn bộ/ })
  await assert.rejects(cancel({ reason: 'x', refundAcknowledged: 'yes' }), { status: 400 })
  assert.deepEqual(writes, { batch: [], order: [] })
})

test('an order with a delivery cannot be cancelled, deposit or not', async () => {
  const writes = fakePrisma(order({ payments: ['10'], delivered: 100 }))
  await assert.rejects(cancel({ reason: 'x', refundAcknowledged: true }), { status: 409 })
  assert.deepEqual(writes, { batch: [], order: [] })
})

test('an area manager still cannot cancel a confirmed order', async () => {
  const writes = fakePrisma(order({ payments: ['10'] }))
  await assert.rejects(cancel({ reason: 'x', refundAcknowledged: true }, 'AREA_MANAGER'), { status: 403 })
  assert.deepEqual(writes, { batch: [], order: [] })
})

test('an order with no payment is cancelled as before, with no acknowledgement', async () => {
  const writes = fakePrisma(order())
  await cancel({ reason: 'x' })
  assert.equal(writes.order[0].status, 'cancelled')
})

test('a cancelled order that took money shows it as handed back, nothing owed', () => {
  const shown = serializeOrder({ ...order({ status: 'cancelled', payments: ['10', '15'] }) })
  assert.equal(shown.paidAmount, '0')
  assert.equal(shown.outstandingAmount, '0')
  assert.equal(shown.refundedAmount, '25')
  assert.equal(shown.paymentStatus, 'refunded')
  assert.equal(shown.payments.length, 2)
})

test('other orders show their money as before, with nothing refunded', () => {
  const shown = serializeOrder(order({ payments: ['40'] }))
  assert.equal(shown.paidAmount, '40')
  assert.equal(shown.outstandingAmount, '60')
  assert.equal(shown.refundedAmount, '0')
  assert.equal(shown.paymentStatus, 'partial')
})

test('an order that took more than its total shows the surplus as handed back and owes nothing', () => {
  const shown = serializeOrder(order({ status: 'delivered', payments: ['70', '60'] }))
  assert.equal(shown.totalAmount, '100')
  assert.equal(shown.paidAmount, '100')
  assert.equal(shown.refundedAmount, '30')
  assert.equal(shown.outstandingAmount, '0')
  assert.equal(shown.paymentStatus, 'paid')
  assert.equal(shown.payments.length, 2)
})

test('an order paid exactly its total has nothing handed back', () => {
  const shown = serializeOrder(order({ status: 'completed', payments: ['100'] }))
  assert.equal(shown.refundedAmount, '0')
  assert.equal(shown.outstandingAmount, '0')
  assert.equal(shown.paymentStatus, 'paid')
})
