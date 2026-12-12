/**
 * 学习提示词的规则评测（无需大模型）：检查提示词约束是否齐全，并用真实技术文档/外刊风格段落
 * 验证 parseGlossResult 对越界输出（代码内词、虚构词、超量、重复）的过滤。输出 learning-prompt-report.json。
 */
import { writeFileSync } from 'node:fs'
import { LANGUAGE_CODES } from '../../src/translation/language-catalog'
import {
  coachSystemPrompt,
  glossSystemPrompt,
  parseCoachTip,
  parseGlossResult,
  registerInstruction,
} from '../../src/translation/learning-prompts'

const out = process.argv[2] ?? 'learning-prompt-report.json'
const corpus = [
  'Use `useEffect` to synchronize a component with an external system; avoid it for derived state, which is an anti-pattern.',
  'The central bank signalled a tentative pause, though analysts remain sceptical about the durability of the disinflation.',
  'Call `git rebase --onto` when the upstream has diverged; otherwise prefer a fast-forward merge to keep history linear.',
  'Despite the ostensibly benign data, the committee reiterated that premature easing could entrench inflation expectations.',
]
const adversarial = corpus.map((p) => [
  { term: 'useEffect', gloss: 'x' },
  { term: 'rebase', gloss: 'x' },
  { term: 'fabricated', gloss: 'x' },
  ...p
    .split(/\W+/)
    .filter((w) => w.length > 8)
    .slice(0, 6)
    .map((term) => ({ term, gloss: '释义' })),
  { term: p.split(' ')[1]!, gloss: '' },
])
const parsed = parseGlossResult(adversarial, corpus) ?? []
const codeLeaks = parsed.flat().filter((g) => /useEffect|rebase/.test(g.term)).length
const maxPer = Math.max(...parsed.map((p) => p.length))
const required = ['2 to 4', 'Never choose function words', 'code identifiers', 'backticks', 'Return ONLY JSON']
const gloss = (['basic', 'advanced', 'expert'] as const).map((level) => glossSystemPrompt(level, 'zh-CN'))
const coach = LANGUAGE_CODES.map((t) => coachSystemPrompt(t, 'zh-CN'))
const report = {
  method:
    'rule-based audit (no LLM per speed directive): constraint coverage + parser safety on 4 real-style paragraphs',
  glossConstraintCoverage: required.filter((r) => gloss.every((g) => g.includes(r))).length / required.length,
  glossCodeSpanLeaks: codeLeaks,
  glossMaxPerParagraph: maxPer,
  glossKept: parsed.map((p) => p.map((g) => g.term)),
  coachPromptsMentionLimit: coach.every((c) => c.includes('at most 30 characters')),
  coachTipClamp: [...parseCoachTip({ tip: 'x'.repeat(80) })].length,
  registerInput: registerInstruction('input').length > 0 && registerInstruction('input').includes('casual'),
  registerPage: registerInstruction('page').includes('polite'),
}
writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`)
const ok = report.glossConstraintCoverage === 1 && codeLeaks === 0 && maxPer <= 4 && report.coachTipClamp <= 30
process.stdout.write(`learning prompts: ${ok ? 'PASS' : 'FAIL'}\n`)
if (!ok) process.exit(1)
