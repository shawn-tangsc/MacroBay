import { describe, expect, it } from 'vitest'

import { snapshotFromStablecoinSeries } from '../contracts/stablecoinDailySeries'
import type { CapitalConditionsSnapshotResult } from '../contracts/capitalConditionsQueryTypes'
import { buildCapitalStablecoinSignals } from './capitalStablecoinSignal'

/**
 * 资金面那格的写侧：信号在产生时就带「对象 + 摘要」（原产品 store/capitalWorkLogWiring 用例迁回本包）。
 *
 * 写点只把信号带出来的两格照样写进殿行；能力这半负责产出它们：`subjectLabel` / `subjectSummary`
 * 必须来自 `capitalWorkLogContent`，随规则窗口变化（1 日 / 7 日 / 5 日），不是空 `{}`。
 */
const DAY_MS = 86_400_000
const G = 1_000_000_000
const AS_OF = '2026-11-20T03:00:00.000Z'

function snapshotFrom(totals: readonly number[], asOf = AS_OF): CapitalConditionsSnapshotResult {
  const lastMs = Date.parse('2026-11-19T00:00:00.000Z')
  const rows = totals.map((totalUsd, index) => ({
    tradingDate: new Date(lastMs - (totals.length - 1 - index) * DAY_MS).toISOString().slice(0, 10),
    netFlowUsd: index === 0 ? 0 : totalUsd - totals[index - 1]!,
    totalUsd
  }))
  const derived = snapshotFromStablecoinSeries(rows)!
  return {
    state: 'available',
    asOf,
    etf: { state: 'unavailable' },
    coreStablecoins: {
      observedAt: `${rows.at(-1)!.tradingDate}T00:00:00.000Z`,
      verifiedAt: asOf,
      currentUsd: derived.coreCurrentUsd,
      ...(derived.change1dUsd === undefined ? {} : { change1dUsd: derived.change1dUsd }),
      ...(derived.change1dPercent === undefined ? {} : { change1dPercent: derived.change1dPercent }),
      ...(derived.change7dUsd === undefined ? {} : { change7dUsd: derived.change7dUsd }),
      ...(derived.change7dPercent === undefined ? {} : { change7dPercent: derived.change7dPercent }),
      ...(derived.change30dUsd === undefined ? {} : { change30dUsd: derived.change30dUsd }),
      ...(derived.change30dPercent === undefined ? {} : { change30dPercent: derived.change30dPercent }),
      dailyFlows: rows
    },
    conclusion: 'partial'
  }
}

/** 三条同时成立：末段 7 天净流出、最后一根 −1.0%（−30 亿），且 5 日累计从 +100 亿翻到 −80 亿。 */
const ALL_THREE = [
  ...Array.from({ length: 12 }, () => 300 * G),
  303 * G, 290 * G, 305 * G, 303 * G, 302 * G, 301 * G, 300 * G, 297 * G
]

describe('资金面殿行的写侧：对象与摘要，不是空 {}', () => {
  it('规则信号在产生时带 subject：7 日讲「稳定币 7 日净流」，翻转讲 5 日，到货讲 1 日', () => {
    const signals = buildCapitalStablecoinSignals(snapshotFrom(ALL_THREE), AS_OF)
    const subject = (ruleId: string): { subjectLabel?: string; subjectSummary?: string } | undefined =>
      signals.find((signal) => signal.ruleId === ruleId) as { subjectLabel?: string; subjectSummary?: string } | undefined

    const arrival = subject('stablecoin-daily-arrival')
    expect(arrival?.subjectLabel).toMatch(/^稳定币 1 日净流 · /)
    expect(arrival?.subjectSummary).toContain('读数：稳定币总量')

    const flow7d = subject('stablecoin-flow-7d')
    expect(flow7d?.subjectLabel).toMatch(/^稳定币 7 日净流 · /)
    expect(flow7d?.subjectLabel).not.toBe('{}')
    expect(flow7d?.subjectSummary?.split('\n')).toHaveLength(2)

    expect(subject('stablecoin-direction-flip')?.subjectLabel).toMatch(/^稳定币 5 日累计 · /)
  })
})
