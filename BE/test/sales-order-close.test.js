import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { Prisma } from '@prisma/client'
import { resetPrismaClientForTests, setPrismaClientForTests } from '../src/config/prisma.js'
import { closeSalesOrder, createSalesPayment } from '../src/services/sales/sales.service.js'

afterEach(() => resetPrismaClientForTests())

const FARM = '11111111-1111-4111-8111-111111111111'
const ORDER = '55555555-5555-4555-8555-555555555555'
const LOT_A = '66666666-6666-4666-8666-666666666661'
const LOT_B = '66666666-6666-4666-8666-666666666662'
const dec = (value) => new Prisma.Decimal(value)

// An in-memory order and its lots. Updates change `state`; a failed transaction puts the old state back.
function setup({ status = 'partially_delivered', notes = null, items, payments = [], lots }) {
  const state = {
    order: { id: ORDER, farmId: FARM, status, notes, totalAmount: dec('0'), deliveries: [], payments: payments.map((amount) => ({ amount: dec(amount) })), items: items.map((item, index) => ({
      id: `77777777-7777-4777-8777-77777777777${index}`, batchId: item.lot, quantity: item.quantity, deliveredQuantity: item.delivered, unitPrice: dec(item.price), lineTotal: dec(item.price).mul(item.quantity),
    })) },
    lots: Object.fromEntries(Object.entries(lots).map(([id, lot]) => [id, { id, tankId: `tank-${id}`, batchCode: lot.code, reservedQuantity: lot.reserved }])),
    failOn: null, writes: 0,
  }
  state.order.totalAmount = state.order.items.reduce((sum, item) => sum.plus(item.lineTotal), dec(0))
  const fail = (name) => { if (state.failOn === name) throw new Error(`forced ${name}`) }
  const clone = () => structuredClone({ order: { ...state.order, items: state.order.items.map((item) => ({ ...item })) }, lots: state.lots })
  const view = () => ({ ...state.order, items: state.order.items.map((item) => ({ ...item, batch: { tank: {} } })), creator: null })
  const client = {
    $queryRaw: async () => [],
    $executeRaw: async () => 0,
    salesPayment: { findUnique: async () => null, create: async ({ data }) => { state.order.payments.push({ amount: dec(data.amount) }) } },
    $transaction: async (run) => {
      const before = { order: { ...state.order, items: state.order.items.map((item) => ({ ...item })) }, lots: JSON.parse(JSON.stringify(state.lots)) }
      try { return await run(client) }
      catch (error) { state.order = before.order; state.lots = before.lots; throw error }
    },
    salesOrder: {
      findFirst: async () => view(),
      findUnique: async () => view(),
      update: async ({ data }) => { fail('order.update'); state.writes += 1; Object.assign(state.order, data) },
    },
    salesOrderItem: {
      update: async ({ where, data }) => { fail('item.update'); state.writes += 1; Object.assign(state.order.items.find((item) => item.id === where.id), data) },
      delete: async ({ where }) => { fail('item.delete'); state.writes += 1; state.order.items = state.order.items.filter((item) => item.id !== where.id) },
    },
    seedBatch: {
      findMany: async ({ where }) => where.id.in.map((id) => ({ ...state.lots[id], tank: { areaId: null, area: null, status: 'active' } })),
      update: async ({ where, data }) => { fail('lot.update'); state.writes += 1; state.lots[where.id].reservedQuantity -= data.reservedQuantity.decrement },
    },
  }
  setPrismaClientForTests(client)
  return state
}

const close = (input = { reason: 'Tôm chết, khách bỏ phần còn lại', refundAcknowledged: true }, role = 'OWNER') => closeSalesOrder({
  farmId: FARM, orderId: ORDER, membership: { role, areaId: role === 'AREA_MANAGER' ? 'a1' : null }, actor: { id: 'u', email: 'chu@x.co' }, filters: {}, input,
})

