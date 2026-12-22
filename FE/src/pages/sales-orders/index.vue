<script setup>
import QuickSaleConfirm from './QuickSaleConfirm.vue'
import OrderInvoicePdf from '../operations/OrderInvoicePdf.vue'
import { normalizeVat, vatLabel, vatBreakdown, orderAmounts } from '../../utils/order-vat.js'
import SearchAutocomplete from '../../components/search/index.vue'
import OrderCustomer from './OrderCustomer.vue'
import SalesLookup from './SalesLookup.vue'
import { formatDate, formatDateTime } from '../../utils/datetime.js'
import { singleFlight } from '../../utils/single-flight.js'
import SectionTabs from '../../components/section-tabs/index.vue'
import { computed, onBeforeUnmount, ref, toRefs, watch } from 'vue'
import { useRoute } from 'vue-router'
import Pagination from '../../components/pagination/index.vue'
import { useAuth } from '../../composables/auth.js'
import { useQueryState } from '../../composables/query-state.js'
import { useFarmContext } from '../../composables/farm-context.js'
import { api } from '../../services/api.js'
import { showToast } from '../../composables/toast.js'
import { formatNumber } from '../../utils/number.js'
const context = useFarmContext()
const auth = useAuth()
const route = useRoute()
const customersMode = computed(() => route.path === '/customers')
// "Chờ giao" groups the two statuses still waiting for delivery; the dashboard card links here with it.
const AWAITING_DELIVERY = 'confirmed,partially_delivered'
const role = computed(() => context.farms.find(f => f.id === context.farmId)?.role)
const canView = computed(() => Boolean(auth.user?.id) && ['OWNER', 'FARM_MANAGER', 'AREA_MANAGER'].includes(role.value))
const wholeFarm = computed(() => ['OWNER', 'FARM_MANAGER'].includes(role.value))
const filters = useQueryState({ search: '', status: '', payment: '', page: 1, pageSize: 10 })
const { search, page, pageSize } = toRefs(filters)
const rows = ref([]), total = ref(0)
const loading = ref(false), saving = ref(false), error = ref(''), actionError = ref('')
const detail = ref(null), detailLoading = ref(false), detailOpen = ref(false), editor = ref(false), customerEditor = ref(false)
const form = ref({}), customerForm = ref({}), deliveryRows = ref({}), payment = ref({ amount: '', method: 'cash' }), deliveryNotes = ref(''), paymentNotes = ref(''), reason = ref(''), refundConfirmed = ref(false)
const knownBatches = ref([])
const selectedCustomer = ref(null)
let draftLineId = 0

function newDraftLine(batchId = '', quantity = '', unitPrice = '', vatRate = '') {
 return { key: ++draftLineId, batchId, quantity, unitPrice, vatRate: vatRate ?? '' }
}
const names = { draft: 'Nháp', confirmed: 'Đã xác nhận', partially_delivered: 'Giao một phần', delivered: 'Đã giao đủ', completed: 'Hoàn tất', cancelled: 'Đã hủy' }
// Tabs follow an order's life: draft → waiting for delivery → fully delivered (money may still be due)
// → completed, plus cancelled. "Chờ giao" covers both confirmed and partially delivered orders; each
// row still shows its exact status.
const statusTabs = [
  { value: 'draft', title: 'Nháp' },
  { value: AWAITING_DELIVERY, title: 'Chờ giao' },
  { value: 'delivered', title: 'Đã giao đủ' },
  { value: 'completed', title: 'Hoàn tất' },
  { value: 'cancelled', title: 'Đã hủy' },
]
// The tab to open from the address (?status=…). A single waiting status opens "Chờ giao";
// anything unknown falls back to "Tất cả".
const queryStatus = () => {
  const value = filters.status
  if (typeof value !== 'string') return ''
  if (['confirmed', 'partially_delivered'].includes(value)) return AWAITING_DELIVERY
  return statusTabs.some(tab => tab.value === value) ? value : ''
}
const status = computed({ get: () => (customersMode.value ? '' : queryStatus()), set: value => { filters.status = value } })
// "Chỉ đơn còn nợ" (?payment=due): orders that still owe money, whatever their delivery tab.
// The dashboard's "Còn phải thu" links here with it.
const dueOnly = computed({ get: () => !customersMode.value && filters.payment === 'due', set: value => { filters.payment = value ? 'due' : '' } })
const editorStep = ref(1), detailTab = ref('items')
const statusColors = { draft: 'default', confirmed: 'info', partially_delivered: 'info', delivered: 'success', completed: 'success', cancelled: 'error' }
const creatorName = order => order?.creator?.displayName || order?.creator?.email || order?.createdBy || '—'
const initials = name => String(name || '').trim().split(/\s+/).slice(-2).map(word => word[0]).join('').toUpperCase()
const quantity = value => formatNumber(value || 0)
const orderedQuantity = order => (order?.items || []).reduce((sum, item) => sum + Number(item.quantity), 0)
const deliveredQuantity = order => (order?.items || []).reduce((sum, item) => sum + item.deliveredQuantity, 0)
const deliveryPercent = order => orderedQuantity(order) ? Math.min(100, deliveredQuantity(order) / orderedQuantity(order) * 100) : 0
// Closed with part never delivered: the rest was cancelled (cancelledAt), but the order itself was not.
const isClosedShort = order => Boolean(order?.cancelledAt) && order.status !== 'cancelled'
// What a line is worth: a closed order charges only the fish that were delivered.
const lineValue = (order, item) => isClosedShort(order) ? (item.deliveredQuantity * Number(item.unitPrice)).toFixed(2) : item.lineTotal
const progressText = order => isClosedShort(order)
  ? `Đặt ${quantity(orderedQuantity(order))} · đã giao ${quantity(deliveredQuantity(order))} con`
  : `${quantity(deliveredQuantity(order))} / ${quantity(orderedQuantity(order))} con`
const deliveryName = order => isClosedShort(order) ? 'Giao thiếu' : deliveredQuantity(order) === 0 ? 'Chưa giao' : deliveredQuantity(order) < orderedQuantity(order) ? 'Giao một phần' : 'Đã giao đủ'
const selectedBatch = id => knownBatches.value.find(batch => batch.id === id)
const batchName = id => selectedBatch(id)?.batchCode || id
const batchTitle = batch => [
 batch.batchCode,
 batch.tank?.name,
].filter(Boolean).join(' · ')

