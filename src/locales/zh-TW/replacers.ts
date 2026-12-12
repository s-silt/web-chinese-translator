import { lookupTable } from '../../core/table'
import type { PageDictionary, RegExpRule } from '../../core/types'
import {
  createTimeHelpers,
  DATE_SOURCE,
  formatDate,
  isLocalZone,
  joinCjk,
  MONTH_SOURCE,
  spaceDigits,
  TIME_SOURCE,
  translateDate,
} from '../shared/helpers'

export type ReplacerFn = (match: string, ...args: string[]) => string

const { relativeTime, translateTime } = createTimeHelpers({
  locale: 'zh-TW',
  namedDays: { now: '剛剛', 'just now': '剛剛', yesterday: '昨天', today: '今天', tomorrow: '明天' },
  qualifiers: { about: '約', almost: '將近', over: '超過' },
})

let slotReader: ((slot: number) => PageDictionary) | undefined
export function bindZhTWSlotReader(reader: (slot: number) => PageDictionary): void {
  slotReader = reader
}
function lazyTableLookup(slot: number): (text: string) => string | undefined {
  let cached: ((text: string) => string | undefined) | undefined
  return (text: string) => {
    if (!cached) {
      if (!slotReader) return undefined
      cached = lookupTable(slotReader(slot).static)
    }
    return cached(text)
  }
}

const m1 = /* @__PURE__ */ (() => {
  const DURATION_SOURCE = '\\d+[dhms](?: \\d+[dhms]){0,3}'
  const DURATION_UNITS: Readonly<Record<string, string>> = { d: '天', h: '小時', m: '分鐘', s: '秒' }
  const DURATION_PART_RE = /(\d+)([dhms])/g
  function formatDuration(text: string): string {
    const parts = Array.from(
      text.matchAll(DURATION_PART_RE),
      ([, amount, unit]) => `${amount} ${DURATION_UNITS[unit!]}`,
    )
    return parts.join(' ')
  }
  const RUN_STATUS: Readonly<Record<string, string>> = {
    Success: '成功',
    Successful: '成功',
    Failure: '失敗',
    Failed: '失敗',
    Cancelled: '已取消',
    Canceled: '已取消',
    Skipped: '已略過',
    'In progress': '進行中',
    Queued: '已排入佇列',
    Waiting: '等待中',
    Pending: '擱置中',
    Requested: '已請求',
    Completed: '已完成',
    'Action required': '需要採取動作',
    Neutral: '中性',
    'Timed out': '已逾時',
    'Startup failure': '啟動失敗',
    Stale: '過時',
  }
  const RUN_STATUS_LABELS: Readonly<Record<string, string>> = {
    'neutral:': '中性：',
    'completed successfully:': '成功完成：',
    'failed:': '失敗：',
    'cancelled:': '已取消：',
    'requires action with the application:': '需要採取動作：',
    'timed out:': '已逾時：',
    'skipped:': '已略過：',
    'marked stale by GitHub because it took too long:': '因耗時過長，已由 GitHub 標示為過時：',
    'failed at startup:': '啟動失敗：',
    'status unavailable:': '無法取得狀態：',
    'requested:': '已請求：',
    'waiting for another serialized run to finish:': '正在等待另一個序列化執行完成：',
    'waiting:': '等待中：',
    'queued:': '已排入佇列：',
    'currently running:': '正在執行：',
  }
  const TRIGGER_EVENTS: Readonly<Record<string, string>> = {
    push: '推送',
    'pull request': '拉取請求',
    'pull request target': '拉取請求目標',
    'pull request review': '拉取請求審查',
    'pull request review comment': '拉取請求審查留言',
    schedule: '排程',
    'workflow run': '工作流程執行',
    'workflow dispatch': '工作流程分派',
    'workflow call': '工作流程呼叫',
    'repository dispatch': '儲存庫分派',
    issue: '議題',
    issues: '議題',
    'issue comment': '議題留言',
    release: '發行版本',
    discussion: '討論',
    'discussion comment': '討論留言',
    'merge group': '合併群組',
    'check run': '檢查執行',
    'check suite': '檢查套件',
    create: '建立',
    delete: '刪除',
    deployment: '部署',
    'deployment status': '部署狀態',
    fork: '分叉',
    label: '標籤',
    milestone: '里程碑',
    // public 事件：储存库由私人改为公开（可见度 → 公開，Make public → 設為公開），补主语「儲存庫」：由儲存庫設為公開觸發
    public: '儲存庫設為公開',
    status: '狀態',
    // watch 事件由加星号触发（star → 加星號）：由加星號觸發
    watch: '加星號',
    'registry package': '登錄庫套件',
    'page build': '頁面建置',
    dynamic: '動態工作流程',
    // 产品名（Pages 建置部署的执行）：GitHub Pages → GitHub 頁面
    'GitHub Pages': 'GitHub 頁面',
  }
  const DEPLOYMENT_STATES: Readonly<Record<string, string>> = {
    Deployed: '已部署',
    'Failed to deploy': '部署失敗',
    // 单独的进度动名词作「X中」
    Deploying: '部署中',
    Pending: '擱置中',
    Queued: '已排入佇列',
    Waiting: '等待中',
    'In progress': '進行中',
    Inactive: '非作用中',
    Error: '錯誤',
    Failure: '失敗',
    Abandoned: '已放棄',
    Destroyed: '已銷毀',
    Success: '成功',
    Active: '作用中',
  }
  const DEPLOYMENT_PHASES: Readonly<Record<string, string>> = {
    completed: '已完成',
    'in progress': '進行中',
    in_progress: '進行中',
    queued: '已排入佇列',
    pending: '擱置中',
    waiting: '等待中',
    inactive: '非作用中',
  }
  function deploymentStatus(state: string, phase: string): string {
    const stateText = DEPLOYMENT_STATES[state] ?? state
    const phaseText = DEPLOYMENT_PHASES[phase]
    return phaseText === undefined ? `狀態：${stateText} (${phase})` : `狀態：${stateText}（${phaseText}）`
  }
  const fns: readonly ReplacerFn[] = []
  return { fns, deploymentStatus, TRIGGER_EVENTS, formatDuration, RUN_STATUS, RUN_STATUS_LABELS, DURATION_SOURCE }
})()
const m0 = /* @__PURE__ */ (() => {
  const { deploymentStatus } = m1
  function pick(map: Readonly<Record<string, string>>, key: string): string | undefined {
    return Object.hasOwn(map, key) ? map[key] : undefined
  }
  const ICON_STATES: Readonly<Record<string, string>> = {
    success: '成功',
    failure: '失敗',
    error: '錯誤',
    inactive: '非作用中',
    pending: '擱置中',
    queued: '已排入佇列',
    in_progress: '進行中',
    'in progress': '進行中',
    waiting: '等待中',
    abandoned: '已放棄',
    destroyed: '已銷毀',
  }
  const fns: readonly ReplacerFn[] = [
    (_, action: string, name: string) => `${action === 'Pin' ? '釘選' : '取消釘選'} ${name} 環境`,
    (_, state: string) => `部署${pick(ICON_STATES, state) ?? state}`,
    (_, state: string, phase: string) => `${deploymentStatus(state, phase)}。`,
    (_, title: string, state: string, phase: string) =>
      `${title ? `${title}：` : ''}${deploymentStatus(state, phase)}。下方有更多資訊。`,
  ]
  return { fns }
})()
const m2 = /* @__PURE__ */ (() => {
  function pick(map: Readonly<Record<string, string>>, key: string): string | undefined {
    return Object.hasOwn(map, key) ? map[key] : undefined
  }
  const PERIODS: Readonly<Record<string, string>> = {
    'current week (mon-sun)': '本週（週一至週日）',
    'current month': '本月',
    'this month': '本月',
    'last month': '上個月',
    'last 30 days': '過去 30 天',
    'last 90 days': '過去 90 天',
    'last year': '去年',
    custom: '自訂範圍',
  }
  function period(text: string): string {
    return pick(PERIODS, text.toLowerCase()) ?? text
  }
  const SCOPES: Readonly<Record<string, string>> = { organization: '此組織', repository: '此儲存庫' }
  const USAGE_METRICS: Readonly<Record<string, string>> = { minutes: '總分鐘數', 'job runs': '作業執行總數' }
  const PERFORMANCE_METRICS: Readonly<Record<string, string>> = {
    'Average run time of': '作業的平均執行時間',
    'Average queue time of': '作業的平均佇列時間',
    'Failure rate across': '作業的失敗率',
    'Total minutes used across failed': '失敗作業使用的總分鐘數',
  }
  const ATTESTATION_FIELDS: Readonly<Record<string, string>> = {
    Created: '建立時間',
    Commit: '提交',
    'Build Summary': '建置摘要',
    'Workflow File': '工作流程檔案',
  }
  const CREATED_VALUE_RE = new RegExp(`^(${TIME_SOURCE})( \\(.+\\))?$`)
  function attestationValue(field: string, value: string): string {
    const created = field === 'Created' ? CREATED_VALUE_RE.exec(value) : null
    return created ? `${translateTime(created[1]!)}${created[2] ?? ''}` : value
  }
  function joinList(list: string): string {
    return list.replace(/,? and /, ' 和 ').replace(/, /g, '、')
  }
  const fns: readonly ReplacerFn[] = [
    (_, cores: string, ram: string, ssd: string, systems: string) =>
      `${cores} 核心 · ${ram} GB 記憶體 · ${ssd} GB SSD 儲存空間${systems ? ` · ${joinList(systems)}` : ''}`,
    (_, name: string, label: string) => `複製 ${name}${label ? ' 標籤' : ''}`,
    (_, text: string) => `期間：${period(text)}`,
    (_, metric: string, scope: string, text: string) =>
      `${pick(SCOPES, scope)}所有工作流程${period(text)}的${pick(USAGE_METRICS, metric)}`,
    (_, metric: string, scope: string, text: string) =>
      `${pick(SCOPES, scope)}${period(text)}${pick(PERFORMANCE_METRICS, metric)}`,
    (_, subject: string, count: string | undefined, workflow: string) =>
      `${subject}${count ? ` 和另外 ${count} 個` : ''}。${workflow}。下方有更多資訊。`,
    (_, field: string, value: string) => `${pick(ATTESTATION_FIELDS, field)}。${attestationValue(field, value)}。`,
  ]
  return { fns }
})()
const m3 = /* @__PURE__ */ (() => {
  function pick(map: Readonly<Record<string, string>>, key: string): string | undefined {
    return Object.hasOwn(map, key) ? map[key] : undefined
  }
  const AUTHORS: Readonly<Record<string, string>> = { 'GitHub Actions': 'GitHub 動作' }
  const fns: readonly ReplacerFn[] = [(_, author: string) => `來自 ${pick(AUTHORS, author) ?? author}`]
  return { fns }
})()
const m4 = /* @__PURE__ */ (() => {
  const { formatDuration, RUN_STATUS, TRIGGER_EVENTS } = m1
  function pick(map: Readonly<Record<string, string>>, key: string): string | undefined {
    return Object.hasOwn(map, key) ? map[key] : undefined
  }
  function triggeredVia(event: string): string {
    return joinCjk(joinCjk('由', pick(TRIGGER_EVENTS, event) ?? event), '觸發')
  }
  const ANNOTATION_UNITS: Readonly<Record<string, string>> = { error: '錯誤', warning: '警告', notice: '提示' }
  const ANNOTATION_ITEM_RE = /(\d+) (error|warning|notice)s?/g
  function annotationCounts(text: string): string {
    const items = [...text.matchAll(ANNOTATION_ITEM_RE)].map(
      ([, count, unit]) => `${count} 個${ANNOTATION_UNITS[unit!]}`,
    )
    if (items.length < 2) return items.join('')
    return `${items.slice(0, -1).join('、')}和 ${items.at(-1)}`
  }
  const ATTEMPT_LABELS: Readonly<Record<string, string>> = {
    'Latest attempt': '最新嘗試',
    Attempt: '嘗試',
    Latest: '最新',
  }
  const JOB_CONCLUSIONS: Readonly<Record<string, string>> = {
    succeeded: '成功於',
    failed: '失敗於',
    cancelled: '取消於',
    skipped: '略過於',
    completed: '完成於',
    'timed out': '逾時於',
  }
  const RUNNER_KINDS: Readonly<Record<string, string>> = { hosted: '代管執行器', 'self-hosted': '自架執行器' }
  function lostCommunication(kind: string, name: string | undefined, verify: string | undefined): string {
    return (
      `${pick(RUNNER_KINDS, kind)}${name ? ` ${name} ` : ''}與伺服器失去連線。` +
      `${verify ? '確認機器正在執行且網路連線正常。' : ''}` +
      '工作流程中任何會終止執行器處理程序、耗盡其 CPU 或記憶體、阻斷其網路存取的操作都可能導致此錯誤。'
    )
  }
  const fns: readonly ReplacerFn[] = [
    (_, event: string) => triggeredVia(event),
    (match: string) => annotationCounts(match),
    (_, quote: string, label: string, target: string, date: string) =>
      `${quote}${label} ${joinCjk(joinCjk('標籤將於', translateDate(date) ?? date), '開始移轉到')} ${target}。如需詳細資訊，請參閱`,
    (_, duration: string) => `作業已超過最長執行時間 ${formatDuration(duration)}`,
    (_, kind: string, name: string | undefined, verify: string | undefined) => lostCommunication(kind, name, verify),
    (_, kind: string) => `作業經多次嘗試仍未被${kind === 'hosted' ? '代管' : '自架'}執行器取得`,
    (_, post: string, action: string) => `${post ? '後置執行' : '執行'} ${action}`,
    (_, conclusion: string, time: string, duration: string) =>
      `${joinCjk(pick(JOB_CONCLUSIONS, conclusion) ?? conclusion, translateTime(time))} 耗時 ${formatDuration(duration)}`,
    (_, duration: string, time: string) =>
      joinCjk('開始於', duration ? `${formatDuration(duration)}前` : translateTime(time)),
    (_, duration: string) => `耗時 ${formatDuration(duration)}`,
    (_, label: string, number: string) => `${pick(ATTEMPT_LABELS, label) ?? label} #${number}`,
    (_, status: string) => `${pick(RUN_STATUS, status) ?? status}的作業`,
    (_, duration: string) => formatDuration(duration),
  ]
  return { fns }
})()
const m5 = /* @__PURE__ */ (() => {
  const { DURATION_SOURCE, formatDuration, RUN_STATUS, RUN_STATUS_LABELS } = m1
  function pick(map: Readonly<Record<string, string>>, key: string): string | undefined {
    return Object.hasOwn(map, key) ? map[key] : undefined
  }
  const FILTER_KEYS: Readonly<Record<string, string>> = {
    workflow: '工作流程',
    event: '事件',
    status: '狀態',
    branch: '分支',
    actor: '執行者',
  }
  const FILTER_PROVIDERS: Readonly<Record<string, string>> = {
    Workflow: '工作流程',
    Event: '事件',
    Status: '狀態',
    Branch: '分支',
    Actor: '執行者',
  }
  const EXCLUDE_KEYS: Readonly<Record<string, string>> = { ...FILTER_KEYS, is: '狀態', key: '鍵' }
  function suggestionLabel(value: string, provider: string): string {
    const text = provider === 'Status' ? (pick(RUN_STATUS, value) ?? value) : value.replace(/ \(default\)$/, '（預設）')
    return `${text}，${pick(FILTER_PROVIDERS, provider)}`
  }
  function runLabel(status: string, number: string, workflow: string, title: string): string {
    const prefix = pick(RUN_STATUS_LABELS, `${status}:`) ?? `${status}：`
    return `${prefix}${workflow} 第 ${number} 次執行。${title}`
  }
  const ONBOARDING_TASKS: Readonly<Record<string, string>> = {
    'Run a continuous integration test': '執行持續整合測試',
    'Invite your first member': '邀請第一位成員',
    "Customize members' permissions": '自訂成員權限',
    'Customize members’ permissions': '自訂成員權限',
    'Create a pull request': '建立拉取請求',
    'Create a branch protection rule': '建立分支保護規則',
    'Auto-assign new issues': '自動指派新議題',
  }
  const DURATION_RE = new RegExp(`^${DURATION_SOURCE}$`)
  function refreshInterval(label: string): string {
    if (label === 'Off') return '關閉'
    return DURATION_RE.test(label) ? formatDuration(label) : label
  }
  function runCount(count: string, results: string): string {
    return results ? `${count} 項工作流程執行結果` : `${count} 次工作流程執行`
  }
  const fns: readonly ReplacerFn[] = [
    (_, status: string, number: string, workflow: string, title: string) => runLabel(status, number, workflow, title),
    (_, more: string, number: string) => `工作流程執行 ${number} 的${more ? '更多' : ''}動作`,
    (_, count: string, results: string) => runCount(count, results),
    (_, name: string, results: string) => `${name} 的工作流程執行${results ? '結果' : ''}`,
    (_, label: string) => `自動重新整理：${refreshInterval(label)}`,
    (_, duration: string) => `${formatDuration(duration)}。顯示執行時間詳細資料`,
    (_, key: string, suffix: string) =>
      `無法載入${pick(FILTER_KEYS, key) ?? key}篩選器${suffix ? (suffix === '.' ? '。' : '。請再試一次。') : ''}`,
    (_, value: string, provider: string) => suggestionLabel(value, provider),
    (_, key: string) => `排除${pick(EXCLUDE_KEYS, key) ?? key}`,
    (_, days: string, resume: string) =>
      `此排程工作流程已停用，因為此儲存庫已至少 ${days} 天沒有活動。${resume ? '啟用此工作流程以恢復排程執行。' : ''}`,
    (_, name: string, action: string) => `工作流程 ${name} 已${action === 'pinned' ? '釘選' : '取消釘選'}。`,
    (_, task: string | undefined) => `下一步：${task ? (pick(ONBOARDING_TASKS, task) ?? task) : ''}`,
    (_, kind: string, name: string) => `${kind === 'Branch' ? '分支' : '標記'}：${name}`,
    (_, action: string, name: string) => `${action === 'Pin' ? '釘選' : '取消釘選'} ${name}`,
  ]
  return { fns }
})()
const m6 = /* @__PURE__ */ (() => {
  const fns: readonly ReplacerFn[] = [(_, time: string) => joinCjk('建立於', translateTime(time))]
  return { fns }
})()
const m7 = /* @__PURE__ */ (() => {
  function joinNames(list: string): string {
    return list
      .split(/,? or |, /)
      .filter(Boolean)
      .join('、')
  }
  const fns: readonly ReplacerFn[] = [
    (_, name: string, list: string) => `使用者名稱 ${name} 無法使用。${joinNames(list)} 可供使用。`,
  ]
  return { fns }
})()
const m8 = /* @__PURE__ */ (() => {
  const FEATURE_NAMES: Readonly<Record<string, string>> = {
    'Copilot Business': 'Copilot 商務版',
    'Copilot Enterprise': 'Copilot 企業版',
    'GitHub Codespaces': 'GitHub 程式碼空間',
    Codespaces: '程式碼空間',
    'GitHub Actions': 'GitHub 動作',
    Actions: '動作',
  }
  function featureName(feature: string): string {
    return FEATURE_NAMES[feature] ?? feature
  }
  function declinedRequest(feature: string, date: string | undefined): string {
    const subject = joinCjk(joinCjk('你的', featureName(feature)), '申請')
    if (!date) return `${subject}已被管理員拒絕。`
    return joinCjk(joinCjk(`${subject}已於`, translateTime(date)), '被管理員拒絕。')
  }
  function submittedRequest(feature: string): string {
    return `${joinCjk(joinCjk('你已成功向組織管理員申請', featureName(feature)), '的存取權')}。管理員核准後才能使用此功能。`
  }
  const CSV_ERRORS: readonly (readonly [RegExp, string])[] = [
    [/^No commas found in this CSV file in line (\d+)\.$/, '此 CSV 檔案第 $1 行中找不到逗號。'],
    [/^Illegal quoting in line (\d+)\.$/, '第 $1 行的引號不合法。'],
    [/^Unclosed quoted field in line (\d+)\.$/, '第 $1 行有未閉合的引號欄位。'],
    [/^Any value after quoted field isn't allowed in line (\d+)\.$/, '第 $1 行的引號欄位後不允許有值。'],
    [/^Field size exceeded in line (\d+)\.$/, '第 $1 行的欄位過大。'],
  ]
  function csvError(message: string): string {
    const rule = CSV_ERRORS.find(([pattern]) => pattern.test(message))
    return rule ? message.replace(rule[0], rule[1]) : message
  }
  const fns: readonly ReplacerFn[] = [
    (_, message: string) => `：${csvError(message)}`,
    (_, feature: string, date: string | undefined) => declinedRequest(feature, date),
    (_, feature: string) => submittedRequest(feature),
  ]
  return { fns }
})()
const m9 = /* @__PURE__ */ (() => {
  const CODE_NAV_KIND: Readonly<Record<string, string>> = {
    Definitions: '定義',
    References: '參考',
    Results: '結果',
  }
  function enableFeature(feature: string): string {
    return feature === 'this feature' ? '啟用此功能' : `啟用 ${feature}`
  }
  const PLAN_NAMES: Readonly<Record<string, string>> = {
    Pro: '專業版',
    Team: '團隊版',
  }
  const ANNOTATION_KIND: Readonly<Record<string, string>> = {
    'Hidden Unicode': '隱藏的 Unicode',
    'CODEOWNERS error': 'CODEOWNERS 錯誤',
  }
  function annotationKinds(list: string): string {
    return list
      .split(', ')
      .map((kind) => ANNOTATION_KIND[kind] ?? kind)
      .join('、')
  }
  function codeownersLine(line: string | undefined): string {
    return line ? `（來自 CODEOWNERS 第 ${line} 行）` : ''
  }
  function fileSize(size: string): string {
    return size.replace(/^([\d,.]+) Bytes?$/, '$1 位元組')
  }
  function foldStatus(collapsed: string, visible: string, total: string, caret: string | undefined): string {
    const moved = caret ? `游標已移到可見的第 ${caret} 行。` : ''
    return `已摺疊 ${collapsed} 個程式碼區段。${total} 行原始碼中可見 ${visible} 行。${moved}`
  }
  const fns: readonly ReplacerFn[] = [
    (_, lines: string, loc: string, size: string) => `${lines} 行（${loc} 行程式碼）· ${fileSize(size)}`,
    (_, others: string, line: string) => `擁有者為你${others ? `和 ${others}` : ''}${codeownersLine(line)}`,
    (_, owners: string, line: string) => `擁有者為 ${owners}${codeownersLine(line)}`,
    (_, sha: string, date: string) => `追溯 ${sha} 之前的版本，${joinCjk('該變更提交於', translateTime(date))}`,
    (_, kind: string, where: string) =>
      `${where === 'this file' ? '此檔案' : `${where} `}中的${CODE_NAV_KIND[kind] ?? kind}`,
    (_, plan: string, feature: string) =>
      `升級到 GitHub ${PLAN_NAMES[plan] ?? plan}或將此儲存庫設為公開以${enableFeature(feature)}。`,
    (_, feature: string, period: string) =>
      `此儲存庫是分叉，繼承了父儲存庫的功能。聯絡根儲存庫的擁有者以${enableFeature(feature)}${period ? '。' : ''}`,
    (_, feature: string) => `聯絡儲存庫擁有者以${enableFeature(feature)}。`,
    (_, line: string, kinds: string) => `第 ${line} 行標註：${annotationKinds(kinds)}`,
    (_, collapsed: string, visible: string, total: string, caret: string) =>
      foldStatus(collapsed, visible, total, caret),
  ]
  return { fns }
})()
const m10 = /* @__PURE__ */ (() => {
  const EDITOR_KIND: Readonly<Record<string, string>> = {
    workflow: '工作流程',
    dependabot: 'Dependabot',
    devcontainer: 'devcontainer',
    'issue template': '議題範本',
    'discussion template': '討論範本',
  }
  function editorFile(kind: string | undefined): string {
    return kind ? joinCjk(EDITOR_KIND[kind] ?? kind, '檔案') : '檔案'
  }
  const fns: readonly ReplacerFn[] = [
    (_, kind: string, repo: string) => joinCjk(`在 ${repo} 中建立新`, editorFile(kind)),
    (_, kind: string, name: string, repo: string) => `${joinCjk(`編輯 ${repo} 中的`, editorFile(kind))} ${name}`,
    (_, dir: string, path: string) => `正在刪除${dir ? '目錄' : ''} ${path}。提交變更以儲存。`,
  ]
  return { fns }
})()
const m11 = /* @__PURE__ */ (() => {
  const COMMUNITY_FILE: Readonly<Record<string, string>> = {
    license: '授權條款',
    'code of conduct': '行為準則',
  }
  const fns: readonly ReplacerFn[] = [
    (_, kind: string, branch: string) =>
      `${COMMUNITY_FILE[kind] ?? kind}已就緒。請在下方審查後提交到 ${branch} 分支或新分支。`,
  ]
  return { fns }
})()
const m12 = /* @__PURE__ */ (() => {
  const COPILOT_REFERENCE: Readonly<Record<string, string>> = {
    file: '檔案',
    folder: '資料夾',
    directory: '目錄',
    symbol: '符號',
    selection: '選取範圍',
  }
  const ENTRY_TYPES: Readonly<Record<string, string>> = {
    Directory: '目錄',
    File: '檔案',
    Submodule: '子模組',
    'Symlink to directory': '指向目錄的符號連結',
    'Symlink to file': '指向檔案的符號連結',
  }
  const fns: readonly ReplacerFn[] = [
    (_, dir: string) => (dir === '/' ? '新增檔案' : `在 ${dir} 中新增檔案`),
    (_, kind: string) => `向 Copilot 詢問此${COPILOT_REFERENCE[kind] ?? kind}`,
    (_, name: string, type: string) => `${name}（${ENTRY_TYPES[type] ?? type}）`,
  ]
  return { fns }
})()
const m13 = /* @__PURE__ */ (() => {
  const fns: readonly ReplacerFn[] = [
    (_, time: string) => joinCjk('上次使用', translateTime(time)),
    (_, time: string) => joinCjk(translateTime(time), '自動刪除'),
    (_, time: string) => joinCjk(translateTime(time), '建立'),
  ]
  return { fns }
})()
const m14 = /* @__PURE__ */ (() => {
  const TIME_PERIODS: Readonly<Record<string, string>> = {
    'Last 24 hours': '過去 24 小時',
    'Last week': '過去一週',
    'Last month': '過去一個月',
    'Last quarter': '過去一季',
    'Last year': '過去一年',
    'All time': '不限時間',
  }
  const ACTIVITY_TYPES: Readonly<Record<string, string>> = {
    'All activity': '所有活動',
    'Direct pushes': '直接推送',
    'Pull request merges': '拉取請求合併',
    'Merge queue merges': '合併佇列合併',
    'Force pushes': '強制推送',
    'Branch creations': '分支建立',
    'Branch deletions': '分支刪除',
  }
  const COMMITS_SOURCE = '(\\d+) commits?'
  function translateChange(text: string): string | undefined {
    const both = new RegExp(`^removing ${COMMITS_SOURCE} and adding ${COMMITS_SOURCE}$`).exec(text)
    if (both) return `移除 ${both[1]} 個提交並新增 ${both[2]} 個提交`
    const single = new RegExp(`^(adding|removing) ${COMMITS_SOURCE}$`).exec(text)
    if (single) return `${single[1] === 'adding' ? '新增' : '移除'} ${single[2]} 個提交`
    return undefined
  }
  const fns: readonly ReplacerFn[] = [
    (_, period: string) => `依時間篩選：${TIME_PERIODS[period] ?? period}`,
    (_, type: string) => `依活動類型篩選：${ACTIVITY_TYPES[type] ?? type}`,
    (_, name: string) => `依分支篩選：${name === 'All branches' ? '所有分支' : name}`,
    (_, login: string) => `依使用者篩選：${login === 'All users' ? '所有使用者' : login}`,
    (_, change: string) => translateChange(change) ?? change,
    (_, verb: string, change: string) =>
      joinCjk(`${verb === 'pushed' ? '推送' : '強制推送'}時`, translateChange(change) ?? change),
  ]
  return { fns }
})()
const m15 = /* @__PURE__ */ (() => {
  const PULL_STATES: Readonly<Record<string, string>> = {
    Open: '開放中的',
    Closed: '已關閉的',
    Merged: '已合併的',
    Draft: '草稿',
  }
  const fns: readonly ReplacerFn[] = [
    (_, state: string, number: string) => `${PULL_STATES[state] ?? state}拉取請求 #${number}`,
  ]
  return { fns }
})()
const m16 = /* @__PURE__ */ (() => {
  const CHECK_STATE: Readonly<Record<string, string>> = {
    failing: '失敗',
    failed: '失敗',
    errored: '發生錯誤',
    neutral: '中性',
    'timed out': '已逾時',
    cancelled: '已取消',
    stale: '過時',
    pending: '擱置中',
    'in progress': '進行中',
    requested: '已請求',
    queued: '已排入佇列',
    skipped: '已略過',
    expected: '等待回報',
    successful: '成功',
    'action required': '需要採取動作',
  }
  const CHECK_STATE_SOURCE = Object.keys(CHECK_STATE).join('|')
  const CHECK_PART_RE = new RegExp(`(\\d+) (${CHECK_STATE_SOURCE})`, 'g')
  function checkSummary(list: string): string {
    const parts = [...list.matchAll(CHECK_PART_RE)].map(
      ([, count, state], index) => `${count} 項${index === 0 ? '檢查' : ''}${CHECK_STATE[state!] ?? state}`,
    )
    return list.includes(',') ? parts.join('、') : parts.join('和 ')
  }
  const DURATION_UNIT: Readonly<Record<string, string>> = { s: '秒', m: '分鐘', h: '小時', d: '天' }
  function duration(text: string): string {
    return text.replace(
      /(\d+)([smhd])/g,
      (_, amount: string, unit: string) => `${amount} ${DURATION_UNIT[unit] ?? unit}`,
    )
  }
  const CHECK_CONCLUSION: Readonly<Record<string, string>> = {
    Failing: '失敗',
    Failed: '失敗',
    Cancelled: '取消',
    Canceled: '取消',
    Errored: '發生錯誤',
    'Timed out': '逾時',
    'Startup failure': '啟動失敗',
    Skipped: '略過',
    Stale: '過時',
    'Action required': '需要採取動作',
  }
  const fns: readonly ReplacerFn[] = [
    (_, list: string) => checkSummary(list),
    (_, state: string, time: string) => joinCjk(duration(time), `內${state === 'Completed' ? '完成' : '成功'}`),
    (_, state: string, time: string) => joinCjk(duration(time), `後${CHECK_CONCLUSION[state] ?? state}`),
  ]
  return { fns }
})()
const m17 = /* @__PURE__ */ (() => {
  const fns: readonly ReplacerFn[] = [
    (_, start: string, end: string) => `第 ${end ? `${start} 至 ${end}` : start} 行，提交`,
  ]
  return { fns }
})()
const m18 = /* @__PURE__ */ (() => {
  const WEEKDAYS: Readonly<Record<string, string>> = {
    Monday: '星期一',
    Tuesday: '星期二',
    Wednesday: '星期三',
    Thursday: '星期四',
    Friday: '星期五',
    Saturday: '星期六',
    Sunday: '星期日',
  }
  const DAY_NOTES: Readonly<Record<string, string>> = {
    Today: '今天',
    'Start of selected range': '選取範圍起點',
    'End of selected range': '選取範圍終點',
    'Inside selected range': '在選取範圍內',
    'Minimum allowed date': '允許的最早日期',
    'Maximum allowed date': '允許的最晚日期',
  }
  function translateDayNotes(notes: string): string {
    return notes.replace(/ \(([^)]+)\)/g, (_, note: string) => `（${DAY_NOTES[note] ?? note}）`)
  }
  const fns: readonly ReplacerFn[] = [
    (_, from: string, to: string) => `${translateTime(from)} - ${translateTime(to)}`,
    (_, from: string) => `${translateTime(from)} -`,
    (_, weekday: string, date: string, notes: string) =>
      `${joinCjk(translateDate(date) ?? date, WEEKDAYS[weekday] ?? '')}${translateDayNotes(notes)}`,
    (_, date: string) => joinCjk('不得早於', translateTime(date)),
    (_, date: string) => joinCjk('不得晚於', translateTime(date)),
  ]
  return { fns }
})()
const m19 = /* @__PURE__ */ (() => {
  const LINE_ACTIONS: Readonly<Record<string, string>> = {
    'Add comment': '新增留言',
    'Suggest change': '建議變更',
  }
  const LINE_SIDES: Readonly<Record<string, string>> = { modified: '修改後的', original: '原始的' }
  const ANNOTATION_LEVELS: Readonly<Record<string, string>> = {
    warning: '警告',
    notice: '提示',
    failure: '失敗',
  }
  function fileTreeNote(file: string, count: string, level: string): string {
    const name = file === 'This file' ? '此檔案' : `${file} `
    const parts = [count ? `${count} 則留言` : '', level ? `${ANNOTATION_LEVELS[level] ?? level}標註` : '']
    return name + joinCjk('有', parts.filter(Boolean).join('和'))
  }
  const fns: readonly ReplacerFn[] = [
    (_, file: string, count: string, level: string) => fileTreeNote(file, count, level),
    (_, file: string, level: string) => fileTreeNote(file, '', level),
    (_, action: string, side: string, start: string, end: string) =>
      `在${side ? LINE_SIDES[side] : ''}第 ${end ? `${start} 至 ${end}` : start} 行${LINE_ACTIONS[action] ?? action}`,
    (_, path: string, action: string, sha: string) =>
      `子模組 ${path} ${action === 'added at' ? '新增於' : '刪除自'}${sha ? ` ${sha}` : ''}`,
    (_, path: string, from: string, to: string) =>
      from ? `子模組 ${path} 已從 ${from} 更新為 ${to}` : `子模組 ${path} 已更新`,
  ]
  return { fns }
})()
const m20 = /* @__PURE__ */ (() => {
  const VERIFICATION_STATES: Readonly<Record<string, string>> = {
    verified: '已驗證',
    unverified: '未驗證',
    'partially verified': '部分驗證',
  }
  const CLOSE_TARGETS: Readonly<Record<string, string>> = {
    issue: '議題',
    'pull request': '拉取請求',
  }
  const fns: readonly ReplacerFn[] = [
    (_, date: string) => joinCjk(translateTime(date), '的提交'),
    (_, action: string, sha: string) => `${action === 'Show' ? '顯示' : '隱藏'} ${sha} 的描述`,
    (_, target: string, ref: string) => `此提交會關閉${CLOSE_TARGETS[target] ?? target} ${ref}。`,
    (_, state: string, sha: string) => `${VERIFICATION_STATES[state] ?? state}：${sha}`,
  ]
  return { fns }
})()
const m21 = /* @__PURE__ */ (() => {
  const UNITS: Readonly<Record<string, string>> = {
    'list item': '清單項目',
    'list items': '清單項目',
    issue: '議題',
    issues: '議題',
    'pull request': '拉取請求',
    'pull requests': '拉取請求',
    'issue or pull request': '議題或拉取請求',
    'issues and pull requests': '議題和拉取請求',
  }
  const fns: readonly ReplacerFn[] = [
    (_, page: string, dots: string | undefined) => `第 ${page} 頁${dots ?? ''}`,
    (_, total: string, selected: string) => `${total} 個可用項目，已選取 ${selected} 個。`,
    (_, selected: string | undefined, title: string, activity: string | undefined) =>
      `${selected ? '已選取。' : ''}${title}${activity ? '。有新動態' : ''}。下方有更多資訊。`,
    (_, state: string, title: string, activity: string | undefined) =>
      `${state === 'Selected' ? '已選取' : '未選取'}。${title}${activity ? '。有新動態' : ''}。`,
    (_, unit: string, title: string | undefined) => `全選${UNITS[unit]!}${title ? `：${title}` : ''}`,
    (_, count: string, unit: string) => `已選取 ${count} 個${UNITS[unit]!}`,
    (_, count: string, unit: string, total: string) => `${total} 個${UNITS[unit]!}中已選取 ${count} 個`,
  ]
  return { fns }
})()
const m27 = /* @__PURE__ */ (() => {
  const MONTHS: ReadonlyMap<string, number> = new Map(
    ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].map((name, index) => [
      name,
      index + 1,
    ]),
  )
  function monthOf(name: string): number {
    const month = MONTHS.get(name.slice(0, 3).toLowerCase())
    if (month === undefined) throw new Error(`未知月份：${name}`)
    return month
  }
  function dateOf(month: string, day: string, year: string): string {
    return formatDate(year ? Number(year) : undefined, monthOf(month), Number(day))
  }
  function formatMonthYear(month: string, year: string): string {
    return formatDate(Number(year), monthOf(month), undefined)
  }
  function hour24Of(hour: string, meridiem: string): number {
    const value = Number(hour)
    return meridiem ? (value % 12) + (meridiem.toUpperCase() === 'PM' ? 12 : 0) : value
  }
  function formatClock(hour: string, minute: string, meridiem = ''): string {
    const value = Number(hour)
    const afternoon = meridiem ? meridiem.toUpperCase() === 'PM' : value >= 12
    return `${afternoon ? '下午' : '上午'} ${value % 12 || 12}:${minute}`
  }
  const ARIA_DATE_RE = new RegExp(
    `^(\\d{1,2}):([0-5]\\d) ([AP]M) (?:(today|yesterday)|on (${MONTH_SOURCE}) (\\d{1,2})(?:, (\\d{4}))?)$`,
  )
  function translateAriaDate(text: string): string {
    const match = ARIA_DATE_RE.exec(text)
    if (!match) throw new Error(`无法解析时间：${text}`)
    const [, hour, minute, meridiem, named, month, day, year] = match
    const date = named ? (named === 'today' ? '今天' : '昨天') : dateOf(month!, day!, year ?? '')
    return `${date} ${formatClock(hour!, minute!, meridiem)}`
  }
  const COMPACT_DATE_RE = new RegExp(`^(\\d{1,2}):([0-5]\\d)([AP]M) on (${MONTH_SOURCE}) (\\d{1,2})(?:, (\\d{4}))?$`)
  function translateCompactDate(text: string): string {
    const match = COMPACT_DATE_RE.exec(text)
    if (!match) throw new Error(`无法解析时间：${text}`)
    const [, hour, minute, meridiem, month, day, year] = match
    return `${dateOf(month!, day!, year ?? '')} ${formatClock(hour!, minute!, meridiem)}`
  }
  const DURATION_UNITS: Readonly<Record<string, string>> = {
    second: '秒',
    minute: '分鐘',
    hour: '小時',
    day: '天',
    week: '週',
    month: '個月',
    year: '年',
  }
  function duration(amount: string, unit: string): string {
    return `${amount} ${DURATION_UNITS[unit.replace(/s$/, '')]!}`
  }
  const MICRO_UNITS: Readonly<Record<string, Intl.RelativeTimeFormatUnit>> = {
    s: 'second',
    m: 'minute',
    h: 'hour',
    d: 'day',
    w: 'week',
    mo: 'month',
    y: 'year',
  }
  const ZONE_NAMES: Readonly<Record<string, string>> = { HST: 'HAST', HDT: 'HADT' }
  const fns: readonly ReplacerFn[] = [
    (_, time: string) => translateTime(time),
    (_, amount: string, unit: string) => relativeTime(-Number(amount), MICRO_UNITS[unit]!),
    (_, time: string) => joinCjk(translateTime(time), '更新'),
    (_, time: string) => joinCjk('上次更新於', translateTime(time)),
    (_, time: string) => joinCjk(translateTime(time), '建立'),
    (_, time: string) => joinCjk(translateTime(time), '編輯'),
    (_, date: string) => translateAriaDate(date),
    (_, date: string) => translateCompactDate(date),
    (_, day: string, hour: string, minute: string, meridiem: string) =>
      `${day === 'Today' ? '今天' : '昨天'} ${formatClock(hour, minute, meridiem)}`,
    (_, range: string, amount: string, unit: string) =>
      joinCjk(range === 'Last' ? '最近' : '過去', duration(amount, unit)),
    (_, amount: string, unit: string) => duration(amount, unit),
    (_, month: string, day: string, year: string, hour: string, minute: string, meridiem: string, zone: string) => {
      const time = `${dateOf(month, day, year)} ${formatClock(hour, minute, meridiem)}`
      if (!zone) return time
      const local = isLocalZone(
        zone,
        year ? Number(year) : undefined,
        monthOf(month),
        Number(day),
        hour24Of(hour, meridiem),
        Number(minute),
      )
      return local ? time : `${time} [${ZONE_NAMES[zone] ?? zone}]`
    },
  ]
  return { fns, translateAriaDate, formatMonthYear, translateCompactDate, formatClock }
})()
const m22 = /* @__PURE__ */ (() => {
  const { formatMonthYear, translateAriaDate, translateCompactDate } = m27
  const REACTIONS: Readonly<Record<string, string>> = {
    'thumbs up': '讚',
    'thumbs down': '倒讚',
    laugh: '大笑',
    hooray: '歡呼',
    confused: '困惑',
    heart: '愛心',
    rocket: '火箭',
    eyes: '眼睛',
  }
  const HIDE_REASONS: Readonly<Record<string, string>> = {
    Spam: '垃圾內容',
    Abuse: '濫用',
    'Off-topic': '離題',
    'Off Topic': '離題',
    Outdated: '過時',
    Duplicate: '重複',
    Resolved: '已解決',
    'Low quality': '低品質',
    spam: '垃圾內容',
    abuse: '濫用',
    'off-topic': '離題',
    outdated: '過時',
    duplicate: '重複',
    resolved: '已解決',
    'low-quality': '低品質',
  }
  const CONTENT_TYPES: Readonly<Record<string, string>> = {
    comment: '留言',
    reply: '回覆',
    issue: '議題',
    'pull request': '拉取請求',
    discussion: '討論',
    commit: '提交',
    content: '內容',
  }
  const REACTION_SUBJECTS: Readonly<Record<string, string>> = {
    comment: '留言',
    review: '審查',
  }
  const CHINESE_MONTHS = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二']
  function sponsorSince(month: string, year: string): string {
    if (!month.endsWith('月')) return formatMonthYear(month, year)
    const name = month.slice(0, -1)
    const index = CHINESE_MONTHS.indexOf(name)
    return formatDate(Number(year), index >= 0 ? index + 1 : Number(name), undefined)
  }
  const CJK_RE = /[⺀-鿿가-힯＀-￯]/u
  function gap(char: string | undefined): string {
    return char && !CJK_RE.test(char) ? ' ' : ''
  }
  function spaced(text: string): string {
    return `${text}${gap(text.at(-1))}`
  }
  function person(name: string): string {
    return name === 'You' ? '你' : name
  }
  function formatPeople(list: string): string {
    const names = (text: string): string => text.split(', ').map(person).join('、')
    const more = /^(.+?),? and (\d[\d,]*) more$/.exec(list)
    if (more) return `${spaced(names(more[1]!))}和其他 ${more[2]!} 人`
    const pair = /^(.+?),? and (.+)$/.exec(list)
    if (pair) {
      const left = names(pair[1]!)
      const right = person(pair[2]!)
      return `${left}${gap(left.at(-1))}和${gap(right[0])}${right}`
    }
    return names(list)
  }
  const fns: readonly ReplacerFn[] = [
    (_, login: string, kind: string, date: string) =>
      `${login} 的${CONTENT_TYPES[kind]!}動作，${translateAriaDate(date)}`,
    (_, login: string, verb: string) => `${login} ${verb === 'commented' ? '留言於' : '回覆於'}`,
    (_, owner: string, month: string, year: string) => `${joinCjk('自', sponsorSince(month, year))}起贊助 ${owner}`,
    (_, reason: string) => `以${HIDE_REASONS[reason]!}為由隱藏留言`,
    (_, reason: string) => `因${HIDE_REASONS[reason]!}而隱藏`,
    (_, type: string) => `檢舉${CONTENT_TYPES[type]!}`,
    (_, type: string) => `你要向誰檢舉此${CONTENT_TYPES[type]!}？`,
    (_, type: string) => `此${CONTENT_TYPES[type]!}違反了`,
    (_, type: string) => `選擇檢舉此${CONTENT_TYPES[type]!}的原因`,
    (_, days: string | undefined) => `封鎖使用者：${days ? `${days} 天` : '直到我解除封鎖'}`,
    (_, type: string) => `你沒有在此${CONTENT_TYPES[type]!}留言的權限。`,
    (_, name: string) => `以${REACTIONS[name]!}表情回應`,
    (_, people: string, name: string) => `${spaced(formatPeople(people))}以${REACTIONS[name]!}表情回應`,
    (_, name: string, count: string, author: string, date: string) =>
      `${REACTIONS[name]!} (${count})：${author}，${translateCompactDate(date)}`,
    (_, verb: string, emoji: string) => (verb === 'React' ? `以 ${emoji} 表情回應` : `取消 ${emoji} 表情回應`),
    (_, people: string) => `${spaced(formatPeople(people))}做出表情回應`,
    (_, login: string | undefined, kind: string, date: string) =>
      `為${login ? ` ${login} 的` : ''}${REACTION_SUBJECTS[kind]!}新增表情回應，${translateAriaDate(date)}`,
    (_, login: string | undefined, kind: string, date: string) =>
      `${login ? `${login} ` : ''}${REACTION_SUBJECTS[kind]!}的表情回應目前無法使用，${translateAriaDate(date)}`,
    (_, login: string | undefined, kind: string, date: string) =>
      `${login ? `${login} ` : ''}${REACTION_SUBJECTS[kind]!}的表情回應，${translateAriaDate(date)}`,
  ]
  return { fns }
})()
const m23 = /* @__PURE__ */ (() => {
  const SUBJECTS: Readonly<Record<string, string>> = {
    Issue: '議題',
    PullRequest: '拉取請求',
    Discussion: '討論',
    Release: '發行版本',
    Comment: '留言',
    Commit: '提交',
    Gist: '程式碼片段',
  }
  const MODES: Readonly<Record<string, string>> = {
    edit: '編輯',
    preview: '預覽',
    hybrid: '混合',
  }
  const TOOLBAR: Readonly<Record<string, string>> = {
    'Add heading text': '新增標題文字',
    'Add bold text': '新增粗體文字',
    'Add italic text': '新增斜體文字',
    'Add a quote': '新增引用',
    'Add code': '新增程式碼',
    'Add a link': '新增連結',
    'Add a bulleted list': '新增項目符號清單',
    'Add a numbered list': '新增編號清單',
    'Add a task list': '新增工作清單',
    'Add a suggestion': '新增建議',
  }
  const fns: readonly ReplacerFn[] = [
    (_, mode: string) => `Markdown 輸入：已選擇${MODES[mode]!}模式。`,
    (_, label: string, keys: string) => `${TOOLBAR[label]!}，<${keys}>`,
    (_, count: string, unit: string) => `${count} ${unit.startsWith('c') ? '欄' : '列'}`,
    (_, types: string, last: string) => `請改用 ${types.split(', ').join('、')} 或 ${last} 格式的檔案再試一次。`,
    (_, list: string) => `並改用 ${list.replace(/,? or /, ' 或 ').replace(/, /g, '、')} 格式的檔案。`,
    (_, subject: string) => joinCjk(joinCjk('建立', SUBJECTS[subject] ?? subject), '時發生錯誤。'),
  ]
  return { fns }
})()
const m24 = /* @__PURE__ */ (() => {
  const ITEM_KINDS: Readonly<Record<string, string>> = {
    issue: '議題',
    'pull request': '拉取請求',
    discussion: '討論',
  }
  const OPENED: Readonly<Record<string, string>> = {
    issue: '建立了',
    'pull request': '建立了',
    discussion: '發起了',
  }
  const PERIODS: Readonly<Record<string, string>> = {
    day: '一天',
    week: '一週',
    month: '一個月',
    year: '一年',
  }
  const fns: readonly ReplacerFn[] = [
    (_, period: string) => `過去${PERIODS[period]!}內曾提交至此儲存庫`,
    (_, kind: string, org: string) =>
      `${OPENED[kind]!}此${ITEM_KINDS[kind]!}（在 @${org} 中的第一個${ITEM_KINDS[kind]!}）`,
  ]
  return { fns }
})()
const m72 = /* @__PURE__ */ (() => {
  const ITEM_STATUS: Readonly<Record<string, string>> = {
    Open: '開放中',
    'Closed (completed)': '已關閉（已完成）',
    'Not planned (skipped)': '不予處理（已略過）',
    'Duplicate of an existing item': '與現有項目重複',
    'Merged (completed)': '已合併（已完成）',
    'In merge queue': '在合併佇列中',
    'Open (in progress)': '開放中（進行中）',
    'Closed (abandoned)': '已關閉（已放棄）',
    'Draft (not ready)': '草稿（未就緒）',
    'Archived (abandoned)': '已封存（已放棄）',
  }
  const SORT_FIELD: Readonly<Record<string, string>> = {
    Newest: '最新',
    Oldest: '最舊',
    Updated: '更新時間',
    Comments: '留言數',
    'Best match': '最相符',
    'Created on': '建立時間',
    'Last updated': '上次更新',
    'Total comments': '留言總數',
    Reactions: '表情回應',
    'Total reactions': '表情回應總數',
    'Thumbs up': '👍',
    'Thumbs down': '👎',
    Laugh: '😄',
    Hooray: '🎉',
    Confused: '😕',
    Rocket: '🚀',
    Eyes: '👀',
    Heart: '❤️',
  }
  const CJK_LETTER_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff]/
  const TIGHT_RE = /[\s\u2014\u2018\u2019\u201c\u201d\u2026\u3000-\u303f\uff00-\uffef]/
  function apart(char: string | undefined): boolean {
    return char !== undefined && !CJK_LETTER_RE.test(char) && !TIGHT_RE.test(char)
  }
  function joinName(left: string, right: string): string {
    const end = left.at(-1)
    const start = right.at(0)
    const spaced =
      (end !== undefined && CJK_LETTER_RE.test(end) && apart(start)) ||
      (start !== undefined && CJK_LETTER_RE.test(start) && apart(end))
    return spaced ? `${left} ${right}` : `${left}${right}`
  }
  function sortBy(field: string, suffix: string, verb = '排序'): string {
    return joinName(joinName('依', SORT_FIELD[field] ?? field), `${suffix}${verb}`)
  }
  const UNIT: Readonly<Record<string, string>> = {
    issue: '議題',
    issues: '議題',
    'pull request': '拉取請求',
    'pull requests': '拉取請求',
    'issue or pull request': '議題或拉取請求',
    'issues and pull requests': '議題和拉取請求',
    // 与通用词典的 list item → 「清單項目」一致
    'list item': '清單項目',
    'list items': '清單項目',
  }
  const SELECT_ALL_UNIT: Readonly<Record<string, string>> = {
    issues: '議題',
    'pull requests': '拉取請求',
    'list items': '清單項目',
  }
  const PR_STATE: Readonly<Record<string, string>> = {
    Open: '開放中',
    Closed: '已關閉',
    Merged: '已合併',
    Draft: '草稿',
    'State unavailable': '無法取得狀態',
  }
  const BOARD_FIELD: Readonly<Record<string, string>> = {
    Status: '狀態',
    Assignees: '負責人',
    Assignee: '負責人',
    Labels: '標籤',
    Milestone: '里程碑',
    Type: '類型',
    'Issue type': '議題類型',
    Project: '專案',
    Priority: '優先順序',
    Repository: '儲存庫',
    Author: '作者',
  }
  const READ_STATE: Readonly<Record<string, string>> = { read: '已讀', unread: '未讀' }
  const PARENT_STATE: Readonly<Record<string, string>> = {
    Open: '開放中',
    Closed: '已關閉',
    Completed: '已完成',
    'Not planned': '不予處理',
    Duplicate: '重複',
  }
  const ELAPSED_UNIT: Readonly<Record<string, string>> = { d: '天', h: '小時', m: '分鐘', s: '秒' }
  const SESSION_VERB: Readonly<Record<string, string>> = { Running: '已執行', Ran: '執行了', Active: '活躍了' }
  function elapsed(text: string): string {
    return text.replace(/(\d+)([dhms])/g, (_, value: string, unit: string) => `${value} ${ELAPSED_UNIT[unit] ?? unit}`)
  }
  function between(prefix: string, first: string, second: string): string {
    return joinName(joinName(joinName(joinName(prefix, first), '和'), second), '之間')
  }
  const fns: readonly ReplacerFn[] = [
    (_, count, unit, total) =>
      total ? `${total} 個${UNIT[unit] ?? unit}中已選取 ${count} 個` : `已選取 ${count} 個${UNIT[unit] ?? unit}`,
    (_, field, direction) => sortBy(field, direction === 'ascending' ? '遞增' : '遞減'),
    (_, field) => sortBy(field, ''),
    (_, count, noun, field, direction) =>
      `找到 ${count} ${/^issue/.test(noun) ? '個議題' : /^pull/.test(noun) ? '個拉取請求' : '項結果'}。${sortBy(field, direction === 'ascending' ? '遞增' : '遞減', '排列')}。`,
    (_, status) => `狀態：${ITEM_STATUS[status] ?? status}。`,
    (_, selected, title, activity) =>
      `${selected ? '已選取。' : ''}${title}${activity ? '。有新動態' : ''}。下方有更多資訊。`,
    (_, unit, title) => `全選${SELECT_ALL_UNIT[unit] ?? unit}：${title ?? ''}`,
    (_, count, label) =>
      label === 'Total reactions' ? `${count} 個表情回應` : `${count} 個 ${SORT_FIELD[label] ?? label} 表情回應`,
    (_, name) => joinName(joinName('依標籤', name), '篩選'),
    (_, field, value) => joinName(joinName(joinName(joinName('依', field), '為'), value), '篩選'),
    (_, reference, title, state) =>
      `1 個已連結的拉取請求 ${reference}${title ? `：${title}` : ''}，${PR_STATE[state] ?? state}`,
    (_, reference, state) => `${reference} · ${PR_STATE[state] ?? state}`,
    (_, count, noun) => {
      const name = noun === 'issues' ? '議題' : '拉取請求'
      return `僅顯示前 ${count} 個${name}。若要查看更多${name}，請縮小搜尋範圍。`
    },
    (_, noun) => `需要你審查或留意的${noun === 'issue' ? '議題' : '拉取請求'}會顯示在這裡。`,
    (_, percent, failed) => `批次更新進行中 ${percent}%${failed ? `（${failed} 個議題更新失敗）` : ''}`,
    (_, count, state) => `已將 ${count} 個議題標示為${READ_STATE[state] ?? state}`,
    (_, count, state) => `正在將 ${count} 個議題標示為${READ_STATE[state] ?? state}`,
    (_, field) => `無${BOARD_FIELD[field] ?? field}`,
    (_, state) => `（${PARENT_STATE[state] ?? state}）`,
    (_, agent, colon) => `${agent} 工作階段${colon ? '：' : ''}`,
    (_, head, updated, verb, duration) =>
      `${head} · ${joinCjk(elapsed(updated), '前更新')} · ${joinCjk(SESSION_VERB[verb] ?? verb, elapsed(duration))}`,
    (_, title) => `${joinName('正在移動', title)}。`,
    (_, first, second) => `${between('位於', first, second)}。`,
    (_, title, count) => joinName(joinName('取消移動', title), `和其他 ${count} 個項目`),
    (_, title) => joinName('取消移動', title),
    (_, title) => `${joinName(title, '已移到清單中的第一個位置')}。`,
    (_, title) => `${joinName(title, '已移到清單中的最後一個位置')}。`,
    (_, title, first, second) => `${between(joinName(title, '已移到'), first, second)}。`,
    (_, title) => `${joinName(title, '未移動')}。`,
    (_, title) => `${joinName(title, '將會移動')}...`,
    (_, title) => `${joinName(title, '不會移動')}。`,
    (_, title) => `${joinName(title, '將成為清單中的第一個項目')}。`,
    (_, title) => `${joinName(title, '將成為清單中的最後一個項目')}。`,
    (_, title, first, second) => `${between(joinName(title, '將位於'), first, second)}。`,
    (_, title) => `${joinName(title, '無法移到無效位置')}。`,
    (_, name) => joinName('已封存', name),
    (_, action, name) => joinName(action === 'Collapse' ? '摺疊' : '展開', name),
    (_, name) => joinName(name, '的動作'),
    (_, title) => joinName('查看', title),
  ]
  return { fns, joinName }
})()
const m71 = /* @__PURE__ */ (() => {
  const { joinName } = m72
  const COLOR_NAME: Readonly<Record<string, string>> = {
    Red: '紅色',
    Orange: '橘色',
    Yellow: '黃色',
    Green: '綠色',
    Teal: '藍綠色',
    Blue: '藍色',
    Navy: '海軍藍',
    Purple: '紫色',
    Pink: '粉紅色',
    'Light Pink': '淺粉紅色',
    'Light Yellow': '淺黃色',
    'Light Green': '淺綠色',
    'Light Teal': '淺藍綠色',
    'Light Blue': '淺藍色',
    'Light Indigo': '淺靛藍色',
    Lavender: '薰衣草紫',
  }
  const LABEL_NAMES: Readonly<Record<string, string>> = {
    bug: '錯誤',
    documentation: '說明文件',
    duplicate: '重複',
    enhancement: '改進',
    'good first issue': '適合新手的議題',
    'help wanted': '需要協助',
    invalid: '無效',
    question: '疑問',
    wontfix: '不予修正',
    dependencies: '相依項目',
    accessibility: '無障礙',
  }
  const LABEL_DESCRIPTIONS: Readonly<Record<string, string>> = {
    'Barrier affecting people with disabilities': '影響身心障礙者使用的障礙',
    "Something isn't working": '某些功能無法正常運作',
    'Something isn’t working': '某些功能無法正常運作',
    'Improvements or additions to documentation': '說明文件的改進或補充',
    'This issue or pull request already exists': '此議題或拉取請求已存在',
    'New feature or request': '新功能或功能請求',
    'Good for newcomers': '適合新手',
    'Extra attention is needed': '需要特別注意',
    "This doesn't seem right": '這似乎不對',
    'This doesn’t seem right': '這似乎不對',
    'Further information is requested': '需要更多資訊',
    'This will not be worked on': '不會處理',
    'Pull requests that update a dependency file': '更新相依性檔案的拉取請求',
  }
  const LABEL_PLACEHOLDERS: Readonly<Record<string, string>> = {
    'Label preview': '標籤預覽',
  }
  const LABEL_NAME_TABLE: Readonly<Record<string, string>> = { ...LABEL_NAMES, ...LABEL_PLACEHOLDERS }
  const LABEL_NAME_MAP: ReadonlyMap<string, string> = new Map(Object.entries(LABEL_NAMES))
  const LABEL_TOKEN_MAP: ReadonlyMap<string, string> = new Map(Object.entries(LABEL_NAME_TABLE))
  const LABEL_DESCRIPTION_MAP: ReadonlyMap<string, string> = new Map(Object.entries(LABEL_DESCRIPTIONS))
  function labelName(name: string): string {
    return LABEL_NAME_MAP.get(name) ?? name
  }
  function archivedLabelName(archived: string, name: string): string {
    return archived ? joinName('已封存', labelName(name)) : labelName(name)
  }
  function labelTokenName(text: string): string {
    return LABEL_TOKEN_MAP.get(text) ?? text
  }
  function labelDescription(description: string): string {
    return LABEL_DESCRIPTION_MAP.get(description) ?? description
  }
  const ECOSYSTEM_NAMES: ReadonlyMap<string, string> = new Map([['GitHub Actions', 'GitHub 動作']])
  const fns: readonly ReplacerFn[] = [
    (_, name, pulls, issues) =>
      `${labelName(name)}。${[pulls ? `${pulls} 個開放中的拉取請求` : '', issues ? `${issues} 個開放中的議題` : ''].filter(Boolean).join(' ')}。`,
    (_, name: string) =>
      `封存會隱藏「${labelName(name)}」，使其無法再加入討論、議題或拉取請求。已使用此標籤的項目會保留它，你可以隨時取消封存。`,
    (_, name, hex) => `${COLOR_NAME[name] ?? name} (${hex})`,
    (_, name, hex) => `顏色：${COLOR_NAME[name] ?? name} (${hex})`,
    (_, name: string) => joinName(joinName('更新', ECOSYSTEM_NAMES.get(name) ?? name), '程式碼的拉取請求'),
    (_, archived: string, name: string) => archivedLabelName(archived, name),
    (_, name: string) => `${labelName(name)}。`,
  ]
  return { fns, labelName, archivedLabelName, labelTokenName, labelDescription }
})()
const m25 = /* @__PURE__ */ (() => {
  const { archivedLabelName, labelDescription, labelName, labelTokenName } = m71
  const { joinName } = m72
  const fns: readonly ReplacerFn[] = [
    (_, name: string) => joinName(joinName('依標籤', labelName(name)), '篩選'),
    (_, archived: string, name: string) => `標籤：${archivedLabelName(archived, name)}`,
    (_, archived: string, name: string) => `移除標籤：${archivedLabelName(archived, name)}`,
    (_, text: string) => labelTokenName(text),
    (_, description: string) => labelDescription(description),
  ]
  return { fns }
})()
const m26 = /* @__PURE__ */ (() => {
  const STATES: Readonly<Record<string, string>> = {
    Open: '開放中',
    Closed: '已關閉',
    Merged: '已合併',
    Draft: '草稿',
    Queued: '已排入佇列',
    Completed: '已完成',
    'Not planned': '不予處理',
    Duplicate: '重複',
    Archived: '已封存',
  }
  const LABELS: Readonly<Record<string, string>> = {
    Verified: '已驗證',
    Unverified: '未驗證',
    'GitHub Sponsor': 'GitHub 贊助者',
    Public: '公開',
    Private: '私人',
    Internal: '內部',
    'Public archive': '公開封存',
    'Private archive': '私人封存',
    'Public template': '公開範本',
    'Private template': '私人範本',
    'Public mirror': '公開鏡像',
    Preview: '預覽',
    'Public preview': '公開預覽',
    Staff: '員工',
  }
  function subject(phrase: string): string {
    return phrase.startsWith('You') ? '你' : '此使用者'
  }
  function repository(name: string): string {
    return name ? ` ${name} 儲存庫` : '此儲存庫'
  }
  function period(dot: string): string {
    return dot ? '。' : ''
  }
  const ROLES: Readonly<Record<string, string>> = {
    maintainer: '維護者',
    collaborator: '協作者',
    contributor: '貢獻者',
  }
  const ITEM_KINDS: Readonly<Record<string, string>> = {
    issue: '議題',
    'pull request': '拉取請求',
    discussion: '討論',
  }
  const fns: readonly ReplacerFn[] = [
    (_, state: string) => `狀態：${STATES[state]!}`,
    (_, label: string) => `標籤：${LABELS[label]!}`,
    (_, who: string, org: string, dot: string) => `${subject(who)}是 ${org} 組織的成員${period(dot)}`,
    (_, who: string, repo: string, dot: string) => `${subject(who)}是${repository(repo)}的擁有者${period(dot)}`,
    (_, who: string, repo: string, dot: string) => `${subject(who)}已受邀成為${repository(repo)}的協作者${period(dot)}`,
    (_, who: string, repo: string, dot: string) => `${subject(who)}曾提交至${repository(repo)}${period(dot)}`,
    (_, who: string, repo: string, dot: string) => `${subject(who)}是${repository(repo)}的首次貢獻者${period(dot)}`,
    (_, who: string, role: string, dot: string) => `${subject(who)}是此儲存庫的${ROLES[role]!}${period(dot)}`,
    (_, who: string, kind: string | undefined, dot: string) =>
      `${subject(who)}是${kind ? `此${ITEM_KINDS[kind]!}的` : ''}作者${period(dot)}`,
  ]
  return { fns }
})()
const m28 = /* @__PURE__ */ (() => {
  const FIELDS: Readonly<Record<string, string>> = {
    Bio: '個人簡介',
    'Billing email': '帳單電子郵件',
    Body: '內文',
    Branch: '分支',
    'Callback URL': '回呼 URL',
    Color: '顏色',
    Company: '公司',
    Description: '描述',
    Domain: '網域',
    Email: '電子郵件',
    'Homepage URL': '首頁 URL',
    Key: '金鑰',
    Label: '標籤',
    Location: '所在地',
    Login: '使用者名稱',
    Name: '名稱',
    Note: '備註',
    'Organization name': '組織名稱',
    Password: '密碼',
    'Repository name': '儲存庫名稱',
    'Tag name': '標記名稱',
    'Team name': '團隊名稱',
    Title: '標題',
    URL: 'URL',
    Username: '使用者名稱',
    Value: '值',
    Website: '網站',
  }
  const MESSAGES: Readonly<Record<string, string>> = {
    "can't be blank": '不能為空白',
    'can’t be blank': '不能為空白',
    'is invalid': '無效',
    'has already been taken': '已在使用中',
    'is already taken': '已在使用中',
    'is already in use': '已在使用中',
    'already exists': '已存在',
    'is reserved': '已被保留',
    'is unavailable': '無法使用',
    'is not a valid URL': '不是有效的 URL',
    'is not a valid public domain': '不是有效的公開網域',
    'is not properly formatted': '格式不正確',
    'is not a number': '不是數字',
    'is not included in the list': '不在可選範圍內',
    'must be accepted': '必須接受',
    'contains invalid characters': '包含無效字元',
  }
  const COUNTED_RE =
    /^is (too long|too short|the wrong length) \((?:maximum is|minimum is|should be) (\d+) characters?\)$/
  const COUNTED: Readonly<Record<string, (count: string) => string>> = {
    'too long': (count) => `過長（上限為 ${count} 個字元）`,
    'too short': (count) => `太短（至少 ${count} 個字元）`,
    'the wrong length': (count) => `長度不正確（應為 ${count} 個字元）`,
  }
  function message(text: string): string {
    const fixed = MESSAGES[text]
    if (fixed !== undefined) return fixed
    const [, kind, count] = COUNTED_RE.exec(text)!
    return COUNTED[kind!]!(count!)
  }
  const fns: readonly ReplacerFn[] = [
    (_, field: string, error: string, dot: string) => `${joinCjk(FIELDS[field]!, message(error))}${dot ? '。' : ''}`,
  ]
  return { fns }
})()
const m29 = /* @__PURE__ */ (() => {
  function hintLabel(hint: string): string {
    return hint.replaceAll(' then ', ' 再按 ')
  }
  function hintParens(hint: string): string {
    const label = hintLabel(hint)
    return label === hint ? `(${hint})` : `（${label}）`
  }
  const fns: readonly ReplacerFn[] = [
    (_, hint) => hintParens(hint),
    (_, hint) => hintLabel(hint),
    (_, amount, unit) => relativeTime(Number(amount), unit as Intl.RelativeTimeFormatUnit),
    (_, action, name) => `${action === 'Enable' ? '啟用' : '停用'} ${name} 功能預覽`,
  ]
  return { fns }
})()
const m30 = /* @__PURE__ */ (() => {
  const ORG_INVITE_VERB: Readonly<Record<string, string>> = {
    Invite: '邀請成員加入',
    Add: '新增成員至',
  }
  const fns: readonly ReplacerFn[] = [(_, verb, org) => `${ORG_INVITE_VERB[verb] ?? verb} ${org}`]
  return { fns }
})()
const m31 = /* @__PURE__ */ (() => {
  const fns: readonly ReplacerFn[] = [
    (_, day: string, date: string, hour: string, half: string) =>
      `第 ${day} 天：開幕主題演講將於太平洋時間 ${translateDate(date) ?? date}${half === 'AM' ? '上午' : '下午'} ${hour} 點開始`,
  ]
  return { fns }
})()
const m32 = /* @__PURE__ */ (() => {
  const AGREE_BUTTONS: ReadonlyMap<string, string> = new Map([
    ['Upgrade to GitHub Pro', '升級到 GitHub 專業版'],
    ['Sign up for GitHub', '註冊 GitHub'],
  ])
  const CONSENT_FIELD: Readonly<Record<string, string>> = {
    name: '姓名',
    'email address': '電子郵件地址',
    country: '國家/地區',
  }
  function consentFields(list: string): string {
    const fields = list.split(/,? and |, |、|和|及/).map((field) => {
      const name = field.trim()
      return Object.hasOwn(CONSENT_FIELD, name) ? (CONSENT_FIELD[name] ?? name) : name
    })
    const last = fields[fields.length - 1] ?? ''
    return fields.length > 1 ? `${fields.slice(0, -1).join('、')}和${last}` : last
  }
  const fns: readonly ReplacerFn[] = [
    (_, date) => joinCjk('付款到期日', translateTime(date)),
    (_, label: string) => `按一下「${AGREE_BUTTONS.get(label) ?? label}」即表示你同意我們的`,
    (_, list: string) => `所使用的資訊包括但不限於${consentFields(list)}。`,
  ]
  return { fns }
})()
const m33 = /* @__PURE__ */ (() => {
  const EXPLORE_TITLES: Readonly<Record<string, string>> = {
    'GitHub Actions': 'GitHub 動作',
    Blog: '部落格',
    'CI/CD': 'CI/CD',
    'Code review': '程式碼審查',
    Codespaces: '程式碼空間',
    'Community Discussions': '社群討論',
    Copilot: 'Copilot',
    'Customer stories': '客戶案例',
    Discussions: '討論',
    Documentation: '說明文件',
    Enterprise: '企業',
    Features: '功能',
    'GitHub Security': 'GitHub 安全性',
    'GitHub Sponsors': 'GitHub 贊助',
    'GitHub Pages': 'GitHub 頁面',
    Integrations: '整合',
    Issues: '議題',
    'GitHub Mobile': 'GitHub 行動版',
    'GitHub Packages': 'GitHub 套件',
    MCP: 'MCP',
    'Open Source': '開源',
    'Open Source Accelerator': '開源加速器',
    Pricing: '定價',
    Resources: '資源',
    'Secure your code': '保護你的程式碼',
    'Security features': '安全性功能',
    'Software supply chain': '軟體供應鏈',
    Solutions: '解決方案',
    Security: '安全性',
    Startups: '新創公司',
    Team: '團隊',
    'The ReadME Project': 'The ReadME Project',
    'The ReadME Podcast': 'The ReadME Podcast',
    Trending: '熱門',
    'Feature Previews': '功能預覽',
    'Code Search': '程式碼搜尋',
    'GitHub Changelog': 'GitHub 變更記錄',
    'GitHub Shop': 'GitHub 商店',
    'GitHub Desktop': 'GitHub 桌面版',
    'Why GitHub': '為什麼選擇 GitHub',
  }
  function exploreLabel(title: string): string {
    return joinCjk('探索', EXPLORE_TITLES[title] ?? title)
  }
  const SEARCH_SCOPE: Readonly<Record<string, string>> = {
    Organization: '組織',
    Enterprise: '企業',
    Owner: '擁有者',
  }
  const SUGGESTION_KIND: Readonly<Record<string, string>> = {
    organization: '組織',
    repository: '儲存庫',
    owner: '擁有者',
    language: '語言',
  }
  const fns: readonly ReplacerFn[] = [
    (_, title) => exploreLabel(title),
    (_, scope, name, query) => `在${SEARCH_SCOPE[scope] ?? scope} ${name} 中搜尋 ${query}`,
    (_, name, kind) => `跳至 ${name}（${SUGGESTION_KIND[kind] ?? kind}）`,
    (_, value, kind) => `自動完成 ${value} 範圍（${SUGGESTION_KIND[kind] ?? kind}）`,
  ]
  return { fns }
})()
const m34 = /* @__PURE__ */ (() => {
  function middleCustomers(middle: string): string {
    return '、{}'.repeat(middle.split(',').length - 1)
  }
  const fns: readonly ReplacerFn[] = [
    (_: string, middle: string) =>
      `閱讀我們的{}，瞭解 {}${middleCustomers(middle)} 和 {} 等客戶如何使用 GitHub 進階安全性保護應用程式並加速軟體開發生命週期。`,
  ]
  return { fns }
})()
const m35 = /* @__PURE__ */ (() => {
  const BUDGET_LABEL: Readonly<Record<string, string>> = {
    'Copilot budget': 'Copilot 預算',
    'AI credits': 'AI 點數',
    'Copilot AI credits': 'Copilot AI 點數',
  }
  const BUDGET_EXHAUSTED: Readonly<Record<string, string>> = {
    'your full Copilot budget': '全部 Copilot 預算',
    'all your AI credits': '全部 AI 點數',
    'all your Copilot AI credits': '全部 Copilot AI 點數',
    'its full Copilot budget': '全部 Copilot 預算',
    'all its AI credits': '全部 AI 點數',
    'all its Copilot AI credits': '全部 Copilot AI 點數',
  }
  const BUDGET_APPROVER: Readonly<Record<string, string>> = {
    'org admins': '組織管理員',
    'enterprise account owners': '企業帳號擁有者',
    'an admin': '管理員',
    'an enterprise account owner': '企業帳號擁有者',
  }
  const BUDGET_TARGET: Readonly<Record<string, string>> = {
    'Universal AI credits': '通用 AI 點數',
    'Copilot AI credits': 'Copilot AI 點數',
  }
  function budgetTarget(label: string): string {
    return label ? `（${BUDGET_TARGET[label] ?? label}）` : ''
  }
  function resumesOn(date: string): string {
    return joinCjk(joinCjk('將於', translateTime(date)), '恢復使用')
  }
  const fns: readonly ReplacerFn[] = [
    (_, date: string) =>
      joinCjk(
        joinCjk(
          '啟用雙重驗證作為額外的安全措施。根據你在 GitHub 上的活動，你也在此要求範圍內。你必須在',
          translateTime(date),
        ),
        '之前為帳號啟用雙重驗證，否則帳號操作將受到限制。',
      ),
    (_, budget, date) => `已用完${BUDGET_EXHAUSTED[budget] ?? budget}。${resumesOn(date)}。請聯絡你的管理員提高額度。`,
    (_, approvers) => `請求已送出。你的${BUDGET_APPROVER[approvers] ?? approvers}將會收到通知。`,
    (_, approvers, label) =>
      `你的${BUDGET_APPROVER[approvers] ?? approvers}將會收到通知，得知你需要額外的 ${BUDGET_LABEL[label] ?? label}。`,
    (_, label, approver, tail) =>
      `你對額外 ${BUDGET_LABEL[label] ?? label}的請求已遭${BUDGET_APPROVER[approver] ?? approver}拒絕${tail === '.' ? '。' : '於'}`,
    (_, time) => joinCjk(translateTime(time), '提出請求'),
    (_, verb, login, label) => `${verb === 'Approve' ? '核准' : '拒絕'} ${login} 的請求${budgetTarget(label)}`,
    (_, login, label) => `${login} 的新預算美元金額${budgetTarget(label)}`,
    (_, budget, date, approvers) =>
      `你已用完來自 {} 的${BUDGET_EXHAUSTED[budget] ?? budget}。${resumesOn(date)}。你的${BUDGET_APPROVER[approvers] ?? approvers}可以提前提高額度。`,
  ]
  return { fns }
})()
const m36 = /* @__PURE__ */ (() => {
  const PERMISSION_MODE: Readonly<Record<string, string>> = {
    'Always ask': '一律詢問',
    Assisted: '輔助',
    'Allow all': '全部允許',
    Interactive: '互動式',
    Autopilot: '自動駕駛',
    Plan: '規劃',
  }
  const PICKER_VALUE: Readonly<Record<string, string>> = {
    'Select repository': '選擇儲存庫',
    'Select branch': '選擇分支',
    'Loading branch...': '正在載入分支...',
    Personal: '個人',
    Ask: '詢問',
    Agent: '代理',
  }
  const VERBOSITY: Readonly<Record<string, string>> = {
    Minimal: '精簡',
    Balanced: '平衡',
    Detailed: '詳細',
  }
  const ENV_STATUS: Readonly<Record<string, string>> = {
    Online: '線上',
    Offline: '離線',
    Ready: '就緒',
    Degraded: '已降級',
    Waking: '喚醒中',
    Draining: '排空中',
    Connecting: '連線中',
    Connected: '已連線',
    Disconnected: '已中斷連線',
  }
  function pickerValue(value: string): string {
    return PICKER_VALUE[value] ?? PERMISSION_MODE[value] ?? value
  }
  function paren(text: string): string {
    return /[一-鿿]/.test(text) ? `（${text}）` : ` (${text})`
  }
  const TASK_FAILURE_RULES: readonly (readonly [RegExp, string])[] = [
    [/^Unable to start task for '(.+)'\. Please try again\.$/, '無法為「$1」開始任務。請再試一次。'],
    [/^Unable to start task for '(.+?)': (.+)$/, '無法為「$1」開始任務：$2'],
  ]
  const modelText = lazyTableLookup(28)
  function translateTaskFailure(description: string): string {
    const billing = modelText(description)
    if (billing !== undefined) return billing
    const rule = TASK_FAILURE_RULES.find(([pattern]) => pattern.test(description))
    return rule ? description.replace(rule[0], rule[1]) : description
  }
  const composerRules: RegExpRule[] = []
  const COMPOSER_SHARED_RULES: readonly RegExpRule[] = composerRules
  const fns: readonly ReplacerFn[] = [
    (_, value: string) => `選擇對話範圍，目前：${pickerValue(value)}`,
    (_, owner: string, more: string) => `@${owner} 中的儲存庫${more ? '和公開儲存庫' : ''}`,
    (_, owner: string) =>
      `儲存庫僅限於${owner === 'your personal account' ? '你的個人帳號' : ` ${owner}`}。變更聊天範圍以在其他擁有者的儲存庫中工作。`,
    (_, value: string) => `儲存庫：${pickerValue(value)}`,
    (_, value: string) => `分支：${pickerValue(value)}`,
    (_, name: string, status: string) =>
      `環境：${name === 'Cloud' ? '雲端' : name}${status ? paren(ENV_STATUS[status] ?? status) : ''}`,
    (_, status: string) => `環境狀態：${ENV_STATUS[status] ?? status}`,
    (_, owner: string) => `聊天${paren(pickerValue(owner))}`,
    (_, owner: string) => `模式：聊天${paren(pickerValue(owner))}`,
    (_, name: string) => `空間：${name === 'Resolving…' ? '解析中…' : name === 'No space' ? '無空間' : name}`,
    (_, kind: string, name: string) => `${kind === 'Agent' ? '代理' : '自訂代理'}：${name}`,
    (_, mode: string) => `模式：${pickerValue(mode)}`,
    (_, kind: string, mode: string) =>
      `選擇${kind === 'CLI agent' ? ' CLI 代理' : ' MCP 權限'}模式，目前：${pickerValue(mode)}`,
    (_, mode: string) => `工具權限已設為「${pickerValue(mode)}」。`,
    (_, mode: string) => `工具權限：「${pickerValue(mode)}」不適用於此工作階段。選擇可用的選項以繼續。`,
    (_, level: string) => `記錄詳細程度：${VERBOSITY[level] ?? level}`,
    (_, agent: string, first: string) => `${agent} 需要${first ? '先' : ''}授權${first ? '。' : ''}`,
    (_, description: string) => `任務建立失敗。${translateTaskFailure(description)}`,
    (_, who: string) => `只有${who === 'the session owner' ? '工作階段擁有者' : ` ${who} `}可以引導此工作階段`,
    (_, forPull: string) => `你無法查看此任務，因為你${forPull ? '在此拉取請求中' : ''}沒有任何使用中的工作階段。`,
    (_, repo: string, pull: string) =>
      `Copilot 將在 ${repo} 上開始背景雲端代理工作階段${pull ? '並建立拉取請求' : ''}。它會獨立於此聊天運作。`,
    (_, step: string, total: string, period: string) => `步驟 ${step}/${total}${period ? '。' : ''}`,
    (_, status: string, period = '') => `請求以狀態碼 ${status} 失敗${period ? '。' : ''}`,
  ]
  return { fns, TASK_FAILURE_RULES, COMPOSER_SHARED_RULES }
})()
const m42 = /* @__PURE__ */ (() => {
  const PERIOD: Readonly<Record<string, string>> = {
    month: '月',
    year: '年',
  }
  const COPILOT_PLANS: Readonly<Record<string, string>> = {
    'Copilot Free': 'Copilot 免費版',
    'Copilot Pro': 'Copilot 專業版',
    'Copilot Pro+': 'Copilot 專業增強版',
    'Copilot Business': 'Copilot 商務版',
    'Copilot Enterprise': 'Copilot 企業版',
    'Copilot Student': 'Copilot 學生版',
  }
  function copilotPlan(name: string): string {
    return Object.hasOwn(COPILOT_PLANS, name) ? (COPILOT_PLANS[name] ?? name) : name
  }
  const fns: readonly ReplacerFn[] = [
    (_, amount: string, bang: string) => `節省 ${amount}${bang ? '！' : ''}`,
    (_, amount: string, period: string) => `按每${PERIOD[period] ?? period} ${amount} 計費的起始日期為`,
  ]
  return { fns, copilotPlan }
})()
const m37 = /* @__PURE__ */ (() => {
  const { copilotPlan } = m42
  const fns: readonly ReplacerFn[] = [
    (_, plan: string) => `${copilotPlan(plan)} ·`,
    (_, login: string, plan: string) => `${login}，${copilotPlan(plan)}`,
  ]
  return { fns }
})()
const m38 = /* @__PURE__ */ (() => {
  const TOOL_CALL_LEAD: Readonly<Record<string, string>> = {
    'Running tool call': '正在執行工具呼叫',
    'Ran tool call': '已執行工具呼叫',
  }
  const fns: readonly ReplacerFn[] = [
    (_, lead: string, count: string) => `${TOOL_CALL_LEAD[lead] ?? lead}和另外 ${count} 個`,
  ]
  return { fns }
})()
const m39 = /* @__PURE__ */ (() => {
  const WORK_EVENT: Readonly<Record<string, string>> = {
    started: '開始工作',
    finished: '完成了工作',
    stopped: '停止了工作',
  }
  const fns: readonly ReplacerFn[] = [
    (_, reviewed: string, total: string, comments: string) =>
      `Copilot 審查了此拉取請求 ${total} 個已變更檔案中的 ${reviewed} 個，${comments === 'no' ? '未產生留言' : `產生了 ${comments} 則留言`}。`,
    (_, verb: string, user: string, error = '') =>
      `Copilot 代表 ${user} ${error ? '因發生錯誤而' : ''}${WORK_EVENT[verb] ?? verb}`,
  ]
  return { fns }
})()
const m40 = /* @__PURE__ */ (() => {
  const { copilotPlan } = m42
  const ENTITY: Readonly<Record<string, string>> = {
    'Files and folders': '檔案和資料夾',
    Issues: '議題',
    'Pull requests': '拉取請求',
    Discussions: '討論',
    Repositories: '儲存庫',
  }
  const REFERENCE_TYPE: Readonly<Record<string, string>> = {
    issue: '議題',
    'pull-request': '拉取請求',
    discussion: '討論',
  }
  function formatList(list: string): string {
    return list.replace(/,? and /, ' 和 ').replace(/, /g, '、')
  }
  const QUEUE_ACTION: Readonly<Record<string, string>> = {
    'Send now': '立即傳送',
    'Sending now': '正在立即傳送',
    'Remove from queue': '從佇列中移除',
    'Removing from queue': '正在從佇列中移除',
  }
  const LOCKED_REASON: Readonly<Record<string, string>> = {
    "You've used all free requests this month.": '本月的免費請求已全部用完。',
    "You've reached your premium request limit this month.": '本月進階請求已達上限。',
    'This model is not available on your plan.': '你的方案無法使用此模型。',
  }
  function lockedReason(reason: string): string {
    const text = reason.replace(/’/g, "'")
    if (Object.hasOwn(LOCKED_REASON, text)) return LOCKED_REASON[text] ?? reason
    const upgrade = /^Upgrade to (Copilot [\w+]+) to access this model(\.?)$/.exec(text)
    if (upgrade)
      return `${joinCjk(joinCjk('升級到', copilotPlan(upgrade[1]!)), '以使用此模型')}${upgrade[2] ? '。' : ''}`
    const requires = /^This model requires (Copilot [\w+]+)(\.?)$/.exec(text)
    if (requires) return `${joinCjk('此模型需要', copilotPlan(requires[1]!))}${requires[2] ? '。' : ''}`
    return reason
  }
  const fns: readonly ReplacerFn[] = [
    (_, entity: string, repo: string) => `${ENTITY[entity] ?? entity} ›${repo ? ` ${repo} ›` : ''}`,
    (_, action: string, type: string, id: string) => {
      const kind = Object.hasOwn(REFERENCE_TYPE, type) ? (REFERENCE_TYPE[type] ?? type) : type
      return action === 'Adding'
        ? `${joinCjk('正在將', kind)} ${id} 新增為參考。`
        : `${joinCjk('正在從參考中移除', kind)} ${id}。`
    },
    (_, names: string, count: string, kind: string) =>
      `無法附加 ${names}。一次最多可附加 ${count} 個${kind === 'documents' ? '文件' : '檔案'}。`,
    (_, names: string, formats: string) =>
      `無法貼上 ${names}。只能貼上 ${formatList(formats)} 圖片。請改為拖曳或附加檔案。`,
    (_, action: string, index: string, total: string, label: string) =>
      `${QUEUE_ACTION[action] ?? action}，佇列中的訊息 ${index}/${total}：${label}`,
    (_, reason: string) => `模型已鎖定。${lockedReason(reason)}`,
  ]
  return { fns }
})()
const m41 = /* @__PURE__ */ (() => {
  const { copilotPlan } = m42
  const AUTO_TIER: Readonly<Record<string, string>> = {
    Efficiency: '效率',
    Balance: '平衡',
    Intelligence: '智慧',
  }
  function tierPhrase(tier: string): string {
    return `${AUTO_TIER[tier] ?? tier}最佳化`
  }
  const EFFORT: Readonly<Record<string, string>> = {
    Default: '預設',
    None: '無',
    Low: '低',
    Medium: '中',
    High: '高',
    'Extra High': '超高',
    Max: '最高',
  }
  const QUOTA_KIND: Readonly<Record<string, string>> = {
    'free requests': '免費請求',
    'premium requests': '進階請求',
    'premium responses': '進階回應',
  }
  const FREEZE_TEXT = '暫時無法升級方案。'
  const UPGRADE_TAIL: Readonly<Record<string, string>> = {
    ' Upgrade to increase your limit.': '升級以提高限額。',
    ' Enable additional requests to get more usage after the limit is reached.':
      '啟用額外請求，達到上限後仍可繼續使用。',
  }
  function resetTail(time: string): string {
    return time ? joinCjk(joinCjk('限額將於', translateTime(time)), '重設。') : ''
  }
  function creditResetTail(time: string): string {
    return joinCjk(joinCjk('點數將於', translateTime(time)), '重設。')
  }
  function upgradeTo(plan: string, rest = ''): string {
    return joinCjk(joinCjk('升級到', copilotPlan(plan)), rest)
  }
  const fns: readonly ReplacerFn[] = [
    (_, model: string, state: string) =>
      `模型：${model}，${state === 'applying optimization' ? '正在套用最佳化' : '已為下一則訊息選擇'}`,
    (_, plan: string) => upgradeTo(plan, '以使用此模型'),
    (_, plan: string) => joinCjk('此模型需要', copilotPlan(plan)),
    (_, plan: string) => upgradeTo(plan),
    (_, subject: string, discount: string) =>
      `${subject === 'Model use' ? '透過 Auto 使用模型' : '透過 Auto 使用此模型'}可享 ${discount} 的計費折扣。`,
    (_, colon = '', tier: string) =>
      colon ? `最佳化方向：${AUTO_TIER[tier] ?? tier}` : `針對${AUTO_TIER[tier] ?? tier}最佳化`,
    (_, tier: string) => `已套用${tierPhrase(tier)}。`,
    (_, tier: string) => `正在套用${tierPhrase(tier)}…`,
    (_, current: string, pending: string) =>
      `針對${AUTO_TIER[current] ?? current}最佳化 · 正在套用${tierPhrase(pending)}…`,
    (_, tier: string) => `正在套用${tierPhrase(tier)}`,
    (_, tier: string) => `已為下一則訊息選擇${tierPhrase(tier)}`,
    (_, effort: string) => `推理強度：${EFFORT[effort] ?? effort}`,
    (_, effort: string) => `${EFFORT[effort] ?? effort}強度推理`,
    (_, model: string, effort: string) => `${model}（${effort ? `${EFFORT[effort] ?? effort}強度推理` : '不推理'}）`,
    (_, effort: string) => `${EFFORT[effort] ?? effort}（預設）`,
    (_, kind: string) => `Copilot ${kind === 'chat messages' ? '聊天訊息' : '程式碼自動完成'}配額使用量`,
    (_, time: string) => joinCjk(translateTime(time), '重設'),
    (_, time: string) => resetTail(time),
    (_, percent: string, time = '') => `你已使用方案內含 AI 點數的 ${percent}%。${resetTail(time)}`,
    (_, percent: string, kind: string) =>
      `你已使用${kind === 'included AI credits' ? '方案內含 AI 點數' : kind === 'monthly usage limit' ? '每月使用量上限' : '額外 AI 點數使用量'}的 ${percent}%。`,
    (_, percent: string, kind: string, tail = '') =>
      `你已使用本月${QUOTA_KIND[kind] ?? kind}的 ${percent}%。${UPGRADE_TAIL[tail] ?? ''}`,
    (_, state: string, time = '') =>
      `免費方案包含的使用量${state === 'out of' ? '已用完' : '即將用完'}。${resetTail(time)}`,
    (_, kind: string, time = '') =>
      `${kind.startsWith('usage') ? '免費方案包含的使用量' : '本月方案內含的 AI 點數'}已用完。${resetTail(time)}`,
    (_, time: string) =>
      `${joinCjk(joinCjk('每月上限於', translateTime(time)), '重設前暫停使用。')}向管理員申請額外使用量。`,
    (_, premium: string, upgrade: string, date: string, freeze = '') =>
      `本月可用的${premium ? '進階' : ''}請求已全部用完。${upgrade ? '升級方案以提高限額。' : ''}${resetTail(date)}${freeze ? FREEZE_TEXT : ''}`,
    (_, date: string) => `本月可用的進階請求已全部用完。啟用額外請求以取得更多使用量。${resetTail(date)}`,
    (_, date: string) => `本月進階請求已達上限。請管理員提高限額。${resetTail(date)}`,
    (_, date: string) =>
      `本月可用的進階請求已全部用完。${joinCjk(joinCjk('限額於', translateTime(date)), '重設前，每個額外的進階請求都將個別計費。')}`,
    (_, date: string, freeze = '') => `已達免費方案上限。${resetTail(date)}${freeze ? FREEZE_TEXT : ''}`,
    (_, date: string) => `AI 點數不足，無法開始工作階段。${resetTail(date)}`,
    (_, amount: string, unit: string) =>
      `已達工作階段上限。請升級方案或等待${amount ? ` ${amount} ${unit === 'hour' ? '小時' : '分鐘'}後` : ''}限額重設。`,
    (_, amount = '', unit = '') =>
      `已超出每週使用量上限。${amount ? `限額將在 ${amount} ${unit === 'hour' ? '小時' : '分鐘'}後重設。` : ''}請升級方案或等待限額重設。`,
    (_, time: string) =>
      `已達方案的額外使用量上限。支付額外使用量費用以繼續。否則，${joinCjk(joinCjk('請等到點數於', translateTime(time)), '重設。')}`,
    (_, plan: string, price: string, credit: string, pay: string, current: string, time: string) =>
      `。以 ${price} ${upgradeTo(plan, '可額外獲得價值')} ${credit} 的點數，或支付 ${pay} ${joinCjk('繼續使用', copilotPlan(current))}。${creditResetTail(time)}`,
    (_, plan: string, price: string, from: string, to: string, pay: string, current: string, time: string) =>
      `。以 ${price} ${upgradeTo(plan, '可將額外使用量費用從')} ${from} 降至 ${to}，或支付 ${pay} ${joinCjk('繼續使用', copilotPlan(current))}。${creditResetTail(time)}`,
    (_, time = '') =>
      `你目前正在使用額外使用量，直到包含的點數${time ? joinCjk(joinCjk('於', translateTime(time)), '重設。') : '重設。'}`,
  ]
  return { fns }
})()
const m43 = /* @__PURE__ */ (() => {
  const FILE_VERB: Readonly<Record<string, string>> = {
    Edited: '編輯了',
    Created: '建立了',
    Read: '讀取了',
    Listed: '列出了',
  }
  const COUNT_VERB: Readonly<Record<string, readonly [string, string]>> = {
    Searched: ['搜尋了', '次'],
    'Searched the web': ['在網路上搜尋了', '次'],
    Fetched: ['擷取了', '個網頁'],
    Ran: ['執行了', '個技能'],
    Asked: ['提出了', '個問題'],
  }
  const TOOL_NAME: Readonly<Record<string, string>> = {
    'Run Bash command': '執行 Bash 命令',
    'View file': '查看檔案',
    'Edit file': '編輯檔案',
    'Create file': '建立檔案',
    Search: '搜尋',
    'Search code': '搜尋程式碼',
    'Find files': '尋找檔案',
    'Apply patch': '套用修補檔',
    'Web search': '網頁搜尋',
    'Web fetch': '網頁擷取',
    'Fetch URL': '擷取 URL',
    Thinking: '思考',
    'Commit changes': '提交變更',
    'Progress update': '進度更新',
    'Start next task': '開始下一項任務',
    'Propose work': '提議工作',
    'Proposed work': '提議的工作',
    Subagent: '子代理',
    'Read agent': '讀取代理',
    'Message agent': '傳送訊息給代理',
  }
  const TIMES_VERB: Readonly<Record<string, string>> = {
    Search: '搜尋',
    'Search code': '搜尋程式碼',
    'Web search': '網頁搜尋',
    Thought: '思考',
    'Read agents': '讀取代理',
    'Message agents': '傳送訊息給代理',
    'List agents': '列出代理',
  }
  const COUNT_ACTION: Readonly<Record<string, string>> = {
    'Apply # patches': '套用 # 個修補檔',
    'Edit # files': '編輯 # 個檔案',
    'Create # files': '建立 # 個檔案',
    'View # files': '查看 # 個檔案',
    'Undo # edits': '復原 # 處編輯',
    'Fetch # URLs': '擷取 # 個 URL',
    'Commit # changes': '提交 # 個變更',
    'Review # changes': '審查 # 個變更',
    'Activate # skills': '啟用 # 個技能',
    'Reply to # comments': '回覆 # 則留言',
    'Run # subagent tasks': '執行 # 項子代理任務',
  }
  function summaryHead(head: string): string {
    const many = /^(Edited|Created|Read|Listed) (\S+), (\S+), and (\d+) more (files?|director(?:y|ies))$/.exec(head)
    if (many) {
      const unit = many[5]!.startsWith('file') ? '檔案' : '目錄'
      return `${FILE_VERB[many[1]!]} ${many[2]}、${many[3]} 和另外 ${many[4]} 個${unit}`
    }
    const two = /^(Edited|Created|Read|Listed) (\S+) and (\S+)$/.exec(head)
    if (two) return `${FILE_VERB[two[1]!]} ${two[2]} 和 ${two[3]}`
    const one = /^(Edited|Created|Read|Listed) (\S+)$/.exec(head)
    if (one) return `${FILE_VERB[one[1]!]} ${one[2]}`
    const counted =
      /^(Searched the web|Searched|Fetched|Ran|Asked) (\d+) (?:quer(?:y|ies)|pages?|skills?|questions?)$/.exec(head)
    if (counted) {
      const [verb, unit] = COUNT_VERB[counted[1]!] ?? [counted[1]!, '']
      return `${verb} ${counted[2]} ${unit}`
    }
    if (head === 'Updated plan') return '更新了計畫'
    const used = /^Used (\d+) tools?$/.exec(head)
    if (used) return `使用了 ${used[1]} 個工具`
    const ran = /^Ran (.+)$/.exec(head)
    return ran ? `執行了 ${ran[1]}` : head
  }
  function removedParts(removed: string): string {
    return removed
      .split(' and ')
      .map((part) =>
        part.replace(/^([\d.,]+[kKmM]?) tokens?$/, '$1 個權杖').replace(/^([\d.,]+[kKmM]?) messages?$/, '$1 則訊息'),
      )
      .join('和 ')
  }
  const fns: readonly ReplacerFn[] = [
    (_, head: string, others: string, failed: string) =>
      `${others ? joinCjk(summaryHead(head), `和另外 ${others} 個工具呼叫`) : summaryHead(head)}${failed ? `，${failed} 個失敗` : ''}`,
    (_, verb: string, count: string) => `${TIMES_VERB[verb] ?? verb} ${count} 次`,
    (match: string) => {
      const count = /\d+/.exec(match)?.[0] ?? ''
      return (COUNT_ACTION[match.replace(count, '#')] ?? '').replace('#', count)
    },
    (_, tool: string, detail: string) => `${TOOL_NAME[tool] ?? tool}：${detail}`,
    (_, method: string, repo: string, number: string) =>
      `讀取拉取請求${method ? ` (${method})` : ''} ${repo}#${number}`,
    (_, action: string, shell: string, id: string) =>
      `${action === 'Stop' ? '停止' : action === 'Read logs from' ? '讀取' : '向'} ${shell} 工作階段 ${id}${action === 'Send input to' ? ' 傳送輸入' : action === 'Read logs from' ? ' 的記錄' : ''}`,
    (_, removed: string) => `對話已壓縮，移除了 ${removedParts(removed)}。`,
    (_, name: string, kind: string) => `${name} 子代理${kind === 'timeline' ? '時間軸' : '活動'}`,
    (_, login: string, action: string) =>
      `${login} ${action === 'reviewed' ? '審查了' : action === 'commented' ? '發表了留言' : '要求了變更'}`,
    (_, current: string, total: string, title: string) => `權限請求 ${current}/${total}${title ? `：${title}` : ''}`,
  ]
  return { fns }
})()
const m44 = /* @__PURE__ */ (() => {
  const ACTIVE_SKILL: Readonly<Record<string, string>> = {
    'searching Bing': '使用 Bing 搜尋',
    'searching the codebase': '搜尋程式碼庫',
    'getting alert': '取得警示',
    'getting data': '取得資料',
    'getting job logs': '取得作業記錄',
    'getting discussion': '取得討論',
    'searching for file': '搜尋檔案',
    'searching for file changes': '搜尋檔案變更',
    'searching for support documents': '搜尋支援文件',
    'analyzing Figma file': '分析 Figma 檔案',
  }
  const LOG_NOUN: Readonly<Record<string, string>> = {
    job: '作業',
    'workflow run': '工作流程執行',
    'pull request': '拉取請求',
    workflow: '工作流程',
  }
  const PASTED_ACTION: Readonly<Record<string, string>> = {
    Expand: '展開',
    Collapse: '摺疊',
    Remove: '移除',
  }
  function logTopic(topic: string): string {
    const match = /^(job|workflow run|pull request|workflow) (.+)$/.exec(topic)
    if (!match) return topic
    return `${LOG_NOUN[match[1]!] ?? match[1]} ${match[2]}`
  }
  const fns: readonly ReplacerFn[] = [
    (_, lead: string, topic: string, repo: string) => {
      const target = `${repo} ${joinCjk('中', logTopic(topic))} 的記錄`
      if (lead === 'Fetching logs for') return `正在擷取 ${target}`
      if (lead === 'Using logs for') return `正在使用 ${target}`
      if (lead === 'Unable to fetch logs for') return `無法擷取 ${target}`
      return `擷取 ${target}時發生錯誤`
    },
    (_, lead: string, action: string) => {
      if (lead.startsWith('Using')) return `正在透過 GitHub API 執行 ${action}`
      if (lead.startsWith('Unable')) return `無法透過 GitHub API 執行 ${action}`
      return joinCjk(`透過 GitHub API 執行 ${action}`, '時發生錯誤')
    },
    (_, topic: string, repo: string) => `正在檢索 ${repo} ${joinCjk('中的', logTopic(topic))}`,
    (_, noun: string, id: string, repo: string) => `${repo} 中的${logTopic(`${noun.toLowerCase()} ${id}`)}`,
    (_, skill: string) => `${ACTIVE_SKILL[skill] ?? skill}時發生錯誤`,
    (_, kind: string) => `已送出${kind.toLowerCase() === 'positive' ? '正面' : '負面'}意見回饋`,
    (_, action: string, index: string) => `${PASTED_ACTION[action] ?? action}貼上的內容 ${index}`,
  ]
  return { fns }
})()
const m45 = /* @__PURE__ */ (() => {
  const fns: readonly ReplacerFn[] = [
    (_, count: string, kind: string) => `一次最多可新增 ${count} ${kind === 'files' ? '個檔案' : '項'}。`,
  ]
  return { fns }
})()
const m46 = /* @__PURE__ */ (() => {
  const FILE_CHANGE: Readonly<Record<string, string>> = {
    Added: '已新增',
    Deleted: '已刪除',
  }
  function previewSize(size: string): string {
    return size.replace(/^(\d+) bytes?$/, '$1 位元組')
  }
  const fns: readonly ReplacerFn[] = [
    (_, change: string, count: string, size: string) =>
      `${change ? `${FILE_CHANGE[change] ?? change}：` : ''}${count} 行 · ${previewSize(size)}`,
  ]
  return { fns }
})()
const m47 = /* @__PURE__ */ (() => {
  const { TASK_FAILURE_RULES } = m36
  const GREETINGS: Readonly<Record<string, string>> = {
    morning: '早安',
    afternoon: '午安',
    evening: '晚安',
  }
  const modelText = lazyTableLookup(28)
  function translateTaskFailure(description: string): string {
    const billing = modelText(description)
    if (billing !== undefined) return billing
    const rule = TASK_FAILURE_RULES.find(([pattern]) => pattern.test(description))
    return rule ? description.replace(rule[0], rule[1]) : description
  }
  const fns: readonly ReplacerFn[] = [
    (_, time, name) => `${GREETINGS[time] ?? time}，${name}！`,
    (_, date, freeze) =>
      `已達免費方案上限。${joinCjk('限額將於', translateTime(date))}重設。${freeze ? '暫時無法升級方案。' : ''}`,
    (_, description) => `任務建立失敗。${translateTaskFailure(description)}`,
  ]
  return { fns }
})()
const m48 = /* @__PURE__ */ (() => {
  function reasonText(reason: string, target: string): string {
    if (reason === 'collaborated with')
      return target ? `你看到此內容是因為你曾與 ${target} 協作` : '你看到此內容是因為你曾協作過'
    if (reason === 'starred')
      return target ? `你看到此內容是因為你為 ${target} 加了星號` : '你看到此內容是因為你加了星號'
    return target ? `你看到此內容是因為你追蹤了 ${target}` : '你看到此內容是因為你追蹤了'
  }
  const FEWER: Readonly<Record<string, string>> = {
    starred: '已加星號的',
    forked: '分叉的',
    trending: '熱門',
  }
  const fns: readonly ReplacerFn[] = [
    (_, reason, target) => reasonText(reason, target),
    (_, kind, user) => `對 ${user} ${kind === 'starred' ? '加星號' : '分叉'}的儲存庫不感興趣`,
    (_, kind) => `減少顯示${FEWER[kind] ?? kind}儲存庫`,
    (_, action, user) => `${action === 'Follow' ? '追蹤' : '取消追蹤'} ${user}`,
  ]
  return { fns }
})()
const m49 = /* @__PURE__ */ (() => {
  const SESSION_STATES: Readonly<Record<string, string>> = {
    Working: '工作中',
    'Ready for review': '可供審查',
    Done: '已完成',
    Failed: '失敗',
    Idle: '閒置',
    'Needs attention': '需要處理',
    'Timed out': '已逾時',
    Cancelled: '已取消',
    Queued: '已排入佇列',
    Unknown: '未知',
    Merged: '已合併',
    Closed: '已關閉',
    'Queued to merge': '已排入合併佇列',
  }
  const SECTIONS: Readonly<Record<string, string>> = {
    'Agent sessions': '代理工作階段',
    'Pull requests': '拉取請求',
    Issues: '議題',
    Repositories: '儲存庫',
    Feed: '動態',
  }
  const fns: readonly ReplacerFn[] = [
    (_, ref, author, label) => `${ref} · 由 ${author} 建立 · ${label === 'Updated' ? '更新於' : '建立於'}`,
    (_, revisions, state) => `· ${revisions ? `${revisions} 次修訂 · ` : ''}${SESSION_STATES[state] ?? state}`,
    (_, section) => (SECTIONS[section] ? `${SECTIONS[section]}的更多選項` : `${section} 的更多選項`),
    (_, section) => `顯示${SECTIONS[section] ?? section}`,
  ]
  return { fns }
})()
const m50 = /* @__PURE__ */ (() => {
  const DEFAULT_CATEGORIES: ReadonlyMap<string, string> = new Map([
    ['Announcements', '公告'],
    ['General', '一般'],
    ['Ideas', '想法'],
    ['Polls', '投票'],
    ['Q&A', '問與答'],
    ['Show and tell', '成果分享'],
    ['Help', '求助'],
  ])
  function categoryName(name: string): string {
    return DEFAULT_CATEGORIES.get(name) ?? name
  }
  function withCategory(before: string, name: string, after = ''): string {
    return joinCjk(joinCjk(before, categoryName(name)), after)
  }
  const ACTIONS: ReadonlyMap<string, string> = new Map([
    ['created', '建立'],
    ['updated', '更新'],
    ['deleted', '刪除'],
  ])
  function action(verb: string): string {
    return ACTIONS.get(verb) ?? verb
  }
  function noticeSubject(
    quotedName: string,
    name: string,
    noun: string,
    rename: (value: string) => string = (value) => value,
  ): string {
    if (quotedName) return `「${rename(quotedName)}」${noun}`
    return joinCjk(rename(name), noun)
  }
  const fns: readonly ReplacerFn[] = [
    (_, name) => withCategory('編輯', name, '類別'),
    (_, name) => withCategory('刪除', name, '類別'),
    (_, name) => joinCjk('編輯區段', name),
    (_, name) => joinCjk('刪除區段', name),
    (_, name) => joinCjk(joinCjk('刪除', name), '區段'),
    (_, quotedName: string, name: string, verb: string) =>
      `${noticeSubject(quotedName, name, '類別', categoryName)}已${action(verb)}。`,
    (_, quotedName: string, name: string, verb: string) =>
      `${noticeSubject(quotedName, name, '區段')}已${action(verb)}。`,
  ]
  return { fns, withCategory, categoryName }
})()
const m51 = /* @__PURE__ */ (() => {
  const { withCategory } = m50
  const fns: readonly ReplacerFn[] = [(_, name) => withCategory('開始使用', name, '類別')]
  return { fns }
})()
const m52 = /* @__PURE__ */ (() => {
  const { formatClock } = m27
  const { categoryName, withCategory } = m50
  const FILTER_STATES: ReadonlyMap<string, string> = new Map([
    ['Open', '開放中'],
    ['Closed', '已關閉'],
    ['Locked', '已鎖定'],
    ['Unlocked', '未鎖定'],
    ['Answered', '已回答'],
    ['Unanswered', '未回答'],
    ['Verified', '已驗證'],
    ['All', '全部'],
  ])
  function filterStates(states: string): string {
    return states
      .split(', ')
      .map((state) => FILTER_STATES.get(state) ?? state)
      .join('、')
  }
  const COMMENT_TIME_RE = new RegExp(`^(\\d{1,2}):(\\d{2})([AP]M) (today|yesterday|on ${DATE_SOURCE})$`)
  function commentTime(text: string): string {
    const match = COMMENT_TIME_RE.exec(text)
    if (!match) return text
    const [, hour, minute, period, day] = match
    return `${translateTime(day!)} ${formatClock(hour!, minute!, period)}`
  }
  const fns: readonly ReplacerFn[] = [
    (_, owner, repo, category) => `${owner}/${repo} ${withCategory('的', category, '討論')}`,
    (_, repo, category) => `${repo} ${categoryName(category)}`,
    (_, name) => withCategory('已釘選到', name),
    (_, states) => `篩選器：${filterStates(states)}`,
    (_, name) => `${categoryName(name)}（類別）`,
    (_, category, number, user, date, clock: string) => {
      const [hour, minute] = clock.split(':')
      return `${categoryName(category)} · #${number} 由 ${user} ${joinCjk('於', translateTime(date))} ${formatClock(hour!, minute!)} 建立`
    },
    (_, count, user, time) => `${count} 則留言：${user}，${commentTime(time)}`,
    (_, count, isNew) => `${count} 個${isNew ? '新的' : ''}建議答案`,
  ]
  return { fns, commentTime }
})()
const m53 = /* @__PURE__ */ (() => {
  const { withCategory } = m50
  const { commentTime } = m52
  const CLOSE_REASONS: ReadonlyMap<string, string> = new Map([
    ['resolved', '已解決'],
    ['outdated', '過時'],
    ['duplicate', '重複'],
  ])
  const fns: readonly ReplacerFn[] = [
    (_, reason: string) => `狀態：已關閉並標示為${CLOSE_REASONS.get(reason) ?? reason}`,
    (_, number: string, date: string, period: string) =>
      `此討論${date ? joinCjk('於', translateTime(date)) : ''}由議題 #${number} 轉換而來${period ? '。' : ''}`,
    (_, count, user, time) => `贊成 (${count})：${user}，${commentTime(time)}`,
    (_, user, time) => `撰寫回覆：${user}，${commentTime(time)}`,
    (_, name) => withCategory('已將討論釘選到', name),
    (_, name) => withCategory('已從', name, '取消釘選討論'),
    (_, name) => withCategory('將討論釘選到', name),
    (_, name) => withCategory('釘選到', name),
    (_, name) => withCategory('這會將此討論釘選到', name, '類別的頂端。'),
    (_, name) => withCategory('確定要從', name, '取消釘選此討論嗎？'),
  ]
  return { fns }
})()
const m55 = /* @__PURE__ */ (() => {
  function thousands(count: string): string {
    const value = Number(count) * 1000
    return value >= 10000 ? `${value / 10000} 萬` : String(value)
  }
  function millions(count: string): string {
    const value = Number(count) * 1000000
    return value >= 100000000 ? `${value / 100000000} 億` : `${value / 10000} 萬`
  }
  const fns: readonly ReplacerFn[] = []
  return { fns, millions, thousands }
})()
const m54 = /* @__PURE__ */ (() => {
  const { millions, thousands } = m55
  const fns: readonly ReplacerFn[] = [
    (_, count) => joinCjk(millions(count!), '位學生'),
    (_, count) => joinCjk(thousands(count!), '位已驗證的教育工作者'),
    (_, count) => joinCjk(`超過 ${thousands(count!)}`, '所教育機構'),
  ]
  return { fns }
})()
const m56 = /* @__PURE__ */ (() => {
  const { millions } = m55
  const fns: readonly ReplacerFn[] = [(_, count) => joinCjk(millions(count!), '位學生使用 GitHub 教育')]
  return { fns }
})()
const m57 = /* @__PURE__ */ (() => {
  const { thousands } = m55
  const fns: readonly ReplacerFn[] = [
    (_, count) => joinCjk(`超過 ${thousands(count!)}`, '所大學、社區學院、中學和訓練營在課堂上使用 GitHub。'),
  ]
  return { fns }
})()
const m58 = /* @__PURE__ */ (() => {
  const { thousands } = m55
  const fns: readonly ReplacerFn[] = [
    (_, minutes, hours) => joinCjk(`每月 ${thousands(minutes!)}`, `動作分鐘數和 ${hours} 程式碼空間時數。`),
  ]
  return { fns }
})()
const m59 = /* @__PURE__ */ (() => {
  const fns: readonly ReplacerFn[] = [
    (_, count, period) => `共有 ${count} 個公開儲存庫與此主題相符${period ? '。' : ''}`,
    (time) => translateTime(time),
  ]
  return { fns }
})()
const m60 = /* @__PURE__ */ (() => {
  const SINCE: Readonly<Record<string, string>> = {
    today: '今日',
    'this week': '本週',
    'this month': '本月',
  }
  const KIND: Readonly<Record<string, string>> = {
    repositories: '儲存庫',
    developers: '開發人員',
  }
  function spaced(name: string | undefined): string {
    return name ? ` ${name} ` : ''
  }
  const fns: readonly ReplacerFn[] = [
    (_, count, since) => `${SINCE[since] ?? since} ${count} 顆星`,
    (_, kind, language) => `目前沒有${spaced(language)}熱門${KIND[kind] ?? kind}。`,
    (_, language, kind, since) => `${SINCE[since] ?? since} GitHub 上的${spaced(language)}熱門${KIND[kind] ?? kind}`,
  ]
  return { fns }
})()
const m61 = /* @__PURE__ */ (() => {
  const { formatClock } = m27
  const GIST_KIND: Readonly<Record<string, string>> = {
    public: '公開',
    secret: '祕密',
    starred: '已加星號的',
    forked: '分叉的',
  }
  function clockOf(clock: string): string {
    const match = /^(\d{1,2}):(\d{2})([AP])M$/.exec(clock)
    return match ? formatClock(match[1]!, match[2]!, `${match[3]!}M`) : clock
  }
  function emptyGists(owner: string, kind: string | undefined): string {
    const label = kind ? (GIST_KIND[kind.trim()] ?? '') : ''
    return `${owner}還沒有任何${label}程式碼片段。`
  }
  function formatOffset(offset: string): string {
    const hours = /(\d+(?:\.\d+)?)h/.exec(offset)?.[1]
    const minutes = /(\d+)m/.exec(offset)?.[1]
    return [hours && `${hours} 小時`, minutes && `${minutes} 分鐘`].filter(Boolean).join(' ')
  }
  const fns: readonly ReplacerFn[] = [
    (_, file, user, clock, day) =>
      `${file} 的內容，由 ${user} ${joinCjk('於', translateTime(day))} ${clockOf(clock)} 建立。`,
    (_, owner, kind) => emptyGists(`${owner} `, kind),
    (_, kind) => emptyGists('你', kind),
    (_, date) => `${joinCjk('於', translateTime(date))}加入`,
    (_, offset, direction) => `- ${direction === 'ahead' ? '快' : '慢'} ${formatOffset(offset)}`,
  ]
  return { fns }
})()
const m62 = /* @__PURE__ */ (() => {
  const METRIC: Readonly<Record<string, string>> = {
    Commits: '提交',
    Additions: '新增',
    Deletions: '刪除',
  }
  const CHART_TITLE: Readonly<Record<string, string>> = {
    'Top committers': '主要提交者',
    'Code frequency': '程式碼頻率',
    Commits: '提交',
  }
  const OVER_TIME_RE = /^(Commits|Additions|Deletions) over time$/
  const AUTHOR_METRIC_RE = /^(.+)'s (Commits|Additions|Deletions)$/
  function translateChartTitle(title: string): string {
    const known = CHART_TITLE[title]
    if (known) return known
    const overTime = OVER_TIME_RE.exec(title)
    if (overTime) return `${METRIC[overTime[1]!]}趨勢`
    const author = AUTHOR_METRIC_RE.exec(title)
    if (author) return `${author[1]} 的${METRIC[author[2]!]}`
    return title
  }
  const CHART_TYPE: Readonly<Record<string, string>> = {
    'Combination chart': '組合圖',
    'Line chart': '折線圖',
    'Bar chart': '長條圖',
    'Pie chart': '圓餅圖',
    'Scatter chart': '散佈圖',
    'Bubble chart': '泡泡圖',
    Boxplot: '盒鬚圖',
    Chart: '圖表',
  }
  const CHART_UNIT: Readonly<Record<string, string>> = {
    'data series': '個資料數列',
    'data point': '個資料點',
    'data points': '個資料點',
    line: '條線',
    lines: '條線',
    bar: '個長條',
    bars: '個長條',
    slice: '個扇形',
    slices: '個扇形',
    pie: '個圓餅',
    pies: '個圓餅',
    point: '個點',
    points: '個點',
    bubble: '個泡泡',
    bubbles: '個泡泡',
    box: '個盒形',
    boxes: '個盒形',
  }
  const AXIS_NAME: Readonly<Record<string, string>> = {
    Time: '時間',
    Contributions: '貢獻',
    Commits: '提交',
    Frequency: '頻率',
    categories: '類別',
    'navigator-x-axis': '導覽器 X 軸',
    'navigator-y-axis': '導覽器 Y 軸',
  }
  const RANGE_UNIT: Readonly<Record<string, string>> = {
    days: '天',
    hours: '小時',
    minutes: '分鐘',
    seconds: '秒',
  }
  function axisName(name: string): string {
    return AXIS_NAME[name] ?? name
  }
  function displaying(names: readonly string[]): string {
    return joinCjk('顯示', names.map(axisName).join('、'))
  }
  function axisDisplaying(name: string, axis: string): string {
    return `${joinCjk(displaying([name]), '的')} ${axis} 軸`
  }
  const fns: readonly ReplacerFn[] = [
    (_, title) => `${translateChartTitle(title)}。互動式圖表。`,
    (_, title) => joinCjk(translateChartTitle(title), '的座標軸縮放'),
    (_, metric) => `顯示${METRIC[metric]}`,
    (_, type, count, unit) => `包含 ${count} ${CHART_UNIT[unit]}的${CHART_TYPE[type]}。`,
    (_, axis, name, from, to, amount, unit) => {
      let range = ''
      if (from) range = `資料範圍從 ${from} 到 ${to}。`
      else if (amount)
        range = `資料範圍：${unit === 'categories' ? `${amount} 個類別` : `${amount} ${RANGE_UNIT[unit]}`}。`
      return `圖表有 1 條${axisDisplaying(name, axis)}。${range}`
    },
    (_, count, axis, names) => `圖表的 ${count} 條 ${axis} 軸分別${displaying(names.split(/, and |, | and /))}。`,
  ]
  return { fns, METRIC }
})()
const m63 = /* @__PURE__ */ (() => {
  const fns: readonly ReplacerFn[] = [
    (_, date, license) => `${joinCjk('· 自動偵測於', translateTime(date))}${license ? ` · ${license}` : ''}`,
    (_, count, kind) => `${count} 個${kind.startsWith('Repositor') ? '儲存庫' : '套件'}`,
    (_, name, kind) => `相依於 ${name} 的${kind === 'repositories' ? '儲存庫' : '套件'}`,
  ]
  return { fns }
})()
const m64 = /* @__PURE__ */ (() => {
  const { METRIC } = m62
  const CJK_DATE_RE = /^(\d{4}) ?年 ?(\d{1,2}) ?月 ?(\d{1,2}) ?日$/
  function weekDate(text: string): string {
    const cjk = CJK_DATE_RE.exec(text)
    return cjk ? formatDate(Number(cjk[1]), Number(cjk[2]), Number(cjk[3])) : translateTime(text)
  }
  function translatePeriod(name: string): string {
    if (name === 'All') return '全部'
    if (name === 'Last month') return '過去 1 個月'
    if (name === 'Custom range') return '自訂範圍'
    const months = /^Last (\d+) months$/.exec(name)
    return months ? `過去 ${months[1]} 個月` : name
  }
  const fns: readonly ReplacerFn[] = [
    (_, name) => `：${translatePeriod(name)}`,
    (_, metric) => `${METRIC[metric]}趨勢`,
    (_, login, metric) => `${login} 的${METRIC[metric]}`,
    (_, from, to) => `${joinCjk('自', weekDate(from))}${joinCjk('至', weekDate(to))}的每週統計`,
  ]
  return { fns }
})()
const m65 = /* @__PURE__ */ (() => {
  const FORK_TYPE: Readonly<Record<string, string>> = {
    Active: '活躍',
    Inactive: '不活躍',
    Network: '網路',
    Archived: '已封存',
    Starred: '已加星號',
  }
  const fns: readonly ReplacerFn[] = [
    (_, count, direction) => `${direction === 'ahead' ? '領先' : '落後'} ${count}`,
    (_, types) =>
      types
        .split(', ')
        .map((type) => FORK_TYPE[type] ?? type)
        .join('、'),
  ]
  return { fns }
})()
const m66 = /* @__PURE__ */ (() => {
  const fns: readonly ReplacerFn[] = [(_, date: string) => `${joinCjk('於', translateTime(date))}加入`]
  return { fns }
})()
const m67 = /* @__PURE__ */ (() => {
  const DURATION_UNIT: Readonly<Record<string, string>> = {
    hour: '小時',
    day: '天',
    week: '週',
    month: '個月',
    year: '年',
  }
  function translateDuration(amount: string, unit: string): string {
    return `${amount} ${DURATION_UNIT[unit.replace(/s$/, '')] ?? unit}`
  }
  const DATA_TYPE: Readonly<Record<string, string>> = {
    Committer: '提交者',
    Diffstat: '差異統計',
    Overview: '總覽',
  }
  const fns: readonly ReplacerFn[] = [
    (_, from, to) => `${translateTime(from)} – ${translateTime(to)}`,
    (_, amount, unit) => translateDuration(amount, unit),
    (_, repo, amount, unit) => `${joinCjk('過去', translateDuration(amount, unit))}內 ${repo} 沒有任何提交活動`,
    (_, type) => `${DATA_TYPE[type]}資料路徑無法使用`,
  ]
  return { fns }
})()
const m68 = /* @__PURE__ */ (() => {
  const TRAFFIC_METRIC: Readonly<Record<string, string>> = {
    Clones: '複製次數',
    'Unique cloners': '不重複複製者',
    'Total views': '總瀏覽次數',
    'Unique visitors': '不重複訪客',
  }
  const TRAFFIC_UNIT: Readonly<Record<string, string>> = {
    clone: '次複製',
    'unique cloner': '位不重複複製者',
    view: '次瀏覽',
    'unique visitor': '位不重複訪客',
  }
  const fns: readonly ReplacerFn[] = [
    (_, metric: string, days: string) => `過去 ${days} 天的${TRAFFIC_METRIC[metric]}`,
    (_, count: string, unit: string) => `${count} ${TRAFFIC_UNIT[unit.toLowerCase().replace(/s$/, '')]}`,
  ]
  return { fns }
})()
const m69 = /* @__PURE__ */ (() => {
  const RELATION: Readonly<Record<string, string>> = { issue: '議題', 'sub-issue': '子議題' }
  const METADATA: Readonly<Record<string, string>> = {
    Milestone: '里程碑',
    Labels: '標籤',
    Assignees: '負責人',
    Fields: '欄位',
    Type: '類型',
  }
  function relation(name: string): string {
    return RELATION[name] ?? name
  }
  const fns: readonly ReplacerFn[] = [
    (_, type, title) => `建立新${relation(type)} - 「${title}」`,
    (_, type, repo, template) => `在 ${repo} 中建立新${relation(type)}${template ? `：${template}` : ''}`,
    (_, type, repo) => `在 ${repo} 中複製目前的${relation(type)}`,
    (_, repo, required) => `已選擇的儲存庫：${repo}${required ? '（必填）' : ''}`,
    (_, list: string) =>
      `正在跨儲存庫複製此議題。以下中繼資料可能不會一併複製：${list
        .split(', ')
        .map((name) => METADATA[name] ?? name)
        .join('、')}。`,
  ]
  return { fns }
})()
const m70 = /* @__PURE__ */ (() => {
  const LABEL_SUGGESTION_IGNORE =
    'li[role="option"]:is([aria-label$=", Label"], [aria-label$="，標籤"])' +
    ':not([aria-label="No Label, Label"], [aria-label="Has Label, Label"], [aria-label="無標籤，標籤"], [aria-label="有標籤，標籤"])' +
    ' [class*="displayName__"]'
  const FILTER_KEY: Readonly<Record<string, string>> = {
    Archived: '已封存',
    Assignee: '負責人',
    Author: '作者',
    Base: '基底分支',
    'Blocked by': '受阻於',
    Blocking: '阻擋',
    Category: '類別',
    'Closed date': '關閉日期',
    'Closed reason': '關閉原因',
    // language: 限定符的新名称（与 Programming language“编程语言”区分）
    'Code language': '程式碼語言',
    'Comment count': '留言數',
    Commenter: '留言者',
    'Commit SHA': '提交 SHA',
    'Creation date': '建立日期',
    Draft: '草稿',
    Field: '欄位',
    Has: '有',
    Head: '來源分支',
    In: '範圍',
    'In body': '在內文中',
    'In comments': '在留言中',
    'In title': '在標題中',
    'Interactions count': '互動數',
    Involves: '涉及',
    Is: '是',
    Label: '標籤',
    Language: '語言',
    Linked: '已連結',
    'Merge date': '合併日期',
    Mentions: '提及',
    Milestone: '里程碑',
    No: '無',
    Organization: '組織',
    'Parent issue': '父議題',
    Project: '專案',
    'Reaction count': '表情回應數',
    'Relates to': '相關',
    Repository: '儲存庫',
    'Review requested': '已請求審查',
    'Review state': '審查狀態',
    'Reviewed by': '審查者',
    Sort: '排序',
    State: '狀態',
    Status: '狀態',
    'Sub-issue': '子議題',
    Suggestions: '建議',
    Team: '團隊',
    'Team review requested': '已請求團隊審查',
    Text: '文字',
    Type: '類型',
    'Update date': '更新日期',
    User: '使用者',
    'User review requested': '已請求使用者審查',
  }
  const FILTER_DESCRIPTION: Readonly<Record<string, string>> = {
    'Specify archived or non-archived items only': '僅限已封存或未封存的項目',
    'Pull Request base branch': '拉取請求的基底分支',
    'Closing date': '關閉日期',
    'Item comment count': '項目留言數',
    'Creation date': '建立日期',
    'Search for draft items': '搜尋草稿項目',
    'Filter by items with a specific metadata value': '篩選具有特定中繼資料值的項目',
    'Head branch commit sha': '來源分支的提交 SHA',
    'Search for text only inside the body of an item': '僅在項目內文中搜尋文字',
    'Search for text only inside the comments of an item': '僅在項目留言中搜尋文字',
    'Interaction count': '互動數',
    'Search for text only inside the title of an item': '僅在項目標題中搜尋文字',
    'Filter only "issues", "pulls", "open", "closed", or "draft"':
      '僅篩選「issues」「pulls」「open」「closed」或「draft」',
    'Limit text search to the title, body, or comments of an item or a combination of them':
      '將文字搜尋限定在項目的標題、內文、留言或其組合中',
    Language: '語言',
    'Items linked to an issue or pull request': '連結到議題或拉取請求的項目',
    'Look for open, closed, or draft issues': '尋找開放中、已關閉或草稿議題',
    'Merge date': '合併日期',
    Milestone: '里程碑',
    'Filter by items without a specific metadata value': '篩選缺少特定中繼資料值的項目',
    'Parent issue': '父議題',
    'State of Pull Requests': '拉取請求的狀態',
    'Reactions count': '表情回應數',
    'Filter by item closed reason': '依項目的關閉原因篩選',
    'Specify a review state': '指定審查狀態',
    'Commit SHA': '提交 SHA',
    'Sort results': '排序結果',
    'Look for open / closed items': '尋找開放中/已關閉的項目',
    'Commit status: pending | success | failure': '提交狀態：pending | success | failure',
    'Issue status or pull request commit status': '議題狀態或拉取請求的提交狀態',
    'Pending suggestions count': '待處理建議數',
    'Team name': '團隊名稱',
    'Review requested from team': '已請求團隊審查',
    'Updated date': '更新日期',
    'Filter by repository': '依儲存庫篩選',
    'Filter by organization': '依組織篩選',
    'Filter by label': '依標籤篩選',
    'Filter by project': '依專案篩選',
    'Issues blocked by another issue': '受其他議題阻擋的議題',
    'Issues blocking another issue': '阻擋其他議題的議題',
    'Issues related to another issue': '與其他議題相關的議題',
    'The assignee of the item': '項目的負責人',
    'The author of the item': '項目的作者',
    'Items commented on by the user': '該使用者留言過的項目',
    'The user involved in the item': '項目涉及的使用者',
    'The user mentioned in the item': '項目中提及的使用者',
    'Items reviewed by the user': '該使用者審查過的項目',
    'Items with review requested for the user': '已請求該使用者審查的項目',
    'Items in repositories owned by the user': '該使用者擁有的儲存庫中的項目',
    'Items with review requested for the user explicitly': '已明確請求該使用者審查的項目',
    'Filter by issue fields': '依議題欄位篩選',
    'Specify the type of issue to search for': '指定要搜尋的議題類型',
  }
  const FILTER_VALUE: Readonly<Record<string, string>> = {
    Issue: '議題',
    'Pull Request': '拉取請求',
    Title: '標題',
    Body: '內文',
    Comments: '留言',
    Open: '開放中',
    Closed: '已關閉',
    Merged: '已合併',
    Draft: '草稿',
    Completed: '已完成',
    'Not planned': '不予處理',
    Duplicate: '重複',
    'No reviews': '尚無審查',
    'Review required': '需要審查',
    Approved: '已核准',
    'Changes requested': '已要求變更',
    Pending: '擱置中',
    Success: '成功',
    Failure: '失敗',
    Queued: '已排入佇列',
    Waiting: '等待中',
    Cancelled: '已取消',
    Skipped: '已略過',
    Discussion: '討論',
    Locked: '已鎖定',
    Unlocked: '未鎖定',
    Unmerged: '未合併',
    Private: '私人',
    Public: '公開',
    Repository: '儲存庫',
    Unread: '未讀',
    Blocked: '受阻擋',
    Blocking: '阻擋',
    True: '是',
    False: '否',
    Today: '今天',
    Yesterday: '昨天',
    'Past 7 days': '過去 7 天',
    'Past 30 days': '過去 30 天',
    'Past year': '過去一年',
    'Less than 10': '少於 10',
    'More than 10': '多於 10',
    'Between 10 and 100': '介於 10 到 100 之間',
    'Signed-in user': '已登入的使用者',
    'Your AI pair programmer': '你的 AI 結對程式設計師',
    Me: '我',
  }
  const OPERATOR: Readonly<Record<string, string>> = {
    'is one of': '是下列其中之一',
    'is not one of': '不是下列其中之一',
    is: '是',
    'is not': '不是',
    'greater than': '大於',
    'less than': '小於',
    'greater than or equal to': '大於或等於',
    'less than or equal to': '小於或等於',
    'equal to': '等於',
    before: '早於',
    after: '晚於',
    'before and including': '早於或等於',
    'after and including': '晚於或等於',
    between: '介於',
  }
  const PICKER_ITEMS: Readonly<Record<string, string>> = {
    users: '使用者',
    labels: '標籤',
    projects: '專案',
    milestones: '里程碑',
    assignees: '負責人',
    authors: '作者',
    repositories: '儲存庫',
    organizations: '組織',
    teams: '團隊',
    types: '類型',
    'issue types': '議題類型',
    items: '項目',
    values: '值',
    results: '結果',
  }
  const PICKER_ITEM: Readonly<Record<string, string>> = {
    user: '使用者',
    label: '標籤',
    project: '專案',
    milestone: '里程碑',
    assignee: '負責人',
    author: '作者',
    repository: '儲存庫',
    organization: '組織',
    team: '團隊',
    type: '類型',
    'issue type': '議題類型',
    item: '項目',
    value: '值',
  }
  const PICKER_MEASURE: Readonly<Record<string, string>> = {
    users: '位',
    user: '位',
    assignees: '位',
    assignee: '位',
    authors: '位',
    author: '位',
    results: '項',
  }
  function keyName(name: string): string {
    return FILTER_KEY[name] ?? name
  }
  function looseKey(name: string): string {
    return name.toLowerCase().replace(/-/g, ' ')
  }
  const LOOSE_KEY: ReadonlyMap<string, string> = new Map(
    Object.entries(FILTER_KEY).map(([key, value]) => [looseKey(key), value]),
  )
  const KEY_NAME: ReadonlyMap<string, string> = new Map([
    ['closed', 'Closed date'],
    ['created', 'Creation date'],
    ['merged', 'Merge date'],
    ['updated', 'Update date'],
    ['org', 'Organization'],
    ['repo', 'Repository'],
    ['reason', 'Closed reason'],
    ['review', 'Review state'],
    ['sha', 'Commit SHA'],
  ])
  function withKey(prefix: string, name: string): string {
    return joinCjk(prefix, LOOSE_KEY.get(looseKey(name)) ?? name)
  }
  function describe(text: string): string {
    return FILTER_DESCRIPTION[text] ?? text
  }
  function valueName(value: string): string {
    return FILTER_VALUE[value] ?? value
  }
  function items(name: string): string {
    return PICKER_ITEMS[name] ?? name
  }
  const fns: readonly ReplacerFn[] = [
    (_, name, description) => `${keyName(name)}，篩選器${description ? `，${describe(description)}` : ''}`,
    (_, value, text) => `${value}，${valueName(text)}`,
    (_, name) => `${joinCjk('有', keyName(name))}，${keyName(name)}`,
    (_, name) => `${joinCjk('無', keyName(name))}，${keyName(name)}`,
    (_, name) => withKey('有', name),
    (_, key) => withKey('排除', KEY_NAME.get(key) ?? key),
    (_, name) => withKey('無', name),
    (_, count) => `進階篩選器對話方塊${count ? `：${count} 個有效篩選器` : ''}`,
    (_, title, index) => `${title ? `${keyName(title)}，` : ''}限定詞 ${index}`,
    (_, title, index) => `${title ? `${OPERATOR[title] ?? keyName(title)}，` : ''}運算子 ${index}`,
    (_, index, edge) => `值 ${index} ${edge === 'From' ? '起始' : '結束'}`,
    (_, value, index) => `${value ? `${valueName(value)}，` : ''}值 ${index}`,
    (_, type) => `輸入${{ text: '文字', number: '數字', date: '日期' }[type] ?? '值'}`,
    (_, name) => `篩選${items(name)}`,
    (_, name) => `選取${items(name)}`,
    (_, name) => `選擇${PICKER_ITEM[name] ?? name}`,
    (_, count, name) =>
      `已選取 ${count} ${PICKER_MEASURE[name] ?? '個'}${PICKER_ITEMS[name] ?? PICKER_ITEM[name] ?? name}`,
    (_, name) => `正在載入${items(name)}...`,
    (_, name) => `載入${items(name)}時發生錯誤。`,
    (_, name) => `沒有可顯示的${items(name)}。`,
    (_, name) => `使用輸入框新增篩選器以比對${items(name)}。`,
  ]
  return { fns, LABEL_SUGGESTION_IGNORE }
})()
const m73 = /* @__PURE__ */ (() => {
  const { archivedLabelName } = m71
  const { joinName } = m72
  const PICKER_SUBJECT: Readonly<Record<string, string>> = {
    assignees: '負責人',
    labels: '標籤',
    milestone: '里程碑',
    milestones: '里程碑',
    projects: '專案',
    'issue type': '議題類型',
    'issue types': '議題類型',
  }
  const RELATION_NAME: Readonly<Record<string, string>> = { 'blocked by': '受阻於', blocking: '阻擋' }
  const SECTION_NAME: Readonly<Record<string, string>> = {
    Assignees: '負責人',
    Labels: '標籤',
    Type: '類型',
    'Issue type': '議題類型',
    Projects: '專案',
    Milestone: '里程碑',
    Relationships: '關係',
    Development: '開發',
    Fields: '欄位',
    Participants: '參與者',
  }
  const REPOSITORY_STATUS: Readonly<Record<string, string>> = {
    public: '公開',
    private: '私人',
    fork: '分叉',
    archived: '已封存',
  }
  const fns: readonly ReplacerFn[] = [
    (_, name) => `編輯${SECTION_NAME[name] ?? name}`,
    (_, archived: string, name: string) => `移除標籤：${archivedLabelName(archived, name)}`,
    (_, name) => joinName(name, '欄位的值'),
    (_, name) => joinName(name, '欄位工具列'),
    (_, name) => joinName('移除欄位', name),
    (_, name) => `${joinName('更新欄位', name)}（按 Enter 送出）`,
    (_, name) => `${joinName(name, '未設定欄位')}。`,
    (_, name) => `${joinName('設定', name)}，目前為空`,
    (_, subject) => joinCjk('目前無法編輯', PICKER_SUBJECT[subject] ?? subject),
    (_, repo, status) => `儲存庫：${repo}${status ? `（${REPOSITORY_STATUS[status] ?? status}）` : ''}`,
    (_, limit, relation) =>
      `每個議題最多可有 ${limit} 個${relation ? `「${RELATION_NAME[relation] ?? relation}」` : ''}關係。若要新增，必須先移除現有關係。`,
    (_, action) => `${action === 'Collapse' ? '摺疊' : '展開'}子議題`,
    (_, head, key, dot) => `${head ? `${head}。` : ''}按 ${key}、Shift、U 查看更多動作${dot ? '。' : ''}`,
    (_, title) => joinName(joinName('開啟', title), '的工作選項'),
    (_, title) => joinName(title, '檢查清單項目'),
  ]
  return { fns }
})()
const m74 = /* @__PURE__ */ (() => {
  const OVERDUE_UNIT: Readonly<Record<string, string>> = { day: '天', month: '個月', year: '年' }
  const LOAD_ERROR: Readonly<Record<string, string>> = {
    'Milestones cannot be loaded due to a system error.': '因系統錯誤而無法載入里程碑。',
    'This milestone cannot be loaded due to a system error.': '因系統錯誤而無法載入此里程碑。',
    'This page cannot be loaded due to a system error.': '因系統錯誤而無法載入此頁面。',
    "This milestone's issues can not be loaded due to a system error.": '因系統錯誤而無法載入此里程碑的議題。',
  }
  const fns: readonly ReplacerFn[] = [
    (_, date, percent, notStarted) =>
      `${joinCjk(translateDate(date) ?? date, '截止')}${percent ? `，已完成 ${percent}%` : notStarted ? '，未開始' : ''}`,
    (_, count, unit) => `逾期 ${count} ${OVERDUE_UNIT[unit] ?? unit}`,
    (_, message) => `${LOAD_ERROR[message] ?? message}請嘗試重新載入頁面，若問題持續發生，請`,
  ]
  return { fns }
})()
const m75 = /* @__PURE__ */ (() => {
  const { joinName } = m72
  const LOCK_REASON: Readonly<Record<string, string>> = {
    'off topic': '離題',
    'too heated': '過於激烈',
    resolved: '已解決',
    spam: '垃圾內容',
  }
  function projectStatus(status: string): string {
    return status === 'No status' ? '無狀態' : status
  }
  function lockReason(reason: string): string {
    return `以${LOCK_REASON[reason] ?? reason}為由`
  }
  const fns: readonly ReplacerFn[] = [
    (_, reason) =>
      reason ? `${lockReason(reason)}鎖定了對話並限制為僅協作者可留言` : '鎖定了對話並限制為僅協作者可留言',
    (_, reason) => lockReason(reason),
    (_, status) => joinName(joinName('透過移至', projectStatus(status)), '關閉了此議題於'),
    (_, status) => joinName(joinName('透過移至', projectStatus(status)), '於'),
    (_, from, to) =>
      joinName(joinName(joinName(joinName('將此議題從', projectStatus(from)), '移至'), projectStatus(to)), '於'),
    (_, status) => joinName(joinName('將此議題移至', projectStatus(status)), '於'),
    (_, subject, sha, branch) =>
      `提交 ${sha} 合併到「${branch}」分支後此${subject === 'issue' ? '議題' : '拉取請求'}將會關閉。`,
  ]
  return { fns }
})()
const m76 = /* @__PURE__ */ (() => {
  const { joinName } = m72
  const CONFIDENCE: Readonly<Record<string, string>> = { High: '高', Medium: '中等', Low: '低' }
  const SUGGESTION_FIELD: Readonly<Record<string, string>> = {
    type: '類型',
    label: '標籤',
    close: '關閉',
    assignee: '負責人',
    field: '欄位',
  }
  function suggestionField(name: string): string {
    return SUGGESTION_FIELD[name.toLowerCase()] ?? name
  }
  function pendingSuggestion(name: string): string {
    return joinName(joinName('待處理的', suggestionField(name)), '建議')
  }
  function confidenceText(level: string | undefined): string {
    return level ? `。${CONFIDENCE[level] ?? level}信賴度` : ''
  }
  const SORT_SUBJECT: Readonly<Record<string, string>> = { comments: '留言', activity: '活動' }
  const STATUS_NAME: Readonly<Record<string, string>> = {
    Open: '開放中',
    Closed: '已關閉',
    'Closed as not planned': '已關閉並標示為不予處理',
    'Closed as duplicate': '已關閉並標示為重複',
    Completed: '已完成',
    'Not planned': '不予處理',
    Duplicate: '重複',
    New: '新',
    Backlog: '待辦清單',
    Todo: '待辦',
    Planned: '已規劃',
    Started: '已開始',
    'In progress': '進行中',
    'In review': '審查中',
    Done: '已完成',
    // 列表项状态图标的 title（Status: Merged）与通用词典一致
    Merged: '已合併',
    Draft: '草稿',
    Queued: '已排入佇列',
    Archived: '已封存',
  }
  function statusName(name: string): string {
    return STATUS_NAME[name] ?? name
  }
  function withStatus(prefix: string, name: string): string {
    return joinName(prefix, statusName(name))
  }
  const SESSION_GROUP: Readonly<Record<string, string>> = {
    'needs input': '需要輸入',
    running: '執行中',
    failed: '失敗',
    complete: '已完成',
    cancelled: '已取消',
  }
  function sessionGroup(name: string): string {
    return SESSION_GROUP[name] ?? name
  }
  function sessionRest(count: string | undefined, name: string | undefined): string {
    if (!count || !name) return ''
    return /^others?$/.test(name) ? `，其他 ${count} 個` : `，${count} 個${sessionGroup(name)}`
  }
  const fns: readonly ReplacerFn[] = [
    (_, title) => joinName(joinName('受議題', title), '阻擋'),
    (_, prefix, count, group, restCount, restName) =>
      `${prefix ? '代理工作階段：' : ''}${count} 個工作階段${sessionGroup(group)}${sessionRest(restCount, restName)}`,
    (_, status, number, comment) =>
      `${comment ? '留言並' : ''}${number ? `標示為 #${number} 的重複項目` : withStatus('標示為', status)}`,
    (_, status, number) => (number ? `狀態已設為 #${number} 的重複項目` : withStatus('狀態已設為', status)),
    (_, status) => withStatus('無法將狀態設為', status),
    (_, status) => `狀態：${statusName(status)}`,
    (_, subject, order) => `${SORT_SUBJECT[subject] ?? subject}排序：${order === 'Oldest' ? '最舊' : '最新'}`,
    (_, level) => `${CONFIDENCE[level] ?? level}信賴度`,
    (_, labels, level) => `待處理的標籤建議：${labels}${confidenceText(level)}。查看詳細資料`,
    (_, field, value, level) =>
      `${pendingSuggestion(field)}${value ? `：${value}` : ''}${confidenceText(level)}。查看詳細資料`,
    (_, field, value, rationale) =>
      `${joinCjk('已套用', suggestionField(field))}：${value}${rationale ? '。查看理由' : ''}`,
  ]
  return { fns }
})()
const m77 = /* @__PURE__ */ (() => {
  const { joinName } = m72
  const SCOPE: Readonly<Record<string, string>> = { repository: '儲存庫', organization: '組織', profile: '個人檔案' }
  const SECTION: Readonly<Record<string, string>> = {
    Private: '私人',
    Shared: '共用',
    private: '私人',
    shared: '共用',
  }
  const ICON_COLOR: Readonly<Record<string, string>> = {
    Gray: '灰色',
    Blue: '藍色',
    Green: '綠色',
    Orange: '橘色',
    Red: '紅色',
    Pink: '粉紅色',
    Purple: '紫色',
  }
  const ICON: Readonly<Record<string, string>> = {
    People: '人群',
    Smiley: '笑臉',
    Mention: '提及',
    Clock: '時鐘',
    'Git pull request': '拉取請求',
    Zap: '閃電',
    'Issue opened': '開放中的議題',
    Person: '人物',
    'Comment discussion': '討論',
    Organization: '組織',
    Briefcase: '公事包',
    'File diff': '檔案差異',
    'Code review': '程式碼審查',
    Codescan: '程式碼掃描',
    Terminal: '終端機',
    Tools: '工具',
    Beaker: '燒杯',
    Alert: '警示',
    Eye: '眼睛',
    Telescope: '望遠鏡',
    Bookmark: '書籤',
    Calendar: '日曆',
    Meter: '儀表',
    Moon: '月亮',
    Sun: '太陽',
    Flame: '火焰',
    Bug: '蟲子',
    'North star': '北極星',
    Rocket: '火箭',
    Squirrel: '松鼠',
    Hubot: 'Hubot',
    Dependabot: 'Dependabot',
    Repo: '儲存庫',
    'Repo locked': '已鎖定的儲存庫',
    Link: '連結',
    'Repo forked': '分叉的儲存庫',
    'Repo template': '範本儲存庫',
    Archive: '封存',
    Home: '首頁',
    Inbox: '收件匣',
    Gear: '齒輪',
    Copilot: 'Copilot',
    Globe: '地球',
    Comment: '留言',
  }
  function scope(name: string): string {
    return SCOPE[name] ?? name
  }
  function section(name: string): string {
    return SECTION[name] ?? name
  }
  function viewName(prefix: string, name: string, suffix: string): string {
    return joinName(joinName(prefix, name), suffix)
  }
  const fns: readonly ReplacerFn[] = [
    (_, login, dot) => `由 ${login} 建立${dot ? ' •' : ''}`,
    (_, action, name) => `${action === 'Expand' ? '展開' : '摺疊'}${section(name)}檢視`,
    (_, count, name) => `顯示全部 ${count} 個${section(name)}檢視`,
    (_, name) => `顯示更多${section(name)}檢視`,
    (_, name) => `所有能查看此${scope(name)}的人都能看到此共用檢視。`,
    (_, name) => `具有${scope(name)}存取權的任何人都能看到此檢視。`,
    (_, name) => `所有能查看此${scope(name)}的人`,
    (_, name) => `將搜尋儲存為檢視。具有${scope(name)}存取權的所有人都能看到檢視。`,
    (_, name) => `供此${scope(name)}中的所有人使用。`,
    (_, name) => `${viewName('確定要刪除檢視', name, '嗎')}？`,
    (_, name, kind) => `${viewName('檢視', name, '已刪除')}。沒有剩餘的${section(kind)}檢視。`,
    (_, name) => `${viewName('檢視', name, '已刪除')}。沒有剩餘的已儲存檢視。`,
    (_, name) => viewName('檢視', name, '已刪除'),
    (_, name) => viewName('檢視', name, '已釘選'),
    (_, name) => viewName('檢視', name, '已取消釘選'),
    (_, name) => joinName('無法釘選', name),
    (_, name) => joinName('無法取消釘選', name),
    (_, name) => viewName('編輯', name, '的描述'),
    (_, name) => viewName('編輯', name, '的標題'),
    (_, color) => `${ICON_COLOR[color] ?? color}`,
    (_, name) => joinCjk(ICON[name] ?? name, '圖示'),
    (_, name) => `可見度：${section(name)}`,
    (_, name) => joinName(name, '中的更多卡片'),
    (_, name, count) => `${joinName(name, '列')}，${count} 張卡片`,
  ]
  return { fns }
})()
const m78 = /* @__PURE__ */ (() => {
  const fns: readonly ReplacerFn[] = [
    (_, count: string, period: string) => `已選取 ${count} 個儲存庫${period ? '。' : ''}`,
  ]
  return { fns }
})()
const m79 = /* @__PURE__ */ (() => {
  const CATEGORIES: Readonly<Record<string, string>> = {
    'Agent apps': '代理應用程式',
    'AI Assisted': 'AI 輔助',
    'API management': 'API 管理',
    'Backup Utilities': '備份公用程式',
    Chat: '聊天',
    'Code quality': '程式碼品質',
    'Code review': '程式碼審查',
    'Code Scanning Ready': '支援程式碼掃描',
    'Code search': '程式碼搜尋',
    'Container CI': '容器 CI',
    'Continuous integration': '持續整合',
    'Dependency management': '相依性管理',
    Deployment: '部署',
    'Deployment Protection Rules': '部署保護規則',
    'Desktop tools': '桌面工具',
    IDEs: 'IDE',
    Learning: '學習',
    Localization: '在地化',
    Mobile: '行動裝置',
    'Mobile CI': '行動裝置 CI',
    Monitoring: '監控',
    'Open Source management': '開源管理',
    'Project management': '專案管理',
    Publishing: '發布',
    'Recently added': '最近新增',
    Reporting: '報告',
    Security: '安全性',
    Support: '支援',
    Sustainability: '永續性',
    Testing: '測試',
    'Time tracking': '時間追蹤',
    Utilities: '公用程式',
    'Game CI': '遊戲 CI',
    'GitHub Sponsors': 'GitHub 贊助',
  }
  function categoryHeading(name: string, kind: string): string {
    return joinCjk(CATEGORIES[name] ?? name, kind === 'apps' ? '應用程式' : '動作')
  }
  const fns: readonly ReplacerFn[] = [
    (_, count: string, period: string) => `${count} 項結果${period ? '。' : ''}`,
    (_, name: string, kind: string) => categoryHeading(name, kind),
  ]
  return { fns }
})()
const m80 = /* @__PURE__ */ (() => {
  const PERMISSION_NAMES: Readonly<Record<string, string>> = {
    'public repositories': '公開儲存庫',
    'public organization information': '公開組織資訊',
    'public user profile data': '公開使用者個人檔案資料',
    actions: '動作',
    administration: '管理',
    checks: '檢查',
    code: '程式碼',
    codespaces: '程式碼空間',
    'commit statuses': '提交狀態',
    contents: '內容',
    'Dependabot alerts': 'Dependabot 警示',
    'Dependabot secrets': 'Dependabot 機密',
    deployments: '部署',
    discussions: '討論',
    'email addresses': '電子郵件地址',
    emails: '電子郵件',
    environments: '環境',
    followers: '追蹤者',
    gists: '程式碼片段',
    'gpg keys': 'GPG 金鑰',
    'git ssh keys': 'Git SSH 金鑰',
    issues: '議題',
    members: '成員',
    'merge queues': '合併佇列',
    metadata: '中繼資料',
    'organization administration': '組織管理',
    'organization hooks': '組織 Web 鉤子',
    'organization plan': '組織方案',
    'organization projects': '組織專案',
    'organization secrets': '組織機密',
    packages: '套件',
    pages: '頁面',
    plan: '方案',
    profile: '個人檔案',
    projects: '專案',
    'pull requests': '拉取請求',
    'repository hooks': '儲存庫 Web 鉤子',
    'repository projects': '儲存庫專案',
    'secret scanning alerts': '機密掃描警示',
    secrets: '機密',
    'security events': '安全性事件',
    starring: '加星號',
    statuses: '狀態',
    'team discussions': '團隊討論',
    variables: '變數',
    watching: '關注',
    webhooks: 'Web 鉤子',
    workflows: '工作流程',
  }
  function splitList(list: string): string[] {
    return list.split(/, and |, | and /)
  }
  function joinList(items: readonly string[]): string {
    if (items.length < 2) return items.join('')
    return joinCjk(joinCjk(items.slice(0, -1).join('、'), '和'), items[items.length - 1]!)
  }
  function permissionList(list: string): string {
    return joinList(splitList(list).map((item) => PERMISSION_NAMES[item] ?? item))
  }
  function accessTo(list: string): string {
    return joinCjk('存取權適用於', permissionList(list))
  }
  const UNIT_NAMES: Readonly<Record<string, string>> = {
    user: '使用者',
    seat: '席次',
    member: '成員',
    repository: '儲存庫',
    repo: '儲存庫',
    developer: '開發人員',
    committer: '提交者',
  }
  const PLAN_NAMES: Readonly<Record<string, string>> = {
    Free: '免費版',
    Pro: '專業版',
    Team: '團隊版',
    Business: '商務版',
    Enterprise: '企業版',
    'Open Source': '開源',
    'Open source': '開源',
    Starter: '入門版',
    Basic: '基本版',
    Standard: '標準版',
    Premium: '進階版',
  }
  function planName(name: string): string {
    return PLAN_NAMES[name] ?? name
  }
  function planNames(list: string): string {
    return joinList(splitList(list).map(planName))
  }
  const fns: readonly ReplacerFn[] = [
    (_, names: string, plural: string) =>
      joinCjk(joinCjk('提供', plural ? planNames(names) : planName(names)), '方案。'),
    (_, unit: string) => joinCjk(UNIT_NAMES[unit] ?? unit, '數量'),
    (_, count: string, unit: string) => `免費試用 ${count} ${unit === 'day' ? '天' : '個月'}`,
    (_, unit: string) => `/ ${UNIT_NAMES[unit] ?? unit}`,
    (_, list: string) => accessTo(list),
  ]
  return { fns }
})()
const m81 = /* @__PURE__ */ (() => {
  const VISIBILITY: Readonly<Record<string, string>> = {
    public: '公開',
    private: '私人',
    internal: '內部',
  }
  const VISIBILITY_VERB: Readonly<Record<string, string>> = {
    will: '將能看到',
    may: '可能會看到',
  }
  const fns: readonly ReplacerFn[] = [
    (_, name, period) => `此帳號已有名為 ${name} 的儲存庫${period ? '。' : ''}`,
    (_, name, period) => `你的新儲存庫將建立為 ${name}${period ? '。' : ''}`,
    (_, inspiration, name) => `好的儲存庫名稱簡短好記。${inspiration ? '需要靈感嗎？' : ''}不妨試試 ${name}？`,
    (_, visibility) => `選擇可見度：${VISIBILITY[visibility.toLowerCase()] ?? visibility}`,
    (_, visibility, org) => `你正在 ${org} 組織中建立${VISIBILITY[visibility] ?? visibility}儲存庫。`,
    (_, owner, period) => `將此儲存庫連接到 ${owner} 訂閱的應用程式${period ? '。' : ''}`,
    (_, count, period) => `你訂閱了 ${count} 個市集應用程式${period ? '。' : ''}`,
    (_, owner, verb) => `(${owner}) ${VISIBILITY_VERB[verb] ?? verb}：`,
  ]
  return { fns }
})()
const m82 = /* @__PURE__ */ (() => {
  const WATCH_BUTTON: Readonly<Record<string, string>> = {
    Watch: '關注',
    Unwatch: '取消關注',
  }
  const WATCH_SELECTION: Readonly<Record<string, string>> = {
    Participating: '參與',
    'All Activity': '所有活動',
    Ignore: '忽略',
    Custom: '自訂',
  }
  const THREAD_TYPES: Readonly<Record<string, string>> = {
    Issues: '議題',
    'Pull requests': '拉取請求',
    Releases: '發行版本',
    Discussions: '討論',
    'Security alerts': '安全性警示',
  }
  const QUALIFIER_HINTS: Readonly<Record<string, string>> = {
    'filter by repository': '依儲存庫篩選',
    'filter by status or discussion type': '依狀態或討論類型篩選',
    'filter by notification reason': '依通知原因篩選',
    'filter by notification author': '依通知作者篩選',
    'filter by organization': '依組織篩選',
  }
  const MARK_STATES: Readonly<Record<string, string>> = {
    Done: '完成',
    Unread: '未讀',
    Read: '已讀',
  }
  const DEFAULT_FILTERS: Readonly<Record<string, string>> = {
    Assigned: '已指派',
    Participating: '參與',
    Mentioned: '提及我的',
    'Team mentioned': '提及我的團隊',
    'Review requested': '審查請求',
  }
  const fns: readonly ReplacerFn[] = [
    (_, qualifier: string, hint: string) => `${qualifier}，${QUALIFIER_HINTS[hint] ?? hint}，篩選器`,
    (_, button: string, selection: string, repo: string, count: string) =>
      `${WATCH_BUTTON[button] ?? button}：${repo}（${WATCH_SELECTION[selection] ?? selection}）。${count} 位使用者正在關注此儲存庫。按一下可變更訂閱設定。`,
    (_, thread: string) => `此儲存庫未啟用${THREAD_TYPES[thread] ?? thread}`,
    (_, key: string, state: string) => `查看通知時，按 ${key} 可將其標示為${MARK_STATES[state] ?? state}。`,
    (_, icon: string, name: string) => `${icon} ${DEFAULT_FILTERS[name] ?? name}`,
  ]
  return { fns }
})()
const m83 = /* @__PURE__ */ (() => {
  const fns: readonly ReplacerFn[] = [
    (_, label: string, target: string) =>
      `將 \`${label}\` 加入工作流程 YAML 以傳送作業至${target === 'this runner' ? '此執行器' : ' GitHub 代管的執行器'}。`,
  ]
  return { fns }
})()
const m84 = /* @__PURE__ */ (() => {
  const FILTER_TARGET: Readonly<Record<string, string>> = {
    action: '動作',
    actor: '執行者',
    country: '國家/地區',
    'created date': '建立日期',
    operation: '操作類型',
    organization: '組織',
    repository: '儲存庫',
    team: '團隊',
    user: '使用者',
  }
  const fns: readonly ReplacerFn[] = [
    (_, qualifier: string, target: string) => `${qualifier}: 依${FILTER_TARGET[target] ?? target}篩選`,
  ]
  return { fns }
})()
const m85 = /* @__PURE__ */ (() => {
  const TIMEFRAMES: Readonly<Record<string, string>> = {
    Today: '今天',
    'Current month': '本月',
    'Last month': '上個月',
    'This year': '今年',
    'Last year': '去年',
    Custom: '自訂',
    'Custom range': '自訂範圍',
  }
  const GROUPS: Readonly<Record<string, string>> = {
    None: '無',
    Product: '產品',
    Products: '產品',
    SKU: 'SKU',
    SKUs: 'SKU',
    Repository: '儲存庫',
    Repositories: '儲存庫',
    Model: '模型',
    Models: '模型',
    Organization: '組織',
    Organizations: '組織',
    User: '使用者',
    Users: '使用者',
    'Cost center': '成本中心',
  }
  function groupedBy(group: string): string {
    return joinCjk(joinCjk('依', GROUPS[group] ?? group), '分組')
  }
  const USAGE_PRODUCTS: Readonly<Record<string, string>> = {
    'Metered usage': '計量使用量',
    'AI usage': 'AI 使用量',
    'Actions usage': '動作使用量',
    'Copilot usage': 'Copilot 使用量',
    'Codespaces usage': '程式碼空間使用量',
    'Git_lfs usage': 'Git LFS 使用量',
    'Git LFS usage': 'Git LFS 使用量',
    'Packages usage': '套件使用量',
    'Models usage': '模型使用量',
    'Spark usage': 'Spark 使用量',
    'Advanced Security usage': '進階安全性使用量',
  }
  const PRODUCTS: Readonly<Record<string, string>> = {
    'Advanced Security': '進階安全性',
    'Secret Protection': '機密保護',
    'Code Security': '程式碼安全性',
    'Code Quality': '程式碼品質',
  }
  const PLANS: Readonly<Record<string, string>> = {
    Free: '免費版',
    Team: '團隊版',
    Enterprise: '企業版',
  }
  const PLAN_NAMES: Readonly<Record<string, string>> = {
    'GitHub Free': 'GitHub 免費版',
    'GitHub Team': 'GitHub 團隊版',
    'GitHub Enterprise': 'GitHub 企業版',
    'GitHub Add-Ons': 'GitHub 附加元件',
    'Copilot Free': 'Copilot 免費版',
    'Copilot Business': 'Copilot 商務版',
    'Copilot Enterprise': 'Copilot 企業版',
    'GitHub Advanced Security': 'GitHub 進階安全性',
    'GitHub Secret Protection': 'GitHub 機密保護',
    'GitHub Code Security': 'GitHub 程式碼安全性',
    ...PRODUCTS,
  }
  function translatePlan(name: string): string {
    return PLAN_NAMES[name] ?? name
  }
  const ORDINALS: Readonly<Record<string, string>> = { two: '兩', three: '三', four: '四', five: '五' }
  const INCLUDED_ITEMS: Readonly<Record<string, string>> = {
    'Actions storage': '動作儲存空間',
    'Git LFS bandwidth': 'Git LFS 頻寬',
    'Git LFS storage': 'Git LFS 儲存空間',
    'Packages data transfer': '套件資料傳輸',
    'Packages storage': '套件儲存空間',
    'Codespaces storage': '程式碼空間的儲存空間',
  }
  const PERIODS: Readonly<Record<string, string>> = {
    today: '今天',
    'this month': '本月',
    'last month': '上個月',
    'this year': '今年',
    'last year': '去年',
  }
  function dateRange(start: string, end: string): string {
    return `${translateTime(start)} - ${translateTime(end)}`
  }
  const fns: readonly ReplacerFn[] = [
    (_, plan: string) => `GitHub ${PLANS[plan]}的成員請求`,
    (_, plan: string) => `${PLANS[plan]}功能`,
    (_, github: string | undefined, plan: string) => `${github ? 'GitHub ' : ''}${PLANS[plan]}組織方案`,
    (_, name: string) => joinCjk(joinCjk('查看', translatePlan(name)), '說明文件'),
    (_, feature: string, date: string) =>
      joinCjk(
        joinCjk(joinCjk(joinCjk('管理員已於', translateTime(date)), '拒絕你對'), translatePlan(feature)),
        '的請求。',
      ),
    (_, kind: string, start: string, end: string, dot: string) => {
      const label = kind === 'Gross metered usage' ? '的計量使用量總額' : '期間包含的使用量折扣'
      return `${joinCjk(dateRange(start, end), label)}${dot ? '。' : ''}`
    },
    (_, start: string, end: string, days: string) =>
      `${joinCjk(dateRange(start, end), '的目前使用量。')}每月配額將在 ${days} 天後重設。`,
    (_, days: string, date: string) => joinCjk(joinCjk(`${days} 天後於`, translateTime(date)), '重設'),
    (_, days: string, dot: string) => `包含的使用量上限將在 ${days} 天後重設${dot ? '。' : ''}`,
    (_, tilde: string, amount: string, star: string) => `折抵${tilde ? '約' : ''} ${amount}${star}`,
    (_, amount: string, date: string, dot: string) =>
      `${joinCjk(translateTime(date), '前每月折抵')} ${amount}${dot ? '。' : ''}`,
    (_, date: string, dot: string) => `${joinCjk('至', translateTime(date))}${dot ? '。' : ''}`,
    (_, amount: string, item: string) => `包含 ${amount} GB ${INCLUDED_ITEMS[item] ?? item}`,
    (_, count: string, dot: string) => `費用依 ${count} 個額外進階請求計算${dot ? '。' : ''}`,
    (_, count: string, dot: string) => `費用依 ${count} 個額外權杖單位計算${dot ? '。' : ''}`,
    (_, period: string, year: string) => `時間範圍：${TIMEFRAMES[period] ?? period}${year ? ` (${year})` : ''}`,
    (_, period: string, year: string) => `${TIMEFRAMES[period] ?? period} (${year})`,
    (_, by: string | undefined, group: string) => `${by ? '分組依據' : '分組'}：${GROUPS[group] ?? group}`,
    (_, product: string, group: string) => joinCjk(`${groupedBy(group)}的`, USAGE_PRODUCTS[product] ?? product),
    (_, count: string, period: string) => `${PERIODS[period] ?? period}前${ORDINALS[count] ?? count}名的儲存庫`,
    (_, date: string) => `${translateTime(date)}（所有時間皆為 UTC）`,
    (_, date: string, dot: string) => `${joinCjk(translateTime(date), '的使用量')}${dot ? '。' : ''}`,
    (_, start: string, end: string) => dateRange(start, end),
    (_, product: string) => `瞭解${PRODUCTS[product]}`,
    (_, verb: string, date: string) =>
      joinCjk(joinCjk(verb === 'ends' ? '試用將於' : '試用已於', translateTime(date)), '結束。'),
    (_, count: string, kind: string) => `金額依 ${count} 個${kind === 'billable' ? '可計費' : '已購買的'}授權計算。`,
    (_, count: string, date: string) =>
      `金額依 ${count} 個可計費授權計算，${joinCjk(joinCjk('應於', translateTime(date)), '前支付。')}`,
    (_, count: string, github: string | undefined, product: string) =>
      `${count} 個${github ? ' GitHub ' : ''}${PRODUCTS[product] ?? product}授權`,
  ]
  return { fns }
})()
const m86 = /* @__PURE__ */ (() => {
  const fns: readonly ReplacerFn[] = [(_, domain: string, dot: string) => `已成功驗證 ${domain}${dot ? '。' : ''}`]
  return { fns }
})()
const m87 = /* @__PURE__ */ (() => {
  const ENTITY_TYPES: Readonly<Record<string, string>> = { enterprise: '企業', organization: '組織' }
  const fns: readonly ReplacerFn[] = [
    (_, count: string, max: string, dot: string) => `目前有 ${count} 個字元，上限為 ${max} 個${dot ? '。' : ''}`,
    (_, entity: string) => `按一下下載記憶即表示你確認有權代表此${ENTITY_TYPES[entity]}的使用者存取這些資訊。`,
    (_, level: string) => `排除路徑繼承自${ENTITY_TYPES[level]}`,
    (_, level: string, name: string) => `排除路徑繼承自${ENTITY_TYPES[level]} ${name}：`,
  ]
  return { fns }
})()
const m88 = /* @__PURE__ */ (() => {
  const DURATION_UNIT: Readonly<Record<string, string>> = {
    second: '秒',
    minute: '分鐘',
    hour: '小時',
    day: '天',
    week: '週',
    month: '個月',
    year: '年',
  }
  const DURATION_QUALIFIER: Readonly<Record<string, string>> = { about: '約', almost: '將近', over: '超過' }
  function enabledRemaining(qualifier: string | undefined, amount: string, unit: string, dot: string): string {
    const prefix = qualifier ? (DURATION_QUALIFIER[qualifier] ?? '') : ''
    const count = /^\d+$/.test(amount) ? amount : '1'
    return `已啟用剩餘${prefix} ${count} ${DURATION_UNIT[unit] ?? unit}${dot ? '。' : ''}`
  }
  const fns: readonly ReplacerFn[] = [
    (_, dot: string) => `已啟用剩餘不到 1 分鐘${dot ? '。' : ''}`,
    (_, qualifier: string, amount: string, unit: string, dot: string) => enabledRemaining(qualifier, amount, unit, dot),
  ]
  return { fns }
})()
const m89 = /* @__PURE__ */ (() => {
  const PERMISSION_NAMES: Readonly<Record<string, string>> = {
    'No permission': '無權限',
    'No access': '無存取權',
    None: '無',
    Read: '讀取',
    Write: '寫入',
    Admin: '管理員',
  }
  function quotedPermission(quote: string, permission: string): string {
    const name = PERMISSION_NAMES[permission] ?? permission
    return quote ? `「${name}」` : name
  }
  const fns: readonly ReplacerFn[] = [
    (_, kind: string, quote: string, permission: string) =>
      `將${kind === 'base' ? '基本' : '預設'}權限變更為${quotedPermission(quote, permission)}`,
    (_, quote: string, permission: string) => `儲存庫基本權限已更新為${quotedPermission(quote, permission)}。`,
    (_, quote: string, permission: string) => `專案基本權限已更新為${quotedPermission(quote, permission)}。`,
  ]
  return { fns }
})()
const m90 = /* @__PURE__ */ (() => {
  const DEPENDABOT_RULES_SCOPED: Readonly<Record<string, string>> = {
    'Rule created.': '已建立規則。',
    'Rule saved. It may take a moment for this rule to be applied to matching alerts':
      '已儲存規則。此規則可能需要一些時間才會套用到相符的警示',
    'Rule saved.': '已儲存規則。',
    'Rule was successfully deleted.': '已刪除規則。',
    '/ Dependabot rules': '/ Dependabot 規則',
    // preset 取「預設集」，与 default（預設）区分
    'GitHub presets': 'GitHub 預設集',
    'Managed by GitHub': '由 GitHub 管理',
    'Edit curated rule': '編輯精選規則',
    'Edit rule': '編輯規則',
    'Dismiss low-impact alerts for development-scoped dependencies': '解除開發範圍相依項目的低影響警示',
    'In a developer (non-production or runtime) environment, these alerts are unlikely to be exploitable or have limited effect like slow builds or long-running tests.':
      '在開發環境（非正式環境、非執行階段）中，這些警示不太可能被利用，或影響有限，例如建置變慢或測試執行時間較長。',
    'Learn more about this methodology.': '瞭解此方法。',
    'Repository rules': '儲存庫規則',
    'Organization rules': '組織規則',
    'Edit custom rule': '編輯自訂規則',
    'The following inputs have errors:': '下列輸入有錯誤：',
    'Rule name': '規則名稱',
    // 表单校验提示：add 指填写名称，作「輸入」
    'Add a rule name': '輸入規則名稱',
    State: '狀態',
    Enforced: '已強制執行',
    // 「目標警示」自动补全只译分组标题，筛选取值（critical、runtime 等）要原样输入查询，照原文
    'Target alerts': '目標警示',
    'Add rule metadata': '新增規則中繼資料',
    Severities: '嚴重性',
    Scopes: '範圍',
    'Rules will be applied for alerts matching all included metadata.': '規則會套用到與所有包含的中繼資料相符的警示。',
    'Select one or more rules to apply to matching alerts.': '選取一或多個要套用到相符警示的規則。',
    'Dependabot will automatically close or reopen alerts based on selected criteria.':
      'Dependabot 會根據選取的條件自動關閉或重新開啟警示。',
    'Until patch is available': '直到有可用的修補程式',
    // 拉取请求语境的动词 open → 建立（安全更新即 Dependabot 创建的拉取请求）
    'Open a pull request to resolve alerts': '建立拉取請求以解決警示',
    'Dependabot will attempt to open security updates based on selected criteria.':
      'Dependabot 會根據選取的條件嘗試建立安全性更新。',
    'Create rule': '建立規則',
    '/ Edit rule': '/ 編輯規則',
    'Save rule': '儲存規則',
    'Delete this rule': '刪除此規則',
    'Deleting this rule can potentially reopen associated alerts.': '刪除此規則可能會重新開啟關聯的警示。',
    'Are you sure you want to delete this rule?': '確定要刪除此規則嗎？',
    '/ GitHub Preset rule': '/ GitHub 預設集規則',
  }
  const DEPENDABOT_RULES_REGEXP: readonly RegExpRule[] = [
    [/^(\d+) rules? enabled$/, '已啟用 $1 個規則'],
    // 规则名两侧的引号随原文（作「」），原文无逗号，译文不加
    [
      /^This will permanently delete the rule "([^"]{1,200})" and potentially reopen associated alerts\.$/,
      '這會永久刪除規則「$1」並可能重新開啟關聯的警示。',
    ],
  ]
  const BYPASS_ACTOR_NAMES: ReadonlyMap<string, string> = new Map([
    ['admin', '管理員'],
    ['maintain', '維護'],
    ['write', '寫入'],
    ['Organization admin', '組織管理員'],
    ['Unknown', '未知'],
  ])
  const BYPASS_ACTOR_ACTIONS_RULE: RegExpRule = [
    /^(.+) Bypass actor actions$/,
    (_, name: string) => {
      const builtin = BYPASS_ACTOR_NAMES.get(name)
      return builtin === undefined ? `可繞過的執行者 ${name} 的動作` : `可繞過的執行者${builtin}的動作`
    },
  ]
  const fns: readonly ReplacerFn[] = [
    (_, org: string, dot: string) => `要求 ${org} 組織中的所有人啟用雙重驗證${dot ? '。' : ''}`,
    (_, org: string, dot: string) => `要求 ${org} 組織的所有成員透過 SAML SSO 驗證身分${dot ? '。' : ''}`,
    (_, name: string) => {
      const builtin = BYPASS_ACTOR_NAMES.get(name)
      return builtin === undefined ? `可繞過的執行者 ${name} 的動作` : `可繞過的執行者${builtin}的動作`
    },
  ]
  return { fns, BYPASS_ACTOR_ACTIONS_RULE, DEPENDABOT_RULES_REGEXP, DEPENDABOT_RULES_SCOPED }
})()
const m161 = /* @__PURE__ */ (() => {
  const UNIT_LABEL: Readonly<Record<string, string>> = { week: '週', month: '個月', year: '年' }
  function lastUsedLabel(amount: string | undefined, unit: string): string {
    const label = UNIT_LABEL[unit] ?? unit
    return amount ? `最近 ${amount} ${label}內使用過` : `最近一${label}內使用過`
  }
  const LAST_USED_RE = /^Last used within the last (?:(\d+) )?(week|month|year)s?$/
  function translateLastUsed(text: string): string | undefined {
    const match = LAST_USED_RE.exec(text)
    return match ? lastUsedLabel(match[1], match[2]!) : undefined
  }
  function translateUsage(text: string): string {
    return text === 'Never used' ? '從未使用' : (translateLastUsed(text) ?? text)
  }
  const KEY_ACCESS: Readonly<Record<string, string>> = { 'Read/write': '讀寫', 'Read-only': '唯讀' }
  const fns: readonly ReplacerFn[] = [
    (_, date: string) => joinCjk('新增於', translateTime(date)),
    (_, amount: string, unit: string) => lastUsedLabel(amount || undefined, unit),
    (_, access: string) => `— ${KEY_ACCESS[access] ?? access}`,
    (_, title: string, dot: string) => `已成功新增金鑰「${title}」${dot ? '。' : ''}`,
  ]
  return { fns, translateUsage }
})()
const m166 = /* @__PURE__ */ (() => {
  const { translateUsage } = m161
  const WEEKDAYS: Readonly<Record<string, string>> = {
    Sun: '週日',
    Mon: '週一',
    Tue: '週二',
    Wed: '週三',
    Thu: '週四',
    Fri: '週五',
    Sat: '週六',
  }
  const MONTH_NUMBERS: Readonly<Record<string, number>> = {
    jan: 1,
    feb: 2,
    mar: 3,
    apr: 4,
    may: 5,
    jun: 6,
    jul: 7,
    aug: 8,
    sep: 9,
    oct: 10,
    nov: 11,
    dec: 12,
  }
  const WEEKDAY_DATE_RE = new RegExp(`^(Sun|Mon|Tue|Wed|Thu|Fri|Sat), (${MONTH_SOURCE}) (\\d{1,2}),? (\\d{4})$`)
  function translateTokenDate(text: string): string {
    const match = WEEKDAY_DATE_RE.exec(text)
    if (!match) return translateTime(text)
    const month = MONTH_NUMBERS[match[2]!.slice(0, 3).toLowerCase()]
    if (month === undefined) return text
    return `${formatDate(Number(match[4]), month, Number(match[3]))}${WEEKDAYS[match[1]!] ?? ''}`
  }
  function datePhrase(prefix: string, date: string, suffix = ''): string {
    return joinCjk(joinCjk(prefix, translateTokenDate(date)), suffix)
  }
  function period(dot: string): string {
    return dot ? '。' : ''
  }
  const OWNER_KIND: Readonly<Record<string, string>> = { organization: '組織', enterprise: '企業' }
  function policyOwner(name: string): string {
    const match = /^(.+) (organization|enterprise)$/.exec(name)
    return match ? `${match[1]} ${OWNER_KIND[match[2]!] ?? match[2]}` : name
  }
  const fns: readonly ReplacerFn[] = [
    (_, state: string, date: string, dot: string) =>
      state === 'Expires'
        ? `${datePhrase('將於', date, '到期')}${period(dot)}`
        : `${datePhrase('已於', date, '過期')}${period(dot)}`,
    (_, date: string, dot: string) => `${datePhrase('此權杖將於', date, '到期')}${period(dot)}`,
    (_, date: string, dot: string) => `${datePhrase('此權杖已於', date, '過期')}${period(dot)}`,
    (_, date: string, dot: string) => `${datePhrase('權杖將於', date, '到期')}${period(dot)}`,
    (_, time: string, dot: string) => `${joinCjk(translateTime(time), '到期')}${period(dot)}`,
    (_, days: string, date: string) => `${days} 天（${translateTokenDate(date)}）`,
    (_, date: string, dot: string) => `${translateTokenDate(date)}${period(dot)}`,
    (_, usage: string) => `${translateUsage(usage)} •`,
    (_, count: string, colon: string) => `所有儲存庫的 ${count} 項權限${colon ? '：' : ''}`,
    (_, count: string, repos: string, colon: string) => `${repos} 個儲存庫的 ${count} 項權限${colon ? '：' : ''}`,
    (_, owner: string, days: string, exempt: string) => {
      const subject = owner ? joinCjk(policyOwner(owner), '要求') : '要求'
      const note = exempt ? '你身為企業管理員不受此要求限制。' : ''
      return `${subject}精細個人存取權杖的最長有效期為 ${days} 天。${note}`
    },
  ]
  return { fns, translateTokenDate }
})()
const m91 = /* @__PURE__ */ (() => {
  const { translateUsage } = m161
  const { translateTokenDate } = m166
  function period(dot: string): string {
    return dot ? '。' : ''
  }
  const fns: readonly ReplacerFn[] = [
    (_, state: string, date: string, dot: string) =>
      state === 'Expires'
        ? `${joinCjk(joinCjk('將於', translateTokenDate(date)), '到期')}${period(dot)}`
        : `${joinCjk(joinCjk('已於', translateTokenDate(date)), '過期')}${period(dot)}`,
    (_, usage: string) => translateUsage(usage),
    (_, usage: string) => `${translateUsage(usage)} •`,
  ]
  return { fns }
})()
const m92 = /* @__PURE__ */ (() => {
  const fns: readonly ReplacerFn[] = [(_, seconds: string, dot: string) => `耗時 ${seconds} 秒${dot ? '。' : ''}`]
  return { fns }
})()
const m93 = /* @__PURE__ */ (() => {
  const SELECTED_KINDS: Readonly<Record<string, string>> = {
    member: '位成員',
    collaborator: '位協作者',
    team: '個團隊',
  }
  const METRIC_PERIODS: Readonly<Record<string, string>> = {
    'current week (mon-sun)': '本週（週一至週日）',
    'current month': '本月',
    'this month': '本月',
    'last month': '上個月',
    'last 30 days': '過去 30 天',
    'last 90 days': '過去 90 天',
    'last year': '去年',
    custom: '自訂範圍',
  }
  const USAGE_METRICS: Readonly<Record<string, string>> = { minutes: '總分鐘數', 'job runs': '作業執行總數' }
  const PERFORMANCE_METRICS: Readonly<Record<string, string>> = {
    'Average run time of': '作業的平均執行時間',
    'Average queue time of': '作業的平均佇列時間',
    'Failure rate across': '作業的失敗率',
    'Total minutes used across failed': '失敗作業使用的總分鐘數',
  }
  function metricPeriod(text: string): string {
    const key = text.toLowerCase()
    return Object.hasOwn(METRIC_PERIODS, key) ? METRIC_PERIODS[key]! : text
  }
  const fns: readonly ReplacerFn[] = [
    (_, count: string, kind: string, ellipsis?: string) =>
      `已選取 ${count} ${SELECTED_KINDS[kind] ?? kind}${ellipsis ?? ''}`,
    (_, login: string, org: string, mail?: string, url?: string) =>
      `已邀請 ${login} 加入 ${org}！${mail ? '對方很快就會收到電子郵件。' : ''}${url ? `對方也可以造訪 ${url} 接受邀請。` : ''}`,
    (_, time: string) => joinCjk(translateTime(time), '邀請'),
    (_, count?: string, login?: string) =>
      count ? `要將 ${count} 位成員轉換為外部協作者嗎？` : `要將 ${login} 轉換為外部協作者嗎？`,
    (_, count: string, org?: string) => `將 ${count} 位成員移出${org ? ` ${org}` : ''}`,
    (_, action: string, count: string) => `你已${action === 'publicized' ? '公開' : '隱藏'} ${count} 個成員身分。`,
    (_, role) => `檢視角度：${role === 'Member' ? '成員' : '公開'}`,
    (_, metric: string, period: string) =>
      `此組織所有工作流程${metricPeriod(period)}的${USAGE_METRICS[metric] ?? metric}`,
    (_, metric: string, period: string) => `此組織${metricPeriod(period)}${PERFORMANCE_METRICS[metric] ?? metric}`,
  ]
  return { fns }
})()
const m95 = /* @__PURE__ */ (() => {
  const STAT_KINDS: Readonly<Record<string, string>> = {
    fork: '分叉',
    forks: '分叉',
    star: '星',
    stars: '星',
    issue: '議題',
    issues: '議題',
    'pull request': '拉取請求',
    'pull requests': '拉取請求',
  }
  const STAT_MEASURES: Readonly<Record<string, string>> = { star: '顆', stars: '顆' }
  const SORT_FIELDS: Readonly<Record<string, string>> = {
    Relevance: '相關性',
    'Last pushed': '上次推送',
    Name: '名稱',
    Stars: '星號',
  }
  function sortDirection(order: string): string {
    return order === 'ascending' ? '遞增' : '遞減'
  }
  const fns: readonly ReplacerFn[] = [
    (_, field, order) => `依${SORT_FIELDS[field] ?? field}${sortDirection(order)}排序`,
    (_, count, kind, repo) => `${repo} 的 ${count} ${STAT_MEASURES[kind] ?? '個'}${STAT_KINDS[kind] ?? kind}`,
    (_, count, field, order) =>
      `找到 ${count} 個儲存庫。清單依${SORT_FIELDS[field] ?? field}${sortDirection(order)}排列。`,
  ]
  return { fns, sortDirection }
})()
const m94 = /* @__PURE__ */ (() => {
  const { sortDirection } = m95
  const FILTER_KEY: Readonly<Record<string, string>> = {
    'Admin Access': '管理員權限',
    Archived: '已封存',
    Contributions: '貢獻',
    Fork: '分叉',
    Has: '有',
    In: '範圍',
    Is: '是',
    License: '授權條款',
    Mirror: '鏡像',
    Organization: '組織',
    Owner: '擁有者',
    Sort: '排序',
    Sponsorable: '可贊助',
    Template: '範本',
    Topic: '主題',
    User: '使用者',
    Visibility: '可見度',
    Deployable: '可部署',
    Deployed: '已部署',
    'Runtime risk': '執行階段風險',
    'Custom properties': '自訂屬性',
    Language: '語言',
    // 与说明 Creation date、议题筛选框的同一限定符同译
    Created: '建立日期',
    'Last updated': '上次更新',
    'Total stars': '星號總數',
    'Total help-wanted issues': '需要協助的議題總數',
    'Total good-first issues': '適合新手的議題總數',
    'Total forks': '分叉總數',
    'Size (Kb)': '大小 (Kb)',
    'Total topics': '主題總數',
  }
  const FILTER_DESCRIPTION: Readonly<Record<string, string>> = {
    'Order of results': '結果順序',
    'Filter by runtime risks associated with the deployment': '依部署的執行階段風險篩選',
    'Filter by custom properties': '依自訂屬性篩選',
    'Programming language': '程式語言',
    'Creation date': '建立日期',
    'Last updated date': '上次更新日期',
  }
  const FILTER_VALUE: Readonly<Record<string, string>> = {
    README: '讀我檔案',
    Me: '我',
    'Funding file': '贊助檔案',
    Public: '公開',
    Private: '私人',
    Internal: '內部',
    Sponsorable: '可贊助',
    Name: '名稱',
    Description: '描述',
    Topics: '主題',
    'Recently pushed': '最近推送',
    Language: '語言',
    License: '授權條款',
    Size: '大小',
    'Total stars': '星號總數',
    'Total forks': '分叉總數',
    Relevance: '相關性',
    'Help-wanted issues': '需要協助的議題',
    True: '是',
    False: '否',
    Today: '今天',
    'This month': '本月',
    'This year': '今年',
    'At least 1': '至少 1',
    'More than 10': '多於 10',
    'Critical resource': '關鍵資源',
    'Internet exposed': '暴露於網際網路',
    'Lateral movement': '橫向移動',
    'Sensitive data': '敏感資料',
  }
  const OPERATOR: Readonly<Record<string, string>> = {
    'is one of': '是下列其中之一',
    'is not one of': '不是下列其中之一',
    is: '是',
    'is not': '不是',
    'greater than': '大於',
    'less than': '小於',
    'greater than or equal to': '大於或等於',
    'less than or equal to': '小於或等於',
    'equal to': '等於',
    before: '早於',
    after: '晚於',
    'before and including': '早於或等於',
    'after and including': '晚於或等於',
    between: '介於',
  }
  const VALUE_TYPE: Readonly<Record<string, string>> = { text: '文字', number: '數字', date: '日期' }
  const EXCLUDE_KEY: Readonly<Record<string, string>> = {
    admin: '管理員權限',
    archived: '已封存',
    'contributed-by': '貢獻',
    fork: '分叉',
    has: '有',
    in: '範圍',
    is: '是',
    license: '授權條款',
    mirror: '鏡像',
    org: '組織',
    owner: '擁有者',
    sort: '排序',
    sponsorable: '可贊助',
    template: '範本',
    topic: '主題',
    user: '使用者',
    visibility: '可見度',
    deployable: '可部署',
    deployed: '已部署',
    'runtime-risk': '執行階段風險',
    created: '建立日期',
    pushed: '上次更新',
    language: '語言',
  }
  const PROPERTY_VALUE: Readonly<Record<string, string>> = { True: '是', False: '否' }
  const PROPERTY_PREFIX = 'Property: '
  const SORT_VALUE_RE =
    /^(Recently pushed|Name|Language|License|Topics|Size|Total stars|Total forks|Help-wanted issues) \((ascending|descending)\)$/
  function pick(map: Readonly<Record<string, string>>, key: string): string | undefined {
    return Object.hasOwn(map, key) ? map[key] : undefined
  }
  function keyName(name: string): string {
    if (name.startsWith(PROPERTY_PREFIX)) return `屬性：${name.slice(PROPERTY_PREFIX.length)}`
    return pick(FILTER_KEY, name) ?? name
  }
  function sortValue(field: string, order: string): string {
    return `${pick(FILTER_VALUE, field) ?? field}（${sortDirection(order)}）`
  }
  function valueName(value: string): string {
    const known = pick(FILTER_VALUE, value)
    if (known !== undefined) return known
    const sort = SORT_VALUE_RE.exec(value)
    if (sort) return sortValue(sort[1]!, sort[2]!)
    return value.startsWith(PROPERTY_PREFIX) ? keyName(value) : value
  }
  function propertyValueName(value: string): string {
    return pick(PROPERTY_VALUE, value) ?? value
  }
  const SORT_VALUE: Readonly<Record<string, string>> = Object.fromEntries(
    [
      'Recently pushed (descending)',
      'Name (descending)',
      'Language (descending)',
      'License (descending)',
      'Topics (ascending)',
      'Size (ascending)',
      'Total stars (ascending)',
      'Total forks (ascending)',
      'Help-wanted issues (ascending)',
      'Help-wanted issues (descending)',
    ].map((value) => [value, valueName(value)]),
  )
  const fns: readonly ReplacerFn[] = [
    (_, title, index) => `${title ? `${keyName(title)}，` : ''}限定詞 ${index}`,
    (_, title, index) => `${title ? `${pick(OPERATOR, title) ?? title}，` : ''}運算子 ${index}`,
    (_, index, edge) => `值 ${index} ${edge === 'From' ? '起始' : '結束'}`,
    (_, value, index) => `${value ? `${valueName(value)}，` : ''}值 ${index}`,
    (_, type) => `輸入${pick(VALUE_TYPE, type) ?? '值'}`,
    (_, field, order) => sortValue(field, order),
    (_, name, description?: string) =>
      `${keyName(name)}，篩選器${description ? `，${pick(FILTER_DESCRIPTION, description) ?? description}` : ''}`,
    (_, value, key) => `${valueName(value)}，${keyName(key)}`,
    (_, kind, name, suffix?: string) =>
      `${kind === 'Has' ? '有' : '無'}屬性：${name}${suffix ? `，屬性：${name}` : ''}`,
    (_, value, name) => `${propertyValueName(value)}，屬性：${name}`,
    (_, key) => joinCjk('排除', pick(EXCLUDE_KEY, key) ?? key),
  ]
  return { fns, keyName, FILTER_DESCRIPTION, propertyValueName, valueName, SORT_VALUE }
})()
const m96 = /* @__PURE__ */ (() => {
  function learnMoreAbout(registry: string, packages: boolean): string {
    if (registry === 'Containers') return packages ? '瞭解容器套件' : '瞭解容器'
    const name = registry.replace(' or ', ' 或 ')
    return packages ? `瞭解 ${name} 套件` : `瞭解 ${name}`
  }
  const fns: readonly ReplacerFn[] = [
    (_, time) => `${joinCjk(translateTime(time), '發布')} · 摘要`,
    (_, time) => joinCjk(translateTime(time), '發布'),
    (_, registry, suffix) => learnMoreAbout(registry, Boolean(suffix)),
    (_, name, mark) => `請輸入 ${name} 以確認${mark === ':' ? '：' : '。'}`,
    (_, item, target, question) => (question ? `要從 ${target} 中移除 ${item} 嗎？` : `從 ${target} 中移除 ${item}`),
  ]
  return { fns }
})()
const m97 = /* @__PURE__ */ (() => {
  const MONTH_NUMBERS: Readonly<Record<string, number>> = {
    January: 1,
    February: 2,
    March: 3,
    April: 4,
    May: 5,
    June: 6,
    July: 7,
    August: 8,
    September: 9,
    October: 10,
    November: 11,
    December: 12,
  }
  function monthName(month: string, year?: string): string {
    const number = MONTH_NUMBERS[month]
    if (number === undefined) return year === undefined ? month : `${month} ${year}`
    return formatDate(year === undefined ? undefined : Number(year), number, undefined)
  }
  function monthDay(month: string, day: string): string {
    const number = MONTH_NUMBERS[month]
    return number === undefined ? `${month} ${day}` : formatDate(undefined, number, Number(day))
  }
  const fns: readonly ReplacerFn[] = [
    (_, count, month, day) => joinCjk(monthDay(month, day), `有 ${count} 次貢獻。`),
    (_, month, day) => joinCjk(monthDay(month, day), '沒有貢獻。'),
    (_, count, other) => `建立了 ${count} 個${other ? '其他' : ''}儲存庫`,
    (_, count, other, repos) => `在 ${repos} 個儲存庫中建立了 ${count} 個${other ? '其他' : ''}拉取請求`,
    (_, count, other, repos) => `在 ${repos} 個儲存庫中建立了 ${count} 個${other ? '其他' : ''}議題`,
    (_, count, other, repos) => `在 ${repos} 個儲存庫中發起了 ${count} 個${other ? '其他' : ''}討論`,
    (_, kind, repo, count) => `在 ${repo} 中建立的${kind === 'an issue' ? '議題' : '拉取請求'}收到 ${count} 則留言`,
    (_, percent, month, repo) => joinCjk(monthName(month), `的提交中有 ${percent}% 提交至 ${repo}`),
    (_, date) => joinCjk('此貢獻發生於', translateTime(date)),
    (_, from, to) => `${translateTime(from)} – ${translateTime(to)}`,
    (_, who, month, year) => `${who} / ${monthName(month, year)}`,
  ]
  return { fns }
})()
const m98 = /* @__PURE__ */ (() => {
  function formatOffset(offset: string): string {
    const hours = /(\d+(?:\.\d+)?)h/.exec(offset)?.[1]
    const minutes = /(\d+)m/.exec(offset)?.[1]
    const parts = [hours === undefined ? '' : `${hours} 小時`, minutes === undefined ? '' : `${minutes} 分鐘`]
    return parts.filter(Boolean).join(' ')
  }
  const fns: readonly ReplacerFn[] = [
    (_, offset, direction) => `- ${direction === 'ahead' ? '快' : '慢'} ${formatOffset(offset)}`,
    (_, name, direction) => `將 ${name} ${direction === 'up' ? '上移' : '下移'}`,
  ]
  return { fns }
})()
const m99 = /* @__PURE__ */ (() => {
  function who(name: string): string {
    return name === 'You' ? '你' : `${name} `
  }
  const TAB_TITLES: Readonly<Record<string, string>> = {
    Repositories: '儲存庫',
    Starred: '星號',
    'starred topics': '已加星號的主題',
    Followers: '追蹤者',
    Following: '追蹤中',
    Projects: '專案',
    Packages: '套件',
    Sponsoring: '贊助中',
    Achievements: '成就',
  }
  const TYPE_LABELS: Readonly<Record<string, string>> = {
    All: '全部',
    Sources: '來源儲存庫',
    Forks: '分叉',
    'Can be sponsored': '可贊助',
    Mirrors: '鏡像',
    Templates: '範本',
    Archived: '已封存',
    Public: '公開',
    Private: '私人',
  }
  const SORT_LABELS: Readonly<Record<string, string>> = {
    'Recently starred': '最近加星號',
    'Recently active': '最近活躍',
    'Most stars': '最多星號',
  }
  const STAR_LIST_NAMES: Readonly<Record<string, string>> = {
    '🔮 Future ideas': '🔮 未來構想',
    '🚀 My stack': '🚀 我的技術堆疊',
    '✨ Inspiration': '✨ 靈感',
  }
  function starListName(name: string): string {
    return Object.hasOwn(STAR_LIST_NAMES, name) ? STAR_LIST_NAMES[name]! : name
  }
  const fns: readonly ReplacerFn[] = [
    (_, type: string) => `類型：${TYPE_LABELS[type] ?? type}`,
    (_, language: string) => `語言：${language === 'All' ? '全部' : language}`,
    (_, sort: string) => `排序依據：${SORT_LABELS[sort] ?? sort}`,
    (_, name, isPublic, kind) =>
      `${who(name)}${kind === 'yet' ? '還沒有' : '沒有相符的'}${isPublic ? '公開' : ''}儲存庫。`,
    (_, name) => `${who(name)}還沒有已加星號的儲存庫。`,
    (_, name) => `${who(name)}還沒有追蹤者。`,
    (_, name) => `${who(name)}沒有追蹤任何人。`,
    (_, date) => `${joinCjk('自', translateTime(date))}起贊助`,
    (_, date) => joinCjk('贊助於', translateTime(date)),
    (_, registry) => (registry === 'Containers' ? '瞭解容器' : `瞭解 ${registry}`),
    (_, user: string, name: string) => `${user} 的清單 / ${starListName(name)}`,
    (_, owner, tab) => `${owner} / ${TAB_TITLES[tab] ?? tab}`,
  ]
  return { fns, STAR_LIST_NAMES }
})()
const m100 = /* @__PURE__ */ (() => {
  const TIME_ZONES: Readonly<Record<string, string>> = {
    'International Date Line West': '國際換日線以西',
    'American Samoa': '美屬薩摩亞',
    'Midway Island': '中途島',
    Hawaii: '夏威夷州',
    Alaska: '阿拉斯加州',
    'Pacific Time (US & Canada)': '太平洋時間（美國和加拿大）',
    Tijuana: '提華納',
    Arizona: '亞利桑那州',
    Mazatlan: '馬薩特蘭',
    'Mountain Time (US & Canada)': '山區時間（美國和加拿大）',
    // CLDR 繁中作「中美」，易读成中国与美国，取「中美洲」
    'Central America': '中美洲',
    'Central Time (US & Canada)': '中部時間（美國和加拿大）',
    Chihuahua: '奇華華',
    Guadalajara: '瓜達拉哈拉',
    'Mexico City': '墨西哥市',
    Monterrey: '蒙特瑞',
    Saskatchewan: '薩克其萬省',
    Bogota: '波哥大',
    'Eastern Time (US & Canada)': '東部時間（美國和加拿大）',
    'Indiana (East)': '印第安納州（東部）',
    Lima: '利馬',
    Quito: '基多',
    'Atlantic Time (Canada)': '大西洋時間（加拿大）',
    Caracas: '卡拉卡斯',
    Georgetown: '喬治城',
    'La Paz': '拉巴斯',
    'Puerto Rico': '波多黎各',
    Santiago: '聖地牙哥',
    Newfoundland: '紐芬蘭',
    Asuncion: '亞松森',
    Brasilia: '巴西利亞',
    'Buenos Aires': '布宜諾斯艾利斯',
    Montevideo: '蒙特維多',
    Greenland: '格陵蘭',
    'Mid-Atlantic': '中大西洋',
    Azores: '亞速爾群島',
    'Cape Verde Is.': '維德角群島',
    Edinburgh: '愛丁堡',
    Lisbon: '里斯本',
    London: '倫敦',
    Monrovia: '蒙羅維亞',
    UTC: 'UTC',
    Amsterdam: '阿姆斯特丹',
    Belgrade: '貝爾格勒',
    Berlin: '柏林',
    Bern: '伯恩',
    Bratislava: '布拉提斯拉瓦',
    Brussels: '布魯塞爾',
    Budapest: '布達佩斯',
    Casablanca: '卡薩布蘭卡',
    Copenhagen: '哥本哈根',
    Dublin: '都柏林',
    Ljubljana: '盧比安納',
    Madrid: '馬德里',
    Paris: '巴黎',
    Prague: '布拉格',
    Rome: '羅馬',
    Sarajevo: '塞拉耶佛',
    Skopje: '史高比耶',
    Stockholm: '斯德哥爾摩',
    Vienna: '維也納',
    Warsaw: '華沙',
    'West Central Africa': '中非西部',
    Zagreb: '札格瑞布',
    Zurich: '蘇黎世',
    Athens: '雅典',
    Bucharest: '布加勒斯特',
    Cairo: '開羅',
    Harare: '哈拉雷',
    Helsinki: '赫爾辛基',
    Jerusalem: '耶路撒冷',
    Kaliningrad: '加里寧格勒',
    Kyiv: '基輔',
    // 旧版名称
    Kiev: '基輔',
    Pretoria: '普勒托利亞',
    Riga: '里加',
    Sofia: '索菲亞',
    Tallinn: '塔林',
    Vilnius: '維爾紐斯',
    Baghdad: '巴格達',
    Istanbul: '伊斯坦堡',
    Kuwait: '科威特',
    Minsk: '明斯克',
    Moscow: '莫斯科',
    Nairobi: '奈洛比',
    Riyadh: '利雅德',
    'St. Petersburg': '聖彼得堡',
    Volgograd: '伏爾加格勒',
    Tehran: '德黑蘭',
    'Abu Dhabi': '阿布達比',
    Baku: '巴庫',
    Muscat: '馬斯開特',
    Samara: '沙馬拉',
    Tbilisi: '第比利斯',
    Yerevan: '葉里溫',
    Kabul: '喀布爾',
    Almaty: '阿拉木圖',
    Astana: '阿斯塔納',
    Ekaterinburg: '葉卡捷林堡',
    Islamabad: '伊斯蘭馬巴德',
    Karachi: '喀拉蚩',
    Tashkent: '塔什干',
    Chennai: '清奈',
    Kolkata: '加爾各答',
    Mumbai: '孟買',
    'New Delhi': '新德里',
    'Sri Jayawardenepura': '斯里賈亞瓦德納普拉',
    Kathmandu: '加德滿都',
    Dhaka: '達卡',
    Urumqi: '烏魯木齊',
    Rangoon: '仰光',
    Bangkok: '曼谷',
    Hanoi: '河內',
    Jakarta: '雅加達',
    Krasnoyarsk: '克拉斯諾亞爾斯克',
    Novosibirsk: '新西伯利亞',
    Beijing: '北京',
    Chongqing: '重慶',
    'Hong Kong': '香港',
    Irkutsk: '伊爾庫次克',
    'Kuala Lumpur': '吉隆坡',
    Perth: '伯斯',
    Singapore: '新加坡',
    Taipei: '台北',
    Ulaanbaatar: '烏蘭巴托',
    'Ulaan Bataar': '烏蘭巴托',
    Osaka: '大阪',
    Sapporo: '札幌',
    Seoul: '首爾',
    Tokyo: '東京',
    Yakutsk: '雅庫次克',
    Adelaide: '阿得雷德',
    Darwin: '達爾文',
    // CLDR 繁中（Australia/Brisbane）作「布利斯班」
    Brisbane: '布利斯班',
    Canberra: '坎培拉',
    Guam: '關島',
    Hobart: '荷巴特',
    Melbourne: '墨爾本',
    'Port Moresby': '莫士比港',
    Sydney: '雪梨',
    Vladivostok: '海參崴',
    Magadan: '馬加丹',
    'New Caledonia': '新喀里多尼亞',
    'Solomon Is.': '索羅門群島',
    Srednekolymsk: '中科雷姆斯克',
    Auckland: '奧克蘭',
    Fiji: '斐濟',
    Kamchatka: '堪察加',
    'Marshall Is.': '馬紹爾群島',
    Wellington: '威靈頓',
    'Chatham Is.': '查坦群島',
    "Nuku'alofa": '努瓜婁發',
    'Nuku’alofa': '努瓜婁發',
    Samoa: '薩摩亞',
    'Tokelau Is.': '托克勞群島',
  }
  const fns: readonly ReplacerFn[] = [(_, offset: string, zone: string) => `(GMT${offset}) ${TIME_ZONES[zone] ?? zone}`]
  return { fns }
})()
const m101 = /* @__PURE__ */ (() => {
  const FIELD_NAMES: Readonly<Record<string, string>> = {
    Title: '標題',
    Assignees: '負責人',
    Status: '狀態',
    Labels: '標籤',
    'Linked pull requests': '已連結的拉取請求',
    Milestone: '里程碑',
    Repository: '儲存庫',
    Reviewers: '審查者',
    'Parent issue': '父議題',
    'Sub-issues progress': '子議題進度',
    Type: '類型',
    'Issue type': '議題類型',
    Created: '建立時間',
    Updated: '更新時間',
    Closed: '關閉時間',
    Iteration: '迭代',
    Estimate: '預估',
    Priority: '優先順序',
    Size: '大小',
    'Start date': '開始日期',
    'Target date': '目標日期',
    'End date': '結束日期',
  }
  const FIELD_NAMES_LOWER = new Map(Object.entries(FIELD_NAMES).map(([name, zh]) => [name.toLowerCase(), zh]))
  function translateFieldName(name: string): string {
    return FIELD_NAMES[name] ?? FIELD_NAMES_LOWER.get(name.toLowerCase()) ?? name
  }
  function pangu(text: string): string {
    return text.replace(/([一-鿿])([A-Za-z0-9])/g, '$1 $2').replace(/([A-Za-z0-9])([一-鿿])/g, '$1 $2')
  }
  const VALUE_NOUNS: Readonly<Record<string, string>> = {
    option: '選項',
    options: '選項',
    iteration: '迭代',
    iterations: '迭代',
    'iteration value': '迭代值',
    'iteration values': '迭代值',
    value: '值',
    values: '值',
  }
  function valueNoun(noun: string): string {
    return VALUE_NOUNS[noun] ?? noun
  }
  const fns: readonly ReplacerFn[] = [
    (_, name: string) => pangu(`${translateFieldName(name)}欄位設定`),
    (_, name: string) => pangu(`${translateFieldName(name)}欄位由 GitHub 建立且無法重新命名。`),
    (_, name: string) => joinCjk(joinCjk('開啟', translateFieldName(name)), '欄位的動作'),
    (_, name: string) => joinCjk('移動欄位', translateFieldName(name)),
    (_, name: string) => `${translateFieldName(name)}選項`,
    (_, name: string) => pangu(`新增${translateFieldName(name)}…`),
    (_, name: string, dot?: string) => `這將刪除欄位「${translateFieldName(name)}」${dot ? '。' : ''}`,
    (_, name: string) => `這將刪除欄位「${translateFieldName(name)}」並從以下位置移除其資料`,
    (_, name: string) => `這將從此專案中移除欄位「${translateFieldName(name)}」，但會保留在現有議題上。`,
    (_, name: string) => `這將移除欄位「${translateFieldName(name)}」`,
    (_, name: string) => joinCjk(joinCjk('開啟', name), '的編輯對話方塊'),
    (_, name: string) => `${joinCjk('進階移動', name)}...`,
    (_, name: string) => joinCjk(joinCjk('將', name), '設為預設'),
    (_, name: string) => joinCjk(joinCjk('取消將', name), '設為預設'),
    (_, title: string) => `${joinCjk('已儲存變更。返回', title)}。`,
    (_, single: string, count: string, plural: string, mark: string) =>
      `刪除${count ? ` ${count} 個` : ''}${valueNoun(single || plural)}${mark ? '？' : ''}`,
    (_, noun: string, field: string) =>
      `這將從「${translateFieldName(field)}」欄位中永久刪除所選${valueNoun(noun)}並影響所有使用此專案的人。`,
    (_, noun: string, count: string) =>
      `${count} 個工作流程正在使用所選${valueNoun(noun)}。刪除後會停用相關工作流程並使引用它的動作失效。`,
    (_, name: string) => joinCjk(joinCjk('將', translateFieldName(name)), '欄位加入專案'),
    (_, name: string) => joinCjk(translateFieldName(name), '欄位已加入專案'),
    (_, name: string) => `${joinCjk(joinCjk('無法將', translateFieldName(name)), '欄位加入專案')}。請再試一次。`,
    (_, name: string) => `這將刪除欄位「${translateFieldName(name)}」並從 {}中移除其資料。`,
    (_, name: string) => `這將刪除欄位「${translateFieldName(name)}」並從 {}和 {}中移除其資料。`,
  ]
  return { fns, translateFieldName, pangu }
})()
const m102 = /* @__PURE__ */ (() => {
  const { pangu, translateFieldName } = m101
  const OPERATIONS: Readonly<Record<string, string>> = {
    Count: '計數',
    Sum: '總和',
    Average: '平均值',
    Minimum: '最小值',
    Maximum: '最大值',
  }
  function aggregateLabel(operation: string, field: string): string {
    const subject = /^items$/i.test(field) ? '項目' : field === 'a field' ? '欄位' : translateFieldName(field)
    return pangu(`${subject}${OPERATIONS[operation] ?? operation}`)
  }
  const PERIODS: Readonly<Record<string, string>> = {
    '2 weeks': '2 週',
    '1 month': '1 個月',
    '3 months': '3 個月',
    Max: '全部',
  }
  const CHART_TITLES: Readonly<Record<string, string>> = {
    'Burn up': '燃起圖',
    'Status chart': '狀態圖表',
  }
  function chartTitle(title: string): string {
    return CHART_TITLES[title] ?? title
  }
  const CHART_TYPES: Readonly<Record<string, string>> = {
    'Combination chart': '組合圖',
    'Line chart': '折線圖',
    'Bar chart': '長條圖',
    'Pie chart': '圓餅圖',
    Chart: '圖表',
  }
  const CHART_UNITS: Readonly<Record<string, string>> = {
    'data series': '個資料數列',
    'data point': '個資料點',
    'data points': '個資料點',
    line: '條線',
    lines: '條線',
    bar: '個長條',
    bars: '個長條',
    slice: '個扇形',
    slices: '個扇形',
    pie: '個圓餅',
    pies: '個圓餅',
  }
  const RANGE_UNITS: Readonly<Record<string, string>> = {
    days: '天',
    hours: '小時',
    minutes: '分鐘',
    seconds: '秒',
  }
  const AXIS_NAMES: Readonly<Record<string, string>> = {
    Date: '日期',
    items: '項目',
    Count: '計數',
    categories: '類別',
  }
  function axisName(name: string): string {
    if (Object.hasOwn(AXIS_NAMES, name)) return AXIS_NAMES[name] ?? name
    const aggregate = /^(Count|Sum|Average|Minimum|Maximum) of (.+)$/.exec(name)
    return aggregate ? aggregateLabel(aggregate[1] ?? '', aggregate[2] ?? '') : translateFieldName(name)
  }
  function displaying(name: string): string {
    const text = axisName(name)
    return /^[A-Za-z0-9]/.test(text) ? `顯示 ${text}` : `顯示${text}`
  }
  const fns: readonly ReplacerFn[] = [
    (_, operation: string, field: string) => aggregateLabel(operation, field),
    (_, period: string) => {
      const translated = PERIODS[period]
      // 全部 → 顯示全部結果；时长与未知时间段 → 顯示 2 週的結果、顯示 Q3 2026 的結果
      if (translated && !/^\d/.test(translated)) return `顯示${translated}結果`
      return joinCjk(joinCjk('顯示', translated ?? period), '的結果')
    },
    (_, title: string) => `${chartTitle(title)}。互動式圖表。`,
    (_, title: string) => joinCjk(chartTitle(title), '的座標軸縮放'),
    (_, type: string, count: string, unit: string) =>
      `包含 ${count} ${CHART_UNITS[unit] ?? unit}的${CHART_TYPES[type] ?? type}。`,
    (_, axis: string, name: string, from: string, to: string, amount: string, unit: string) => {
      let range = ''
      if (from) range = `資料範圍從 ${from} 到 ${to}。`
      else if (amount)
        range = `資料範圍：${unit === 'categories' ? `${amount} 個類別` : `${amount} ${RANGE_UNITS[unit] ?? unit}`}。`
      return `圖表有 1 條${joinCjk(displaying(name), `的 ${axis} 軸`)}。${range}`
    },
    (_, title: string) => `以資料表查看，${chartTitle(title)}`,
    (_, title: string) => `切換數列顯示，${chartTitle(title)}`,
  ]
  return { fns }
})()
const m103 = /* @__PURE__ */ (() => {
  const { pangu, translateFieldName } = m101
  const ITEM_STATES: Readonly<Record<string, string>> = {
    open: '開放中',
    closed: '已關閉',
    merged: '已合併',
    draft: '草稿',
    queued: '已排入佇列',
  }
  const STATE_LABELS: Readonly<Record<string, string>> = {
    'Open issue': '開放中的議題',
    'Closed as completed issue': '已關閉並標示為完成的議題',
    'Closed as not planned issue': '已關閉並標示為不予處理的議題',
    'Closed as duplicate issue': '已關閉並標示為重複的議題',
    'Redacted issue': '已遮蔽的議題',
    'Open pull request': '開放中的拉取請求',
    'Closed pull request': '已關閉的拉取請求',
    'Merged pull request': '已合併的拉取請求',
    'Queued pull request': '已排入佇列的拉取請求',
    'Draft pull request': '草稿拉取請求',
  }
  const DISTANCE_UNITS: Readonly<Record<string, string>> = {
    second: '秒',
    minute: '分鐘',
    hour: '小時',
    day: '天',
    week: '週',
    month: '個月',
    year: '年',
  }
  const DISTANCE_PREFIXES: Readonly<Record<string, string>> = {
    about: '約',
    almost: '將近',
    over: '超過',
    'less than': '不到',
  }
  function translateDistance(text: string): string {
    const match = /^(?:(about|almost|over|less than) )?(\d+|an?) (second|minute|hour|day|week|month|year)s?$/.exec(text)
    if (!match) return text
    const [, prefix, amount = '', unit = ''] = match
    const count = /^\d+$/.test(amount) ? amount : '1'
    const distance = `${count} ${DISTANCE_UNITS[unit] ?? unit}`
    return prefix ? joinCjk(DISTANCE_PREFIXES[prefix] ?? '', distance) : distance
  }
  const WEEKDAYS_LONG: Readonly<Record<string, string>> = {
    Monday: '星期一',
    Tuesday: '星期二',
    Wednesday: '星期三',
    Thursday: '星期四',
    Friday: '星期五',
    Saturday: '星期六',
    Sunday: '星期日',
  }
  const DAY_NOTES: Readonly<Record<string, string>> = {
    Today: '今天',
    'Start of selected range': '選取範圍起點',
    'End of selected range': '選取範圍終點',
    'Inside selected range': '在選取範圍內',
    'Minimum allowed date': '允許的最早日期',
    'Maximum allowed date': '允許的最晚日期',
  }
  function translateDayNotes(notes: string): string {
    return notes.replace(/ \(([^)]+)\)/g, (_, note: string) => `（${DAY_NOTES[note] ?? note}）`)
  }
  const CONTENT_NOUNS: Readonly<Record<string, string>> = {
    'an issue type': '議題類型',
    'an issue field': '議題欄位',
    'issue fields': '議題欄位',
    'issue field': '議題欄位',
    type: '類型',
  }
  function contentNoun(noun: string): string {
    return CONTENT_NOUNS[noun] ?? translateFieldName(noun)
  }
  function pluralFieldName(name: string): string {
    const exact = translateFieldName(name)
    if (exact !== name) return exact
    const single = name.replace(/s$/, '')
    const singular = translateFieldName(single)
    return singular !== single ? singular : name
  }
  function itemPhrase(phrase: string): string {
    const count = /\d[\d,]*/.exec(phrase)?.[0]
    return count ? `這 ${count} 個項目` : '此項目'
  }
  const STATUS_OPTIONS: Readonly<Record<string, string>> = {
    'On track': '進度正常',
    'At risk': '有風險',
    'Off track': '偏離計畫',
    Inactive: '閒置',
    Complete: '已完成',
  }
  const COLUMN_TYPE_TEXT: Readonly<Record<string, string>> = {
    'Single select': '單選',
    'Multi select': '多選',
    Number: '數字',
    Date: '日期',
    Text: '文字',
    'Created at': '建立時間',
    'Updated at': '更新時間',
    'Closed at': '關閉時間',
  }
  const fns: readonly ReplacerFn[] = [
    (_, count: string, hint?: string) =>
      `顯示最近 ${count} 個未加入此專案的項目${hint ? '。使用搜尋縮小清單範圍。' : ''}`,
    (_, phrase: string) => `確定要封存${itemPhrase(phrase)}嗎？`,
    (_, phrase: string) => `確定要從專案中移除${itemPhrase(phrase)}嗎？`,
    (_, target: string) => `${joinCjk('將項目移到', target)}？`,
    (_, phrase: string, target: string) => `確定要將${itemPhrase(phrase)}移到「${target}」嗎？`,
    (_, noun: string) => pangu(`無法新增${contentNoun(noun)}`),
    (_, noun: string) => pangu(`拉取請求不能有${contentNoun(noun)}`),
    (_, noun: string) => pangu(`將此草稿轉換為議題後才能新增${contentNoun(noun)}`),
    (_, field: string, target: string) =>
      pangu(`${pluralFieldName(field)}無法套用於${target === 'pull requests' ? '拉取請求' : '草稿議題'}`),
    (_, name: string) => `${COLUMN_TYPE_TEXT[name] ?? translateFieldName(name)}無法刪除`,
    (_, title: string, state: string, pr?: string, parent?: string, level?: string) => {
      const status = `狀態：${ITEM_STATES[state.toLowerCase()] ?? state}${pr ? '的拉取請求' : ''}`
      return parent ? `${title}，${status}。${parent} 的子議題。第 ${level} 層` : `${title}，${status}`
    },
    (_, label: string) => `${STATE_LABELS[label] ?? label}，受阻擋`,
    (_, completed: string, total: string, percent: string, title: string) =>
      `子議題進度：${completed}/${total} (${percent}%)。${joinCjk(joinCjk('顯示', title), '的子議題')}`,
    (_, distance: string) => joinCjk('已逾期', translateDistance(distance)),
    (_, date: string) => joinCjk('截止於', translateDate(date) ?? date),
    (_, status: string, date: string) =>
      pangu(
        `${joinCjk(joinCjk('查看', translateDate(date) ?? date), '更新為')}${STATUS_OPTIONS[status] ?? status}的最新狀態`,
      ),
    (_, time: string) => joinCjk('更新於', time === 'less than a minute ago' ? '不到 1 分鐘前' : translateTime(time)),
    (_, name: string) => `沒有「${translateFieldName(name)}」值的項目`,
    (_, name: string) => pangu(`依${translateFieldName(name)}篩選`),
    (_, name: string) => pangu(`排除${translateFieldName(name)}`),
    (_, skipped?: string) => `批次更新已完成。${skipped ? `${skipped} 個項目無法更新並已略過。` : ''}`,
    (_, count?: string) => `${count ? `${count} 個項目` : ''}批次更新失敗。請重新整理頁面後再試一次。`,
    (_, failed?: string, workflows?: string, hint?: string) =>
      `匯入完成。${failed ? `${failed} 個項目匯入失敗。` : ''}${workflows ? '正在執行設定工作流程——可能需要幾分鐘。' : ''}${hint ? '自動新增與篩選器相符的新項目以保持專案最新。' : ''}`,
    (_, date: string) => joinCjk('不得早於', translateDate(date) ?? date),
    (_, date: string) => joinCjk('不得晚於', translateDate(date) ?? date),
    (_, field: string, date: string) =>
      `${translateFieldName(field)} - 開啟日期選擇器（目前選取：${translateDate(date) ?? date}）`,
    (_, field: string) => `${translateFieldName(field)} - 選擇日期...`,
    (_, weekday: string, date: string, notes: string) =>
      `${translateDate(date) ?? date}${WEEKDAYS_LONG[weekday] ?? ''}${translateDayNotes(notes)}`,
    (_, date: string) => translateDate(date) ?? date,
  ]
  return { fns }
})()
const m104 = /* @__PURE__ */ (() => {
  const LIST_NOUNS: Readonly<Record<string, string>> = {
    projects: '專案',
    'project templates': '專案範本',
    templates: '範本',
  }
  const fns: readonly ReplacerFn[] = [
    (_, type: string) => `${type === 'All' ? '全部' : '範本'}，專案類型`,
    (_, noun: string) => `沒有相符的${LIST_NOUNS[noun] ?? noun}`,
    (_, noun: string) => `嘗試其他搜尋字詞或清除搜尋以查看所有${LIST_NOUNS[noun] ?? noun}。`,
    (_, noun: string, query: string) => `沒有與「${query}」相符的${LIST_NOUNS[noun] ?? noun}`,
    (_, noun: string) => `沒有相符的${LIST_NOUNS[noun] ?? noun}`,
    (_, noun: string) => `找不到${LIST_NOUNS[noun] ?? noun}`,
    (_, noun: string) => `沒有可連結的${LIST_NOUNS[noun] ?? noun}。`,
    (_, name: string) => `${joinCjk('無法取消連結', name)}。請再試一次。`,
  ]
  return { fns }
})()
const m105 = /* @__PURE__ */ (() => {
  function collaboratorName(name: string): string {
    return name.replace(/ • (\d+) members?$/, ' • $1 位成員')
  }
  const fns: readonly ReplacerFn[] = [
    (_, name: string) => `移除協作者 ${collaboratorName(name)}`,
    (_, name: string) => `取消選取 ${collaboratorName(name)}`,
    (_, name: string) => `選取 ${collaboratorName(name)}`,
  ]
  return { fns }
})()
const m106 = /* @__PURE__ */ (() => {
  const OPTION_NAMES: Readonly<Record<string, string>> = {
    Todo: '待辦',
    'In Progress': '進行中',
    'In progress': '進行中',
    Done: '已完成',
    Backlog: '待辦清單',
    Ready: '就緒',
    'In review': '審查中',
    'No Status': '無狀態',
  }
  function translateOptionName(name: string): string {
    return OPTION_NAMES[name] ?? name
  }
  const AUTO_ADD_SUB_ISSUES: Readonly<Record<string, string>> = {
    ' and its sub-issues': '及其子議題',
    ' and their sub-issues': '及其子議題',
  }
  const fns: readonly ReplacerFn[] = [
    (_, subIssues?: string) => `最近的 500 個項目${subIssues ? (AUTO_ADD_SUB_ISSUES[subIssues] ?? '') : ''}將加入專案`,
    (_, count: string, subIssues?: string) =>
      `將加入 ${count} 個項目${subIssues ? (AUTO_ADD_SUB_ISSUES[subIssues] ?? '') : ''}`,
  ]
  return { fns, translateOptionName }
})()
const m107 = /* @__PURE__ */ (() => {
  const { pangu, translateFieldName } = m101
  const { translateOptionName } = m106
  const WEEKDAYS: Readonly<Record<string, string>> = {
    Mon: '週一',
    Tue: '週二',
    Wed: '週三',
    Thu: '週四',
    Fri: '週五',
    Sat: '週六',
    Sun: '週日',
  }
  const WEEKDAY_DATE_RE = new RegExp(`^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), (${MONTH_SOURCE}) (\\d{1,2})(?: (\\d{4}))?$`)
  const SHORT_DATE_RE = new RegExp(`^${MONTH_SOURCE} \\d{1,2}$`)
  function translateWeekdayDate(text: string): string {
    const match = WEEKDAY_DATE_RE.exec(text)
    if (!match) return translateDate(text) ?? text
    const [, weekday = '', month = '', day = '', year] = match
    const date = translateDate(year ? `${month} ${day}, ${year}` : `${month} ${day}`) ?? `${month} ${day}`
    return `${date}${WEEKDAYS[weekday] ?? ''}`
  }
  function translateSpanNote(note: string): string {
    return note
      .split(' - ')
      .map((part) => {
        if (SHORT_DATE_RE.test(part)) return translateDate(part) ?? part
        const edge = /^(.+) (start|end)$/.exec(part)
        return edge ? `${edge[1]} ${edge[2] === 'start' ? '開始' : '結束'}` : part
      })
      .join(' - ')
  }
  function translateRoadmapSpan(text: string): string {
    const match = /^(.+?)(?: \[([^\]]+)\])?$/.exec(text)
    if (!match) return text
    const [, range = '', note] = match
    const dates = range
      .split(' - ')
      .map((part) => translateWeekdayDate(part))
      .join(' - ')
    return note ? `${dates} [${translateSpanNote(note)}]` : dates
  }
  function translateIterationRange(text: string): string {
    return text
      .split(' - ')
      .map((part) => translateDate(part) ?? part)
      .join(' - ')
  }
  function sortRank(rank: string | undefined): string {
    if (!rank) return ''
    if (rank === 'primary') return '主要'
    if (rank === 'secondary') return '次要'
    return rank.replace(/^no\. (\d+)$/, '第 $1 個')
  }
  function sortDirection(direction: string): string {
    return direction === 'ascending' ? '遞增' : '遞減'
  }
  const ZOOM_LEVELS: Readonly<Record<string, string>> = {
    month: '月',
    quarter: '季',
    year: '年',
  }
  const DURATION_UNITS: Readonly<Record<string, string>> = {
    day: '天',
    week: '週',
    month: '個月',
  }
  const MACRO_PREFIXES: Readonly<Record<string, string>> = {
    Current: '目前',
    Next: '下一個',
    Previous: '上一個',
  }
  const MACRO_OPERATORS: Readonly<Record<string, string>> = {
    'starts with': '開頭為',
    'ends with': '結尾為',
    contains: '包含',
  }
  const MACRO_RE = /^(Current|Next|Previous) (?!(?:page|day|week|month|quarter|year|steps?|issue)$)([a-z][\w -]*)$/
  const WILDCARD_RE = /^([a-z][\w -]*) (starts with|ends with|contains)\.\.\.$/
  function translateMacro(which: string, name: string): string {
    return pangu(`${MACRO_PREFIXES[which] ?? which}${translateFieldName(name)}`)
  }
  function translateWildcard(name: string, operator: string): string {
    return pangu(`${translateFieldName(name)}${MACRO_OPERATORS[operator] ?? operator}...`)
  }
  const FILTER_KEY_NAMES: Readonly<Record<string, string>> = {
    Has: '有',
    No: '無',
    State: '狀態',
    'Closed reason': '關閉原因',
    Reviews: '審查',
    'Last updated': '上次更新',
    'Blocked by': '受阻於',
    Blocking: '阻擋',
    'Relates to': '相關',
  }
  function filterKeyName(name: string): string {
    return FILTER_KEY_NAMES[name] ?? translateFieldName(name)
  }
  function translateFieldList(list: string): string {
    const names = list.split(/, and |, | and /).map((name) => translateFieldName(name))
    const last = names.pop() ?? ''
    return `${names.join('、')}和${last}`
  }
  const STATIC: Readonly<Record<string, string>> = {
    // 视图标签页与视图菜单
    'New view': '新增檢視',
    'Select view': '選擇檢視',
    'Change view name': '變更檢視名稱',
    'Rename view': '重新命名檢視',
    'View name': '檢視名稱',
    'View name cannot be empty': '檢視名稱不可空白',
    // Duplicate view、Save changes to new view、Delete view 与议题视图共用，由 issues 词典收录
    'Save to current view': '儲存到目前檢視',
    'Delete view?': '要刪除檢視嗎？',
    'Are you sure you want to delete this view?': '確定要刪除此檢視嗎？',
    'Remove deleted view': '移除已刪除的檢視',
    'Move view': '移動檢視',
    'View options...': '檢視選項...',
    'View more options': '查看更多選項',
    'Export view data': '匯出檢視資料',
    'Only rows that have been loaded into this view will be exported.': '只會匯出已載入此檢視的列。',
    'Generate chart': '產生圖表',
    'Show hierarchy': '顯示階層',
    'Show agent sessions': '顯示代理工作階段',
    'Select row height': '選擇列高',
    'Switch layout: Table': '切換版面配置：表格',
    'Switch layout: Board': '切換版面配置：看板',
    'Switch layout: Roadmap': '切換版面配置：藍圖',
    'Switch layout...': '切換版面配置...',
    'Return to project view': '返回專案檢視',
    'This view has been deleted.': '此檢視已刪除。',
    'Save a copy to make changes.': '儲存副本以修改。',
    'Duplicate it to make changes.': '建立副本以修改。',
    'This view no longer exists': '此檢視已不存在',
    'Select another view to use this project.': '選擇其他檢視以使用此專案。',
    // 保存视图（原文没有逗号，译文不加）
    'Set as the default for everyone?': '要設為所有人的預設設定嗎？',
    'Publishing this configuration will make it the default for everyone viewing the project.':
      '發布此設定會使其成為所有查看此專案者的預設設定。',
    'Saving these filters will make it the default for everyone in this view.':
      '儲存這些篩選器會使其成為此檢視中所有人的預設設定。',
    'Saving these display options will make it the default for everyone in this view.':
      '儲存這些顯示選項會使其成為此檢視中所有人的預設設定。',
    'Saving these options will make it the default for everyone in this view.':
      '儲存這些選項會使其成為此檢視中所有人的預設設定。',
    // 筛选栏（筛选器说明与 issues/filter.ts 同译）
    'Filter by keyword or by field': '依關鍵字或欄位篩選',
    'View filters': '檢視篩選器',
    'The "last-updated" filter is deprecated and will be removed in the future. Please use the new "updated" filter instead.':
      '「last-updated」篩選器已淘汰且日後將移除。請改用新的「updated」篩選器。',
    'Issue items with a linked pull request': '已連結拉取請求的議題項目',
    'Items without a value for the specified field': '指定欄位沒有值的項目',
    'Items reviewed by the user': '該使用者審查過的項目',
    'Filter by item closed reason': '依項目的關閉原因篩選',
    'Date when the item was last updated': '項目上次更新的日期',
    'Filter for items that are blocked by other items': '篩選受其他項目阻擋的項目',
    'Filter for items that are blocking other items': '篩選阻擋其他項目的項目',
    'Filter for items that are related to other items': '篩選與其他項目相關的項目',
    'Filter by sub-issue properties': '依子議題屬性篩選',
    'Filter by item state or object type': '依項目狀態或物件類型篩選',
    "Filter by item's state reason": '依項目的狀態原因篩選',
    'Filter by item last updated': '依項目上次更新時間篩選',
    "Filter by item's updated date": '依項目的更新日期篩選',
    'Filter by items with a specific metadata value': '篩選具有特定中繼資料值的項目',
    'Filter by items without a specific metadata value': '篩選缺少特定中繼資料值的項目',
    'Filter only "issues", "pulls", "open", "closed", or "draft"':
      '僅篩選「issues」「pulls」「open」「closed」或「draft」',
    'Look for open, closed, or draft issues': '尋找開放中、已關閉或草稿議題',
    'Look for open / closed items': '尋找開放中/已關閉的項目',
    // 排序 / 分组 / 切片 / 字段求和
    'Select a field to sort by': '選擇排序欄位',
    'Select up to 2 fields': '最多選擇 2 個欄位',
    'No sorting': '不排序',
    'No grouping': '不分組',
    'No slicing': '不切分',
    'Select a field to slice by': '選擇切分欄位',
    'Slice by...': '切分依據...',
    'Column field by...': '分欄欄位...',
    'Field sum': '欄位加總',
    'Marker fields': '標記欄位',
    'Remove sorting': '移除排序',
    'Cannot reorder items between sorted values': '無法在已排序的值之間調整項目順序',
    'Drag and drop is not supported when grouped by a multi-select field': '依多選欄位分組時不支援拖放',
    'Confirm sort order overwrite': '確認覆寫排序順序',
    'You are about to overwrite the currently set sort order. All previous settings will be lost.':
      '你即將覆寫目前設定的排序順序。先前的所有設定都會遺失。',
    'Overwrite sorting': '覆寫排序',
    'Project items group': '專案項目群組',
    'Project iterations list': '專案迭代清單',
    'Slice panel separator': '切分面板分隔線',
    // 表格表头菜单
    'Filter by values…': '依值篩選…',
    'Filter by type or state…': '依類型或狀態篩選…',
    'Group by values': '依值分組',
    'Grouped by field': '已依此欄位分組',
    'Slice by values': '依值切分',
    'Hide field': '隱藏欄位',
    'Field settings…': '欄位設定…',
    'Reordering this item is disabled': '無法調整此項目的順序',
    // 看板（看板的 column 按术语表作「欄」）
    'Add a new column to the board': '在看板中新增欄',
    'New column': '新增欄',
    'Visible columns': '顯示的欄',
    'Hidden columns': '隱藏的欄',
    'Click a value to filter the view': '按一下值以篩選檢視',
    'Copy link in project': '複製專案內連結',
    'Move to column': '移到欄',
    'This is the left-most column': '這是最左邊的欄',
    'This is the right-most column': '這是最右邊的欄',
    'Remove from project': '從專案中移除',
    'Set column limit': '設定欄上限',
    'Edit column limit': '編輯欄上限',
    'Column limit': '欄上限',
    'A limit on the number of items in a column': '一欄中項目數量的上限',
    'Column limit is too large, must be less than 1,000,000.': '欄上限過大，必須小於 1,000,000。',
    'Rename column': '重新命名欄',
    'Column name': '欄名稱',
    'Column name cannot be empty': '欄名稱不可空白',
    'Hide from view': '從檢視中隱藏',
    'Loading data required to properly display view': '正在載入正確顯示檢視所需的資料',
    // Column overview、Loading board 与 There are more columns / rows … 与议题视图共用，由 issues 词典收录
    // 路线图
    'Roadmap options': '藍圖選項',
    'Date fields': '日期欄位',
    'Select date fields': '選擇日期欄位',
    'Scroll to previous date range': '捲動到上一個日期範圍',
    'Scroll to next date range': '捲動到下一個日期範圍',
    'Unable to set date fields': '無法設定日期欄位',
    'Unable to expand date selection': '無法擴大日期選取範圍',
    'Welcome to Roadmap!': '歡迎使用藍圖！',
    'Your project needs at least one date or iteration field to get started.':
      '專案至少需要一個日期或迭代欄位才能開始使用。',
    'Create a date or iteration field to specify dates': '建立日期或迭代欄位以指定日期',
    'Add item to today': '將項目新增到今天',
    'Drag to resize the table column': '拖曳以調整表格欄寬',
    'Configure vertical markers to display on roadmap': '設定要在藍圖上顯示的垂直標記',
    'Resize the item by dragging the earlier date': '拖曳較早的日期以調整項目長度',
    'Resize the item by dragging the later date': '拖曳較晚的日期以調整項目長度',
    'Skip to start of markers': '跳到標記開頭',
    'Skip to end of markers': '跳到標記結尾',
    'Show date fields': '顯示日期欄位',
  }
  const SCOPED: Readonly<Record<string, string>> = {
    // 通用文本（仅项目页生效）
    'Save filter': '儲存篩選器',
    'Filter by...': '篩選依據...',
    'Filter by pull request review state': '依拉取請求審查狀態篩選',
    // 筛选栏建议弹层的 aria-label（名词 filter → 篩選器）
    'Filter suggestions': '篩選器建議',
    'Closed reason': '關閉原因',
    'Last updated': '上次更新',
    'Blocked by': '受阻於',
    'Relates to': '相關',
    'Changes requested': '已要求變更',
    '7 or more days ago': '7 天前或更早',
    '14 or more days ago': '14 天前或更早',
    '21 or more days ago': '21 天前或更早',
    'Unbalanced quotation marks': '引號不成對',
    'Unbalanced parentheses': '括號不成對',
    'Invalid filter: Unmatched quotation mark': '篩選器無效：引號不成對',
    // 标点随原文：X 之后的逗号、两句之间的句号、ex: 的冒号
    'Supported format is <@today-X, where X is a number and unit. Unit can be one of d,w or m ex: 7d':
      '支援的格式為 <@today-X，其中 X 為數字加單位。單位可為 d、w 或 m 例如：7d',
    'Supported format is XXdays (except 0days)': '支援的格式為 XXdays（0days 除外）',
    'Signed-in user': '已登入的使用者',
    'Your AI pair programmer': '你的 AI 結對程式設計師',
    '@me, Signed-in user': '@me，已登入的使用者',
    '@copilot, Your AI pair programmer': '@copilot，你的 AI 結對程式設計師',
    'Past 7 days': '過去 7 天',
    'Past 30 days': '過去 30 天',
    'Past year': '過去一年',
    'Less than 10': '少於 10',
    'More than 10': '多於 10',
    'Between 10 and 100': '介於 10 到 100 之間',
    'Group by...': '分組依據...',
    'Sort by...': '排序依據...',
    'Zoom level': '縮放層級',
    'Row height': '列高',
    'Ascending order: oldest to newest': '遞增順序：從舊到新',
    'Descending order: newest to oldest': '遞減順序：從新到舊',
    'Ascending order: lowest to highest': '遞增順序：從低到高',
    'Descending order: highest to lowest': '遞減順序：從高到低',
    'Ascending order: first to last': '遞增順序：從第一個到最後一個',
    'Descending order: last to first': '遞減順序：從最後一個到第一個',
    'Ascending order: A to Z': '遞增順序：A 到 Z',
    'Descending order: Z to A': '遞減順序：Z 到 A',
    'Press enter/space to resize pane with arrow keys. Press escape to exit.':
      '按 Enter 鍵或空白鍵後使用方向鍵調整窗格大小。按 Esc 鍵離開。',
    'Filter values...': '篩選值...',
    'Filter values': '篩選值',
    'Filter mode': '篩選模式',
    'Hide empty values': '隱藏空白值',
    'Show empty values': '顯示空白值',
    'Select column': '選擇欄',
    'Sort ascending': '遞增排序',
    'Sorted ascending': '已遞增排序',
    'Sort descending': '遞減排序',
    'Sorted descending': '已遞減排序',
    'Row actions': '列動作',
    'Repository suggestions': '儲存庫建議',
    'Loading sub-issues': '正在載入子議題',
    'Load more items': '載入更多項目',
    'Move to top': '移到頂端',
    'Move to bottom': '移到底部',
    'Move to start': '移到開頭',
    'Move to end': '移到結尾',
    'Remove limit': '移除上限',
    'Set limit': '設定上限',
    'Edit details': '編輯詳細資料',
    'Archive all': '全部封存',
    'Remove all': '全部移除',
    'To drag an item: press Enter to grab, arrow keys to move, Enter to drop, or Escape to cancel.':
      '若要拖曳項目：按 Enter 鍵拿起，按方向鍵移動，按 Enter 鍵放下，或按 Esc 鍵取消。',
    // 读屏说明三句随原文分句，与 issues/list.ts 同译
    'To pick up a draggable item, press the space bar. While dragging, use the arrow keys to move the item. Press space again to drop the item in its new position, or press escape to cancel.':
      '若要拿起可拖曳的項目，請按空白鍵。拖曳時，使用方向鍵移動項目。再按一次空白鍵將項目放到新位置，或按 Esc 鍵取消。',
    'No cards': '沒有卡片',
    'Loading cards': '正在載入卡片',
    'Loading columns': '正在載入欄',
    'Loading rows': '正在載入列',
    'More columns': '更多欄',
    'More rows': '更多列',
    'Draggable pane splitter': '可拖曳的窗格分隔線',
    'No start date': '無開始日期',
    'No target date': '無目標日期',
    'No date set': '未設定日期',
    'No sort applied': '未套用排序',
    'Truncate titles': '截斷標題',
    // 读屏文本：右括号在 <time> 之后的独立文本节点里。整句由下方 inline 规则译出（全角括号）；
    // 不构成行内句时按片段翻译，保持半角以免括号不配对
    '(Starting on': '(開始於',
    '(Due on': '(截止於',
    // 布局与视图菜单
    Layout: '版面配置',
    'Layout:': '版面配置：',
    Table: '表格',
    Board: '看板',
    View: '檢視',
    'User settings': '使用者設定',
    Configuration: '設定',
    Swimlanes: '泳道',
    'Swimlanes:': '泳道：',
    'Fields:': '欄位：',
    'Group by': '分組依據',
    'Group by:': '分組依據：',
    'Sort by': '排序依據',
    'Sort by:': '排序依據：',
    'Slice by': '切分依據',
    'Slice by:': '切分依據：',
    'Column by': '分欄依據',
    'Column by:': '分欄依據：',
    'Field sum:': '欄位加總：',
    'Row height:': '列高：',
    'Markers:': '標記：',
    'Marker fields:': '標記欄位：',
    'Dates:': '日期：',
    'Zoom level:': '縮放層級：',
    'Unsort by': '取消排序',
    Markers: '標記',
    Dates: '日期',
    none: '無',
    manual: '手動',
    Count: '計數',
    '(ascending)': '（遞增）',
    '(descending)': '（遞減）',
    Sort: '排序',
    // Filter、Filters、Clear filter 由 common-ui 的全局词条译为「篩選器」「清除篩選器」，不收 scoped 副本
    Discard: '捨棄',
    Reset: '重設',
    Set: '設定',
    'Unsaved changes': '未儲存的變更',
    'Discard changes?': '要捨棄變更嗎？',
    'You have unsaved changes. Are you sure you want to discard them?': '你有未儲存的變更。確定要捨棄嗎？',
    'Keep editing': '繼續編輯',
    'Close and discard': '關閉並捨棄',
    'Are you sure you want to proceed?': '確定要繼續嗎？',
    Has: '有',
    No: '無',
    Me: '我',
    Yesterday: '昨天',
    Include: '包含',
    Exclude: '排除',
    Deselect: '取消選取',
    'matching item': '個相符項目',
    'matching items': '個相符項目',
    // 行高
    Single: '單行',
    Medium: '中等',
    Tall: '較高',
    'Extra tall': '特高',
    // 筛选建议（审查状态：Pending 指未送出的审查，Dismissed 指已驳回的审查）
    State: '狀態',
    Blocking: '阻擋',
    'Not planned': '不予處理',
    Duplicate: '重複',
    Reopened: '已重新開啟',
    Merged: '已合併',
    Queued: '已排入佇列',
    'Pull Request': '拉取請求',
    Pending: '待處理',
    Approved: '已核准',
    Commented: '已留言',
    Dismissed: '已駁回',
    Reviews: '審查',
    // 看板（分组按术语表 group → 「群組」）
    Column: '欄',
    Group: '群組',
    Items: '項目',
    Position: '位置',
    'Move left': '左移',
    'Move right': '右移',
    'Move up': '上移',
    'Move down': '下移',
    'Move to': '移到',
    'Move item': '移動項目',
    'Unavailable for iterations': '不適用於迭代',
    'More actions': '更多動作',
    'Convert to issue': '轉換為議題',
    'Open in new tab': '在新分頁中開啟',
    'Draft issue': '草稿議題',
    Draft: '草稿',
    'Access prohibited': '禁止存取',
    'Add item': '新增項目',
    'Dropdown button': '下拉式按鈕',
    'Assignees:': '負責人：',
    // 路线图
    Today: '今天',
    Month: '月',
    Quarter: '季',
    Year: '年',
    Break: '間隔',
    milestones: '個里程碑',
    'Got it!': '我知道了！',
  }
  function filterValueName(value: string): string {
    const scoped = SCOPED[value]
    if (scoped) return scoped
    const macro = MACRO_RE.exec(value)
    if (macro) return translateMacro(macro[1] ?? '', macro[2] ?? '')
    const wildcard = WILDCARD_RE.exec(value)
    if (wildcard) return translateWildcard(wildcard[1] ?? '', wildcard[2] ?? '')
    return translateFieldName(translateOptionName(value))
  }
  function cardFieldValue(value: string): string {
    return translateDate(value) ?? translateOptionName(value)
  }
  const fns: readonly ReplacerFn[] = [
    (_, name: string) => joinCjk(name, '的檢視選項'),
    (_, name: string) => `${joinCjk(joinCjk('要儲存', name), '的顯示選項嗎')}？`,
    (_, name: string) => `${joinCjk(joinCjk('要儲存', name), '的篩選器嗎')}？`,
    (_, name: string) => `${joinCjk(joinCjk('要儲存', name), '的篩選器和顯示選項嗎')}？`,
    (_, kind: string, name: string) => joinCjk(joinCjk(kind === 'column' ? '欄' : '群組', name), '的動作'),
    (_, name: string) => joinCjk(name, '的動作'),
    (_, action: string, name: string) => joinCjk(action === 'Collapse' ? '摺疊群組' : '展開群組', name),
    (_, name: string) => `無${translateFieldName(name)}`,
    (_, name: string) => pangu(`無${name}`),
    (_, name: string) => joinCjk(name, '中的更多卡片'),
    (_, name: string) => joinCjk(joinCjk('在', name), '中新增項目'),
    (_, field: string, title: string, range: string) =>
      `${translateFieldName(field)}：${title}（${translateIterationRange(range)}）`,
    (_, field: string, value: string) => `${translateFieldName(field)}：${cardFieldValue(value)}`,
    (_, name: string) => joinCjk(translateFieldName(name), '欄選項'),
    (_, rank: string | undefined, direction: string) => `將${sortRank(rank)}排序方向變更為${sortDirection(direction)}`,
    (_, rank: string | undefined, direction: string) => `（${sortRank(rank)}排序：${sortDirection(direction)}）`,
    (_, list: string) =>
      `排序依據：${list
        .split(', ')
        .map((part) => {
          const sort = /^(.+) (ascending|descending)$/.exec(part)
          return sort ? pangu(`${translateFieldName(sort[1] ?? '')}${sortDirection(sort[2] ?? '')}`) : part
        })
        .join('，')}`,
    (_, name: string, count: string) => pangu(`計數，${translateFieldName(name)}等 ${Number(count) + 1} 項`),
    (_, name: string) => `計數，${translateFieldName(name)}`,
    (_, list: string) => translateFieldList(list),
    (_, name: string, count: string) => pangu(`${translateFieldName(name)}等 ${Number(count) + 1} 項`),
    (_, which: string, name: string) => translateMacro(which, name),
    (_, name: string, operator: string) => translateWildcard(name, operator),
    (_, name: string) => `子議題 – ${translateFieldName(name)}`,
    (_, name: string) => pangu(`依${translateFieldName(name)}篩選`),
    (_, name: string) => pangu(`有${translateFieldName(name)}`),
    (_, count: string, unit: string) => `${count} ${DURATION_UNITS[unit.replace(/s$/, '')] ?? unit}`,
    (_, prefix: string, name: string) =>
      `${pangu(`${prefix === 'Has' ? '有' : '無'}${filterKeyName(name)}`)}，${filterKeyName(name)}`,
    (_, term: string, name: string, operator: string) =>
      `${term}，${pangu(`${translateFieldName(name)}${MACRO_OPERATORS[operator] ?? operator}`)}`,
    (_, name: string, description: string) =>
      `${filterKeyName(name)}，篩選器${description ? `，${STATIC[description] ?? SCOPED[description] ?? description}` : ''}`,
    (_, value: string, provider: string) => `${filterValueName(value)}，${filterKeyName(provider)}`,
    (_, level: string) => `縮放層級：${ZOOM_LEVELS[level] ?? level}。`,
    (_, level: string) => `選擇縮放層級。目前的縮放層級為${ZOOM_LEVELS[level] ?? level}。`,
    (_, span: string) => `今天：${translateRoadmapSpan(span)}`,
    (_, date: string) => `捲動到：${translateWeekdayDate(date)}`,
    (_, span: string) => joinCjk('新增到今天', translateRoadmapSpan(span)),
    (_, span: string) => joinCjk('新增到', translateRoadmapSpan(span)),
    (_, date: string) => joinCjk('建立包含', `${translateWeekdayDate(date)}的迭代後才能在此新增項目`),
    (_, span: string) => translateRoadmapSpan(span),
    (_, range: string) => translateIterationRange(range),
    (_, kind: string) => `已選擇專案中現有的${kind === 'date' ? '日期' : '迭代'}欄位。你可以在此變更使用的欄位。`,
    (_, name: string, edge: string) => pangu(`${translateFieldName(name)}${edge === 'start' ? '開始' : '結束'}`),
  ]
  return { fns }
})()
const m108 = /* @__PURE__ */ (() => {
  const { translateOptionName } = m106
  const WORKFLOW_NAMES: Readonly<Record<string, string>> = {
    'Item added to project': '項目已加入專案',
    'Item reopened': '項目已重新開啟',
    'Item closed': '項目已關閉',
    'Code changes requested': '已要求程式碼變更',
    'Code review approved': '程式碼審查已核准',
    'Pull request merged': '拉取請求已合併',
    'Pull request linked to issue': '拉取請求已連結到議題',
    'Auto-archive items': '自動封存項目',
    'Auto-add to project': '自動加入專案',
    'Auto-close issue': '自動關閉議題',
    'Auto-add sub-issues to project': '自動將子議題加入專案',
    'Item added': '項目已加入',
  }
  function workflowName(name: string): string {
    return WORKFLOW_NAMES[name] ?? name
  }
  const TIME_UNITS: Readonly<Record<string, string>> = {
    minute: '分鐘',
    hour: '小時',
    day: '天',
  }
  const fns: readonly ReplacerFn[] = [
    (_, name: string) => joinCjk(workflowName(name), '的副本'),
    (_, field: string, value: string, unit: string) =>
      `使用 ${field} 運算子時工作流程每 ${value} ${TIME_UNITS[unit.replace(/s$/, '')] ?? unit}執行一次`,
    (_, column: string) => joinCjk(translateOptionName(column), '欄的工作流程'),
    (_, count: string, column: string) => joinCjk(translateOptionName(column), `欄已設定 ${count} 個工作流程`),
    (_, state: string, column: string) =>
      joinCjk(translateOptionName(column), `欄的自動指派${state === 'enabled' ? '已啟用' : '已停用'}`),
    (_, name: string, state: string, column: string) =>
      joinCjk(
        joinCjk(joinCjk('已為', translateOptionName(column)), `欄${state === 'enabled' ? '啟用' : '停用'}`),
        joinCjk(workflowName(name), '工作流程'),
      ),
    (_, name: string, state: string) => `${workflowName(name)}：${state === 'Active' ? '已啟用' : '已停用'}`,
  ]
  return { fns }
})()
const m117 = /* @__PURE__ */ (() => {
  const CHECK_STATE: Readonly<Record<string, string>> = {
    failing: '失敗',
    failed: '失敗',
    errored: '發生錯誤',
    neutral: '中性',
    'timed out': '已逾時',
    cancelled: '已取消',
    stale: '過時',
    pending: '擱置中',
    'in progress': '進行中',
    requested: '已請求',
    queued: '已排入佇列',
    skipped: '已略過',
    expected: '等待回報',
    successful: '成功',
    'action required': '需要採取動作',
  }
  const CHECK_STATE_SOURCE = Object.keys(CHECK_STATE).join('|')
  const CHECK_PART_RE = new RegExp(`(\\d+) (${CHECK_STATE_SOURCE})`, 'g')
  function checkSummary(list: string): string {
    const parts = [...list.matchAll(CHECK_PART_RE)].map(
      ([, count, state], i) => `${count} 項${i === 0 ? '檢查' : ''}${CHECK_STATE[state!] ?? state}`,
    )
    return list.includes(',') ? parts.join('、') : parts.join('和 ')
  }
  const DURATION_UNIT: Readonly<Record<string, string>> = { s: '秒', m: '分鐘', h: '小時', d: '天' }
  function duration(text: string): string {
    return text
      .split(' ')
      .map((part) =>
        part.replace(/^(\d+)([smhd])$/, (_, amount: string, unit: string) => `${amount} ${DURATION_UNIT[unit]}`),
      )
      .join(' ')
  }
  const CHECK_CONCLUSION: Readonly<Record<string, string>> = {
    Failing: '失敗',
    Failed: '失敗',
    Failure: '失敗',
    Cancelled: '取消',
    Canceled: '取消',
    Errored: '發生錯誤',
    Error: '發生錯誤',
    'Timed out': '逾時',
    'Startup failure': '啟動失敗',
    // 原文无标点：Neutral after 41s → 41 秒後結果為中性（与 checks.ts 的「結果為中性」一致）
    Neutral: '結果為中性',
    Skipped: '略過',
    Stale: '過時',
    'Action required': '需要採取動作',
  }
  const REVIEW_GROUP: Readonly<Record<string, string>> = {
    approvals: '個核准',
    approval: '個核准',
    'requested changes': '個變更要求',
    'requested change': '個變更要求',
    'pending reviews': '個待處理的審查',
    'pending review': '個待處理的審查',
  }
  const REVIEW_STATUS: Readonly<Record<string, string>> = {
    'approved these changes': '核准了這些變更',
    'requested changes': '要求了變更',
    commented: '發表了留言',
  }
  const REVIEW_REQUIREMENT: Readonly<Record<string, string>> = {
    'At least 1 approving review is required': '至少需要 1 位具有寫入權限的審查者核准。',
    'An approval on the most recent push is required': '最近一次推送需要具有寫入權限的審查者核准。',
    'Code owner review required': '需要具有寫入權限的程式碼擁有者審查。',
    'A review from a compliance team is required': '需要具有寫入權限的合規團隊審查。',
  }
  const REQUIRED_CHECK_STATE: Readonly<Record<string, string>> = {
    expected: '尚未回報',
    failing: '失敗',
    'in progress': '進行中',
    pending: '擱置中',
  }
  function reviewSummary(text: string): string {
    return text
      .split(', ')
      .map((part) =>
        part
          .replace(/^(\d+) changes? requested$/, '$1 個變更要求')
          .replace(/^(\d+) approving reviews?$/, '$1 個核准審查'),
      )
      .join('、')
  }
  function reviewStatus(status: string, readOnly: string | undefined, teams: string | undefined): string {
    const base = REVIEW_STATUS[status.toLowerCase()] ?? status
    return `${teams ? `代表 ${teams} ` : ''}${readOnly ? '以唯讀權限' : ''}${base}`
  }
  const collapseOrExpand = (action: string): string => (action === 'Collapse' ? '摺疊' : '展開')
  const MERGE_STATUS_MESSAGE: Readonly<Record<string, string>> = {
    'Ready to merge when you are.': '隨時可以合併。',
    'Some optional checks are failing, but merging is still available.': '部分選用檢查失敗，但仍可合併。',
    'Still taking shape. Draft pull requests cannot be merged.': '仍在完善中。草稿拉取請求無法合併。',
    'Queued for merge.': '已排入佇列等待合併。',
    'Waiting for checks to finish.': '正在等待檢查完成。',
    // 原文无逗号：and 译「且」
    'Checks are failing and need attention.': '檢查失敗且需要處理。',
    "Waiting for a reviewer's approval.": '正在等待審查者核准。',
    'Waiting for a reviewer’s approval.': '正在等待審查者核准。',
    'Reviewers have requested changes.': '審查者已要求變更。',
    'Merge conflicts need to be resolved.': '需要解決合併衝突。',
    'Merging is currently blocked.': '合併目前受阻。',
    'This pull request has been merged.': '此拉取請求已合併。',
    'This pull request has been closed.': '此拉取請求已關閉。',
    'Some required conversations still need resolution.': '部分必要對話仍待解決。',
    'Some review requirements still need attention.': '部分審查要求仍需處理。',
    'Ready to merge. Workflow approval is still pending.': '可以合併。工作流程仍在等待核准。',
    'Workflow approval is still pending.': '工作流程仍在等待核准。',
    'Ready to merge. Some optional checks have not passed.': '可以合併。部分選用檢查未通過。',
    'Some optional checks have not passed.': '部分選用檢查未通過。',
    'Some optional checks are failing.': '部分選用檢查失敗。',
    'An authorized user must authenticate to merge.': '必須由獲得授權的使用者驗證身分才能合併。',
  }
  const FAILING_CHECKS_RE = /^(\d+) checks? (?:is|are) failing and needs? attention\.$/
  function mergeStatusHint(message: string): string {
    const failing = FAILING_CHECKS_RE.exec(message)
    const translated = failing ? `${failing[1]} 項檢查失敗且需要處理。` : MERGE_STATUS_MESSAGE[message]
    return translated
      ? `${translated}按一下可在合併面板中查看詳細資料。`
      : `${message} 按一下可在合併面板中查看詳細資料。`
  }
  const fns: readonly ReplacerFn[] = [
    (_, list) => checkSummary(list),
    (_, action, part) => `${collapseOrExpand(action)}分組 ${checkSummary(part)}`,
    (_, action, count) => `${collapseOrExpand(action)}分組 ${count} 項檢查`,
    (_, state, time) => `${duration(time)}內${state === 'Completed' ? '完成' : '成功'}`,
    (_, state, time) => `${duration(time)}後${CHECK_CONCLUSION[state] ?? state}`,
    (_, message) => mergeStatusHint(message),
    (_, count, group) => `${count} ${REVIEW_GROUP[group] ?? group}`,
    (_, action, count, group) => `${collapseOrExpand(action)}分組 ${count} ${REVIEW_GROUP[group] ?? group}`,
    (_, group) => `${(REVIEW_GROUP[group] ?? group).replace(/^個/, '')}清單`,
    (_, status, readOnly, teams) => reviewStatus(status, readOnly, teams),
    (_, login, status, readOnly, teams) => `${login} ${reviewStatus(status, readOnly, teams)}`,
    (_, login, owner) => `${login} ${owner ? '被請求以程式碼擁有者身分審查' : '被請求審查'}`,
    (_, summary) => REVIEW_REQUIREMENT[summary] ?? summary,
    (_, summary) => `具有寫入權限的審查者送出了 ${reviewSummary(summary)}。`,
    (_, step, colon) => `第 ${step} 步${colon ? '：' : ''}`,
    (_, verb) => (verb === 'pending' ? '因合併要求尚未完成而無法合併' : '因未符合合併要求而無法合併'),
    (_, name, state) => `必要狀態檢查「${name}」${REQUIRED_CHECK_STATE[state] ?? state}。`,
    (_, count, total, state) => `${total} 項必要狀態檢查中有 ${count} 項${REQUIRED_CHECK_STATE[state] ?? state}。`,
  ]
  return { fns, duration }
})()
const m109 = /* @__PURE__ */ (() => {
  const { duration } = m117
  const CHECK_RESULT: Readonly<Record<string, string>> = {
    passed: '已通過',
    succeeded: '已成功',
    failed: '失敗',
    'was skipped': '已略過',
    'was cancelled': '已取消',
    'was canceled': '已取消',
    'was neutral': '結果為中性',
    'timed out': '已逾時',
    'requires action': '需要採取動作',
    'is in progress': '進行中',
    'is queued': '已排入佇列',
    // Pending（检查）→ 擱置中（与 actions、commits 词典的检查状态一致）
    'is pending': '擱置中',
    'is waiting': '等待中',
    'is stale': '已過時',
    'had a startup failure': '啟動失敗',
  }
  const CHECK_SUBJECT: Readonly<Record<string, string>> = { check: '此檢查', job: '此作業' }
  const ANNOTATION_UNIT: Readonly<Record<string, string>> = {
    error: '個錯誤',
    errors: '個錯誤',
    warning: '個警告',
    warnings: '個警告',
    notice: '個提示',
    notices: '個提示',
  }
  function annotationCounts(text: string): string {
    const items = [...text.matchAll(/(\d+) ((?:error|warning|notice)s?)/g)].map(
      ([, count, unit]) => `${count} ${ANNOTATION_UNIT[unit!] ?? unit}`,
    )
    if (items.length < 2) return items.join('')
    return `${items.slice(0, -1).join('、')}和 ${items.at(-1)}`
  }
  const fns: readonly ReplacerFn[] = [
    (_, subject, result) => `${CHECK_SUBJECT[subject] ?? subject}${CHECK_RESULT[result] ?? result}`,
    (_, time) => `耗時 ${duration(time)}`,
    (match: string) => annotationCounts(match),
  ]
  return { fns }
})()
const m110 = /* @__PURE__ */ (() => {
  const { translateAriaDate } = m27
  const ITEM_TYPE: Readonly<Record<string, string>> = { comment: '留言', review: '審查' }
  const RESOLUTION_REASON: Readonly<Record<string, string>> = {
    Addressed: '已處理',
    "Won't fix": '不予修正',
    Incorrect: '不正確',
  }
  const BATCH_PREFIX: Readonly<Record<string, string>> = {
    'This batch doesn’t contain any suggestions to commit': '此批次不包含可提交的建議',
    'This batch contains items other than committable suggestions, so it can’t be committed':
      '此批次包含可提交建議以外的項目，因此無法提交',
  }
  const BATCH_REASON: Readonly<Record<string, string>> = {
    'Fix with Copilot isn’t available on your account': '你的帳號無法使用 Copilot 修正',
    'Fix with Copilot isn’t available on pull requests from a fork': '來自分叉的拉取請求無法使用 Copilot 修正',
  }
  function threadLabel(label: string, suffix: string): string {
    const located = label.replace(/, lines (\d+) to (\d+)$/, ' 第 $1 至 $2 行').replace(/, line (\d+)$/, ' 第 $1 行')
    return located.endsWith('行') ? located + suffix : `${located} ${suffix}`
  }
  function commentLabel(text: string, suffix = ''): string {
    const match = /^(?:([\w-]+(?:\[bot\])?)'s )?(comment|review), (.+)$/.exec(text)
    if (!match) return text
    const [, login, kind, date] = match
    return `${login ? `${login} 的` : ''}${ITEM_TYPE[kind!]}${suffix}，${translateAriaDate(date!)}`
  }
  const fns: readonly ReplacerFn[] = [
    (_, shown, total, loaded, review) =>
      `顯示 ${shown}/${total} 則${loaded ? '已載入的' : ''}${review ? '審查' : ''}留言`,
    (_, count, authors, sha) => `另外 ${count} 個提交${authors ? `來自 ${authors}` : ''}，從提交 ${sha} 開始`,
    (_, kind) => `無法載入${ITEM_TYPE[kind]}`,
    (_, kind) => `無法顯示此${ITEM_TYPE[kind]}。請重新載入頁面後再試一次。`,
    (_, kind) => `無法更新${ITEM_TYPE[kind]}`,
    (_, login) => `${login === 'unknown user' ? '未知使用者' : `${login} `}的審查留言`,
    (_, reason) => `已解決為${RESOLUTION_REASON[reason]}`,
    (_, action, label) => `${action === 'Open' ? '展開' : '摺疊'} ${threadLabel(label, '的審查留言')}`,
    (_, label) => `跳至差異中 ${threadLabel(label, '的留言')}`,
    (_, action, kind, label) =>
      `${action === 'Resolve' ? '解決' : '取消解決'} ${threadLabel(label, kind === 'comment' ? '的留言' : '的對話')}`,
    (_, label) => `附上原因解決 ${threadLabel(label, '的留言')}`,
    (_, label) => `在 ${threadLabel(label, '中撰寫回覆')}`,
    (_, label, count) => `在差異中查看 ${threadLabel(label, '的留言')}，先前有 ${count} 則留言`,
    (_, label) => commentLabel(label, '的更多動作'),
    (_, label) => joinCjk('關於', commentLabel(label)),
    (_, prefix, reason) => `${BATCH_PREFIX[prefix]}，且${BATCH_REASON[reason]}。你仍可在審查選單中發布審查。`,
  ]
  return { fns }
})()
const m111 = /* @__PURE__ */ (() => {
  const VERIFICATION_STATES: Readonly<Record<string, string>> = {
    verified: '已驗證',
    unverified: '未驗證',
    'partially verified': '部分驗證',
  }
  const fns: readonly ReplacerFn[] = [
    (_, date: string) => joinCjk(translateTime(date), '的提交'),
    (_, action: string, sha: string) => `${action === 'Show' ? '顯示' : '隱藏'} ${sha} 的描述`,
    (_, state: string, sha: string) => `${VERIFICATION_STATES[state] ?? state}：${sha}`,
  ]
  return { fns }
})()
const m112 = /* @__PURE__ */ (() => {
  const { FILTER_DESCRIPTION, keyName, propertyValueName, valueName } = m94
  const INBOX_SECTION: Readonly<Record<string, string>> = {
    'Needs your review': '需要你審查',
    "Needs your teams' review": '需要你的團隊審查',
    'Your drafts': '你的草稿',
    'Waiting for review or checks': '等待審查或檢查',
    'Needs action': '需要採取動作',
    'Ready to merge': '可以合併',
    Merging: '合併中',
  }
  function inboxSection(name: string): string {
    return INBOX_SECTION[name.replace('’', "'")] ?? name
  }
  const AGE: Readonly<Record<string, string>> = {
    'Any time': '不限時間',
    'Last week': '過去一週',
    'Last month': '過去一個月',
    'Last 3 months': '過去 3 個月',
    'Last year': '過去一年',
  }
  const KEPT_VALUES: ReadonlySet<string> = new Set(['README', 'Size'])
  const fns: readonly ReplacerFn[] = [
    (_, name) => `關於「${inboxSection(name)}」區段`,
    (_, name) => `${inboxSection(name)}區段的更多選項`,
    (_, action, name) => `${action === 'Expand' ? '展開' : '摺疊'}${inboxSection(name)}區段`,
    (_, age) => `更新時間：${AGE[age]}`,
    (_, age) => `依更新時間篩選：${AGE[age]}`,
    (_, name: string, description: string) =>
      `${keyName(name)}，篩選器${description ? `，${FILTER_DESCRIPTION[description] ?? description}` : ''}`,
    (_, kind: string, name: string, suffix: string) =>
      `${kind === 'Has' ? '有' : '無'}屬性：${name}${suffix ? `，屬性：${name}` : ''}`,
    (_, value: string, name: string) => `${propertyValueName(value)}，屬性：${name}`,
    (_, value: string, key: string) => `${value}，${keyName(key)}`,
    (_, value: string, key: string) => `${KEPT_VALUES.has(value) ? value : valueName(value)}，${keyName(key)}`,
  ]
  return { fns }
})()
const m113 = /* @__PURE__ */ (() => {
  const LINE_ACTION: Readonly<Record<string, string>> = {
    'Add comment': '新增留言',
    'Suggest change': '建議變更',
  }
  const LINE_SIDE: Readonly<Record<string, string>> = { modified: '修改後的', original: '原始的' }
  const ANNOTATION_LEVEL: Readonly<Record<string, string>> = {
    warning: '警告',
    notice: '提示',
    failure: '失敗',
  }
  const PANEL_NAME: Readonly<Record<string, string>> = {
    comments: '留言',
    alerts: '警示',
    Copilot: 'Copilot',
    'merge status': '合併狀態',
    description: '描述',
    overview: '總覽',
    activity: '活動',
    side: '側邊',
    'manage batch': '批次管理',
  }
  function panelName(name: string): string {
    const translated = PANEL_NAME[name] ?? name
    return /^[A-Za-z]/.test(translated) ? ` ${translated} ` : translated
  }
  const PAGE_LIMIT_RE = /(first|latest) (\d+) (files|comments|alerts)/g
  const PAGE_LIMIT_UNIT: Readonly<Record<string, string>> = { files: '個檔案', comments: '則留言', alerts: '個警示' }
  function pageLimits(list: string): string {
    const parts = [...list.matchAll(PAGE_LIMIT_RE)].map(
      ([, which, count, unit]) => `${which === 'latest' ? '最新' : '前'} ${count} ${PAGE_LIMIT_UNIT[unit!] ?? unit}`,
    )
    return list.includes(',') ? parts.join('、') : parts.join('和')
  }
  function fileTreeHint(count: string | undefined, level: string | undefined): string {
    const parts = [count ? `${count} 則留言` : '', level ? `${ANNOTATION_LEVEL[level] ?? level}標註` : '']
    return joinCjk('有', parts.filter(Boolean).join('和'))
  }
  const fns: readonly ReplacerFn[] = [
    (_, login, time) => `${login} ${joinCjk('提交於', translateTime(time))}`,
    (_, action, name) => `${action === 'Open' ? '開啟' : '關閉'}${panelName(name)}面板`,
    (_, name) => `目前無法開啟${panelName(name)}面板。`,
    (_, list) => `目前僅顯示${pageLimits(list)}。`,
    (_, action, path) => `${action === 'Expand all lines' ? '展開所有行' : '摺疊無差異的行'}：${path}`,
    (_, file, count, level) => `${file} ${fileTreeHint(count, level)}`,
    (_, file, level) => `${file} ${fileTreeHint(undefined, level)}`,
    (_, action, side, range) =>
      `在${side ? LINE_SIDE[side] : ''}第 ${range.replace('-', ' 至 ')} 行${LINE_ACTION[action] ?? action}`,
  ]
  return { fns }
})()
const m114 = /* @__PURE__ */ (() => {
  const STATE_LABEL: Readonly<Record<string, string>> = {
    Open: '開放中',
    Closed: '已關閉',
    Merged: '已合併',
    Draft: '草稿',
    Queued: '已排入佇列',
  }
  const TAB_LABEL: Readonly<Record<string, string>> = {
    Conversation: '對話',
    Commits: '提交',
    Checks: '檢查',
    'Files changed': '變更的檔案',
  }
  const UNSTACK_NOTE: Readonly<Record<string, string>> = {
    'Pull requests queued for merge or already merged will remain in the stack. For pull requests that are removed, base branches will not be retargeted and commit histories will remain the same.':
      '已排入合併佇列或已合併的拉取請求將保留在堆疊中。移除的拉取請求不會重新指定基底分支，提交歷史記錄也會維持不變。',
    'All pull requests will be removed from the stack. Their base branches will not be retargeted and their commit histories will remain the same.':
      '所有拉取請求都將從堆疊中移除。其基底分支不會重新指定且提交歷史記錄維持不變。',
  }
  const fns: readonly ReplacerFn[] = [
    (_, verb) => (verb === 'merged' ? '並合併於' : '並關閉於'),
    (_, verb) => (verb === 'merged' ? '；合併於' : '；關閉於'),
    (_, state) => `拉取請求狀態：${STATE_LABEL[state] ?? state}`,
    (_, tab) => `切換分頁（目前：${TAB_LABEL[tab] ?? tab}）`,
    (_, added, n) => `${added ? '此拉取請求已加入' : ''}堆疊 #${n}`,
    (_, note) => `此堆疊的自動合併將會停用。${UNSTACK_NOTE[note] ?? note}`,
    (_, verb) => (verb === 'Created' ? '堆疊已建立橫幅' : '堆疊已更新橫幅'),
    (_, verb, pkg) => `此拉取請求${verb === 'resolved' ? '已解決' : '將解決'} ${pkg} 的一個 Dependabot 警示。`,
    (_, verb) => `此拉取請求${verb === 'resolved' ? '已解決' : '將解決'}一個 Dependabot 警示`,
  ]
  return { fns }
})()
const m115 = /* @__PURE__ */ (() => {
  const REVIEW_FILTER: Readonly<Record<string, string>> = {
    'Review required': '需要審查',
    Approved: '已核准',
    'Changes requested': '已要求變更',
    'No reviews': '尚無審查',
    'Approved review': '已核准',
    'Reviewed by you': '你已審查',
    'Not reviewed by you': '你未審查',
    'Awaiting review from you': '等待你審查',
    'Awaiting review from you or your team': '等待你或你的團隊審查',
  }
  const SORT_FIELD: Readonly<Record<string, string>> = {
    Newest: '最新',
    Oldest: '最舊',
    Updated: '更新時間',
    Comments: '留言數',
    'Best match': '最相符',
    'Created on': '建立時間',
    'Last updated': '上次更新',
    'Total comments': '留言總數',
    Reactions: '表情回應',
    'Total reactions': '表情回應總數',
  }
  const REACTION_LABEL: Readonly<Record<string, string>> = {
    total: '',
    'Thumbs up': '👍 ',
    'Thumbs down': '👎 ',
    Laugh: '😄 ',
    Hooray: '🎉 ',
    Confused: '😕 ',
    Rocket: '🚀 ',
    Eyes: '👀 ',
    Heart: '❤️ ',
  }
  const ITEM_STATUS: Readonly<Record<string, string>> = {
    Open: '開放中',
    'Closed (completed)': '已關閉（已完成）',
    'Not planned (skipped)': '不予處理（已略過）',
    'Duplicate of an existing item': '與現有項目重複',
    'Merged (completed)': '已合併（已完成）',
    'In merge queue': '在合併佇列中',
    'Open (in progress)': '開放中（進行中）',
    'Closed (abandoned)': '已關閉（已放棄）',
    'Draft (not ready)': '草稿（未就緒）',
    'Archived (abandoned)': '已封存（已放棄）',
  }
  const DASHBOARD_LABEL: Readonly<Record<string, string>> = {
    'pull requests': '拉取請求',
    'issues and pull requests': '議題和拉取請求',
  }
  const STATUS_CHECK_STATE: Readonly<Record<string, string>> = {
    success: '成功',
    failure: '失敗',
    pending: '擱置中',
    error: '錯誤',
    expected: '等待回報',
  }
  const fns: readonly ReplacerFn[] = [
    (_, label) => `沒有相符的${DASHBOARD_LABEL[label] ?? label}`,
    (_, label) => `搜尋${DASHBOARD_LABEL[label] ?? label}。`,
    (_, label) => `依審查篩選：${REVIEW_FILTER[label] ?? label}`,
    (_, field, direction) => `依${SORT_FIELD[field] ?? field}${direction === 'ascending' ? '遞增' : '遞減'}排序`,
    (_, field) => `依${SORT_FIELD[field] ?? field}排序`,
    (_, state) => `狀態檢查：${STATUS_CHECK_STATE[state] ?? state}`,
    (_, count, label) => `${REACTION_LABEL[label] ?? ''}${count} 個表情回應`,
    (_, status) => `狀態：${ITEM_STATUS[status] ?? status}。`,
    (_, title) => (title ? `選取：${title}` : '選取'),
    (_, title) => (title ? `全選拉取請求：${title}` : '全選拉取請求'),
    (_, count, total) => (total ? `${total} 個拉取請求中已選取 ${count} 個` : `已選取 ${count} 個拉取請求`),
  ]
  return { fns }
})()
const m116 = /* @__PURE__ */ (() => {
  const AUTO_MERGE_ACTION: Readonly<Record<string, string>> = {
    'automatically merge': '自動合併',
    'be added to the merge queue': '加入合併佇列',
  }
  const fns: readonly ReplacerFn[] = [
    (_, count, action) =>
      `此拉取請求和堆疊中的其他 ${count} 個拉取請求將在全部符合合併要求後${AUTO_MERGE_ACTION[action] ?? action}。`,
    (_, count) => (count ? `刪除 ${count} 個程式碼空間` : '刪除程式碼空間'),
    (_, count) => (count ? `正在刪除 ${count} 個程式碼空間。` : '正在刪除程式碼空間。'),
    (_, count) => (count ? `無法刪除 ${count} 個程式碼空間` : '無法刪除程式碼空間'),
  ]
  return { fns }
})()
const m118 = /* @__PURE__ */ (() => {
  const RESOURCE: Readonly<Record<string, string>> = { alert: '警示', finding: '發現項目' }
  const RESOLUTION: Readonly<Record<string, string>> = {
    'false positive': '誤報',
    'used in tests': '用於測試',
    "won't fix": '不予修正',
    'won’t fix': '不予修正',
  }
  function reasonPrefix(reason: string | undefined): string {
    return reason ? `以${RESOLUTION[reason] ?? reason}為由` : ''
  }
  const fns: readonly ReplacerFn[] = [
    (_, start, end) => (end ? `對第 ${start} 至 ${end} 行留言` : `對第 ${start} 行留言`),
    (_, action, reason) => `請求${reasonPrefix(reason)}${action === 'dismiss' ? '解除' : '關閉'}`,
    (_, resource, reason) => `此${RESOURCE[resource] ?? resource}已${reason ? reasonPrefix(reason) : ''}解除`,
    (_, action, resource, reason) =>
      `${reasonPrefix(reason)}${action === 'dismissed' ? '解除' : '關閉'}了此${RESOURCE[resource] ?? resource}`,
    (_, resource) => `解除此${RESOURCE[resource] ?? resource}會將此對話標示為已解決。`,
  ]
  return { fns }
})()
const m119 = /* @__PURE__ */ (() => {
  const EFFORT: Readonly<Record<string, string>> = {
    lite: '輕量',
    light: '輕量',
    balanced: '平衡',
    thorough: '深入',
    deep: '深入',
    max: '最高',
    auto: '自動',
  }
  function reviewingText(requested: string | undefined, completed: string | undefined): string {
    const head = requested ? `正在以${EFFORT[requested] ?? requested}強度審查` : '正在審查'
    return completed ? `${head} · 上次完成：${EFFORT[completed] ?? completed}` : head
  }
  const fns: readonly ReplacerFn[] = [(_, requested, completed) => reviewingText(requested, completed)]
  return { fns }
})()
const m120 = /* @__PURE__ */ (() => {
  const EFFORT: Readonly<Record<string, string>> = {
    lite: '輕量',
    light: '輕量',
    balanced: '平衡',
    thorough: '深入',
    deep: '深入',
    max: '最高',
    auto: '自動',
  }
  function effortName(effort: string): string {
    return EFFORT[effort.toLowerCase()] ?? effort
  }
  const AUTO_MERGE_METHOD: Readonly<Record<string, string>> = {
    merge: '合併',
    squash: '壓縮',
    rebase: '重定基底',
  }
  const DEQUEUE_REASON: Readonly<Record<string, string>> = {
    'an unknown reason': '未知原因',
    'it being already merged': '已合併',
    'no response for status checks': '狀態檢查無回應',
    'failed status checks': '狀態檢查失敗',
    'a conflict with the base branch': '與基底分支衝突',
    'the pull request being merged': '拉取請求已合併',
    'a manual request': '手動請求',
    'an unknown Git error': '未知的 Git 錯誤',
    'the queue being cleared': '佇列已清除',
    'a roll back': '復原',
    'invalid changes in the merge commit': '合併提交中有無效的變更',
    'Branch Protection failures': '未通過分支保護',
    'a pull request earlier in the stack was removed': '堆疊中較早的拉取請求已移除',
    'a pull request earlier in the stack was unmerged and was not in the queue':
      '堆疊中較早的拉取請求未合併且不在佇列中',
    'the pull requests in the stack were not ordered correctly in the queue': '堆疊中的拉取請求在佇列中的順序不正確',
  }
  function dequeueReason(reason: string): string {
    return DEQUEUE_REASON[reason] ?? reason
  }
  const LOCK_REASON: Readonly<Record<string, string>> = {
    'off topic': '離題',
    'off-topic': '離題',
    'too heated': '過於激烈',
    resolved: '已解決',
    spam: '垃圾內容',
  }
  function projectStatus(status: string): string {
    return status === 'No status' ? '無狀態' : status
  }
  function movedText(from: string | undefined, to: string): string {
    const parts =
      from === undefined ? ['移至', projectStatus(to)] : ['從', projectStatus(from), '移至', projectStatus(to)]
    return ['將此拉取請求', ...parts, '於'].reduce(joinCjk)
  }
  const SORT_ORDER: Readonly<Record<string, string>> = { Oldest: '最舊', Newest: '最新' }
  const SORT_SUBJECT: Readonly<Record<string, string>> = { comments: '留言', activity: '活動' }
  const fns: readonly ReplacerFn[] = [
    (_, effort) => `請求${effortName(effort)}強度審查者`,
    (_, effort) => `和${effortName(effort)}強度審查者`,
    (_, method) => `啟用了自動合併（${AUTO_MERGE_METHOD[method] ?? method}）`,
    (_, num, method) => `為拉取請求 #${num} 啟用了自動合併（${AUTO_MERGE_METHOD[method] ?? method}）`,
    (_, reason) => `因${dequeueReason(reason)}而從佇列中移除`,
    (_, reason) => `因${dequeueReason(reason)}而將此拉取請求移出合併佇列`,
    (_, reason) => `原因是${dequeueReason(reason)}`,
    (_, from, to) => movedText(from, to),
    (_, status) => movedText(undefined, status),
    (_, count, kind) => `在 ${count} 個${kind === 'issues' ? '議題' : '拉取請求'}中提及了此拉取請求`,
    (_, reason) =>
      reason
        ? `以${LOCK_REASON[reason] ?? reason}為由鎖定了對話並限制為僅協作者可留言`
        : '鎖定了對話並限制為僅協作者可留言',
    (_, reason) => `以${LOCK_REASON[reason] ?? reason}為由鎖定了此對話`,
    (_, reason) => `以${LOCK_REASON[reason] ?? reason}為由`,
    (_, subject, order) => `${SORT_SUBJECT[subject] ?? subject}排序：${SORT_ORDER[order] ?? order}`,
    (_, lead, reason) => `${lead}因${dequeueReason(reason)}而將此拉取請求移出{}`,
    (_, lead, verb, error, tail) =>
      `${lead} 代表 {} ${error ? '因發生錯誤而' : ''}${verb === 'finished' ? '完成了工作' : '停止了工作'} ${tail}`,
  ]
  return { fns }
})()
const m121 = /* @__PURE__ */ (() => {
  function joinLogins(list: string): string {
    return list.split(', ').join('、')
  }
  const RELEASE_ERRORS: Readonly<Record<string, string>> = {
    "tag name can't be blank": '標記名稱不可空白',
    'tag name can’t be blank': '標記名稱不可空白',
    'tag name is not well-formed': '標記名稱格式不正確',
    'published releases must have a valid tag': '已發布的發行版本必須有有效的標記',
  }
  function joinReleaseErrors(list: string): string {
    return list
      .split(', ')
      .map((reason) => RELEASE_ERRORS[reason] ?? reason)
      .join('，')
  }
  const fns: readonly ReplacerFn[] = [
    (_, page: string, repo: string) => `${page === 'Releases' ? '發行版本' : '標記'} · ${repo}`,
    (_, list: string, count: string) => `${joinLogins(list)} 和另外 ${count} 位貢獻者`,
    (_, list: string, last: string) => `${joinLogins(list)} 和 ${last}`,
    (_, list: string) => `建立發行版本時發生錯誤：${joinReleaseErrors(list)}。`,
  ]
  return { fns }
})()
const m122 = /* @__PURE__ */ (() => {
  const fns: readonly ReplacerFn[] = [
    (_, count: string, dot: string) => `${count} 個團隊或成員可以存取此儲存庫${dot ? '。' : ''}`,
    (_, name: string, dot: string) => `${name} 的所有成員都可以存取此儲存庫${dot ? '。' : ''}`,
    (_, user: string, state: string) => `${user} • ${state === 'Collaborator' ? '協作者' : '邀請協作者'}`,
    (_, user: string, mark: string) => `從此儲存庫移除 ${user}${mark ? '？' : ''}`,
    (_, user: string, repo: string, dot: string) => `已將 ${user} 從 ${repo} 的協作者中移除${dot ? '。' : ''}`,
    (_, count: string, rule: string) =>
      `目前，沒有寫入權限的使用者同時最多可有 ${count} 個開放中的拉取請求。草稿拉取請求${rule === 'count' ? '計入' : '不計入'}此限制。`,
  ]
  return { fns }
})()
const m123 = /* @__PURE__ */ (() => {
  const fns: readonly ReplacerFn[] = [
    (_, days: string, dot: string) => `上限為 ${days} 天${dot ? '。' : ''}`,
    (_, days: string, dot: string) => `你的組織設定的上限為 ${days} 天${dot ? '。' : ''}`,
    (_, days: string, dot: string) => `保留期限最多可設為 ${days} 天${dot ? '。' : ''}`,
    (_, size: string, dot: string) => `快取總大小最多可設為 ${size} GB${dot ? '。' : ''}`,
    (_, max: string | undefined, min: string | undefined) =>
      max ? `保留期限不得超過 ${max} 天。` : `保留期限不得少於 ${min ?? ''} 天。`,
    (_, max: string | undefined, min: string | undefined) =>
      max ? `快取大小不得超過 ${max} GB。` : `快取大小不得少於 ${min ?? ''} GB。`,
    (_, date: string) => `${joinCjk(translateDate(date) ?? date, '起')}，GitHub 將預設在公開儲存庫中限制`,
    (_, date: string, event: string) =>
      `${joinCjk(translateDate(date) ?? date, '起')}，GitHub 將預設在公開儲存庫中限制 ${event} 事件。若要繼續允許此事件觸發條件，請設定動作政策。`,
  ]
  return { fns }
})()
const m124 = /* @__PURE__ */ (() => {
  const fns: readonly ReplacerFn[] = [
    (_, verb: string, count: string, dot: string) =>
      `${verb === 'Applies' ? '' : '目前'}適用於 ${count} 個分支${dot ? '。' : ''}`,
    (_, count: string, dot: string) => `適用於 ${count} 個標記${dot ? '。' : ''}`,
  ]
  return { fns }
})()
const m125 = /* @__PURE__ */ (() => {
  const VISIBILITY: Readonly<Record<string, string>> = {
    private: '私人',
    public: '公開',
    internal: '內部',
  }
  const fns: readonly ReplacerFn[] = [
    (_, repo: string, visibility: string) => `將 ${repo} 設為${VISIBILITY[visibility] ?? visibility}`,
    (_, straight: string, curly: string, colon: string) =>
      `若要確認，請在下方方塊中輸入「${straight || curly}」${colon ? '：' : ''}`,
    (_, repo: string, kind: string) =>
      `這將永久刪除 ${repo} 儲存庫及其 Wiki、議題、留言、套件、機密和工作流程執行，並移除所有${kind === 'team' ? '團隊' : '協作者'}關聯。`,
  ]
  return { fns }
})()
const m126 = /* @__PURE__ */ (() => {
  const fns: readonly ReplacerFn[] = [
    (_, name: string, dot: string) => `此帳號已有名為 ${name} 的儲存庫${dot ? '。' : ''}`,
    (_, count: string, branch: string, dot: string) =>
      `將更新 ${count} 個明確針對 ${branch} 的分支保護規則${dot ? '。' : ''}`,
    (_, owner: string, repo: string, branch: string) =>
      `選擇另一個分支取代 ${branch} 作為 ${repo ? `${owner}/${repo}` : owner} 的預設分支`,
    (_, owner: string, repo: string) =>
      `你可以上傳社群圖片，但 ${repo ? `${owner}/${repo}` : owner} 是私人儲存庫，圖片不會公開顯示。`,
  ]
  return { fns }
})()
const m127 = /* @__PURE__ */ (() => {
  const fns: readonly ReplacerFn[] = [
    (_, domain: string, dot: string) => `自訂網域可讓網站使用 ${domain} 以外的網域提供服務${dot ? '。' : ''}`,
  ]
  return { fns }
})()
const m128 = /* @__PURE__ */ (() => {
  const RESULT: Readonly<Record<string, string>> = {
    passed: '通過',
    failed: '失敗',
    bypassed: '遭繞過',
    skipped: '已略過',
  }
  const RESULT_PART = /^(\d+\+?) rulesets? (passed|failed|bypassed|skipped)$/
  const fns: readonly ReplacerFn[] = [
    function translateResults(match: string): string {
      return match
        .split(/, | and /)
        .map((part) => {
          const [, count = '', result = ''] = RESULT_PART.exec(part) ?? []
          return `${count} 個規則集${RESULT[result] ?? result}`
        })
        .join(match.includes(',') ? '、' : '且 ')
    },
    (_, count: string, result: string) => `${count} 個規則${RESULT[result] ?? result}`,
    (_, reason: string) => `最終合併失敗：${reason === 'Unknown reason' ? '未知原因' : reason}`,
  ]
  return { fns }
})()
const m129 = /* @__PURE__ */ (() => {
  const MERGE_METHOD: Readonly<Record<string, string>> = {
    Merge: '合併',
    Squash: '壓縮',
    Rebase: '重定基底',
  }
  const METADATA_SUBJECT: Readonly<Record<string, string>> = {
    'Commit message': '提交訊息',
    'Author email': '作者電子郵件',
    'Committer email': '提交者電子郵件',
    'Branch name': '分支名稱',
    'Tag name': '標記名稱',
  }
  const METADATA_OPERATOR: Readonly<Record<string, string>> = {
    'start with a matching pattern': '以比對模式開頭',
    'end with a matching pattern': '以比對模式結尾',
    'contain a matching pattern': '包含比對模式',
    'match a given regex pattern': '符合指定的規則運算式',
  }
  const FIELD: Readonly<Record<string, string>> = {
    'File path': '檔案路徑',
    'File extension': '副檔名',
    'Maximum file path length': '檔案路徑長度上限',
    'Maximum file size (MB)': '檔案大小上限 (MB)',
  }
  const FIELD_PROBLEM: Readonly<Record<string, string>> = {
    'cannot be empty': '不可空白',
    'has already been added': '已加入',
    'must be a whole number': '必須為整數',
  }
  const fns: readonly ReplacerFn[] = [
    (_, subject: string, not: string, operator: string) =>
      `${METADATA_SUBJECT[subject] ?? subject}${not ? '不得' : '必須'}${METADATA_OPERATOR[operator] ?? operator}`,
    (match: string) =>
      match
        .split(', ')
        .map((method) => MERGE_METHOD[method] ?? method)
        .join('、'),
    (_, field: string, problem: string) => {
      const name = FIELD[field] ?? field
      // 半角括号与中文之间空一格：檔案大小上限 (MB) 必須為整數
      return `${name}${name.endsWith(')') ? ' ' : ''}${FIELD_PROBLEM[problem] ?? problem}`
    },
  ]
  return { fns }
})()
const m130 = /* @__PURE__ */ (() => {
  const RULE_KIND: Readonly<Record<string, string>> = {
    branch: '分支',
    tag: '標記',
    push: '推送',
    repository: '儲存庫',
  }
  const ENFORCEMENT: Readonly<Record<string, string>> = {
    Active: '作用中',
    Evaluate: '評估',
    Disabled: '已停用',
  }
  const ENFORCEMENT_DESCRIPTION: Readonly<Record<string, string>> = {
    'This ruleset will be enforced': '將強制執行此規則集',
    'Evaluate this ruleset to trial rules and view insights': '評估此規則集以試用規則並查看洞察',
    'This ruleset will not be enforced': '不會強制執行此規則集',
  }
  const ACTOR_CATEGORY: Readonly<Record<string, string>> = {
    All: '全部',
    Roles: '角色',
    Teams: '團隊',
    Apps: '應用程式',
    Users: '使用者',
    Others: '其他',
    roles: '角色',
    teams: '團隊',
    apps: '應用程式',
    users: '使用者',
    agents: '代理',
    'other actors': '其他執行者',
  }
  const CONDITION_OBJECT: Readonly<Record<string, string>> = {
    Branch: '分支',
    Tag: '標記',
    Repository: '儲存庫',
    Organization: '組織',
    Workflow: '工作流程',
  }
  function countNoun(noun: string): string {
    if (noun.startsWith('branch condition')) return '個分支條件'
    if (noun.startsWith('branch')) return '個分支'
    if (noun.startsWith('tag')) return '個標記'
    if (noun.startsWith('repositor')) return '個儲存庫'
    if (noun.startsWith('organization')) return '個組織'
    return '個目標'
  }
  function targeting(count: string, noun: string, all: string, many: string, inRepo = ''): string {
    const where = inRepo ? '針對此儲存庫中的' : '針對'
    if (all) return `${where}所有推送`
    if (many) return `${where}分支（過多無法顯示）`
    return `${where} ${count} ${countNoun(noun)}`
  }
  const fns: readonly ReplacerFn[] = [
    (_, count: string, kind: string, targets: string, noun: string, all: string, many: string) => {
      const rules = `${count} 個${RULE_KIND[kind] ?? kind}規則`
      return targets || all || many ? `${rules} • ${targeting(targets, noun, all, many)}` : rules
    },
    (match: string, targets: string, noun: string) =>
      `${match.startsWith(',') ? '，' : '• '}針對 ${targets} ${countNoun(noun)}`,
    (_, count: string, targets: string, noun: string, all: string, many: string, inRepo: string) => {
      const rules = `${count} 個 Copilot 程式碼審查規則`
      return targets || all || many ? `${rules} • ${targeting(targets, noun, all, many, inRepo)}` : rules
    },
    (_, targets: string, noun: string, all: string, many: string, inRepo: string) =>
      targeting(targets, noun, all, many, inRepo),
    (_, count: string, owner: string) =>
      `${count} 個${owner === 'repository' ? '儲存庫' : owner === 'organization' ? '組織' : ''}規則集`,
    (_, count: string, tail: string) => `適用於 ${count} 個目標${tail === ':' ? '：' : tail ? '包括' : ''}`,
    (_, count: string, tail: string) => `${count} 個目標${tail === ':' ? '：' : tail ? '包括' : ''}`,
    (_, status: string) => `${ENFORCEMENT[status] ?? status}，強制執行狀態`,
    (_, category: string) => `${ACTOR_CATEGORY[category] ?? category}，依類別篩選執行者`,
    (_, description: string) => `- ${ENFORCEMENT_DESCRIPTION[description] ?? description}`,
    (_, category: string, list: string) =>
      `${list === 'allow' ? '允許清單' : '繞過清單'}中沒有${ACTOR_CATEGORY[category] ?? category}`,
    (_, type: string, name: string) => `${type === 'Team' ? '團隊' : '應用程式'} • ${name}`,
    (_, object: string) => `缺少${CONDITION_OBJECT[object] ?? object}條件`,
    (_, patterns: string) =>
      `模式範例：${patterns
        .slice(1, -1)
        .split('", "')
        .map((pattern) => `「${pattern}」`)
        .join('、')}。`,
    (_, kind: string, name: string) => `查看規則集 ${name} 的${kind === 'history' ? '歷史記錄' : '洞察'}`,
    (_, name: string, owner: string) => `在${owner === 'enterprise' ? '企業' : '組織'}設定中管理 ${name} 規則集。`,
  ]
  return { fns }
})()
const m131 = /* @__PURE__ */ (() => {
  const ROW_ACTION: Readonly<Record<string, string>> = {
    Edit: '編輯',
    Delete: '刪除',
    Update: '更新',
    Remove: '移除',
  }
  const fns: readonly ReplacerFn[] = [
    (_, date: string) => joinCjk('更新於', translateDate(date) ?? date),
    (_, date: string) => joinCjk('新增於', translateDate(date) ?? date),
    (_, count: string, unit: string) => `最近 ${count} ${unit === 'week' ? '週' : '個月'}內使用過`,
    (_, write: string | undefined) => (write ? '— 讀寫' : '— 唯讀'),
    (_, verb: string, name: string) => `${ROW_ACTION[verb] ?? verb} ${name}`,
  ]
  return { fns }
})()
const m132 = /* @__PURE__ */ (() => {
  const fns: readonly ReplacerFn[] = [
    (_, time: string) => joinCjk('上次掃描於', translateTime(time)),
    (_, time: string) => joinCjk('下次掃描於', translateTime(time)),
  ]
  return { fns }
})()
const m133 = /* @__PURE__ */ (() => {
  const fns: readonly ReplacerFn[] = [
    (_, url: string, dot: string) => `此動作無法復原。之後的事件將不再傳遞到此 Web 鉤子 (${url})${dot ? '。' : ''}`,
    (_, seconds: string, dot: string) => `耗時 ${seconds} 秒${dot ? '。' : ''}`,
  ]
  return { fns }
})()
const m134 = /* @__PURE__ */ (() => {
  const FRAMEWORKS: Readonly<Record<string, string>> = {
    'Vite app': 'Vite 應用程式',
    'Astro app': 'Astro 應用程式',
    'Next.js app': 'Next.js 應用程式',
    'Gatsby site': 'Gatsby 網站',
    'Nuxt.js app': 'Nuxt.js 應用程式',
    'Eleventy site': 'Eleventy 網站',
    project: '專案',
    site: '網站',
  }
  const LIMIT_UNITS: Readonly<Record<string, string>> = {
    minute: '分鐘',
    hour: '小時',
    day: '天',
    week: '週',
    month: '個月',
    year: '年',
  }
  const LIMIT_QUALIFIERS: Readonly<Record<string, string>> = {
    about: '約',
    almost: '將近',
    over: '超過',
    'less than': '不到',
  }
  const SYNC_RESULTS: Readonly<Record<string, (base: string) => string>> = {
    'fetched and fast-forwarded from': (base) => `已成功從上游 ${base} 擷取並快轉`,
    'fetched and merged from': (base) => `已成功從上游 ${base} 擷取並合併`,
    'discarded changes and synchronized branch to match': (base) => `已成功捨棄變更並將分支同步為與上游 ${base} 一致`,
  }
  function deployTo(prefix: string, name: string): string {
    const framework = Object.hasOwn(FRAMEWORKS, name) ? (FRAMEWORKS[name] ?? name) : name
    return joinCjk(joinCjk(prefix, framework), '部署到 GitHub 頁面')
  }
  function pushTime(time: string): string {
    if (time === 'less than a minute ago') return '剛剛'
    const translated = translateTime(time)
    return translated === time ? spaceDigits(time.replace(/^on /, '')) : translated
  }
  function remaining(qualifier: string, amount: string, unit: string): string {
    const count = /^\d+$/.test(amount) ? amount : '1'
    const duration = `${count} ${LIMIT_UNITS[unit] ?? unit}`
    return joinCjk('剩餘', joinCjk(LIMIT_QUALIFIERS[qualifier] ?? '', duration))
  }
  const fns: readonly ReplacerFn[] = [
    (_, name: string) => deployTo('將你的', name),
    (_, name: string) => deployTo('在幾分鐘內將你的', name),
    (_, time: string) => joinCjk(pushTime(time), '有新推送'),
    (_, qualifier: string, amount: string, unit: string) => remaining(qualifier, amount, unit),
    (_, action: string, base: string, dot: string) => `${SYNC_RESULTS[action]?.(base) ?? base}${dot ? '。' : ''}`,
  ]
  return { fns }
})()
const m135 = /* @__PURE__ */ (() => {
  const FEATURE_NAMES: ReadonlyMap<string, string> = new Map([
    ['Codespaces', '程式碼空間'],
    ['GitHub Codespaces', 'GitHub 程式碼空間'],
  ])
  function featureRequest(prefix: string, name: string, suffix: string): string {
    return joinCjk(joinCjk(prefix, FEATURE_NAMES.get(name) ?? name), suffix)
  }
  const fns: readonly ReplacerFn[] = [
    (_, name: string) => featureRequest('已送出', name, '的申請'),
    (_, name: string) => featureRequest('', name, '的申請送出失敗，請再試一次'),
    (_, name: string) => featureRequest('已撤回', name, '的申請'),
    (_, name: string) => featureRequest('無法撤回', name, '的申請，請再試一次'),
  ]
  return { fns }
})()
const m136 = /* @__PURE__ */ (() => {
  const WATCH_BUTTON: Readonly<Record<string, string>> = {
    Watch: '關注',
    Unwatch: '取消關注',
  }
  const WATCH_SELECTION: Readonly<Record<string, string>> = {
    Participating: '參與',
    'All Activity': '所有活動',
    Ignore: '忽略',
    Custom: '自訂',
  }
  const THREAD_TYPES: Readonly<Record<string, string>> = {
    Issues: '議題',
    'Pull requests': '拉取請求',
    Releases: '發行版本',
    Discussions: '討論',
    'Security alerts': '安全性警示',
  }
  const FORK_BLOCKERS: Readonly<Record<string, (repo: string) => string>> = {
    'has forking disabled': (repo) => `因 ${repo} 已停用分叉而無法分叉`,
    'is locked': (repo) => `無法分叉已鎖定的 ${repo}`,
    'is disabled': (repo) => `無法分叉已停用的 ${repo}`,
    'is unavailable due to a DMCA takedown': (repo) => `無法分叉已遭 DMCA 下架的 ${repo}`,
    'is currently unavailable': (repo) => `無法分叉目前無法使用的 ${repo}`,
    'is empty': (repo) => `無法分叉空儲存庫 ${repo}`,
  }
  const VISIBILITY: Readonly<Record<string, string>> = {
    Public: '公開',
    Private: '私人',
    Internal: '內部',
  }
  const REPO_KINDS: Readonly<Record<string, string>> = {
    archive: '封存',
    template: '範本',
    mirror: '鏡像',
  }
  const ORIGINS: Readonly<Record<string, string>> = {
    Forked: '分叉自',
    Generated: '產生自',
    Mirrored: '鏡像自',
  }
  const fns: readonly ReplacerFn[] = [
    (_, date: string) => joinCjk(joinCjk('此儲存庫已由擁有者於', translateTime(date)), '封存。目前為唯讀。'),
    (_, button: string, selection: string, repo: string, count: string) =>
      `${WATCH_BUTTON[button] ?? button}：${repo}（${WATCH_SELECTION[selection] ?? selection}）。${count} 位使用者正在關注此儲存庫。按一下可變更訂閱設定。`,
    (_, thread: string) => `此儲存庫未啟用${THREAD_TYPES[thread] ?? thread}`,
    (_, repo: string, reason: string) => FORK_BLOCKERS[reason]?.(repo) ?? `無法分叉 ${repo}`,
    (_, action: string) => (action === 'pin' ? '無法釘選儲存庫' : '無法取消釘選儲存庫'),
    (_, state: string, repo: string) => `${state === 'Sponsor' ? '贊助' : '正在贊助'} ${repo}`,
    (_, action: string, repo: string) => `${action === 'Pin' ? '釘選' : '取消釘選'} ${repo}`,
    (_, visibility: string, kind: string, origin: string) =>
      `${VISIBILITY[visibility] ?? visibility}${kind ? (REPO_KINDS[kind] ?? kind) : ''}儲存庫${origin ? ` · ${ORIGINS[origin] ?? origin}` : ''}`,
    (_, labels: string, dots: string | undefined, count: string) => `${labels}${dots ?? ''} 和其他 ${count} 個`,
  ]
  return { fns }
})()
const m137 = /* @__PURE__ */ (() => {
  function codespacesPayer(payer: string): string {
    return payer === 'their enterprise' ? '所屬企業' : ` ${payer} `
  }
  const DESKTOP_APPS: Readonly<Record<string, string>> = {
    'GitHub Desktop': 'GitHub 桌面版',
  }
  const REF_TYPES: Readonly<Record<string, string>> = {
    branch: '分支',
    branches: '分支',
    tag: '標記',
    tags: '標記',
  }
  const CHECK_STATES: Readonly<Record<string, string>> = {
    failure: '失敗',
    success: '成功',
    pending: '擱置中',
    error: '錯誤',
  }
  const ENTRY_TYPES: Readonly<Record<string, string>> = {
    Directory: '目錄',
    File: '檔案',
    Submodule: '子模組',
    'Symlink to directory': '指向目錄的符號連結',
    'Symlink to file': '指向檔案的符號連結',
  }
  const fns: readonly ReplacerFn[] = [
    (_, name: string, type: string) => `${name} ${REF_TYPES[type] ?? type}`,
    (_, count: string, type: string) => `找到 ${count} 個${REF_TYPES[type] ?? type}`,
    (_, first: string, second: string) => `${second ? `${first} 和 ${second}` : first} 的提交`,
    (_, state: string) => `狀態檢查：${CHECK_STATES[state] ?? state}`,
    (_, name: string, type: string) => `${name}（${ENTRY_TYPES[type] ?? type}）`,
    (_, name: string, count: string) =>
      `找到${name === 'Unknown' ? '未知的授權條款' : ` ${name} `}和其他 ${count} 個授權條款`,
    (_, app: string) => `正在啟動 ${DESKTOP_APPS[app] ?? app}`,
    (_, app: string) => `下載 ${DESKTOP_APPS[app] ?? app}`,
    (_, payer: string) => `的程式碼空間使用量必須由${codespacesPayer(payer)}支付。`,
    (_, payer: string) => `{}的程式碼空間使用量必須由${codespacesPayer(payer)}支付。`,
  ]
  return { fns }
})()
const m138 = /* @__PURE__ */ (() => {
  const MORE_LINKS: Readonly<Record<string, string>> = {
    release: '個發行版本',
    contributor: '位貢獻者',
    deployment: '個部署',
    package: '個套件',
    environment: '個環境',
  }
  function profileOwner(owner: string): string {
    const name = owner.replace(/['’]s$/, '')
    return name === 'the organization' ? '組織的' : ` ${name} 的`
  }
  const fns: readonly ReplacerFn[] = [
    (_, count: string, type: string) => `+ ${count} ${MORE_LINKS[type] ?? type}`,
    (_, created: string, owner: string) =>
      `${created ? '後' : ''}將顯示在${profileOwner(owner)}成員專屬資料中，僅組織成員可見。`,
  ]
  return { fns }
})()
const m139 = /* @__PURE__ */ (() => {
  const RESULT_HEADINGS: Readonly<Record<string, string>> = {
    code: '程式碼搜尋結果',
    repositories: '儲存庫搜尋結果',
    issues: '議題搜尋結果',
    pullrequests: '拉取請求搜尋結果',
    discussions: '討論搜尋結果',
    users: '使用者搜尋結果',
    commits: '提交搜尋結果',
    registrypackages: '套件搜尋結果',
    wikis: 'Wiki 搜尋結果',
    topics: '主題搜尋結果',
    // 产品名译中文（用户定）：Marketplace → 市集
    marketplace: '市集搜尋結果',
  }
  const SORT_OPTIONS: Readonly<Record<string, string>> = {
    'Best match': '最相符',
    'Most stars': '最多星號',
    'Fewest stars': '最少星號',
    'Most forks': '最多分叉',
    'Fewest forks': '最少分叉',
    'Recently updated': '最近更新',
    'Least recently updated': '最久未更新',
    'Most commented': '最多留言',
    'Least commented': '最少留言',
    Newest: '最新',
    Oldest: '最舊',
    'Highest score': '最高分數',
    'Lowest score': '最低分數',
    'Most downloads': '最多下載次數',
    'Fewest downloads': '最少下載次數',
    'Most followers': '最多追蹤者',
    'Fewest followers': '最少追蹤者',
    'Most recently joined': '最近加入',
    'Least recently joined': '最早加入',
    'Most repositories': '最多儲存庫',
    'Fewest repositories': '最少儲存庫',
    'Recently committed': '最近提交',
    'Least recently committed': '最早提交',
    'Recently authored': '最近撰寫',
    'Least recently authored': '最早撰寫',
  }
  const CHECK_STATES: Readonly<Record<string, string>> = {
    successful: '成功',
    failing: '失敗',
    failed: '失敗',
    skipped: '已略過',
    pending: '擱置中',
    queued: '已排入佇列',
    'in progress': '進行中',
    cancelled: '已取消',
    canceled: '已取消',
    neutral: '中性',
    expected: '等待回報',
    errored: '發生錯誤',
    'timed out': '已逾時',
    'action required': '需要採取動作',
    stale: '過時',
    'startup failure': '啟動失敗',
  }
  const CHECK_SEPARATOR_RE = /,? and |, /
  function checkSummary(list: string): string {
    const parts = list.split(CHECK_SEPARATOR_RE).map((part, index) => {
      const space = part.indexOf(' ')
      const state = part.slice(space + 1)
      return `${part.slice(0, space)} 項${index === 0 ? '檢查' : ''}${CHECK_STATES[state] ?? state}`
    })
    return parts.join(list.includes(',') ? '、' : '和 ')
  }
  const PACKAGE_TYPES: Readonly<Record<string, string>> = {
    container: '容器類型',
    docker: 'Docker 類型',
    npm: 'npm 類型',
    maven: 'Maven 類型',
    nuget: 'NuGet 類型',
    rubygems: 'RubyGems 類型',
    gradle: 'Gradle 類型',
  }
  function countLabel(count: string, kind: string): string {
    return `${count} ${kind.startsWith('file') ? '個檔案' : '項結果'}`
  }
  const SIGNATURE_STATES: Readonly<Record<string, string>> = {
    verified: '已驗證',
    unverified: '未驗證',
    'partially verified': '部分驗證',
  }
  const fns: readonly ReplacerFn[] = [
    (_, type, query) => `${RESULT_HEADINGS[type] ?? type} · ${query}`,
    (_, count, kind) => countLabel(count, kind),
    (_, count, kind) => `超過 ${countLabel(count, kind)}`,
    (_, amount, unit) => `（${amount} ${unit === 'ms' ? '毫秒' : '秒'}）`,
    (_, option) => `排序依據：${SORT_OPTIONS[option] ?? option}`,
    (_, year: string, month: string, day: string) =>
      formatDate(year ? Number(year) : undefined, Number(month), Number(day)),
    (_, list) => checkSummary(list),
    (_, state, hash) => `${SIGNATURE_STATES[state] ?? state}：${hash}`,
    (_, type) => PACKAGE_TYPES[type] ?? type,
  ]
  return { fns }
})()
const m140 = /* @__PURE__ */ (() => {
  const EMPTY_HEADINGS: Readonly<Record<string, string>> = {
    code: '沒有與搜尋相符的程式碼',
    repositories: '沒有與搜尋相符的儲存庫',
    issues: '沒有與搜尋相符的議題',
    'pull requests': '沒有與搜尋相符的拉取請求',
    discussions: '沒有與搜尋相符的討論',
    users: '沒有與搜尋相符的使用者',
    commits: '沒有與搜尋相符的提交',
    packages: '沒有與搜尋相符的套件',
    wikis: '沒有與搜尋相符的 Wiki',
    topics: '沒有與搜尋相符的主題',
    // 产品名译中文（用户定）：Marketplace → 市集；结果含应用程序与动作，统称「項目」
    marketplace: '沒有與搜尋相符的市集項目',
  }
  const FOUND_KINDS: Readonly<Record<string, string>> = {
    'code result': '程式碼結果',
    'code results': '程式碼結果',
    repository: '儲存庫',
    repositories: '儲存庫',
    issue: '議題',
    issues: '議題',
    'pull request': '拉取請求',
    'pull requests': '拉取請求',
    discussion: '討論',
    discussions: '討論',
    user: '使用者',
    users: '使用者',
    commit: '提交',
    commits: '提交',
    package: '套件',
    packages: '套件',
    wiki: 'Wiki',
    wikis: 'Wiki',
    topic: '主題',
    topics: '主題',
  }
  const FOUND_MEASURES: Readonly<Record<string, string>> = {
    'code result': '項',
    'code results': '項',
    user: '位',
    users: '位',
  }
  function measure(kind: string): string {
    return FOUND_MEASURES[kind] ?? '個'
  }
  function foundCount(count: string, kind: string): string {
    return joinCjk(`${count} ${measure(kind)}`, FOUND_KINDS[kind] ?? kind)
  }
  const fns: readonly ReplacerFn[] = [
    (_, type) => EMPTY_HEADINGS[type] ?? type,
    (_, count, kind) =>
      `${joinCjk(`不過找到了 ${count} ${measure(kind)}與搜尋查詢相符的`, FOUND_KINDS[kind] ?? kind)}。也可嘗試以下提示。`,
    (_, count, kind) => foundCount(count, kind),
  ]
  return { fns }
})()
const m141 = /* @__PURE__ */ (() => {
  const ADVISORY_STATE: Readonly<Record<string, string>> = {
    Draft: '草稿',
    Triage: '待分類',
    Published: '已發布',
    Closed: '已關閉',
  }
  const LIST_STATE: Readonly<Record<string, string>> = {
    published: '已發布的安全性公告',
    draft: '安全性公告草稿',
    closed: '已關閉的安全性公告',
    triage: '待分類的安全性公告',
  }
  const SEVERITY_FILTER: Readonly<Record<string, string>> = {
    'All severities': '所有嚴重性',
    Low: '低',
    Moderate: '中',
    High: '高',
    Critical: '重大',
  }
  const SORT: Readonly<Record<string, string>> = {
    Newest: '最新',
    Oldest: '最舊',
    'Recently updated': '最近更新',
    'Least recently updated': '最久未更新',
  }
  function joinNames(names: string): string {
    return names
      .replace(/,? and /, ' 和 ')
      .split(', ')
      .join('、')
  }
  const fns: readonly ReplacerFn[] = [
    (_, count, state) => `${count} 則${ADVISORY_STATE[state]}`,
    (_, state, period) => `沒有${LIST_STATE[state]}${period ? '。' : ''}`,
    (_, level) => `依嚴重性篩選 - ${SEVERITY_FILTER[level]}`,
    (_, sort) => `排序依據 - ${SORT[sort]}`,
    (_, names) => `致謝 ${joinNames(names)}`,
    (_, date, period) => `${joinCjk('此公告已於', translateTime(date))}撤回${period ? '。' : ''}`,
  ]
  return { fns }
})()
const m142 = /* @__PURE__ */ (() => {
  const ENTITY: Readonly<Record<string, string>> = {
    alert: '警示',
    alerts: '警示',
    finding: '發現項目',
    findings: '發現項目',
  }
  const REASON: Readonly<Record<string, string>> = {
    'not valid': '無效',
    'not in production code': '不在正式環境程式碼中',
    'not relevant': '不相關',
    'mitigated by a compensating control': '已由補償性控制措施緩解',
  }
  const RESOLUTION: Readonly<Record<string, string>> = {
    'false positive': '誤報',
    'used in tests': '用於測試',
    "won't fix": '不予修正',
    'won’t fix': '不予修正',
    mitigated: '已緩解',
    'a fix has already been started': '已開始修正',
    'no bandwidth to fix this': '無暇修正',
    'risk is tolerable to this project': '此專案可容忍此風險',
    'this alert is inaccurate or incorrect': '此警示不準確或有誤',
    'vulnerable code is not actually used': '未實際使用有漏洞的程式碼',
    'tolerable risk': '風險可容忍',
    inaccurate: '不準確',
    'not used': '未使用',
    'fix started': '已開始修正',
    'no bandwidth': '無暇修正',
  }
  const SEVERITY_LABEL: Readonly<Record<string, string>> = {
    critical: '重大',
    high: '高',
    medium: '中',
    moderate: '中',
    low: '低',
    error: '錯誤',
    warning: '警告',
    note: '附註',
    unknown: '未知',
  }
  function resolution(text: string): string {
    return RESOLUTION[text.toLowerCase()] ?? text
  }
  const fns: readonly ReplacerFn[] = [
    (_, entity) => `解除${ENTITY[entity]}`,
    (_, which, entity) => `選擇解除${which === 'this' ? '此' : '這些'}${ENTITY[entity]}的原因。`,
    (_, entity) => `請求解除${ENTITY[entity]}`,
    (_, one, many) => `${one ? '此' : '這些'}${ENTITY[one || many]}需經核准才能解除。請求會傳送給所有核准者。`,
    (_, which, entity, reason) => `${which === 'This' ? '此' : '這些'}${ENTITY[entity]}${REASON[reason]}`,
    (_, quote, level, period) => {
      const label = SEVERITY_LABEL[level]
      return `篩選嚴重性為${quote ? `「${label}」` : label}的警示${period ? '。' : ''}`
    },
    (_, reason) => `已請求以${resolution(reason)}為由解除`,
    (_, reason) => `請求以${resolution(reason)}為由解除此警示`,
  ]
  return { fns }
})()
const m143 = /* @__PURE__ */ (() => {
  const SCAN_NAME: Readonly<Record<string, string>> = {
    'standard scan': '標準掃描',
    'deep scan': '深度掃描',
  }
  const fns: readonly ReplacerFn[] = [
    (_, atLeast: string | undefined, count: string) =>
      count === 'more' ? '+ 更多分支（未顯示）' : `+ ${atLeast ? '至少 ' : ''}${count} 個分支（未顯示）`,
    (_, isNew: string | undefined) => `將自動修正提交到${isNew ? '新' : ''}分支`,
    (_, scan: string) =>
      `沒有可用的 AI 點數來啟動${SCAN_NAME[scan]}。可能是已超出預算或儲存庫擁有者尚未設定依用量計費。`,
    (_, scan: string) => `啟動${SCAN_NAME[scan]}前，必須在以下設定中選擇「使用量計費帳號」`,
  ]
  return { fns }
})()
const m144 = /* @__PURE__ */ (() => {
  const METRIC: Readonly<Record<string, string>> = {
    'Attack Vector': '攻擊向量',
    'Attack Complexity': '攻擊複雜度',
    'Attack Requirements': '攻擊要求',
    'Privileges Required': '所需權限',
    'User Interaction': '使用者互動',
    Scope: '範圍',
    Confidentiality: '機密性',
    Integrity: '完整性',
    Availability: '可用性',
  }
  const VALUE: Readonly<Record<string, string>> = {
    Network: '網路',
    Adjacent: '相鄰',
    Local: '本機',
    Physical: '實體',
    Low: '低',
    High: '高',
    None: '無',
    Required: '需要',
    Unchanged: '未變更',
    Changed: '已變更',
    Present: '存在',
    Passive: '被動',
    Active: '主動',
  }
  const fns: readonly ReplacerFn[] = [
    (_, metric: string, value: string) => `${METRIC[metric]} - ${VALUE[value]}`,
    (_, metric: string, abbr: string, value: string, letter: string) =>
      `${METRIC[metric]} (${abbr}) - ${VALUE[value]} (${letter})`,
    (_, metric: string, abbr: string) => `${METRIC[metric]} (${abbr})`,
    (_, value: string, letter: string) => `${VALUE[value]} (${letter})`,
  ]
  return { fns }
})()
const m145 = /* @__PURE__ */ (() => {
  const LIST_ACTION: Readonly<Record<string, string>> = {
    opened: '建立於',
    fixed: '修正於',
    dismissed: '解除於',
    'auto-dismissed': '自動解除於',
    closed: '關閉於',
    reopened: '重新開啟於',
  }
  const REACHABILITY: Readonly<Record<string, string>> = {
    Reachable: '可達',
    'Potentially reachable': '可能可達',
    Unreachable: '不可達',
    Unavailable: '無法取得',
  }
  const fns: readonly ReplacerFn[] = [
    (_, number, action) => `#${number} ${LIST_ACTION[action]}`,
    (_, title) => `篩選可達性為${REACHABILITY[title]}的警示`,
  ]
  return { fns }
})()
const m146 = /* @__PURE__ */ (() => {
  const SEVERITY: Readonly<Record<string, string>> = {
    critical: '重大',
    high: '高',
    moderate: '中',
    medium: '中',
    low: '低',
    unknown: '未知',
    error: '錯誤',
    warning: '警告',
    note: '附註',
  }
  const SEVERITY_LEVEL: Readonly<Record<string, string>> = {
    critical: '重大嚴重性',
    high: '高嚴重性',
    moderate: '中嚴重性',
    medium: '中嚴重性',
    low: '低嚴重性',
    unknown: '未知嚴重性',
  }
  const fns: readonly ReplacerFn[] = [
    (_, level) => `嚴重性：${SEVERITY[level.toLowerCase()]}`,
    (_, level) => SEVERITY_LEVEL[level.toLowerCase()] ?? level,
  ]
  return { fns }
})()
const m147 = /* @__PURE__ */ (() => {
  const CLOSE_REASON: Readonly<Record<string, string>> = {
    revoked: '已撤銷',
    'false positive': '誤報',
    'used in tests': '用於測試',
    "won't fix": '不予修正',
    'won’t fix': '不予修正',
  }
  const fns: readonly ReplacerFn[] = [(_, reason) => `已關閉並標示為${CLOSE_REASON[reason.toLowerCase()]}`]
  return { fns }
})()
const m148 = /* @__PURE__ */ (() => {
  function joinNames(list: string): string {
    const names = list.split(/,? or |, /)
    if (names.length < 2) return list
    return `${names.slice(0, -1).join('、')} 或 ${names[names.length - 1]}`
  }
  const fns: readonly ReplacerFn[] = [
    (_, name: string, list: string) => `使用者名稱 ${name} 無法使用。${joinNames(list)} 可供使用。`,
    (_, dot: string) => `使用者名稱只能包含英數字元或單一連字號，且不能以連字號開頭或結尾${dot ? '。' : ''}`,
  ]
  return { fns }
})()
const m149 = /* @__PURE__ */ (() => {
  const DATE_RANGE_RE = new RegExp(`^(${DATE_SOURCE}) - (${DATE_SOURCE})$`)
  const TIMEFRAMES: Readonly<Record<string, string>> = {
    Today: '今天',
    'Current month': '本月',
    'Last month': '上個月',
    'This year': '今年',
    'Last year': '去年',
    Custom: '自訂',
    'Custom range': '自訂範圍',
  }
  const GROUPS: Readonly<Record<string, string>> = {
    None: '無',
    Product: '產品',
    Products: '產品',
    SKU: 'SKU',
    SKUs: 'SKU',
    Repository: '儲存庫',
    Repositories: '儲存庫',
    Model: '模型',
    Models: '模型',
    Organization: '組織',
    Organizations: '組織',
    User: '使用者',
    Users: '使用者',
    'Cost center': '成本中心',
    'Cost centers': '成本中心',
  }
  function groupName(group: string): string | undefined {
    const lower = group.toLowerCase()
    const key = Object.keys(GROUPS).find((name) => name.toLowerCase() === lower)
    return key === undefined ? undefined : GROUPS[key]
  }
  function groupedBy(group: string): string {
    return joinCjk(joinCjk('依', groupName(group) ?? group), '分組')
  }
  const USAGE_PRODUCTS: Readonly<Record<string, string>> = {
    'Metered usage': '計量使用量',
    'AI usage': 'AI 使用量',
    'Actions usage': '動作使用量',
    'Copilot usage': 'Copilot 使用量',
    'Codespaces usage': '程式碼空間使用量',
    'Git_lfs usage': 'Git LFS 使用量',
    'Git LFS usage': 'Git LFS 使用量',
    'Packages usage': '套件使用量',
    'Models usage': '模型使用量',
    'Spark usage': 'Spark 使用量',
    'Advanced Security usage': '進階安全性使用量',
    'Premium request usage': '進階請求使用量',
    'Premium requests usage': '進階請求使用量',
  }
  const USAGE_PRODUCT_SOURCE = Object.keys(USAGE_PRODUCTS).join('|')
  const GROUP_SOURCE =
    '(?:[Pp]roducts?|SKUs?|skus?|[Rr]epositor(?:y|ies)|[Mm]odels?|[Oo]rganizations?|[Uu]sers?|[Cc]ost centers?)'
  const USAGE_TITLE_RE = new RegExp(`^(${USAGE_PRODUCT_SOURCE}) grouped by (${GROUP_SOURCE})$`)
  function usageTitle(title: string): string {
    const grouped = USAGE_TITLE_RE.exec(title)
    if (grouped) return joinCjk(`${groupedBy(grouped[2]!)}的`, USAGE_PRODUCTS[grouped[1]!] ?? grouped[1]!)
    return lookup(USAGE_PRODUCTS, title) ?? title
  }
  function lookup(record: Readonly<Record<string, string>>, key: string): string | undefined {
    return Object.hasOwn(record, key) ? record[key] : undefined
  }
  const CHART_TYPES: Readonly<Record<string, string>> = {
    Line: '折線圖',
    Spline: '曲線圖',
    Area: '區域圖',
    Bar: '橫條圖',
    Column: '直條圖',
    Pie: '圓形圖',
  }
  const AXIS_NAMES: Readonly<Record<string, string>> = {
    Time: '時間',
    Date: '日期',
    Billing: '計費金額',
    Usage: '使用量',
    Amount: '金額',
  }
  const BUDGET_SCOPES: Readonly<Record<string, string>> = {
    Account: '帳號',
    Organization: '組織',
    Enterprise: '企業',
    Repository: '儲存庫',
    'Cost center': '成本中心',
  }
  const BUDGET_NAMES: Readonly<Record<string, string>> = {
    'All AI Credit SKUs': '所有 AI 點數 SKU',
    'All Premium Request SKUs': '所有進階請求 SKU',
    Actions: '動作',
    Codespaces: '程式碼空間',
    Packages: '套件',
    Models: '模型',
    'Advanced Security': '進階安全性',
    'Shared Storage': '共用儲存空間',
  }
  function joinAll(...parts: readonly string[]): string {
    return parts.reduce((left, right) => joinCjk(left, right), '')
  }
  function periodName(period: string): string {
    const preset = lookup(TIMEFRAMES, period)
    if (preset !== undefined) return preset
    const range = DATE_RANGE_RE.exec(period)
    return range ? `${translateTime(range[1]!)} - ${translateTime(range[2]!)}` : translateTime(period)
  }
  const ORDINALS: Readonly<Record<string, string>> = { two: '兩', three: '三', four: '四', five: '五' }
  const INCLUDED_ITEMS: Readonly<Record<string, string>> = {
    'Actions storage': '動作儲存空間',
    'Git LFS bandwidth': 'Git LFS 頻寬',
    'Git LFS storage': 'Git LFS 儲存空間',
    'Packages data transfer': '套件資料傳輸',
    'Packages storage': '套件儲存空間',
    'Codespaces storage': '程式碼空間的儲存空間',
  }
  const PERIODS: Readonly<Record<string, string>> = {
    today: '今天',
    'this month': '本月',
    'last month': '上個月',
    'this year': '今年',
    'last year': '去年',
  }
  const fns: readonly ReplacerFn[] = [
    (_, kind: string, start: string, end: string, dot: string) =>
      `${joinCjk(
        `${translateTime(start)} - ${translateTime(end)}`,
        kind === 'Gross metered usage' ? '的計量使用量總額' : '期間包含的使用量折扣',
      )}${dot ? '。' : ''}`,
    (_, start: string, end: string, days: string) =>
      `${joinCjk(`${translateTime(start)} - ${translateTime(end)}`, '的目前使用量')}。每月配額將在 ${days} 天後重設。`,
    (_, days: string, date: string) => joinAll(`${days} 天後於`, translateTime(date), '重設'),
    (_, days: string, dot: string) => `包含的使用量上限將在 ${days} 天後重設${dot ? '。' : ''}`,
    (_, tilde: string, amount: string, star: string) => `折抵${tilde ? '約' : ''} ${amount}${star}`,
    (_, amount: string, item: string) => `包含 ${amount} GB ${INCLUDED_ITEMS[item] ?? item}`,
    (_, count: string, dot: string) => `費用依 ${count} 個額外進階請求計算${dot ? '。' : ''}`,
    (_, count: string, dot: string) => `費用依 ${count} 個額外權杖單位計算${dot ? '。' : ''}`,
    (_, period: string, year: string) => `時間範圍：${TIMEFRAMES[period] ?? period}${year ? ` (${year})` : ''}`,
    (_, period: string, year: string) => `${TIMEFRAMES[period] ?? period} (${year})`,
    (_, by: string, group: string) => `${by ? '分組依據' : '分組'}：${groupName(group) ?? group}`,
    (_, product: string, group: string) => usageTitle(`${product} grouped by ${group}`),
    (_, count: string, period: string) => `${PERIODS[period] ?? period}前${ORDINALS[count] ?? count}名的儲存庫`,
    (_, date: string) => `${translateTime(date)}（所有時間皆為 UTC）`,
    (_, start: string, end: string | undefined, dot: string) =>
      `${joinCjk(periodName(end ? `${start} - ${end}` : start), '的使用量')}${dot ? '。' : ''}`,
    (_, start: string, end: string) =>
      `${joinCjk(periodName(`${start} - ${end}`), '的使用量')}。對於依授權計費的產品，單價為按比例分攤的月費。`,
    (_, start: string, end: string) => `${translateTime(start)} - ${translateTime(end)}`,
    (_, date: string) => joinCjk('計費轉換前的計量使用量，截至', translateTime(date)),
    (_, title: string, period: string, count: string) =>
      `${joinAll(usageTitle(title), '圖表顯示', periodName(period), '的資料')}。找到 ${count} 個資料點。`,
    (_, title: string) => `${usageTitle(title)}。互動式圖表。`,
    (_, type: string, count: string) => `包含 ${count} 個資料點的${CHART_TYPES[type] ?? type}。`,
    (_, count: string, axis: string, name: string, from: string, to: string) =>
      `${joinAll(`圖表有 ${count} 條顯示`, lookup(AXIS_NAMES, name) ?? name, '的')} ${axis} 軸。資料範圍為 ${from} 至 ${to}。`,
    (_, budget: string, scope: string, name: string) =>
      joinAll('查看', BUDGET_SCOPES[scope] ?? scope, name, '的', lookup(BUDGET_NAMES, budget) ?? budget, '預算的選項'),
  ]
  return { fns }
})()
const m150 = /* @__PURE__ */ (() => {
  const ADD_EMAIL_ERRORS: ReadonlyMap<string, string> = new Map([
    ['email is already in use', '電子郵件已被使用'],
    ['Email is already in use', '電子郵件已被使用'],
    ['email is invalid', '電子郵件無效'],
    ['Email is invalid', '電子郵件無效'],
  ])
  const fns: readonly ReplacerFn[] = [
    (_, email: string, dot: string) =>
      `可用來登入帳號的電子郵件。你的電子郵件不會作為網頁上編輯和合併等 Git 操作的「寄件者」地址。所有網頁上的 Git 操作都會連結到 ${email}${dot ? '。' : ''}`,
    (_, email: string, reason: string) => `新增 ${email} 時發生錯誤：${ADD_EMAIL_ERRORS.get(reason) ?? reason}`,
  ]
  return { fns }
})()
const m151 = /* @__PURE__ */ (() => {
  const CHANNELS: Readonly<Record<string, string>> = {
    'on GitHub': 'GitHub',
    'On GitHub': 'GitHub',
    Email: '電子郵件',
    CLI: 'CLI',
  }
  const EMAIL_EVENTS: Readonly<Record<string, string>> = {
    Reviews: '審查',
    Pushes: '推送',
    Comments: '留言',
    'My own updates': '我自己的更新',
  }
  function joinItems(list: string, names: Readonly<Record<string, string>>): string {
    return list
      .split(', ')
      .map((item) => names[item] ?? item)
      .join('、')
  }
  const fns: readonly ReplacerFn[] = [
    (_, list: string) => joinItems(list, CHANNELS),
    (_, list: string) => `${joinItems(list, CHANNELS)}（僅限失敗的工作流程）`,
    (_, list: string) => joinItems(list, EMAIL_EVENTS),
  ]
  return { fns }
})()
const m152 = /* @__PURE__ */ (() => {
  const QUALIFIERS: Readonly<Record<string, string>> = { about: '約 ', almost: '將近 ', over: '超過 ' }
  const UNITS: Readonly<Record<string, string>> = { day: '天', month: '個月', year: '年' }
  const DISCOUNT_ERRORS: ReadonlyMap<string, string> = new Map([
    ['School email must be verified on your GitHub account', '學校電子郵件必須在你的 GitHub 帳號中完成驗證'],
  ])
  const PLAN_NAMES: Readonly<Record<string, string>> = {
    'GitHub Free': 'GitHub 免費版',
    'GitHub Pro': 'GitHub 專業版',
    'GitHub Team': 'GitHub 團隊版',
    'GitHub Enterprise': 'GitHub 企業版',
    'Copilot Free': 'Copilot 免費版',
    'Copilot Pro': 'Copilot 專業版',
    'Copilot Pro+': 'Copilot 專業增強版',
    'Copilot Business': 'Copilot 商務版',
    'Copilot Enterprise': 'Copilot 企業版',
    'Copilot Student': 'Copilot 學生版',
  }
  function planName(name: string): string {
    return Object.hasOwn(PLAN_NAMES, name) ? PLAN_NAMES[name]! : name
  }
  const fns: readonly ReplacerFn[] = [
    (_, name: string, date: string) =>
      joinCjk(joinCjk(joinCjk('你已取消訂閱', planName(name)), '。此方案變更將於'), translateTime(date)) + '生效。',
    (_, amount: string, date: string, dot: string) =>
      `${joinCjk(translateTime(date), '前每月折抵')} ${amount}${dot ? '。' : ''}`,
    (_, date: string, dot: string) => `${joinCjk('至', translateTime(date))}${dot ? '。' : ''}`,
    (_, amount: string, unit: string) => `· 剩餘 ${amount} ${UNITS[unit] ?? unit}`,
    (_, time: string) => joinCjk(translateTime(time), '送出'),
    (_, qualifier: string, amount: string, unit: string) =>
      `${QUALIFIERS[qualifier] ?? ''}${amount} ${UNITS[unit] ?? unit}後到期`,
    (_, name: string) => joinCjk('取消', planName(name)),
    (_, reason: string) =>
      `建立折扣申請時發生錯誤。錯誤：無法建立折扣申請。折扣申請錯誤：${DISCOUNT_ERRORS.get(reason) ?? reason}`,
  ]
  return { fns }
})()
const m153 = /* @__PURE__ */ (() => {
  function usedTime(time: string): string {
    return time === 'never' ? '從未使用' : joinCjk('上次使用於', translateTime(time))
  }
  const METHOD_ACTIONS: Readonly<Record<string, string>> = {
    Add: '新增',
    Edit: '編輯',
    Show: '顯示',
    Hide: '隱藏',
    View: '查看',
  }
  const METHODS: Readonly<Record<string, string>> = {
    'Authenticator app': '驗證器應用程式',
    'SMS/Text message': '簡訊',
    'Security keys': '安全金鑰',
    // 产品名按用户规定译成中文：GitHub Mobile → GitHub 行動版
    'GitHub Mobile': 'GitHub 行動版',
    'Recovery codes': '復原碼',
  }
  function methodAction(action: string, method: string): string {
    return joinCjk(METHOD_ACTIONS[action] ?? action, METHODS[method] ?? method)
  }
  const PASSWORD_PARTS: readonly (readonly [RegExp, string])[] = [
    [/^is too short \(minimum is (\d+) characters\)$/, '太短（至少 $1 個字元）'],
    [/^is too long \(maximum is (\d+) characters\)$/, '太長（最多 $1 個字元）'],
    [/^needs at least (?:1|one) number$/, '至少需要 1 個數字'],
    [/^needs at least (?:1|one) lowercase letter$/, '至少需要 1 個小寫字母'],
    [/^cannot include your login$/, '不能包含你的登入名稱'],
    [/^is in a list of passwords commonly used on other websites$/, '列於其他網站的常用密碼清單中'],
    [/^can['’]t be blank$/, '不能為空白'],
    [/^is invalid$/, '無效'],
  ]
  function passwordProblems(list: string): string {
    const parts = list.split(/,? and |, /).map((part) => {
      const rule = PASSWORD_PARTS.find(([pattern]) => pattern.test(part))
      return rule ? part.replace(rule[0], rule[1]) : part
    })
    if (parts.length < 3) return parts.join('且')
    return `${parts.slice(0, -1).join('，')}，且${parts[parts.length - 1]}`
  }
  const fns: readonly ReplacerFn[] = [
    (_, added: string, used: string) => `${joinCjk('新增於', translateTime(added))} | ${usedTime(used)}`,
    (_, list: string, dot: string) => `密碼${passwordProblems(list)}${dot ? '。' : ''}`,
    (_, date: string) =>
      joinCjk(
        joinCjk('由於你在 GitHub 上的貢獻，你的帳號將自', translateTime(date)),
        '起必須啟用雙重驗證。感謝你協助維護生態系統的安全！',
      ),
    (_, date: string) =>
      joinCjk(
        joinCjk(
          '啟用雙重驗證作為額外的安全措施。根據你在 GitHub 上的活動，你也在此要求範圍內。你必須在',
          translateTime(date),
        ),
        '之前為帳號重新啟用雙重驗證，否則你的帳號將在當天受到限制。',
      ),
    (_, action: string, method: string) => methodAction(action, method),
  ]
  return { fns }
})()
const m154 = /* @__PURE__ */ (() => {
  const regionText = lazyTableLookup(0)
  function regionName(location: string): string {
    return regionText(location) ?? ` ${location} `
  }
  const CLIENT_NAMES: Readonly<Record<string, string>> = {
    'GitHub Desktop': 'GitHub 桌面版',
    'GitHub Mobile': 'GitHub 行動版',
  }
  const fns: readonly ReplacerFn[] = [
    (_, time: string) => joinCjk('上次存取於', translateTime(time)),
    (_, time: string) => joinCjk('註冊於', translateTime(time)),
    (_, time: string) => joinCjk('上次身分驗證於', translateTime(time)),
    (_, location: string, time: string) =>
      joinCjk(joinCjk(`查看來自${regionName(location)}且上次存取於`, translateTime(time)), '的工作階段詳細資料'),
    (_, browser: string, browserVersion: string, os: string, osVersion: string) =>
      `${os}${osVersion} 上的 ${CLIENT_NAMES[browser] ?? browser}${browserVersion}`,
  ]
  return { fns }
})()
const m155 = /* @__PURE__ */ (() => {
  const TIME_ZONES: Readonly<Record<string, string>> = {
    'International Date Line West': '國際換日線以西',
    'Midway Island': '中途島',
    'American Samoa': '美屬薩摩亞',
    Hawaii: '夏威夷州',
    Alaska: '阿拉斯加州',
    'Pacific Time (US & Canada)': '太平洋時間（美國和加拿大）',
    Tijuana: '提華納',
    'Mountain Time (US & Canada)': '山區時間（美國和加拿大）',
    Arizona: '亞利桑那州',
    Chihuahua: '奇華華',
    Mazatlan: '馬薩特蘭',
    'Central Time (US & Canada)': '中部時間（美國和加拿大）',
    Saskatchewan: '薩克其萬省',
    Guadalajara: '瓜達拉哈拉',
    'Mexico City': '墨西哥市',
    Monterrey: '蒙特瑞',
    // CLDR 繁中作「中美」，易读成中国与美国，取「中美洲」
    'Central America': '中美洲',
    'Eastern Time (US & Canada)': '東部時間（美國和加拿大）',
    'Indiana (East)': '印第安納州（東部）',
    Bogota: '波哥大',
    Lima: '利馬',
    Quito: '基多',
    'Atlantic Time (Canada)': '大西洋時間（加拿大）',
    Caracas: '卡拉卡斯',
    'La Paz': '拉巴斯',
    Santiago: '聖地牙哥',
    Newfoundland: '紐芬蘭',
    Asuncion: '亞松森',
    Brasilia: '巴西利亞',
    'Buenos Aires': '布宜諾斯艾利斯',
    Montevideo: '蒙特維多',
    Georgetown: '喬治城',
    'Puerto Rico': '波多黎各',
    Greenland: '格陵蘭',
    'Mid-Atlantic': '中大西洋',
    Azores: '亞速爾群島',
    'Cape Verde Is.': '維德角群島',
    Dublin: '都柏林',
    Edinburgh: '愛丁堡',
    Lisbon: '里斯本',
    London: '倫敦',
    Casablanca: '卡薩布蘭卡',
    Monrovia: '蒙羅維亞',
    UTC: 'UTC',
    Belgrade: '貝爾格勒',
    Bratislava: '布拉提斯拉瓦',
    Budapest: '布達佩斯',
    Ljubljana: '盧比安納',
    Prague: '布拉格',
    Sarajevo: '塞拉耶佛',
    Skopje: '史高比耶',
    Warsaw: '華沙',
    Zagreb: '札格瑞布',
    Brussels: '布魯塞爾',
    Copenhagen: '哥本哈根',
    Madrid: '馬德里',
    Paris: '巴黎',
    Amsterdam: '阿姆斯特丹',
    Berlin: '柏林',
    Bern: '伯恩',
    Zurich: '蘇黎世',
    Rome: '羅馬',
    Stockholm: '斯德哥爾摩',
    Vienna: '維也納',
    'West Central Africa': '中非西部',
    Bucharest: '布加勒斯特',
    Cairo: '開羅',
    Helsinki: '赫爾辛基',
    Kyiv: '基輔',
    // 旧版名称
    Kiev: '基輔',
    Riga: '里加',
    Sofia: '索菲亞',
    Tallinn: '塔林',
    Vilnius: '維爾紐斯',
    Athens: '雅典',
    Istanbul: '伊斯坦堡',
    Minsk: '明斯克',
    Jerusalem: '耶路撒冷',
    Harare: '哈拉雷',
    Pretoria: '普勒托利亞',
    Kaliningrad: '加里寧格勒',
    Moscow: '莫斯科',
    'St. Petersburg': '聖彼得堡',
    Volgograd: '伏爾加格勒',
    Samara: '沙馬拉',
    Kuwait: '科威特',
    Riyadh: '利雅德',
    Nairobi: '奈洛比',
    Baghdad: '巴格達',
    Tehran: '德黑蘭',
    'Abu Dhabi': '阿布達比',
    Muscat: '馬斯開特',
    Baku: '巴庫',
    Tbilisi: '第比利斯',
    Yerevan: '葉里溫',
    Kabul: '喀布爾',
    Ekaterinburg: '葉卡捷林堡',
    Islamabad: '伊斯蘭馬巴德',
    Karachi: '喀拉蚩',
    Tashkent: '塔什干',
    Chennai: '清奈',
    Kolkata: '加爾各答',
    Mumbai: '孟買',
    'New Delhi': '新德里',
    Kathmandu: '加德滿都',
    Astana: '阿斯塔納',
    Dhaka: '達卡',
    'Sri Jayawardenepura': '斯里賈亞瓦德納普拉',
    Almaty: '阿拉木圖',
    Novosibirsk: '新西伯利亞',
    Rangoon: '仰光',
    Bangkok: '曼谷',
    Hanoi: '河內',
    Jakarta: '雅加達',
    Krasnoyarsk: '克拉斯諾亞爾斯克',
    Beijing: '北京',
    Chongqing: '重慶',
    'Hong Kong': '香港',
    Urumqi: '烏魯木齊',
    'Kuala Lumpur': '吉隆坡',
    Singapore: '新加坡',
    Taipei: '台北',
    Perth: '伯斯',
    Irkutsk: '伊爾庫次克',
    Ulaanbaatar: '烏蘭巴托',
    'Ulaan Bataar': '烏蘭巴托',
    Seoul: '首爾',
    Osaka: '大阪',
    Sapporo: '札幌',
    Tokyo: '東京',
    Yakutsk: '雅庫次克',
    Darwin: '達爾文',
    Adelaide: '阿得雷德',
    Canberra: '坎培拉',
    Melbourne: '墨爾本',
    Sydney: '雪梨',
    // CLDR 繁中（Australia/Brisbane）作「布利斯班」
    Brisbane: '布利斯班',
    Hobart: '荷巴特',
    Vladivostok: '海參崴',
    Guam: '關島',
    'Port Moresby': '莫士比港',
    Magadan: '馬加丹',
    Srednekolymsk: '中科雷姆斯克',
    'Solomon Is.': '索羅門群島',
    'New Caledonia': '新喀里多尼亞',
    Fiji: '斐濟',
    Kamchatka: '堪察加',
    'Marshall Is.': '馬紹爾群島',
    Auckland: '奧克蘭',
    Wellington: '威靈頓',
    "Nuku'alofa": '努瓜婁發',
    'Nuku’alofa': '努瓜婁發',
    'Tokelau Is.': '托克勞群島',
    'Chatham Is.': '查坦群島',
    Samoa: '薩摩亞',
  }
  const fns: readonly ReplacerFn[] = [
    (_, prefix: string, offset: string, zone: string) => `(${prefix}${offset}) ${TIME_ZONES[zone] ?? zone}`,
  ]
  return { fns }
})()
const m156 = /* @__PURE__ */ (() => {
  const { translateUsage } = m161
  const fns: readonly ReplacerFn[] = [
    (_, usage: string) => `${translateUsage(usage)} · 擁有者`,
    (_, usage: string, owner: string) => `${translateUsage(usage)} · 擁有者 ${owner}`,
    (_, time: string) => joinCjk(translateTime(time), '安裝'),
    (_, date: string, dot: string) =>
      `${joinCjk(joinCjk('你已於', translateTime(date)), '暫停此安裝')}${dot ? '。' : ''}`,
  ]
  return { fns }
})()
const m157 = /* @__PURE__ */ (() => {
  const fns: readonly ReplacerFn[] = [
    (_, time: string, user: string) => joinCjk(translateTime(time), `由 ${user} 新增`),
    (_, seconds: string, dot: string) => `耗時 ${seconds} 秒${dot ? '。' : ''}`,
  ]
  return { fns }
})()
const m158 = /* @__PURE__ */ (() => {
  const TOGGLE: Readonly<Record<string, string>> = { enable: '啟用', disable: '停用' }
  const fns: readonly ReplacerFn[] = [
    (_, action: string, owner: string) => `你即將為 ${owner} 的所有公開儲存庫${TOGGLE[action] ?? action}私下回報漏洞。`,
  ]
  return { fns }
})()
const m159 = /* @__PURE__ */ (() => {
  const fns: readonly ReplacerFn[] = [(_, count: string, dot: string) => `已選取 ${count} 個儲存庫${dot ? '。' : ''}`]
  return { fns }
})()
const m160 = /* @__PURE__ */ (() => {
  const AGENT_NAME: Readonly<Record<string, string>> = {
    'Cloud agent': '雲端代理',
    'Coding agent': '程式開發代理',
    'Copilot cloud agent': 'Copilot 雲端代理',
    'Copilot coding agent': 'Copilot 程式開發代理',
  }
  const USAGE_LABEL: Readonly<Record<string, string>> = {
    'Included credits': '包含的點數',
    'Additional usage': '額外使用量',
    'Monthly limit': '每月上限',
  }
  function agentName(name: string): string {
    return AGENT_NAME[name] ?? name
  }
  const COPILOT_PLAN: Readonly<Record<string, string>> = {
    Free: '免費版',
    Pro: '專業版',
    'Pro+': '專業增強版',
    Student: '學生版',
  }
  function copilotPlan(plan: string): string {
    return COPILOT_PLAN[plan] ?? plan
  }
  const REVIEW_EFFORT: Readonly<Record<string, string>> = { Auto: '自動', Lite: '輕量', Balanced: '平衡', Max: '最高' }
  const EFFORT_DEFAULT: Readonly<Record<string, string>> = {
    Default: '預設',
    'Organization default': '組織預設值',
    'Enterprise default': '企業預設值',
  }
  const EFFORT_LIMIT: Readonly<Record<string, string>> = {
    Organization: '組織上限',
    Enterprise: '企業上限',
    Inherited: '繼承的上限',
  }
  function reviewEffort(tier: string): string {
    return REVIEW_EFFORT[tier] ?? tier
  }
  function enterpriseOwner(name: string): string {
    return name ? `${name} 企業` : '你的企業'
  }
  const fns: readonly ReplacerFn[] = [
    (_, days: string, dot: string) =>
      `升級以取得更高上限、進階模型和 AI 審查。免費回應次數將在 ${days} 天後重設${dot ? '。' : ''}`,
    (_, plan: string) => `你的帳號已啟用 GitHub Copilot ${copilotPlan(plan)}`,
    (_, plan: string) => `Copilot ${copilotPlan(plan)}訂閱`,
    (_, label: string, percent: string) => `${USAGE_LABEL[label] ?? label}：已使用 ${percent}%`,
    (_, time: string) => joinCjk(translateTime(time), '重設'),
    (_, label: string, tier: string) => `${EFFORT_DEFAULT[label] ?? label}（${reviewEffort(tier)}）`,
    (_, source: string, tier: string) => `${EFFORT_LIMIT[source] ?? source}（${reviewEffort(tier)}）`,
    (_, tier: string) => `審查因最高審查強度限制而使用${reviewEffort(tier)}強度。`,
    (_, name: string) => joinCjk('繼承', `${enterpriseOwner(name)}設定的審查強度`),
    (_, name: string) => joinCjk('使用', `${enterpriseOwner(name)}設定的最高審查強度`),
    (_, agent: string) => {
      const name = agentName(agent)
      const choose = joinCjk(joinCjk('選擇要啟用', name), '的儲存庫。')
      return `${choose}${joinCjk(name, '只有在儲存庫已啟用且 Copilot 授權政策允許時才可使用。')}`
    },
  ]
  return { fns }
})()
const m162 = /* @__PURE__ */ (() => {
  const TOKEN_ACTION: Readonly<Record<string, string>> = {
    Created: '建立了',
    Regenerated: '重新產生了',
    Updated: '更新了',
    Revoked: '撤銷了',
  }
  const TWO_FACTOR_METHOD: Readonly<Record<string, string>> = {
    'authenticator app': '驗證器應用程式',
    SMS: '簡訊',
    'security key': '安全金鑰',
    passkey: '密碼金鑰',
    'GitHub Mobile': 'GitHub 行動版',
    'recovery code': '復原碼',
  }
  const FILTER_TARGET: Readonly<Record<string, string>> = {
    action: '動作',
    actor: '執行者',
    country: '國家/地區',
    'created date': '建立日期',
    operation: '操作類型',
    organization: '組織',
    repository: '儲存庫',
    user: '使用者',
  }
  const APP_KIND: Readonly<Record<string, string>> = { 'GitHub App': 'GitHub 應用程式', 'OAuth app': 'OAuth 應用程式' }
  const WORKFLOW_PERMISSION: Readonly<Record<string, string>> = { read: '唯讀', write: '讀寫' }
  const fns: readonly ReplacerFn[] = [
    (_, qualifier: string, target: string) => `${qualifier}: 依${FILTER_TARGET[target] ?? target}篩選`,
    (_, method: string) => joinCjk(joinCjk('已透過', TWO_FACTOR_METHOD[method] ?? method), '完成雙重驗證挑戰'),
    (_, action: string, owner: string, suffix: string, app: string, kind: string, dot: string) =>
      `${joinCjk(`${TOKEN_ACTION[action] ?? action} ${owner} 的結尾為 ${suffix} 的`, app)} ${APP_KIND[kind] ?? kind}權杖${dot ? '。' : ''}`,
    (_, level: string) => `為以下儲存庫將預設工作流程權杖權限政策設為${WORKFLOW_PERMISSION[level] ?? level}`,
    (_, value: string) => `為以下儲存庫${value === 'true' ? '允許' : '禁止'}預設工作流程權杖建立或核准 PR`,
  ]
  return { fns }
})()
const m163 = /* @__PURE__ */ (() => {
  const DURATION_UNIT: Readonly<Record<string, string>> = {
    second: '秒',
    minute: '分鐘',
    hour: '小時',
    day: '天',
    week: '週',
    month: '個月',
    year: '年',
  }
  const DURATION_QUALIFIER: Readonly<Record<string, string>> = { about: '約 ', almost: '將近 ', over: '超過 ' }
  const DURATION_RE = /^(?:(about|almost|over) )?(\d+|an?|one) (second|minute|hour|day|week|month|year)s?$/
  function translateDuration(text: string): string {
    if (text === 'less than a minute') return '不到 1 分鐘'
    const match = DURATION_RE.exec(text)
    if (!match) return text
    const amount = /^\d+$/.test(match[2]!) ? match[2]! : '1'
    const qualifier = match[1] === undefined ? '' : (DURATION_QUALIFIER[match[1]] ?? '')
    return `${qualifier}${amount} ${DURATION_UNIT[match[3]!] ?? match[3]}`
  }
  const fns: readonly ReplacerFn[] = [
    (_, remaining: string, dot: string) => `${joinCjk('已啟用剩餘', translateDuration(remaining))}${dot ? '。' : ''}`,
  ]
  return { fns }
})()
const m164 = /* @__PURE__ */ (() => {
  const PERMISSION_TITLES: Readonly<Record<string, string>> = {
    // 存储库权限
    Actions: '動作',
    Administration: '管理',
    'Agent secrets': '代理機密',
    'Agent tasks': '代理任務',
    'Agent variables': '代理變數',
    'Artifact metadata': '成品中繼資料',
    Attestations: '證明',
    Checks: '檢查',
    'Code quality': '程式碼品質',
    'Code scanning alerts': '程式碼掃描警示',
    Codespaces: '程式碼空間',
    'Codespaces lifecycle admin': '程式碼空間生命週期管理',
    'Codespaces metadata': '程式碼空間中繼資料',
    'Codespaces secrets': '程式碼空間機密',
    'Commit statuses': '提交狀態',
    Contents: '內容',
    'Copilot agent settings': 'Copilot 代理設定',
    'Custom properties': '自訂屬性',
    'Dependabot alerts': 'Dependabot 警示',
    'Dependabot secrets': 'Dependabot 機密',
    Deployments: '部署',
    Discussions: '討論',
    Environments: '環境',
    'GitHub App installation repository access': 'GitHub 應用程式安裝的儲存庫存取權',
    Issues: '議題',
    'License compliance alerts': '授權條款合規性警示',
    'Merge queues': '合併佇列',
    Metadata: '中繼資料',
    Packages: '套件',
    Pages: '頁面',
    Projects: '專案',
    'Pull requests': '拉取請求',
    'Repository creation': '儲存庫建立',
    'Repository license policy': '儲存庫授權條款政策',
    'Repository security advisories': '儲存庫安全性公告',
    'Secret scanning alert dismissal requests': '機密掃描警示解除請求',
    'Secret scanning alerts': '機密掃描警示',
    'Secret scanning push protection bypass requests': '機密掃描推送保護繞過請求',
    Secrets: '機密',
    'Single file': '單一檔案',
    Variables: '變數',
    Webhooks: 'Web 鉤子',
    Workflows: '工作流程',
    // 帐户权限
    'Block another user': '封鎖其他使用者',
    'Codespaces user secrets': '程式碼空間使用者機密',
    'Copilot Chat': 'Copilot 聊天',
    'Copilot Editor Context': 'Copilot 編輯器上下文',
    'Copilot Requests': 'Copilot 請求',
    'Email addresses': '電子郵件地址',
    Events: '事件',
    Followers: '追蹤者',
    'GPG keys': 'GPG 金鑰',
    Gists: '程式碼片段',
    'Git SSH keys': 'Git SSH 金鑰',
    'Interaction limits': '互動限制',
    'Knowledge bases': '知識庫',
    Models: '模型',
    Plan: '方案',
    'Plugin gateway connections': '外掛程式閘道連線',
    'Private repository invitations': '私人儲存庫邀請',
    Profile: '個人檔案',
    'SSH signing keys': 'SSH 簽署金鑰',
    Starring: '加星號',
    Watching: '關注',
    // 组织权限
    'API Insights': 'API 洞察',
    'Blocking users': '封鎖使用者',
    Campaigns: '活動',
    'Copilot Spaces': 'Copilot 空間',
    'Copilot content exclusion': 'Copilot 內容排除',
    'Custom organization roles': '自訂組織角色',
    'Custom properties for organizations': '組織自訂屬性',
    'Custom repository roles': '自訂儲存庫角色',
    'External custom properties for repositories': '儲存庫的外部自訂屬性',
    'GitHub Copilot Business': 'GitHub Copilot 商務版',
    'Hosted runner custom images': '代管執行器自訂映像檔',
    'Issue Fields': '議題欄位',
    'Issue Types': '議題類型',
    Members: '成員',
    'Network configurations': '網路設定',
    'Organization announcement banners': '組織公告橫幅',
    'Organization bypass requests for secret scanning': '組織機密掃描繞過請求',
    'Organization codespaces': '組織程式碼空間',
    'Organization codespaces secrets': '組織程式碼空間機密',
    'Organization codespaces settings': '組織程式碼空間設定',
    'Organization Copilot metrics': '組織 Copilot 指標',
    'Organization credentials': '組織認證資訊',
    'Organization dependabot secrets': '組織 Dependabot 機密',
    'Organization dismissal requests for code scanning': '組織程式碼掃描解除請求',
    'Organization dismissal requests for Dependabot': '組織 Dependabot 解除請求',
    'Organization innersource vulnerabilities': '組織內部開源漏洞',
    'Organization IP allow list': '組織 IP 允許清單',
    'Organization private registries': '組織私人登錄庫',
    'Organization verifiable domains': '組織可驗證網域',
    'Personal access token requests': '個人存取權杖請求',
    'Personal access tokens': '個人存取權杖',
    'Self-hosted runners': '自架執行器',
    'Team discussions': '團隊討論',
    // 企业权限
    'Copilot usage records': 'Copilot 使用量記錄',
    'Custom enterprise roles': '自訂企業角色',
    'Enterprise access restrictions': '企業存取限制',
    'Enterprise AI controls': '企業 AI 控制項',
    'Enterprise billing': '企業帳務',
    'Enterprise bypass requests': '企業繞過請求',
    'Enterprise Copilot metrics': '企業 Copilot 指標',
    'Enterprise credentials': '企業認證資訊',
    'Enterprise custom organization roles': '企業自訂組織角色',
    'Enterprise custom properties for organizations': '企業的組織自訂屬性',
    'Enterprise innersource vulnerabilities': '企業內部開源漏洞',
    'Enterprise IP allow list': '企業 IP 允許清單',
    'Enterprise license policy': '企業授權條款政策',
    'Enterprise Organization and Repository Policies': '企業組織和儲存庫政策',
    'Enterprise organization installation repositories': '企業組織安裝的儲存庫',
    'Enterprise organization installations': '企業組織安裝',
    'Enterprise organizations': '企業組織',
    'Enterprise people': '企業人員',
    'Enterprise Ruleset': '企業規則集',
    'Enterprise SCIM': '企業 SCIM',
    'Enterprise security products': '企業安全性產品',
    'Enterprise settings': '企業設定',
    'Enterprise single sign-on': '企業單一登入',
    'Enterprise teams': '企業團隊',
    'Enterprise two-factor authentication': '企業雙重驗證',
    'Enterprise verifiable domains': '企業可驗證網域',
  }
  const RESOURCE_NAMES: Readonly<Record<string, string>> = {
    actions: '動作',
    administration: '管理',
    'artifact metadata': '成品中繼資料',
    attestations: '證明',
    checks: '檢查',
    code: '程式碼',
    'code scanning alerts': '程式碼掃描警示',
    codespaces: '程式碼空間',
    'codespaces lifecycle admin': '程式碼空間生命週期管理',
    'codespaces metadata': '程式碼空間中繼資料',
    'codespaces secrets': '程式碼空間機密',
    'commit statuses': '提交狀態',
    contents: '內容',
    'custom properties': '自訂屬性',
    'dependabot alerts': 'Dependabot 警示',
    'dependabot secrets': 'Dependabot 機密',
    deployments: '部署',
    discussions: '討論',
    environments: '環境',
    issues: '議題',
    'merge queues': '合併佇列',
    metadata: '中繼資料',
    packages: '套件',
    pages: '頁面',
    projects: '專案',
    'pull requests': '拉取請求',
    'repository hooks': '儲存庫 Web 鉤子',
    'repository projects': '儲存庫專案',
    'repository advisories': '儲存庫公告',
    'repository security advisories': '儲存庫安全性公告',
    'secret scanning alerts': '機密掃描警示',
    secrets: '機密',
    'security events': '安全性事件',
    'single file': '單一檔案',
    statuses: '狀態',
    variables: '變數',
    'vulnerability alerts': '漏洞警示',
    webhooks: 'Web 鉤子',
    workflows: '工作流程',
    members: '成員',
    'organization administration': '組織管理',
    'organization hooks': '組織 Web 鉤子',
    'organization plan': '組織方案',
    'organization projects': '組織專案',
    'organization secrets': '組織機密',
    'organization self hosted runners': '組織自架執行器',
    'organization user blocking': '組織使用者封鎖',
    'team discussions': '團隊討論',
    'email addresses': '電子郵件地址',
    followers: '追蹤者',
    gists: '程式碼片段',
    'git ssh keys': 'Git SSH 金鑰',
    'gpg keys': 'GPG 金鑰',
    'interaction limits': '互動限制',
    keys: '金鑰',
    plan: '方案',
    profile: '個人檔案',
    starring: '加星號',
    watching: '關注',
    models: '模型',
    'knowledge bases': '知識庫',
    'copilot chat': 'Copilot 聊天',
    'copilot editor context': 'Copilot 編輯器上下文',
  }
  const LIST_SEPARATOR_RE = /, and |, | and /
  function translatePermissionList(list: string): string {
    const items = list.split(LIST_SEPARATOR_RE).map((item) => RESOURCE_NAMES[item] ?? item)
    if (items.length === 1) return items[0]!
    const head = items.slice(0, -1).reduce((acc, item) => joinCjk(joinCjk(acc, '、'), item))
    return joinCjk(joinCjk(head, '和'), items[items.length - 1]!)
  }
  const ACCESS_VERB: Readonly<Record<string, string>> = {
    'Read and write': '讀寫',
    Read: '讀取',
    Admin: '管理',
  }
  const ACCESS_LEVEL: Readonly<Record<string, string>> = {
    'No access': '無存取權',
    'Read-only': '唯讀',
    'Read and write': '讀寫',
    Admin: '管理員',
  }
  const EVENT_TITLES: Readonly<Record<string, string>> = {
    'Branch protection configuration': '分支保護設定',
    'Branch protection rule': '分支保護規則',
    'Check run': '檢查執行',
    'Check suite': '檢查套件',
    'Code scanning alert': '程式碼掃描警示',
    'Commit comment': '提交留言',
    Create: '建立',
    'Custom property': '自訂屬性',
    'Custom property values': '自訂屬性值',
    Delete: '刪除',
    'Dependabot alert': 'Dependabot 警示',
    'Deploy key': '部署金鑰',
    Deployment: '部署',
    'Deployment protection rule': '部署保護規則',
    'Deployment review': '部署審查',
    'Deployment status': '部署狀態',
    Discussion: '討論',
    'Discussion comment': '討論留言',
    'Dismissal request code scanning': '程式碼掃描解除請求',
    'Dismissal request dependabot': 'Dependabot 解除請求',
    'Dismissal request license compliance': '授權條款合規性解除請求',
    'Dismissal request secret scanning': '機密掃描解除請求',
    'Exemption request push ruleset': '推送規則集豁免請求',
    'Exemption request secret scanning': '機密掃描豁免請求',
    Fork: '分叉',
    Gollum: 'Gollum',
    'Installation target': '安裝目標',
    'Issue comment': '議題留言',
    'Issue dependencies': '議題相依關係',
    'Issue relates to': '議題關聯',
    Issues: '議題',
    Label: '標籤',
    Member: '成員',
    Membership: '成員身分',
    'Merge group': '合併群組',
    'Merge queue entry': '合併佇列項目',
    Meta: 'Web 鉤子本身',
    Milestone: '里程碑',
    'Org block': '組織封鎖',
    Organization: '組織',
    'Organization custom property values': '組織自訂屬性值',
    'Page build': '頁面建置',
    'Personal access token request': '個人存取權杖請求',
    Project: '專案',
    'Project card': '專案卡片',
    'Project column': '專案欄',
    'Projects v2': '專案 v2',
    'Projects v2 item': '專案 v2 項目',
    'Projects v2 status update': '專案 v2 狀態更新',
    Public: '公開',
    'Pull request': '拉取請求',
    'Pull request review': '拉取請求審查',
    'Pull request review comment': '拉取請求審查留言',
    'Pull request review thread': '拉取請求審查討論串',
    Push: '推送',
    'Registry package': '登錄庫套件',
    Release: '發行版本',
    Repository: '儲存庫',
    'Repository advisory': '儲存庫公告',
    'Repository dispatch': '儲存庫分派',
    'Repository import': '儲存庫匯入',
    'Repository ruleset': '儲存庫規則集',
    'Secret scanning alert': '機密掃描警示',
    'Secret scanning alert location': '機密掃描警示位置',
    'Secret scanning scan': '機密掃描作業',
    'Security advisory': '安全性公告',
    'Security and analysis': '安全性和分析',
    Star: '加星號',
    Status: '狀態',
    'Sub issues': '子議題',
    Team: '團隊',
    'Team add': '團隊加入',
    Watch: '關注',
    'Workflow dispatch': '工作流程分派',
    'Workflow job': '工作流程作業',
    'Workflow run': '工作流程執行',
  }
  const PERMISSION_SECTION: Readonly<Record<string, string>> = {
    repository: '儲存庫',
    organization: '組織',
    user: '帳號',
    business: '企業',
  }
  const fns: readonly ReplacerFn[] = [
    (_, level: string) => `存取權：${ACCESS_LEVEL[level] ?? level}`,
    (_, title: string) => joinCjk('移除', PERMISSION_TITLES[title] ?? title),
    (_, level: string, list: string) =>
      joinCjk(ACCESS_VERB[level.replace('Write', 'write')] ?? level, translatePermissionList(list)),
    (_, list: string) => translatePermissionList(list),
    (_, label: string, section: string, mandatory: string) =>
      `${label ? '標籤：' : ''}${PERMISSION_SECTION[section] ?? section}${mandatory ? '必選' : ''}權限數`,
    (_, title: string) => joinCjk(joinCjk('瞭解', EVENT_TITLES[title] ?? title), '事件'),
  ]
  return { fns }
})()
const m165 = /* @__PURE__ */ (() => {
  const fns: readonly ReplacerFn[] = [(_, domain: string, dot: string) => `已成功驗證 ${domain}${dot ? '。' : ''}`]
  return { fns }
})()
const m167 = /* @__PURE__ */ (() => {
  const RECIPIENT_NAMES: Readonly<Record<string, string>> = {
    'All sponsors': '所有贊助者',
    'Recurring sponsors': '定期贊助者',
    'One-time sponsors': '一次性贊助者',
    'select filter': '選擇篩選器',
  }
  function singleTierName(name: string): string {
    const match = /^(\$[\d,]+(?:\.\d{2})?) (a month|one time)$/.exec(name)
    if (!match) return RECIPIENT_NAMES[name] ?? name
    return match[2] === 'a month' ? `每月 ${match[1]}` : `一次性 ${match[1]}`
  }
  function tierName(name: string): string {
    return name.split('; ').map(singleTierName).join('；')
  }
  function translateRecipient(text: string): string {
    const match = /^(\[retired\] )?(.+?) \((\d[\d,]*) sponsors?\)$/.exec(text)
    if (!match) return tierName(text)
    const [, retired, name = '', count = ''] = match
    return `${retired ? '[已停用] ' : ''}${tierName(name)}（${count} 位）`
  }
  const fns: readonly ReplacerFn[] = [
    (_, text: string) => `篩選器：${translateRecipient(text)}`,
    (_, text: string) => joinCjk('傳送電子郵件給', translateRecipient(text)),
    (text: string) => translateRecipient(text),
  ]
  return { fns }
})()
const m168 = /* @__PURE__ */ (() => {
  const ORDERINGS: Readonly<Record<string, string>> = {
    'Most used': '最常使用',
    'Least used': '最少使用',
    'Most sponsors': '最多贊助者',
    'Fewest sponsors': '最少贊助者',
    'Newest Sponsors profile': '最新的贊助個人檔案',
    'Oldest Sponsors profile': '最舊的贊助個人檔案',
    Unknown: '未知',
  }
  function ecosystemLabel(label: string): string {
    if (label === 'All ecosystems') return '所有生態系'
    const count = /^(\d+) ecosystems?$/.exec(label)
    return count ? `${count[1]} 個生態系` : label
  }
  const fns: readonly ReplacerFn[] = [
    (_, label: string) => `生態系：${ecosystemLabel(label)}`,
    (_, label: string) => `排序依據：${ORDERINGS[label] ?? label}`,
  ]
  return { fns }
})()
const m169 = /* @__PURE__ */ (() => {
  function goalTarget(target: string): string {
    const amount = /^(\$[\d,]+(?:\.\d{2})?) per month$/.exec(target)
    if (amount) return `每月 ${amount[1]}`
    const count = /^(\d[\d,]*) monthly sponsors?$/.exec(target)
    return count ? `${count[1]} 位每月贊助者` : target
  }
  function goalProgress(percent: string, target: string): string {
    return `${joinCjk(joinCjk('已達成', goalTarget(target)), '目標的')} ${percent}%`
  }
  const PUBLIC_SPONSOR_ACHIEVEMENT = '你的個人檔案將新增 Public Sponsor 成就。'
  function customAmountReward(amount: string, frequency: string): string {
    const tier = `${frequency === 'monthly' ? '每月' : '一次性'} ${amount}`
    return `${joinCjk(`你將獲得${tier}`, '等級列出的所有回饋。')}此外，${PUBLIC_SPONSOR_ACHIEVEMENT}`
  }
  const fns: readonly ReplacerFn[] = [
    (_, percent: string, target: string) => goalProgress(percent, target),
    (_, amount: string, frequency: string) => customAmountReward(amount, frequency),
  ]
  return { fns }
})()
const m170 = /* @__PURE__ */ (() => {
  const COMPONENTS: Readonly<Record<string, string>> = {
    'Git Operations': 'Git 操作',
    Webhooks: 'Web 鉤子',
    'API Requests': 'API 請求',
    Issues: '議題',
    'Pull Requests': '拉取請求',
    Actions: '動作',
    Packages: '套件',
    Pages: '頁面',
    Codespaces: '程式碼空間',
    Copilot: 'Copilot',
    'Copilot AI Model Providers': 'Copilot AI 模型提供者',
  }
  const COMPONENT_NAMES: ReadonlyMap<string, string> = new Map(Object.entries(COMPONENTS))
  const PHONE_REGIONS: Readonly<Record<string, string>> = {
    Cocos: '科克斯群島',
    'Aland Islands': '奧蘭群島',
    'Central Africa': '中非共和國',
    Chad: '查德',
    Congo: '剛果共和國',
    'Congo, Dem Rep': '剛果民主共和國',
    Georgia: '喬治亞',
    Jordan: '約旦',
    'Korea, Republic of': '南韓',
    'Palestinian Territory': '巴勒斯坦自治區',
    'St Kitts and Nevis': '聖克里斯多福及尼維斯',
    'St Lucia': '聖露西亞',
    'St Vincent Grenadines': '聖文森及格瑞那丁',
    Turkey: '土耳其',
  }
  const regionLookup = lazyTableLookup(0)
  const PHONE_NAMES = {
    get: (k: string): string | undefined => (Object.hasOwn(PHONE_REGIONS, k) ? PHONE_REGIONS[k] : regionLookup(k)),
  }
  const INCIDENT_TITLES: Readonly<Record<string, string>> = {
    'Disruption with some GitHub services': '部分 GitHub 服務中斷',
    'Codespaces Scheduled Maintenance': '程式碼空間排定維護',
  }
  const INCIDENT_TITLE_NAMES: ReadonlyMap<string, string> = new Map(Object.entries(INCIDENT_TITLES))
  const PAGE_TITLES: ReadonlyMap<string, string> = new Map([
    ['Incident History', '事件歷史記錄'],
    ['Uptime History', '正常運作時間歷史記錄'],
  ])
  const MONTH_NAMES = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ] as const
  const MONTH_ABBRS = MONTH_NAMES.map((name) => name.slice(0, 3))
  const AGO_UNITS: ReadonlyMap<string, string> = new Map([
    ['minute', '分鐘'],
    ['hour', '小時'],
    ['day', '天'],
    ['month', '個月'],
    ['year', '年'],
  ])
  function escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  }
  function alternatives(names: Iterable<string>): string {
    return [...names]
      .sort((a, b) => b.length - a.length || a.localeCompare(b))
      .map(escapeRegExp)
      .join('|')
  }
  const COMPONENT_SOURCE = alternatives(COMPONENT_NAMES.keys())
  const LIST_SOURCE = `(?:${COMPONENT_SOURCE})(?:(?:, and |, | and )(?:${COMPONENT_SOURCE}))*`
  const LIST_SEPARATOR_RE = /, and |, | and /
  const INCIDENT_WITH_RE = new RegExp(`^Incident [Ww]ith (${LIST_SOURCE})$`)
  const DEGRADATION_WITH_RE = new RegExp(`^Degradation [Ww]ith (${LIST_SOURCE})$`)
  function joinList(items: readonly string[]): string {
    if (items.length < 2) return items[0] ?? ''
    const head = items.slice(0, -1).join('、')
    return joinCjk(joinCjk(head, '和'), items[items.length - 1]!)
  }
  function translateList(list: string, names?: ReadonlyMap<string, string>): string {
    return joinList(list.split(LIST_SEPARATOR_RE).map((name) => names?.get(name) ?? name))
  }
  function translateIncidentTitle(title: string): string | undefined {
    const fixed = INCIDENT_TITLE_NAMES.get(title)
    if (fixed !== undefined) return fixed
    const incident = INCIDENT_WITH_RE.exec(title)
    if (incident) return joinCjk(translateList(incident[1]!, COMPONENT_NAMES), '故障')
    const degradation = DEGRADATION_WITH_RE.exec(title)
    if (degradation) return joinCjk(translateList(degradation[1]!, COMPONENT_NAMES), '降級')
    return undefined
  }
  function monthLabel(abbr: string): string {
    return formatDate(undefined, MONTH_ABBRS.indexOf(abbr) + 1, undefined)
  }
  function utcSuffix(abbr: string): string {
    return isLocalZone('UTC', undefined, MONTH_ABBRS.indexOf(abbr) + 1, 15, 12, 0) ? '' : ' [UTC]'
  }
  const fns: readonly ReplacerFn[] = [
    (_, page: string) => `GitHub 狀態 - ${PAGE_TITLES.get(page) ?? translateIncidentTitle(page) ?? page}`,
    (_, list: string) => joinCjk(translateList(list, COMPONENT_NAMES), '故障'),
    (_, list: string) => joinCjk(translateList(list, COMPONENT_NAMES), '降級'),
    (_, subject: string, tense: string, list: string) =>
      `${subject === 'incident' ? '此事件' : '此次排定維護'}${tense === 'affected' ? '影響了' : '影響'}：${translateList(list, COMPONENT_NAMES)}。`,
    (_, name: string) => joinCjk(joinCjk('關於', COMPONENT_NAMES.get(name) ?? name), '的詳細資訊'),
    (_, amount: string, unit: string) => `${amount} ${unit === 'hrs' ? '小時' : '分鐘'}`,
    (_, names: string, code: string) =>
      `${names
        .split('/')
        .map((name) => PHONE_NAMES.get(name) ?? name)
        .join('/')} (+${code})`,
    (_, kind: string, list: string) =>
      joinCjk(
        joinCjk('我們正在調查有關', translateList(list, COMPONENT_NAMES)),
        `${kind === 'performance' ? '效能' : '可用性'}降低的回報`,
      ),
    (_, list: string, kind: string) =>
      joinCjk(translateList(list, COMPONENT_NAMES), `出現${kind === 'performance' ? '效能' : '可用性'}降低。`),
    (_, list: string) => joinCjk(translateList(list, COMPONENT_NAMES), '運作正常。'),
    (_, list: string) => joinCjk(joinCjk('影響', translateList(list, COMPONENT_NAMES)), '的降級問題已緩解。'),
    (_, services: string) => `我們正在調查有關以下服務問題的回報：${translateList(services, COMPONENT_NAMES)}。`,
    (_, models: string) => joinCjk(joinCjk('Copilot 產品和 IDE 中的', translateList(models)), '模型可用性降低。'),
    (_, state: string, models: string) =>
      joinCjk(
        joinCjk(`上游模型提供者的問題已${state === 'resolved' ? '解決' : '緩解'}，`, translateList(models)),
        '已在 Copilot 產品和 IDE 中恢復可用。',
      ),
    (_, month: string) => `${monthLabel(month)} {#} 日，{#}`,
    (_, month: string) => `${monthLabel(month)} {#} 日 {}${utcSuffix(month)}`,
    (_, posted: string, slots: string, month: string) =>
      `${posted ? '發布於 ' : ''}${slots} ${monthLabel(month)} {#} 日，{#} 年 {}${utcSuffix(month)}`,
    (_, lead: string, month: string) => `${lead} ${monthLabel(month)} {#} 日 {} - {}${utcSuffix(month)}`,
    (_, lead: string, start: string, end: string) =>
      `${lead} ${monthLabel(start)} {#} 日 {} - ${monthLabel(end)} {#} 日 {}${utcSuffix(end)}`,
    (_, month: string) => `${monthLabel(month)} {#} 日，{#} 年 {}-{}${utcSuffix(month)}`,
    (_, start: string, end: string) =>
      `${monthLabel(start)} {#} 日，{#} 年 {} - ${monthLabel(end)} {#} 日，{#} 年 {}${utcSuffix(end)}`,
    (_, unit: string) => `{#} ${AGO_UNITS.get(unit) ?? unit}前。`,
  ]
  return { fns }
})()
const m171 = /* @__PURE__ */ (() => {
  const fns: readonly ReplacerFn[] = [
    (_, user, time) => `${user} ${joinCjk('上次編輯於', translateTime(time))}`,
    (_, name: string) => joinCjk(name, '的結構'),
  ]
  return { fns }
})()
export const TW_FNS: readonly ReplacerFn[] = [
  ...m0.fns,
  ...m2.fns,
  ...m3.fns,
  ...m4.fns,
  ...m5.fns,
  ...m6.fns,
  ...m7.fns,
  ...m8.fns,
  ...m9.fns,
  ...m10.fns,
  ...m11.fns,
  ...m12.fns,
  ...m13.fns,
  ...m14.fns,
  ...m15.fns,
  ...m16.fns,
  ...m17.fns,
  ...m18.fns,
  ...m19.fns,
  ...m20.fns,
  ...m21.fns,
  ...m27.fns,
  ...m22.fns,
  ...m23.fns,
  ...m24.fns,
  ...m72.fns,
  ...m71.fns,
  ...m25.fns,
  ...m26.fns,
  ...m28.fns,
  ...m29.fns,
  ...m30.fns,
  ...m31.fns,
  ...m32.fns,
  ...m33.fns,
  ...m34.fns,
  ...m35.fns,
  ...m36.fns,
  ...m42.fns,
  ...m37.fns,
  ...m38.fns,
  ...m39.fns,
  ...m40.fns,
  ...m41.fns,
  ...m43.fns,
  ...m44.fns,
  ...m45.fns,
  ...m46.fns,
  ...m47.fns,
  ...m48.fns,
  ...m49.fns,
  ...m50.fns,
  ...m51.fns,
  ...m52.fns,
  ...m53.fns,
  ...m54.fns,
  ...m56.fns,
  ...m57.fns,
  ...m58.fns,
  ...m59.fns,
  ...m60.fns,
  ...m61.fns,
  ...m62.fns,
  ...m63.fns,
  ...m64.fns,
  ...m65.fns,
  ...m66.fns,
  ...m67.fns,
  ...m68.fns,
  ...m69.fns,
  ...m70.fns,
  ...m73.fns,
  ...m74.fns,
  ...m75.fns,
  ...m76.fns,
  ...m77.fns,
  ...m78.fns,
  ...m79.fns,
  ...m80.fns,
  ...m81.fns,
  ...m82.fns,
  ...m83.fns,
  ...m84.fns,
  ...m85.fns,
  ...m86.fns,
  ...m87.fns,
  ...m88.fns,
  ...m89.fns,
  ...m90.fns,
  ...m161.fns,
  ...m166.fns,
  ...m91.fns,
  ...m92.fns,
  ...m93.fns,
  ...m95.fns,
  ...m94.fns,
  ...m96.fns,
  ...m97.fns,
  ...m98.fns,
  ...m99.fns,
  ...m100.fns,
  ...m101.fns,
  ...m102.fns,
  ...m103.fns,
  ...m104.fns,
  ...m105.fns,
  ...m106.fns,
  ...m107.fns,
  ...m108.fns,
  ...m117.fns,
  ...m109.fns,
  ...m110.fns,
  ...m111.fns,
  ...m112.fns,
  ...m113.fns,
  ...m114.fns,
  ...m115.fns,
  ...m116.fns,
  ...m118.fns,
  ...m119.fns,
  ...m120.fns,
  ...m121.fns,
  ...m122.fns,
  ...m123.fns,
  ...m124.fns,
  ...m125.fns,
  ...m126.fns,
  ...m127.fns,
  ...m128.fns,
  ...m129.fns,
  ...m130.fns,
  ...m131.fns,
  ...m132.fns,
  ...m133.fns,
  ...m134.fns,
  ...m135.fns,
  ...m136.fns,
  ...m137.fns,
  ...m138.fns,
  ...m139.fns,
  ...m140.fns,
  ...m141.fns,
  ...m142.fns,
  ...m143.fns,
  ...m144.fns,
  ...m145.fns,
  ...m146.fns,
  ...m147.fns,
  ...m148.fns,
  ...m149.fns,
  ...m150.fns,
  ...m151.fns,
  ...m152.fns,
  ...m153.fns,
  ...m154.fns,
  ...m155.fns,
  ...m156.fns,
  ...m157.fns,
  ...m158.fns,
  ...m159.fns,
  ...m160.fns,
  ...m162.fns,
  ...m163.fns,
  ...m164.fns,
  ...m165.fns,
  ...m167.fns,
  ...m168.fns,
  ...m169.fns,
  ...m170.fns,
  ...m171.fns,
]
export const labelName = m71.labelName
export const TASK_FAILURE_RULES = m36.TASK_FAILURE_RULES
export const LABEL_SUGGESTION_IGNORE = m70.LABEL_SUGGESTION_IGNORE
export const { BYPASS_ACTOR_ACTIONS_RULE, DEPENDABOT_RULES_REGEXP, DEPENDABOT_RULES_SCOPED } = m90
export const SORT_VALUE = m94.SORT_VALUE
export const STAR_LIST_NAMES = m99.STAR_LIST_NAMES
export const SLOT_FN_SPEC: readonly string[] = [
  '0:3:201,0:6:200,0:15:205,0:18:206,0:21:207,0:22:208,0:27:196,0:28:197,0:29:198,0:31:199,0:37:210,0:38:211,0:39:212,0:40:213,0:41:214,0:42:215,0:43:216,0:44:217,0:46:202,0:47:203,0:48:204,3:2:218,3:10:209',
  '0:5:89,0:8:90,0:13:91,0:15:92,0:17:93,0:18:94,0:19:95,0:32:186,0:33:187,0:34:188,0:35:189,0:36:190,0:37:191,0:38:192,0:39:193,0:40:194,0:41:96,0:42:97,0:43:98,0:44:99,0:45:100,0:46:101,0:47:107,0:48:102,0:49:103,0:50:104,0:51:105,0:52:106,0:86:127,0:88:128,0:89:129,0:94:130,0:95:131,0:97:132,0:100:108,0:101:109,0:103:110,0:104:111,0:105:112,0:106:113,0:108:114,0:109:115,0:111:116,0:120:117,0:123:118,0:125:119,0:126:120,0:127:121,0:130:122,0:132:123,0:134:124,0:135:125,0:136:126,0:137:133,0:138:134,0:143:195,0:144:178,2:0:181,2:1:182,2:2:183,2:3:184,2:4:185,2:5:178',
  '0:1:317,0:2:318,0:5:319,0:6:320,0:14:313,0:22:314,0:24:315,0:29:316,0:33:310,0:35:311,0:36:312,0:37:255,0:41:256,0:42:257,0:43:258,0:45:259,0:46:260,0:47:261,0:48:262,0:49:263,0:50:264,0:51:265,0:52:266,0:53:267,0:54:268,0:55:269,0:65:270,0:66:271,0:67:272,0:68:273,0:69:274,0:71:275,0:72:276,0:73:277,0:74:278,0:75:279,0:76:280,0:77:281,0:78:282,0:79:283,0:80:284,0:81:285,0:82:286,0:83:287,0:84:288,0:85:289,0:86:290,0:87:249,0:89:250,0:93:251,0:97:252,0:100:253,0:102:254,0:107:219,0:108:220,0:109:221,0:111:222,0:112:223,0:114:224,0:115:226,0:116:227,0:117:228,0:120:229,0:121:230,0:122:231,0:123:233',
  '0:5:355,0:8:356,0:9:357,0:11:353,0:12:354',
  '0:6:593,0:10:594,0:15:582,0:16:583,0:20:584,0:21:585,0:22:586,0:24:587,0:29:588,0:34:589,0:41:590,0:42:591,0:43:592,0:44:595,0:45:596,0:46:597,0:48:598,0:49:599,0:50:600,0:51:601,0:54:602,0:55:603,0:56:604,0:57:605,0:58:606,0:75:607',
  '0:16:554,0:17:555,0:21:556,0:26:557,0:27:558,0:28:559,0:31:560,0:34:561,0:35:562,0:37:563,0:39:564,0:42:565,0:44:466,0:45:467,0:49:566,0:50:567,0:51:568,0:52:569,0:53:570,0:54:571,0:55:572,0:56:573,0:57:574,0:58:575,0:61:576',
  '0:0:902,0:1:903,0:4:904,0:5:905,0:15:906,0:16:907,0:17:908,0:18:909,0:19:910,0:21:911,0:22:912,0:25:913,0:29:914,0:33:915,0:37:916,0:39:917,0:40:918,0:41:919,0:48:893,0:49:894,0:50:895,0:51:896,0:57:897,0:59:898,0:60:899,0:61:900,0:62:901,0:64:921,0:70:922,3:7:920',
  '0:3:58,0:10:59,0:12:44,0:14:45,0:15:46,0:23:47,0:26:48,0:28:49,0:29:50,0:30:51,0:32:52,0:44:53,0:53:41,0:56:42,0:57:43,0:58:54,0:59:55,0:74:56,0:78:57,0:79:71,0:81:72,0:82:73,2:0:60',
  '0:0:85,0:2:86,0:8:87,0:12:88,0:19:71,0:21:72,0:22:73,0:24:75,0:25:76,0:27:77,0:28:78,0:29:79,0:41:74,0:55:80,0:56:81,0:67:82,0:69:83,0:70:84,0:76:70,0:83:64,0:84:65,0:85:66,0:86:67,0:90:68,0:91:69',
  '0:3:436,0:12:437,0:15:438,0:16:439,0:17:440,0:18:441,0:23:442,0:24:443,0:27:444,0:28:445,0:29:446,0:33:429,0:34:430,0:35:431,0:36:432,0:37:433,0:38:434,0:44:435,0:56:411,0:60:412,0:65:413,0:66:414,0:69:415,0:70:416,0:71:417,0:72:418,0:74:419,0:83:420,0:88:421,0:95:422,0:103:423,0:104:424,0:105:425,0:107:385,0:108:386,0:109:387,0:110:388,0:114:389,0:118:390,0:119:391,0:120:392,0:121:393,0:122:394,0:123:395,0:124:396,0:125:397,0:128:398,0:129:399,0:130:400,0:131:401,0:132:402,0:140:403,0:141:404,0:142:405,0:143:406,0:144:407,0:145:408,0:146:409,0:147:410,0:153:174,0:154:175,0:155:176,0:156:177,0:160:426,0:161:427,0:164:428,0:165:447,0:166:448,0:167:449,0:168:450,0:169:451,0:170:452,0:171:453,0:172:454,0:173:455,0:175:456,0:176:457,0:177:458,0:178:459,0:181:460,0:182:461,0:183:462,0:184:463,0:185:464,0:186:465,0:187:466,0:188:467,0:189:468,0:193:469,0:194:470,0:196:135,0:198:136,0:199:137,0:200:138,0:202:139,0:203:140,0:207:141,0:208:142,0:212:143,0:214:144,0:219:145,0:224:146,0:227:147,0:228:148,0:232:149,0:237:150,0:238:151,0:246:152,0:247:153,0:249:154,0:250:155,0:251:156,0:252:157,0:253:158,0:254:159,0:255:160,0:256:161,0:257:162,0:258:163,0:260:164,0:261:165,0:262:166,0:263:167,0:264:168,0:265:169,0:266:170,0:267:171,0:268:172,1:0:178,2:0:179,2:1:180,2:2:173',
  '0:5:788,0:6:789,0:9:790,0:10:791,0:16:792,0:22:793,0:23:794,0:26:795,0:27:796,0:28:730,0:30:731,0:31:732,0:32:733,0:33:734,0:36:735,0:37:736,0:38:737,0:39:738,0:40:739,0:41:740,0:42:741,0:47:742,0:49:743,0:59:744,0:66:745,0:70:746,0:73:747,0:79:808,0:81:809,0:82:810,0:83:811,0:94:818,0:95:819,0:98:820,0:99:821,0:100:822,0:101:823,0:102:824,0:105:825,0:106:826,0:107:827,0:108:828,0:109:829,0:110:830,0:124:831,0:129:812,0:134:813,0:135:814,0:136:815,0:137:816,0:158:817,0:166:780,0:168:781,0:169:782,0:171:783,0:173:784,0:178:785,0:179:786,0:183:787,0:187:767,0:189:768,0:192:769,0:194:748,0:195:749,0:197:750,0:219:751,0:225:752,0:227:753,0:228:754,0:229:755,0:230:756,0:233:757,0:234:758,0:235:759,0:236:760,0:237:761,0:238:762,0:239:763,0:240:764,0:241:765,0:247:766,0:252:770,0:253:771,0:254:772,0:256:773,0:257:774,0:260:775,0:261:776,0:262:777,0:270:797,0:271:798,0:278:799,0:279:800,0:280:801,0:285:802,0:291:803,0:294:804,0:295:805,0:298:806,0:299:807,0:306:390,0:307:391,0:308:392,0:309:393,0:310:394,0:311:395,0:312:396,0:313:397,0:316:398,0:317:399,0:318:400,0:319:401,0:320:402,2:0:778,2:1:779,3:11:832,3:13:833',
  '0:0:12,0:1:13,0:7:14,0:8:15,0:15:16,0:17:17,0:19:18,0:20:19,0:21:20,0:22:21,0:25:22,0:27:23,0:29:24,0:33:0,0:34:1,0:35:2,0:36:3,0:45:4,0:46:5,0:49:6,0:50:7,0:51:8,0:55:9,0:56:10,0:58:11,0:59:25,0:60:26,0:63:27,0:65:28,0:67:29,0:68:30,0:71:31,0:74:32,0:75:33,0:76:34,0:77:35,0:78:36,0:80:37,0:82:38',
  '0:0:681,0:1:682,0:2:683,0:3:684,0:4:685,0:5:686,0:6:687,0:7:688,0:8:689,0:10:690,0:15:691,0:19:692,0:20:693,0:21:694,0:22:695,0:23:696,0:24:697,0:25:698,0:26:699,0:27:700,0:28:701,0:29:702,0:30:703,0:31:704,0:32:705,0:33:706,0:34:707,0:35:708,0:36:709,0:37:710,0:38:711,0:39:712,0:40:713,0:41:714,0:42:715,0:43:716,0:44:717,0:45:718,0:46:719,0:47:720,0:48:721,0:51:722,0:52:608,0:53:609,0:54:610,0:55:611,0:56:612,0:57:613,0:58:614,0:59:615,0:60:616,0:61:617,0:64:618,0:65:619,0:66:620,0:67:621,0:76:622,0:77:623,0:78:624,0:83:625,0:85:626,0:86:627,0:87:628,0:97:639,0:98:640,0:99:641,0:102:642,0:103:643,0:104:644,0:105:645,0:106:646,0:107:647,0:111:648,0:119:649,0:120:650,0:123:651,0:124:652,0:125:653,0:126:654,0:127:655,0:135:656,0:136:657,0:137:658,0:139:659,0:140:660,0:143:661,0:146:662,0:147:663,0:148:664,0:149:665,0:150:666,0:151:667,0:156:676,0:157:677,0:158:678,0:166:723,0:169:724,0:170:725,0:171:726,0:172:727,0:173:728,0:174:729,0:175:631,0:177:632,0:179:633,0:180:634,0:181:635,0:182:636,0:183:637,0:184:638,0:186:679,0:187:680,0:188:668,0:192:669,0:193:670,0:194:671,0:195:672,0:196:673,0:197:674,0:198:675,3:2:629,3:3:630',
  '0:2:834,0:9:835,0:10:836,0:21:837',
  '0:0:577,0:1:578,0:9:579,0:12:580,0:22:581',
  '0:4:1072,0:6:1073',
  '0:1:329,0:2:330,0:3:331,0:4:332,0:5:333,0:9:334,0:10:335,0:14:336,0:16:337,0:17:338,0:20:339,0:21:340,0:26:341,0:27:342,0:28:343,0:29:344,0:30:345,0:31:346,0:33:328,0:36:321,0:37:322,0:38:323,0:39:324,0:40:325,0:41:326,0:42:327',
  '0:2:959,0:3:960,0:6:941,0:7:942,0:8:943,0:9:944,0:10:945,0:14:946,0:16:947,0:17:948,0:18:935,0:19:936,0:22:937,0:23:938,0:24:939,0:25:940,0:28:953,0:29:954,0:30:955,0:31:956,0:32:957,0:37:958,0:41:949,0:44:950,0:47:951,0:48:952,0:55:961',
  '0:0:379,0:1:380,0:8:381,0:9:382,0:15:372,0:17:373,0:18:374,0:19:375,0:21:363,0:22:364,0:23:365,0:24:366,0:25:367,0:26:368,0:27:369,0:31:370,0:32:371,0:35:376,0:39:377,0:42:378,0:45:383,0:46:384',
  '0:2:857,0:6:858,0:8:859,0:10:860,0:12:854,0:15:855,0:22:856,0:25:838,0:32:839,0:38:840,0:42:841,0:43:842,0:47:843,0:48:852,0:50:853,0:51:868,0:52:869,0:53:870,0:54:871,0:55:872,0:57:873,0:58:874,0:59:875,0:60:876,0:61:877,0:62:878,0:63:879,0:64:880,0:65:881,0:67:882,0:71:883,0:72:865,0:73:866,0:81:867,0:82:862,0:83:863,0:87:864,0:106:844,0:107:845,0:108:846,0:109:847,0:110:848,0:111:849,0:115:850,0:116:851,0:120:891,0:121:892,0:136:861,0:138:889,0:139:890,0:142:534,0:145:884,0:146:885,0:147:886,0:148:887,0:150:888',
  '0:1:1010,0:3:962,0:6:963,0:20:989,0:21:990,0:22:991,0:24:987,0:33:988,0:40:1000,0:44:1001,0:45:1002,0:46:1003,0:47:1004,0:48:1005,0:49:1006,0:50:1007,0:52:1008,0:53:1009,0:55:992,0:56:993,0:58:994,0:59:995,0:60:996,0:61:997,0:69:998,0:71:999,0:72:964,0:73:965,0:74:966,0:75:967,0:77:968,0:82:969,0:88:970,0:89:971,0:98:972,0:99:973,0:100:974,0:101:975,0:102:976,0:103:977,0:104:978,0:105:979,0:106:980,0:107:981,0:108:982,0:109:983,0:110:984,0:111:985,0:120:986',
  '0:0:535,0:1:536,0:2:537,0:3:538,0:35:1035,0:41:1042,0:42:1017,0:45:1018,0:49:1019,0:51:1020,0:52:1021,0:58:1022,0:60:1023,0:66:1029,0:71:1024,0:72:1025,0:73:1026,0:74:1027,0:75:1028,0:78:1030,0:79:1031,0:80:1032,0:84:1033,0:85:1034,0:89:1011,0:90:1012,0:98:1013,0:99:1014,0:120:1015,0:124:1016,0:125:539,0:126:540,0:127:541,0:128:542,0:129:543,0:130:544,0:131:545,0:133:549,0:134:546,0:137:547,0:138:548,0:142:1036,0:143:1037,0:144:1038,0:145:1039,0:146:1040,0:147:1041',
  '0:14:529,0:15:530,0:16:531,0:37:527,0:38:528,0:40:494,0:41:495,0:43:496,0:44:497,0:45:498,0:49:499,0:50:500,0:51:501,0:52:502,0:54:503,0:56:504,0:58:505,0:62:506,0:68:507,0:69:508,0:82:509,0:83:510,0:84:511,0:85:512,0:86:513,0:87:514,0:88:515,0:89:516,0:98:517,0:102:518,0:104:519,0:105:520,0:107:521,0:117:522,0:121:523,0:129:524,0:131:525,0:132:526,0:144:492,0:145:553,0:147:532,0:148:533,0:163:534,0:170:550,0:171:551,0:172:552,0:182:1015,0:186:1036,0:187:1037,0:188:1038,0:189:1039,0:190:1040,0:191:1041,0:194:493,0:198:868,0:199:869,0:200:870,0:201:871,0:202:872,0:204:873,0:205:874,0:206:875,0:207:876,0:208:877,0:209:878,0:210:879,0:211:880,0:212:881,0:214:882,0:218:883,0:219:865,0:220:866,0:228:867,0:229:862,0:230:863,0:234:864',
  '0:9:487,0:16:488,0:19:489,0:20:490,2:0:491',
  '0:0:923,0:2:924,0:3:925,0:4:926,0:5:927,0:6:928,0:9:929,0:11:930,0:12:931,0:17:932,0:18:933,0:19:934',
  '0:1:479,0:2:480,0:3:481,0:7:482,0:8:483,0:13:484,0:14:485,0:42:486',
  '0:3:358,0:11:359,0:12:360,0:14:361,0:20:362',
  '0:1:61,0:2:62,0:3:63',
  '0:16:246,0:24:255,0:28:256,0:29:257,0:30:258,0:32:259,0:33:260,0:34:261,0:35:262,0:36:263,0:37:264,0:38:265,0:39:266,0:40:267,0:41:268,0:42:269,0:52:270,0:53:271,0:54:272,0:55:273,0:56:274,0:58:275,0:59:276,0:60:277,0:61:278,0:62:279,0:63:280,0:64:281,0:65:282,0:66:283,0:67:284,0:68:285,0:69:286,0:70:287,0:71:288,0:72:289,0:73:290,0:97:301,0:104:302,0:105:303,0:106:304,0:121:305,0:123:306,0:130:307,0:146:309,0:159:219,0:162:220,0:163:221,0:166:222,0:167:223,0:169:224,0:170:225,0:172:226,0:173:227,0:174:228,0:177:229,0:178:230,0:179:231,0:180:232,0:181:233,0:182:234,0:184:235,0:190:236,0:202:237,0:206:238,0:224:239,0:226:240,0:228:241,0:245:291,0:246:292,0:247:293,0:251:294,0:255:295,0:257:296,0:262:297,0:265:298,0:271:299,0:275:300,0:292:308,0:296:247,0:297:248,0:298:249,0:300:250,0:304:251,0:308:252,0:311:253,0:313:254,0:317:244,0:318:245,0:320:242,0:321:243',
  '0:16:39,0:17:40',
  '0:1:472,0:2:473,0:9:474,0:10:475,0:13:476,0:14:477,0:25:478,0:35:471',
  '0:12:1048,0:18:1049,0:22:1046,0:24:1047,0:36:1043,0:37:1044,0:38:1045',
  '0:0:347,0:1:348,0:2:349,0:3:352,0:5:351,0:8:350',
  '',
  '0:0:1050,0:1:1051,0:2:1052,0:3:1053,0:4:1054,0:6:1055,0:7:1056,0:8:1057,0:9:1058,0:10:1059,0:11:1060,0:12:1061,0:14:1062,0:15:1063,3:20:1064,3:21:1065,3:22:1066,3:23:1067,3:24:1068,3:25:1069,3:26:1070,3:27:1071',
]
