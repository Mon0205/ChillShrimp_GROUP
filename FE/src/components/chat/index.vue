<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { api } from '../../services/api.js'
import { useAuth } from '../../composables/auth.js'
import { chatPrefill } from '../../composables/chat-prefill.js'

const props = defineProps({ farmId: { type: String, required: true } })
const router = useRouter()
const auth = useAuth()
const activeDraft = computed(() => {
  const draft = chatPrefill.value
  if (draft?.userId !== auth.user?.id || draft?.farmId !== props.farmId) return null
  return draft
})
const open = ref(false)
const input = ref('')
const messages = ref([])
const busy = ref(false)
const error = ref(null)
const launcher = ref(null)
const composer = ref(null)
const conversation = ref(null)
let request

function reset() {
  request?.abort()
  request = null
  messages.value = []
  input.value = ''
  error.value = null
  busy.value = false
}

watch(() => props.farmId, () => { reset(); if (open.value) loadHistory() })
watch(open, value => { if (value && !messages.value.length && !busy.value) loadHistory() })

watch([open, busy, () => messages.value.length], () => {
  if (conversation.value) conversation.value.scrollTop = conversation.value.scrollHeight
}, { flush: 'post' })

function handleComposerEnter(event) {
  if (event.shiftKey || event.isComposing) return
  event.preventDefault()
  void send()
}

async function toggleChat() {
  open.value = !open.value
  await nextTick()
  if (open.value) composer.value?.focus()
  else launcher.value?.$el?.focus()
}


async function loadHistory() {
  const controller = new AbortController()
  request = controller
  error.value = null
  busy.value = true
  try {
    const { data } = await api('/farms/' + encodeURIComponent(props.farmId) + '/chat', { signal: controller.signal })
    if (request === controller) messages.value = data.history.flatMap(turn => [
      { role: 'user', content: turn.question }, { role: 'assistant', content: turn.answer, turnId: turn.id },
    ])
  } catch (err) {
    if (request === controller && !controller.signal.aborted) {
      error.value = { message: err.message, retry: loadHistory }
    }
  } finally {
    if (request === controller) busy.value = false
  }
}
onBeforeUnmount(() => request?.abort())

function messageParts(content) {
  return content.split(/\*\*([^*\r\n]+)\*\*/).map((text, index) => ({
    text,
    bold: index % 2 === 1,
  }))
}

async function send(question = input.value) {
  const content = question.trim()
  if (!content || busy.value || content.length > 2000) return
  const controller = new AbortController()
  request = controller
  error.value = null
  busy.value = true
  const userMessage = { role: 'user', content }
  messages.value.push(userMessage)
  if (input.value.trim() === content) input.value = ''
  try {
    const { data } = await api('/farms/' + encodeURIComponent(props.farmId) + '/chat', {
      method: 'POST', signal: controller.signal,
      body: JSON.stringify({ message: content }),
    })
    if (request !== controller || controller.signal.aborted) return
    messages.value.push({ role: 'assistant', content: data.answer, turnId: data.id, webSearch: data.webSearch })
    if (data.draft && data.id && auth.user?.id) {
      chatPrefill.value = { ...data.draft, userId: auth.user.id, farmId: props.farmId, turnId: data.id }
      await reviewDraft(data.id)
    }
  } catch (err) {
    if (request !== controller || controller.signal.aborted) return
    messages.value.pop()
    if (!input.value.trim()) input.value = content
    error.value = { message: err.message, retry: () => send(content) }
  } finally {
    if (request === controller) busy.value = false
  }
}

async function reviewDraft(turnId) {
  const draft = activeDraft.value
  if (!draft || draft.turnId !== turnId) return
  error.value = null
  const farmId = props.farmId
  const userId = auth.user?.id
  try {
    await router.push({ path: '/care-logs', query: { tab: draft.kind } })
    const { path, query } = router.currentRoute.value
    if (path !== '/care-logs' || query.tab !== draft.kind || props.farmId !== farmId || auth.user?.id !== userId) {
      throw new Error('Care form navigation did not complete')
    }
    open.value = false
  } catch {
    error.value = { message: 'Không thể mở form nhật ký.', retry: () => reviewDraft(turnId) }
    open.value = true
  }
}
</script>

