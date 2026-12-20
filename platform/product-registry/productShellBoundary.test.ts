import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'
import ts from 'typescript'

import { REPO_ROOT } from './boundaryScan'

/**
 * G20 产品壳子守卫（§4.1.7 / §4.1.8 / §4.1.10 / §4.1.15 ③）。
 *
 * 最终产品只应是机箱壳子：`products/<id>/service/` 只留薄装配，分析 / 采集 / workLog / 工具目录都归
 * 平台或能力。这里把「什么时候算退回壳子」钉成可判定的五条：
 *
 * 1. `products/<id>/service/**` 的生产源码不再出现禁用壳名（`analysisOrchestrator`、`analysisRun*`、
 *    `*Trigger*`、`intelligencePipeline`、`workLogStore`、`workLogWritePoints`、`sourceRuntimeOrchestrator`、
 *    `sourceCatalog`、`providerRegistry`、`marketAnalysisRepository`、`capabilityCatalog`、`agent-capabilities`）。
 *    清理尚未完成，所以有一份**只许降不许涨**的基线 `g20-service-baseline.json`；删掉一个文件必须同笔删行，
 *    新增任何命中禁用名的生产文件即红。`service/bootstrap.ts` 与 `service/wiring/**` 是设计允许的薄装配。
 * 2. 已删的 `service/intelligence/analysis/` 目录不许回来；旧提示词 / 旧线 / 旧驱动（四个源文件 + 符号）
 *    在 `service/**` 生产源码里 0 命中。
 * 3. `products/market-intelligence/{tools,prompts,workflows,skills,agents}` 必须空（不存在或 0 文件）。
 * 4. `product.manifest.ts` 不得再出现 `tools|skills|workflows|jobHandlers|notificationEvents|eventTopics|
 *    productAgentTools|migrations` 这些字段。
 * 5. `products/market-intelligence/contracts/` 的非测试文件只保留 8 个允许项（IPC / 路由 / 展示 / 默认助手）。
 *
 * 扫描对象是**生产源码**（非 `.test.ts`/`.test.tsx`），与体积、指标码等守卫同一口径；测试文件仍会随
 * 最终清理移出 `service/`，但这里只管壳名有没有退回生产代码。
 *
 * 判据不是只对真实树断言「没有」——下半部分的反向夹具把违规文件真的放回临时树，验证扫描会判红；
 * 真树上的「放回即红」另由提交前手工复跑一次并贴出原始输出。
 */
const PRODUCT_ID = 'market-intelligence'
const PRODUCT_ROOT = join(REPO_ROOT, 'products', PRODUCT_ID)
const SERVICE_ROOT = join(PRODUCT_ROOT, 'service')
const CONTRACTS_ROOT = join(PRODUCT_ROOT, 'contracts')
const BASELINE_PATH = join(REPO_ROOT, 'platform', 'product-registry', 'g20-service-baseline.json')

const BANNED_SERVICE_PATH_TOKENS = [
  'analysisOrchestrator',
  'analysisRun',
  'Trigger',
  'intelligencePipeline',
  'workLogStore',
  'workLogWritePoints',
  'sourceRuntimeOrchestrator',
  'sourceCatalog',
  'providerRegistry',
  'marketAnalysisRepository',
  'capabilityCatalog',
  'agent-capabilities'
] as const

const LEGACY_SYMBOLS: ReadonlyArray<Readonly<{ label: string; re: RegExp }>> = [
  { label: 'analysisModelPrompt|buildAnalysisMessages', re: /\b(?:analysisModelPrompt|buildAnalysisMessages)\b/u },
  { label: 'marketAnalysisLine|analysisLineRegistry|lineFor(', re: /\b(?:marketAnalysisLine|analysisLineRegistry)\b|lineFor\(/u },
  { label: 'analysisOrchestrator|ProductAnalysisDriver|AnalysisRunDriver', re: /\banalysisOrchestrator\b|\b(?:ProductAnalysisDriver|AnalysisRunDriver)\b/u }
]

const LEGACY_FILE_NAMES = [
  'analysisModelPrompt.ts',
  'marketAnalysisLine.ts',
  'analysisLineRegistry.ts',
  'analysisOrchestrator.ts',
  'analysisOrchestratorDeps.ts'
] as const

const SHELL_DIRS = ['tools', 'prompts', 'workflows', 'skills', 'agents'] as const

const FORBIDDEN_MANIFEST_KEYS = [
  'tools',
  'skills',
  'workflows',
  'jobHandlers',
  'notificationEvents',
  'eventTopics',
  'productAgentTools',
  'migrations'
] as const

const ALLOWED_CONTRACT_FILES = [
  'analysisWorkspaceContracts.ts',
  'intelligenceIpcMethods.ts',
  'intelligencePublicQueryMethods.ts',
  'marketAnalysisChangeViewFields.ts',
  'marketAnalysisIpcContracts.ts',
  'marketAnalysisPredictionViewFields.ts',
  'marketAnalysisTimelineLimits.ts',
  'productAgents.ts'
] as const

function repoRelative(repoRoot: string, absolute: string): string {
  return relative(repoRoot, absolute).split(sep).join('/')
}

/** 生产源码：`.ts`/`.tsx` 且不是测试；跳过依赖目录。 */
function productionFiles(dir: string): string[] {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return []
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules') continue
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...productionFiles(full))
    else if (/\.(?:ts|tsx)$/u.test(name) && !/\.test\.(?:ts|tsx)$/u.test(name)) out.push(full)
  }
  return out
}

