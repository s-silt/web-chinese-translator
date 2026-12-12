<template>
  <div ref="root" class="ui-lang-picker" role="group" :aria-label="label" :data-test="dataTest">
    <div class="ui-lang-chips">
      <button
        v-for="code in chips"
        :key="code"
        type="button"
        class="ui-lang-chip"
        :lang="code"
        dir="auto"
        :aria-pressed="code === modelValue"
        :title="subtitle(code) || undefined"
        :disabled="disabled"
        :data-lang="code"
        @click="pick(code)"
      >
        {{ CATALOG[code].autonym }}
      </button>
      <button
        ref="moreButton"
        type="button"
        class="ui-lang-chip ui-lang-more"
        aria-haspopup="dialog"
        :aria-expanded="open"
        :aria-controls="panelId"
        :disabled="disabled"
        data-action="more"
        @click="open ? close() : show()"
      >
        {{ t('wtPickerMore') }} ▾
      </button>
    </div>
    <div
      v-if="open"
      :id="panelId"
      class="ui-lang-panel"
      role="dialog"
      :aria-label="label"
      @keydown.esc.prevent="close(true)"
    >
      <input
        ref="search"
        v-model="query"
        class="ui-field ui-lang-search"
        type="search"
        role="combobox"
        aria-autocomplete="list"
        :aria-expanded="true"
        :aria-controls="listId"
        :aria-activedescendant="flat[active] ? `${listId}-${flat[active]}` : undefined"
        :placeholder="t('wtPickerSearch')"
        :aria-label="t('wtPickerSearch')"
        data-action="search"
        @keydown="onKey"
      />
      <ul :id="listId" ref="list" class="ui-lang-list" role="listbox" :aria-label="label">
        <template v-for="group in groups" :key="group.key">
          <li class="ui-lang-group" role="presentation">{{ group.title }}</li>
          <li
            v-for="code in group.codes"
            :id="`${listId}-${code}`"
            :key="`${group.key}-${code}`"
            role="option"
            class="ui-lang-option"
            :class="{ 'is-active': flat[active] === code }"
            :aria-selected="code === modelValue"
            :data-lang="code"
            @pointermove="active = flat.indexOf(code)"
            @mousedown.prevent
            @click="pick(code)"
          >
            <span class="ui-lang-autonym" :lang="code" dir="auto">{{ CATALOG[code].autonym }}</span>
            <span class="ui-lang-sub">{{ subtitle(code) }}</span>
            <button
              type="button"
              class="ui-lang-pin"
              tabindex="-1"
              :aria-pressed="prefs.pinned.includes(code)"
              :aria-label="
                t(prefs.pinned.includes(code) ? 'wtPickerUnpin' : 'wtPickerPin', { name: CATALOG[code].autonym })
              "
              @click.stop="pin(code)"
            >
              {{ prefs.pinned.includes(code) ? '★' : '☆' }}
            </button>
          </li>
        </template>
        <li v-if="flat.length === 0" class="ui-lang-empty" role="presentation">{{ t('wtPickerEmpty') }}</li>
      </ul>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import type { MessageKey } from '../../i18n'
import { useI18n } from '../ui-preferences'
import {
  LANGUAGE_CATALOG as CATALOG,
  LANGUAGE_CODES,
  LANGUAGE_REGIONS,
  languageSubtitle,
  searchLanguages,
  type LanguageCode,
  type LanguageRegion,
} from '../../translation/language-catalog'
import {
  chipLanguages,
  DEFAULT_LANGUAGE_PREFERENCES,
  getLanguagePreferences,
  languagePreferencesItem,
  recordLanguageUse,
  sanitizeLanguagePreferences,
  suggestedLanguages,
  togglePinned,
  type LanguagePreferences,
  type LanguageSlot,
} from '../../translation/language-preferences'

const props = defineProps<{
  modelValue: LanguageCode
  label: string
  /** 写入 MRU 时同时记住该站点 */
  site?: { host: string; slot: LanguageSlot }
  disabled?: boolean
  dataTest?: string
}>()
const emit = defineEmits<{ 'update:modelValue': [value: LanguageCode] }>()

const { t, language } = useI18n()
const [panelId, listId] = [useId(), useId()]
const root = ref<HTMLElement>()
const search = ref<HTMLInputElement>()
const list = ref<HTMLElement>()
const moreButton = ref<HTMLButtonElement>()
const open = ref(false)
const query = ref('')
const active = ref(0)
const prefs = ref<LanguagePreferences>(DEFAULT_LANGUAGE_PREFERENCES)

const REGION_KEY: Readonly<Record<LanguageRegion, MessageKey>> = {
  'east-asia': 'wtRegionEastAsia',
  europe: 'wtRegionEurope',
  'southeast-asia': 'wtRegionSoutheastAsia',
  'south-asia': 'wtRegionSouthAsia',
  'middle-east': 'wtRegionMiddleEast',
}

const subtitle = (code: LanguageCode): string => languageSubtitle(code, language.value)
const chips = computed(() => chipLanguages(prefs.value, props.modelValue, suggestedLanguages(props.modelValue)))

