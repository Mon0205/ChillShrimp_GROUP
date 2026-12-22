import { Prisma } from '@prisma/client'
import { amounts, invoiceRate } from '../operations.js'

export function orderTax(net, rate) {
  if (rate == null || rate === 'KCT') return new Prisma.Decimal(0)
  return net.times(rate).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
}

export function priceWithVat(net, rate) {
  return net.plus(orderTax(net, rate))
}

// Differences of cumulative VAT telescope across lines and deliveries, including early closure.
export function allocateDeliveryVat(order, lines, quickSale = false) {
  if (order.vatRate == null) return lines
  const prices = new Map(order.items.map(item => [item.id, item.unitPrice]))
  let net = quickSale ? new Prisma.Decimal(0) : order.items.reduce(
    (sum, item) => sum.plus(item.unitPrice.times(item.deliveredQuantity)), new Prisma.Decimal(0))
  let tax = orderTax(net, order.vatRate)
  return lines.map(line => {
    net = net.plus(prices.get(line.orderItemId).times(line.quantity))
    const next = orderTax(net, order.vatRate)
    const vatAmount = next.minus(tax)
    tax = next
    return { ...line, vatAmount }
  })
}

export async function setting(tx, farmId) {
  const saved = await tx.farmBillingSetting.findUnique({ where: { farmId } })
  if (saved) return saved.settings
  const farm = await tx.farm.findUniqueOrThrow({ where: { id: farmId }, select: { name: true, address: true } })
  return { seller: farm.name, address: farm.address || '', taxId: '', rates: ['KCT', '0'], budget: 0 }
}

export function invoiceSnapshot(
  order,
  items,
  config,
) {
  const { seller, address, taxId } = config
  const lines = items.map(({ quantity, orderItem, vatAmount }) => {
    const { unitPrice, batch, vatRate } = orderItem
    if (order.vatRate != null) {
      const net = unitPrice.times(quantity)
      if (vatAmount == null) throw new Error('Missing delivery VAT allocation')
      return {
        batchId: orderItem.batchId, batchCode: batch.batchCode, species: batch.species,
        quantity, price: unitPrice.toString(), rate: order.vatRate,
        net: net.toFixed(2), tax: vatAmount.toFixed(2), gross: net.plus(vatAmount).toFixed(2),
      }
    }
    const rate = vatRate == null ? null : invoiceRate(vatRate)
    const values =
      rate === null
        ? { gross: unitPrice.times(quantity).toFixed(2), net: null, tax: null }
        : amounts(unitPrice, quantity, rate)
    return {
      batchId: orderItem.batchId,
      batchCode: batch.batchCode,
      species: batch.species,
      quantity,
      price: unitPrice.toString(),
      rate,
      ...values,
    }
  })
  const totals = {}
  for (const key of ['net', 'tax', 'gross']) {
    totals[key] = lines.some((line) => line[key] == null)
      ? null
      : lines.reduce((sum, line) => sum.plus(line[key]), new Prisma.Decimal(0)).toFixed(2)
  }
  return {
    seller,
    address,
    taxId,
    buyer: order.customerName,
    buyerAddress: order.deliveryAddress || '',
    orderCode: order.orderCode,
    lines,
    totals,
  }
}

// Called inside the delivery transaction, after the idempotency check.
export function recordDelivery(tx, order, data, { quickSale = false } = {}) {
  data.items.create = allocateDeliveryVat(order, data.items.create, quickSale)
  return tx.salesDelivery.create({ data })
}
