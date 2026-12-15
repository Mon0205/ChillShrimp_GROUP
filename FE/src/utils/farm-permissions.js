export function canViewPondTanks(role) {
  return ['OWNER', 'FARM_MANAGER', 'AREA_MANAGER', 'TECHNICIAN'].includes(role)
}
