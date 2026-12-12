import { builtinHostPatterns } from './src/translation/dictionaries/index'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig } from 'wxt'
import { packTablesPlugin } from './scripts/pack-tables'
import { stripVueStaticContentPlugin, VUE_COMPILER_OPTIONS } from './scripts/strip-vue-static-content'

/** 本项目 Firefox 扩展 ID；上架 AMO 后不可更改 */
const GECKO_ID = '{ca6c9efb-1c42-4d16-a4de-696758c81d7e}'

/** 扩展生效的站点（含 GitHub 状态页），与 src/shared/github.ts 保持一致 */
export const GITHUB_ORIGINS = ['https://github.com/*', 'https://gist.github.com/*', 'https://www.githubstatus.com/*']

/** 源码包（AMO 审核用）收入的路径，也是构建标识的计算范围 */
export const SOURCES = [
  'src',
  'public',
  'scripts',
  'docs',
  'package.json',
  'bun.lock',
  'wxt.config.ts',
  'tsconfig.json',
  'README.md',
  'LICENSE',
]

/** 纯离线实验、语料训练与词表批处理脚本子目录（构建期不依赖，不收入 AMO sources.zip） */
const EXCLUDED_SOURCE_DIRS = new Set([
  'scripts/colab-opt',
  'scripts/dict-pro',
  'scripts/framework-ui',
  'scripts/lang-learn',
  'scripts/video-trans',
])

/** 纯离线采集、压测、E2E 运行器与内部设计草稿（不收入 AMO sources.zip） */
const EXCLUDED_SOURCE_FILES = new Set([
  'scripts/bench.ts',
  'scripts/content.ts',
  'scripts/coverage.ts',
  'scripts/harvest.ts',
  'scripts/harvest-extract.ts',
  'scripts/harvest-urls.json',
  'scripts/loc.ts',
  'scripts/run-e2e.mjs',
  'docs/ui-redesign.md',
])

/**
 * Firefox 构建跳过的仅 Chromium 入口文件：WXT 打包 Firefox sources.zip 时自动过滤 skippedEntrypoints，
 * 计算构建标识时同步跳过，确保主仓与解压后的 sources.zip 构建出完全一致的 __GCN_BUILD_ID__
 */
const FIREFOX_SKIPPED_ENTRYPOINTS = new Set([
  'src/entrypoints/input-frame.ts',
  'src/entrypoints/offscreen/index.html',
  'src/entrypoints/translate/index.html',
  'src/entrypoints/web-translate.ts',
])

/** 供 zip.excludeSources 使用的源码包附加排除规则 */
export const EXCLUDED_SOURCE_GLOBS = [...[...EXCLUDED_SOURCE_DIRS].map((dir) => `${dir}/**`), ...EXCLUDED_SOURCE_FILES]

/**
 * 源码包不收的路径，同 WXT 打包源码的默认排除（任一段以 . 开头、node_modules、__tests__、
 * 测试文件 *.test.* / *.spec.*、web-ext.config.ts、Firefox 跳过的入口）及离线实验脚本与内部设计草稿。
 * 计算构建标识时同样跳过，审核者解压源码包后算出的相同
 */
export function excludedFromSources(path: string): boolean {
  const normalized = path.replaceAll('\\', '/')
  const segments = normalized.split('/')
  const name = segments.at(-1) ?? ''
  if (
    EXCLUDED_SOURCE_FILES.has(normalized) ||
    FIREFOX_SKIPPED_ENTRYPOINTS.has(normalized) ||
    EXCLUDED_SOURCE_DIRS.has(normalized) ||
    (segments.length >= 2 && EXCLUDED_SOURCE_DIRS.has(`${segments[0]}/${segments[1]}`))
  ) {
    return true
  }
  return (
    segments.some((segment) => segment.startsWith('.') || segment === 'node_modules' || segment === '__tests__') ||
    /\.(test|spec)\./.test(name) ||
    name === 'web-ext.config.ts'
  )
}

/**
 * 项目根目录（本文件所在目录），即 WXT 的根目录与源码包的根目录。构建标识按它读取源码：
 * 命令行可指定根目录（`wxt build <root>`），当前目录不一定是项目根目录
 */
const ROOT = import.meta.dirname

/** 路径下源码包收入的文件（相对项目根目录的 posix 路径） */
function sourceFiles(path: string): string[] {
  const absolute = `${ROOT}/${path}`
  if (excludedFromSources(path) || !existsSync(absolute)) return []
  const stat = statSync(absolute)
  if (stat.isFile()) return [path]
  if (!stat.isDirectory()) return []
  return walkDirectory(path, absolute)
}

function walkDirectory(prefix: string, absoluteDir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(absoluteDir, { withFileTypes: true })) {
    const rel = `${prefix}/${entry.name}`
    if (excludedFromSources(rel)) continue
    if (entry.isFile()) files.push(rel)
    else if (entry.isDirectory()) files.push(...walkDirectory(rel, `${absoluteDir}/${entry.name}`))
    else if (entry.isSymbolicLink()) files.push(...sourceFiles(rel))
  }
  return files
}

/**
 * 构建标识（见 src/shared/build-id.ts）：源码包内文件的内容哈希。源码不同则不同，
 * 同一份源码的各次构建相同（AMO 审核要求可复现），与当前目录无关。
 * 按路径排序，逐个写入「路径 + \0 + 原始字节 + \0」，sha256 取前 12 位
 */
