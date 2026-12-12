<script setup>
import { useDebouncedSearch } from '../../composables/debounced-search.js'

const query = defineModel({ type: String, default: '' })
const selected = defineModel('selected', { type: [String, Number], default: null })
const props = defineProps({
  items: Array,
  itemTitle: { type: String, default: 'title' },
  itemValue: { type: String, default: 'value' },
  delay: { type: Number, default: 300 },
})
const { draft, setDraft, cancelPending } = useDebouncedSearch(query, value => { query.value = value }, () => props.delay)

function searchSuggestions(event) {
  if (!event.isComposing) setDraft(event.target.value)
}

function select(value) {
  if (value != null) cancelPending()
  selected.value = value
}
</script>

<template>
  <v-autocomplete
    v-if="items"
    :model-value="selected"
    :items="items"
    :item-title="itemTitle"
    :item-value="itemValue"
    no-filter
    clearable
    no-data-text="Không tìm thấy kết quả"
    @update:model-value="select"
    @input="searchSuggestions"
    @click:clear="setDraft('')"
  >
    <template v-if="$slots.item" #item="slotProps">
      <slot name="item" v-bind="slotProps" />
    </template>
  </v-autocomplete>
  <v-text-field
    v-else
    :model-value="draft"
    prepend-inner-icon="mdi-magnify"
    clearable
    @update:model-value="setDraft"
  />
</template>
