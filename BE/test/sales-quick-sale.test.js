import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { Prisma } from '@prisma/client'
import { resetPrismaClientForTests, setPrismaClientForTests } from '../src/config/prisma.js'
import { quickSale } from '../src/services/sales/sales.service.js'

afterEach(() => resetPrismaClientForTests())

const FARM = '11111111-1111-4111-8111-111111111111'
const CUSTOMER = '22222222-2222-4222-8222-222222222222'
const LOT = '66666666-6666-4666-8666-666666666661'
const KEY = '88888888-8888-4888-8888-888888888888'
const dec = (value) => new Prisma.Decimal(value)

// An in-memory farm with one lot. A failed transaction puts the old state back.
function setup({ estimated = 100, reserved = 0, status = 'ready_for_sale' } = {}) {
  const state = { lot: { id: LOT, tankId: 'tank-1', batchCode: 'LOT-A', status, currentEstimatedQuantity: estimated, reservedQuantity: reserved }, tankStatus: 'active', orders: [], deliveries: [], payments: [], failOn: null }
  const fail = (name) => { if (state.failOn === name) throw new Error(`forced ${name}`) }
  const view = (order) => ({ ...order, creator: null, deliveries: state.deliveries.filter((item) => item.orderId === order.id), payments: state.payments.filter((item) => item.orderId === order.id) })
  const client = {
    $queryRaw: async () => [],
    $executeRaw: async () => 0,
    $transaction: async (run) => {
      const before = structuredClone({ lot: state.lot, tankStatus: state.tankStatus })
      const counts = [state.orders.length, state.deliveries.length, state.payments.length]
      try { return await run(client) }
      catch (error) {
        Object.assign(state, before)
        ;[state.orders.length, state.deliveries.length, state.payments.length] = counts
        throw error
      }
    },
    customer: { findFirst: async ({ where }) => (where.id === CUSTOMER && where.farmId === FARM ? { id: CUSTOMER, name: 'Khách', phone: '0900000000', address: null } : null) },
    seedBatch: {
      findMany: async ({ where }) => where.id.in.filter((id) => id === LOT).map(() => ({ ...state.lot, tank: { areaId: null, area: null, status: state.tankStatus, deletedAt: null } })),
      update: async ({ data }) => {
        fail('lot.update')
        state.lot.currentEstimatedQuantity -= data.currentEstimatedQuantity.decrement
        if (data.status) state.lot.status = data.status
      },
      count: async () => (['sold', 'failed', 'cancelled'].includes(state.lot.status) ? 0 : 1),
    },
    pondTank: { updateMany: async () => { state.tankStatus = 'cleaning'; return { count: 1 } } },
    salesOrder: {
      create: async ({ data }) => {
        fail('order.create')
        const { items, ...rest } = data
        const order = { id: `99999999-9999-4999-8999-99999999999${state.orders.length + 1}`, ...rest, items: items.create.map((item, index) => ({ id: `item-${index}`, ...item, batch: { tank: {} } })) }
        state.orders.push(order)
        return view(order)
      },
      findFirst: async ({ where }) => { const order = state.orders.find((item) => item.id === where.id && item.farmId === where.farmId); return order ? view(order) : null },
    },
    salesDelivery: {
      findUnique: async ({ where }) => state.deliveries.find((item) => item.idempotencyKey === where.idempotencyKey) ?? null,
      create: async ({ data }) => { fail('delivery.create'); state.deliveries.push(data) },
    },
    salesPayment: { create: async ({ data }) => { fail('payment.create'); state.payments.push({ ...data, amount: dec(data.amount) }) } },
  }
  setPrismaClientForTests(client)
  return state
}

const input = (over = {}) => ({ idempotencyKey: KEY, customerId: CUSTOMER, items: [{ batchId: LOT, quantity: 10, unitPrice: '5000' }], method: 'cash', ...over })
const sell = (over = {}, role = 'OWNER') => quickSale({
  farmId: FARM, membership: { role, areaId: role === 'AREA_MANAGER' ? 'a1' : null }, actor: { id: 'u', email: 'chu@x.co' }, filters: {}, input: input(over),
})
const nothing = (state, estimated = 100) => {
  assert.equal(state.orders.length + state.deliveries.length + state.payments.length, 0)
  assert.equal(state.lot.currentEstimatedQuantity, estimated)
}

test('one call makes a completed order: delivered in full, paid in full, fish taken from the lot', async () => {
  const state = setup()
  const order = await sell()
  assert.equal(order.status, 'completed')
  assert.equal(order.totalAmount, '50000')
  assert.equal(order.paidAmount, '50000')
  assert.equal(order.outstandingAmount, '0')
  assert.equal(order.items[0].deliveredQuantity, 10)
  assert.equal(state.orders[0].createdBy, 'u')
  assert.equal(state.orders[0].confirmedBy, 'u')
  assert.ok(state.orders[0].confirmedAt instanceof Date)
  assert.equal(state.deliveries[0].items.create[0].quantity, 10)
  assert.equal(state.payments[0].method, 'cash')
  assert.equal(state.lot.currentEstimatedQuantity, 90)
  assert.equal(state.lot.reservedQuantity, 0)
  assert.equal(state.lot.status, 'ready_for_sale')
})

test('selling the last fish marks the lot sold and frees the tank', async () => {
  const state = setup({ estimated: 10 })
  await sell()
  assert.equal(state.lot.status, 'sold')
  assert.equal(state.tankStatus, 'cleaning')
})

test('fish held for other orders cannot be sold', async () => {
  const state = setup({ reserved: 95 })
  await assert.rejects(sell(), { status: 409, message: /khả dụng/ })
  nothing(state)
  assert.equal(state.lot.reservedQuantity, 95)
})

test('a lot not ready for sale, or a customer of another farm, is refused', async () => {
  let state = setup({ status: 'active' })
  await assert.rejects(sell(), { status: 409 })
  nothing(state)
  state = setup()
  await assert.rejects(sell({ customerId: '33333333-3333-4333-8333-333333333333' }), { status: 400 })
  nothing(state)
})

test('only the owner and the farm manager may sell this way', async () => {
  for (const role of ['AREA_MANAGER', 'TECHNICIAN', 'WAREHOUSE_STAFF']) {
    const state = setup()
    await assert.rejects(sell({}, role), { status: 403 }, role)
    nothing(state)
  }
  setup()
  assert.equal((await sell({}, 'FARM_MANAGER')).status, 'completed')
})

test('a wrong method, an amount from the client or a missing key is refused', async () => {
  const state = setup()
  await assert.rejects(sell({ method: 'card' }), { status: 400 })
  await assert.rejects(sell({ amount: '1' }), { status: 400 })
  await assert.rejects(sell({ idempotencyKey: undefined }), { status: 400 })
  nothing(state)
})

for (const failOn of ['lot.update', 'order.create', 'delivery.create', 'payment.create']) {
  test(`if ${failOn} fails there is no order and the lot is untouched`, async () => {
    const state = setup()
    state.failOn = failOn
    await assert.rejects(sell(), { message: `forced ${failOn}` })
    nothing(state)
  })
}

test('sending the same request again returns the order already made; other content with that key is refused', async () => {
  const state = setup()
  const first = await sell()
  const again = await sell()
  assert.equal(again.id, first.id)
  assert.equal(state.orders.length, 1)
  assert.equal(state.lot.currentEstimatedQuantity, 90)
  await assert.rejects(sell({ items: [{ batchId: LOT, quantity: 20, unitPrice: '5000' }] }), { status: 409 })
  assert.equal(state.lot.currentEstimatedQuantity, 90)
})
