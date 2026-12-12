<script setup>
import { computed, onUnmounted, ref } from 'vue'
import SearchAutocomplete from '../../components/search/SearchAutocomplete.vue'
import { showToast } from '../../composables/toast.js'
import { api } from '../../services/api.js'
import { fromDateTimeInput, toDateTimeInput } from '../../utils/datetime.js'
import { downloadXlsx } from '../../utils/xlsx.js'

const COLUMNS = [
  { label: 'Tên vật tư', className: 'sheet-supply' },
  { label: 'Số lượng', className: 'sheet-value' },
  { label: 'Đơn giá', className: 'sheet-value' },
  { label: 'Ghi chú', className: 'sheet-notes' },
]
const HEADERS = COLUMNS.map(({ label }) => label)
const formatNumber = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 3 }).format
const props = defineProps({ farmId: { type: String, required: true } })
const emit = defineEmits(['imported', 'create-supply'])
const open = ref(false)
const busy = ref(false)
const tab = ref('manual')
const manualRows = ref([])
const supplyOptions = ref([])
const supplyChoices = computed(() => supplyOptions.value.map((supply) => ({
  ...supply,
  label: supply.name + ' · ' + supply.unit,
})))
const loadingSupplies = ref(false)
const supplyError = ref('')
const MAX_ROWS = 20
let rowId = 0
let supplyRequest = 0
const error = ref('')
const transactionDate = ref('')
const file = ref(null)
const preview = ref(null)
const secondsLeft = ref(0)
const expired = computed(() => preview.value && secondsLeft.value === 0)
const farmUrl = (path) => '/farms/' + encodeURIComponent(props.farmId) + path
const endpoint = computed(() => farmUrl('/inventory-transactions/imports/batch'))
let clock

function resetPreview() {
  clearInterval(clock)
  preview.value = null
  secondsLeft.value = 0
  error.value = ''
}

function newManualRow(supply) {
  return {
    id: ++rowId,
    supplyId: supply?.id ?? null,
    search: '',
    quantity: '',
    unitPrice: supply?.unitPrice ?? '',
    notes: '',
  }
}

function openDialog(supply = null) {
  tab.value = 'manual'
  supplyOptions.value = supply ? [supply] : []
  supplyError.value = ''
  manualRows.value = [newManualRow(supply)]
  loadingSupplies.value = false
  loadSupplyOptions()
  resetPreview()
  file.value = null
  transactionDate.value = toDateTimeInput()
  open.value = true
}

defineExpose({ openDialog })

function openCreateSupply() {
  closeDialog()
  emit('create-supply')
}

function closeDialog() {
  supplyRequest++
  open.value = false
  resetPreview()
}

onUnmounted(() => {
  supplyRequest++
  clearInterval(clock)
})

async function loadSupplyOptions() {
  const request = ++supplyRequest
  loadingSupplies.value = true
  supplyError.value = ''
  try {
    const loadPage = (page) => api(farmUrl('/inventory-supplies?limit=100&page=' + page))
    const { data: first } = await loadPage(1)
    const items = [...first.items]
    for (let page = 2; page <= first.pagination.pageCount && request === supplyRequest; page++) {
      const { data } = await loadPage(page)
      items.push(...data.items)
    }
    if (request === supplyRequest) supplyOptions.value = items
  } catch (err) {
    if (request === supplyRequest) supplyError.value = err.message
  } finally {
    if (request === supplyRequest) loadingSupplies.value = false
  }
}

function switchTab(value) {
  tab.value = value
  error.value = ''
  if (value === 'manual' && !loadingSupplies.value && !supplyOptions.value.length) loadSupplyOptions()
}

function chooseSupply(row, supplyId) {
  row.supplyId = supplyId
  row.search = ''
  row.unitPrice = supplyOptions.value.find((supply) => supply.id === supplyId)?.unitPrice ?? ''
}

function filteredSupplies(row) {
  const query = row.search.trim().toLocaleLowerCase('vi-VN')
  return supplyChoices.value.filter((supply) => (
    supply.id === row.supplyId || (query && supply.label.toLocaleLowerCase('vi-VN').includes(query))
  ))
}

function addManualRow() {
  if (manualRows.value.length < MAX_ROWS) manualRows.value.push(newManualRow())
}

function readTransactionDate() {
  const date = fromDateTimeInput(transactionDate.value)
  if (Number.isNaN(date.getTime())) throw new Error('Thời gian nhập không hợp lệ.')
  return date.toISOString()
}

