<script setup>
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuth } from '../../composables/auth.js'
import { date, num, useOperations, excel } from './shared.js'
import Pagination from '../../components/pagination/index.vue'
import tankImage from '../../assets/ponds/tank-photo.png'
const router = useRouter()
const tab = computed(() => (route.query.tab === 'maintenance' ? 'maintenance' : 'history'))
function navigate(tank, section) {
  const query = { ...route.query, tab: section }
  if (tank !== id.value) query.tank = tank
  router.replace({ query })
}
const modal = ref(''),
  finance = ref(false),
  more = ref(false)
const selected = computed(() => list.value.find((t) => t.id === id.value))
const tones = {
  ok: 'teal',
  soon: 'orange-darken-3',
  due: 'deep-orange',
  overdue: 'error',
  sold: 'blue',
  active: 'teal',
  ready_for_sale: 'indigo',
  failed: 'error',
}
const species = { white_leg_shrimp: 'Tôm thẻ chân trắng', black_tiger_shrimp: 'Tôm sú' }
function clearFilters() {
  search.value = ''
  from.value = ''
  to.value = ''
  status.value = ''
}
function configure() {
  policy.value = { limit: 5, warn: 1, days: 0, warnDays: 7, block: true, ...detail.value.policy }
  modal.value = 'policy'
}
function openReport(mode) {
  reason.value = ''
  kind.value = ['due', 'overdue', 'soon'].includes(detail.value.summary.state) ? 'periodic' : 'repair'
  modal.value = mode
}
const { role, key, admin, error, busy, run } = useOperations(),
  route = useRoute(),
  auth = useAuth()
const list = ref([]),
  id = ref(''),
  detail = ref(),
  policy = ref({}),
  events = ref([]),
  batch = ref('')
const search = ref(''),
  from = ref(''),
  to = ref(''),
  status = ref(''),
  kind = ref('repair'),
  reason = ref(''),
  tasks = ref([]),
  cost = ref(0)
const supplyId = ref(null),
  quantity = ref(1)
const labels = {
  ok: 'Bình thường',
  unset: 'Chưa cấu hình',
  soon: 'Sắp đến hạn',
  due: 'Đến hạn',
  overdue: 'Quá hạn',
}
const stages = {
  active: 'Đang nuôi',
  ready_for_sale: 'Sẵn sàng bán',
  failed: 'Thất bại',
  sold: 'Đã bán',
  cancelled: 'Đã hủy',
}
const states = {
  reported: 'Đã báo cáo',
  pending: 'Chờ duyệt',
  approved: 'Đã duyệt',
  working: 'Đang thực hiện',
  review: 'Chờ nghiệm thu',
  inspected: 'Đã nghiệm thu',
  completed: 'Hoàn tất',
  cancelled: 'Đã hủy',
}
const steps = {
  reported: ['submit', 'Gửi duyệt'],
  pending: ['approve', 'Phê duyệt'],
  approved: ['start', 'Bắt đầu'],
  working: ['finish', 'Gửi nghiệm thu'],
  review: ['inspect', 'Nghiệm thu'],
  inspected: ['complete', 'Xác nhận hoàn tất'],
}
const supervisor = computed(() => admin.value || role.value === 'AREA_MANAGER')
const job = computed(() => detail.value?.repairs.find((r) => r.id === detail.value.summary.jobId))
const allowed = computed(
  () =>
    admin.value ||
    (['approved', 'working'].includes(job.value?.status)
      ? supervisor.value || auth.user?.id === job.value?.assignee
      : supervisor.value && ['reported', 'review'].includes(job.value?.status)),
)
const filtered = computed(() =>
  (detail.value?.batches || []).filter(
    (b) =>
      [b.batchCode, species[b.species], b.species, b.supplier?.name]
        .join(' ')
        .toLowerCase()
        .includes((search.value || '').trim().toLowerCase()) &&
      (!from.value || b.stockedDate.slice(0, 10) >= from.value) &&
      (!to.value || b.stockedDate.slice(0, 10) <= to.value) &&
      (!status.value || b.status === status.value),
  ),
)
const warnings = computed(() => list.value.filter((t) => t.jobId || ['soon', 'due', 'overdue'].includes(t.state)))
async function load(call, next) {
  list.value = await call('ponds')
  id.value = list.value.find((t) => t.id === next)?.id || list.value[0]?.id
  batch.value = ''
  if (!id.value) return
  detail.value = await call('ponds/' + id.value)
  policy.value = { limit: 5, warn: 1, days: 0, warnDays: 7, block: true, ...detail.value.policy }
  reason.value = ''
  cost.value = 0
  tasks.value = []
}
watch(
  [key, () => route.query.tank],
  () => {
    modal.value = ''
    clearFilters()
    finance.value = false
    more.value = false
    quantity.value = 1
    list.value = []
    detail.value = null
    search.value = ''
    policy.value = {}
    reason.value = ''
    tasks.value = []
    events.value = []
    supplyId.value = null
    run((call) => load(call, route.query.tank))
  },
  { immediate: true },
)
function refresh() {
  detail.value = null
  run((call) => load(call, id.value))
}
function act(action) {
  run(async (call) => {
    await call(
      'ponds/' + id.value + '/' + action,
      action === 'policy'
        ? policy.value
        : {
            kind: kind.value,
            jobId: job.value?.id,
            reason: reason.value,
            cost: cost.value,
            tasks: tasks.value,
            supplyId: supplyId.value,
            quantity: quantity.value,
          },
    )
    modal.value = ''
    await load(call, id.value)
  })
}
function timeline(b) {
  run(async (call) => {
    events.value = await call('ponds/' + id.value + '/' + b.id)
    batch.value = b
    modal.value = 'timeline'
  })
}
const reviewBatch = ref(''),
  comment = ref('')
