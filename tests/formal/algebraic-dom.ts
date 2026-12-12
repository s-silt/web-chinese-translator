import fc from 'fast-check'
import type { LocaleBundle } from '../../src/core/types'

export type AlgTag =
  'div' | 'span' | 'a' | 'p' | 'strong' | 'kbd' | 'code' | 'pre' | 'relative-time' | 'input' | 'button'

export interface AlgElement {
  readonly kind: 'element'
  readonly tag: AlgTag
  readonly attrs: Readonly<Record<string, string>>
  readonly children: readonly AlgNode[]
  readonly liveValue?: string
}

export interface AlgText {
  readonly kind: 'text'
  readonly value: string
}

export interface AlgComment {
  readonly kind: 'comment'
  readonly value: string
}

export type AlgNode = AlgElement | AlgText | AlgComment

export interface DomSnapshot {
  readonly kind: 'element' | 'text' | 'comment'
  readonly tag?: string
  readonly attrs?: readonly (readonly [string, string])[]
  readonly inputValue?: string
  readonly defaultInputValue?: string
  readonly value?: string
  readonly children?: readonly DomSnapshot[]
}

export const FORMAL_TEST_BUNDLE: LocaleBundle = [
  [
    'common',
    {
      static: {
        Open: '打开',
        Close: '关闭',
        Issues: '议题',
        Comments: '评论',
        'Updated 3 days ago': '3 天前更新',
        'Suggested change': '建议更改',
        'Commit suggestion': '提交建议',
        'Press C to open Copilot': '按 C 打开 Copilot',
        'View details': '查看详情',
        'Pull request (PR)': '拉取请求 (PR)',
        'GitHub Actions': 'GitHub 操作',
        Search: '搜索',
        Copy: '复制',
      },
      scoped: {
        'Filter issues': '筛选议题',
      },
      regexp: [
        [/^(\d+) comments$/, '$1 条评论'],
        [/^Updated (\d+) days ago$/, '$1 天前更新'],
      ],
      inline: [
        ['View {} or {}', '查看 {} 或 {}'],
        ['Fixed {} via pull request #12', '已通过拉取请求 #12 修复 {}'],
        ['Count {#} items', '共 {#} 项'],
      ],
      mergeText: ['.merge-box'],
      ignore: ['.user-ignored'],
      attributeRules: [['button, a, span', 'aria-label', /^Open (.*)$/, '打开 $1']],
      labels: { bug: '故障' },
    },
  ],
  [
    'issues',
    {
      scoped: {
        Open: '未解决',
      },
      ignore: ['.issue-user-content'],
    },
  ],
]

const TEXT_POOL = [
  'Open',
  ' Open ',
  'Close',
  'Issues',
  'Updated ',
  '3',
  ' days ago',
  '12 comments',
  'C',
  'Press ',
  ' to open Copilot',
  'View ',
  ' or ',
  'Count ',
  ' items',
  '.',
  ',',
  ' ',
  'Pull request (PR)',
  'Random prose 42',
  '已翻译中文',
] as const

const NORMAL_ATTRS_POOL: readonly Readonly<Record<string, string>>[] = [
  {},
  { title: 'Open' },
  { 'aria-label': 'Close' },
  { class: 'merge-box' },
]

const IGNORE_ATTRS_POOL: readonly Readonly<Record<string, string>>[] = [
  { translate: 'no' },
  { class: 'notranslate' },
  { contenteditable: 'true' },
  { 'data-gcn-ignore': '' },
  { class: 'user-ignored' },
  { class: 'blob-code-inner' },
]

export function snapshotNode(node: Node): DomSnapshot {
  if (node.nodeType === 3) {
    return { kind: 'text', value: (node as Text).data }
  }
  if (node.nodeType === 8) {
    return { kind: 'comment', value: (node as Comment).data }
  }
  const el = node as Element
  const attrs: [string, string][] = []
  for (let i = 0; i < el.attributes.length; i++) {
    const attr = el.attributes[i]!
    attrs.push([attr.name, attr.value])
  }
  attrs.sort(([a], [b]) => a.localeCompare(b))
  const children: DomSnapshot[] = []
  for (let child = el.firstChild; child; child = child.nextSibling) {
    children.push(snapshotNode(child))
  }
  const snap: DomSnapshot = {
    kind: 'element',
    tag: el.localName,
    attrs,
    children,
  }
  if (el.localName === 'input') {
    const input = el as HTMLInputElement
    return { ...snap, inputValue: input.value, defaultInputValue: input.defaultValue }
  }
  return snap
}

