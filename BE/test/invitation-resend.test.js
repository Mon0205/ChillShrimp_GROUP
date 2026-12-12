import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { resetPrismaClientForTests, setPrismaClientForTests } from '../src/config/prisma.js'
import { resendInvitation } from '../src/services/users/user.service.js'

const FARM = '11111111-1111-4111-8111-111111111111'
const AREA = '22222222-2222-4222-8222-222222222222'
const HOUR = 60 * 60 * 1000
const realLog = console.log
const realError = console.error
const savedEnv = { ...process.env }

beforeEach(() => { delete process.env.SMTP_HOST; delete process.env.FRONTEND_URL; console.log = () => {}; console.error = () => {} })
afterEach(() => { resetPrismaClientForTests(); console.log = realLog; console.error = realError; process.env = { ...savedEnv } })

function matches(row, where) {
  return Object.entries(where).every(([key, value]) => {
    if (key === 'farm') return true
    if (value && typeof value === 'object' && 'gt' in value) return row[key] > value.gt
    if (value && typeof value === 'object' && 'lte' in value) return row[key] <= value.lte
    if (value && typeof value === 'object' && 'not' in value) return row[key] !== value.not
    return row[key] === value
  })
}

const invitation = (over) => ({ id: 'old', farmId: FARM, email: 'staff@x.co', role: 'TECHNICIAN', areaId: AREA, status: 'pending', invitedBy: 'someone', tokenHash: 'old-hash', expiresAt: new Date(Date.now() - HOUR), ...over })

function setup({ rows = [invitation()], member = { role: 'OWNER', areaId: null }, hasUser = false, areaActive = true } = {}) {
  const client = {
    farm: { findUnique: async () => ({ id: FARM, name: 'Trại', status: 'active' }) },
    farmMember: { findUnique: async () => ({ farmId: FARM, userId: 'u', status: 'active', farm: { status: 'active' }, ...member }) },
    user: { findUnique: async () => (hasUser ? { id: 'x' } : null) },
    area: { findFirst: async () => (areaActive ? { id: AREA } : null) },
    farmInvitation: {
      findUnique: async ({ where }) => { const row = rows.find((item) => item.id === where.id); return row ? { ...row } : null },
      findFirst: async ({ where }) => rows.find((row) => matches(row, where)) ?? null,
      updateMany: async ({ where, data }) => { const hit = rows.filter((row) => matches(row, where)); hit.forEach((row) => Object.assign(row, data)); return { count: hit.length } },
    },
  }
  setPrismaClientForTests(client)
  return rows
}

const resend = (invitationId = 'old') => resendInvitation({ invitationId, actor: { id: 'u', email: 'u@x.co' } })
const unchanged = (rows) => {
  assert.equal(rows[0].tokenHash, 'old-hash')
  assert.ok(rows[0].expiresAt < new Date())
  assert.equal(rows[0].invitedBy, 'someone')
}

test('resending renews the same invitation: new link, a new day, no new row', async () => {
  const rows = setup()
  await resend()
  assert.equal(rows.length, 1)
  assert.equal(rows[0].status, 'pending')
  assert.notEqual(rows[0].tokenHash, 'old-hash')
  assert.ok(rows[0].expiresAt - Date.now() > 23 * HOUR)
  assert.equal(rows[0].invitedBy, 'u')
  assert.equal(rows[0].role, 'TECHNICIAN')
  assert.equal(rows[0].areaId, AREA)
})

test('an invitation still waiting cannot be resent, and a closed or unknown one is not found', async () => {
  await assert.rejects((setup({ rows: [invitation({ expiresAt: new Date(Date.now() + HOUR) })] }), resend()), { status: 409 })
  for (const status of ['accepted', 'cancelled']) await assert.rejects((setup({ rows: [invitation({ status })] }), resend()), { status: 404 })
  setup()
  await assert.rejects(resend('nothing'), { status: 404 })
})

test('who may resend is who may revoke', async () => {
  for (const [member, role, allowed] of [
    [{ role: 'OWNER', areaId: null }, 'OWNER', true],
    [{ role: 'FARM_MANAGER', areaId: null }, 'TECHNICIAN', true],
    [{ role: 'FARM_MANAGER', areaId: null }, 'OWNER', false],
    [{ role: 'AREA_MANAGER', areaId: AREA }, 'TECHNICIAN', true],
    [{ role: 'AREA_MANAGER', areaId: 'other' }, 'TECHNICIAN', false],
    [{ role: 'AREA_MANAGER', areaId: AREA }, 'AREA_MANAGER', false],
    [{ role: 'TECHNICIAN', areaId: AREA }, 'TECHNICIAN', false],
    [{ role: 'WAREHOUSE_STAFF', areaId: null }, 'TECHNICIAN', false],
  ]) {
    const rows = setup({ member, rows: [invitation({ role })] })
    if (allowed) await resend()
    else { await assert.rejects(resend(), { status: 403 }, `${member.role} -> ${role}`); unchanged(rows) }
  }
})

test('nothing is sent when the email has an account, another invitation waits, or the area was stopped', async () => {
  for (const options of [
    { hasUser: true },
    { rows: [invitation(), invitation({ id: 'live', expiresAt: new Date(Date.now() + HOUR) })] },
    { areaActive: false },
  ]) {
    const rows = setup(options)
    await assert.rejects(resend(), { status: 409 })
    unchanged(rows)
  }
})

test('without email set up on a real site, nothing changes', async () => {
  process.env.FRONTEND_URL = 'https://farm.example.com'
  const rows = setup()
  await assert.rejects(resend(), { status: 503 })
  unchanged(rows)
})

test('if the email cannot be sent the invitation goes back to expired', async () => {
  Object.assign(process.env, { SMTP_HOST: '127.0.0.1', SMTP_PORT: '1' })
  const rows = setup()
  await assert.rejects(resend(), { status: 502 })
  unchanged(rows)
})

test('two presses: only the first one sends', async () => {
  setup()
  let sent = 0
  console.log = () => { sent += 1 }
  const results = await Promise.allSettled([resend(), resend()])
  assert.deepEqual(results.map((item) => item.status).sort(), ['fulfilled', 'rejected'])
  assert.equal(results.find((item) => item.status === 'rejected').reason.status, 409)
  assert.equal(sent, 1)
})
