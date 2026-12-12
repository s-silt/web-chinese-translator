<template>
  <div class="options">
    <aside class="options-side">
      <header class="options-header">
        <img class="options-logo" :src="LOGO_URL" width="32" height="32" alt="" />
        <div class="options-brand">
          <h1 class="options-title">{{ t('appName') }}</h1>
          <span class="options-subtitle">{{ t('brandSubtitle') }}</span>
          <span v-if="version" class="options-version" data-test="version">v{{ version }}</span>
        </div>
      </header>

      <nav v-for="menu in navigation" :key="menu.key" class="options-nav" :aria-label="t(menu.key)">
        <div class="options-nav-group">
          <span v-if="menu.key === 'navGroupAdvanced'" class="options-nav-group-title">{{ t(menu.key) }}</span>
          <a
            v-for="link in menu.links"
            :key="link.target"
            :href="`#${link.target}`"
            :aria-current="currentNav === link.target ? 'page' : undefined"
            :data-test="`nav-${link.target}`"
            @click="scrollToSection(link.target, $event)"
          >
            {{ t(link.key) }}
          </a>
        </div>
      </nav>
    </aside>

    <main class="options-main">
      <div v-if="noticeKey && !noticeDismissed" class="section wt-page-notice" role="alert" data-test="wt-page-notice">
        <span>{{ t(noticeKey) }}</span>
        <UiButton size="sm" data-test="wt-notice-dismiss" @click="noticeDismissed = true">{{
          t('wtNoticeDismiss')
        }}</UiButton>
      </div>
      <DictionarySection
        v-if="translationSupported && dictionaryMounted"
        v-show="dictionaryActive"
        :active="dictionaryActive"
      />
      <TranslationSection
        v-if="translationSupported"
        v-show="showTranslation"
        ref="translationSection"
        :view="translationView"
        @config-loaded="savedConfig = $event"
      />
      <ToolsSection
        v-if="translationSupported && toolsView"
        :view="toolsView"
        :current-config="savedConfig"
        @saved="translationSection?.refreshSavedSettings()"
        @configure-profile="configureProfile"
      />
      <div
        v-show="currentNav === 'github-title'"
        id="github-title"
        class="wt-github-group"
        role="region"
        :aria-label="t('navGithub')"
      >
        <div class="section wt-github-preferences">
          <h2 id="github-preferences-title" class="section-title">{{ t('navGithub') }}</h2>
          <GeneralSection />
          <LanguageSection v-if="!translationSupported || currentNav === 'github-title'" />
        </div>
        <ExcludedPathsSection />
        <CustomEntriesSection />
      </div>
      <AppearanceSection v-if="translationSupported" v-show="currentNav === 'appearance-title'">
        <LanguageSection v-if="currentNav !== 'github-title'" />
      </AppearanceSection>
      <LearningSection v-if="translationSupported && currentNav === 'wt-learning-title'" />
      <section v-show="currentNav === 'about-title'" class="section" aria-labelledby="about-title">
        <h2 id="about-title" class="section-title">{{ t('about') }}</h2>
        <dl class="pairs">
          <dt>{{ t('githubRepository') }}</dt>
          <dd>
            <a class="link" :href="REPOSITORY_URL" target="_blank" rel="noreferrer" data-test="repository">
              {{ REPOSITORY_LABEL }}
            </a>
          </dd>
        </dl>
      </section>
    </main>

    <ToastHost />
  </div>
</template>

<script setup lang="ts">
import ToastHost from '../../components/ToastHost.vue'
import UiButton from '../../components/ui/UiButton.vue'
import { useI18n, useUiPreferencesSync } from '../../components/ui-preferences'
import { getExtensionVersion, isFirefoxBuild, REPOSITORY_URL } from '../../shared/extension'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import ModelAppearanceSection from './AppearanceSection.vue'
import CustomEntriesSection from './CustomEntriesSection.vue'
import type { MessageKey } from '../../i18n'
import type { ModelProfile, TranslationConfig } from '../../translation/config'
import ModelDictionarySection from './DictionarySection.vue'
import ExcludedPathsSection from './ExcludedPathsSection.vue'
import GeneralSection from '../popup/GeneralSection.vue'
import LanguageSection from '../popup/LanguageSection.vue'
import ModelLearningSection from './LearningSection.vue'
import ModelToolsSection from './ToolsSection.vue'
import ModelTranslationSection from './TranslationSection.vue'

