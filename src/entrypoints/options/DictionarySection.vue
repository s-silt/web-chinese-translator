<template>
  <section class="section" aria-labelledby="wt-dictionary-title">
    <h2 id="wt-dictionary-title" class="section-title">{{ t('optFlowDictionary') }}</h2>

    <h3 class="ui-subtitle">{{ t('wtDictionaryBuiltin') }}</h3>
    <UiInput
      v-model="query"
      class="wt-builtin-search"
      type="search"
      :placeholder="t('wtDictionarySearch')"
      :aria-label="t('wtDictionarySearch')"
      autocomplete="off"
      spellcheck="false"
      data-test="wt-dict-search"
    />
    <div class="wt-builtin-groups">
      <details
        v-for="group in builtinGroups"
        :key="group.category"
        class="wt-builtin-group"
        :open="filtering || !collapsed.has(group.category)"
        :data-test="`wt-dict-group-${group.category}`"
        @toggle="onToggle(group.category, $event)"
      >
        <summary :id="`wt-dict-heading-${group.category}`" class="wt-builtin-heading">
          {{ t(group.label)
          }}<span class="wt-builtin-count">{{ t('wtDictionaryGroupItems', { count: group.rows.length }) }}</span>
        </summary>
        <ul class="wt-builtins" role="group" :aria-labelledby="`wt-dict-heading-${group.category}`">
          <li v-for="row in group.rows" :key="row.id" class="wt-builtin-card">
            <UiSwitch
              class="wt-builtin-switch"
              :label="row.label"
              :checked="row.enabled"
              :disabled="!ready || busy"
              :data-test="`wt-dict-${row.id}`"
              @change="setBuiltin(row.id, $event)"
            />
            <span class="wt-builtin-hosts">{{ row.hosts }}</span>
            <span v-if="row.needsAccess" class="wt-builtin-access">{{ t('wtDictionaryNeedsAccess') }}</span>
          </li>
        </ul>
      </details>
      <p v-if="builtinGroups.length === 0" class="ui-hint" data-test="wt-dict-no-match">
        {{ t('wtDictionaryNoMatch') }}
      </p>
    </div>

    <div class="wt-custom-group ui-group">
      <h3 class="ui-subtitle">{{ t('wtDictionaryCustom') }}</h3>
      <ul v-if="custom.length > 0" class="ui-list">
        <li v-for="row in custom" :key="row.id" class="wt-dict-row" :data-test="`wt-custom-dict-${row.id}`">
          <div class="wt-dict-info">
            <span class="wt-origin">{{ row.label }}</span>
            <span class="ui-hint">{{ row.hosts.join(', ') }}</span>
            <span class="ui-hint">{{ t('wtDictionaryEntryCount', { count: entryCount(row) }) }}</span>
          </div>
          <div class="wt-dict-actions">
            <UiSwitch
              :label="t('wtDictionaryEnabled')"
              :checked="row.enabled"
              :disabled="busy"
              :data-test="`wt-dict-enabled-${row.id}`"
              @change="setCustomEnabled(row.id, $event)"
            />
            <UiButton size="sm" :disabled="busy" :data-test="`wt-dict-edit-${row.id}`" @click="startEdit(row)">
              {{ t('wtDictionaryEdit') }}
            </UiButton>
            <UiButton
              size="sm"
              :disabled="busy"
              :data-dict-id="row.id"
              data-test="wt-dict-export"
              @click="exportDictionary(row)"
            >
              {{ t('wtDictionaryExport') }}
            </UiButton>
            <UiButton
              size="sm"
              :disabled="busy"
              :data-test="`wt-dict-remove-${row.id}`"
              @click="removeDictionary(row.id)"
            >
              {{ t('delete') }}
            </UiButton>
          </div>
        </li>
      </ul>
      <p v-else class="ui-hint">{{ t('wtDictionaryEmpty') }}</p>

      <div class="section-actions">
        <UiButton :disabled="!ready || busy || editing !== undefined" data-test="wt-dict-new" @click="startNew">
          {{ t('wtDictionaryNew') }}
        </UiButton>
        <UiButton :disabled="!ready || busy || editing !== undefined" data-test="wt-dict-import" @click="chooseImport">
          {{ t('wtDictionaryImport') }}
        </UiButton>
        <input
          ref="fileInput"
          type="file"
          accept=".json,application/json"
          hidden
          data-test="wt-dict-file"
          @change="onImportPicked"
        />
      </div>
    </div>

    <form
      v-if="editing !== undefined"
      ref="formEl"
      class="wt-dict-form"
      data-test="wt-dict-form"
      @submit.prevent="saveDraft"
    >
      <UiNotice v-if="importedPendingSave" live="polite" data-test="wt-dict-import-save-hint">
        <p>{{ t('wtDictionaryImportSaveHint') }}</p>
      </UiNotice>
      <UiInput v-model="draftLabel" :disabled="busy" :placeholder="t('wtDictionaryName')" data-test="wt-dict-name" />
      <UiInput
        v-model="draftHosts"
        :disabled="busy"
        :placeholder="t('wtDictionaryHostsPlaceholder')"
        data-test="wt-dict-hosts"
        @blur="normalizeDraftHosts"
      />
      <div class="wt-dict-entry-tools">
        <UiButton
          size="sm"
          :disabled="busy"
          data-test="wt-dict-fill-example"
          @click="fillExampleEntries(t('wtDictionaryEntriesExample'))"
        >
          {{ t('wtDictionaryFillExample') }}
        </UiButton>
        <UiButton
          size="sm"
          :disabled="busy || invalidEntryLines.length === 0"
          data-test="wt-dict-strip-invalid"
          @click="stripInvalidLines"
        >
          {{ t('wtDictionaryStripInvalid') }}
        </UiButton>
      </div>
      <UiTextarea
        v-model="draftEntries"
        mono
        rows="8"
        spellcheck="false"
        autocomplete="off"
        :disabled="busy"
        :placeholder="t('wtDictionaryEntriesPlaceholder')"
        data-test="wt-dict-entries"
      />
      <div
        v-if="invalidEntryLines.length > 0"
        class="wt-dict-invalid-box"
        role="status"
        data-test="wt-dict-invalid-lines"
      >
        <p class="wt-dict-invalid-title">{{ t('wtDictionaryInvalidLines', { count: invalidEntryLines.length }) }}</p>
        <ul class="wt-dict-invalid-list">
          <li v-for="item in shownInvalidLines" :key="item.line" data-test="wt-dict-invalid-line-item">
            {{ t('wtDictionaryInvalidLineItem', { line: item.line, text: summarizeInvalidLine(item.text) }) }}
          </li>
          <li v-if="moreInvalidLineCount > 0" class="ui-hint">
            {{ t('wtDictionaryInvalidLineMore', { count: moreInvalidLineCount }) }}
          </li>
        </ul>
      </div>
      <div class="section-actions">
        <UiButton variant="primary" :disabled="busy" data-test="wt-dict-save" type="submit">{{ t('save') }}</UiButton>
        <UiButton :disabled="busy" data-test="wt-dict-cancel" @click="cancelEdit">{{ t('cancel') }}</UiButton>
      </div>
    </form>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import UiButton from '../../components/ui/UiButton.vue'
