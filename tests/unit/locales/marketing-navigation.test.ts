import { expect, it } from 'vitest'
import { createMatcher } from '../../../src/core/matcher'
import { zhCN } from '../../../src/locales/zh-CN'
import { zhTW } from '../../../src/locales/zh-TW'

it('translates the public GitHub navigation variants in both page locales', () => {
  const cn = createMatcher(zhCN)
  const tw = createMatcher(zhTW)
  for (const [label, simplified, traditional] of [
    ['Developer articles', '开发者文章', '開發者文章'],
    ['Copilot for business', 'Copilot 商业版', 'Copilot 商務版'],
    [
      'AI coding agent for tasks, projects, and automated work',
      '面向任务、项目和自动化工作的 AI 编码代理',
      '適用於任務、專案和自動化工作的 AI 程式開發代理',
    ],
  ] as const) {
    expect(cn.translate(label, ['common'])).toBe(simplified)
    expect(tw.translate(label, ['common'])).toBe(traditional)
  }
  expect(cn.translate('The developer articles were updated.', ['common'])).toBeUndefined()
})
