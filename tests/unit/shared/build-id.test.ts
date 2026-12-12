import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BuildOutput, ConfigEnv, ResolvedPublicFile, UserManifest, UserManifestFn, Wxt } from 'wxt'

// 只取配置对象，不加载 WXT
vi.mock('wxt', () => ({ defineConfig: (config: unknown) => config }))

/** 重新加载 wxt.config.ts：构建标识按模块缓存 */
async function loadConfig(): Promise<typeof import('../../../wxt.config')> {
  vi.resetModules()
  return import('../../../wxt.config')
}

const ENV = { mode: 'production', command: 'build', browser: 'chrome', manifestVersion: 3 } as ConfigEnv

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('构建标识（wxt.config.ts）', () => {
  it.each([
    'src/.DS_Store',
    'src/core/.cache/a.ts',
    '.output/firefox-mv3/content-scripts/content.js',
    'node_modules/wxt/package.json',
    'src/core/__tests__/a.ts',
    'src/core/matcher.test.ts',
    'scripts/harvest.spec.mjs',
    'web-ext.config.ts',
    'src/web-ext.config.ts',
    'scripts/colab-opt/align.py',
    'scripts/dict-pro/translate.py',
    'scripts/framework-ui/crawler.ts',
    'scripts/lang-learn/train-langid.py',
    'scripts/video-trans/colab-asr-server.py',
    'scripts/bench.ts',
    'docs/ui-redesign.md',
    'src/entrypoints/input-frame.ts',
    'src/entrypoints/web-translate.ts',
  ])('与 WXT 源码包相同的排除项：%s', async (path) => {
    const { excludedFromSources } = await loadConfig()
    expect(excludedFromSources(path)).toBe(true)
  })

  it.each([
    'src/entrypoints/content.ts',
    'public/_locales/en/messages.json',
    'src/core/latest.ts',
    'scripts/pack-tables.ts',
    'scripts/strip-vue-static-content.ts',
    'scripts/preflight.ts',
    'scripts/check-locale.ts',
    'scripts/check-parity.ts',
    'scripts/locale-source-check.ts',
    'scripts/locale-wiring.ts',
    'scripts/pack-crx.ts',
    'scripts/crx.ts',
    'scripts/render-icons.ts',
    'scripts/icon-raster.ts',
    'scripts/data/simplified-only.ts',
    'docs/PRIVACY.md',
    'LICENSE',
  ])('收入：%s', async (path) => {
    const { excludedFromSources } = await loadConfig()
    expect(excludedFromSources(path)).toBe(false)
  })

  it('按路径排序，逐个写入「路径 + \\0 + 原始字节 + \\0」，sha256 取前 12 位', async () => {
    const { computeBuildId } = await loadConfig()
    const hash = createHash('sha256')
    for (const file of ['LICENSE', 'tsconfig.json']) {
      hash.update(file).update('\0').update(readFileSync(file)).update('\0')
    }
    expect(computeBuildId(['tsconfig.json', 'LICENSE'])).toBe(hash.digest('hex').slice(0, 12))
  })

  it('同一份源码各次相同；目录逐个文件计入，不存在的路径跳过', async () => {
    const { computeBuildId } = await loadConfig()
    const id = computeBuildId(['public/_locales'])
    expect(id).toMatch(/^[0-9a-f]{12}$/)
    expect(computeBuildId(['public/_locales', 'missing-directory'])).toBe(id)
    expect(computeBuildId(['public/_locales', 'LICENSE'])).not.toBe(id)
  })

  it('与当前目录无关：按 wxt.config.ts 所在目录（项目根目录）读取', async () => {
    const { computeBuildId } = await loadConfig()
    const sources = ['public/_locales', 'LICENSE', 'tsconfig.json']
    const id = computeBuildId(sources)
    const cwd = process.cwd()
    process.chdir(`${cwd}/public`)
    try {
      expect(computeBuildId(sources)).toBe(id)
    } finally {
      process.chdir(cwd)
    }
  })

  it('源码包与构建标识用同一份路径列表与排除规则', async () => {
    const { default: config, EXCLUDED_SOURCE_GLOBS, SOURCES } = await loadConfig()
    expect(config.zip?.includeSources).toBe(SOURCES)
    expect(config.zip?.excludeSources).toBe(EXCLUDED_SOURCE_GLOBS)
  })

  it('所有声明排除 Firefox 的入口文件均被 excludedFromSources 同步跳过，防止 sources.zip 构建标识漂移', async () => {
    const { excludedFromSources } = await loadConfig()
    const walkEntries = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const rel = `${dir}/${entry.name}`
        return entry.isDirectory() ? walkEntries(rel) : [rel]
      })
    for (const rel of walkEntries('src/entrypoints')) {
      if (!/\.(ts|html)$/.test(rel)) continue
      const text = readFileSync(rel, 'utf8')
      const skipsFirefox =
        /exclude:\s*\[[^\]]*['"]firefox['"]/.test(text) ||
        /name=["'](?:wxt|manifest)\.exclude["'][^>]*firefox/i.test(text)
      expect(excludedFromSources(rel), rel).toBe(skipsFirefox)
    }
  })

  it('GCN_BUILD_ID 可覆盖；同一次构建的各步骤共用第一次的结果', async () => {
    vi.stubEnv('GCN_BUILD_ID', 'fixed-build')
    const { default: config } = await loadConfig()
    expect((await config.vite!(ENV)).define).toEqual({ __GCN_BUILD_ID__: '"fixed-build"' })
    vi.stubEnv('GCN_BUILD_ID', 'other-build')
    expect((await config.vite!(ENV)).define).toEqual({ __GCN_BUILD_ID__: '"fixed-build"' })
  })

  it.each([
    ['wxt build', ENV],
    ['wxt dev', { ...ENV, mode: 'development', command: 'serve' } as ConfigEnv],
  ])('%s：构建时压缩词典的词条表（scripts/pack-tables.ts），插件不限定命令', async (_, env) => {
    const { default: config } = await loadConfig()
    const plugins = (await config.vite!(env)).plugins ?? []
    const plugin = plugins.find((item) => item && 'name' in item && item.name === 'github-chinese:pack-tables')
    expect(plugin).toBeDefined()
    // 不设 apply：开发版与正式版的词条表是同一种形态
    expect(plugin && 'apply' in plugin ? plugin.apply : undefined).toBeUndefined()
  })
})

