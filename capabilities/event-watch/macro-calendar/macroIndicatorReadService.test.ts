import { describe, expect, it } from 'vitest'

import { parseSourceNumber, createMacroIndicatorReadService } from '@capabilities/event-watch'
import { readPolymarketConsensus } from '@capabilities/event-watch'
import { createMacroCalendarRepository } from '@capabilities/event-watch'
import { createMarketCalendarEventRepository } from '@capabilities/event-watch'
import { createMacroCalendarSqlite } from '@capabilities/event-watch'
import type { NarwhalReleaseRow } from '@capabilities/event-watch'

/**
 * 判据用**真库今天的那几条数**钉住（2026-11-13 实测）：
 * - CPI 2026-10 的年率本期两源都空、上一期 3.7%；3.7 是**上一期**，不许挂到本期主位；
 * - 非农本期 165、发布当时上期 29（来源修订成 60，不许换着用）→ 较上期 +136K；
 * - 核心 PCE 本月没有发布行 → 「本月未发布」。
 */

const asOf = '2026-11-13T10:00:00.000Z'

const cpiRelease: NarwhalReleaseRow = {
  releaseId: 'cpi-2026-11-10', providerId: 'narwhal', countryCode: 'US',
  scheduledDate: '2026-11-10', scheduledAt: '2026-11-10T13:30:00.000Z', dateBasis: 'exact', status: 'published',
  values: [
    { measure: 'core_cpi_mom', unit: 'percent', transformation: 'month_over_month', previous: '0.3', consensus: '0.2', actual: '0.3' },
    { measure: 'cpi_mom', unit: 'percent', transformation: 'month_over_month', previous: '0.6', consensus: '0.3', actual: '0.4' },
    // 这两条是这一期**没有** actual 的：结构性缺失，不是我们没采到。
    { measure: 'core_cpi_yoy', concept: 'core_cpi', unit: 'percent', transformation: 'year_over_year', previous: '2.6', consensus: '2.8' },
    { measure: 'cpi_yoy', concept: 'cpi', unit: 'percent', transformation: 'year_over_year', previous: '3.7', consensus: '3.9' }
  ],
  detectedAt: '2026-11-13T09:45:00.000Z', recordedAt: '2026-11-13T09:45:00.000Z'
}

const payrollRelease: NarwhalReleaseRow = {
  releaseId: 'payrolls-2026-11-06', providerId: 'narwhal', countryCode: 'US',
  scheduledDate: '2026-11-06', scheduledAt: '2026-11-06T13:30:00.000Z', dateBasis: 'exact', status: 'published',
  values: [
    // 新源自己给的 `previous` 是**修订后**的 60；卡上要发布当时的 29，见下面旧源那一行。
    { measure: 'nonfarm_payrolls_change', concept: 'payrolls', unit: 'thousands', transformation: 'change', previous: '60', consensus: '65', actual: '165' },
    { measure: 'unemployment_rate', unit: 'percent', transformation: 'rate', previous: '4.2', actual: '4.1' }
  ],
  detectedAt: '2026-11-13T09:45:00.000Z', recordedAt: '2026-11-13T09:45:00.000Z'
}

type LegacySeed = Readonly<{
  indicatorId: string
  scheduledDate: string
  scheduledAt: string
  actual?: string
  previous?: string
  /** 来源问卷的预期原文（只有「借备源预期」那条路会读它）。 */
  consensus?: string
  locale?: string
  lastSeenAt?: string
}>

