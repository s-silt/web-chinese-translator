<template>
  <section
    :id="props.view === 'all' ? 'wt-tools-title' : undefined"
    class="wt-tools-group"
    :aria-labelledby="toolsHeading"
  >
    <div v-if="props.view === 'all' || props.view === 'profiles'" class="section">
      <h2 id="wt-tools-heading" class="section-title">{{ t('wtProfilesTitle') }}</h2>
      <p class="ui-hint">{{ t('wtProfilesDesc') }}</p>
      <div class="wt-inline-row">
        <label class="wt-text-field" for="wt-profile-name-input">
          <span class="ui-label">{{ t('wtProfileNameLabel') }}</span>
          <UiInput
            id="wt-profile-name-input"
            v-model="newProfileName"
            :placeholder="t('wtProfileNamePlaceholder')"
            data-test="wt-profile-name-input"
          />
        </label>
        <UiButton
          variant="primary"
          size="sm"
          :disabled="!canSaveProfile"
          data-test="wt-profile-save"
          @click="saveProfile"
          >{{ t('wtProfileSaveCurrent') }}</UiButton
        >
      </div>
      <ul v-if="config.modelProfiles.length" class="wt-compact-list" data-test="wt-profile-list">
        <li v-for="p in config.modelProfiles" :key="p.id" class="wt-compact-item">
          <div class="wt-compact-main">
            <strong>{{ p.name }}</strong
            ><span class="wt-compact-meta">{{ p.model }} · {{ p.baseUrl }}</span>
          </div>
          <div class="wt-compact-actions">
            <UiButton size="sm" :data-test="`wt-profile-apply-${p.id}`" @click="applyProfile(p)">{{
              t('wtProfileApply')
            }}</UiButton>
            <UiButton size="sm" variant="danger" :data-test="`wt-profile-del-${p.id}`" @click="deleteProfile(p.id)">{{
              t('wtProfileDelete')
            }}</UiButton>
          </div>
        </li>
      </ul>
      <div v-if="config.modelProfiles.length" class="wt-field-row">
        <label class="wt-field-label" for="wt-selection-profile">{{ t('wtProfileSelectionLabel') }}</label>
        <UiSelect
          id="wt-selection-profile"
          :model-value="config.selectionProfileId"
          :options="selectionProfileOptions"
          data-test="wt-selection-profile"
          @update:model-value="updateSelectionProfile"
        />
      </div>
      <UiSwitch
        v-if="config.selectionProfileId"
        id="wt-input-use-selection-profile"
        :checked="config.inputUsesSelectionProfile"
        :label="t('wtProfileInputOptIn')"
        data-test="wt-input-use-selection-profile"
        @change="updateInputProfile"
      />
    </div>

    <div v-if="props.view === 'all' || props.view === 'style'" class="section">
      <h2 id="wt-style-heading" class="section-title">{{ t('wtStyleLabel') }}</h2>
      <template v-for="field in styleSelects" :key="field.id">
        <template v-if="field.id === 'wt-style-select'">
          <UiSwitch
            id="wt-hover-translate"
            :disabled="!configLoaded"
            :checked="config.hoverTranslateEnabled"
            :label="t('wtHoverTranslateLabel')"
            aria-describedby="wt-hover-hint"
            data-test="wt-hover-translate"
            @change="updateHoverTranslate"
          />
          <p id="wt-hover-hint" class="ui-hint">{{ t('wtHoverTranslateDesc') }}</p>
        </template>
        <div class="wt-field-row">
          <label class="wt-field-label" :for="field.id">{{ t(field.label) }}</label>
          <UiSelect
            :id="field.id"
            :disabled="!configLoaded"
            :model-value="field.value"
            :options="field.options"
            :data-test="field.id"
            @update:model-value="field.onUpdate"
          />
        </div>
      </template>
    </div>

    <div v-if="props.view === 'all' || props.view === 'glossary'" class="section">
      <h2 id="wt-glossary-heading" class="section-title">{{ t('wtGlossaryLabel') }}</h2>
      <div class="wt-inline-row">
        <label class="wt-text-field" for="wt-glossary-source">
          <span class="ui-label">{{ t('source') }}</span>
          <UiInput
            id="wt-glossary-source"
            v-model="glossarySource"
            :placeholder="t('wtGlossarySourcePlaceholder')"
            data-test="wt-glossary-source"
          />
        </label>
        <label class="wt-text-field" for="wt-glossary-target">
          <span class="ui-label">{{ t('target') }}</span>
          <UiInput
            id="wt-glossary-target"
            v-model="glossaryTarget"
            :placeholder="t('wtGlossaryTargetPlaceholder')"
            data-test="wt-glossary-target"
          />
        </label>
        <UiButton
          size="sm"
          :disabled="savingGlossary || !glossarySource.trim() || !glossaryTarget.trim()"
          data-test="wt-glossary-add"
          @click="addGlossaryTerm"
          >{{ t('wtGlossaryAdd') }}</UiButton
        >
      </div>
      <div class="wt-inline-row">
        <UiButton
          size="sm"
          data-test="wt-glossary-bulk-toggle"
          :aria-controls="bulkOpen ? 'wt-glossary-import-panel' : undefined"
          :aria-expanded="bulkOpen"
          @click="bulkOpen = !bulkOpen"
          >{{ t('wtGlossaryBulkToggle') }}</UiButton
        >
        <UiButton v-if="config.promptGlossary.length" size="sm" data-test="wt-glossary-copy" @click="copyGlossary">{{
          t('wtGlossaryCopy')
        }}</UiButton>
      </div>
      <div v-if="bulkOpen" id="wt-glossary-import-panel" class="wt-bulk-box" data-test="wt-glossary-bulk-box">
        <UiTextarea
          v-model="bulkText"
          :rows="4"
          :aria-label="t('wtGlossaryBulkToggle')"
          :placeholder="t('wtGlossaryBulkPlaceholder')"
          data-test="wt-glossary-bulk-input"
        />
        <div class="wt-inline-row">
          <UiButton
            size="sm"
            variant="primary"
            :disabled="savingGlossary || !bulkText.trim()"
            data-test="wt-glossary-bulk-import"
            @click="importBulkGlossary"
            >{{ t('wtGlossaryBulkImport') }}</UiButton
          >
        </div>
      </div>
      <ul v-if="config.promptGlossary.length" class="wt-compact-list" data-test="wt-glossary-list">
        <li v-for="e in config.promptGlossary" :key="e.source" class="wt-compact-item">
          <span class="wt-compact-main"
            ><code>{{ e.source }}</code> → <strong>{{ e.target }}</strong></span
          >
          <UiButton
            size="sm"
            variant="danger"
            :disabled="savingGlossary"
            @click="saveGlossary(config.promptGlossary.filter((x) => x.source !== e.source))"
            >{{ t('wtProfileDelete') }}</UiButton
          >
        </li>
      </ul>
    </div>

    <div v-if="props.view === 'all'" class="section">
      <h2 class="section-title">{{ t('wtUsageTitle') }}</h2>
      <dl class="pairs" data-test="wt-usage-stats">
        <template v-for="[k, val] in usagePairs" :key="k"
          ><dt>{{ t(k) }}</dt>
          <dd>{{ val }}</dd></template
        >
      </dl>
      <ul v-if="cacheStats.hosts.length" class="wt-compact-list" data-test="wt-cache-host-list">
        <li v-for="item in cacheStats.hosts" :key="item.host" class="wt-compact-item">
          <span class="wt-compact-main"
            ><strong>{{ item.host }}</strong
            ><span class="wt-compact-meta">{{ item.entries }}</span></span
          >
          <UiButton size="sm" @click="runCacheAction({ type: 'wt:clear-site-cache', host: item.host })">{{
            t('wtClearCache')
          }}</UiButton>
        </li>
      </ul>
      <div class="wt-inline-row">
        <UiButton size="sm" data-test="wt-stats-refresh" @click="refreshStats">{{ t('wtCacheRefresh') }}</UiButton>
        <UiButton size="sm" data-test="wt-cache-clear" @click="runCacheAction({ type: 'wt:clear-cache' })">{{
          t('wtClearCache')
        }}</UiButton>
        <UiButton size="sm" variant="danger" data-test="wt-usage-reset" @click="resetUsage">{{
          t('wtUsageReset')
        }}</UiButton>
      </div>
    </div>

    <div v-if="props.view === 'all'" class="section">
      <h2 class="section-title">{{ t('wtBackupTitle') }}</h2>
      <p class="ui-hint">{{ t('wtBackupDesc') }}</p>
      <div class="wt-inline-row">
        <UiButton size="sm" data-test="wt-backup-export" @click="handleExport">{{ t('wtBackupExport') }}</UiButton>
        <UiButton size="sm" :disabled="restoring" data-test="wt-backup-import" @click="importInput?.click()">{{
          t('wtBackupImport')
        }}</UiButton>
        <input
          ref="importInput"
          type="file"
          accept="application/json,.json"
          class="sr-only"
          data-test="wt-backup-file"
          @change="handleImportFile"
        />
      </div>
      <div v-if="pendingBackup || skippedOrigins || visibleOmissions.length" class="wt-backup-preview">
        <p v-if="pendingBackup" data-test="wt-backup-preview" role="status">
          {{
            pendingBackup.missing.length
              ? t('wtBackupNeedsAccess', { origins: pendingBackup.missing.join(', ') })
              : t('wtBackupReady')
          }}
        </p>
        <p v-else-if="skippedOrigins" data-test="wt-backup-partial" role="status">
          {{ t('wtBackupPartial', { origins: skippedOrigins }) }}
        </p>
        <div v-if="visibleOmissions.length" data-test="wt-backup-omissions" role="status">
          <p>
            {{
              t(pendingBackup ? 'wtBackupProfileLimitPreview' : 'wtBackupProfileLimitResult', {
                max: MAX_MODEL_PROFILES,
              })
            }}
          </p>
          <ul>
            <li v-for="(name, i) in visibleOmissions" :key="i">{{ name }}</li>
          </ul>
        </div>
        <div v-if="pendingBackup" class="wt-inline-row">
          <UiButton
            size="sm"
            variant="primary"
            :disabled="restoring"
            data-test="wt-backup-confirm"
            @click="restoreBackup(true)"
            >{{ t(pendingBackup.missing.length ? 'wtBackupGrantAndRestore' : 'wtBackupRestore') }}</UiButton
          >
          <UiButton
            v-if="pendingBackup.missing.length"
            size="sm"
            :disabled="restoring"
            data-test="wt-backup-skip"
            @click="restoreBackup(false)"
            >{{ t('wtBackupSkipAccess') }}</UiButton
          >
          <UiButton size="sm" :disabled="restoring" @click="pendingBackup = undefined">{{ t('cancel') }}</UiButton>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { browser } from 'wxt/browser'
