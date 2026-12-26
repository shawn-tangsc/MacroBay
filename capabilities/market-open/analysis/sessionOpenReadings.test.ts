import { describe, expect, it } from 'vitest'

import * as derivatives from '@capabilities/derivatives'
import * as eventWatch from '@capabilities/event-watch'
import * as fundsLedger from '@capabilities/funds-ledger'
import * as marketWatch from '@capabilities/market-watch'
import * as sentiment from '@capabilities/sentiment'

import { marketOpenCapabilityManifest } from '../capability.manifest'
import { sessionOpenProfile } from './sessionOpenProfile'
import {
  sessionOpenReadingCapabilities,
  sessionOpenReadingOwnerOf,
  sessionOpenReadingOwners
} from './sessionOpenReadings'

/**
 * ⑥ 读口接线守卫：盘口五问的每条读数都必须有归属能力，能力包的 `dependsOn` 必须与归属一致
 * （另有 `briefing` 供本档导读正文），且每个归属能力包的公开入口确实导出对应的读口（不是只写了 dependsOn）。
 */
describe('盘口读数的归属与读口接线', () => {
  it('profile 的每一条 metric 都有归属能力，不多不少', () => {
    const profileMetrics = new Set(sessionOpenProfile.questions.flatMap((question) => question.metrics))
    const declaredMetrics = new Set(Object.values(sessionOpenReadingOwners).flat())
    expect([...profileMetrics].sort()).toEqual([...declaredMetrics].sort())
    for (const metric of profileMetrics) {
      expect(sessionOpenReadingOwnerOf(metric), metric).toBeDefined()
    }
    expect(sessionOpenReadingOwnerOf('not-a-metric')).toBeUndefined()
  })

  it('dependsOn = 五个读数归属能力 + briefing + 酉鸡新档三依赖（macro-research/event-trade/intelligence）', () => {
    expect([...marketOpenCapabilityManifest.dependsOn].sort())
      .toEqual([...sessionOpenReadingCapabilities, 'briefing', 'macro-research', 'event-trade', 'intelligence'].sort())
  })

  it('每个归属能力的公开入口都导出对应的读口', () => {
    expect(typeof marketWatch.createCrossAssetSnapshotQuery).toBe('function')
    expect(typeof derivatives.createPerpetualPositioningSqliteStore).toBe('function')
    expect(typeof fundsLedger.createCapitalConditionsSnapshotQueryService).toBe('function')
    expect(typeof sentiment.createOptionSkewPointStore).toBe('function')
    expect(typeof eventWatch.readStandardCalendarMonth).toBe('function')
  })
})
