<template>
  <section class="section wt-settings-sections wt-settings-view" :aria-labelledby="sectionTitle">
    <h2 :id="sectionTitle" class="section-title">{{ t(sectionLabel) }}</h2>
    <p v-show="props.view === 'all' || props.view === 'general'" class="ui-hint">{{ t('wtGeneralHint') }}</p>

    <UiNotice
      v-if="showZeroKeyGuide"
      v-show="props.view === 'all' || props.view === 'general' || props.view === 'model'"
      :title="t('wtZeroKeyGuideTitle')"
      class="wt-zero-key-guide"
      data-test="wt-zero-key-guide"
    >
      <p>{{ t('wtZeroKeyGuideBody', { count: builtinDictCount }) }}</p>
    </UiNotice>

    <div v-show="props.view === 'all' || props.view === 'model'" class="wt-onboarding">
      <p class="ui-hint">{{ t('wtSetupSteps') }}</p>
      <UiNotice :title="t('wtModelDisclosureTitle')" data-test="wt-model-disclosure">
        <p>{{ t('wtModelDisclosureBrief') }}</p>
        <p>{{ t('wtModelTestDisclosure') }}</p>
        <p class="ui-hint">{{ t('wtModelRetentionHint') }}</p>
      </UiNotice>
    </div>

    <ModelPresets
      v-show="props.view === 'all' || props.view === 'model'"
      :base-url="baseUrl"
      :disabled="!ready || saving || testing"
      @select="applyPreset"
    />
    <ConnectionStatus
      v-show="props.view === 'all' || props.view === 'model'"
      :kind="displayConnectionKind"
      :latency-ms="connection.latencyMs"
      :error="connection.error"
      :testing="testing"
      :disabled="
        !ready ||
        saving ||
        testing ||
        fetchingModels ||
        connectionDirty ||
        persistedBase === '' ||
        persistedModel === '' ||
        !endpointAuthorized
      "
      :disabled-reason="testDisabledReason !== '' ? t(testDisabledReason) : undefined"
      :can-grant-endpoint="persistedBase !== '' && !connectionDirty"
      :granting-endpoint="grantingEndpoint"
      :saving="saving"
      :dirty="connectionDirty"
      :can-discard="persistedBase !== '' || persistedModel !== ''"
      @test="testConnection"
      @grant-endpoint="grantEndpointAccess"
      @discard-draft="discardDraft"
    />

    <label v-show="props.view === 'all' || props.view === 'model'" class="wt-field">
      <span id="wt-api-type-label" class="ui-label">{{ t('wtApiType') }}</span>
      <UiSelect
        :model-value="apiType"
        :disabled="!ready || saving || testing"
        :options="apiTypeOptions"
        aria-labelledby="wt-api-type-label"
        data-test="wt-api-type"
        @update:model-value="apiType = $event as ApiType"
      />
    </label>

    <div v-show="props.view === 'all' || props.view === 'model'" class="wt-fields" data-test="wt-model-view">
      <label class="wt-field">
        <span id="wt-base-url-label" class="ui-label">{{ t('wtBaseUrl') }}</span>
        <UiInput
          ref="baseUrlInput"
          v-model="baseUrl"
          :disabled="!ready || saving || testing"
          placeholder="https://api.example.com/v1"
          aria-labelledby="wt-base-url-label"
          :aria-describedby="endpointPreview === '' ? 'wt-base-url-hint' : 'wt-endpoint-preview wt-base-url-hint'"
          @input="onBaseUrlRawInput"
          @change="normalizeBaseUrlDraft"
          @blur="normalizeBaseUrlDraft"
          @paste="onBaseUrlPaste"
        />
        <span
          v-if="baseUrlAutofixTail !== '' || baseUrlQuotesStripped"
          id="wt-baseurl-autofix-hint"
          class="ui-hint wt-baseurl-autofix-hint"
          role="status"
          data-test="wt-baseurl-autofix-hint"
        >
          {{
            baseUrlAutofixTail !== ''
              ? t('wtBaseUrlAutofixHint', { tail: baseUrlAutofixTail })
              : t('wtBaseUrlQuotesAutofixHint')
          }}
        </span>
        <span
          v-if="endpointPreview !== ''"
          id="wt-endpoint-preview"
          class="wt-endpoint-preview"
          data-test="wt-endpoint-preview"
          >{{ t('wtEndpointPreview') }}: {{ endpointPreview }}</span
        >
        <span id="wt-base-url-hint" class="ui-hint">{{ t('wtBaseUrlHint') }}</span>
      </label>
      <label class="wt-field">
        <span id="wt-api-key-label" class="ui-label">API Key</span>
        <UiInput
          v-model="apiKey"
          type="password"
          autocomplete="off"
          :disabled="!ready || saving || testing"
          :placeholder="keyState === 'none' || profileDraft ? t('wtApiKeyEnter') : t('wtApiKeyKeep')"
          aria-labelledby="wt-api-key-label"
          aria-describedby="wt-api-key-hint"
        />
        <span id="wt-api-key-hint" class="ui-hint">{{ keyHint }}</span>
      </label>
      <div class="wt-field">
        <span id="wt-model-label" class="ui-label">{{ t('wtModel') }}</span>
        <div class="wt-model-row">
          <ModelInput
            v-model="model"
            :disabled="!ready || saving || testing"
            :options="modelChoices"
            :choose-label="t('wtModelsChoose')"
            :more-label="t('wtModelsMore')"
            aria-labelledby="wt-model-label"
            :aria-describedby="modelsMessage ? 'wt-model-hint wt-model-status' : 'wt-model-hint'"
            data-test="wt-model-input"
          />
          <UiButton
            :disabled="!ready || saving || testing"
            :aria-busy="fetchingModels"
            data-test="wt-fetch-models"
            @click="fetchingModels ? cancelModelLookup() : fetchModels()"
            >{{ fetchingModels ? t('wtModelsCancel') : t('wtModelsFetch') }}</UiButton
          >
        </div>
        <span id="wt-model-hint" class="ui-hint">{{ t('wtModelsHint') }}</span>
        <span
          v-if="modelsMessage"
          id="wt-model-status"
          class="ui-hint"
          :class="{ 'is-danger': modelsError }"
          role="status"
          >{{ modelsMessage }}</span
        >
      </div>
    </div>

    <details
      v-show="props.view === 'all' || props.view === 'model'"
      ref="advancedDetails"
      class="wt-details wt-advanced"
      data-test="wt-advanced"
    >
      <summary class="wt-advanced-summary">
        <svg class="wt-advanced-chevron" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
          <path
            d="m6 4 4 4-4 4"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
        <span>{{ t('wtAdvanced') }}</span>
        <span class="ui-hint wt-advanced-summary-hint">{{ t('wtAdvancedHint') }}</span>
      </summary>
      <div class="wt-details-body">
        <label class="wt-field">
          <span id="wt-temperature-label" class="ui-label">{{ t('wtTemperature') }}</span>
          <UiInput
            :model-value="temperatureDraft"
            type="number"
            step="any"
            min="0"
            max="2"
            :disabled="!ready || saving || testing"
            :placeholder="t('wtTemperatureDefault')"
            aria-labelledby="wt-temperature-label"
            aria-describedby="wt-temperature-hint"
            :aria-invalid="invalidField === 'temperature' ? 'true' : undefined"
            data-test="wt-temperature"
            @update:model-value="onTemperatureInput"
          />
          <span id="wt-temperature-hint" class="ui-hint">{{ t('wtTemperatureHint') }}</span>
        </label>
        <label class="wt-field">
          <span id="wt-request-params-label" class="ui-label">{{ t('wtRequestParams') }}</span>
          <textarea
            v-model="requestParamsDraft"
            class="ui-field wt-code-textarea"
            rows="5"
            spellcheck="false"
            :disabled="!ready || saving || testing"
            :placeholder="requestParamsPlaceholder"
            aria-labelledby="wt-request-params-label"
            aria-describedby="wt-request-params-hint"
            :aria-invalid="invalidField === 'requestParams' ? 'true' : undefined"
            data-test="wt-request-params"
            @focus="keepFocusedFieldVisible"
            @input="clearInvalid('requestParams')"
          ></textarea>
          <span id="wt-request-params-hint" class="ui-hint">{{ t('wtRequestParamsHint') }}</span>
        </label>
        <label class="wt-field">
          <span id="wt-custom-headers-label" class="ui-label">{{ t('wtCustomHeaders') }}</span>
          <textarea
            v-model="customHeadersDraft"
            class="ui-field wt-code-textarea"
            rows="5"
            autocomplete="off"
            spellcheck="false"
            :disabled="!ready || saving || testing"
            :placeholder="customHeadersPlaceholder"
            aria-labelledby="wt-custom-headers-label"
            :aria-describedby="
              customHeadersStatusHint === ''
                ? 'wt-custom-headers-hint'
                : 'wt-custom-headers-hint wt-custom-headers-state'
            "
            :aria-invalid="invalidField === 'customHeaders' ? 'true' : undefined"
            data-test="wt-custom-headers"
            @focus="keepFocusedFieldVisible"
            @input="clearInvalid('customHeaders')"
          ></textarea>
          <span id="wt-custom-headers-hint" class="ui-hint">{{ t('wtCustomHeadersHint') }}</span>
          <span v-if="customHeadersStatusHint !== ''" id="wt-custom-headers-state" class="ui-hint">{{
            customHeadersStatusHint
          }}</span>
        </label>
      </div>
    </details>

    <div v-show="props.view === 'all' || props.view === 'model'" class="section-actions">
      <UiButton
        variant="primary"
        :disabled="!ready || saving || testing || fetchingModels"
        :aria-busy="saving || testing"
        data-test="wt-save"
        @click="saveAndConnect"
        >{{ testing ? t('wtTesting') : t('wtSaveConnect') }}</UiButton
      >
      <UiButton
        v-if="keyState !== 'none'"
        size="sm"
        :disabled="!ready || saving || fetchingModels"
        data-test="wt-delete-key"
        @click="deleteKey"
        >{{ t('wtDeleteKey') }}</UiButton
      >
      <UiButton size="sm" :disabled="!ready || saving" data-test="wt-clear-cache" @click="clearCache">{{
        t('wtClearCache')
      }}</UiButton>
    </div>

    <div v-show="showTextTrial" class="wt-trial">
      <UiNotice tone="success" :title="t('wtConnOk')" data-test="wt-trial">
        <p>{{ t('wtSetupConnectedHint') }}</p>
        <UiButton variant="primary" data-test="wt-try-text" @click="openTextWindow">{{ t('textTranslate') }}</UiButton>
      </UiNotice>
    </div>

    <VideoControls
      v-if="ready && (props.view === 'all' || props.view === 'video')"
      class="ui-panel"
      settings
      :view="props.view === 'video' ? 'video' : 'all'"
      :initial-config="props.view === 'all' ? cfg : undefined"
      :disabled="saving"
    />
    <VideoControls
      v-if="ready && endpointVisited && props.view !== 'all'"
      v-show="props.view === 'model'"
      class="ui-panel"
      settings
      view="endpoint"
      :disabled="saving"
    />

    <div
      v-show="props.view === 'all' || props.view === 'general'"
      class="wt-general-groups"
      data-test="wt-general-view"
    >
      <div class="ui-group">
        <h3 class="ui-subtitle">{{ t('wtGroupFeatures') }}</h3>
        <div class="ui-panel">
          <UiSwitch
            :checked="cfg.autoInteractionEnabled"
            :label="t('wtAutomaticInteractions')"
            :disabled="!ready || saving"
            aria-describedby="wt-auto-interaction-hint"
            data-test="wt-auto-interaction"
            @change="updateField({ autoInteractionEnabled: $event }, $event !== cfg.autoInteractionEnabled)"
          />
          <p id="wt-auto-interaction-hint" class="ui-hint">{{ t('wtAutomaticInteractionsHint') }}</p>
        </div>
        <div class="ui-panel">
          <UiSwitch
            :checked="cfg.floatingButtonEnabled"
            :label="t('wtFloatingButton')"
            :disabled="!ready || saving"
            data-test="wt-floating-toggle"
            @change="changeFloatingButton"
          />
          <p class="ui-hint">{{ t('wtFloatingHint') }}</p>
          <UiButton
            v-if="cfg.floatingButtonEnabled"
            size="sm"
            class="wt-floating-grant"
            :disabled="!ready || saving || grantingAccess || allSitesGranted"
            data-test="wt-floating-grant"
            @click="grantFloatingSites"
            >{{ allSitesGranted ? t('wtFloatingGranted') : t('wtFloatingGrant') }}</UiButton
          >
        </div>
        <div class="ui-panel">
          <UiSwitch
            :checked="cfg.inputTranslationEnabled"
            :label="t('wtInputTranslation')"
            :disabled="!ready || saving"
            aria-describedby="wt-input-translation-hint"
            data-test="wt-input-translation-toggle"
            @change="changeInputTranslation"
          />
          <p id="wt-input-translation-hint" class="ui-hint">{{ t('wtInputTranslationHint') }}</p>
          <div
            class="ui-panel-section wt-input-settings"
            :class="{ 'is-inactive': !cfg.inputTranslationEnabled }"
            data-test="wt-input-subpanel"
          >
            <div class="wt-language-pair">
              <component :is="f.picker ? 'div' : 'label'" v-for="f in inputLangFields" :key="f.id" class="wt-field">
                <span :id="`${f.id}-label`" class="ui-label">{{ t(f.label) }}</span>
                <UiLanguagePicker
                  v-if="f.picker"
                  :model-value="f.value as LanguageCode"
                  :label="t(f.label)"
                  :disabled="!ready || saving"
                  :data-test="f.id"
                  @update:model-value="f.onChange"
                />
                <UiSelect
                  v-else
                  :model-value="f.value"
                  :disabled="!ready || saving"
                  :options="f.options"
                  :aria-labelledby="`${f.id}-label`"
                  :aria-describedby="`${f.id}-hint`"
                  :data-test="f.id"
                  @update:model-value="f.onChange"
                />
                <span :id="`${f.id}-hint`" class="ui-hint">{{ t(f.hint) }}</span>
              </component>
            </div>
            <p
              v-if="cfg.inputSourceLanguage !== 'auto' && cfg.inputSourceLanguage === cfg.inputTargetLanguage"
              class="ui-hint is-danger"
              role="status"
              data-test="wt-input-same-language-hint"
            >
              {{ t('wtInputSameLanguageHint') }}
            </p>
            <div class="wt-language-pair">
              <label class="wt-field">
                <span id="wt-input-trigger-mode-label" class="ui-label">{{ t('wtInputTriggerLabel') }}</span>
                <UiSelect
                  :model-value="cfg.inputTriggerMode"
                  :disabled="!ready || saving"
                  :options="inputTriggerModes"
                  aria-labelledby="wt-input-trigger-mode-label"
                  data-test="wt-input-trigger-mode"
                  @update:model-value="
                    updateField({ inputTriggerMode: $event as TranslationConfig['inputTriggerMode'] })
                  "
                />
              </label>
              <label v-if="cfg.inputTriggerMode === 'manual'" class="wt-field">
                <span id="wt-input-trigger-hotkey-label" class="ui-label">{{ t('wtInputTriggerHotkeyLabel') }}</span>
                <UiSelect
                  :model-value="cfg.inputTriggerHotkey"
                  :disabled="!ready || saving"
                  :options="inputTriggerKeys"
                  aria-labelledby="wt-input-trigger-hotkey-label"
                  data-test="wt-input-trigger-hotkey"
                  @update:model-value="updateField({ inputTriggerHotkey: $event })"
                />
              </label>
              <div v-else class="wt-field">
                <span id="wt-input-auto-delay-label" class="ui-label">{{ t('wtInputAutoReplaceDelay') }}</span>
                <div class="wt-delay-row" :class="{ 'has-custom': autoDelaySelect === 'custom' }">
                  <UiSelect
                    :model-value="autoDelaySelect"
                    :disabled="!ready || saving"
                    :options="autoDelayOptions"
                    aria-labelledby="wt-input-auto-delay-label"
                    data-test="wt-input-auto-delay"
                    @update:model-value="onAutoReplaceDelaySelect"
                  />
                  <div v-if="autoDelaySelect === 'custom'" class="wt-delay-custom">
                    <UiInput
                      :model-value="customDelaySecondsDraft"
                      type="number"
                      min="0.5"
                      max="10"
                      step="0.1"
                      :disabled="!ready || saving"
                      aria-labelledby="wt-input-auto-delay-label"
                      :aria-invalid="customDelayError !== '' ? 'true' : undefined"
                      data-test="wt-input-auto-delay-custom"
                      @update:model-value="editCustomDelay"
                      @blur="commitCustomDelay"
                      @keydown.enter.prevent="commitCustomDelay"
                    />
                    <span class="wt-delay-unit" aria-hidden="true">{{ t('wtSecondsUnit') }}</span>
                  </div>
                </div>
                <span
                  v-if="customDelayError !== ''"
                  class="ui-hint is-danger"
                  role="status"
                  data-test="wt-input-auto-delay-error"
                  >{{ customDelayError }}</span
                >
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="ui-group">
        <h3 class="ui-subtitle">{{ t('wtGroupPageTranslation') }}</h3>
        <div v-for="(pair, pi) in generalPairs" :key="pi" class="wt-language-pair">
          <component :is="f.picker ? 'div' : 'label'" v-for="f in pair" :key="f.test" class="wt-field">
            <span :id="`${f.test}-label`" class="ui-label">{{ t(f.label) }}</span>
            <UiLanguagePicker
              v-if="f.picker"
              :model-value="f.value as LanguageCode"
              :label="t(f.label)"
              :disabled="!ready || saving"
              :data-test="f.test"
              @update:model-value="f.onChange"
            />
            <UiSelect
              v-else
              :model-value="f.value"
              :disabled="!ready || saving"
              :options="f.options"
              :aria-labelledby="`${f.test}-label`"
              :aria-describedby="`${f.test}-hint`"
              :data-test="f.test"
              @update:model-value="f.onChange"
            />
            <span :id="`${f.test}-hint`" class="ui-hint">{{ t(f.hint) }}</span>
          </component>
        </div>
      </div>

      <div class="ui-group wt-shortcuts" data-test="wt-shortcuts">
        <h3 class="ui-subtitle">{{ t('wtShortcuts') }}</h3>
        <ul class="ui-list wt-shortcut-list">
          <li v-for="item in shortcuts" :key="item.name" class="ui-row">
            <span>{{ t(item.labelKey) }}</span
            ><kbd>{{ item.shortcut || t('wtShortcutUnset') }}</kbd>
          </li>
        </ul>
        <p class="ui-hint">{{ t('wtShortcutsHint') }}</p>
        <UiButton size="sm" data-test="wt-shortcuts-manage" @click="openShortcuts">{{
          t('wtShortcutsManage')
        }}</UiButton>
      </div>
    </div>

    <div v-show="props.view === 'all' || props.view === 'sites'" class="wt-site-groups" data-test="wt-sites-view">
      <div class="wt-site-groups-inner" data-test="wt-site-auto-details">
        <div v-for="g in siteGroups" :key="g.kind" class="ui-group">
          <h3 :id="g.headingId" class="ui-subtitle">{{ t(g.titleKey) }}</h3>
          <template v-if="g.kind === 'scope'">
            <UiSelect
              :model-value="cfg.siteScopeMode"
              :disabled="!ready || saving"
              :options="scopeModeOptions"
              :aria-labelledby="g.headingId"
              class="wt-scope-select"
              data-test="wt-site-scope-mode"
              @update:model-value="
                updateField({ siteScopeMode: $event as SiteScopeMode }, $event !== cfg.siteScopeMode)
              "
            />
          </template>
          <p class="ui-hint">{{ t(g.hintKey) }}</p>
          <template v-if="g.kind !== 'scope' || cfg.siteScopeMode !== 'all'">
            <ul v-if="g.items.length" class="ui-list">
              <li v-for="item in g.items" :key="item" class="ui-row">
                <span class="wt-origin" :data-test="g.itemTest">{{ item }}</span>
                <UiButton size="sm" :disabled="saving" :data-test="g.removeTest" @click="g.onRemove(item)">{{
                  t('wtRemove')
                }}</UiButton>
              </li>
            </ul>
            <p v-else class="ui-hint" :data-test="g.emptyTest">{{ t(g.emptyKey) }}</p>
            <div class="wt-add">
              <UiInput
                v-model="g.draft.value"
                :disabled="!ready || saving"
                :aria-label="g.ariaLabel ? t(g.ariaLabel) : undefined"
                :placeholder="g.placeholder"
                :data-test="g.inputTest"
              />
              <UiButton :disabled="!ready || saving" :data-test="g.addTest" @click="g.onAdd">{{
                t(g.addLabel)
              }}</UiButton>
            </div>
          </template>
        </div>
      </div>
    </div>

    <p v-if="statusMessage" class="wt-status" :class="{ 'wt-status-error': statusError }" role="status">
      {{ statusMessage }}
    </p>
    <p class="ui-hint wt-privacy-note">{{ t('wtPrivacyNote') }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { browser } from 'wxt/browser'
import { createToastSource } from '../../components/toast'
import { useI18n } from '../../components/ui-preferences'
import UiButton from '../../components/ui/UiButton.vue'
import UiInput from '../../components/ui/UiInput.vue'
import UiNotice from '../../components/ui/UiNotice.vue'
import UiSelect from '../../components/ui/UiSelect.vue'
import UiSwitch from '../../components/ui/UiSwitch.vue'
import type { MessageKey } from '../../i18n'
import { sendTranslationMessage as send } from '../../translation/client'
import { localizeBackgroundError } from '../../translation/error-i18n'
import { isFirefoxBuild } from '../../shared/extension'
import {
  completionUrl,
  DEFAULT_TRANSLATION_CONFIG,
  hostPermissionPattern,
  INPUT_AUTO_REPLACE_DELAY_DEFAULT,
  INPUT_AUTO_REPLACE_DELAY_PRESETS,
  INPUT_TRIGGER_HOTKEY_PRESETS,
  isInputAutoReplaceDelay,
  isPageCharLimit,
  normalizeBaseUrl,
  normalizeBaseUrlInput,
  normalizeOrigin,
  PAGE_CHAR_LIMITS,
  watchTranslationConfig,
  type ModelProfile,
  type TranslationConfig,
} from '../../translation/config'
import { BUILTIN_DICTIONARY_META } from '../../translation/dictionaries/index'
import { createId } from '../../translation/id'
import type { CustomHeadersState, KeyState, TranslationConfigPatch, TranslationReply } from '../../translation/messages'
import { EXCLUDED_LIMIT_ERROR, normalizeExcludedHost } from '../../translation/page-policy'
import {
  isTemperature,
  normalizeCustomHeaders,
  normalizeRequestParams,
  requestOptionsKey,
  type ApiType,
  type JsonObject,
} from '../../translation/request-options'
import { validateApiKey } from '../../translation/secrets'
import { SITE_SCOPE_INVALID_ERROR, SITE_SCOPE_LIMIT_ERROR, type SiteScopeMode } from '../../translation/site-scope'
import UiLanguagePicker from '../../components/ui/UiLanguagePicker.vue'
import type { LanguageCode } from '../../translation/language-catalog'
import {
  TARGET_LANGUAGE_NATIVE_LABEL,
  TARGET_LANGUAGES,
  type SourceLanguage,
  type TargetLanguage,
} from '../../translation/target-language'
import { openTextTranslationWindow } from '../../translation/text-window'
import ConnectionStatus from './ConnectionStatus.vue'
import { connectionKindFromReply, type ConnectionKind } from './connection-status'
import ModelInput from './ModelInput.vue'
import ModelPresets from './ModelPresets.vue'

const props = withDefaults(defineProps<{ view?: 'all' | 'general' | 'model' | 'video' | 'sites' }>(), { view: 'all' })
const emit = defineEmits<{ configLoaded: [config: TranslationConfig] }>()
const VideoControls =
  import.meta.env.BROWSER === 'firefox'
    ? () => null
    : defineAsyncComponent(() => import('../../components/video-controls.vue'))
const viewHeadings = {
  all: ['wt-general-title', 'navGeneral'],
  general: ['wt-general-title', 'optFlowWeb'],
  model: ['wt-title', 'optFlowProfiles'],
  video: ['wt-video-title', 'optFlowVideo'],
  sites: ['wt-site-settings-title', 'wtSiteSettings'],
} as const
const sectionTitle = computed(() => viewHeadings[props.view][0])
const sectionLabel = computed(() => viewHeadings[props.view][1])
const endpointVisited = ref(props.view === 'model')
const FLOATING_ORIGINS = ['http://*/*', 'https://*/*']
type AssistMode = 'off' | 'toolbar' | 'selection' | 'smart'
type InvalidField = 'temperature' | 'requestParams' | 'customHeaders' | null
const { t } = useI18n(),
  toast = createToastSource()

let persistedBase = '',
  persistedModel = '',
  persistedApiType: ApiType = 'chat-completions',
  persistedTemperature = '',
  persistedParams = ''
let persistedOptionsKey = requestOptionsKey(DEFAULT_TRANSLATION_CONFIG)
let draftConnection: { baseUrl: string; model: string; requestOptionsKey: string } | undefined
let unwatchConfig: (() => void) | undefined
let storageRevision = 0,
  loadRevision = 0
let floatingEpoch = 0,
  endpointEpoch = 0,
  connEpoch = 0,
  modelLookupId: string | undefined,
  disposed = false

const cfg = shallowRef<TranslationConfig>(DEFAULT_TRANSLATION_CONFIG)
const ready = ref(false),
  saving = ref(false),
  testing = ref(false),
  allSitesGranted = ref(false),
  grantingAccess = ref(false)
const endpointAuthorized = ref(true),
  grantingEndpoint = ref(false),
  baseUrlInput = ref<{ focus(): void } | null>(null)
const connection = ref<{ kind: ConnectionKind; latencyMs?: number; error?: string }>({ kind: 'unconfigured' })
const baseUrl = ref(''),
  model = ref(''),
  apiType = ref<ApiType>('chat-completions'),
  apiKey = ref('')
const baseUrlAutofixTail = ref('')
const builtinDictCount = BUILTIN_DICTIONARY_META.length
const temperatureDraft = ref(''),
  temperatureBadInput = ref(false),
  requestParamsDraft = ref(''),
  customHeadersDraft = ref('')
const profileDraft = ref<ModelProfile>(),
  keyState = ref<KeyState>('none'),
  headersState = ref<CustomHeadersState>('none')
const invalidField = ref<InvalidField>(null),
  advancedDetails = ref<HTMLDetailsElement | null>(null)
const assistMode = ref<AssistMode>('off'),
  customDelaySelected = ref(false)
const customDelaySecondsDraft = ref(String(INPUT_AUTO_REPLACE_DELAY_DEFAULT / 1000)),
  customDelayError = ref('')
const shortcuts = ref<{ name: string; labelKey: MessageKey; shortcut: string }[]>([])
const newSite = ref(''),
  newExcludedHost = ref(''),
  newScopeHost = ref('')
const statusMessage = ref(''),
  statusError = ref(false),
  persistedRevision = ref(0)
const modelChoices = ref<string[]>([]),
  fetchingModels = ref(false),
  modelsMessage = ref(''),
  modelsError = ref(false)

const setStatus = (msg: string, err: boolean) => {
  statusMessage.value = msg
  statusError.value = err
}
const clearInvalid = (f: Exclude<InvalidField, null>) => {
  if (invalidField.value === f) invalidField.value = null
}
watch(
  () => props.view,
  (view) => {
    if (view === 'model') endpointVisited.value = true
    setStatus('', false)
  },
)

function cancelModelLookup(): void {
  const id = modelLookupId
  modelLookupId = undefined
  fetchingModels.value = false
  if (id !== undefined) {
    modelsMessage.value = ''
    modelsError.value = false
    void send({ type: 'wt:cancel-models', requestId: id })
  }
}
function invalidateModelChoices(): void {
  cancelModelLookup()
  modelChoices.value = []
  modelsMessage.value = ''
  modelsError.value = false
}
watch([baseUrl, apiKey, apiType, customHeadersDraft], invalidateModelChoices, { flush: 'sync' })

const apiTypeOptions = computed(() => [
  { value: 'chat-completions', label: t('wtApiChat') },
  { value: 'responses', label: t('wtApiResponses') },
])
const endpointPreview = computed(() => completionUrl(baseUrl.value, apiType.value))
const connectionDirty = computed(() => {
  void persistedRevision.value
  return (
    baseUrl.value.trim() !== persistedBase ||
    model.value.trim() !== persistedModel ||
    apiType.value !== persistedApiType ||
    apiKey.value !== '' ||
    customHeadersDraft.value.trim() !== '' ||
    temperatureBadInput.value ||
    temperatureDraft.value !== persistedTemperature ||
    requestParamsDraft.value !== persistedParams
  )
})
const displayConnectionKind = computed<ConnectionKind>(() => {
  const k = connection.value.kind
  if (k === 'unconfigured' || k === 'missing-model')
    return baseUrl.value.trim() === '' ? 'unconfigured' : model.value.trim() === '' ? 'missing-model' : k
  return k
})
const testDisabledReason = computed<MessageKey | ''>(() => {
  void persistedRevision.value
  if (
    ready.value &&
    !saving.value &&
    !testing.value &&
    !fetchingModels.value &&
    !connectionDirty.value &&
    persistedBase &&
    persistedModel &&
    endpointAuthorized.value
  )
    return ''
  if (!ready.value) return 'stateLoading'
  if (saving.value || testing.value) return 'wtProcessing'
  if (fetchingModels.value) return 'wtModelsLoading'
  if (connectionDirty.value) return 'wtTestSaveFirst'
  if (persistedBase && !persistedModel) return 'wtConnMissingModel'
  return persistedBase && !endpointAuthorized.value ? 'wtConnUnauthorized' : 'wtNotConfigured'
})
const showTextTrial = computed(
  () =>
    (props.view === 'all' || props.view === 'model') &&
    connection.value.kind === 'ok' &&
    !connectionDirty.value &&
    !testing.value &&
    !saving.value,
)
const showZeroKeyGuide = computed(() => {
  void persistedRevision.value
  return (
    ready.value &&
    persistedBase === '' &&
    (baseUrl.value.trim() === '' || (keyState.value === 'none' && apiKey.value.trim() === ''))
  )
})

const baseUrlQuotesStripped = ref(false)
let baseUrlPasteTimer: ReturnType<typeof setTimeout> | undefined

function onBaseUrlRawInput(): void {
  baseUrlAutofixTail.value = ''
  baseUrlQuotesStripped.value = false
}

function normalizeBaseUrlDraft(): string {
  const raw = baseUrl.value
  const fixed = normalizeBaseUrlInput(raw)
  if (fixed.url !== '' && normalizeBaseUrl(fixed.url) !== '' && fixed.url !== raw) {
    baseUrl.value = fixed.url
    baseUrlAutofixTail.value = fixed.strippedTail ?? ''
    baseUrlQuotesStripped.value = fixed.strippedTail === undefined && fixed.quotesStripped === true
  } else if (raw.trim() === '') {
    baseUrlAutofixTail.value = ''
    baseUrlQuotesStripped.value = false
  }
  return baseUrl.value
}

function onBaseUrlPaste(): void {
  if (baseUrlPasteTimer !== undefined) clearTimeout(baseUrlPasteTimer)
  baseUrlPasteTimer = setTimeout(() => {
    baseUrlPasteTimer = undefined
    if (!disposed) normalizeBaseUrlDraft()
  }, 0)
}
const requestParamsPlaceholder = computed(() =>
  apiType.value === 'responses'
    ? '{\n  "reasoning": {\n    "effort": "medium"\n  }\n}'
    : '{\n  "reasoning_effort": "medium"\n}',
)
const customHeadersPlaceholder = '{\n  "X-Custom-Header": "value"\n}'

const languageOptions = computed(() =>
  TARGET_LANGUAGES.map((v) => ({ value: v, label: TARGET_LANGUAGE_NATIVE_LABEL[v] })),
)
const sourceLanguageOptions = computed(() => [{ value: 'auto', label: t('wtSourceAuto') }, ...languageOptions.value])
const pageLimitOptions = computed(() =>
  PAGE_CHAR_LIMITS.map((v) => ({
    value: String(v),
    label: v === 0 ? t('wtPageLimitUnlimited') : t('wtPageLimitChars', { count: String(v / 10_000) }),
  })),
)
const autoDelayOptions = computed(() => [
  ...INPUT_AUTO_REPLACE_DELAY_PRESETS.map((ms) => ({
    value: String(ms),
    label: t('wtInputAutoReplaceDelaySeconds', { seconds: String(ms / 1000) }),
  })),
  { value: 'custom', label: t('wtInputAutoReplaceDelayCustom') },
])
const inputTriggerModes = computed(() => [
  { value: 'auto', label: t('wtInputTriggerAuto') },
  { value: 'manual', label: t('wtInputTriggerManual') },
])
const inputTriggerKeys = INPUT_TRIGGER_HOTKEY_PRESETS.map((v) => ({ value: v, label: v }))
const autoDelaySelect = computed(() =>
  customDelaySelected.value ||
  !(INPUT_AUTO_REPLACE_DELAY_PRESETS as readonly number[]).includes(cfg.value.inputAutoReplaceDelayMs)
    ? 'custom'
    : String(cfg.value.inputAutoReplaceDelayMs),
)
const modeOptions = computed(() => [
  { value: 'off', label: t('wtModeOff') },
  { value: 'toolbar', label: t('wtModeToolbar') },
  { value: 'selection', label: t('wtModeSelection') },
  { value: 'smart', label: t('wtModeSmart') },
])
const scopeModeOptions = computed(() => [
  { value: 'all', label: t('wtScopeAll') },
  { value: 'include', label: t('wtScopeInclude') },
  { value: 'exclude', label: t('wtScopeExclude') },
])

const inputLangFields = computed(() => [
  {
    picker: false,
    id: 'wt-input-source-language',
    label: 'wtInputSourceLanguage' as MessageKey,
    hint: 'wtInputSourceLanguageHint' as MessageKey,
    value: cfg.value.inputSourceLanguage,
    options: sourceLanguageOptions.value,
    onChange: (v: string) =>
      updateField({ inputSourceLanguage: v as SourceLanguage }, v !== cfg.value.inputSourceLanguage),
  },
  {
    picker: true,
    id: 'wt-input-target-language',
    label: 'wtInputTargetLanguage' as MessageKey,
    hint: 'wtInputTargetLanguageHint' as MessageKey,
    value: cfg.value.inputTargetLanguage,
    options: languageOptions.value,
    onChange: (v: string) =>
      updateField({ inputTargetLanguage: v as TargetLanguage }, v !== cfg.value.inputTargetLanguage),
  },
])
const generalPairs = computed(() => [
  [
    {
      picker: false,
      test: 'wt-assist-mode',
      label: 'wtAssistMode' as MessageKey,
      hint: (assistMode.value === 'toolbar'
        ? 'wtToolbarHint'
        : assistMode.value === 'smart'
          ? 'wtSmartInlineHint'
          : 'wtAssistModeHint') as MessageKey,
      value: assistMode.value,
      options: modeOptions.value,
      onChange: (v: string) => void changeAssistMode(v as AssistMode),
    },
    {
      picker: false,
      test: 'wt-page-limit',
      label: 'wtPageLimit' as MessageKey,
      hint: 'wtPageLimitHint' as MessageKey,
      value: String(cfg.value.pageCharLimit),
      options: pageLimitOptions.value,
      onChange: (v: string) => {
        const n = Number(v)
        void updateField({ pageCharLimit: n }, n !== cfg.value.pageCharLimit && isPageCharLimit(n))
      },
    },
  ],
  [
    {
      picker: false,
      test: 'wt-source-language',
      label: 'wtSourceLanguage' as MessageKey,
      hint: 'wtSourceLanguageHint' as MessageKey,
      value: cfg.value.sourceLanguage,
      options: sourceLanguageOptions.value,
      onChange: (v: string) =>
        void updateField({ sourceLanguage: v as SourceLanguage }, v !== cfg.value.sourceLanguage),
    },
    {
      picker: true,
      test: 'wt-target-language',
      label: 'wtTargetLanguage' as MessageKey,
      hint: 'wtTargetLanguageHint' as MessageKey,
      value: cfg.value.targetLanguage,
      options: languageOptions.value,
      onChange: (v: string) =>
        void updateField({ targetLanguage: v as TargetLanguage }, v !== cfg.value.targetLanguage),
    },
  ],
])
interface SiteGroup {
  readonly kind: 'scope' | 'auto' | 'excluded'
  readonly headingId?: string
  readonly titleKey: MessageKey
  readonly hintKey: MessageKey
  readonly items: readonly string[]
  readonly itemTest: string
  readonly removeTest: string
  readonly emptyTest?: string
  readonly emptyKey: MessageKey
  readonly draft: typeof newSite
  readonly ariaLabel?: MessageKey
  readonly placeholder: string
  readonly inputTest?: string
  readonly addTest: string
  readonly addLabel: MessageKey
  onAdd(): void
  onRemove(value: string): void
}

const siteGroups = computed<readonly SiteGroup[]>(() => [
  {
    kind: 'scope',
    headingId: 'wt-site-scope-label',
    titleKey: 'wtSiteScope',
    hintKey: 'wtScopeHint',
    items: cfg.value.siteScopeHosts,
    itemTest: 'wt-scope-host',
    removeTest: 'wt-scope-remove',
    emptyTest: 'wt-scope-empty',
    emptyKey: cfg.value.siteScopeMode === 'include' ? 'wtScopeEmptyInclude' : 'wtScopeEmpty',
    draft: newScopeHost,
    ariaLabel: 'wtScopeHost',
    placeholder: 'example.org',
    inputTest: 'wt-scope-input',
    addTest: 'wt-scope-add',
    addLabel: 'wtAddSite',
    onAdd: () => {
      void mutateHostList('scope', newScopeHost.value, true)
    },
    onRemove: (h) => {
      void mutateHostList('scope', h, false)
    },
  },
  {
    kind: 'auto',
    titleKey: 'wtAutoSites',
    hintKey: 'wtModelInlineHint',
    items: cfg.value.autoOrigins,
    itemTest: 'wt-origin',
    removeTest: 'wt-remove',
    emptyKey: 'wtNoSites',
    draft: newSite,
    placeholder: t('wtSitePlaceholder'),
    addTest: 'wt-add',
    addLabel: 'wtAddSite',
    onAdd: () => {
      void addSite()
    },
    onRemove: (o) => {
      void removeSite(o)
    },
  },
  {
    kind: 'excluded',
    titleKey: 'wtExcludedSites',
    hintKey: 'wtExcludedHint',
    items: cfg.value.excludedHosts,
    itemTest: 'wt-excluded-host',
    removeTest: 'wt-excluded-remove',
    emptyKey: 'wtExcludedEmpty',
    draft: newExcludedHost,
    placeholder: t('wtExcludedPlaceholder'),
    inputTest: 'wt-excluded-input',
    addTest: 'wt-excluded-add',
    addLabel: 'wtAddExcluded',
    onAdd: () => {
      void mutateHostList('excluded', newExcludedHost.value, true)
    },
    onRemove: (h) => {
      void mutateHostList('excluded', h, false)
    },
  },
])

const KEY_HINT_KEYS: Readonly<Record<string, MessageKey>> = {
  ready: 'wtKeySaved',
  'different-origin': 'wtKeyDifferentOrigin',
  legacy: 'wtKeyLegacy',
  unavailable: 'wtKeyUnavailable',
}
const HDR_HINT_KEYS: Partial<Record<CustomHeadersState, MessageKey>> = {
  ready: 'wtCustomHeadersSaved',
  'different-origin': 'wtCustomHeadersOrigin',
  unavailable: 'wtCustomHeadersUnavailable',
}
const keyHint = computed(() =>
  profileDraft.value ? t('wtProfileReviewConnection') : t(KEY_HINT_KEYS[keyState.value] ?? 'wtNoKey'),
)
const customHeadersStatusHint = computed(() => {
  const k = HDR_HINT_KEYS[headersState.value]
  return k ? t(k) : ''
})

const tempEl = () => advancedDetails.value?.querySelector<HTMLInputElement>('[data-test="wt-temperature"]') ?? undefined
function resetTempDraft(): void {
  const el = tempEl()
  if (el?.validity.badInput) el.value = persistedTemperature
  temperatureBadInput.value = false
  temperatureDraft.value = persistedTemperature
}
function onTemperatureInput(v: string | number): void {
  temperatureBadInput.value = tempEl()?.validity.badInput === true
  temperatureDraft.value = typeof v === 'number' ? String(v) : v
  clearInvalid('temperature')
}
function keepFocusedFieldVisible(event: FocusEvent): void {
  const f = event.currentTarget as HTMLTextAreaElement
  queueMicrotask(() => {
    const v = f.ownerDocument.defaultView
    if (!v || !f.isConnected || f.ownerDocument.activeElement !== f || f.matches(':active')) return
    const r = f.getBoundingClientRect()
    if (r.height <= v.innerHeight && (r.top < 0 || r.bottom > v.innerHeight))
      f.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
  })
}
const keyStateOf = (r: TranslationReply): KeyState =>
  !r.ok ? 'none' : (r.keyState ?? (r.hasKey === true ? 'ready' : 'none'))
const persistedModeOf = (c: TranslationConfig): AssistMode =>
  !c.selectionPopupEnabled
    ? 'off'
    : c.selectionToolbarEnabled
      ? 'toolbar'
      : c.proactiveAssistEnabled
        ? 'smart'
        : 'selection'

function syncPreferences(config: TranslationConfig): void {
  const previous = cfg.value
  cfg.value = {
    ...config,
    inputTriggerMode: config.inputTriggerMode ?? DEFAULT_TRANSLATION_CONFIG.inputTriggerMode,
    inputTriggerHotkey: config.inputTriggerHotkey ?? DEFAULT_TRANSLATION_CONFIG.inputTriggerHotkey,
  }
  if (!saving.value || persistedModeOf(previous) !== persistedModeOf(config)) assistMode.value = persistedModeOf(config)
  const previousDelay = previous.inputAutoReplaceDelayMs
  if (previousDelay !== config.inputAutoReplaceDelayMs) {
    const editing = customDelaySelected.value && customDelaySecondsDraft.value !== String(previousDelay / 1000)
    if (!editing) {
      customDelaySelected.value = !(INPUT_AUTO_REPLACE_DELAY_PRESETS as readonly number[]).includes(
        config.inputAutoReplaceDelayMs,
      )
      customDelaySecondsDraft.value = String(config.inputAutoReplaceDelayMs / 1000)
    }
  }
  emit('configLoaded', cfg.value)
}

function applyConfig(
  config: TranslationConfig,
  state: KeyState,
  replaceDrafts = false,
  hdrState?: CustomHeadersState,
): void {
  const okKey = requestOptionsKey(config),
    changed = persistedBase !== config.baseUrl || persistedModel !== config.model || persistedOptionsKey !== okKey
  if (changed && !replaceDrafts && connectionDirty.value) {
    draftConnection ??= { baseUrl: persistedBase, model: persistedModel, requestOptionsKey: persistedOptionsKey }
  }
  if (changed) {
    connEpoch++
    setStatus('', false)
  }
  persistedBase = config.baseUrl
  persistedModel = config.model
  persistedApiType = config.apiType
  persistedTemperature = config.temperature === null ? '' : String(config.temperature)
  persistedParams = Object.keys(config.requestParams).length === 0 ? '' : JSON.stringify(config.requestParams, null, 2)
  persistedOptionsKey = okKey
  persistedRevision.value += 1
  if (replaceDrafts) {
    draftConnection = undefined
    profileDraft.value = undefined
    baseUrl.value = config.baseUrl
    model.value = config.model
    apiType.value = config.apiType
    baseUrlAutofixTail.value = ''
    resetTempDraft()
    requestParamsDraft.value = persistedParams
    customHeadersDraft.value = ''
    invalidField.value = null
  }
  if (
    changed ||
    (!endpointAuthorized.value && Boolean(persistedBase && persistedModel)) ||
    (connection.value.kind !== 'testing' && connection.value.kind !== 'ok')
  ) {
    connection.value = {
      kind: !persistedBase
        ? 'unconfigured'
        : !persistedModel
          ? 'missing-model'
          : endpointAuthorized.value
            ? 'untested'
            : 'unauthorized',
    }
  }
  if (hdrState !== undefined) headersState.value = hdrState
  else if (replaceDrafts && !config.customHeadersRevision) headersState.value = 'none'
  keyState.value = state
  syncPreferences(config)
}

async function load(preserveDraft = false): Promise<void> {
  const read = ++loadRevision,
    storedAtStart = storageRevision
  const r = await send({ type: 'wt:get-config' })
  if (disposed || read !== loadRevision) return
  if (!r.ok || !r.config) {
    setStatus(r.ok ? t('wtConfigFailed') : localizeBackgroundError(r.error, t), true)
    return
  }
  ready.value = true
  endpointAuthorized.value = r.endpointAuthorized !== false
  const st = keyStateOf(r)
  applyConfig(
    storedAtStart === storageRevision ? r.config : cfg.value,
    st,
    !preserveDraft || !connectionDirty.value,
    r.customHeadersState,
  )
  if (st === 'unavailable') setStatus(t('wtKeyUnavailable'), true)
  else if (r.customHeadersState === 'unavailable') setStatus(t('wtCustomHeadersUnavailable'), true)
}

async function savePatch(
  patch: TranslationConfigPatch,
  opts?: {
    apiKey?: string
    customHeaders?: Readonly<Record<string, string>>
    expectedConnection?: { baseUrl: string; model: string; requestOptionsKey?: string }
    replaceDrafts?: boolean
  },
): Promise<false | { readonly warning?: string }> {
  const r = await send({
    type: 'wt:save-config',
    patch,
    ...(opts?.apiKey ? { apiKey: opts.apiKey } : {}),
    ...(opts?.customHeaders !== undefined ? { customHeaders: opts.customHeaders } : {}),
    ...(opts?.expectedConnection !== undefined ? { expectedConnection: opts.expectedConnection } : {}),
  })
  if (disposed) return false
  if (!r.ok || !r.config) {
    setStatus(r.ok ? t('wtConfigFailed') : localizeBackgroundError(r.error, t), true)
    return false
  }
  if (r.endpointAuthorized !== undefined || patch.baseUrl !== undefined || patch.apiType !== undefined) {
    endpointEpoch += 1
    endpointAuthorized.value = r.endpointAuthorized !== false
  }
  applyConfig(r.config, keyStateOf(r), opts?.replaceDrafts === true, r.customHeadersState)
  if (r.warning !== undefined) setStatus(r.warning, true)
  return { warning: r.warning }
}

async function updateField(patch: TranslationConfigPatch, guard = true): Promise<boolean> {
  if (!ready.value || saving.value || !guard) return false
  saving.value = true
  setStatus('', false)
  try {
    return Boolean(await savePatch(patch))
  } finally {
    saving.value = false
  }
}

async function mutateHostList(kind: 'scope' | 'excluded', raw: string, add: boolean): Promise<void> {
  if (!ready.value || saving.value) return
  const host = add ? normalizeExcludedHost(raw) : raw
  if (!host) {
    setStatus(t(kind === 'scope' ? 'wtScopeInvalid' : 'wtInvalidValue'), true)
    return
  }
  saving.value = true
  setStatus('', false)
  try {
    const r =
      kind === 'scope'
        ? await send({ type: 'wt:set-site-scope-host', host, listed: add })
        : await send({ type: 'wt:set-site-excluded', host, excluded: add })
    if (!r.ok) {
      setStatus(
        r.error === SITE_SCOPE_LIMIT_ERROR
          ? t('wtScopeLimit')
          : r.error === SITE_SCOPE_INVALID_ERROR
            ? t('wtScopeInvalid')
            : r.error === EXCLUDED_LIMIT_ERROR
              ? t('wtExcludedLimit')
              : localizeBackgroundError(r.error, t),
        true,
      )
      return
    }
    if (!r.config) {
      setStatus(t('wtConfigFailed'), true)
      return
    }
    applyConfig(r.config, keyStateOf(r), false, r.customHeadersState)
    if (r.warning !== undefined) setStatus(r.warning, true)
    if (add) (kind === 'scope' ? newScopeHost : newExcludedHost).value = ''
  } finally {
    saving.value = false
  }
}

async function fetchModels(): Promise<void> {
  if (!ready.value || saving.value || testing.value || fetchingModels.value) return
  clearInvalid('customHeaders')
  normalizeBaseUrlDraft()
  const base = normalizeBaseUrl(baseUrl.value)
  if (!base) {
    modelChoices.value = []
    modelsMessage.value = t('wtInvalidValue')
    modelsError.value = true
    return
  }
  let trimmedKey: string | undefined
  if (apiKey.value !== '') {
    try {
      trimmedKey = validateApiKey(apiKey.value)
    } catch {
      modelChoices.value = []
      modelsMessage.value = t('wtKeyInvalid')
      modelsError.value = true
      return
    }
  }
  let parsedHeaders: Readonly<Record<string, string>> | undefined
  if (customHeadersDraft.value.trim()) {
    try {
      parsedHeaders = normalizeCustomHeaders(JSON.parse(customHeadersDraft.value.trim()))
    } catch {
      if (advancedDetails.value) advancedDetails.value.open = true
      invalidField.value = 'customHeaders'
      modelChoices.value = []
      modelsMessage.value = t('wtCustomHeadersInvalid')
      modelsError.value = true
      return
    }
  }
  const id = createId()
  modelLookupId = id
  modelChoices.value = []
  fetchingModels.value = true
  modelsMessage.value = t('wtModelsLoading')
  modelsError.value = false
  try {
    const reqOrigin = hostPermissionPattern(base)
    const granted = await browser.permissions.request({ origins: [reqOrigin] }).catch(() => false)
    if (modelLookupId !== id) return
    if (!granted) {
      modelsMessage.value = t('wtPermissionDenied')
      modelsError.value = true
      return
    }
    if (persistedBase && hostPermissionPattern(persistedBase) === reqOrigin) {
      endpointEpoch += 1
      updateEndpointAccess(true)
    }
    const r = await send({
      type: 'wt:list-models',
      baseUrl: base,
      requestId: id,
      ...(trimmedKey !== undefined ? { apiKey: trimmedKey } : {}),
      ...(parsedHeaders !== undefined ? { customHeaders: parsedHeaders } : {}),
    })
    if (modelLookupId !== id) return
    if (!r.ok) {
      modelsMessage.value = localizeBackgroundError(r.error, t)
      modelsError.value = true
      return
    }
    modelChoices.value = [...r.models]
    modelsMessage.value = r.models.length === 0 ? t('wtModelsEmpty') : t('wtModelsLoaded', { count: r.models.length })
    modelsError.value = false
  } catch {
    if (modelLookupId === id) {
      modelsMessage.value = t('wtPermissionDenied')
      modelsError.value = true
    }
  } finally {
    if (modelLookupId === id) {
      modelLookupId = undefined
      fetchingModels.value = false
    }
  }
}

function applyConnectionReply(r: TranslationReply<'wt:test'>, ms: number): void {
  if (r.ok) {
    endpointAuthorized.value = true
    connection.value = { kind: 'ok', latencyMs: ms }
    return
  }
  const kind = connectionKindFromReply(r)
  if (kind === 'unauthorized') endpointAuthorized.value = false
  connection.value = { kind, error: localizeBackgroundError(r.error, t) }
}
function discardDraft(): void {
  if (saving.value || testing.value || grantingEndpoint.value) return
  draftConnection = undefined
  profileDraft.value = undefined
  baseUrl.value = persistedBase
  model.value = persistedModel
  apiType.value = persistedApiType
  baseUrlAutofixTail.value = ''
  apiKey.value = ''
  customHeadersDraft.value = ''
  resetTempDraft()
  requestParamsDraft.value = persistedParams
  invalidField.value = null
  setStatus('', false)
}
function applyPreset(url: string): void {
  if (!ready.value || saving.value || testing.value) return
  let sameOrig: boolean
  try {
    sameOrig = baseUrl.value.trim() !== '' && url !== '' && new URL(baseUrl.value.trim()).origin === new URL(url).origin
  } catch {
    sameOrig = false
  }
  if (!sameOrig) {
    apiKey.value = ''
    customHeadersDraft.value = ''
  }
  profileDraft.value = undefined
  baseUrl.value = url
  baseUrlAutofixTail.value = ''
  apiType.value = 'chat-completions'
  if (url === '') void nextTick(() => baseUrlInput.value?.focus())
}
async function testConnection(): Promise<void> {
  if (
    !ready.value ||
    saving.value ||
    testing.value ||
    fetchingModels.value ||
    connectionDirty.value ||
    !persistedBase ||
    !persistedModel
  )
    return
  testing.value = true
  connection.value = { kind: 'testing' }
  const ep = connEpoch,
    started = performance.now()
  try {
    const r = await send({ type: 'wt:test' })
    if (disposed || connEpoch !== ep) return
    const ms = Math.round(performance.now() - started)
    applyConnectionReply(r, ms)
    if (r.ok) toast.show('success', 'wtConnectedMs', { ms })
  } catch {
    if (!disposed && connEpoch === ep) connection.value = { kind: 'error', error: t('wtRetryBubbleTitle') }
  } finally {
    testing.value = false
  }
}
async function saveAndConnect(): Promise<void> {
  if (!ready.value || saving.value || testing.value || fetchingModels.value) return
  setStatus('', false)
  modelsMessage.value = ''
  modelsError.value = false
  invalidField.value = null
  normalizeBaseUrlDraft()
  const trimmed = baseUrl.value.trim(),
    advFail = (f: Exclude<InvalidField, null>, k: MessageKey) => {
      if (advancedDetails.value) advancedDetails.value.open = true
      invalidField.value = f
      setStatus(t(k), true)
    }
  if (trimmed !== '' && normalizeBaseUrl(trimmed) === '') {
    baseUrlAutofixTail.value = ''
    setStatus(t('wtInvalidValue'), true)
    return
  }
  if (apiKey.value !== '' && !/^[\x21-\x7e]{1,512}$/.test(apiKey.value.trim())) {
    setStatus(t('wtKeyInvalid'), true)
    return
  }
  if (tempEl()?.validity.badInput) {
    advFail('temperature', 'wtTemperatureInvalid')
    return
  }
  let parsedTemp: number | null = null
  if (temperatureDraft.value.trim() !== '') {
    const n = Number(temperatureDraft.value.trim())
    if (!isTemperature(n)) {
      advFail('temperature', 'wtTemperatureInvalid')
      return
    }
    parsedTemp = n
  }
  let parsedParams: JsonObject = {}
  if (requestParamsDraft.value.trim() !== '') {
    try {
      parsedParams = normalizeRequestParams(JSON.parse(requestParamsDraft.value.trim()))
    } catch {
      advFail('requestParams', 'wtRequestParamsInvalid')
      return
    }
  }
  let parsedHeaders: Readonly<Record<string, string>> | undefined
  if (customHeadersDraft.value.trim() !== '') {
    try {
      parsedHeaders = normalizeCustomHeaders(JSON.parse(customHeadersDraft.value.trim()))
    } catch {
      advFail('customHeaders', 'wtCustomHeadersInvalid')
      return
    }
  }
  const snapModel = model.value.trim(),
    snapType = apiType.value,
    snapKey = apiKey.value || undefined
  const snapProfile = profileDraft.value
  const snapConn = draftConnection ?? {
    baseUrl: persistedBase,
    model: persistedModel,
    requestOptionsKey: persistedOptionsKey,
  }
  saving.value = true
  try {
    const epUrl = trimmed === '' ? '' : completionUrl(trimmed, snapType)
    if (epUrl !== '') {
      if (!(await browser.permissions.request({ origins: [hostPermissionPattern(epUrl)] }).catch(() => false))) {
        setStatus(t('wtPermissionDenied'), true)
        return
      }
    }
    const saved = await savePatch(
      {
        baseUrl: trimmed,
        model: snapModel,
        apiType: snapType,
        temperature: parsedTemp,
        requestParams: parsedParams,
        ...(snapProfile?.baseUrl === trimmed &&
        snapProfile.model === snapModel &&
        snapProfile.apiType === snapType &&
        snapProfile.temperature === parsedTemp
          ? { activeProfileId: snapProfile.id }
          : {}),
      },
      { apiKey: snapKey, customHeaders: parsedHeaders, expectedConnection: snapConn, replaceDrafts: true },
    )
    if (!saved) return
    apiKey.value = ''
    customHeadersDraft.value = ''
    if (saved.warning !== undefined) return
    if (!trimmed || !snapModel) {
      setStatus(t('saved'), false)
      connection.value = { kind: !trimmed ? 'unconfigured' : 'missing-model' }
      return
    }
    testing.value = true
    connection.value = { kind: 'testing' }
    const ep = connEpoch,
      started = performance.now()
    try {
      const r = await send({ type: 'wt:test' })
      if (disposed || connEpoch !== ep) return
      applyConnectionReply(r, Math.round(performance.now() - started))
      setStatus(r.ok ? t('wtSavedOk') : t('wtSavedFail', { error: localizeBackgroundError(r.error, t) }), !r.ok)
    } catch {
      if (!disposed && connEpoch === ep) {
        connection.value = { kind: 'error', error: t('wtRetryBubbleTitle') }
        setStatus(t('wtSavedFail', { error: t('wtRetryBubbleTitle') }), true)
      }
    } finally {
      testing.value = false
    }
  } finally {
    saving.value = false
  }
}

async function onAutoReplaceDelaySelect(v: string): Promise<void> {
  if (!ready.value || saving.value) return
  customDelayError.value = ''
  if (v === 'custom') {
    customDelaySelected.value = true
    customDelaySecondsDraft.value = String(cfg.value.inputAutoReplaceDelayMs / 1000)
    return
  }
  const ms = Number(v)
  if (!isInputAutoReplaceDelay(ms)) return
  customDelaySelected.value = false
  customDelaySecondsDraft.value = String(ms / 1000)
  await updateField({ inputAutoReplaceDelayMs: ms }, ms !== cfg.value.inputAutoReplaceDelayMs)
}
function editCustomDelay(value: string | number): void {
  customDelaySecondsDraft.value = String(value)
  customDelayError.value = ''
}

async function commitCustomDelay(): Promise<void> {
  if (!ready.value || saving.value) return
  const tr = customDelaySecondsDraft.value.trim(),
    sec = Number(tr),
    ms = Math.round(sec * 1000)
  if (!tr || !Number.isFinite(sec) || Math.abs(sec * 1000 - ms) > 1e-6 || !isInputAutoReplaceDelay(ms)) {
    customDelayError.value = t('wtInputAutoReplaceDelayInvalid')
    return
  }
  customDelayError.value = ''
  customDelaySecondsDraft.value = String(ms / 1000)
  await updateField({ inputAutoReplaceDelayMs: ms }, ms !== cfg.value.inputAutoReplaceDelayMs)
}
async function changeInputTranslation(enabled: boolean): Promise<void> {
  if (!ready.value || saving.value || enabled === cfg.value.inputTranslationEnabled) return
  saving.value = true
  setStatus('', false)
  try {
    if (enabled) {
      if (!(await browser.permissions.request({ origins: FLOATING_ORIGINS }).catch(() => false))) {
        setStatus(t('wtPermissionDenied'), true)
        return
      }
      floatingEpoch += 1
      allSitesGranted.value = true
    }
    await savePatch({ inputTranslationEnabled: enabled })
  } finally {
    saving.value = false
  }
}
async function changeFloatingButton(enabled: boolean): Promise<void> {
  if (!ready.value || saving.value || enabled === cfg.value.floatingButtonEnabled) return
  saving.value = true
  setStatus('', false)
  try {
    if (await savePatch({ floatingButtonEnabled: enabled })) toast.clear()
    else toast.show('danger', 'saveFailed')
  } finally {
    saving.value = false
  }
}
async function refreshFloatingAccess(): Promise<void> {
  if (grantingAccess.value) return
  const ep = ++floatingEpoch
  try {
    const g = await browser.permissions.contains({ origins: FLOATING_ORIGINS })
    if (ep === floatingEpoch) allSitesGranted.value = g
  } catch {
    if (ep === floatingEpoch) allSitesGranted.value = false
  }
}
async function grantFloatingSites(): Promise<void> {
  if (!ready.value || saving.value || grantingAccess.value || allSitesGranted.value) return
  grantingAccess.value = true
  const ep = ++floatingEpoch
  setStatus('', false)
  toast.clear()
  try {
    const g = await browser.permissions.request({ origins: FLOATING_ORIGINS })
    if (ep === floatingEpoch) {
      allSitesGranted.value = g
      if (!g) setStatus(t('wtPermissionDenied'), true)
    }
  } catch {
    if (ep === floatingEpoch) setStatus(t('wtPermissionDenied'), true)
  } finally {
    grantingAccess.value = false
  }
}
async function changeAssistMode(mode: AssistMode): Promise<void> {
  if (!ready.value || saving.value || mode === assistMode.value) return
  const dSel = mode !== 'off',
    dBar = mode === 'toolbar',
    dPro = mode === 'smart'
  if (
    dSel === cfg.value.selectionPopupEnabled &&
    dBar === cfg.value.selectionToolbarEnabled &&
    dPro === cfg.value.proactiveAssistEnabled
  ) {
    assistMode.value = mode
    return
  }
  assistMode.value = mode
  saving.value = true
  try {
    if (mode !== 'off') {
      const g = await browser.permissions.request({ origins: FLOATING_ORIGINS }).catch(() => false)
      if (!g) {
        assistMode.value = persistedModeOf(cfg.value)
        setStatus(t('wtPermissionDenied'), true)
        return
      }
      floatingEpoch += 1
      allSitesGranted.value = true
    }
    if (
      !(await savePatch({ selectionPopupEnabled: dSel, selectionToolbarEnabled: dBar, proactiveAssistEnabled: dPro }))
    )
      assistMode.value = persistedModeOf(cfg.value)
  } finally {
    saving.value = false
  }
}
async function deleteKey(): Promise<void> {
  if (!ready.value || saving.value || fetchingModels.value) return
  saving.value = true
  try {
    const r = await send({ type: 'wt:clear-key' })
    if (r.ok) {
      invalidateModelChoices()
      keyState.value = 'none'
      apiKey.value = ''
      setStatus('', false)
    } else setStatus(localizeBackgroundError(r.error, t), true)
  } finally {
    saving.value = false
  }
}
async function clearCache(): Promise<void> {
  if (!ready.value || saving.value) return
  saving.value = true
  try {
    const r = await send({ type: 'wt:clear-cache' })
    setStatus(t(r.ok ? 'wtClearCacheDone' : 'wtClearCacheFailed'), !r.ok)
  } finally {
    saving.value = false
  }
}
async function addSite(): Promise<void> {
  if (!ready.value || saving.value) return
  const origin = normalizeOrigin(newSite.value)
  if (!origin) {
    setStatus(t('wtInvalidValue'), true)
    return
  }
  if (cfg.value.autoOrigins.includes(origin)) {
    setStatus(t('exists'), true)
    return
  }
  saving.value = true
  try {
    if (!(await browser.permissions.request({ origins: [hostPermissionPattern(origin)] }).catch(() => false))) {
      setStatus(t('wtPermissionDenied'), true)
      return
    }
    const r = await send({ type: 'wt:set-site-auto', origin, enabled: true })
    if (!r.ok || !r.config) setStatus(r.ok ? t('wtConfigFailed') : localizeBackgroundError(r.error, t), true)
    else {
      applyConfig(r.config, keyStateOf(r), false, r.customHeadersState)
      newSite.value = ''
    }
  } finally {
    saving.value = false
  }
}
async function removeSite(origin: string): Promise<void> {
  if (!ready.value || saving.value) return
  saving.value = true
  try {
    const r = await send({ type: 'wt:set-site-auto', origin, enabled: false })
    if (!r.ok || !r.config) setStatus(r.ok ? t('wtConfigFailed') : localizeBackgroundError(r.error, t), true)
    else applyConfig(r.config, keyStateOf(r), false, r.customHeadersState)
  } finally {
    saving.value = false
  }
}
async function loadShortcuts(): Promise<void> {
  try {
    const all = await browser.commands?.getAll?.()
    shortcuts.value = Array.isArray(all)
      ? all.flatMap((c) =>
          c.name === 'toggle-page-translation'
            ? [{ name: c.name, labelKey: 'wtCmdTogglePage' as MessageKey, shortcut: c.shortcut ?? '' }]
            : c.name === 'translate-selection'
              ? [{ name: c.name, labelKey: 'wtCmdTranslateSelection' as MessageKey, shortcut: c.shortcut ?? '' }]
              : [],
        )
      : []
  } catch {
    shortcuts.value = []
  }
}
const openShortcuts = () =>
  isFirefoxBuild() || navigator?.userAgent.includes('Firefox')
    ? toast.show('danger', 'wtShortcutsOpenFailed')
    : browser.tabs
        .create({
          url: navigator?.userAgent.includes('Edg/') ? 'edge://extensions/shortcuts' : 'chrome://extensions/shortcuts',
        })
        .catch(() => toast.show('danger', 'wtShortcutsOpenFailed'))
const openTextWindow = () => openTextTranslationWindow().catch(() => toast.show('danger', 'openFailed'))
function updateEndpointAccess(granted: boolean): void {
  endpointAuthorized.value = granted
  if (!granted && connection.value.kind !== 'testing') connection.value = { kind: 'unauthorized' }
  else if (granted && connection.value.kind === 'unauthorized')
    connection.value = { kind: !persistedModel ? 'missing-model' : 'untested' }
}
async function refreshEndpointAccess(): Promise<void> {
  if (!ready.value || saving.value || testing.value || grantingEndpoint.value || !persistedBase) return
  const ep = ++endpointEpoch
  try {
    const r = await send({ type: 'wt:get-config' })
    if (ep === endpointEpoch && r.ok) updateEndpointAccess(r.endpointAuthorized !== false)
  } catch {
    void 0
  }
}
async function grantEndpointAccess(): Promise<void> {
  if (!ready.value || saving.value || testing.value || grantingEndpoint.value || !persistedBase) return
  const epUrl = completionUrl(persistedBase, persistedApiType)
  if (!epUrl) return
  grantingEndpoint.value = true
  const ep = ++endpointEpoch
  setStatus('', false)
  toast.clear()
  try {
    const g = await browser.permissions.request({ origins: [hostPermissionPattern(epUrl)] }).catch(() => false)
    if (ep === endpointEpoch) {
      updateEndpointAccess(g)
      if (!g) setStatus(t('wtPermissionDenied'), true)
    }
  } finally {
    grantingEndpoint.value = false
  }
}
function prepareProfile(profile: ModelProfile): void {
  if (!ready.value || saving.value || testing.value || connectionDirty.value) {
    setStatus(t('wtProfileFinishDraft'), true)
    return
  }
  profileDraft.value = profile
  baseUrl.value = profile.baseUrl
  baseUrlAutofixTail.value = ''
  baseUrlQuotesStripped.value = false
  model.value = profile.model
  apiType.value = profile.apiType
  temperatureDraft.value = profile.temperature === null ? '' : String(profile.temperature)
  requestParamsDraft.value = ''
  customHeadersDraft.value = headersState.value === 'none' ? '' : '{}'
  if (customHeadersDraft.value && advancedDetails.value) advancedDetails.value.open = true
  setStatus('', false)
}
defineExpose({ refreshSavedSettings: () => load(true), prepareProfile })

function refreshShortcuts(): void {
  if (document.visibilityState === 'visible') {
    void loadShortcuts()
    void refreshFloatingAccess()
    void refreshEndpointAccess()
  }
}
onMounted(() => {
  unwatchConfig = watchTranslationConfig((next, previous) => {
    storageRevision += 1
    syncPreferences(next)
    if (
      !ready.value ||
      next.baseUrl !== previous.baseUrl ||
      next.model !== previous.model ||
      requestOptionsKey(next) !== requestOptionsKey(previous)
    ) {
      void load(true)
    }
  })
  void load()
  void loadShortcuts()
  void refreshFloatingAccess()
  document.addEventListener('visibilitychange', refreshShortcuts)
  window.addEventListener('focus', refreshShortcuts)
})
onBeforeUnmount(() => {
  disposed = true
  if (baseUrlPasteTimer !== undefined) {
    clearTimeout(baseUrlPasteTimer)
    baseUrlPasteTimer = undefined
  }
  unwatchConfig?.()
  cancelModelLookup()
  floatingEpoch += 1
  endpointEpoch += 1
  connEpoch += 1
  document.removeEventListener('visibilitychange', refreshShortcuts)
  window.removeEventListener('focus', refreshShortcuts)
})
</script>

<style scoped>
.wt-onboarding {
  display: grid;
  gap: 8px;
}
.wt-onboarding :deep(.ui-notice) {
  padding: 8px 10px;
  font-size: 12px;
  gap: 4px;
}
.wt-trial :deep(.ui-notice-body) {
  display: grid;
  gap: 10px;
  justify-items: start;
}
.wt-fields {
  display: grid;
  align-items: start;
  gap: 16px;
}
.wt-language-pair {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: start;
  gap: 16px;
}
@media (max-width: 599px) {
  .wt-language-pair {
    grid-template-columns: minmax(0, 1fr);
  }
}
.wt-field {
  display: grid;
  gap: 6px;
}
.wt-field :deep(.ui-select) {
  width: 100%;
}
.wt-model-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
  align-items: center;
  min-width: 0;
}
@media (max-width: 480px) {
  .wt-model-row {
    grid-template-columns: minmax(0, 1fr);
    justify-items: start;
  }
  .wt-model-row :deep(.ui-input) {
    width: 100%;
  }
}
.wt-endpoint-preview {
  overflow-wrap: anywhere;
  font-family: var(--gcn-font-mono);
  font-size: 12px;
  line-height: 1.5;
  color: var(--gcn-fg-muted);
}
.wt-advanced-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-start;
  gap: 4px 12px;
  border-radius: var(--gcn-radius);
}
.wt-advanced-summary::-webkit-details-marker {
  display: none;
}
.wt-advanced-chevron {
  width: 14px;
  height: 14px;
  flex: 0 0 14px;
}
.wt-advanced[open] .wt-advanced-chevron {
  transform: rotate(90deg);
}
.wt-advanced-summary-hint {
  margin-left: auto;
  font-weight: 400;
}
.wt-code-textarea {
  display: block;
  width: 100%;
  min-width: 0;
  resize: vertical;
  font-family: var(--gcn-font-mono);
  font-size: 12px;
  line-height: 1.6;
}
.wt-code-textarea:focus-visible {
  outline: 2px solid var(--gcn-focus);
  outline-offset: -1px;
  border-color: var(--gcn-focus);
}
.section-actions :deep(.ui-button-primary) {
  padding: 0 18px;
  font-weight: 600;
}
#wt-model-status {
  font-variant-numeric: tabular-nums;
}
.wt-status {
  margin: 0;
  font-size: 13px;
  font-weight: 500;
  color: var(--gcn-success-fg, #1a7f37);
}
.wt-status-error {
  color: var(--gcn-danger-fg, #cf222e);
}
.wt-origin {
  overflow-wrap: anywhere;
  font-size: 13px;
}
.wt-add {
  display: flex;
  align-items: flex-end;
  gap: 8px;
}
.wt-add > :first-child {
  flex: 1;
  min-width: 0;
}
.wt-scope-select.ui-select {
  width: 100%;
  max-width: 380px;
}
.wt-details {
  padding: 12px 14px;
  background: var(--gcn-card-bg);
  border: 1px solid var(--gcn-card-border);
  border-radius: var(--gcn-card-radius);
}
.wt-details > summary {
  border-radius: var(--gcn-radius);
  cursor: pointer;
  font-weight: 600;
  user-select: none;
}
.wt-details-body {
  display: grid;
  gap: 12px;
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--gcn-border-muted);
}
.wt-general-groups,
.wt-site-groups-inner,
.wt-settings-view {
  display: grid;
  gap: 16px;
}
.wt-shortcuts {
  justify-items: start;
}
.wt-shortcut-list {
  width: 100%;
}
.wt-input-settings {
  transition: opacity var(--gcn-duration-base) var(--gcn-ease);
}
@media (prefers-reduced-motion: reduce) {
  .wt-input-settings {
    transition: none;
  }
}
.wt-input-settings.is-inactive {
  opacity: 0.6;
}
.wt-delay-row {
  display: grid;
  gap: 8px;
}
.wt-delay-row.has-custom {
  grid-template-columns: minmax(0, 1fr) minmax(0, 7.5em);
}
.wt-delay-custom {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.wt-delay-custom :deep(.ui-input) {
  min-width: 0;
  width: 100%;
}
.wt-delay-unit {
  flex: none;
  font-size: 12px;
  color: var(--gcn-fg-muted);
}
.wt-shortcut-list kbd {
  padding: 2px 8px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  color: var(--gcn-fg);
  background: var(--gcn-bg);
  border: 1px solid var(--gcn-border);
  border-radius: 4px;
}
.wt-privacy-note {
  padding-top: 4px;
}
.wt-floating-grant {
  justify-self: start;
  max-width: 100%;
}
@media (min-width: 680px) {
  .wt-fields {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .wt-fields > .wt-field:last-child {
    grid-column: 1 / -1;
  }
}
</style>