function finishImport(result) {
  closeDialog()
  showToast('Đã nhập kho ' + result.data.importedCount + ' dòng vật tư.', 'success')
  emit('imported')
}

async function submitManual() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try {
    const date = readTransactionDate()
    const rows = manualRows.value.map(({ supplyId, quantity, unitPrice, notes }, index) => {
      if (!supplyId || String(quantity ?? '').trim() === '' || String(unitPrice ?? '').trim() === '') {
        throw new Error('Dòng ' + (index + 1) + ': Điền vật tư, số lượng và đơn giá.')
      }
      return { supplyId, quantity, unitPrice, notes }
    })
    const result = await api(farmUrl('/inventory-transactions/imports/manual'), {
      method: 'POST',
      body: JSON.stringify({ transactionDate: date, rows }),
    })
    finishImport(result)
  } catch (err) {
    error.value = err.message
  } finally {
    busy.value = false
  }
}

function downloadTemplate() {
  downloadXlsx('mau-nhap-kho.xlsx', 'Nhập kho', {
    head: HEADERS,
    rows: [['Tên vật tư trong kho', 10, 25000, '']],
  })
}

async function selectFile(event) {
  file.value = event.target.files[0] ?? null
  await createPreview()
}

async function createPreview() {
  if (busy.value) return
  resetPreview()
  if (!file.value) return
  if (!/\.xlsx$/i.test(file.value.name) || file.value.size > 1024 * 1024) {
    error.value = 'Chọn file Excel .xlsx có dung lượng tối đa 1 MB.'
    return
  }
  busy.value = true
  try {
    const date = readTransactionDate()
    const { readSheet } = await import('read-excel-file/browser')
    let sheet
    try {
      sheet = await readSheet(file.value)
    } catch {
      throw new Error('Không đọc được file Excel. Kiểm tra file hoặc dùng mẫu tải từ hệ thống.')
    }
    const [header, ...body] = sheet
    if (!header || HEADERS.some((label, index) => header[index] !== label) || header.slice(4).some((cell) => cell != null)) {
      throw new Error('Các cột Excel phải theo đúng thứ tự trong file mẫu.')
    }
    const populated = body.filter((row) => row.some((cell) => cell != null && cell !== ''))
    if (!populated.length || populated.length > MAX_ROWS) throw new Error('File phải có từ 1 đến 20 dòng vật tư.')
    const rows = populated.map(([name, quantity, unitPrice, notes, ...extra], index) => {
      if (extra.some((cell) => cell != null && cell !== '')) {
        throw new Error('Dòng dữ liệu ' + (index + 1) + ' có dữ liệu ngoài các cột trong mẫu.')
      }
      return { name, quantity, unitPrice, notes: notes == null ? null : String(notes) }
    })

    const started = performance.now()
    const result = await api(endpoint.value + '/preview', {
      method: 'POST',
      body: JSON.stringify({ transactionDate: date, rows }),
    })
    if (!open.value) return
    preview.value = result.data
    const end = started + result.data.expiresInMs
    const tick = () => {
      secondsLeft.value = Math.max(0, Math.ceil((end - performance.now()) / 1000))
      if (!secondsLeft.value) clearInterval(clock)
    }
    clock = setInterval(tick, 250)
    tick()
  } catch (err) {
    error.value = err.message
  } finally {
    busy.value = false
  }
}

