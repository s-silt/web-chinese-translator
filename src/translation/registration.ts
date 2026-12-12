import { browser, type Browser } from 'wxt/browser'
import type { ScriptPublicPath } from 'wxt/utils/inject-script'
import { getTranslationConfig, hostPermissionPattern, normalizeOrigin, type TranslationConfig } from './config'
import { getSettings, watchSettings } from '../shared/settings'
import { BUILTIN_DICTIONARY_META, hostMatchPattern } from './dictionaries/index'
import { getCustomDictionaries, watchCustomDictionaries } from './custom-dictionaries'
import { INPUT_FRAME_SCRIPT_FILES, INPUT_FRAME_SCRIPT_ID, inputFrameUrl, readInputFrameDocuments } from './input-frame'
import { documentFormOfBrowserUrl, matchesBrowserUrl } from './page-lifecycle'
import { isExcludedSite, isSensitivePage } from './page-policy'
import { isSiteScopeAllowed, restrictSitePatterns, siteScopeExclusions } from './site-scope'

export const SITE_SCRIPT_ID = 'wt-sites'
const REGISTERED_JS = 'web-translate.js'
export const SITE_SCRIPT_FILES: ScriptPublicPath[] = ['/web-translate.js']
const REGISTERED_INPUT_FRAME_JS = 'input-frame.js'

function reportError(_error: unknown): void {
  console.error('[网页汉化助手] 站点脚本同步失败')
}

function sameSet(a: readonly string[] | undefined, b: readonly string[]): boolean {
  if (a === undefined) return false
  const have = new Set(a)
  const want = new Set(b)
  return have.size === want.size && [...want].every((value) => have.has(value))
}

function withTimeout<T>(task: Promise<T>, fallback: T, ms = 1000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    task.catch(() => fallback),
    new Promise<T>((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms)
    }),
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer)
  })
}

export const ALL_HTTP_MATCHES = ['http://*/*', 'https://*/*']

async function granted(pattern: string): Promise<boolean> {
  if (typeof browser.permissions?.contains !== 'function') return false
  try {
    return await browser.permissions.contains({ origins: [pattern] })
  } catch {
    return false
  }
}

export async function siteScriptMatches(config: TranslationConfig): Promise<string[]> {
  const matches: string[] = []
  // Broad grants cover the known media platforms. Individually granted hosts may contain course or podcast players.
  if (config.videoSubtitleEnabled && config.baseUrl && config.model) {
    const hosts = [
      'youtube.com',
      'bilibili.com',
      'twitch.tv',
      'meet.google.com',
      'teams.microsoft.com',
      'teams.live.com',
      'teams.cloud.microsoft',
      'zoom.us',
      'zoom.com',
      'netflix.com',
      'x.com',
      'twitter.com',
      'discord.com',
      'discordapp.com',
      'podcasts.apple.com',
      'open.spotify.com',
    ]
    const permissions = await Promise.resolve()
      .then(() => browser.permissions.getAll())
      .catch(() => undefined)
    const endpointHosts = new Set(
      [config.baseUrl, config.asrBaseUrl, ...config.modelProfiles.map((p) => p.baseUrl)].flatMap((url) => {
        try {
          return [new URL(url).hostname]
        } catch {
          return []
        }
      }),
    )
    for (const origin of permissions?.origins ?? []) {
      const allowed = /^(?:\*|https):\/\/((?:\*\.)?[a-z0-9.-]+|\*)\/\*$/i.exec(origin)?.[1]
      if (!allowed) continue
      // Exact grants also cover independently hosted courses and podcasts. Endpoint grants are for network requests.
      if (!allowed.includes('*') && !endpointHosts.has(allowed)) matches.push('https://' + allowed + '/*')
      for (const host of hosts) {
        if (
          allowed === '*' ||
          allowed === '*.' + host ||
          (allowed.startsWith('*.') && host.endsWith(allowed.slice(1)))
        ) {
          matches.push('https://*.' + host + '/*')
        } else if (allowed === host || allowed.endsWith('.' + host)) {
          matches.push('https://' + allowed + '/*')
        }
      }
    }
  }
  const disabled = new Set(config.disabledDictionaries)
  const custom = await getCustomDictionaries().catch(() => [])
  const dictionaryHosts = [
    ...BUILTIN_DICTIONARY_META.filter((d) => !disabled.has(d.id)).flatMap((d) => d.hosts),
    ...custom.filter((d) => d.enabled).flatMap((d) => d.hosts),
  ]
  for (const host of new Set(dictionaryHosts)) {
    const pattern = hostMatchPattern(host)
    if (await granted(pattern)) matches.push(pattern)
  }
  for (const origin of config.autoOrigins) {
    const pattern = hostPermissionPattern(origin)
    if (await granted(pattern)) matches.push(pattern)
  }
  if (
    config.selectionPopupEnabled ||
    config.hoverTranslateEnabled ||
    config.floatingButtonEnabled ||
    config.inputTranslationEnabled
  ) {
    const grantedAll = await Promise.all(ALL_HTTP_MATCHES.map(granted))
    if (grantedAll.every(Boolean)) return restrictSitePatterns([...ALL_HTTP_MATCHES], config).sort()
    if (grantedAll[1]) matches.push('https://*/*')
    if (grantedAll[0]) matches.push('http://*/*')
  }
  return restrictSitePatterns([...new Set(matches)], config).sort()
}

