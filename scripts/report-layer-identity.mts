#!/usr/bin/env tsx
/**
 * G7 **报告**（不是守卫、不进 `verify`）：按目录输出三列，用来判一个目录能不能搬进能力层。
 *
 * 判据（`three-layer-topology.md` v3 §6.1）：某目录可搬 ⟺
 *   ① 符号闭包里没有产品身份符号；
 *   ② 「活跃提交」= 0；
 *   ③ 它的 `index.ts` 公开面只出现事实类型。
 * 三列都由本脚本机械算出，不再靠人 grep——靠人的那份判据，换个人就换一个结论。
 *
 * **② 的分档**（v3 §6.1 裁定，2026-12-15）：
 *   - 合并提交 `--no-merges` 不计：它的改动已在支线提交里各记一次，重复计数没有分辨力；
 *   - **批量提交**（单笔改动 ≥ `BULK_THRESHOLD` 个文件）单列 `bulk`，**不计入「活跃」**，但要打印出来：
 *     发布与大迁移都在这一档（`c42ce4938` 是单亲 squash、一笔 2944 个文件，`--no-merges` 排不掉它）；
 *   - 其余提交计入 `edit`。判据只认 `edit`，`bulk` 只作线索。
 *   不按「提交标题里有 Release」排除：那是措辞判据，本仓明文不许用措辞判内容，且换个写法就绕过。
 *
 * **① 的产品身份符号**（v3 §4.4 第 1 条）：岗位角色名（生肖名、职业名）**可以**进能力层，
 * 所以 `zodiac` / `十二生肖` 不在正则里；不许进能力层的是产品 id、页面/路由、文案键、菜单 id、
 * 殿 / 工作日志演职员。改这条正则等于改判据，改之前先改 v3。
 *
 * 校准值：`askbot` ①4/73、`cockpit` ①0/18、两者 ②edit=0（发布批 `bulk` 不计）。
 * `--self-check` 会把这两条跑一遍：报告自己的判据坏了（正则写错、路径改了）时会红，
 * 而不是安静地印一排 0 让人以为「都干净」。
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
export const WINDOW = '30 days ago'
/** 单笔改动多少个文件算「批量」。依据见 v3 §6.1 的双峰分布（常规最大 36、整批最小 117，取 100 无重叠）。 */
export const BULK_THRESHOLD = 100
/**
 * ① 的产品身份符号。**没有** `zodiac` / `十二生肖`：v3 §4.4 第 1 条把岗位角色名放进了能力层。
 * 留下的四类：殿/场次/演职员、产品文案键、页面路径、产品 i18n 表。
 */
export const PRODUCT_IDENTITY = /workLogActors|productText|desktop\/pages|desktop\/shared\/i18n/u
/** ①命中时用来解释「命中的是哪一类」——只解释计数，判据仍是上面那条正则。 */
export const IDENTITY_TOKENS = [
  'workLogActors',
  'productText',
  'desktop/pages',
  'desktop/shared/i18n'
] as const
const CODE_FILE = /\.(?:ts|tsx|mts|cts)$/u

export type CommitScale = { sha: string; files: number }
export type Activity = { edit: number; bulk: CommitScale[] }

export type DirReport = {
  dir: string
  files: number
  identityFiles: number
  identityTokens: string[]
  activity: Activity
  entry?: { file: string; exportedTypes: string[]; identityTokens: string[] }
}

export function matchesProductIdentity(source: string): boolean {
  return PRODUCT_IDENTITY.test(source)
}

export function matchedTokens(source: string): string[] {
  return IDENTITY_TOKENS.filter((token) => source.includes(token))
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

export function identityFileCount(absoluteDir: string): number {
  return filesIn(absoluteDir).filter((file) => CODE_FILE.test(file) && matchesProductIdentity(sourceOf(file))).length
}

/**
 * 单笔提交改了多少个文件（一行一个路径）。
 *
 * 用 `--name-only` 而不是 `--numstat`：后者为了算行数要读所有 blob，一笔 2944 文件的发布要 1.5 秒，
 * 而这里只需要「改了几个文件」；`commitScales()` 数的也是 `--name-only`，两边必须同一把尺子。
 */
export function commitFiles(sha: string): number {
  const out = execFileSync('git', ['show', '--name-only', '--format=', sha], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  })
  return out.split('\n').filter((line) => line.trim() !== '').length
}

/**
 * 窗口内每笔提交的规模，**一次 git 调用**取完。
 *
 * 不能只数「这个目录下的文件」：判据是「这一笔整体改了 ≥100 个文件」，只数目录内的话，
 * 一笔 2944 文件的发布在某个目录里只剩 1–2 个文件，会被误判成常规编辑。
 */
export function commitScales(since: string = WINDOW): Map<string, number> {
  const out = execFileSync('git', ['log', `--since=${since}`, '--no-merges', '--format=@@%H', '--name-only'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  })
  const scales = new Map<string, number>()
  let current: string | undefined
  for (const line of out.split('\n')) {
    if (line.startsWith('@@')) {
      current = line.slice(2).trim()
      scales.set(current, 0)
      continue
    }
    if (current === undefined || line.trim() === '') continue
    scales.set(current, (scales.get(current) ?? 0) + 1)
  }
  return scales
}

