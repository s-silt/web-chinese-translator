import { describe, expect, it } from 'vitest'
import { layouts } from '../../../scripts/colab-opt/short-layouts'
import { allowShort, shortFeatures, shortWords } from '../../../scripts/colab-opt/short-rule'

describe('短词离线实验', () => {
  it('训练与留出布局家族不相交，每条标签对应一个原文完全匹配的文本节点', () => {
    const train = new Set(layouts.filter((row) => row.split === 'train').map((row) => row.family))
    for (const row of layouts) {
      if (row.split === 'holdout') expect(train.has(row.family)).toBe(false)
      for (const word of shortWords) {
        const doc = document.implementation.createHTMLDocument()
        doc.body.innerHTML = row.html(word)
        const targets = doc.body.querySelectorAll('[data-target]')
        expect(targets).toHaveLength(1)
        expect(targets[0]!.textContent).toBe(word)
        expect(shortFeatures(targets[0]!)).toHaveLength(9)
      }
    }
  })
  it('相同 DOM 结构的不同语义必须得到相同特征；词表外的精确翻译照常通过', () => {
    const samples = layouts.filter((row) => ['bare-toolbar-caption', 'bare-quoted-word'].includes(row.family))
    const vectors = samples.map((row) => {
      const doc = document.implementation.createHTMLDocument()
      doc.body.innerHTML = row.html('Run')
      return shortFeatures(doc.body.querySelector('[data-target]')!)
    })
    expect(vectors[0]).toEqual(vectors[1])
    expect(samples[0]!.ui).not.toBe(samples[1]!.ui)
    const block = document.createElement('p')
    expect(allowShort('Run your tests', block, new Array(9).fill(-1))).toBe(true)
    expect(allowShort('Run', null, new Array(9).fill(-1))).toBe(true)
  })
})
