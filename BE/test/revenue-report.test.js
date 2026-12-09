import { afterEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { resetPrismaClientForTests, setPrismaClientForTests } from '../src/config/prisma.js'
import {
  getCombinedRevenueReport, getRevenueReport, getRevenueSummary, lastMonths, monthStart, monthsBetween, parseMonth, parsePeriod, periodsBetween, reportRange,
} from '../src/services/sales/revenue-report.service.js'

afterEach(() => resetPrismaClientForTests())

const FARM_A = '11111111-1111-4111-8111-111111111111'
const FARM_B = '22222222-2222-4222-8222-222222222222'

// Answers each raw query by the column alias that only that query selects.
function fakePrisma({ raw = {}, farmMembers = [] } = {}) {
  const seen = []
  setPrismaClientForTests({
    $queryRaw: async (sql) => {
      seen.push(sql)
      const key = Object.keys(raw).find((alias) => sql.sql.includes('"' + alias + '"'))
      return key ? raw[key] : []
    },
    $transaction: (queries) => Promise.all(queries),
    farmMember: { findMany: async (args) => { seen.push(args); return farmMembers } },
  })
  return seen
}

test('a month starts at midnight Vietnam time', () => {
  assert.equal(monthStart({ year: 2026, month: 11 }).toISOString(), '2026-10-31T17:00:00.000Z')
  assert.equal(monthStart({ year: 2027, month: 1 }).toISOString(), '2026-12-31T17:00:00.000Z')
})

test('the last six months end with the current Vietnamese month, across a year boundary', () => {
  assert.deepEqual(lastMonths(6, new Date('2026-11-20T18:30:00.000Z')), { from: '2026-06', to: '2026-11' })
  // 2026-12-31 18:00 UTC is already 1 January 2027 in Vietnam.
  assert.deepEqual(lastMonths(3, new Date('2026-12-31T18:00:00.000Z')), { from: '2026-11', to: '2027-01' })
})

test('month ranges are validated', () => {
  assert.throws(() => parseMonth('2026-13'), { status: 400 })
  assert.throws(() => parseMonth('11/2026'), { status: 400 })
  assert.throws(() => monthsBetween('2026-11', '2026-06'), { status: 400 })
  assert.throws(() => monthsBetween('2024-01', '2026-01'), { status: 400 })
  const { keys, start, end } = monthsBetween('2026-11', '2027-01')
  assert.deepEqual(keys, ['2026-11', '2026-12', '2027-01'])
  assert.equal(start.toISOString(), '2026-10-31T17:00:00.000Z')
  assert.equal(end.toISOString(), '2027-01-31T17:00:00.000Z')
})

test('the report range defaults to six months and needs both ends', () => {
  assert.deepEqual(reportRange({}, new Date('2026-11-20T18:30:00.000Z')), { from: '2026-06', to: '2026-11' })
  assert.throws(() => reportRange({ from: '2026-01' }), { status: 400 })
})

test('the summary fills empty months, keeps money exact and counts open debt', async () => {
  const seen = fakePrisma({
    raw: {
      deliveredQuantity: [{ farmId: FARM_A, month: '2026-11', revenue: '10000000.10', deliveredQuantity: 70000n }],
      orderValue: [{ farmId: FARM_A, month: '2026-10', orderValue: '10000000.20' }],
      collected: [{ farmId: FARM_A, month: '2026-11', collected: '6000000.00' }, { farmId: FARM_A, month: '2026-12', collected: '4000000.00' }],
      outstandingAmount: [{ farmId: FARM_A, outstandingAmount: '4000000.00', outstandingOrders: 1 }],
    },
  })
  const summary = await getRevenueSummary({ farmId: FARM_A, from: '2026-10', to: '2026-12' })
  assert.deepEqual(summary.byMonth, [
    { month: '2026-10', revenue: '0.00', deliveredQuantity: 0, orderValue: '10000000.20', collected: '0.00' },
    { month: '2026-11', revenue: '10000000.10', deliveredQuantity: 70000, orderValue: '0.00', collected: '6000000.00' },
    { month: '2026-12', revenue: '0.00', deliveredQuantity: 0, orderValue: '0.00', collected: '4000000.00' },
  ])
  assert.deepEqual(summary.totals, { revenue: '10000000.10', deliveredQuantity: 70000, orderValue: '10000000.20', collected: '10000000.00' })
  assert.deepEqual(summary.outstanding, { amount: '4000000.00', orders: 1 })
  // Every query is limited to the farm; the dated ones to the month range in Vietnam time.
  assert.equal(seen.length, 6)
  for (const sql of seen) assert.ok(sql.values.includes(FARM_A))
  for (const sql of [...seen.slice(0, 3), seen[4], seen[5]]) {
    assert.ok(sql.values.some((value) => value instanceof Date && value.toISOString() === '2026-09-30T17:00:00.000Z'))
    assert.ok(sql.values.some((value) => value instanceof Date && value.toISOString() === '2026-12-31T17:00:00.000Z'))
  }
  // Draft and cancelled orders have no order value.
  assert.ok(seen[1].values.includes('draft') && seen[1].values.includes('cancelled'))
})

test('money is added as decimals, not floating point', async () => {
  fakePrisma({ raw: { deliveredQuantity: [
    { farmId: FARM_A, month: '2026-11', revenue: '0.10', deliveredQuantity: 1n },
    { farmId: FARM_B, month: '2026-11', revenue: '0.20', deliveredQuantity: 1n },
  ] } })
  const summary = await getRevenueSummary({ farmIds: [FARM_A, FARM_B], from: '2026-11', to: '2026-11' })
  assert.equal(summary.totals.revenue, '0.30')
  assert.deepEqual(summary.byFarm.map((farm) => farm.revenue), ['0.10', '0.20'])
})

test('only the owner and the farm manager see the revenue report', async () => {
  for (const role of ['AREA_MANAGER', 'TECHNICIAN', 'WAREHOUSE_STAFF']) {
    fakePrisma()
    await assert.rejects(getRevenueReport({ farmId: FARM_A, membership: { role }, filters: {} }), { status: 403 })
  }
  for (const role of ['OWNER', 'FARM_MANAGER']) {
    fakePrisma()
    const report = await getRevenueReport({ farmId: FARM_A, membership: { role }, actor: { id: 'u1' }, filters: { from: '2026-10', to: '2026-11' } })
    assert.deepEqual(report.range, { from: '2026-10', to: '2026-11' })
    assert.equal(report.byFarm, undefined)
  }
})

test('the lot table adds up to the revenue and leaves the average price empty until delivered', async () => {
  fakePrisma({ raw: {
    lotRevenue: [
      { batchId: 'b1', batchCode: 'LOT-1', batchStatus: 'sold', tankCode: 'B-01', tankName: 'Bể 1', orderedQuantity: 50000n, lotDelivered: 40000n, lotRevenue: '6000000.00' },
      { batchId: 'b2', batchCode: 'LOT-2', batchStatus: 'ready_for_sale', tankCode: null, tankName: null, orderedQuantity: 30000n, lotDelivered: 0n, lotRevenue: '0' },
    ],
    deliveredQuantity: [{ farmId: FARM_A, month: '2026-11', revenue: '6000000.00', deliveredQuantity: 40000n }],
  } })
  const report = await getRevenueReport({ farmId: FARM_A, membership: { role: 'FARM_MANAGER' }, filters: { from: '2026-11', to: '2026-11' } })
  assert.deepEqual(report.byBatch[0], {
    batchId: 'b1', batchCode: 'LOT-1', batchStatus: 'sold', tank: { code: 'B-01', name: 'Bể 1' },
    orderedQuantity: 50000, deliveredQuantity: 40000, revenue: '6000000.00', averagePrice: '150.00',
  })
  assert.equal(report.byBatch[1].averagePrice, null)
  assert.equal(report.byBatch[1].tank, null)
  const lotTotal = report.byBatch.reduce((sum, row) => sum + Number(row.revenue), 0)
  assert.equal(lotTotal, Number(report.totals.revenue))
  assert.equal(report.ownedFarms, 0) // a farm manager is never offered the combined view
})

test('the combined view needs two owned farms and counts only real owner memberships', async () => {
  const seen = fakePrisma({ farmMembers: [{ farm: { id: FARM_A, code: 'A', name: 'Trại A', status: 'active' } }] })
  await assert.rejects(getCombinedRevenueReport({ actor: { id: 'u1' }, filters: {} }), { status: 403 })
  assert.deepEqual(seen[0].where, { userId: 'u1', role: 'OWNER', status: 'active' })
})

test('the combined view adds up every owned farm, archived ones included, highest revenue first', async () => {
  const seen = fakePrisma({
    farmMembers: [
      { farm: { id: FARM_A, code: 'A', name: 'Trại A', status: 'active' } },
      { farm: { id: FARM_B, code: 'B', name: 'Trại B', status: 'archived' } },
    ],
    raw: {
      deliveredQuantity: [
        { farmId: FARM_A, month: '2026-11', revenue: '1000000.00', deliveredQuantity: 10n },
        { farmId: FARM_B, month: '2026-10', revenue: '3000000.00', deliveredQuantity: 30n },
      ],
      outstandingAmount: [{ farmId: FARM_B, outstandingAmount: '500000.00', outstandingOrders: 1 }],
    },
  })
  const report = await getCombinedRevenueReport({ actor: { id: 'u1' }, filters: { from: '2026-10', to: '2026-11' } })
  assert.equal(report.farms, 2)
  assert.deepEqual(report.byFarm.map((row) => [row.farm.name, row.farm.status, row.revenue]), [['Trại B', 'archived', '3000000.00'], ['Trại A', 'active', '1000000.00']])
  assert.equal(report.totals.revenue, '4000000.00')
  assert.deepEqual(report.byFarm[0].outstanding, { amount: '500000.00', orders: 1 })
  assert.deepEqual(report.outstanding, { amount: '500000.00', orders: 1 })
  // Both farms go into the same queries.
  const delivered = seen.find((entry) => entry.sql?.includes('"deliveredQuantity"'))
  assert.ok(delivered.values.includes(FARM_A) && delivered.values.includes(FARM_B))
})

test('a day or week view takes dates, starts weeks on Monday and limits the range', () => {
  const days = periodsBetween('day', '2026-11-01', '2026-11-03')
  assert.deepEqual(days.keys, ['2026-11-01', '2026-11-02', '2026-11-03'])
  assert.equal(days.start.toISOString(), '2026-10-31T17:00:00.000Z')
  assert.equal(days.end.toISOString(), '2026-11-03T17:00:00.000Z')
  // 2026-11-01 is a Sunday: its week began on Monday 26 October and ends on Sunday 1 November.
  const weeks = periodsBetween('week', '2026-11-01', '2026-11-09')
  assert.deepEqual(weeks.keys, ['2026-10-26', '2026-11-02', '2026-11-09'])
  assert.equal(weeks.start.toISOString(), '2026-10-25T17:00:00.000Z')
  assert.equal(weeks.end.toISOString(), '2026-11-15T17:00:00.000Z')
  assert.throws(() => periodsBetween('day', '2026-11-05', '2026-11-01'), { status: 400 })
  assert.throws(() => periodsBetween('day', '2026-10-01', '2026-11-30'), { status: 400 })
  assert.throws(() => periodsBetween('week', '2026-01-05', '2026-11-30'), { status: 400 })
  assert.throws(() => periodsBetween('day', '2026-02-30', '2026-03-01'), { status: 400 })
  assert.throws(() => parsePeriod('year'), { status: 400 })
  assert.equal(parsePeriod(undefined), 'month')
})

test('day and week ranges default to the last 30 days and 12 weeks, in Vietnam time', () => {
  const now = new Date('2026-11-20T18:30:00.000Z') // already 21 November in Vietnam, a Saturday
  assert.deepEqual(reportRange({}, now, 'day'), { from: '2026-10-23', to: '2026-11-21' })
  assert.deepEqual(reportRange({}, now, 'week'), { from: '2026-08-31', to: '2026-11-21' })
  assert.throws(() => reportRange({ to: '2026-11-01' }, now, 'day'), { status: 400 })
})

test('a day view fills empty days and keeps the month view untouched', async () => {
  const seen = fakePrisma({ raw: { deliveredQuantity: [{ farmId: FARM_A, month: '2026-11-02', revenue: '300.50', deliveredQuantity: 3n }] } })
  const summary = await getRevenueSummary({ farmId: FARM_A, from: '2026-11-01', to: '2026-11-03', period: 'day' })
  assert.equal(summary.period, 'day')
  assert.equal(summary.byMonth, undefined)
  assert.deepEqual(summary.byPeriod.map((row) => [row.key, row.revenue]), [['2026-11-01', '0.00'], ['2026-11-02', '300.50'], ['2026-11-03', '0.00']])
  assert.ok(seen[0].sql.includes("date_trunc('day'") && seen[0].sql.includes('YYYY-MM-DD'))
  const monthly = await getRevenueSummary({ farmId: FARM_A, from: '2026-11', to: '2026-11' })
  assert.equal(monthly.period, 'month')
  assert.equal(monthly.byPeriod, undefined)
  assert.ok(monthly.byMonth)
  await assert.rejects(getRevenueSummary({ farmId: FARM_A, from: '2026-11-01', to: '2026-11-03', period: "day'); --" }), { status: 400 })
})

test('the report takes the period from the query and refuses an unknown one', async () => {
  fakePrisma()
  const report = await getRevenueReport({ farmId: FARM_A, membership: { role: 'OWNER' }, actor: { id: 'u1' }, filters: { period: 'week', from: '2026-11-02', to: '2026-11-08' } })
  assert.equal(report.period, 'week')
  assert.deepEqual(report.range, { from: '2026-11-02', to: '2026-11-02' })
  await assert.rejects(getRevenueReport({ farmId: FARM_A, membership: { role: 'OWNER' }, actor: { id: 'u1' }, filters: { period: 'year' } }), { status: 400 })
})

test('a cancelled order that took money gives it back in the month it was cancelled', async () => {
  fakePrisma({
    raw: {
      collected: [{ farmId: FARM_A, month: '2026-11', collected: '1000000.00' }],
      refunded: [{ farmId: FARM_A, month: '2026-12', refunded: '1000000.00' }],
    },
  })
  const summary = await getRevenueSummary({ farmId: FARM_A, from: '2026-11', to: '2026-12' })
  assert.deepEqual(summary.byMonth.map((row) => row.collected), ['1000000.00', '-1000000.00'])
  assert.equal(summary.totals.collected, '0.00')
  assert.equal(summary.byFarm.length, 1)
})

test('what a closed order took beyond its new total comes off collected, in the period of the closing', async () => {
  fakePrisma({
    raw: {
      collected: [{ farmId: FARM_A, month: '2026-11', collected: '1000000.00' }],
      excessRefunded: [{ farmId: FARM_A, month: '2026-12', excessRefunded: '600000.00' }],
    },
  })
  const summary = await getRevenueSummary({ farmId: FARM_A, from: '2026-11', to: '2026-12' })
  assert.deepEqual(summary.byMonth.map((row) => row.collected), ['1000000.00', '-600000.00'])
  assert.equal(summary.totals.collected, '400000.00')
})

test('a cancelled order and a closed one are taken off separately, never twice', async () => {
  fakePrisma({
    raw: {
      refunded: [{ farmId: FARM_A, month: '2026-12', refunded: '100000.00' }],
      excessRefunded: [{ farmId: FARM_A, month: '2026-12', excessRefunded: '50000.00' }],
    },
  })
  const summary = await getRevenueSummary({ farmId: FARM_A, from: '2026-12', to: '2026-12' })
  assert.equal(summary.totals.collected, '-150000.00')
})
