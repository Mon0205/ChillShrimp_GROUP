export const seedTools = [
  {
    type: 'function',
    function: {
      name: 'batches',
      description: 'Find accessible seed batches. Returns batch IDs, batch codes, supplier names, and tanks.',
      parameters: {
        type: 'object',
        properties: {
          q: { type: 'string', description: 'Batch code or search term supplied by the user.' }
        },
        required: [],
        additionalProperties: false
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'inspections',
      description: 'Get the latest counting inspection for a seed batch. Returns the AI estimate, manual count if recorded, inspection status, and timestamp.',
      parameters: {
        type: 'object',
        properties: { id: { type: 'string', description: 'Seed batch ID returned by batches.' } },
        required: [ 'id' ],
        additionalProperties: false
      }
    }
  }
]
