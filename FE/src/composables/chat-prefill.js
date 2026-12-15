import { shallowRef, watch } from 'vue'

const storageKey = 'chillshrimp:chat-prefill'

function restoreDraft() {
  try {
    const draft = JSON.parse(sessionStorage.getItem(storageKey))
    return draft?.userId && draft.farmId && draft.fields ? draft : null
  } catch {
    return null
  }
}

export const chatPrefill = shallowRef(restoreDraft())

watch(chatPrefill, draft => {
  try {
    if (draft) sessionStorage.setItem(storageKey, JSON.stringify(draft))
    else sessionStorage.removeItem(storageKey)
  } catch {
    // Keep the draft in memory when browser storage is unavailable.
  }
}, { flush: 'sync' })
