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
      items,
      mixedAssignees: items.some(item => item.responsibleUserId !== primary.responsibleUserId),
      mixedStatuses: items.some(item => item.status !== primary.status),
      isRead: items.every(item => item.isRead),
      title: multiple ? `${indicators.length} chỉ số vượt ngưỡng` : primary.title,
      message: multiple ? `${tank?.name || 'Ao/bể'} · ${indicators.map(item => item.title).join(', ')}` : primary.message,
    }
  })
}
