import { createRouter, createWebHistory } from 'vue-router'
import { canViewPondTanks } from '../utils/farm-permissions.js'
import { loadUser, useAuth } from '../composables/auth.js'
import { loadFarmContext, useFarmContext, confirmFarmSelection } from '../composables/farm-context.js'
import SelectFarmPage from '../pages/select-farm/index.vue'
import AlertsPage from '../pages/alerts/index.vue'
import CareLogsPage from '../pages/care/index.vue'
import DashboardPage from '../pages/dashboard/index.vue'
import FeedingReportPage from '../pages/feeding-report/index.vue'
import FarmsPage from '../pages/farms/index.vue'
import PondsTanksPage from '../pages/ponds-tanks/index.vue'
import SeedSuppliersPage from '../pages/seed-suppliers/index.vue'
import SalesOrdersPage from '../pages/sales-orders/index.vue'
import SalesRevenuePage from '../pages/sales-revenue/index.vue'
import SalesCostPage from '../pages/sales-cost/index.vue'
import SeedBatchesPage from '../pages/seed-batches/index.vue'
import QualityPage from '../pages/quality/index.vue'
import InventoryUsagePage from '../pages/usage/index.vue'
import InventorySuppliesPage from '../pages/inventory/index.vue'
import InventoryRequestsPage from '../pages/requests/index.vue'
import UsersPage from '../pages/users/index.vue'
import LoginPage from '../pages/login/index.vue'
import SetPasswordPage from '../pages/set-password/index.vue'
import ProfilePage from '../pages/profile/index.vue'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', redirect: '/dashboard' },
    { path: '/login', component: LoginPage, meta: { guest: true } },
    { path: '/set-password', component: SetPasswordPage, meta: { public: true } },
    { path: '/dashboard', component: DashboardPage, meta: { auth: true } },
    { path: '/feeding-report', component: FeedingReportPage, meta: { auth: true, feedingReport: true } },
    { path: '/select-farm', component: SelectFarmPage, meta: { auth: true, standalone: true } },
    { path: '/users', component: UsersPage, meta: { auth: true } },
    { path: '/farms', component: FarmsPage, meta: { auth: true } },
    { path: '/ponds-tanks', component: PondsTanksPage, meta: { auth: true } },
    { path: '/seed-suppliers', component: SeedSuppliersPage, meta: { auth: true } },
    { path: '/sales-orders', component: SalesOrdersPage, meta: { auth: true } },
    { path: '/pond-history', component: () => import('../pages/operations/Ponds.vue'), meta: { auth: true } },
    { path: '/billing', redirect: to => ({ path: '/sales-orders', query: { search: to.query.order || '' } }) },
    { path: '/customers', component: SalesOrdersPage, meta: { auth: true } },
    { path: '/sales-revenue', component: SalesRevenuePage, meta: { auth: true } },
    { path: '/sales-cost', component: SalesCostPage, meta: { auth: true } },
    { path: '/seed-batches', component: SeedBatchesPage, meta: { auth: true } },
    { path: '/quality-checks', component: QualityPage, meta: { auth: true } },
    { path: '/alerts', component: AlertsPage, meta: { auth: true } },
    { path: '/care-logs', component: CareLogsPage, meta: { auth: true } },
    { path: '/feeding-logs', redirect: (to) => ({ path: '/care-logs', query: { ...to.query, tab: 'feeding' } }) },
    { path: '/water-change-logs', redirect: (to) => ({ path: '/care-logs', query: { ...to.query, tab: 'water-changes' } }) },
    { path: '/water-parameter-logs', redirect: (to) => ({ path: '/care-logs', query: { ...to.query, tab: 'water-parameters' } }) },
    { path: '/environment-thresholds', redirect: (to) => ({ path: '/care-logs', query: { ...to.query, tab: 'thresholds' } }) },
    { path: '/treatment-logs', redirect: (to) => ({ path: '/care-logs', query: { ...to.query, tab: 'treatments' } }) },
    { path: '/inventory-supplies', component: InventorySuppliesPage, meta: { auth: true } },
    { path: '/inventory-requests', component: InventoryRequestsPage, meta: { auth: true } },
    { path: '/inventory-usage', component: InventoryUsagePage, meta: { auth: true } },
    { path: '/profile', component: ProfilePage, meta: { auth: true } },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})

router.beforeEach(async (to) => {
  const auth = useAuth()
  if (!auth.ready) await loadUser()
  if (to.meta.auth && !auth.user) return { path: '/login', query: { redirect: to.fullPath } }
  if (to.meta.guest && auth.user) return '/dashboard'
  if (to.meta.auth && auth.user) {
    try {
      await loadFarmContext()
      const context = useFarmContext()
      if (context.farms.length > 1 && context.selectionRequired && to.path !== '/select-farm') {
        return { path: '/select-farm', query: { redirect: to.fullPath } }
      }
      if (context.farms.length === 1) confirmFarmSelection(context.farms[0].id)
      if (to.meta.feedingReport) {
        const role = context.farms.find(farm => farm.id === context.farmId)?.role
        if (!['OWNER', 'FARM_MANAGER', 'AREA_MANAGER', 'TECHNICIAN'].includes(role)) return '/dashboard'
      }
      if (to.path === '/select-farm' && context.farms.length < 2) return '/dashboard'
      // Warehouse staff have no dashboard: their work is all in Inventory.
      const role = context.farms.find((farm) => farm.id === context.farmId)?.role
      if (['/ponds-tanks','/pond-history'].includes(to.path) && !canViewPondTanks(role)) return role === 'WAREHOUSE_STAFF' ? '/inventory-supplies' : '/dashboard'

      if (['/dashboard', '/farms'].includes(to.path) && role === 'WAREHOUSE_STAFF') return '/inventory-supplies'
    } catch {
      if (to.path !== '/select-farm') return { path: '/select-farm', query: { redirect: to.fullPath } }
    }
  }
})

export default router
