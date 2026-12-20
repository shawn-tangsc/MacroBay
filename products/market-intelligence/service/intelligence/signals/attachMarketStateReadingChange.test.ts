import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import type { EventGroup } from '@capabilities/briefing/browser'
import type { CrossAssetReading } from '@capabilities/market-watch/browser'
import { queuedSignalEvidence } from '@products/market-intelligence/service/intelligence/signals/moduleSignalEvidence'
import { createMarketAnalysisRepository } from '../store/marketAnalysisRepository'
import { attachMarketStateReadingChangeSignals, readingStateOf } from '@capabilities/market-watch'
import { readingScenarioIds } from '@capabilities/market-watch/browser'

/**
 * 「上一个已落地判读」必须能跨重启：它取自账本，不取自进程内存。
 *
 * 这一条用一个真的 SQLite 文件、两个 repository 实例来模拟重启——内存方案在这里会红，账本方案不会。
 */
const at = '2026-11-28T03:15:00.000Z'
const group: EventGroup = {
  id: 'mi-eg-reading', schemaVersion: 1, status: 'open', groupType: 'funding',
  mergeKey: 'signal|market-state|2026-11-28', firstObservedAt: at, lastObservedAt: at,
  reviewDeadlineAt: at, eventRefs: [], triggerCount: 0, reviewCount: 0,
  currentSummaryId: null, supersededByGroupId: null, revision: 1, createdAt: at, updatedAt: at
}

const judged = (scenario: (typeof readingScenarioIds)[number]): CrossAssetReading =>
  ({ state: 'judged', window: '24h', scenario, legs: [], refuted: [], relativeReturns: { btcMinusIndex: null, ethMinusBtc: null }, notices: [] } as never)

function harness(filePath: string) {
  const repository = createMarketAnalysisRepository({ filePath })
  return repository
}

it('does not treat the same reading as a change after a restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mi-reading-'))
  const filePath = join(dir, 'analysis.db')
  try {
    const first = harness(filePath)
    first.appendEventGroup(group)
    const triggerKeys = ['signal.market-state.reading-flip', 'signal.market-state.reading-no-match']
    const previousOf = (repository: ReturnType<typeof harness>) => () => {
      const index = repository.latestQueuedReadingScenarioIndex(triggerKeys)
      if (index === undefined) return null
      return { scenario: index < 0 ? null : readingScenarioIds[index] ?? null }
    }
    const queryFor = (repository: ReturnType<typeof harness>) => attachMarketStateReadingChangeSignals({
      readReading: () => judged('discount-rate'),
      readPreviousLanded: previousOf(repository)
    })

    // 第一拍：从未落地过 → 认出来一次（flip）。
    const tick1 = await queryFor(first).query({ asOf: at })
    expect(tick1).toHaveLength(1)
    const signal = tick1[0]!.signal
    expect(signal.ruleId).toBe('reading-flip')
    expect(signal.values.scenarioIndex).toBe(readingScenarioIds.indexOf('discount-rate'))

    // 写下这条已落地的判读（生产里是 `requestSignalAnalysis` 写的那一行；这里只写判据需要的那一列）。
    first.appendSignalTrigger({
      id: 'mi-ledger-reading-1', eventGroupId: group.id, triggerKey: `signal.market-state.${signal.ruleId}`,
      changeHash: signal.dedupeKey, reasonCode: 'market-state-reading-flip',
      evidence: queuedSignalEvidence([{ signal, window: tick1[0]!.window }]), createdAt: at
    })

    // 同一个判读、下一拍：不产信号。
    expect(await queryFor(first).query({ asOf: '2026-11-28T03:30:00.000Z' })).toHaveLength(0)

    // 「重启」：新的 repository 实例读同一个文件，进程内什么都没有——判读仍然不重报。
    const afterRestart = harness(filePath)
    expect(await queryFor(afterRestart).query({ asOf: '2026-11-28T03:45:00.000Z' })).toHaveLength(0)

    // 换成另一个剧本：报一次，并带上「从哪来」。
    const flipped = await attachMarketStateReadingChangeSignals({
      readReading: () => judged('risk-off'),
      readPreviousLanded: previousOf(afterRestart)
    }).query({ asOf: '2026-11-28T04:00:00.000Z' })
    expect(flipped).toHaveLength(1)
    expect(flipped[0]!.signal.values).toMatchObject({
      previousScenarioIndex: readingScenarioIds.indexOf('discount-rate'),
      scenarioIndex: readingScenarioIds.indexOf('risk-off')
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('maps every reading state, and treats “no reading at all” as unreadable rather than a change', () => {
  expect(readingStateOf(judged('risk-on'))).toEqual({ state: 'judged', scenario: 'risk-on' })
  expect(readingStateOf({ state: 'undetermined', reason: 'no-match', refuted: [] } as never)).toEqual({ state: 'no-match' })
  for (const reason of ['legs-missing', 'stale', 'window-not-judged'] as const) {
    expect(readingStateOf({ state: 'undetermined', reason, refuted: [] } as never)).toEqual({ state: 'unreadable', reason })
  }
  expect(readingStateOf(undefined)).toEqual({ state: 'unreadable', reason: 'window-not-judged' })
})
