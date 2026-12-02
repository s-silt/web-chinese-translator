/** Verify built MV3 outputs, manifests, assets, locales, bundle hygiene, and release zips. */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { gzipSync } from 'node:zlib'

const OUT = '.output'
const TARGETS = ['chrome-mv3', 'edge-mv3', 'firefox-mv3'] as const
const LOCALES = ['en', 'ja', 'ko', 'zh_CN', 'zh_TW'] as const
const REQUIRED = ['popup.html', 'options.html', 'translate.html', 'cyber-hud.svg', 'background.js', 'content-scripts/content.js', 'content-scripts/turbo-bridge.js', 'web-translate.js', 'input-frame.js', 'locale-zh-cn.js', 'locale-zh-tw.js'] as const
const NO_VUE = new Set(['background.js', 'content-scripts/content.js', 'content-scripts/turbo-bridge.js', 'web-translate.js', 'input-frame.js'])
const errors: string[] = []
const ok = (cond: boolean, msg: string): void => { if (!cond) errors.push(msg) }
const walk = (dir: string, root = dir): string[] => existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(join(dir, e.name), root) : [relative(root, join(dir, e.name)).replaceAll('\\', '/')]) : []
const dictFiles = walk('public/dictionaries').filter((f) => f.endsWith('.json'))
const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }
const sizeOf = (buf: Buffer) => ({ raw: buf.length, gzip: gzipSync(buf).length })
const placeholders = (msg: { message?: string; placeholders?: Record<string, unknown> }) => [...new Set([...(Object.keys(msg.placeholders ?? {})), ...([...msg.message?.matchAll(/\$([A-Z0-9_]+)\$/g) ?? []].map((m) => m[1]!))])].sort().join(',')

