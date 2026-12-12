<template>
  <main class="translate">
    <header class="translate-head">
      <div class="translate-head-row">
        <img class="translate-logo" :src="LOGO_URL" width="24" height="24" alt="" />
        <h1 class="translate-title">{{ t('textTranslate') }}</h1>
        <a class="translate-settings" :href="optionsUrl" target="_blank" rel="noopener" data-test="wt-text-settings">{{
          t('wtOpenModelSettings')
        }}</a>
      </div>
    </header>

    <div class="translate-body">
      <UiNotice tone="info" class="translate-notice">
        <p>{{ t('textTranslateHint') }}</p>
        <p class="ui-hint">{{ t('textTranslateMemoryHint') }}</p>
      </UiNotice>

      <UiNotice v-if="loadFailed" tone="error" live="assertive" :aria-busy="loadingConfig" class="translate-notice">
        <p>
          <span data-test="wt-text-load-error">{{ t('wtConfigUnreadable') }}</span>
        </p>
        <UiButton
          variant="default"
          :disabled="loadingConfig"
          :aria-busy="loadingConfig"
          data-test="wt-text-reload"
          @click="load"
          >{{ t(loadingConfig ? 'stateLoading' : 'uiRetry') }}</UiButton
        >
      </UiNotice>
      <UiNotice v-else-if="modelMissing" tone="warning" class="translate-notice">
        <p>
          <span data-test="wt-text-unconfigured">{{ t('wtNotConfigured') }}</span>
        </p>
        <UiButton :href="optionsUrl" target="_blank" rel="noopener" variant="default" data-test="wt-text-configure">{{
          t('wtConfigureNow')
        }}</UiButton>
      </UiNotice>

      <div class="translate-grid">
        <section class="translate-pane" aria-labelledby="wt-text-source-label">
          <div class="translate-pane-head">
            <span id="wt-text-source-label" class="ui-label">{{ t('wtSourceLanguage') }}</span>
            <UiSelect
              :model-value="source"
              :options="sourceOptions"
              aria-labelledby="wt-text-source-label"
              data-test="wt-text-source"
              @update:model-value="setLang('source', $event)"
            />
          </div>
          <label id="wt-text-input-label" class="ui-label" :for="INPUT_ID">{{ t('source') }}</label>
          <UiTextarea
            :id="INPUT_ID"
            ref="textInput"
            v-model="text"
            dir="auto"
            class="translate-input"
            data-test="wt-text-input"
            :placeholder="t('textTranslateEmpty')"
            :aria-invalid="tooLong ? 'true' : undefined"
            :aria-describedby="COUNT_ID"
            @input="invalidate"
            @keydown="onKeydown"
          />
          <p :id="COUNT_ID" class="translate-count ui-hint" :class="{ 'is-danger': tooLong }" data-test="wt-text-count">
            {{ t('textTranslateCount', { count: text.length }) }}
          </p>
        </section>

        <section
          class="translate-pane"
          aria-labelledby="wt-text-target-label"
          :aria-busy="busy"
          :data-wt-page-hidden="pageHidden ? '' : undefined"
        >
          <div class="translate-pane-head">
            <span id="wt-text-target-label" class="ui-label">{{ t('wtTargetLanguage') }}</span>
            <UiLanguagePicker
              :model-value="target"
              :label="t('wtTargetLanguage')"
              data-test="wt-text-target"
              @update:model-value="setLang('target', $event)"
            />
          </div>
          <label id="wt-text-result-label" class="ui-label" :for="RESULT_ID">{{ t('wtPanelResult') }}</label>
          <UiTextarea
            :id="RESULT_ID"
            :model-value="result"
            dir="auto"
            class="translate-result"
            data-test="wt-text-result"
            :placeholder="t('textTranslateResultEmpty')"
            readonly
            :aria-busy="busy"
          />
          <span v-if="busy" class="wt-progress" aria-hidden="true"><span /></span>
        </section>
      </div>

      <p v-if="busy" class="translate-status ui-hint" role="status" data-test="wt-text-busy">
        {{ t('wtPanelLoading') }}
      </p>
      <p v-else-if="result !== ''" class="translate-status ui-hint" role="status" data-test="wt-text-complete">
        {{ t('textTranslateComplete') }}
      </p>

      <UiNotice v-if="error !== ''" tone="error" live="assertive" class="translate-notice">
        <p>
          <span data-test="wt-text-error">{{ error }}</span>
        </p>
        <template v-if="requestFailed">
          <p class="ui-hint" data-test="wt-text-error-hint">{{ t(errorHintKey) }}</p>
          <UiButton
            ref="retryButton"
            variant="default"
            :disabled="submitDisabled"
            :aria-describedby="SUBMIT_HINT_ID"
            data-test="wt-text-retry"
            @click="submit"
            >{{ t('uiRetry') }}</UiButton
          >
        </template>
      </UiNotice>

      <footer class="translate-actions">
        <UiButton
          ref="translateButton"
          variant="primary"
          :disabled="submitDisabled"
          :aria-busy="busy"
          :aria-describedby="SUBMIT_HINT_ID"
          data-test="wt-text-translate"
          @click="submit"
          >{{ t('wtToolbarTranslate') }}</UiButton
        >
        <UiButton v-if="busy" ref="cancelButton" variant="default" data-test="wt-text-cancel" @click="invalidate">{{
          t('cancel')
        }}</UiButton>
        <UiButton
          variant="default"
          :disabled="result === ''"
          :aria-describedby="result === '' ? COPY_HINT_ID : undefined"
          data-test="wt-text-copy"
          @click="copy"
          >{{ t('wtToolbarCopy') }}</UiButton
        >
        <span :id="COPY_HINT_ID" hidden>{{ t('textTranslateResultEmpty') }}</span>
        <UiButton variant="invisible" data-test="wt-text-clear" @click="clear">{{ t('textTranslateClear') }}</UiButton>
        <ToastHost class="translate-feedback" />
        <p :id="SUBMIT_HINT_ID" class="translate-submit-hint ui-hint" data-test="wt-text-submit-hint">
          {{ submitHintText }}
        </p>
      </footer>
    </div>
  </main>
