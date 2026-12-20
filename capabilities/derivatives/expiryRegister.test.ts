import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * derivatives 临时件到期清单的**棘轮**（设计 §11.5）。
 *
 * 四个判据（架构师 2026-12-19 裁定 / G11-4）：
 * 1. G11-4 已完成：`capabilities/data-sources` 里持仓解析器符号 0 命中；
 * 2. `fearGreedSnapshotPolicy` 在 derivatives 包内 0 命中（情绪五档只能走注入端口）；
 * 3. 依赖单向：derivatives 不 import sentiment；sentiment 对 derivatives 只经公开入口取；
 * 4. 产品侧转发壳已按 C8 删旧（0 存在）；README 的端口/到期登记齐。
 */
const ROOT = join(import.meta.dirname, '../..')

const PRODUCT_FORWARD_SHELLS = [
  'products/market-intelligence/contracts/footprintDensity.ts',
  'products/market-intelligence/contracts/longShortRatio.ts',
  'products/market-intelligence/contracts/liquidationMapReference.ts',
  'products/market-intelligence/contracts/cockpitRisk.ts',
  'products/market-intelligence/contracts/openInterestHistory.ts',
  'products/market-intelligence/contracts/openInterestPositioning.ts',
  'products/market-intelligence/contracts/fundingRateHistoryContracts.ts'
] as const

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) { walk(full, out); continue }
    if (/\.(?:ts|tsx|mts)$/u.test(entry.name) && !/\.test\./u.test(entry.name)) out.push(full)
  }
  return out
}

function productionFilesOf(relativeDir: string): string[] {
  return walk(join(ROOT, relativeDir))
    .map((full) => relative(ROOT, full).split(sep).join('/'))
}

