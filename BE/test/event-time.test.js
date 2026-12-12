import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeWaterParameterLogInput } from '../src/utils/water-parameter-log.validation.js'
import { normalizeFeedingLogInput } from '../src/utils/feeding-log.validation.js'
import { normalizeTreatmentLogInput } from '../src/utils/treatment-log.validation.js'
import { normalizeWaterChangeLogInput } from '../src/utils/water-change-log.validation.js'
import { normalizeInventoryImportInput } from '../src/utils/inventory-import.validation.js'
import { normalizeInventoryAdjustmentInput } from '../src/utils/inventory-request.validation.js'

const ID = '22222222-2222-4222-8222-222222222222'
const at = (minutes) => new Date(Date.now() + minutes * 60_000).toISOString()

// Each entry builds a valid input for a given time.
const cases = {
  'water parameters': [(t) => normalizeWaterParameterLogInput({ tankId: ID, ph: 8, recordedAt: t }), 'Thời điểm đo'],
  feeding: [(t) => normalizeFeedingLogInput({ feedName: 'a', unit: 'kg', amount: 1, feedingTime: t }), 'Thời gian cho ăn'],
  treatment: [(t) => normalizeTreatmentLogInput({ tankId: ID, productName: 'a', amount: 1, unit: 'g', purpose: 'x', performedAt: t }), 'Thời điểm thực hiện'],
  'water change': [(t) => normalizeWaterChangeLogInput({ tankId: ID, waterChangePercentage: 10, performedAt: t }), 'Thời điểm thay nước'],
  'stock import': [(t) => normalizeInventoryImportInput({ supplyId: ID, quantity: 1, unitPrice: 1, transactionDate: t }), 'Thời điểm nhập kho'],
  'stock adjustment': [(t) => normalizeInventoryAdjustmentInput({ supplyId: ID, direction: 'increase', quantity: 1, reason: 'x', transactionDate: t }), 'Thời điểm điều chỉnh'],
}

for (const [name, [run, label]] of Object.entries(cases)) {
  test(`${name}: a time far in the future is refused, naming the field`, () => {
    assert.throws(() => run('2035-01-01T00:00:00Z'), (error) => error.message === `${label} không được ở tương lai.`)
  })
  test(`${name}: a clock a few minutes fast still saves, 15 minutes ahead does not`, () => {
    assert.doesNotThrow(() => run(at(5)))
    assert.throws(() => run(at(15)), /tương lai/)
  })
  test(`${name}: writing up a few days late is accepted, more than a week back is refused`, () => {
    assert.doesNotThrow(() => run(at(-30)))
    assert.doesNotThrow(() => run(at(-60 * 24 * 6)))
    assert.throws(() => run(at(-60 * 24 * 8)), (error) => error.message === `${label} không được cũ hơn 7 ngày.`)
    assert.throws(() => run('2020-01-01T00:00:00Z'), /cũ hơn 7 ngày/)
  })
}
