import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { Page } from '@playwright/test'
import { isSensitivePath } from '../../src/core/untranslated'
import type * as Collector from './audit-observe'

export const COLAB_HOST = 'colab.research.google.com'

export function isSupportedPublicPage(requested: string, final: string): boolean {
  const start = new URL(requested),
    url = new URL(final)
  if (url.protocol !== 'https:' || url.origin !== start.origin || url.port || url.username || url.password) return false
  return [COLAB_HOST, 'github.com', 'gist.github.com'].includes(url.hostname) && !isSensitivePath(url.pathname)
}

export function pageFailure(requested: string, final: string, status: number): string | undefined {
  if (!isSupportedPublicPage(requested, final)) return 'login, sensitive path or off-site redirect'
  if (status === 429) return 'rate limited'
  if (status < 200 || status >= 400) return 'HTTP ' + status
  return undefined
}

/** Evaluate the same fixed-UI predicates used by the installed extension, in the page's DOM realm. */
let collectorScript: Promise<string> | undefined
export async function pageCollector(page: Page, prebuilt?: string) {
  collectorScript ??= prebuilt
    ? readFile(prebuilt, 'utf8')
    : (async () => {
        const { build } = await import('esbuild')
        const result = await build({
          entryPoints: [resolve('scripts/colab-opt/audit-observe.ts')],
          bundle: true,
          write: false,
          format: 'iife',
          globalName: 'wctAuditCollector',
          platform: 'browser',
        })
        return result.outputFiles[0]!.text
      })()
  return page.evaluateHandle<typeof Collector>(`(() => { ${await collectorScript}; return wctAuditCollector; })()`)
}

export function isEmptyShell(title: string, bodyLength: number, candidates: number): boolean {
  return (
    bodyLength === 0 ||
    (candidates === 0 && bodyLength < 40 && /loading/i.test(title)) ||
    /^(?:just a moment|access denied|verify (?:that )?you are human|attention required)/i.test(title)
  )
}