describe('derivatives 临时件与到期登记', () => {
  it('G11-4 已清零：data-sources 里持仓解析器符号 0 命中', () => {
    const files = productionFilesOf('capabilities/data-sources')
    const hits = files.filter((file) =>
      /binanceFuturesPositioningParser|parseBinanceFundingRatePayload/u.test(readFileSync(join(ROOT, file), 'utf8'))
    )
    expect(hits).toEqual([])
  })

  it('derivatives 包内 fearGreedSnapshotPolicy 0 命中，情绪五档走注入端口', () => {
    const files = productionFilesOf('capabilities/derivatives')
    expect(files.filter((file) => /fearGreedSnapshotPolicy/u.test(readFileSync(join(ROOT, file), 'utf8')))).toEqual([])
    const port = readFileSync(join(ROOT, 'capabilities/derivatives/contracts/sentimentBucketPort.ts'), 'utf8')
    expect(port).toContain('sentimentBucketPolicy')
    expect(port).toContain('sentiment-bucket-policy-unregistered')
  })

  it('依赖单向：derivatives 不 import sentiment；sentiment 只经 derivatives 公开入口取', () => {
    const derivatives = productionFilesOf('capabilities/derivatives')
    const derivativesImportingSentiment = derivatives.filter((file) =>
      /(?:from\s+|import\s*\(\s*)['"]@capabilities\/sentiment/u.test(readFileSync(join(ROOT, file), 'utf8'))
    )
    expect(derivativesImportingSentiment).toEqual([])
    const sentiment = productionFilesOf('capabilities/sentiment')
    const deepImports = sentiment.flatMap((file) =>
      [...readFileSync(join(ROOT, file), 'utf8').matchAll(/(?:from\s+|import\s*\(\s*)['"](@capabilities\/derivatives[^'"]*)['"]/gu)]
        .map((match) => match[1]!)
        .filter((specifier) => specifier !== '@capabilities/derivatives' && specifier !== '@capabilities/derivatives/browser')
        .map((specifier) => `${file} -> ${specifier}`)
    )
    expect(deepImports).toEqual([])
  })

  it('产品侧 7 个转发壳已按 C8 删旧，全部不存在', () => {
    for (const shell of PRODUCT_FORWARD_SHELLS) {
      expect(existsSync(join(ROOT, shell)), `${shell} 仍存在`).toBe(false)
    }
  })

  it('T1 文案端口已拆：包内与产品装配不再出现 DerivativesUiText / 产品文案解析器', () => {
    const files = productionFilesOf('capabilities/derivatives')
    const hits = files.filter((file) =>
      /DerivativesUiText|resolveProductTextKey|useProductTextKey/u.test(readFileSync(join(ROOT, file), 'utf8'))
    )
    expect(hits).toEqual([])
  })

  it('T1 productText 里 derivatives 段 0 命中（两语四块 + 两张原因码表）', () => {
    const source = readFileSync(
      join(ROOT, 'products/market-intelligence/desktop/shared/i18n/productText.ts'),
      'utf8'
    )
    const blockKeys = [...source.matchAll(/^\s*(cockpit|cockpitDrawer|signalAnalysis|positioning|failureReasons):/gmu)]
      .map((match) => match[1])
    expect(blockKeys).toEqual([])
    expect(source).not.toContain('reasons: signalTriggerReasonText')
    expect(source).not.toMatch(/\b(?:stoppedReasons|boardReasons)\s*:/u)
  })

  it('T2 读数端口已拆：包内与产品不再出现 DerivativesReadRuntime / readRuntime 注入', () => {
    const files = productionFilesOf('capabilities/derivatives')
      .concat(productionFilesOf('products/market-intelligence/desktop/features/industry/cockpit'))
      .concat(productionFilesOf('products/market-intelligence/desktop/features/industry/positioning'))
      .concat(['products/market-intelligence/desktop/pages/intelligence/CryptoIntelligenceDashboard.tsx'])
    const hits = files.filter((file) =>
      /DerivativesReadRuntime|derivativesReadRuntime|\breadRuntime\b/u.test(readFileSync(join(ROOT, file), 'utf8'))
    )
    expect(hits).toEqual([])
  })

  it('T2 包内客户端不写产品 id：derivatives 生产文件 market-intelligence 0 命中', () => {
    const files = productionFilesOf('capabilities/derivatives')
    const hits = files.filter((file) =>
      /market-intelligence/u.test(readFileSync(join(ROOT, file), 'utf8'))
    )
    expect(hits).toEqual([])
  })

  it('T3 端口已拆：包内与产品不再出现 zodiac 注入与 CardZodiacMark 适配层', () => {
    const files = productionFilesOf('capabilities/derivatives')
      .concat(productionFilesOf('products/market-intelligence/desktop/features/industry/cockpit'))
      .concat(productionFilesOf('products/market-intelligence/desktop/features/industry/positioning'))
      .concat(['products/market-intelligence/desktop/pages/intelligence/CryptoIntelligenceDashboard.tsx'])
    const hits = files.filter((file) =>
      /DerivativesZodiacPair|DerivativesZodiacProps|CardZodiacMark/u
        .test(readFileSync(join(ROOT, file), 'utf8'))
    )
    expect(hits).toEqual([])
    expect(existsSync(join(ROOT, 'capabilities/derivatives/ui/cockpit/assets/perp-zodiac-dog.jpg'))).toBe(false)
    expect(existsSync(join(ROOT, 'assets/avatars/zodiac-dog.jpg'))).toBe(true)
  })

  it('T4 端口已拆：包内与产品不再出现 sideDrawer 注入与 MiSideDrawer 适配层', () => {
    const files = productionFilesOf('capabilities/derivatives')
      .concat(productionFilesOf('products/market-intelligence/desktop/features/industry/cockpit'))
      .concat(productionFilesOf('products/market-intelligence/desktop/features/industry/positioning'))
      .concat(['products/market-intelligence/desktop/pages/intelligence/CryptoIntelligenceDashboard.tsx'])
    const hits = files.filter((file) =>
      /DerivativesSideDrawerProps|MiSideDrawer/u.test(readFileSync(join(ROOT, file), 'utf8'))
    )
    expect(hits).toEqual([])
    expect(existsSync(join(ROOT, 'products/market-intelligence/desktop/pages/intelligence/MiSideDrawer.tsx'))).toBe(false)
  })

  it('T5 端口已拆：包内与产品不再出现 signalDetail 注入与 DerivativesSignalDetailProps', () => {
    const files = productionFilesOf('capabilities/derivatives')
      .concat(productionFilesOf('products/market-intelligence/desktop/features/industry/cockpit'))
      .concat(productionFilesOf('products/market-intelligence/desktop/features/industry/positioning'))
      .concat(['products/market-intelligence/desktop/pages/intelligence/CryptoIntelligenceDashboard.tsx'])
    const hits = files.filter((file) => {
      const source = readFileSync(join(ROOT, file), 'utf8')
      return /DerivativesSignalDetailProps|\bsignalDetail\b/u.test(source)
    })
    expect(hits).toEqual([])
    expect(readFileSync(join(ROOT, 'capabilities/derivatives/ui/positioning/positioningSignalDialog.tsx'), 'utf8'))
      .toContain("@platform/ui/components/signal-detail")
  })

  it('T6 导航保留：包内不出现 menuId / openIntelligenceSourcesSettings，只调注入端口', () => {
    const files = productionFilesOf('capabilities/derivatives')
    const hits = files.filter((file) =>
      /menuId|openIntelligenceSourcesSettings/u.test(readFileSync(join(ROOT, file), 'utf8'))
    )
    expect(hits).toEqual([])
  })

  it('T7 收口：DerivativesUiRuntime / Provider / 产品装配符号全仓生产代码 0 命中', () => {
    const files = ['capabilities', 'platform', 'products', 'apps', 'scripts']
      .flatMap(dir => productionFilesOf(dir))
    const hits = files.filter((file) =>
      /DerivativesUiRuntime|DerivativesUiProvider|useDerivativesUi|cockpitUiRuntime|cockpitTestUi|derivativesReadRuntime/u
        .test(readFileSync(join(ROOT, file), 'utf8'))
    )
    expect(hits).toEqual([])
    expect(existsSync(join(ROOT, 'capabilities/derivatives/ui/runtime.tsx'))).toBe(false)
    expect(existsSync(join(ROOT, 'products/market-intelligence/desktop/features/industry/cockpit/cockpitUiRuntime.ts'))).toBe(false)
    expect(existsSync(join(ROOT, 'products/market-intelligence/desktop/features/industry/cockpit/cockpitTestUi.ts'))).toBe(false)
  })

  it('README 登记了端口与到期项', () => {
    const readme = readFileSync(join(ROOT, 'capabilities/derivatives/README.md'), 'utf8')
    for (const token of ['SentimentBucketPolicy', '永久', 'C8', 'G11-4', 'fearGreedSnapshotPolicy', '转发壳']) {
      expect(readme, `README 缺 ${token}`).toContain(token)
    }
  })

  it('B1-derivatives-2：fundingDomainContext 与投影用例迁出产品，包内不引用产品上下文', () => {
    for (const removed of [
      'products/market-intelligence/service/intelligence/public-query/fundingDomainContext.ts',
      'products/market-intelligence/service/intelligence/public-query/openInterestFacts.test.ts',
      'products/market-intelligence/service/intelligence/public-query/marketAnalysisContextProjection.crowding.test.ts'
    ]) {
      expect(existsSync(join(ROOT, removed)), `${removed} 仍存在`).toBe(false)
    }
    expect(existsSync(join(ROOT, 'capabilities/derivatives/analysis/fundingDomainContext.ts'))).toBe(true)
    expect(existsSync(join(ROOT, 'capabilities/derivatives/analysis/fundingDomainProjection.ts'))).toBe(true)
    const files = productionFilesOf('capabilities/derivatives')
    const hits = files.filter((file) =>
      /products\/|marketAnalysisContext|publicQueryService/u.test(readFileSync(join(ROOT, file), 'utf8'))
    )
    expect(hits).toEqual([])
  })
})
