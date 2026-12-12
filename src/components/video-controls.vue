<template>
  <section
    class="video-controls"
    :aria-labelledby="view === 'endpoint' ? 'wt-video-asr-title' : 'wt-video-audio-title'"
  >
    <template v-if="view !== 'endpoint'">
      <UiSwitch
        v-if="config"
        :checked="config.videoSubtitleEnabled"
        :disabled="locked"
        :label="media ? t('popupCaptionMaster') : copy.wtVideoCaptions"
        data-test="wt-video-captions"
        @change="saveCaptions"
      />
      <VideoAudioAction v-if="media?.scene === 'meeting'" v-bind="audioButton" primary @activate="changeAudio" />
      <VideoSceneControls
        v-if="media"
        :media="media"
        :config="config"
        :disabled="locked"
        :master-enabled="masterEnabled"
        :refresh-scene="refreshScene"
        @language="savePreference"
        @busy="mediaBusy = $event"
      />
      <VideoAudioAction v-if="media?.scene !== 'meeting'" v-bind="audioButton" @activate="changeAudio" />
      <p id="wt-video-state" class="ui-hint" role="status">
        {{ stateLabel }} <bdi v-if="audio?.url">{{ normalizeOrigin(audio.url) }}</bdi>
      </p>
      <p id="wt-video-disclosure" class="ui-hint">
        {{ copy.wtVideoAudioHint }} <span v-if="!audio?.active">{{ copy.wtVideoAudioReopen }}</span>
      </p>
    </template>

    <form
      v-if="settings && view !== 'video'"
      aria-labelledby="wt-video-asr-title"
      class="asr-form"
      @submit.prevent="saveAsr"
      @input="editAsr"
    >
      <h3 id="wt-video-asr-title" class="ui-subtitle">{{ copy.wtVideoAsrSettings }}</h3>
      <label>
        <span class="ui-label">{{ copy.wtVideoAsrBaseUrl }}</span>
        <UiInput
          v-model="draftBase"
          :disabled="locked || !config"
          placeholder="https://speech.example.com"
          spellcheck="false"
          dir="ltr"
          aria-describedby="wt-asr-url-hint"
          data-test="wt-video-asr-base"
        />
      </label>
      <p id="wt-asr-url-hint" class="ui-hint">{{ copy.wtVideoAsrUrlHint }}</p>
      <label>
        <span class="ui-label">{{ copy.wtVideoAsrModel }}</span>
        <UiInput
          v-model="draftModel"
          :disabled="locked || !config"
          placeholder="whisper-1"
          maxlength="200"
          spellcheck="false"
          dir="auto"
          data-test="wt-video-asr-model"
        />
      </label>
      <label>
        <span class="ui-label">{{ copy.wtVideoAsrApiKey }}</span>
        <input
          ref="keyInput"
          class="ui-field"
          type="password"
          autocomplete="new-password"
          spellcheck="false"
          :disabled="locked || !config || removeKey"
          dir="ltr"
          aria-describedby="wt-asr-key-hint"
          data-test="wt-video-asr-key"
        />
      </label>
      <p id="wt-asr-key-hint" class="ui-hint">{{ copy.wtVideoAsrKeyHint }}</p>
      <label class="remove-key">
        <input v-model="removeKey" type="checkbox" :disabled="locked || !config" @change="clearKeyInput" />
        {{ t('wtDeleteKey') }}
      </label>
      <UiButton type="submit" size="sm" :disabled="locked || !config" data-test="wt-video-asr-save">{{
        t('save')
      }}</UiButton>
    </form>
    <p v-if="error" class="video-error" role="alert">{{ error }}</p>
    <p v-if="saved" class="ui-hint" role="status">{{ copy.wtVideoAsrSaved }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { browser } from 'wxt/browser'
import { captionMessages as en } from '../i18n/en'
import { captionMessages as ja } from '../i18n/ja'
import { captionMessages as ko } from '../i18n/ko'
import { captionMessages as zhCN } from '../i18n/zh-CN'
import { captionMessages as zhTW } from '../i18n/zh-TW'
import { sendTranslationMessage } from '../translation/client'
import {
  hostPermissionPattern,
  isModelId,
  normalizeBaseUrl,
  normalizeOrigin,
  watchTranslationConfig,
  type TranslationConfig,
} from '../translation/config'
import { localizeBackgroundError } from '../translation/error-i18n'
import type { TranslationMessage, TranslationReply } from '../translation/messages'
import { validateApiKey } from '../translation/secrets'
import VideoAudioAction from './video-audio-action.vue'
import VideoSceneControls from './video-scene-controls.vue'
import UiButton from './ui/UiButton.vue'
import UiInput from './ui/UiInput.vue'
import UiSwitch from './ui/UiSwitch.vue'
import { useI18n } from './ui-preferences'

const props = withDefaults(
  defineProps<{
    settings?: boolean
    initialConfig?: TranslationConfig
    disabled?: boolean
    view?: 'all' | 'video' | 'endpoint'
    media?: Extract<TranslationReply<'wt:media-scene'>, { ok: true }>
    masterEnabled?: boolean
    refreshScene?: () => Promise<void>
  }>(),
  { view: 'all', masterEnabled: true, initialConfig: undefined, media: undefined, refreshScene: undefined },
)
const { t, language } = useI18n()
// Keep capture-specific strings in this Chromium-only chunk, outside the shared popup dictionary.
const captions = { en, ja, ko, 'zh-CN': zhCN, 'zh-TW': zhTW }
const copy = computed(() => captions[language.value])
const config = shallowRef<TranslationConfig>()
type AudioState = Extract<TranslationReply<'wt:video-audio'>, { ok: true }>
const audio = shallowRef<AudioState>()
const keyInput = ref<HTMLInputElement>()
const removeKey = ref(false)
const draftBase = ref(''),
  draftModel = ref(''),
  editingAsr = ref(false)
const busy = ref(false),
  saved = ref(false),
  error = ref(''),
  statusError = ref('')
const mediaBusy = ref(false)
const locked = computed(() => props.disabled || busy.value || mediaBusy.value)
let disposed = false,
  statusRevision = 0
const viewId = crypto.randomUUID()
let unwatchConfig: (() => void) | undefined

function endpoint(value: string): string {
  const normalized = normalizeBaseUrl(value)
  return normalized && !new URL(normalized).hostname.includes('*') ? normalized : ''
}

const startReason = computed(() => {
  const cfg = config.value
  if (!cfg) return t('wtConfigUnreadable')
  if (!props.masterEnabled) return t('wtMasterOff')
  if (!cfg.videoSubtitleEnabled) return copy.value.wtVideoCaptionsOff
  if (!cfg.baseUrl || !cfg.model) return t('wtNotConfigured')
  if (!endpoint(cfg.baseUrl) || (cfg.asrBaseUrl && !endpoint(cfg.asrBaseUrl))) return copy.value.wtVideoAsrInvalidUrl
  return ''
})
const audioButton = computed(() => ({
  title: copy.value.wtVideoAudio,
  label: audio.value?.active ? copy.value.wtVideoAudioStop : copy.value.wtVideoAudioStart,
  disabled: Boolean(locked.value || !audio.value?.url || (!audio.value.active && startReason.value)),
}))
const stateLabel = computed(() => {
  if (statusError.value) return statusError.value
  if (!audio.value) return t('stateLoading')
  if (!audio.value.url) return copy.value.wtVideoAudioNoTab
  if (audio.value.problem === 'overload') return copy.value.wtVideoAudioOverload
  if (audio.value.problem === 'service') return copy.value.wtVideoAudioServiceError
  if (audio.value.problem === 'gesture') return copy.value.wtVideoAudioReopen
  if (audio.value.problem === 'fresh-tab') return copy.value.wtVideoAudioFreshTab
  return audio.value.active ? copy.value.wtVideoAudioActive : startReason.value || copy.value.wtVideoAudioIdle
})

function editAsr(): void {
  editingAsr.value = true
  saved.value = false
}
function clearKeyInput(): void {
  if (keyInput.value) keyInput.value.value = ''
}

function videoError(message: string): string {
  switch (message) {
    case '请检查视频字幕设置、站点权限和语音转写接口授权':
      return copy.value.wtVideoAudioAccessHint
    case '无法开始捕获，请在目标标签页打开扩展弹窗后重试':
      return copy.value.wtVideoAudioStartFailed
    case '请在原标签页再次打开扩展弹窗，继续已授权的音频同传':
      return copy.value.wtVideoAudioReopen
    case '语音识别接口来源已改变，请重新输入或删除旧密钥':
      return copy.value.wtVideoAsrKeyOriginChanged
    case '语音识别接口地址无效':
      return copy.value.wtVideoAsrInvalidUrl
    case '未授权访问语音识别接口地址':
      return t('wtPermissionDenied')
    case '无法读取已保存的语音识别密钥':
      return t('wtKeyUnavailable')
    default:
      return localizeBackgroundError(message, t)
  }
}

function applyConfig(next: TranslationConfig): void {
  // A storage event may arrive while the separate recognition form is being edited.
  if (!editingAsr.value) {
    draftBase.value = next.asrBaseUrl
    draftModel.value = next.asrModel
  }
  config.value = next
}
// A password manager may edit only the DOM. Drop a pending key if its destination changes.
watch(
  () => normalizeOrigin(draftBase.value.trim() || config.value?.baseUrl || ''),
  () => {
    clearKeyInput()
    removeKey.value = false
  },
  { flush: 'sync' },
)
watch(
  () => props.initialConfig,
  (next) => {
    if (next) applyConfig(next)
  },
  { immediate: true },
)

async function refreshAudio(): Promise<void> {
  if (disposed) return
  const revision = ++statusRevision
  audio.value = undefined
  statusError.value = ''
  const reply = await sendTranslationMessage({ type: 'wt:video-audio', action: 'status', viewId })
  if (disposed || revision !== statusRevision) return
  if (reply.ok) audio.value = reply
  else statusError.value = videoError(reply.error) || copy.value.wtVideoAudioFailed
}

async function changeAudio(): Promise<void> {
  const target = audio.value,
    cfg = config.value
  if (locked.value || target?.tabId === undefined || !target.url || (!target.active && (!cfg || startReason.value)))
    return
  const revision = statusRevision
  const requestId = crypto.randomUUID()
  busy.value = true
  error.value = ''
  saved.value = false
  try {
    if (!target.active && cfg) {
      const page = normalizeOrigin(target.url)
      if (!page || new URL(page).hostname.includes('*')) {
        error.value = copy.value.wtVideoAudioNoTab
        return
      }
      const origins = [...new Set([cfg.asrBaseUrl || cfg.baseUrl, page, cfg.baseUrl].map(hostPermissionPattern))]
      // First-time permission bubbles may close this popup. Register this click with the
      // worker without yielding the gesture; a matching grant can then finish the same request.
      const prepare = sendTranslationMessage({
        type: 'wt:video-audio',
        action: 'prepare',
        tabId: target.tabId,
        url: target.url,
        requestId,
        viewId,
      })
      const granted = await browser.permissions.request({ permissions: ['tabCapture', 'offscreen'], origins })
      const prepared = await prepare
      if (!granted) {
        void sendTranslationMessage({
          type: 'wt:video-audio',
          action: 'cancel',
          tabId: target.tabId,
          url: target.url,
          requestId,
        })
        if (!disposed) error.value = copy.value.wtVideoAudioDenied
        return
      }
      if (disposed) return
      if (!prepared.ok) {
        error.value = videoError(prepared.error)
        return
      }
      if (cfg.baseUrl !== config.value?.baseUrl || cfg.asrBaseUrl !== config.value?.asrBaseUrl || startReason.value) {
        error.value = startReason.value || t('wtPageChanged')
        return
      }
    }
    const reply = await sendTranslationMessage({
      type: 'wt:video-audio',
      action: target.active ? 'stop' : 'start',
      tabId: target.tabId,
      url: target.url,
      ...(!target.active ? { requestId, viewId } : {}),
    })
    if (disposed) return
    if (!reply.ok) {
      error.value = videoError(reply.error)
      void refreshAudio()
    } else if (revision !== statusRevision || !reply.url) {
      // Focus may have changed, or Stop may have returned only the inactive state.
      void refreshAudio()
    } else {
      audio.value = reply
    }
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : copy.value.wtVideoAudioFailed
  } finally {
    busy.value = false
  }
}

async function persist(message: Extract<TranslationMessage, { type: 'wt:save-config' }>): Promise<void> {
  const reply = await sendTranslationMessage(message)
  if (disposed) return
  if (!reply.ok) {
    error.value = videoError(reply.error)
    return
  }
  if (message.patch.asrBaseUrl !== undefined) {
    editingAsr.value = false
    removeKey.value = false
    saved.value = !reply.warning
  }
  applyConfig(reply.config)
  if (reply.warning) error.value = videoError(reply.warning)
}

type VideoPatch =
  | Pick<TranslationConfig, 'sourceLanguage'>
  | Pick<TranslationConfig, 'targetLanguage'>
  | Pick<TranslationConfig, 'videoSubtitleEnabled'>
function saveCaptions(enabled: boolean): Promise<void> {
  return savePreference({ videoSubtitleEnabled: enabled })
}
async function savePreference(patch: VideoPatch): Promise<void> {
  if (locked.value || !config.value) return
  busy.value = true
  error.value = ''
  saved.value = false
  try {
    await persist({ type: 'wt:save-config', patch })
    if ('videoSubtitleEnabled' in patch) void refreshAudio()
    if (!disposed) await props.refreshScene?.()
  } finally {
    busy.value = false
  }
}

async function saveAsr(): Promise<void> {
  if (locked.value || !config.value || !keyInput.value) return
  const input = keyInput.value
  const key = input.value.trim()
  input.value = ''
  busy.value = true
  error.value = ''
  saved.value = false
  try {
    const asrBaseUrl = endpoint(draftBase.value),
      asrModel = draftModel.value.trim()
    if (draftBase.value.trim() && !asrBaseUrl) {
      error.value = copy.value.wtVideoAsrInvalidUrl
      return
    }
    if (asrModel && !isModelId(asrModel)) {
      error.value = t('wtInvalidValue')
      return
    }
    if (key) {
      if (!asrBaseUrl && !endpoint(config.value.baseUrl)) {
        error.value = copy.value.wtVideoAsrInvalidUrl
        return
      }
      try {
        validateApiKey(key)
      } catch {
        error.value = t('wtKeyInvalid')
        return
      }
    }
    const permissionBase = asrBaseUrl || (key ? config.value.baseUrl : '')
    if (permissionBase) {
      const granted = await browser.permissions.request({ origins: [hostPermissionPattern(permissionBase)] })
      if (disposed) return
      if (!granted) {
        error.value = t('wtPermissionDenied')
        return
      }
      if (!asrBaseUrl && config.value.baseUrl !== permissionBase) {
        error.value = t('wtPageChanged')
        return
      }
    }
    const credential = removeKey.value ? { asrApiKey: '' } : key ? { asrApiKey: key } : {}
    await persist({ type: 'wt:save-config', patch: { asrBaseUrl, asrModel }, ...credential })
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : t('saveFailed')
  } finally {
    busy.value = false
  }
}

onMounted(() => {
  unwatchConfig = watchTranslationConfig(applyConfig)
  if (!config.value) {
    void sendTranslationMessage({ type: 'wt:get-config' }).then((reply) => {
      if (disposed || config.value) return
      if (reply.ok) applyConfig(reply.config)
    })
  }
  if (props.view !== 'endpoint') {
    void refreshAudio()
    window.addEventListener('focus', refreshAudio)
  }
})
onBeforeUnmount(() => {
  disposed = true
  unwatchConfig?.()
  window.removeEventListener('focus', refreshAudio)
})
</script>

<style scoped>
.video-controls,
.asr-form,
.asr-form label {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  gap: 6px;
  overflow-wrap: anywhere;
}
.asr-form {
  border-top: 1px solid var(--gcn-border-muted);
  padding-top: 10px;
}
.asr-form > .ui-button {
  justify-self: start;
}
.video-controls .ui-button {
  max-width: 100%;
  height: auto;
  min-height: var(--gcn-control-sm);
  white-space: normal;
}
.asr-form input.ui-field {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
}
.asr-form .remove-key {
  display: flex;
  align-items: center;
  gap: 6px;
}
.video-error {
  color: var(--gcn-danger-fg);
}
</style>
