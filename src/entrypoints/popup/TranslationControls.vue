<template>
  <section class="popup-engines" aria-labelledby="wt-engines-title">
    <h2 id="wt-engines-title" class="sr-only">{{ t('wtGroupFeatures') }}</h2>

    <template v-if="translationSupported">
      <slot name="before-more" />
      <UiButton
        v-if="!modelConfigured && (!canTranslate || sensitive || canRestore || canResume)"
        size="sm"
        data-test="wt-configure-now"
        @click="openOptionsAt('#wt-title')"
      >
        {{ t('wtConfigureNow') }}
      </UiButton>
      <details class="popup-more" data-popup-more :open="moreOpen" @toggle="onMoreToggle">
        <summary>
          <svg class="popup-more-chevron" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
            <path
              d="m6 4 4 4-4 4"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
          <span>{{ t('popupMoreControls') }}</span>
        </summary>
        <div class="popup-more-body">
          <slot />
          <DictionaryStatus
            v-if="!primaryDictionary"
            :github-state="githubState"
            :github-page="githubPage"
            :dict-enabled="dictEnabled"
            @authorize="emit('authorize')"
            @reload="emit('reload')"
          />
          <div class="popup-engine">
            <span class="engine-tag engine-tag-model">{{ t('wtEngineModel') }}</span>
            <div class="popup-engine-body">
              <div class="popup-engine-row">
                <span class="popup-engine-name" :title="modelName || t('wtModelUnset')">{{
                  modelName || t('wtModelUnset')
                }}</span>
              </div>
              <p class="ui-hint">{{ t('wtModelEndpointHint') }}</p>
              <template v-if="modelConfigured">
                <UiSwitch
                  :checked="autoEnabled"
                  :disabled="autoDisabled"
                  :label="t('wtSiteAuto')"
                  :aria-describedby="autoReason !== '' ? 'wt-auto-reason' : undefined"
                  data-test="wt-auto"
                  @change="setAuto"
                />
                <UiSwitch
                  :checked="bilingualMode"
                  :disabled="moreDisabled"
                  :label="t('wtDisplayModeBilingual')"
                  data-test="wt-bilingual"
                  @change="setBilingualMode"
                />
                <p v-if="autoReason" id="wt-auto-reason" class="ui-hint">
                  {{ t(autoReason) }}
                </p>
              </template>
              <div v-else class="popup-model-guide">
                <p class="ui-hint">{{ t('wtModelSetupHint') }}</p>
              </div>
            </div>
          </div>
          <VideoControls v-if="!primaryAudio" :master-enabled="masterEnabled" />
          <UiSwitch
            :checked="autoInteractionEnabled"
            :disabled="moreDisabled"
            :label="t('wtAutomaticInteractions')"
            :title="t('wtAutomaticInteractionsHint')"
            :aria-describedby="moreReason !== '' ? 'wt-more-reason' : undefined"
            data-test="wt-popup-auto-interaction"
            @change="setAutoInteraction"
          />
          <UiSwitch
            :checked="floatingEnabled"
            :disabled="moreDisabled"
            :label="t('wtFloatingButton')"
            :aria-describedby="moreReason !== '' ? 'wt-more-reason' : undefined"
            data-test="wt-popup-floating"
            @change="setFloating"
          />
          <UiSwitch
            :checked="inputTranslationEnabled"
            :disabled="moreDisabled"
            :label="t('wtInputTranslation')"
            :aria-describedby="moreReason !== '' ? 'wt-more-reason' : undefined"
            data-test="wt-popup-input-translation"
            @change="setInputTranslation"
          />
          <p v-if="moreReason" id="wt-more-reason" class="ui-hint" data-test="wt-more-reason">{{ t(moreReason) }}</p>
        </div>
      </details>
    </template>

    <p v-if="autoError" class="wt-page-error" role="alert" data-test="wt-auto-error">{{ t(autoError) }}</p>
    <p v-if="pageError" class="wt-page-error" role="alert" data-test="wt-page-error">{{ pageError }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, ref } from 'vue'
import UiButton from '../../components/ui/UiButton.vue'
import UiSwitch from '../../components/ui/UiSwitch.vue'
import { useI18n } from '../../components/ui-preferences'
import { isFirefoxBuild } from '../../shared/extension'
import DictionaryStatus from './DictionaryStatus.vue'
import type { PageState } from './usePopup'
import { useProvidedTranslationControls } from './useTranslationControls'

