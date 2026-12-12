/** Verify built MV3 outputs, manifests, assets, locales, bundle hygiene, and release zips. */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, posix, relative } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { gzipSync } from 'node:zlib'
import ts from 'typescript'
import JSZip from 'jszip'
import {
  BUILTIN_DICTIONARY_META,
  builtinHostPatterns,
  DICTIONARY_LANGUAGES,
} from '../src/translation/dictionaries/index'

const GITHUB_ORIGINS = ['https://github.com/*', 'https://gist.github.com/*', 'https://www.githubstatus.com/*'] as const
const CHROMIUM_HOSTS = [...GITHUB_ORIGINS, ...builtinHostPatterns()].sort()
const FIREFOX_HOSTS = [...GITHUB_ORIGINS].sort()
const CHROMIUM_PERMS = ['activeTab', 'alarms', 'contextMenus', 'scripting', 'storage'] as const
const FIREFOX_PERMS = ['scripting', 'storage'] as const

const OUT = '.output'
const TARGETS = ['chrome-mv3', 'edge-mv3', 'firefox-mv3'] as const
const LOCALES = ['en', 'ja', 'ko', 'zh_CN', 'zh_TW'] as const
const REQUIRED = [
  'popup.html',
  'options.html',
  'cyber-hud.svg',
  'background.js',
  'content-scripts/content.js',
  'content-scripts/turbo-bridge.js',
  'locale-zh-cn.js',
  'locale-zh-tw.js',
] as const
const CHROMIUM_ENTRIES = ['translate.html', 'web-translate.js', 'input-frame.js'] as const
const NO_VUE = new Set([
  'background.js',
  'content-scripts/content.js',
  'content-scripts/turbo-bridge.js',
  'web-translate.js',
  'input-frame.js',
])
const errors: string[] = []
const ok = (cond: boolean, msg: string): void => {
  if (!cond) errors.push(msg)
}
const walk = (dir: string, root = dir): string[] =>
  existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walk(join(dir, e.name), root) : [relative(root, join(dir, e.name)).replaceAll('\\', '/')],
      )
    : []
const dictFiles = walk('public/dictionaries').filter((f) => f.endsWith('.json'))
const expectedDictIds = [...BUILTIN_DICTIONARY_META.map((m) => m.id), 'common'].sort()
ok(DICTIONARY_LANGUAGES.length === 14, `dictionaries: expected 14 languages, got ${DICTIONARY_LANGUAGES.length}`)
ok(
  BUILTIN_DICTIONARY_META.length === 101,
  `dictionaries: expected 101 builtin sites, got ${BUILTIN_DICTIONARY_META.length}`,
)
ok(
  BUILTIN_DICTIONARY_META.filter((m) => m.optionalHost !== true).length === 27,
  'dictionaries: install-time sites must remain 27',
)
ok(
  readdirSync('public/dictionaries').sort().join(',') === [...DICTIONARY_LANGUAGES].sort().join(','),
  'dictionaries: language directories mismatch DICTIONARY_LANGUAGES',
)
const zhDictKeys = new Map<string, string>()
for (const id of expectedDictIds) {
  const p = join('public', 'dictionaries', 'zh-CN', `${id}.json`)
  if (existsSync(p))
    zhDictKeys.set(
      id,
      Object.keys(JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>)
        .sort()
        .join('\0'),
    )
}
for (const lang of DICTIONARY_LANGUAGES) {
  const actualIds = existsSync(join('public', 'dictionaries', lang))
    ? readdirSync(join('public', 'dictionaries', lang))
        .filter((f) => f.endsWith('.json'))
        .map((f) => f.slice(0, -5))
        .sort()
    : []
  ok(
    actualIds.join(',') === expectedDictIds.join(','),
    `dictionaries/${lang}: table set mismatch (${actualIds.length} vs ${expectedDictIds.length})`,
  )
  for (const id of actualIds) {
    const table = JSON.parse(readFileSync(join('public', 'dictionaries', lang, `${id}.json`), 'utf8')) as Record<
      string,
      unknown
    >
    ok(
      Object.keys(table).sort().join('\0') === zhDictKeys.get(id),
      `dictionaries/${lang}/${id}.json: key parity mismatch with zh-CN`,
    )
  }
}
ok(
  dictFiles.length === DICTIONARY_LANGUAGES.length * expectedDictIds.length,
  `dictionaries: expected ${DICTIONARY_LANGUAGES.length * expectedDictIds.length} files, got ${dictFiles.length}`,
)
const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }
const sizeOf = (buf: Buffer) => ({ raw: buf.length, gzip: gzipSync(buf).length })
const placeholders = (msg: { message?: string; placeholders?: Record<string, unknown> }) =>
  [
    ...new Set([
      ...Object.keys(msg.placeholders ?? {}),
      ...[...(msg.message?.matchAll(/\$([A-Z0-9_]+)\$/g) ?? [])].map((m) => m[1]!),
    ]),
  ]
    .sort()
    .join(',')

