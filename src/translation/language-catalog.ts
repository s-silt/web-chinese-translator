/**
 * 30 种翻译语言的目录：母语自称、五种界面语言下的名称、模型提示用名、检索别名、书写特征。
 * 所有语言相关的列表与查表都从这里派生，新增语言只改这一处。
 */
import type { UiLanguage } from '../shared/locale'

export const LANGUAGE_CODES = [
  'zh-CN',
  'zh-TW',
  'en',
  'ja',
  'ko',
  'es',
  'fr',
  'de',
  'pt',
  'ru',
  'it',
  'ar',
  'vi',
  'th',
  'id',
  'ms',
  'hi',
  'tr',
  'pl',
  'nl',
  'uk',
  'tl',
  'sv',
  'cs',
  'el',
  'he',
  'fa',
  'ro',
  'hu',
  'fi',
] as const

export type LanguageCode = (typeof LANGUAGE_CODES)[number]
export type LanguageTier = 1 | 2 | 3
export type LanguageRegion = 'east-asia' | 'southeast-asia' | 'south-asia' | 'middle-east' | 'europe'

export const LANGUAGE_REGIONS: readonly LanguageRegion[] = [
  'east-asia',
  'europe',
  'southeast-asia',
  'south-asia',
  'middle-east',
]

export interface LanguageInfo {
  readonly code: LanguageCode
  readonly tier: LanguageTier
  readonly region: LanguageRegion
  /** 母语自称 */
  readonly autonym: string
  /** 各界面语言下的名称 */
  readonly names: Readonly<Record<UiLanguage, string>>
  /** 模型提示中的英文名 */
  readonly promptName: string
  /** 检索别名：全拼、拼音首字母、ISO 639-2/3、常见别称（小写、无空格） */
  readonly aliases: readonly string[]
  /** 分段拼接时不留空格 */
  readonly tight: boolean
  /** 从右向左书写 */
  readonly rtl: boolean
}

type Row = readonly [
  code: LanguageCode,
  tier: LanguageTier,
  region: LanguageRegion,
  autonym: string,
  zhCN: string,
  zhTW: string,
  en: string,
  ja: string,
  ko: string,
  promptName: string,
  aliases: string,
]

