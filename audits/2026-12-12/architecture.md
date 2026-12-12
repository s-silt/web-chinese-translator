# 深度架构与全栈审计报告

2026-12-12 · s-silt/web-chinese-translator · 0.6.3 · 审计基线 `63f0d0dd8d7d7432014dfe9527b92e2abcb57d57`

行号一律指向基线，可用 `git show 63f0d0d:文件路径` 核对。下文区分实测、静态上界与未实测风险。第一批优先保护宿主页面、还原能力和异步请求一致性。没有确认 Critical。三路只读探针与主控分别核对 DOM、词典、工程与后台，AGY Carbon 复核并发缓存设计，Neon 复核界面懒加载测试。

## 1. 运行时地图

Git 跟踪 2,324 个文件，src 491 个，其中 TS/Vue 480 个。相对导入与 HTML 入口静态近似图含 484 个节点、1,609 条去重边。包含类型、动态导入和 HTML script，省略 JSON、CSS 与第三方包。12 个入口合计覆盖这些节点，4 对双向依赖含类型反向引用。可达性不等于运行时执行或打包字节。

### 模块依赖拓扑

```mermaid
flowchart TB
  W[WXT MV3] --> BG[background 99]
  W --> G[content 45]
  W --> B[turbo-bridge MAIN 4]
  W --> P[Popup 85]
  W --> O[Options 112]
  W --> L[locale CN 256 / TW 260]
  W --> T[translate 69]
  BG --> R[registration]
  R --> Wt[web-translate 112]
  R --> F[input-frame 69]
  BG --> V[offscreen 5 / PCM worklet 3]
  BG --> S[model-state + secrets + settings]
  BG --> D[dictionaries + custom]
  BG --> Q[queue + scheduler]
  Q --> H[provider + transport]
  Q --> C[memory + IndexedDB]
  G --> E[core controller / hydration / scanner / applier / records]
  L --> E
  B -. event .-> E
  Wt --> A[translation controller / dom / layout]
  F --> I[input-frame-controller]
  P --> M[typed messages / client]
  O --> M
  T --> M
  A --> M
  I --> M
  M -. runtime .-> BG
```

Chrome/Edge 在 3 个 GitHub 域 document_start 注入，MAIN 桥与隔离世界分开。通用站点由 registration.ts:141–214 按许可动态注册 document_idle 顶层脚本，allFrames 仅用于输入框功能。Firefox 保留 GitHub 与界面，不带模型、通用词典和音视频入口。四端分工基本成立。扩展界面读偏好、发意图，内容端拥有节点与页面代次，后台负责许可复核、词典、凭据、调度和网络，offscreen 处理按需音频。

### 跨上下文消息流

```mermaid
sequenceDiagram
  participant UI as Popup / Options / 文本窗口
  participant SW as MV3 Service Worker
  participant C as Content / Frame
  participant DB as Storage / IDB
  participant API as 用户配置接口
  UI->>SW: wt:get-config / wt:save-config
  SW->>DB: 一致快照、端点与密钥状态
  SW-->>UI: 配置与凭据状态
  UI->>C: gcn:get-status
  C->>SW: wt:page-modes
  SW->>SW: 验 sender / URL / 授权 / 有效阅读语言
  SW-->>C: modes + 可选 fixedEntries
  C->>SW: 会话 Port + wt:translate 批次
  SW->>DB: scope + options + prompt 摘要命中
  opt 缓存未命中且仍获准
    SW->>API: 调度后经 transport 发送
    API-->>SW: JSON / 限长响应
  end
  SW-->>C: 顺序结果或可分类错误
  C->>C: 核对页面代次与原文再写入
  UI->>SW: TEXT_STREAM_PORT + requestId
  SW->>API: 文本窗口流式请求
  SW-->>UI: delta / result
  C-->>SW: 断连取消对应 session
```