async function withRepository(run: (input: Readonly<{
  repository: ReturnType<typeof createMacroCalendarRepository>
  seedLegacy: (row: LegacySeed) => void
}>) => Promise<void> | void): Promise<void> {
  const storage = createMacroCalendarSqlite(':memory:')
  try {
    const repository = createMacroCalendarRepository({ storage })
    // 观测表由旧源采集端建（生产里同一个连接上早就有这张表）；这里用同一个建表函数，不抄一份 schema。
    createMarketCalendarEventRepository({ database: storage.database })
    storage.database.prepare(`insert into mi_macro_calendar_market_event_collections
      (collection_id, provider_id, descriptor_id, locale, window_start, window_end, detected_at, recorded_at,
       raw_record_id, evidence_hash, parser_version, input_count, skipped_count, skip_reasons_json, status)
      values ('c', '0xrouter', 'd', 'zh', '2026-10-01', '2026-12-01', ?, ?, 'r', 'e', 'p', 0, 0, '[]', 'success')`)
      .run(asOf, asOf)
    await run({
      repository,
      seedLegacy(row) {
        // 观测表没有写入 API（写入口归采集端），这条用例只需要读查询看到的那几列。
        storage.database.prepare(`insert into mi_macro_calendar_market_event_observations
          (observation_id, collection_id, provider_id, descriptor_id, locale, source_event_id, identity_state,
           market_fact_key, indicator_id, event_kind, display_name, country_code, importance, scheduled_date,
           scheduled_at, provider_actual_json, provider_previous_json, consensus_json, last_seen_at,
           business_snapshot_hash, caveats_json, schema_version, candidate_key)
          values (?, 'c', '0xrouter', 'd', ?, 's', 'unverified', 'fact', ?, 'economic-indicator', ?, 'US', 'high', ?, ?, ?, ?, ?, ?, 'h', '[]', 1, ?)`)
          .run(`${row.indicatorId}-${row.scheduledAt}-${row.locale ?? 'zh'}`, row.locale ?? 'zh', row.indicatorId,
            `row ${row.indicatorId}`, row.scheduledDate, row.scheduledAt,
            row.actual === undefined ? null : JSON.stringify({ displayValue: row.actual }),
            row.previous === undefined ? null : JSON.stringify({ displayValue: row.previous }),
            row.consensus === undefined ? null : JSON.stringify({ displayValue: row.consensus }),
            row.lastSeenAt ?? null,
            `${row.indicatorId}-${row.scheduledAt}-${row.locale ?? 'zh'}`)
      }
    })
  } finally { storage.close() }
}

type Fact = Awaited<ReturnType<ReturnType<typeof createMacroIndicatorReadService>['read']>>[number]
const factsOf = async (facts: Promise<readonly Fact[]>) =>
  Object.fromEntries((await facts).map((fact) => [fact.metricKey, fact])) as Record<string, Fact>

