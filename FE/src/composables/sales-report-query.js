import { useRoute, useRouter } from 'vue-router'

export function useSalesReportQuery({ from, to, period, combined }) {
  const route = useRoute()
  const router = useRouter()

  return function syncQuery() {
    const query = { ...route.query, from: from.value, to: to.value }
    if (period.value === 'month') delete query.period
    else query.period = period.value
    if (combined) {
      if (combined.value) query.scope = 'all'
      else delete query.scope
    }
    router.replace({ query })
  }
}