export function materializeAlgNode(doc: Document, node: AlgNode): Node {
  if (node.kind === 'text') return doc.createTextNode(node.value)
  if (node.kind === 'comment') return doc.createComment(node.value)
  const el = doc.createElement(node.tag)
  for (const [k, v] of Object.entries(node.attrs)) el.setAttribute(k, v)
  for (const child of node.children) el.appendChild(materializeAlgNode(doc, child))
  if (node.liveValue !== undefined && el.localName === 'input') {
    ;(el as HTMLInputElement).value = node.liveValue
  }
  return el
}

export function collectNodeIdentities(root: Node): Node[] {
  const list: Node[] = [root]
  for (let child = root.firstChild; child; child = child.nextSibling) {
    list.push(...collectNodeIdentities(child))
  }
  return list
}

/**
 * Exhaustive bounded generator over the declared child atom set (widths 1..3 under a div root),
 * plus canonical deeper fixtures covering kbd splits, inline slots, merge blocks, ignore zones,
 * PR re-entry, dirty text inputs, and relative-time elements.
 */
export function enumerateBoundedTrees(): AlgElement[] {
  const leafTexts: AlgNode[] = [
    { kind: 'text', value: 'Open' },
    { kind: 'text', value: ' Updated ' },
    { kind: 'text', value: '3' },
    { kind: 'text', value: ' days ago' },
    { kind: 'text', value: '12 comments' },
    { kind: 'text', value: ' ' },
    { kind: 'text', value: '.' },
  ]
  const inlineLeaves: AlgNode[] = [
    { kind: 'element', tag: 'a', attrs: { href: '#' }, children: [{ kind: 'text', value: 'Open' }] },
    { kind: 'element', tag: 'span', attrs: {}, children: [{ kind: 'text', value: '42' }] },
    { kind: 'element', tag: 'kbd', attrs: {}, children: [{ kind: 'text', value: 'C' }] },
    { kind: 'comment', value: '' },
  ]
  const trees: AlgElement[] = []

  // Exhaustive width 1..3 tuples over the 8 declared child atoms
  const childAtoms = [...leafTexts.slice(0, 4), ...inlineLeaves]
  for (let i = 0; i < childAtoms.length; i++) {
    trees.push({ kind: 'element', tag: 'div', attrs: {}, children: [childAtoms[i]!] })
    for (let j = 0; j < childAtoms.length; j++) {
      trees.push({ kind: 'element', tag: 'div', attrs: {}, children: [childAtoms[i]!, childAtoms[j]!] })
      for (let k = 0; k < childAtoms.length; k++) {
        trees.push({
          kind: 'element',
          tag: 'div',
          attrs: {},
          children: [childAtoms[i]!, childAtoms[j]!, childAtoms[k]!],
        })
      }
    }
  }

  // Explicit kbd, inline, merge, ignore, re-entry, and relative-time structural forms
  trees.push(
    {
      kind: 'element',
      tag: 'p',
      attrs: {},
      children: [
        { kind: 'text', value: 'Press ' },
        { kind: 'element', tag: 'kbd', attrs: {}, children: [{ kind: 'text', value: 'C' }] },
        { kind: 'text', value: ' to open Copilot' },
      ],
    },
    {
      kind: 'element',
      tag: 'p',
      attrs: {},
      children: [
        { kind: 'text', value: 'View ' },
        { kind: 'element', tag: 'a', attrs: {}, children: [{ kind: 'text', value: 'Open' }] },
        { kind: 'text', value: ' or ' },
        { kind: 'element', tag: 'a', attrs: {}, children: [{ kind: 'text', value: 'Close' }] },
      ],
    },
    {
      kind: 'element',
      tag: 'div',
      attrs: { class: 'merge-box' },
      children: [
        { kind: 'element', tag: 'span', attrs: {}, children: [{ kind: 'text', value: 'Updated ' }] },
        { kind: 'element', tag: 'strong', attrs: {}, children: [{ kind: 'text', value: '3' }] },
        { kind: 'text', value: ' days ago' },
      ],
    },
    {
      kind: 'element',
      tag: 'div',
      attrs: { class: 'comment-body' },
      children: [
        { kind: 'element', tag: 'p', attrs: {}, children: [{ kind: 'text', value: 'Open' }] },
        {
          kind: 'element',
          tag: 'div',
          attrs: { class: 'js-suggested-changes-blob' },
          children: [
            {
              kind: 'element',
              tag: 'div',
              attrs: { class: 'blob-header' },
              children: [{ kind: 'text', value: 'Suggested change' }],
            },
            {
              kind: 'element',
              tag: 'div',
              attrs: { class: 'blob-wrapper' },
              children: [{ kind: 'text', value: 'Open' }],
            },
          ],
        },
      ],
    },
    {
      kind: 'element',
      tag: 'div',
      attrs: {},
      children: [
        { kind: 'element', tag: 'code', attrs: {}, children: [{ kind: 'text', value: 'Open' }] },
        { kind: 'element', tag: 'pre', attrs: {}, children: [{ kind: 'text', value: 'Close' }] },
        {
          kind: 'element',
          tag: 'relative-time',
          attrs: { datetime: '2026-10-26T02:03:00Z', title: '发布截止日期' },
          children: [],
        },
        {
          kind: 'element',
          tag: 'input',
          attrs: { type: 'text', value: 'Open', placeholder: 'Search' },
          liveValue: 'Edited Open',
          children: [],
        },
      ],
    },
  )

  for (const attrs of IGNORE_ATTRS_POOL) {
    trees.push({
      kind: 'element',
      tag: 'div',
      attrs,
      children: [
        { kind: 'text', value: 'Open' },
        { kind: 'element', tag: 'span', attrs: { title: 'Close' }, children: [{ kind: 'text', value: 'Issues' }] },
      ],
    })
  }

  return trees
}

