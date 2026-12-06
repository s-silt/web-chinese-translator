<template>
  <section class="section" aria-labelledby="wt-learning-title" data-test="wt-learning">
    <h2 id="wt-learning-title" class="section-title">{{ t('wtLearnSection') }}</h2>
    <div class="ui-panel">
      <UiSwitch :checked="learning.mask" :label="t('wtLearnMask')" :disabled="!ready" data-test="wt-learn-mask" @change="patch({ mask: $event })" />
      <p class="ui-hint">{{ t('wtLearnMaskHint') }}</p>
    </div>
    <div class="ui-panel">
      <label class="wt-field">
        <span id="wt-learn-gloss-label" class="ui-label">{{ t('wtLearnGloss') }}</span>
        <UiSelect :model-value="learning.gloss" :options="glossOptions" :disabled="!ready" aria-labelledby="wt-learn-gloss-label" data-test="wt-learn-gloss" @update:model-value="isGlossLevel($event) && patch({ gloss: $event })" />
      </label>
      <p class="ui-hint">{{ t('wtLearnGlossHint') }}</p>
    </div>
    <div class="ui-panel">
      <UiSwitch :checked="learning.coach" :label="t('wtLearnCoach')" :disabled="!ready" data-test="wt-learn-coach" @change="patch({ coach: $event })" />
      <p class="ui-hint">{{ t('wtLearnCoachHint') }}</p>
    </div>
    <div class="ui-panel">
      <UiSwitch :checked="learning.vaultHighlight" :label="t('wtLearnVaultHighlight')" :disabled="!ready" data-test="wt-learn-vault" @change="patch({ vaultHighlight: $event })" />
      <p class="ui-hint">{{ t('wtLearnVaultHint') }}</p>
    </div>

    <div class="ui-group">
      <h3 class="ui-subtitle">{{ t('wtVaultTitle') }} · <span data-test="wt-vault-count">{{ t('wtVaultCount', { count: entries.length }) }}</span></h3>
      <div class="wt-vault-actions">
        <UiButton size="sm" :disabled="entries.length === 0" data-test="wt-vault-export-anki" @click="exportAnki">{{ t('wtVaultExportAnki') }}</UiButton>
        <UiButton size="sm" :disabled="entries.length === 0" data-test="wt-vault-export-md" @click="exportMd">{{ t('wtVaultExportMarkdown') }}</UiButton>
      </div>
      <p v-if="entries.length === 0" class="ui-hint" data-test="wt-vault-empty">{{ t('wtVaultEmpty') }}</p>
      <ul v-else class="ui-list wt-vault-list" data-test="wt-vault-list">
        <li v-for="e in entries" :key="e.key" class="ui-row wt-vault-row">
          <div class="wt-vault-main">
            <strong dir="auto">{{ e.term }}</strong> <span dir="auto">{{ e.gloss }}</span>
            <p v-if="e.context" class="ui-hint" dir="auto">{{ e.context }}</p>
            <p class="ui-hint">{{ e.title || e.url }} · {{ t('wtVaultEncounters', { count: e.encounters }) }}</p>
          </div>
          <UiButton size="sm" variant="danger" :aria-label="t('wtVaultDelete', { term: e.term })" data-test="wt-vault-delete" @click="remove(e.key)">✕</UiButton>
        </li>
      </ul>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { downloadText } from '../../components/download'
import UiButton from '../../components/ui/UiButton.vue'
import UiSelect from '../../components/ui/UiSelect.vue'
import UiSwitch from '../../components/ui/UiSwitch.vue'
import { useI18n } from '../../components/ui-preferences'
import {
  DEFAULT_LEARNING_SETTINGS,
  getLearningSettings,
  isGlossLevel,
  updateLearningSettings,
  watchLearningSettings,
  type LearningSettings,
} from '../../translation/learning-settings'
import { deleteVocab, exportAnkiTsv, exportMarkdown, listVocab, type VocabEntry } from '../../translation/vocab-vault'

const { t } = useI18n()
const ready = ref(false)
const learning = ref<LearningSettings>(DEFAULT_LEARNING_SETTINGS)
const entries = ref<VocabEntry[]>([])

const glossOptions = computed(() => [
  { value: 'off', label: t('wtLearnGlossOff') },
  { value: 'basic', label: t('wtLearnGlossBasic') },
  { value: 'advanced', label: t('wtLearnGlossAdvanced') },
  { value: 'expert', label: t('wtLearnGlossExpert') },
])

async function reload(): Promise<void> {
  entries.value = await listVocab().catch(() => [])
}

async function patch(next: Partial<LearningSettings>): Promise<void> {
  learning.value = await updateLearningSettings(next)
}

async function remove(key: string): Promise<void> {
  await deleteVocab([key])
  await reload()
}

const stamp = (): string => new Date().toISOString().slice(0, 10)
const exportAnki = (): void => downloadText(`vocab-${stamp()}.tsv`, exportAnkiTsv(entries.value), 'text/tab-separated-values')
const exportMd = (): void => downloadText(`vocab-${stamp()}.md`, exportMarkdown(entries.value, t('wtVaultHeading')), 'text/markdown')

let unwatch: (() => void) | undefined
const onVisible = (): void => {
  if (document.visibilityState === 'visible') void reload()
}
onMounted(async () => {
  learning.value = await getLearningSettings().catch(() => DEFAULT_LEARNING_SETTINGS)
  ready.value = true
  unwatch = watchLearningSettings((next) => (learning.value = next))
  document.addEventListener('visibilitychange', onVisible)
  window.addEventListener('hashchange', onVisible)
  await reload()
})
onBeforeUnmount(() => {
  unwatch?.()
  document.removeEventListener('visibilitychange', onVisible)
  window.removeEventListener('hashchange', onVisible)
})
</script>

<style scoped>
.wt-vault-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 8px; }
.wt-vault-list { max-height: 420px; overflow-y: auto; }
.wt-vault-row { align-items: flex-start; gap: 8px; }
.wt-vault-main { min-width: 0; flex: 1; overflow-wrap: anywhere; }
</style>