const ROWS: readonly Row[] = [
  [
    'zh-CN',
    1,
    'east-asia',
    '简体中文',
    '简体中文',
    '簡體中文',
    'Chinese (Simplified)',
    '中国語（簡体字）',
    '중국어(간체)',
    'Simplified Chinese',
    'jiantizhongwen jtzw zhongwen zw hanyu putonghua zh zho chi chinese simplified hans cn mandarin',
  ],
  [
    'zh-TW',
    1,
    'east-asia',
    '繁體中文',
    '繁体中文',
    '繁體中文',
    'Chinese (Traditional)',
    '中国語（繁体字）',
    '중국어(번체)',
    'Traditional Chinese (Taiwan)',
    'fantizhongwen ftzw zhongwen zw guoyu zh zho chi chinese traditional hant tw taiwan',
  ],
  ['en', 1, 'europe', 'English', '英语', '英文', 'English', '英語', '영어', 'English', 'yingyu yy yingwen yw eng'],
  [
    'ja',
    1,
    'east-asia',
    '日本語',
    '日语',
    '日文',
    'Japanese',
    '日本語',
    '일본어',
    'Japanese',
    'riyu ry ribenyu rby riwen rw jpn nihongo jp',
  ],
  [
    'ko',
    1,
    'east-asia',
    '한국어',
    '韩语',
    '韓文',
    'Korean',
    '韓国語',
    '한국어',
    'Korean',
    'hanyu hy hanguoyu hgy hanwen hw chaoxianyu cxy kor hangugeo kr',
  ],
  [
    'es',
    1,
    'europe',
    'Español',
    '西班牙语',
    '西班牙文',
    'Spanish',
    'スペイン語',
    '스페인어',
    'Spanish',
    'xibanyayu xbyy xibanya spa castellano',
  ],
  [
    'fr',
    1,
    'europe',
    'Français',
    '法语',
    '法文',
    'French',
    'フランス語',
    '프랑스어',
    'French',
    'fayu fy fawen fw fra fre',
  ],
  ['de', 1, 'europe', 'Deutsch', '德语', '德文', 'German', 'ドイツ語', '독일어', 'German', 'deyu dy dewen dw deu ger'],
  [
    'pt',
    1,
    'europe',
    'Português',
    '葡萄牙语',
    '葡萄牙文',
    'Portuguese',
    'ポルトガル語',
    '포르투갈어',
    'Portuguese',
    'putaoyayu ptyy putaoya por brasileiro',
  ],
  [
    'ru',
    1,
    'europe',
    'Русский',
    '俄语',
    '俄文',
    'Russian',
    'ロシア語',
    '러시아어',
    'Russian',
    'eyu ey ewen ew rus russkiy',
  ],
  [
    'it',
    1,
    'europe',
    'Italiano',
    '意大利语',
    '義大利文',
    'Italian',
    'イタリア語',
    '이탈리아어',
    'Italian',
    'yidaliyu ydly yiyu ita',
  ],
  [
    'ar',
    1,
    'middle-east',
    'العربية',
    '阿拉伯语',
    '阿拉伯文',
    'Arabic',
    'アラビア語',
    '아랍어',
    'Modern Standard Arabic',
    'alaboyu albyy ara arabiyya',
  ],
  [
    'vi',
    2,
    'southeast-asia',
    'Tiếng Việt',
    '越南语',
    '越南文',
    'Vietnamese',
    'ベトナム語',
    '베트남어',
    'Vietnamese',
    'yuenanyu ynyy yueyu vie tiengviet',
  ],
  ['th', 2, 'southeast-asia', 'ไทย', '泰语', '泰文', 'Thai', 'タイ語', '태국어', 'Thai', 'taiyu ty tha phasathai'],
  [
    'id',
    2,
    'southeast-asia',
    'Bahasa Indonesia',
    '印尼语',
    '印尼文',
    'Indonesian',
    'インドネシア語',
    '인도네시아어',
    'Indonesian',
    'yinniyu yny yindunixiyayu ydnxyy ind bahasa',
  ],
  [
    'ms',
    2,
    'southeast-asia',
    'Bahasa Melayu',
    '马来语',
    '馬來文',
    'Malay',
    'マレー語',
    '말레이어',
    'Malay',
    'malaiyu mly msa may zsm melayu bahasa',
  ],
  [
    'hi',
    2,
    'south-asia',
    'हिन्दी',
    '印地语',
    '印地文',
    'Hindi',
    'ヒンディー語',
    '힌디어',
    'Hindi',
    'yindiyu ydy hin hindi',
  ],
  [
    'tr',
    2,
    'middle-east',
    'Türkçe',
    '土耳其语',
    '土耳其文',
    'Turkish',
    'トルコ語',
    '튀르키예어',
    'Turkish',
    'tuerqiyu teqy tur turkce',
  ],
  ['pl', 2, 'europe', 'Polski', '波兰语', '波蘭文', 'Polish', 'ポーランド語', '폴란드어', 'Polish', 'bolanyu bly pol'],
  [
    'nl',
    2,
    'europe',
    'Nederlands',
    '荷兰语',
    '荷蘭文',
    'Dutch',
    'オランダ語',
    '네덜란드어',
    'Dutch',
    'helanyu hly nld dut flemish',
  ],
  [
    'uk',
    2,
    'europe',
    'Українська',
    '乌克兰语',
    '烏克蘭文',
    'Ukrainian',
    'ウクライナ語',
    '우크라이나어',
    'Ukrainian',
    'wukelanyu wkly ukr ukrainska',
  ],
  [
    'tl',
    2,
    'southeast-asia',
    'Tagalog',
    '他加禄语',
    '他加祿文',
    'Tagalog',
    'タガログ語',
    '타갈로그어',
    'Tagalog (Filipino)',
    'tajialuyu tjly feilvbinyu flby tgl fil filipino pilipino',
  ],
  [
    'sv',
    3,
    'europe',
    'Svenska',
    '瑞典语',
    '瑞典文',
    'Swedish',
    'スウェーデン語',
    '스웨덴어',
    'Swedish',
    'ruidianyu rdy swe',
  ],
  [
    'cs',
    3,
    'europe',
    'Čeština',
    '捷克语',
    '捷克文',
    'Czech',
    'チェコ語',
    '체코어',
    'Czech',
    'jiekeyu jky ces cze cestina',
  ],
  [
    'el',
    3,
    'europe',
    'Ελληνικά',
    '希腊语',
    '希臘文',
    'Greek',
    'ギリシャ語',
    '그리스어',
    'Greek',
    'xilayu xly ell gre ellinika',
  ],
  [
    'he',
    3,
    'middle-east',
    'עברית',
    '希伯来语',
    '希伯來文',
    'Hebrew',
    'ヘブライ語',
    '히브리어',
    'Hebrew',
    'xibolaiyu xbly heb ivrit iw',
  ],
  [
    'fa',
    3,
    'middle-east',
    'فارسی',
    '波斯语',
    '波斯文',
    'Persian',
    'ペルシア語',
    '페르시아어',
    'Persian (Farsi)',
    'bosiyu bsy fas per farsi pes',
  ],
  [
    'ro',
    3,
    'europe',
    'Română',
    '罗马尼亚语',
    '羅馬尼亞文',
    'Romanian',
    'ルーマニア語',
    '루마니아어',
    'Romanian',
    'luomaniyayu lmnyy ron rum romana',
  ],
  [
    'hu',
    3,
    'europe',
    'Magyar',
    '匈牙利语',
    '匈牙利文',
    'Hungarian',
    'ハンガリー語',
    '헝가리어',
    'Hungarian',
    'xiongyaliyu xyly hun',
  ],
  [
    'fi',
    3,
    'europe',
    'Suomi',
    '芬兰语',
    '芬蘭文',
    'Finnish',
    'フィンランド語',
    '핀란드어',
    'Finnish',
    'fenlanyu fly fin',
  ],
]