入口见 src/entrypoints/background.ts:175–216、src/translation/background.ts:2023–2145,2997–3031。client.ts:17–106 含会话及看门狗。background-sessions.ts:24–78 按标签、文档与会话隔离，已结束集上限 1,024。内存请求、手动票据和 LRU 随 SW 回收，用户设置和 IDB 重读，scheduler.ts:82–116 从会话恢复自动暂停。自动重试不保证第三方只计费一次，避免跨重启盲目重放写操作。[Chrome 生命周期](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle) 和 [消息契约](https://developer.chrome.com/docs/extensions/develop/concepts/messaging) 是本次核查依据。

### DOM 翻译生命周期

```mermaid
stateDiagram-v2
  [*] --> Scope
  Scope --> Dormant: 无授权或禁用
  Scope --> Hydration: 已启用
  Hydration --> Scan: 根提交或符合兜底规则
  Hydration --> Scan: 已放行的兄弟区域或小弹层
  Scan --> Fixed: 可见且不在编辑器内
  Fixed --> Verify: 整键命中
  Fixed --> Queue: 未命中且模型已获准
  Queue --> Verify: 回包或回放
  Queue --> Queue: 瞬时错误且仍在预算内
  Verify --> Observe: 原文及所有权一致才提交
  Observe --> Scan: Mutation 或重新进入视口
  Observe --> Cleanup: 节点移除或路由变化
  Cleanup --> Observe
  Hydration --> Hidden
  Observe --> Hidden
  Hidden --> Hydration: 应重新判断未提交根
  Hidden --> Scan: 基线可能绕过等待
  Observe --> Restore: 停用或切回原文
  Restore --> Dormant
```

GitHub 由 core/controller.ts:94–150 → translator.ts:155–210 → hydration-scan.ts:66–123 → mutation-batch.ts:245–391 → scanner/applier/records；原生弹层快路限 24 节点、1,024 字符。通用控制器 translation/controller.ts:987–1093,1256–1336 → dom-walker.ts:114–164 每片 200 节点、20 写或 8 ms → dom.ts:1826–1867 固定词典、回放、模型 → layout.ts:364–415。可发现的 open ShadowRoot 受观察，closed root 和无可观察事件的后挂载不会保证立即覆盖。GitHub shadow 主要用于编辑器边界。通用站点无全域 MAIN 水合信号，500 ms 安静期和 5 秒无主兜底无法证明任意 Vue/Next.js 已完成。未实测线上 React、Colab、Claude 或 ChatGPT。

## 2. 量化问题、修复契约与责任人

| 编号与级别   | 精确定位及证据                                                                                                                                                                                       | 代价、目标契约与负责人                                                                                                                                                                                                             |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1 [High]    | src/core/translator.ts createTranslator.setHidden 181–210，src/core/hydration-start.ts stop 326–338。模拟 Suspense 切回时 pending 仍 true，文字和 title 已从 Settings 变为设置。                     | 一次切回即可能改写所有未提交根。恢复观察后先重建等待，再处理 URL、语言、匹配器与重扫，已完成文档避免重复遍历。Carbon                                                                                                               |
| A2 [High]    | src/translation/dom.ts forgetChangedText 750–758、retainedRecordCount 1413–1421、cleanupRecords 1909–1977、syncPageIdentity 2417–2424、restoreNode/restore 2470–2527。尾段从常规集合移走后仍强持有。 | happy-dom 预算 10，五批移除各 8 个后滞留 8/16/24/32/40，随会话线性增长。同步还原与路由后均残留“保存 now”。尾段与普通记录共用预算和分片清理，只替换仍匹配的已译前缀，保留追加内容与外部覆盖。Carbon                                 |
| A3 [High]    | src/translation/dom.ts releaseStaleAttributes/applyFixedAttributes 860–907，属性变更处理 2227–2249。宿主反写后记录被删，立即再次命中。                                                               | 300 ms 内触及探针 80 次主动停止阈值。以元素、属性、源值为粒度限流，用弱引用保存窗口，时间到或新源可恢复。参考 src/core/records.ts:17–19。Carbon                                                                                    |
| A4 [Medium]  | src/translation/dictionaries/entries.ts createBuiltinLoader 50–72，mergeFixedEntries 81–108。第 9 个不同键会逐出第一个在途 Promise。                                                                 | 9 种键加一次 common 重访实测读取 10 次。按语言与 ID 分离在途和 8 项成功 LRU，失败不缓存。合并维持自定义优先、Devin 路由和 5,000 上限。Carbon                                                                                       |
| A5 [Medium]  | src/translation/background.ts dispatch 2105–2123，src/translation/custom-dictionaries.ts getCustomDictionaries 545–546、清洗 128–162，entries.ts:88–92。                                             | 非中文也读至多 20 × 2,000 条自定义词条。按有效阅读语言过滤，28/30 种可跳过，16/30 种也可跳过内置匹配。保留授权与偏好覆盖。Carbon                                                                                                   |
| A6 [Medium]  | src/translation/registration.ts siteScriptMatches/inputFrameScriptMatches 56–132、syncNow 239–250。                                                                                                  | 输入开启且非全授权时最多重复两轮 106 站 + 2 宽权限，未计自定义。先查宽权限，单次同步共享结果并限制并发，权限撤销后重新计算。Carbon 后续                                                                                            |
| A7 [Medium]  | src/translation/background-stream.ts streamTranslatedText/installTextStreamPort 16–69，src/translation/transport.ts requestCompletionStream 332 起。                                                 | 每次 delta 发送累计字符串。若 1,000 次各一字符，累计 500,500 字符，另有终态。约定增量序号或帧级合并，保持 requestId、取消、最终全量纠正。Carbon 后续                                                                               |
| A8 [Medium]  | src/translation/dom.ts observer 回调 2023–2195，在 4 ms/200 项检查之前过滤、探测弹层并逐根检查已改节点。                                                                                             | M 个待水合根最多 M × 2,048 次 contains，静态上界。先合并根，按预算续扫，保留即时撤回受保护节点的路径。Carbon 后续                                                                                                                  |
| A9 [Medium]  | src/entrypoints/options/App.vue 35–56、useCustomDictionaries.ts optionalWithoutAccess 82–91,145–180、LearningSection.vue reload/onMounted 104–153。                                                  | Chromium 默认页实测权限调用 75、配置读取 3、IDB getAll 1、开关 110。生词最多 2,000。首次访问才挂词典，保草稿，学习区按路由管理并防异步卸载后注册。Neon                                                                             |
| A10 [Medium] | src/entrypoints/popup/usePopup.ts load/refreshStatus 140–175。新 load 正等待新标签状态时，旧标签 poll 可拿到更新序号。                                                                               | 2 个异步响应就可能使新标签沿用旧状态。加载期合并刷新，在同一代次内原子提交标签与状态。Neon                                                                                                                                         |
| A11 [Medium] | src/translation/queue.ts runJob 135–228、requestTranslation 229–末尾，src/translation/scheduler.ts 40–43,152–214。                                                                                   | 单批 Set 去重，但两并发交互任务可同一文本各发一次。后续仅在权限、快照、语境、模式、缓存策略全相同且取消可独立处理时合并。禁止将不同页面凭据或线索混用。Carbon                                                                      |
| A12 [Medium] | src/entrypoints/options/ToolsSection.vue refreshView 311–320，TranslationSection.vue 518–520,784–792，src/translation/background.ts dispatch 2051–2058。                                             | 移除隐藏词典后仍可有两次配置读取，每次都有 2 个凭据状态查询及可选授权检查。由父层共享带修订号快照，保留单独测试与刷新入口。Neon 后续                                                                                               |
| A13 [Low]    | eslint.config.js 19–34、tsconfig.json 3–13、package.json 37–40、.prettierignore 1–8。                                                                                                                | 生产无显式 any 或 ts-ignore，48 处双断言，其中 document-editor 13、chat-input 12。ESLint 未按上下文隔离 globals，非类型感知。基线格式漂移 560 个跟踪文件，另 1 个本地探针。独立格式批次，后续针对编辑器对象加类型守卫。Neon / 主控 |
| A14 [Low]    | tests/e2e/wave6-polish.spec.ts Popup 126–192、playwright.config.ts 7–64、vitest.config.ts 9–29、.github/workflows/ci.yml 33–50,81–91。                                                               | 弹窗预热后 5 语言 × 3 样式，≥45 ms 追加两次取中位，门限 50 ms。没有冷启或宿主 FCP/LCP/INP 门禁。加入离线同机对照、长会话和失效路径，线上另列。Sub-agent                                                                            |
| A15 [Low]    | scripts/preflight.ts 25–46,149–174、tests/unit/translation/dictionaries.test.ts 293–326、docs/GLOSSARY.md 3,135。                                                                                    | 解析后看不到重复原始键。跨站与 GitHub 术语匹配中简中 835 项有 341 不同，繁中 857 项有 302 不同，仅供复核。全表检查重复键、类型和上限，保留站点语境。Sub-agent                                                                      |

## 3. 词典、存储和性能取舍

- 实测 14 × (101 站 + common) = 1,428 个 JSON，140,714 对、4,728,821 B，中位 3,063 B，最大 11,987 B，最多 250 项。逐文件 deflate 约 2,125,628 B，不含 ZIP 头。目录、语言键集、UTF-16 长度、原始重复键、保留键、空值异常均为 0。5 套 _locales 各 5 键。跨表重复键值 45,119 次，common 同译 2,478、异译 840。直接消重可能破坏分站覆盖和跨语言键集。
- src/translation/dictionaries/index.ts:62–129 按数组身份缓存主机后缀 Map，首建 O(主机数)，查询按后缀层数与命中排序，含禁止后缀。词条为 trim 后整键自有属性查询，常规哈希查找均摊 O(1)，字符串处理随长度增长。Aho–Corasick 和 Trie 针对子串或前缀检索，会另建索引且改变命中语义。保留现有整键查找。GitHub 专用 locale 脚本与这 1,428 个文件分开。
- 扩展资源按命中读取 common 和站表，校验失败最多两次读取，再失败返回空，下次可重试。自定义表按存储更新，内置随扩展版本更新。没有新增远程词库或隐式外发回退。原始两表合并 UTF-8 中位 9,906.5 B、最大 22,588 B，不含自定义或消息信封。若优化重复传输，应先扩展版本化回复与失效协议。
- 基线 Chrome/Edge 各 11,545,972 B，JS 6,577,686 B，34 个安装主机模式；Firefox 5,622,325 B，JS 5,409,663 B，3 模式、0 通用词典。Node 24.21.0 用实际 loader + 本地文件模拟 fetch，100 轮空缓存两表中位 0.497 ms、热合并 0.061 ms，32 个 loader × 7 轮强制 GC 的 8 表驻留中位 34,900 B。Chromium 扩展页 20 次预热后 Popup 启动标记到布局中位样本 22.2 ms、P95 26.5 ms。以上均非用户端真实页面指标。

## 4. Provider、安全及工程边界

- src/translation/provider.ts:16–77 和 transport.ts:121–186,307–382 按请求协议组装和解析，未形成可插拔 Provider 注册表。固定命中优先，未命中只沿已授权模型策略。新协议宜封装 encode/decode/decodeDelta，端点许可、密钥绑定、费用与取消由后台持有。当前无需为重构增加模型或静默切换服务商。
- scheduler.ts 上限并发 2、自动 1、排队 16、自动排队 14，queue.ts 内存 2,048 条或约 2 MiB。failure.ts:25–65 交互/自动队列 15/45 秒，请求 18–28 秒，指数全抖动上限 30 秒，Retry-After 至多 120 秒。dom.ts:1474–1574 区分坏输出拆分、临时失败和断联。不是所有请求都自动重试。
- src 无执行性的 innerHTML/outerHTML 赋值、v-html 或 insertAdjacentHTML 命中。layout.ts:364–415、bilingual.ts:81、panel.ts:756 走文本写入，shared/editor-surface.ts:14 限制属性。此为源码核查，不能证明所有运行时路径安全。secrets.ts:4–10,107–152,203–276 将 API Key、ASR Key、自定义头明文存入扩展本机 IndexedDB，并按来源绑定；模型配置另存 local。传输指定 omit、禁止重定向、无 referrer。背景页复核发送者和授权，未新增 CORS 代理。
- wxt.config.ts:154–222 和生成清单与 CHROMEWEBSTORE.md:11–26、docs/PRIVACY.md:11–35 的权限分组吻合。Chromium 基础 5 权限，tabCapture/offscreen 可选，HTTP/HTTPS 宽模式需按需授予。未声明自定义 CSP，按 [Chrome 默认策略](https://developer.chrome.com/docs/extensions/reference/manifest/content-security-policy) 核查。依据 [权限最小化](https://developer.chrome.com/docs/webstore/program-policies/permissions) 仍应对新增预置域逐项论证；[storage.local 默认可由内容脚本访问](https://developer.chrome.com/docs/extensions/reference/api/storage)，不可把密钥移入普通可读偏好。未进行商店审核、真实凭证或线上服务测试。
- Bun 1.3.14 + 锁文件，CI frozen install；bun.lock 中 597 行指定 registry.npmmirror.com，存在外部可用性依赖。WXT 区分目标、Firefox 过滤与构建标识见 wxt.config.ts:15–89,125–145,209–222。构建 ID 不覆盖 4 个 Chromium 专属入口，不能代替产物散列。
- 基线 213 单元、4 属性、2 形式测试文件，V8 排除 src/locales，行/函数/分支/语句阈值 80/80/75/80%。31 份 E2E 中 12 并行离线、17 串行离线、2 live，截图和部分原生场景有环境限制。mv3-lifecycle.spec.ts:399–460 是模拟旧存储升级。CI 与 release.yml:51–65 门禁不同，发布前仍需 ZIP preflight。静态仅定义候选还包括 input-frame.ts:52、language-catalog.ts:108、learning-media-loop.ts:22、vocab-vault.ts:181；未证明无法经外部调用，未直接删除。
