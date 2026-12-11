export const careFormTool = {
  type: 'function',
  function: {
    name: 'care_form',
    description: 'Prepare editable fields for one care log form. Use only when the user asks to record an activity. Return explicitly provided values for the selected form type. The user reviews and saves the form.',
    parameters: {
      type: 'object',
      properties: {
        kind: {
          type: 'string',
          enum: [ 'feeding', 'water-parameters', 'water-changes' ],
          description: 'Type of care log to open.'
        },
        tank: { type: 'string', description: 'Tank name or code supplied by the user.' },
        notes: { type: 'string', description: 'Notes supplied by the user.' },
        feedingTime: {
          type: 'string',
          description: 'Vietnam local date and time in YYYY-MM-DDTHH:mm format.'
        },
        feedName: { type: 'string', description: 'Name of the feed used.' },
        amount: { type: 'number', description: 'Amount of feed in the unit supplied by the user.' },
        unit: { type: 'string', description: 'Feed unit as supplied by the user.' },
        recordedAt: {
          type: 'string',
          description: 'Vietnam local date and time in YYYY-MM-DDTHH:mm format.'
        },
        temperature: { type: 'number' },
        ph: { type: 'number' },
        salinity: { type: 'number' },
        dissolvedOxygen: { type: 'number' },
        nh3: { type: 'number' },
        tan: { type: 'number' },
        no2: { type: 'number' },
        nitrate: { type: 'number' },
        alkalinity: { type: 'number' },
        h2s: { type: 'number' },
        turbidity: { type: 'number' },
        waterLevelM: { type: 'number' },
        measurementMethod: { type: 'string' },
        measurementDevice: { type: 'string' },
        performedAt: {
          type: 'string',
          description: 'Vietnam local date and time in YYYY-MM-DDTHH:mm format.'
        },
        waterChangePercentage: {
          type: 'number',
          minimum: 0,
          maximum: 100,
          description: 'Percentage of water replaced, from 0 to 100.'
        }
      },
      required: [ 'kind' ],
      additionalProperties: false
    }
  }
}
