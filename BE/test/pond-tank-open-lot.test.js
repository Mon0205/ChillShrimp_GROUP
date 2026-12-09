import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { resetPrismaClientForTests, setPrismaClientForTests } from '../src/config/prisma.js'
import { updatePondTank, updatePondTankStatus } from '../src/services/farms/pond-tank.service.js'

afterEach(() => resetPrismaClientForTests())

const FARM = '11111111-1111-4111-8111-111111111111'
const TANK = '33333333-3333-4333-8333-333333333333'
const context = (input) => ({ farmId: FARM, tankId: TANK, membership: { role: 'OWNER', areaId: null }, actor: { id: 'u' }, input, filters: {} })

// `openLots` = how many lots are still active or ready for sale in the tank.
function fakePrisma({ status, openLots }) {
  const updates = []
  const client = {
    $queryRaw: async () => [],
    $transaction: async (run) => run(client),
    pondTank: {
      findFirst: async () => ({ id: TANK, farmId: FARM, areaId: null, status, volumeM3: 1 }),
      update: async ({ data }) => { updates.push(data); return { id: TANK, volumeM3: 1, ...data } },
    },
    seedBatch: { count: async () => openLots },
  }
  setPrismaClientForTests(client)
  return updates
}

for (const target of ['cleaning', 'empty', 'inactive']) {
  test(`a tank with an open lot cannot go to ${target}`, async () => {
    const updates = fakePrisma({ status: 'active', openLots: 1 })
    await assert.rejects(updatePondTankStatus(context({ status: target })), { status: 409, message: /còn lô/ })
    await assert.rejects(updatePondTank(context({ status: target })), { status: 409, message: /còn lô/ })
    assert.deepEqual(updates, [])
  })
}

test('a tank with no open lot changes status as before', async () => {
  const updates = fakePrisma({ status: 'active', openLots: 0 })
  await updatePondTankStatus(context({ status: 'cleaning' }))
  assert.deepEqual(updates, [{ status: 'cleaning' }])
})

test('the status table still applies when no lot is open', async () => {
  fakePrisma({ status: 'cleaning', openLots: 0 })
  await assert.rejects(updatePondTankStatus(context({ status: 'active' })), { status: 409, message: /Không thể chuyển/ })
})

test('keeping the same status, or editing other fields, is allowed with an open lot', async () => {
  const updates = fakePrisma({ status: 'active', openLots: 1 })
  await updatePondTankStatus(context({ status: 'active' }))
  await updatePondTank(context({ name: 'Bể mới', status: 'active' }))
  assert.equal(updates.length, 2)
})

test('a tank stranded before the rule can go back to active, and nothing else', async () => {
  const updates = fakePrisma({ status: 'cleaning', openLots: 1 })
  await updatePondTankStatus(context({ status: 'active' }))
  assert.deepEqual(updates, [{ status: 'active' }])
  await assert.rejects(updatePondTankStatus(context({ status: 'empty' })), { status: 409, message: /còn lô/ })
  // Editing its name without touching the status is not blocked.
  await updatePondTank(context({ name: 'Bể A', status: 'cleaning' }))
})