export async function inputFrameScriptMatches(config: TranslationConfig): Promise<string[]> {
  if (!config.inputTranslationEnabled) return []
  const matches: string[] = []
  const grantedAll = await Promise.all(ALL_HTTP_MATCHES.map(granted))
  if (grantedAll.every(Boolean)) {
    return restrictSitePatterns([...ALL_HTTP_MATCHES], config).sort()
  }
  if (grantedAll[1]) matches.push('https://*/*')
  if (grantedAll[0]) matches.push('http://*/*')
  const disabled = new Set(config.disabledDictionaries)
  const custom = await getCustomDictionaries().catch(() => [])
  const dictionaryHosts = [
    ...BUILTIN_DICTIONARY_META.filter((d) => !disabled.has(d.id)).flatMap((d) => d.hosts),
    ...custom.filter((d) => d.enabled).flatMap((d) => d.hosts),
  ]
  for (const host of new Set(dictionaryHosts)) {
    const pattern = hostMatchPattern(host)
    if (await granted(pattern)) matches.push(pattern)
  }
  for (const origin of config.autoOrigins) {
    const pattern = hostPermissionPattern(origin)
    if (await granted(pattern)) matches.push(pattern)
  }
  return restrictSitePatterns([...new Set(matches)], config).sort()
}

function isDuplicateId(error: unknown): boolean {
  return error instanceof Error && error.message.includes('Duplicate script ID')
}

let queue: Promise<void> = Promise.resolve()
let matchOriginAsFallbackSupported = true

