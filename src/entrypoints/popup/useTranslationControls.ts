import {
  computed,
  inject,
  onMounted,
  onUnmounted,
  provide,
  ref,
  shallowRef,
  type ComputedRef,
  type InjectionKey,
  type Ref,
} from 'vue'
import { browser } from 'wxt/browser'
import { createToastSource } from '../../components/toast'
import type { UiBadgeTone } from '../../components/ui/types'
import type { MessageKey } from '../../i18n'
import { getSettings, watchSettings } from '../../shared/settings'
import { sendTranslationMessage } from '../../translation/client'
import {
  hostPermissionPattern,
  normalizeOrigin,
  watchTranslationConfig,
  type TranslationConfig,
} from '../../translation/config'
import {
  isContentTranslationReply,
  type ContentTranslationMessage,
  type PageAction,
  type PageTranslationProgress,
  type PageTranslationStatus,
  type TranslationConfigPatch,
} from '../../translation/messages'
import { documentFormOfBrowserUrl } from '../../translation/page-lifecycle'
import { isExcludedSite, normalizeExcludedHost, pageModelPolicy } from '../../translation/page-policy'
import { isSiteScopeAllowed } from '../../translation/site-scope'
import { openTextTranslationWindow } from '../../translation/text-window'
import { STATUS_POLL_MS } from './usePopup'

export type WtState =
  | 'loading'
  | 'unsupported'
  | 'not-configured'
  | 'on'
  | 'page'
  | 'off'
  | 'paused'
  | 'capped'
  | 'restored'
  | 'error'
  | 'fixed'
  | 'master-off'
  | 'inactive'
  | 'out-of-scope'

export const WT_STATE_MESSAGE: Readonly<Record<WtState, MessageKey>> = {
  loading: 'stateLoading',
  unsupported: 'wtUnsupportedPage',
  'not-configured': 'wtNotConfigured',
  on: 'wtAutoOn',
  page: 'wtPageOn',
  off: 'wtAutoOff',
  paused: 'wtAutoPaused',
  capped: 'wtAutoCapped',
  restored: 'wtRestored',
  error: 'wtAutoError',
  fixed: 'wtStateFixed',
  'master-off': 'wtMasterOff',
  inactive: 'wtAutoInactive',
  'out-of-scope': 'wtScopeBlocked',
}

const WT_STATE_TONE: Partial<Record<WtState, UiBadgeTone>> = {
  on: 'success',
  page: 'success',
  fixed: 'success',
  paused: 'attention',
  capped: 'attention',
  'not-configured': 'attention',
  inactive: 'attention',
  error: 'danger',
  'master-off': 'danger',
}
export const wtStateTone = (state: WtState): UiBadgeTone => WT_STATE_TONE[state] ?? 'neutral'

interface ActiveTab {
  readonly id: number
  readonly origin: string
  readonly url: string
  readonly audible: boolean
}
export interface UseTranslationControls {
  readonly supported: ComputedRef<boolean>
  readonly origin: ComputedRef<string>
  readonly host: ComputedRef<string>
  readonly audible: ComputedRef<boolean>
  readonly state: ComputedRef<WtState>
  readonly autoEnabled: ComputedRef<boolean>
  readonly canTranslate: ComputedRef<boolean>
  readonly floatingEnabled: ComputedRef<boolean>
  readonly autoInteractionEnabled: ComputedRef<boolean>
  readonly inputTranslationEnabled: ComputedRef<boolean>
  readonly configurationReady: ComputedRef<boolean>
  readonly masterEnabled: ComputedRef<boolean>
  readonly modelConfigured: ComputedRef<boolean>
  readonly modelName: ComputedRef<string>
  readonly dictEnabled: ComputedRef<boolean>
  readonly sensitive: ComputedRef<boolean>
  readonly siteExcluded: ComputedRef<boolean>
  readonly outOfScope: ComputedRef<boolean>
  readonly pageError: Readonly<Ref<string>>
  readonly canRestore: ComputedRef<boolean>
  readonly canRestoreFixed: ComputedRef<boolean>
  readonly canResume: ComputedRef<boolean>
  readonly failedCount: ComputedRef<number>
  readonly canRetryFailed: ComputedRef<boolean>
  readonly progress: ComputedRef<PageTranslationProgress | undefined>
  readonly autoError: Readonly<Ref<MessageKey | ''>>
  readonly busy: Readonly<Ref<boolean>>
  bilingualMode: ComputedRef<boolean>
  translatePage(): Promise<void>
  setFloating(enabled: boolean): Promise<void>
  setAutoInteraction(enabled: boolean): Promise<void>
  setBilingualMode(enabled: boolean): Promise<void>
  setAuto(enabled: boolean): Promise<void>
  setInputTranslation(enabled: boolean): Promise<void>
  restore(): Promise<void>
  resume(): Promise<void>
  retryFailed(): Promise<void>
  excludeSite(excluded: boolean): Promise<void>
  openSettings(): Promise<void>
  openOptionsAt(hash: string): Promise<void>
  openTranslateWindow(): Promise<void>
}

