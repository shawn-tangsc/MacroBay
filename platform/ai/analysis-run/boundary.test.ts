import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { ANALYSIS_SUMMARY_ENVELOPE_KEYS } from './contracts/analysisSummary'
import { analysisKindOf, isAnalysisKind } from './contracts/analysisKinds'
import { invalidationText, isAnalysisFiniteNumber } from './contracts/analysisOutput'
import {
  CAPABILITY_ROOT,
  PRODUCT_ROOT,
  REPO_ROOT,
  filesUnder,
  importSpecifiers,
  isUnder,
  readScanned,
  resolveSpecifier,
  type ScannedFile
} from '@platform/product-registry/boundaryScan'

const RUNNER_ROOT = 'platform/ai/analysis-run'

/** 平台分析运行器不得 import 能力层或产品层（含生成物）；反向夹具证明判据说得出人话。 */
export function analysisRunLayerViolations(files: readonly ScannedFile[]): string[] {
  const offenders: string[] = []
  for (const { path, source } of files) {
    if (!isUnder(path, RUNNER_ROOT)) continue
    for (const { line, specifier } of importSpecifiers(source)) {
      const target = resolveSpecifier(path, specifier)
      const touchesCapability = (target !== undefined && isUnder(target, CAPABILITY_ROOT)) || specifier.startsWith('@capabilities')
      const touchesProduct = (target !== undefined && isUnder(target, PRODUCT_ROOT))
        || specifier.startsWith('@products')
        || /(?:^|\/)products\//u.test(specifier)
      if (touchesCapability || touchesProduct) {
        offenders.push(`${path}:${line} imports ${specifier}（分析运行器不得 import 能力/产品）`)
      }
    }
  }
  return offenders
}

describe('A0 平台分析运行器边界', () => {
  it('不 import 能力层或产品层（含生成物）', () => {
    const files = readScanned(filesUnder(join(REPO_ROOT, RUNNER_ROOT)))
    expect(files.length).toBeGreaterThan(0)
    expect(analysisRunLayerViolations(files)).toEqual([])
  })

  it('反向跑红：引能力或产品都红灯', () => {
    expect(analysisRunLayerViolations([
      { path: 'platform/ai/analysis-run/fake.ts', source: "export { x } from '@capabilities/briefing/browser'" },
      { path: 'platform/ai/analysis-run/fake.ts', source: "export { x } from '@products/generated/productManifests'" }
    ])).toEqual([
      "platform/ai/analysis-run/fake.ts:1 imports @capabilities/briefing/browser（分析运行器不得 import 能力/产品）",
      "platform/ai/analysis-run/fake.ts:1 imports @products/generated/productManifests（分析运行器不得 import 能力/产品）"
    ])
  })

  it('反向不误红：平台内部 import 通过', () => {
    expect(analysisRunLayerViolations([
      { path: 'platform/ai/analysis-run/fake.ts', source: "export type { x } from '@platform/ai/invocation/structuredModelInvocationTypes'" }
    ])).toEqual([])
  })
})

describe('A0 通用契约边界', () => {
  it('摘要信封键不含能力扩展段', () => {
    for (const key of ['fearGreedWork', 'dragonWork', 'newsInterpretation', 'fundsStory', 'sessionPlan', 'sessionTrace']) {
      expect(ANALYSIS_SUMMARY_ENVELOPE_KEYS as readonly string[]).not.toContain(key)
    }
  })

  it('旧行类别归口与通用数值判定', () => {
    expect(analysisKindOf(undefined)).toBe('market')
    expect(isAnalysisKind('news')).toBe(true)
    expect(isAnalysisKind('unknown')).toBe(false)
    expect(invalidationText('旧文本')).toBe('旧文本')
    expect(isAnalysisFiniteNumber(-0)).toBe(true)
    expect(isAnalysisFiniteNumber(Number.NaN)).toBe(false)
  })
})

describe('A0-3 过渡态到期断言（A9 删干净）', () => {
  it('README 写明过渡态与 A9 删除判据', () => {
    const readme = readFileSync(join(REPO_ROOT, RUNNER_ROOT, 'README.md'), 'utf8')
    expect(readme).toContain('过渡态')
    expect(readme).toContain('A9')
    expect(readme).toContain('analysis/')
  })

  it('产品 analysis/ 文件数不增长（当前过渡预算 179，A9 必须为 0）', () => {
    const dir = join(REPO_ROOT, 'products/market-intelligence/service/intelligence/analysis')
    const files = readdirSync(dir).filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    expect(files.length).toBeLessThanOrEqual(179)
  })

  it('产品适配器已接平台运行外壳（runAnalysisLifecycle + claimAnalysisRun）', () => {
    const adapter = readFileSync(
      join(REPO_ROOT, 'products/market-intelligence/service/intelligence/analysis/analysisOrchestrator.ts'),
      'utf8'
    )
    expect(adapter).toContain('runAnalysisLifecycle')
    expect(adapter).toContain('claimAnalysisRun')
  })
})