</template>

<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
  type ComponentPublicInstance,
} from 'vue'
import { browser } from 'wxt/browser'
import ToastHost from '../../components/ToastHost.vue'
import { createToastSource } from '../../components/toast'
import { useI18n, useUiPreferencesSync } from '../../components/ui-preferences'
import UiButton from '../../components/ui/UiButton.vue'
import UiNotice from '../../components/ui/UiNotice.vue'
import UiSelect from '../../components/ui/UiSelect.vue'
import UiTextarea from '../../components/ui/UiTextarea.vue'
import type { UiSelectOption } from '../../components/ui/types'
import { useSettings } from '../../components/useSettings'
import type { MessageKey } from '../../i18n'
import { copySelectionText } from '../../translation/clipboard'
import { closePageSession, sendTranslationMessage } from '../../translation/client'
import type { TranslationConfig } from '../../translation/config'
import { MAX_REQUEST_TIMEOUT_MS, QUEUE_WAIT_LIMIT_MS, type FailureCode } from '../../translation/failure'
import { createId } from '../../translation/id'
import {
  isTranslationReply,
  TEXT_STREAM_PORT,
  type TranslationFailure,
  type TranslationMessage,
  type TranslationReply,
} from '../../translation/messages'
import UiLanguagePicker from '../../components/ui/UiLanguagePicker.vue'
import {
  TARGET_LANGUAGES,
  TARGET_LANGUAGE_NATIVE_LABEL,
  type SourceLanguage,
  type TargetLanguage,
} from '../../translation/target-language'

const MAX_TEXT = 6000,
  INPUT_ID = 'wt-text-input',
  RESULT_ID = 'wt-text-result',
  COUNT_ID = 'wt-text-count',
  SUBMIT_HINT_ID = 'wt-text-submit-hint',
  COPY_HINT_ID = 'wt-text-copy-hint',
  LOGO_URL = '/icon/48.png'
