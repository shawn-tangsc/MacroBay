import { describe, expect, it } from 'vitest'

import {
  projectDashboardCapitalConditionsSnapshot,
  projectEtfFlowAnomalyChip
} from './capitalConditionsModel'
import { dashboardCapitalConditionsPresentationPolicy, formatUsd as formatUsdForTest } from './capitalConditionsPresentation'
import type { ModuleSignal } from '../../../../contracts/moduleSignal'
import { isUsEquityTradingDay, nextUsEquityTradingDay, previousUsEquityTradingDay } from '../../../../service/intelligence/macro-calendar/tradingDayCalendar'

const asOf = '2026-08-18T08:00:00.000Z'

describe('dashboard capital conditions model', () => {
  it('projects the validated core observation time with only compact safe facts', () => {
    const result = projectDashboardCapitalConditionsSnapshot({
      state: 'available',
      asOf,
      etf: { state: 'unavailable' },
      coreStablecoins: {
        observedAt: '2026-08-18T07:00:00.000Z', verifiedAt: '2026-08-18T07:30:00.000Z',
        currentUsd: 254_900_000_000, change1dUsd: 82_400_000, change1dPercent: 0.0323, change7dUsd: 82_400_000, change7dPercent: 0.0323,
        change30dUsd: -500_000_000, change30dPercent: -0.21
      },
      conclusion: 'partial'
    }, asOf)

    expect(result).toEqual({
      state: 'available', conclusion: 'partial', etfReading: { state: 'unreadable', missing: { btc: 'source-unreadable', eth: 'source-unreadable' }, comparison: { state: 'unaligned', reason: 'source-unreadable' }, coverage: [] }, observedAt: '2026-08-18T07:00:00.000Z',
      currentUsd: '$254.9B', change1dUsd: '+$82.4M', change1dPercent: '+0.03%', change7dUsd: '+$82.4M', change7dPercent: '+0.03%',
      change30dUsd: '-$500M', change30dPercent: '-0.21%'
    })
    const serialized = JSON.stringify(result)
    // 卡片状态里不许出现读取时刻、URL、原文或错误文本。
    expect(serialized).not.toMatch(/verifiedAt|https?:|raw|error|failure/i)
    // 唯一允许的 `source-` 字样是架构师定的那个闭集原因码，别的来源名一律不许上卡片状态。
    // 三处：两支各自的缺因 + 对比列的不可比原因。
    expect(serialized.match(/source-[a-z-]+/g) ?? []).toEqual(['source-unreadable', 'source-unreadable', 'source-unreadable'])
  })

  /**
   * 盘中总供给要能过模型这道门（第三份键白名单）。漏了它，整条 DTO 会被判「形状不符」，
   * 卡上就是「暂时读不到」、两张表全空——2026-11-28 真机上就是这么坏的。
   */
  it('keeps today’s live total and formats it for the card', () => {
    const base = {
      state: 'available' as const, asOf, etf: { state: 'unavailable' as const },
      coreStablecoins: {
        observedAt: '2026-08-18T07:00:00.000Z', verifiedAt: '2026-08-18T07:30:00.000Z',
        currentUsd: 281_867_851_495, change1dUsd: -283_934_424, change1dPercent: -0.1,
        change7dUsd: -1_496_510_465, change7dPercent: -0.53, change30dUsd: -17_559_043_297, change30dPercent: -5.86
      },
      conclusion: 'partial' as const
    }
    const withLive = projectDashboardCapitalConditionsSnapshot({ ...base, coreStablecoins: { ...base.coreStablecoins, liveTotalUsd: 282_905_137_397 } }, asOf)
    expect(withLive).toMatchObject({ state: 'available', liveTotalUsd: '$282.9B' })

    // 拿不到就是缺席（不补 0）；0 与负数判整条形状不符，不许当成「今天的总数」显示出去。
    expect(projectDashboardCapitalConditionsSnapshot(base, asOf)).not.toHaveProperty('liveTotalUsd')
    expect(projectDashboardCapitalConditionsSnapshot({ ...base, coreStablecoins: { ...base.coreStablecoins, liveTotalUsd: 0 } }, asOf))
      .toMatchObject({ state: 'unavailable' })
  })

  it('projects complete five- and twenty-day cumulative sums from the same validated rows', () => {
    const result = projectDashboardCapitalConditionsSnapshot({
      state: 'available', asOf, conclusion: 'partial', etf: etfSnapshot(),
      coreStablecoins: { observedAt: '2026-08-18T07:00:00.000Z', verifiedAt: '2026-08-18T07:30:00.000Z', currentUsd: 254_900_000_000, change1dUsd: 0, change1dPercent: 0, change7dUsd: 0, change7dPercent: 0, change30dUsd: 1, change30dPercent: 0.01 }
    }, asOf)

    if (result.state !== 'available' || !result.etfReading.btc || !result.etfReading.eth) throw new Error('expected safe ETF presentation')
    expect(result.etfReading.btc!.cumulative).toEqual([
      { windowDays: 5, coveredDays: 5, netFlowUsd: '+$111', complete: true },
      { windowDays: 20, coveredDays: 20, netFlowUsd: '+$381', complete: true }
    ])
    expect(result.etfReading.eth!.cumulative).toEqual([
      { windowDays: 5, coveredDays: 5, netFlowUsd: '-$111', complete: true },
      { windowDays: 20, coveredDays: 20, netFlowUsd: '-$381', complete: true }
    ])
    expect(result.etfReading.coverage).toEqual([
      { windowDays: 5, coveredDays: 5, complete: true },
      { windowDays: 20, coveredDays: 20, complete: true }
    ])
  })

  it('marks the twenty-day window incomplete when the local window only holds twelve rows', () => {
    const result = projectDashboardCapitalConditionsSnapshot({
      state: 'available', asOf, conclusion: 'partial', etf: etfSnapshot(12),
      coreStablecoins: { observedAt: '2026-08-18T07:00:00.000Z', verifiedAt: '2026-08-18T07:30:00.000Z', currentUsd: 1, change1dUsd: 0, change1dPercent: 0, change7dUsd: 0, change7dPercent: 0, change30dUsd: 0, change30dPercent: 0 }
    }, asOf)

    if (result.state !== 'available' || !result.etfReading.btc || !result.etfReading.eth) throw new Error('expected safe ETF presentation')
    expect(result.etfReading.btc!.cumulative).toEqual([
      { windowDays: 5, coveredDays: 5, netFlowUsd: '+$50', complete: true },
      // 不完整就不出数（产品 2026-11-28 定）：格子里写「不足 20 天」，模型不给金额。
      { windowDays: 20, coveredDays: 12, complete: false }
    ])
    expect(result.etfReading.eth!.cumulative).toEqual([
      { windowDays: 5, coveredDays: 5, netFlowUsd: '-$50', complete: true },
      { windowDays: 20, coveredDays: 12, complete: false }
    ])
    expect(result.etfReading.coverage).toEqual([
      { windowDays: 5, coveredDays: 5, complete: true },
      { windowDays: 20, coveredDays: 12, complete: false }
    ])
  })

  it('does not fabricate cumulative windows when the ETF snapshot is unavailable', () => {
    const result = projectDashboardCapitalConditionsSnapshot({
      state: 'available', asOf, conclusion: 'partial', etf: { state: 'unavailable' },
      coreStablecoins: { observedAt: '2026-08-18T07:00:00.000Z', verifiedAt: '2026-08-18T07:30:00.000Z', currentUsd: 1, change1dUsd: 0, change1dPercent: 0, change7dUsd: 0, change7dPercent: 0, change30dUsd: 0, change30dPercent: 0 }
    }, asOf)

    expect(result).toMatchObject({ state: 'available', etfReading: { state: 'unreadable' } })
    expect(JSON.stringify(result)).not.toContain('cumulative')
  })

  it('stablecoin 口径：卡片照读服务端派生的那一份，不自己再求和 (criteria 1-3)', () => {
    // 毒化：快照说 7D 是个荒唐值，而序列按自己的和会算出别的数。卡片必须显示快照那个数——
    // 只要它自己再求和一次，这条就红（也说明「删掉派生四个面同时坏」守不住）。
    const rows = stablecoinRows()
    const poisoned = projectDashboardCapitalConditionsSnapshot({
      state: 'available' as const, asOf, conclusion: 'partial' as const, etf: etfSnapshot(),
      coreStablecoins: {
        observedAt: '2026-08-18T07:00:00.000Z', verifiedAt: '2026-08-18T07:30:00.000Z',
        currentUsd: 243_125_904_511, change1dUsd: 511_400_000, change1dPercent: 0.21,
        change7dUsd: -3_196_700_000, change7dPercent: -1.3, change30dUsd: 300_000_000, change30dPercent: 0.12,
        dailyFlows: rows
      }
    }, asOf)
    if (poisoned.state !== 'available' || !poisoned.stablecoinSeries) throw new Error('expected a readable series')

    expect(poisoned.stablecoinSeries.totalUsd).toBe(formatUsdForTest(243_125_904_511, false))
    expect(poisoned.stablecoinSeries.windows).toEqual([
      { days: 1, flow: '+$511.4M', percent: '+0.21%' },
      // 表格额度走的是 B/M 紧凑格式（与柱标的 -$3196.7M 是同一个数，只是单位档不同）。
      { days: 7, flow: '-$3.2B', percent: '-1.30%' },
      { days: 30, flow: '+$300M', percent: '+0.12%' }
    ])
    // 序列按自己求和是 -182（见夹具），与上面的 7D 不同：卡片显示的是快照，不是它自己算的。
    const seriesSum = rows.slice(-7).reduce((sum, row) => sum + row.netFlowUsd, 0)
    expect(seriesSum).not.toBe(-3_196_700_000)
    expect(poisoned.stablecoinSeries.asOfDay).toBe(rows.at(-1)!.tradingDate)
  })

  it('stablecoin 口径：窗口字段缺席就是没有那一格，不补数 (criterion 4)', () => {
    const rows = stablecoinRows()
    const build = (core: Record<string, number>) => projectDashboardCapitalConditionsSnapshot({
      state: 'available' as const, asOf, conclusion: 'partial' as const, etf: etfSnapshot(),
      coreStablecoins: { observedAt: '2026-08-18T07:00:00.000Z', verifiedAt: '2026-08-18T07:30:00.000Z', currentUsd: 1, dailyFlows: rows, ...core }
    }, asOf)

    const shortest = build({ change1dUsd: 5, change1dPercent: 0.01 })
    if (shortest.state !== 'available' || !shortest.stablecoinSeries) throw new Error('expected a readable series: ' + JSON.stringify(shortest).slice(0, 200))
    expect(shortest.stablecoinSeries.windows.map((window) => window.days)).toEqual([1])

    const longest = build({ change1dUsd: 5, change1dPercent: 0.01, change7dUsd: 6, change7dPercent: 0.02, change30dUsd: 7, change30dPercent: 0.03 })
    if (longest.state !== 'available' || !longest.stablecoinSeries) throw new Error('expected a readable series')
    expect(longest.stablecoinSeries.windows.map((window) => window.days)).toEqual([1, 7, 30])
  })

  it('keeps one slot per calendar day up to asOf, carrying whichever series exist', () => {
    const result = projectDashboardCapitalConditionsSnapshot({
      state: 'available', asOf, conclusion: 'partial', etf: etfSnapshot(),
      coreStablecoins: { observedAt: '2026-08-18T07:00:00.000Z', verifiedAt: '2026-08-18T07:30:00.000Z', currentUsd: 254_900_000_000, change1dUsd: 0, change1dPercent: 0, change7dUsd: 0, change7dPercent: 0, change30dUsd: 1, change30dPercent: 0.01, dailyFlows: stablecoinRows() }
    }, asOf)

    expect(result).toMatchObject({
      state: 'available',
      etfReading: {
        state: 'available',
        btc: { asset: 'BTC', latestNetFlowUsd: '+$30', observedAt: '2026-08-18T07:00:00.000Z' },
        eth: { asset: 'ETH', latestNetFlowUsd: '-$30', observedAt: '2026-08-18T07:00:00.000Z' }
      }
    })
    if (result.state !== 'available' || !result.etfReading.btc || !result.etfReading.eth) throw new Error('expected safe ETF presentation')
    expect(result.etfReading.btc!.rows).toHaveLength(30)
    expect(result.etfReading.eth!.rows).toHaveLength(30)
    expect(result.etfReading.btc!.rows.at(-2)).toMatchObject({ direction: 'zero', magnitudePercent: 0 })
    if (result.flowHistory?.state !== 'available') throw new Error('expected a readable flow history')
    // 横轴是日历，不是「有数据的那几天」：固定 7 格，每天一格。
    // 「今天」= asOf 的 UTC 日（2026-08-18）——它没有数据，所以**今天这一格不画**，
    // 窗口整体往前退一天，结束在昨天（2026-08-17）。用户 2026-11-16：
    // 「如果当天无数据就不显示，仅当天，但是前一天前无论有没有数据都要展示」。
    expect(result.flowHistory.rows.map((row) => row.tradingDate)).toEqual([
      '2026-08-11', '2026-08-12', '2026-08-13', '2026-08-14', '2026-08-15', '2026-08-16', '2026-08-17'
    ])
    // 有数据的那天三条线都在；数值照旧来自两份流水。
    expect(result.flowHistory.rows[1]).toEqual({ tradingDate: '2026-08-12', funds: -24, btc: 27, eth: -27 })
    // 窗口是**固定长度**：今天被拿掉，最前面补一天，不是只剩 6 格。
    expect(result.flowHistory.rows).toHaveLength(7)
  })

  it('reports too few days with any reading as "not yet" instead of "the sources failed"', () => {
    // 稳定币只有最后三天，ETF 那一份整个落在窗口之前：横轴照旧 7 格，但有读数的只有 3 天。
    const result = projectDashboardCapitalConditionsSnapshot({
      state: 'available', asOf, conclusion: 'partial', etf: etfSnapshotStartingAt('2026-07-20', 5),
      coreStablecoins: {
        observedAt: '2026-08-18T07:00:00.000Z', verifiedAt: '2026-08-18T07:30:00.000Z', currentUsd: 1,
        change1dUsd: 0, change1dPercent: 0, change7dUsd: 0, change7dPercent: 0, change30dUsd: 0, change30dPercent: 0,
        dailyFlows: stablecoinRows().slice(-3)
      }
    }, asOf)

    if (result.state !== 'available') throw new Error('expected safe state')
    expect(result.flowHistory).toEqual({ state: 'not-yet', availableDays: 3 })
  })

  it('reports zero days with any reading as "not yet" with a zero count', () => {
    // 两份流水都落在横轴窗口之前：格子都在，但没有一天有读数。
    const result = projectDashboardCapitalConditionsSnapshot({
      state: 'available', asOf, conclusion: 'partial', etf: etfSnapshotStartingAt('2026-06-01', 5),
      coreStablecoins: {
        observedAt: '2026-08-18T07:00:00.000Z', verifiedAt: '2026-08-18T07:30:00.000Z', currentUsd: 1,
        change1dUsd: 0, change1dPercent: 0, change7dUsd: 0, change7dPercent: 0, change30dUsd: 0, change30dPercent: 0,
        dailyFlows: stablecoinRows().slice(0, 3)
      }
    }, asOf)

    if (result.state !== 'available') throw new Error('expected safe state')
    expect(result.flowHistory).toEqual({ state: 'not-yet', availableDays: 0 })
  })

  /**
   * 用户 2026-11-28：「要么直接显示实时数字和对比昨天的涨跌幅，要么就在图表上显示当天的」。
   *
   * 两句都落在这一笔：行内那格带「较昨日结算」的百分比；图上今天这一格画一根**盘中柱**
   * （`live: true`，样式由图上换、不是第四条序列）。两者都必须只在今天**没有已结算读数**时出现。
   */
  it('compares the intraday total with the last settled day and says so by number', () => {
    const result = projectDashboardCapitalConditionsSnapshot({
      state: 'available', asOf, conclusion: 'partial', etf: etfSnapshot(),
      coreStablecoins: {
        observedAt: '2026-08-18T07:00:00.000Z', verifiedAt: '2026-08-18T07:30:00.000Z',
        currentUsd: 100_000_000_000, liveTotalUsd: 100_300_000_000,
        change1dUsd: 0, change1dPercent: 0, change7dUsd: 0, change7dPercent: 0, change30dUsd: 0, change30dPercent: 0,
        dailyFlows: stablecoinRows()
      }
    }, asOf)
    if (result.state !== 'available') throw new Error('expected safe state')
    // 分母是最后一个已结算日的总供给：+$300M / $100B = +0.30%。
    expect(result.liveChangePercent).toBe('+0.30%')
  })

  it('keeps the intraday comparison absent when there is no settled base to compare against', () => {
    const result = projectDashboardCapitalConditionsSnapshot({
      state: 'available', asOf, conclusion: 'partial', etf: etfSnapshot(),
      coreStablecoins: {
        observedAt: '2026-08-18T07:00:00.000Z', verifiedAt: '2026-08-18T07:30:00.000Z',
        currentUsd: 0, liveTotalUsd: 100_300_000_000,
        change1dUsd: 0, change1dPercent: 0, change7dUsd: 0, change7dPercent: 0, change30dUsd: 0, change30dPercent: 0,
        dailyFlows: stablecoinRows()
      }
    }, asOf)
    if (result.state !== 'available') throw new Error('expected safe state')
    // 分母为 0：不出这一句（不写 0%、不写「—」）。
    expect(result).not.toHaveProperty('liveChangePercent')
  })

  /**
   * 「昨日结算」只能有一个数（界面设计 2026-11-28 卡口，Chief 派 A 方案）。
   *
   * 行内百分比的分母与图上「今日」那根的基准必须是**同一个数**：`core.currentUsd`。
   * 这里的 DTO 故意让 `currentUsd` 与 `dailyFlows` 末日总供给不等——上游派生保证它们相等，
   * 但卡片不许在两者不等时自己挑一个：同一张卡上同一件事出现两个数，就是「对不上」。
   */
  it('uses one settled base for both the row percentage and the intraday bar', () => {
    const rows = stablecoinRows()
    const last = rows.at(-1)!
    const currentUsd = 100_000_000_000
    const liveTotalUsd = currentUsd + 300_000_000
    // 反证用的那个「另一个数」：序列末日总供给，与 currentUsd 不等。
    expect(last.totalUsd).not.toBe(currentUsd)
    const result = projectDashboardCapitalConditionsSnapshot({
      state: 'available', asOf, conclusion: 'partial', etf: etfSnapshot(),
      coreStablecoins: {
        observedAt: '2026-08-18T07:00:00.000Z', verifiedAt: '2026-08-18T07:30:00.000Z',
        currentUsd, liveTotalUsd,
        change1dUsd: 0, change1dPercent: 0, change7dUsd: 0, change7dPercent: 0, change30dUsd: 0, change30dPercent: 0,
        dailyFlows: rows
      }
    }, asOf)
    if (result.state !== 'available') throw new Error('expected an available state')
    const history = result.flowHistory
    if (history?.state !== 'available') throw new Error('expected a readable flow history')
    const today = history.rows.at(-1)!
    // 行内：+300M ÷ 100B = +0.30%。
    expect(result.liveChangePercent).toBe('+0.30%')
    // 图上的今日柱必须用**同一个**分母：+300M；不是 liveTotal − 序列末日总供给。
    expect(today).toEqual({ tradingDate: '2026-08-18', funds: 300_000_000, live: true })
    expect(today.funds).not.toBe(liveTotalUsd - last.totalUsd)
  })

  it('draws today as an intraday bar, marked as not final', () => {
    const rows = stablecoinRows()
    const last = rows.at(-1)!
    const result = projectDashboardCapitalConditionsSnapshot({
      state: 'available', asOf, conclusion: 'partial', etf: etfSnapshot(),
      coreStablecoins: {
        observedAt: '2026-08-18T07:00:00.000Z', verifiedAt: '2026-08-18T07:30:00.000Z',
        currentUsd: last.totalUsd, liveTotalUsd: last.totalUsd + 500_000_000,
        change1dUsd: 0, change1dPercent: 0, change7dUsd: 0, change7dPercent: 0, change30dUsd: 0, change30dPercent: 0,
        dailyFlows: rows
      }
    }, asOf)
    if (result.state !== 'available') throw new Error('expected an available state')
    const history = result.flowHistory
    if (history?.state !== 'available') throw new Error('expected a readable flow history')
    const today = history.rows.at(-1)!
    expect(today).toEqual({ tradingDate: '2026-08-18', funds: 500_000_000, live: true })
    // **7 根已结算柱 + 1 根盘中柱**（2026-11-28 修）：盘中那一格不占名额，否则会顶掉窗口头一天，
    // 「7 根柱相加 = 7D」当场不成立（真机上就是这么对不上的：7D −$1.5B，图上合计 +$339.5M）。
    expect(history.rows).toHaveLength(8)
    // 已结算的那几天**不许**被标成盘中，且它们正好是 7D 那七个交易日。
    const settled = history.rows.slice(0, -1)
    expect(settled.every((row) => row.live === undefined)).toBe(true)
    expect(settled.map((row) => row.tradingDate)).toEqual(rows.slice(-7).map((row) => row.tradingDate))
    // 这条是用户认的那个不变式：7 根柱相加 = 7D（同一份夹具里 7D 就是那七天的和）。
    const sevenDayFlow = rows.slice(-7).reduce((sum, row) => sum + row.netFlowUsd, 0)
    expect(settled.reduce((sum, row) => sum + (row.funds ?? 0), 0)).toBe(sevenDayFlow)
  })

  it('falls back to the settled day when the intraday total is missing', () => {
    const result = projectDashboardCapitalConditionsSnapshot({
      state: 'available', asOf, conclusion: 'partial', etf: etfSnapshot(),
      coreStablecoins: {
        observedAt: '2026-08-18T07:00:00.000Z', verifiedAt: '2026-08-18T07:30:00.000Z', currentUsd: 254_900_000_000,
        change1dUsd: 0, change1dPercent: 0, change7dUsd: 0, change7dPercent: 0, change30dUsd: 0, change30dPercent: 0,
        dailyFlows: stablecoinRows()
      }
    }, asOf)
    if (result.state !== 'available') throw new Error('expected an available state')
    const history = result.flowHistory
    if (history?.state !== 'available') throw new Error('expected a readable flow history')
    // 没有盘中数就不画今天：窗口仍结束在昨天，与用户 2026-11-16 那条口径一致。
    expect(history.rows.at(-1)!.tradingDate).toBe('2026-08-17')
    expect(history.rows.some((row) => row.live)).toBe(false)
  })

  it('keeps the flow unknown when the stablecoin daily history is missing altogether', () => {
    const result = projectDashboardCapitalConditionsSnapshot({
      state: 'available', asOf, conclusion: 'partial', etf: etfSnapshot(),
      coreStablecoins: {
        observedAt: '2026-08-18T07:00:00.000Z', verifiedAt: '2026-08-18T07:30:00.000Z', currentUsd: 1,
        change1dUsd: 0, change1dPercent: 0, change7dUsd: 0, change7dPercent: 0, change30dUsd: 0, change30dPercent: 0
      }
    }, asOf)

    if (result.state !== 'available') throw new Error('expected safe state')
    expect(result.flowHistory).toBeUndefined()
  })

  it('keeps a malformed ETF DTO unavailable without affecting verified stablecoin facts', () => {
    const result = projectDashboardCapitalConditionsSnapshot({
      state: 'available', asOf, conclusion: 'partial',
      etf: { ...etfSnapshot(), btc: { ...etfSnapshot().btc, asset: 'ETH' } },
      coreStablecoins: { observedAt: '2026-08-18T07:00:00.000Z', verifiedAt: '2026-08-18T07:30:00.000Z', currentUsd: 254_900_000_000, change1dUsd: 0, change1dPercent: 0, change7dUsd: 0, change7dPercent: 0, change30dUsd: 1, change30dPercent: 0.01 }
    }, asOf)

    // 一支 DTO 的资产标错（ETH 位置写着 BTC）是**整包**不合契约：校验在资产标签上就拒了，两支都读不到。
    expect(result).toMatchObject({ state: 'available', currentUsd: '$254.9B', etfReading: { state: 'unreadable', missing: { btc: 'source-unreadable', eth: 'source-unreadable' } } })
  })

  it('keeps a complete zero-flow ETF window available for explicit zero-axis bars', () => {
    const snapshot = etfSnapshot()
    const result = projectDashboardCapitalConditionsSnapshot({
      state: 'available', asOf, conclusion: 'partial',
      etf: {
        ...snapshot,
        btc: { ...snapshot.btc, rows: snapshot.btc.rows.map((row) => ({ ...row, netFlowUsd: 0 })) },
        eth: { ...snapshot.eth, rows: snapshot.eth.rows.map((row) => ({ ...row, netFlowUsd: 0 })) }
      },
      coreStablecoins: { observedAt: '2026-08-18T07:00:00.000Z', verifiedAt: '2026-08-18T07:30:00.000Z', currentUsd: 254_900_000_000, change1dUsd: 0, change1dPercent: 0, change7dUsd: 0, change7dPercent: 0, change30dUsd: 1, change30dPercent: 0.01 }
    }, asOf)

    expect(result).toMatchObject({
      state: 'available',
      etfReading: { state: 'available', btc: { latestNetFlowUsd: '$0' }, eth: { latestNetFlowUsd: '$0' } }
    })
    if (result.state !== 'available' || !result.etfReading.btc) throw new Error('expected zero-flow ETF presentation')
    expect(result.etfReading.btc.rows.every((row) => row.direction === 'zero' && row.magnitudePercent === 0)).toBe(true)
  })

  it.each([
    [{ state: 'empty', asOf }, { state: 'empty' }],
    [{ state: 'unavailable', failureCode: 'capital-conditions-query-unavailable' }, { state: 'unavailable', reason: 'snapshot-unavailable' }],
    [{ state: 'available', asOf, etf: { state: 'unavailable' }, coreStablecoins: { observedAt: asOf, verifiedAt: asOf, currentUsd: Number.POSITIVE_INFINITY, change1dUsd: 0, change1dPercent: 0, change7dUsd: 0, change7dPercent: 0, change30dUsd: 0, change30dPercent: 0 }, conclusion: 'partial' }, { state: 'unavailable', reason: 'value-unformattable' }],
    [{ state: 'available', asOf, etf: { state: 'unavailable' }, coreStablecoins: { observedAt: asOf, verifiedAt: asOf, currentUsd: Number.MAX_VALUE, change1dUsd: 0, change1dPercent: 0, change7dUsd: 0, change7dPercent: 0, change30dUsd: 0, change30dPercent: 0 }, conclusion: 'partial' }, { state: 'unavailable', reason: 'value-unformattable' }],
    [{ state: 'available', asOf, etf: { state: 'unavailable' }, coreStablecoins: { observedAt: '2026-08-18T07:00:00Z', verifiedAt: asOf, currentUsd: 1, change1dUsd: 0, change1dPercent: 0, change7dUsd: 0, change7dPercent: 0, change30dUsd: 0, change30dPercent: 0 }, conclusion: 'partial' }, { state: 'unavailable', reason: 'contract-mismatch' }]
  ])('fails closed for unsafe safe-query variants', (input, expected) => {
    expect(projectDashboardCapitalConditionsSnapshot(input, asOf)).toEqual(expected)
  })

  it('projects negative zero signed facts as ordinary unsigned zero', () => {
    expect(projectDashboardCapitalConditionsSnapshot({
      state: 'available', asOf, etf: { state: 'unavailable' }, conclusion: 'partial',
      coreStablecoins: { observedAt: asOf, verifiedAt: asOf, currentUsd: 1, change1dUsd: -0, change1dPercent: -0, change7dUsd: -0, change7dPercent: -0, change30dUsd: -0, change30dPercent: -0 }
    }, asOf)).toEqual({
      state: 'available', conclusion: 'partial', etfReading: { state: 'unreadable', missing: { btc: 'source-unreadable', eth: 'source-unreadable' }, comparison: { state: 'unaligned', reason: 'source-unreadable' }, coverage: [] }, observedAt: asOf, currentUsd: '$1',
      change1dUsd: '$0', change1dPercent: '0.00%', change7dUsd: '$0', change7dPercent: '0.00%', change30dUsd: '$0', change30dPercent: '0.00%'
    })
  })

  it('owns the accepted compact number policy without using it for conclusion logic', () => {
    expect(dashboardCapitalConditionsPresentationPolicy).toMatchObject({
      usd: {
        maximumFractionDigits: 1,
        compactUnits: [
          { suffix: 'B', threshold: 1_000_000_000 },
          { suffix: 'M', threshold: 1_000_000 },
          { suffix: 'K', threshold: 1_000 }
        ]
      },
      percent: { fractionDigits: 2, includePositiveSign: true }
    })
  })

  it.each([
    [999, '$999'],
    [1_000, '$1K'],
    [1_000_000, '$1M'],
    [1_000_000_000, '$1B']
  ])('keeps the named compact-unit boundary for %d USD', (currentUsd, expected) => {
    expect(projectDashboardCapitalConditionsSnapshot({
      state: 'available', asOf, etf: { state: 'unavailable' }, conclusion: 'partial',
      coreStablecoins: { observedAt: asOf, verifiedAt: asOf, currentUsd, change1dUsd: 0, change1dPercent: 0, change7dUsd: 0, change7dPercent: 0, change30dUsd: 0, change30dPercent: 0 }
    }, asOf)).toMatchObject({ state: 'available', currentUsd: expected })
  })
})

