import { CAPTION_STYLE_MODEL } from './video-caption-style-model'

export interface CaptionLayout {
  lines: readonly string[]
  units: number
  rate: number
  metric: 'CPS' | 'WPM'
}

const graphemes = new Intl.Segmenter('und', { granularity: 'grapheme' })
const sentenceEnd = /[.!?。！？…]$/u
const clauseEnd = /[,;:，、；：]$/u
const opener = /[([{«“‘（［｛《〈「『【〔]$/u
const closer = /^[)\]}»”’）］｝》〉」』】〕.,!?;:，、。！？；：…]/u
// In unspaced scripts, ordinary caption text may directly adjoin a foreign identifier.
// A numeric markup tag or a backtick-delimited identifier has its own explicit bounds.
const captionScript = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}\p{sc=Thai}]/u
const identifierLetter = `(?:(?!${captionScript.source})[\\p{L}\\p{N}_$])`
const identifierPart = `(?:${identifierLetter}\\p{M}*)+`
const identifierPrefix = /(?:--?|(?:\.{0,2}[/\\])+|[@#])?/
const identifierConnector = /[.@/\\:%?=&#+~-]+/
const markupOrQuotedId = /<\/?\d+\/?>|`[^`\s]+`/u
const identifier = new RegExp(
  `${markupOrQuotedId.source}|${identifierPrefix.source}${identifierPart}(?:${identifierConnector.source}${identifierPart})*(?:\\+\\+|#)?`,
  'gu',
)

/** Score the same legal breaks for cloud evaluation and on-device rendering. */
export function layoutCaptionLinesWithWeight(
  text: string,
  language: string,
  durationMs: number | undefined,
  balanceWeight: number,
): CaptionLayout {
  const primary = language.toLowerCase().split(/[-_]/u, 1)[0]
  const unspaced = primary === 'zh' || primary === 'ja' || primary === 'th'
  const metric = unspaced || primary === 'ko' ? 'CPS' : 'WPM'
  const limit = primary === 'th' ? 32 : metric === 'CPS' ? 20 : 42
  const normalized = text.trim().replace(/\s+/gu, ' ')
  if (!normalized) return { lines: [], units: 0, rate: 0, metric }

  const clusters = Array.from(graphemes.segment(normalized))
  const spaces = clusters.reduce((count, { segment }) => count + Number(segment === ' '), 0)
  const units = metric === 'CPS' ? clusters.length - spaces : spaces + 1
  const rate =
    durationMs !== undefined && Number.isFinite(durationMs) && durationMs > 0
      ? (units * (metric === 'CPS' ? 1000 : 60_000)) / durationMs
      : 0
  const result: CaptionLayout = { lines: [normalized], units, rate, metric }
  if (clusters.length <= limit) return result

  const identifiers = unspaced ? normalized.matchAll(identifier) : undefined
  let protectedSpan = identifiers?.next().value
  let bestScore = Infinity
  let bestOffset = 0
  for (let leftWidth = 1; leftWidth < clusters.length; leftWidth++) {
    const { segment, index } = clusters[leftWidth]!
    const atSpace = segment === ' '
    const previous = clusters[leftWidth - 1]!.segment
    if ((!unspaced && !atSpace) || previous === ' ') continue

    while (protectedSpan && index >= protectedSpan.index + protectedSpan[0].length) {
      protectedSpan = identifiers?.next().value
    }
    if (protectedSpan && index > protectedSpan.index) continue
    const rightStart = leftWidth + Number(atSpace)
    const rightWidth = clusters.length - rightStart
    const overflow = Math.max(0, leftWidth - limit) + Math.max(0, rightWidth - limit)
    const punctuationCost = sentenceEnd.test(previous) ? 0 : clauseEnd.test(previous) ? 30 : 120
    const strandedPunctuation = opener.test(previous) || closer.test(clusters[rightStart]!.segment)
    const score =
      1000 * overflow +
      balanceWeight * Math.abs(leftWidth - rightWidth) +
      punctuationCost +
      (strandedPunctuation ? 500 : 0)
    if (score < bestScore) {
      bestScore = score
      bestOffset = index
    }
  }
  if (bestOffset) result.lines = [normalized.slice(0, bestOffset), normalized.slice(bestOffset).trimStart()]
  return result
}

export function layoutCaptionLines(text: string, language: string, durationMs?: number): CaptionLayout {
  return layoutCaptionLinesWithWeight(
    text,
    language,
    durationMs,
    CAPTION_STYLE_MODEL.familyWeights[captionBalanceFamily(language)],
  )
}

export function captionBalanceFamily(language: string) {
  const primary = language.toLowerCase().split(/[-_]/u, 1)[0]
  if (primary === 'zh' || primary === 'ja' || primary === 'ko') return 'cjk'
  if (primary === 'th') return 'thai'
  if (primary === 'ar' || primary === 'hi') return 'arabicIndic'
  return 'spaced'
}
