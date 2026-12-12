<template>
  <main class="popup" :class="{ 'is-loading': !settingsReady }">
    <header class="popup-header">
      <img class="popup-logo" :src="LOGO_URL" width="24" height="24" alt="" />
      <div class="popup-brand">
        <h1 class="popup-title">{{ t('appName') }}</h1>
        <span v-if="version" class="popup-version" data-test="version">v{{ version }}</span>
      </div>
      <div class="popup-header-actions">
        <UiButton
          v-if="settings.uiStyle !== 'cyber' && (settingsReady || !initialCyber)"
          variant="invisible"
          size="sm"
          icon
          :aria-label="themeLabel"
          :title="themeLabel"
          :disabled="!settingsReady"
          data-test="theme-toggle"
          @click="cycleTheme"
        >
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" class="popup-icon">
            <template v-if="settings.theme === 'light'">
              <circle cx="8" cy="8" r="3" fill="none" stroke="currentColor" stroke-width="1.5" />
              <path
                d="M8 1v1.5M8 13.5V15M1 8h1.5M13.5 8H15M3.05 3.05l1.06 1.06M11.89 11.89l1.06 1.06M3.05 12.95l1.06-1.06M11.89 4.11l1.06-1.06"
                stroke="currentColor"
                stroke-width="1.5"
                stroke-linecap="round"
              />
            </template>
            <path
              v-else-if="settings.theme === 'dark'"
              d="M13.5 9.6A5.75 5.75 0 0 1 6.4 2.5a5.75 5.75 0 1 0 7.1 7.1Z"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linejoin="round"
            />
            <template v-else>
              <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.5" />
              <path d="M8 2a6 6 0 0 0 0 12Z" fill="currentColor" />
            </template>
          </svg>
        </UiButton>
        <UiSwitch
          class="popup-enable"
          :label="t('enable')"
          :checked="settings.enabled"
          :disabled="!settingsReady"
          @change="setEnabled"
        />
      </div>
    </header>

    <section
      v-if="translationSupported && media"
      class="popup-section popup-card media-primary"
      :data-scene="media.scene"
      aria-labelledby="popup-media-title"
    >
      <h2 id="popup-media-title" class="ui-subtitle">
        {{
          t(
            media.scene === 'meeting'
              ? 'popupSceneMeeting'
              : media.scene === 'live'
                ? 'popupSceneLive'
                : 'popupSceneVod',
          )
        }}
      </h2>
      <VideoControls
        :key="[media.scene, media.tabId, media.url, media.documentId].join('|')"
        :media="media"
        :refresh-scene="sceneReader?.refresh"
        :master-enabled="settingsReady && settings.enabled"
      />
    </section>
    <PageStatusCard
      v-else-if="translationSupported"
      class="popup-section"
      :scene="sceneReady ? pageScene : undefined"
      :data-scene="sceneReady ? pageScene : undefined"
      :inert="!sceneReady"
      :aria-busy="!sceneReady"
    >
      <DictionaryStatus
        v-if="sceneReady && primaryDictionary"
        :github-state="state"
        :github-page="true"
        :dict-enabled="false"
        @authorize="authorize"
        @reload="reloadTab"
      >
        <UiButton
          v-if="pageScene === 'github'"
          size="sm"
          data-test="wt-open-github-settings"
          @click="openOptionsAt('#github-title')"
          >{{ t('navGithub') }}</UiButton
        >
      </DictionaryStatus>
    </PageStatusCard>
    <VideoControls
      v-if="sceneReady && audible && !media"
      class="popup-section"
      :master-enabled="settingsReady && settings.enabled"
    />

    <section v-if="sceneReady && !media" class="popup-text-entry">
      <UiButton size="sm" data-test="wt-open-translate" @click="openTranslateWindow">{{ t('textTranslate') }}</UiButton>
      <p class="ui-hint">{{ t('textTranslateEntryHint') }}</p>
    </section>

    <TranslationControls
      v-if="translationSupported"
      class="popup-section"
      :github-state="state"
      :github-page="pageScene === 'github'"
      :primary-dictionary="primaryDictionary"
      :primary-audio="!sceneReady || !!media || audible"
      @authorize="authorize"
      @reload="reloadTab"
    >
      <template v-if="!media" #before-more>
        <TranslationLanguages />
      </template>
      <template v-if="media">
        <TranslationLanguages class="popup-section" />
        <PageStatusCard class="popup-section" />
        <UiButton size="sm" data-test="wt-open-translate" @click="openTranslateWindow">{{
          t('textTranslate')
        }}</UiButton>
      </template>
    </TranslationControls>
    <section
      v-else-if="!translationSupported"
      class="popup-section github-state"
      data-scene="github"
      data-github-dictionary
      :aria-label="t('wtGithubDictionary')"
    >
      <span>{{ t('wtGithubDictionary') }}</span>
      <UiBadge
        dot
        live
        data-github-status
        :tone="
          state === 'translated'
            ? 'success'
            : state === 'unauthorized'
              ? 'danger'
              : state === 'not-ready'
                ? 'attention'
                : 'neutral'
        "
        data-test="state"
        >{{ t(PAGE_STATE_MESSAGE[state]) }}</UiBadge
      >
      <UiButton v-if="state === 'not-ready'" size="sm" data-github-action="reload" @click="reloadTab">{{
        t('reload')
      }}</UiButton>
      <UiButton
        v-if="state === 'unauthorized'"
        variant="primary"
        size="sm"
        data-github-action="authorize"
        @click="authorize"
        >{{ t('authorize') }}</UiButton
      >
      <p class="ui-hint">{{ t('wtOfflineHint') }}</p>
    </section>

    <footer class="popup-footer">
      <template v-if="translationSupported">
        <UiButton
          variant="invisible"
          size="sm"
          data-test="wt-open-site-settings"
          @click="openOptionsAt('#wt-site-settings-title')"
        >
          {{ t('wtOpenSiteSettings') }}
        </UiButton>
        <UiButton variant="invisible" size="sm" data-test="wt-open-model-settings" @click="openOptionsAt('#wt-title')">
          {{ t('wtOpenModelSettings') }}
        </UiButton>
      </template>
      <UiButton
        class="popup-end"
        variant="invisible"
        size="sm"
        icon
        :aria-label="t('wtSettings')"
        :title="t('wtSettings')"
        data-test="settings"
        @click="openOptions"
      >
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" class="popup-icon">
          <path
            fill="currentColor"
            fill-rule="evenodd"
            d="M10.2 2.4h3.6l.45 2.05a7.8 7.8 0 0 1 1.72.99l1.9-.78 1.8 3.12-1.45 1.5c.08.55.08 1.12 0 1.67l1.45 1.5-1.8 3.12-1.9-.78a7.8 7.8 0 0 1-1.72.99l-.45 2.05h-3.6l-.45-2.05a7.8 7.8 0 0 1-1.72-.99l-1.9.78-1.8-3.12 1.45-1.5a7.6 7.6 0 0 1 0-1.67l-1.45-1.5 1.8-3.12 1.9.78a7.8 7.8 0 0 1 1.72-.99L10.2 2.4ZM12 8.2a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6Zm0 2a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6Z"
          />
        </svg>
      </UiButton>
    </footer>

    <ToastHost />
  </main>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent } from 'vue'
