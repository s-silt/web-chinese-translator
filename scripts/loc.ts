import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

export interface DirMetrics {
  files: number
  lines: number
  bytes: number
}

const BINARY_EXT_RE = /\.(png|svg|gif|ico|woff2?|jpg|jpeg|webp)$/i
const TARGET_DIRS = ['src', 'scripts', 'public'] as const

function walkFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    const st = statSync(full)
    if (st.isDirectory()) out.push(...walkFiles(full))
    else out.push(full)
  }
  return out
}

function addMetrics(target: Record<string, DirMetrics>, key: string, lines: number, bytes: number): void {
  const current = target[key] ?? { files: 0, lines: 0, bytes: 0 }
  current.files += 1
  current.lines += lines
  current.bytes += bytes
  target[key] = current
}

export function collectLocMetrics(root = process.cwd()): {
  byTop: Record<string, DirMetrics>
  bySecond: Record<string, DirMetrics>
  byLocaleSub: Record<string, DirMetrics>
  total: DirMetrics
} {
  const byTop: Record<string, DirMetrics> = {}
  const bySecond: Record<string, DirMetrics> = {}
  const byLocaleSub: Record<string, DirMetrics> = {}
  const total: DirMetrics = { files: 0, lines: 0, bytes: 0 }

  for (const dir of TARGET_DIRS) {
    const abs = join(root, dir)
    for (const file of walkFiles(abs)) {
      const rel = relative(root, file).split('\\').join('/')
      if (BINARY_EXT_RE.test(rel)) continue
      const content = readFileSync(file, 'utf8')
      const lines = content.split(/\r?\n/).length
      const bytes = statSync(file).size
      const parts = rel.split('/')
      const top = parts[0]!
      const second = parts.slice(0, 2).join('/')

      addMetrics(byTop, top, lines, bytes)
      addMetrics(bySecond, second, lines, bytes)
      if (rel.startsWith('src/locales/')) {
        const third = parts.slice(0, 3).join('/')
        addMetrics(byLocaleSub, third, lines, bytes)
      }
      total.files += 1
      total.lines += lines
      total.bytes += bytes
    }
  }

  return { byTop, bySecond, byLocaleSub, total }
}

if (import.meta.main) {
  const metrics = collectLocMetrics()
  if (process.argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify(metrics, null, 2)}\n`)
  } else {
    const rows = [
      ...Object.entries(metrics.bySecond)
        .filter(([k]) => k !== 'src/locales')
        .sort(([a], [b]) => a.localeCompare(b)),
      ...Object.entries(metrics.byLocaleSub).sort(([a], [b]) => a.localeCompare(b)),
      ['src (total)', metrics.byTop['src']!],
      ['scripts (total)', metrics.byTop['scripts']!],
      ['public (total)', metrics.byTop['public']!],
      ['TOTAL', metrics.total],
    ] as const
    process.stdout.write('| Scope | Files | Lines | Bytes |\n|---|---:|---:|---:|\n')
    for (const [scope, m] of rows) {
      process.stdout.write(`| \`${scope}\` | ${m.files} | ${m.lines} | ${m.bytes} |\n`)
    }
  }
}