describe('macroIndicatorReadService', () => {
  it('keeps the structurally absent CPI year-over-year value out of the main slot and carries last period', async () => {
    await withRepository(async ({ repository, seedLegacy }) => {
      repository.upsertReleaseRow(cpiRelease)
      seedLegacy({ indicatorId: '8637', scheduledDate: '2026-11-10', scheduledAt: '2026-11-10T13:30:00.000Z', previous: '3.7%' })
      seedLegacy({ indicatorId: '8639', scheduledDate: '2026-11-10', scheduledAt: '2026-11-10T13:30:00.000Z', previous: '2.6%' })

      const cpi = (await factsOf(createMacroIndicatorReadService(repository).read({ asOf })))['US.CPI.NSA.YOY']!

      expect(cpi).toMatchObject({ state: 'missing-current', period: '2026-10', previousAsPublished: 3.7 })
      // 3.7 是上一期，不许写成这一期的值——那正是「数字倒退」的来源。
      expect(cpi.value).toBeUndefined()
    })
  })

  it('reports payrolls from the new source and computes the gap against the as-published previous', async () => {
    await withRepository(async ({ repository, seedLegacy }) => {
      repository.upsertReleaseRow(payrollRelease)
      // 旧源这一行是**发布当时**抓的：上期 29。新源记录的是修订后的 60。
      seedLegacy({ indicatorId: '8656', scheduledDate: '2026-11-06', scheduledAt: '2026-11-06T13:30:00.000Z', actual: '165', previous: '29' })

      const payrolls = (await factsOf(createMacroIndicatorReadService(repository).read({ asOf })))['US.NONFARM.SA.CHANGE']!

      expect(payrolls).toMatchObject({ state: 'provided', source: 'narwhal', value: 165, previousAsPublished: 29, unit: 'thousands' })
      expect(payrolls.value! - payrolls.previousAsPublished!).toBe(136)
    })
  })

  it('never borrows an older period value for the current period', async () => {
    await withRepository(async ({ repository, seedLegacy }) => {
      // 本期（11-10）发布行没有年率值；上一期（10-14）有 3.7%。
      repository.upsertReleaseRow(cpiRelease)
      seedLegacy({ indicatorId: '8637', scheduledDate: '2026-11-10', scheduledAt: '2026-11-10T13:30:00.000Z', previous: '3.7%' })
      seedLegacy({ indicatorId: '8637', scheduledDate: '2026-10-14', scheduledAt: '2026-10-14T12:30:00.000Z', actual: '3.7%', previous: '3.4%' })

      const cpi = (await factsOf(createMacroIndicatorReadService(repository).read({ asOf })))['US.CPI.NSA.YOY']!

      expect(cpi.state).toBe('missing-current')
      expect(cpi.value).toBeUndefined()
    })
  })

  it('says 未发布 for 核心 PCE, which has no release row at all this month', async () => {
    await withRepository(async ({ repository }) => {
      repository.upsertReleaseRow(cpiRelease)
      expect((await factsOf(createMacroIndicatorReadService(repository).read({ asOf })))['US.CORE_PCE.SA.YOY'])
        .toMatchObject({ state: 'not-recorded' })
    })
  })

  it('falls back to the legacy source when the new one has no value for the measure', async () => {
    await withRepository(async ({ repository, seedLegacy }) => {
      repository.upsertReleaseRow(cpiRelease)
      // 旧源同一天那一行有值（构造出来的情形）：主身份就是这个指标，所以可以用。
      seedLegacy({ indicatorId: '8637', scheduledDate: '2026-11-10', scheduledAt: '2026-11-10T13:30:00.000Z', actual: '3.7%', previous: '3.4%' })

      expect((await factsOf(createMacroIndicatorReadService(repository).read({ asOf })))['US.CPI.NSA.YOY'])
        .toMatchObject({ state: 'provided', source: '0xrouter', value: 3.7, unit: 'percent' })
    })
  })

  it('refuses a non-canonical as-of instead of reporting every card as 未发布', async () => {
    await withRepository(async ({ repository }) => {
      await expect(createMacroIndicatorReadService(repository).read({ asOf: '2026-11-13' })).rejects.toThrow()
    })
  })

  /**
   * 下一期共识：盘口是**下一期**的盘（非农 11 月：成交 $5,285、中位数落 100–125K 档 ≈ 11 万）。
   * 它不能塞进本期那一格——本期那一格是 10 月的实际（165）与 10 月的预期（65）。
   */
  it('attaches the next release and its market consensus, keeping it apart from this period', async () => {
    await withRepository(async ({ repository }) => {
      repository.upsertReleaseRow(payrollRelease)
      const read = createMacroIndicatorReadService(repository, {
        nextReleaseFor: (metricKey) => metricKey === 'US.NONFARM.SA.CHANGE'
          ? { period: '2026-11', releaseAt: '2026-12-04T13:30:00.000Z' }
          : undefined,
        readMarketConsensus: async () => ({
          state: 'ok', value: 112.5, marketVolume: 5285, asOf: '2026-11-13T20:40:00.000Z',
          marketUrl: 'https://polymarket.com/event/how-many-jobs-added-in-november-2026'
        })
      }).read({ asOf })

      const payrolls = (await factsOf(read))['US.NONFARM.SA.CHANGE']!

      // 本期那一格没被下一期的盘污染。
      expect(payrolls).toMatchObject({ state: 'provided', value: 165 })
      expect(payrolls.consensus).toBeUndefined()
      expect(payrolls.next).toEqual({
        period: '2026-11', releaseAt: '2026-12-04T13:30:00.000Z',
        expected: {
          value: 112.5, provenance: 'market-implied', asOf: '2026-11-13T20:40:00.000Z', marketVolume: 5285,
          marketUrl: 'https://polymarket.com/event/how-many-jobs-added-in-november-2026'
        }
      })
    })
  })

  /**
   * **地址只从核对过的那一场来**（Chief 2026-11-27 两条条件）：非农 11 月的 slug 由模板算出，
   * `?slug=` 查回来事件的 slug 必须与它**完全相等**才算这一期开盘。相等时地址随读数一路带到
   * 卡片事实的 `next.expected.marketUrl`——读者看到的每个盘口数字都点得开这一场。
   */
  it('carries the verified venue page from the market read to the card fact', async () => {
    await withRepository(async ({ repository }) => {
      repository.upsertReleaseRow(payrollRelease)
      const payload = JSON.stringify([{
        slug: 'how-many-jobs-added-in-november-2026', volume: 5285,
        markets: [
          { groupItemTitle: '75k to 100k', outcomePrices: '["0.5", "0.5"]' },
          { groupItemTitle: '100k to 125k', outcomePrices: '["0.5", "0.5"]' }
        ]
      }])
      const read = createMacroIndicatorReadService(repository, {
        nextReleaseFor: () => ({ period: '2026-11', releaseAt: '2026-12-04T13:30:00.000Z' }),
        readMarketConsensus: (input) => readPolymarketConsensus({ ...input, fetchText: async () => payload })
      }).read({ asOf })

      expect((await factsOf(read))['US.NONFARM.SA.CHANGE']!.next).toMatchObject({
        expected: { marketUrl: 'https://polymarket.com/event/how-many-jobs-added-in-november-2026' }
      })
    })
  })

  /**
   * **模板算出 slug、核对没通过 → 那一格不带 `marketUrl`**。
   *
   * 返回的是带年份的另一场（`…-2025`），slug 与模板算出的那个不相等：这一期就没盘。
   * 这一格既不许有预期值，也不许出现任何地址——按模板拼一个打开的是我们没核对过的页面。
   */
  it('drops the venue page entirely when the returned event is not the one the template asked for', async () => {
    await withRepository(async ({ repository }) => {
      repository.upsertReleaseRow(payrollRelease)
      const otherPeriod = JSON.stringify([{
        slug: 'how-many-jobs-added-in-november-2025', volume: 5285,
        markets: [{ groupItemTitle: '100k to 125k', outcomePrices: '["0.5", "0.5"]' }]
      }])
      const read = createMacroIndicatorReadService(repository, {
        nextReleaseFor: () => ({ period: '2026-11', releaseAt: '2026-12-04T13:30:00.000Z' }),
        readMarketConsensus: (input) => readPolymarketConsensus({ ...input, fetchText: async () => otherPeriod })
      }).read({ asOf })

      const next = (await factsOf(read))['US.NONFARM.SA.CHANGE']!.next!
      expect(next).toMatchObject({ expectedState: 'no-market' })
      expect(next.expected).toBeUndefined()
      expect(JSON.stringify(next)).not.toContain('polymarket.com')
    })
  })

  /**
   * 日历源/回补共识与盘口并列（用户 2026-12-25）：盘口在时它作第二来源；盘口不在时它就是主预期。
   */
  it('keeps the calendar consensus beside the market expectation and uses it when the market has none', async () => {
    await withRepository(async ({ repository }) => {
      repository.upsertReleaseRow(payrollRelease)
      const withMarket = createMacroIndicatorReadService(repository, {
        nextReleaseFor: () => ({ period: '2026-11', releaseAt: '2026-12-04T13:30:00.000Z' }),
        readMarketConsensus: async () => ({
          state: 'ok', value: 112.5, marketVolume: 5285, asOf: '2026-11-13T20:40:00.000Z',
          marketUrl: 'https://polymarket.com/event/how-many-jobs-added-in-november-2026'
        }),
        readSurveyConsensus: () => ({ value: 115, asOf: '2026-11-13T09:00:00.000Z' })
      }).read({ asOf })
      const both = (await factsOf(withMarket))['US.NONFARM.SA.CHANGE']!.next!
      expect(both.expected).toMatchObject({ value: 112.5, provenance: 'market-implied' })
      expect(both.surveyExpected).toEqual({ value: 115, asOf: '2026-11-13T09:00:00.000Z' })

      const surveyOnly = createMacroIndicatorReadService(repository, {
        nextReleaseFor: () => ({ period: '2026-11', releaseAt: '2026-12-04T13:30:00.000Z' }),
        readMarketConsensus: async () => ({ state: 'unavailable', reason: 'no-market' }),
        readSurveyConsensus: () => ({ value: 115, asOf: '2026-11-13T09:00:00.000Z' })
      }).read({ asOf })
      expect((await factsOf(surveyOnly))['US.NONFARM.SA.CHANGE']!.next).toMatchObject({
        expected: { value: 115, provenance: 'source-survey', asOf: '2026-11-13T09:00:00.000Z' }
      })
      expect((await factsOf(surveyOnly))['US.NONFARM.SA.CHANGE']!.next!.expectedState).toBeUndefined()
    })
  })

  it('fills the published period consensus from the calendar row when the source lacks one', async () => {
    await withRepository(async ({ repository, seedLegacy }) => {
      repository.upsertReleaseRow({
        ...payrollRelease,
        releaseId: 'payrolls-2026-11-06-no-consensus',
        values: payrollRelease.values.map(({ consensus: _consensus, ...value }) => value)
      })
      seedLegacy({ indicatorId: '8656', scheduledDate: '2026-11-06', scheduledAt: '2026-11-06T13:30:00.000Z', actual: '165', previous: '29' })
      const read = createMacroIndicatorReadService(repository, {
        readSurveyConsensus: () => ({ value: 65, asOf: '2026-11-05T10:00:00.000Z' })
      }).read({ asOf })
      // 非农这一期新源与旧源都没有 consensus，标准表那一行补出的共识应挂到本期已发布那一格。
      expect((await factsOf(read))['US.NONFARM.SA.CHANGE']!.consensus)
        .toEqual({ value: 65, provenance: 'source-survey', asOf: '2026-11-05T10:00:00.000Z' })
    })
  })

  it('tells a missing market apart from a failed read', async () => {
    await withRepository(async ({ repository }) => {
      repository.upsertReleaseRow(payrollRelease)
      const service = (consensus: NonNullable<Parameters<typeof createMacroIndicatorReadService>[1]>['readMarketConsensus']) =>
        createMacroIndicatorReadService(repository, {
          nextReleaseFor: () => ({ period: '2026-11', releaseAt: '2026-12-04T13:30:00.000Z' }),
          readMarketConsensus: consensus
        }).read({ asOf })

      // 两次读都要在同一个同步前缀里发起：夹具的连接在 `run` 返回时就关了。
      const missing = service(async () => ({ state: 'unavailable', reason: 'no-market' }))
      const failed = service(async () => { throw new Error('network') })
      const [noMarket, unreadable] = await Promise.all([factsOf(missing), factsOf(failed)])

      expect(noMarket['US.NONFARM.SA.CHANGE']!.next).toMatchObject({ expectedState: 'no-market' })
      expect(unreadable['US.NONFARM.SA.CHANGE']!.next).toMatchObject({ expectedState: 'unreadable' })
    })
  })

  /** 发布时刻的精度要一路带到事实里：`date` 时说得出「不能倒计时」。 */
  it('carries the release time precision so a date-only schedule never becomes a countdown', async () => {
    await withRepository(async ({ repository }) => {
      repository.upsertReleaseRow(payrollRelease)
      const read = createMacroIndicatorReadService(repository, {
        nextReleaseFor: () => ({ period: '2026-11', releaseAt: '2026-12-04T00:00:00.000Z', timePrecision: 'date' as const })
      }).read({ asOf })
      expect((await factsOf(read))['US.NONFARM.SA.CHANGE']!.next)
        .toMatchObject({ period: '2026-11', timePrecision: 'date' })
    })
  })

  /** 盘找到了、成交量读不到：说「暂时读不到」，不许说成「没有盘」。 */
  it('tells an unreadable volume apart from a missing market', async () => {
    await withRepository(async ({ repository }) => {
      repository.upsertReleaseRow(payrollRelease)
      const read = createMacroIndicatorReadService(repository, {
        nextReleaseFor: () => ({ period: '2026-11', releaseAt: '2026-12-04T13:30:00.000Z' }),
        readMarketConsensus: async () => ({ state: 'unavailable', reason: 'no-volume' })
      }).read({ asOf })
      expect((await factsOf(read))['US.NONFARM.SA.CHANGE']!.next).toMatchObject({ expectedState: 'unreadable' })
    })
  })

  /** 排期查询抛错是「这一个补充信息没拿到」，不该把整卡判成读不到。 */
  it('keeps the facts when the next-release lookup itself throws', async () => {
    await withRepository(async ({ repository }) => {
      repository.upsertReleaseRow(payrollRelease)
      const read = createMacroIndicatorReadService(repository, {
        nextReleaseFor: () => { throw new Error('view missing') }
      }).read({ asOf })
      const payrolls = (await factsOf(read))['US.NONFARM.SA.CHANGE']!
      expect(payrolls).toMatchObject({ state: 'provided', value: 165 })
      expect(payrolls.next).toBeUndefined()
    })
  })

  /**
   * 四格同期（架构师 2026-11-25）：年率两格的 10 月值已经到了、月率两格还停在 9 月时，
   * **整卡退回 9 月**，不许把 10 月的年率配上 9 月的月率。判据只看「每格有没有值」，
   * 不看 BEA 发布映射里有没有这个码（月率那两格永远不在映射里，拿它当全集会一直退到 8 月）。
   */
  it('folds the card back to the previous complete period instead of mixing two periods', async () => {
    await withRepository(async ({ repository }) => {
      const standardRows = {
        'US.PCE.SA.YOY': [
          { period: '2026-10', actual: '3.84459', releasedAt: '2026-11-25T13:30:00.000Z', observedAt: '2026-11-25T13:31:00.000Z', providerId: 'macro-calendar-bea' },
          { period: '2026-09', actual: '3.66925', releasedAt: '2026-10-29T12:30:00.000Z', observedAt: '2026-10-29T12:31:00.000Z', providerId: 'macro-calendar-bea' }
        ],
        'US.PCE.SA.MOM': [
          { period: '2026-09', actual: '0.49084', releasedAt: '2026-10-29T12:30:00.000Z', observedAt: '2026-10-29T12:31:00.000Z', providerId: 'macro-calendar-bea' }
        ],
        'US.CORE_PCE.SA.YOY': [
          { period: '2026-10', actual: '3.26112', releasedAt: '2026-11-25T13:30:00.000Z', observedAt: '2026-11-25T13:31:00.000Z', providerId: 'macro-calendar-bea' },
          { period: '2026-09', actual: '3.12116', releasedAt: '2026-10-29T12:30:00.000Z', observedAt: '2026-10-29T12:31:00.000Z', providerId: 'macro-calendar-bea' }
        ],
        'US.CORE_PCE.SA.MOM': [
          { period: '2026-09', actual: '0.31650', releasedAt: '2026-10-29T12:30:00.000Z', observedAt: '2026-10-29T12:31:00.000Z', providerId: 'macro-calendar-bea' }
        ]
      }
      const read = createMacroIndicatorReadService(repository, {
        readStandardActual: (metricKey) => standardRows[metricKey as keyof typeof standardRows] ?? []
      }).read({ asOf })

      const pce = await factsOf(read)
      const periods = ['US.PCE.SA.YOY', 'US.PCE.SA.MOM', 'US.CORE_PCE.SA.YOY', 'US.CORE_PCE.SA.MOM']
        .map((key) => pce[key]!.period)
      expect(periods).toEqual(['2026-09', '2026-09', '2026-09', '2026-09'])
      // 退回那一期的值是那一期自己的：年率 3.66925（9 月），不是 10 月的 3.84459。
      expect(pce['US.PCE.SA.YOY']!.value).toBe(3.66925)
      expect(pce['US.CORE_PCE.SA.MOM']!.value).toBe(0.3165)
      expect(pce['US.PCE.SA.YOY']!.state).toBe('provided')
    })
  })

  /**
   * 缺值原因属于哪一期，就只写在哪一期：11 月的「未提供」不许挂在 9 月那格的值旁边。
   * 这是期次闸此前漏掉的第二个混期入口。
   */
  it('does not attach a missing reason that belongs to another period', async () => {
    await withRepository(async ({ repository, seedLegacy }) => {
      seedLegacy({ indicatorId: '8637', scheduledDate: '2026-10-14', scheduledAt: '2026-10-14T12:30:00.000Z', actual: '3.7%', previous: '3.4%' })
      const read = createMacroIndicatorReadService(repository, {
        readCardGap: () => ({ missing: { reason: 'source-no-value', period: '2026-11' } })
      }).read({ asOf })
      const cpi = (await factsOf(read))['US.CPI.NSA.YOY']!
      expect(cpi).toMatchObject({ state: 'provided', value: 3.7, period: '2026-09' })
      expect(cpi.gap).toBeUndefined()
    })
  })

  /** 同一期的缺值原因照常挂上：这一格的「无此数据」必须留着。 */
  it('keeps a missing reason recorded for the period the cell is showing', async () => {
    await withRepository(async ({ repository, seedLegacy }) => {
      seedLegacy({ indicatorId: '8637', scheduledDate: '2026-10-14', scheduledAt: '2026-10-14T12:30:00.000Z', previous: '3.4%' })
      const read = createMacroIndicatorReadService(repository, {
        readCardGap: () => ({ missing: { reason: 'structural-no-source', period: '2026-09' } })
      }).read({ asOf })
      expect((await factsOf(read))['US.CPI.NSA.YOY']!.gap)
        .toEqual({ missing: { reason: 'structural-no-source', period: '2026-09' } })
    })
  })

  /** 没有排期就不带「下一期」：拿上一期凑会让盘口去查一个不存在的盘。 */
  it('carries no next release when the calendar has no schedule', async () => {
    await withRepository(async ({ repository }) => {
      repository.upsertReleaseRow(payrollRelease)
      const read = createMacroIndicatorReadService(repository, {
        nextReleaseFor: () => undefined,
        readMarketConsensus: async () => ({
          state: 'ok', value: 112.5, marketVolume: 5285, asOf: '2026-11-13T20:40:00.000Z',
          marketUrl: 'https://polymarket.com/event/how-many-jobs-added-in-november-2026'
        })
      }).read({ asOf })
      expect((await factsOf(read))['US.NONFARM.SA.CHANGE']!.next).toBeUndefined()
    })
  })
})