import UiInput from '../../components/ui/UiInput.vue'
import UiNotice from '../../components/ui/UiNotice.vue'
import UiSwitch from '../../components/ui/UiSwitch.vue'
import UiTextarea from '../../components/ui/UiTextarea.vue'
import { useI18n } from '../../components/ui-preferences'
import type { MessageKey } from '../../i18n'
import { DICTIONARY_CATEGORIES, type DictionaryCategory } from '../../translation/dictionaries/index'
import { useCustomDictionaries } from './useCustomDictionaries'
import type { CustomDictionary } from '../../translation/custom-dictionaries'

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true })

const { t } = useI18n()
const {
  ready,
  busy,
  builtins,
  custom,
  editing,
  draftLabel,
  draftHosts,
  draftEntries,
  importedPendingSave,
  invalidEntryLines,
  setBuiltin,
  setCustomEnabled,
  startNew,
  startEdit,
  cancelEdit,
  normalizeDraftHosts,
  stripInvalidLines,
  fillExampleEntries,
  saveDraft,
  removeDictionary,
  exportDictionary,
  importFile,
} = useCustomDictionaries(() => props.active)

const CATEGORY_LABELS: Record<DictionaryCategory, MessageKey> = {
  'ai-code': 'wtDictionaryCategoryAiCode',
  'ai-model': 'wtDictionaryCategoryAiModel',
  cloud: 'wtDictionaryCategoryCloud',
  code: 'wtDictionaryCategoryCode',
  design: 'wtDictionaryCategoryDesign',
  productivity: 'wtDictionaryCategoryProductivity',
  academic: 'wtDictionaryCategoryAcademic',
  finance: 'wtDictionaryCategoryFinance',
  commerce: 'wtDictionaryCategoryCommerce',
  media: 'wtDictionaryCategoryMedia',
  community: 'wtDictionaryCategoryCommunity',
}

const query = ref('')
const filtering = computed(() => query.value.trim() !== '')
/** 用户收起的分类；搜索时全部展开显示匹配项 */
const collapsed = ref<ReadonlySet<DictionaryCategory>>(new Set())

function onToggle(category: DictionaryCategory, event: Event): void {
  if (filtering.value) return
  const open = (event.target as HTMLDetailsElement).open
  if (open !== collapsed.value.has(category)) return
  const next = new Set(collapsed.value)
  if (open) next.delete(category)
  else next.add(category)
  collapsed.value = next
}

const builtinGroups = computed(() => {
  const needle = query.value.trim().toLowerCase()
  const rows =
    needle === ''
      ? builtins.value
      : builtins.value.filter((row) => row.label.toLowerCase().includes(needle) || row.hosts.includes(needle))
  return DICTIONARY_CATEGORIES.map((category) => ({
    category,
    label: CATEGORY_LABELS[category],
    rows: rows.filter((row) => row.category === category),
  })).filter((group) => group.rows.length > 0)
})

