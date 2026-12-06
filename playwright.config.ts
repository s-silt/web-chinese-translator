import { defineConfig } from '@playwright/test'

/**
 * 涉及 Win32 原生前台焦点（UIAutomation 权限弹窗/右键菜单、SendInput 快捷键、标题栏点击激活）
 * 或有头窗口系统焦点敏感（document.hasFocus / window blur）的离线用例，单独归入 offline-serial 串行执行。
 */
const OFFLINE_SERIAL_SPECS: readonly string[] = [
  'browser-acceptance.spec.ts',
  'document-input-manual.spec.ts',
  'hover.spec.ts',
  'input-trigger.spec.ts',
  'lang-learn.spec.ts',
  'live-stability.spec.ts',
  'mv3-lifecycle.spec.ts',
  'native-activation.spec.ts',
  'options-layout.spec.ts',
  'screenshots.spec.ts',
  'theme.spec.ts',
  'translation.spec.ts',
  'ui-redesign.spec.ts',
  'video-audio-capture.spec.ts',
  'video-audio-extension.spec.ts',
  'video-popup-layout.spec.ts',
]

const liveEnabled = Boolean(process.env.E2E_LIVE && process.env.E2E_LIVE !== '0')
const parallelWorkers = Math.max(1, Number(process.env.PW_WORKERS) || 4)
const specArgs = process.argv.filter((arg) => !arg.startsWith('-') && /\.spec\.ts(?:$|:)/.test(arg))
const onlySerialSpecsRequested =
  specArgs.length > 0 &&
  specArgs.every((arg) => {
    const normalized = arg.replaceAll('\\', '/').split(':')[0]!
    return OFFLINE_SERIAL_SPECS.some((serial) => normalized === serial || normalized.endsWith(`/${serial}`))
  })

/**
 * 端到端测试：加载构建产物 .output/chrome-mv3（先 bun run build）。
 * - offline：无系统前台焦点竞争的常规离线夹具，支持多 worker 并发执行
 * - offline-serial：涉及原生系统弹窗/右键菜单/Alt 快捷键/有头窗口焦点的离线用例，单 worker 串行执行
 * - live：线上冒烟，仅 E2E_LIVE=1 时启用（bun run test:e2e:live）
 */
export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'test-results',
  fullyParallel: false,
  workers: liveEnabled ? 1 : parallelWorkers,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  retries: process.env.CI ? 1 : 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    actionTimeout: 15_000,
    navigationTimeout: 60_000,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'offline',
      workers: parallelWorkers,
      testIgnore: [...OFFLINE_SERIAL_SPECS, /live\.spec\.ts$/],
    },
    {
      name: 'offline-serial',
      workers: 1,
      ...(onlySerialSpecsRequested ? {} : { dependencies: ['offline'] }),
      testMatch: [...OFFLINE_SERIAL_SPECS],
    },
    {
      name: 'live',
      workers: 1,
      default: liveEnabled,
      testMatch: /live\.spec\.ts$/,
      timeout: 180_000,
    },
  ],
})