// Walk the actual emitted dependency graph. Vite emits ?worker&url as a string constant
// which is later passed to audioWorklet.addModule; it is a dependency even without an import.
function inspectOffscreenScripts(dir: string, target: string, roots: readonly string[]): Set<string> {
  const visited = new Set<string>()
  const processors = new Set<string>(),
    worklets = new Set<string>()
  function visit(rel: string) {
    if (visited.has(rel)) return
    visited.add(rel)
    const path = join(dir, rel)
    if (!existsSync(path) || !statSync(path).isFile()) {
      ok(false, `${target}: missing offscreen dependency ${rel}`)
      return
    }
    const source = ts.createSourceFile(rel, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS)
    const moduleUrls = new Map<string, string>()
    for (const statement of source.statements) {
      if (!ts.isVariableStatement(statement)) continue
      for (const binding of statement.declarationList.declarations) {
        if (ts.isIdentifier(binding.name) && binding.initializer && ts.isStringLiteralLike(binding.initializer))
          moduleUrls.set(binding.name.text, binding.initializer.text)
      }
    }
    function dependency(specifier: string) {
      const valid = /^(?:\.{1,2}\/|\/(?!\/))[^\\?#:]+\.m?js$/.test(specifier)
      const child = specifier.startsWith('/')
        ? posix.normalize(specifier.slice(1))
        : posix.join(posix.dirname(rel), specifier)
      if (!valid || child.startsWith('../')) {
        ok(false, `${target}: non-local offscreen dependency in ${rel}: ${specifier}`)
        return
      }
      visit(child)
      return child
    }
    function examine(node: ts.Node) {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        const ref = node.moduleSpecifier
        if (ref && ts.isStringLiteralLike(ref)) dependency(ref.text)
      } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        const ref = node.arguments[0]
        if (ref && ts.isStringLiteralLike(ref)) dependency(ref.text)
        else ok(false, `${target}: unresolved dynamic offscreen import in ${rel}`)
      } else if (ts.isStringLiteralLike(node) && /\.m?js(?:[?#].*)?$/.test(node.text)) {
        dependency(node.text)
      } else if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === 'addModule'
      ) {
        const ref = node.arguments[0]
        const url =
          ref && (ts.isStringLiteralLike(ref) ? ref.text : ts.isIdentifier(ref) ? moduleUrls.get(ref.text) : undefined)
        const child = url && dependency(url)
        if (child) worklets.add(child)
        else ok(false, `${target}: unresolved or remote AudioWorklet module in ${rel}`)
      } else if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'registerProcessor'
      ) {
        processors.add(rel)
      }
      ts.forEachChild(node, examine)
    }
    examine(source)
  }
  roots.forEach(visit)
  ok(
    worklets.size > 0 && [...worklets].every((rel) => processors.has(rel)),
    `${target}: offscreen graph has an invalid AudioWorklet processor`,
  )
  return visited
}