<template>
  <div class="chat-widget">
    <section v-show="open" id="farm-chat-panel" class="chat-panel" aria-labelledby="farm-chat-title" @keydown.esc.stop="toggleChat">
      <header class="chat-header">
        <span class="chat-avatar" aria-hidden="true"><v-icon icon="mdi-robot-happy-outline" size="23" /></span>
        <h2 id="farm-chat-title">Trợ lý ChillShrimp</h2>
        <v-btn icon="mdi-minus" size="small" variant="text" aria-label="Thu gọn chat" @click="toggleChat" />
      </header>

      <div ref="conversation" class="chat-body">
        <div v-if="!messages.length && !busy && !error" class="chat-welcome">
          <span class="chat-welcome-icon" aria-hidden="true"><v-icon icon="mdi-robot-happy-outline" size="32" /></span>
          <p>Mình là trợ lý của hệ thống <strong>ChillShrimp</strong>. Bạn cần mình giúp gì?</p>
        </div>
        <div role="log" aria-label="Cuộc trò chuyện" class="chat-messages">
          <div v-for="(message, index) in messages" :key="index" :class="['chat-message', message.role]">
            <template v-if="message.role === 'assistant'">
              <template v-for="(part, partIndex) in messageParts(message.content)" :key="partIndex">
                <strong v-if="part.bold">{{ part.text }}</strong><template v-else>{{ part.text }}</template>
              </template>
            </template>
            <template v-else>{{ message.content }}</template>
            <ol v-if="message.webSearch?.sources.length" class="chat-sources">
              <li v-for="source in message.webSearch.sources" :key="source.url" :value="source.index">
                <a :href="source.url" target="_blank" rel="noopener noreferrer">{{ source.title }}</a>
              </li>
            </ol>
            <div v-if="message.turnId && message.turnId === activeDraft?.turnId" class="mt-2">
              <v-btn size="small" variant="tonal" color="primary" @click="reviewDraft(message.turnId)">Mở form kiểm tra</v-btn>
            </div>
          </div>
        </div>
        <div v-if="busy" class="chat-status" role="status">
          <span class="chat-typing" aria-hidden="true"><i></i><i></i><i></i></span>
          {{ messages.length ? 'Đang trả lời…' : 'Đang tải cuộc trò chuyện…' }}
        </div>
      </div>

      <div class="chat-footer">
        <div v-if="error" class="chat-error">
          <span role="alert" :title="error.message">{{ error.message }}</span>
          <button type="button" :disabled="busy" @click="error.retry()">Thử lại</button>
        </div>

        <form class="chat-input" @submit.prevent="send()">
          <textarea ref="composer" v-model="input" rows="1" aria-label="Tin nhắn" placeholder="Nhập tin nhắn…" maxlength="2000" @keydown.enter="handleComposerEnter"></textarea>
          <v-btn class="chat-send" type="submit" icon="mdi-send-outline" size="small" color="primary" aria-label="Gửi tin nhắn" :disabled="!input.trim() || busy" />
        </form>
      </div>
    </section>

    <v-btn v-show="!open" ref="launcher" class="chat-launcher" icon="mdi-robot-happy-outline" color="primary" size="large"
      aria-label="Mở trợ lý AI" :aria-expanded="open" aria-controls="farm-chat-panel"
      @click="toggleChat" />
  </div>
</template>

