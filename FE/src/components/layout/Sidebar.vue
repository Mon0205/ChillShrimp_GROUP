<script setup>
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import { canViewPondTanks } from '../../utils/farm-permissions.js'

const props = defineProps({ mobile: Boolean, role: String })
const drawer = defineModel({ type: Boolean })
const route = useRoute()
const role = computed(() => props.role)
const sidebarMode = ref(localStorage.getItem('sidebarMode') || 'expanded')
const canViewSeedSuppliers = computed(() => ['OWNER', 'FARM_MANAGER', 'AREA_MANAGER'].includes(role.value))
const canViewSeedBatches = computed(() => ['OWNER', 'FARM_MANAGER', 'AREA_MANAGER', 'TECHNICIAN'].includes(role.value))
const canViewCareLogs = computed(() => ['OWNER', 'FARM_MANAGER', 'AREA_MANAGER', 'TECHNICIAN'].includes(role.value))
const canViewInventory = computed(() => ['OWNER', 'FARM_MANAGER', 'WAREHOUSE_STAFF', 'AREA_MANAGER', 'TECHNICIAN'].includes(role.value))
// Warehouse staff have no dashboard; technicians and warehouse staff may not see the member list.
const canViewDashboard = computed(() => role.value !== 'WAREHOUSE_STAFF')
const canViewUsers = computed(() => !['TECHNICIAN', 'WAREHOUSE_STAFF'].includes(role.value))
const canViewFeedingReport = computed(() => ['OWNER', 'FARM_MANAGER', 'AREA_MANAGER', 'TECHNICIAN'].includes(role.value))

function setSidebarMode(mode) {
  sidebarMode.value = mode
  localStorage.setItem('sidebarMode', mode)
}

function closeMobileDrawer() {
  if (props.mobile) drawer.value = false
}
</script>

<template>
    <v-navigation-drawer
      v-model="drawer"
      class="workspace-sidebar"
      color="#075e58"
      :order="1"
      :temporary="mobile"
      :permanent="!mobile"
      :rail="!mobile && sidebarMode === 'collapsed'"
      :expand-on-hover="!mobile && sidebarMode === 'collapsed'"
      :width="248"
      :rail-width="72"
      :open-delay="100"
      :close-delay="160"
    >
      <v-list nav class="sidebar-links pa-3" aria-label="Điều hướng chính">
        <v-list-item v-if="canViewDashboard" to="/dashboard" prepend-icon="mdi-view-dashboard-outline" title="Dashboard" rounded="lg" @click="closeMobileDrawer" />
        <v-list-item v-if="canViewPondTanks(role)" to="/ponds-tanks" prepend-icon="mdi-fishbowl-outline" title="Khu vực & bể nuôi" rounded="lg" @click="closeMobileDrawer" />
        <v-list-item v-if="canViewSeedBatches" to="/seed-batches" prepend-icon="mdi-view-column-outline" title="Giai đoạn lô giống" rounded="lg" @click="closeMobileDrawer" />
        <v-list-item v-if="canViewCareLogs" to="/care-logs" prepend-icon="mdi-notebook-outline" title="Nhật kí chăm sóc" rounded="lg" @click="closeMobileDrawer" />
        <v-list-item v-if="canViewSeedBatches" to="/quality-checks" prepend-icon="mdi-flask-outline" title="Kiểm tra AI" rounded="lg" @click="closeMobileDrawer" />
        <v-list-item v-if="canViewInventory" :to="['AREA_MANAGER', 'TECHNICIAN'].includes(role) ? '/inventory-usage' : '/inventory-supplies'" :active="['/inventory-supplies', '/inventory-requests', '/inventory-usage'].includes(route.path)" prepend-icon="mdi-archive-outline" title="Kho vật tư" rounded="lg" @click="closeMobileDrawer" />
        <v-list-item v-if="canViewSeedSuppliers" to="/sales-orders" :active="['/sales-orders', '/customers', '/sales-revenue', '/sales-cost'].includes(route.path)" prepend-icon="mdi-cart-outline" title="Khách hàng & đơn hàng" rounded="lg" @click="closeMobileDrawer" />
        <v-list-item v-if="canViewSeedSuppliers" to="/seed-suppliers" prepend-icon="mdi-truck-outline" title="Nhà cung cấp giống" rounded="lg" @click="closeMobileDrawer" />
        <v-list-item v-if="canViewFeedingReport" to="/feeding-report" prepend-icon="mdi-chart-bar" title="Báo cáo cho ăn" rounded="lg" @click="closeMobileDrawer" />
        <v-list-item v-if="role !== 'WAREHOUSE_STAFF'" to="/farms" prepend-icon="mdi-home-city-outline" title="Trang trại" rounded="lg" @click="closeMobileDrawer" />
        <v-list-item v-if="canViewUsers" to="/users" prepend-icon="mdi-account-group-outline" title="Thành viên" rounded="lg" @click="closeMobileDrawer" />
        <v-list-item v-if="canViewPondTanks(role)" to="/pond-history" prepend-icon="mdi-history" title="Lịch sử & bảo trì ao" rounded="lg" @click="closeMobileDrawer" />

      </v-list>
      <template #append>
        <v-menu location="top start" :offset="10">
          <template #activator="{ props }">
            <v-btn v-bind="props" class="ma-3" variant="text" icon="mdi-dock-left" aria-label="Chế độ hiển thị sidebar" />
          </template>
          <v-list rounded="lg">
            <v-list-item prepend-icon="mdi-dock-left" title="Hiển thị đầy đủ" :active="sidebarMode === 'expanded'" @click="setSidebarMode('expanded')" />
            <v-list-item prepend-icon="mdi-page-layout-sidebar-left" title="Thu gọn" :active="sidebarMode === 'collapsed'" @click="setSidebarMode('collapsed')" />
          </v-list>
        </v-menu>
      </template>
    </v-navigation-drawer>
