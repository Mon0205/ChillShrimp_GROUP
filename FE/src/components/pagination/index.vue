<script setup>
import LocalPages from './LocalPages.vue'
import PaginationControls from './PaginationControls.vue'

defineOptions({ inheritAttrs: false })
defineProps({ items: Array })
</script>

<template>
  <LocalPages v-if="items" :items="items" v-slot="{ rows }">
    <slot :rows="rows" />
  </LocalPages>
  <PaginationControls v-else v-bind="$attrs" />
</template>
