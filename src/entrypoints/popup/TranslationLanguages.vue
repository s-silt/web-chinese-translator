<template>
  <section class="ui-group wt-langs" aria-labelledby="wt-langs-title">
    <h3 id="wt-langs-title" class="ui-subtitle">{{ t('languageSection') }}</h3>
    <div class="wt-lang-row">
      <span class="ui-label">{{ t('wtTargetLanguage') }}</span>
      <UiLanguagePicker
        :model-value="reading"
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
        :model-value="input"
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
import { onBeforeUnmount, onMounted, ref } from 'vue'
import UiLanguagePicker from '../../components/ui/UiLanguagePicker.vue'
import { createToastSource } from '../../components/toast'
import { useI18n } from '../../components/ui-preferences'
import { sendTranslationMessage } from '../../translation/client'
import { watchTranslationConfig } from '../../translation/config'
import type { LanguageCode } from '../../translation/language-catalog'
import type { LanguageSlot } from '../../translation/language-preferences'
import { useProvidedTranslationControls } from './useTranslationControls'

const { t } = useI18n()
const toast = createToastSource()
const { host } = useProvidedTranslationControls()
const ready = ref(false)
const reading = ref<LanguageCode>('zh-CN')
const input = ref<LanguageCode>('en')

const site = (slot: LanguageSlot) => (host.value === '' ? undefined : { host: host.value, slot })

let unwatchConfig: (() => void) | undefined
onMounted(async () => {
  unwatchConfig = watchTranslationConfig((next) => {
    reading.value = next.targetLanguage
    input.value = next.inputTargetLanguage
  })
  const reply = await sendTranslationMessage({ type: 'wt:get-config' })
  if (!reply.ok) return
  reading.value = reply.config.targetLanguage
  input.value = reply.config.inputTargetLanguage
  ready.value = true
})
onBeforeUnmount(() => unwatchConfig?.())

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
.wt-langs { display: grid; gap: 8px; }
.wt-lang-row { display: grid; gap: 4px; min-width: 0; }
</style>
