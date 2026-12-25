import type { BazaarTime } from './bazaarTime'

/** 博主帖采集来源：标题栏右侧 meta 只读这一条来源健康，不拿 feed 的 asOf/generatedAt 冒充。 */
export const BLOGGER_SOURCE_ID = 'x-bloggers'

export type BazaarSourceHealthEntry = Readonly<{
  sourceId: string
  latestSuccessAt?: string
  latestFailureAt?: string
}>

/** 来源健康只读口的最小形状：真实结果（MarketIntelligenceQueryResult<SourceHealthData>）结构上兼容。 */
export type BazaarSourceHealthResult = Readonly<{
  data: Readonly<{ sources: readonly BazaarSourceHealthEntry[] }>
}>

export type BazaarSourceHealthClient = Readonly<{
  getSources: (input: Readonly<{ asOf: string }>) => Promise<BazaarSourceHealthResult>
}>

/** 读口的四种落定状态；loading 不渲染 meta，unavailable 与「无记录」严格分开。 */
export type BazaarBloggerCollectionRead =
  | Readonly<{ state: 'loading' }>
  | Readonly<{ state: 'unavailable' }>
  | Readonly<{ state: 'ready'; latestSuccessAt?: string; latestFailureAt?: string }>

/** 交给面板的展示态：hidden 无 meta；时间已按读者时区格式化。 */
export type BazaarBloggerCollectionMeta =
  | Readonly<{ state: 'hidden' }>
  | Readonly<{ state: 'unreadable' }>
  | Readonly<{ state: 'none' }>
  | Readonly<{ state: 'success'; time: string }>
  | Readonly<{ state: 'failed'; time: string }>

/** 从来源健康结果取 x-bloggers；结果里没有这条来源视为读不到，不当作「尚未采集」。 */
export function collectionHealthOfSourceHealth(
  result: BazaarSourceHealthResult
): BazaarBloggerCollectionRead {
  const source = result.data.sources.find((entry) => entry.sourceId === BLOGGER_SOURCE_ID)
  if (source === undefined) return { state: 'unavailable' }
  return {
    state: 'ready',
    ...(source.latestSuccessAt === undefined ? {} : { latestSuccessAt: source.latestSuccessAt }),
    ...(source.latestFailureAt === undefined ? {} : { latestFailureAt: source.latestFailureAt })
  }
}

type Timed = Readonly<{ ms: number; time: string }>

function timedOf(iso: string | undefined, time: BazaarTime): Timed | undefined {
  if (iso === undefined) return undefined
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return undefined
  const formatted = time.dateTime(iso)
  if (formatted === '') return undefined
  return { ms, time: formatted }
}

/**
 * 最近一次成功/失败：较晚者决定成败，同一时刻按失败（不把失败说成成功）；
 * 非法时刻当不存在，两个都不存在是「尚未采集」，不是「读不到」。
 */
export function bazaarBloggerCollectionMeta(
  health: BazaarBloggerCollectionRead,
  time: BazaarTime
): BazaarBloggerCollectionMeta {
  if (health.state === 'loading') return { state: 'hidden' }
  if (health.state === 'unavailable') return { state: 'unreadable' }
  const success = timedOf(health.latestSuccessAt, time)
  const failure = timedOf(health.latestFailureAt, time)
  if (failure !== undefined && (success === undefined || failure.ms >= success.ms)) {
    return { state: 'failed', time: failure.time }
  }
  if (success !== undefined) return { state: 'success', time: success.time }
  return { state: 'none' }
}
