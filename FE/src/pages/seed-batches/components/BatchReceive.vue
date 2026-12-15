<script setup>
import { ref } from 'vue'
import { toDateInput } from '../../../utils/datetime.js'

const props = defineProps({ model: { type: Object, required: true } })
const emit = defineEmits(['close'])
const { tanks, suppliers, speciesOptions, saving, saveReceipts } = props.model
const MAX_ROWS = 20
let nextRowId = 0
const rows = ref([newRow()])
const error = ref('')

function newRow() {
  return {
    key: ++nextRowId,
    tankId: null, batchCode: '', supplierId: null, species: '', developmentStage: '',
    initialQuantity: '', stockedDate: toDateInput(), expectedSaleDate: '', notes: '',
  }
}

function availableTanks(row) {
  const taken = new Set(rows.value.filter(other => other !== row).map(other => other.tankId))
  return tanks.value.filter(tank => !taken.has(tank.id))
}

function tankTitle(tank) {
  return [tank.code, tank.name, tank.area?.name].filter(Boolean).join(' · ')
}

async function submit() {
  if (saving.value) return
  error.value = ''
  try {
    const payload = rows.value.map(({ key, ...row }, index) => {
      for (const [field, label] of [
        ['batchCode', 'mã lô'], ['tankId', 'ao/bể'], ['species', 'loài'],
        ['developmentStage', 'giai đoạn'], ['initialQuantity', 'số lượng thực nhận'],
        ['stockedDate', 'ngày thả'], ['expectedSaleDate', 'ngày dự kiến bán'],
      ]) {
        if (!String(row[field] ?? '').trim()) throw new Error('Dòng ' + (index + 1) + ': Nhập ' + label + '.')
      }
      if (row.expectedSaleDate < row.stockedDate) {
        throw new Error('Dòng ' + (index + 1) + ': Ngày dự kiến bán phải từ ngày thả trở đi.')
      }
      const count = Number(row.initialQuantity)
      if (!Number.isSafeInteger(count) || count < 1 || count > 2147483647) {
        throw new Error('Dòng ' + (index + 1) + ': Số lượng thực nhận phải là số nguyên dương hợp lệ.')
      }
      return { ...row, initialQuantity: count }
    })
    await saveReceipts(payload)
  } catch (err) {
    error.value = err.message
  }
}
</script>

<template>
  <v-card class="receipt-card">
    <v-card-title class="receipt-heading">
      <h2>Tiếp nhận lô giống</h2>
      <v-btn icon="mdi-close" size="small" variant="text" aria-label="Đóng" :disabled="saving" @click="emit('close')" />
    </v-card-title>
    <v-card-text class="receipt-body">
      <v-alert v-if="error" type="error" variant="tonal" density="compact" class="mb-3">{{ error }}</v-alert>
      <v-alert v-else-if="!tanks.length" type="info" variant="tonal" density="compact" class="mb-3">Chưa có ao/bể trống để tiếp nhận lô.</v-alert>
      <v-table class="receipt-sheet" density="compact">
        <thead>
          <tr>
            <th scope="col" class="receipt-index">#</th>
            <th scope="col">Mã lô *</th>
            <th scope="col">Ao/bể *</th>
            <th scope="col">Loài *</th>
            <th scope="col">Giai đoạn *</th>
            <th scope="col">Số con *</th>
            <th scope="col">Ngày thả *</th>
            <th scope="col">Dự kiến bán *</th>
            <th scope="col">Nhà cung cấp</th>
            <th scope="col">Ghi chú</th>
            <th scope="col"><span class="sr-only">Thao tác</span></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, index) in rows" :key="row.key">
            <th scope="row" class="receipt-index">{{ index + 1 }}</th>
            <td><input v-model="row.batchCode" maxlength="50" :aria-label="'Mã lô dòng ' + (index + 1)" :disabled="saving" /></td>
            <td class="receipt-picker-cell">
              <v-autocomplete v-model="row.tankId" :items="availableTanks(row)" :item-title="tankTitle" item-value="id"
                :aria-label="'Ao/bể dòng ' + (index + 1)" :disabled="saving" no-data-text="Không có ao/bể phù hợp"
                variant="plain" density="compact" hide-details clearable />
            </td>
            <td class="receipt-picker-cell">
              <v-select v-model="row.species" :items="speciesOptions" :aria-label="'Loài dòng ' + (index + 1)"
                :disabled="saving" variant="plain" density="compact" hide-details />
            </td>
            <td><input v-model="row.developmentStage" maxlength="50" :aria-label="'Giai đoạn dòng ' + (index + 1)" :disabled="saving" /></td>
            <td><input v-model="row.initialQuantity" class="receipt-number" inputmode="numeric" :aria-label="'Số con dòng ' + (index + 1)" :disabled="saving" /></td>
            <td><input v-model="row.stockedDate" type="date" :aria-label="'Ngày thả dòng ' + (index + 1)" :disabled="saving" /></td>
            <td><input v-model="row.expectedSaleDate" type="date" :min="row.stockedDate || undefined" :aria-label="'Dự kiến bán dòng ' + (index + 1)" :disabled="saving" /></td>
            <td class="receipt-picker-cell">
              <v-autocomplete v-model="row.supplierId" :items="suppliers" item-title="name" item-value="id"
                :aria-label="'Nhà cung cấp dòng ' + (index + 1)" :disabled="saving"
                variant="plain" density="compact" hide-details clearable />
            </td>
            <td><input v-model="row.notes" maxlength="4000" :aria-label="'Ghi chú dòng ' + (index + 1)" :disabled="saving" /></td>
            <td class="receipt-action">
              <v-btn icon="mdi-close" size="small" variant="text" :aria-label="'Xóa dòng ' + (index + 1)"
                :disabled="saving || rows.length === 1" @click="rows.splice(index, 1)" />
            </td>
          </tr>
        </tbody>
      </v-table>
      <div class="receipt-row-actions">
        <v-btn variant="text" color="primary" prepend-icon="mdi-plus" :disabled="saving || rows.length >= MAX_ROWS" @click="rows.push(newRow())">
          Thêm lô
        </v-btn>
        <span>{{ rows.length }}/{{ MAX_ROWS }} dòng</span>
      </div>
    </v-card-text>
    <v-card-actions class="receipt-footer">
      <v-btn variant="text" :disabled="saving" @click="emit('close')">Hủy</v-btn>
      <v-btn color="primary" variant="flat" :loading="saving" :disabled="!tanks.length" @click="submit">Tiếp nhận {{ rows.length }} lô</v-btn>
    </v-card-actions>
  </v-card>