const FAILURE_KEYS: Partial<Record<FailureCode, MessageKey>> = {
  auth: 'wtConnAuth',
  timeout: 'wtConnTimeout',
  queue_timeout: 'wtConnTimeout',
  network: 'wtConnNetwork',
  disconnected: 'wtConnNetwork',
  not_found: 'wtConnNotFound',
  rate_limited: 'wtConnRateLimited',
  queue_full: 'wtConnRateLimited',
  queue_paused: 'wtConnRateLimited',
  bad_output: 'wtAssistInvalidResult',
}
const RECOVERY_KEYS: Partial<Record<FailureCode, MessageKey>> = {
  auth: 'wtConnRecoveryAuth',
  not_found: 'wtConnRecoveryNotFound',
  rate_limited: 'wtConnRecoveryRateLimited',
  queue_full: 'wtConnRecoveryRateLimited',
  queue_paused: 'wtConnRecoveryRateLimited',
}

useUiPreferencesSync()
const { t, language } = useI18n(),
  { settings } = useSettings(),
  toast = createToastSource()
const text = ref(''),
  result = ref(''),
  source = ref<SourceLanguage>('auto'),
  target = ref<TargetLanguage>('zh-CN'),
  error = ref('')
const busy = ref(false),
  pageHidden = ref(document.hidden),
  requestFailed = ref(false),
  errorHintKey = ref<MessageKey>('textTranslateErrorHint')
const loadFailed = ref(false),
  loadingConfig = ref(false),
  config = shallowRef<TranslationConfig>()
const textInput = useTemplateRef<{ focus(): void }>('textInput'),
  translateButton = useTemplateRef<ComponentPublicInstance>('translateButton')
const retryButton = useTemplateRef<ComponentPublicInstance>('retryButton'),
  cancelButton = useTemplateRef<ComponentPublicInstance>('cancelButton')
let epoch = 0,
  configEpoch = 0,
  requestId: string | undefined,
  stopStream: (() => void) | undefined,
  disposed = false,
  languagesDirty = false,
  defaultsApplied = false

const modelMissing = computed(() => !!config.value && (!config.value.baseUrl || !config.value.model))
const tooLong = computed(() => text.value.length > MAX_TEXT)
const submitDisabled = computed(
  () => busy.value || !config.value || loadFailed.value || modelMissing.value || tooLong.value || !text.value.trim(),
)
const submitReason = computed<MessageKey | ''>(() =>
  !config.value && !loadFailed.value
    ? 'stateLoading'
    : loadFailed.value
      ? 'wtConfigUnreadable'
      : modelMissing.value
        ? 'wtNotConfigured'
        : tooLong.value
          ? 'textTranslateTooLong'
          : !text.value.trim()
            ? 'textTranslateEmpty'
            : '',
)
const shortcutKey = /mac|iphone|ipad/i.test(window.navigator.platform) ? '⌘+Enter' : 'Ctrl+Enter'
const submitHintText = computed(() =>
  submitReason.value ? t(submitReason.value) : t('textTranslateKeyHint', { key: shortcutKey }),
)
const targetOptions = computed<readonly UiSelectOption[]>(() =>
  TARGET_LANGUAGES.map((value) => ({ value, label: TARGET_LANGUAGE_NATIVE_LABEL[value], lang: value })),
)
const sourceOptions = computed<readonly UiSelectOption[]>(() => [
  { value: 'auto', label: t('wtSourceAuto') },
  ...targetOptions.value,
])
const optionsUrl = `${browser.runtime.getURL('/options.html')}#wt-title`

function invalidate(): void {
  epoch += 1
  const id = requestId
  requestId = undefined
  if (stopStream) stopStream()
  else if (id !== undefined) void sendTranslationMessage({ type: 'wt:cancel-assist', requestId: id })
  busy.value = false
  result.value = ''
  error.value = ''
  requestFailed.value = false
}
function failureText(r: TranslationFailure): string {
  if (language.value === 'zh-CN') return r.error
  const k = r.code ? FAILURE_KEYS[r.code] : undefined
  return k ? t(k) : r.code === 'server' || !r.error ? t('wtRetryBubbleTitle') : `${t('wtRetryBubbleTitle')}: ${r.error}`
}
const buttonOf = (el: ComponentPublicInstance | null): HTMLButtonElement | undefined =>
  el?.$el instanceof HTMLButtonElement ? el.$el : undefined
