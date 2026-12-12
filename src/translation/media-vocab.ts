/**
 * 从音视频字幕或选区提取可入库的生词短语（1–6 词，上限 64 字符，满足 vocab-vault 校验契约）。
 * 纯函数实现，无浏览器扩展或框架依赖，供点播、直播、会议胶囊与画中画共用。
 */
export interface CaptionVocabItem {
  readonly term: string
  readonly gloss: string
  readonly context: string
}

const EDGE_PUNCT = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu
const WORD_TOKEN = /\p{L}[\p{L}\p{M}'’-]{1,62}/gu
const STOPWORDS = new Set([
  'the',
  'and',
  'that',
  'with',
  'from',
  'this',
  'have',
  'will',
  'your',
  'what',
  'when',
  'where',
  'which',
  'their',
  'there',
  'about',
  'after',
  'before',
  'would',
  'could',
  'should',
  'into',
  'over',
  'under',
  'between',
  'through',
  'because',
  'while',
  'during',
  'these',
  'those',
  'they',
  'them',
  'been',
])

function cleanPhrase(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().replace(EDGE_PUNCT, '').trim()
}

function validTerm(candidate: string): boolean {
  return candidate.length > 0 && candidate.length <= 64 && candidate.split(' ').length <= 6 && /\p{L}/u.test(candidate)
}

export function extractCaptionVocab(
  selection: string,
  source: string,
  translation: string,
): CaptionVocabItem | undefined {
  const context = source.replace(/\s+/g, ' ').trim().slice(0, 400)
  const gloss = translation.replace(/\s+/g, ' ').trim().slice(0, 200)
  const picked = cleanPhrase(selection)
  if (validTerm(picked)) {
    return { term: picked, gloss, context: context || picked }
  }
  const flat = cleanPhrase(source)
  if (!/\p{L}/u.test(flat)) return undefined
  if (validTerm(flat)) {
    return { term: flat, gloss, context }
  }
  const words = [...flat.matchAll(WORD_TOKEN)].map((m) => m[0]).filter((w) => !STOPWORDS.has(w.toLowerCase()))
  const ranked = [...words].sort((a, b) => b.length - a.length)
  const best = ranked[0]
  if (best !== undefined && validTerm(best)) {
    return { term: best, gloss, context }
  }
  const fallback = flat.split(' ').slice(0, 6).join(' ').slice(0, 64).replace(EDGE_PUNCT, '').trim()
  return validTerm(fallback) ? { term: fallback, gloss, context } : undefined
}

export function readRootSelection(root: ShadowRoot, doc: Document): string {
  const shadowSel = (root as ShadowRoot & { getSelection?: () => Selection | null }).getSelection?.()?.toString() ?? ''
  if (shadowSel.trim() !== '') return shadowSel
  return doc.getSelection()?.toString() ?? ''
}
