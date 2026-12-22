<script setup>
const open = defineModel({ type: Boolean })
defineProps({
  customer: String,
  count: String,
  method: String,
  net: String,
  rate: String,
  tax: String,
  total: String,
  busy: Boolean,
})
const emit = defineEmits(['confirm'])
</script>

<template>
  <v-dialog v-model="open" max-width="460" :persistent="busy"
    aria-labelledby="quick-sale-title" aria-describedby="quick-sale-warning">
    <v-card class="quick-sale">
      <header>
        <span class="symbol"><v-icon icon="mdi-cash-check" size="23" /></span>
        <h2 id="quick-sale-title">Xác nhận bán nhanh</h2>
        <v-btn icon="mdi-close" size="small" variant="text" aria-label="Đóng" :disabled="busy" @click="open = false" />
      </header>
      <div class="summary">
        <dl>
          <div><dt>Khách hàng</dt><dd>{{ customer }}</dd></div>
          <div><dt>Số lượng giao</dt><dd>{{ count }} con</dd></div>
          <div><dt>Thanh toán</dt><dd>{{ method === 'cash' ? 'Tiền mặt' : 'Chuyển khoản' }}</dd></div>
        </dl>
        <dl class="receipt">
          <div><dt>Tiền hàng</dt><dd>{{ net }}</dd></div>
          <div><dt>VAT ({{ rate }})</dt><dd>{{ tax }}</dd></div>
          <div class="total"><dt>Tổng cần thu</dt><dd>{{ total }}</dd></div>
        </dl>
        <p id="quick-sale-warning">
          <v-icon icon="mdi-alert-outline" size="18" />
          <span>Chỉ xác nhận khi đã giao hàng và nhận đủ tiền. Giao dịch này không thể hoàn tác.</span>
        </p>
      </div>
      <footer>
        <v-btn variant="outlined" :disabled="busy" @click="open = false">Quay lại</v-btn>
        <v-btn color="primary" variant="flat" :loading="busy" :disabled="busy" @click="emit('confirm')">
          Xác nhận đã thu
        </v-btn>
      </footer>
    </v-card>
  </v-dialog>
</template>

<style scoped>
.quick-sale.v-card {
  --pad: clamp(16px, 5vw, 24px);
  border-radius: 18px;
  color: #193f3b;
  font: 14px/1.5 var(--workspace-font, sans-serif);
}
header, footer, dl > div, .total, p {
  display: flex;
  align-items: center;
  gap: 12px;
}
header, footer {
  padding: 16px var(--pad);
  flex: none;
}
header { border-bottom: 1px solid #e3ecea; }
.symbol {
  display:grid;
  place-items:center;
  background:#e3f6ef;
  color:#087f6e;
  width:38px;
  height:38px;
  border-radius:12px;
  flex:none;
}
.quick-sale h2 {
  margin: 0;
  flex:1;
  color:inherit;
  font-size: 19px;
  line-height:1.3;
  letter-spacing:-.4px;
}
header .v-btn { color:#67827e; margin-right:-8px; }
.summary { padding: 18px var(--pad) 0; overflow-y:auto; }
dl { margin:0; display:grid; gap:10px; }
dl > div { justify-content:space-between; align-items:baseline; }
dt { color:#5b746f; flex:none; }
dd {
  margin:0;
  font-weight:600;
  font-variant-numeric:tabular-nums;
  text-align:right;
  overflow-wrap:anywhere;
}
.receipt { margin-top:16px; background:#eff8f5; border-radius:12px; padding:14px 16px; gap:6px; }
.receipt dd { font-weight:500; }
.total { border-top:1px dashed #b6d7cc; margin-top:5px; padding-top:10px; flex-wrap:wrap; gap:4px; }
.total dt { color:#184e45; font-weight:700; }
.total dd { color:#067361; font-size:22px; font-weight:700; letter-spacing:-.5px; margin-left:auto; }
.summary p {
  margin:16px 0 0;
  align-items:flex-start;
  gap:8px;
  font-size:13px;
  color:#725020;
}
.summary p .v-icon { color:#b66a08; margin-top:1px; }
footer { padding-block:20px; justify-content:flex-end; }
footer .v-btn { height:42px; text-transform:none; letter-spacing:0; font-weight:600; font-size:14px; }
footer .v-btn:first-child { border-color:#ccdcda; }
@media(max-width:480px) {
  header, footer { gap:8px; }
  .quick-sale h2 { font-size:17px; }
  .summary {font-size:13px}
  .receipt { padding:12px; }
  .total dd { font-size:19px; }
  footer .v-btn { flex:auto; padding-inline:10px; font-size:13px; }
}
@media(max-width:360px) {
  .symbol { display:none; }
  footer { flex-wrap:wrap; }
}
</style>