async function syncMainScript(config: TranslationConfig, masterOn: boolean): Promise<void> {
  const scripting = browser.scripting
  if (typeof scripting?.getRegisteredContentScripts !== 'function') return
  const matches = masterOn ? await siteScriptMatches(config) : []
  const exclusions = siteScopeExclusions(config)
  const [current] = await scripting.getRegisteredContentScripts({ ids: [SITE_SCRIPT_ID] })
  if (matches.length === 0) {
    if (current !== undefined) await scripting.unregisterContentScripts({ ids: [SITE_SCRIPT_ID] })
    return
  }
  if (
    current !== undefined &&
    current.runAt === 'document_idle' &&
    current.persistAcrossSessions !== false &&
    current.allFrames !== true &&
    sameSet(
      current.js?.map((path) => path.replace(/^\//, '')),
      [REGISTERED_JS],
    ) &&
    sameSet(current.matches, matches) &&
    sameSet(current.excludeMatches ?? [], exclusions)
  ) {
    return
  }
  const script = {
    id: SITE_SCRIPT_ID,
    matches,
    excludeMatches: exclusions,
    js: [REGISTERED_JS],
    runAt: 'document_idle' as const,
    allFrames: false,
    persistAcrossSessions: true,
  }
  if (current !== undefined) {
    await scripting.updateContentScripts([script])
    return
  }
  try {
    await scripting.registerContentScripts([script])
  } catch (error) {
    if (!isDuplicateId(error)) throw error
  }
}

async function syncInputFrameScript(config: TranslationConfig, masterOn: boolean): Promise<void> {
  const scripting = browser.scripting
  if (typeof scripting?.getRegisteredContentScripts !== 'function') return
  const matches = masterOn ? await inputFrameScriptMatches(config) : []
  const exclusions = siteScopeExclusions(config)
  const [current] = await scripting.getRegisteredContentScripts({ ids: [INPUT_FRAME_SCRIPT_ID] })
  if (matches.length === 0) {
    if (current !== undefined) await scripting.unregisterContentScripts({ ids: [INPUT_FRAME_SCRIPT_ID] })
    return
  }
  if (
    current !== undefined &&
    current.runAt === 'document_idle' &&
    current.persistAcrossSessions !== false &&
    current.allFrames === true &&
    (!matchOriginAsFallbackSupported ||
      (current as { matchOriginAsFallback?: boolean }).matchOriginAsFallback === true) &&
    sameSet(
      current.js?.map((path) => path.replace(/^\//, '')),
      [REGISTERED_INPUT_FRAME_JS],
    ) &&
    sameSet(current.matches, matches) &&
    sameSet(current.excludeMatches ?? [], exclusions)
  ) {
    return
  }
  const script = {
    id: INPUT_FRAME_SCRIPT_ID,
    matches,
    excludeMatches: exclusions,
    js: [REGISTERED_INPUT_FRAME_JS],
    runAt: 'document_idle' as const,
    allFrames: true,
    ...(matchOriginAsFallbackSupported ? { matchOriginAsFallback: true } : {}),
    persistAcrossSessions: true,
  }
  const apply = async (): Promise<void> => {
    if (current !== undefined) {
      await scripting.updateContentScripts([script])
      return
    }
    try {
      await scripting.registerContentScripts([script])
    } catch (error) {
      if (!isDuplicateId(error)) throw error
    }
  }
  try {
    await apply()
  } catch (error) {
    if (
      !matchOriginAsFallbackSupported ||
      !(error instanceof Error) ||
      !/Unexpected property: ['"]matchOriginAsFallback['"]\.?/.test(error.message)
    )
      throw error
    matchOriginAsFallbackSupported = false
    delete script.matchOriginAsFallback
    await apply()
  }
}

async function syncNow(config: TranslationConfig): Promise<void> {
  if (typeof browser.scripting?.getRegisteredContentScripts !== 'function') return
  let settings: Awaited<ReturnType<typeof getSettings>>
  try {
    settings = await getSettings()
  } catch (error) {
    reportError(error)
    return
  }
  const masterOn = settings.enabled === true
  await syncMainScript(config, masterOn)
  await syncInputFrameScript(config, masterOn)
}

export function syncSiteScript(): Promise<void> {
  const pending = queue.then(async () => {
    await syncNow(await getTranslationConfig())
  })
  queue = pending.then(
    () => undefined,
    () => undefined,
  )
  return pending
}

const MISSING_RECEIVER = /Receiving end does not exist|Could not establish connection|no receiver/i

type TabReply = 'ready' | 'missing' | 'unavailable'

async function sendToTab(tabId: number, message: unknown): Promise<TabReply> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const reply: unknown = await Promise.race([
      Promise.resolve().then(() => browser.tabs.sendMessage(tabId, message, { frameId: 0 })),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), 1000)
      }),
    ])
    return typeof reply === 'object' && reply !== null && (reply as { ok?: unknown }).ok === true
      ? 'ready'
      : 'unavailable'
  } catch (error) {
    return error instanceof Error && MISSING_RECEIVER.test(error.message) ? 'missing' : 'unavailable'
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

async function sendInputFrameControl(
  tabId: number,
  message: unknown,
  options?: Browser.tabs.MessageSendOptions,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      Promise.resolve().then(() =>
        options === undefined
          ? browser.tabs.sendMessage(tabId, message)
          : browser.tabs.sendMessage(tabId, message, options),
      ),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), 1000)
      }),
    ])
  } catch {
    void 0
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

function matchesScriptPattern(url: string, pattern: string): boolean {
  try {
    const parsed = new URL(url)
    const scheme = parsed.protocol.slice(0, -1).toLowerCase()
    if (pattern === '<all_urls>') return scheme === 'http' || scheme === 'https' || scheme === 'file'
    const sep = pattern.indexOf('://')
    if (sep < 0) return false
    const patScheme = pattern.slice(0, sep).toLowerCase()
    const rest = pattern.slice(sep + 3)
    const slash = rest.indexOf('/')
    const patHost = (slash < 0 ? rest : rest.slice(0, slash)).toLowerCase()
    if (patScheme === '*' ? scheme !== 'http' && scheme !== 'https' : scheme !== patScheme) return false
    const bracketEnd = patHost.startsWith('[') ? patHost.indexOf(']') : -1
    const colon = patHost.indexOf(':', bracketEnd + 1)
    const patHostname = colon < 0 ? patHost : patHost.slice(0, colon)
    const patPort = colon < 0 ? '' : patHost.slice(colon + 1)
    if (patPort !== '' && patPort !== '*') {
      const effectivePort = parsed.port || (scheme === 'https' ? '443' : scheme === 'http' ? '80' : '')
      if (effectivePort !== patPort) return false
    }
    const host = parsed.hostname.toLowerCase()
    if (patHostname === '*') return true
    if (patHostname.startsWith('*.')) {
      const base = patHostname.slice(2)
      return host === base || host.endsWith(`.${base}`)
    }
    return host === patHostname
  } catch {
    return false
  }
}

async function syncInputFramesInTab(
  tabId: number,
  browserUrl: string,
  config: TranslationConfig,
  masterOn: boolean,
  framePatterns: readonly string[],
): Promise<void> {
  const scripting = browser.scripting
  const tabUrl = documentFormOfBrowserUrl(browserUrl)
  const origin = normalizeOrigin(tabUrl)
  const enabled =
    masterOn &&
    config.inputTranslationEnabled &&
    origin !== '' &&
    isSiteScopeAllowed(tabUrl, config) &&
    !isExcludedSite(tabUrl, config.excludedHosts) &&
    !isSensitivePage(tabUrl) &&
    framePatterns.some((p) => matchesScriptPattern(tabUrl, p)) &&
    (await granted(hostPermissionPattern(origin)))
  await sendInputFrameControl(tabId, {
    type: enabled ? 'wt:refresh-input-frame' : 'wt:stop-input-frame',
  })
  if (!enabled || typeof scripting?.executeScript !== 'function') return
  const docs = await withTimeout(readInputFrameDocuments(tabId), [])
  const matching = docs.filter((doc) => {
    if (doc.frameId <= 0 || !matchesBrowserUrl(doc.snapshot.topUrl, browserUrl)) return false
    const effectiveUrl = inputFrameUrl(tabUrl, doc.snapshot.url)
    return (
      effectiveUrl !== undefined &&
      isSiteScopeAllowed(effectiveUrl, config) &&
      !isExcludedSite(effectiveUrl, config.excludedHosts) &&
      !isSensitivePage(effectiveUrl) &&
      framePatterns.some((p) => matchesScriptPattern(effectiveUrl, p))
    )
  })
  await Promise.all(
    matching.map(async (doc) => {
      try {
        const injected = await withTimeout(
          scripting
            .executeScript({
              target: { tabId, documentIds: [doc.documentId] },
              files: INPUT_FRAME_SCRIPT_FILES,
              injectImmediately: true,
            })
            .then(
              () => true,
              () => false,
            ),
          false,
        )
        if (!injected) return
        await sendInputFrameControl(tabId, { type: 'wt:refresh-input-frame' }, { documentId: doc.documentId })
      } catch {
        void 0
      }
    }),
  )
}

let tabSyncChain: Promise<void> = Promise.resolve()
let tabSyncSeq = 0
let pendingFrameSync = false

export function syncSiteTabs(previous: TranslationConfig, next: TranslationConfig): Promise<void> {
  if (previous.inputTranslationEnabled || next.inputTranslationEnabled) {
    pendingFrameSync = true
  }
  const seq = ++tabSyncSeq
  const run = tabSyncChain.then(async () => {
    if (seq !== tabSyncSeq) return
    const scripting = browser.scripting
    const tabs = browser.tabs
    if (typeof tabs?.query !== 'function') return
    let settingsOk = true
    const settings = await getSettings().catch(() => {
      settingsOk = false
      return undefined
    })
    if (seq !== tabSyncSeq || !settingsOk) return
    const masterOn = settings?.enabled === true
    const current = await getTranslationConfig().catch(() => next)
    if (seq !== tabSyncSeq) return
    const after = masterOn ? new Set(await siteScriptMatches(current).catch(() => [] as string[])) : new Set<string>()
    if (seq !== tabSyncSeq) return
    const syncFrames = masterOn && (pendingFrameSync || current.inputTranslationEnabled)
    let frameMatchesOk = true
    const frameMatches = syncFrames
      ? await inputFrameScriptMatches(current).catch(() => {
          frameMatchesOk = false
          return [] as string[]
        })
      : []
    if (seq !== tabSyncSeq) return
    let tabQueryOk = true
    const allTabs = (
      await tabs.query({}).catch(() => {
        tabQueryOk = false
        return [] as Browser.tabs.Tab[]
      })
    ).filter((tab) => typeof tab.id === 'number')
    if (seq !== tabSyncSeq) return
    const matched =
      after.size === 0
        ? []
        : await tabs.query({ url: [...after] }).catch(() => {
            tabQueryOk = false
            return [] as Browser.tabs.Tab[]
          })
    if (seq !== tabSyncSeq) return
    const eligible =
      current.siteScopeMode === 'all'
        ? matched
        : matched.filter((tab) => typeof tab.url === 'string' && isSiteScopeAllowed(tab.url, current))
    const eligibleIds = new Set(eligible.map((tab) => tab.id).filter((id): id is number => id !== undefined))
    if (tabQueryOk && (!masterOn || (syncFrames && frameMatchesOk))) pendingFrameSync = false
    if (!tabQueryOk && !masterOn) return
    const jobs: Promise<unknown>[] = []
    for (const tab of allTabs) {
      const id = tab.id
      if (id === undefined) continue
      if (syncFrames && frameMatchesOk && typeof tab.url === 'string' && normalizeOrigin(tab.url) !== '') {
        jobs.push(syncInputFramesInTab(id, tab.url, current, masterOn, frameMatches).catch(() => undefined))
      }
      if (!masterOn) {
        jobs.push(sendToTab(id, { type: 'wt:stop' }).catch(() => undefined))
        jobs.push(sendInputFrameControl(id, { type: 'wt:stop-input-frame' }).catch(() => undefined))
        continue
      }
      if (eligibleIds.has(id)) {
        jobs.push(
          sendToTab(id, { type: 'wt:refresh' })
            .catch((): TabReply => 'unavailable')
            .then(async (result) => {
              if (result !== 'missing' || typeof scripting?.executeScript !== 'function' || seq !== tabSyncSeq) return
              const fresh = typeof tabs.get === 'function' ? await withTimeout(tabs.get(id), undefined) : tab
              if (
                !fresh ||
                fresh.incognito === true ||
                typeof fresh.url !== 'string' ||
                normalizeOrigin(fresh.url) === '' ||
                normalizeOrigin(fresh.url) !== normalizeOrigin(tab.url ?? '') ||
                !isSiteScopeAllowed(fresh.url, current) ||
                seq !== tabSyncSeq
              )
                return
              const webNavGetFrame = (
                browser as {
                  webNavigation?: {
                    getFrame?: (d: {
                      tabId: number
                      frameId: number
                    }) => Promise<{ url?: string; documentId?: string } | null | undefined>
                  }
                }
              ).webNavigation?.getFrame
              let target: { tabId: number; documentIds?: [string] } = { tabId: id }
              if (typeof webNavGetFrame === 'function') {
                const topFrame = await withTimeout(
                  Promise.resolve()
                    .then(() => webNavGetFrame({ tabId: id, frameId: 0 }))
                    .catch((error: unknown) =>
                      error instanceof Error && error.message.includes('not implemented')
                        ? ('unimplemented' as const)
                        : undefined,
                    ),
                  undefined,
                )
                if (topFrame !== 'unimplemented') {
                  if (!topFrame) return
                  if (
                    typeof topFrame.url === 'string' &&
                    (normalizeOrigin(topFrame.url) !== normalizeOrigin(fresh.url) ||
                      !isSiteScopeAllowed(topFrame.url, current))
                  )
                    return
                  if (typeof topFrame.documentId === 'string')
                    target = { tabId: id, documentIds: [topFrame.documentId] }
                }
              }
              if (seq !== tabSyncSeq) return
              const injected = await withTimeout(
                scripting.executeScript({ target, files: SITE_SCRIPT_FILES, injectImmediately: true }).then(
                  () => true,
                  () => false,
                ),
                false,
              )
              if (!injected || seq !== tabSyncSeq) return
              await sendToTab(id, { type: 'wt:refresh' }).catch(() => 'unavailable' as const)
            }),
        )
      } else {
        jobs.push(sendToTab(id, { type: 'wt:refresh' }).catch(() => undefined))
      }
    }
    await Promise.all(jobs)
  })
  tabSyncChain = run.catch(() => undefined)
  return run
}

export async function syncAllSiteScripts(): Promise<void> {
  const regErr = await syncSiteScript().then(
    () => undefined,
    (error: unknown) => error,
  )
  const config = await getTranslationConfig()
  await syncSiteTabs(config, config)
  if (regErr !== undefined) throw regErr
}

export function installSiteScriptSync(): void {
  const syncAll = (): void => {
    void syncAllSiteScripts().catch(reportError)
  }
  const syncRegistration = (): void => {
    void syncSiteScript().catch(reportError)
  }
  try {
    if (typeof browser.permissions?.onAdded?.addListener === 'function') {
      browser.permissions.onAdded.addListener(syncAll)
    }
    if (typeof browser.permissions?.onRemoved?.addListener === 'function') {
      browser.permissions.onRemoved.addListener(syncAll)
    }
    if (typeof browser.runtime?.onStartup?.addListener === 'function') {
      browser.runtime.onStartup.addListener(syncRegistration)
    }
  } catch {
    void 0
  }
  let previousEnabled: boolean | undefined
  void getSettings()
    .catch(() => undefined)
    .then((settings) => {
      if (previousEnabled === undefined) previousEnabled = settings?.enabled
    })
  watchSettings((next) => {
    if (previousEnabled !== undefined && next.enabled === previousEnabled) return
    previousEnabled = next.enabled
    syncAll()
  })
  watchCustomDictionaries(() => syncAll())
  syncRegistration()
}
