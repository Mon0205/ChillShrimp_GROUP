import { Router } from 'express'
import { requireAuth, requireFarmManager } from '../../../middlewares/auth.middleware.js'
import { registerGetCostReport } from './get.js'

// Owner and farm manager only: the service refuses the other roles that pass requireFarmManager.
export const costReportRouter = Router({ mergeParams: true })
costReportRouter.use(requireAuth, requireFarmManager)
registerGetCostReport(costReportRouter)
