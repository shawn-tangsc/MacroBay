#!/usr/bin/env tsx
/**
 * G7 **报告**（不是守卫、不进 `verify`）：按目录输出三列，用来判一个目录能不能搬进能力层。
 *
 * 判据（`three-layer-topology.md` v2 §4.2 + §8.2）：某目录可搬 ⟺
 *   ① 符号闭包里没有产品身份符号；
 *   ② 最近 30 天没有提交触碰它；
 *   ③ 它的 `index.ts` 公开面只出现事实类型。
 * 三列都由本脚本机械算出，不再靠人 grep——靠人的那份判据，换个人就换一个结论。
 *
 * 校准值（v2 §3.6）：`askbot` ①19/73、`cockpit` ①0/18。`--self-check` 会把这两条跑一遍：
 * 报告的判据自己坏了（正则写错、路径改了）时它会红，而不是安静地印一排 0 让人以为「都干净」。
 *
 * 用法：
 *   pnpm report:layer-identity                      # 情报模块下面每个一级目录
 *   pnpm report:layer-identity askbot cockpit       # 名字（自动补到 intelligence 根下）
 *   pnpm report:layer-identity products/market-intelligence/desktop
 *   pnpm report:layer-identity --json
 *   pnpm report:layer-identity --self-check
 */
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const INTELLIGENCE_ROOT = 'products/market-intelligence/service/intelligence'
const SKIP_DIRS = new Set(['node_modules', 'out', 'dist', 'build', 'coverage', '.git'])
/** v2 §3.6 / §4.2 的产品身份符号。改这里等于改判据，改之前先改那份文档。 */
const PRODUCT_IDENTITY = /workLogActors|zodiac|十二生肖|productText|desktop\/pages|desktop\/shared\/i18n/u
const CODE_FILE = /\.(?:ts|tsx|mts|cts)$/u
const WINDOW = '30 days ago'

type Report = {
  dir: string
  files: number
  identityFiles: number
  identityTokens: string[]
  commits: number
  entry?: { file: string; exportedTypes: string[]; identityTokens: string[] }
}

export function filesIn(dir: string, out: string[] = []): string[] {
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return out
  }
  for (const name of entries) {
    if (SKIP_DIRS.has(name)) continue
    const full = join(dir, name)
    if (statSync(full).isDirectory()) filesIn(full, out)
    else out.push(full)
  }
  return out
}

