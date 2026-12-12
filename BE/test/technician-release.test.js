import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { resetPrismaClientForTests, setPrismaClientForTests } from '../src/config/prisma.js'
import { alertEvents } from '../src/realtime/alert-events.js'
import { updateManagedUser, updateMembershipStatus } from '../src/services/users/user.service.js'

const FARM = '11111111-1111-4111-8111-111111111111'
const AREA = '22222222-2222-4222-8222-222222222222'
const OTHER_AREA = '22222222-2222-4222-8222-222222222223'
const ALERT_1 = '44444444-4444-4444-8444-444444444441'
const ALERT_2 = '44444444-4444-4444-8444-444444444442'
const OWNER = { id: 'owner', email: 'o@x.co' }
const owner = { role: 'OWNER', areaId: null, status: 'active', farmId: FARM }
const areaManager = { role: 'AREA_MANAGER', areaId: AREA, status: 'active', farmId: FARM }

let events
const listener = (batch) => { events.push(...batch.map((event) => ({ ...event, afterCommit: state.committed }))) }
let state
beforeEach(() => { events = []; alertEvents.on('changes', listener) })
afterEach(() => { alertEvents.off('changes', listener); resetPrismaClientForTests() })

const member = (over = {}) => ({ farmId: FARM, userId: 'tech', role: 'TECHNICIAN', areaId: AREA, status: 'active', user: { id: 'tech', email: 't@x.co' }, ...over })

// Writes are kept in `writes` and thrown away when the transaction fails, like a real rollback.
// `openAlerts` = ids the "alerts held by this person" query finds. `failOn` makes that write throw.
function fakePrisma({ target = member(), openAlerts = [], failOn = null } = {}) {
  state = { writes: [], committed: false, sql: [] }
  const fail = (name) => { if (failOn === name) throw Object.assign(new Error('boom'), { code: failOn === 'member.update' ? 'P2025' : 'XX000' }) }
  const client = {
    $queryRaw: async (strings) => {
      const text = strings.join('?')
      state.sql.push(text)
      return text.includes('alerts_notifications') ? openAlerts.map((id) => ({ id })) : []
    },
    $transaction: async (run) => {
      state.committed = false
      const mark = state.writes.length
      try { const value = await run(client); state.committed = true; return value }
      catch (error) { state.writes.length = mark; throw error }
    },
    area: { findFirst: async () => ({ id: AREA }) },
    farmMember: {
      findUnique: async () => target,
      update: async ({ data }) => { fail('member.update'); state.writes.push(['member', data]); return { ...target, ...data, area: null } },
    },
    user: { update: async ({ data }) => ({ id: 'tech', email: 't@x.co', ...data }) },
    alertNotification: { updateMany: async (args) => { fail('alert.updateMany'); state.writes.push(['alerts', args]); return { count: args.where.id.in.length } } },
    pondTank: { updateMany: async (args) => { fail('tank.updateMany'); state.writes.push(['tanks', args]); return { count: 3 } } },
  }
  setPrismaClientForTests(client)
  return state
}

const suspend = (membership = owner) => updateMembershipStatus({ input: { farmId: FARM, status: 'suspended' }, userId: 'tech', actor: OWNER, membership })
const edit = (input, membership = owner) => updateManagedUser({ input: { farmId: FARM, displayName: 'Tên', phone: '', status: 'active', role: 'TECHNICIAN', areaId: AREA, ...input }, userId: 'tech', actor: OWNER, membership })
const wrote = (name) => state.writes.filter(([kind]) => kind === name)
const flush = () => new Promise((resolve) => setImmediate(resolve))

test('suspending a technician takes their tanks off them', async () => {
  fakePrisma()
  await suspend()
  const [[, tanks]] = wrote('tanks')
  assert.deepEqual(tanks, { where: { farmId: FARM, responsibleUserId: 'tech' }, data: { responsibleUserId: null } })
  assert.equal(wrote('member').length, 1)
})

test('suspending takes their open and in-progress alerts back to "nobody yet", keeping status and notes', async () => {
  fakePrisma({ openAlerts: [ALERT_1, ALERT_2] })
  await suspend()
  const [[, alerts]] = wrote('alerts')
  assert.deepEqual(alerts.where, { id: { in: [ALERT_1, ALERT_2] } })
  assert.deepEqual(alerts.data, { responsibleUserId: null, assignedBy: null, assignedAt: null, acceptedAt: null, assignmentVersion: { increment: 1 } })
  for (const kept of ['status', 'handlingNotes', 'handledBy', 'handledAt']) assert.ok(!(kept in alerts.data), `${kept} must stay`)
})

