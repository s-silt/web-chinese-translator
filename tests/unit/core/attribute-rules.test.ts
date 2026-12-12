import { describe, expect, it, vi } from 'vitest'
import { applyAttributeRules, compileAttributeRules } from '../../../src/core/attribute-rules'
import { applyRule, normalizeText } from '../../../src/core/matcher'
import * as selectors from '../../../src/core/selectors'
import type { AttributeRule } from '../../../src/core/types'

const probe = document.createElement('div')

function element(html: string): Element {
  probe.innerHTML = html
  return probe.firstElementChild!
}

describe('compileAttributeRules / applyAttributeRules', () => {
  const rules: readonly AttributeRule[] = [
    ['[invalid', 'title', /^(.+)$/, '不应生效'],
    ['.a', 'title', /^View (.+)$/, '查看 $1'],
    ['.b', 'title', /^View (.+)$/, '浏览 $1'],
    ['span', 'aria-label', /^(.+)$/, '$1'],
  ]
  const set = compileAttributeRules(rules, probe)

  it('按属性名分组，丢弃选择器不合法的规则', () => {
    expect([...set.keys()].sort()).toEqual(['aria-label', 'title'])
    expect(set.get('title')).toHaveLength(2)
  })

  it('先看正则再看选择器，首个命中的规则生效；原文先规范化', () => {
    expect(applyAttributeRules(set, element('<i class="a b"></i>'), 'title', ' View  Sample ')).toBe('查看 Sample')
    expect(applyAttributeRules(set, element('<i class="b"></i>'), 'title', 'View Sample')).toBe('浏览 Sample')
  })

  it('没有规则命中：返回 undefined', () => {
    expect(applyAttributeRules(set, element('<i class="c"></i>'), 'title', 'View Sample')).toBeUndefined()
    expect(applyAttributeRules(set, element('<i class="a"></i>'), 'title', 'Sample')).toBeUndefined()
    expect(applyAttributeRules(set, element('<i class="a"></i>'), 'placeholder', 'View Sample')).toBeUndefined()
  })

  it('替换结果与规范化原文相同：返回原文', () => {
    expect(applyAttributeRules(set, element('<span></span>'), 'aria-label', '  Sample  text ')).toBe('  Sample  text ')
  })
})

describe('value 规则', () => {
  const set = compileAttributeRules([['.sample *', 'value', /^Sample (.+)$/, '示例 $1']], probe)
  const apply = (html: string): string | undefined =>
    applyAttributeRules(set, element(`<div class="sample">${html}</div>`).firstElementChild!, 'value', 'Sample text')

  it('不编译对按钮或禁用 input 的 value 改写', () => {
    expect(set.has('value')).toBe(false)
    expect(apply('<input type="submit">')).toBeUndefined()
    expect(apply('<input type="BUTTON">')).toBeUndefined()
    expect(apply('<input type="text" disabled>')).toBeUndefined()
    expect(apply('<input disabled>')).toBeUndefined()
  })

  it('未禁用的非按钮 input、其他元素：返回 undefined', () => {
    expect(apply('<input type="text">')).toBeUndefined()
    expect(apply('<input>')).toBeUndefined()
    expect(apply('<button disabled></button>')).toBeUndefined()
    expect(apply('<option disabled></option>')).toBeUndefined()
  })
})

const linkSelector = '[role="toolbar"] > a[data-path="issue list"]'
const labelSelector = 'span[class*="prc-Token-IssueLabel-"]'
const ruleFor = (selector: string, label: string): AttributeRule => [
  selector,
  'aria-label',
  /^View (.+)$/,
  label + ' $1',
]

// 编译时先在同一探针验证 CSS；运行时按原始词典顺序匹配，不使用任何标签提示。
function nativeResult(rules: readonly AttributeRule[], subject: Element, source: string): string | undefined {
  const text = normalizeText(source)
  for (const [selector, , pattern, replacement] of rules) {
    pattern.lastIndex = 0
    if (!pattern.test(text)) continue
    try {
      probe.matches(selector)
      if (!subject.matches(selector)) continue
    } catch {
      continue
    }
    pattern.lastIndex = 0
    const result = applyRule(text, [pattern, replacement])
    if (result !== undefined) return result === text ? source : result
  }
  return undefined
}

