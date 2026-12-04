<script setup>
import { singleFlight } from '../../utils/single-flight.js'
import { required, emailRule, passwordRule, matchingPassword, otpRule } from '../../utils/validation.js'
import { computed, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { login } from '../../composables/auth.js'
import { api } from '../../services/api.js'
import { showToast } from '../../composables/toast.js'

const route = useRoute(), router = useRouter()
const email = ref(route.query.email || ''), password = ref(''), showPassword = ref(false)
const loading = ref(false), error = ref('')
const forgotDialog = ref(false), otpSent = ref(false), sendingOtp = ref(false), resetting = ref(false)
const forgotEmail = ref(email.value), otp = ref(''), newPassword = ref(''), confirmPassword = ref('')
const forgotError = ref(''), forgotSuccess = ref('')
const otpExpiresAt = ref(0), now = ref(Date.now())
const secondsLeft = computed(() => Math.max(0, Math.ceil((otpExpiresAt.value - now.value) / 1000)))
const timer = setInterval(() => { now.value = Date.now() }, 1000)
onUnmounted(() => clearInterval(timer))
watch(error, (message) => { if (message) { showToast(message, 'error'); error.value = '' } })
watch(forgotError, (message) => { if (message) { showToast(message, 'error'); forgotError.value = '' } })
watch(forgotSuccess, (message) => { if (message) { showToast(message, 'success'); forgotSuccess.value = '' } })

async function submit(event) {
  if (event?.then && !(await event).valid) return
  if (loading.value) return
  error.value = ''; loading.value = true
  try {
    await login(email.value, password.value)
    await router.replace(typeof route.query.redirect === 'string' ? route.query.redirect : '/dashboard')
  } catch (err) { error.value = err.message }
  finally { loading.value = false }
}

function openForgotPassword() {
  forgotEmail.value = email.value
  otpSent.value = false; otp.value = ''; newPassword.value = ''; confirmPassword.value = ''
  forgotError.value = ''; forgotSuccess.value = ''; forgotDialog.value = true
}

async function sendOtp(event) {
  if (event?.then && !(await event).valid) return
  if (sendingOtp.value || resetting.value) return
  if (!/^\S+@\S+\.\S+$/.test(forgotEmail.value.trim())) { forgotError.value = 'Vui lòng nhập email hợp lệ.'; return }
  forgotError.value = ''; forgotSuccess.value = ''; sendingOtp.value = true
  try {
    const result = await api('/users/password-otp', { method: 'POST', body: JSON.stringify({ email: forgotEmail.value }) })
    otpExpiresAt.value = new Date(result.data.expiresAt).getTime()
    now.value = Date.now(); otp.value = ''
    otpSent.value = true
    forgotSuccess.value = `Đã gửi mã OTP tới ${forgotEmail.value}.`
  } catch (err) { forgotError.value = err.message }
  finally { sendingOtp.value = false }
}

async function resetPassword(event) {
  if (event?.then && !(await event).valid) return
  forgotError.value = ''; forgotSuccess.value = ''
  if (resetting.value || sendingOtp.value) return
  resetting.value = true
  try {
    await api('/users/password-otp/reset', { method: 'POST', body: JSON.stringify({ email: forgotEmail.value, otp: otp.value, newPassword: newPassword.value, confirmPassword: confirmPassword.value }) })
    email.value = forgotEmail.value; password.value = ''
    forgotSuccess.value = 'Đặt lại mật khẩu thành công. Bạn có thể đăng nhập bằng mật khẩu mới.'
    setTimeout(() => { forgotDialog.value = false }, 1200)
  } catch (err) { forgotError.value = err.message }
  finally { resetting.value = false }
}
</script>

<template>
  <main class="auth-page">
    <div class="landscape" aria-hidden="true"><img src="../../assets/login/hatchery-background.webp" alt="" width="1536" height="1024" fetchpriority="high" /></div>
    <header class="auth-header"><a class="brand" href="/login" aria-label="ChillShrimp" translate="no"><span class="brand-symbol"><img src="../../assets/login/logo.svg" alt="" width="30" height="30" /></span><span class="brand-name">Chill<span>Shrimp</span></span></a></header>
    <div class="auth-layout">
      <section class="story-copy" aria-label="Giới thiệu ChillShrimp">
        <h2>Quản lý trại giống từ ao ương đến ngày xuất bán</h2>
        <p>Giống khỏe hôm nay, vững vụ ngày mai.</p>
      </section>
    <v-card class="auth-card" elevation="0">
      <h1>Đăng nhập</h1>
      <p class="muted intro">Dùng email tài khoản để vào hệ thống.</p>
      <v-form class="auth-form" @submit.prevent="singleFlight(submit, $event)">
        <label class="auth-field-label" for="login-email">Email</label>
        <v-text-field id="login-email" :rules="[required('email'), emailRule]" v-model="email" type="email" autocomplete="email" prepend-inner-icon="mdi-email-outline" placeholder="Nhập email của bạn" density="comfortable" variant="outlined" hide-details="auto" required />
        <div class="password-label"><label class="auth-field-label" for="login-password">Mật khẩu</label><v-btn variant="text" class="forgot-link" type="button" @click="openForgotPassword">Quên mật khẩu?</v-btn></div>
        <v-text-field id="login-password" :rules="[required('mật khẩu')]" v-model="password" :type="showPassword ? 'text' : 'password'" autocomplete="current-password" prepend-inner-icon="mdi-lock-outline" placeholder="Nhập mật khẩu" density="comfortable" variant="outlined" hide-details="auto" required>
          <template #append-inner>
            <v-btn variant="text" type="button" size="small" :icon="showPassword ? 'mdi-eye' : 'mdi-eye-off'" :aria-label="showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'" :aria-pressed="showPassword" @click="showPassword = !showPassword" />
          </template>
        </v-text-field>
        <v-btn type="submit" color="primary" size="large" block append-icon="mdi-arrow-right" :loading="loading">Đăng nhập</v-btn>
      </v-form>
      <div class="invite-note"><v-icon icon="mdi-account-group-outline" size="20" aria-hidden="true" /><p><strong>Chưa có tài khoản?</strong> Liên hệ quản trị viên trại để nhận lời mời.</p></div>
    </v-card>
    </div>
    <footer class="auth-footer">© {{ new Date().getFullYear() }} ChillShrimp</footer>
    <v-dialog v-model="forgotDialog" max-width="480" aria-labelledby="forgot-title">
      <v-card class="forgot-card" elevation="0">
        <div class="forgot-heading"><div><span>KHÔI PHỤC TÀI KHOẢN</span><h2 id="forgot-title">Quên mật khẩu</h2></div><v-btn variant="text" type="button" aria-label="Đóng" @click="forgotDialog = false" icon="mdi-close" /></div>
        <p class="muted">Nhận mã OTP qua email để đặt lại mật khẩu.</p>
        <v-form v-if="!otpSent" class="forgot-form" @submit.prevent="singleFlight(sendOtp, $event)">
          <label class="auth-field-label" for="forgot-email">Email tài khoản</label>
          <v-text-field id="forgot-email" :rules="[required('email'), emailRule]" v-model="forgotEmail" type="email" autocomplete="email" hide-details="auto" required />
          <v-btn type="submit" color="primary" size="large" block :loading="sendingOtp">Gửi mã OTP</v-btn>
        </v-form>
        <v-form v-else class="forgot-form" @submit.prevent="singleFlight(resetPassword, $event)">
          <div class="sent-to">Mã đã gửi tới <strong>{{ forgotEmail }}</strong></div>
          <p role="status">{{ secondsLeft > 0 ? `Mã OTP còn hiệu lực ${secondsLeft} giây.` : 'Mã OTP đã hết hạn. Vui lòng gửi mã mới.' }}</p>
          <label class="auth-field-label" id="forgot-otp-label">Mã OTP</label>
          <v-input :model-value="otp" :rules="[otpRule]" hide-details="auto"><template #default="{ isValid }"><v-otp-input aria-labelledby="forgot-otp-label" v-model="otp" :length="6" type="number" :error="isValid.value === false" /></template></v-input>
          <label class="auth-field-label" for="forgot-new-password">Mật khẩu mới</label>
          <v-text-field id="forgot-new-password" :rules="[passwordRule]" v-model="newPassword" type="password" autocomplete="new-password" required />
          <label class="auth-field-label" for="forgot-confirm-password">Xác nhận mật khẩu mới</label>
          <v-text-field id="forgot-confirm-password" :rules="[required('xác nhận mật khẩu'), matchingPassword(() => newPassword)]" v-model="confirmPassword" type="password" autocomplete="new-password" hide-details="auto" required />
          <v-btn type="submit" color="primary" size="large" block :loading="resetting">Đặt lại mật khẩu</v-btn>
          <v-btn variant="text" class="resend-link" type="button" :disabled="sendingOtp || resetting" @click="sendOtp">Gửi lại mã OTP</v-btn>
        </v-form>
      </v-card>
    </v-dialog>
  </main>
</template>

<style scoped>
.auth-page {
  min-height: 100svh;
  display: grid;
  grid-template-columns: minmax(0, 1.08fr) minmax(0, 1fr);
  grid-template-rows: auto 1fr auto;
  position: relative;
  isolation: isolate;
  background: #143e36;
  color: #153d38;
  font-family: var(--workspace-font);
}
.landscape { position: absolute; inset: 0; z-index: -1; background: #143e36; }
.landscape img { display: block; width: 100%; height: 100%; object-fit: cover; object-position: 42% center; }
.landscape::after {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(90deg, #092e2459, #092e2433 52%, #092e2466), linear-gradient(0deg, #092e24df, transparent 65%);
}
.auth-header { grid-column: 1 / -1; grid-row: 1; padding: 34px clamp(24px, 5vw, 76px) 0; }
.brand { display: inline-flex; align-items: center; gap: 11px; color: #fff; text-decoration: none; }
.brand-symbol {
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  border-radius: 13px;
  background: #0b6258;
}
.brand-name { font-size: 24px; font-weight: 780; letter-spacing: -.05em; }
.brand-name > span { color: #abebd6; }
.auth-layout { display: contents; }
.story-copy {
  grid-column: 1;
  grid-row: 2;
  align-self: end;
  padding: clamp(28px, 5vw, 76px);
  color: #fff;
}
.story-copy h2 { margin: 0; font-size: clamp(32px, 4vw, 57px); line-height: 1.14; letter-spacing: -.04em; text-wrap: balance; }
.story-copy p { margin: 12px 0 0; color: #ecf8f2; font-size: clamp(15px, 1.3vw, 19px); }
.auth-card {
  grid-column: 2;
  grid-row: 2;
  place-self: center;
  width: min(100% - 48px, 440px);
  margin-block: 28px;
  padding: 34px;
  border: 1px solid #dce9e3 !important;
  border-radius: 22px !important;
  background: #fff !important;
  box-shadow: 0 22px 64px #0b28276b !important;
}
.auth-card h1 { margin: 0; color: #174b43; font-size: clamp(29px, 3vw, 38px); font-weight: 760; line-height: 1.2; letter-spacing: -.045em; }
.muted { color: #4d6b63; }
.intro { font-size: 14px; margin: 9px 0 25px; }
.auth-form { display: grid; gap: 8px; }
.auth-field-label { color: #2b5249; font-size: 13px; font-weight: 700; }
.password-label { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 8px; }
.auth-form :deep(.v-field) { border-radius: 11px; background: #f9fcfa; }
.auth-form :deep(.v-field__outline) { color: #c5dbd1; }
.auth-form :deep(.v-field--focused .v-field__outline) { color: #087f6e; }
.auth-form :deep(input) { font-family: inherit; font-size: 15px; min-width: 0; }
.auth-form :deep(input::placeholder) { color: #576f67; opacity: 1; }
.auth-form :deep(.v-field__prepend-inner) { color: #3a7468; }
.auth-form > .v-btn[type="submit"] { min-height: 49px; margin-top: 12px; border-radius: 11px; font-size: 14px; font-weight: 700; }
.forgot-link,.resend-link { color: #087565; font-size: 12px; font-weight: 700; }
.auth-form .forgot-link { min-width: 0; padding-inline: 4px; }
.invite-note { display: flex; align-items: flex-start; gap: 10px; margin-top: 23px; padding-top: 17px; border-top: 1px solid #e4eee8; color: #4d6b63; font-size: 12px; line-height: 1.55; }
.invite-note p { margin: 0; }
.invite-note strong { color: #174b43; }
.auth-footer { grid-column: 1 / -1; grid-row: 3; display:flex; justify-content:space-between; gap: 12px; padding: 0 clamp(24px, 5vw, 76px) 24px; color: #e8f8f0; font-size: 11px; }
.forgot-card { padding: 28px; border-radius: 16px !important; font-family: var(--workspace-font); }
.forgot-heading { display:flex; align-items:flex-start; justify-content:space-between; gap:20px; }
.forgot-heading span { color:#087f6e; font-size:10px; font-weight:700; letter-spacing:.1em; }
.forgot-heading h2 { margin:5px 0 0; color:#174b43; font-size:24px; }
.forgot-form { display:grid; gap:9px; margin-top:22px; }
.forgot-form > .v-btn { min-height:46px; margin-top:10px; }
.sent-to { padding:11px 13px; border-radius:8px; color:#365e51; background:#edf6f1; font-size:13px; overflow-wrap:anywhere; }
.forgot-card > .muted,.forgot-form > p { font-size:13px; }
@media (max-width: 760px) {
  .auth-page { grid-template-columns: minmax(0, 1fr); }
  .story-copy { display: none; }
  .landscape::after { background: #092e2477; }
  .auth-header,.auth-card,.auth-footer { grid-column: 1; }
  .auth-header { padding: 24px 18px 0; }
  .auth-card { width: min(100% - 36px, 440px); padding: 23px; }
  .auth-form :deep(input) { font-size: 16px; }
  .auth-footer { padding: 0 18px 20px; }
  .forgot-card { padding: 22px; }
}
</style>
