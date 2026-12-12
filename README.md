<h1 align="center">
  <img src="public/icon/128.png" width="72" height="72" alt=""><br>
  网页汉化助手
</h1>
<p align="center">简体中文 · <a href="README.en.md">English</a></p>

<p align="center">
  用你自己的模型接口翻译网页、草稿与实时字幕<br>
  <sub>支持 30 种语言互译与外语学习辅助；GitHub 和 101 个常用网站的界面可通过本地词典离线替换。</sub>
</p>

<p align="center">
  <a href="https://github.com/s-silt/web-chinese-translator/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/s-silt/web-chinese-translator/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/s-silt/web-chinese-translator/releases/latest">最新版本</a> &nbsp;·&nbsp; <a href="https://chromewebstore.google.com/detail/gbjmhoaejahffdnefecjfgkoifggpdhe">Chrome 应用商店</a> &nbsp;·&nbsp; Chrome（MV3）&nbsp;·&nbsp; <a href="LICENSE">MIT</a>
</p>

## 功能演示

![停输后翻译并还原原稿](docs/demos/zh-CN/01-input.gif)

[查看全部动图与截图](docs/DEMOS.md)
输入翻译默认在停输后替换草稿，也可在设置中选择仅按快捷键触发。替换后点「还原原文」或按 Alt+Z，就能从本地临时记录恢复原稿。

| 核心能力               | 说明                                                                                                                                                                                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **视频与实时字幕翻译** | 点播字幕随播放器显示，直播分行显示定稿和草稿。在线会议、X Spaces、Discord 语音和播客可展开双语纪要并复制为 Markdown。支持的浏览器可将字幕弹出为桌面置顶小窗。没有可读字幕时，可在 Chrome / Edge 弹出页授权标签页语音同传，在设置中指定转写接口。 |
| **网页翻译**           | 接入兼容 OpenAI Chat Completions 或 Responses 的接口，支持 30 种语言整页或逐站自动翻译（含 RTL 与无空格语种排版）。可原位替换，也可在原文下方显示译文，外观可选柔和、高亮或下划线。按住 Alt 悬停可单独翻译一段                                   |
| **阅读、输入与学习**   | 划词翻译与释义、聊天输入框和网页搜索框的草稿多语言互译；可选开启译文毛玻璃遮罩、点播单句慢放复读、分级难词微注、混写点拨及本机生词本（支持导出 Anki 与 Markdown）                                                                                |
| **离线界面词典**       | 101 个常用网站（14 种语言，新增的 74 个站点按需授权；含 Cursor、Claude、Notion、YouTube、TradingView、arXiv 等，覆盖研发、科研、金融、设计、办公、电商、影音课程）和 GitHub 的菜单按钮直接本地替换，不调用模型                                   |
| **翻译设置**           | 可排除站点、限定运行范围和单页字数，选择模型档案和翻译风格。输入草稿默认发往主接口，也可在翻译工具中开启「输入翻译也使用此档案」。术语表与自定义词典支持多种表格和 JSON 格式宽容导入，也可导出不含密钥的配置备份                                 |

批量导入术语时，每行可写成 `原文 = 译文` 或 `原文 -> 译文`，也可以直接粘贴表格的两列。用 Tab 对齐译文时，原文末尾以空格隔开的 `=`、`->` 或 `=>` 会作为分隔符。空白行和以 `# ` 开头的三列及以上表头会跳过。若术语本身以这些符号结尾，可写成 `["release =", "发行版"]`。「复制术语表」会自动保留这些字符。

```text
页面文字 ──► 已授权站点 + 已配置接口 ──► 你的模型接口 ──► 原位替换    按需发送
    │                    │
    │         敏感页跳过自动处理；排除站点禁用模型；无痕窗口不运行
    │
    └──► 界面词典（常用网站 / GitHub / 自定义）──► 原位替换        不联网
```

## 0.6.4 更新

- 修复了切换标签页后弹出页偶尔显示上一个标签页翻译进度的问题。
- 聊天回复逐字显示时，如果新增文字翻译失败，可以只重试失败的部分。恢复原文时也会保留后来追加的文字。
- 设置页在打开「词库与术语表」或「语言学习」时才加载对应面板。在同一个设置页内切换栏目，未保存的自定义词典草稿会保留。
- 多个页面同时使用同一份内置词典时，扩展会合并重复的读取请求。

## 快速开始

