/**
 * 生词库：只存在扩展自身源的 IndexedDB（后台与设置页），网页无法直接访问该数据库；
 * 当用户显式开启「生词跨页重现」后，非敏感/非排除页面上命中的词条区间会写入 CSS.highlights。
 * 每个词条按规范化原形去重；再次收藏或偶遇时累加次数、刷新最近语境。
 * 容量上限 VAULT_LIMIT：超出时淘汰「最久未见且偶遇次数最少」的词条，钉选（starred）的不淘汰。
 */
export const VAULT_LIMIT = 2000
export const VAULT_FIELD_MAX = { term: 64, gloss: 200, context: 400, title: 160, url: 2048 } as const

export interface VocabEntry {
  /** 规范化键：小写、NFC、去首尾空白 */
  readonly key: string
  readonly term: string
  readonly gloss: string
  readonly context: string
  readonly title: string
  readonly url: string
  readonly createdAt: number
  readonly seenAt: number
  readonly encounters: number
  readonly starred: boolean
}

export interface VocabInput {
  readonly term: string
  readonly gloss: string
  readonly context: string
  readonly title: string
  readonly url: string
}

const DB_NAME = 'wt-vocab-vault'
const STORE = 'entries'

export function vocabKey(term: string): string {
  return term.normalize('NFC').trim().toLowerCase()
}

const clip = (value: string, max: number): string => value.replace(/\s+/g, ' ').trim().slice(0, max)

/** 校验并裁剪来自内容脚本的输入；词条须为 1–6 个词的短语 */
export function sanitizeVocabInput(value: unknown): VocabInput | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const v = value as Record<string, unknown>
  const fields = ['term', 'gloss', 'context', 'title', 'url'] as const
  if (!fields.every((f) => typeof v[f] === 'string')) return undefined
  const term = clip(v.term as string, VAULT_FIELD_MAX.term)
  if (term === '' || term.split(' ').length > 6 || !/\p{L}/u.test(term)) return undefined
  let url = ''
  try {
    const parsed = new URL(v.url as string)
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:')
      url = `${parsed.origin}${parsed.pathname}`.slice(0, VAULT_FIELD_MAX.url)
  } catch {
    url = ''
  }
  return {
    term,
    gloss: clip(v.gloss as string, VAULT_FIELD_MAX.gloss),
    context: clip(v.context as string, VAULT_FIELD_MAX.context),
    title: clip(v.title as string, VAULT_FIELD_MAX.title),
    url,
  }
}

let dbPromise: Promise<IDBDatabase> | undefined

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE, { keyPath: 'key' })
      store.createIndex('seenAt', 'seenAt')
    }
    request.onsuccess = () => {
      const db = request.result
      // 其他上下文升级版本时关闭连接，下次重新打开
      db.onversionchange = () => {
        db.close()
        dbPromise = undefined
      }
      resolve(db)
    }
    request.onerror = () => {
      dbPromise = undefined
      reject(request.error ?? new Error('IndexedDB open failed'))
    }
  })
  return dbPromise
}

function done<T>(tx: IDBTransaction, value: () => T): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    tx.oncomplete = () => resolve(value())
    tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'))
  })
}

/**
 * 收藏或累加：读、改、淘汰在同一个 readwrite 事务里完成，
 * 并发调用由 IndexedDB 按事务顺序串行，不会丢失计数。
 */
export async function saveVocab(input: VocabInput, now = Date.now()): Promise<VocabEntry> {
  const db = await openDb()
  const tx = db.transaction(STORE, 'readwrite')
  const store = tx.objectStore(STORE)
  const key = vocabKey(input.term)
  let saved: VocabEntry | undefined
  const get = store.get(key)
  get.onsuccess = () => {
    const prev = get.result as VocabEntry | undefined
    saved = {
      key,
      term: input.term,
      gloss: input.gloss !== '' ? input.gloss : (prev?.gloss ?? ''),
      context: input.context !== '' ? input.context : (prev?.context ?? ''),
      title: input.title !== '' ? input.title : (prev?.title ?? ''),
      url: input.url !== '' ? input.url : (prev?.url ?? ''),
      createdAt: prev?.createdAt ?? now,
      seenAt: now,
      encounters: (prev?.encounters ?? 0) + 1,
      starred: prev?.starred ?? false,
    }
    store.put(saved)
    if (prev !== undefined) return
    const countReq = store.count()
    countReq.onsuccess = () => {
      let excess = countReq.result - VAULT_LIMIT
      if (excess <= 0) return
      // 按最近偶遇时间升序扫描，跳过钉选词条与刚写入的词条
      const cursorReq = store.index('seenAt').openCursor()
      const victims: VocabEntry[] = []
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result
        if (cursor !== null && victims.length < excess * 4 + 16) {
          const entry = cursor.value as VocabEntry
          if (!entry.starred && entry.key !== key) victims.push(entry)
          cursor.continue()
          return
        }
        victims.sort((a, b) => a.encounters - b.encounters || a.seenAt - b.seenAt)
        for (const victim of victims) {
          if (excess <= 0) break
          store.delete(victim.key)
          excess -= 1
        }
      }
    }
  }
  return done(tx, () => saved!)
}

