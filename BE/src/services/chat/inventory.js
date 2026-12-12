const requestStatuses = ['pending', 'fulfilled', 'rejected', 'cancelled']
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

function calendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value + 'T00:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value + 'T')
}

export function inventoryToolRequest(name, args, base) {
  const { q, page, status, supplyId, from, to } = args ?? {}
  const params = new URLSearchParams({ limit: '10' })
  if (Number.isInteger(page) && page >= 1 && page <= 1000) params.set('page', String(page))

  switch (name) {
    case 'inventory_stock':
      if (typeof q === 'string' && q.trim()) params.set('q', q.trim().slice(0, 150))
      return base + '/inventory-supplies?' + params
    case 'inventory_requests':
      if (status !== undefined && !requestStatuses.includes(status)) return null
      params.set('status', status ?? 'pending')
      return base + '/inventory-transactions/requests?' + params
    case 'inventory_usage':
      if (supplyId !== undefined && (typeof supplyId !== 'string' || !uuid.test(supplyId))) return null
      if (from !== undefined && !calendarDate(from) || to !== undefined && !calendarDate(to)) return null
      if (from && to && from > to) return null
      if (supplyId) params.set('supplyId', supplyId)
      if (from) params.set('from', from + 'T00:00:00.000+07:00')
      if (to) params.set('to', to + 'T23:59:59.999+07:00')
      return base + '/inventory-transactions?' + params
    default:
      return null
  }
}

const inventoryFields = {
  inventory_stock: ({ id, name, category, quantity, unit, minThreshold }) =>
    ({ id, name, category, quantity, unit, minThreshold }),
  inventory_requests: ({ id, status, createdAt, supply, quantity, area, tank, requester }) => ({
    id, status, createdAt, supply: supply?.name ?? null, unit: supply?.unit ?? null,
    quantity, area: area?.name ?? null, tank: tank?.code ?? tank?.name ?? null,
    requestedBy: requester?.displayName ?? null,
  }),
  inventory_usage: ({ transactionDate, quantity, supply, creator, supplyRequest, batch }) => ({
    transactionDate, quantity, supply: supply?.name ?? null, unit: supply?.unit ?? null,
    recordedBy: creator?.displayName ?? null,
    area: supplyRequest?.area?.name ?? null,
    tank: supplyRequest?.tank?.code ?? batch?.tank?.code ?? null,
    batchCode: batch?.batchCode ?? null,
  }),
}

export function inventoryToolData(name, data) {
  if (!Object.hasOwn(inventoryFields, name)) return data
  return { items: data.items.map(inventoryFields[name]), pagination: data.pagination }
}
