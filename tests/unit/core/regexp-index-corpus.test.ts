import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { applyRule } from '../../../src/core/matcher'
import { createRegExpLookup } from '../../../src/core/regexp-index'
import type { RegExpRule } from '../../../src/core/types'
import { zhCN } from '../../../src/locales/zh-CN'
import { zhTW } from '../../../src/locales/zh-TW'

/** Positive examples from the locale fixtures for assertions/backreferences that fast-check cannot synthesize. */
const assertionExamples = [
  'vuejs projects',
  "You've invited octocat to octo-org!",
  'Invite octocat to octo-org',
  'Convert octocat to outside collaborator?',
  'lodash repositories',
  'Has property: team',
  'Exclude branch',
  'MIT license',
  'More actions for workflow run 27404',
  'Has Label, Label',
  'No Milestone, Milestone',
  'Nickname is invalid',
  ':lady_beetle: bug. 9 open pull requests9 open pull requests48 open issues48 open issues.',
  'Showing the first 1,000 issues. To view additional issues, please refine your search.',
  'a, b, and 3 more',
  "Actions for octocat's comment",
  'on lodash',
  'today commented',
  'Current sponsorships',
  'Unselect octocat',
  'Select item',
  'Discussions are not enabled for this repository',
  'Count of unique users who have reacted, upvoted, marked an answer, commented, or posted in the selected period.',
  'Package hello-world',
  'hello-world versions',
  'Remove acme/web from app-image',
  'octo-org hello-world.js Discussions',
  'octo-org hello-world.js Help Discussions',
  'Sourcery support',
  'Report Travis CI',
  'Revoke Travis CI',
  'Allow octo-org actions and reusable workflows',
  'View file src/app.ts',
  'Created yesterday',
  'Sponsor octocat',
  'We are investigating reports of issues with service(s): Spark.',
  'We are experiencing degraded availability for the Model A model in Copilot products and IDE surfaces.',
  'The issues with our upstream model provider have been resolved, and Model A is once again available in Copilot products and IDE surfaces.',
]

function linear(rules: readonly RegExpRule[], text: string): string | undefined {
  for (const rule of rules) {
    const found = applyRule(text, rule)
    if (found !== undefined) return found
  }
  return undefined
}

describe('四字符索引与顺序正则执行等价', () => {
  it('高频文本替换跨过四字符缓存容量并反序重放，碰撞不能改变首条匹配与未命中结果', () => {
    const rules: RegExpRule[] = [
      [/^Q(.*)Z$/, '首条 $1'],
      [/^(.*)Z$/, '后缀 $1'],
      [/^Q(.*)$/, '前缀 $1'],
    ]
    const lookup = createRegExpLookup(rules)
    const words = Array.from({ length: 18_000 }, (_, i) => {
      const a = String.fromCharCode(33 + (i % 91))
      const b = String.fromCharCode(33 + (Math.floor(i / 91) % 91))
      return (i % 3 === 0 ? 'Q' : a) + b + i + a + (i % 4 === 0 ? 'Z' : b)
    })
    const textNode = document.createTextNode('')
    for (const text of [...words, ...words.reverse()]) {
      textNode.data = text
      const ref = linear(rules, textNode.data)
      if (lookup.match(textNode.data) !== ref) throw new Error('Collision changed ' + text)
    }
  })

  it('两套全量词库的真实规则、捕获替换与 DOM 随机近似文本逐字等价', { timeout: 120_000 }, () => {
    let checks = 0
    const witnesses = new Map<string, string>()
    const random = fc.sample(fc.string({ maxLength: 48 }), { seed: 410, numRuns: 16 })
    for (const bundle of [zhCN, zhTW]) {
      for (const [, dict] of bundle) {
        const rules = dict.regexp ?? []
        if (!rules.length) continue
        const lookup = createRegExpLookup(rules)
        const texts = new Set<string>(['', ' Actions ', '123 comments', 'Fork', 'Run', 'Issue', 'Release', 'Checks'])
        for (const [index, [pattern]] of rules.entries()) {
          const key = pattern.toString()
          let witness = witnesses.get(key)
          if (witness === undefined) {
            try {
              const generator = new RegExp(pattern.source, pattern.flags.replace('i', ''))
              witness = fc.sample(fc.stringMatching(generator, { size: 'xsmall' }), {
                seed: 9413 + index,
                numRuns: 1,
              })[0]!
            } catch (error) {
              if (!(error instanceof Error) || !/not implemented yet/.test(error.message)) throw error
              witness = assertionExamples.find((text) => pattern.test(text))
            }
            if (witness === undefined || !pattern.test(witness)) throw new Error('Missing positive witness for ' + key)
            witnesses.set(key, witness)
          }
          texts.add(witness)
          const pivot = Math.floor(witness.length / 2)
          texts.add(witness.slice(0, pivot) + random[index % random.length]! + witness.slice(pivot))
        }
        const domText = document.createTextNode('')
        for (const text of texts) {
          domText.data = text
          expect(lookup.match(domText.data), text).toEqual(linear(rules, domText.data))
          checks++
        }
      }
    }
    expect(checks).toBeGreaterThan(1000)
  })
})