const target = computed(() => detail.value?.batches.find((b) => b.id === reviewBatch.value))
function openReview(b) {
  reviewBatch.value = b?.id || detail.value.batches.find((b) => b.review)?.id || ''
  comment.value = ''
  modal.value = 'review'
}
function review(action) {
  run(async (call) => {
    await call('ponds/' + id.value + '/' + action, { batchId: reviewBatch.value, reason: comment.value })
    comment.value = ''
    modal.value = ''
    await load(call, id.value)
  })
}
function report() {
  excel('lich-su-ao', [
    ['Lô', 'Ngày thả', 'Kết thúc', 'Thả', 'Bán', 'Trạng thái', ...(admin.value ? ['Giá trị giao', 'Vật tư'] : [])],
    ...filtered.value.map((b) => [
      b.batchCode,
      date(b.stockedDate),
      date(b.endedAt),
      b.initialQuantity,
      b.sold,
      stages[b.status],
      ...(admin.value ? [Number(b.sales), Number(b.cost)] : []),
    ]),
  ])
}
const modalTitle = computed(
  () =>
    ({
      timeline: 'Nhật ký ' + batch.value?.batchCode,
      review: 'Đề nghị về vụ nuôi',
      policy: 'Cấu hình chu kỳ',
      report: 'Lập phiếu bảo trì',
      override: 'Cho phép thêm một vụ',
    })[modal.value],
)
</script>
<template>
  <main class="pond-log">
    <header class="spread">
      <h1>Lịch sử nuôi & bảo trì</h1>
      <div class="actions">
        <v-menu v-if="warnings.length">
          <template #activator="{ props }"
            ><v-btn
              v-bind="props"
              color="orange-darken-3"
              variant="tonal"
              prepend-icon="mdi-alert-circle-outline"
              append-icon="mdi-chevron-down"
              :disabled="busy"
              :aria-label="warnings.length + ' ao cần chú ý'"
              >{{ warnings.length }}<span class="wide">&nbsp;ao cần chú ý</span></v-btn
            ></template
          >
          <v-list max-height="330"
            ><v-list-item
              v-for="t in warnings"
              :key="t.id"
              :title="t.code + ' · ' + t.name"
              :subtitle="labels[t.state] + (t.jobId ? ' · Có phiếu đang xử lý' : '')"
              @click="navigate(t.id, 'maintenance')"
          /></v-list>
        </v-menu>
        <v-btn
          icon="mdi-refresh"
          variant="outlined"
          size="small"
          aria-label="Làm mới"
          :loading="busy"
          @click="refresh"
        />
      </div>
    </header>
    <v-alert v-if="error && !modal" type="error" variant="tonal">{{ error }}</v-alert>
    <v-progress-linear v-if="busy" indeterminate color="primary" />
    <section v-if="list.length" class="summary">
      <div class="picker">
        <img :src="tankImage" alt="" />
        <div>
          <label for="pond-choice">Ao / bể đang xem</label>
          <v-autocomplete
            id="pond-choice"
            :model-value="id"
            :items="list"
            item-value="id"
            :item-title="(t) => t.code + ' · ' + t.name"
            :disabled="busy"
            hide-details
            density="compact"
            aria-label="Chọn ao hoặc bể"
            @update:model-value="(v) => v && navigate(v, tab)"
          />
        </div>
      </div>
      <template v-if="detail">
        <div>
          <small>Vụ đã hoàn thành</small><strong>{{ detail.summary.total }} vụ</strong>
        </div>
        <div>
          <small>Từ lần bảo trì gần nhất</small
          ><strong
            >{{ detail.summary.count
            }}<span v-if="detail.policy?.limit"> / {{ detail.policy.limit }}</span> vụ</strong
          >
          <v-progress-linear
            v-if="detail.policy?.limit"
            :model-value="Math.min(100, (detail.summary.count * 100) / detail.policy.limit)"
            :color="tones[detail.summary.state] || 'primary'"
            rounded
            height="5"
            class="mt-2"
          />
        </div>
        <div>
          <small>Hạn theo ngày</small
          ><strong>{{ detail.summary.deadline ? date(detail.summary.deadline) : 'Chưa đặt' }}</strong>
        </div>
        <div>
          <small>Bảo trì định kỳ · {{ detail.summary.completedMaintenance ?? '—' }} lần</small
          ><v-chip
            size="small"
            :color="tones[detail.summary.state] || 'grey-darken-1'"
            @click="navigate(id, 'maintenance')"
            >{{ labels[detail.summary.state] }}<v-icon end icon="mdi-chevron-right"
          /></v-chip>
        </div>
      </template>
    </section>
    <p v-else-if="!busy && !error" class="empty">Chưa có ao trong phạm vi phụ trách.</p>
    <template v-if="detail">
      <v-alert v-if="detail.summary.blocked" type="warning" variant="tonal" density="compact"
        >Ao {{ selected?.code }} đang tạm khóa nhập giống.
        <v-btn v-if="tab === 'history'" variant="text" @click="navigate(id, 'maintenance')"
          >Xem bảo trì →</v-btn
        ></v-alert
      >
      <v-alert v-else-if="detail.policy?.pass" type="info" variant="tonal"
        >Chủ trại đã cho phép nhập thêm một vụ.</v-alert
      >
      <section class="workspace">
        <v-tabs :model-value="tab" color="primary" @update:model-value="(v) => navigate(id, v)">
          <v-tab value="history"
            ><v-icon start icon="mdi-history" />Lịch sử nuôi
            <span class="count">{{ detail.batches.length }}</span></v-tab
          >
          <v-tab value="maintenance"
            ><v-icon start icon="mdi-tools" />Bảo trì & sửa chữa <span v-if="job" class="dot"
          /></v-tab>
        </v-tabs>
        <div v-if="tab === 'history'" class="pane">
          <div class="spread">
            <div class="actions">
              <h2>{{ finance ? 'Tài chính từng vụ' : 'Danh sách vụ nuôi' }}</h2>
              <v-btn
                v-if="admin"
                variant="tonal"
                color="primary"
                size="small"
                class="wide"
                :prepend-icon="finance ? 'mdi-fish' : 'mdi-chart-bar'"
                @click="finance = !finance"
                >{{ finance ? 'Xem số lượng' : 'Xem tài chính' }}</v-btn
              >
            </div>
            <v-menu v-if="supervisor">
              <template #activator="{ props }"
                ><v-btn
                  class="narrow"
                  v-bind="props"
                  variant="tonal"
                  color="primary"
                  append-icon="mdi-chevron-down"
                  >Thao tác</v-btn
                ></template
              >
              <v-list>
                <v-list-item
                  v-if="admin"
                  :title="finance ? 'Xem số lượng' : 'Xem tài chính'"
                  @click="finance = !finance"
                />
                <v-list-item
                  v-if="detail.batches.length"
                  :title="'Đề nghị (' + detail.batches.filter((b) => b.review).length + ')'"
                  @click="openReview()"
                />
                <v-list-item title="Xuất Excel" :disabled="!filtered.length" @click="report" />
              </v-list>
            </v-menu>
            <div v-if="supervisor" class="actions wide">
              <v-btn
                v-if="detail.batches.length"
                variant="outlined"
                prepend-icon="mdi-clipboard-check-outline"
                @click="openReview()"
                >Đề nghị ({{ detail.batches.filter((b) => b.review).length }})</v-btn
              >
              <v-btn
                color="primary"
                prepend-icon="mdi-download-outline"
                :disabled="!filtered.length"
                @click="report"
                >Xuất Excel</v-btn
              >
            </div>
          </div>
          <div class="filters">
            <v-text-field
              v-model="search"
              aria-label="Tìm vụ nuôi"
              placeholder="Tìm lô, loài, nhà cung cấp"
              prepend-inner-icon="mdi-magnify"
              density="compact"
              clearable
              hide-details
            />
            <v-select
              v-model="status"
              :items="[{ value: '', title: 'Mọi trạng thái' }, ...Object.entries(stages).map(([value, title]) => ({ value, title }))]"
              aria-label="Trạng thái"
              density="compact"
              hide-details
            />
            <v-btn
              variant="outlined"
              prepend-icon="mdi-calendar-range"
              :color="from || to ? 'primary' : undefined"
              :aria-expanded="more"
              @click="more = !more"
              >{{ from || to ? 'Đang lọc ngày' : 'Ngày thả' }}</v-btn
            >
            <v-btn v-if="search || from || to || status" variant="text" @click="clearFilters">Xóa lọc</v-btn>
          </div>
          <div v-if="more" class="dates">
            <label>Từ ngày<v-text-field v-model="from" density="compact" type="date" hide-details /></label
            ><label>Đến ngày<v-text-field v-model="to" type="date" density="compact" hide-details /></label>
          </div>
          <div v-if="!filtered.length" class="empty">
            <v-icon size="34" icon="mdi-calendar-blank-outline" />
            <p>{{ detail.batches.length ? 'Không có vụ phù hợp với bộ lọc.' : 'Ao này chưa có vụ nuôi.' }}</p>
          </div>
          <Pagination v-else :items="filtered" v-slot="{ rows }">
            <table class="cycles">
              <thead>
                <tr>
                  <th>Lô giống</th>
                  <th>Thả / Kết thúc</th>
                  <th>Trạng thái</th>
                  <th
                    v-for="h in finance
                      ? ['Giá trị giao', 'Vật tư', 'Chênh lệch']
                      : ['Đã thả', 'Đã bán', 'Còn ước tính']"
                    :key="h"
                  >
                    {{ h }}
                  </th>
                  <th>Nhật ký</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="b in rows" :key="b.id">
                  <td>
                    <button class="link" :disabled="busy" @click="timeline(b)">{{ b.batchCode }}</button><small
                      >{{ species[b.species] || b.species }} · {{ b.supplier?.name || 'Chưa rõ nguồn' }}</small
                    >
                  </td>
                  <td>
                    {{ date(b.stockedDate) }}<small>{{ date(b.endedAt) }}</small>
                  </td>
                  <td>
                    <v-chip :color="tones[b.status] || 'grey'" size="small">{{ stages[b.status] }}</v-chip><small
                      v-if="b.review"
                      >Chờ duyệt</small
                    >
                  </td>
                  <template v-if="admin && finance"
                    ><td data-label="Giá trị giao">{{ num(b.sales) }}</td>
                    <td data-label="Vật tư">{{ num(b.cost) }}</td>
                    <td data-label="Chênh lệch">{{ num(b.sales - b.cost) }}</td></template
                  >
                  <template v-else
                    ><td data-label="Đã thả">{{ num(b.initialQuantity) }}</td>
                    <td data-label="Đã bán">{{ num(b.sold) }}</td>
                    <td data-label="Còn ước tính">{{ num(b.currentEstimatedQuantity) }}</td></template
                  >
                  <td>
                    <v-btn
                      size="small"
                      variant="text"
                      color="primary"
                      :disabled="busy"
                      :aria-label="'Nhật ký ' + b.batchCode"
                      @click="timeline(b)"
                      >Xem<v-icon end icon="mdi-chevron-right"
                    /></v-btn>
                  </td>
                </tr>
              </tbody></table
          ></Pagination>
          <small v-if="finance"
            >Đơn vị đồng. Chênh lệch chỉ trừ vật tư đã cấp cho từng lô, chưa trừ thuế và các chi phí khác.</small
          >
        </div>
        <div v-else class="pane">
          <div class="spread">
            <h2>Quản lý bảo trì</h2>
            <div class="actions">
              <v-btn v-if="admin" variant="outlined" prepend-icon="mdi-cog-outline" @click="configure"
                >Cấu hình chu kỳ</v-btn
              >
              <v-btn
                v-if="!job && role === 'OWNER' && detail.summary.blocked"
                variant="outlined"
                @click="openReport('override')"
                >Cho phép thêm một vụ</v-btn
              >
              <v-btn v-if="!job" color="primary" prepend-icon="mdi-plus" @click="openReport('report')"
                >Lập phiếu</v-btn
              >
            </div>
          </div>
          <div class="notice">
            <v-icon icon="mdi-calendar-clock-outline" />
            <div>
              <strong>{{
                detail.policy?.limit || detail.policy?.days ? 'Chu kỳ bảo trì' : 'Chưa thiết lập chu kỳ'
              }}</strong>
              <p v-if="detail.policy?.limit || detail.policy?.days">
                {{
                  [
                    detail.policy.limit && detail.policy.limit + ' vụ',
                    detail.policy.days && detail.policy.days + ' ngày',
                  ]
                    .filter(Boolean)
                    .join(' hoặc ')
                }}
                · Tính từ {{ date(detail.summary.since)
                }}<span v-if="detail.summary.left > 0"> · Còn {{ detail.summary.left }} vụ theo số vụ</span>
              </p>
              <p v-else>Chủ trại hoặc quản lý trại có thể đặt hạn theo số vụ và số ngày.</p>
            </div>
          </div>
          <section v-if="job" class="active-job">
            <div class="spread">
              <h2>
                {{ job.kind === 'periodic' ? 'Bảo trì định kỳ' : 'Sửa chữa sự cố' }} · {{ date(job.createdAt) }}
              </h2>
              <v-chip color="primary">{{ states[job.status] }}</v-chip>
            </div>
            <p>{{ job.description }}</p>
            <small v-if="admin && job.status !== 'pending'">Chi phí duyệt {{ num(job.cost) }} đ</small>
            <p v-if="job.checklist?.length">Đã kiểm tra · {{ job.checklist.join(' · ') }}</p>
            <p v-if="job.status === 'reported'">Phiếu sẽ giao cho kỹ thuật viên phụ trách ao.</p>
            <v-text-field
              v-if="admin && job.status === 'pending'"
              v-model="cost"
              type="number"
              label="Chi phí duyệt (đ)"
              class="mt-3"
            />
            <div v-if="allowed && job.status === 'working'">
              <v-checkbox
                v-for="s in [
                  'Thành và đáy ao',
                  'Đường nước',
                  'Máy bơm và sục khí',
                  'Điện',
                  'Vệ sinh',
                  'Khắc phục hư hỏng',
                ]"
                :key="s"
                v-model="tasks"
                :value="s"
                :label="s"
                hide-details
              />
            </div>

            <v-text-field
              v-if="allowed || admin"
              v-model="reason"
              placeholder="Ghi chú hoặc lý do thao tác"
              aria-label="Lý do thao tác"
              maxlength="600"
              hide-details
            />
            <div class="actions">
              <v-btn v-if="job && allowed" :disabled="busy" color="primary" @click="act(steps[job.status][0])">{{
                steps[job.status][1]
              }}</v-btn>
              <v-btn v-if="supervisor && job?.status === 'review'" :disabled="busy" @click="act('rework')"
                >Yêu cầu sửa lại</v-btn
              >
              <v-btn v-if="admin && job" color="error" variant="text" :disabled="busy" @click="act('cancel')"
                >Hủy phiếu</v-btn
              >
            </div>
            <div class="row" v-if="role === 'AREA_MANAGER' && ['approved', 'working'].includes(job.status)">
              <v-select
                label="Vật tư bảo trì"
                v-model="supplyId"
                :items="detail.supplies"
                item-value="id"
                :item-title="(s) => s.name + ' (' + s.unit + ')'"
                hide-details
              />
              <v-text-field label="Số lượng" v-model="quantity" type="number" hide-details />
              <v-btn :disabled="busy || !supplyId" @click="act('supply')">Yêu cầu vật tư</v-btn>
            </div>
          </section>
          <h2>Lịch sử phiếu ({{ detail.repairs.length }})</h2>
          <p v-if="!detail.repairs.length" class="empty">Chưa có phiếu bảo trì hoặc sửa chữa cho ao này.</p>
          <details v-for="r in detail.repairs" :key="r.id" class="ticket">
            <summary>
              <span>{{ date(r.createdAt) }} · {{ r.kind === 'periodic' ? 'Định kỳ' : 'Sửa chữa' }}</span
              ><b>{{ r.description }}</b
              ><v-chip size="small" :color="r.status === 'completed' ? 'teal' : 'grey-darken-1'">{{
                states[r.status]
              }}</v-chip
              ><v-icon icon="mdi-chevron-down" />
            </summary>
            <p v-if="admin">Chi phí duyệt · {{ num(r.cost) }} đ</p>
            <p>{{ r.checklist?.join(' · ') }}</p>
            <small v-if="r.completedAt">Hoàn thành {{ date(r.completedAt) }}</small>
            <p v-for="(s, i) in r.materials" :key="i">
              {{ s.supply.name }} · {{ s.quantity }} {{ s.supply.unit }} ·
              {{ { pending: 'Chờ cấp', fulfilled: 'Đã cấp', rejected: 'Từ chối', cancelled: 'Đã hủy' }[s.status] }}
              <span v-if="admin && s.transaction"> · {{ num(s.quantity * s.transaction.unitPrice) }} đ</span>
            </p>
          </details>
        </div>
      </section>
      <v-dialog
        :model-value="!!modal"
        :persistent="busy"
        max-width="660"
        scrollable
        @update:model-value="
          (v) => {
            if (!v) modal = ''
          }
        "
      >
        <v-card class="pond-modal">
          <div class="spread">
            <div>
              <small>{{ selected?.code }} · {{ selected?.name }}</small>
              <h2>{{ modalTitle }}</h2>
            </div>
            <v-btn icon="mdi-close" variant="text" aria-label="Đóng" :disabled="busy" @click="modal = ''" />
          </div>
          <v-card-text>
            <v-alert v-if="error" type="error" variant="tonal" class="mb-3">{{ error }}</v-alert>
            <template v-if="modal === 'timeline'">
              <p>
                {{ species[batch.species] || batch.species }} · {{ batch.supplier?.name }} ·
                {{ stages[batch.status] }}
              </p>
              <p>Ngày thả {{ date(batch.stockedDate) }} · Kết thúc {{ date(batch.endedAt) }}</p>
              <p v-if="batch.orders?.length">Đơn hàng · {{ batch.orders.join(', ') }}</p>
              <p v-if="batch.endReason">{{ batch.endReason }}</p>
              <v-btn
                v-if="supervisor && (batch.review || batch.status !== 'ready_for_sale')"
                variant="tonal"
                color="primary"
                class="my-3"
                @click="openReview(batch)"
                >{{ batch.review ? 'Xem đề nghị' : 'Tạo đề nghị' }}</v-btn
              >
              <div class="timeline">
                <p v-if="!events.length">Chưa có nhật ký xác định được cho vụ này.</p>
                <article v-for="([at, title, text, note, url], i) in events" :key="i">
                  <small>{{ at ? new Date(at).toLocaleString('vi-VN') : '—' }}</small> ·
                  <strong>{{ title }}</strong> {{ text }} {{ note }}
                  <a v-if="url?.startsWith('https://')" :href="url" target="_blank" rel="noopener">Ảnh</a>
                </article>
              </div>
            </template>
            <template v-else-if="modal === 'review'">
              <v-select
                v-model="reviewBatch"
                :items="detail.batches.filter((b) => b.status !== 'ready_for_sale' || b.review)"
                :item-title="(b) => b.batchCode + (b.review ? ' · Chờ duyệt' : '')"
                item-value="id"
                label="Chọn lô"
              />
              <div v-if="target" class="row">
                <template v-if="target.review">
                  <p>
                    {{ target.review.kind === 'failed' ? 'Đề nghị kết thúc do thất bại' : 'Hiệu chỉnh lý do' }} ·
                    {{ target.review.reason }}
                  </p>
                  <template v-if="admin && (role === 'OWNER' || target.review.kind === 'failed')">
                    <v-btn :disabled="busy" color="primary" @click="review('acceptReview')">Phê duyệt</v-btn>
                    <v-btn :disabled="busy" @click="review('rejectReview')">Từ chối</v-btn>
                  </template>
                </template>
                <template v-else>
                  <v-text-field v-model="comment" label="Lý do" hide-details />
                  <v-btn :disabled="busy" @click="review('propose')">{{
                    target.status === 'active' ? 'Đề xuất kết thúc do thất bại' : 'Đề xuất sửa lý do kết thúc'
                  }}</v-btn>
                </template>
              </div>
            </template>
            <template v-else-if="modal === 'policy'">
              <p>
                Đặt 0 để tắt một tiêu chí. Khi bật cả hai, áp dụng hạn đến trước. Mốc tính ngày là ngày tạo ao hoặc
                lần bảo trì định kỳ gần nhất.
              </p>
              <div class="fields">
                <v-text-field
                  v-for="(label, k) in {
                    limit: 'Số vụ',
                    warn: 'Báo trước (vụ)',
                    days: 'Số ngày',
                    warnDays: 'Báo trước (ngày)',
                  }"
                  :key="k"
                  v-model.number="policy[k]"
                  type="number"
                  min="0"
                  :label="label"
                  :single-line="false"
                  hide-details
                />
              </div>
              <v-checkbox v-model="policy.block" label="Chặn thả giống khi đến hạn" hide-details />
              <v-btn color="primary" :disabled="busy" @click="act('policy')">Lưu chu kỳ</v-btn>
            </template>
            <template v-else>
              <v-select
                v-if="modal === 'report'"
                v-model="kind"
                label="Loại phiếu"
                :items="[
                  { title: 'Bảo trì định kỳ', value: 'periodic' },
                  { title: 'Sửa chữa sự cố', value: 'repair' },
                ]"
              />
              <v-textarea
                rows="3"
                v-model="reason"
                label="Mô tả sự cố hoặc lý do thao tác"
                maxlength="600"
                hide-details
              />

              <v-btn class="mt-4" :disabled="busy || !reason.trim()" color="primary" @click="act(modal)">{{
                modal === 'report' ? 'Tạo phiếu' : 'Xác nhận ngoại lệ'
              }}</v-btn></template
            >
          </v-card-text></v-card
        ></v-dialog
      >
    </template>
  </main>
</template>
<style scoped src="./ponds.css"></style>