function sourceOf(file: string): string {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

/** ①里被命中的是哪一类符号——只用来解释计数，判据仍是上面那条正则。 */
const IDENTITY_TOKENS = ['workLogActors', 'zodiac', '十二生肖', 'productText', 'desktop/pages', 'desktop/shared/i18n']

function matchedTokens(source: string): string[] {
  return IDENTITY_TOKENS.filter((token) => source.includes(token))
}

function identityFiles(absoluteDir: string): number {
  return filesIn(absoluteDir)
    .filter((file) => CODE_FILE.test(file) && PRODUCT_IDENTITY.test(sourceOf(file)))
    .length
}

function commitsTouching(relativeDir: string): number {
  const out = execFileSync('git', ['log', `--since=${WINDOW}`, '--format=%h', '--', relativeDir], {
    cwd: ROOT,
    encoding: 'utf8'
  })
  return out.split('\n').filter((line) => line.trim() !== '').length
}

/** ③ 公开面：`index.ts` 是否存在、导出的类型名、以及这个面里有没有产品身份符号。 */
function entrySurface(absoluteDir: string): Report['entry'] {
  for (const name of ['index.ts', 'index.tsx']) {
    const candidate = join(absoluteDir, name)
    try {
      if (!statSync(candidate).isFile()) continue
    } catch {
      continue
    }
    const source = sourceOf(candidate)
    const exportedTypes = [...source.matchAll(/export\s+(?:declare\s+)?(?:type|interface|class)\s+(\w+)/gu)].map(
      (match) => match[1]!
    )
    return { file: name, exportedTypes, identityTokens: matchedTokens(source) }
  }
  return undefined
}

function report(relativeDir: string): Report {
  const absoluteDir = join(ROOT, relativeDir)
  const all = filesIn(absoluteDir)
  const entry = entrySurface(absoluteDir)
  return {
    dir: relativeDir,
    files: all.length,
    identityFiles: identityFiles(absoluteDir),
    identityTokens: matchedTokens(all.map(sourceOf).join('\n')),
    commits: commitsTouching(relativeDir),
    ...(entry === undefined ? {} : { entry })
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function resolveTarget(argument: string): string {
  const direct = argument.replace(/\/+$/u, '')
  if (isDirectory(join(ROOT, direct))) return direct
  const named = `${INTELLIGENCE_ROOT}/${direct}`
  if (isDirectory(join(ROOT, named))) return named
  console.error(`[layer-identity] ✗ 找不到目录：${argument}（也不是 ${INTELLIGENCE_ROOT} 下的名字）`)
  process.exit(1)
}

function defaultTargets(): string[] {
  return readdirSync(join(ROOT, INTELLIGENCE_ROOT))
    .filter((name) => isDirectory(join(ROOT, INTELLIGENCE_ROOT, name)))
    .sort()
    .map((name) => `${INTELLIGENCE_ROOT}/${name}`)
}

function printTable(reports: readonly Report[]): void {
  const width = Math.max(40, ...reports.map((item) => item.dir.length))
  const header = [
    '目录'.padEnd(width),
    '文件'.padStart(6),
    '①身份符号'.padStart(10),
    '②近30天提交'.padStart(12),
    '③index.ts 面'
  ].join('  ')
  console.log(header)
  console.log('-'.repeat(header.length + 6))
  for (const item of reports) {
    const entry = item.entry === undefined
      ? '无 index.ts（未定公开面）'
      : item.entry.identityTokens.length > 0
        ? `是（${item.entry.identityTokens.join('、')}）`
        : `否（导出类型 ${item.entry.exportedTypes.length} 个）`
    console.log(
      [
        item.dir.padEnd(width),
        String(item.files).padStart(6),
        `${item.identityFiles}`.padStart(10),
        String(item.commits).padStart(12),
        entry
      ].join('  ')
    )
  }
}

const argv = process.argv.slice(2)
const json = argv.includes('--json')
const selfCheck = argv.includes('--self-check')
const targets = argv.filter((argument) => !argument.startsWith('--'))
const reportTargets = targets.length > 0 ? targets.map(resolveTarget) : defaultTargets()

if (reportTargets.length === 0) {
  console.error(`[layer-identity] ✗ ${INTELLIGENCE_ROOT} 下没有目录可报。`)
  process.exit(1)
}

const reports = reportTargets.map(report)
if (json) console.log(JSON.stringify(reports, null, 2))
else {
  console.log(`[layer-identity] 窗口：git log --since='${WINDOW}'；身份符号：${PRODUCT_IDENTITY.source}`)
  printTable(reports)
}

if (selfCheck) {
  const expectations: ReadonlyArray<{ dir: string; identityFiles: number }> = [
    { dir: `${INTELLIGENCE_ROOT}/askbot`, identityFiles: 19 },
    { dir: `${INTELLIGENCE_ROOT}/cockpit`, identityFiles: 0 }
  ]
  const failures = expectations.filter(({ dir, identityFiles: expected }) => {
    const actual = report(dir).identityFiles
    if (actual === expected) return false
    console.error(`[layer-identity] ✗ 校准值不符：${dir} 期望 ①${expected}，实测 ①${actual}`)
    return true
  })
  if (failures.length > 0) {
    console.error(
      '[layer-identity] 若这个目录真的变了，先改 three-layer-topology.md §3.6 的基准，再改本脚本——不要在报告坏掉时相信一排 0。'
    )
    process.exit(1)
  }
  console.log('[layer-identity] ✓ 校准值一致：askbot ①19、cockpit ①0（v2 §3.6）')
}
