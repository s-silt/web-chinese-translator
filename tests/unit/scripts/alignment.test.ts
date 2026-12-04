import { describe, expect, it } from 'vitest'
import { validateAlignedValue } from '../../../scripts/colab-opt/alignment'

describe('cloud dictionary review', () => {
  it('preserves the multiset of capture references and the original margins', () => {
    const source = ' Compare $1 to $2 ($1) '
    expect(() => validateAlignedValue(source, ' $2 与 $1 比较（$1） ', 'zh-CN')).not.toThrow()
    for (const bad of [' $2 与 $1 比较 ', ' $2 与 $1 比较（$1）', ' $2 与 $1 比较（$10） ']) {
      expect(() => validateAlignedValue(source, bad, 'zh-CN')).toThrow()
    }
    expect(() => validateAlignedValue('Save $<id> to %s', '保存 $<name> 到 %s', 'zh-CN')).toThrow()
  })

  it('requires exact product casing, extensions and regional word choices', () => {
    expect(() => validateAlignedValue('Save', '{"save":"保存"}', 'zh-CN')).toThrow()
    expect(() => validateAlignedValue('Download .ipynb', '.IPYNB をダウンロード', 'ja')).toThrow()
    expect(() => validateAlignedValue('Open in GitHub', '在 Github 中開啟', 'zh-TW')).toThrow()
    expect(() => validateAlignedValue('Runtime logs', '执行記錄', 'zh-TW')).toThrow()
    expect(() => validateAlignedValue('Runtime logs', '運行記錄', 'zh-TW')).toThrow()
    expect(() => validateAlignedValue('Runtime logs', '執行階段記錄', 'zh-TW')).not.toThrow()
  })
})
