<script setup>
import MaintenanceAlerts from './MaintenanceAlerts.vue'
import { computed, inject, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { logout, useAuth } from '../../composables/auth.js'
import { selectFarm, useFarmContext } from '../../composables/farm-context.js'
import { showToast } from '../../composables/toast.js'

defineProps({ mobile: Boolean })
const emit = defineEmits(['toggle-navigation'])
const auth = useAuth()
const farmContext = useFarmContext()
const router = useRouter()
const alertBellTarget = inject('alertBellTarget')
const notifications = ref(null)
const signingOut = ref(false)
const initials = computed(() => (auth.user?.displayName || auth.user?.email || 'U').trim().slice(0, 2).toUpperCase())
const selectedFarm = computed(() => farmContext.farms.find((farm) => farm.id === farmContext.farmId))

onMounted(() => { alertBellTarget.value = notifications.value })
onBeforeUnmount(() => {
  if (alertBellTarget.value === notifications.value) alertBellTarget.value = null
})

async function signOut() {
  signingOut.value = true
  try {
    await logout()
    await router.replace('/login')
  } catch (error) {
    showToast(error.message, 'error')
  } finally {
    signingOut.value = false
  }
}
</script>

<template>
    <v-app-bar height="66" elevation="0" border="b" class="workspace-topbar">
      <v-app-bar-nav-icon v-if="mobile" class="navbar-toggle" aria-label="Mở điều hướng" @click="emit('toggle-navigation')" />
      <router-link class="navbar-brand" to="/dashboard" aria-label="ChillShrimp Dashboard"><span class="navbar-brand-mark"><img src="../../assets/login/logo.svg" alt="" width="32" height="32" /></span><span class="navbar-brand-copy">Chill<span>Shrimp</span></span></router-link>
      <v-spacer />
      <div class="topbar-actions">
        <MaintenanceAlerts compact :farm="selectedFarm" />
      <v-select
        v-if="farmContext.farms.length > 1"
        class="navbar-farm-select"
        aria-label="Trại đang làm việc"
        :model-value="farmContext.farmId"
        :items="farmContext.farms"
        item-title="name"
        item-value="id"
        density="compact"
        variant="outlined"
        prepend-inner-icon="mdi-home-outline"
        menu-icon="mdi-chevron-down"
        hide-details
        @update:model-value="selectFarm"
      />
      <v-chip v-else-if="selectedFarm" class="current-farm" variant="flat" prepend-icon="mdi-home-outline">
        {{ selectedFarm.name }}
      </v-chip>
      <div ref="notifications" class="navbar-notifications"></div>
      <v-menu location="bottom end" :offset="10">
        <template #activator="{ props }">
          <v-btn v-bind="props" class="navbar-account" variant="text" height="44" aria-label="Mở menu tài khoản" :append-icon="mobile ? undefined : 'mdi-chevron-down'">
            <v-avatar color="primary" variant="tonal" size="34">{{ initials }}</v-avatar>
            <span v-if="!mobile" class="user-copy">
              <strong>{{ auth.user?.displayName || 'Người dùng' }}</strong>
            </span>
          </v-btn>
        </template>
        <v-list min-width="280" rounded="lg">
          <v-list-item :title="auth.user?.displayName || 'Người dùng'" :subtitle="auth.user?.email" />
          <v-divider class="my-2" />
          <v-list-item to="/profile" prepend-icon="mdi-account-outline" title="Thông tin cá nhân" />
          <v-list-item
            prepend-icon="mdi-logout"
            :title="signingOut ? 'Đang đăng xuất...' : 'Đăng xuất'"
            :disabled="signingOut"
            base-color="error"
            @click="signOut"
          />
        </v-list>
      </v-menu>
      </div>
    </v-app-bar>
</template>

<style scoped>
.workspace-topbar{background:#fff!important}
@media(max-width:760px){.navbar-farm-select{margin-right:0;flex-basis:170px;min-width:100px}.current-farm{max-width:calc(100vw - 180px);font-size:11px}.workspace-topbar :deep(.v-toolbar__content){padding-inline:0}}
.workspace-topbar{border-bottom:1px solid #dce7e7!important;box-shadow:0 2px 12px #16433c04!important}
.workspace-topbar :deep(.v-toolbar__content){padding-inline:22px;gap:12px}
.navbar-brand{display:flex;align-items:center;gap:10px;flex-shrink:0;text-decoration:none;min-width:190px}
.navbar-brand-mark{display:grid;place-items:center;width:38px;height:38px;background:#075e58;border-radius:12px;box-shadow:0 3px 8px #075e581a}
.navbar-brand-copy{color:#154c46;font-size:21px;font-weight:750;letter-spacing:-.8px}.navbar-brand-copy>span{font-weight:500;color:#428579}
.topbar-actions{display:flex;align-items:center;gap:12px;min-width:0;max-width:70%}
.navbar-farm-select{width:228px;flex:0 1 228px;min-width:120px;font-size:12px}
.navbar-farm-select :deep(.v-field){border-radius:10px;background:#f4f8f7;color:#235b51;font-size:12px;--v-field-padding-start:12px;--v-field-padding-end:10px}
.navbar-farm-select :deep(.v-field__outline){--v-field-border-opacity:.12}.navbar-farm-select :deep(.v-field__prepend-inner .v-icon){font-size:19px;opacity:.8}.navbar-farm-select :deep(.v-field__input){min-height:42px;padding-block:9px}
.current-farm{height:42px!important;padding-inline:13px!important;border:1px solid #e1ebe7;border-radius:10px!important;background:#f4f8f7!important;color:#285d52;font-size:12px;font-weight:600;max-width:260px;min-width:0}.current-farm :deep(.v-chip__content){overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.current-farm :deep(.v-icon){font-size:19px}
.navbar-notifications{flex-shrink:0;display:flex;align-items:center}.navbar-notifications :deep(.v-btn){width:42px;height:42px;border-radius:10px;color:#416a62;background:#f4f8f7}
.navbar-account{padding-inline:12px 4px!important;border-left:1px solid #e1e9e6;border-radius:0!important;min-width:0!important;color:#284c46!important;letter-spacing:0;text-transform:none;flex-shrink:0}.navbar-account :deep(.v-btn__content){gap:10px}.navbar-account :deep(.v-btn__append){margin-inline:12px 0;font-size:13px;color:#79948c}.navbar-account :deep(.v-avatar){background:#e2eee8!important;color:#216451!important;font-size:11px;font-weight:700}.user-copy{font-size:12px;max-width:135px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.user-copy strong{font-weight:600}
.navbar-brand:focus-visible{outline:2px solid #167b69;outline-offset:4px;border-radius:8px}
.workspace-topbar {
  font-family: var(--workspace-font);
  background: linear-gradient(105deg, #f1faf5, #fff 48%) !important;
  border-bottom-color: #d7e8df !important;
}
.navbar-brand-mark {
  background: #0b6258;
  box-shadow: 0 3px 8px #104d4126;
}
.navbar-brand-copy { font-size: 23px; font-weight: 780; letter-spacing: -.05em; }
.navbar-brand-copy > span { color: #25806e; font-weight: inherit; }
.navbar-farm-select :deep(.v-field),
.current-farm,
.navbar-notifications :deep(button),
.navbar-account {
  font-family: var(--workspace-font);
  font-size: 13px;
}
.navbar-farm-select :deep(.v-field),
.current-farm,
.navbar-notifications :deep(button) {
  background: #eef7f2 !important;
}
.navbar-notifications :deep(button),
.navbar-account {
  border: 1px solid #dbe9e1;
  border-radius: 12px !important;
}
.navbar-account {
  padding-inline: 6px 10px !important;
  background: #fff;
}
.navbar-account :deep(.v-avatar) { background: #dff1e8 !important; }
.user-copy { font-size: 13px; }
.user-copy strong { font-weight: 700; }
@media(max-width:1000px){.workspace-topbar :deep(.v-toolbar__content){padding-inline:12px;gap:8px}.navbar-brand{min-width:0}.navbar-toggle{margin-inline:0!important;width:40px;height:40px}.topbar-actions{gap:8px;max-width:70%}.navbar-account{border:0;padding:0!important;width:42px}.navbar-farm-select{width:200px}.current-farm{max-width:210px}}
@media(max-width:600px){.workspace-topbar :deep(.v-toolbar__content){padding-inline:8px;gap:4px}.navbar-brand{gap:0}.navbar-brand-copy{display:none}.navbar-brand-mark{width:34px;height:34px;border-radius:10px}.navbar-brand-mark img{width:29px;height:29px}.topbar-actions{gap:6px;max-width:calc(100% - 86px)}.navbar-farm-select{width:145px;min-width:85px;flex-basis:145px}.navbar-farm-select :deep(.v-field__prepend-inner){display:none}.navbar-farm-select :deep(.v-field){font-size:11px;--v-field-padding-start:9px}.current-farm{max-width:145px;font-size:11px;padding-inline:9px!important}.current-farm :deep(.v-chip__prepend){display:none}.navbar-notifications :deep(.v-btn),.navbar-account{width:40px!important;min-width:40px!important}.user-copy{display:none}}
</style>
