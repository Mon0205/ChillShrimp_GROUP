import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { Prisma } from '@prisma/client'
import { resetPrismaClientForTests, setPrismaClientForTests } from '../src/config/prisma.js'
import { updateInventorySupply } from '../src/services/inventory/inventory-supply.service.js'

afterEach(() => resetPrismaClientForTests())

const FARM = '11111111-1111-4111-8111-111111111111'
const SUPPLY = '44444444-4444-4444-8444-444444444444'
const dec = (value) => new Prisma.Decimal(value)

// `used` sets how many records point at the supply, by kind.
function fakePrisma({ quantity = '0', used = {} } = {}) {
  const updates = []
  const supply = { id: SUPPLY, farmId: FARM, name: 'Thức ăn A', category: 'feed', unit: 'kg', quantity: dec(quantity), unitPrice: dec(1), minThreshold: dec(0) }
  const count = (kind) => async () => used[kind] || 0
  const client = {
    $queryRaw: async () => [{ id: SUPPLY }],
    $transaction: async (run) => run(client),
    inventorySupply: {
      findFirst: async () => supply,
      update: async ({ data }) => { updates.push(data); return { ...supply, ...data } },
    },
    inventoryTransaction: { count: count('transactions') },
    inventorySupplyRequest: { count: count('requests') },
    feedingLog: { count: count('feedings') },
    treatmentLog: { count: count('treatments') },
  }
  setPrismaClientForTests(client)
  return updates
}

const update = (input) => updateInventorySupply({ farmId: FARM, supplyId: SUPPLY, input })

for (const kind of ['transactions', 'requests', 'feedings', 'treatments']) {
  test(`a supply used by ${kind} keeps its unit and category`, async () => {
    const updates = fakePrisma({ used: { [kind]: 3 } })
    await assert.rejects(update({ unit: 'g' }), { status: 409, message: /không thể đổi đơn vị/ })
    await assert.rejects(update({ category: 'medicine' }), { status: 409 })
    assert.deepEqual(updates, [])
  })
}

test('a supply with stock keeps its unit even with no history', async () => {
  fakePrisma({ quantity: '5' })
  await assert.rejects(update({ unit: 'g' }), { status: 409 })
})

test('a new supply with no stock and no history can change unit and category', async () => {
  const updates = fakePrisma()
  await update({ unit: 'g', category: 'medicine' })
  assert.deepEqual(updates, [{ unit: 'g', category: 'medicine' }])
})

test('name, price, threshold and description change freely on a supply with history', async () => {
  const updates = fakePrisma({ quantity: '5', used: { transactions: 9 } })
  await update({ name: 'Thức ăn B', unitPrice: 2, minThreshold: 1, description: 'x' })
  assert.equal(updates.length, 1)
})

test('writing the same unit in another case is not a change', async () => {
  const updates = fakePrisma({ quantity: '5', used: { transactions: 9 } })
  await update({ unit: 'KG' })
  assert.equal(updates.length, 1)
})
