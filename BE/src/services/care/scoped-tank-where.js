import { createHttpError } from '../../utils/http.js'

export function scopedTankWhere(operation, extra = {}) {
  if (!['OWNER', 'FARM_MANAGER'].includes(operation.membership.role) && !operation.membership.areaId) {
    throw createHttpError(403, 'Tài khoản chưa được gán khu vực.')
  }
  return {
    farmId: operation.farmId,
    deletedAt: null,
    ...(['OWNER', 'FARM_MANAGER'].includes(operation.membership.role) ? {} : { areaId: operation.membership.areaId }),
    ...extra,
  }
}
