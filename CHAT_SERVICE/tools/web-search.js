export const webSearchTool = {
  type: 'function',
  function: {
    name: 'web_search',
    description: 'Search public web sources. Use for public information that needs verification. Never send account details, credentials, farm records, internal IDs, or private user information.',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string', description: 'A standalone public search query in the user’s language.' } },
      required: ['query'],
      additionalProperties: false,
    },
  },
}

export async function searchWeb(query, { apiKey, signal }) {
  if (typeof query !== 'string' || !query.trim() || query.length > 500) {
    throw new Error('Invalid web search query')
  }
  const request = async (endpoint, body) => {
    const response = await fetch('https://api.tavily.com/' + endpoint, {
      method: 'POST', signal, redirect: 'error',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
      body: JSON.stringify(body),
    })
    if (!response.ok) {
      const error = new Error('Tavily ' + endpoint + ' returned an HTTP error')
      error.status = response.status
      throw error
    }
    return response.json()
  }

  const { results } = await request('search', {
    query: query.trim(), search_depth: 'basic', max_results: 5, include_answer: false, include_published_date: true,
  })
  const candidates = new Map()
  for (const result of results ?? []) {
    if (!URL.canParse(result?.url)) continue
    const url = new URL(result.url)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || candidates.has(url.href)) continue
    candidates.set(url.href, {
      title: result.title?.trim() || url.hostname, url: url.href,
      ...(typeof result.published_date === 'string' ? { publishedDate: result.published_date } : {}),
    })
  }
  if (!candidates.size) return null

  const extracted = await request('extract', {
    urls: [...candidates.keys()], query: query.trim(), chunks_per_source: 2, extract_depth: 'basic', format: 'text',
  })
  const failed = new Set((extracted.failed_results ?? []).filter(result => URL.canParse(result?.url)).map(result => new URL(result.url).href))
  const readable = new Map()
  for (const result of extracted.results ?? []) {
    if (typeof result.raw_content !== 'string' || !URL.canParse(result.url)) continue
    const content = result.raw_content.trim().slice(0, 2400)
    const url = new URL(result.url).href
    if (content && !failed.has(url)) readable.set(url, content)
  }
  const sources = [...candidates.values()].filter(source => readable.has(source.url))
    .map(source => ({ ...source, content: readable.get(source.url) }))
  return sources.length ? sources : null
}

export function citationText(answer) {
  if (typeof answer !== 'string') return answer
  return answer
    .replace(/!?\[([^\]\r\n]+)\]\(<?(?:https?:\/\/|www\.)[^\s)]+>?\)/gi, '$1')
    .replace(/<?(?:https?:\/\/|www\.)[^\s<>\])]+>?/gi, url => url.match(/[.,!?;:]+$/)?.[0] ?? '')
    .replace(/[ \t]+([.,!?;:])/g, '$1')
    .trim()
}

export function formatWebCitations(answer, sources) {
  const used = new Map()
  const text = citationText(answer)
  if (typeof text !== 'string') return { answer: text, sources: [] }
  const formatted = text.replace(/[ \t]*\[(\d+(?:\s*,\s*\d+)*)\]/g, (match, references) => {
    const indices = new Set()
    for (const reference of references.split(',')) {
      const original = Number(reference)
      const source = sources[original - 1]
      if (!source) continue
      if (!used.has(original)) {
        const { title, url } = source
        used.set(original, { index: used.size + 1, title, url })
      }
      indices.add(used.get(original).index)
    }
    return indices.size ? match.match(/^[ \t]*/)[0] + '[' + [...indices].join(', ') + ']' : ''
  })
  return { answer: formatted, sources: [...used.values()] }
}
