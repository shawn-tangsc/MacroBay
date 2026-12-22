import type { JobRuntime } from '@platform/jobs'
import { crossAssetPolicy } from './crossAssetPolicy'
import { MARKET_WATCH_PRODUCT_ID } from '../macro-market/marketWatchIdentity'
import { CROSS_ASSET_INDEX_COLLECT_JOB_ID } from '../contracts/jobIds'

export { CROSS_ASSET_INDEX_COLLECT_JOB_ID } from '../contracts/jobIds'
const PRODUCT_ID = MARKET_WATCH_PRODUCT_ID

/**
 * A fifteen-minute clock for the licensed Nasdaq 100 index.
 *
 * It is the row's fallback, so it does not have to tick: one request per quarter hour is 2,880 a
 * month, and the provider's budget stays with the real dollar index. The tick spends nothing at all
 * when the reader has switched the source off.
 */
export function crossAssetIndexJobDefinitions(
  /** 采集是否排期：默认读策略。用例用它把「恢复排期那天的形状」也钉住。 */
  collection: 'scheduled' | 'unsupported-by-plan' = crossAssetPolicy.index.collection
): readonly Readonly<Record<string, unknown>>[] {
  /**
   * **当前套餐不覆盖 USTEC**（实测 HTTP 400 `ERR_0008_SYMBOL_NOT_SUPPORTED`），所以这里不再登记
   * 任何作业：每 15 分钟一次永久拒绝没有意义，日志里也只会多一堆同样的错。
   *
   * 历史 115 条不删——那是那段时间真实的读数，只是不再增长。纳指这一行由 `QQQUSDT` 代理回答，
   * 界面上它的名字就是「QQQ」。换到覆盖 USTEC 的套餐/源后，把这里恢复成原来那两个定义即可。
   */
  if (collection !== 'scheduled') return []
  const definition = {
    id: CROSS_ASSET_INDEX_COLLECT_JOB_ID, owner: 'capability' as const, capabilityId: 'market-watch',
    handlerId: CROSS_ASSET_INDEX_COLLECT_JOB_ID, title: 'Collect the real Nasdaq 100 index',
    audience: 'user' as const,
    trigger: { kind: 'interval' as const, intervalMs: crossAssetPolicy.index.intervalMs, anchor: 'lastComplete' as const },
    payload: {}
  }
  // The startup tick looks immediately, so a reader who opens the app mid-session does not stare at a
  // proxy label for five minutes while a perfectly good key sits in the vault.
  return [definition, { ...definition, id: `${CROSS_ASSET_INDEX_COLLECT_JOB_ID}:startup`, trigger: { kind: 'manual' as const }, payload: { startup: true } }]
}

/**
 * Registers the collector and asks for one startup tick.
 *
 * The interval is not armed here: a source that is switched off must own no job registration
 * (user, 2026-11-11). The schedule is owned by `intelligenceSourcesService` through
 * `sourceOwnedJobSchedules`, the single place that reads this source's switch.
 */
export function registerCrossAssetIndexJob(
  jobRuntime: JobRuntime,
  run: () => Promise<unknown>,
  collection: 'scheduled' | 'unsupported-by-plan' = crossAssetPolicy.index.collection
): void {
  const definitions = crossAssetIndexJobDefinitions(collection)
  // 停采期间（`collection !== 'scheduled'`）不注册 handler、也不排队：没有任何作业该跑。
  if (definitions.length === 0) return
  jobRuntime.registerHandler(CROSS_ASSET_INDEX_COLLECT_JOB_ID, async () => { await run() })
  const startup = definitions[1]
  if (startup !== undefined) void jobRuntime.enqueueDefinition(startup as never).catch(() => undefined)
}