describe('parseSourceNumber', () => {
  it.each([
    ['165', 165], ['+29K', 29], ['3.7%', 3.7], ['-18', -18], ['0.3', 0.3], ['1.2%', 1.2]
  ])('reads %s from the source text', (display, expected) => {
    expect(parseSourceNumber(display)).toBe(expected)
  })

  it.each([undefined, '', '—', 'n/a', '1.2B'])('returns undefined for %s instead of 0', (display) => {
    expect(parseSourceNumber(display)).toBeUndefined()
  })
})

/**
 * **借备源预期**（用户 2026-11 拍板，Chief 2026-11-27 落地）。
 *
 * 卡片格的四个 PCE 码走季调；0xRouter 那条「未季调」行（9312）带问卷预期 3.2%。判据不是
 * 「两条序列等值」（两期样本证明不了），而是**每次现场比实际值**：备源自己的实际值与卡片显示的
 * 实际值按显示精度完全相等才借；对不上就不借、不出标记，只记一条日志（理由走闭集）。
 */
const standardPce = (metricKey: string): readonly {
  period?: string; releasedAt: string; observedAt: string; providerId: string; actual: string
}[] => {
  const actual: Record<string, string> = {
    'US.PCE.SA.YOY': '3.8%',
    'US.PCE.SA.MOM': '0.3%',
    'US.CORE_PCE.SA.YOY': '3.3%',
    'US.CORE_PCE.SA.MOM': '0.3%'
  }
  const value = actual[metricKey]
  return value === undefined
    ? []
    : [{
        period: '2026-10', releasedAt: '2026-11-25T13:30:00.000Z',
        observedAt: '2026-11-26T00:27:42.000Z', providerId: 'macro-calendar-fred', actual: value
      }]
}

