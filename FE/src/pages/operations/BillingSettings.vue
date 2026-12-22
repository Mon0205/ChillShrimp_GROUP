<script setup>
import { ref } from 'vue'
import { useFarmContext } from '../../composables/farm-context.js'
import { useOperations } from './shared.js'
import './ops.css'

const ctx = useFarmContext()
const { role, busy, error, run } = useOperations()
const settings = ref({}),
  ratesText = ref(''),
  audit = ref([]),
  saved = ref(false)
async function load(call) {
  settings.value = await call('settings')
  ratesText.value = settings.value.rates.join(', ')
}
run(load)
function save() {
  saved.value = false
  run(async (call) => {
    await call('settings', { ...settings.value, rates: ratesText.value.split(',').map((s) => s.trim()) })
    await load(call)
    saved.value = true
  })
}
</script>
<template>
  <div v-if="role === 'OWNER'" class="ops farm-billing">
    <v-alert v-if="error" type="error" variant="tonal">{{ error }}</v-alert>
    <v-progress-linear v-if="busy" indeterminate />
    <details v-if="role === 'OWNER'" class="panel">
      <summary>Cài đặt hóa đơn & hạn mức bảo trì · {{ ctx.farms.find((f) => f.id === ctx.farmId)?.name }}</summary>
      <div class="row">
        <v-text-field v-model="settings.seller" label="Tên bên bán" /><v-text-field
          v-model="settings.taxId"
          label="Mã số thuế"
        /><v-text-field v-model="settings.address" label="Địa chỉ" />
      </div>
      <div class="row">
        <v-text-field
          v-model="ratesText"
          label="Thuế suất gợi ý (%) cách nhau bằng dấu phẩy"
          hint="KCT là không chịu thuế, 0 là thuế suất 0%"
          persistent-hint
        /><v-text-field
          v-model.number="settings.budget"
          label="Hạn mức duyệt bảo trì của quản lý (đ)"
          type="number"
        /><v-btn color="primary" :disabled="busy" @click="save">Lưu cấu hình</v-btn>
      </div>
      <small v-if="saved">Đã lưu cấu hình.</small>
      <section v-if="role === 'OWNER'" class="panel">
        <v-btn
          :disabled="busy"
          @click="
            run(async (call) => {
              audit = await call('audit')
            })
          "
          >Nhật ký thao tác gần nhất</v-btn
        >
        <article v-for="a in audit" :key="a.id">
          {{ new Date(a.createdAt).toLocaleString('vi-VN') }} · {{ a.role }} · {{ a.actorId }} · {{ a.action }} ·
          {{ a.details.code || a.entityId }} {{ a.details.reason }}
        </article>
      </section>
    </details>
  </div>
</template>
<style scoped>
.farm-billing {
  padding: 0;
  margin: 16px 0;
  max-width: none;
}
.farm-billing .panel {
  padding: 8px 16px;
}
</style>