const oneLot = (over = {}) => setup({ items: [{ lot: LOT_A, quantity: 1000, delivered: 300, price: '0.2' }], lots: { [LOT_A]: { code: 'LOT-A', reserved: 700 } }, ...over })

test('the value shrinks to what was delivered, the ordered quantity is kept, the rest is let go', async () => {
  const state = oneLot()
  const shown = await close()
  assert.equal(state.order.items.length, 1)
  assert.equal(state.order.items[0].quantity, 1000)
  assert.equal(state.order.items[0].lineTotal.toString(), '200')
  assert.equal(state.order.totalAmount.toString(), '60')
  assert.equal(state.lots[LOT_A].reservedQuantity, 0)
  assert.equal(shown.status, 'delivered')
  assert.equal(shown.totalAmount, '60')
  // Closing is cancelling the rest: who, when and why are kept in the cancel columns, the status is not 'cancelled'.
  assert.equal(state.order.cancelledBy, 'u')
  assert.ok(state.order.cancelledAt instanceof Date)
  assert.equal(state.order.cancellationReason, 'Tôm chết, khách bỏ phần còn lại')
})

test('a line nothing was delivered on stays on the order, and its fish are let go', async () => {
  const state = setup({
    items: [{ lot: LOT_A, quantity: 500, delivered: 500, price: '0.2' }, { lot: LOT_B, quantity: 400, delivered: 0, price: '0.3' }],
    lots: { [LOT_A]: { code: 'LOT-A', reserved: 0 }, [LOT_B]: { code: 'LOT-B', reserved: 400 } },
  })
  await close()
  assert.deepEqual(state.order.items.map((item) => item.batchId), [LOT_A, LOT_B])
  assert.deepEqual(state.order.items.map((item) => item.quantity), [500, 400])
  assert.equal(state.order.totalAmount.toString(), '100')
  assert.equal(state.lots[LOT_B].reservedQuantity, 0)
  assert.equal(state.lots[LOT_A].reservedQuantity, 0)
})

test('an order paid for what was delivered is completed', async () => {
  oneLot({ payments: ['60'] })
  assert.equal((await close()).status, 'completed')
})

test('an order paid less than what was delivered still owes the difference and stays open for payment', async () => {
  oneLot({ payments: ['20'] })
  const shown = await close()
  assert.equal(shown.status, 'delivered')
  assert.equal(shown.outstandingAmount, '40')
  assert.equal(shown.refundedAmount, '0')
})

test('money taken beyond the new total needs the refund to be acknowledged, and the amount is named', async () => {
  const state = oneLot({ payments: ['100'] })
  await assert.rejects(close({ reason: 'x' }), { status: 400, message: /vượt giá trị đã giao 40 đ/ })
  await assert.rejects(close({ reason: 'x', refundAcknowledged: false }), { status: 400 })
  assert.equal(state.writes, 0)
  const shown = await close({ reason: 'x', refundAcknowledged: true })
  assert.equal(shown.paidAmount, '60')
  assert.equal(shown.refundedAmount, '40')
  assert.equal(shown.outstandingAmount, '0')
  assert.equal(shown.status, 'completed')
  assert.equal(shown.payments.length, 1)
})

test('only a part-delivered order can be closed; the others are refused and nothing changes', async () => {
  for (const status of ['draft', 'confirmed', 'delivered', 'completed', 'cancelled']) {
    const state = oneLot({ status })
    await assert.rejects(close(), { status: 409 })
    assert.equal(state.writes, 0, status)
    assert.equal(state.lots[LOT_A].reservedQuantity, 700, status)
    assert.equal(state.order.cancelledAt, undefined, status)
  }
})

test('an area manager cannot close an order', async () => {
  const state = oneLot()
  await assert.rejects(close(undefined, 'AREA_MANAGER'), { status: 403 })
  assert.equal(state.writes, 0)
})

