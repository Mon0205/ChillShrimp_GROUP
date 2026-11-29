import { onScopeDispose, ref, toValue, watch } from 'vue'

export function useDebouncedSearch(model, commit, delay = 300) {
  const draft = ref(toValue(model))
  let timer

  function cancelPending() {
    clearTimeout(timer)
  }

  function setDraft(value) {
    draft.value = value ?? ''
    cancelPending()
    const query = draft.value.trim()
    if (query === toValue(model)) return
    timer = setTimeout(() => commit(query), toValue(delay))
  }

  watch(() => toValue(model), query => {
    cancelPending()
    if (query !== draft.value.trim()) draft.value = query
  })
  onScopeDispose(cancelPending)

  return { draft, setDraft, cancelPending }
}
