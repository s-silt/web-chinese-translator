import { afterEach, describe, expect, it, vi } from 'vitest'
import * as siteRules from '../../../src/translation/sites'
import { harvestFixed, readObserved, takeSnapshot } from '../../../scripts/colab-opt/audit-observe'
import { isEmptyShell, pageFailure } from '../../../scripts/colab-opt/audit-sites'
import { auditQueue } from '../../../scripts/colab-opt/audit-queue'

afterEach(() => document.body.replaceChildren())

describe('public page audit', () => {
  it('retains all follow plans for duplicate input URLs and expands already-visited links', () => {
    const base = 'https://github.com/vuejs/core'
    const issue = base + '/issues/42'
    const pr = base + '/pull/17'
    const queue = auditQueue([
      { area: 'repo', url: base },
      { area: 'issue', url: issue },
      { area: 'issues', url: base, follow: { pattern: '/issues/', count: 1, then: { pattern: '/pull/', count: 1 } } },
      { area: 'pulls', url: base, follow: { pattern: '/pull/', count: 1 } },
    ])
    expect(queue.initialUrls).toBe(2)
    queue.visit(issue, [pr])
    queue.visit(base, [issue, pr])
    expect(queue.size).toBe(3)
    expect(queue.areas(pr).sort()).toEqual(['issues', 'pulls'])
    expect([queue.next()?.url, queue.next()?.url, queue.next()?.url, queue.next()]).toEqual([
      base,
      issue,
      pr,
      undefined,
    ])
  })
  it('counts unavailable, unrelated and sign-in pages separately', () => {
    const notebook = 'https://colab.research.google.com/notebooks/intro.ipynb'
    expect(pageFailure(notebook, notebook, 200)).toBeUndefined()
    expect(pageFailure(notebook, notebook, 429)).toBe('rate limited')
    expect(pageFailure(notebook, notebook, 404)).toBe('HTTP 404')
    expect(pageFailure(notebook, 'https://accounts.google.com/', 200)).toBeDefined()
    expect(pageFailure('https://github.com/', 'https://github.com/login', 200)).toBeDefined()
    expect(isEmptyShell('Notebook', 0, 0)).toBe(true)
    expect(isEmptyShell('Just a moment…', 35, 2)).toBe(true)
  })

  it('asks the runtime about each Text node even under a candidate control', () => {
    document.body.innerHTML = '<button>Training output</button><button>Reconnect</button>'
    const projected = document.querySelector('button')!.firstChild!
    const original = siteRules.isFixedExcludedElement
    const protectedText = vi
      .spyOn(siteRules, 'isFixedExcludedElement')
      .mockImplementation((parent, text?: Text) => text === projected || original(parent))
    try {
      const sample = takeSnapshot({ colab: true, controls: '', exclude: '', selectors: [] })
      expect(protectedText).toHaveBeenCalledWith(projected.parentElement, projected)
      expect(harvestFixed(sample)).toEqual([{ kind: 'text', text: 'Reconnect', count: 1 }])
    } finally {
      protectedText.mockRestore()
    }
  })

  it('keeps node identity and duplicate occurrences through resume, across open shadow roots', () => {
    document.body.innerHTML =
      '<button aria-label="Run all">Run</button><div id="host"></div>' +
      '<pre><button>Run all</button></pre><input type="password" value="private value">'
    const shadow = document.querySelector('#host')!.attachShadow({ mode: 'open' })
    shadow.innerHTML = '<button>Run</button>'
    const sample = takeSnapshot({ colab: true, controls: '', exclude: '', selectors: ['button', ':broken('] })
    expect(sample.selectors).toEqual({ hits: ['button'], invalid: [':broken('] })
    expect(harvestFixed(sample)).toEqual(
      expect.arrayContaining([
        { kind: 'text', text: 'Run', count: 2 },
        { kind: 'attr', text: 'Run all', count: 1 },
      ]),
    )
    expect(sample.observations).toHaveLength(3)
    document.querySelector('button')!.firstChild!.nodeValue = '运行'
    shadow.replaceChildren()
    const observed = readObserved(sample)
    expect(observed).toEqual(
      expect.arrayContaining([
        { kind: 'text', source: 'Run', result: '运行' },
        { kind: 'text', source: 'Run', result: null },
      ]),
    )
  })
})
