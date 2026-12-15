import { computed, ref } from 'vue'
import { loadFarmContext, selectFarm, useFarmContext } from '../../../composables/farm-context.js'

export function useWaterLogs(tankId) {
  const farmContext = useFarmContext()
  const farms = ref([])
  const tanks = ref([])
  const logs = ref([])
  const pagination = ref({ total: 0, pageCount: 1 })
  const loading = ref(true)
  const listLoading = ref(false)
  const saving = ref(false)
  const error = ref('')
  const dialog = ref(false)
  const formRef = ref(null)
  const page = ref(1)
  const pageSize = ref(10)
  const filters = ref({ tankId, from: '', to: '' })

  const farmId = computed({ get: () => farmContext.farmId, set: selectFarm })
  const selectedFarm = computed(() => farms.value.find((farm) => farm.id === farmId.value))
  const role = computed(() => selectedFarm.value?.role || '')
  const canRecord = computed(() => ['OWNER', 'FARM_MANAGER', 'AREA_MANAGER', 'TECHNICIAN'].includes(role.value))

  function farmUrl(suffix = '') { return `/farms/${encodeURIComponent(farmId.value)}${suffix}` }
  async function loadFarms() {
    await loadFarmContext()
    farms.value = farmContext.farms
  }

  return {
    farmId, canRecord, farmUrl, loadFarms, tanks, logs, pagination,
    loading, listLoading, saving, error, dialog, formRef, page, pageSize, filters,
  }
}
