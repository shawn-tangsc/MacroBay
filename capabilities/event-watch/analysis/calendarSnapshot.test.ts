import { readFileSync } from 'node:fs'

import { afterEach, describe, expect, it } from 'vitest'

import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'
import { observation } from '@capabilities/shared-contracts'
import type { MarketCalendarPage } from '../contracts/marketCalendarQueryContracts'
import { marketCalendarPublicPolicy } from '../contracts/marketCalendarQueryContracts'
import { eventWatchPlatformPortsOf } from './__fixtures__/eventWatchPlatformPorts'
import {
  buildCalendarEventSnapshot,
  configureEventWatchRuntime,
  eventWatchRuntimeConfigured,
  type EventWatchRuntimePorts
} from './calendarSnapshot'

/**
 * 日历档 `buildSnapshot`（§4.1.14 裁定 C）。
 *
 * golden 由产品同一输入下 `prepareMarketAnalysisSnapshot` + `createEvidenceSnapshotService.freeze`
 * 生成（2026-12-20 对拍一致，`change` 归平台冻结算，故 fixture 去掉 change 字段）；本用例把快照
 * 逐字段钉住：日历事实、缺口、证据引用、排序与哈希。
 */
const asOf = '2026-11-14T00:00:00.000Z'
const month = '2026-11'

const page: MarketCalendarPage = {
  state: 'available',
  month,
  locale: 'zh',
  asOf,
  events: [{
    eventKey: '11111111-2222-3333-4444-555555555555',
    observationKey: 'obs-1',
    eventNameKey: 'US.CPI.NSA.YOY',
    title: '美国核心CPI年率',
    countryCode: 'US',
    eventType: 'economic-indicator',
    importance: 'high',
    scheduledAt: '2026-11-06T13:30:00.000Z',
    consensus: { displayValue: '3.1' },
    providerPrevious: { displayValue: '3.0' },
    providerActual: { displayValue: '3.2' },
    source: 'Narwhal',
    sourceObservedAt: '2026-11-06T13:31:00.000Z',
    coverage: 'observed-unverified'
  }],
  sources: marketCalendarPublicPolicy.kinds.map(eventType => ({
    eventType, status: 'success' as const, sourceObservedAt: '2026-11-01T00:00:00.000Z'
  }))
} as unknown as MarketCalendarPage

type RuntimeOverrides = Readonly<{
  eventGroup?: { eventRefs: readonly string[]; groupType: 'macro' } | undefined
  projectOtherDomains?: EventWatchRuntimePorts['reads']['projectOtherDomains']
}>

function runtime(overrides: RuntimeOverrides = {}): EventWatchRuntimePorts {
  const eventGroup = 'eventGroup' in overrides ? overrides.eventGroup : { eventRefs: [], groupType: 'macro' as const }
  return {
    now: () => asOf,
    idFactory: () => 'mi-es-1',
    schemaVersion: 3,
    policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1',
    reads: {
      queryMarketCalendarMonth: () => page,
      getEventGroup: () => eventGroup,
      listSnapshots: () => [],
      listRuns: () => [],
      listRevisions: () => [],
      projectOtherDomains: overrides.projectOtherDomains ?? (({ observations, caveats }) => {
        observations.capital = observation('unavailable', 'unavailable', 0, 0, ['query-unavailable'])
        observations.sentiment = observation('unavailable', 'unavailable', 0, 0, ['query-unavailable'])
        observations.funding = observation('unavailable', 'unavailable', 0, 0, ['futures-crowding-not-configured'])
        observations['cross-asset'] = observation('not-comparable', 'missing', 0, 0, ['cross-asset-read-failed', 'not-comparable'])
        caveats.add('cross-asset-read-failed')
        caveats.add('futures-crowding-not-configured')
        caveats.add('not-comparable')
      })
    }
  }
}

const runContext = (): Parameters<typeof buildCalendarEventSnapshot>[0] => ({
  run: {
    id: 'mi-ar-1', analysisKind: 'market', moduleId: 'macro-calendar',
    triggerKey: 'signal.macro-calendar.release-initial', triggerEventKey: 'US.CPI.RELEASE.2026-M08',
    eventGroupId: 'mi-eg-1'
  } as never,
  now: asOf,
  timeZone: 'UTC'
})

const golden = JSON.parse(readFileSync(
  new URL('./__fixtures__/calendarEventSnapshot.golden.json', import.meta.url), 'utf8'
)) as Record<string, unknown>

afterEach(() => configureEventWatchRuntime(undefined))

describe('buildCalendarEventSnapshot（§4.1.14 C）', () => {
  it('未配置运行时抛具名错误 analysis-read-runtime-unconfigured', async () => {
    configureEventWatchRuntime(undefined)
    expect(eventWatchRuntimeConfigured()).toBe(false)
    await expect(buildCalendarEventSnapshot(runContext())).rejects.toThrow('analysis-read-runtime-unconfigured')
    configureEventWatchRuntime(eventWatchPlatformPortsOf(runtime()))
    expect(eventWatchRuntimeConfigured()).toBe(true)
  })

  it('golden 对拍：与产品同输入下冻结出的日历快照逐字段相等', async () => {
    configureEventWatchRuntime(eventWatchPlatformPortsOf(runtime()))
    const snapshot = await buildCalendarEventSnapshot(runContext())

    expect(snapshot).toEqual(golden)
    expect(snapshot.facts.every(fact => fact.domain === 'macro')).toBe(true)
    expect(snapshot.caveats).toEqual(expect.arrayContaining([
      'observed-unverified', 'provider-title-is-display-name', 'news-sentiment-unavailable', 'source-health-unavailable'
    ]))
    expect(snapshot.missingDomains).toEqual(['capital', 'cross-asset', 'funding', 'sentiment'])

    // 排序与哈希口径：事实按域+factId、引用按 id、缺口按字典序。
    expect([...snapshot.facts]).toEqual([...snapshot.facts].sort((left, right) =>
      left.domain.localeCompare(right.domain) || left.factId.localeCompare(right.factId)))
    expect(snapshot.evidenceRefs.map(ref => ref.evidenceRefId)).toEqual(
      [...snapshot.evidenceRefs.map(ref => ref.evidenceRefId)].sort())
    expect(snapshot.snapshotHash).toBe(buildAnalysisSnapshotHash({
      profileId: snapshot.profileId,
      asOf: snapshot.asOf,
      dataCutoff: snapshot.dataCutoff,
      facts: snapshot.facts,
      missingDomains: snapshot.missingDomains,
      caveats: snapshot.caveats,
      evidenceRefs: snapshot.evidenceRefs
    }))
  })

  it('事件组不存在按 analysis-event-group-not-found 失败，不产出空快照', async () => {
    configureEventWatchRuntime(eventWatchPlatformPortsOf(runtime({ eventGroup: undefined })))
    await expect(buildCalendarEventSnapshot(runContext())).rejects.toThrow('analysis-event-group-not-found')
  })

  it('统一端口窄口可登记运行时，清空后未配置', () => {
    configureEventWatchRuntime({ now: () => asOf, newId: () => 'mi-es-1' })
    expect(eventWatchRuntimeConfigured()).toBe(true)
    configureEventWatchRuntime(undefined)
    expect(eventWatchRuntimeConfigured()).toBe(false)
  })
})