function etfSnapshot(length = 30) {
  // 夹具必须是**连续交易日**：契约按 NYSE 日历判连续性，周末不占行。
  const dates = tradingDaysEndingAt('2026-08-17', length)
  const observedAt = '2026-08-18T07:00:00.000Z'
  return {
    state: 'available' as const, schemaVersion: 1, sourceId: '0xrouter' as const, windowEnd: dates.at(-1)!, verifiedAt: observedAt,
    btc: { asset: 'BTC' as const, rows: dates.map((tradingDate, index) => ({ tradingDate, netFlowUsd: index === 28 ? 0 : index + 1, observedAt })) },
    eth: { asset: 'ETH' as const, rows: dates.map((tradingDate, index) => ({ tradingDate, netFlowUsd: index === 28 ? 0 : -(index + 1), observedAt })) }
  }
}

/** `length` 个连续交易日，最后一天是 `end`。 */
function tradingDaysEndingAt(end: string, length: number): string[] {
  const days = [end]
  while (days.length < length) days.unshift(previousUsEquityTradingDay(days[0]!)!)
  return days
}

function tradingDaysStartingAt(start: string, length: number): string[] {
  const days = isUsEquityTradingDay(start) ? [start] : [nextUsEquityTradingDay(start)!]
  while (days.length < length) days.push(nextUsEquityTradingDay(days.at(-1)!)!)
  return days
}