/** 含测试在内的全部文件（壳目录非空判据用）。 */
function allFiles(dir: string): string[] {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return []
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules') continue
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...allFiles(full))
    else out.push(full)
  }
  return out
}

function serviceDirs(repoRoot: string): string[] {
  const productsDir = join(repoRoot, 'products')
  if (!existsSync(productsDir)) return []
  return readdirSync(productsDir)
    .filter((name) => name !== 'generated')
    .map((name) => join(productsDir, name, 'service'))
    .filter((dir) => existsSync(dir) && statSync(dir).isDirectory())
}

export type ServicePathViolation = Readonly<{ path: string; tokens: readonly string[] }>

/** G20 ①：产品 service 生产源码里命中禁用壳名的文件。 */
export function servicePathViolations(repoRoot: string): ServicePathViolation[] {
  const out: ServicePathViolation[] = []
  for (const serviceDir of serviceDirs(repoRoot)) {
    for (const file of productionFiles(serviceDir)) {
      const path = repoRelative(repoRoot, file)
      const final = path.slice(path.lastIndexOf('/') + 1)
      if (final === 'bootstrap.ts') continue
      if (path.includes('/service/wiring/')) continue
      const tokens = BANNED_SERVICE_PATH_TOKENS.filter((token) => path.includes(token))
      if (tokens.length > 0) out.push({ path, tokens })
    }
  }
  return out.sort((a, b) => a.path.localeCompare(b.path))
}

/** G20 ②：旧提示词 / 旧线 / 旧驱动符号与旧文件名在 service 生产源码里 0 命中。 */
export function legacySymbolViolations(repoRoot: string): string[] {
  const offenders = new Set<string>()
  for (const serviceDir of serviceDirs(repoRoot)) {
    for (const file of productionFiles(serviceDir)) {
      const path = repoRelative(repoRoot, file)
      if ((LEGACY_FILE_NAMES as readonly string[]).includes(file.slice(file.lastIndexOf('/') + 1))) {
        offenders.add(`${path}: 旧文件名`)
      }
      const source = readFileSync(file, 'utf8')
      for (const pattern of LEGACY_SYMBOLS) {
        if (pattern.re.test(source)) offenders.add(`${path}: ${pattern.label}`)
      }
    }
  }
  return [...offenders].sort()
}

/** G20 ②：已删除的 `service/intelligence/analysis/` 目录不许回来。 */
export function legacyAnalysisDirExists(repoRoot: string): boolean {
  return existsSync(join(repoRoot, 'products', PRODUCT_ID, 'service', 'intelligence', 'analysis'))
}

/** G20 ③：五个壳目录下的任何文件都算违规（测试文件也算，目录本身要求为空）。 */
export function forbiddenShellDirFiles(productRoot: string): string[] {
  return SHELL_DIRS.flatMap((name) => {
    const dir = join(productRoot, name)
    return allFiles(dir).map((file) => repoRelative(productRoot, file))
  }).sort()
}

/** G20 ④：用 TS AST 读 manifest 源码里的对象字面量键，注释里写名字不算。 */
export function forbiddenManifestKeysInSource(source: string): string[] {
  const parsed = ts.createSourceFile('product.manifest.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const found = new Set<string>()
  const visit = (node: ts.Node): void => {
    const key = ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node) || ts.isPropertyDeclaration(node)
      ? (ts.isIdentifier(node.name) ? node.name.text : ts.isStringLiteral(node.name) ? node.name.text : undefined)
      : undefined
    if (key !== undefined && (FORBIDDEN_MANIFEST_KEYS as readonly string[]).includes(key)) found.add(key)
    ts.forEachChild(node, visit)
  }
  visit(parsed)
  return [...found].sort()
}

/** G20 ⑤：contracts/ 的非测试文件只允许那 8 个。 */
export function contractViolations(contractsRoot: string): string[] {
  return productionFiles(contractsRoot)
    .map((file) => repoRelative(contractsRoot, file))
    .filter((path) => !(ALLOWED_CONTRACT_FILES as readonly string[]).includes(path))
    .sort()
}

function readBaseline(): string[] {
  const parsed = JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) as { files?: unknown }
  if (!Array.isArray(parsed.files) || parsed.files.some((item) => typeof item !== 'string')) {
    throw new Error('g20-service-baseline.json 的 files 必须是字符串数组')
  }
  return [...parsed.files].sort()
}