test('only open and in-progress alerts of this farm and this person are looked up, so resolved ones are left alone', async () => {
  fakePrisma({ openAlerts: [ALERT_1] })
  await suspend()
  const query = state.sql.find((text) => text.includes('alerts_notifications'))
  assert.match(query, /farm_id = \?::uuid/)
  assert.match(query, /responsible_user_id = \?/)
  assert.match(query, /status IN \('open', 'in_progress'\)/)
  assert.match(query, /FOR UPDATE/)
})

test('with no alert held, no alert is written and no message is sent', async () => {
  fakePrisma({ openAlerts: [] })
  await suspend()
  await flush()
  assert.equal(wrote('alerts').length, 0)
  assert.deepEqual(events, [])
})

test('realtime messages go out for each moved alert, and only after the change is saved', async () => {
  fakePrisma({ openAlerts: [ALERT_1, ALERT_2] })
  await suspend()
  await flush()
  assert.deepEqual(events.map(({ event, farmId, alertId, afterCommit }) => ({ event, farmId, alertId, afterCommit })), [
    { event: 'alert:updated', farmId: FARM, alertId: ALERT_1, afterCommit: true },
    { event: 'alert:updated', farmId: FARM, alertId: ALERT_2, afterCommit: true },
  ])
})

test('changing the role of a technician frees both tanks and alerts', async () => {
  fakePrisma({ openAlerts: [ALERT_1] })
  await edit({ role: 'WAREHOUSE_STAFF', areaId: null })
  assert.equal(wrote('tanks').length, 1)
  assert.equal(wrote('alerts').length, 1)
})

test('changing the area frees both tanks and alerts', async () => {
  fakePrisma({ openAlerts: [ALERT_1] })
  await edit({ areaId: OTHER_AREA })
  assert.equal(wrote('tanks').length, 1)
  assert.equal(wrote('alerts').length, 1)
})

test('a technician made area manager in the same area loses the tanks but keeps the alerts', async () => {
  fakePrisma({ openAlerts: [ALERT_1] })
  await edit({ role: 'AREA_MANAGER' })
  assert.equal(wrote('tanks').length, 1)
  assert.equal(wrote('alerts').length, 0)
})

test('an area manager made technician in the same area keeps the alerts', async () => {
  fakePrisma({ target: member({ role: 'AREA_MANAGER' }), openAlerts: [ALERT_1] })
  await edit({ role: 'TECHNICIAN' })
  assert.equal(wrote('alerts').length, 0)
  assert.equal(wrote('tanks').length, 0)
})

test('changing only the name or phone frees nothing', async () => {
  fakePrisma({ openAlerts: [ALERT_1] })
  await edit({ displayName: 'Tên mới', phone: '0912345678' })
  assert.equal(wrote('tanks').length, 0)
  assert.equal(wrote('alerts').length, 0)
  assert.equal(state.sql.filter((text) => text.includes('alerts_notifications')).length, 0)
})

test('switching a member back on does not give anything back', async () => {
  fakePrisma({ target: member({ status: 'suspended' }), openAlerts: [ALERT_1] })
  await updateMembershipStatus({ input: { farmId: FARM, status: 'active' }, userId: 'tech', actor: OWNER, membership: owner })
  assert.equal(wrote('tanks').length, 0)
  assert.equal(wrote('alerts').length, 0)
  assert.equal(wrote('member').length, 1)
})

test('switching a warehouse worker back on does not touch tanks or alerts at all', async () => {
  fakePrisma({ target: member({ role: 'WAREHOUSE_STAFF', areaId: null, status: 'suspended' }), openAlerts: [ALERT_1] })
  await updateMembershipStatus({ input: { farmId: FARM, status: 'active' }, userId: 'tech', actor: OWNER, membership: owner })
  assert.equal(wrote('tanks').length, 0)
  assert.equal(wrote('alerts').length, 0)
  assert.equal(state.sql.filter((text) => text.includes('alerts_notifications')).length, 0)
})

test('an area manager suspending a technician in their area frees them the same way', async () => {
  fakePrisma({ openAlerts: [ALERT_1] })
  await suspend(areaManager)
  assert.equal(wrote('tanks').length, 1)
  assert.equal(wrote('alerts').length, 1)
})

for (const failOn of ['alert.updateMany', 'tank.updateMany', 'member.update']) {
  test(`if ${failOn} fails nothing is changed and no message goes out`, async () => {
    fakePrisma({ openAlerts: [ALERT_1], failOn })
    await assert.rejects(suspend())
    await flush()
    assert.deepEqual(state.writes, [])
    assert.deepEqual(events, [])
  })
}
