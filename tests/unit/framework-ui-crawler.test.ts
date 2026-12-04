import { describe, expect, it } from 'vitest'
import { allowedPage } from '../../scripts/framework-ui/crawler'
import { ledger } from '../../scripts/framework-ui/align-terms'
import type { Visit } from '../../scripts/framework-ui/crawler'
import type { Shape } from '../../scripts/framework-ui/crawler-observe'

const shape: Shape = {
  ancestors: [{ tag: 'span', role: 'menuitem', aria: false }],
  words: 2,
  punct: false,
  neighborWords: 0,
  sibling: false,
}
function visit(url: string, fresh = true): Visit {
  const surface = {
    role: 'menu',
    signature: 'example',
    terms: [{ text: 'Open documentation', kind: 'text', role: 'menuitem', tag: 'span', shape }],
  }
  return {
    url,
    finalUrl: url,
    area: 'fixture',
    status: 200,
    outcome: fresh ? 'opened' : 'no observed overlay',
    seconds: 0,
    samples: [],
    actions: [
      {
        kind: 'fixture/toggle',
        outcome: fresh ? 'opened' : 'no new visible surface',
        fresh: fresh ? [surface, surface] : [],
      },
    ],
  }
}
describe('public overlay collection', () => {
  it('accepts the exact anonymous target origins and rejects sensitive or lookalike locations', () => {
    for (const url of [
      'https://github.com/vuejs/core',
      'https://gist.github.com/',
      'https://colab.research.google.com/?hl=en',
      'https://www.radix-ui.com/primitives/docs/components/popover',
      'https://headlessui.com/react/menu',
      'https://ui.shadcn.com/docs/components/command',
      'https://primer.style/product/components/dialog/',
    ])
      expect(allowedPage(url), url).toBe(true)
    for (const url of [
      'http://github.com/vuejs/core',
      'https://github.com.example.test/a',
      'https://test:pass@github.com/vuejs/core',
      'https://github.com:3434/',
      'https://github.com/login',
      'https://github.com/settings/tokens',
      'https://github.com/vuejs/core/settings/secrets',
      'file:///home',
    ])
      expect(allowedPage(url), url).toBe(false)
  })
  it('retains source-specific spelling and evidence, excludes pages without an opened surface', () => {
    const docs = 'https://www.radix-ui.com/primitives/docs/components/dropdown-menu'
    const github = 'https://github.com/vuejs/core'
    const rows = ledger([visit(docs), visit(github), visit('https://colab.research.google.com/', false)])
    expect(rows.map((row) => [row.site, row.key, row.observed.length])).toEqual([
      ['common', 'Open documentation', 1],
      ['github', 'Open documentation', 1],
    ])
    expect(rows[1]?.observed[0]?.url).toBe(github)
  })
})