/** ②分档：≥阈值进 `bulk`（不计入「活跃」），其余进 `edit`。纯函数，夹具可判。 */
export function classifyCommits(
  shas: readonly string[],
  scales: ReadonlyMap<string, number>,
  threshold: number = BULK_THRESHOLD
): Activity {
  const bulk: CommitScale[] = []
  let edit = 0
  for (const sha of shas) {
    const files = scales.get(sha) ?? 0
    if (files >= threshold) bulk.push({ sha, files })
    else edit += 1
  }
  return { edit, bulk }
}

/** 一个目录在窗口内的活动量：先取触碰它的提交，再用全仓规模分档。 */
export function activityFor(relativeDir: string, since: string = WINDOW): Activity {
  const out = execFileSync('git', ['log', `--since=${since}`, '--no-merges', '--format=%H', '--', relativeDir], {
    cwd: ROOT,
    encoding: 'utf8'
  })
  const shas = out.split('\n').map((line) => line.trim()).filter((line) => line !== '')
  return classifyCommits(shas, commitScales(since))
}

/** ③ 公开面：`index.ts` 是否存在、导出的类型名、以及这个面里有没有产品身份符号。 */
function entrySurface(absoluteDir: string): DirReport['entry'] {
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

export function report(relativeDir: string): DirReport {
  const absoluteDir = join(ROOT, relativeDir)
  const all = filesIn(absoluteDir)
  const entry = entrySurface(absoluteDir)
  return {
    dir: relativeDir,
    files: all.length,
    identityFiles: identityFileCount(absoluteDir),
    identityTokens: matchedTokens(all.map(sourceOf).join('\n')),
    activity: activityFor(relativeDir),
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

function entryLabel(entry: DirReport['entry']): string {
  if (entry === undefined) return '无 index.ts（未定公开面）'
  if (entry.identityTokens.length > 0) return `是（${entry.identityTokens.join('、')}）`
  return `否（导出类型 ${entry.exportedTypes.length} 个）`
}

function printTable(reports: readonly DirReport[]): void {
  const width = Math.max(40, ...reports.map((item) => item.dir.length))
  const header = [
    '目录'.padEnd(width),
    '文件'.padStart(6),
    '①身份符号'.padStart(10),
    '②活跃提交'.padStart(11),
    'bulk（不计）'.padStart(12),
    '③index.ts 面'
  ].join('  ')
  console.log(header)
  console.log('-'.repeat(header.length + 6))
  for (const item of reports) {
    console.log(
      [
        item.dir.padEnd(width),
        String(item.files).padStart(6),
        String(item.identityFiles).padStart(10),
        String(item.activity.edit).padStart(11),
        String(item.activity.bulk.length).padStart(12),
        entryLabel(item.entry)
      ].join('  ')
    )
  }
  const bulked = reports.filter((item) => item.activity.bulk.length > 0)
  if (bulked.length > 0) {
    console.log('')
    for (const item of bulked) {
      const list = item.activity.bulk.map((entry) => `${entry.sha.slice(0, 9)}（${entry.files} 文件）`).join('、')
      console.log(`[bulk] ${item.dir} ← ${list}`)
    }
  }
  console.log('')
  console.log(
    `判据：①=0 且 ②活跃=0 且 ③index.ts 面干净。批量阈值 ${BULK_THRESHOLD} 文件/笔（单笔 ≥ 阈值的提交不计入②，只列在这里）。`
  )
}

/** 校准：判据自己坏了（正则写错、路径改了）时这里会红，而不是印一排 0。 */
const CALIBRATION: ReadonlyArray<{ dir: string; identityFiles: number; edit: number }> = [
  { dir: `${INTELLIGENCE_ROOT}/askbot`, identityFiles: 4, edit: 0 },
  { dir: `${INTELLIGENCE_ROOT}/cockpit`, identityFiles: 0, edit: 0 }
]

function main(): void {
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
  if (json) {
    console.log(JSON.stringify(reports, null, 2))
  } else {
    console.log(`[layer-identity] 窗口：git log --since='${WINDOW}' --no-merges；身份符号：${PRODUCT_IDENTITY.source}`)
    printTable(reports)
  }

  if (selfCheck) {
    let failed = false
    for (const expectation of CALIBRATION) {
      const actual = report(expectation.dir)
      if (actual.identityFiles !== expectation.identityFiles || actual.activity.edit !== expectation.edit) {
        failed = true
        console.error(
          `[layer-identity] ✗ 校准值不符：${expectation.dir} 期望 ①${expectation.identityFiles} ②edit${expectation.edit}，` +
            `实测 ①${actual.identityFiles} ②edit${actual.activity.edit}`
        )
      }
    }
    if (failed) {
      console.error(
        '[layer-identity] 若这个目录真的变了，先改 three-layer-topology.md 的基准，再改本脚本——不要在报告坏掉时相信一排 0。'
      )
      process.exit(1)
    }
    console.log(
      `[layer-identity] ✓ 校准值一致：${CALIBRATION.map((item) => `${item.dir.split('/').pop()} ①${item.identityFiles} ②edit${item.edit}`).join('、')}`
    )
  }
}

if (process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1].split('/').pop() ?? '')) {
  main()
}