<style scoped>
.chat-widget {
  --chat-ink: #143b33;
  --chat-accent: #087f6e;
  --chat-surface: #f6faf8;
  position: fixed;
  right: max(20px, env(safe-area-inset-right));
  bottom: max(20px, env(safe-area-inset-bottom));
  z-index: 1000;
  display: grid;
  justify-items: end;
  gap: 12px;
}
.chat-panel {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr) auto;
  width: min(384px, calc(100vw - 40px));
  height: min(556px, calc(100dvh - 64px));
  overflow: hidden;
  color: var(--chat-ink);
  background: #fff;
  border: 1px solid #d4e5de;
  border-radius: 22px;
  box-shadow: 0 18px 50px #153e3333, 0 4px 12px #153e3317;
}
.chat-header {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 13px 14px 13px 16px;
  color: #fff;
  background: linear-gradient(115deg, #075c51, #087f6e);
}
.chat-avatar {
  display: grid;
  place-items: center;
  flex: 0 0 40px;
  height: 40px;
  border: 1px solid #ffffff40;
  border-radius: 14px;
  background: #ffffff1c;
}
.chat-header h2 { flex: 1; margin: 0; font-size: 15px; font-weight: 750; }
.chat-body { padding: 16px; overflow-y: auto; overscroll-behavior: contain; background: var(--chat-surface); }
.chat-welcome {
  display: grid;
  justify-items: center;
  gap: 18px;
  max-width: 260px;
  margin: clamp(24px, 9vh, 76px) auto 0;
  text-align: center;
}
.chat-welcome-icon {
  display: grid;
  place-items: center;
  width: 66px;
  height: 66px;
  border: 1px solid #c8e7db;
  border-radius: 22px;
  color: #076e5f;
  background: linear-gradient(145deg, #edf9f2, #cfeee4);
  box-shadow: 0 8px 20px #087f6e18, inset 0 1px #fff;
}
.chat-welcome p { margin: 0; font-size: 16px; line-height: 1.55; }
.chat-messages { display: grid; gap: 11px; }
.chat-message {
  justify-self: start;
  max-width: 92%;
  border: 1px solid #deebe5;
  border-radius: 16px 16px 16px 5px;
  padding: 9px 12px;
  background: #fff;
  font-size: 14px;
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.chat-message.user {
  justify-self: end;
  border-color: #087263;
  border-radius: 16px 16px 5px 16px;
  color: #fff;
  background: #087263;
}
.chat-sources { margin: 8px 0 0; padding-inline-start: 20px; }
.chat-sources a { color: var(--chat-accent); }
.chat-status { display: flex; align-items: center; gap: 8px; margin-top: 11px; color: #426962; font-size: 12px; }
.chat-typing { display: inline-flex; gap: 3px; padding: 6px 8px; border-radius: 12px; background: #e0f0e8; }
.chat-typing i { width: 4px; height: 4px; border-radius: 50%; background: #417c70; }
.chat-footer { border-top: 1px solid #deebe5; background: #fff; }
.chat-error {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 8px 13px 0;
  color: rgb(var(--v-theme-error));
  font-size: 13px;
}
.chat-error span { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.chat-error button { flex: none; color: inherit; font-weight: 700; text-decoration: underline; }
.chat-input {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  padding: 11px 12px;
}
.chat-input textarea {
  flex: 1;
  min-width: 0;
  box-sizing: border-box;
  field-sizing: content;
  line-height: 22px;
  min-height: 40px;
  max-height: 84px;
  overflow-y: auto;
  resize: none;
  border: 1px solid #dceae4;
  border-radius: 14px;
  padding: 8px 12px;
  color: inherit;
  background: var(--chat-surface);
}
.chat-input textarea:focus { border-color: var(--chat-accent); outline: none; }
.chat-send { border-radius: 13px; }
.chat-launcher { border: 1px solid #ffffffa6; box-shadow: 0 7px 20px #0b635954; }
@media (max-width: 480px) {
  .chat-widget { right: max(12px, env(safe-area-inset-right)); bottom: max(12px, env(safe-area-inset-bottom)); }
  .chat-panel { width: min(384px, calc(100vw - 24px)); }
  .chat-input textarea { font-size: 16px; }
}
</style>
