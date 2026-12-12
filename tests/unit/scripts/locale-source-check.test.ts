// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  decodeOverrideTranslations,
  definitionRelation,
  isPreservedSource,
  regexEndsInPunctuation,
  sourceTable,
} from '../../../scripts/locale-source-check'
import { scopedWithSourceNames, traceDictionarySources } from '../../../src/locales/shared/dictionary-source'
import { mergeDictionaries } from '../../../src/locales/shared/helpers'

describe('locale source validation', () => {
  it('distinguishes a shared merge input from a separately authored duplicate and keeps conflicting translations visible', () => {
    const trace = traceDictionarySources()
    const leaf = { static: { Change: '修改' } }
    const other = { static: { Change: '修改' } }
    const a = mergeDictionaries(mergeDictionaries(leaf), other)
    const b = mergeDictionaries(leaf)
    const c = mergeDictionaries(other, leaf)
    const first = { source: sourceTable(a, 'static', 'Change', trace), value: '變更' }
    expect(definitionRelation(first, { source: sourceTable(b, 'static', 'Change', trace), value: '變更' })).toBe(
      'shared',
    )
    expect(definitionRelation(first, { source: sourceTable(c, 'static', 'Change', trace), value: '變更' })).toBe(
      'repeat',
    )
    expect(definitionRelation(first, { ...first, value: '修改' })).toBe('conflict')
    expect(definitionRelation({ value: '變更' }, { value: '變更' })).toBe('repeat')
  })
  it('requires a declared identity and an actually different global translation', () => {
    const trace = traceDictionarySources()
    const source = { scoped: scopedWithSourceNames({ Move: null, Accidental: 'Accidental', Missing: null }) }
    const dict = mergeDictionaries(source)
    const fallback = new Map([
      ['Move', '移动'],
      ['Accidental', '意外'],
    ])
    expect(isPreservedSource(dict, 'Move', fallback, trace)).toBe(true)
    expect(isPreservedSource(dict, 'Accidental', fallback, trace)).toBe(false)
    expect(isPreservedSource(dict, 'Missing', fallback, trace)).toBe(false)
    expect(isPreservedSource(dict, 'Move', new Map([['Move', 'Move']]), trace)).toBe(false)
  })
  it('decodes complete key/value pairs against the original table and returns only the translation for script checks', () => {
    const dict = { static: { 'What’s new': '新增功能' }, regexp: [[/^New$/, '新']] as const }
    expect(decodeOverrideTranslations('s', 'What’s new\u001f「新功能」', dict)).toEqual(['「新功能」'])
    expect(decodeOverrideTranslations('s', 'What’s new\u001f“简体”', dict)).toEqual(['“简体”'])
    for (const raw of [
      'What’s new',
      'What’s new\u001f',
      'What’s new\u001fA\u001fB',
      'Stale\u001f值',
      'What’s new\u001f一\u001eWhat’s new\u001f二',
    ]) {
      expect(() => decodeOverrideTranslations('s', raw, dict)).toThrow()
    }
    expect(decodeOverrideTranslations('r', '0\u001f新', dict)).toEqual(['新'])
    for (const key of ['1', '1e0', '-1', '00'])
      expect(() => decodeOverrideTranslations('r', key + '\u001f新', dict)).toThrow()
  })
  it('recognizes escaped Unicode punctuation and still diagnoses a literal backslash or a nonpunctuation suffix', () => {
    expect(regexEndsInPunctuation(String.raw`^Loading\u2026$`)).toBe(true)
    expect(regexEndsInPunctuation(String.raw`^Loading\x3F$`)).toBe(true)
    expect(regexEndsInPunctuation(String.raw`^Loading\\u2026$`)).toBe(false)
    expect(regexEndsInPunctuation(String.raw`^Loading\u0041$`)).toBe(false)
  })
})