function stablecoinRows() {
  const dates = Array.from({ length: 30 }, (_, index) => new Date(Date.parse('2026-07-19T00:00:00.000Z') + index * 24 * 60 * 60 * 1_000).toISOString().slice(0, 10))
  // 供给与净流必须自洽（净流就是相邻两天的供给差）：这样「柱之和 = 窗口那一格」在夹具里也成立。
  let total = 250_000_000_000
  return dates.map((tradingDate, index) => {
    const netFlowUsd = index === 0 ? 100 : -index
    total += netFlowUsd
    return { tradingDate, netFlowUsd, totalUsd: total }
  })
}

function etfSnapshotStartingAt(start: string, length: number) {
  const dates = tradingDaysStartingAt(start, length)
  const observedAt = '2026-08-18T07:00:00.000Z'
  return {
    state: 'available' as const, schemaVersion: 1, sourceId: '0xrouter' as const, windowEnd: dates.at(-1)!, verifiedAt: observedAt,
    btc: { asset: 'BTC' as const, rows: dates.map((tradingDate, index) => ({ tradingDate, netFlowUsd: index + 1, observedAt })) },
    eth: { asset: 'ETH' as const, rows: dates.map((tradingDate, index) => ({ tradingDate, netFlowUsd: -(index + 1), observedAt })) }
  }
}