</template>

<style scoped>
.workspace-sidebar.v-navigation-drawer--temporary{top:66px!important;height:calc(100% - 66px)!important}
.workspace-sidebar :deep(.v-navigation-drawer__content){scrollbar-width:none}.workspace-sidebar :deep(.v-navigation-drawer__content::-webkit-scrollbar){display:none}
.sidebar-links{padding-top:18px!important}
.sidebar-links :deep(.v-list-item){min-height:46px;margin-bottom:5px;border-radius:7px!important;color:#d5eae5}
.sidebar-links :deep(.v-list-item-title){
  font-family:var(--workspace-font);
  font-size:14px;
  font-weight:600;
  white-space:normal;
  line-height:1.45;
}
.sidebar-links :deep(.v-list-item--active){color:white;background:#ffffff13;box-shadow:inset 3px 0 #82d9bf}
.sidebar-links :deep(.v-list-item--active .v-list-item-title){font-weight:700}
.sidebar-links :deep(.v-list-item__prepend .v-icon){font-size:20px;opacity:.85}
.sidebar-links :deep(.v-list-item__spacer){width:12px}
.workspace-sidebar.v-navigation-drawer--rail :deep(.sidebar-links) {
  width: 248px;
}
.workspace-sidebar.v-navigation-drawer--rail :deep(.sidebar-links .v-list-item) {
  padding-inline-start: 15px;
}
.workspace-sidebar.v-navigation-drawer--rail :deep(.sidebar-links .v-list-item__content) {
  opacity: 0;
  transition: opacity 100ms ease;
}
.workspace-sidebar.v-navigation-drawer--rail.v-navigation-drawer--is-hovering :deep(.sidebar-links .v-list-item__content) {
  opacity: 1;
  transition-delay: 90ms;
}
.workspace-sidebar.v-navigation-drawer--rail:not(.v-navigation-drawer--is-hovering) .sidebar-links {
  width: 100%;
}
.workspace-sidebar.v-navigation-drawer--rail:not(.v-navigation-drawer--is-hovering) .sidebar-links :deep(.v-list-item) {
  display: flex;
  justify-content: center;
  padding-inline: 0;
}
.workspace-sidebar.v-navigation-drawer--rail:not(.v-navigation-drawer--is-hovering) .sidebar-links :deep(.v-list-item__content) {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
}
.workspace-sidebar.v-navigation-drawer--rail:not(.v-navigation-drawer--is-hovering) .sidebar-links :deep(.v-list-item__spacer) {
  display: none;
}
.workspace-sidebar.v-navigation-drawer--rail:not(.v-navigation-drawer--is-hovering) .sidebar-links :deep(.v-list-item--active) {
  box-shadow: none;
}
</style>
