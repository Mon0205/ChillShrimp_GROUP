<script setup>
import SalesLookup from './SalesLookup.vue'

defineProps({
  endpoint: { type: String, required: true },
  customer: Object,
  saving: Boolean,
})
const adding = defineModel('adding', { type: Boolean, required: true })
const draft = defineModel('draft', { type: Object, required: true })
const emit = defineEmits(['select', 'clear-error'])
</script>

<template>
  <div class="customer-heading">
    <h3>{{ adding ? 'Khách hàng mới' : 'Khách hàng' }}</h3>
    <v-btn type="button" variant="text" color="primary" size="small" :disabled="saving"
      :prepend-icon="adding ? 'mdi-account-search-outline' : 'mdi-account-plus-outline'"
      @click="adding = !adding; emit('clear-error')">
      {{ adding ? 'Chọn khách có sẵn' : 'Thêm khách mới' }}
    </v-btn>
  </div>
  <div v-if="adding" class="customer-fields">
    <v-text-field v-model="draft.name" label="Tên khách hàng *" maxlength="150" autofocus
      autocomplete="name" :disabled="saving" variant="outlined" density="comfortable" hide-details />
    <v-text-field v-model="draft.phone" label="Số điện thoại" maxlength="30" inputmode="tel"
      autocomplete="tel" :disabled="saving" variant="outlined" density="comfortable" hide-details />
    <v-text-field v-model="draft.address" class="address" label="Địa chỉ" maxlength="4000"
      autocomplete="street-address" :disabled="saving" variant="outlined" density="comfortable" hide-details />
  </div>
  <template v-else>
    <SalesLookup :endpoint="endpoint" :item="customer" :disabled="saving"
      label="Tìm theo tên hoặc số điện thoại *" prepend-inner-icon="mdi-magnify"
      variant="outlined" density="comfortable" @select="emit('select', $event)">
      <template #item="{ item, props }">
        <v-list-item v-bind="props" :title="item.name"
          :subtitle="[item.phone, item.address].filter(Boolean).join(' · ')" />
      </template>
    </SalesLookup>
    <div v-if="customer" class="sale-customer-contact">
      <span><v-icon icon="mdi-phone-outline" size="17" />{{ customer.phone || 'Chưa có số điện thoại' }}</span>
      <span><v-icon icon="mdi-map-marker-outline" size="17" />{{ customer.address || 'Chưa có địa chỉ' }}</span>
    </div>
  </template>
</template>

<style scoped>
.customer-heading { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px; margin-bottom: 14px; }
.customer-heading h3 { font-size: 1rem; }
.customer-fields { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: 16px; }
.address { grid-column: 1 / -1; }
.sale-customer-contact { display: flex; flex-wrap: wrap; gap: 8px 20px; padding: 12px 14px; margin-top: 10px; border-radius: 8px; background: var(--sale-tint); font-size: .875rem; }
.sale-customer-contact span { display: flex; align-items: center; gap: 8px; overflow-wrap: anywhere; }
.sale-customer-contact .v-icon { color: rgb(var(--v-theme-primary)); }
@media (max-width: 600px) {
  .customer-fields { grid-template-columns: minmax(0, 1fr); }
}
</style>
