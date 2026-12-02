import type { PageDictionary } from '../../../core/types'
import { relativeTime } from '../helpers'
/**
 * 快捷键提示的无障碍文本（Primer KeybindingHint）：按键名小写、以空格连接，多个和弦以 “ then ” 连接，
 * 如 “g then d”“alt shift r”“control shift right angle bracket”；工具提示里另有括号包裹。
 * 按键名原样保留，只译 then 与括号。
 */
const HINT_MODIFIER = '(?:control|alt|option|command|shift|meta|Windows)'
const HINT_KEY =
  '(?:[a-z0-9]|f[1-9]|f1[0-2]|enter|escape|tab|backspace|delete|space|home|end|insert|page up|page down|' +
  '(?:up|down|left|right) arrow|caps lock|print screen|backtick|tilde|exclamation point|at|hash|dollar sign|' +
  'percent|caret|ampersand|asterisk|(?:left|right) (?:parenthesis|bracket|curly brace|angle bracket)|underscore|' +
  'dash|plus|equals|backslash|pipe|semicolon|colon|(?:single|double) quote|comma|period|forward slash|question mark)'
const HINT_CHORD = `(?:${HINT_MODIFIER} )*${HINT_KEY}`
/** 至少两个和弦，或带修饰键的单个和弦；单个裸键（enter、tab 等）不收 */
const HINT_SOURCE = `${HINT_CHORD}(?: then ${HINT_CHORD})+|(?:${HINT_MODIFIER} )+${HINT_KEY}`
function hintLabel(hint: string): string {
  return hint.replaceAll(' then ', ' 再按 ')
}
/** 括号包裹的快捷键提示：含“再按”时用全角括号，只有按键名时保留半角 */
function hintParens(hint: string): string {
  const label = hintLabel(hint)
  return label === hint ? `(${hint})` : `（${label}）`
}
/** 用户状态、功能预览、外观（对比度）、键盘快捷方式对话框、sudo 确认；Never / Today 等通用时间词归 common-ui */
export default {
  static: {
    // 用户状态对话框。必填提示由链接拆成：Either an + Emoji + or a + Status + is required.
    'Clear status': '清除状态', 'Either an': '必须设置', Emoji: '表情符号', 'or a': '或', 'is required.': '其中之一。', "What's happening": '近况', "What's happening?": '近况如何？', 'What’s happening': '近况', 'What’s happening?': '近况如何？',
    Busy: '忙碌', 'I may be slow to respond.': '我可能回复较慢。',
    'When others mention you, assign you, or request your review, GitHub will let them know that you have limited availability.': '当他人提及你、分配给你或请求你审查时，GitHub 会告知对方你目前时间有限。', Expiration: '过期时间',
    'Clear status after': '状态清除时间', 'Your status will be cleared after the selected time.': '你的状态将在所选时间后清除。', 'Visible to': '可见范围', Everyone: '所有人',
    'Limit status visibility to a single organization.': '将状态的可见范围限制为单个组织。', 'Loading user status': '正在加载用户状态', 'Select an Emoji': '选择表情符号', 'Select an emoji': '选择表情符号', 'Filter Emojis': '筛选表情符号',
    'Clear emoji': '清除表情符号', Suggestions: '建议', 'On vacation': '休假中', 'Out sick': '病假中', 'Working from home': '居家办公', Focusing: '专注中',
    // 功能预览对话框（功能说明在 .markdown-body 内，不翻译）
    'Feature Preview': '功能预览', 'Get early access to new features and give feedback': '抢先体验新功能并提供反馈', 'Available Feature Previews': '可用的功能预览', 'Go back to the feature preview list': '返回功能预览列表',
    'Close the feature preview dialog': '关闭功能预览对话框', 'Feature preview dialog': '功能预览对话框', 'Loading feature preview item': '正在加载功能预览项',
    'Sorry, something went wrong and we were not able to fetch the feature previews': '抱歉，出错了，无法获取功能预览', 'Feature enabled': '功能已启用', 'Feature disabled': '功能已禁用',
    'Help us improve this and make your experience even better.': '帮助我们改进此功能，让你的体验更好。', 'Give feedback': '提供反馈',
    // 停用后的提示：Feature disabled. Please <a>give feedback</a> so we can improve it!（Please 全站通用）
    'Feature disabled.': '功能已禁用。', Please: '请', 'give feedback': '提供反馈', 'so we can improve it!': '以便我们改进！', 'Changes saved! Please': '更改已保存！请', reload: '重新加载', 'the page to view the changes.': '页面以查看更改。',
    'Unable to save changes. Please try again.': '无法保存更改。请重试。',
    // 服务端下发的功能预览名称
    'New Files Changed Experience': '已更改的文件新体验', 'New Files Changed Perf Experiment': '已更改的文件新体验性能实验', 'Rich Jupyter Notebook Diffs': 'Jupyter Notebook 富差异', 'Command Palette': '命令面板',
    'Organization Custom Instructions': '组织自定义说明', 'New Pull Requests Dashboard': '拉取请求新仪表板', 'New Dashboard Experience': '仪表板新体验', 'Slash Commands': '斜杠命令',
    // 外观设置（对比度）。原文没有逗号，译文不加（同 settings-account/appearance.ts 带句号的同句）
    'Increase contrast': '提高对比度', 'Enable high contrast for light or dark mode (or both) based on your system settings': '根据系统设置为浅色或深色模式（或两者）启用高对比度', 'Light mode': '浅色模式', 'Dark mode': '深色模式',
    // 键盘快捷方式对话框
    'Keyboard shortcuts': '键盘快捷方式', 'Site-wide shortcuts': '全站快捷方式',
    'Keyboard shortcuts could not be loaded due to an unknown error. If the problem persists, please contact support.': '由于未知错误，无法加载键盘快捷方式。如果问题仍然存在，请联系支持。', 'View all keyboard shortcuts': '查看全部键盘快捷方式', or: '或',
    // 快捷键对话框中按键序列的连接词（按键名各在独立元素中，原样保留）
    then: '再按', Hold: '按住', hold: '按住', 'or hold': '或按住', 'and click': '并单击',
    // 快捷键分组
    'File tree': '文件树', 'Navigating a Project': '浏览项目', 'Manipulating a Project': '操作项目', 'Commit list': '提交列表', 'Browsing commits': '浏览提交', 'Network graph': '网络图', 'Pull request list': '拉取请求列表',
    'Pull request - Conversation tab': '拉取请求 - 对话标签页', 'Pull request - Files changed tab': '拉取请求 - 已更改的文件标签页', Checks: '检查', 'Code view': '代码视图', Commits: '提交',
    // 产品名按用户要求译成中文：Copilot Chat → Copilot 聊天
    'Copilot Chat': 'Copilot 聊天', 'GitHub (site-wide)': 'GitHub（全站）', 'Global navigation': '全局导航', 'Issues: issue body': '议题：议题正文', 'Issue creation': '创建议题', 'Issues: issue viewer': '议题：议题查看器', 'Item pickers': '项选择器',
    'Issue and pull request lists': '议题和拉取请求列表', 'List views': '列表视图', 'Markdown editor': 'Markdown 编辑器', "Pull Requests: 'files changed' view": '拉取请求：“已更改的文件”视图', 'Pull Requests: conversations': '拉取请求：对话',
    'Pull Requests: file tree': '拉取请求：文件树', 'Pull Requests: diff view': '拉取请求：差异视图', 'Repository label': '存储库标签', 'Dashboard lists': '仪表板列表', 'Sub-issues': '子议题',
    // 快捷键：全站
    'Open search bar': '打开搜索栏', 'Focus search bar': '聚焦搜索栏', 'Open command palette in command mode': '以命令模式打开命令面板', 'Go to notifications': '转到通知', 'Go to dashboard': '转到仪表板', 'Go to your issues': '转到你的议题',
    'Go to your pull requests': '转到你的拉取请求', 'Go to your repositories': '转到你的存储库', 'Bring up this help dialog': '打开此帮助对话框', 'Show keyboard shortcuts dialog': '显示键盘快捷方式对话框', 'Move selection down': '向下移动选中项',
    'Move selection up': '向上移动选中项', 'Toggle selection': '切换选中状态', 'Open selection': '打开选中项', "Expand and move focus into focused link's hovercard": '展开所聚焦链接的悬停卡片并移入焦点', 'Show hovercard': '显示悬停卡片',
    'Open repository switcher': '打开存储库切换器',
    // 快捷键：存储库
    'Open in codespace': '在代码空间中打开', 'Open in github.dev editor': '在 github.dev 编辑器中打开', 'Open github.dev editor in a new tab': '在新标签页中打开 github.dev 编辑器', 'Focus secondary search bar': '聚焦次级搜索栏', 'Go to Code': '转到代码',
    'Go to Issues': '转到议题', 'Go to Pull Requests': '转到拉取请求', 'Go to Actions': '转到操作', 'Go to Projects': '转到项目', 'Go to Wiki': '转到 Wiki', 'Go to Discussions': '转到讨论', 'Go to code': '转到代码', 'Go to issues': '转到议题',
    'Go to pull requests': '转到拉取请求', 'Go to actions': '转到操作', 'Go to agents': '转到代理', 'Go to discussions': '转到讨论', 'Go to insights': '转到见解', 'Go to models': '转到模型', 'Go to projects': '转到项目', 'Go to security': '转到安全',
    'Go to settings': '转到设置', 'Go to wiki': '转到 Wiki',
    // 快捷键：文件树、代码视图
    'Move focus to row starting with string': '将焦点移到以该字符串开头的行', 'Focus previous row': '聚焦上一行', 'Focus next row': '聚焦下一行', 'Collapse row, or focus parent row': '折叠行，或聚焦父行', 'Expand row, or focus child row': '展开行，或聚焦子行',
    'Find next': '查找下一个', 'Find previous': '查找上一个', 'Find selection': '查找所选内容', 'Next item': '下一项', 'Previous item': '上一项', 'Highlight line': '高亮行', 'Inspect symbol': '检查符号', 'Open cursor navigation help': '打开光标导航帮助',
    'Open in github.dev': '在 github.dev 中打开', 'Open in github.dev (new window)': '在 github.dev 中打开（新窗口）', 'Open line menu': '打开行菜单', 'Open ref selector': '打开引用选择器', 'Page down': '向下翻页', 'Page up': '向上翻页',
    'Get permalink': '获取永久链接', 'Toggle edit/preview': '切换编辑/预览', 'Toggle focused pane': '切换焦点窗格', 'Toggle symbols panel': '切换符号面板', 'Toggle file tree': '切换文件树', 'Toggle comments': '切换评论', 'Create permalink': '创建永久链接',
    'Open find and search on selection': '打开查找并搜索所选内容', 'Expand URL to its canonical form': '将 URL 展开为规范形式', 'Parent commit': '父提交', 'Other parent commit': '另一个父提交', 'Close form': '关闭表单',
    // 快捷键：操作（Actions 标签页）
    'Go to usage': '转到使用情况', 'Go to workflow file': '转到工作流文件', 'Toggle timestamps in logs': '切换日志时间戳', 'Toggle fullscreen logs': '切换全屏日志', 'Exit fullscreen logs': '退出全屏日志', 'Actions main view search bar': '操作主视图搜索栏',
    // 快捷键：项目
    'Open command palette': '打开命令面板', 'Focus filter field': '聚焦筛选器字段', 'Move cell focus to the left': '将单元格焦点左移', 'Move cell focus to the right': '将单元格焦点右移', 'Move cell focus up': '将单元格焦点上移',
    'Move cell focus down': '将单元格焦点下移', 'Move focus to/from side panel': '将焦点移入/移出侧边栏', 'Toggle edit mode for the focused cell': '切换所聚焦单元格的编辑模式', 'Cancel editing for the focused cell': '取消编辑所聚焦的单元格',
    'Fill selected cells down': '向下填充所选单元格', 'Open row actions menu': '打开行操作菜单', 'Open selected item': '打开所选项', 'Archive items': '存档项', 'Save view': '保存视图',
    // 快捷键：议题、拉取请求
    'Submit comment': '提交评论', 'Preview comment': '预览评论', 'Open saved replies': '打开已保存回复', 'Submit comment and close issue': '提交评论并关闭议题', 'Filter by author': '按作者筛选', 'Filter by or edit assignees': '按受理人筛选或编辑受理人',
    'Filter by or edit labels': '按标签筛选或编辑标签', 'Filter by or edit projects': '按项目筛选或编辑项目', 'Filter by or edit milestones': '按里程碑筛选或编辑里程碑', 'Filter by or edit issue type': '按议题类型筛选或编辑议题类型',
    'Edit linked issues or pull requests': '编辑链接的议题或拉取请求', 'Reply (quoting selected text)': '回复（引用所选文本）', 'Insert saved reply (with open saved replies)': '插入已保存回复（回复列表已打开时）',
    'Add existing issue as sub-issue': '将现有议题添加为子议题', 'Edit parent': '编辑父议题', 'Assign parent': '指定父议题', 'Edit parent issue': '编辑父议题', 'Add or change parent issue': '添加或更改父议题', 'Add or change blocked by': '添加或更改被阻止关系',
    'Add or change blocking': '添加或更改阻止关系', 'Add or change relates to': '添加或更改相关议题', 'Add or change security alert': '添加或更改安全警报', 'Open Write with Copilot panel': '打开 Copilot 编写面板',
    'Open issue creation in fullscreen': '全屏创建议题', 'Submit and create more': '提交并继续创建', 'Focus next issue': '聚焦下一个议题', 'Focus previous issue': '聚焦上一个议题', 'Mark selected issues as read': '将所选议题标记为已读',
    'Mark selected issues as unread': '将所选议题标记为未读', 'Open assignees panel': '打开受理人面板', 'Open author panel': '打开作者面板', 'Open development panel': '打开开发面板', 'Open fields panel': '打开字段面板',
    'Open issue type panel': '打开议题类型面板', 'Open labels panel': '打开标签面板', 'Open milestone panel': '打开里程碑面板', 'Open projects panel': '打开项目面板', 'Open focused item': '打开所聚焦的项', 'Toggle focused item selection': '切换所聚焦项的选中状态',
    'Focus next list item': '聚焦下一个列表项', 'Focus previous list item': '聚焦上一个列表项', 'Open manage item dialog': '打开项管理对话框', 'Focus next issue or pull request': '聚焦下一个议题或拉取请求',
    'Focus previous issue or pull request': '聚焦上一个议题或拉取请求', 'Focus next pull request': '聚焦下一个拉取请求', 'Focus previous pull request': '聚焦上一个拉取请求', 'Open focused issue or pull request': '打开所聚焦的议题或拉取请求',
    'Submit comment and close or open pull request': '提交评论并关闭或打开拉取请求', 'Request reviewers': '请求审查者', 'Link an issue or pull request from the same repository': '链接同一存储库中的议题或拉取请求',
    'Toggle visibility of all collapsed review comments instead of just the current one': '切换全部已折叠审查评论的显示', 'Open commits list': '打开提交列表', 'Open files list': '打开文件列表', 'Next commit': '下一个提交', 'Previous commit': '上一个提交',
    'Show or hide annotations': '显示或隐藏注释', 'Show or hide comments': '显示或隐藏评论', 'Submit a review comment': '提交审查评论', 'Collapse or expand all files instead of just the current one': '折叠或展开全部文件',
    'Open the commit menu': '打开提交菜单', 'Focus file tree filter': '聚焦文件树筛选器', 'Go to next commit': '转到下一个提交', 'Go to previous commit': '转到上一个提交', 'Open commit selector': '打开提交选择器', 'Submit comment and review': '提交评论和审查',
    'Focus file tree': '聚焦文件树', 'Close find': '关闭查找', 'Jump to next result': '跳到下一个结果', 'Jump to previous result': '跳到上一个结果', 'Open find': '打开查找', 'Add comment on line': '在此行添加评论', 'Navigate downstack': '在堆栈中向下导航',
    'Navigate upstack': '在堆栈中向上导航', 'Mute thread': '静音线程',
    // 快捷键：网络图
    'Scroll left': '向左滚动', 'Scroll right': '向右滚动', 'Scroll up': '向上滚动', 'Scroll down': '向下滚动', 'Toggle visibility of the head labels': '切换分支头标签的显示', 'Scroll all the way left': '滚动到最左侧',
    'Scroll all the way right': '滚动到最右侧', 'Scroll all the way up': '滚动到最上方', 'Scroll all the way down': '滚动到最下方',
    // 快捷键：Copilot 聊天、通用
    'Continue conversation in immersive': '在沉浸模式中继续对话', 'Edit last message': '编辑上一条消息', 'Open Copilot Chat (assistive mode)': '打开 Copilot 聊天（辅助模式）', 'Open Copilot Chat (immersive mode)': '打开 Copilot 聊天（沉浸模式）',
    'Close Copilot chat': '关闭 Copilot 聊天', 'Expand/collapse Copilot chat': '展开/折叠 Copilot 聊天', 'Send message to new conversation': '发送消息到新对话', 'Minimize or restore chat': '最小化或还原聊天', 'Focus next item': '聚焦下一项',
    'Go to end': '转到末尾', 'Go to start': '转到开头', 'Select multiple items': '选择多个项', 'Select item': '选择项', 'Create issue': '创建议题', 'Submit form': '提交表单', 'Submit input': '提交输入',
  },
  regexp: [
    // 快捷键提示：头部按钮与工具提示（g then d、(g then d)、(control shift l)）
    [new RegExp(`^\\((${HINT_SOURCE})\\)$`), (_, hint) => hintParens(hint)],
    [new RegExp(`^(${HINT_SOURCE})$`), (_, hint) => hintLabel(hint)],
    // 用户状态过期时间选项（服务端下发，首字母大写）：In 30 minutes / In 4 hours；自定义时长可到天、周
    [
      /^In (\d+) (minute|hour|day|week)s?$/,
      (_, amount, unit) => relativeTime(Number(amount), unit as Intl.RelativeTimeFormatUnit),
    ],
    [/^Select an emoji: (:[\w+-]+:)$/, '选择表情符号：$1'],
    // 功能预览开关的无障碍名称
    [
      /^(Enable|Disable) the (.+) feature preview$/,
      (_, action, name) => `${action === 'Enable' ? '启用' : '禁用'} ${name} 功能预览`,
    ],
    // sudo 确认对话框：电子邮件验证（设置、存储库设置等任意页面）。电子邮件用 [^\s@]+，避免大量 @ 时的二次方回溯
    [
      /^Enter the verification code sent to ([^\s@]+@[^\s@]+)\. If it doesn['’]t appear within a few minutes, check your spam folder\.$/,
      '输入发送至 $1 的验证码。如果几分钟内未收到，请检查垃圾邮件文件夹。',
    ],
  ],
} satisfies PageDictionary