const TIGHT: ReadonlySet<LanguageCode> = new Set(['zh-CN', 'zh-TW', 'ja', 'th'])
const RTL: ReadonlySet<LanguageCode> = new Set(['ar', 'he', 'fa'])

export const LANGUAGE_CATALOG: Readonly<Record<LanguageCode, LanguageInfo>> = Object.fromEntries(
  ROWS.map(([code, tier, region, autonym, zhCN, zhTW, en, ja, ko, promptName, aliases]) => [
    code,
    {
      code,
      tier,
      region,
      autonym,
      names: { 'zh-CN': zhCN, 'zh-TW': zhTW, en, ja, ko },
      promptName,
      aliases: aliases.split(' '),
      tight: TIGHT.has(code),
      rtl: RTL.has(code),
    } satisfies LanguageInfo,
  ]),
) as unknown as Record<LanguageCode, LanguageInfo>

export function isLanguageCode(value: unknown): value is LanguageCode {
  return typeof value === 'string' && Object.hasOwn(LANGUAGE_CATALOG, value)
}

export function isRtlLanguage(code: LanguageCode): boolean {
  return LANGUAGE_CATALOG[code].rtl
}

/** 列表项副标：界面语言下的名称；与自称相同时不重复 */
export function languageSubtitle(code: LanguageCode, ui: UiLanguage): string {
  const info = LANGUAGE_CATALOG[code]
  const name = info.names[ui]
  return name === info.autonym ? '' : name
}

/** 检索用的规范化：小写、去变音符、去空白与常见分隔符 */
export function normalizeLanguageQuery(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[\s·・\-_()（）]+/gu, '')
}

interface SearchKeys {
  readonly code: string
  readonly prefixes: readonly string[]
  readonly names: readonly string[]
}

const SEARCH_KEYS: ReadonlyMap<LanguageCode, SearchKeys> = new Map(
  LANGUAGE_CODES.map((code) => {
    const info = LANGUAGE_CATALOG[code]
    const names = [info.autonym, ...Object.values(info.names)].map(normalizeLanguageQuery)
    return [
      code,
      {
        code: normalizeLanguageQuery(code),
        prefixes: [...info.aliases, normalizeLanguageQuery(info.names.en), normalizeLanguageQuery(info.autonym)],
        names,
      },
    ]
  }),
)

/**
 * 匹配度（0 为不匹配）：代码全等 > 代码前缀 > 别名/英文名/自称前缀 > 任一名称包含。
 * 拼音首字母与全拼都在别名里，按前缀比对（`ry`、`ri` 命中日语，`xby` 命中西班牙语）。
 */
export function languageMatchScore(code: LanguageCode, query: string): number {
  const q = normalizeLanguageQuery(query)
  if (q === '') return 1
  const keys = SEARCH_KEYS.get(code)!
  if (keys.code === q || keys.code.split('-')[0] === q) return 100
  if (keys.code.startsWith(q)) return 90
  let best = 0
  for (const alias of keys.prefixes) {
    if (alias === q) return 80
    if (alias.startsWith(q)) best = Math.max(best, 70)
  }
  if (best > 0) return best
  for (const name of keys.names) {
    if (name.startsWith(q)) return 60
    if (name.includes(q)) best = 50
  }
  return best
}

/** 按匹配度降序检索；同分保留目录顺序 */
export function searchLanguages(query: string, codes: readonly LanguageCode[] = LANGUAGE_CODES): LanguageCode[] {
  return codes
    .map((code, index) => ({ code, index, score: languageMatchScore(code, query) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((item) => item.code)
}
