<script setup>
import { computed, ref, watch } from 'vue'
import { date, num, useOperations } from './shared.js'
import logo from '../../assets/login/logo.svg'
import './ops.css'
import './invoice.css'
import invoiceCss from './invoice.css?inline'

const props = defineProps({ order: { type: Object, required: true } })
const { key, admin, error, busy, run } = useOperations()
const deliveries = ref([])
const selectedId = ref(null)
const combined = ref(false)
const receipt = ref(null)

watch([key, () => props.order.id], () => {
  deliveries.value = []
  selectedId.value = null
  combined.value = false
  if (!admin.value) return
  run(async call => {
    const { deliveries: result } = await call('billing/order/' + props.order.id)
    if (!Array.isArray(result) || result.some(delivery => !delivery.document?.totals)) {
      throw new Error('Dữ liệu xuất PDF chưa sẵn sàng. Vui lòng tải lại trang.')
    }
    deliveries.value = result
    selectedId.value = result.at(-1)?.id
  })
}, { immediate: true })

const selectedNumber = computed(() => deliveries.value.findIndex(d => d.id === selectedId.value) + 1)
const included = computed(() => combined.value
  ? deliveries.value
  : deliveries.value.slice(selectedNumber.value - 1, selectedNumber.value))
const details = computed(() => included.value[0]?.document)
const totals = computed(() => {
  return Object.fromEntries(['net', 'tax', 'gross'].map(field => {
    const values = included.value.map(d => d.document.totals[field])
    const total = values.some(value => value == null)
      ? null
      : values.reduce((sum, value) => sum + Math.round(Number(value) * 100), 0) / 100
    return [field, total]
  }))
})
const amount = value => value == null ? '—' : num(value)
const rate = value => value == null ? 'Chưa có' : value === 'KCT' ? 'KCT' : value + '%'

async function printInvoice() {
  // Isolate the receipt from the scrollable order dialog and app navigation.
  const frame = document.createElement('iframe')
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;bottom:0'
  frame.title = 'In hóa đơn'
  document.body.append(frame)
  const doc = frame.contentDocument
  doc.title = (combined.value ? 'Tong-hop-' : `Lan-${selectedNumber.value}-`) + props.order.orderCode
  const style = doc.createElement('style')
  style.textContent = invoiceCss + `
    @page { size: A4; margin: 15mm 14mm; }
    body { margin: 0; }
    .invoice-paper { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
  `
  doc.head.append(style)
  doc.body.append(doc.importNode(receipt.value, true))
  const mark = doc.querySelector('img')
  try {
    await mark.decode()
  } catch {
    mark.remove()
  }
  frame.contentWindow.onafterprint = () => setTimeout(() => frame.remove(), 0)
  frame.contentWindow.print()
  setTimeout(() => frame.remove(), 120000)
}
</script>

<template>
  <section v-if="admin" class="ops invoices">
    <v-progress-linear v-if="busy" indeterminate />
    <v-alert v-if="error" type="error" variant="tonal">{{ error }}</v-alert>
    <p v-if="!busy && !error && !deliveries.length">Chưa có hàng đã giao để xuất PDF.</p>
    <template v-if="details">
      <div class="row">
        <v-btn-toggle v-if="deliveries.length > 1" v-model="combined" mandatory color="primary" variant="tonal" divided>
          <v-btn :value="false">Từng lần giao</v-btn>
          <v-btn :value="true">Tất cả lần giao</v-btn>
        </v-btn-toggle>
        <span v-else>Giao ngày {{ date(included[0].createdAt) }}</span>
      </div>
      <v-select v-if="!combined && deliveries.length > 1" v-model="selectedId" label="Lần giao"
        :items="deliveries.map((d, i) => ({ value: d.id, title: 'Lần ' + (i + 1) + ' · ' + date(d.createdAt) }))"
        hide-details />
      <div ref="receipt" class="invoice-paper">
        <div class="invoice-document-head">
          <div class="invoice-head">
            <div class="invoice-brand">
              <img :src="logo" alt="" width="46" height="46" />
              <strong>Chill<span>Shrimp</span></strong>
            </div>
            <div class="invoice-title">
              <strong>Hóa đơn bán hàng</strong>
              <div v-if="combined">Tổng hợp {{ included.length }} lần giao</div>
              <div v-else>Lần giao {{ selectedNumber }} · {{ date(included[0].createdAt) }}</div>
            </div>
          </div>
          <div class="invoice-ref">Mã đơn hàng <b>{{ details.orderCode }}</b></div>
          <div class="invoice-parties">
            <div>
              <span>Bên bán</span>
              <strong>{{ details.seller }}</strong>
              <div v-if="details.taxId">MST {{ details.taxId }}</div>
              <div v-if="details.address">{{ details.address }}</div>
            </div>
            <div>
              <span>Bên mua</span>
              <strong>{{ details.buyer }}</strong>
              <div v-if="details.buyerAddress">{{ details.buyerAddress }}</div>
            </div>
          </div>
        </div>
        <div class="invoice-caption"><b>Hàng đã giao</b><span>Đơn vị tiền tệ · VND</span></div>
        <div class="scroll">
          <table>
            <thead>
              <tr>
                <th v-if="combined">Lần giao</th>
                <th>Lô giống</th><th>Số con</th><th>Đơn giá</th><th>Thuế suất</th>
                <th>Trước thuế</th><th>VAT</th><th>Thành tiền</th>
              </tr>
            </thead>
            <tbody v-for="(delivery, i) in included" :key="delivery.id">
              <tr v-for="(line, index) in delivery.document.lines" :key="index">
                <td v-if="combined">{{ i + 1 }} · {{ date(delivery.createdAt) }}</td>
                <td>{{ line.batchCode }}</td>
                <td>{{ num(line.quantity) }}</td>
                <td>{{ amount(line.price) }}</td>
                <td>{{ rate(line.rate) }}</td>
                <td>{{ amount(line.net) }}</td>
                <td>{{ amount(line.tax) }}</td>
                <td>{{ amount(line.gross) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="invoice-end">
          <div class="invoice-sums">
            <div>Tiền trước thuế <b>{{ amount(totals.net) }}<template v-if="totals.net != null"> đ</template></b></div>
            <div>VAT <b>{{ amount(totals.tax) }}<template v-if="totals.tax != null"> đ</template></b></div>
            <div>Tổng tiền hàng đã giao <b>{{ amount(totals.gross) }} đ</b></div>
          </div>
          <div class="invoice-note">Bản in từ dữ liệu giao hàng, không thay thế hóa đơn điện tử.</div>
        </div>
      </div>
      <div class="invoice-export">
        <v-btn color="primary" prepend-icon="mdi-file-pdf-box" @click="printInvoice">Xuất hóa đơn</v-btn>
      </div>
    </template>
  </section>
</template>

<style scoped>
.invoices { padding: 12px 0; gap: 8px; }
.invoice-export { display: flex; justify-content: flex-end; }
</style>
