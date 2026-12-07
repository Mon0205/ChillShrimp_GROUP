<script setup>
import AppShell from '../../components/shell/index.vue'
import SectionTabs from '../../components/section-tabs/index.vue'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { loadFarmContext, useFarmContext } from '../../composables/farm-context.js'
import { api } from '../../services/api.js'
import { toDateInput } from '../../utils/datetime.js'
import { defaultRange, periodLabel, PERIODS, rangeProblem } from '../../utils/report-period.js'
import { downloadXlsx } from '../../utils/xlsx.js'

// Cost tab (owner and farm manager only). Material cost = supplies handed out by the warehouse (usage
// transactions, quantity × the unit price recorded then), the same rule as the dashboard. Profit here is
// gross: revenue (delivered) minus material cost. Labour, power and water are not recorded in the system.
const REPORT_ROLES = ['OWNER', 'FARM_MANAGER']
const categoryNames = { feed: 'Thức ăn', medicine: 'Thuốc', chemical: 'Hóa chất', probiotic: 'Chế phẩm sinh học', other: 'Khác' }

const route = useRoute()
const router = useRouter()
const farmContext = useFarmContext()
const contextLoading = ref(true)
const contextError = ref('')
const report = ref(null)
const loading = ref(false)
const error = ref('')
let controller = null

const today = toDateInput()
const period = ref(Object.hasOwn(PERIODS, route.query.period) ? route.query.period : 'month')
const initial = defaultRange(period.value, today)
const from = ref(route.query.from && !rangeProblem(period.value, route.query.from, initial.to) ? route.query.from : initial.from)
const to = ref(route.query.to && !rangeProblem(period.value, initial.from, route.query.to) ? route.query.to : initial.to)

const selectedFarm = computed(() => farmContext.farms.find((farm) => farm.id === farmContext.farmId))
const canView = computed(() => REPORT_ROLES.includes(selectedFarm.value?.role))
const rangeError = computed(() => rangeProblem(period.value, from.value, to.value))
const periodName = computed(() => PERIODS[period.value].toLowerCase())

const money = (value) => `${Number(value || 0).toLocaleString('vi-VN', { maximumFractionDigits: 0 })} đ`
const quantity = (value) => Number(value || 0).toLocaleString('vi-VN', { maximumFractionDigits: 3 })
const percent = (value) => (value === null || value === undefined ? '—' : `${Number(value).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%`)
const categoryName = (value) => categoryNames[value] || value
const tankName = (row) => (row.tank ? `${row.tank.code} · ${row.tank.name}` : 'Không gắn ao/bể')
const label = (key) => periodLabel(key, period.value)
function shortMoney(value) {
  const number = Number(value || 0)
  if (Math.abs(number) >= 1e6) return `${(number / 1e6).toLocaleString('vi-VN', { maximumFractionDigits: Math.abs(number) >= 1e7 ? 0 : 1 })} tr`
  if (Math.abs(number) >= 1e3) return `${(number / 1e3).toLocaleString('vi-VN', { maximumFractionDigits: 0 })} nghìn`
  return number.toLocaleString('vi-VN')
}
// The axis top is the next "round" value above the highest bar.
function niceMax(value) {
  if (value <= 0) return 1
  const power = 10 ** Math.floor(Math.log10(value))
  return [1, 2, 2.5, 5, 10].find((step) => step * power >= value) * power
}
const percentOf = (value, top) => `${(Math.max(0, Number(value || 0)) / top) * 100}%`

const totals = computed(() => {
  const data = report.value
  if (!data) return []
  const profit = Number(data.totals.grossProfit)
  return [
    { label: 'Chi phí vật tư', value: money(data.totals.materialCost), sub: 'Vật tư kho đã cấp, theo ngày cấp', main: true },
    { label: 'Doanh thu', value: money(data.totals.revenue), sub: 'Theo ngày giao hàng' },
    { label: 'Lợi nhuận gộp', value: money(data.totals.grossProfit), sub: 'Doanh thu trừ chi phí vật tư', negative: profit < 0 },
    { label: 'Biên lợi nhuận', value: percent(data.totals.marginPercent), sub: data.totals.marginPercent === null ? 'Chưa có doanh thu' : 'Lợi nhuận gộp / doanh thu' },
  ]
})
const hasData = computed(() => Boolean(report.value) && (Number(report.value.totals.materialCost) > 0 || Number(report.value.totals.revenue) > 0))

