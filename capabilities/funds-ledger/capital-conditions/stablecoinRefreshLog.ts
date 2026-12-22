import { settledSegmentDriftLogLine, type SettledSegmentDrift } from './settledSegmentDrift'

/**
 * 稳定币刷新那一行的正文。**入参是 `unknown`**：调用方只承诺「refresh 会给点什么」，
 * 这里按结构读，读不到就写 `unrecorded`——不猜、不拿上一轮的数顶。
 *
 * 从产品 `jobs/registerIntelligenceJobs.ts` 搬入本包（B1 收尾）：这一行说的是稳定币刷新
 * 读到了哪两天、写没写库、已结算段被改了多少，内容属于 funds-ledger 的刷新语义。
 */
export function stablecoinRefreshLogMessage(refreshed: unknown): string {
  const state = readStablecoinRefreshState(refreshed)
  // `wrote` 由状态推出来，不另设入参：只有 `updated` 才是写库，`unchanged` 就是「成功了但判成没变」——
  // 2026-12-02 那天的关键一句正是这个状态。
  const wrote = state === 'updated' ? 'yes' : state === 'unchanged' ? 'no' : 'unknown'
  const detail = readStablecoinRefreshDetail(refreshed)
  const parts = [`state=${state}`, `wrote=${wrote}`]
  parts.push(detail.verifiedAt === undefined ? 'verifiedAt=unrecorded' : `verifiedAt=${detail.verifiedAt}`)
  parts.push(detail.lastDays === undefined
    ? 'lastDays=unrecorded'
    : `lastDays=${detail.lastDays.map((row) => `${row.tradingDate}:${row.totalUsd}`).join(',')}`)
  if (detail.drift !== undefined) parts.push(settledSegmentDriftLogLine(detail.drift))
  const headers = detail.responseHeaders
  if (headers?.etag !== undefined) parts.push(`etag=${headers.etag}`)
  if (headers?.age !== undefined) parts.push(`age=${headers.age}`)
  if (headers?.cfCacheStatus !== undefined) parts.push(`cfCacheStatus=${headers.cfCacheStatus}`)
  return `Stablecoin refresh: ${parts.join(' ')}.`
}

/** 状态。形状不认识时记 `unknown`——不猜成 `unchanged`，那会把读到的东西说成没变。 */
export function readStablecoinRefreshState(value: unknown): string {
  if (!isPlainRecord(value)) return 'unknown'
  return typeof value.state === 'string' && value.state.length > 0 ? value.state : 'unknown'
}

type StablecoinRefreshLogDetail = Readonly<{
  verifiedAt?: string
  lastDays?: readonly Readonly<{ tradingDate: string; totalUsd: number }>[]
  drift?: SettledSegmentDrift
  responseHeaders?: Readonly<{ etag?: string; age?: string; cfCacheStatus?: string }>
}>

/** 结构化地读那几格：字段缺席就是缺席，坏行丢掉，不补、不换算。 */
function readStablecoinRefreshDetail(value: unknown): StablecoinRefreshLogDetail {
  if (!isPlainRecord(value)) return {}
  const verifiedAt = typeof value.verifiedAt === 'string' && value.verifiedAt.length > 0 ? value.verifiedAt : undefined
  const lastDays = Array.isArray(value.lastDays)
    ? value.lastDays.filter(isStablecoinDayRow).slice(-2)
    : []
  const drift = isSettledSegmentDrift(value.drift) ? value.drift : undefined
  const headers = isPlainRecord(value.responseHeaders) ? readResponseHeaderFields(value.responseHeaders) : undefined
  return Object.freeze({
    ...(verifiedAt === undefined ? {} : { verifiedAt }),
    ...(lastDays.length === 0 ? {} : { lastDays: Object.freeze(lastDays) }),
    ...(drift === undefined ? {} : { drift }),
    ...(headers === undefined ? {} : { responseHeaders: headers })
  })
}

function isStablecoinDayRow(value: unknown): value is Readonly<{ tradingDate: string; totalUsd: number }> {
  return isPlainRecord(value) &&
    typeof value.tradingDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.tradingDate) &&
    typeof value.totalUsd === 'number' && Number.isFinite(value.totalUsd)
}

function isSettledSegmentDrift(value: unknown): value is SettledSegmentDrift {
  return isPlainRecord(value) &&
    (value.outcome === 'coherent' || value.outcome === 'restated') &&
    [value.comparedDays, value.changedDays, value.maxDayDeltaRatio, value.changedBeforeDays]
      .every((entry) => typeof entry === 'number' && Number.isFinite(entry))
}

function readResponseHeaderFields(value: Record<string, unknown>): Readonly<{ etag?: string; age?: string; cfCacheStatus?: string }> | undefined {
  const read = (key: string): string | undefined => {
    const entry = value[key]
    return typeof entry === 'string' && entry.length > 0 && entry.length <= 200 ? entry : undefined
  }
  const etag = read('etag')
  const age = read('age')
  const cfCacheStatus = read('cfCacheStatus')
  if (etag === undefined && age === undefined && cfCacheStatus === undefined) return undefined
  return Object.freeze({
    ...(etag === undefined ? {} : { etag }),
    ...(age === undefined ? {} : { age }),
    ...(cfCacheStatus === undefined ? {} : { cfCacheStatus })
  })
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