describe('ETF signal chip', () => {
  const OPEN = { panel: true, notification: true } as const
  const CLOSED = { panel: false, notification: false } as const
  const tradingDay = '2026-08-28T00:00:00.000Z'

  const signal = (overrides: Partial<ModuleSignal> = {}): ModuleSignal => ({
    version: '1',
    moduleId: 'etf-flows',
    ruleId: 'etf-flow-anomaly',
    asset: 'btc',
    severity: 'medium',
    observedAt: tradingDay,
    cadence: { kind: 'trading-day' },
    values: {
      cumulativeNetFlowUsd: -150_000_000, baselineUsd: 50_000_000, multiple: -3, thresholdUsd: 125_000_000,
      singleDayNetFlowUsd: -50_000_000, singleDayMultiple: -1, windowDays: 3, coveredDays: 3, requiredDays: 3
    },
    dedupeKey: 'etf-flows:etf-flow-anomaly:btc:2026-08-28',
    readiness: 'available',
    triggerOwner: 'module-signal',
    ...overrides
  })

  /** 一次成功的读取：牌子的模型只关心信号本身。 */
  const read = (signals: readonly ModuleSignal[]) => ({
    state: 'available' as const,
    signals: signals.map(signal => ({ signal, window: { unit: 'trading-days' as const, amount: 3, upperBoundMs: null } })),
    droppedInvalid: 0
  })

  // 金额只从规则给的 `values` 里读：这里再求和一次，卡片就会和通知各说一个数。
  it('reads the amount and the coverage out of the rule’s own values', () => {
    expect(projectEtfFlowAnomalyChip(read([signal()]), OPEN)).toEqual({
      state: 'alert', asset: 'btc', amountUsd: '-$150M', cumulativeUsd: '-$150M', multiple: '3×',
      coveredDays: 3, requiredDays: 3, observedAt: tradingDay
    })
  })

  it('lets the loudest signal speak and keeps the one-chip rule', () => {
    const chip = projectEtfFlowAnomalyChip(read([
      signal(),
      signal({ asset: 'eth', severity: 'high', values: {
        cumulativeNetFlowUsd: -320_000_000, baselineUsd: 50_000_000, multiple: -6.4, thresholdUsd: 125_000_000,
        singleDayNetFlowUsd: -100_000_000, singleDayMultiple: -2, windowDays: 3, coveredDays: 3, requiredDays: 3
      } })
    ]), OPEN)
    expect(chip).toMatchObject({ state: 'alert', asset: 'eth', amountUsd: '-$320M', multiple: '6.4×' })
  })

  it('shows no number when the rule could not judge, and never calls it quiet', () => {
    expect(projectEtfFlowAnomalyChip(read([signal({ readiness: 'unavailable' })]), OPEN)).toEqual({ state: 'insufficient', reason: 'window-not-consecutive' })
    expect(projectEtfFlowAnomalyChip(read([signal({ values: { coveredDays: 2, requiredDays: 3 } })]), OPEN)).toEqual({ state: 'insufficient', reason: 'window-not-consecutive' })
  })

  // 双向（2026-11-28）：净流入同样是异常，牌子必须画，且金额带正号。没有这条用例，
  // 符号写反也能全绿——一笔 +1.5 亿的流入会被画成 −1.5 亿，而卡上其他数字看起来都对。
  it('shows an inflow too, with a plus sign: the rule judges both directions', () => {
    const inflow = signal({ values: {
      cumulativeNetFlowUsd: 150_000_000, baselineUsd: 50_000_000, multiple: 3, thresholdUsd: 125_000_000,
      singleDayNetFlowUsd: 50_000_000, singleDayMultiple: 1, windowDays: 3, coveredDays: 3, requiredDays: 3
    } })
    expect(projectEtfFlowAnomalyChip(read([inflow]), OPEN)).toMatchObject({ state: 'alert', amountUsd: '+$150M', multiple: '3×' })
  })

  it('draws a zero three-day total as a real reading, and keeps an unjudgeable one out of the chip', () => {
    // 2026-11-28 产品定：净流入 / 为零都是有效读数，不许落到「数据不齐」。三日累计恰好相等，
    // 触发它的是单日加速度——金额就写 $0。
    const zero = signal({ values: {
      cumulativeNetFlowUsd: 0, baselineUsd: 50_000_000, multiple: 0, thresholdUsd: 125_000_000,
      singleDayNetFlowUsd: -110_000_000, singleDayMultiple: -2.2, windowDays: 3, coveredDays: 3, requiredDays: 3
    } })
    expect(projectEtfFlowAnomalyChip(read([zero]), OPEN)).toMatchObject({ state: 'alert', amountUsd: '$0', multiple: '2.2×' })
    const noMultiple = signal({ values: { cumulativeNetFlowUsd: -150_000_000, coveredDays: 3, requiredDays: 3 } })
    expect(projectEtfFlowAnomalyChip(read([noMultiple]), OPEN)).toEqual({ state: 'insufficient', reason: 'baseline-insufficient' })
  })

  // 逐资产的规则必须点名资产：说不清是哪个资产，就不能拿它的数画牌子。
  it('refuses to name an amount without an asset', () => {
    expect(projectEtfFlowAnomalyChip(read([signal({ asset: null })]), OPEN)).toEqual({ state: 'insufficient', reason: 'window-not-consecutive' })
  })

  it('draws nothing when the rule has nothing to say', () => {
    expect(projectEtfFlowAnomalyChip(read([]), OPEN)).toEqual({ state: 'hidden' })
    expect(projectEtfFlowAnomalyChip(read([signal({ moduleId: 'open-interest' })]), OPEN)).toEqual({ state: 'hidden' })
  })

  // 读不到 ≠ 没事：读取失败有自己的那一态，读者能重试；没事不能重试。
  it('marks a failed signal read as its own state, not as insufficient data', () => {
    expect(projectEtfFlowAnomalyChip({ state: 'unavailable', failureCode: 'query-failed' }, OPEN))
      .toEqual({ state: 'unreadable', failureCode: 'query-failed' })
    expect(projectEtfFlowAnomalyChip({ state: 'unavailable', failureCode: 'invalid-as-of' }, OPEN))
      .toEqual({ state: 'unreadable', failureCode: 'invalid-as-of' })
    // 还没有读取时什么都不画：那是「还没到」，不是「读不到」。
    expect(projectEtfFlowAnomalyChip(undefined, OPEN)).toEqual({ state: 'hidden' })
  })

  // 出厂状态：牌子开着，生产调用不需要传开关就画得出来。
  it('draws from the shipped switch without being handed one', () => {
    expect(projectEtfFlowAnomalyChip(read([signal()]))).toMatchObject({ state: 'alert', amountUsd: '-$150M' })
  })

  // 牌子是总闸：它关着的时候，卡片连灰牌都不画。
  it('draws nothing at all while the panel switch is closed', () => {
    expect(projectEtfFlowAnomalyChip(read([signal()]), CLOSED)).toEqual({ state: 'hidden' })
    expect(projectEtfFlowAnomalyChip(undefined, CLOSED)).toEqual({ state: 'hidden' })
  })
})

