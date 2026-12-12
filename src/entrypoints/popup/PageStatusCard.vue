<template>
  <section class="popup-card" aria-labelledby="wt-popup-title">
    <h2 id="wt-popup-title" :class="scene ? 'ui-subtitle' : 'sr-only'">
      {{ t(scene === 'github' ? 'popupSceneGithub' : scene === 'article' ? 'popupSceneArticle' : 'wtPageTitle') }}
    </h2>
    <slot />
    <div class="popup-card-head">
      <span class="popup-card-host" :title="host || origin">{{ host || origin }}</span>
      <UiBadge :tone="sensitive ? 'attention' : wtStateTone(state)" dot live data-test="wt-page-state">
        {{ sensitive ? t('wtSensitiveSkipped') : t(WT_STATE_MESSAGE[state]) }}
      </UiBadge>
    </div>
    <div class="popup-card-actions">
      <UiButton
        variant="primary"
        size="md"
        :disabled="primaryDisabled"
        :aria-busy="busy"
        :aria-describedby="primaryReason !== '' ? 'wt-primary-reason' : undefined"
        data-test="wt-translate-page"
        @click="onPrimary"
      >
        {{ primaryLabel }}
      </UiButton>
      <div class="popup-card-secondary-actions">
        <UiButton
          v-if="!sensitive && (canRestoreFixed || (canRestore && canResume))"
          variant="default"
          size="sm"
          :disabled="busy"
          data-test="wt-restore-page"
          @click="restore"
        >
          {{ t('wtRestore') }}
        </UiButton>
        <UiButton
          class="popup-card-exclude"
          variant="invisible"
          size="sm"
          :disabled="excludeDisabled"
          :aria-describedby="excludeDisabled && primaryReason !== '' ? 'wt-primary-reason' : undefined"
          data-test="wt-exclude-site"
          @click="excludeSite(!siteExcluded)"
        >
          {{ siteExcluded ? t('includePage') : t('wtExcludeSite') }}
        </UiButton>
      </div>
    </div>
    <div v-if="progress" class="popup-card-progress" data-test="wt-progress">
      <div
        v-if="progress.budget > 0"
        class="popup-card-meter"
        role="progressbar"
        :aria-label="t('wtProgressLabel')"
        aria-valuemin="0"
        :aria-valuemax="progress.budget"
        :aria-valuenow="Math.min(progress.spent, progress.budget)"
      >
        <span :style="{ width: `${percent}%` }"></span>
      </div>
      <span class="ui-hint" data-test="wt-progress-text">{{ progressText }}</span>
      <p v-for="hint in skipHints" :key="hint.key" class="ui-hint" :data-test="`wt-skip-${hint.key}`">
        {{ t(hint.text, { count: hint.count }) }}
      </p>
    </div>
    <!-- 只播报原因的出现与消失，轮询带来的数字变化不重复播报 -->
    <p class="sr-only" role="status" aria-live="polite" data-test="wt-skip-status">{{ skipAnnouncement }}</p>
    <div v-if="failedCount > 0 && !outOfScope" class="popup-card-failed">
      <span class="ui-hint is-danger" data-test="wt-failed">{{ t('wtFailedCount', { count: failedCount }) }}</span>
      <UiButton v-if="canRetryFailed" size="sm" data-test="wt-retry-failed" :disabled="busy" @click="retryFailed">
        {{ t('wtRetryFailed') }}
      </UiButton>
      <!-- 暂停或达到上限时引擎不接受单独重试：继续翻译会一并重试，记录数上限只能恢复原文 -->
      <span v-else class="ui-hint" data-test="wt-failed-hint">
        {{ t(canResume ? 'wtFailedRetryWithResume' : 'wtFailedNoRetry') }}
      </span>
    </div>
    <p v-if="sensitive" :id="primaryReason === 'wtSensitivePage' ? 'wt-primary-reason' : undefined" class="ui-hint">
      {{ t('wtSensitivePage') }}
    </p>
    <p
      v-else-if="state === 'out-of-scope'"
      :id="primaryReason === 'wtScopeBlocked' ? 'wt-primary-reason' : undefined"
      class="ui-hint"
    >
      {{ t('wtScopeBlocked') }}
    </p>
    <p
      v-else-if="state === 'master-off'"
      :id="primaryReason === 'wtMasterOff' ? 'wt-primary-reason' : undefined"
      class="ui-hint"
    >
      {{ t('wtMasterOff') }}
    </p>
    <p v-else-if="state === 'capped'" class="ui-hint" data-test="wt-capped-note">
      {{ t(canResume ? 'wtCappedNote' : 'wtCappedRecordsNote') }}
      <button
        type="button"
        class="popup-card-link"
        data-test="wt-capped-settings"
        @click="openOptionsAt('#wt-general-title')"
      >
        {{ t('wtPageLimitAdjust') }}
      </button>
    </p>
    <p v-if="reasonNoteKey !== ''" id="wt-primary-reason" :class="reasonDuplicatesBadge ? 'sr-only' : 'ui-hint'">
      {{ t(reasonNoteKey) }}
    </p>
  </section>
</template>

<script setup lang="ts">
import { computed, nextTick, watch } from 'vue'
import UiBadge from '../../components/ui/UiBadge.vue'
import UiButton from '../../components/ui/UiButton.vue'
import { useI18n } from '../../components/ui-preferences'
import type { MessageKey } from '../../i18n'
import { useProvidedTranslationControls, wtStateTone, WT_STATE_MESSAGE } from './useTranslationControls'