import ToastHost from '../../components/ToastHost.vue'
import UiButton from '../../components/ui/UiButton.vue'
import UiBadge from '../../components/ui/UiBadge.vue'
import UiSwitch from '../../components/ui/UiSwitch.vue'
import { THEME_MESSAGE, useI18n, useUiPreferencesSync } from '../../components/ui-preferences'
import { isFirefoxBuild } from '../../shared/extension'
import DictionaryStatus from './DictionaryStatus.vue'
import { usePopupScene } from './video-popup-scene'
import ModelPageStatusCard from './PageStatusCard.vue'
import ModelTranslationControls from './TranslationControls.vue'
import ModelTranslationLanguages from './TranslationLanguages.vue'
import { PAGE_STATE_MESSAGE, usePopup } from './usePopup'
import { provideTranslationControls } from './useTranslationControls'

const translationSupported = import.meta.env.BROWSER !== 'firefox' && !isFirefoxBuild()
const PageStatusCard = import.meta.env.BROWSER === 'firefox' ? undefined : ModelPageStatusCard
const TranslationControls = import.meta.env.BROWSER === 'firefox' ? undefined : ModelTranslationControls
const TranslationLanguages = import.meta.env.BROWSER === 'firefox' ? undefined : ModelTranslationLanguages
const VideoControls =
  import.meta.env.BROWSER === 'firefox'
    ? undefined
    : defineAsyncComponent(() => import('../../components/video-controls.vue'))
const initialCyber = typeof document !== 'undefined' && document.documentElement.dataset.style === 'cyber'

/** 扩展图标（public/ 下的文件）。用绑定而非静态属性：模板里静态的绝对路径会被编译成模块导入 */
const LOGO_URL = '/icon/48.png'

useUiPreferencesSync()
const { t } = useI18n()
const translation =
  import.meta.env.BROWSER === 'firefox' || !translationSupported ? undefined : provideTranslationControls()
