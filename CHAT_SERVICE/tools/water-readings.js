export const waterTools = [
  {
    type: 'function',
    function: {
      name: 'tanks',
      description: 'List accessible tanks with their IDs, names, and codes. Use it to resolve a tank reference before calling water. Ask for clarification if the reference matches multiple tanks.',
      parameters: { type: 'object', properties: {}, required: [], additionalProperties: false }
    }
  },
  {
    type: 'function',
    function: {
      name: 'water',
      description: 'Read water measurements and current thresholds for one tank. Omit the time range to get the latest measurement. Results for a time range are paginated.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Tank ID returned by tanks.' },
          from: {
            type: 'string',
            description: 'Inclusive start time in ISO 8601, with the +07:00 offset for Vietnam local time.'
          },
          to: {
            type: 'string',
            description: 'Inclusive end time in ISO 8601, with the +07:00 offset for Vietnam local time.'
          },
          page: {
            type: 'integer',
            minimum: 1,
            description: 'One-based page number. Use pagination metadata to fetch additional pages.'
          }
        },
        required: [ 'id' ],
        additionalProperties: false
      }
    }
  }
]