</template>

<style scoped>
.receipt-card {
  --receipt-line: rgba(var(--v-theme-on-surface), 0.13);
  --receipt-tint: rgba(var(--v-theme-primary), 0.08);
  border-radius: 16px;
}

.receipt-heading, .receipt-row-actions, .receipt-footer {
  display: flex;
  align-items: center;
  gap: 10px;
}

.receipt-heading, .receipt-row-actions {
  justify-content: space-between;
}

.receipt-heading {
  flex-shrink: 0;
  padding: 12px 20px;
  border-bottom: 1px solid var(--receipt-line);
}

.receipt-heading h2 {
  margin: 0;
  font-size: 1.15rem;
}

.receipt-body {
  padding: 16px 20px;
}

.receipt-sheet {
  border: 1px solid var(--receipt-line);
  border-radius: 12px;
}

.receipt-sheet :deep(table) {
  min-width: 1130px;
}

.receipt-sheet :deep(:is(th, td)) {
  border-right: 1px solid var(--receipt-line);
  border-bottom: 1px solid var(--receipt-line);
}

.receipt-sheet :deep(tr > :last-child) {
  border-right: 0;
}

.receipt-sheet :deep(tbody tr:last-child > *) {
  border-bottom: 0;
}

.receipt-sheet :deep(th) {
  background-color: rgb(var(--v-theme-surface));
  box-shadow: inset 0 0 0 999px var(--receipt-tint);
  font-weight: 650;
  white-space: nowrap;
}

.receipt-sheet :deep(tbody td) {
  padding: 0;
}

.receipt-sheet :deep(.receipt-index),
.receipt-sheet :deep(.receipt-action) {
  width: 38px;
  padding-inline: 4px;
  text-align: center;
}

.receipt-sheet td:not(.receipt-action):focus-within {
  background-color: rgba(var(--v-theme-primary), 0.12);
}

.receipt-sheet td > input {
  display: block;
  width: 100%;
  min-height: 40px;
  margin: 0;
  padding-inline: 9px;
  border: 0;
  border-radius: 0;
  background: transparent;
  outline: none;
  box-shadow: none;
}

.receipt-sheet td > input[type='date'] {
  min-width: 116px;
}

.receipt-number {
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.receipt-picker-cell {
  min-width: 148px;
}

.receipt-picker-cell :deep(.v-field) {
  padding-inline: 8px;
  background: transparent !important;
  border-radius: 0;
}

.receipt-row-actions {
  margin-top: 8px;
  color: rgba(var(--v-theme-on-surface), 0.68);
  font-size: 0.82rem;
}

.receipt-footer {
  justify-content: flex-end;
  padding: 8px 20px;
  border-top: 1px solid var(--receipt-line);
}
</style>