describe('清单权限', () => {
  it.each(['chrome', 'edge', 'firefox'])(
    '%s：权限按浏览器功能区分；不申请历史、tabs；快捷键只在 Chromium 声明',
    async (browser) => {
      const { default: config } = await loadConfig()
      const manifest = (await (config.manifest as UserManifestFn)({ ...ENV, browser })) as UserManifest
      expect(manifest.permissions).toEqual(
        browser === 'firefox'
          ? ['storage', 'scripting']
          : ['storage', 'scripting', 'activeTab', 'contextMenus', 'alarms'],
      )
      expect(manifest.optional_host_permissions).toEqual(browser === 'firefox' ? [] : ['https://*/*', 'http://*/*'])
      // 网页翻译功能只在 Chromium 构建里：翻译/恢复本页与翻译选中文字两条命令，描述走 _locales
      if (browser === 'firefox') {
        expect(manifest.commands).toBeUndefined()
        expect(manifest.browser_specific_settings?.gecko?.id).toMatch(
          /^\{[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\}$/,
        )
        expect(manifest.browser_specific_settings?.gecko?.id).not.toBe('{4f5a7e2d-8b39-4c64-b87b-64cf6ba2987f}')
      } else {
        expect(Object.keys(manifest.commands ?? {})).toEqual(['toggle-page-translation', 'translate-selection'])
        expect(manifest.commands?.['toggle-page-translation']).toEqual({
          suggested_key: { default: 'Alt+T' },
          description: '__MSG_cmdTogglePage__',
        })
        expect(manifest.commands?.['translate-selection']).toEqual({
          suggested_key: { default: 'Alt+S' },
          description: '__MSG_cmdTranslateSelection__',
        })
        expect(manifest.commands?.['translate-input']).toBeUndefined()
      }
    },
  )
})

describe('Firefox 构建剔除静态网页词典', () => {
  it('SOURCES 仍完整保留 public 以保证 AMO 源码包构建标识一致', async () => {
    const { SOURCES, excludedFromSources } = await loadConfig()
    expect(SOURCES).toContain('public')
    expect(excludedFromSources('public/dictionaries/zh-CN/common.json')).toBe(false)
  })

  it.each(['chrome', 'edge', 'firefox'])('%s：仅 Firefox 过滤并清理输出目录中的 dictionaries/', async (browser) => {
    const { default: config } = await loadConfig()
    const tempOut = mkdtempSync(join(tmpdir(), `wct-build-id-${browser}-`))
    try {
      const dictDir = join(tempOut, 'dictionaries', 'zh-CN')
      mkdirSync(dictDir, { recursive: true })
      writeFileSync(join(dictDir, 'common.json'), '{"Settings":"设置"}', 'utf8')
      writeFileSync(join(tempOut, 'cyber-hud.svg'), '<svg/>', 'utf8')

      const files: ResolvedPublicFile[] = [
        { absoluteSrc: '/p/_locales/en/messages.json', relativeDest: '_locales/en/messages.json' },
        { absoluteSrc: '/p/dictionaries/zh-CN/common.json', relativeDest: 'dictionaries/zh-CN/common.json' },
        { absoluteSrc: '/p/dictionaries/ja/github.json', relativeDest: 'dictionaries\\ja\\github.json' },
        { absoluteSrc: '/p/icon/48.png', relativeDest: 'icon/48.png' },
      ]
      const output: BuildOutput = {
        manifest: {} as BuildOutput['manifest'],
        publicAssets: [
          { type: 'asset', fileName: '_locales/en/messages.json' },
          { type: 'asset', fileName: 'dictionaries/zh-CN/common.json' },
          { type: 'asset', fileName: 'dictionaries\\ja\\github.json' },
        ],
        steps: [],
      }
      const wxtStub = { config: { browser, outDir: tempOut } } as unknown as Wxt
      const hooks = config.hooks as {
        'build:publicAssets'?: (wxt: Wxt, files: ResolvedPublicFile[]) => void | Promise<void>
        'build:done'?: (wxt: Wxt, output: Readonly<BuildOutput>) => void | Promise<void>
      }

      await hooks['build:publicAssets']!(wxtStub, files)
      await hooks['build:done']!(wxtStub, output)

      if (browser === 'firefox') {
        expect(files.map((item) => item.relativeDest)).toEqual(['_locales/en/messages.json', 'icon/48.png'])
        expect(output.publicAssets.map((item) => item.fileName)).toEqual(['_locales/en/messages.json'])
        expect(existsSync(join(tempOut, 'dictionaries'))).toBe(false)
        expect(existsSync(join(tempOut, 'cyber-hud.svg'))).toBe(true)
      } else {
        expect(files).toHaveLength(4)
        expect(output.publicAssets).toHaveLength(3)
        expect(existsSync(join(tempOut, 'dictionaries', 'zh-CN', 'common.json'))).toBe(true)
      }
    } finally {
      rmSync(tempOut, { recursive: true, force: true })
    }
  })
})
