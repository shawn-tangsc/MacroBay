#!/usr/bin/env tsx
/**
 * 平台侧不许出现产品业务概念（用户 2026-11-08 拍死，契约 §七）。
 *
 * 判据：删掉 `products/` 任一包，平台照样启动，**平台目录里一个产品词不剩**。
 * 这条门禁只管「别再多出来」——现存欠账记在 `scripts/product-vocabulary-baseline.json`，
 * **只许减少**：新文件命中即红，清单里已经清干净的文件也要当场删掉（否则会报过期）。
 *
 * 扫描口径（架构师 2026-12-19 裁定）：
 * - 逐文件逐行判；命中行里 `@products/generated/<路径>` 这一段先剔除再判，文件里还有别的命中照旧红；
 * - 测试（`*.test.*` / `*.spec.*`）、夹具（`__fixtures__/**` / `fixtures/**`）与 JSON 数据件整类退出扫描：
 *   判据是「删掉 `products/` 平台照样启动」，测试不启动、JSON 不发货；它们的 import 边界由
 *   `productBoundary` / `dataLayerBoundary` 管，那两条不动；
 * - `platform/product-registry/boundaryScan.ts` 是扫描器实现本身，`@products/`、`../../products/`
 *   字符串是判据不是依赖——文件级永久豁免，名单有且只有这一个文件（`FILE_EXEMPTIONS`）；
 * - 基线 JSON 为 `{ files, reasons }`：每条欠账必须带「归属 · 原因 · 到期/判据」，漏写理由即红；
 * - 词表按标识符分段（camel/Pascal/snake/hyphen 都算分段），段名大小写不敏感等于 `briefing` /
 *   `sentiment` / `etf` 即命中；`market-intelligence`（含驼峰 `marketIntelligence`）整串命中；
 *   `OI` 只按独立词判；`@products/` 与相对路径 `../.../products/` 命中（生成接缝除外）。
 */
