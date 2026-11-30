import { Prisma } from '@prisma/client'
import { prisma } from '../../config/prisma.js'
import { createHttpError } from '../../utils/http.js'
import { getRevenueSummary, parsePeriod, periodSql, periodsBetween, reportRange } from '../sales/revenue-report.service.js'

// Material cost = supplies actually handed out (usage transactions: quantity × the unit price recorded then),
// the same rule the dashboard uses. Stock imports are money spent buying, not cost used; adjustments are
// corrections. Periods (day, week, month) and Vietnam time come from the revenue report, so both reports
// cut time the same way. Only supplies are counted: labour, power and water are not recorded in the system.
const REPORT_ROLES = ['OWNER', 'FARM_MANAGER']

const decimal = (value) => new Prisma.Decimal(value ?? 0)
const money = (value) => value.toFixed(2)

// Usage transactions of one farm inside the range. A transaction belongs to the tank of its supply request or,
// for usage recorded by hand, to the tank of its seed batch.
function usageFrom(farmId, start, end) {
  return Prisma.sql`
    FROM "inventory_transactions" t
    JOIN "inventory_supplies" s ON s."id" = t."supply_id"
    LEFT JOIN "supply_requests" r ON r."id" = t."supply_request_id"
    LEFT JOIN "seed_batches" b ON b."id" = t."batch_id"
    LEFT JOIN "ponds_tanks" pt ON pt."id" = COALESCE(r."tank_id", b."tank_id")
    WHERE s."farm_id" = CAST(${farmId} AS UUID)
      AND t."transaction_type" = 'usage'
      AND t."transaction_date" >= ${start} AND t."transaction_date" < ${end}`
}

const cost = Prisma.sql`COALESCE(SUM(t."quantity" * t."unit_price"), 0)::text`

export async function getCostReport({ farmId, membership, filters = {}, now }) {
  if (!REPORT_ROLES.includes(membership?.role)) throw createHttpError(403, 'Bạn không có quyền xem chi phí của trại này.')
  const period = parsePeriod(filters.period)
  const range = reportRange(filters, now, period)
  const { keys, start, end } = periodsBetween(period, range.from, range.to)
  const from = usageFrom(farmId, start, end)

  const [periodRows, categoryRows, supplyRows, tankRows] = await prisma.$transaction([
    prisma.$queryRaw(Prisma.sql`SELECT ${periodSql('t."transaction_date"', period)} AS "periodKey", ${cost} AS "periodCost" ${from} GROUP BY 1`),
    prisma.$queryRaw(Prisma.sql`SELECT s."category" AS "category", ${cost} AS "categoryCost" ${from} GROUP BY 1 ORDER BY 2 DESC`),
    prisma.$queryRaw(Prisma.sql`
      SELECT s."id"::text AS "supplyId", s."name" AS "name", s."category" AS "category", s."unit" AS "unit",
             SUM(t."quantity")::text AS "usedQuantity", ${cost} AS "supplyCost"
      ${from} GROUP BY s."id", s."name", s."category", s."unit" ORDER BY SUM(t."quantity" * t."unit_price") DESC, s."name"`),
    prisma.$queryRaw(Prisma.sql`
      SELECT pt."id"::text AS "tankId", pt."code" AS "tankCode", pt."name" AS "tankName", ${cost} AS "tankCost"
      ${from} GROUP BY pt."id", pt."code", pt."name" ORDER BY SUM(t."quantity" * t."unit_price") DESC, pt."code"`),
  ])
  const revenueSummary = await getRevenueSummary({ farmId, from: range.from, to: range.to, period })

  const costOf = new Map(periodRows.map((row) => [row.periodKey, decimal(row.periodCost)]))
  const revenueSeries = revenueSummary.byPeriod ?? revenueSummary.byMonth.map(({ month, ...figures }) => ({ key: month, ...figures }))
  const revenueOf = new Map(revenueSeries.map((row) => [row.key, decimal(row.revenue)]))
  const series = keys.map((key) => {
    const materialCost = costOf.get(key) ?? decimal(0)
    const revenue = revenueOf.get(key) ?? decimal(0)
    return { key, materialCost: money(materialCost), revenue: money(revenue), grossProfit: money(revenue.minus(materialCost)) }
  })

  const totalCost = periodRows.reduce((sum, row) => sum.plus(decimal(row.periodCost)), decimal(0))
  const totalRevenue = decimal(revenueSummary.totals.revenue)
  const grossProfit = totalRevenue.minus(totalCost)
  const share = (value) => (totalCost.gt(0) ? decimal(value).div(totalCost).times(100).toFixed(1) : null)

  return {
    period,
    range: revenueSummary.range,
    totals: {
      materialCost: money(totalCost),
      revenue: money(totalRevenue),
      grossProfit: money(grossProfit),
      // Gross margin = gross profit / revenue; empty until something is sold.
      marginPercent: totalRevenue.gt(0) ? grossProfit.div(totalRevenue).times(100).toFixed(1) : null,
    },
    byPeriod: series,
    byCategory: categoryRows.map((row) => ({ category: row.category, materialCost: money(decimal(row.categoryCost)), sharePercent: share(row.categoryCost) })),
    bySupply: supplyRows.map((row) => ({
      supplyId: row.supplyId, name: row.name, category: row.category, unit: row.unit,
      usedQuantity: decimal(row.usedQuantity).toString(), materialCost: money(decimal(row.supplyCost)), sharePercent: share(row.supplyCost),
    })),
    // Cost handed out with no tank (hand-written usage without a lot) stays in one row so the rows add up to the total.
    byTank: tankRows.map((row) => ({
      tank: row.tankId ? { id: row.tankId, code: row.tankCode, name: row.tankName } : null,
      materialCost: money(decimal(row.tankCost)), sharePercent: share(row.tankCost),
    })),
  }
}
