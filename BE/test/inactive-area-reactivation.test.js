import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { resetPrismaClientForTests, setPrismaClientForTests } from '../src/config/prisma.js'
import { updateManagedUser, updateMembershipStatus } from '../src/services/users/user.service.js'
import { updatePondTank, updatePondTankStatus } from '../src/services/farms/pond-tank.service.js'

afterEach(() => resetPrismaClientForTests())

const FARM = '11111111-1111-4111-8111-111111111111'
const AREA = '22222222-2222-4222-8222-222222222222'
const TANK = '33333333-3333-4333-8333-333333333333'
const OWNER = { id: 'owner', email: 'o@x.co' }
const manager = (role = 'OWNER', areaId = null) => ({ role, areaId, status: 'active', farmId: FARM })

// `areaActive` = whether the area lookup finds an active area. `lookups` counts how often it was asked.
function fakePrisma({ member, tank, areaActive = true } = {}) {
  const writes = []
  const state = { lookups: 0, writes }
  const client = {
    $queryRaw: async () => [],
    $transaction: async (run) => (typeof run === 'function' ? run(client) : Promise.all(run)),
    area: { findFirst: async () => { state.lookups += 1; return areaActive ? { id: AREA } : null } },
    farmMember: {
      findUnique: async () => member,
      update: async ({ data }) => { writes.push(['member', data]); return { userId: member.userId, ...member, ...data, area: null } },
    },
    user: { update: async ({ data }) => ({ id: member?.userId, email: 'x@x.co', ...data }) },
    pondTank: {
      findFirst: async () => tank,
      update: async ({ data }) => { writes.push(['tank', data]); return { id: TANK, volumeM3: 1, ...tank, ...data } },
    },
    seedBatch: { count: async () => 0 },
    // Stopping a member also hands their tanks and alerts back; this file is about areas, so those writes are not checked here.
    alertNotification: { updateMany: async () => ({ count: 0 }) },
  }
  client.pondTank.updateMany = async () => ({ count: 0 })
  setPrismaClientForTests(client)
  return state
}

const technician = (over = {}) => ({ farmId: FARM, userId: 'tech', role: 'TECHNICIAN', areaId: AREA, status: 'suspended', user: { id: 'tech', email: 't@x.co' }, ...over })
const reactivate = (membership = manager()) => updateMembershipStatus({ input: { farmId: FARM, status: 'active' }, userId: 'tech', actor: OWNER, membership })
const edit = (membership, input) => updateManagedUser({ input: { farmId: FARM, displayName: 'Tên', phone: '', status: 'active', ...input }, userId: 'tech', actor: OWNER, membership })

test('a member cannot be switched back on inside a stopped area', async () => {
  const state = fakePrisma({ member: technician(), areaActive: false })
  await assert.rejects(reactivate(), { status: 409, message: /Khu vực đã ngừng hoạt động/ })
  assert.deepEqual(state.writes, [])
})

test('the same member is switched back on once the area is active', async () => {
  const state = fakePrisma({ member: technician(), areaActive: true })
  await reactivate()
  assert.equal(state.writes.length, 1)
})

test('a member with no area (warehouse, manager) is not checked against any area', async () => {
  const state = fakePrisma({ member: technician({ role: 'WAREHOUSE_STAFF', areaId: null }), areaActive: false })
  await reactivate()
  assert.equal(state.lookups, 0)
  assert.equal(state.writes.length, 1)
})

test('suspending a member, or editing one who is already active, never asks about the area', async () => {
  const state = fakePrisma({ member: technician({ status: 'active' }), areaActive: false })
  await updateMembershipStatus({ input: { farmId: FARM, status: 'suspended' }, userId: 'tech', actor: OWNER, membership: manager() })
  await edit(manager('AREA_MANAGER', AREA), {})
  assert.equal(state.lookups, 0)
})

test('an area manager editing a suspended technician in a stopped area cannot switch them on either', async () => {
  const state = fakePrisma({ member: technician(), areaActive: false })
  await assert.rejects(edit(manager('AREA_MANAGER', AREA), {}), { status: 409, message: /Khu vực đã ngừng hoạt động/ })
  assert.deepEqual(state.writes, [])
  fakePrisma({ member: technician(), areaActive: true })
  await edit(manager('AREA_MANAGER', AREA), {})
})

const tank = (over = {}) => ({ id: TANK, farmId: FARM, areaId: AREA, status: 'inactive', volumeM3: 1, area: { status: 'inactive' }, ...over })
const ctx = (input) => ({ farmId: FARM, tankId: TANK, membership: { role: 'OWNER', areaId: null }, actor: OWNER, input, filters: {} })

for (const [name, run] of [
  ['status endpoint', (input) => updatePondTankStatus(ctx(input))],
  ['general update', (input) => updatePondTank(ctx(input))],
]) {
  test(`${name}: a stopped tank in a stopped area cannot be put back in use`, async () => {
    const state = fakePrisma({ tank: tank() })
    await assert.rejects(run({ status: 'empty' }), { status: 409, message: /Khu vực của ao\/bể đã ngừng/ })
    assert.deepEqual(state.writes, [])
  })

  test(`${name}: once the area is active the tank can come back`, async () => {
    const state = fakePrisma({ tank: tank({ area: { status: 'active' } }) })
    await run({ status: 'empty' })
    assert.deepEqual(state.writes, [['tank', { status: 'empty' }]])
  })

  test(`${name}: a tank with no area is not held back`, async () => {
    const state = fakePrisma({ tank: tank({ areaId: null, area: null }) })
    await run({ status: 'empty' })
    assert.equal(state.writes.length, 1)
  })

  test(`${name}: other changes in a stopped area are not blocked`, async () => {
    const state = fakePrisma({ tank: tank({ status: 'active' }) })
    await run({ status: 'cleaning' })
    assert.equal(state.writes.length, 1)
  })
}
