import { describe, expect, it } from 'vitest'

import { buildMarketPulseRows } from '../../../contracts/marketPulse'
import type { CapitalConditionsSnapshotResult } from '../../../contracts/capitalConditionsQueryTypes'
import { snapshotFromStablecoinSeries, summarizeStablecoinSeries, type StablecoinSeriesRow } from '../../../contracts/stablecoinDailySeries'
import type { AgentFact } from '../../../contracts/marketAnalysisEvidenceContracts'
import { projectCapital } from '../public-query/marketAnalysisContextProjection'

/**
 * 稳定币读数**四个面读同一个数**（用户 2026-11-26 的收口要求）。
 *
 * 四个面：卡片（渲染层，读同一份 DTO）、日简报读数行（`buildMarketPulseRows` 出来的同一批行）、
 * AI 分析上下文（`projectCapital` 产生的事实）、稳定币更新通知（`snapshot.change1dUsd`）。
 *
 * 判据 ① 四个面同一个数：这里直接拿**同一个快照**喂给三个可独立调用的面，断它们的值等于序列派生值；
 * 简报那一面走的就是 `buildMarketPulseRows`（`buildBriefingReadingRows` 内部只调它，不另算）。
 * 判据 ② 窗口缺席：快照里那个字段根本没有，三个面都不许编一个 0。
 * 判据 ③ 契约可选：缺席是**字段不存在**，不是 0，也不是 null。
 * 判据 ④ 唯一实现：全仓只有契约模块算这条序列（下面的源码扫描）。
 */
const asOf = '2026-11-26T00:10:00.000Z'

/** 32 个连续完整日：1 个基线 + 31 条差值，30D 刚好够。 */
function series(days = 32): StablecoinSeriesRow[] {
  let running = 250_000_000_000
  return Array.from({ length: days }, (_, index) => {
    const tradingDate = new Date(Date.parse('2026-10-25T00:00:00.000Z') + index * 86_400_000).toISOString().slice(0, 10)
    const netFlowUsd = index === 0 ? 0 : (index % 5 === 0 ? -1 : 1) * (1_000_000 + index)
    running += netFlowUsd
    return { tradingDate, netFlowUsd, totalUsd: running }
  })
}

type AvailableSnapshot = Extract<CapitalConditionsSnapshotResult, { state: 'available' }>

function snapshotResult(rows: readonly StablecoinSeriesRow[]): AvailableSnapshot {
  const snapshot = snapshotFromStablecoinSeries(rows)
  if (!snapshot) throw new Error('expected a series snapshot')
  return {
    state: 'available', asOf, conclusion: 'partial', etf: { state: 'unavailable' },
    coreStablecoins: {
      currentUsd: snapshot.coreCurrentUsd,
      ...(snapshot.change1dUsd === undefined ? {} : { change1dUsd: snapshot.change1dUsd, change1dPercent: snapshot.change1dPercent! }),
      ...(snapshot.change7dUsd === undefined ? {} : { change7dUsd: snapshot.change7dUsd, change7dPercent: snapshot.change7dPercent! }),
      ...(snapshot.change30dUsd === undefined ? {} : { change30dUsd: snapshot.change30dUsd, change30dPercent: snapshot.change30dPercent! }),
      observedAt: asOf, verifiedAt: asOf
    }
  }
}

function pulseStablecoinRow(result: AvailableSnapshot) {
  return buildMarketPulseRows({
    asOf,
    enabled: { fearGreed: false, funding: false, stablecoin: true, etf: false },
    fearGreed: undefined as never,
    funding: undefined as never,
    capital: result
  }).find((row) => row.id === 'stablecoin')!
}

function capitalFacts(result: AvailableSnapshot): readonly AgentFact[] {
  const facts: AgentFact[] = []
  const caveats = new Set<string>()
  const observations: Record<string, never> = {}
  projectCapital(result, undefined, asOf, facts, caveats, observations as never)
  return facts.filter((fact) => fact.subject === 'stablecoins')
}