1. 推荐在 Chrome 中从 [Chrome 应用商店](https://chromewebstore.google.com/detail/gbjmhoaejahffdnefecjfgkoifggpdhe) 安装，商店版自动更新。
2. [Releases](https://github.com/s-silt/web-chinese-translator/releases/latest) 仅提供 `web-chinese-translator-<版本>-chrome.crx` 与 `SHA256SUMS.txt` 校验和文件；CRX 仅适用于允许自行分发安装的环境（如企业策略、Linux 或开发调试环境，普通 Windows / macOS 正式版 Chrome 通常限制直接侧载 CRX），普通用户请通过 Chrome 应用商店安装。Firefox 版本目前仅包含 GitHub 本地汉化且未随 Releases 发布签名 XPI，需本地执行 `bun run build:firefox` 构建。
3. 点弹出页「配置模型」或「模型设置」：选服务商预设，填 API Key 和模型名，点「保存并连接」。连接徽章显示延迟，失败时写明原因。
4. 打开支持的英文网页，点弹出页「翻译本页」。常去的网站可开启「本站自动翻译」。

| 任务                    | 入口                                                                                                                        |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| 翻译或恢复当前页        | 弹出页主按钮，或 `Alt+T`                                                                                                    |
| 某个网站一直自动翻译    | 弹出页「本站自动翻译」                                                                                                      |
| 某个网站不调用模型      | 弹出页「排除本站」（本地词典仍生效）                                                                                        |
| 翻译选中文字            | 选中后右键「翻译选中文字」，或 `Alt+S`                                                                                      |
| 翻译输入框或搜索框草稿  | 在设置中开启「输入翻译」并授权。手动模式默认按 Alt+Enter 翻译。普通输入框的译文浮层还可切换本次目标语言，发送消息仍由你操作 |
| 翻译在线文档编辑区      | 开启「输入翻译」并授权，编辑停止后翻译；已支持且安全的纯文本直接替换，复杂格式仅预览和复制                                  |
| 粘贴任意文字或 Markdown | 弹出页或网页悬浮菜单的「文本翻译」，每次最多 6000 字符；复用现有模型配置，关闭窗口后不恢复草稿                              |
| 长文翻到一半停住        | 设置页调高「单页翻译上限」，或点「继续翻译」                                                                                |
| 补充或改写界面词条      | 设置页「词库与术语表」；GitHub 在「GitHub 规则」                                                                            |
| 完整说明                | [使用说明](docs/USAGE.md)                                                                                                   |

Word 网页版与桌面版目前不支持原位回填，请使用文本翻译窗口粘贴处理。编辑器兼容性取决于具体版本与文档结构；还原前会比较当前内容，继续编辑后不会用旧译文记录覆盖新草稿。

## 默认行为与边界

- **模型翻译默认关闭。** 提供服务商地址预设，但需要自行配置接口与凭据；网页功能仅在你启用并授权的站点发送内容，文本窗口仅在你主动翻译输入或粘贴文字时发送；费用由你与服务方约定。
- **单页有上限。** 默认每页约 5 万字，可在设置页改为 2 万到 20 万或不限；达到后其余内容保留原文。
- **界面词典不联网。** 常用网站和 GitHub 的界面词条在本机替换；GitHub 词典另有简繁两套，详见 [使用说明](docs/USAGE.md#github-汉化)。
- **敏感页面跳过。** 账户、付款、邮件等页面不自动翻译，弹出页显示「已跳过」；识别是启发式的，不保证全覆盖。
- **API Key 明文存本机。** 存在扩展的 IndexedDB，与接口来源绑定，不随账号同步。
- **不处理。** 跨域 iframe、关闭的 Shadow DOM、图像字幕；无痕窗口中扩展不运行。

首次使用标签页语音同传时，点击「开始同传」并确认浏览器的授权提示。如果弹窗关闭，请在目标标签页再点一次工具栏的扩展图标查看状态。若弹窗提示需要新标签页，请在方便时自行在新标签页打开同一页面，再点「开始同传」。正在进行的会议可以继续留在原标签页。从设置页发起时，按提示在目标标签页打开扩展。

权限、数据与网络请求见 [隐私说明](docs/PRIVACY.md)。

## 开发

**自建语音转写接口。** 安装 `faster-whisper==1.2.1` 后，从仓库根目录运行 `python -B scripts/video-trans/colab-asr-server.py --device cuda`，在扩展设置中将转写地址填为 `http://127.0.0.1:8000/v1`，模型填 `whisper-1`。首次启动需要下载模型。默认英语模型经过 V5 实测；有本地多语 CTranslate2 模型时可追加 `--model-dir <模型目录>`。使用 Colab CUDA 13 的依赖版本见脚本开头。需要从另一台设备连接时，可安装 `cloudflared`、设置至少 32 字符的随机环境变量 `ASR_BEARER_TOKEN` 并追加 `--tunnel`，然后在扩展中填写隧道地址及对应的转写密钥。

```bash
bun install
bun run lint && bun run compile && bun run check:parity && bun run check:locale && bun run test
bun run build      # 加载 .output/chrome-mv3
```

需要 Bun 1.3+、Node.js 22.13+。改词典先读 [术语表](docs/GLOSSARY.md)，简繁同步。其余见 [开发与发布](docs/DEVELOPMENT.md)。问题请提 [Issues](https://github.com/s-silt/web-chinese-translator/issues/new/choose)。

## 致谢与许可

GitHub 界面汉化源于上游开源项目 [setube/github-chinese](https://github.com/setube/github-chinese)（MIT），术语参照 [GitHub 官方中文文档](https://docs.github.com/zh) 与 [Pro Git 中文版](https://git-scm.com/book/zh/v2)；语种识别统计特征训练自 [Tatoeba](https://tatoeba.org) 语料库（[CC-BY 2.0 FR](https://creativecommons.org/licenses/by/2.0/fr/)）。[MIT](LICENSE) © 2026 github-chinese contributors、web-chinese-translator contributors；第三方许可与数据声明见 [THIRD_PARTY_NOTICES.txt](public/THIRD_PARTY_NOTICES.txt)。

商标免责声明：本扩展为独立第三方开源项目，与 GitHub、YouTube、Notion、TradingView 等所列任何网站或品牌均无官方隶属、合作或背书关系。
