import { asyncHandler } from '../../../middlewares/async-handler.js'
import { getCostReport } from '../../../controllers/inventory/cost-report/index.js'

export function registerGetCostReport(router) {
  router.get('/cost', asyncHandler(getCostReport))
}