const chart = computed(() => {
  const rows = report.value?.byPeriod || []
  if (!rows.length) return null
  const top = niceMax(Math.max(...rows.flatMap((row) => [Number(row.materialCost), Number(row.revenue)])))
  return {
    ticks: [0, top / 2, top].map((value) => ({ value, text: value ? shortMoney(value) : '0', bottom: percentOf(value, top) })),
    groups: rows.map((row) => ({ ...row, short: period.value === 'month' ? `T${Number(row.key.split('-')[1])}` : `${row.key.slice(8)}/${row.key.slice(5, 7)}`, costHeight: percentOf(row.materialCost, top), revenueHeight: percentOf(row.revenue, top) })),
  }
})
const chartLabel = computed(() => (report.value?.byPeriod || []).map((row) => `${periodName.value} ${label(row.key)}: chi phí ${money(row.materialCost)}, doanh thu ${money(row.revenue)}`).join('; '))

function bars(rows, name, value) {
  const top = Math.max(1, ...rows.map((row) => Number(row[value])))
  return rows.filter((row) => Number(row[value]) > 0).map((row) => ({ key: name(row), name: name(row), value: row[value], width: percentOf(row[value], top) }))
}
const categoryBars = computed(() => bars(report.value?.byCategory || [], (row) => categoryName(row.category), 'materialCost'))
const tankBars = computed(() => bars(report.value?.byTank || [], tankName, 'materialCost'))

function syncQuery() {
  const query = { ...route.query, from: from.value, to: to.value }
  if (period.value === 'month') delete query.period
  else query.period = period.value
  router.replace({ query })
}

async function load() {
  controller?.abort()
  error.value = ''
  if (!canView.value || rangeError.value) { report.value = null; return }
  const current = new AbortController()
  controller = current
  loading.value = true
  const params = new URLSearchParams({ from: from.value, to: to.value })
  if (period.value !== 'month') params.set('period', period.value)
  try {
    const result = await api(`/farms/${encodeURIComponent(farmContext.farmId)}/inventory-reports/cost?${params}`, { signal: current.signal })
    if (controller === current) report.value = result.data
  } catch (err) {
    if (controller !== current || err.name === 'AbortError') return
    report.value = null
    error.value = err.message
  } finally {
    if (controller === current) loading.value = false
  }
}

function reload() { syncQuery(); load() }

function exportReport() {
  const data = report.value
  if (!data) return
  const n = Number
  downloadXlsx(`chi-phi-vat-tu_${period.value}_${data.range.from}_${data.range.to}.xlsx`, 'Chi phí vật tư',
    { title: 'BÁO CÁO CHI PHÍ VẬT TƯ', notes: [`${selectedFarm.value?.code || ''} ${selectedFarm.value?.name || ''}`.trim(), `Từ ${label(data.range.from)} đến ${label(data.range.to)}`, 'Chi phí = vật tư kho đã cấp (số lượng × đơn giá lúc cấp). Chưa gồm nhân công, điện, nước.'] },
    { title: `Theo ${periodName.value}`, head: [PERIODS[period.value], 'Chi phí vật tư (đ)', 'Doanh thu (đ)', 'Lợi nhuận gộp (đ)'],
      rows: data.byPeriod.map((r) => [label(r.key), n(r.materialCost), n(r.revenue), n(r.grossProfit)]),
      total: ['Tổng', n(data.totals.materialCost), n(data.totals.revenue), n(data.totals.grossProfit)] },
    { title: 'Theo nhóm vật tư', head: ['Nhóm', 'Chi phí (đ)', 'Tỉ trọng (%)'], rows: data.byCategory.map((r) => [categoryName(r.category), n(r.materialCost), r.sharePercent === null ? '' : n(r.sharePercent)]) },
    { title: 'Theo ao/bể', head: ['Ao/bể', 'Chi phí (đ)', 'Tỉ trọng (%)'], rows: data.byTank.map((r) => [tankName(r), n(r.materialCost), r.sharePercent === null ? '' : n(r.sharePercent)]) },
    { title: 'Theo vật tư', head: ['Vật tư', 'Nhóm', 'Đơn vị', 'Số lượng đã dùng', 'Chi phí (đ)', 'Tỉ trọng (%)'], rows: data.bySupply.map((r) => [r.name, categoryName(r.category), r.unit, n(r.usedQuantity), n(r.materialCost), r.sharePercent === null ? '' : n(r.sharePercent)]) })
}