export function computeBuildId(sources: readonly string[] = SOURCES): string {
  const hash = createHash('sha256')
  for (const file of sources.flatMap(sourceFiles).sort()) {
    const content = readFileSync(`${ROOT}/${file}`)
    hash.update(file).update('\0').update(content).update('\0')
  }
  return hash.digest('hex').slice(0, 12)
}

/** 构建标识：第一次用到时计算，同一次构建的各脚本共用；环境变量 GCN_BUILD_ID 可覆盖 */
let buildId: string | undefined

export default defineConfig({
  srcDir: 'src',
  modules: ['@wxt-dev/module-vue'],
  // 模板不生成字符串化的静态片段，Vue 运行时插入它们的 innerHTML 代码随之去掉（见 scripts/strip-vue-static-content.ts）
  vue: { vite: { template: { compilerOptions: VUE_COMPILER_OPTIONS } } },
  vite: ({ browser }) => {
    buildId ??= process.env.GCN_BUILD_ID || computeBuildId()
    return {
      define: { __GCN_BUILD_ID__: JSON.stringify(buildId) },
      plugins: [
        // 词典的 static / scoped 表改写成字符串，缩短词典脚本在 document_start 的编译与执行（见 scripts/pack-tables.ts）
        packTablesPlugin(`${ROOT}/src/locales`, browser),
        stripVueStaticContentPlugin(),
      ],
    }
  },
  // 三个浏览器统一使用 MV3
  manifestVersion: 3,
  manifest: ({ browser }) => ({
    // 名称、描述随浏览器界面语言（public/_locales），没有对应语言时用英文
    name: '__MSG_extName__',
    description: browser === 'firefox' ? '__MSG_extDescriptionFirefox__' : '__MSG_extDescription__',
    default_locale: 'en',
    incognito: 'not_allowed',
    // scripting：按当前语言注册词典内容脚本（页面开始解析前就绪），动态导入失败（Firefox 不动态导入）时注入词典脚本；
    // Chromium 安装、更新后向已打开的 GitHub 标签页注入脚本（Firefox 自动注入）。Firefox 的 scripting 无安装、更新提示
    permissions:
      browser === 'firefox'
        ? ['storage', 'scripting']
        : ['storage', 'scripting', 'activeTab', 'contextMenus', 'alarms'],
    ...(browser === 'firefox' ? {} : { optional_permissions: ['tabCapture', 'offscreen'] }),
    host_permissions: browser === 'firefox' ? [...GITHUB_ORIGINS] : [...GITHUB_ORIGINS, ...builtinHostPatterns()],
    optional_host_permissions: browser === 'firefox' ? [] : ['https://*/*', 'http://*/*'],
    action: {
      default_title: '__MSG_extName__',
    },
    // 词典脚本由内容脚本动态导入（见 src/shared/locale-loader.ts），只对 GitHub 页面开放，用会话随机地址，
    // 页面无法据固定地址探测扩展。Firefox 不动态导入（改请后台注入），不开放
    ...(browser === 'firefox'
      ? {
          web_accessible_resources: [
            { resources: ['icon/48.png'], matches: ['http://*/*', 'https://*/*'], use_dynamic_url: true },
          ],
        }
      : {
          minimum_chrome_version: '116',
          commands: {
            'toggle-page-translation': { suggested_key: { default: 'Alt+T' }, description: '__MSG_cmdTogglePage__' },
            'translate-selection': {
              suggested_key: { default: 'Alt+S' },
              description: '__MSG_cmdTranslateSelection__',
            },
          },
          web_accessible_resources: [
            { resources: ['locale-*.js'], matches: GITHUB_ORIGINS, use_dynamic_url: true },
            { resources: ['icon/48.png'], matches: ['http://*/*', 'https://*/*'], use_dynamic_url: true },
          ],
        }),
    ...(browser === 'firefox'
      ? {
          browser_specific_settings: {
            gecko: {
              id: GECKO_ID,
              strict_min_version: '140.0',
              data_collection_permissions: { required: ['none'] },
            },
            // Android 版从 142 起支持 data_collection_permissions
            gecko_android: {
              strict_min_version: '142.0',
            },
          },
        }
      : {}),
  }),
  hooks: {
    'build:publicAssets': (wxt, files) => {
      if (wxt.config.browser !== 'firefox') return
      for (let i = files.length - 1; i >= 0; i -= 1) {
        if (/^dictionaries[\\/]/.test(files[i]!.relativeDest)) files.splice(i, 1)
      }
    },
    'build:done': (wxt, output) => {
      if (wxt.config.browser !== 'firefox') return
      for (let i = output.publicAssets.length - 1; i >= 0; i -= 1) {
        if (/^dictionaries[\\/]/.test(output.publicAssets[i]!.fileName)) output.publicAssets.splice(i, 1)
      }
      rmSync(join(wxt.config.outDir, 'dictionaries'), { recursive: true, force: true })
    },
  },
  zip: {
    includeSources: SOURCES,
    excludeSources: EXCLUDED_SOURCE_GLOBS,
  },
  webExt: {
    startUrls: ['https://github.com/vuejs/core'],
  },
})
