import { describe, expect, it } from 'vitest'
import {
  captionBalanceFamily,
  layoutCaptionLines,
  layoutCaptionLinesWithWeight,
} from '../../../src/translation/video-caption-lines'
import { CAPTION_STYLE_MODEL } from '../../../src/translation/video-caption-style-model'

describe('production caption line layout', () => {
  it.each([
    ['zh-TW', 'cjk'],
    ['ja', 'cjk'],
    ['ko', 'cjk'],
    ['th', 'thai'],
    ['ar', 'arabicIndic'],
    ['hi', 'arabicIndic'],
    ['tr', 'spaced'],
    ['fr', 'spaced'],
  ] as const)('uses the exported subtitle calibration for %s', (language, family) => {
    const text = 'A long subtitle has several possible word boundaries, with another long phrase after the comma.'
    expect(captionBalanceFamily(language)).toBe(family)
    expect(layoutCaptionLines(text, language, 5000)).toEqual(
      layoutCaptionLinesWithWeight(text, language, 5000, CAPTION_STYLE_MODEL.familyWeights[family]),
    )
  })

  it('counts extended graphemes in CJK and Thai, and words in space-delimited languages', () => {
    const chinese = layoutCaptionLines('好 👩‍💻', 'zh-CN', 2000)
    expect(chinese).toMatchObject({ units: 2, metric: 'CPS', rate: 1 })
    expect(layoutCaptionLines('กิ', 'th', 1000)).toMatchObject({ units: 1, metric: 'CPS', rate: 1 })
    expect(layoutCaptionLines('one two three', 'en', 3000)).toMatchObject({ units: 3, metric: 'WPM', rate: 60 })
    expect(layoutCaptionLines('  ', 'ar', 0)).toMatchObject({ lines: [], units: 0, rate: 0 })
  })

  it('keeps a Latin identifier in one piece when balancing a long Japanese caption', () => {
    const text = '処理中です。利用する識別子はnamespace.module_nameであり、変更する必要はありません。'
    const { lines } = layoutCaptionLines(text, 'ja', 6000)
    expect(lines).toHaveLength(2)
    expect(lines.join('')).toBe(text)
    expect(lines.some((line) => line.includes('namespace.module_name'))).toBe(true)
  })
})
