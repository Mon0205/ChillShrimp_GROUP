import * as costReportService from '../../../services/inventory/cost-report.service.js'
import { sendData } from '../../../utils/http.js'

export async function getCostReport(req, res) {
  const result = await costReportService.getCostReport({ farmId: req.params.farmId, membership: req.membership, filters: req.query })
  return sendData(res, result)
}
