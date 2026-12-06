import type { PromptGlossaryEntry, TranslationStyle } from './preferences-extra'
import type { TargetLanguage } from './target-language'

// The standalone Colab evaluator also reads this JSON literal to score the exact runtime instructions.
// prettier-ignore
const PROMPT_PARTS = {
  "general": "Read each complete input unit before translating. Write fluent, idiomatic prose with natural word order, clear references and smooth transitions. Preserve all facts, negation, uncertainty and logical relationships; do not embellish, summarize or add explanations. Keep technical terminology consistent and preserve code, identifiers, URLs, numbers and markup. Match the source register: keep interface labels short, and avoid expanding fragments into invented sentences. Before returning the result, silently check grammar, collocations and coherence, revising awkward literal phrasing without changing the meaning.",
  "chinese": " For Chinese, prefer concise, natural Chinese syntax over English-shaped clauses. Resolve the subject and object from the available text, use appropriate measure words and particles, and avoid dangling modifiers, ambiguous references, redundant connectives and excessive nominalization. Add no information that the source does not support.",
  "markup": " Preserve the exact sequence of inline placeholders, including paired tags such as <1>...</1> and standalone tags such as <2/>. Keep each opening, closing and standalone tag verbatim with its original order and nesting; translate the words they enclose.",
  "styles": {
    "natural": "",
    "technical": " Use precise software and engineering terminology, keep API names, CLI flags, symbols and identifiers verbatim, and prefer crisp technical phrasing.",
    "academic": " Use formal academic register with rigorous terminology, objective phrasing, and faithful preservation of hedging, citations and logical qualifiers.",
    "concise": " Keep the translation compact and direct, trimming verbal padding while preserving every concrete fact, caveat and key detail."
  },
  "families": {
    "english": " Use idiomatic English subject–verb order, articles and prepositions. Keep interface labels brief and preserve uncertainty and tense in complete sentences.",
    "inflected": " Use the case, gender, number and agreement required by the target sentence, including around unchanged names and identifiers. Choose tense and aspect that preserve the source timeline.",
    "arabicIndic": " Match agreement, forms of address and clause order to the target language and source register. Use standard target-language spelling and punctuation and keep numbers and identifiers in their original character order.",
    "seAsian": " Follow the target language's conventions for word spacing, classifiers and forms of address. Preserve the source degree of politeness without inventing social relationships.",
    "cjk": " Use idiomatic topic and clause order, punctuation and forms of address for the requested language. Omit a repeated subject only when its reference remains clear."
  },
  "languages": {
    "english": ["en"],
    "inflected": ["de", "es", "fr", "it", "pl", "pt", "ru", "tr", "nl", "uk", "sv", "cs", "el", "ro", "hu", "fi"],
    "arabicIndic": ["ar", "hi", "he", "fa"],
    "seAsian": ["vi", "th", "id", "ms", "tl"],
    "cjk": ["zh-CN", "zh-TW", "ja", "ko"]
  }
} as const

type PromptFamily = keyof typeof PROMPT_PARTS.families
const promptFamilies = Object.keys(PROMPT_PARTS.families) as PromptFamily[]

/** Shared writing guidance for page translation and reading assistance. */
export function translationStyleInstruction(
  language: TargetLanguage,
  style: TranslationStyle = 'natural',
  comparisonFamilies?: Readonly<Partial<Record<PromptFamily, boolean>>>,
): string {
  const family = promptFamilies.find((key) => PROMPT_PARTS.languages[key].some((code) => code === language))
  const chinese = language === 'zh-CN' || language === 'zh-TW' ? PROMPT_PARTS.chinese : ''
  const target = family && comparisonFamilies?.[family] !== false ? PROMPT_PARTS.families[family] : ''
  return PROMPT_PARTS.general + chinese + PROMPT_PARTS.markup + target + (PROMPT_PARTS.styles[style] ?? '')
}

/** 将命中的用户术语表格式化为模型指令片段。 */
export function glossaryPromptInstruction(entries: readonly PromptGlossaryEntry[]): string {
  if (entries.length === 0) return ''
  const pairs = entries.map((entry) => `"${entry.source}" => "${entry.target}"`).join('; ')
  return ` Follow this user terminology glossary consistently whenever these terms appear: ${pairs}.`
}
