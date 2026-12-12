import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { resetPrismaClientForTests, setPrismaClientForTests } from '../src/config/prisma.js'
import { createFarm } from '../src/services/farms/farm.service.js'
import { createArea, updateArea } from '../src/services/farms/area.service.js'
import { createPondTank, updatePondTank } from '../src/services/farms/pond-tank.service.js'
import { createInvitation } from '../src/services/users/user.service.js'
import { defaultBody } from '../src/middlewares/input-guard.middleware.js'

afterEach(() => resetPrismaClientForTests())

const FARM = '11111111-1111-4111-8111-111111111111'
const ID = '22222222-2222-4222-8222-222222222222'
const owner = { farmId: FARM, areaId: ID, tankId: ID, membership: { role: 'OWNER', areaId: null, status: 'active', farmId: FARM }, actor: { id: 'u', email: 'a@b.co' }, filters: {} }

// Every write is recorded: a refused request must leave this empty.
function fakePrisma() {
  const writes = []
  const record = (name) => async (args) => { writes.push(name); return { id: ID, volumeM3: 1, ...args?.data } }
  const client = {
    $queryRaw: async () => [],
    $transaction: async (run) => (typeof run === 'function' ? run(client) : Promise.all(run)),
    farm: { create: record('farm.create'), update: record('farm.update'), findUnique: async () => ({ id: FARM, name: 'T' }) },
    farmMember: { create: record('member.create'), findFirst: async () => null },
    area: { create: record('area.create'), update: record('area.update'), findFirst: async () => ({ id: ID, farmId: FARM, status: 'active' }) },
    pondTank: { create: record('tank.create'), update: record('tank.update'), findFirst: async () => ({ id: ID, farmId: FARM, status: 'empty', volumeM3: 1 }), count: async () => 0 },
    user: { findUnique: async () => null },
    farmInvitation: { findFirst: async () => null, create: record('invitation.create') },
  }
  setPrismaClientForTests(client)
  return writes
}

const bad = [123, { a: 1 }, ['x'], true]
const refused = (label) => ({ status: 400, message: new RegExp(label) })

for (const value of bad) {
  test(`a ${Array.isArray(value) ? 'list' : typeof value} instead of text is a 400, not a server error`, async () => {
    const writes = fakePrisma()
    await assert.rejects(createFarm({ ...owner, input: { code: 'AB', name: value } }), refused('Tên trại'))
    await assert.rejects(createFarm({ ...owner, input: { code: value, name: 'Trại' } }), refused('Mã trại'))
    await assert.rejects(createFarm({ ...owner, input: { code: 'AB', name: 'Trại', address: value } }), refused('Địa chỉ'))
    await assert.rejects(createArea({ ...owner, input: { code: value, name: 'Khu' } }), refused('Mã khu vực'))
    await assert.rejects(createArea({ ...owner, input: { code: 'KV1', name: value } }), refused('Tên khu vực'))
    await assert.rejects(updateArea({ ...owner, input: { code: value } }), refused('Mã khu vực'))
    await assert.rejects(createPondTank({ ...owner, input: { code: value, name: 'Bể', volumeM3: 1 } }), refused('Mã ao/bể'))
    await assert.rejects(createPondTank({ ...owner, input: { code: 'B1', name: value, volumeM3: 1 } }), refused('Tên ao/bể'))
    await assert.rejects(createPondTank({ ...owner, input: { code: 'B1', name: 'Bể', volumeM3: 1, areaId: ID, description: value } }), refused('Mô tả'))
    await assert.rejects(createInvitation({ ...owner, input: { farmId: FARM, email: value, role: 'WAREHOUSE_STAFF' } }), refused('Email'))
    assert.deepEqual(writes, [])
  })
}

test('no body at all gives the usual "required" answers, not a crash', async () => {
  const writes = fakePrisma()
  await assert.rejects(createFarm({ ...owner, input: {} }), { status: 400 })
  await assert.rejects(createArea({ ...owner, input: {} }), { status: 400 })
  await assert.rejects(createPondTank({ ...owner, input: {} }), { status: 400 })
  await assert.rejects(createInvitation({ ...owner, input: {} }), { status: 400 })
  assert.deepEqual(writes, [])
})

test('the middleware turns a missing body into an empty one and leaves a real body alone', () => {
  const missing = {}
  let called = 0
  defaultBody(missing, {}, () => { called += 1 })
  assert.deepEqual(missing.body, {})
  const given = { body: { name: 'x' } }
  defaultBody(given, {}, () => { called += 1 })
  assert.deepEqual(given.body, { name: 'x' })
  assert.equal(called, 2)
})

test('valid text still works as before: spaces cut, codes in capitals', async () => {
  const writes = fakePrisma()
  const farm = await createFarm({ ...owner, input: { code: ' ab-1 ', name: '  Trại A ', address: '  Cần Giờ  ' } })
  assert.equal(farm.code, 'AB-1')
  assert.equal(farm.name, 'Trại A')
  assert.equal(farm.address, 'Cần Giờ')
  await createFarm({ ...owner, input: { code: 'AB-2', name: 'Trại B' } })
  const area = await createArea({ ...owner, input: { code: ' kv1 ', name: ' Khu 1 ' } })
  assert.equal(area.code, 'KV1')
  assert.equal(area.name, 'Khu 1')
  const tank = await createPondTank({ ...owner, input: { code: ' b01 ', name: ' Bể 1 ', volumeM3: 10, areaId: ID, description: '  mô tả  ' } })
  assert.equal(tank.code, 'B01')
  assert.equal(tank.description, 'mô tả')
  assert.ok(writes.includes('farm.create') && writes.includes('area.create') && writes.includes('tank.create'))
})

test('optional text left out stays empty', async () => {
  fakePrisma()
  const farm = await createFarm({ ...owner, input: { code: 'AB', name: 'Trại', address: null } })
  assert.equal(farm.address, null)
  const tank = await createPondTank({ ...owner, input: { code: 'B1', name: 'Bể', volumeM3: 1, areaId: ID } })
  assert.equal(tank.description, null)
})

test('editing a pond with a bad text field is still refused as before', async () => {
  fakePrisma()
  await assert.rejects(updatePondTank({ ...owner, input: { code: 'x'.repeat(60) } }), { status: 400 })
})
