export function summarizeMeasurementGroups(groups) {
  return groups.map(group => {
    const items = group.items ?? [group]
    const primary = items.find(item => (item.alert ?? item).severity === 'critical') ?? items[0]
    const indicators = [...new Map(items.map(item => [item.alert?.id ?? item.id, item.alert ?? item])).values()]
    const multiple = indicators.length > 1
    const tank = (primary.alert ?? primary).tank
    return {
      ...primary,
      key: group.id,
      indicatorCount: indicators.length,
      items,
      mixedAssignees: items.some(item => item.responsibleUserId !== primary.responsibleUserId),
      mixedStatuses: items.some(item => item.status !== primary.status),
      isRead: items.every(item => item.isRead),
      title: multiple ? `${indicators.length} chỉ số vượt ngưỡng` : primary.title,
      message: multiple ? `${tank?.name || 'Ao/bể'} · ${indicators.map(item => item.title).join(', ')}` : primary.message,
    }
  })
}

export function mergeMeasurementNotifications(system, personal) {
  const merged = new Map(personal.map(item => [item.key, { ...item, severity: item.alert?.severity, personal: item }]))
  for (const item of system) {
    const existing = merged.get(item.key)
    const content = existing?.indicatorCount > item.indicatorCount ? existing : item
    merged.set(item.key, {
      ...content,
      severity: existing?.severity === 'critical' ? 'critical' : item.severity,
      isRead: false,
      personal: existing?.personal,
    })
  }
  return [...merged.values()].sort((a, b) => Number(a.isRead) - Number(b.isRead) || Date.parse(b.createdAt) - Date.parse(a.createdAt))
}
