export function groupByMeasurement(rows) {
  const groups = new Map()
  for (const row of rows) {
    const sourceLogId = row.alert?.sourceLogId ?? row.sourceLogId
    const id = sourceLogId ? `measurement:${sourceLogId}` : `item:${row.alert?.id ?? row.id}`
    if (!groups.has(id)) groups.set(id, { id, ids: [] })
    groups.get(id).ids.push(row.id)
  }
  return [...groups.values()]
}

export async function measurementGroupPage({ rows, unreadRows, page, limit, loadItems }) {
  const groups = groupByMeasurement(rows)
  const selected = groups.slice((page - 1) * limit, page * limit)
  const ids = selected.flatMap(group => group.ids)
  const items = new Map((ids.length ? await loadItems(ids) : []).map(item => [item.id, item]))
  const unreadGroupIds = groupByMeasurement(unreadRows).map(group => group.id)
  return {
    items: selected.map(group => ({ id: group.id, items: group.ids.map(id => items.get(id)).filter(Boolean) })).filter(group => group.items.length),
    unreadCount: unreadGroupIds.length,
    unreadGroupIds,
    pagination: { page, limit, total: groups.length, pageCount: Math.ceil(groups.length / limit) },
  }
}