const onKeydown = (e: KeyboardEvent) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing && e.keyCode !== 229) {
    e.preventDefault()
    void submit()
  }
}
const clear = () => {
  invalidate()
  text.value = ''
  void nextTick(() => textInput.value?.focus())
}
const setLang = (kind: 'source' | 'target', v: string) => {
  if (kind === 'source') source.value = v as SourceLanguage
  else target.value = v as TargetLanguage
  languagesDirty = true
  invalidate()
}

async function submit(): Promise<void> {
  if (disposed || busy.value || loadFailed.value) return
  const failMsg: MessageKey | '' = !text.value.trim()
    ? 'textTranslateEmpty'
    : text.value.length > MAX_TEXT
      ? 'textTranslateTooLong'
      : modelMissing.value
        ? 'wtNotConfigured'
        : ''
  if (failMsg) {
    requestFailed.value = false
    error.value = t(failMsg)
    return
  }
  if (!config.value) return
  const generation = ++epoch,
    id = createId()
  requestId = id
  busy.value = true
  error.value = ''
  requestFailed.value = false
  result.value = ''
  const msg = {
    type: 'wt:translate-text' as const,
    text: text.value,
    sourceLanguage: source.value,
    targetLanguage: target.value,
    requestId: id,
  }
  const reply = await (tryStreamTranslate(msg, generation) ?? sendTranslationMessage(msg))
  if (disposed || generation !== epoch) return
  busy.value = false
  requestId = undefined
  if (reply.ok) result.value = reply.texts[0] ?? ''
  else {
    result.value = ''
    error.value = failureText(reply)
    errorHintKey.value = (reply.code && RECOVERY_KEYS[reply.code]) ?? 'textTranslateErrorHint'
    requestFailed.value = true
  }
}

type TextRequest = Extract<TranslationMessage, { type: 'wt:translate-text' }>
function tryStreamTranslate(msg: TextRequest, gen: number): Promise<TranslationReply<'wt:translate-text'>> | undefined {
  let port: ReturnType<typeof browser.runtime.connect>
  try {
    port = browser.runtime.connect({ name: TEXT_STREAM_PORT })
    if (!port?.onMessage?.addListener || !port.onDisconnect?.addListener || !port.postMessage) {
      port?.disconnect()
      return undefined
    }
  } catch {
    return undefined
  }
  return new Promise((resolve) => {
    const disc: TranslationFailure = { ok: false, error: '无法连接扩展后台，请重试或刷新页面', code: 'disconnected' }
    const timeout = setTimeout(() => finish(disc), QUEUE_WAIT_LIMIT_MS.interactive + MAX_REQUEST_TIMEOUT_MS + 7000)
    const stop = () => finish({ ok: false, error: '已取消', code: 'cancelled' })
    const finish = (r: TranslationReply<'wt:translate-text'>) => {
      if (stopStream !== stop) return
      stopStream = undefined
      clearTimeout(timeout)
      try {
        port.disconnect()
      } catch {
        /* ignore */
      }
      resolve(r)
    }
    stopStream = stop
    port.onDisconnect.addListener(() => {
      void browser.runtime.lastError
      finish(disc)
    })
    port.onMessage.addListener((raw: unknown) => {
      if (stopStream !== stop || disposed || gen !== epoch || typeof raw !== 'object' || !raw) return
      const m = raw as Record<string, unknown>
      if (m.requestId !== msg.requestId) return
      if (m.type === 'delta' && typeof m.text === 'string') result.value = m.text
      else if (m.type === 'result' && isTranslationReply(m.reply, msg)) finish(m.reply)
      else finish(disc)
    })
    try {
      port.postMessage(msg)
    } catch {
      finish(disc)
    }
  })
}