defineProps<{ scene?: 'github' | 'article' }>()
const { t, language } = useI18n()
const {
  origin,
  host,
  state,
  canTranslate,
  canRestore,
  canRestoreFixed,
  canResume,
  failedCount,
  canRetryFailed,
  progress,
  outOfScope,
  busy,
  configurationReady,
  modelConfigured,
  sensitive,
  siteExcluded,
  translatePage,
  restore,
  resume,
  retryFailed,
  excludeSite,
  openOptionsAt,
} = useProvidedTranslationControls()

// 敏感页禁止发送内容：不能翻译或继续，但右键手动翻译过的内容仍可恢复原文（恢复不发送任何内容）
const restoreOnly = computed(() => canRestore.value && !canResume.value)
let lastActionSelector = ''

watch(busy, (isBusy, wasBusy) => {
  if (wasBusy && !isBusy && lastActionSelector && document.activeElement === document.body) {
    const sel = lastActionSelector
    lastActionSelector = ''
    void nextTick(() => {
      const btn = document.querySelector<HTMLButtonElement>(sel)
      if (btn && !btn.disabled) btn.focus({ preventScroll: true })
    })
  }
})

const primaryLabel = computed(() => {
  if (busy.value) return t('wtProcessing')
  if (restoreOnly.value) return t('wtRestore')
  if (canResume.value) return t('wtResume')
  return t(
    configurationReady.value && !modelConfigured.value && !primaryDisabled.value ? 'wtConfigureNow' : 'wtTranslatePage',
  )
})

const primaryDisabled = computed(() => {
  if (busy.value) return true
  if (sensitive.value) return !restoreOnly.value
  return !canTranslate.value && !canRestore.value && !canResume.value
})

const excludeDisabled = computed(() => busy.value || host.value === '' || !configurationReady.value)

const primaryReason = computed<MessageKey | ''>(() => {
  if (!primaryDisabled.value) return ''
  if (busy.value) return 'wtProcessing'
  if (state.value === 'loading') return 'stateLoading'
  if (!configurationReady.value) return 'wtConfigUnreadable'
  if (sensitive.value) return 'wtSensitivePage'
  return WT_STATE_MESSAGE[state.value]
})

const reasonDuplicatesBadge = computed(() => {
  const reason = reasonNoteKey.value
  return reason !== '' && !sensitive.value && reason === WT_STATE_MESSAGE[state.value]
})

const reasonNoteKey = computed<MessageKey | ''>(() => {
  const reason = primaryReason.value
  if (reason === 'wtSensitivePage' || reason === 'wtScopeBlocked' || reason === 'wtMasterOff') return ''
  return reason
})

function onPrimary(): void {
  lastActionSelector = '[data-test="wt-translate-page"]'
  if (restoreOnly.value) void restore()
  else if (canResume.value) void resume()
  else void translatePage()
}

const percent = computed(() => {
  const value = progress.value
  if (value === undefined || value.budget <= 0) return 0
  return Math.min(100, Math.round((value.spent / value.budget) * 100))
})

const SKIP_REASONS = [
  { key: 'layout', field: 'layoutSkipped', text: 'wtLayoutSkipped', note: 'wtLayoutSkippedNote' },
  { key: 'redraw', field: 'redrawSkipped', text: 'wtRedrawSkipped', note: 'wtRedrawSkippedNote' },
] as const

const skipHints = computed(() => {
  const value = progress.value
  if (value === undefined) return []
  return SKIP_REASONS.flatMap(({ key, field, text, note }) => {
    const count = value[field] ?? 0
    return count > 0 ? [{ key, text, note, count }] : []
  })
})

const skipAnnouncement = computed(() => skipHints.value.map(({ note }) => t(note)).join(' '))

const compactFormat = computed(
  () => new Intl.NumberFormat(language.value, { notation: 'compact', maximumFractionDigits: 1 }),
)

const progressText = computed(() => {
  const value = progress.value
  if (value === undefined) return ''
  const format = compactFormat.value
  const parts: string[] = [
    value.budget > 0
      ? t('wtProgressUsed', { used: format.format(value.spent), limit: format.format(value.budget) })
      : t('wtProgressUsedUnlimited', { used: format.format(value.spent) }),
  ]
  if (value.translated > 0) parts.push(t('wtProgressTranslated', { count: value.translated }))
  if (value.queued > 0) parts.push(t('wtProgressQueued', { count: value.queued }))
  return parts.join(' · ')
})
</script>

<style scoped>
.popup-card {
  display: grid;
  gap: 8px;
  background: var(--gcn-card-bg);
  border: 1px solid var(--gcn-card-border);
  border-radius: var(--gcn-card-radius);
}

.popup-card-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.popup-card-head :deep(.ui-badge) {
  flex: none;
  max-width: 100%;
  white-space: normal;
  text-align: start;
}

.popup-card-host {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.popup-card-actions {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
}

.popup-card-secondary-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 8px;
  min-width: 0;
}

.popup-card-secondary-actions :deep(.ui-button) {
  max-width: 100%;
}

.popup-card-exclude {
  margin-left: auto;
}

.popup-card-progress {
  display: grid;
  gap: 4px;
  min-width: 0;
  font-variant-numeric: tabular-nums;
}

.popup-card-meter {
  height: 4px;
  overflow: hidden;
  background: var(--gcn-bg-muted);
  border-radius: 999px;
}

.popup-card-meter > span {
  display: block;
  height: 100%;
  background: var(--gcn-accent);
  border-radius: inherit;
}

.popup-card-failed {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-variant-numeric: tabular-nums;
}

.popup-card-failed .ui-hint:last-child {
  text-align: right;
}

.popup-card-link {
  padding: 0;
  font: inherit;
  color: var(--gcn-accent);
  text-decoration: underline;
  text-underline-offset: 0.18em;
  background: none;
  border: 0;
  border-radius: 2px;
  cursor: pointer;
}

.popup-card-link:hover {
  text-decoration: underline;
}
</style>
