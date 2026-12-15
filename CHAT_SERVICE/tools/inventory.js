const page = { type: 'integer', minimum: 1, description: 'One-based page number. Use when more results are needed.' }
const date = { type: 'string', description: 'Vietnam local calendar date, YYYY-MM-DD.' }

export const inventoryTools = [
  {
    type: 'function',
    function: {
      name: 'inventory_stock',
      description: 'Read current on-hand inventory and units in the selected farm. Search by item name and use the returned ID to filter issuance history.',
      parameters: {
        type: 'object',
        properties: { q: { type: 'string', description: 'Full or partial inventory item name.' }, page },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'inventory_requests',
      description: 'Read supply requests in the selected farm and authorized area. Defaults to pending requests.',
      parameters: {
        type: 'object',
        properties: { status: { type: 'string', enum: ['pending', 'fulfilled', 'rejected', 'cancelled'] }, page },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'inventory_usage',
      description: 'Read inventory issuance history, including the recorded time, quantity, unit and staff display name. For a specific day, pass the same date in from and to.',
      parameters: {
        type: 'object',
        properties: { from: date, to: date, supplyId: { type: 'string', description: 'Inventory item ID returned by inventory_stock.' }, page },
        additionalProperties: false,
      },
    },
  },
]
