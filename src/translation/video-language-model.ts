// Conservative source-language evidence until a trained candidate passes its independent gate.
const scriptEvidence = [
  ['th', /\p{Script=Thai}/u],
  ['hi', /\p{Script=Devanagari}/u],
  ['ru', /[ыэъё]/iu],
  ['ar', /ال\p{Script=Arabic}{2,}/u],
  ['zh-CN', /[这们体译语网发进还举选设时长会过书问车载经简国区开个现来学实与为观复内该记录说认领亿应电钟联随显标签页务项测试]/u],
  ['zh-TW', /[這們體譯語網發進還舉選設時長會過書問車載經簡國區開個現來學實與為觀複製內該記錄說認領億應電鐘聯隨顯標籤頁務項測試]/u],
] as const

const functionWords = {
  en: 'the this they are with your have from that an english hello text message',
  es: 'los las del para una este usted español',
  fr: 'les des le une dans est avec vous pour cette bonjour',
  de: 'der die das und mit sind nicht für ist',
  pt: 'uma são não você aos dos para esta',
  vi: 'của với một được những tiếng không',
  id: 'yang dengan untuk ini pada tidak dari',
  it: 'gli della con non che una nel sono',
  tr: 'bir için ile veya değil olarak türkçe',
  pl: 'jest się oraz nie przez dla tego',
} as const

const dictionaries = Object.entries(functionWords).map(([lang, words]) => [lang, new Set(words.split(' '))] as const)

export function predictVideoLanguage(text: string): string | undefined {
  const value = text.normalize('NFKC').toLowerCase()
  const letters = value.match(/\p{L}/gu) ?? []
  if (!letters.length) return undefined
  const kana = /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(value)
  const hangul = /\p{Script=Hangul}/u.test(value)
  if (kana || hangul) {
    if (kana && hangul) return undefined
    const writingSystem = kana ? /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u : /[\p{Script=Hangul}\p{Script=Han}]/u
    if (letters.filter(letter => writingSystem.test(letter)).length * 2 <= letters.length) return undefined
    return kana ? 'ja' : 'ko'
  }
  const scripts = scriptEvidence.filter(([, pattern]) => pattern.test(value))
  if (scripts.length === 1) {
    const [lang] = scripts[0]!
    const latin = letters.filter(letter => /\p{Script=Latin}/u.test(letter)).length
    return latin * 2 < letters.length ? lang : undefined
  }
  if (scripts.length > 1 || letters.some(letter => !/\p{Script=Latin}/u.test(letter))) return undefined
  const words = new Set(value.match(/[\p{L}\p{M}]+/gu) ?? [])
  const ranked = dictionaries.map(([lang, anchors]) => {
    let hits = 0
    for (const word of words) if (anchors.has(word)) hits++
    return { lang, hits }
  }).sort((a, b) => b.hits - a.hits)
  const first = ranked[0]!
  return first.hits >= 2 && first.hits > ranked[1]!.hits ? first.lang : undefined
}
