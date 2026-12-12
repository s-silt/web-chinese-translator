/**
 * 双轨安全运行 Playwright 离线 E2E：
 * - 若传入显式过滤参数（如单文件、-g、--project、--list），直接透传给 playwright test；
 * - 无参数全量运行时，先并发执行无前台焦点竞争的 offline 轨，再无条件串行执行 offline-serial 轨，
 *   分别为两轨隔离 output 与 HTML 报告目录以防后一轮覆盖前一轮失败现场，并汇总退出码。
 */
import { spawnSync } from 'node:child_process'

const cliArgs = process.argv.slice(2)
const cliBin = 'node_modules/@playwright/test/cli.js'

function runPlaywright(extraArgs, reportSubdir) {
  const env = reportSubdir
    ? { ...process.env, PLAYWRIGHT_HTML_OUTPUT_DIR: `playwright-report/${reportSubdir}` }
    : process.env
  const res = spawnSync(process.execPath, [cliBin, 'test', ...extraArgs], { stdio: 'inherit', env })
  return res.status ?? 1
}

if (cliArgs.length > 0 || (process.env.E2E_LIVE && process.env.E2E_LIVE !== '0')) {
  process.exit(runPlaywright(cliArgs))
}

const offlineStatus = runPlaywright(['--project=offline', '--output=test-results/offline'], 'offline')
const serialStatus = runPlaywright(
  ['--project=offline-serial', '--output=test-results/offline-serial'],
  'offline-serial',
)
process.exit(offlineStatus !== 0 ? offlineStatus : serialStatus)