const reportTargets: Record<string, unknown> = {}
for (const target of TARGETS) {
  const dir = join(OUT, target)
  const manifestPath = join(dir, 'manifest.json')
  ok(existsSync(manifestPath), `${target}: missing manifest.json`)
  if (!existsSync(manifestPath)) continue
  const rawManifest = readFileSync(manifestPath, 'utf8')
  const m = JSON.parse(rawManifest) as { manifest_version?: number; default_locale?: string; incognito?: string; background?: { service_worker?: string; scripts?: string[] }; permissions?: string[]; host_permissions?: string[]; icons?: Record<string, string>; action?: { default_icon?: Record<string, string> | string } }
  ok(m.manifest_version === 3 && m.default_locale === 'en' && m.incognito === 'not_allowed', `${target}: invalid MV3 base fields`)
  ok(target === 'firefox-mv3' ? m.background?.scripts?.includes('background.js') === true : m.background?.service_worker === 'background.js', `${target}: invalid background entry`)
  for (const h of ['https://github.com/*', 'https://gist.github.com/*', 'https://www.githubstatus.com/*']) ok(m.host_permissions?.includes(h) === true, `${target}: missing host_permission ${h}`)
  ok((m.permissions ?? []).includes('storage') && (m.permissions ?? []).includes('scripting'), `${target}: missing required permissions`)
  const icons = [...Object.values(m.icons ?? {}), ...(typeof m.action?.default_icon === 'string' ? [m.action.default_icon] : Object.values(m.action?.default_icon ?? {}))]
  for (const rel of [...new Set([...icons, ...REQUIRED])]) { const p = join(dir, rel); ok(existsSync(p) && statSync(p).size > 0, `${target}: missing or empty asset ${rel}`) }
  for (const html of ['popup.html', 'options.html', 'translate.html']) {
    const p = join(dir, html); if (!existsSync(p)) continue
    const body = readFileSync(p, 'utf8')
    ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(body), `${target}: inline <script> in ${html}`)
    for (const ref of [...body.matchAll(/<(?:script[^>]+src|link[^>]+href)=["']([^"']+)["']/gi)].map((x) => x[1]!)) {
      ok(!/^https?:\/\//i.test(ref), `${target}: remote asset URL ${ref} in ${html}`)
      if (!ref.startsWith('data:')) { const asset = join(dir, ref.replace(/^\//, '')); ok(existsSync(asset) && statSync(asset).size > 0, `${target}: missing HTML asset ${ref} in ${html}`) }
    }
  }
  for (const d of dictFiles) {
    const p = join(dir, 'dictionaries', d)
    try {
      const data: unknown = JSON.parse(readFileSync(p, 'utf8'))
      const source: unknown = JSON.parse(readFileSync(join('public', 'dictionaries', d), 'utf8'))
      const valid = typeof data === 'object' && data !== null && !Array.isArray(data) &&
        Object.entries(data).every(([key, value]) => key.trim() !== '' && typeof value === 'string' && value.trim() !== '')
      ok(valid && isDeepStrictEqual(data, source), `${target}: invalid or mismatched dictionary ${d}`)
    } catch {
      ok(false, `${target}: unreadable dictionary ${d}`)
    }
  }
  let baseKeys: string[] = []; const phByKey = new Map<string, string>()
  for (const loc of LOCALES) {
    const lp = join(dir, '_locales', loc, 'messages.json'); ok(existsSync(lp), `${target}: missing _locales/${loc}/messages.json`); if (!existsSync(lp)) continue
    const json = JSON.parse(readFileSync(lp, 'utf8')) as Record<string, { message?: string; placeholders?: Record<string, unknown> }>
    const keys = Object.keys(json).sort()
    if (loc === 'en') { baseKeys = keys; for (const k of keys) phByKey.set(k, placeholders(json[k]!)) }
    else { ok(keys.join(',') === baseKeys.join(','), `${target}: _locales/${loc} keys mismatch`); for (const k of keys) ok(placeholders(json[k]!) === phByKey.get(k), `${target}: _locales/${loc}.${k} placeholder mismatch`) }
  }
  for (const match of rawManifest.matchAll(/__MSG_([A-Za-z0-9_]+)__/g)) ok(baseKeys.includes(match[1]!), `${target}: unresolved __MSG_${match[1]}__`)
  const bundles: Record<string, { raw: number; gzip: number }> = {}
  let totalRaw = 0; let totalGzip = 0
  for (const rel of walk(dir)) {
    const buf = readFileSync(join(dir, rel)); totalRaw += buf.length; totalGzip += gzipSync(buf).length
    if (NO_VUE.has(rel) || rel.startsWith('locale-')) bundles[rel] = sizeOf(buf)
    if (!rel.endsWith('.js')) continue
    const js = buf.toString('utf8')
    ok(!/\beval\(|new Function\(/.test(js), `${target}: forbidden dynamic eval/Function in ${rel}`)
    if (NO_VUE.has(rel)) ok(!/createElementBlock|defineComponent|__v_isRef/.test(js), `${target}: Vue runtime leaked into ${rel}`)
  }
  reportTargets[target] = { files: walk(dir).length, dicts: dictFiles.length, total: { raw: totalRaw, gzip: totalGzip }, bundles }
}
const zips: Record<string, number> = {}
for (const kind of ['chrome', 'edge', 'firefox', 'sources']) {
  const name = `web-chinese-translator-${pkg.version}-${kind}.zip`; const zp = join(OUT, name)
  ok(existsSync(zp) && statSync(zp).size > 0 && readFileSync(zp).subarray(0, 4).toString('binary') === 'PK\x03\x04', `archive: invalid zip ${name}`)
  zips[name] = existsSync(zp) ? statSync(zp).size : 0
}
const out = { ok: errors.length === 0, errors, targets: reportTargets, zips }
process.stdout.write(process.argv.includes('--json') ? `${JSON.stringify(out, null, 2)}\n` : `preflight: ${errors.length === 0 ? 'PASS' : 'FAIL'} (${errors.length} errors)\n`)
if (errors.length > 0) { console.error(errors.join('\n')); process.exit(1) }