/** 偶遇：已有词条累加次数并刷新时间，不改语境 */
export async function recordEncounter(term: string, now = Date.now()): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(STORE, 'readwrite')
  const store = tx.objectStore(STORE)
  const get = store.get(vocabKey(term))
  get.onsuccess = () => {
    const prev = get.result as VocabEntry | undefined
    if (prev !== undefined) store.put({ ...prev, seenAt: now, encounters: prev.encounters + 1 })
  }
  return done(tx, () => undefined)
}

export async function listVocab(): Promise<VocabEntry[]> {
  const db = await openDb()
  const tx = db.transaction(STORE, 'readonly')
  const req = tx.objectStore(STORE).getAll()
  const entries = await done(tx, () => req.result as VocabEntry[])
  return entries.sort((a, b) => b.seenAt - a.seenAt)
}

export async function deleteVocab(keys: readonly string[]): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(STORE, 'readwrite')
  const store = tx.objectStore(STORE)
  for (const key of keys) store.delete(key)
  return done(tx, () => undefined)
}

export async function setVocabStarred(key: string, starred: boolean): Promise<void> {
  const db = await openDb()
  const tx = db.transaction(STORE, 'readwrite')
  const store = tx.objectStore(STORE)
  const get = store.get(key)
  get.onsuccess = () => {
    const prev = get.result as VocabEntry | undefined
    if (prev !== undefined) store.put({ ...prev, starred })
  }
  return done(tx, () => undefined)
}

/** 供内容脚本高亮的精简视图：只给词条与上次语境，不给全部历史 */
export interface VocabHint {
  readonly term: string
  readonly gloss: string
  readonly title: string
  readonly seenAt: number
}

/** 初始扫描只下发词形与时间，悬停命中后再按词取释义与来源标题 */
export async function vocabHints(): Promise<VocabHint[]> {
  return (await listVocab()).map(({ term, seenAt }) => ({ term, gloss: '', title: '', seenAt }))
}

export async function vocabHintDetail(term: string): Promise<VocabHint | undefined> {
  const db = await openDb()
  const tx = db.transaction(STORE, 'readonly')
  const req = tx.objectStore(STORE).get(vocabKey(term))
  const found = await done(tx, () => req.result as VocabEntry | undefined)
  return found === undefined
    ? undefined
    : { term: found.term, gloss: found.gloss, title: found.title, seenAt: found.seenAt }
}

/** TSV 单元格：制表符、换行替换为空格；以 = + - @ 开头时前置单引号（防公式执行），以 # 开头时同样处理（Anki 把 # 开头的行当注释） */
export function tsvCell(value: string): string {
  const flat = value.replace(/[\t\r\n]+/g, ' ')
  return /^[=+\-@#]/.test(flat) ? `'${flat}` : flat
}

const html = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Anki「基础」笔记类型可直接导入：正面=词条，背面=释义 + 原句 + 来源；字段内 HTML 已转义 */
export function exportAnkiTsv(entries: readonly VocabEntry[]): string {
  const lines = ['#separator:tab', '#html:true', '#columns:Front\tBack\tSource']
  for (const e of entries) {
    const back = [html(e.gloss), e.context === '' ? '' : `<i>${html(e.context)}</i>`]
      .filter((x) => x !== '')
      .join('<br>')
    const source = e.url === '' ? html(e.title) : `<a href="${html(e.url)}">${html(e.title || e.url)}</a>`
    lines.push([html(e.term), back, source].map(tsvCell).join('\t'))
  }
  return `${lines.join('\n')}\n`
}

const md = (value: string): string => value.replace(/([\\`*_[\]<>#|])/g, '\\$1').replace(/\s+/g, ' ')

export function exportMarkdown(entries: readonly VocabEntry[], heading: string): string {
  const out = [`# ${md(heading)}`, '']
  for (const e of entries) {
    out.push(`## ${md(e.term)}`)
    if (e.gloss !== '') out.push('', md(e.gloss))
    if (e.context !== '') out.push('', `> ${md(e.context)}`)
    const date = new Date(e.seenAt).toISOString().slice(0, 10)
    const src =
      e.url === '' ? md(e.title) : `[${md(e.title || e.url)}](<${e.url.replace(/[<>\s]/g, encodeURIComponent)}>)`
    out.push('', `- ${src} · ${date} · ×${e.encounters}`, '')
  }
  return out.join('\n')
}