function chooseBatch(line, batch) {
 if (batch) knownBatches.value = [...knownBatches.value.filter(({ id }) => id !== batch.id), batch]
 line.batchId = batch?.id ?? ''
}
function lineAmount(item) {
 if (!positive(item.quantity) || !decimal(item.unitPrice)) return null
 const [whole, fraction = ''] = String(item.unitPrice).split('.')
 const cents = BigInt(item.quantity) * (BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')))
 return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`
}
const legacy = computed(() => !!form.value.id && form.value.vatRate == null)
const draftVat = computed(() => legacy.value
 ? vatBreakdown((form.value.items || []).map(item => ({ vatRate: item.vatRate, amount: lineAmount(item) })))
 : orderAmounts(form.value.items || [], form.value.vatRate))
const detailVat = computed(() => detail.value?.vatRate == null ? null
 : orderAmounts(detail.value.items, detail.value.vatRate, isClosedShort(detail.value)))
function orderPrices(f) {
 return {
  ...(legacy.value ? {} : { vatRate: normalizeVat(f.vatRate) }),
  items: f.items.map(item => ({
   batchId: item.batchId, quantity: Number(item.quantity), unitPrice: String(item.unitPrice),
   ...(legacy.value && item.vatRate ? { vatRate: normalizeVat(item.vatRate) } : {}),
  })),
 }
}
const draftTotal = computed(() => {
 if (!legacy.value) return draftVat.value?.gross
 const amounts = (form.value.items || []).map(lineAmount)
 if (!amounts.length || amounts.some(amount => amount === null)) return null
 const total = amounts.reduce((sum, amount) => sum + BigInt(amount.replace('.', '')), 0n)
 return `${total / 100n}.${String(total % 100n).padStart(2, '0')}`
})
const payNames = { unpaid: 'Chưa thu', partial: 'Thu một phần', paid: 'Đã thu đủ', refunded: 'Đã hoàn tiền' }
const canDeliver = computed(() => canView.value && ['confirmed', 'partially_delivered'].includes(detail.value?.status))
const canPay = computed(() => wholeFarm.value && ['confirmed', 'partially_delivered', 'delivered'].includes(detail.value?.status) && detail.value?.paymentStatus !== 'paid')
// Closing a part-delivered order shrinks it to what was delivered. This preview mirrors what the server does, for the person to check.
const canClose = computed(() => wholeFarm.value && detail.value?.status === 'partially_delivered')
const closePreview = computed(() => {
  const items = detail.value?.items || []
  const rows = items.map(item => ({ id: item.id, lot: item.batch?.batchCode || item.batchId, ordered: item.quantity, delivered: item.deliveredQuantity, dropped: item.quantity - item.deliveredQuantity, droppedValue: (item.quantity - item.deliveredQuantity) * Number(item.unitPrice) })).filter(row => row.dropped > 0)
  const newTotal = Number(orderAmounts(items, detail.value?.vatRate ?? '0', true)?.gross || 0)
  return { rows, newTotal, surplus: Math.max(0, Number(detail.value?.paidAmount || 0) - newTotal) }
})
const canCancel = computed(() => detail.value && (detail.value.status === 'draft' || wholeFarm.value && detail.value.status === 'confirmed') && !(detail.value.deliveries?.length))
let listController, detailController, actionController
let attempts = {}
let quickAttempt = null
const addingCustomer = ref(false)
const emptyNewCustomer = () => ({ name: '', phone: '', address: '' })
const newCustomer = ref(emptyNewCustomer())

function pickCustomer(customer) {
 selectedCustomer.value = customer
 form.value.customerId = customer?.id ?? ''
 actionError.value = ''
}
const quickMethod = ref('cash'), quickConfirm = ref(false)
const canQuickSale = computed(() => wholeFarm.value && !form.value.id)
let actionStatus = 0
const root = () => `/farms/${encodeURIComponent(context.farmId)}`
const resource = () => customersMode.value ? 'customers' : 'sales-orders'
const money = value => { if (value == null) return '—'; const [whole, fraction] = String(value).split('.'); return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0')}${fraction && !/^0+$/.test(fraction) ? '.' + fraction : ''} đ` }
const date = value => formatDateTime(value)
const positive = value => /^\d+$/.test(String(value)) && Number.isSafeInteger(Number(value)) && Number(value) > 0 && Number(value) <= 2147483647
const decimal = value => /^\d{1,16}(\.\d{1,2})?$/.test(String(value))
async function loadList() {
 listController?.abort()
 if (!['/sales-orders', '/customers'].includes(route.path) || !context.farmId || !canView.value) return
 const current = listController = new AbortController()
 loading.value = true; error.value = ''
 const query = new URLSearchParams({ q: search.value || '', page: String(page.value), limit: String(pageSize.value) })
 if (!customersMode.value && status.value) query.set('status', status.value)
 if (!customersMode.value && dueOnly.value) query.set('payment', 'due')
 try {
  const result = await api(`${root()}/${resource()}?${query}`, { signal: current.signal })
  if (current.signal.aborted) return
  total.value = result.data.pagination.total
  const last = Math.max(1, Math.ceil(total.value / pageSize.value))
  if (page.value > last) { page.value = last; return }
  rows.value = result.data.items
 } catch (err) { if (!current.signal.aborted) { error.value = err.message; rows.value = []; total.value = 0 } }
 finally { if (!current.signal.aborted) loading.value = false }
}
async function openDetail(id) {
 detailController?.abort(); const current = detailController = new AbortController()
 detail.value = null; detailOpen.value = true; detailLoading.value = true; actionError.value = ''; detailTab.value = 'items'
 deliveryRows.value = {}; payment.value = { amount: '', method: 'cash' }; deliveryNotes.value = ''; paymentNotes.value = ''; reason.value = ''; refundConfirmed.value = false
 try { const result = await api(`${root()}/sales-orders/${encodeURIComponent(id)}`, { signal: current.signal }); if (!current.signal.aborted) detail.value = result.data }
 catch (err) { if (!current.signal.aborted) actionError.value = err.message }
 finally { if (!current.signal.aborted) detailLoading.value = false }
}
function openCreate() {
 newCustomer.value = emptyNewCustomer()
 addingCustomer.value = false; selectedCustomer.value = null
 editorStep.value = 1; actionError.value = ''
 form.value = { customerId: '', vatRate: '', expectedDeliveryDate: '', notes: '', items: [newDraftLine()] }; editor.value = true
}
function editDraft() {
 if (!canView.value || detail.value?.status !== 'draft') return
 const order = detail.value
 detailOpen.value = false
 knownBatches.value = order.items.map(i => ({ ...i.batch, id: i.batchId }))
 openCreate()
 selectedCustomer.value = order.customer ?? null
 form.value = { id: order.id, vatRate: order.vatRate, customerId: order.customerId, expectedDeliveryDate: order.expectedDeliveryDate?.slice(0, 10) || '', notes: order.notes || '', items: order.items.map(i => newDraftLine(i.batchId, String(i.quantity), i.unitPrice, i.vatRate)) }
}
async function mutate(path, body, method = 'POST') {
 if (saving.value || !canView.value) return null
 actionController?.abort(); const current = actionController = new AbortController(); saving.value = true; actionError.value = ''; actionStatus = 0
 try { const result = await api(`${root()}/${path}`, { method, body: JSON.stringify(body), signal: current.signal }); if (current.signal.aborted) return null; loadList(); return result.data }
 catch (err) { if (!current.signal.aborted) { actionError.value = err.message; actionStatus = err.status || 0 }; return null }
 finally { if (!current.signal.aborted) saving.value = false }
}
function validateDraft(step = 2) {
 const f = form.value
 if (!f.customerId) return 'Chọn khách hàng trước khi tiếp tục.'
 if (f.notes?.length > 4000) return 'Ghi chú tối đa 4.000 ký tự.'
 if (step < 2) return ''
 if (!f.items?.length || f.items.length > 100) return 'Chọn từ 1 đến 100 lô giống.'
 if (f.items.some(i => !i.batchId || !positive(i.quantity) || !decimal(i.unitPrice))) return 'Chọn lô, số lượng nguyên dương và đơn giá tối đa 2 số thập phân.'
 if (f.items.some(i => !(Number(i.unitPrice) > 0))) return 'Đơn giá phải lớn hơn 0.'
 if (!legacy.value && !normalizeVat(f.vatRate)) return 'Nhập VAT chung từ 0 đến 99,99% hoặc KCT nếu không chịu thuế.'
 if (legacy.value && f.items.some(i => normalizeVat(i.vatRate) === null)) return 'VAT phải từ 0 đến 99,99% hoặc KCT.'
 if (new Set(f.items.map(i => i.batchId)).size !== f.items.length) return 'Không chọn trùng lô giống.'
 return ''
}
async function advanceEditor() {
 if (editorStep.value === 1 && addingCustomer.value && !(await saveNewCustomer())) return
 actionError.value = validateDraft(editorStep.value)
 if (!actionError.value && editorStep.value < 3) editorStep.value++
}
async function saveDraft() {
 const f = form.value
 actionError.value = validateDraft()
 if (actionError.value) return
 const result = await mutate(`sales-orders${f.id ? `/${f.id}` : ''}`, { customerId: f.customerId, expectedDeliveryDate: f.expectedDeliveryDate || null, notes: f.notes || null, ...orderPrices(f) }, f.id ? 'PATCH' : 'POST')
 if (result) { editor.value = false; detail.value = result; detailTab.value = 'items'; detailOpen.value = true }
}
function askQuickSale() {
 actionError.value = validateDraft()
 if (!actionError.value) quickConfirm.value = true
}
async function sendQuickSale() {
 quickConfirm.value = false
 const f = form.value
 const body = { customerId: f.customerId, expectedDeliveryDate: f.expectedDeliveryDate || null, notes: f.notes || null, method: quickMethod.value, ...orderPrices(f) }
 // A sale whose answer never came may or may not have gone through. Only the very same request may reuse its key.
 const content = JSON.stringify([context.farmId, body])
 if (quickAttempt && quickAttempt.content !== content) {
  quickAttempt = null
  actionError.value = 'Lần bán trước chưa rõ kết quả. Hãy kiểm tra danh sách đơn trước khi bán lại.'
  loadList()
  return
 }
 quickAttempt ||= { content, body: { ...body, idempotencyKey: crypto.randomUUID() } }
 const result = await mutate('sales-orders/quick-sale', quickAttempt.body)
 if (result || (actionStatus >= 400 && actionStatus < 500)) quickAttempt = null
 if (result) { editor.value = false; detail.value = result; detailTab.value = 'items'; detailOpen.value = true; showToast('Đã bán và thu đủ tiền.') }
}
function editCustomer(customer = {}) { customerForm.value = { id: customer.id, name: customer.name || '', phone: customer.phone || '', address: customer.address || '' }; actionError.value = ''; customerEditor.value = true }
async function saveCustomer() {
 const f = customerForm.value
 if (!f.name.trim() || f.name.length > 150 || f.phone.length > 30 || f.address.length > 4000) { actionError.value = 'Tên bắt buộc (tối đa 150), điện thoại tối đa 30, địa chỉ tối đa 4.000 ký tự.'; return }
 const result = await mutate(`customers${f.id ? `/${f.id}` : ''}`, { name: f.name.trim(), phone: f.phone.trim() || null, address: f.address.trim() || null }, f.id ? 'PATCH' : 'POST')
 if (result) customerEditor.value = false
}
// A new customer typed into the order form is saved to the address book, then the order carries on with them.
async function saveNewCustomer() {
 const added = newCustomer.value
 if (!added.name.trim()) { actionError.value = 'Nhập tên khách hàng trước khi tiếp tục.'; return false }
 const result = await mutate('customers', { name: added.name.trim(), phone: added.phone.trim() || null, address: added.address.trim() || null })
 if (!result) return false
 pickCustomer(result)
 addingCustomer.value = false
 newCustomer.value = emptyNewCustomer()
 showToast('Đã thêm khách hàng.')
 return true
}
async function changeStatus(action) {
 if (action === 'confirm' && (!wholeFarm.value || detail.value?.status !== 'draft')) return
 if (action === 'cancel' && !canCancel.value) return
 if (action === 'close' && !canClose.value) return
 if (action === 'close' && (!reason.value.trim() || reason.value.length > 4000)) { actionError.value = 'Nhập lý do đóng đơn từ 1 đến 4.000 ký tự.'; return }
 if (action === 'close' && closePreview.value.surplus > 0 && !refundConfirmed.value) { actionError.value = 'Tích xác nhận sẽ hoàn lại phần tiền dư cho khách để đóng đơn.'; return }
 if (action === 'cancel' && (!reason.value.trim() || reason.value.length > 4000)) { actionError.value = 'Nhập lý do hủy từ 1 đến 4.000 ký tự.'; return }
 const refunding = action === 'cancel' && Number(detail.value.paidAmount) > 0
 if (refunding && !refundConfirmed.value) { actionError.value = 'Tích xác nhận sẽ hoàn lại toàn bộ tiền đã thu để hủy đơn.'; return }
 const body = action === 'cancel' ? { reason: reason.value.trim(), ...(refunding ? { refundAcknowledged: true } : {}) }
   : action === 'close' ? { reason: reason.value.trim(), ...(closePreview.value.surplus > 0 ? { refundAcknowledged: true } : {}) } : {}
 const result = await mutate(`sales-orders/${detail.value.id}/${action}`, body)
 if (result) { detail.value = result; detailTab.value = 'items' }
}
async function transact(kind) {
 if (!detail.value || saving.value || kind === 'deliveries' && !canDeliver.value || kind === 'payments' && !canPay.value) return
 const attemptKey = `${detail.value.id}:${kind}`
 if (!attempts[attemptKey]) {
  const transactionNotes = kind === 'deliveries' ? deliveryNotes.value : paymentNotes.value
  if (transactionNotes.length > 4000) { actionError.value = 'Ghi chú tối đa 4.000 ký tự.'; return }
  let body
  if (kind === 'deliveries') {
   const items = detail.value.items.filter(i => deliveryRows.value[i.id] !== '' && deliveryRows.value[i.id] != null && deliveryRows.value[i.id] !== '0')
   if (!items.length || items.some(i => !positive(deliveryRows.value[i.id]) || Number(deliveryRows.value[i.id]) > i.quantity - i.deliveredQuantity)) { actionError.value = 'Nhập lượng giao nguyên dương, không vượt lượng còn lại.'; return }
   body = { items: items.map(i => ({ orderItemId: i.id, quantity: Number(deliveryRows.value[i.id]) })) }
  } else {
   if (!decimal(payment.value.amount) || !/[1-9]/.test(payment.value.amount)) { actionError.value = 'Nhập số tiền dương, tối đa 2 số thập phân.'; return }
   body = { amount: String(payment.value.amount), method: payment.value.method }
  }
  attempts[attemptKey] = { ...body, notes: transactionNotes.trim() || null, idempotencyKey: crypto.randomUUID() }
 }
 const result = await mutate(`sales-orders/${detail.value.id}/${kind}`, attempts[attemptKey])
 if (!result && actionStatus >= 400 && actionStatus < 500) delete attempts[attemptKey]
 if (result) { detail.value = result; delete attempts[attemptKey]; deliveryRows.value = {}; payment.value.amount = ''; if (kind === 'deliveries') deliveryNotes.value = ''; else paymentNotes.value = '' }
}
function clearScope() {
 quickConfirm.value = false
 listController?.abort(); detailController?.abort(); actionController?.abort()
 rows.value = []; total.value = 0; detail.value = null; detailOpen.value = false; editor.value = false; customerEditor.value = false
 knownBatches.value = []; selectedCustomer.value = null; form.value = {}; customerForm.value = {}; deliveryRows.value = {}; payment.value = { amount: '', method: 'cash' }; attempts = {}
 editorStep.value = 1; detailTab.value = 'items'; saving.value = false; loading.value = false; detailLoading.value = false; error.value = ''; actionError.value = ''
}
const listScope = [() => context.farmId, () => role.value, () => context.farms.find(f => f.id === context.farmId)?.area?.id, () => auth.user?.id, () => route.path]
watch(listScope, clearScope, { flush: 'sync' })
// Search, tab, "còn nợ" and page size live in the address (useQueryState), which also returns to page 1 when they change;
// switching farm clears them.
watch(() => context.farmId, (_, previous) => { if (previous) filters.$reset() })
watch([...listScope, page, pageSize, search, status, dueOnly], loadList, { immediate: true })
onBeforeUnmount(() => {
 listController?.abort(); detailController?.abort(); actionController?.abort()
})
</script>

<template>
  <section class="sales-page">
   <header class="page-heading">
    <div><span class="eyebrow">{{ customersMode ? 'DANH BẠ CỦA TRẠI' : 'KINH DOANH GIỐNG' }}</span><h1>{{ customersMode ? 'Khách hàng' : 'Bán tôm giống' }}</h1></div>
    <v-btn v-if="canView" color="primary" prepend-icon="mdi-plus" @click="customersMode ? editCustomer() : openCreate()">{{ customersMode ? 'Thêm khách hàng' : 'Tạo đơn bán giống' }}</v-btn>
   </header>
   <SectionTabs section="business" />
   <v-alert v-if="!canView" type="info" variant="tonal">Bạn cần chọn trang trại và có quyền quản lý để sử dụng bán giống.</v-alert>
   <v-card v-if="canView" class="list-card" elevation="0">
    <div class="panel-heading"><h2>{{ customersMode ? 'Danh bạ khách hàng' : 'Đơn bán giống' }} <span class="count">{{ total }}</span></h2><v-btn icon="mdi-refresh" variant="text" size="small" :aria-label="customersMode ? 'Làm mới khách hàng' : 'Làm mới đơn bán giống'" :loading="loading" @click="loadList" /></div>
    <v-tabs v-if="!customersMode" v-model="status" color="primary" class="status-tabs" aria-label="Trạng thái đơn bán giống" show-arrows><v-tab value="">Tất cả</v-tab><v-tab v-for="tab in statusTabs" :key="tab.value" :value="tab.value">{{ tab.title }}</v-tab></v-tabs>
    <div class="list-controls">
      <SearchAutocomplete :key="route.path + context.farmId" class="list-filter-search" v-model="search" :aria-label="customersMode ? 'Tìm tên hoặc số điện thoại khách hàng' : 'Tìm mã đơn, khách hàng, số điện thoại hoặc mã lô'" :placeholder="customersMode ? 'Tìm tên hoặc số điện thoại khách hàng' : 'Tìm mã đơn, khách hàng, số điện thoại hoặc mã lô'" hide-details density="compact" variant="outlined" />
      <v-chip v-if="!customersMode" class="due-filter" :color="dueOnly ? 'warning' : undefined" :variant="dueOnly ? 'tonal' : 'outlined'" :prepend-icon="dueOnly ? 'mdi-check' : 'mdi-cash-clock'" :aria-pressed="String(dueOnly)" @click="dueOnly = !dueOnly">Chỉ đơn còn nợ</v-chip>
    </div>
    <v-progress-linear v-if="loading" indeterminate color="primary" aria-label="Đang tải" />
    <v-alert v-if="error" type="error" variant="tonal" class="ma-4">{{ error }}<v-btn variant="text" @click="loadList">Thử lại</v-btn></v-alert>
    <div v-else-if="!loading && !rows.length" class="empty"><v-icon :icon="customersMode ? 'mdi-account-search-outline' : 'mdi-clipboard-text-search-outline'" size="36" /><h3>Không có {{ customersMode ? 'khách hàng' : 'đơn bán giống' }} phù hợp</h3><p>{{ !customersMode && dueOnly && !search && !status ? 'Không có đơn nào còn nợ.' : search || status || dueOnly ? 'Thử đổi từ khóa hoặc trạng thái lọc.' : customersMode ? 'Thêm khách hàng đầu tiên để bắt đầu lập đơn.' : 'Tạo đơn bán giống để theo dõi việc giao và thu tiền.' }}</p></div>
    <div v-else class="table-wrap" :aria-busy="loading"><v-table class="mobile-records app-data-table sales-table"><thead><tr><template v-if="customersMode"><th>Khách hàng</th><th>Số điện thoại</th><th>Địa chỉ</th></template><template v-else><th>Đơn hàng / Khách hàng</th><th>Giao giống</th><th>Thanh toán</th><th>Người lập đơn</th><th>Trạng thái</th></template><th v-if="customersMode"><span class="sr-only">Thao tác</span></th></tr></thead><tbody>
     <tr v-for="row in rows" :key="row.id" :tabindex="customersMode ? undefined : 0" :class="{ 'clickable-row': !customersMode }" @click="!customersMode && openDetail(row.id)" @keydown.enter.self="!customersMode && openDetail(row.id)" @keydown.space.self.prevent="!customersMode && openDetail(row.id)"><template v-if="customersMode"><td data-label="Khách hàng"><div class="person"><span class="initials">{{ initials(row.name) }}</span><strong>{{ row.name }}</strong></div></td><td data-label="Số điện thoại">{{ row.phone || 'Chưa có số điện thoại' }}</td><td class="address" data-label="Địa chỉ">{{ row.address || 'Chưa có địa chỉ' }}</td></template><template v-else>
      <td data-label="Đơn hàng / Khách hàng"><strong class="order-code">{{ row.orderCode }}</strong><small class="customer-name">{{ row.customerName || row.customer?.name || '—' }}</small><small>{{ date(row.createdAt) }} · {{ quantity(orderedQuantity(row)) }} con</small></td>
      <td data-label="Giao giống"><v-chip size="small" :color="isClosedShort(row) ? 'warning' : deliveredQuantity(row) === 0 ? 'default' : deliveryPercent(row) === 100 ? 'success' : 'info'" variant="tonal">{{ deliveryName(row) }}</v-chip><small>{{ progressText(row) }}</small><v-progress-linear :model-value="deliveryPercent(row)" color="primary" bg-color="#e8eee6" height="4" rounded class="delivery-progress" :aria-label="`Tiến độ giao ${row.orderCode}`" /></td>
      <td data-label="Thanh toán"><strong>{{ money(row.totalAmount) }}</strong><small :class="{ 'amount-due': row.paymentStatus !== 'paid' && !['draft','cancelled'].includes(row.status) }">{{ row.status === 'cancelled' ? 'Đơn đã hủy' : payNames[row.paymentStatus] }}</small><small v-if="!['draft','cancelled'].includes(row.status) && row.paymentStatus !== 'paid'">Còn {{ money(row.outstandingAmount) }}</small></td>
      <td data-label="Người lập đơn"><div class="person"><span class="initials small">{{ initials(creatorName(row)) }}</span><span>{{ creatorName(row) }}</span></div><small>Người phụ trách đơn</small></td><td data-label="Trạng thái"><div class="detail-badges"><v-chip size="small" :color="statusColors[row.status]" variant="tonal">{{ names[row.status] }}</v-chip><v-chip v-if="isClosedShort(row)" size="small" color="warning" variant="tonal">Đã đóng</v-chip></div></td>
     </template><td v-if="customersMode" data-label="Thao tác"><v-btn variant="text" color="primary" size="small" :append-icon="customersMode ? 'mdi-pencil-outline' : 'mdi-chevron-right'" :aria-label="customersMode ? `Sửa khách hàng ${row.name}` : `Xem đơn ${row.orderCode}`" @click.stop="editCustomer(row)">{{ customersMode ? 'Chỉnh sửa' : 'Chi tiết' }}</v-btn></td></tr>
    </tbody></v-table></div>
    <Pagination v-model:page="page" v-model:page-size="pageSize" :total="total" :loading="loading" />
   </v-card>

   <QuickSaleConfirm
    v-model="quickConfirm"
    :customer="selectedCustomer?.name"
    :count="quantity(orderedQuantity(form))"
    :method="quickMethod"
    :net="money(draftVat?.net)"
    :rate="vatLabel(form.vatRate)"
    :tax="money(draftVat?.tax)"
    :total="money(draftTotal)"
    :busy="saving"
    @confirm="singleFlight(sendQuickSale)"
   />
  <v-dialog v-model="customerEditor" max-width="600" :persistent="saving" scrollable><v-card class="operation-dialog">
    <div class="dialog-heading"><div><span class="eyebrow">DANH BẠ KHÁCH HÀNG</span><h2>{{ customerForm.id ? 'Chỉnh sửa khách hàng' : 'Thêm khách hàng' }}</h2></div><v-btn icon="mdi-close" variant="text" aria-label="Đóng thông tin khách hàng" :disabled="saving" @click="customerEditor = false" /></div>
    <v-card-text><v-form id="customer-form" @submit.prevent="singleFlight(saveCustomer, $event)"><v-text-field v-model="customerForm.name" label="Tên khách hàng *" maxlength="150" :disabled="saving" /><v-text-field v-model="customerForm.phone" label="Điện thoại" maxlength="30" :disabled="saving" /><v-textarea v-model="customerForm.address" label="Địa chỉ" maxlength="4000" rows="3" :disabled="saving" /><p class="muted">Chỉ tên khách hàng là bắt buộc. Thông tin liên hệ giúp lập đơn và giao giống thuận tiện hơn.</p><v-alert v-if="actionError" type="error" variant="tonal" class="mt-4">{{ actionError }}</v-alert></v-form></v-card-text>
    <v-card-actions class="dialog-actions"><v-btn :disabled="saving" @click="customerEditor = false">Đóng</v-btn><v-btn form="customer-form" type="submit" color="primary" variant="flat" :loading="saving">Lưu khách hàng</v-btn></v-card-actions>
   </v-card></v-dialog>

   <v-dialog v-model="editor" max-width="940" aria-labelledby="sale-editor-title" :persistent="saving" scrollable>
    <v-card class="operation-dialog sale-editor">
     <header class="sale-editor-header">
      <h2 id="sale-editor-title">{{ form.id ? 'Chỉnh sửa đơn nháp' : 'Tạo đơn bán giống' }}</h2>
      <v-btn icon="mdi-close" variant="text" size="small" aria-label="Đóng form đơn bán giống" :disabled="saving" @click="editor = false" />
     </header>
     <ol class="sale-steps" aria-label="Các bước lập đơn">
      <li v-for="(title, index) in ['Khách hàng', 'Lô giống', 'Kiểm tra']" :key="title"
       :class="{ 'sale-step-current': editorStep === index + 1, 'sale-step-done': editorStep > index + 1 }"
       :aria-current="editorStep === index + 1 ? 'step' : undefined">
       <span class="sale-step-number" aria-hidden="true">
        <v-icon v-if="editorStep > index + 1" icon="mdi-check" size="14" />
        <template v-else>{{ index + 1 }}</template>
       </span>
       {{ title }}
      </li>
     </ol>

     <v-card-text class="sale-editor-body">
      <v-form id="order-form" @submit.prevent="singleFlight(editorStep < 3 ? advanceEditor : saveDraft)">
       <section v-if="editorStep === 1" aria-label="Khách hàng và thông tin giao hàng">
        <OrderCustomer v-model:adding="addingCustomer" v-model:draft="newCustomer"
          :endpoint="root() + '/customers'" :customer="selectedCustomer" :saving="saving"
          @select="pickCustomer" @clear-error="actionError = ''" />
        <div class="sale-customer-fields">
         <v-text-field v-model="form.expectedDeliveryDate" type="date" label="Ngày dự kiến giao"
           variant="outlined" density="comfortable" :disabled="saving" hide-details />
         <v-textarea v-model="form.notes" label="Ghi chú đơn hàng" rows="2" auto-grow maxlength="4000"
           variant="outlined" density="comfortable" :disabled="saving" hide-details />
        </div>
       </section>

       <section v-else-if="editorStep === 2" aria-label="Các lô giống trong đơn">
        <p class="mb-3 text-body-2">{{ legacy ? 'Đơn cũ dùng giá đã gồm VAT theo từng lô.' : 'Nhập đơn giá chưa thuế. VAT sẽ được cộng một lần cho toàn đơn.' }}</p>
        <v-table class="sale-line-sheet" density="compact">
         <thead>
          <tr>
           <th scope="col" class="sale-sheet-index">#</th>
           <th scope="col" class="sale-sheet-batch">Lô giống</th>
           <th scope="col" class="sale-sheet-value">Số con</th>
           <th scope="col" class="sale-sheet-value">Đơn giá (đ)</th>
           <th v-if="legacy" scope="col" class="sale-sheet-vat">VAT (%)</th>
           <th scope="col" class="sale-sheet-number">Thành tiền</th>
           <th scope="col" class="sale-sheet-action"><span class="sr-only">Thao tác</span></th>
          </tr>
         </thead>
         <tbody>
          <tr v-for="(item, index) in form.items" :key="item.key">
           <th scope="row" class="sale-sheet-index">{{ index + 1 }}</th>
           <td>
            <SalesLookup
             class="sale-sheet-lookup" :aria-label="`Lô giống dòng ${index + 1}`" placeholder="Tìm theo mã lô"
             :endpoint="root() + '/sales-orders/batches'" :item="selectedBatch(item.batchId)" :item-title="batchTitle"
             :disabled="saving" variant="plain" density="compact"
             :menu-props="{ contentClass: 'sale-batch-options', maxHeight: 270 }"
             @select="chooseBatch(item, $event)"
            >
             <template #item="{ item: batch, props: optionProps }">
              <v-list-item v-bind="optionProps" role="option" :title="batch.batchCode" :subtitle="batch.tank?.name">
               <template v-if="batch.availableQuantity != null" #append>
                <span class="sale-batch-available">{{ quantity(batch.availableQuantity) }} con</span>
               </template>
              </v-list-item>
             </template>
            </SalesLookup>
           </td>
           <td>
            <input v-model="item.quantity" class="sale-sheet-input sale-sheet-number" :aria-label="`Số con dòng ${index + 1}`"
             type="text" inputmode="numeric" :disabled="saving" />
           </td>
           <td>
            <input v-model="item.unitPrice" class="sale-sheet-input sale-sheet-number" :aria-label="`Đơn giá dòng ${index + 1}`"
             type="text" inputmode="decimal" :disabled="saving" />
           </td>
           <td v-if="legacy">
            <input v-model="item.vatRate" class="sale-sheet-input" :aria-label="`VAT dòng ${index + 1}`"
             type="text" placeholder="% / KCT" maxlength="8" :disabled="saving" />
           </td>
           <td class="sale-sheet-number sale-sheet-total">{{ money(lineAmount(item)) }}</td>
           <td class="sale-sheet-action">
            <v-btn type="button" icon="mdi-close" variant="text" size="small"
             :disabled="saving || form.items.length === 1" :aria-label="`Xóa lô dòng ${index + 1}`" @click="form.items.splice(index, 1)" />
           </td>
          </tr>
         </tbody>
        </v-table>
        <v-btn class="sale-add-line" type="button" variant="text" color="primary" prepend-icon="mdi-plus"
         :disabled="saving || form.items.length >= 100" @click="form.items.push(newDraftLine())">
         Thêm lô giống
        </v-btn>
       </section>

       <section v-else aria-label="Kiểm tra đơn trước khi lưu">
        <dl class="sale-review-summary">
         <div><dt>Khách hàng</dt><dd>{{ selectedCustomer?.name || '—' }}</dd></div>
         <div v-if="selectedCustomer?.phone"><dt>Điện thoại</dt><dd>{{ selectedCustomer.phone }}</dd></div>
         <div><dt>Dự kiến giao</dt><dd>{{ formatDate(form.expectedDeliveryDate, 'Chưa chọn ngày') }}</dd></div>
         <div v-if="form.notes" class="sale-review-notes"><dt>Ghi chú</dt><dd class="notes">{{ form.notes }}</dd></div>
        </dl>

        <v-table class="sale-review-table" density="compact">
         <thead><tr><th scope="col">Lô giống</th><th scope="col">Số con</th><th scope="col">Đơn giá</th><th v-if="legacy" scope="col">VAT</th><th scope="col">Thành tiền</th></tr></thead>
         <tbody>
          <tr v-for="(item, index) in form.items" :key="index">
           <td>{{ batchName(item.batchId) }}</td>
           <td>{{ quantity(item.quantity) }}</td>
           <td>{{ money(item.unitPrice) }}</td>
           <td v-if="legacy">{{ vatLabel(item.vatRate) }}</td>
           <td>{{ money(lineAmount(item)) }}</td>
          </tr>
         </tbody>
        </v-table>
        <p class="sale-draft-note"><v-icon icon="mdi-information-outline" size="17" /> Lượng giống được giữ khi xác nhận đơn.</p>
       </section>
       <div v-if="editorStep > 1 && !legacy" class="order-vat" aria-live="polite">
        <div><span>Tiền hàng trước thuế</span><strong>{{ money(draftVat?.net) }}</strong></div>
        <div v-if="editorStep === 2">
         <label for="order-vat">VAT toàn đơn (%)</label>
         <v-text-field id="order-vat" v-model="form.vatRate" density="compact" variant="outlined" :disabled="saving"
          maxlength="8" placeholder="Nhập % hoặc KCT" hide-details />
        </div>
        <div v-else><span>VAT toàn đơn</span><strong>{{ vatLabel(form.vatRate) }}</strong></div>
        <small v-if="editorStep === 2">Nhập 0 nếu thuế suất 0%, hoặc KCT nếu không chịu thuế.</small>
        <div><span>Tiền thuế VAT</span><strong>{{ money(draftVat?.tax) }}</strong></div>
       </div>
       <div v-else-if="editorStep > 1 && draftVat" class="sale-vat-summary" aria-live="polite">
        <span>Trước thuế <strong>{{ money(draftVat.net) }}</strong></span>
        <span>VAT <strong>{{ money(draftVat.tax) }}</strong></span>
       </div>
       <p v-else-if="editorStep > 1 && draftTotal" class="mt-3 text-body-2">Nhập VAT cho từng lô để xem tiền thuế.</p>
<v-radio-group v-if="editorStep === 3 && canQuickSale" v-model="quickMethod" inline label="Thanh toán tại chỗ" hide-details class="mt-4" :disabled="saving"><v-radio label="Tiền mặt" value="cash" /><v-radio label="Chuyển khoản" value="bank_transfer" /></v-radio-group>
       <v-alert v-if="actionError" type="error" variant="tonal" density="compact" class="mt-4">{{ actionError }}</v-alert>
      </v-form>
     </v-card-text>
     <v-card-actions class="sale-editor-footer">
      <div v-if="editorStep > 1" class="sale-footer-total" aria-live="polite">
       <span>Tổng thanh toán</span>
       <strong>{{ money(draftTotal) }}</strong>
      </div>
      <div class="sale-footer-buttons">
       <v-btn variant="text" :disabled="saving" @click="editorStep === 1 ? editor = false : (editorStep--, actionError = '')">
        {{ editorStep === 1 ? 'Hủy' : 'Quay lại' }}
       </v-btn>
       <v-btn type="submit" form="order-form" color="primary" variant="flat" :loading="saving"
        :append-icon="editorStep < 3 ? 'mdi-arrow-right' : undefined">
        {{ editorStep === 1 && addingCustomer ? 'Lưu khách và tiếp tục' : editorStep === 3 ? 'Lưu nháp' : 'Tiếp tục' }}
       </v-btn>
<v-btn v-if="editorStep === 3 && canQuickSale" color="warning" variant="flat" prepend-icon="mdi-cash-fast" :disabled="saving" @click="askQuickSale">Bán &amp; thu tiền ngay</v-btn>
      </div>
     </v-card-actions>
    </v-card>
   </v-dialog>

   <v-dialog v-model="detailOpen" max-width="960" :persistent="saving" scrollable>
    <v-card class="order-sheet">
     <header class="sheet-head">
      <v-icon icon="mdi-receipt-text-outline" color="primary" />
      <div>
       <h2>Chi tiết đơn bán giống</h2>
       <small v-if="detail">{{ detail.orderCode }}</small>
      </div>
      <div v-if="detail" class="sheet-tags">
       <v-chip :color="statusColors[detail.status]" size="small">{{ names[detail.status] }}</v-chip>
       <v-chip :color="detail.paymentStatus === 'paid' ? 'success' : 'warning'" size="small" variant="tonal">{{ payNames[detail.paymentStatus] }}</v-chip>
       <v-chip v-if="isClosedShort(detail)" size="small" color="warning" variant="tonal">Đã đóng</v-chip>
      </div>
      <v-btn icon="mdi-close" size="small" variant="text" aria-label="Đóng chi tiết đơn bán giống" :disabled="saving" @click="detailOpen = false" />
     </header>
     <v-progress-linear v-if="detailLoading" indeterminate aria-label="Đang tải chi tiết" />
     <div class="sheet-body">
      <v-alert v-if="actionError" type="error" variant="tonal" class="mb-5">{{ actionError }}<p v-if="detail && ['deliveries', 'payments'].includes(detailTab)">Nếu giao / thu tiền bị lỗi kết nối, bấm lại để gửi đúng nội dung giao dịch trước đó; các sửa đổi chưa được gửi.</p><v-btn v-else-if="!detail" variant="text" @click="detailOpen = false">Đóng và thử lại từ danh sách</v-btn></v-alert>
      <template v-if="detail">
       <div class="sheet-overview">
        <section>
         <strong>{{ detail.customerName || detail.customer?.name || '—' }}</strong>
         <div><v-icon icon="mdi-phone-outline" /> {{ detail.customerPhone || detail.customer?.phone || '—' }}</div>
         <div><v-icon icon="mdi-map-marker-outline" /> {{ detail.deliveryAddress || detail.customer?.address || '—' }}</div>
        </section>
        <section>
         <div class="sheet-pair">{{ deliveryName(detail) }} <b>{{ progressText(detail) }}</b></div>
         <v-progress-linear :model-value="deliveryPercent(detail)" height="6" color="primary" rounded aria-label="Tiến độ giao giống" />
         <div class="sheet-pair">Dự kiến giao <b>{{ formatDate(detail.expectedDeliveryDate, 'Chưa chọn ngày') }}</b></div>
        </section>
       </div>
       <div class="sheet-meta">
        <span>{{ creatorName(detail) }} phụ trách · {{ date(detail.createdAt) }}</span>
        <span v-if="detail.notes" class="notes">Ghi chú · {{ detail.notes }}</span>
        <span v-if="isClosedShort(detail)">Đóng đơn · {{ detail.canceller?.displayName || detail.canceller?.email }} · {{ date(detail.cancelledAt) }} {{ detail.cancellationReason }}</span>
       </div>
      <v-tabs v-model="detailTab" color="primary" class="detail-tabs" aria-label="Nội dung chi tiết đơn" show-arrows><v-tab value="items">Giống trong đơn</v-tab><v-tab value="deliveries">Giao hàng ({{ detail.deliveries?.length || 0 }})</v-tab><v-tab value="payments">Thu tiền ({{ detail.payments?.length || 0 }})</v-tab><v-tab v-if="wholeFarm" value="invoices">Hóa đơn</v-tab><v-tab v-if="canCancel" value="cancel">Hủy đơn</v-tab><v-tab v-if="canClose" value="close">Đóng đơn</v-tab></v-tabs>
      <section v-if="detailTab === 'items'" class="sheet-items"><div class="table-wrap"><Pagination :items="detail.items || []" v-slot="{ rows: pageRows }">
       <table class="sheet-lines"><thead><tr><th>Lô / bể</th><th>Đặt (con)</th><th>Đã giao</th><th>Đơn giá</th><th v-if="!detailVat">VAT</th><th>Thành tiền</th></tr></thead><tbody><tr v-for="item in pageRows" :key="item.id">
        <td data-label="Lô / bể"><strong>{{ item.batch?.batchCode }}</strong><small>{{ item.batch?.tank?.name }}</small></td>
        <td data-label="Đặt (con)">{{ quantity(item.quantity) }}</td>
        <td data-label="Đã giao">{{ quantity(item.deliveredQuantity) }}</td>
        <td data-label="Đơn giá">{{ money(item.unitPrice) }}</td>
        <td v-if="!detailVat" data-label="VAT">{{ vatLabel(item.vatRate) }}</td>
        <td data-label="Thành tiền">{{ money(lineValue(detail, item)) }}</td></tr></tbody></table>
</Pagination></div>
      </section>
      <section v-if="detailTab === 'items'" class="sheet-totals">
       <div>
        <div class="sheet-pair">Đã thu <b>{{ money(detail.paidAmount) }}</b></div>
        <div v-if="Number(detail.refundedAmount) > 0" class="sheet-pair">Đã hoàn lại khách <b>{{ money(detail.refundedAmount) }}</b></div>
        <div class="sheet-pair">Còn phải thu <b :class="{ 'amount-due': Number(detail.outstandingAmount) > 0 }">{{ money(detail.outstandingAmount) }}</b></div>
       </div>
       <div>
        <template v-if="detailVat">
         <div class="sheet-pair">Trước thuế <b>{{ money(detailVat.net) }}</b></div>
         <div class="sheet-pair">VAT ({{ vatLabel(detail.vatRate) }}) <b>{{ money(detailVat.tax) }}</b></div>
        </template>
        <div class="sheet-pair sheet-total">Tổng thanh toán <b>{{ money(detail.totalAmount) }}</b></div>
       </div>
      </section>
      <div v-else-if="detailTab !== 'invoices'" class="sheet-balance">
       <span>Giá trị đơn <b>{{ money(detail.totalAmount) }}</b></span>
       <span>Đã thu <b>{{ money(detail.paidAmount) }}</b></span>
       <span>Còn phải thu <b>{{ money(detail.outstandingAmount) }}</b></span>
       <span v-if="Number(detail.refundedAmount) > 0">Đã hoàn <b>{{ money(detail.refundedAmount) }}</b></span>
      </div>
      <section v-if="detailTab === 'items' && detail.status === 'draft'">
       <p class="muted mt-4">Đơn nháp chưa giữ lượng giống. Xác nhận đơn để kiểm tra và giữ lượng.</p>
       <div class="actions mt-5"><v-btn v-if="detail.status === 'draft' && canView" variant="outlined" :disabled="saving" @click="editDraft">Sửa nháp</v-btn><v-btn v-if="detail.status === 'draft' && wholeFarm" color="primary" :loading="saving" @click="changeStatus('confirm')">Xác nhận và giữ lượng</v-btn></div></section>
      <OrderInvoicePdf v-else-if="detailTab === 'invoices' && wholeFarm" :key="detail.id" :order="detail" />
      <section v-else-if="detailTab === 'deliveries'" class="detail-tab-content"><div class="delivery-summary"><span>{{ deliveryName(detail) }}</span><strong>{{ progressText(detail) }}</strong></div><v-progress-linear :model-value="deliveryPercent(detail)" color="primary" rounded height="5" class="mb-5" aria-label="Tiến độ giao đơn" /><v-form v-if="canDeliver" class="transaction" @submit.prevent="singleFlight(transact, 'deliveries')"><h3>Ghi nhận giao giống</h3><p class="muted mb-4">Nhập số con thực giao của từng lô trong đợt này.</p><template v-for="item in detail.items" :key="item.id"><v-text-field v-if="item.quantity > item.deliveredQuantity" v-model="deliveryRows[item.id]" :label="`${item.batch?.batchCode || 'Lô'} · Còn ${item.quantity - item.deliveredQuantity} con`" inputmode="numeric" :disabled="saving" /></template><v-textarea v-model="deliveryNotes" label="Ghi chú giao hàng" rows="2" maxlength="4000" :disabled="saving" /><v-btn color="primary" type="submit" :loading="saving">Ghi nhận giao hàng</v-btn></v-form><h3 class="history-heading">Lịch sử giao hàng</h3><p v-if="!detail.deliveries?.length" class="muted">Chưa có lần giao.</p><Pagination :items="detail.deliveries || []" v-slot="{ rows: pageRows }">
<article v-for="delivery in pageRows" :key="delivery.id" class="history"><div class="history-icon"><v-icon icon="mdi-truck-delivery-outline" size="20" /></div><div><strong>{{ date(delivery.createdAt) }}</strong><small>{{ delivery.creator?.displayName || delivery.creator?.email || delivery.createdBy }}</small><p v-for="item in delivery.items" :key="item.id">{{ detail.items.find(i => i.id === item.orderItemId)?.batch?.batchCode || item.orderItemId }}: {{ quantity(item.quantity) }} con</p><p class="notes">{{ delivery.notes }}</p></div></article>
</Pagination></section>
      <section v-else-if="detailTab === 'payments'" class="detail-tab-content"><v-form v-if="canPay" class="transaction" @submit.prevent="singleFlight(transact, 'payments')"><h3>Ghi nhận thu tiền</h3><div class="form-grid mt-5"><v-text-field v-model="payment.amount" label="Số tiền (đ) *" inputmode="decimal" :disabled="saving" /><v-select v-model="payment.method" label="Hình thức" :items="[{title:'Tiền mặt',value:'cash'},{title:'Chuyển khoản',value:'bank_transfer'}]" :disabled="saving" /></div><v-textarea v-model="paymentNotes" label="Ghi chú thu tiền" rows="2" maxlength="4000" :disabled="saving" /><v-btn color="primary" type="submit" :loading="saving">Ghi nhận thu tiền</v-btn></v-form><p v-else-if="!wholeFarm" class="muted">Chỉ chủ trại hoặc quản lý trại được ghi nhận khoản thu.</p><h3 class="history-heading">Lịch sử thu tiền</h3><p v-if="!detail.payments?.length" class="muted">Chưa có khoản thu.</p><Pagination :items="detail.payments || []" v-slot="{ rows: pageRows }">
<article v-for="receipt in pageRows" :key="receipt.id" class="history"><div class="history-icon"><v-icon icon="mdi-cash-check" size="20" /></div><div><strong class="green">{{ money(receipt.amount) }} · {{ receipt.method === 'cash' ? 'Tiền mặt' : 'Chuyển khoản' }}</strong><small>{{ date(receipt.createdAt) }} · {{ receipt.creator?.displayName || receipt.creator?.email || receipt.createdBy }}</small><p class="notes">{{ receipt.notes }}</p></div></article>
</Pagination></section>
      <section v-else-if="detailTab === 'close' && canClose" class="detail-tab-content"><v-alert type="warning" variant="tonal" class="mb-5">Dùng khi phần còn lại của đơn không giao được. Đơn sẽ <strong>thu nhỏ về số đã giao</strong>, phần chưa giao được trả về lô. Phần đã giao và đã thu không đổi. Không hoàn tác được.</v-alert>
        <div class="table-wrap"><v-table class="mobile-records"><thead><tr><th>Lô</th><th>Đặt (con)</th><th>Đã giao</th><th>Bỏ (con)</th><th>Giá trị bỏ</th></tr></thead><tbody><tr v-for="row in closePreview.rows" :key="row.id"><td data-label="Lô">{{ row.lot }}</td><td data-label="Đặt">{{ row.ordered }}</td><td data-label="Đã giao">{{ row.delivered }}</td><td data-label="Bỏ"><strong>{{ row.dropped }}</strong></td><td data-label="Giá trị bỏ">{{ money(row.droppedValue.toFixed(2)) }}</td></tr></tbody></v-table></div>
        <p class="mt-4">Tổng đơn: <s>{{ money(detail.totalAmount) }}</s> → <strong>{{ money(closePreview.newTotal.toFixed(2)) }}</strong></p>
        <v-alert v-if="closePreview.surplus > 0" type="info" variant="tonal" class="my-4">Đơn đã thu {{ money(detail.paidAmount) }}, vượt giá trị đã giao. Đóng đơn nghĩa là hoàn lại <strong>{{ money(closePreview.surplus.toFixed(2)) }}</strong> cho khách. Hãy ghi cách hoàn (tiền mặt hoặc chuyển khoản, số tham chiếu) vào lý do.</v-alert>
        <v-checkbox v-if="closePreview.surplus > 0" v-model="refundConfirmed" :label="`Tôi xác nhận sẽ hoàn lại ${money(closePreview.surplus.toFixed(2))} cho khách`" :disabled="saving" hide-details class="mb-3" />
        <v-textarea v-model="reason" label="Lý do đóng đơn *" maxlength="4000" rows="3" :disabled="saving" /><v-btn color="error" variant="outlined" :disabled="saving" @click="changeStatus('close')">Đóng đơn</v-btn></section>
      <section v-else-if="detailTab === 'cancel' && canCancel" class="detail-tab-content"><v-alert type="warning" variant="tonal" class="mb-5">Chỉ hủy đơn chưa giao giống. Hủy đơn sẽ giải phóng lượng giống đã giữ.</v-alert><v-alert v-if="Number(detail.paidAmount) > 0" type="info" variant="tonal" class="mb-5">Đơn đã thu {{ money(detail.paidAmount) }}. Hủy đơn nghĩa là hoàn lại toàn bộ số tiền này cho khách. Hãy ghi cách hoàn (tiền mặt hoặc chuyển khoản, số tham chiếu) vào lý do hủy.</v-alert><v-checkbox v-if="Number(detail.paidAmount) > 0" v-model="refundConfirmed" :label="`Tôi xác nhận sẽ hoàn lại ${money(detail.paidAmount)} cho khách`" :disabled="saving" hide-details class="mb-3" /><v-textarea v-model="reason" label="Lý do hủy *" maxlength="4000" rows="3" :disabled="saving" /><v-btn color="error" variant="outlined" :disabled="saving" @click="changeStatus('cancel')">Hủy đơn bán giống</v-btn></section>
     </template>
     </div>
   </v-card></v-dialog>
  </section>
</template>
<style scoped>
.order-sheet {
  --rule: #dce8e5;
  --ink: #173e39;
  color: var(--ink);
  font-size: 14px;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.sheet-head, .sheet-tags, .sheet-pair, .sheet-balance {
  display: flex;
  align-items: center;
  gap: 10px;
}
.sheet-head {
  padding: 16px 22px;
  border-bottom: 1px solid var(--rule);
  flex: none;
}
.sheet-head > .v-icon {
  width: 42px;
  height: 42px;
  background: #e4f6f1;
  border-radius: 12px;
}
.sheet-head h2 { margin: 0; font-size: 19px; line-height: 1.35; }
.sheet-head small { color: #617c78; font-size: 12px; }
.sheet-tags { margin-left: auto; flex-wrap: wrap; gap: 6px; }
.sheet-head .v-btn:last-child { margin-left: auto; }
.sheet-tags + .v-btn:last-child { margin-left: 0; }
.sheet-body { padding: 18px 24px 22px; overflow: auto; }
.sheet-overview, .sheet-totals {
  display: grid;
  grid-template-columns: 1.2fr 1fr;
  gap: 8%;
  align-items: center;
}
.sheet-overview section { display: grid; gap: 5px; min-width: 0; }
.sheet-overview strong { font-size: 17px; }
.sheet-overview .v-icon { color: #56847d; font-size: 16px; margin-right: 4px; }
.sheet-overview .v-progress-linear { margin: 5px 0; }
.sheet-meta {
  display: grid;
  gap: 4px;
  color: #627975;
  font-size: 13px;
  margin: 8px 0;
}
.order-sheet .detail-tabs { margin: 0 0 14px; border-bottom: 1px solid var(--rule); }
.sheet-lines { border-collapse: collapse; width: 100%; }
.sheet-lines th, .sheet-lines td {
  text-align: right;
  padding: 10px 14px;
  border-bottom: 1px solid var(--rule);
}
.sheet-lines th { background: #f2f7f6; color: #476560; font-size: 13px; }
.sheet-lines :is(td, th):first-child { text-align: left; }
.sheet-lines small { display: block; font-size: 12px; color: #627975; }
.sheet-lines td:last-child { font-weight: 700; }
.sheet-totals, .sheet-balance {
  background: #eff9f6;
  padding: 14px 18px;
  border-radius: 12px;
  margin-top: 14px;
  color: #476560;
}
.sheet-totals { grid-template-columns: 1fr 1.1fr; align-items: start; }
.sheet-pair, .sheet-balance { justify-content: space-between; }
.sheet-balance { flex-wrap: wrap; margin: 0 0 14px; }
.sheet-pair b { text-align: right; color: var(--ink); }
.sheet-pair + .sheet-pair { margin-top: 6px; }
.sheet-total { border-top: 1px solid #c9e4de; padding-top: 7px; font-weight: 600; }
.sheet-total b { color: #007c6c; font-size: 18px; }
.sheet-pair .amount-due { color: #aa5000; }
@media (max-width: 740px) {
  .sheet-head { flex-wrap: wrap; padding: 12px 14px; gap: 6px; }
  .sheet-head > div:first-of-type { flex: 1; min-width: 0; }
  .sheet-head > .v-icon { display: none; }
  .sheet-head h2 { font-size: 17px; }
  .sheet-tags { order: 3; width: 100%; }
  .sheet-body { padding: 14px; }
  .sheet-overview, .sheet-totals { grid-template-columns: 1fr; gap: 12px; }
  .sheet-totals { padding: 12px; }
  .sheet-lines, .sheet-lines tbody { display: block; }
  .sheet-lines thead { display: none; }
  .sheet-lines tr { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; border-bottom: 1px solid var(--rule); padding: 10px 0; }
  .sheet-lines td { padding: 0; border: 0; }
  .sheet-lines td:first-child, .sheet-lines td:nth-child(even) { text-align: left; }
  .sheet-lines td:first-child { grid-column: 1/-1; display: flex; justify-content: space-between; }
  .sheet-lines td:not(:first-child)::before { content: attr(data-label); display: block; font-size: 12px; font-weight: 400; color: #627975; }
  .sheet-lines td:last-child { grid-column: 2; text-align: right; }
}

.page-overview{border:1px solid #dfe8e2;border-radius:12px;background:white;overflow:hidden}.overview-caption{padding:12px 22px;border-bottom:1px solid #e5ece3;color:#6d8373;font-size:9px;letter-spacing:1px;font-weight:700}.overview-caption span{float:right;letter-spacing:0;font-weight:400;font-size:10px}.overview-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr))}.overview-grid>div{padding:20px 24px}.overview-grid>div+div{border-left:1px solid #e5ece3}.overview-grid small,.overview-grid span{display:block;font-size:11px;line-height:1.7;color:#74897a}.overview-grid strong{display:block;font-size:28px;line-height:1.3;margin:8px 0;color:#183f35}.overview-grid span{font-size:10px}.overview-highlight{background:#edf5ee}.sales-page{display:grid;gap:24px;color:#193e35;min-width:0}.page-heading{display:flex;align-items:center;justify-content:space-between;gap:24px}.eyebrow{display:block;font-size:10px;line-height:1.5;font-weight:750;letter-spacing:1.8px;color:#087f6e;margin-bottom:8px}h1{font-size:30px;font-weight:700;letter-spacing:-.7px;line-height:1.25}h2{font-size:20px;line-height:1.4}h3{font-size:16px}.page-heading p{font-size:13px;line-height:1.7;color:#6a7e74;margin:10px 0 0}.list-card{border:1px solid #dfe8e2;border-radius:12px!important;overflow:hidden}.panel-heading{display:flex;justify-content:space-between;align-items:center;padding:18px 22px 4px;gap:16px}.panel-heading h2{font-size:15px;font-weight:700;display:flex;align-items:center;gap:10px}.count{font-size:11px;padding:2px 7px;border-radius:5px;background:#edf3ef;color:#688075}.status-tabs{padding:0 20px;border-bottom:1px solid #e4ece6}.status-tabs :deep(.v-tab){font-size:12px;text-transform:none;letter-spacing:0;min-width:0;padding:0 14px}.list-toolbar{padding:18px 22px;display:flex;align-items:center;justify-content:space-between;gap:20px;border-bottom:1px solid #e4ece6;background:#fff}.list-toolbar>.v-input{max-width:440px}.due-filter{flex-shrink:0;margin-right:auto;font-size:12px!important}.list-toolbar :deep(.v-field){font-size:13px;background:#f7f9f6}.toolbar-caption{font-size:11px;color:#788b80}.table-wrap{overflow-x:auto;max-width:100%}.sales-table{font-size:12px!important}.sales-table :deep(td){padding:20px!important;vertical-align:middle!important;border-bottom-color:#edf1ec!important;white-space:nowrap}.sales-table :deep(tr:last-child td){border-bottom:0!important}.sales-table :deep(tbody tr:hover){background:#f8fbf8}.sales-table :deep(.v-chip){font-size:10px;font-weight:650;height:23px}.sales-table strong{font-size:12px;line-height:1.5}.sales-table small,.operation-dialog td small{display:block;color:#72887c;font-size:10px;line-height:1.7;margin-top:5px}.sales-table .customer-name{font-size:11px;color:#486457}.sales-table .address{max-width:350px;min-width:180px;white-space:normal!important;overflow-wrap:anywhere;line-height:1.8}.order-code,.green{color:#087f6e}.person{display:flex;align-items:center;gap:10px;max-width:220px;white-space:normal;overflow-wrap:anywhere}.initials{width:36px;height:36px;border-radius:11px;background:#edf3e9;color:#53775c;font-size:12px;font-weight:700;display:grid;place-items:center;flex-shrink:0}.initials.small{width:28px;height:28px;border-radius:50%;font-size:9px}.delivery-progress{max-width:110px;margin-top:9px}.amount-due{color:#a66616!important}.empty{padding:48px 24px;text-align:center;color:#75867c}.empty .v-icon{color:#8ea89a;margin-bottom:15px}.empty h3{color:#365b4c;margin-bottom:10px;font-size:15px}.empty p,.footnote{font-size:12px;color:#7b8d82;line-height:1.7}.footnote{display:flex;gap:8px;align-items:flex-start;margin:0}.operation-dialog{border-radius:15px!important;color:#193e35}.dialog-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:20px;padding:24px 28px;border-bottom:1px solid #e0e9e2;flex-shrink:0}.dialog-heading .eyebrow{margin-bottom:5px}.dialog-heading p{font-size:12px;color:#71877b;margin:8px 0 0}.dialog-heading>.v-btn{margin:-6px -12px 0 0;flex-shrink:0}.operation-dialog :deep(.v-card-text){padding:26px 28px!important;min-height:0}.operation-dialog :deep(.v-field){font-size:13px}.operation-dialog :deep(.v-label){font-size:13px}.dialog-actions{padding:16px 28px!important;border-top:1px solid #e0e9e2;justify-content:flex-end;gap:10px;flex-shrink:0;background:#fff}.wizard-steps{list-style:none;display:flex;gap:20px;margin:0 0 30px;padding:0}.wizard-steps li{display:flex;align-items:center;gap:9px;font-size:12px;color:#8a9a90;flex:1}.wizard-steps li:not(:last-child):after{content:'';height:1px;flex:1;background:#e0e9db;margin-left:8px}.wizard-steps li span{width:28px;height:28px;display:grid;place-items:center;background:#f0f4ed;border:1px solid #dfe7d8;border-radius:50%;font-size:11px;flex-shrink:0}.wizard-steps li.active{color:#087f6e;font-weight:700}.wizard-steps li.active span,.wizard-steps li.done span{background:#087f6e;border-color:#087f6e;color:#fff}.form-section-title{font-size:17px;margin-bottom:24px}.form-grid{display:grid;grid-template-columns:1fr 1fr;gap:18px}.draft-item{border:1px solid #dfe8df;border-radius:10px;padding:18px;margin-bottom:18px}.draft-item-heading{display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;font-size:13px}.line-total{border-top:1px solid #e5ece1;padding-top:12px;display:flex;justify-content:space-between;font-size:12px;color:#6c8271}.line-total strong{color:#193e35}.review-grid,.detail-groups dl{display:grid;gap:20px}.review-grid{grid-template-columns:1fr 1fr;margin:0 0 26px}.review-grid dt,.detail-groups dt{font-size:11px;color:#7b8b7e}.review-grid dd,.detail-groups dd{font-size:13px;font-weight:550;line-height:1.8;margin:5px 0 0;overflow-wrap:anywhere}.review-total{margin-top:20px;padding:20px;background:#f2f6ec;border-radius:8px;display:flex;justify-content:space-between;align-items:center;gap:15px;font-size:14px}.review-total strong{font-size:21px}.detail-badges{display:flex;gap:8px;flex-wrap:wrap}.detail-groups{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px;margin-top:24px}.detail-groups section{padding:20px;border:1px solid #dfe8df;border-radius:10px}.detail-groups h3{font-size:14px;margin-bottom:20px}.financial-summary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:15px;background:#f3f7ee;border:1px solid #e0e8d9;border-radius:10px;margin:24px 0}.financial-summary>div{padding:20px;overflow-wrap:anywhere}.financial-summary small{font-size:11px;color:#6e8371;display:block}.financial-summary strong{font-size:18px;display:block;margin-top:9px}.detail-tabs{border-bottom:1px solid #dfe8df}.detail-tabs :deep(.v-tab){font-size:12px;text-transform:none;letter-spacing:0}.detail-tab-content{padding-top:24px}.detail-tab-content :deep(td){font-size:12px!important;white-space:nowrap}.muted{font-size:12px;color:#708575;line-height:1.8}.transaction{padding:22px;border:1px solid #dfe8df;border-radius:10px;background:#fafcf8;margin-bottom:26px}.transaction h3{font-size:15px;margin-bottom:12px}.history-heading{font-size:15px;margin:26px 0 16px}.history{display:flex;gap:14px;border:1px solid #e3ebe1;border-radius:9px;padding:18px;margin-top:12px;font-size:12px;line-height:1.8}.history small{display:block;color:#7a8e7e;margin-top:5px;font-size:11px}.history p{margin:6px 0 0}.history-icon{color:#087f6e;background:#eef5eb;display:grid;place-items:center;width:36px;height:36px;border-radius:8px;flex-shrink:0}.delivery-summary{display:flex;justify-content:space-between;gap:20px;line-height:1.8;font-size:13px;margin-bottom:12px}.actions{display:flex;justify-content:flex-end;gap:12px;flex-wrap:wrap}.notes{white-space:pre-wrap;overflow-wrap:anywhere}.sr-only{position:absolute;width:1px;height:1px;padding:0;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
@media(max-width:900px){.toolbar-caption{display:none}.financial-summary strong{font-size:15px}.financial-summary>div{padding:16px}.sales-table :deep(td){padding:16px!important}}
@media(max-width:600px){.overview-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.overview-grid>div{padding:18px}.overview-grid>div:nth-child(3){border-left:0}.overview-grid>div:nth-child(n+3){border-top:1px solid #e5ece3}.overview-caption{padding:12px 16px}.overview-caption span{float:none;display:block;margin-top:4px}.sales-page{gap:20px}.page-heading{align-items:flex-start;flex-direction:column;gap:18px}h1{font-size:26px}.page-heading p{font-size:12px}.page-heading>.v-btn{align-self:flex-end}.panel-heading{padding:16px 16px 4px}.list-toolbar{padding:16px}.list-toolbar>.v-input{max-width:100%}.status-tabs{padding:0 6px}.dialog-heading{padding:20px!important}.operation-dialog :deep(.v-card-text){padding:20px!important}.dialog-actions{padding:14px 20px!important}.dialog-heading h2{font-size:18px}.detail-groups{grid-template-columns:1fr}.financial-summary{grid-template-columns:1fr;gap:0}.financial-summary>div{display:flex;align-items:center;justify-content:space-between;gap:15px;padding:14px 16px}.financial-summary>div+div{border-top:1px solid #e0e8d9}.financial-summary strong{margin:0;font-size:15px}.transaction{padding:16px}.detail-groups{gap:16px}.detail-groups section{padding:16px}.sales-table .address{max-width:250px}}

.sale-editor {
  --sale-line: rgba(var(--v-theme-on-surface), 0.12);
  --sale-tint: rgba(var(--v-theme-primary), 0.07);
  --sale-muted: rgba(var(--v-theme-on-surface), 0.67);
}

.sale-editor-header,
.sale-editor-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.sale-editor-header {
  padding: 16px 24px;
  flex-shrink: 0;
}

.sale-editor-header h2 {
  margin: 0;
  font-size: 1.25rem;
  font-weight: 700;
}

.sale-steps {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  flex-shrink: 0;
  gap: 4px;
  margin: 0 24px;
  padding: 4px;
  list-style: none;
  border: 1px solid var(--sale-line);
  border-radius: 12px;
  background: var(--sale-tint);
}

.sale-steps li {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 8px 4px;
  border-radius: 8px;
  color: var(--sale-muted);
  font-size: 0.85rem;
  font-weight: 600;
}

.sale-step-number {
  display: grid;
  width: 23px;
  height: 23px;
  flex-shrink: 0;
  place-items: center;
  border-radius: 50%;
  background: rgb(var(--v-theme-surface));
  font-size: 0.73rem;
}

.sale-steps .sale-step-current {
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-primary));
}

.sale-step-current .sale-step-number {
  background: rgb(var(--v-theme-primary));
  color: rgb(var(--v-theme-on-primary));
}

.sale-step-done .sale-step-number {
  color: rgb(var(--v-theme-primary));
}

.operation-dialog.sale-editor > .sale-editor-body {
  padding: 20px 24px 24px !important;
}

.sale-customer-fields {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
  gap: 16px;
  margin-top: 22px;
  padding-top: 22px;
  border-top: 1px solid var(--sale-line);
}

.sale-draft-note {
  display: flex;
  align-items: center;
  gap: 6px;
  overflow-wrap: anywhere;
}

.sale-line-sheet {
  border: 1px solid var(--sale-line);
  border-radius: 12px;
}

.sale-line-sheet :deep(table) {
  min-width: 610px;
}

.sale-line-sheet :deep(:is(th, td)) {
  border-right: 1px solid var(--sale-line);
  border-bottom: 1px solid var(--sale-line);
}

.sale-line-sheet :deep(tr > :last-child) {
  border-right: 0;
}

.sale-line-sheet :deep(tbody tr:last-child > *) {
  border-bottom: 0;
}

.sale-line-sheet :deep(th) {
  background-color: rgb(var(--v-theme-surface));
  box-shadow: inset 0 0 0 999px var(--sale-tint);
  font-weight: 650;
  white-space: nowrap;
}

.sale-line-sheet :deep(tbody td) {
  padding: 0;
}

.sale-line-sheet :deep(.sale-sheet-index),
.sale-line-sheet :deep(.sale-sheet-action) {
  width: 42px;
  padding: 0 6px;
  text-align: center;
}

.order-vat { display:grid; gap:10px; max-width:420px; margin:16px 0 0 auto; padding:16px; background:#f1f8f6; border-radius:12px; font-size:14px; }
.order-vat>div { display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap }
.order-vat .v-input {max-width:175px;background:white}
.order-vat small {color:#4d6966}
.sale-vat-summary { display:flex; justify-content:flex-end; gap:8px 24px; flex-wrap:wrap; margin-top:16px; font-size:14px; }
.sale-sheet-vat { width: 100px; min-width: 96px; }
.sale-sheet-batch {
  width: 30%;
  min-width: 210px;
}

.sale-sheet-value {
  width: 14%;
  min-width: 90px;
}

.sale-line-sheet :deep(.sale-sheet-number) {
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.sale-line-sheet :deep(.sale-sheet-total) {
  padding-inline: 14px;
  white-space: nowrap;
}

.sale-line-sheet td:not(.sale-sheet-action):focus-within {
  background-color: rgba(var(--v-theme-primary), 0.12);
}

.sale-sheet-input {
  display: block;
  width: 100%;
  min-height: 40px;
  margin: 0;
  padding: 0 12px;
  background: transparent;
  border: 0;
  border-radius: 0;
  outline: none;
  box-shadow: none;
}

.sale-sheet-lookup {
  padding-inline: 10px;
}

.sale-sheet-lookup :deep(.v-field) {
  background: transparent !important;
  border-radius: 0;
  box-shadow: none;
}

.sale-sheet-lookup :deep(.v-field__append-inner) {
  display: none;
}

.sale-add-line {
  margin-top: 8px;
}

:global(.sale-batch-options .v-list-item) {
  min-height: 48px;
  padding-inline: 12px;
}

:global(.sale-batch-options .v-list-item-title) {
  font-size: 0.86rem;
  font-weight: 650;
}

:global(.sale-batch-options .v-list-item-subtitle) {
  font-size: 0.76rem;
}

.sale-batch-available {
  margin-inline-start: 12px;
  padding: 3px 8px;
  border-radius: 5px;
  background: rgba(var(--v-theme-primary), 0.09);
  color: rgb(var(--v-theme-primary));
  font-size: 0.75rem;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.sale-footer-total {
  display: grid;
  gap: 3px;
}

.sale-footer-total span,
.sale-review-summary dt {
  color: var(--sale-muted);
  font-size: 0.75rem;
}

.sale-review-summary {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  padding: 14px;
  margin: 0 0 14px;
  border: 1px solid var(--sale-line);
  border-radius: 10px;
  background: var(--sale-tint);
}

.sale-review-summary dd {
  margin: 3px 0 0;
  font-size: 0.88rem;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.sale-review-notes {
  grid-column: 1 / -1;
}

.sale-review-table {
  border: 1px solid var(--sale-line);
  border-radius: 10px;
}

.sale-review-table :deep(th) {
  background: var(--sale-tint);
  font-weight: 650;
}

.sale-review-table :deep(:is(th, td):not(:first-child)) {
  text-align: right;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.sale-draft-note {
  margin: 12px 0 0;
  color: var(--sale-muted);
  font-size: 0.8rem;
}

.sale-editor-footer {
  flex-wrap: wrap;
  flex-shrink: 0;
  border-top: 1px solid var(--sale-line);
  padding: 10px 24px;
}

.sale-footer-buttons {
  display: flex;
  gap: 8px;
  margin-inline-start: auto;
}

.sale-footer-total strong {
  color: rgb(var(--v-theme-primary));
  font-size: 1rem;
  font-variant-numeric: tabular-nums;
}

@media (max-width: 670px) {
  .sale-editor-header, .sale-editor-footer {
    padding-inline: 14px;
  }

  .sale-steps {
    margin-inline: 14px;
  }

  .operation-dialog.sale-editor > .sale-editor-body {
    padding: 16px 14px !important;
  }

  .sale-customer-fields {
    grid-template-columns: 1fr;
  }

  .sale-review-summary {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