const fileInput = ref<HTMLInputElement | undefined>()
const formEl = ref<HTMLFormElement | undefined>()

const MAX_SHOWN_INVALID_LINES = 4
const shownInvalidLines = computed(() => invalidEntryLines.value.slice(0, MAX_SHOWN_INVALID_LINES))
const moreInvalidLineCount = computed(() =>
  Math.max(0, invalidEntryLines.value.length - shownInvalidLines.value.length),
)

function summarizeInvalidLine(raw: string): string {
  const trimmed = raw.trim()
  return trimmed.length > 60 ? `${trimmed.slice(0, 60)}…` : trimmed
}

function entryCount(row: CustomDictionary): number {
  return Object.keys(row.entries).length
}

function chooseImport(): void {
  fileInput.value?.click()
}

async function onImportPicked(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file !== undefined && (await importFile(file))) {
    await nextTick()
    const reduceMotion =
      typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
    formEl.value?.scrollIntoView?.({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'nearest' })
  }
}
</script>

<style scoped>
.wt-builtin-search {
  max-width: 360px;
  margin-bottom: 12px;
}

.wt-builtin-groups {
  display: grid;
  gap: 24px;
}

.wt-builtin-group {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  /* 百余站点：屏幕外的分类跳过排版与绘制 */
  content-visibility: auto;
  contain-intrinsic-size: auto 320px;
}

.wt-builtin-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin: 0 0 10px;
  font-size: 13px;
  font-weight: 600;
  color: var(--gcn-fg);
  cursor: pointer;
  list-style: none;
}

.wt-builtin-heading::-webkit-details-marker {
  display: none;
}

.wt-builtin-heading::before {
  content: '';
  width: 6px;
  height: 6px;
  margin-right: -4px;
  border-right: 1.5px solid currentColor;
  border-bottom: 1.5px solid currentColor;
  transform: rotate(-45deg);
  transition: transform 0.15s ease;
}

.wt-builtin-group[open] > .wt-builtin-heading::before {
  transform: rotate(45deg);
}

.wt-builtin-heading:focus-visible {
  outline: 2px solid var(--gcn-accent, currentColor);
  outline-offset: 2px;
  border-radius: 4px;
}

.wt-builtin-count {
  margin-left: auto;
  font-size: 12px;
  font-weight: 400;
  font-variant-numeric: tabular-nums;
  color: var(--gcn-fg-muted);
}

.wt-builtins {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}

@media (max-width: 680px) {
  .wt-builtins {
    grid-template-columns: minmax(0, 1fr);
  }
}

.wt-builtin-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-areas:
    'name switch'
    'hosts switch'
    'access switch';
  align-items: center;
  column-gap: 12px;
  row-gap: 2px;
  padding: 12px 14px;
  background: var(--gcn-card-bg);
  border: 1px solid var(--gcn-card-border);
  border-radius: var(--gcn-card-radius);
}

.wt-builtin-switch {
  display: contents;
}

.wt-builtin-switch :deep(.ui-switch-label) {
  grid-area: name;
  font-size: 14px;
  font-weight: 500;
  line-height: 1.4;
  color: var(--gcn-fg);
}

.wt-builtin-switch :deep(.ui-switch-track) {
  grid-area: switch;
}

.wt-builtin-hosts {
  grid-area: hosts;
  font-size: 12px;
  line-height: 1.4;
  color: var(--gcn-fg-muted);
  overflow-wrap: anywhere;
}

.wt-builtin-access {
  grid-area: access;
  font-size: 12px;
  line-height: 1.4;
  color: var(--gcn-fg-muted);
}

.wt-custom-group {
  padding-top: 16px;
  border-top: 1px solid var(--gcn-border-muted);
}

.wt-dict-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  padding: 12px 14px;
  background: var(--gcn-card-bg);
  border: 1px solid var(--gcn-card-border);
  border-radius: var(--gcn-card-radius);
}

.wt-dict-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  font-variant-numeric: tabular-nums;
}

.wt-origin {
  font-size: 14px;
  font-weight: 500;
  overflow-wrap: anywhere;
}

.wt-dict-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.wt-dict-form {
  display: grid;
  gap: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--gcn-border-muted);
}

.wt-dict-entry-tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.wt-dict-invalid-box {
  display: grid;
  gap: 4px;
  padding: 10px 12px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--gcn-danger-fg, #cf222e);
  background: var(--gcn-danger-bg, var(--gcn-bg-muted));
  border: 1px solid var(--gcn-border-muted);
  border-radius: var(--gcn-radius);
  overflow-wrap: anywhere;
}

.wt-dict-invalid-title {
  margin: 0;
  font-weight: 600;
}

.wt-dict-invalid-list {
  margin: 0;
  padding-left: 18px;
  font-family: var(--gcn-font-mono);
}
</style>
