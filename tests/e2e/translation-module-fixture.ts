import { basename, resolve } from 'node:path'
import type { Page } from '@playwright/test'
import { build } from 'esbuild'

const TRANSLATION_DIR = resolve(import.meta.dirname, '../../src/translation')

/** Bundle each browser entry with its real transitive modules, including shared core selectors. */
export async function createTranslationModuleUrls(
  page: Page,
  entryFiles: readonly string[],
): Promise<Record<string, string>> {
  if (!entryFiles.length) return {}
  const { outputFiles } = await build({
    absWorkingDir: TRANSLATION_DIR,
    entryPoints: [...entryFiles],
    bundle: true,
    platform: 'browser',
    format: 'esm',
    target: 'es2022',
    loader: { '.css': 'text' },
    outdir: 'fixture',
    write: false,
    logLevel: 'silent',
  })
  const entries = outputFiles.map((file) => ({ key: `./${basename(file.path, '.js')}`, code: file.text }))
  return page.evaluate(
    (modules) =>
      Object.fromEntries(
        modules.map(({ key, code }) => [key, URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))]),
      ),
    entries,
  )
}
