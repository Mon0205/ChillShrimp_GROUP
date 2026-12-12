import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatNumber } from '../src/utils/number.js'

test('thousands are separated by a space that does not break, decimals by a dot', () => {
  assert.equal(formatNumber(1234567.5), '1\u00a0234\u00a0567.5')
  assert.equal(formatNumber('12500'), '12\u00a0500')
  assert.equal(formatNumber(-4000), '-4\u00a0000')
  assert.equal(formatNumber(999), '999')
  assert.equal(formatNumber(9.096, { maximumFractionDigits: 3 }), '9.096')
  assert.equal(formatNumber(1.25, { maximumFractionDigits: 1 }), '1.3')
})