import { downloadText } from '../../components/download'
import { showToast } from '../../components/toast'
import { useI18n } from '../../components/ui-preferences'
import UiButton from '../../components/ui/UiButton.vue'
import UiInput from '../../components/ui/UiInput.vue'
import UiSelect from '../../components/ui/UiSelect.vue'
import UiSwitch from '../../components/ui/UiSwitch.vue'
import UiTextarea from '../../components/ui/UiTextarea.vue'
import type { MessageKey } from '../../i18n'
import { copySelectionText } from '../../translation/clipboard'
import { sendTranslationMessage } from '../../translation/client'
import {
  DEFAULT_TRANSLATION_CONFIG,
  hostPermissionPattern,
  isBilingualStyle,
  isDisplayMode,
  isTranslationStyle,
  type ModelProfile,
  type TranslationConfig,
} from '../../translation/config'
import {
  backupPermissionOrigins,
  exportConfigBackup,
  MAX_CONFIG_BACKUP_BYTES,
  parseConfigBackup,
  planConfigBackupRestore,
} from '../../translation/config-backup'
import { createId } from '../../translation/id'
import type { TranslationConfigPatch } from '../../translation/messages'
import type { PersistentCacheStats } from '../../translation/persistent-cache'
import {
  formatGlossaryBulkText,
  MAX_GLOSSARY_TERM_LENGTH,
  MAX_MODEL_PROFILES,
  MAX_PROMPT_GLOSSARY,
  parseGlossaryBulkText,
  type PromptGlossaryEntry,
} from '../../translation/preferences-extra'
import { emptyUsageStats, type UsageStatsSnapshot } from '../../translation/usage-stats'

