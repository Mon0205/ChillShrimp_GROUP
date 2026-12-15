export const todayTool = {
  type: 'function',
  function: {
    name: 'today',
    description: 'Get today’s dashboard tasks for the signed-in user in the selected farm. Use this when asked what needs attention today. Returns task cards and the authorized scope.',
    parameters: { type: 'object', properties: {}, required: [], additionalProperties: false }
  }
}