const MAX_URL_LEN = 65536
async function queryActiveTab(): Promise<ActiveTab | undefined> {
  try {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true })
    if (
      tab?.id === undefined ||
      !Number.isSafeInteger(tab.id) ||
      tab.id < 0 ||
      tab.incognito === true ||
      typeof tab.url !== 'string' ||
      tab.url.length > MAX_URL_LEN
    )
      return undefined
    const url = documentFormOfBrowserUrl(tab.url)
    if (!url || url.length > 8192) return undefined
    const origin = normalizeOrigin(url)
    return origin ? { id: tab.id, origin, url, audible: tab.audible === true } : undefined
  } catch {
    return undefined
  }
}

async function queryStatus(tabId: number): Promise<PageTranslationStatus | undefined> {
  const message: ContentTranslationMessage = { type: 'wt:status' }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const reply: unknown = await Promise.race([
      Promise.resolve().then(() => browser.tabs.sendMessage(tabId, message, { frameId: 0 })),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), 1500)
      }),
    ])
    if (isContentTranslationReply(reply, message) && reply.ok) return reply.status
  } catch {
    void 0
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
  return undefined
}

export function useTranslationControls(): UseTranslationControls {
  const tab = shallowRef<ActiveTab>(),
    status = shallowRef<PageTranslationStatus>(),
    config = shallowRef<TranslationConfig>()
  const masterEnabled = ref(false),
    autoError = ref<MessageKey | ''>(''),
    busy = ref(false),
    loaded = ref(false),
    pageError = ref('')
  let disposed = false,
    loadEpoch = 0,
    committedEpoch = 0,
    statusSeq = 0,
    appliedSeq = 0,
    pollTimer: ReturnType<typeof setInterval> | undefined,
    polling = false
  const toast = createToastSource()
  const applyStatus = (seq: number, next: PageTranslationStatus | undefined) => {
    if (seq >= appliedSeq) {
      appliedSeq = seq
      status.value = next
    }
  }

  const supported = computed(() => loaded.value && tab.value !== undefined)
  const origin = computed(() => tab.value?.origin ?? '')
  const host = computed(() => {
    try {
      return tab.value ? new URL(tab.value.url).hostname : ''
    } catch {
      return ''
    }
  })
  const autoEnabled = computed(
    () => tab.value !== undefined && (config.value?.autoOrigins ?? []).includes(origin.value),
  )
  const outOfScope = computed(
    () => !!config.value && !!tab.value && !isSiteScopeAllowed(tab.value.origin, config.value),
  )
  const configurationReady = computed(() => loaded.value && config.value !== undefined)
  const masterOn = computed(() => masterEnabled.value)
  const modelConfigured = computed(() => !!config.value?.baseUrl && !!config.value?.model)
  const bilingualMode = computed(() => config.value?.displayMode === 'bilingual')
  const modelName = computed(() => config.value?.model.trim() ?? '')
  const dictEnabled = computed(() => status.value?.fixed === true)
  const policy = computed(() => (tab.value ? pageModelPolicy(tab.value.url) : 'normal'))
  const sensitive = computed(() => policy.value === 'selection-only')
  const manualSettings = computed(() => policy.value === 'manual-settings')
  const siteExcluded = computed(
    () => !!tab.value && !!config.value?.excludedHosts && isExcludedSite(tab.value.url, config.value.excludedHosts),
  )
  const floatingEnabled = computed(() => config.value?.floatingButtonEnabled === true)
  const autoInteractionEnabled = computed(() => config.value?.autoInteractionEnabled !== false)
  const inputTranslationEnabled = computed(() => config.value?.inputTranslationEnabled === true)
  const canTranslate = computed(
    () => supported.value && masterEnabled.value && configurationReady.value && !outOfScope.value,
  )
  const canRestore = computed(
    () =>
      masterEnabled.value &&
      !outOfScope.value &&
      status.value?.supported === true &&
      status.value.restored !== true &&
      ((!manualSettings.value && status.value.fixed) ||
        status.value.auto ||
        status.value.paused ||
        status.value.capped),
  )
  const canRestoreFixed = computed(
    () =>
      manualSettings.value &&
      !canRestore.value &&
      masterEnabled.value &&
      !outOfScope.value &&
      status.value?.supported === true &&
      status.value.fixed,
  )
  const canResume = computed(
    () =>
      masterEnabled.value &&
      !outOfScope.value &&
      status.value?.supported === true &&
      (!status.value.capped || status.value.budgetCapped === true) &&
      (status.value.paused || status.value.budgetCapped === true),
  )
  const failedCount = computed(() => (masterEnabled.value ? (status.value?.failed ?? 0) : 0))
  const canRetryFailed = computed(() => failedCount.value > 0 && status.value?.auto === true && !outOfScope.value)
  const progress = computed<PageTranslationProgress | undefined>(() => {
    const p = status.value,
      v = p?.progress
    if (!masterEnabled.value || outOfScope.value || sensitive.value || !v || !(p.auto || p.paused || p.capped))
      return undefined
    return v.spent > 0 || v.translated > 0 || v.queued > 0 || (v.layoutSkipped ?? 0) > 0 || (v.redrawSkipped ?? 0) > 0
      ? v
      : undefined
  })
  const state = computed<WtState>(() => {
    if (!loaded.value) return 'loading'
    if (!tab.value) return 'unsupported'
    if (!masterEnabled.value) return 'master-off'
    if (outOfScope.value) return 'out-of-scope'
    const p = status.value
    if (p && p.error !== '') return 'error'
    if (p?.restored === true) return 'restored'
    if (p?.capped) return 'capped'
    if (p?.paused) return 'paused'
    const ok = !!config.value?.baseUrl && !!config.value?.model
    if (p?.auto && (!autoEnabled.value || manualSettings.value)) return ok ? 'page' : 'not-configured'
    if (autoEnabled.value && !manualSettings.value)
      return !ok ? 'not-configured' : p?.supported && p.auto ? 'on' : 'inactive'
    return p?.fixed ? 'fixed' : 'off'
  })

  async function load(): Promise<void> {
    const epoch = ++loadEpoch
    const [active, reply, settings] = await Promise.all([
      queryActiveTab(),
      sendTranslationMessage({ type: 'wt:get-config' }),
      getSettings().catch(() => undefined),
    ])
    if (disposed || epoch !== loadEpoch) return
    const seq = ++statusSeq,
      nextStatus = active ? await queryStatus(active.id) : undefined
    if (disposed || epoch !== loadEpoch) return
    masterEnabled.value = settings?.enabled === true
    tab.value = active
    config.value = reply.ok && reply.config ? reply.config : undefined
    applyStatus(seq, nextStatus)
    committedEpoch = epoch
    loaded.value = true
  }

  // 切页期间 tab 仍指向上一个页面。轮询和操作回查只属于已提交的页面。
  async function refreshPageStatus(cur: ActiveTab, reason: 'action' | 'poll'): Promise<void> {
    const epoch = committedEpoch
    const current = () => !disposed && epoch === loadEpoch && tab.value?.id === cur.id && tab.value.url === cur.url
    if (!current()) return
    const seq = ++statusSeq
    const next = await queryStatus(cur.id)
    if (current() && (reason === 'action' || next !== undefined)) applyStatus(seq, next)
  }

  async function runBusy(onFail: (() => void) | undefined, task: () => Promise<void>): Promise<void> {
    if (disposed || busy.value) return
    busy.value = true
    autoError.value = ''
    pageError.value = ''
    toast.clear()
    try {
      await task()
    } catch {
      if (!disposed) onFail?.()
    } finally {
      busy.value = false
    }
  }
  async function savePatch(
    patch: TranslationConfigPatch,
    opts: { reload?: boolean; failAs?: 'toast' | 'auto' },
  ): Promise<void> {
    const reply = await sendTranslationMessage({ type: 'wt:save-config', patch })
    if (disposed) return
    if (!reply.ok || !reply.config) {
      if (!reply.ok) pageError.value = reply.error
      else if (opts.failAs === 'toast') toast.show('danger', 'saveFailed')
      else autoError.value = 'saveFailed'
      return
    }
    config.value = reply.config
    if (opts.reload) await load()
    if (!disposed && reply.warning !== undefined) pageError.value = reply.warning
  }
  async function requestOrigins(origins: string[]): Promise<boolean> {
    let granted: boolean
    try {
      granted = await browser.permissions.request({ origins })
    } catch {
      if (!disposed) autoError.value = 'wtPermissionDenied'
      return false
    }
    return granted && !disposed
  }
  const translatePage = () =>
    runBusy(
      () => toast.show('danger', 'openFailed'),
      async () => {
        const cur = tab.value,
          cfg = config.value
        if (!canTranslate.value || !cur || !cfg) return
        if (!cfg.baseUrl || !cfg.model) {
          await openOptionsAt('#wt-title')
          return
        }
        const reply = await sendTranslationMessage({ type: 'wt:translate-page', tabId: cur.id, url: cur.url })
        if (disposed) return
        if (reply.ok) toast.show('success', 'wtPageStarted')
        await load()
        if (!disposed && !reply.ok) pageError.value = reply.error
      },
    )
  const savePopupPreference = (patch: Pick<Partial<TranslationConfig>, 'floatingButtonEnabled' | 'displayMode'>) =>
    runBusy(
      () => toast.show('danger', 'saveFailed'),
      async () => {
        if (
          !configurationReady.value ||
          (patch.floatingButtonEnabled !== undefined && patch.floatingButtonEnabled === floatingEnabled.value) ||
          (patch.displayMode !== undefined && patch.displayMode === config.value?.displayMode)
        )
          return
        await savePatch(patch, { reload: true, failAs: 'toast' })
      },
    )
  const setAutoInteraction = (enabled: boolean) =>
    runBusy(
      () => {
        autoError.value = 'saveFailed'
      },
      async () => {
        if (!configurationReady.value || enabled === autoInteractionEnabled.value) return
        await savePatch({ autoInteractionEnabled: enabled }, { failAs: 'auto' })
      },
    )
  const setAuto = async (enabled: boolean) => {
    const cur = tab.value
    if (!cur || !config.value || busy.value || enabled === autoEnabled.value) return
    if (enabled && outOfScope.value) {
      pageError.value = ''
      autoError.value = 'wtScopeBlocked'
      toast.clear()
      return
    }
    await runBusy(
      () => {
        autoError.value = 'saveFailed'
      },
      async () => {
        if (enabled && !(await requestOrigins([hostPermissionPattern(cur.origin)]))) return
        const reply = await sendTranslationMessage({ type: 'wt:set-site-auto', origin: cur.origin, enabled })
        if (disposed) return
        if (reply.ok && reply.config) {
          config.value = reply.config
          await refreshPageStatus(cur, 'action')
        } else autoError.value = 'saveFailed'
      },
    )
  }
  const setInputTranslation = (enabled: boolean) =>
    runBusy(
      () => {
        autoError.value = 'saveFailed'
      },
      async () => {
        if (!configurationReady.value || enabled === inputTranslationEnabled.value) return
        if (enabled && !(await requestOrigins(['http://*/*', 'https://*/*']))) return
        await savePatch({ inputTranslationEnabled: enabled }, { reload: true, failAs: 'auto' })
      },
    )
  const pageAction = (action: PageAction) =>
    runBusy(undefined, async () => {
      const cur = tab.value
      if (!cur) return
      const reply = await sendTranslationMessage({ type: 'wt:page-action', action, tabId: cur.id, url: cur.url })
      if (!reply.ok) {
        toast.show('danger', 'openFailed')
        return
      }
      if (action === 'restore') toast.show('success', 'wtRestored')
      await refreshPageStatus(cur, 'action')
    })
  const excludeSite = (excluded: boolean) =>
    runBusy(
      () => toast.show('danger', 'saveFailed'),
      async () => {
        const siteHost = normalizeExcludedHost(host.value)
        if (!tab.value || !siteHost) return
        const reply = await sendTranslationMessage({ type: 'wt:set-site-excluded', host: siteHost, excluded })
        if (disposed) return
        if (!reply.ok || !reply.config) {
          toast.show('danger', 'saveFailed')
          return
        }
        config.value = reply.config
        toast.show('success', excluded ? 'wtSiteExcluded' : 'wtSiteIncluded', { host: siteHost })
      },
    )
  const openOptionsAt = async (hash: string) => {
    try {
      await browser.tabs.create({ url: `${browser.runtime.getURL('/options.html')}${hash}` })
      if (!disposed) window.close()
    } catch {
      toast.show('danger', 'openFailed')
    }
  }
  const openTranslateWindow = async () => {
    try {
      await openTextTranslationWindow()
    } catch {
      toast.show('danger', 'openFailed')
      return
    }
    if (!disposed) window.close()
  }

  const unwatchSettings = watchSettings((next) => {
    masterEnabled.value = next.enabled
    void load()
  })
  const unwatchConfig = watchTranslationConfig(() => void load())
  const onTabActivated = (): void => {
    void load()
  }
  const onTabUpdated = (
    _id: number,
    info: { url?: string; status?: string; audible?: boolean },
    changed: { active?: boolean },
  ): void => {
    if (!changed.active) return
    if (info.audible !== undefined && tab.value?.id === _id) tab.value = { ...tab.value, audible: info.audible }
    if (info.url !== undefined || info.status === 'complete') void load()
  }
  async function pollStatus(): Promise<void> {
    const cur = tab.value
    if (disposed || polling || busy.value || !cur) return
    polling = true
    try {
      await refreshPageStatus(cur, 'poll')
    } finally {
      polling = false
    }
  }
  onMounted(() => {
    browser.tabs?.onActivated?.addListener?.(onTabActivated)
    browser.tabs?.onUpdated?.addListener?.(onTabUpdated)
    void load()
    pollTimer = setInterval(() => void pollStatus(), STATUS_POLL_MS)
  })
  onUnmounted(() => {
    disposed = true
    loadEpoch += 1
    if (pollTimer !== undefined) clearInterval(pollTimer)
    browser.tabs?.onActivated?.removeListener?.(onTabActivated)
    browser.tabs?.onUpdated?.removeListener?.(onTabUpdated)
    unwatchSettings()
    unwatchConfig()
  })

  return {
    supported,
    origin,
    host,
    audible: computed(() => tab.value?.audible === true),
    state,
    autoEnabled,
    canTranslate,
    floatingEnabled,
    autoInteractionEnabled,
    inputTranslationEnabled,
    configurationReady,
    masterEnabled: masterOn,
    modelConfigured,
    modelName,
    dictEnabled,
    sensitive,
    siteExcluded,
    outOfScope,
    pageError,
    canRestore,
    canRestoreFixed,
    canResume,
    failedCount,
    canRetryFailed,
    progress,
    autoError,
    busy,
    bilingualMode,
    translatePage,
    setAutoInteraction,
    setAuto,
    setInputTranslation,
    excludeSite,
    openOptionsAt,
    openTranslateWindow,
    setFloating: (enabled) => savePopupPreference({ floatingButtonEnabled: enabled }),
    setBilingualMode: (enabled) => savePopupPreference({ displayMode: enabled ? 'bilingual' : 'replace' }),
    restore: () => pageAction('restore'),
    resume: () => pageAction('resume'),
    retryFailed: () => pageAction('retry-failed'),
    openSettings: () => openOptionsAt(''),
  }
}

const key: InjectionKey<UseTranslationControls> = Symbol('translation-controls')
export function provideTranslationControls(): UseTranslationControls {
  const c = useTranslationControls()
  provide(key, c)
  return c
}
export function useProvidedTranslationControls(): UseTranslationControls {
  return inject(key, useTranslationControls, true)
}
