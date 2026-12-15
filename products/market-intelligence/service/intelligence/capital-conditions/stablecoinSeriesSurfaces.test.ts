import { describe, expect, it } from 'vitest'

import { buildMarketPulseRows } from '../../../contracts/marketPulse'
import type { CapitalConditionsSnapshotResult } from '../../../contracts/capitalConditionsQueryTypes'
import { snapshotFromStablecoinSeries, summarizeStablecoinSeries, type StablecoinSeriesRow } from '../../../contracts/stablecoinDailySeries'
import type { AgentFact } from '../../../contracts/marketAnalysisEvidenceContracts'
import { projectCapital } from '../public-query/marketAnalysisContextProjection'
import { createCapitalConditionsRefreshService } from './capitalConditionsRefreshService'
import { createCapitalConditionsCurrentStateStore, createInMemoryCapitalConditionsStateStorage } from './stablecoinCapitalCurrentStateStore'
import { renderStablecoinCapitalUpdateSentence } from './stablecoinCapitalUpdateNotifier'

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
 * 判据 ④（⑩）唯一实现：**删掉唯一派生处，四个面同时坏**——不再靠 grep 枚举文件，改成行为证明：
 *   - 喂一份「自相矛盾」的快照（派生字段来自序列 B，`dailyFlows` 是序列 A），四个面必须都报 B；
 *     任何一面若自己从 `dailyFlows` 重算，它就会报 A，用例当场红；
 *   - 派生不出来时（序列太短），四个面必须**同时没有数**；任何一面若有兜底算法，它会编出一个数。
 *
 * 判据 ⑤（③+⑨）源端 prev 字段与四个面：端到端走一遍真实的刷新服务（parse → 派生 → 存 → 读），
 * 把源端 `circulatingPrevDay/PrevWeek/PrevMonth` 换成离谱值，1D/7D/30D **一个都不许变**，
 * 且卡片/简报/AI 上下文/通知四个面在同一时刻逐分相等。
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

/**
 * 把一份**派生结果**装成 DTO；`dailyFlows` 可以另给（用来构造「派生字段与随身序列不一致」的探针）。
 */
function snapshotResultFrom(
  snapshot: Readonly<{
    coreCurrentUsd: number
    change1dUsd?: number
    change1dPercent?: number
    change7dUsd?: number
    change7dPercent?: number
    change30dUsd?: number
    change30dPercent?: number
    dailyFlows?: readonly { tradingDate: string; netFlowUsd: number; totalUsd: number }[]
  }>
): AvailableSnapshot {
  return {
    state: 'available', asOf, conclusion: 'partial', etf: { state: 'unavailable' },
    coreStablecoins: {
      currentUsd: snapshot.coreCurrentUsd,
      ...(snapshot.change1dUsd === undefined ? {} : { change1dUsd: snapshot.change1dUsd, change1dPercent: snapshot.change1dPercent! }),
      ...(snapshot.change7dUsd === undefined ? {} : { change7dUsd: snapshot.change7dUsd, change7dPercent: snapshot.change7dPercent! }),
      ...(snapshot.change30dUsd === undefined ? {} : { change30dUsd: snapshot.change30dUsd, change30dPercent: snapshot.change30dPercent! }),
      ...(snapshot.dailyFlows === undefined ? {} : { dailyFlows: snapshot.dailyFlows }),
      observedAt: asOf, verifiedAt: asOf
    }
  }
}

function snapshotResult(rows: readonly StablecoinSeriesRow[], carriedFlows?: readonly StablecoinSeriesRow[]): AvailableSnapshot {
  const snapshot = snapshotFromStablecoinSeries(rows)
  if (!snapshot) throw new Error('expected a series snapshot')
  return snapshotResultFrom({ ...snapshot, ...(carriedFlows === undefined ? {} : { dailyFlows: carriedFlows }) })
}

/** 同一形状、不同数值序列：给「派生值 vs 随身序列」的探针用。 */
function seriesFrom(days: number, amplitude: number): StablecoinSeriesRow[] {
  let running = 250_000_000_000
  return Array.from({ length: days }, (_, index) => {
    const tradingDate = new Date(Date.parse('2026-10-25T00:00:00.000Z') + index * 86_400_000).toISOString().slice(0, 10)
    const netFlowUsd = index === 0 ? 0 : (index % 3 === 0 ? -1 : 1) * (amplitude + index * 1_000)
    running += netFlowUsd
    return { tradingDate, netFlowUsd, totalUsd: running }
  })
}

/** 源端的身份载荷（USDT + USDC），`prev` 由调用方决定——这才是判据 ③ 要动的那三个字段。 */
function identityPayload(prev: () => Record<string, unknown>): unknown {
  const asset = (id: string, symbol: string) => ({
    id, symbol, pegType: 'peggedUSD', pegMechanism: 'fiat-backed',
    circulating: { peggedUSD: 100_000_000_000 },
    ...prev()
  })
  return { peggedAssets: [asset('1', 'USDT'), asset('2', 'USDC')] }
}