async function submitExcel() {
  if (busy.value || !preview.value || expired.value) return
  busy.value = true
  error.value = ''
  try {
    const result = await api(endpoint.value, {
      method: 'POST',
      body: JSON.stringify({ sessionId: preview.value.sessionId }),
    })
    finishImport(result)
  } catch (err) {
    if (err.status === 410) {
      clearInterval(clock)
      secondsLeft.value = 0
    } else {
      resetPreview()
      error.value = err.message
    }
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <v-btn color="primary" prepend-icon="mdi-plus" @click="openDialog()">
    Thêm vật tư
  </v-btn>
  <v-dialog :model-value="open" max-width="900" aria-labelledby="stock-import-title" scrollable :persistent="busy" @update:model-value="!$event && closeDialog()">
    <v-card v-if="open" class="import-card">
      <header class="import-dialog-heading">
        <div class="import-heading-title">
          <h2 id="stock-import-title">Nhập kho</h2>
        </div>
        <div class="import-heading-actions">
          <v-btn variant="text" size="small" color="primary" :disabled="busy" @click="openCreateSupply">
            Tạo vật tư mới
          </v-btn>
          <v-btn icon="mdi-close" size="small" variant="text" aria-label="Đóng" :disabled="busy" @click="closeDialog" />
        </div>
      </header>
      <v-card-text class="import-body">
        <div class="import-toolbar">
          <v-tabs class="import-tabs" :model-value="tab" color="primary" density="compact" hide-slider aria-label="Phương thức nhập kho" @update:model-value="switchTab">
            <v-tab id="import-manual-tab" value="manual" :disabled="busy" aria-controls="import-manual-panel">
              <v-icon start icon="mdi-table-edit" />Nhập thủ công
            </v-tab>
            <v-tab id="import-excel-tab" value="excel" :disabled="busy" aria-controls="import-excel-panel">
              <v-icon start icon="mdi-microsoft-excel" />Nhập Excel
            </v-tab>
          </v-tabs>
          <v-text-field
            v-model="transactionDate"
            class="import-date"
            type="datetime-local"
            label="Thời gian nhập (giờ Việt Nam)"
            variant="outlined"
            density="compact"
            hide-details
            :disabled="busy"
            @update:model-value="resetPreview"
          />
        </div>
        <v-alert v-if="error" type="error" variant="tonal" class="mb-4">{{ error }}</v-alert>

        <section v-show="tab === 'excel'" id="import-excel-panel" role="tabpanel" aria-labelledby="import-excel-tab">
          <div class="excel-file-actions">
            <label class="excel-file-picker" :class="{ 'excel-file-picker--busy': busy }">
              <v-icon icon="mdi-file-excel-outline" size="28" />
              <span class="excel-file-copy">
                <strong>{{ file?.name || 'Chọn file Excel' }}</strong>
                <small>{{ busy && !preview ? 'Đang đọc dữ liệu…' : '.xlsx · Tối đa 20 dòng · 1 MB' }}</small>
              </span>
              <span v-if="file" class="excel-choose">Đổi file</span>
              <input type="file" accept=".xlsx" aria-label="Chọn file Excel" :disabled="busy" @change="selectFile" />
            </label>
            <v-btn variant="outlined" color="primary" prepend-icon="mdi-download" @click="downloadTemplate">Tải mẫu Excel</v-btn>
          </div>
          <p class="import-hint">Tên trong file phải khớp với tên vật tư trong kho.</p>
          <template v-if="preview">
            <div class="sheet-heading">
              <h3>Xem trước · {{ preview.rows.length }} dòng</h3>
              <v-chip v-if="!expired" color="primary" variant="tonal" prepend-icon="mdi-timer-outline">
                Còn {{ secondsLeft }} giây
              </v-chip>
            </div>
            <v-alert v-if="expired" class="mb-3" type="warning" variant="tonal">
              Phiên nhập kho đã hết hạn. Hãy tạo bản xem trước mới.
            </v-alert>
            <v-table class="import-table" density="compact">
              <thead>
                <tr>
                  <th scope="col" class="sheet-row-number">#</th>
                  <th v-for="column in COLUMNS" :key="column.label" scope="col" :class="column.className">{{ column.label }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="(row, index) in preview.rows" :key="index">
                  <th scope="row" class="sheet-row-number">{{ index + 1 }}</th>
                  <td>{{ row.name }}</td>
                  <td class="sheet-number">{{ formatNumber(row.quantity) }}</td>
                  <td class="sheet-number">{{ formatNumber(row.unitPrice) }}</td>
                  <td class="preview-notes">{{ row.notes || '—' }}</td>
                </tr>
              </tbody>
            </v-table>
          </template>
        </section>

        <section v-show="tab === 'manual'" id="import-manual-panel" role="tabpanel" aria-labelledby="import-manual-tab">
          <v-alert v-if="supplyError" type="error" variant="tonal" class="mb-3">
            {{ supplyError }}
            <v-btn size="small" variant="text" @click="loadSupplyOptions">Thử lại</v-btn>
          </v-alert>
          <div class="sheet-heading manual-sheet-heading">
            <span class="sheet-row-count">{{ manualRows.length }}/{{ MAX_ROWS }} dòng</span>
            <v-btn size="small" variant="tonal" color="primary" prepend-icon="mdi-plus" :disabled="busy || manualRows.length >= MAX_ROWS" @click="addManualRow">Thêm dòng</v-btn>
          </div>
          <v-table class="import-table manual-table" density="compact">
            <thead>
              <tr>
                <th scope="col" class="sheet-row-number">#</th>
                <th v-for="column in COLUMNS" :key="column.label" scope="col" :class="column.className">{{ column.label }}</th>
                <th scope="col" class="sheet-action"><span class="sr-only">Thao tác</span></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, index) in manualRows" :key="row.id">
                <th scope="row" class="sheet-row-number">{{ index + 1 }}</th>
                <td>
                  <SearchAutocomplete
                    v-model="row.search"
                    class="sheet-picker"
                    :selected="row.supplyId"
                    :items="filteredSupplies(row)"
                    item-title="label"
                    item-value="id"
                    placeholder="Nhập vật tư"
                    :aria-label="'Vật tư dòng ' + (index + 1)"
                    :menu-props="{ contentClass: 'stock-import-suggestions', maxHeight: 224 }"
                    hide-selected
                    hide-no-data
                    :loading="loadingSupplies"
                    :disabled="busy"
                    density="compact"
                    variant="plain"
                    hide-details
                    @update:selected="chooseSupply(row, $event)"
                  />
                </td>
                <td>
                  <input class="sheet-input sheet-number" v-model="row.quantity" inputmode="decimal" type="number" min="0.001" step="0.001" :aria-label="'Số lượng dòng ' + (index + 1)" :disabled="busy" />
                </td>
                <td>
                  <input class="sheet-input sheet-number" v-model="row.unitPrice" inputmode="decimal" type="number" min="0" step="0.01" :aria-label="'Đơn giá dòng ' + (index + 1)" :disabled="busy" />
                </td>
                <td>
                  <input class="sheet-input" type="text" v-model="row.notes" maxlength="4000" :aria-label="'Ghi chú dòng ' + (index + 1)" :disabled="busy" />
                </td>
                <td class="sheet-action">
                  <v-btn icon="mdi-close" size="small" variant="text" :aria-label="'Xóa dòng ' + (index + 1)" :disabled="busy || manualRows.length === 1" @click="manualRows.splice(index, 1)" />
                </td>
              </tr>
            </tbody>
          </v-table>
        </section>
      </v-card-text>
      <v-card-actions class="import-footer">
        <v-btn variant="text" :disabled="busy" @click="closeDialog">Hủy</v-btn>
        <template v-if="tab === 'excel'">
          <v-btn v-if="file && (!preview || expired)" :loading="busy" @click="createPreview">Tạo bản xem trước</v-btn>
          <v-btn v-if="preview" color="primary" variant="flat" :disabled="expired" :loading="busy" @click="submitExcel">Xác nhận nhập</v-btn>
        </template>
        <v-btn v-else color="primary" variant="flat" :loading="busy" @click="submitManual">Xác nhận nhập</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.import-card {
  --import-divider: rgba(var(--v-theme-on-surface), 0.1);
  --import-tint: rgba(var(--v-theme-primary), 0.08);
  min-height: min(580px, calc(100dvh - 48px));
  border-radius: 16px;
}

.import-dialog-heading,
.import-heading-title,
.import-heading-actions,
.import-toolbar,
.sheet-heading,
.excel-file-actions {
  display: flex;
  align-items: center;
  gap: 12px;
}

.import-dialog-heading,
.import-toolbar,
.sheet-heading {
  justify-content: space-between;
  flex-wrap: wrap;
}

.import-dialog-heading {
  flex-shrink: 0;
  padding: 12px 20px;
  border-bottom: 1px solid var(--import-divider);
}

.import-heading-title h2 {
  margin: 0;
  font-size: 1.2rem;
  line-height: 1.4;
  font-weight: 700;
  letter-spacing: -0.025em;
}

.import-heading-actions {
  gap: 4px;
}

.import-card .import-body {
  padding: 16px 20px 18px;
}

.import-toolbar {
  margin-bottom: 16px;
}

.import-tabs {
  flex: 0 1 auto;
  height: 46px;
  padding: 4px;
  border: 1px solid var(--import-divider);
  border-radius: 12px;
  background: var(--import-tint);
}

.import-tabs :deep(.v-tab) {
  min-width: 0;
  padding-inline: 14px;
  border-radius: 8px;
  font-weight: 600;
  letter-spacing: normal;
  text-transform: none;
}

.import-tabs :deep(.v-tab--selected) {
  background: rgb(var(--v-theme-surface));
  box-shadow: 0 1px 4px rgba(var(--v-theme-on-surface), 0.12);
}

.import-date {
  flex: 0 1 290px;
}

.sheet-heading {
  align-items: flex-end;
  margin-bottom: 12px;
}

.sheet-heading h3 {
  margin: 0;
  font-size: 0.94rem;
  line-height: 1.35;
  font-weight: 650;
}

.manual-sheet-heading {
  align-items: center;
  margin-bottom: 8px;
}

.sheet-row-count,
.import-hint,
.excel-file-copy small {
  color: rgba(var(--v-theme-on-surface), 0.68);
  font-size: 0.83rem;
}

.excel-file-actions {
  flex-wrap: wrap;
}

.excel-file-picker {
  position: relative;
  display: flex;
  flex: 1 1 280px;
  min-width: 0;
  min-height: 74px;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  border: 1px dashed rgba(var(--v-theme-primary), 0.48);
  border-radius: 12px;
  background: var(--import-tint);
  color: rgb(var(--v-theme-primary));
  cursor: pointer;
}

.excel-file-picker:focus-within {
  outline: 2px solid rgb(var(--v-theme-primary));
  outline-offset: 2px;
}

.excel-file-picker--busy {
  cursor: progress;
}

.excel-file-picker input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  cursor: inherit;
}

.excel-file-copy {
  flex: 1;
  min-width: 0;
}

.excel-file-copy strong,
.excel-file-copy small {
  display: block;
  overflow-wrap: anywhere;
}

.excel-choose {
  font-size: 0.875rem;
  font-weight: 600;
  white-space: nowrap;
}

.import-hint {
  margin: 8px 0 20px;
}

.import-footer {
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 20px;
  border-top: 1px solid var(--import-divider);
}

@media (max-width: 600px) {
  .import-dialog-heading,
  .import-card .import-body,
  .import-footer {
    padding-inline: 16px;
  }

  .import-tabs,
  .import-date {
    flex: 1 1 100%;
  }

  .import-tabs :deep(.v-tab) {
    flex: 1;
    padding-inline: 8px;
  }
}

.import-table {
  --sheet-line: rgba(var(--v-theme-on-surface), 0.13);
  --sheet-header: rgba(var(--v-theme-primary), 0.06);
  border: 1px solid var(--sheet-line);
  border-radius: 12px;
}

.import-table :deep(table) {
  min-width: 625px;
}

.import-table :deep(th),
.import-table :deep(td) {
  border-right: 1px solid var(--sheet-line);
  border-bottom: 1px solid var(--sheet-line);
}

.import-table :deep(tr > :last-child) {
  border-right: 0;
}

.import-table :deep(tbody tr:last-child > *) {
  border-bottom: 0;
}

.import-table :deep(th) {
  background-color: rgb(var(--v-theme-surface));
  box-shadow: inset 0 0 0 999px var(--sheet-header);
  color: rgb(var(--v-theme-on-surface));
  font-weight: 600;
  white-space: nowrap;
}

.import-table :deep(.sheet-row-number) {
  width: 40px;
  padding: 0 8px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.import-table :deep(.sheet-number) {
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.manual-table :deep(td) {
  padding: 0;
}

.import-table :deep(.sheet-supply) {
  width: 32%;
  min-width: 210px;
}

.import-table :deep(.sheet-value) {
  width: 15%;
  min-width: 90px;
}

.manual-table :deep(.sheet-action) {
  width: 48px;
  text-align: center;
}

.manual-table td:not(.sheet-action):focus-within {
  background-color: rgba(var(--v-theme-primary), 0.12);
}

.sheet-input {
  display: block;
  width: 100%;
  min-height: 40px;
  margin: 0;
  padding: 0 10px;
  border: 0;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
  outline: none;
}

.sheet-input[type='number'] {
  appearance: textfield;
}

.sheet-input::-webkit-inner-spin-button,
.sheet-input::-webkit-outer-spin-button {
  appearance: none;
}

.sheet-picker {
  padding-inline: 10px;
}

.sheet-picker :deep(.v-field__append-inner) {
  display: none;
}

:global(.stock-import-suggestions .v-list-item) {
  min-height: 36px;
  padding-inline: 12px;
}

:global(.stock-import-suggestions .v-list-item-title) {
  font-size: 0.875rem;
}

.import-table :deep(.sheet-notes) {
  min-width: 140px;
}

.preview-notes {
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
</style>