async function copy(): Promise<void> {
  if (result.value) {
    const ok = await copySelectionText(result.value)
    if (!disposed) toast.show(ok ? 'success' : 'danger', ok ? 'wtToolbarCopied' : 'wtToolbarCopyFailed')
  }
}
async function load(): Promise<void> {
  const g = ++configEpoch
  loadingConfig.value = true
  const r = await sendTranslationMessage({ type: 'wt:get-config' })
  if (disposed || g !== configEpoch) return
  loadingConfig.value = false
  if (!r.ok || !r.config) {
    loadFailed.value = true
    return
  }
  loadFailed.value = false
  config.value = r.config
  if (!defaultsApplied) {
    defaultsApplied = true
    if (!languagesDirty) {
      source.value = r.config.inputSourceLanguage
      target.value = r.config.inputTargetLanguage
    }
  }
}
const onFocus = () => void load(),
  onPageHide = () => {
    invalidate()
    closePageSession()
  },
  onVisibilityChange = () => {
    pageHidden.value = document.hidden
  }

watch(
  [language, settings],
  () => {
    document.title = t('textTranslate')
  },
  { immediate: true },
)
watch(busy, (now) => {
  document.removeEventListener('visibilitychange', onVisibilityChange)
  if (now) {
    onVisibilityChange()
    document.addEventListener('visibilitychange', onVisibilityChange)
  }
  const active = document.activeElement
  if (!active) return
  if (now) {
    if (active === buttonOf(translateButton.value) || active === buttonOf(retryButton.value))
      void nextTick(() => buttonOf(cancelButton.value)?.focus())
  } else if (active === buttonOf(cancelButton.value))
    void nextTick(() => {
      const n = buttonOf(translateButton.value)
      if (n && !n.disabled) n.focus()
      else textInput.value?.focus()
    })
})
onMounted(() => {
  window.addEventListener('focus', onFocus)
  window.addEventListener('pagehide', onPageHide)
  void load()
})
onBeforeUnmount(() => {
  disposed = true
  configEpoch += 1
  window.removeEventListener('focus', onFocus)
  window.removeEventListener('pagehide', onPageHide)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  invalidate()
  closePageSession()
})
</script>

<style scoped>
.translate {
  display: flex;
  flex-direction: column;
  min-height: 100dvh;
  color: var(--gcn-fg);
  background: var(--gcn-bg);
}
.translate-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 16px;
  width: 100%;
  max-width: 1120px;
  margin: 0 auto;
  padding: 0 24px 24px;
}
.translate-head {
  padding: 20px 24px 12px;
}
.translate-head-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  max-width: 1120px;
  margin: 0 auto;
}
.translate-logo {
  flex: none;
  border-radius: 6px;
}
.translate-title {
  flex: 1;
  min-width: 0;
  font-size: 20px;
  font-weight: 600;
}
.translate-settings {
  flex: none;
  font-size: 13px;
  color: var(--gcn-accent);
  text-decoration: none;
}
.translate-settings:hover {
  text-decoration: underline;
}
.translate-notice :deep(.ui-notice-body) {
  display: grid;
  gap: 10px;
  justify-items: start;
}
.translate-notice p,
.translate-count,
.translate-status {
  margin: 0;
}
.translate-count,
.translate-status {
  font-variant-numeric: tabular-nums;
}
.translate-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  flex: 1;
  align-items: stretch;
}
.translate-pane {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  padding: 14px;
  border: 1px solid var(--gcn-border-muted);
  border-radius: var(--gcn-radius-lg);
  background: var(--gcn-bg-muted);
  box-shadow: var(--gcn-shadow-sm);
}
.translate-pane-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.translate-pane-head .ui-label {
  flex: none;
}
.translate-pane-head :deep(.ui-select) {
  min-width: 0;
}
.translate-input,
.translate-result {
  flex: 1;
  width: 100%;
  min-height: 300px;
  resize: vertical;
  white-space: pre-wrap;
  unicode-bidi: plaintext;
}
@media (max-width: 720px) {
  .translate-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .translate-input,
  .translate-result {
    min-height: 240px;
  }
}
.translate-count {
  text-align: end;
}
.translate-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.translate-submit-hint {
  flex-basis: 100%;
  margin: 0;
}
.translate-feedback {
  position: static;
  align-items: flex-start;
  max-width: 100%;
}
.translate-feedback:empty {
  display: none;
}
</style>
