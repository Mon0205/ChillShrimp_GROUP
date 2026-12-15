<script setup>
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { canViewPondTanks } from '../../utils/farm-permissions.js'
import { useFarmContext } from '../../composables/farm-context.js'

const props = defineProps({
  section: String,
  items: { type: Array, default: () => [] },
  label: String,
  panelId: String,
})
const model = defineModel({ type: String })
const route = useRoute()
const context = useFarmContext()
const role = computed(() => context.farms.find(farm => farm.id === context.farmId)?.role)
const canViewPonds = computed(() => canViewPondTanks(role.value))
const canViewBusiness = computed(() => ['OWNER', 'FARM_MANAGER', 'AREA_MANAGER'].includes(role.value))
const canViewRevenue = computed(() => ['OWNER', 'FARM_MANAGER'].includes(role.value))

const farmTabs = [
  { to: '/farms', title: 'Trang trại', icon: 'mdi-home-city-outline' },
  { to: '/ponds-tanks', title: 'Ao/bể', icon: 'mdi-fishbowl-outline' },
]
const businessTabs = [
  { to: '/sales-orders', title: 'Bán giống', icon: 'mdi-cart-outline' },
  { to: '/customers', title: 'Khách hàng', icon: 'mdi-account-group-outline' },
  { to: '/sales-revenue', title: 'Doanh thu', icon: 'mdi-chart-line' },
  { to: '/sales-cost', title: 'Chi phí', icon: 'mdi-cash-minus' },
]
const inventoryTabs = [
  { to: '/inventory-supplies', title: 'Danh mục vật tư', icon: 'mdi-archive-outline' },
  { to: '/inventory-requests', title: 'Yêu cầu vật tư', icon: 'mdi-clipboard-text-outline' },
  { to: '/inventory-usage', title: 'Lịch sử cấp vật tư', icon: 'mdi-history' },
]
const tabs = computed(() => {
  if (props.section === 'inventory') {
    if (role.value === 'AREA_MANAGER') return inventoryTabs.filter(tab => tab.to !== '/inventory-supplies')
    return ['OWNER', 'FARM_MANAGER', 'WAREHOUSE_STAFF'].includes(role.value) ? inventoryTabs : []
  }
  if (props.section === 'farms') return canViewPonds.value ? farmTabs : farmTabs.slice(0, 1)
  if (props.section === 'business') {
    if (!canViewBusiness.value) return []
    return canViewRevenue.value ? businessTabs : businessTabs.slice(0, 2)
  }
  return props.items
})
const sectionLabels = { farms: 'Trại giống', business: 'Kinh doanh', inventory: 'Quản lý vật tư' }
const label = computed(() => props.label ?? sectionLabels[props.section])
</script>

<template>
  <v-tabs v-if="section !== 'inventory' || tabs.length" class="section-tabs" :model-value="section ? route.path : model" color="primary" :aria-label="label"
    show-arrows @update:model-value="value => { if (!section) model = value }">
    <v-tab v-for="tab in tabs" :key="tab.value ?? tab.to" :value="tab.value ?? tab.to" :to="tab.to"
      :id="tab.id" :aria-controls="panelId" rounded="0">
      <v-icon :icon="tab.icon" size="19" />{{ tab.title }}
    </v-tab>
  </v-tabs>
</template>
