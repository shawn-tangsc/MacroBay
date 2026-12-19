import type { CrossAssetReading } from '@capabilities/market-watch/browser'
import type { ModuleSignalQuery } from './moduleSignalQuery'
import { sharpMoveTickBucketStart } from '@capabilities/market-watch/browser'
import { createReadingChangeSignalsQuery, type ReadingChangeConfirmation, type ReadingLanded, type ReadingState } from './marketStateReadingChange'

/**
 * 判读变化这条腿的挂载：这一拍的判读（面板快照里现成那份）+ 上一个**已落地**判读。
 *
 * 「上一个已落地判读」由**账本**提供（`latestQueuedReadingScenarioIndex`），不存在进程内存里：
 * 重启后同一个判读会被当成「变了」再报一次，那是一条假通知，而且很难复现。
 *
 * 这里只做两件映射：快照判读 → 规则层三态；账本里的 `scenarioIndex` → 剧本 id（`-1` = 那次落地
 * 是 `no-match`）。判据、去重键、哪条规则都不在这里复制。
 */
export type MarketStateReadingChangeMountDeps = Readonly<{
  /** 这一拍的判读；`undefined` 表示这次快照根本没给判读（历史模式、或宏观库没接）。 */
  readReading: (input: Readonly<{ asOf: string }>) => CrossAssetReading | undefined
  /** 上一个已落地判读，来自账本；从未落地过返回 `null`。 */
  readPreviousLanded: () => ReadingLanded | null
  /**
   * 确认拍（Chief 2026-12-13）：给了它，变化拍只落 pending、下一拍仍是新档才交信号并当场发轻通知。
   * 不给＝旧行为（变化拍直接发），测试与未装配的宿主照旧。
   */
  confirmation?: ReadingChangeConfirmation
}>

/** 快照判读 → 规则层三态。`undetermined` 的四种理由里只有 `no-match` 是「读到了」。 */
export function readingStateOf(reading: CrossAssetReading | undefined): ReadingState {
  if (reading === undefined) return { state: 'unreadable', reason: 'window-not-judged' }
  if (reading.state === 'judged') return { state: 'judged', scenario: reading.scenario }
  return reading.reason === 'no-match' ? { state: 'no-match' } : { state: 'unreadable', reason: reading.reason }
}

export function attachMarketStateReadingChangeSignals(deps: MarketStateReadingChangeMountDeps): ModuleSignalQuery {
  return createReadingChangeSignalsQuery({
    readTick: async ({ asOf }) => ({
      // 拍桶只在这里落一次：信号上的 observedAt 与去重键必须同拍。
      tickBucketStart: sharpMoveTickBucketStart(asOf) ?? asOf,
      current: readingStateOf(deps.readReading({ asOf })),
      previous: deps.readPreviousLanded()
    }),
    ...(deps.confirmation === undefined ? {} : { confirmation: deps.confirmation })
  })
}
