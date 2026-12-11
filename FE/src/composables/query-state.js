import { computed, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'

function parse(raw, fallback) {
  if (typeof raw !== 'string') return fallback
  if (typeof fallback === 'number') {
    const number = Number(raw)
    return Number.isFinite(number) ? number : fallback
  }
  if (typeof fallback === 'boolean') return raw === 'true'
  return raw
}

// One object holding a page's search and filters, kept in the URL query:
//   const filters = useQueryState({ search: '', status: '', page: 1, pageSize: 10 })
//   filters.search = 'b04'   // -> ?search=b04, and Back returns to the earlier value
// Several changes made together (e.g. search + the page reset) become one history entry.
// Values equal to their default are left out of the URL.
export function useQueryState(defaults, { pageKey = 'page' } = {}) {
  const route = useRoute()
  const router = useRouter()
  const pending = ref({})
  let scheduled = false

  const read = key => (key in pending.value ? pending.value[key] : parse(route.query[key], defaults[key]))

  function flush() {
    scheduled = false
    const sent = pending.value
    const query = { ...route.query }
    for (const [key, value] of Object.entries(sent)) {
      if (value === defaults[key]) delete query[key]
      else query[key] = String(value)
    }
    router.push({ query }).finally(() => {
      const rest = { ...pending.value }
      for (const key of Object.keys(sent)) if (rest[key] === sent[key]) delete rest[key]
      pending.value = rest
    })
  }

  function write(changes) {
    const next = { ...pending.value }
    let changed = false
    for (const [key, value] of Object.entries(changes)) {
      if (read(key) === value) continue
      next[key] = value
      changed = true
      // Changing a filter sends the list back to its first page.
      if (key !== pageKey && pageKey in defaults) next[pageKey] = defaults[pageKey]
    }
    if (!changed) return
    pending.value = next
    if (!scheduled) {
      scheduled = true
      queueMicrotask(flush)
    }
  }

  const state = reactive(Object.fromEntries(Object.keys(defaults).map(key => [
    key,
    computed({ get: () => read(key), set: value => write({ [key]: value }) }),
  ])))
  Object.defineProperty(state, '$reset', { value: () => write({ ...defaults }), enumerable: false })
  return state
}