describe('macroIndicatorReadService · 借备源预期', () => {
  const asOfAfterPce = '2026-11-26T00:40:00.000Z'

  it('borrows the survey expectation from the registered 0xRouter row when the actual values agree', async () => {
    await withRepository(async ({ repository, seedLegacy }) => {
      seedLegacy({
        indicatorId: '9312', scheduledDate: '2026-11-25', scheduledAt: '2026-11-25T13:30:00.000Z',
        actual: '3.3%', consensus: '3.2%', lastSeenAt: '2026-11-26T00:27:45.000Z'
      })
      const facts = await factsOf(createMacroIndicatorReadService(repository, {
        readStandardActual: (metricKey) => standardPce(metricKey)
      }).read({ asOf: asOfAfterPce }))

      const corePce = facts['US.CORE_PCE.SA.YOY']!
      expect(corePce.value).toBe(3.3)
      expect(corePce.period).toBe('2026-10')
      // 借来的预期：值与观测时刻都来自**那一条**备源观测。
      expect(corePce.consensus).toEqual({
        value: 3.2, provenance: 'source-survey', asOf: '2026-11-26T00:27:45.000Z'
      })
      // 只借给登记过的那一格，别的码不受影响。
      expect(facts['US.PCE.SA.YOY']!.consensus).toBeUndefined()
    })
  })

  it('does not borrow when the backup actual disagrees: no mark, and the closed-set reason is logged once', async () => {
    await withRepository(async ({ repository, seedLegacy }) => {
      // 备源自己的实际值改成 3.4%：万一未季调与季调真不一样，两条实际值先打架，标记自动不出现。
      seedLegacy({
        indicatorId: '9312', scheduledDate: '2026-11-25', scheduledAt: '2026-11-25T13:30:00.000Z',
        actual: '3.4%', consensus: '3.2%', lastSeenAt: '2026-11-26T00:27:45.000Z'
      })
      const rejections: unknown[] = []
      const facts = await factsOf(createMacroIndicatorReadService(repository, {
        readStandardActual: (metricKey) => standardPce(metricKey),
        logBackupExpectationRejection: (input) => rejections.push(input)
      }).read({ asOf: asOfAfterPce }))

      expect(facts['US.CORE_PCE.SA.YOY']!.consensus).toBeUndefined()
      expect(rejections).toEqual([{
        metricKey: 'US.CORE_PCE.SA.YOY', period: '2026-10', indicatorId: '9312',
        reason: 'backup-actual-mismatch'
      }])
    })
  })

})
