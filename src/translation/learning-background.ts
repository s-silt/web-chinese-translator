/** 后台：语言学习消息（生词库读写、难词微注、写作点拨）。模型调用经 background.ts 的放行检查。 */
import { browser, type Browser } from 'wxt/browser'
import { isLanguageCode } from './language-catalog'
import { getSettings } from '../shared/settings'
import { parseLearningMessage, type LearningMessage, type LearningReply } from './learning-messages'
import { coachSystemPrompt, glossSystemPrompt, parseCoachTip, parseGlossResult } from './learning-prompts'
import { getTranslationConfig, updateTranslationConfig } from './config'
import { complementaryInputLanguage, nativeLanguageOf } from './language-preferences'
import { unwrapFence } from './transport'
import { recordEncounter, saveVocab, vocabHints } from './vocab-vault'

type MessageSender = Browser.runtime.MessageSender
export type LearningCompletion = (sender: MessageSender, scene: 'page' | 'input', system: string, user: string) => Promise<string>

/**
 * 只接受本扩展内容脚本的消息：网页本身无法向扩展发 runtime 消息（未声明 externally_connectable），
 * 扩展页面没有 tab；另拒绝无痕窗口与非 http(s) 页面。
 */
function fromOwnTab(sender: MessageSender): boolean {
  if (sender.id !== browser.runtime.id || sender.tab?.id === undefined || sender.tab.incognito === true) return false
  return typeof sender.url === 'string' && /^https?:\/\//.test(sender.url)
}

export async function handleLearningMessage(
  message: LearningMessage,
  sender: MessageSender,
  complete: LearningCompletion,
): Promise<LearningReply> {
  if (!fromOwnTab(sender)) return { ok: false, error: '无权访问' }
  if (!(await getSettings()).enabled) return { ok: false, error: '总开关已关闭' }
  switch (message.type) {
    case 'wt:learn-vault-add':
      return { ok: true, entry: await saveVocab(message.entry) }
    case 'wt:learn-vault-hints':
      return { ok: true, hints: await vocabHints() }
    case 'wt:learn-vault-seen':
      await recordEncounter(message.term)
      return { ok: true }
    case 'wt:learn-gloss': {
      const config = await getTranslationConfig()
      const raw = await complete(sender, 'page', glossSystemPrompt(message.level, config.targetLanguage), JSON.stringify(message.paragraphs))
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
      )
      return { ok: true, tip: parseCoachTip(JSON.parse(unwrapFence(raw))) }
    }
  }
}

/** 首次安装：阅读译入语设为浏览器母语，输入译入语设为互补的高频语言；已有设置（导入、同步）时不动 */
export async function applySmartLanguageDefaults(languages: readonly string[]): Promise<void> {
  // 只在从未保存过翻译设置时应用（导入、同步、旧版升级的设置都保留）
  // getValue() 在缺省时返回 fallback 的副本，不能用来判断「是否保存过」：直接读原始键（见 config.ts 的 local:translationConfig）
  if ((await browser.storage.local.get('translationConfig')).translationConfig !== undefined) return
  const native = nativeLanguageOf(languages)
  await updateTranslationConfig({ targetLanguage: native, inputTargetLanguage: complementaryInputLanguage(native, languages) })
}

export function installLearningBackground(complete: LearningCompletion): void {
  browser.runtime.onInstalled.addListener((details) => {
    if (details.reason === 'install') void applySmartLanguageDefaults(navigator.languages ?? [navigator.language]).catch(() => undefined)
  })
  browser.runtime.onMessage.addListener((raw: unknown, sender: MessageSender, sendResponse) => {
    const message = parseLearningMessage(raw)
    if (message === undefined) return undefined
    void handleLearningMessage(message, sender, complete).then(sendResponse, (error: unknown) =>
      sendResponse({ ok: false, error: error instanceof Error ? error.message : '请求失败' } satisfies LearningReply),
    )
    return true
  })
}
