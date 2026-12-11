import { careFormTool } from './care-draft.js'
import { seedTools } from './seed-batches.js'
import { todayTool } from './daily-tasks.js'
import { waterTools } from './water-readings.js'

export const tools = [todayTool, ...waterTools, ...seedTools, careFormTool]