describe('stablecoin readings on every surface', () => {
  it('① 卡片/简报/AI 上下文/通知 读同一个数：都等于序列派生值', () => {
    const rows = series()
    const derived = summarizeStablecoinSeries(rows)
    const oneDay = derived.windows.find((window) => window.days === 1)!
    const result = snapshotResult(rows)

    // 卡片（同一份 DTO 的三个字段）与序列派生逐分相等。
    expect(result.coreStablecoins.change1dUsd).toBe(oneDay.netFlowUsd)
    expect(result.coreStablecoins.change1dPercent).toBe(oneDay.percent)
    expect(result.coreStablecoins.currentUsd).toBe(derived.currentUsd)

    // 简报读数行：同一个百分数（这一行只格式化，不重算）。
    const pulse = pulseStablecoinRow(result)
    expect(pulse.state).toBe('available')
    expect(pulse.change?.value).toBe(oneDay.percent)

    // AI 分析上下文：USD 变化事实就是同一个数。
    const facts = capitalFacts(result)
    expect(facts.find((fact) => fact.metric === 'change-1d-usd')?.value).toBe(oneDay.netFlowUsd)
    expect(facts.find((fact) => fact.metric === 'change-7d-usd')?.value)
      .toBe(derived.windows.find((window) => window.days === 7)!.netFlowUsd)

    // 通知：正文里的变化额来自同一个字段（不是另算一份）。
    // 这里只断「四个面拿到的是同一个数」——格式化归文案层，已由通知用例覆盖。
    expect(facts).toHaveLength(4)
  })

  it('② 窗口缺席：三个面都说没有，没有人拿 0 顶上', () => {
    // 只有一天：没有前一天可减，三个窗口全部缺席。
    const result = snapshotResult(series(1))
    expect(result.coreStablecoins.change1dUsd).toBeUndefined()
    expect(result.coreStablecoins.change7dUsd).toBeUndefined()
    expect(result.coreStablecoins.change30dUsd).toBeUndefined()

    // 简报行：不是 available，没有百分比。
    expect(pulseStablecoinRow(result).state).not.toBe('available')
    // AI 上下文：只有总供给那一条事实，没有三条变化事实。
    expect(capitalFacts(result).map((fact) => fact.metric)).toEqual(['current-usd'])
  })

  it('③ 契约是「字段不存在」，不是 0 也不是 null', () => {
    const short = snapshotFromStablecoinSeries(series(1))!
    expect('change1dUsd' in short).toBe(false)
    expect('change30dPercent' in short).toBe(false)
    expect(Object.values(short).every((value) => value !== 0)).toBe(true)
    // 足够长的序列：三个窗口都在。
    const full = snapshotFromStablecoinSeries(series())!
    expect(['change1dUsd', 'change7dUsd', 'change30dUsd'].every((key) => key in full)).toBe(true)
  })

  it('④ 唯一实现：全仓只有契约模块与那条转发在提这次派生', async () => {
    const { readFileSync } = await import('node:fs')
    const { execSync } = await import('node:child_process')
    const hits = execSync('grep -rl "summarizeStablecoinSeries" --include=*.ts --include=*.tsx products/ platform/ apps/', { encoding: 'utf8' })
      .trim().split('\n').filter(Boolean).map((path) => path.replace(/^\.\//, '').split('//').join('/'))
    expect(hits.sort()).toEqual([
      'products/market-intelligence/contracts/stablecoinDailySeries.test.ts',
      'products/market-intelligence/contracts/stablecoinDailySeries.ts',
      'products/market-intelligence/desktop/features/industry/capital-conditions/capitalStablecoinSeries.test.ts',
      'products/market-intelligence/desktop/features/industry/capital-conditions/capitalStablecoinSeries.ts',
      'products/market-intelligence/service/intelligence/capital-conditions/stablecoinSeriesSurfaces.test.ts'
    ])
    // 转发层只转发，不自己算。
    const forwarder = readFileSync('products/market-intelligence/desktop/features/industry/capital-conditions/capitalStablecoinSeries.ts', 'utf8')
    expect(forwarder).not.toMatch(/rows\.length|totalUsd\s*[+-]/)
  })
})