watch([from, to], reload)
// Changing the period swaps the date inputs, so the range goes back to that period's default.
watch(period, (kind) => {
  report.value = null
  const range = defaultRange(kind, today)
  if (from.value === range.from && to.value === range.to) reload()
  else { from.value = range.from; to.value = range.to } // the watcher above reloads
})
watch(() => farmContext.farmId, () => { if (!contextLoading.value) { report.value = null; reload() } })

onMounted(async () => {
  try { await loadFarmContext() }
  catch (err) { contextError.value = err.message }
  finally { contextLoading.value = false }
  reload()
})
onBeforeUnmount(() => controller?.abort())
</script>

<template>
<AppShell>
  <section class="cost-page">
    <SectionTabs section="business" />

    <v-progress-linear v-if="contextLoading" indeterminate color="primary" rounded />
    <div v-else-if="contextError" class="notice error-notice" role="alert">Không tải được danh sách trại: {{ contextError }}</div>
    <template v-else-if="!canView">
      <h1>Chi phí</h1>
      <v-alert type="info" variant="tonal">Bạn không có quyền xem chi phí của trại này.</v-alert>
    </template>

    <template v-else>
      <header class="page-head">
        <div class="heading">
          <h1>Chi phí vật tư</h1>
          <p>{{ [selectedFarm?.code, selectedFarm?.name, 'Vật tư kho đã cấp, tính theo ngày cấp'].filter(Boolean).join(' · ') }}</p>
        </div>
        <form class="filters" aria-label="Bộ lọc báo cáo chi phí" @submit.prevent>
          <div class="field">
            <label for="cost-period">Xem theo</label>
            <select id="cost-period" v-model="period">
              <option v-for="(name, key) in PERIODS" :key="key" :value="key">{{ name }}</option>
            </select>
          </div>
          <div class="field">
            <label for="cost-from">{{ period === 'month' ? 'Từ tháng' : 'Từ ngày' }}</label>
            <input id="cost-from" v-model.lazy="from" :type="period === 'month' ? 'month' : 'date'" :max="to">
          </div>
          <div class="field">
            <label for="cost-to">{{ period === 'month' ? 'Đến tháng' : 'Đến ngày' }}</label>
            <input id="cost-to" v-model.lazy="to" :type="period === 'month' ? 'month' : 'date'" :min="from">
          </div>
          <v-btn v-if="report" variant="outlined" height="40" class="export-button" @click="exportReport">Xuất Excel</v-btn>
        </form>
      </header>

      <p v-if="rangeError" class="notice warn-notice" role="alert">{{ rangeError }}</p>
      <div v-else-if="error" class="notice error-notice" role="alert"><span>Không tải được báo cáo: {{ error }}</span><v-btn size="small" variant="text" @click="load">Thử lại</v-btn></div>
      <v-progress-linear v-if="loading" indeterminate color="primary" rounded aria-label="Đang tải báo cáo" />
      <div v-if="loading && !report" class="totals" aria-busy="true"><div v-for="n in 4" :key="n" class="total placeholder" /></div>

      <template v-if="report">
        <section class="totals" aria-label="Số tổng trong khoảng">
          <div v-for="item in totals" :key="item.label" class="total" :class="{ main: item.main }">
            <span class="total-label">{{ item.label }}</span>
            <strong :class="{ negative: item.negative }">{{ item.value }}</strong>
            <span class="total-sub">{{ item.sub }}</span>
          </div>
        </section>

        <section v-if="!hasData" class="card empty">
          <h2>Chưa có chi phí hoặc doanh thu trong khoảng này</h2>
          <p>Chưa có vật tư nào được kho cấp và chưa có đơn giao hàng trong khoảng đã chọn.</p>
        </section>

        <template v-else>
          <section class="card" aria-labelledby="by-period">
            <div class="card-head">
              <h2 id="by-period">Chi phí và doanh thu theo {{ periodName }}</h2>
              <div class="legend" aria-hidden="true">
                <span><span class="swatch cost" />Chi phí vật tư</span>
                <span><span class="swatch revenue" />Doanh thu</span>
              </div>
            </div>
            <div class="chart" role="img" :aria-label="`Chi phí và doanh thu theo ${periodName}: ${chartLabel}. Chi tiết ở bảng bên dưới.`">
              <div class="axis" aria-hidden="true"><span v-for="tick in chart.ticks" :key="tick.value" :style="{ bottom: tick.bottom }">{{ tick.text }}</span></div>
              <div class="plot" aria-hidden="true">
                <div v-for="tick in chart.ticks.slice(1)" :key="tick.value" class="gridline" :style="{ bottom: tick.bottom }" />
                <div class="groups">
                  <div v-for="group in chart.groups" :key="group.key" class="group" :title="`${PERIODS[period]} ${label(group.key)}: chi phí ${money(group.materialCost)}, doanh thu ${money(group.revenue)}`">
                    <div class="bar cost" :style="{ height: group.costHeight }" />
                    <div class="bar revenue" :style="{ height: group.revenueHeight }" />
                  </div>
                </div>
              </div>
            </div>
            <div class="periods" aria-hidden="true"><span v-for="group in chart.groups" :key="group.key">{{ group.short }}</span></div>
            <div class="table-wrap">
              <table class="data-table period-table">
                <thead><tr><th scope="col" class="text">{{ PERIODS[period] }}</th><th scope="col">Chi phí vật tư</th><th scope="col">Doanh thu</th><th scope="col">Lợi nhuận gộp</th></tr></thead>
                <tbody>
                  <tr v-for="row in report.byPeriod" :key="row.key">
                    <td class="text">{{ label(row.key) }}</td>
                    <td>{{ money(row.materialCost) }}</td>
                    <td>{{ money(row.revenue) }}</td>
                    <td :class="{ negative: Number(row.grossProfit) < 0 }">{{ money(row.grossProfit) }}</td>
                  </tr>
                  <tr class="total-row">
                    <td class="text">Tổng</td>
                    <td>{{ money(report.totals.materialCost) }}</td>
                    <td>{{ money(report.totals.revenue) }}</td>
                    <td :class="{ negative: Number(report.totals.grossProfit) < 0 }">{{ money(report.totals.grossProfit) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <section class="card" aria-labelledby="by-category">
            <h2 id="by-category">Theo nhóm vật tư</h2>
            <p v-if="!report.byCategory.length" class="note">Chưa có vật tư nào được cấp trong khoảng này.</p>
            <template v-else>
              <div class="rank" role="img" :aria-label="`Chi phí theo nhóm vật tư: ${categoryBars.map((bar) => `${bar.name} ${money(bar.value)}`).join('; ')}`">
                <template v-for="bar in categoryBars" :key="bar.key">
                  <span class="rank-name">{{ bar.name }}</span>
                  <div class="rank-track"><div class="rank-fill" :style="{ width: bar.width }" /></div>
                  <span class="rank-value">{{ shortMoney(bar.value) }}</span>
                </template>
              </div>
              <div class="table-wrap">
                <table class="data-table small-table">
                  <thead><tr><th scope="col" class="text">Nhóm</th><th scope="col">Chi phí</th><th scope="col">Tỉ trọng</th></tr></thead>
                  <tbody><tr v-for="row in report.byCategory" :key="row.category"><td class="text">{{ categoryName(row.category) }}</td><td>{{ money(row.materialCost) }}</td><td>{{ percent(row.sharePercent) }}</td></tr></tbody>
                </table>
              </div>
            </template>
          </section>

          <section class="card" aria-labelledby="by-tank">
            <h2 id="by-tank">Theo ao/bể</h2>
            <p v-if="!report.byTank.length" class="note">Chưa có vật tư nào được cấp trong khoảng này.</p>
            <template v-else>
              <div class="rank" role="img" :aria-label="`Chi phí theo ao/bể: ${tankBars.map((bar) => `${bar.name} ${money(bar.value)}`).join('; ')}`">
                <template v-for="bar in tankBars" :key="bar.key">
                  <span class="rank-name">{{ bar.name }}</span>
                  <div class="rank-track"><div class="rank-fill" :style="{ width: bar.width }" /></div>
                  <span class="rank-value">{{ shortMoney(bar.value) }}</span>
                </template>
              </div>
              <div class="table-wrap">
                <table class="data-table small-table">
                  <thead><tr><th scope="col" class="text">Ao/bể</th><th scope="col">Chi phí</th><th scope="col">Tỉ trọng</th></tr></thead>
                  <tbody><tr v-for="row in report.byTank" :key="row.tank?.id || 'none'"><td class="text">{{ tankName(row) }}</td><td>{{ money(row.materialCost) }}</td><td>{{ percent(row.sharePercent) }}</td></tr></tbody>
                </table>
              </div>
              <p class="note">Vật tư cấp qua yêu cầu có chọn ao/bể, hoặc ghi cho một lô, được tính vào ao/bể đó. Phần còn lại nằm ở dòng “Không gắn ao/bể” để tổng vẫn khớp.</p>
            </template>
          </section>

          <section class="card" aria-labelledby="by-supply">
            <h2 id="by-supply">Theo vật tư</h2>
            <p v-if="!report.bySupply.length" class="note">Chưa có vật tư nào được cấp trong khoảng này.</p>
            <div v-else class="table-wrap">
              <table class="data-table supply-table">
                <thead><tr><th scope="col" class="text">Vật tư</th><th scope="col" class="text">Nhóm</th><th scope="col">Số lượng đã dùng</th><th scope="col">Chi phí</th><th scope="col">Tỉ trọng</th></tr></thead>
                <tbody>
                  <tr v-for="row in report.bySupply" :key="row.supplyId">
                    <td class="text">{{ row.name }}</td>
                    <td class="text">{{ categoryName(row.category) }}</td>
                    <td>{{ quantity(row.usedQuantity) }} {{ row.unit }}</td>
                    <td>{{ money(row.materialCost) }}</td>
                    <td>{{ percent(row.sharePercent) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <p class="note">Đây là chi phí vật tư (thức ăn, thuốc, hóa chất, chế phẩm) mà kho đã cấp, tính theo đơn giá lúc cấp. Nhập kho không tính là chi phí. Hệ thống chưa ghi nhân công, điện, nước nên lợi nhuận ở đây là lợi nhuận gộp.</p>
        </template>
      </template>
    </template>
  </section>
</AppShell>
</template>

<style scoped>
.cost-page { display: flex; flex-direction: column; gap: 22px; color: #1f3a35; }
h1 { margin: 0; color: #134e4a; font-size: 28px; font-weight: 700; }
h2 { margin: 0; color: #134e4a; font-size: 17px; }

.page-head { display: flex; flex-direction: column; align-items: stretch; gap: 16px; }
.heading { display: flex; flex-direction: column; gap: 6px; }
.heading p { margin: 0; color: #5f716d; font-size: 14px; }
.filters { display: flex; align-items: flex-end; gap: 12px; flex-wrap: wrap; }
.export-button { margin-left: auto; }
.field { display: flex; flex-direction: column; gap: 4px; }
.field label { color: #4f6662; font-size: 12px; font-weight: 500; }
.field select, .field input { min-height: 40px; box-sizing: border-box; padding: 0 10px; border: 1px solid #b9c9c4; border-radius: 8px; background: #fff; color: #1f3a35; font: inherit; font-size: 14px; }
.field select { padding: 0 12px; }
.field select:focus-visible, .field input:focus-visible { outline: 2px solid #087f6e; outline-offset: 2px; }

.notice { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 0; padding: 12px 16px; border-radius: 12px; font-size: 13px; }
.error-notice { color: #9b3e3e; background: #fff0ef; }
.warn-notice { color: #7a5200; background: #fff7e3; }

.totals { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 12px; }
.total { display: flex; flex-direction: column; gap: 6px; box-sizing: border-box; padding: 16px 18px; border: 1px solid #dce7e4; border-radius: 14px; background: #fff; }
.total-label { color: #5f716d; font-size: 12px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; }
.total strong { color: #134e4a; font-size: 22px; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.total-sub { color: #5f716d; font-size: 12px; }
.total.main { border-color: #9fd3c8; background: #f0f9f7; }
.total.main strong { color: #087f6e; }
.total.placeholder { min-height: 96px; background: linear-gradient(90deg, #f1f5f4, #e7eeec, #f1f5f4); }
.negative { color: #a33c34 !important; }

.card { display: flex; flex-direction: column; gap: 14px; box-sizing: border-box; min-width: 0; padding: 20px; border: 1px solid #dce7e4; border-radius: 14px; background: #fff; }
.card-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.empty { align-items: center; text-align: center; padding: 36px 20px; }
.empty p { margin: 0; color: #5f716d; font-size: 14px; }
.note { margin: 0; color: #5f716d; font-size: 12px; }

.legend { display: flex; gap: 16px; flex-wrap: wrap; color: #4f6662; font-size: 12px; }
.legend > span { display: flex; align-items: center; gap: 6px; }
.swatch { width: 12px; height: 12px; box-sizing: border-box; border-radius: 3px; }
.swatch.cost, .bar.cost { background: #d98a2b; }
.swatch.revenue, .bar.revenue { background: #087f6e; }
.chart { display: flex; gap: 10px; }
.axis { position: relative; width: 52px; height: 180px; flex-shrink: 0; }
.axis span { position: absolute; right: 0; transform: translateY(50%); color: #5f716d; font-size: 11px; white-space: nowrap; }
.plot { position: relative; flex-grow: 1; min-width: 0; height: 180px; border-bottom: 1px solid #b9c9c4; }
.gridline { position: absolute; left: 0; right: 0; border-top: 1px dashed #e1e9e6; }
.groups { position: absolute; inset: 0; display: flex; align-items: flex-end; gap: 6px; }
.group { flex: 1 1 0; height: 100%; display: flex; justify-content: center; align-items: flex-end; gap: 3px; }
.bar { width: 36%; max-width: 22px; min-height: 1px; box-sizing: border-box; border-radius: 4px 4px 0 0; }
.periods { display: flex; gap: 6px; padding-left: 62px; }
.periods span { flex: 1 1 0; text-align: center; color: #4f6662; font-size: 11px; }

.table-wrap { overflow-x: auto; }
.data-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.period-table { min-width: 560px; }
.supply-table { min-width: 620px; }
.small-table { min-width: 360px; }
.data-table th, .data-table td { padding: 10px 8px; text-align: right; }
.data-table th { color: #5f716d; font-size: 12px; font-weight: 700; border-bottom: 1px solid #dce7e4; }
.data-table td { border-bottom: 1px solid #edf2f0; font-variant-numeric: tabular-nums; }
.data-table .text { text-align: left; }
.data-table .total-row td { border-bottom: 0; color: #134e4a; font-weight: 700; }

.rank { display: grid; grid-template-columns: minmax(150px, 200px) minmax(0, 1fr) 80px; align-items: center; gap: 10px 14px; }
.rank-name { font-size: 13px; font-weight: 500; overflow-wrap: anywhere; }
.rank-track { height: 14px; border-radius: 4px; background: #edf2f0; }
.rank-fill { height: 14px; min-width: 2px; border-radius: 4px; background: #d98a2b; }
.rank-value { color: #4f6662; font-size: 13px; text-align: right; white-space: nowrap; }

@media (max-width: 600px) {
  .filters, .field { width: 100%; }
  .field select, .field input { width: 100%; }
  .rank { grid-template-columns: minmax(0, 1fr) auto; }
  .rank-track { display: none; }
  .axis { width: 44px; }
  .periods { padding-left: 54px; }
  .periods span { font-size: 9px; }
}
</style>
