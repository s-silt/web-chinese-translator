/** 后台：语言学习消息（生词库读写、语言偏好串行写、难词微注、写作点拨）。模型调用经 background.ts 的放行检查。 */
import { browser, type Browser } from 'wxt/browser'
import { isLanguageCode, type LanguageCode } from './language-catalog'
import { getSettings } from '../shared/settings'
import { parseLearningMessage, type LearningMessage, type LearningReply } from './learning-messages'
import { coachSystemPrompt, glossSystemPrompt, parseCoachTip, parseGlossResult } from './learning-prompts'
import { getTranslationConfig, normalizeOrigin, updateTranslationConfig } from './config'
import {
  complementaryInputLanguage,
  getLanguagePreferences,
  nativeLanguageOf,
  recordLanguageUse,
  resolveReadingLanguage,
} from './language-preferences'
import { unwrapFence } from './transport'
import { recordEncounter, saveVocab, vocabHintDetail, vocabHints } from './vocab-vault'

type MessageSender = Browser.runtime.MessageSender
export type ResolveLearningSender = (sender: MessageSender) => Promise<MessageSender | undefined>
export type LearningCompletion = ((
  sender: MessageSender,
  scene: 'page' | 'input',
  system: string,
  user: string,
  requestId?: string,
) => Promise<string>) & {
  resolveSender?: ResolveLearningSender
}

/**
 * 只接受本扩展内容脚本的消息：网页本身无法向扩展发 runtime 消息（未声明 externally_connectable），
 * 扩展页面没有 tab；另拒绝无痕窗口与非 http(s) 页面。
 * 生词与阅读微注严格限制顶层框架（frameId === 0）；输入写作点拨与语言偏好记录允许受验的输入子框架。
 */
function fromOwnTab(sender: MessageSender, requireTopFrame: boolean): boolean {
  if (sender.id !== browser.runtime.id || sender.tab?.id === undefined || sender.tab.incognito === true) return false
  if (requireTopFrame && sender.frameId !== undefined && sender.frameId !== 0) return false
  return typeof sender.url === 'string' && /^https?:\/\//.test(sender.url)
}

export async function handleLearningMessage(
  message: LearningMessage,
  sender: MessageSender,
  complete: LearningCompletion,
  resolveSender?: ResolveLearningSender,
): Promise<LearningReply> {
  const requireTop = message.type !== 'wt:learn-coach' && message.type !== 'wt:learn-lang-use'
  if (!fromOwnTab(sender, requireTop)) return { ok: false, error: '无权访问' }
  const effectiveResolver = resolveSender ?? complete.resolveSender
  if (effectiveResolver !== undefined && (sender.frameId === undefined || sender.frameId === 0)) {
    const resolved = await effectiveResolver(sender)
    if (resolved === undefined) return { ok: false, error: '页面已变化，请重新操作' }
    sender = resolved
  }
  if (!(await getSettings()).enabled) return { ok: false, error: '总开关已关闭' }
  switch (message.type) {
    case 'wt:learn-vault-add':
      return { ok: true, entry: await saveVocab(message.entry) }
    case 'wt:learn-vault-hints':
      return { ok: true, hints: await vocabHints() }
    case 'wt:learn-vault-detail': {
      const hint = await vocabHintDetail(message.term)
      return hint === undefined ? { ok: false, error: '未找到词条' } : { ok: true, hint }
    }
    case 'wt:learn-vault-seen':
      await recordEncounter(message.term)
      return { ok: true }
    case 'wt:learn-lang-use': {
      const origin = normalizeOrigin(sender.url ?? '')
      const senderHost = origin === '' ? '' : new URL(origin).hostname
      const site =
        message.slot !== undefined && message.host !== undefined && senderHost !== '' && message.host === senderHost
          ? { host: senderHost, slot: message.slot }
          : undefined
      return { ok: true, prefs: await recordLanguageUse(message.code, site) }
    }
    case 'wt:learn-gloss': {
      const [config, prefs] = await Promise.all([getTranslationConfig(), getLanguagePreferences()])
      const origin = normalizeOrigin(sender.url ?? '')
      const host = origin === '' ? '' : new URL(origin).hostname
      const target = resolveReadingLanguage(config.targetLanguage, prefs, host)
      const raw = await complete(
        sender,
        'page',
        glossSystemPrompt(message.level, target),
        JSON.stringify(message.paragraphs),
        message.requestId,
      )
      const glosses = parseGlossResult(JSON.parse(unwrapFence(raw)), message.paragraphs)
      return glosses === undefined ? { ok: false, error: '翻译服务返回格式不正确' } : { ok: true, glosses }
    }
    case 'wt:learn-coach': {
      if (!isLanguageCode(message.target)) return { ok: false, error: '无效语言' }
      const raw = await complete(
        sender,
        'input',
        coachSystemPrompt(message.target, message.ui),
        JSON.stringify({ draft: message.draft, translation: message.translation, target: message.target }),
        message.requestId,
      )
      return { ok: true, tip: parseCoachTip(JSON.parse(unwrapFence(raw))) }
    }
  }
}

/** 首次安装：阅读译入语设为浏览器母语，输入译入语设为互补的高频语言；已有设置（导入、同步）时不动 */
export async function applySmartLanguageDefaults(
  languages: readonly string[],
  save: (patch: {
    targetLanguage: LanguageCode
    inputTargetLanguage: LanguageCode
  }) => Promise<unknown> = updateTranslationConfig,
): Promise<void> {
  if ((await browser.storage.local.get('translationConfig')).translationConfig !== undefined) return
  const native = nativeLanguageOf(languages)
  if (native === 'en') return
  await save({ targetLanguage: native, inputTargetLanguage: complementaryInputLanguage(native, languages) })
}

export function installLearningBackground(
  complete: LearningCompletion,
  saveInitialDefaults?: (patch: {
    targetLanguage: LanguageCode
    inputTargetLanguage: LanguageCode
  }) => Promise<unknown>,
  resolveSender?: ResolveLearningSender,
): void {
  browser.runtime.onInstalled.addListener((details) => {
    if (details.reason === 'install') {
      let ui: string | undefined
      try {
        ui = browser.i18n.getUILanguage?.() || undefined
      } catch {
        ui = undefined
      }
      const langs = [...(ui ? [ui] : []), ...(navigator.languages ?? (navigator.language ? [navigator.language] : []))]
      void applySmartLanguageDefaults(langs, saveInitialDefaults).catch(() => undefined)
    }
  })
  browser.runtime.onMessage.addListener((raw: unknown, sender: MessageSender, sendResponse) => {
    const message = parseLearningMessage(raw)
    if (message === undefined) return undefined
    void handleLearningMessage(message, sender, complete, resolveSender).then(sendResponse, (error: unknown) =>
      sendResponse({ ok: false, error: error instanceof Error ? error.message : '请求失败' } satisfies LearningReply),
    )
    return true
  })
}