const { t, language } = useI18n()
const props = withDefaults(
  defineProps<{
    view?: 'all' | 'profiles' | 'style' | 'glossary'
    currentConfig?: TranslationConfig
  }>(),
  { view: 'all', currentConfig: undefined },
)
const toolsHeading = computed(() =>
  props.view === 'style' ? 'wt-style-heading' : props.view === 'glossary' ? 'wt-glossary-heading' : 'wt-tools-heading',
)
const emit = defineEmits<{ saved: []; configureProfile: [profile: ModelProfile] }>()
const config = shallowRef<TranslationConfig>(DEFAULT_TRANSLATION_CONFIG),
  configLoaded = ref(false),
  usage = ref<UsageStatsSnapshot>(emptyUsageStats())
const cacheStats = ref<PersistentCacheStats>({ entries: 0, approxBytes: 0, expired: 0, hosts: [] })
const newProfileName = ref(''),
  glossarySource = ref(''),
  glossaryTarget = ref(''),
  bulkOpen = ref(false),
  bulkText = ref('')
const savingGlossary = ref(false),
  savingProfile = ref(false),
  importInput = ref<HTMLInputElement | null>(null),
  restoring = ref(false)
const pendingBackup = ref<{ config: TranslationConfig; missing: string[] }>(),
  skippedOrigins = ref(''),
  omittedProfiles = ref<readonly string[]>([])
