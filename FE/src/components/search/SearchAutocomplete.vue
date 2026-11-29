<script setup>
import { onBeforeUnmount, ref, watch } from 'vue'

const props = defineProps({
  modelValue: { type: String, default: '' },
  items: Array,
  selected: { type: [String, Number], default: null },
  itemTitle: { type: String, default: 'title' },
  itemValue: { type: String, default: 'value' },
  delay: { type: Number, default: 300 },
})
const emit = defineEmits(['update:modelValue', 'update:selected'])
const draft = ref(props.modelValue)
let timer

function schedule(value) {
  draft.value = value ?? ''
  clearTimeout(timer)
  const query = draft.value.trim()
  if (query !== props.modelValue) {
    timer = setTimeout(() => emit('update:modelValue', query), props.delay)
  }
}

function searchSuggestions(event) {
  if (!event.isComposing) schedule(event.target.value)
}

function select(value) {
  if (value != null) clearTimeout(timer)
  emit('update:selected', value)
}

watch(() => props.modelValue, value => {
  clearTimeout(timer)
  if (draft.value.trim() !== value) draft.value = value
})
onBeforeUnmount(() => clearTimeout(timer))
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
    @click:clear="schedule('')"
  />
  <v-text-field
    v-else
    :model-value="draft"
    prepend-inner-icon="mdi-magnify"
    clearable
    @update:model-value="schedule"
  />
</template>
