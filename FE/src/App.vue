<script setup>
import { computed, provide, ref, shallowRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { canViewPondTanks } from './utils/farm-permissions.js'
import { useDisplay } from 'vuetify'
import TopBar from './components/layout/TopBar.vue'
import Sidebar from './components/layout/Sidebar.vue'
import ChatAssistant from './components/chat/index.vue'
import { loadFarmContext, useFarmContext } from './composables/farm-context.js'
import AlertBell from './components/alerts/index.vue'
import { showToast, useToast } from './composables/toast.js'
const toast = useToast()
const route = useRoute()
const router = useRouter()
const showWorkspace = computed(() => route.meta.auth && !route.meta.standalone)
const alertBellTarget = shallowRef(null)
provide('alertBellTarget', alertBellTarget)

const farmContext = useFarmContext()
const { width } = useDisplay()
const mobile = computed(() => width.value <= 1000)
const drawer = ref(!mobile.value)
const main = ref(null)
const role = computed(() => farmContext.farms.find(farm => farm.id === farmContext.farmId)?.role)

watch(role, value => {
  const restrictedFarmPage = route.path === '/farms' && value === 'WAREHOUSE_STAFF'
  const restrictedPondPage = ['/ponds-tanks','/pond-history'].includes(route.path) && !canViewPondTanks(value)

  if (farmContext.ready && (restrictedFarmPage || restrictedPondPage)) {
    void router.replace(value === 'WAREHOUSE_STAFF' ? '/inventory-supplies' : '/dashboard')
  }
})
watch(mobile, value => { drawer.value = !value })
watch(() => route.path, () => {
  main.value?.$el.querySelector('.v-main__scroller')?.scrollTo(0, 0)
}, { flush: 'post' })

watch(showWorkspace, async active => {
  if (!active) return
  drawer.value = !mobile.value
  try { await loadFarmContext() }
  catch (error) { showToast(error.message, 'error') }
}, { immediate: true })
</script>

<template>
  <v-app>
    <v-layout v-if="showWorkspace" class="app-shell" :class="{ 'workspace-ponds': route.path === '/ponds-tanks', 'workspace-ledger': ['/inventory-supplies','/inventory-usage','/inventory-requests','/sales-orders','/customers','/sales-revenue','/sales-cost','/seed-suppliers','/users','/farms'].includes(route.path), 'workspace-care': route.path === '/care-logs', 'workspace-production': route.path === '/seed-batches', 'workspace-quality': route.path === '/quality-checks', 'workspace-report': route.path === '/feeding-report', 'workspace-profile': route.path === '/profile' }">
      <TopBar :mobile="mobile" @toggle-navigation="drawer = !drawer" />
      <Sidebar v-model="drawer" :mobile="mobile" :role="role" />
      <ChatAssistant v-if="farmContext.farmId" :farm-id="farmContext.farmId" />
      <v-main ref="main" scrollable><v-container class="main-content"><router-view /></v-container></v-main>
    </v-layout>
    <router-view v-else />
    <Teleport :to="alertBellTarget || 'body'" :disabled="!alertBellTarget">
      <div v-show="alertBellTarget"><AlertBell /></div>
    </Teleport>
    <v-snackbar v-model="toast.visible" :timeout="5000" :color="toast.color" location="top end">
      {{ toast.message }}
      <template #actions><v-btn icon="mdi-close" variant="text" size="small" aria-label="Đóng thông báo" @click="toast.visible = false" /></template>
    </v-snackbar>
  </v-app>
</template>

<style>
:root { --app-font: 'Segoe UI', Arial, 'Helvetica Neue', sans-serif; }
body, .v-application, .v-overlay-container { font-family: var(--app-font); font-size: 14px; line-height: 1.6; -webkit-font-smoothing: antialiased; }
.v-application .v-table, .v-application .v-label, .v-overlay-container .v-list { font-family: var(--app-font); }
.v-btn { text-transform: none; letter-spacing: normal; font-weight: 600; }
.v-field, .v-input { font-family: var(--app-font); }
.v-application .text-caption { font-family: var(--app-font) !important; }
html, body, #app {
  min-width: 320px;
  min-height: 100%;
  margin: 0;
}

body { background: #f0fdfa; }
</style>

<style scoped>
.app-shell{height:100vh;height:100dvh;flex:none;overflow:hidden;color:#203e45;background:#f1f7f5;font-family:var(--workspace-font)}
.app-shell :deep(.v-main__scroller){min-height:0;overscroll-behavior-y:contain;scrollbar-gutter:stable}
.main-content{max-width:1500px;min-width:0;padding:28px 28px 45px}
@media(max-width:760px){.main-content{padding:23px 16px 35px}}
</style>
