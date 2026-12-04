/** bun scripts/framework-ui/crawler-pack.ts packet-directory
 * Produces a source allowlist from the import graph. Run crawler-cloud.py to execute it.
 */
import { copyFileSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { build } from 'esbuild'

const out = resolve(process.argv[2]!)
const files = await build({
  entryPoints: ['scripts/framework-ui/crawler.ts', 'scripts/framework-ui/crawler-observe.ts'],
  platform: 'node',
  format: 'esm',
  packages: 'external',
  bundle: true,
  write: false,
  outdir: 'unused',
  metafile: true,
  logLevel: 'silent',
})
for (const name of [...Object.keys(files.metafile.inputs), 'scripts/harvest-urls.json']) {
  if (name.includes('..') || !/^(scripts|src|public)\//.test(name)) throw Error('Unexpected input ' + name)
  const dest = join(out, name)
  mkdirSync(dirname(dest), { recursive: true })
  copyFileSync(name, dest)
}