describe('G20 product shell boundary', () => {
  it('service production paths match the shrink-only baseline exactly', () => {
    const actual = servicePathViolations(REPO_ROOT).map((item) => item.path)
    const expected = readBaseline()
    expect(new Set(expected).size, 'g20-service-baseline.json 不得有重复项').toBe(expected.length)
    const added = actual.filter((path) => !expected.includes(path))
    const removed = expected.filter((path) => !actual.includes(path))
    expect(added, `新增了禁用壳名文件（B4-4 应迁走而不是留在 service）：\n${added.join('\n')}`).toEqual([])
    expect(removed, `基线里有文件已不在，请同笔从 g20-service-baseline.json 删除：\n${removed.join('\n')}`).toEqual([])
  })

  it('deleted analysis/ stays absent and legacy prompt/line/driver symbols never return', () => {
    expect(legacyAnalysisDirExists(REPO_ROOT), 'products/market-intelligence/service/intelligence/analysis/ 必须不存在').toBe(false)
    expect(legacySymbolViolations(REPO_ROOT)).toEqual([])
  })

  it('tools/prompts/workflows/skills/agents stay empty', () => {
    expect(forbiddenShellDirFiles(PRODUCT_ROOT)).toEqual([])
  })

  it('product.manifest.ts declares no forbidden shell fields', () => {
    const source = readFileSync(join(PRODUCT_ROOT, 'product.manifest.ts'), 'utf8')
    expect(forbiddenManifestKeysInSource(source)).toEqual([])
  })

  it('contracts/ keeps only the 8 allowed non-test files', () => {
    expect(contractViolations(CONTRACTS_ROOT)).toEqual([])
    expect(productionFiles(CONTRACTS_ROOT)).toHaveLength(8)
  })
})

describe('G20 guard goes red when a shell file is put back', () => {
  const tempRoots: string[] = []
  const tempRepo = (): string => {
    const root = mkdtempSync(join(tmpdir(), 'macrobay-g20-'))
    tempRoots.push(root)
    return root
  }
  afterEach(() => {
    for (const root of tempRoots.splice(0)) rmSync(root, { recursive: true, force: true })
  })

  it('putting analysisModelPrompt.ts / analysisOrchestrator.ts back into service/intelligence/analysis/ is red', () => {
    const root = tempRepo()
    const analysisDir = join(root, 'products', PRODUCT_ID, 'service', 'intelligence', 'analysis')
    mkdirSync(analysisDir, { recursive: true })
    writeFileSync(join(analysisDir, 'analysisOrchestrator.ts'), 'export class ProductAnalysisDriver {}\n')
    writeFileSync(join(analysisDir, 'analysisModelPrompt.ts'), 'export function buildAnalysisMessages() {}\n')

    expect(legacyAnalysisDirExists(root)).toBe(true)
    const legacy = legacySymbolViolations(root)
    expect(legacy).toContain('products/market-intelligence/service/intelligence/analysis/analysisModelPrompt.ts: 旧文件名')
    expect(legacy).toContain('products/market-intelligence/service/intelligence/analysis/analysisOrchestrator.ts: 旧文件名')
    const paths = servicePathViolations(root).map((item) => item.path)
    expect(paths).toContain('products/market-intelligence/service/intelligence/analysis/analysisOrchestrator.ts')

    rmSync(analysisDir, { recursive: true, force: true })
    expect(legacyAnalysisDirExists(root)).toBe(false)
    expect(legacySymbolViolations(root)).toEqual([])
  })

  it('a newly added banned service file, a non-empty shell dir, a forbidden manifest key and a 9th contract are red', () => {
    const root = tempRepo()
    const storeDir = join(root, 'products', PRODUCT_ID, 'service', 'intelligence', 'store')
    mkdirSync(storeDir, { recursive: true })
    writeFileSync(join(storeDir, 'sourceCatalog.ts'), 'export {}\n')
    writeFileSync(join(storeDir, 'workLogStore.ts'), 'export {}\n')
    expect(servicePathViolations(root).map((item) => item.path)).toEqual([
      'products/market-intelligence/service/intelligence/store/sourceCatalog.ts',
      'products/market-intelligence/service/intelligence/store/workLogStore.ts'
    ])

    const productRoot = join(root, 'products', PRODUCT_ID)
    mkdirSync(join(productRoot, 'tools'), { recursive: true })
    writeFileSync(join(productRoot, 'tools', 'provenance-explain.ts'), 'export {}\n')
    expect(forbiddenShellDirFiles(productRoot)).toEqual(['tools/provenance-explain.ts'])

    expect(forbiddenManifestKeysInSource('export const m = { tools: [], agents: [] } as const')).toEqual(['tools'])

    const contractsDir = join(productRoot, 'contracts')
    mkdirSync(contractsDir, { recursive: true })
    writeFileSync(join(contractsDir, 'marketAnalysisContracts.ts'), 'export {}\n')
    expect(contractViolations(contractsDir)).toEqual(['marketAnalysisContracts.ts'])
  })
})
