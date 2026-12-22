import { computed, ref } from 'vue'
import { useFarmContext } from '../../composables/farm-context.js'
import { api } from '../../services/api.js'
import { downloadXlsx } from '../../utils/xlsx.js'
export const date = (v) => (v ? new Date(v).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }) : '—')
export const num = (v) => Number(v).toLocaleString('vi-VN', { maximumFractionDigits: 2 })
export function useOperations() {
  const ctx = useFarmContext()
  const role = computed(() => ctx.farms.find((f) => f.id === ctx.farmId)?.role)
  const admin = computed(() => ['OWNER', 'FARM_MANAGER'].includes(role.value))
  const key = computed(() => ctx.farmId + '-' + role.value)
  const error = ref(''),
    busy = ref(false)
  let sequence = 0
  async function run(fn) {
    const token = ++sequence,
      farm = ctx.farmId,
      original = key.value
    busy.value = true
    error.value = ''
    try {
      await fn(async (path, body) => {
        const result = await api(
          '/farms/' + farm + '/operations/' + path,
          body ? { method: 'POST', body: JSON.stringify(body) } : {},
        )
        if (token !== sequence || original !== key.value) throw new Error('Đã đổi trang trại.')
        return result.data
      })
    } catch (e) {
      if (token === sequence) error.value = e.message
    } finally {
      if (token === sequence) busy.value = false
    }
  }
  return { role, admin, key, error, busy, run }
}

export function excel(name, [head, ...rows]) {
  const sheet = name === 'lich-su-ao' ? 'Lịch sử nuôi' : 'Hóa đơn'
  downloadXlsx(name + '.xlsx', sheet, { head, rows })
}
