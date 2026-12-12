<template>
  <section class="ui-group wt-langs" aria-labelledby="wt-langs-title">
    <div class="wt-langs-head">
      <h3 id="wt-langs-title" class="ui-subtitle">{{ t('languageSection') }}</h3>
      <button v-if="hasSiteOverride" type="button" class="wt-site-reset" data-action="forget-site" @click="resetSite">
        {{ t('wtSiteLangReset') }}
      </button>
    </div>
    <div class="wt-lang-row">
      <span class="ui-label">{{ t('wtTargetLanguage') }}</span>
      <UiLanguagePicker
        :model-value="effectiveReading"
        :label="t('wtTargetLanguage')"
        :site="site('reading')"
        :disabled="!ready"
        data-test="wt-popup-reading-language"
        @update:model-value="save('targetLanguage', $event)"
      />
    </div>
    <div class="wt-lang-row">
      <span class="ui-label">{{ t('wtInputTargetLanguage') }}</span>
      <UiLanguagePicker
        :model-value="effectiveInput"
        :label="t('wtInputTargetLanguage')"
        :site="site('input')"
        :disabled="!ready"
        data-test="wt-popup-input-language"
        @update:model-value="save('inputTargetLanguage', $event)"
      />
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import UiLanguagePicker from '../../components/ui/UiLanguagePicker.vue'
import { createToastSource } from '../../components/toast'
import { useI18n } from '../../components/ui-preferences'
import { sendTranslationMessage } from '../../translation/client'
import { watchTranslationConfig } from '../../translation/config'
import type { LanguageCode } from '../../translation/language-catalog'
import {
  DEFAULT_LANGUAGE_PREFERENCES,
  forgetSite,
  getLanguagePreferences,
  languagePreferencesItem,
  sanitizeLanguagePreferences,
  siteLanguage,
  type LanguagePreferences,
  type LanguageSlot,
} from '../../translation/language-preferences'
import { useProvidedTranslationControls } from './useTranslationControls'

const { t } = useI18n()
const toast = createToastSource()
const { host } = useProvidedTranslationControls()
const ready = ref(false)
const reading = ref<LanguageCode>('zh-CN')
const input = ref<LanguageCode>('en')
const prefs = ref<LanguagePreferences>(DEFAULT_LANGUAGE_PREFERENCES)

const site = (slot: LanguageSlot) => (host.value === '' ? undefined : { host: host.value, slot })
const effectiveReading = computed(
  () => (host.value ? siteLanguage(prefs.value, host.value, 'reading') : undefined) ?? reading.value,
)
const effectiveInput = computed(
  () => (host.value ? siteLanguage(prefs.value, host.value, 'input') : undefined) ?? input.value,
)
const hasSiteOverride = computed(() => {
  if (!host.value) return false
  const pair = prefs.value.sites[host.value]
  return Boolean(
    pair &&
    ((pair.reading !== undefined && pair.reading !== reading.value) ||
      (pair.input !== undefined && pair.input !== input.value)),
  )
})

let unwatchConfig: (() => void) | undefined
let unwatchPrefs: (() => void) | undefined
onMounted(async () => {
  unwatchConfig = watchTranslationConfig((next) => {
    reading.value = next.targetLanguage
    input.value = next.inputTargetLanguage
  })
  unwatchPrefs = languagePreferencesItem.watch((next) => {
    prefs.value = sanitizeLanguagePreferences(next)
  })
  prefs.value = await getLanguagePreferences().catch(() => DEFAULT_LANGUAGE_PREFERENCES)
  const reply = await sendTranslationMessage({ type: 'wt:get-config' })
  if (!reply.ok) return
  reading.value = reply.config.targetLanguage
  input.value = reply.config.inputTargetLanguage
  ready.value = true
})
onBeforeUnmount(() => {
  unwatchConfig?.()
  unwatchPrefs?.()
})

async function resetSite(): Promise<void> {
  if (!host.value) return
  prefs.value = await forgetSite(host.value)
}

async function save(key: 'targetLanguage' | 'inputTargetLanguage', value: LanguageCode): Promise<void> {
  const target = key === 'targetLanguage' ? reading : input
  const previous = target.value
  target.value = value
  const reply = await sendTranslationMessage({ type: 'wt:save-config', patch: { [key]: value } })
  if (reply.ok) toast.clear()
  else {
    target.value = previous
    toast.show('danger', 'saveFailed')
  }
}
</script>

<style scoped>
.wt-langs {
  display: grid;
  gap: 8px;
}
.wt-langs-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}
.wt-site-reset {
  border: 0;
  background: transparent;
  color: var(--gcn-accent, LinkText);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  padding: 0;
}
.wt-lang-row {
  display: grid;
  gap: 4px;
  min-width: 0;
}
</style>