const sceneReader = import.meta.env.BROWSER === 'firefox' || !translationSupported ? undefined : usePopupScene()

const { version, settings, settingsReady, tab, state, setEnabled, cycleTheme, authorize, reloadTab, openOptions } =
  usePopup()

const sceneReady = computed(() => sceneReader?.ready.value === true)
const media = computed(() => {
  const value = sceneReader?.current.value
  return value && (value.scene === 'vod' || value.scene === 'live' || value.scene === 'meeting') ? value : undefined
})
const pageScene = computed(() => {
  const detected = sceneReader?.current.value
  if (detected?.scene === 'github') return 'github'
  if (detected?.url) return 'article'
  return tab.value ? 'github' : 'article'
})
const primaryDictionary = computed(
  () =>
    !media.value &&
    (pageScene.value === 'github' || (!sceneReader?.current.value?.url && state.value === 'unauthorized')),
)
const audible = computed(() => translation?.audible.value === true)
const themeLabel = computed(() => t('appearanceCurrent', { mode: t(THEME_MESSAGE[settings.value.theme]) }))

function openOptionsAt(hash: string): void {
  void translation?.openOptionsAt(hash)
}

function openTranslateWindow(): void {
  void translation?.openTranslateWindow()
}
</script>

<style scoped>
.github-state {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.github-state .ui-hint {
  flex-basis: 100%;
}
.media-primary {
  background: var(--gcn-card-bg);
  border: 1px solid var(--gcn-card-border);
  border-radius: var(--gcn-card-radius);
}
.popup {
  overflow-wrap: anywhere;
}
.popup :deep(.ui-button:not(.ui-button-icon)) {
  min-width: 0;
  max-width: 100%;
  height: auto;
  min-height: var(--gcn-control-sm);
  white-space: normal;
}
/*
 * 宽度：中文界面下语言标签（4 字）与下拉（最小 180px）同一行，英文界面下拉换到标签下方。
 * Chromium 根据文档固有宽度调整工具栏。展开后超过 600px 的内容在面板内滚动，
 * 以免浏览器把新增滚动条算入弹窗宽度，导致外框跳动。
 */
:global(html[data-toolbar-popup]) {
  width: 360px;
}
.popup {
  width: 360px;
  min-width: 100%;
  max-width: 100%;
  max-height: 600px;
  overflow-y: auto;
}

@media (pointer: fine) {
  .popup {
    --gcn-control-sm: 28px;
    --gcn-control-md: 32px;
  }
}

/* 设置读取前显示的是默认值，避免开关从默认状态动画切换 */
.popup.is-loading :deep(*) {
  transition: none !important;
}

/* 右侧是图标按钮：内边距小一些，图标与下方开关的右缘对齐 */
.popup-header {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 8px 14px;
  background: var(--gcn-bg-muted);
  border-bottom: 1px solid var(--gcn-border-muted);
}

.popup-header-actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

/* 图标自带深色底：描一圈细边，深色背景上也能看出轮廓 */
.popup-logo {
  flex: none;
  border-radius: 6px;
  box-shadow: 0 0 0 1px var(--gcn-border-muted);
}

/* 名称与版本号按文字基线对齐 */
.popup-brand {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}

.popup-title {
  font-size: 14px;
  font-weight: 600;
  line-height: 20px;
}

.popup-version {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--gcn-fg-muted);
  white-space: nowrap;
}

/* 排在一行的末尾（底部的设置齿轮） */
.popup-end {
  margin-left: auto;
}

.popup-icon {
  display: block;
}

/* 也用于常规、语言两个分区组件的根元素（模板中以 class 传入） */
.popup-section {
  display: grid;
  gap: 8px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--gcn-border-muted);
}

.popup-section.popup-card {
  margin: 10px 12px 0;
  padding: 10px 12px;
  border-bottom: 0;
}

.popup-text-entry {
  display: grid;
  gap: 4px;
  padding: 8px 14px 0;
}

.popup-text-entry .ui-button {
  width: 100%;
}

/* 总开关：标签给读屏，视觉上只留大号开关 */
.popup-enable {
  position: relative;
  flex: none;
  gap: 0;
  min-height: 24px;
  font-weight: 600;
}

.popup-enable :deep(.ui-switch-label) {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
  border: 0;
}

.popup-enable :deep(.ui-switch-track) {
  --gcn-switch-shift: 20px;
  width: 44px;
  height: 24px;
  border-radius: 12px;
}

.popup-enable :deep(.ui-switch-knob) {
  width: 20px;
  height: 20px;
}

/* 右侧同顶部：图标与上方开关的右缘对齐 */
.popup-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 8px 12px 8px 14px;
  background: var(--gcn-bg-muted);
}
</style>
