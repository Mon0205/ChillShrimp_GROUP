<script setup>
import { computed, ref, watch } from 'vue'
import SearchAutocomplete from '../../components/search/SearchAutocomplete.vue'
import { api } from '../../services/api.js'

defineOptions({ inheritAttrs: false })
const props = defineProps({
  endpoint: { type: String, required: true },
  item: { type: Object, default: null },
  itemTitle: { type: [String, Function], default: 'name' },
})
const emit = defineEmits(['select'])
const query = ref('')
const matches = ref([])
const loading = ref(false)
const error = ref('')
const options = computed(() => {
  const items = props.item && !matches.value.some(({ id }) => id === props.item.id)
    ? [...matches.value, props.item]
    : matches.value
  return typeof props.itemTitle === 'function'
    ? items.map((item) => ({ ...item, lookupTitle: props.itemTitle(item) }))
    : items
})

watch([() => props.endpoint, query], async ([endpoint, keyword], _previous, onCleanup) => {
  matches.value = []
  error.value = ''
  loading.value = false
  if (!keyword.trim()) return

  const controller = new AbortController()
  onCleanup(() => controller.abort())
  loading.value = true
  try {
    const params = new URLSearchParams({ q: keyword.trim(), limit: '25' })
    const result = await api(endpoint + '?' + params, { signal: controller.signal })
    if (!controller.signal.aborted) matches.value = result.data.items
  } catch (err) {
    if (!controller.signal.aborted) error.value = err.message
  } finally {
    if (!controller.signal.aborted) loading.value = false
  }
})

function choose(id) {
  emit('select', options.value.find((item) => item.id === id) ?? null)
  query.value = ''
}
</script>

<template>
  <SearchAutocomplete
    v-bind="$attrs"
    v-model="query"
    :selected="item?.id ?? null"
    :items="options"
    :item-title="typeof itemTitle === 'function' ? 'lookupTitle' : itemTitle"
    item-value="id"
    :loading="loading"
    :hide-no-data="!query || loading"
    hide-selected
    :error-messages="error || undefined"
    hide-details="auto"
    @update:selected="choose"
  >
    <template v-if="$slots.item" #item="slotProps">
      <slot name="item" v-bind="slotProps" />
    </template>
  </SearchAutocomplete>
</template>