describe('属性规则的目标标签', () => {
  it('只提取最右段的显式标签，列表、命名空间、转义和纯伪类保留原生路径', () => {
    expect(selectors.requiredSelectorTag('  [role="toolbar"] A[data-path="issue, > list"]  ')).toBe('a')
    expect(selectors.requiredSelectorTag('div:has(a, span) > SPAN.label')).toBe('span')
    for (const css of [
      'a, button',
      'a,',
      '*|span',
      '|span',
      'svg|a',
      'a\\:link',
      'a/* note */',
      ':is(a, button)',
      'a.label:future(x)',
      'a [role]',
    ]) {
      expect(selectors.requiredSelectorTag(css)).toBeUndefined()
    }
  })

  it('跳过 button 上两个不可能的 CSS 匹配；相同标签仍验证完整选择器', () => {
    const set = compileAttributeRules([ruleFor(linkSelector, '链接'), ruleFor(labelSelector, '标签')], probe)
    const spy = vi.spyOn(selectors, 'safeMatches')
    try {
      expect(applyAttributeRules(set, document.createElement('button'), 'aria-label', 'View issue')).toBeUndefined()
      expect(spy).not.toHaveBeenCalled()
      const span = document.createElement('span')
      expect(applyAttributeRules(set, span, 'aria-label', 'View issue')).toBeUndefined()
      span.className = 'prc-Token-IssueLabel-one'
      expect(applyAttributeRules(set, span, 'aria-label', 'View issue')).toBe('标签 issue')
      expect(spy.mock.calls).toEqual([
        [span, labelSelector],
        [span, labelSelector],
      ])
    } finally {
      spy.mockRestore()
    }
  })

  it('对交错的有标签、无标签和列表规则逐元素核对原生结果、优先级及捕获回调', () => {
    const root = element(`<section role="toolbar">
      <a class="shared" data-path="issue list"></a><span class="shared prc-Token-IssueLabel-one"></span>
      <button class="shared"></button><div></div>
    </section>`)
    const rules: AttributeRule[] = [
      [linkSelector, 'aria-label', /^View (.+)$/, (_, group) => '链接 ' + group],
      ruleFor('.shared', '控件'),
      ruleFor(labelSelector, '标签'),
      ruleFor('button.shared, a.shared', '导航'),
    ]
    for (const order of [rules, [...rules].reverse()]) {
      const set = compileAttributeRules(order, probe)
      for (const subject of root.children) {
        for (const source of ['  View   issue  ', 'Other']) {
          expect(applyAttributeRules(set, subject, 'aria-label', source)).toBe(nativeResult(order, subject, source))
        }
      }
    }
  })

  it('与原生 CSS 对照跨 iframe、XML 大小写与命名空间，并忽略实例遮蔽的 localName', () => {
    const iframe = document.createElement('iframe')
    iframe.srcdoc = '<!doctype html><title>frame</title>'
    const frame = document.body.appendChild(iframe)
    try {
      const frameDocument = frame.contentDocument!
      expect(frameDocument).not.toBe(document)
      const foreign = frameDocument.createElement('a')
      Object.defineProperty(foreign, 'localName', { configurable: true, value: 'button' })
      const xml = new DOMParser().parseFromString('<root/>', 'application/xml')
      const subjects = [foreign, ...['Entry', 'entry', 'p:Entry'].map((tag) => xml.createElementNS('urn:sample', tag))]
      expect(
        applyAttributeRules(compileAttributeRules([ruleFor('A', '链接')], probe), foreign, 'aria-label', 'View X'),
      ).toBe('链接 X')
      for (const css of ['a', 'ENTRY', 'Entry', 'entry', '*|Entry', '|entry', 'p|Entry', 'a, entry']) {
        const rules = [ruleFor(css, css)]
        const set = compileAttributeRules(rules, probe)
        for (const subject of subjects) {
          expect(applyAttributeRules(set, subject, 'aria-label', 'View X')).toBe(nativeResult(rules, subject, 'View X'))
        }
      }
    } finally {
      frame.remove()
    }
  })

  it('目标标签吻合也不能放宽原生输入字段的属性限制', () => {
    const set = compileAttributeRules(
      [
        ['input.field', 'data-confirm', /^Submit$/, '提交'],
        ['input.field', 'placeholder', /^Submit$/, '提交'],
      ],
      probe,
    )
    const input = element('<input class="field"/>')
    expect(applyAttributeRules(set, input, 'data-confirm', 'Submit')).toBeUndefined()
    expect(applyAttributeRules(set, input, 'placeholder', 'Submit')).toBe('提交')
  })
})