/** 逐日序列载荷：官方接口的形状（`date` 是秒级时间戳字符串）。 */
function historyPayload(rows: readonly StablecoinSeriesRow[]): unknown {
  return rows.map((row) => ({
    date: String(Date.parse(`${row.tradingDate}T00:00:00.000Z`) / 1_000),
    totalCirculatingUSD: { peggedUSD: row.totalUsd }
  }))
}

/** 真跑一遍刷新服务，返回落库后读出来的快照。 */
async function refreshSnapshot(
  now: string,
  rows: readonly StablecoinSeriesRow[],
  prev: (asset: { id: string }) => Record<string, unknown>
): Promise<Readonly<{ coreCurrentUsd: number; change1dUsd?: number; change1dPercent?: number; change7dUsd?: number; change7dPercent?: number; change30dUsd?: number; change30dPercent?: number }>> {
  const store = createCapitalConditionsCurrentStateStore({ storage: createInMemoryCapitalConditionsStateStorage() })
  const service = createCapitalConditionsRefreshService({
    isEnabled: async () => true,
    store,
    now: () => now,
    http: {
      requestStablecoinPayload: async () => ({ state: 'available' as const, payload: identityPayload(() => prev({ id: 'x' })), acceptedBytes: 1 }),
      requestStablecoinHistoryPayload: async () => ({ state: 'available' as const, payload: historyPayload(rows), acceptedBytes: 1 })
    }
  })
  // 刷新结果现在还带 verifiedAt/末两天/漂移（记账用）；这里只关心「写没写」。
  await expect(service.refresh()).resolves.toMatchObject({ state: 'updated' })
  const state = await store.read()
  if (!state?.snapshot) throw new Error('expected a stored snapshot')
  return state.snapshot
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

  /**
   * ⑩-a：**删掉唯一派生处，四个面同时坏**（行为形态，替代原来的 grep 枚举）。
   *
   * 构造一份自相矛盾的快照：派生字段（`currentUsd` / `change*`）来自序列 B，
   * 而随身带的 `dailyFlows` 是序列 A。四个面都必须报 B——
   * 只要哪一面偷偷从 `dailyFlows` 重算，它报的就是 A，这条用例立刻红。
   */
  it('⑩-a 派生字段是唯一读口：四个面都报派生值，没有一面从 dailyFlows 重算', () => {
    const carried = series(32)                       // 序列 A：随身带的那份逐日序列
    const derived = seriesFrom(32, 900_000_000)      // 序列 B：真正派生用的那份
    const result = snapshotResult(derived, carried)

    const b = summarizeStablecoinSeries(derived)
    const window = (days: number) => b.windows.find((candidate) => candidate.days === days)!
    // 序列 A 与 B 在这三个窗口上确实不同——否则这条用例证明不了任何事。
    const a = summarizeStablecoinSeries(carried)
    expect(a.windows.find((candidate) => candidate.days === 1)!.netFlowUsd).not.toBe(window(1).netFlowUsd)

    expect(result.coreStablecoins.change1dUsd).toBe(window(1).netFlowUsd)
    expect(result.coreStablecoins.change7dUsd).toBe(window(7).netFlowUsd)
    expect(result.coreStablecoins.change30dUsd).toBe(window(30).netFlowUsd)
    expect(result.coreStablecoins.currentUsd).toBe(b.currentUsd)

    // 简报行：总供给与一日百分比都取自派生字段（不是从 dailyFlows 另算）。
    const pulse = pulseStablecoinRow(result)
    expect(pulse.value?.number).toBe(b.currentUsd)
    expect(pulse.change?.value).toBe(window(1).percent)

    // AI 上下文：三条变化事实就是派生值。
    const facts = capitalFacts(result)
    expect(facts.find((fact) => fact.metric === 'current-usd')?.value).toBe(b.currentUsd)
    expect(facts.find((fact) => fact.metric === 'change-1d-usd')?.value).toBe(window(1).netFlowUsd)
    expect(facts.find((fact) => fact.metric === 'change-30d-usd')?.value).toBe(window(30).netFlowUsd)

    // 通知：正文里的金额就是派生值的格式化结果（用派生值渲染一遍做等号）。
    expect(renderStablecoinCapitalUpdateSentence({
      totalSupplyUsd: result.coreStablecoins.currentUsd,
      change1dUsd: result.coreStablecoins.change1dUsd!
    })).toEqual(renderStablecoinCapitalUpdateSentence({
      totalSupplyUsd: b.currentUsd!,
      change1dUsd: window(1).netFlowUsd
    }))
  })

  /**
   * ⑩-b：派生不出来时，四个面**同时**没有数（谁也不许拿自己的兜底算法编一个）。
   *
   * 序列只有一天 → 没有前一天可减 → 三个窗口全部缺席，总供给那一格也不该有变化读数。
   * 这条替代了原来「grep 全仓只允许几个文件」的静态枚举：那里的意图是「只有一个实现」，
   * 而一个实现真正坏掉的样子，是四个面一起失去这个数。
   */
  it('⑩-b 派生不出来：四个面同时没有数，没有一面自己编', () => {
    // 夹具必须和真实 DTO 一样**带着 dailyFlows**：不带上它，任何「从 dailyFlows 兜底」的实现
    // 都走不到，这条用例就会假绿（第一次写的时候正是这样，靠红证才发现）。
    const single = series(1)
    const result = snapshotResult(single, single)

    // 卡片（DTO）：三个字段根本不存在。
    expect('change1dUsd' in result.coreStablecoins).toBe(false)
    expect('change7dUsd' in result.coreStablecoins).toBe(false)
    expect('change30dUsd' in result.coreStablecoins).toBe(false)

    // 简报：不是 available，变化那一栏是空（契约里用 null 表示「没有这个数」）。
    const pulse = pulseStablecoinRow(result)
    expect(pulse.state).not.toBe('available')
    expect(pulse.change).toBeNull()

    // AI 上下文：只剩总供给一条事实，三条变化事实一条都不许有。
    expect(capitalFacts(result).map((fact) => fact.metric)).toEqual(['current-usd'])

    // 通知：这条面由**同一个缺席字段**把关（`intelligenceModuleMarketData.ts` 里
    // `snapshot.change1dUsd !== undefined` 才发），字段没有 → 通知不建。
    // 再钉一层渲染侧的诚实：拿不到合规数值时不打印一个 NaN 或 0，而是整条不成立。
    expect('change1dUsd' in result.coreStablecoins).toBe(false)
    expect(renderStablecoinCapitalUpdateSentence({
      totalSupplyUsd: result.coreStablecoins.currentUsd,
      change1dUsd: Number.NaN
    })).toBeUndefined()
  })

  /**
   * ⑤（判据 ③+⑨）：源端 `prevDay/prevWeek/prevMonth` 换成离谱值，1D/7D/30D 一个都不许变；
   * 且卡片/简报/AI 上下文/通知四个面在同一时刻逐分相等。
   *
   * 走的是**真实的刷新服务**（parse → 派生 → 存 → 读），不是手搓快照——只有这样才能证明
   * 「源端那三个字段进不来」，而不只是「这个函数没读它」。
   */
  it('⑤ 源端 prev 字段改成离谱值：1D/7D/30D 一个都不变，四个面逐分相等', async () => {
    const now = '2026-11-26T00:10:00.000Z'
    const history = series(32)

    const normal = await refreshSnapshot(now, history, (asset) => ({
      circulatingPrevDay: { [asset.id]: 1 },
      circulatingPrevWeek: { [asset.id]: 1 },
      circulatingPrevMonth: { [asset.id]: 1 }
    } as never))
    // 离谱值：负的、超大、百分比式、非整数——一个都不该影响结果。
    const absurd = await refreshSnapshot(now, history, () => ({
      circulatingPrevDay: { peggedUSD: 123_456_789 },
      circulatingPrevWeek: { peggedUSD: -987_654_321 },
      circulatingPrevMonth: { peggedUSD: 5.55e15 }
    } as never))

    // ① 三个窗口逐分不变（整份快照都要一致，不只是三个字段）。
    expect(absurd).toEqual(normal)

    const derived = summarizeStablecoinSeries(history)
    const window = (days: number) => derived.windows.find((candidate) => candidate.days === days)!

    for (const [label, snapshot] of [['正常值', normal], ['离谱值', absurd]] as const) {
      // 卡片的三个字段就是派生值。
      expect(snapshot.change1dUsd, label).toBe(window(1).netFlowUsd)
      expect(snapshot.change7dUsd, label).toBe(window(7).netFlowUsd)
      expect(snapshot.change30dUsd, label).toBe(window(30).netFlowUsd)

      // 其余三个面与卡片同一时刻逐分相等。
      const result = snapshotResultFrom(snapshot)
      const pulse = pulseStablecoinRow(result)
      expect(pulse.change?.value, label).toBe(window(1).percent)
      const facts = capitalFacts(result)
      expect(facts.find((fact) => fact.metric === 'change-1d-usd')?.value, label).toBe(window(1).netFlowUsd)
      expect(renderStablecoinCapitalUpdateSentence({
        totalSupplyUsd: Object.getOwnPropertyDescriptor(snapshot, 'coreCurrentUsd')!.value,
        change1dUsd: snapshot.change1dUsd!
      }), label).toEqual(renderStablecoinCapitalUpdateSentence({
        totalSupplyUsd: derived.currentUsd!,
        change1dUsd: window(1).netFlowUsd
      }))
    }
  })
})