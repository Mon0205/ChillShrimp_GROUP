export function normalizeVat(value) {
  const raw = String(value ?? '').trim().toUpperCase().replace(',', '.')
  if (!raw || raw === 'KCT') return raw
  return /^\d{1,2}(?:\.\d{1,2})?%?$/.test(raw) ? String(Number(raw.replace('%', ''))) : null
}

export function vatLabel(value) {
  const rate = normalizeVat(value)
  return !rate ? 'Chưa nhập' : rate === 'KCT' ? 'KCT' : rate + '%'
}

const moneyString = cents => `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`

// New orders use net prices. Round VAT once on the entire subtotal.
export function orderAmounts(items, value, delivered = false) {
  const rate = normalizeVat(value)
  let net = 0n
  for (const item of items) {
    const count = delivered ? item.deliveredQuantity : item.quantity
    if (!/^\d+$/.test(String(count)) || !/^\d{1,16}(\.\d{1,2})?$/.test(String(item.unitPrice))) return null
    const [whole, fraction = ''] = String(item.unitPrice).split('.')
    net += BigInt(count) * (BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')))
  }
  if (!rate) return { net: moneyString(net), tax: null, gross: null }
  const basis = rate === 'KCT' ? 0n : BigInt(Math.round(Number(rate) * 100))
  const tax = (net * basis + 5000n) / 10000n
  return { net: moneyString(net), tax: moneyString(tax), gross: moneyString(net + tax) }
}

// Legacy orders keep gross-inclusive prices and individual line rates.
export function vatBreakdown(lines) {
  let net = 0n, gross = 0n
  for (const line of lines) {
    const rate = normalizeVat(line.vatRate)
    if (!rate || !line.amount) return null
    const value = BigInt(line.amount.replace('.', ''))
    const divisor = 10000n + BigInt(rate === 'KCT' ? 0 : Math.round(Number(rate) * 100))
    gross += value
    net += (value * 10000n + divisor / 2n) / divisor
  }
  return { net: moneyString(net), tax: moneyString(gross - net) }
}