const translationSupported = import.meta.env.BROWSER !== 'firefox' && !isFirefoxBuild()
const AppearanceSection = import.meta.env.BROWSER === 'firefox' ? undefined : ModelAppearanceSection
const DictionarySection = import.meta.env.BROWSER === 'firefox' ? undefined : ModelDictionarySection
const LearningSection = import.meta.env.BROWSER === 'firefox' ? undefined : ModelLearningSection
const ToolsSection = import.meta.env.BROWSER === 'firefox' ? undefined : ModelToolsSection
const TranslationSection = import.meta.env.BROWSER === 'firefox' ? undefined : ModelTranslationSection
const translationSection = ref<InstanceType<typeof ModelTranslationSection>>()
const savedConfig = shallowRef<TranslationConfig>()

/** 扩展图标（public/ 下的文件）。用绑定而非静态属性：模板里静态的绝对路径会被编译成模块导入 */
const LOGO_URL = '/icon/96.png'
/** 显示的存储库地址：省略协议 */
const REPOSITORY_LABEL = REPOSITORY_URL.replace(/^https:\/\//, '')

useUiPreferencesSync()
const { t } = useI18n()
const version = getExtensionVersion()

type NavLink = { target: string; key: MessageKey }
const taskLinks: NavLink[] = translationSupported
  ? [
      { target: 'appearance-title', key: 'optFlowAppearance' },
      { target: 'wt-general-title', key: 'optFlowWeb' },
      { target: 'wt-video-title', key: 'optFlowVideo' },
      { target: 'wt-learning-title', key: 'wtLearnSection' },
      { target: 'wt-title', key: 'optFlowProfiles' },
      { target: 'wt-dictionary-title', key: 'optFlowDictionary' },
    ]
  : []
const advancedLinks: NavLink[] = [
  ...(translationSupported ? [{ target: 'wt-tools-title', key: 'navTools' } as const] : []),
  { target: 'github-title', key: 'navGithub' },
  { target: 'about-title', key: 'navAbout' },
]
const navigation: { key: MessageKey; links: NavLink[] }[] = translationSupported
  ? [
      { key: 'navSections', links: taskLinks },
      { key: 'navGroupAdvanced', links: advancedLinks },
    ]
  : [{ key: 'navSections', links: advancedLinks }]
const navLinks = [...taskLinks, ...advancedLinks]
const defaultNav = translationSupported ? 'wt-general-title' : 'github-title'

function resolveNav(hash: string): string {
  const raw = hash.replace(/^#/, '')
  const target = raw === 'wt-site-settings-title' ? 'wt-dictionary-title' : raw
  return navLinks.some((link) => link.target === target) ? target : defaultNav
}

const currentNav = ref(resolveNav(window.location.hash))
const dictionaryActive = computed(() => currentNav.value === 'wt-dictionary-title')
const dictionaryMounted = ref(dictionaryActive.value)
watch(
  dictionaryActive,
  (active) => {
    if (active) dictionaryMounted.value = true
  },
  { flush: 'sync' },
)
const showTranslation = computed(() =>
  ['wt-general-title', 'wt-video-title', 'wt-title', 'wt-dictionary-title'].includes(currentNav.value),
)
const translationView = computed<'general' | 'video' | 'model' | 'sites'>(() => {
  switch (currentNav.value) {
    case 'wt-title':
      return 'model'
    case 'wt-video-title':
      return 'video'
    case 'wt-dictionary-title':
      return 'sites'
    default:
      return 'general'
  }
})
const toolsView = computed<'style' | 'profiles' | 'glossary' | 'all' | undefined>(() => {
  switch (currentNav.value) {
    case 'wt-general-title':
      return 'style'
    case 'wt-title':
      return 'profiles'
    case 'wt-dictionary-title':
      return 'glossary'
    case 'wt-tools-title':
      return 'all'
    default:
      return undefined
  }
})
const notice = new URLSearchParams(window.location.search).get('notice')
const noticeKey: MessageKey | undefined =
  notice === 'disabled' ? 'wtPageDisabled' : notice === 'page-unavailable' ? 'wtPageUnavailable' : undefined
const noticeDismissed = ref(false)

async function focusSection(target: string): Promise<void> {
  await nextTick()
  if (target !== currentNav.value) return
  const focusId =
    target === 'wt-dictionary-title' && window.location.hash === '#wt-site-settings-title'
      ? 'wt-site-settings-title'
      : target
  const element = document.getElementById(focusId)
  if (!(element instanceof HTMLElement)) return
  element.setAttribute('tabindex', '-1')
  if (document.activeElement !== element) element.focus({ preventScroll: true })
  element.scrollIntoView?.({ behavior: 'auto', block: 'start' })
}

function scrollToSection(target: string, event: Event): void {
  event.preventDefault()
  currentNav.value = resolveNav(`#${target}`)
  window.location.hash = currentNav.value
  void focusSection(currentNav.value)
}

function onHashChange(): void {
  currentNav.value = resolveNav(window.location.hash)
  void focusSection(currentNav.value)
}

async function configureProfile(profile: ModelProfile): Promise<void> {
  currentNav.value = 'wt-title'
  window.location.hash = currentNav.value
  await focusSection(currentNav.value)
  translationSection.value?.prepareProfile(profile)
}

onMounted(() => {
  window.addEventListener('hashchange', onHashChange)
  void focusSection(currentNav.value)
})
onBeforeUnmount(() => window.removeEventListener('hashchange', onHashChange))
</script>

<style scoped>
.wt-github-preferences {
  display: grid;
  gap: 16px;
}

.options {
  display: grid;
  gap: 24px;
  max-width: 1120px;
  margin: 0 auto;
  padding: 32px 24px 48px;
}

.options-main {
  min-width: 0;
}

.options-side {
  min-width: 0;
}

@media (min-width: 900px) {
  html:root .options {
    grid-template-columns: 220px minmax(0, 1fr);
    gap: 24px;
    align-items: start;
    max-width: 1120px;
    padding: 32px 24px 48px;
  }

  html:root .options .options-side {
    position: sticky;
    top: 24px;
    display: flex;
    flex-direction: column;
    flex-wrap: nowrap;
    align-items: stretch;
    justify-content: flex-start;
    gap: 16px;
    max-height: calc(100dvh - 48px);
    overflow-y: auto;
  }

  html:root .options .options-nav {
    display: grid;
    gap: 4px;
    margin: 0;
  }

  html:root .options .options-nav a {
    position: relative;
    min-width: 0;
    white-space: normal;
    overflow-wrap: anywhere;
  }

  html:root:not([data-style]) .options .options-nav a {
    border-radius: 8px;
  }

  html:root:not([data-style]) .options .options-nav a::before {
    content: '';
    position: absolute;
    inset-block: 6px;
    inset-inline-start: 0;
    width: 3px;
    border-radius: 999px;
    background: var(--gcn-accent);
    transform: scaleY(0);
    opacity: 0;
  }

  html:root:not([data-style]) .options .options-nav a[aria-current='page']::before {
    transform: scaleY(1);
    opacity: 1;
  }

  @media (prefers-reduced-motion: no-preference) {
    html:root:not([data-style]) .options .options-nav a::before {
      transition:
        transform var(--gcn-duration-base) var(--gcn-ease-out),
        opacity var(--gcn-duration-fast) var(--gcn-ease-out);
    }
  }

  html:root .options .options-title {
    font-size: 20px;
  }

  html:root .options .options-nav-group {
    display: grid;
    gap: 4px;
  }

  html:root .options .options-nav-group-title {
    padding: 0 12px;
  }
}

@media (max-width: 899.98px) {
  html:root .options {
    padding: 16px;
  }
}

html:root .options-main > .section,
html:root .options-main > .wt-github-group > .section,
html:root .options-main > .wt-tools-group > :deep(.section) {
  padding: 20px 24px;
  background: var(--gcn-surface);
  border: 1px solid var(--gcn-surface-border);
  border-radius: var(--gcn-radius-panel);
  box-shadow: var(--gcn-surface-shadow);
}

@media (max-width: 599.98px) {
  html:root .options-main > .section,
  html:root .options-main > .wt-github-group > .section,
  html:root .options-main > .wt-tools-group > :deep(.section) {
    padding: 16px;
  }
}

.options :deep(.ui-hint) {
  font-size: 13px;
}

.options-header {
  display: flex;
  align-items: center;
  gap: 12px;
  padding-bottom: 24px;
  margin-bottom: 8px;
}

/* 图标自带深色底：描一圈细边，深色背景上也能看出轮廓 */
.options-logo {
  flex: none;
  border-radius: 7px;
  box-shadow: 0 0 0 1px var(--gcn-border-muted);
}

/* 名称与版本号按文字基线对齐；窄屏时版本号换到下一行 */
.options-brand {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  column-gap: 8px;
  min-width: 0;
}

.options-title {
  font-size: 20px;
  font-weight: 600;
}

.options-version {
  font-size: 14px;
  font-variant-numeric: tabular-nums;
  color: var(--gcn-fg-muted);
  white-space: nowrap;
}

.options-main {
  display: grid;
  gap: 28px;
}

.wt-github-group {
  display: grid;
  gap: 28px;
}

.wt-page-notice {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  font-size: 13px;
  line-height: 1.6;
}

.wt-page-notice > span {
  min-width: 0;
  overflow-wrap: anywhere;
}

/* 窄屏时值换到名称下方 */
.pairs {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 16px;
  margin: 0;
  padding: 14px 16px;
  background: var(--gcn-bg-muted);
  border: 1px solid var(--gcn-border-muted);
  border-radius: var(--gcn-radius-lg);
}

.pairs dt {
  font-weight: 500;
}

.pairs dd {
  min-width: 0;
  margin: 0;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

.link {
  color: var(--gcn-accent);
  text-decoration: none;
}

.link:hover {
  text-decoration: underline;
  text-underline-offset: 0.2em;
}

.options-subtitle {
  font-size: 11px;
  letter-spacing: 0.12em;
  color: var(--gcn-eyebrow);
  text-transform: uppercase;
}

/* 分区导航：经典风格为胶囊标签；cyber/glass 在 styles/*.css 中覆盖颜色与排布 */
.options-nav {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  margin: 0;
}

.options-nav-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.options-nav-group-title {
  font-size: 11px;
  font-weight: 600;
  color: var(--gcn-fg-muted);
}

.options-nav a {
  padding: 6px 12px;
  border-radius: 999px;
  border: 1px solid var(--gcn-border);
  color: var(--gcn-fg);
  text-decoration: none;
}

.options-nav a[aria-current='page'] {
  color: var(--gcn-fg);
  background: var(--gcn-selection);
  font-weight: 600;
}

html:root[data-theme='dark']:not([data-style]) .options-nav a[aria-current='page'] {
  color: #f0f6fc;
  background: #1b2c47;
  border-color: #315a99;
}

@media (prefers-color-scheme: dark) {
  html:root:not([data-theme]):not([data-style]) .options-nav a[aria-current='page'] {
    color: #f0f6fc;
    background: #1b2c47;
    border-color: #315a99;
  }
}

@media (forced-colors: active) {
  html:root .options-nav a[aria-current='page'] {
    color: HighlightText;
    background: Highlight;
    border-color: Highlight;
  }
}
</style>
