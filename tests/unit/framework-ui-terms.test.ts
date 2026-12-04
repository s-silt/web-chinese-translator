import { describe, expect, it } from 'vitest'
import { fixedTranslationWith } from '../../src/translation/dictionaries'
import { createMatcher } from '../../src/core/matcher'
import { detectPages } from '../../src/core/page'
import { zhCN } from '../../src/locales/zh-CN'
import { zhTW } from '../../src/locales/zh-TW'
import cn from '../../public/dictionaries/zh-CN/common.json'
import tw from '../../public/dictionaries/zh-TW/common.json'
import ja from '../../public/dictionaries/ja/common.json'
import ko from '../../public/dictionaries/ko/common.json'

describe('observed public overlays through the shipped dictionary lookups', () => {
  it.each([
    [cn, '切换主题', '撤销'],
    [tw, '切換佈景主題', '復原'],
    [ja, 'テーマを切り替え', '元に戻す'],
    [ko, '테마 전환', '실행 취소'],
  ] as const)('preserves margin and exact label spelling in an enabled common table', (table, theme, undo) => {
    expect(fixedTranslationWith(table, '  Toggle theme ')).toBe('  ' + theme + ' ')
    expect(fixedTranslationWith(table, 'Undo')).toBe(undo)
    expect(fixedTranslationWith(table, 'Toggle theme in this guide')).toBeUndefined()
  })
  it('resolves real GitHub search-dialog controls with its two shipped locale bundles', () => {
    const scopes = detectPages(new URL('https://github.com/vuejs/core/issues'))
    expect(createMatcher(zhCN).translate('Search syntax tips', scopes)).toBe('搜索语法提示')
    expect(createMatcher(zhTW).translate('Search syntax tips', scopes)).toBe('搜尋語法提示')
    expect(createMatcher(zhCN).translate('A specific piece of work', scopes)).toBe('一项具体的工作')
    expect(createMatcher(zhTW).translate('A specific piece of work', scopes)).toBe('一項具體的工作')
    expect(createMatcher(zhTW).translate('An unexpected problem or behavior', scopes)).toBe('意外的問題或行為')
  })
})