const reportTargets: Record<string, unknown> = {}
for (const target of TARGETS) {
  const dir = join(OUT, target)
  const manifestPath = join(dir, 'manifest.json')
  ok(existsSync(manifestPath), `${target}: missing manifest.json`)
  if (!existsSync(manifestPath)) continue
  const rawManifest = readFileSync(manifestPath, 'utf8')
  const m = JSON.parse(rawManifest) as {
    manifest_version?: number
    default_locale?: string
    incognito?: string
    background?: { service_worker?: string; scripts?: string[] }
    permissions?: string[]
    optional_permissions?: string[]
    host_permissions?: string[]
    optional_host_permissions?: string[]
    icons?: Record<string, string>
    action?: { default_icon?: Record<string, string> | string }
  }
  ok(
    m.manifest_version === 3 && m.default_locale === 'en' && m.incognito === 'not_allowed',
    `${target}: invalid MV3 base fields`,
  )
  ok(
    target === 'firefox-mv3'
      ? m.background?.scripts?.includes('background.js') === true
      : m.background?.service_worker === 'background.js',
    `${target}: invalid background entry`,
  )
  const audio = target !== 'firefox-mv3'
  const expectedHosts = audio ? CHROMIUM_HOSTS : FIREFOX_HOSTS
  const expectedPerms = audio ? CHROMIUM_PERMS : FIREFOX_PERMS
  const expectedOptionalHosts = audio ? ['http://*/*', 'https://*/*'] : []
  const expectedOptionalPerms = audio ? ['offscreen', 'tabCapture'] : []
  ok(
    [...(m.host_permissions ?? [])].sort().join(',') === expectedHosts.join(','),
    `${target}: exact host_permissions mismatch (${(m.host_permissions ?? []).length} vs ${expectedHosts.length})`,
  )
  ok([...(m.permissions ?? [])].sort().join(',') === expectedPerms.join(','), `${target}: exact permissions mismatch`)
  ok(
    [...(m.optional_host_permissions ?? [])].sort().join(',') === expectedOptionalHosts.join(','),
    `${target}: exact optional_host_permissions mismatch`,
  )
  ok(
    [...(m.optional_permissions ?? [])].sort().join(',') === expectedOptionalPerms.join(','),
    `${target}: exact optional_permissions mismatch`,
  )
  const icons = [
    ...Object.values(m.icons ?? {}),
    ...(typeof m.action?.default_icon === 'string'
      ? [m.action.default_icon]
      : Object.values(m.action?.default_icon ?? {})),
  ]
  for (const rel of [...new Set([...icons, ...REQUIRED])]) {
    const p = join(dir, rel)
    ok(existsSync(p) && statSync(p).size > 0, `${target}: missing or empty asset ${rel}`)
  }
  const noVue = new Set(NO_VUE)
  const roots: string[] = []
  for (const file of CHROMIUM_ENTRIES)
    ok(existsSync(join(dir, file)) === audio, `${target}: invalid target-specific entry ${file}`)
  for (const permission of ['tabCapture', 'offscreen']) {
    ok(
      !m.permissions?.includes(permission) && !!m.optional_permissions?.includes(permission) === audio,
      `${target}: invalid ${permission} scope`,
    )
  }
  ok(existsSync(join(dir, 'offscreen.html')) === audio, `${target}: offscreen entrypoint`)
  if (!audio) ok(!/\btabCapture\b|\boffscreen\b/i.test(rawManifest), `${target}: Chromium capture API in manifest`)
  for (const html of ['popup.html', 'options.html', ...(audio ? ['translate.html', 'offscreen.html'] : [])]) {
    const p = join(dir, html)
    if (!existsSync(p)) continue
    const body = readFileSync(p, 'utf8')
    ok(!/<script(?![^>]*\bsrc=)[^>]*>/i.test(body), `${target}: inline <script> in ${html}`)
    for (const ref of [...body.matchAll(/<(?:script[^>]+src|link[^>]+href)=["']([^"']+)["']/gi)].map((x) => x[1]!)) {
      ok(!/^https?:\/\//i.test(ref), `${target}: remote asset URL ${ref} in ${html}`)
      if (!ref.startsWith('data:')) {
        const rel = ref.replace(/^\//, ''),
          asset = join(dir, rel)
        ok(existsSync(asset) && statSync(asset).size > 0, `${target}: missing HTML asset ${ref} in ${html}`)
        if (html === 'offscreen.html' && rel.endsWith('.js')) roots.push(rel)
      }
    }
  }
  if (audio) for (const rel of inspectOffscreenScripts(dir, target, roots)) noVue.add(rel)
  if (audio) {
    const builtDictFiles = walk(join(dir, 'dictionaries'))
    ok(
      builtDictFiles.length === dictFiles.length,
      `${target}: expected ${dictFiles.length} built dictionaries, got ${builtDictFiles.length}`,
    )
    for (const d of dictFiles) {
      const p = join(dir, 'dictionaries', d)
      try {
        const data: unknown = JSON.parse(readFileSync(p, 'utf8'))
        const source: unknown = JSON.parse(readFileSync(join('public', 'dictionaries', d), 'utf8'))
        const valid =
          typeof data === 'object' &&
          data !== null &&
          !Array.isArray(data) &&
          Object.entries(data).every(
            ([key, value]) => key.trim() !== '' && typeof value === 'string' && value.trim() !== '',
          )
        ok(valid && isDeepStrictEqual(data, source), `${target}: invalid or mismatched dictionary ${d}`)
      } catch {
        ok(false, `${target}: unreadable dictionary ${d}`)
      }
    }
  } else {
    ok(
      !existsSync(join(dir, 'dictionaries')) && !walk(dir).some((rel) => rel.startsWith('dictionaries/')),
      `${target}: unexpected dictionaries/ directory`,
    )
  }
  let baseKeys: string[] = []
  const phByKey = new Map<string, string>()
  for (const loc of LOCALES) {
    const lp = join(dir, '_locales', loc, 'messages.json')
    ok(existsSync(lp), `${target}: missing _locales/${loc}/messages.json`)
    if (!existsSync(lp)) continue
    const json = JSON.parse(readFileSync(lp, 'utf8')) as Record<
      string,
      { message?: string; placeholders?: Record<string, unknown> }
    >
    const keys = Object.keys(json).sort()
    if (loc === 'en') {
      baseKeys = keys
      for (const k of keys) phByKey.set(k, placeholders(json[k]!))
    } else {
      ok(keys.join(',') === baseKeys.join(','), `${target}: _locales/${loc} keys mismatch`)
      for (const k of keys)
        ok(placeholders(json[k]!) === phByKey.get(k), `${target}: _locales/${loc}.${k} placeholder mismatch`)
    }
  }
  for (const match of rawManifest.matchAll(/__MSG_([A-Za-z0-9_]+)__/g))
    ok(baseKeys.includes(match[1]!), `${target}: unresolved __MSG_${match[1]}__`)
  const bundles: Record<string, { raw: number; gzip: number }> = {}
  let totalRaw = 0
  let totalGzip = 0
  for (const rel of walk(dir)) {
    const buf = readFileSync(join(dir, rel))
    totalRaw += buf.length
    totalGzip += gzipSync(buf).length
    if (noVue.has(rel) || rel.startsWith('locale-')) bundles[rel] = sizeOf(buf)
    if (!rel.endsWith('.js')) continue
    const js = buf.toString('utf8')
    ok(!/\beval\(|new Function\(/.test(js), `${target}: forbidden dynamic eval/Function in ${rel}`)
    if (noVue.has(rel))
      ok(!/createElementBlock|defineComponent|__v_isRef/.test(js), `${target}: Vue runtime leaked into ${rel}`)
    if (!audio)
      ok(
        !/\btabCapture\b|\boffscreen\b|OFFSCREEN_DOCUMENT|getMediaStreamId|wt:(?:video|media-|translate|learn-)|asrBaseUrl|documentPictureInPicture|CSS\.highlights|wt-vocab-vault|local:(?:languagePreferences|learningSettings)/.test(
          js,
        ),
        `${target}: Chromium model, capture, or learning code in ${rel}`,
      )
  }
  reportTargets[target] = {
    files: walk(dir).length,
    dicts: walk(join(dir, 'dictionaries')).length,
    total: { raw: totalRaw, gzip: totalGzip },
    bundles,
  }
}
const zips: Record<string, number> = {}
for (const kind of ['chrome', 'edge', 'firefox', 'sources']) {
  const name = `web-chinese-translator-${pkg.version}-${kind}.zip`
  const zp = join(OUT, name)
  ok(
    existsSync(zp) && statSync(zp).size > 0 && readFileSync(zp).subarray(0, 4).toString('binary') === 'PK\x03\x04',
    `archive: invalid zip ${name}`,
  )
  zips[name] = existsSync(zp) ? statSync(zp).size : 0
  if (kind === 'sources' || !existsSync(zp)) continue
  const folder = join(OUT, `${kind}-mv3`)
  try {
    const zip = await JSZip.loadAsync(readFileSync(zp), { checkCRC32: true })
    if (kind === 'firefox') {
      ok(
        !Object.keys(zip.files).some(
          (entryName) => entryName === 'dictionaries' || entryName.startsWith('dictionaries/'),
        ),
        `archive: ${name} must not contain dictionaries/`,
      )
    }
    const files = Object.values(zip.files).filter((entry) => !entry.dir)
    const wanted = new Set(walk(folder))
    for (const entry of files) {
      if (entry.unsafeOriginalName !== entry.name || !wanted.delete(entry.name)) {
        ok(false, `archive: unexpected file in ${name}: ${entry.name}`)
        continue
      }
      ok(
        (await entry.async('nodebuffer')).equals(readFileSync(join(folder, entry.name))),
        `archive: ${name} differs from build at ${entry.name}`,
      )
    }
    for (const missing of wanted) ok(false, `archive: ${name} is missing ${missing}`)
  } catch {
    ok(false, `archive: could not validate contents of ${name}`)
  }
}
const out = { ok: errors.length === 0, errors, targets: reportTargets, zips }
process.stdout.write(
  process.argv.includes('--json')
    ? `${JSON.stringify(out, null, 2)}\n`
    : `preflight: ${errors.length === 0 ? 'PASS' : 'FAIL'} (${errors.length} errors)\n`,
)
if (errors.length > 0) {
  console.error(errors.join('\n'))
  process.exit(1)
}
