<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useAuth } from '../../composables/auth.js'
import { useFarmContext } from '../../composables/farm-context.js'
import { useAlertRealtime } from '../../composables/alert-realtime.js'
import { api } from '../../services/api.js'
import { mergeMeasurementNotifications, summarizeMeasurementGroups } from '../../utils/measurement-alerts.js'
const context = useFarmContext()
const auth = useAuth()
const router = useRouter()
const role = computed(() => context.farms.find(farm => farm.id === context.farmId)?.role)
const allowed = computed(() => Boolean(auth.user?.id) && ['OWNER', 'FARM_MANAGER', 'AREA_MANAGER', 'TECHNICIAN'].includes(role.value))
const items = ref([]), unreadGroups = ref([]), error = ref(''), loading = ref(false)
const personalItems = ref([]), personalUnreadGroups = ref([]), personalError = ref(''), personalLoading = ref(false)
const reading = ref(false), readError = ref('')
const menuOpen = ref(false)
const notifications = computed(() => mergeMeasurementNotifications(items.value, personalItems.value).slice(0, 5))
const totalUnread = computed(() => new Set([...unreadGroups.value, ...personalUnreadGroups.value]).size)
const hasError = computed(() => Boolean(error.value || personalError.value || readError.value))
let controller, personalController, readController
const root = () => `/farms/${encodeURIComponent(context.farmId)}/environment-thresholds`
async function refreshSystem() {
  controller?.abort(); const current = controller = new AbortController()
  if (!allowed.value || !context.farmId) return
  loading.value = true
  try {
    const result = await api(`${root()}/alerts?isRead=false&limit=5&groupByMeasurement=true`, { signal: current.signal })
    if (current.signal.aborted) return
    items.value = summarizeMeasurementGroups(result.data.items)
    unreadGroups.value = result.data.unreadGroupIds ?? items.value.map(item => item.key)
    error.value = ''
  } catch (err) { if (!current.signal.aborted) error.value = err.message }
  finally { if (!current.signal.aborted) loading.value = false }
}
async function refreshPersonal() {
  personalController?.abort(); const current = personalController = new AbortController()
  if (!allowed.value || !context.farmId || !auth.user?.id) return
  personalLoading.value = true
  try {
    const result = await api(`${root()}/notifications?limit=5&groupByMeasurement=true`, { signal: current.signal })
    if (current.signal.aborted) return
    personalItems.value = summarizeMeasurementGroups(result.data.items)
    personalUnreadGroups.value = result.data.unreadGroupIds ?? personalItems.value.filter(item => !item.isRead).map(item => item.key)
    personalError.value = ''
  } catch (err) { if (!current.signal.aborted) personalError.value = err.message }
  finally { if (!current.signal.aborted) personalLoading.value = false }
}
async function refresh() { await Promise.all([refreshSystem(), refreshPersonal()]) }
async function openPersonal(item) {
  if (reading.value || !allowed.value || !auth.user?.id) return
  readController?.abort(); const current = readController = new AbortController()
  reading.value = true; readError.value = ''
  try {
    await Promise.all(item.items.filter(notification => !notification.isRead).map(notification =>
      api(`${root()}/notifications/${encodeURIComponent(notification.id)}/read`, { method: 'PATCH', signal: current.signal }),
    ))
    if (current.signal.aborted) return
    item.isRead = true
    for (const notification of item.items) notification.isRead = true
    personalUnreadGroups.value = personalUnreadGroups.value.filter(key => key !== item.key)
    window.dispatchEvent(new Event('alerts:refresh'))
    if (current.signal.aborted) return
    await router.push({ path: '/alerts', query: { alertId: item.alertId || item.alert?.id } })
    if (!current.signal.aborted) menuOpen.value = false
  } catch (err) { if (!current.signal.aborted) readError.value = err.message }
  finally { if (!current.signal.aborted) reading.value = false }
}
function openNotification(item) {
  if (item.personal) return openPersonal(item.personal)
  menuOpen.value = false
  return router.push({ path: '/alerts', query: { alertId: item.id } })
}
useAlertRealtime({ farmId: () => context.farmId, enabled: allowed, busy: reading, refresh, refreshOnFirstConnect: false })
watch(() => router.currentRoute.value.path, () => { menuOpen.value = false })
watch([() => context.farmId, () => role.value, () => context.farms.find(farm => farm.id === context.farmId)?.area?.id, () => auth.user?.id], () => {
  controller?.abort(); personalController?.abort(); readController?.abort()
  items.value = []; unreadGroups.value = []; error.value = ''; loading.value = false
  personalItems.value = []; personalUnreadGroups.value = []; personalError.value = ''; personalLoading.value = false
  readError.value = ''; reading.value = false; menuOpen.value = false
  refresh()
}, { immediate: true, flush: 'sync' })
onBeforeUnmount(() => {
  controller?.abort(); personalController?.abort(); readController?.abort()
})
</script>

<template>
  <v-menu v-if="allowed" v-model="menuOpen" location="bottom end" :offset="10" :close-on-content-click="false">
    <template #activator="{ props }"><v-btn v-bind="props" icon variant="text" :aria-label="`Thông báo: ${totalUnread} chưa đọc${hasError ? ', có lỗi tải thông báo' : ''}`"><v-badge :model-value="totalUnread > 0 || hasError" :content="hasError ? '!' : totalUnread > 99 ? '99+' : totalUnread" color="error"><v-icon icon="mdi-bell-outline" /></v-badge></v-btn></template>
    <v-card class="alert-menu" width="420">
      <section aria-label="Thông báo">
        <v-card-title>Thông báo</v-card-title>
        <v-progress-linear v-if="loading || personalLoading || reading" indeterminate aria-label="Đang tải thông báo" />
        <div v-if="error || personalError" class="pa-4" role="alert"><p>{{ error || personalError }}</p><v-btn variant="text" @click="refresh">Thử lại</v-btn></div>
        <v-alert v-if="readError" type="error" variant="tonal" class="ma-3">{{ readError }} Bấm thông báo để thử lại.</v-alert>
        <v-list v-if="notifications.length" lines="three">
          <v-list-item v-for="item in notifications" :key="item.key" :title="item.title" :subtitle="item.message"
            :disabled="reading" :class="{ unread: !item.isRead }" @click="openNotification(item)">
            <template #prepend><v-icon :icon="item.severity === 'critical' ? 'mdi-alert-octagon-outline' : 'mdi-alert-outline'" :color="item.severity === 'critical' ? 'error' : 'warning'" class="mr-3" /></template>
            <template v-if="item.personal" #append><small>Giao cho bạn</small></template>
          </v-list-item>
        </v-list>
        <p v-else-if="!loading && !personalLoading && !error && !personalError" class="pa-4">Chưa có thông báo.</p>
        <v-divider /><v-card-actions><v-btn to="/alerts" color="primary" block @click="menuOpen = false">Xem tất cả cảnh báo</v-btn></v-card-actions>
      </section>
    </v-card>
  </v-menu>
</template>
<style scoped>
.alert-menu{max-width:calc(100vw - 24px);max-height:calc(100svh - 96px);overflow-y:auto}.alert-menu p{margin:0}.unread{background:#f0f8f5}.alert-menu small{font-size:10px;color:#526963}.alert-menu :deep(.v-list-item-subtitle){white-space:normal}
</style>