describe('flow window, the "today may be missing" rule', () => {
  it('drops only today when today has no reading', () => {
    const result = projectDashboardCapitalConditionsSnapshot({
      state: 'available', asOf, conclusion: 'partial', etf: etfSnapshot(),
      coreStablecoins: { observedAt: '2026-08-18T07:00:00.000Z', verifiedAt: '2026-08-18T07:30:00.000Z', currentUsd: 1, change1dUsd: 0, change1dPercent: 0, change7dUsd: 0, change7dPercent: 0, change30dUsd: 0, change30dPercent: 0, dailyFlows: stablecoinRows().slice(0, 27) }
    }, asOf)
    if (result.state !== 'available' || result.flowHistory?.state !== 'available') throw new Error('expected a readable flow history')
    // 流水里不可能有「今天」（验证器要求 tradingDate < asOf 的日），所以最后一格是昨天。
    expect(result.flowHistory.rows.at(-1)!.tradingDate).toBe('2026-08-17')
    expect(result.flowHistory.rows).toHaveLength(7)
  })

  it('reports a boundary gap inside the window as "not yet" instead of inventing zero bars', () => {
    // 稳定币流到 08-11 为止、ETF 从 08-13 起：08-12 两条线都没有。
    //
    // 这一格必须留在轴上、且**不是 0**——但七格窗口里真的只有四天有读数（08-11 资金、08-13/14/17
    // ETF；08-15/16 是周末，本来就没有交易日可言），低于成图下限，所以整段报 `not-yet` 并如实给
    // 出「有数的天数」，不补 0 也不画一根假柱。轴上的空档由上面那条「只丢今天」的用例钉住。
    const result = projectDashboardCapitalConditionsSnapshot({
      // 5 个交易日是快照契约的下限；08-13 起 5 个交易日落在 08-19，窗口外的两天不影响这张图。
      state: 'available', asOf, conclusion: 'partial', etf: etfSnapshotStartingAt('2026-08-13', 5),
      coreStablecoins: { observedAt: '2026-08-18T07:00:00.000Z', verifiedAt: '2026-08-18T07:30:00.000Z', currentUsd: 1, change1dUsd: 0, change1dPercent: 0, change7dUsd: 0, change7dPercent: 0, change30dUsd: 0, change30dPercent: 0, dailyFlows: stablecoinRows().slice(0, 24) }
    }, asOf)
    if (result.state !== 'available') throw new Error('expected a readable capital card')
    expect(result.flowHistory).toEqual({ state: 'not-yet', availableDays: 4 })
  })
})