export const algTextArb: fc.Arbitrary<AlgText> = fc.constantFrom(...TEXT_POOL).map((value) => ({ kind: 'text', value }))

export const algCommentArb: fc.Arbitrary<AlgComment> = fc
  .constantFrom('', ' ', 'react-text')
  .map((value) => ({ kind: 'comment', value }))

const attrArb: fc.Arbitrary<Readonly<Record<string, string>>> = fc.oneof(
  { weight: 5, arbitrary: fc.constantFrom(...NORMAL_ATTRS_POOL) },
  { weight: 2, arbitrary: fc.constantFrom(...IGNORE_ATTRS_POOL) },
)

const leafElementArb: fc.Arbitrary<AlgElement> = fc.oneof(
  fc.record({
    kind: fc.constant('element' as const),
    tag: fc.constantFrom<AlgTag>('span', 'a', 'kbd', 'code', 'pre', 'button', 'div'),
    attrs: attrArb,
    children: fc.array(fc.oneof(algTextArb, algCommentArb), { maxLength: 3 }),
  }),
  fc.record({
    kind: fc.constant('element' as const),
    tag: fc.constant('input' as const),
    attrs: fc.constantFrom<Readonly<Record<string, string>>>(
      { type: 'button', value: 'Open' },
      { type: 'submit', value: 'Close' },
      { type: 'text', value: 'Open', placeholder: 'Search' },
    ),
    children: fc.constant([] as readonly AlgNode[]),
  }),
  fc.record({
    kind: fc.constant('element' as const),
    tag: fc.constant('relative-time' as const),
    attrs: fc.constantFrom<Readonly<Record<string, string>>>(
      { datetime: '2026-10-26T02:03:00Z' },
      { datetime: '2026-10-26T02:03:00Z', title: '发布截止日期' },
      { datetime: '2026-10-26T02:03:00Z', title: 'Close' },
      { datetime: '2026-10-26T02:03:00Z', lang: 'zh-CN', title: '版本 2 发布' },
    ),
    children: fc.constant([] as readonly AlgNode[]),
  }),
)

export const algTreeArb: fc.Arbitrary<AlgElement> = fc.letrec((tie) => ({
  node: fc.oneof(
    { weight: 4, arbitrary: algTextArb },
    { weight: 1, arbitrary: algCommentArb },
    { weight: 3, arbitrary: leafElementArb },
    {
      weight: 2,
      arbitrary: fc.record({
        kind: fc.constant('element' as const),
        tag: fc.constantFrom<AlgTag>('div', 'span', 'p', 'a'),
        attrs: attrArb,
        children: fc.array(tie('node') as fc.Arbitrary<AlgNode>, { maxLength: 4 }),
      }),
    },
  ),
  root: fc.record({
    kind: fc.constant('element' as const),
    tag: fc.constant('div' as const),
    attrs: fc.constant({}),
    children: fc.array(tie('node') as fc.Arbitrary<AlgNode>, { minLength: 1, maxLength: 5 }),
  }),
})).root
