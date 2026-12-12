<template>
  <div class="media-controls">
    <div v-if="missingOrigins.length && eligible" class="media-access">
      <UiButton
        size="sm"
        :disabled="locked || !accessReady"
        aria-describedby="media-origins"
        data-media-access
        @click="grantAccess"
        >{{ t('popupGrantCaptionAccess') }}</UiButton
      >
      <p id="media-origins" class="ui-hint">
        <bdi v-for="origin in missingOrigins" :key="origin">{{ origin }}</bdi>
      </p>
    </div>
    <UiButton
      :variant="media.scene === 'meeting' ? 'default' : 'primary'"
      data-media-action="toggle"
      :aria-pressed="media.enabled"
      :disabled="actionDisabled"
      @click="act('toggle')"
      >{{
        t(
          media.scene === 'vod'
            ? media.enabled
              ? 'wtVideoStop'
              : 'wtVideoStart'
            : media.enabled
              ? 'wtLiveStop'
              : 'wtLiveStart',
        )
      }}</UiButton
    >
    <div class="media-languages">
      <label class="media-lang-field">
        <span>{{ t('wtSourceLanguage') }}</span>
        <select
          class="ui-field"
          data-media-language="source"
          :dir="rtlLanguage(config?.sourceLanguage) ? 'rtl' : 'auto'"
          :lang="config?.sourceLanguage === 'auto' ? undefined : config?.sourceLanguage"
          :value="config?.sourceLanguage"
          :disabled="!config || locked"
          @change="changeSourceLanguage"
        >
          <option value="auto">{{ t('wtSourceAuto') }}</option>
          <option v-for="lang in TARGET_LANGUAGES" :key="lang" :value="lang" :lang="lang" dir="auto">
            {{ TARGET_LANGUAGE_NATIVE_LABEL[lang] }}
          </option>
        </select>
      </label>
      <div class="media-lang-field">
        <span>{{ t('wtTargetLanguage') }}</span>
        <UiLanguagePicker
          :model-value="effectiveTarget"
          :label="t('wtTargetLanguage')"
          :site="mediaSite"
          :disabled="!config || locked"
          data-test="wt-media-target-language"
          data-media-language="target"
          @update:model-value="pickTargetLanguage"
        />
      </div>
    </div>
    <div class="media-actions">
      <UiButton
        v-for="action in actions"
        :key="action"
        size="sm"
        :data-media-action="action"
        :disabled="actionDisabled || !(action === 'pip' ? media.pip : media.transcript)"
        @click="act(action)"
        >{{ t(labels[action]) }}</UiButton
      >
    </div>
    <div v-if="media.scene === 'live'" class="live-size">
      <UiButton
        size="sm"
        data-media-action="font-decrease"
        :aria-label="t('wtMediaSmaller')"
        :title="t('wtMediaSmaller')"
        :disabled="actionDisabled || !media.enabled"
        @click="act('font-decrease')"
        >A−</UiButton
      >
      <UiButton
        size="sm"
        data-media-action="font-increase"
        :aria-label="t('wtMediaLarger')"
        :title="t('wtMediaLarger')"
        :disabled="actionDisabled || !media.enabled"
        @click="act('font-increase')"
        >A+</UiButton
      >
    </div>
    <p v-if="notice" class="ui-hint" role="status" data-media-feedback>{{ t(notice) }}</p>
    <p v-if="error" class="media-error" role="alert">{{ error }}</p>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { browser } from 'wxt/browser'
import { sendTranslationMessage } from '../translation/client'
import { hostPermissionPattern, normalizeOrigin, type TranslationConfig } from '../translation/config'
import {
  DEFAULT_LANGUAGE_PREFERENCES,
  getLanguagePreferences,
  languagePreferencesItem,
  sanitizeLanguagePreferences,
  siteLanguage,
  type LanguagePreferences,
} from '../translation/language-preferences'
import { isExcludedSite, isSensitivePage } from '../translation/page-policy'
import { isSiteScopeAllowed } from '../translation/site-scope'
import { localizeBackgroundError } from '../translation/error-i18n'
import type { MediaAction, TranslationReply } from '../translation/messages'
import {
  isSourceLanguage,
  isTargetLanguage,
  TARGET_LANGUAGES,
  TARGET_LANGUAGE_NATIVE_LABEL,
} from '../translation/target-language'
import { LANGUAGE_CATALOG, isLanguageCode, type LanguageCode } from '../translation/language-catalog'
import UiButton from './ui/UiButton.vue'
import UiLanguagePicker from './ui/UiLanguagePicker.vue'
import { useI18n } from './ui-preferences'