/** 无检索词：最近使用 + 按地区分组；有检索词：按匹配度一组 */
const groups = computed(() => {
  if (query.value.trim() !== '') return [{ key: 'search', title: '', codes: searchLanguages(query.value) }]
  const recent = [...new Set([...prefs.value.pinned, ...prefs.value.recent])]
  const out = recent.length > 0 ? [{ key: 'recent', title: t('wtPickerRecent'), codes: recent }] : []
  for (const region of LANGUAGE_REGIONS) {
    const codes = LANGUAGE_CODES.filter((code) => CATALOG[code].region === region)
    out.push({ key: region, title: t(REGION_KEY[region]), codes })
  }
  return out
})
const flat = computed(() => groups.value.flatMap((g) => g.codes))
watch(query, () => (active.value = 0))

function show(): void {
  open.value = true
  query.value = ''
  active.value = Math.max(0, flat.value.indexOf(props.modelValue))
  void nextTick(() => {
    search.value?.focus()
    scrollActive()
  })
}

function close(restoreFocus = false): void {
  open.value = false
  if (restoreFocus) moreButton.value?.focus()
}

function scrollActive(): void {
  const code = flat.value[active.value]
  if (code !== undefined)
    list.value?.querySelector(`[data-lang="${code}"].is-active`)?.scrollIntoView({ block: 'nearest' })
}

function onKey(event: KeyboardEvent): void {
  const n = flat.value.length
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    if (n === 0) return
    active.value = (active.value + (event.key === 'ArrowDown' ? 1 : n - 1)) % n
    void nextTick(scrollActive)
  } else if (event.key === 'Enter') {
    event.preventDefault()
    const code = flat.value[active.value]
    if (code !== undefined) pick(code)
  } else if (event.key === 'Tab') {
    close()
  }
}

function pick(code: LanguageCode): void {
  close(open.value)
  if (code !== props.modelValue) emit('update:modelValue', code)
  void recordLanguageUse(code, props.site).then(
    (next) => (prefs.value = next),
    () => undefined,
  )
}

function pin(code: LanguageCode): void {
  void togglePinned(code).then(
    (next) => (prefs.value = next),
    () => undefined,
  )
}

function onOutside(event: PointerEvent): void {
  if (open.value && root.value !== undefined && !event.composedPath().includes(root.value)) close()
}

let unwatch: (() => void) | undefined
onMounted(() => {
  void getLanguagePreferences().then(
    (p) => (prefs.value = p),
    () => undefined,
  )
  unwatch = languagePreferencesItem.watch((next) => (prefs.value = sanitizeLanguagePreferences(next)))
  document.addEventListener('pointerdown', onOutside, true)
})
onBeforeUnmount(() => {
  unwatch?.()
  document.removeEventListener('pointerdown', onOutside, true)
})
</script>

<style scoped>
.ui-lang-picker {
  position: relative;
  min-width: 0;
  max-width: 100%;
}
.ui-lang-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  min-width: 0;
}
.ui-lang-chip {
  font: inherit;
  font-size: 12px;
  line-height: 1.5;
  padding: 2px 10px;
  border-radius: 999px;
  cursor: pointer;
  border: 1px solid var(--gcn-border, color-mix(in srgb, currentColor 22%, transparent));
  background: transparent;
  color: inherit;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ui-lang-chip[aria-pressed='true'] {
  background: color-mix(in srgb, var(--gcn-accent, currentColor) 16%, transparent);
  border-color: var(--gcn-accent, currentColor);
  font-weight: 600;
}
.ui-lang-chip:disabled {
  opacity: 0.5;
  cursor: default;
}
.ui-lang-panel {
  position: absolute;
  z-index: 20;
  inset-inline: 0;
  top: calc(100% + 4px);
  box-sizing: border-box;
  width: 100%;
  min-width: min(260px, calc(100vw - 24px));
  max-width: calc(100vw - 24px);
  padding: 6px;
  border-radius: 8px;
  background: var(--gcn-surface, Canvas);
  color: inherit;
  border: 1px solid var(--gcn-surface-border, color-mix(in srgb, currentColor 20%, transparent));
  box-shadow: 0 8px 24px rgb(0 0 0 / 18%);
}
.ui-lang-search {
  box-sizing: border-box;
  width: 100%;
}
.ui-lang-list {
  list-style: none;
  margin: 6px 0 0;
  padding: 0;
  max-height: 240px;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.ui-lang-group {
  font-size: 11px;
  opacity: 0.65;
  padding: 6px 8px 2px;
}
.ui-lang-group:empty {
  display: none;
}
.ui-lang-option {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 8px;
  border-radius: 6px;
  cursor: pointer;
  min-width: 0;
}
.ui-lang-option.is-active {
  background: color-mix(in srgb, currentColor 10%, transparent);
}
.ui-lang-option[aria-selected='true'] .ui-lang-autonym {
  font-weight: 600;
}
.ui-lang-autonym {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  unicode-bidi: isolate;
}
.ui-lang-sub {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 12px;
  opacity: 0.65;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ui-lang-pin {
  flex: none;
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
  opacity: 0.55;
  font-size: 13px;
  padding: 0 2px;
}
.ui-lang-pin[aria-pressed='true'] {
  opacity: 1;
  color: var(--gcn-accent, currentColor);
}
.ui-lang-empty {
  padding: 8px;
  opacity: 0.7;
  font-size: 12px;
}
</style>