let importGen = 0,
  usageEpoch = 0,
  cacheEpoch = 0,
  disposed = false
const withProfileLock = async <T,>(fn: () => Promise<T>): Promise<T> => {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
  return typeof locks?.request === 'function' ? await locks.request('wt:model-profiles', fn) : fn()
}

const pendingRestore = computed(
  () =>
    pendingBackup.value &&
    planConfigBackupRestore(pendingBackup.value.config, config.value, pendingBackup.value.missing),
)
const visibleOmissions = computed(() => pendingRestore.value?.omittedProfiles ?? omittedProfiles.value)
const canSaveProfile = computed(
  () => newProfileName.value.trim() !== '' && config.value.baseUrl !== '' && config.value.model !== '',
)
const selectionProfileOptions = computed(() => [
  { value: '', label: t('wtProfileSelectionDefault') },
  ...config.value.modelProfiles.map((p) => ({ value: p.id, label: `${p.name} (${p.model})` })),
])
const styleSelects = computed(() => [
  {
    id: 'wt-display-mode',
    label: 'wtDisplayModeLabel' as MessageKey,
    value: config.value.displayMode,
    options: [
      { value: 'replace', label: t('wtDisplayModeReplace') },
      { value: 'bilingual', label: t('wtDisplayModeBilingual') },
    ],
    onUpdate: (v: string) => {
      if (isDisplayMode(v)) void patchConfig({ displayMode: v })
    },
  },
  ...(config.value.displayMode === 'bilingual'
    ? [
        {
          id: 'wt-bilingual-style',
          label: 'wtBilingualStyleLabel' as MessageKey,
          value: config.value.bilingualStyle,
          options: [
            { value: 'subtle', label: t('wtBilingualStyleSubtle') },
            { value: 'highlight', label: t('wtBilingualStyleHighlight') },
            { value: 'underline', label: t('wtBilingualStyleUnderline') },
          ],
          onUpdate: (v: string) => {
            if (isBilingualStyle(v)) void patchConfig({ bilingualStyle: v })
          },
        },
      ]
    : []),
  {
    id: 'wt-style-select',
    label: 'wtStyleLabel' as MessageKey,
    value: config.value.translationStyle,
    options: [
      { value: 'natural', label: t('wtStyleNatural') },
      { value: 'technical', label: t('wtStyleTechnical') },
      { value: 'academic', label: t('wtStyleAcademic') },
      { value: 'concise', label: t('wtStyleConcise') },
    ],
    onUpdate: (v: string) => {
      if (isTranslationStyle(v)) void patchConfig({ translationStyle: v })
    },
  },
])
const fmtBytes = (b: number) =>
  b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(2)} MB`
const usagePairs = computed<[MessageKey, string][]>(() => [
  [
    'wtUsageToday',
    `${usage.value.today.requests} / ${(usage.value.today.inputTokens + usage.value.today.outputTokens).toLocaleString(language.value)}`,
  ],
  [
    'wtUsageMonth',
    `${usage.value.month.requests} / ${(usage.value.month.inputTokens + usage.value.month.outputTokens).toLocaleString(language.value)}`,
  ],
  ['wtUsageCacheHits', usage.value.total.cacheHits.toLocaleString(language.value)],
  [
    'wtCacheStatsLabel',
    `${cacheStats.value.entries.toLocaleString(language.value)} (${fmtBytes(cacheStats.value.approxBytes)})`,
  ],
])

async function refreshStats(): Promise<void> {
  const uEp = usageEpoch,
    cEp = cacheEpoch
  const [u, c] = await Promise.all([
    sendTranslationMessage({ type: 'wt:get-usage-stats' }),
    sendTranslationMessage({ type: 'wt:get-cache-stats' }),
  ])
  if (disposed) return
  if (u.ok && uEp === usageEpoch) usage.value = u.usageStats
  if (c.ok && cEp === cacheEpoch) cacheStats.value = c.cacheStats
  const fail = [u, c].find((r) => !r.ok)
  if (fail) showToast('danger', 'wtToolsFailed', { error: fail.error })
}
async function patchConfig(
  patch: TranslationConfigPatch,
  expectedGlossary?: readonly PromptGlossaryEntry[],
  expectedInputProfile?: Pick<ModelProfile, 'id' | 'baseUrl'>,
): Promise<boolean> {
  const reply = await sendTranslationMessage({ type: 'wt:save-config', patch, expectedGlossary, expectedInputProfile })
  if (!reply.ok) {
    if (reply.code === 'glossary-conflict') {
      const lat = await sendTranslationMessage({ type: 'wt:get-config' })
      if (lat.ok) {
        config.value = lat.config
        showToast('danger', 'wtGlossaryConflict')
      } else showToast('danger', 'wtToolsFailed', { error: lat.error })
    } else showToast('danger', 'wtToolsFailed', { error: reply.error })
    return false
  }
  config.value = reply.config
  configLoaded.value = true
  emit('saved')
  return true
}
const grantOrigins = async (origins: string[]) =>
  (await browser.permissions.request({ origins }).catch(() => false)) ||
  (showToast('danger', 'wtPermissionDenied'), false)
async function saveProfile(): Promise<void> {
  const name = newProfileName.value.trim()
  if (!name || !config.value.baseUrl || !config.value.model || savingProfile.value) return
  savingProfile.value = true
  try {
    await withProfileLock(async () => {
      const lat = await sendTranslationMessage({ type: 'wt:get-config' })
      if (!lat.ok) {
        showToast('danger', 'wtToolsFailed', { error: lat.error })
        return
      }
      if (!lat.config.baseUrl || !lat.config.model) return
      const profile: ModelProfile = {
        id: createId().slice(0, 12),
        name,
        baseUrl: lat.config.baseUrl,
        model: lat.config.model,
        apiType: lat.config.apiType,
        temperature: lat.config.temperature,
      }
      if (await patchConfig({ modelProfiles: [...lat.config.modelProfiles, profile], activeProfileId: profile.id })) {
        if (newProfileName.value.trim() === name) newProfileName.value = ''
        showToast('success', 'saved')
      }
    })
  } finally {
    savingProfile.value = false
  }
}
const urlOrigin = (raw: string): string | undefined => {
  try {
    return raw ? new URL(raw).origin : undefined
  } catch {
    return undefined
  }
}
async function applyProfile(p: ModelProfile): Promise<void> {
  const targetOrig = urlOrigin(p.baseUrl),
    localOrig = urlOrigin(config.value.baseUrl)
  if (!targetOrig || (localOrig !== undefined && localOrig !== targetOrig)) {
    emit('configureProfile', p)
    return
  }
  if (!(await grantOrigins([hostPermissionPattern(p.baseUrl)]))) return
  await withProfileLock(async () => {
    const lat = await sendTranslationMessage({ type: 'wt:get-config' })
    if (!lat.ok) {
      showToast('danger', 'wtToolsFailed', { error: lat.error })
      return
    }
    config.value = lat.config
    const curOrig = urlOrigin(lat.config.baseUrl)
    const current = lat.config.modelProfiles.find((x) => x.id === p.id)
    if (
      !current ||
      current.baseUrl !== p.baseUrl ||
      current.model !== p.model ||
      current.apiType !== p.apiType ||
      current.temperature !== p.temperature
    )
      return
    if (curOrig !== undefined && curOrig !== targetOrig) {
      emit('configureProfile', current)
      return
    }
    if (
      await patchConfig({
        baseUrl: current.baseUrl,
        model: current.model,
        apiType: current.apiType,
        temperature: current.temperature,
        activeProfileId: current.id,
      })
    )
      showToast('success', 'saved')
  })
}
async function deleteProfile(id: string): Promise<void> {
  if (savingProfile.value) return
  savingProfile.value = true
  try {
    await withProfileLock(async () => {
      const lat = await sendTranslationMessage({ type: 'wt:get-config' })
      if (!lat.ok) {
        showToast('danger', 'wtToolsFailed', { error: lat.error })
        return
      }
      await patchConfig({
        modelProfiles: lat.config.modelProfiles.filter((x) => x.id !== id),
        ...(lat.config.activeProfileId === id ? { activeProfileId: '' } : {}),
        ...(lat.config.selectionProfileId === id ? { selectionProfileId: '' } : {}),
      })
    })
  } finally {
    savingProfile.value = false
  }
}
async function updateSelectionProfile(value: string): Promise<void> {
  const p = config.value.modelProfiles.find((x) => x.id === value)
  if (!p || (await grantOrigins([hostPermissionPattern(p.baseUrl)]))) await patchConfig({ selectionProfileId: value })
}
async function updateInputProfile(enabled: boolean): Promise<void> {
  const p = config.value.modelProfiles.find((x) => x.id === config.value.selectionProfileId)
  if (p && (!enabled || (await grantOrigins([hostPermissionPattern(p.baseUrl)]))))
    await patchConfig(
      { inputUsesSelectionProfile: enabled },
      undefined,
      enabled ? { id: p.id, baseUrl: p.baseUrl } : undefined,
    )
}
async function updateHoverTranslate(v: boolean): Promise<void> {
  if (!v || (await grantOrigins(['http://*/*', 'https://*/*']))) await patchConfig({ hoverTranslateEnabled: v })
}
async function saveGlossary(entries: PromptGlossaryEntry[]): Promise<boolean> {
  if (savingGlossary.value) return false
  if (entries.length > MAX_PROMPT_GLOSSARY) {
    showToast('danger', 'wtGlossaryLimit', { max: MAX_PROMPT_GLOSSARY })
    return false
  }
  savingGlossary.value = true
  try {
    return await patchConfig({ promptGlossary: entries }, config.value.promptGlossary)
  } finally {
    savingGlossary.value = false
  }
}
async function addGlossaryTerm(): Promise<void> {
  const rs = glossarySource.value,
    rt = glossaryTarget.value,
    s = rs.trim(),
    tg = rt.trim()
  if (!s || !tg) return
  if (s.length > MAX_GLOSSARY_TERM_LENGTH || tg.length > MAX_GLOSSARY_TERM_LENGTH) {
    showToast('danger', 'wtGlossaryTermTooLong', { max: MAX_GLOSSARY_TERM_LENGTH })
    return
  }
  if (
    (await saveGlossary([
      ...config.value.promptGlossary.filter((x) => x.source.toLowerCase() !== s.toLowerCase()),
      { source: s, target: tg },
    ])) &&
    glossarySource.value === rs &&
    glossaryTarget.value === rt
  ) {
    glossarySource.value = ''
    glossaryTarget.value = ''
  }
}
async function importBulkGlossary(): Promise<void> {
  const draft = bulkText.value,
    parsed = parseGlossaryBulkText(draft)
  if (!parsed.ok) {
    showToast(
      'danger',
      parsed.reason === 'invalid'
        ? 'wtGlossaryInvalidLine'
        : parsed.reason === 'limit'
          ? 'wtGlossaryLimit'
          : 'wtGlossaryEmpty',
      parsed.reason === 'invalid' ? { line: parsed.line, max: MAX_GLOSSARY_TERM_LENGTH } : { max: MAX_PROMPT_GLOSSARY },
    )
    return
  }
  const merged = new Map(config.value.promptGlossary.map((x) => [x.source.toLowerCase(), x]))
  for (const item of parsed.entries) merged.set(item.source.toLowerCase(), item)
  if (await saveGlossary([...merged.values()])) {
    if (bulkText.value === draft) {
      bulkText.value = ''
      bulkOpen.value = false
    }
    showToast('success', 'wtGlossaryImported', { count: parsed.entries.length })
  }
}
async function copyGlossary(): Promise<void> {
  if (!config.value.promptGlossary.length) return
  const ok = await copySelectionText(formatGlossaryBulkText(config.value.promptGlossary))
  showToast(ok ? 'success' : 'danger', ok ? 'wtGlossaryCopied' : 'wtToolbarCopyFailed')
}
async function runCacheAction(
  msg: { type: 'wt:clear-cache' } | { type: 'wt:clear-site-cache'; host: string },
): Promise<void> {
  const r = await sendTranslationMessage(msg)
  if (r.ok) {
    cacheEpoch += 1
    showToast('success', 'wtClearCacheDone')
    await refreshStats()
  } else showToast('danger', 'wtToolsFailed', { error: r.error })
}
async function resetUsage(): Promise<void> {
  const r = await sendTranslationMessage({ type: 'wt:reset-usage-stats' })
  if (disposed) return
  if (r.ok) {
    usageEpoch += 1
    usage.value = r.usageStats
  } else showToast('danger', 'wtToolsFailed', { error: r.error })
}
async function handleExport(): Promise<void> {
  const r = await sendTranslationMessage({ type: 'wt:get-config' })
  if (disposed) return
  if (!r.ok) {
    showToast('danger', 'wtToolsFailed', { error: r.error })
    return
  }
  config.value = r.config
  configLoaded.value = true
  downloadText('web-chinese-translator-config.json', exportConfigBackup(config.value), 'application/json')
  showToast('success', 'wtBackupExported')
}
async function missingOrigins(imported: TranslationConfig): Promise<string[]> {
  const req = backupPermissionOrigins(imported),
    ok = await Promise.all(req.map((o) => browser.permissions.contains({ origins: [o] }).catch(() => false)))
  return req.filter((_, i) => !ok[i])
}
async function handleImportFile(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement,
    file = input.files?.[0]
  input.value = ''
  if (!file || restoring.value) return
  const gen = ++importGen
  pendingBackup.value = undefined
  skippedOrigins.value = ''
  omittedProfiles.value = []
  if (file.size > MAX_CONFIG_BACKUP_BYTES) {
    showToast('danger', 'wtBackupTooLarge')
    return
  }
  let txt: string
  try {
    txt = await file.text()
  } catch {
    if (!disposed && gen === importGen) showToast('danger', 'wtBackupReadFailed')
    return
  }
  if (disposed || gen !== importGen) return
  const parsed = parseConfigBackup(txt)
  if (!parsed.ok) {
    showToast('danger', 'wtToolsFailed', { error: parsed.error })
    return
  }
  const missing = await missingOrigins(parsed.config)
  if (!disposed && gen === importGen) pendingBackup.value = { config: parsed.config, missing }
}
async function restoreBackup(requestAccess: boolean): Promise<void> {
  const pending = pendingBackup.value
  if (!pending || restoring.value || disposed) return
  restoring.value = true
  try {
    if (requestAccess && pending.missing.length) {
      try {
        await browser.permissions.request({ origins: [...pending.missing] })
      } catch {
        /* 平台拒绝时继续按已授权限恢复 */
      }
    }
    if (disposed) return
    const missing = await missingOrigins(pending.config)
    if (disposed) return
    pendingBackup.value = { ...pending, missing }
    const plan = pendingRestore.value
    if (plan && (await patchConfig(plan.patch))) {
      if (disposed) return
      pendingBackup.value = undefined
      skippedOrigins.value = missing.join(', ')
      omittedProfiles.value = plan.omittedProfiles
      if (!missing.length) showToast('success', 'wtBackupImported')
    }
  } finally {
    restoring.value = false
  }
}
watch(
  () => props.currentConfig,
  (current) => {
    if (!current) return
    config.value = current
    configLoaded.value = true
  },
  { immediate: true },
)
async function refreshView(): Promise<void> {
  const view = props.view
  const previous = config.value
  const r = await sendTranslationMessage({ type: 'wt:get-config' })
  if (disposed || view !== props.view) return
  if (r.ok && config.value === previous) {
    config.value = r.config
    configLoaded.value = true
  }
  if (view === 'all') await refreshStats()
}
watch(() => props.view, refreshView)
onMounted(refreshView)
onBeforeUnmount(() => {
  disposed = true
  importGen += 1
})
</script>

<style scoped>
.wt-tools-group {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.wt-backup-preview {
  overflow-wrap: anywhere;
}
.wt-inline-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  margin-top: 10px;
}
.wt-inline-row:has(.wt-text-field) {
  align-items: end;
}
.wt-text-field {
  display: grid;
  gap: 4px;
  min-width: 0;
  max-width: 100%;
}
.wt-field-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 12px;
}
.wt-field-label {
  font-weight: 500;
}
.wt-compact-list {
  list-style: none;
  padding: 0;
  margin: 10px 0 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.wt-compact-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid var(--gcn-border);
  border-radius: var(--gcn-radius);
}
.wt-compact-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  overflow-wrap: anywhere;
}
.wt-compact-meta {
  font-size: 0.8rem;
  font-variant-numeric: tabular-nums;
  color: var(--gcn-fg-muted);
  word-break: break-all;
}
.wt-compact-actions {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}
.wt-bulk-box {
  margin-top: 8px;
}
</style>