const props = withDefaults(
  defineProps<{
    media: Extract<TranslationReply<'wt:media-scene'>, { ok: true }>
    config?: TranslationConfig
    disabled: boolean
    masterEnabled: boolean
    refreshScene?: () => Promise<void>
  }>(),
  { config: undefined, refreshScene: undefined },
)
const emit = defineEmits<{
  language: [patch: Pick<TranslationConfig, 'sourceLanguage'> | Pick<TranslationConfig, 'targetLanguage'>]
  busy: [value: boolean]
}>()
const { t } = useI18n()
const busy = ref(false)
const error = ref('')
const notice = ref<'' | 'popupMinutesCopied' | 'popupPipGesture' | 'popupCopyInPage'>('')
const locked = computed(() => props.disabled || busy.value)
const eligible = computed(() => {
  const { config, media, masterEnabled } = props
  return Boolean(
    masterEnabled &&
    config?.videoSubtitleEnabled &&
    config.baseUrl &&
    config.model &&
    media.tabId !== undefined &&
    media.documentId &&
    media.url &&
    !isSensitivePage(media.url) &&
    isSiteScopeAllowed(media.url, config) &&
    !isExcludedSite(media.url, config.excludedHosts),
  )
})
const missingOrigins = ref<string[]>([])
const accessReady = ref(false)
const actionDisabled = computed(
  () => locked.value || !eligible.value || !accessReady.value || missingOrigins.value.length > 0,
)
const labels = { pip: 'wtMediaPip', transcript: 'wtMediaMinutes', export: 'wtMediaCopy' } as const
const actions = computed<readonly (keyof typeof labels)[]>(() =>
  props.media.scene === 'meeting' ? ['transcript', 'export', 'pip'] : ['pip', 'transcript', 'export'],
)
let disposed = false
let accessRevision = 0
async function readAccess(): Promise<void> {
  const revision = ++accessRevision
  accessReady.value = false
  const origins = [...new Set([normalizeOrigin(props.media.url ?? ''), normalizeOrigin(props.config?.baseUrl ?? '')])]
  if (origins.includes('') || origins.some((origin) => new URL(origin).hostname.includes('*'))) return
  const missing = await Promise.all(
    origins.map(async (origin) => {
      try {
        return (await browser.permissions.contains({ origins: [hostPermissionPattern(origin)] })) ? undefined : origin
      } catch {
        return origin
      }
    }),
  )
  if (disposed || revision !== accessRevision) return
  missingOrigins.value = missing.filter((origin): origin is string => origin !== undefined)
  accessReady.value = true
}
watch(
  [() => props.media.url, () => props.config?.baseUrl],
  () => {
    missingOrigins.value = []
    void readAccess()
  },
  { immediate: true },
)
browser.permissions.onAdded?.addListener(readAccess)
browser.permissions.onRemoved?.addListener(readAccess)
onBeforeUnmount(() => {
  disposed = true
  unwatchLangPrefs?.()
  browser.permissions.onAdded?.removeListener(readAccess)
  browser.permissions.onRemoved?.removeListener(readAccess)
  emit('busy', false)
})

async function grantAccess(): Promise<void> {
  if (locked.value || !accessReady.value || !eligible.value || !missingOrigins.value.length) return
  const origins = missingOrigins.value.map(hostPermissionPattern)
  busy.value = true
  emit('busy', true)
  error.value = ''
  try {
    const granted = await browser.permissions.request({ origins }).catch(() => false)
    if (disposed) return
    if (!granted) error.value = t('wtPermissionDenied')
    await readAccess()
    if (!disposed) await props.refreshScene?.()
  } finally {
    busy.value = false
    if (!disposed) emit('busy', false)
  }
}

