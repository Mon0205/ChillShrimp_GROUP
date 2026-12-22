<script setup>
import { watch, ref } from 'vue'
import { api } from '../../services/api.js'
const props = defineProps({ farm: Object, compact: Boolean, refresh: String })
const items = ref([])
const names = { soon: 'Sắp đến hạn', due: 'Đến hạn', overdue: 'Quá hạn' }
watch(
  () => [props.farm?.id, props.farm?.role, props.refresh],
  ([id, role], _, cleanup) => {
    items.value = []
    if (!id || !['OWNER', 'FARM_MANAGER', 'AREA_MANAGER', 'TECHNICIAN'].includes(role)) return
    const controller = new AbortController()
    async function refresh() {
      if (document.hidden) return
      try {
        const { data } = await api('/farms/' + id + '/operations/ponds', { signal: controller.signal })
        if (!controller.signal.aborted) items.value = data.filter((t) => names[t.state] || t.jobId)
      } catch {
        if (!controller.signal.aborted) items.value = []
      }
    }
    refresh()
    const timer = setInterval(refresh, 120000)
    cleanup(() => {
      clearInterval(timer)
      controller.abort()
    })
  },
  { immediate: true },
)
</script>
<template>
  <template v-if="items.length">
    <v-btn
      v-if="compact"
      icon
      variant="text"
      :to="{ path: '/pond-history', query: { tab: 'maintenance', tank: items[0].id } }"
      aria-label="Cảnh báo bảo trì"
    >
      <v-badge :content="items.length" color="warning"><v-icon icon="mdi-wrench-clock-outline" /></v-badge>
    </v-btn>
    <v-alert v-else variant="tonal" type="warning" class="mb-3" title="Ao cần theo dõi bảo trì">
      <v-chip
        v-for="t in items"
        :key="t.id"
        class="ma-1"
        :to="{ path: '/pond-history', query: { tank: t.id, tab: 'maintenance' } }"
        >{{ t.code }} · {{ names[t.state] || 'Đang xử lý phiếu' }}</v-chip
      >
    </v-alert>
  </template>
</template>