const POPUP_MORE_KEY = 'gcn:popup-more-open'
const translationSupported = !isFirefoxBuild()
const VideoControls =
  import.meta.env.BROWSER === 'firefox'
    ? () => null
    : defineAsyncComponent(() => import('../../components/video-controls.vue'))

withDefaults(
  defineProps<{
    githubState?: PageState
    primaryDictionary?: boolean
    primaryAudio?: boolean
    githubPage?: boolean
  }>(),
  {
    githubState: 'loading',
    githubPage: false,
    primaryDictionary: false,
    primaryAudio: false,
  },
)

const emit = defineEmits<{
  authorize: []
  reload: []
}>()

const { t } = useI18n()
const {
  autoEnabled,
  canTranslate,
  canRestore,
  canResume,
  floatingEnabled,
  autoInteractionEnabled,
  inputTranslationEnabled,
  configurationReady,
  masterEnabled,
  modelConfigured,
  modelName,
  sensitive,
  dictEnabled,
  pageError,
  autoError,
  busy,
  setFloating,
  setAutoInteraction,
  bilingualMode,
  setBilingualMode,
  setAuto,
  setInputTranslation,
  openOptionsAt,
} = useProvidedTranslationControls()

function readMoreOpen(): boolean {
  try {
    return localStorage.getItem(POPUP_MORE_KEY) === 'true'
  } catch {
    return false
  }
}

function writeMoreOpen(open: boolean): void {
  try {
    localStorage.setItem(POPUP_MORE_KEY, String(open))
  } catch {
    // 存储不可用时只影响下次打开
  }
}

const moreOpen = ref(readMoreOpen())

function onMoreToggle(event: Event): void {
  const details = event.currentTarget as HTMLDetailsElement
  moreOpen.value = details.open
  writeMoreOpen(details.open)
}

const moreDisabled = computed(() => busy.value || !configurationReady.value || !masterEnabled.value)

const moreReason = computed(() => {
  if (!configurationReady.value) return 'wtConfigUnreadable' as const
  if (!masterEnabled.value) return 'wtMasterOff' as const
  return ''
})

const autoDisabled = computed(
  () =>
    busy.value ||
    !configurationReady.value ||
    !masterEnabled.value ||
    !modelConfigured.value ||
    (!autoEnabled.value && !canTranslate.value),
)

const autoReason = computed(() => {
  if (!autoDisabled.value) return ''
  if (!configurationReady.value) return 'wtConfigUnreadable' as const
  if (!masterEnabled.value) return 'wtMasterOff' as const
  if (!modelConfigured.value) return 'wtNotConfigured' as const
  return ''
})
</script>

<style scoped>
.popup-engines {
  display: grid;
  gap: 10px;
}

.popup-engine {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 8px 10px;
  align-items: start;
}

.engine-tag {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 8px;
  font-size: 11px;
  font-weight: 600;
  line-height: 20px;
  white-space: nowrap;
  border-radius: 999px;
}

.engine-tag-model {
  color: var(--gcn-engine-model-fg);
  background: var(--gcn-engine-model-bg);
}

.popup-engine-body {
  display: grid;
  gap: 4px;
  min-width: 0;
}

.popup-engine-body :deep(.ui-switch) {
  min-height: 28px;
}

.popup-engine-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: var(--gcn-control-sm);
}

.popup-engine-name {
  flex: 1 1 8em;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.popup-more > summary {
  display: flex;
  align-items: center;
  gap: 4px;
  border-radius: var(--gcn-radius);
  cursor: pointer;
  user-select: none;
  font-weight: 600;
}

.popup-more > summary::-webkit-details-marker {
  display: none;
}

.popup-more-chevron {
  width: 14px;
  height: 14px;
  flex: 0 0 14px;
}

.popup-more[open] .popup-more-chevron {
  transform: rotate(90deg);
}

.popup-more-body {
  display: grid;
  gap: 6px;
  padding-top: 10px;
}

.popup-model-guide {
  display: grid;
  gap: 8px;
  justify-items: start;
}

.wt-page-error {
  margin: 0;
  padding: 8px 10px;
  font-size: 12px;
  line-height: 1.5;
  overflow-wrap: anywhere;
  background: var(--gcn-bg-muted);
  border: 1px solid var(--gcn-border-muted);
  border-radius: var(--gcn-radius);
}
</style>