const rtlLanguage = (code: string | undefined): boolean => isLanguageCode(code) && LANGUAGE_CATALOG[code].rtl
const langPrefs = ref<LanguagePreferences>(DEFAULT_LANGUAGE_PREFERENCES)
const mediaSite = computed(() => {
  try {
    return props.media.url ? { host: new URL(props.media.url).hostname, slot: 'reading' as const } : undefined
  } catch {
    return undefined
  }
})
const effectiveTarget = computed<LanguageCode>(
  () =>
    (mediaSite.value ? siteLanguage(langPrefs.value, mediaSite.value.host, 'reading') : undefined) ??
    props.config?.targetLanguage ??
    'zh-CN',
)
let unwatchLangPrefs: (() => void) | undefined
onMounted(() => {
  void getLanguagePreferences().then(
    (p) => (langPrefs.value = p),
    () => undefined,
  )
  unwatchLangPrefs = languagePreferencesItem.watch((next) => (langPrefs.value = sanitizeLanguagePreferences(next)))
})

function changeSourceLanguage(event: Event): void {
  const select = event.currentTarget as HTMLSelectElement
  const cfg = props.config
  if (!cfg) return
  const next = select.value
  // Keep the saved value visible until the worker accepts this single-field patch.
  select.value = cfg.sourceLanguage
  if (locked.value) return
  if (isSourceLanguage(next) && next !== cfg.sourceLanguage) emit('language', { sourceLanguage: next })
}

function pickTargetLanguage(next: LanguageCode): void {
  const cfg = props.config
  if (!cfg || locked.value) return
  if (isTargetLanguage(next) && next !== cfg.targetLanguage) emit('language', { targetLanguage: next })
}

async function act(action: Exclude<MediaAction, 'bilingual'>): Promise<void> {
  const { tabId, url, documentId } = props.media
  if (actionDisabled.value || tabId === undefined || !url || !documentId) return
  busy.value = true
  emit('busy', true)
  notice.value = ''
  error.value = ''
  const stillHere = () =>
    !disposed && props.media.tabId === tabId && props.media.url === url && props.media.documentId === documentId
  try {
    const result = await sendTranslationMessage({
      type: 'wt:media-action',
      action,
      tabId,
      url,
      documentId,
      ...(action === 'toggle' ? { enabled: !props.media.enabled } : {}),
    })
    if (!stillHere()) return
    if (!result.ok) {
      if (result.error === '请检查视频字幕设置、站点权限和语音转写接口授权') error.value = t('wtVideoAudioAccessHint')
      else if (result.error === '当前页面没有可用的字幕控件' || result.error === '当前页面无法完成操作')
        error.value = t('popupMediaUnavailable')
      else error.value = localizeBackgroundError(result.error, t)
    } else if (action === 'pip' && result.gestureRequired) {
      notice.value = 'popupPipGesture'
    } else if (action === 'export') {
      if (result.markdown) {
        try {
          await navigator.clipboard.writeText(result.markdown)
          if (stillHere()) notice.value = 'popupMinutesCopied'
          return
        } catch {
          /* The transcript drawer also has a user-activated copy button. */
        }
      }
      if (!stillHere()) return
      // The page owns the drawer and its manual selection fallback. Its capability
      // flag does not tell us whether toggling the drawer would close it.
      notice.value = 'popupCopyInPage'
    }
  } catch {
    if (stillHere()) error.value = t('popupMediaUnavailable')
  } finally {
    try {
      if (stillHere()) await props.refreshScene?.()
    } finally {
      busy.value = false
      if (!disposed) emit('busy', false)
    }
  }
}
</script>

<style scoped>
.media-controls,
.media-lang-field {
  display: grid;
  min-width: 0;
  gap: 4px;
}
.media-controls {
  gap: 8px;
}
.media-languages {
  display: grid;
  min-width: 0;
  gap: 6px;
}
.media-actions {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}
.media-lang-field {
  align-content: end;
  font-size: 12px;
}
.media-languages select {
  width: 100%;
  min-width: 0;
  max-width: 100%;
  font: inherit;
}
.media-actions :deep(button) {
  padding-inline: 4px;
}
.media-access bdi {
  display: block;
}
.live-size {
  display: flex;
  gap: 6px;
}
.media-error {
  color: var(--gcn-danger-fg);
}
</style>
