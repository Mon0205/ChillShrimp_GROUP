import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { resetPrismaClientForTests, setPrismaClientForTests } from '../src/config/prisma.js'
import { checkInvitationEmail, createInvitation, listInvitations } from '../src/services/users/user.service.js'
import { updateAreaStatus } from '../src/services/farms/area.service.js'
import { updateFarmStatus } from '../src/services/farms/farm.service.js'

const FARM = '11111111-1111-4111-8111-111111111111'
const AREA = '22222222-2222-4222-8222-222222222222'
const HOUR = 60 * 60 * 1000
const realLog = console.log
const savedEnv = { ...process.env }

beforeEach(() => { delete process.env.SMTP_HOST; console.log = () => {} })
afterEach(() => { resetPrismaClientForTests(); console.log = realLog; process.env = { ...savedEnv } })

// Reads the parts of a Prisma `where` that these tests use: equality, `expiresAt: { gt | lte }`.
function matches(row, where) {
  return Object.entries(where).every(([key, value]) => {
    if (value && typeof value === 'object' && 'gt' in value) return row[key] > value.gt
    if (value && typeof value === 'object' && 'lte' in value) return row[key] <= value.lte
    return row[key] === value
  })
}

const invitation = (over) => ({ id: `inv-${Math.random()}`, farmId: FARM, email: 'staff@x.co', role: 'WAREHOUSE_STAFF', areaId: null, status: 'pending', expiresAt: new Date(Date.now() + HOUR), ...over })
const expired = (over) => invitation({ expiresAt: new Date(Date.now() - HOUR), ...over })

function fakePrisma(invitations) {
  const client = {
    $queryRaw: async () => [],
    $transaction: async (run) => (typeof run === 'function' ? run(client) : Promise.all(run)),
    user: { findUnique: async () => null },
    farm: { findUnique: async () => ({ id: FARM, name: 'Trại', status: 'active' }), update: async ({ data }) => ({ id: FARM, ...data }) },
    area: { findFirst: async () => ({ id: AREA, farmId: FARM, status: 'active' }), update: async ({ data }) => ({ id: AREA, ...data }), count: async () => 0 },
    farmMember: { count: async () => 0 },
    pondTank: { count: async () => 0 },
    farmInvitation: {
      findFirst: async ({ where }) => invitations.find((row) => matches(row, where)) ?? null,
      findMany: async ({ where }) => invitations.filter((row) => matches(row, where)),
      count: async ({ where }) => invitations.filter((row) => matches(row, where)).length,
      updateMany: async ({ where, data }) => {
        const hit = invitations.filter((row) => matches(row, where)); hit.forEach((row) => Object.assign(row, data)); return { count: hit.length }
      },
      create: async ({ data }) => { const row = invitation({ ...data }); invitations.push(row); return row },
      deleteMany: async () => ({ count: 0 }),
    },
  }
  setPrismaClientForTests(client)
  return invitations
}

const owner = { actor: { id: 'u' }, membership: { role: 'OWNER', areaId: null, status: 'active', farmId: FARM }, farmId: FARM, areaId: AREA, filters: {} }
const invite = (email = 'staff@x.co') => createInvitation({ ...owner, input: { farmId: FARM, email, role: 'WAREHOUSE_STAFF' } })

test('an email whose invitation ran out can be invited again, and the old one is closed', async () => {
  const rows = fakePrisma([expired()])
  const result = await invite()
  assert.ok(result.invitationId)
  assert.equal(rows.length, 2)
  assert.equal(rows[0].status, 'cancelled')
  assert.equal(rows.filter((row) => row.status === 'pending' && row.expiresAt > new Date()).length, 1)
})

test('an email with an invitation still waiting is refused as before', async () => {
  const rows = fakePrisma([invitation()])
  await assert.rejects(invite(), { status: 409, message: /đã có lời mời đang chờ/ })
  assert.equal(rows.length, 1)
})

test('another email is not touched when one is closed', async () => {
  const rows = fakePrisma([expired({ email: 'other@x.co' })])
  await invite('staff@x.co')
  assert.equal(rows[0].status, 'pending')
})

test('the list shows the expired invitations too, and says which they are', async () => {
  fakePrisma([invitation({ id: 'live' }), expired({ id: 'old' })])
  const list = await listInvitations({ filters: { farmId: FARM }, membership: owner.membership })
  assert.deepEqual(list.map((row) => [row.id, row.expired]), [['live', false], ['old', true]])
})

test('the email check says available for an expired invitation and pending for a live one', async () => {
  fakePrisma([expired()])
  assert.deepEqual(await checkInvitationEmail({ filters: { farmId: FARM, email: 'staff@x.co' } }), { available: true, code: 'AVAILABLE' })
  fakePrisma([invitation()])
  assert.deepEqual(await checkInvitationEmail({ filters: { farmId: FARM, email: 'staff@x.co' } }), { available: false, code: 'INVITATION_PENDING' })
})

test('an area with only an expired invitation can be stopped; a live one still blocks it', async () => {
  const rows = [expired({ areaId: AREA })]
  fakePrisma(rows)
  const stopArea = { ...owner, input: { status: 'inactive' } }
  assert.equal((await updateAreaStatus(stopArea)).status, 'inactive')

  rows.push(invitation({ areaId: AREA }))
  await assert.rejects(updateAreaStatus(stopArea), { status: 409, message: /1 lời mời đang chờ/ })
})

test('a farm with only an expired invitation can be archived; a live one still blocks it', async () => {
  const rows = [expired()]
  fakePrisma(rows)
  const ownerOnly = { ...owner, input: { status: 'archived' }, membership: { ...owner.membership, role: 'OWNER' } }
  const archived = await updateFarmStatus(ownerOnly)
  assert.equal(archived.status, 'archived')

  rows.push(invitation())
  await assert.rejects(updateFarmStatus(ownerOnly), { status: 409, message: /1 lời mời đang chờ/ })
})