import { readdirSync, readFileSync, type Dirent } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const BASELINE = resolve(ROOT, 'scripts/product-vocabulary-baseline.json')
const PRODUCT_NAME = /market[-_]?intelligence/iu
const PRODUCT_IDENTIFIER_SEGMENTS = new Set(['briefing', 'sentiment', 'etf'])
const IDENTIFIER_WORD = /[A-Za-z][A-Za-z0-9]*/gu
const CAMEL_BOUNDARY = /([a-z0-9])([A-Z])/gu
const ACRONYM_BOUNDARY = /([A-Z]+)([A-Z][a-z])/gu
const RELATIVE_PRODUCTS_IMPORT = /(?:^|['"(\s`])(?:\.\.?\/)+products\//u
const SCAN_ROOTS = ['platform', 'apps/desktop-shell']
const SCAN_FILE_EXTENSIONS = /\.(?:ts|tsx|mts|css|md)$/u
const SKIP_DIRS = new Set(['node_modules', 'out', 'dist', 'build', 'coverage', '.git'])
const GENERATED_SEAM_IN_LINE = /@products\/generated\/[^\s'"`,;)]*/gu
/** 扫描器自身的文件级永久豁免：有且只有这一个文件。 */
export const FILE_EXEMPTIONS: readonly string[] = ['platform/product-registry/boundaryScan.ts']

export function isProductVocabulary(line: string): boolean {
  if (PRODUCT_NAME.test(line) || line.includes('@products/') || RELATIVE_PRODUCTS_IMPORT.test(line)) return true
  if (/\bOI\b/u.test(line)) return true
  for (const identifier of line.match(IDENTIFIER_WORD) ?? []) {
    const segments = identifier
      .replace(ACRONYM_BOUNDARY, '$1 $2')
      .replace(CAMEL_BOUNDARY, '$1 $2')
      .split(/\s+/u)
    if (segments.some((segment) => PRODUCT_IDENTIFIER_SEGMENTS.has(segment.toLowerCase()))) return true
  }
  return false
}

/** 先剔除本行里的 `@products/generated/<路径>` 生成接缝，再按产品词判。 */
export function productVocabularyLine(line: string): boolean {
  return isProductVocabulary(line.replace(GENERATED_SEAM_IN_LINE, ''))
}

export function fileHasProductVocabulary(source: string): boolean {
  return source.split('\n').some((line) => productVocabularyLine(line))
}

export function isExcludedVocabularyFile(repoPath: string): boolean {
  return /(?:^|\/)(?:__fixtures__|fixtures)\//u.test(repoPath)
    || /\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(repoPath)
    || repoPath.endsWith('.json')
}

export function vocabularyOffendersOf(files: readonly { path: string; source: string }[]): string[] {
  const exempt = new Set(FILE_EXEMPTIONS)
  return files
    .filter(({ path, source }) => !exempt.has(path) && !isExcludedVocabularyFile(path) && fileHasProductVocabulary(source))
    .map(({ path }) => path)
}

/** 命中产品词的文件（仓库相对路径），按裁定口径排除测试/夹具/JSON/豁免文件。 */
export function filesWithProductVocabulary(): string[] {
  const offenders: string[] = []
  for (const root of SCAN_ROOTS) scanDirectory(resolve(ROOT, root), offenders)
  return offenders.sort()
}

function scanDirectory(directory: string, offenders: string[]): void {
  let entries: Dirent[]
  try {
    entries = readdirSync(directory, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue
    const fullPath = join(directory, entry.name)
    if (entry.isDirectory()) {
      scanDirectory(fullPath, offenders)
      continue
    }
    const repoPath = relative(ROOT, fullPath).split(sep).join('/')
    if (!SCAN_FILE_EXTENSIONS.test(repoPath)) continue
    if (isExcludedVocabularyFile(repoPath) || FILE_EXEMPTIONS.includes(repoPath)) continue
    if (fileHasProductVocabulary(readFileSync(fullPath, 'utf8'))) offenders.push(repoPath)
  }
}

export function compareWithBaseline(current: readonly string[], baseline: readonly string[]): {
  added: string[]
  stale: string[]
} {
  const known = new Set(baseline)
  const present = new Set(current)
  return {
    added: current.filter((file) => !known.has(file)),
    stale: baseline.filter((file) => !present.has(file))
  }
}

export function baselineReasonProblems(
  files: readonly string[],
  reasons: Readonly<Record<string, string>>
): string[] {
  return files.filter((file) => typeof reasons[file] !== 'string' || reasons[file].trim() === '')
}

type BaselineFile = {
  files?: unknown
  reasons?: unknown
}

function main(): void {
  const raw = JSON.parse(readFileSync(BASELINE, 'utf8')) as BaselineFile
  const baseline = Array.isArray(raw.files) ? raw.files.filter((file): file is string => typeof file === 'string') : []
  const reasons = raw.reasons !== null && typeof raw.reasons === 'object' && !Array.isArray(raw.reasons)
    ? raw.reasons as Record<string, string>
    : {}
  const current = filesWithProductVocabulary()
  const { added, stale } = compareWithBaseline(current, baseline)
  const reasonProblems = baselineReasonProblems(baseline, reasons)
  if (added.length === 0 && stale.length === 0 && reasonProblems.length === 0) {
    console.log(`product-vocabulary: ${current.length} 个文件仍是登记的欠账（清单与理由一致），没有新增。`)
    return
  }
  if (added.length > 0) {
    console.error(`product-vocabulary: ${added.length} 个文件**新**把产品概念写进了平台侧：`)
    for (const file of added) console.error(`  ${file}`)
  }
  if (stale.length > 0) {
    console.error(`product-vocabulary: ${stale.length} 个文件已经从清单里清干净，请把它们从基线删掉（否则清单只增不减）：`)
    for (const file of stale) console.error(`  ${file}`)
  }
  if (reasonProblems.length > 0) {
    console.error(`product-vocabulary: ${reasonProblems.length} 条基线欠账缺理由（每条必须是「归属 · 原因 · 到期/判据」）：`)
    for (const file of reasonProblems) console.error(`  ${file}`)
  }
  process.exit(1)
}

if (process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1].split('/').pop() ?? '')) {
  main()
}