test('a reason is needed, and it cannot be too long', async () => {
  const state = oneLot()
  await assert.rejects(close({}), { status: 400 })
  await assert.rejects(close({ reason: '   ' }), { status: 400 })
  await assert.rejects(close({ reason: 'x'.repeat(4001) }), { status: 400 })
  await assert.rejects(close({ reason: 'x', refundAcknowledged: 'yes' }), { status: 400 })
  await assert.rejects(close({ reason: 'x', other: 1 }), { status: 400 })
  assert.equal(state.writes, 0)
})

for (const failOn of ['lot.update', 'order.update']) {
  test(`if ${failOn} fails nothing is changed`, async () => {
    const state = oneLot({ payments: ['10'] })
    state.failOn = failOn
    await assert.rejects(close(), { message: `forced ${failOn}` })
    assert.equal(state.order.items[0].quantity, 1000)
    assert.equal(state.order.totalAmount.toString(), '200')
    assert.equal(state.lots[LOT_A].reservedQuantity, 700)
    assert.equal(state.order.status, 'partially_delivered')
    assert.equal(state.order.notes, null)
    assert.equal(state.order.cancelledAt, undefined)
  })
}

test('closing twice: the second try is refused', async () => {
  const state = oneLot()
  await close()
  const writes = state.writes
  await assert.rejects(close(), { status: 409 })
  assert.equal(state.writes, writes)
  assert.equal(state.lots[LOT_A].reservedQuantity, 0)
})

test('a payment after closing completes the order instead of reopening it', async () => {
  const state = oneLot({ payments: ['20'] })
  await close({ reason: 'x' })
  const shown = await createSalesPayment({
    farmId: FARM, orderId: ORDER, membership: { role: 'OWNER', areaId: null }, actor: { id: 'u' }, filters: {},
    input: { idempotencyKey: '88888888-8888-4888-8888-888888888888', amount: '40', method: 'cash' },
  })
  assert.equal(shown.status, 'completed')
  assert.equal(state.order.items[0].quantity, 1000)
})

test('who, when, why and what was let go are written in the notes, after the old notes', async () => {
  const state = oneLot({ notes: 'Giao trong tuần', payments: ['100'] })
  await close({ reason: 'Tôm chết', refundAcknowledged: true })
  const lines = state.order.notes.split('\n')
  assert.equal(lines[0], 'Giao trong tuần')
  assert.match(lines[1], /^\[Đóng đơn giao thiếu .+ bởi chu@x\.co\] Lý do: Tôm chết\. Bỏ 700 con lô LOT-A\. Hoàn lại 40 đ\.$/)
})

test('without old notes the record starts the notes, and with no refund it does not mention one', async () => {
  const state = oneLot()
  await close({ reason: 'Hết nhu cầu' })
  assert.match(state.order.notes, /^\[Đóng đơn giao thiếu .+\] Lý do: Hết nhu cầu\. Bỏ 700 con lô LOT-A\.$/)
})

test('if the lot holds less than the order says, the close is refused instead of breaking the lot', async () => {
  const state = oneLot({ lots: { [LOT_A]: { code: 'LOT-A', reserved: 100 } } })
  await assert.rejects(close(), { status: 409, message: /không khớp/ })
  assert.equal(state.order.items[0].quantity, 1000)
  assert.equal(state.lots[LOT_A].reservedQuantity, 100)
})

test('amounts and counts are written with thousands separators, as the screens show them', async () => {
  const state = setup({ items: [{ lot: LOT_A, quantity: 5000, delivered: 300, price: '100' }], payments: ['500000'], lots: { [LOT_A]: { code: 'LOT-A', reserved: 4700 } } })
  await assert.rejects(close({ reason: 'x' }), { status: 400, message: /vượt giá trị đã giao 470\s000 đ/ })
  await close({ reason: 'Tôm chết', refundAcknowledged: true })
  assert.match(state.order.notes, /Bỏ 4\s700 con lô LOT-A\. Hoàn lại 470\s000 đ\.$/)
})
