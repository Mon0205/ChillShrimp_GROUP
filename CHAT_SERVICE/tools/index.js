import { inventoryTools } from './inventory.js'
import { careFormTool } from './care-draft.js'
import { seedTools } from './seed-batches.js'
import { todayTool } from './daily-tasks.js'
import { waterTools } from './water-readings.js'

import { webSearchTool } from './web-search.js'

export const tools = [todayTool, ...waterTools, ...seedTools, ...inventoryTools, careFormTool]
export { webSearchTool }
