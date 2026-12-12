import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { resetPrismaClientForTests, setPrismaClientForTests } from '../src/config/prisma.js'
import { acceptInvitation, getInvitation } from '../src/services/users/user.service.js'

const TOKEN = 'a'.repeat(64)
const HOUR = 60 * 60 * 1000
// Past the checks, accepting goes on to ask the login provider for a new account. Outside a web request that call stops at
// once with this message, before any network use, which is how a test sees that the checks let the invitation through.
const REACHED_ACCOUNT_CREATION = /Neon Auth request context is missing/

afterEach(() => resetPrismaClientForTests())

// `farm` and `area` are the statuses of the farm and of the invited area (null = no area in the invitation).
function setup({ farm = 'active', area = null, status = 'pending' } = {}) {
  const row = {
    id: 'inv-1', email: 'new@x.co', role: 'TECHNICIAN', status, expiresAt: new Date(Date.now() + HOUR), farmId: 'f', areaId: area ? 'a' : null,
    tokenHash: crypto.createHash('sha256').update(TOKEN).digest('hex'),
    farm: { name: 'Trại', status: farm }, area: area ? { name: 'Khu', status: area } : null,
  }
  setPrismaClientForTests({
    farmInvitation: { findUnique: async () => row },
    user: { findUnique: async () => null },
  })
}
const accept = () => acceptInvitation({ input: { token: TOKEN, password: 'matkhau123', confirmPassword: 'matkhau123' } })

for (const farm of ['inactive', 'archived']) {
  test(`a farm that is ${farm} cannot take the invitation, and no account is made`, async () => {
    setup({ farm })
    await assert.rejects(accept(), { status: 409, message: /Trang trại đã ngừng/ })
  })
}

test('an area that is stopped cannot take the invitation, and no account is made', async () => {
  setup({ area: 'inactive' })
  await assert.rejects(accept(), { status: 409, message: /Khu vực trong lời mời đã ngừng/ })
})

test('an active farm and area get as far as creating the account, as before', async () => {
  setup({ area: 'active' })
  await assert.rejects(accept(), REACHED_ACCOUNT_CREATION)
})

test('an invitation with no area only depends on the farm', async () => {
  setup({ farm: 'active', area: null })
  await assert.rejects(accept(), REACHED_ACCOUNT_CREATION)
})

test('the invitation page warns early, before a password is typed', async () => {
  setup({ farm: 'inactive' })
  await assert.rejects(getInvitation({ token: TOKEN }), { status: 409, message: /Trang trại đã ngừng/ })
  setup({ area: 'inactive' })
  await assert.rejects(getInvitation({ token: TOKEN }), { status: 409, message: /Khu vực/ })
})

test('the invitation page still opens for an active farm and area', async () => {
  setup({ area: 'active' })
  const info = await getInvitation({ token: TOKEN })
  assert.equal(info.farmName, 'Trại')
  assert.equal(info.areaName, 'Khu')
})

test('an expired or used invitation is still reported as before', async () => {
  setup({ farm: 'inactive', status: 'accepted' })
  await assert.rejects(accept(), { status: 410 })
  await assert.rejects(getInvitation({ token: TOKEN }), { status: 410 })
})
