import { inventoryToolRequest } from './inventory.js'

﻿const draftFields = {
  feeding: ['feedingTime', 'feedName', 'amount', 'unit', 'notes'],
  'water-parameters': ['recordedAt', 'ph', 'temperature', 'salinity', 'dissolvedOxygen', 'alkalinity', 'nh3', 'tan', 'no2', 'nitrate', 'h2s', 'turbidity', 'waterLevelM', 'measurementMethod', 'measurementDevice', 'notes'],
  'water-changes': ['performedAt', 'waterChangePercentage', 'notes'],
}
const timeFields = { feeding: 'feedingTime', 'water-parameters': 'recordedAt', 'water-changes': 'performedAt' }
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i

export function toolRequest(name, args, farmId) {
  const base = '/api/farms/' + encodeURIComponent(farmId)
  const { id, from, to, q, page } = args ?? {}
  const query = new URLSearchParams({ limit: '10' })
  switch (name) {
    case 'today': return base + '/dashboard/summary'
    case 'tanks': return base + '/ponds-tanks'
    case 'batches':
      if (typeof q === 'string') query.set('q', q.slice(0, 100))
      return base + '/seed-batches?' + query
    case 'inspections':
      return uuid.test(id) ? base + '/seed-batches/' + id + '/ai-inspections?limit=1' : null
    case 'water':
      if (!uuid.test(id)) return null
      query.set('tankId', id)
      query.set('includeThresholds', 'true')
      for (const [key, value] of Object.entries({ from, to })) {
        if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) query.set(key, value)
      }
      if (!from && !to) query.set('limit', '1')
      else if (Number.isInteger(page) && page > 0 && page <= 1000) query.set('page', String(page))
      return base + '/water-parameter-logs?' + query
    default: return inventoryToolRequest(name, args, base)
  }
}

export function careDraft(draft, tanks) {
  const kind = draft?.kind
  if (!Object.hasOwn(draftFields, kind)) return null
  const fields = { [timeFields[kind]]: '' }
  const name = typeof draft.tank === 'string' ? draft.tank.trim().toLowerCase() : ''
  const matches = name ? tanks.filter(tank =>
    [tank.code, tank.name].some(value => value?.trim().toLowerCase() === name)) : []
  if (matches.length === 1) fields.tankId = matches[0].id
  for (const key of draftFields[kind]) {
    const value = draft[key]
    if ((typeof value === 'string' && value.length <= 500) || (typeof value === 'number' && Number.isFinite(value))) {
      fields[key] = value
    }
  }
  const time = timeFields[kind]
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(fields[time])) fields[time] = ''
  return { kind, fields }
}
