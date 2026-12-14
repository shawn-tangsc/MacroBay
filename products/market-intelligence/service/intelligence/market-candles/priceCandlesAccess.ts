import { join } from 'node:path'

import { INTELLIGENCE_DEFAULT_USER_AGENT } from '../adapters/intelligenceHttpFetch'
import { intelligenceHttpRequest } from '../adapters/intelligenceHttpClient'
import type { SourceProfileStore } from '../application/sourceProfileStore'
import { createMarketCandlesRateLimiter } from './marketCandlesRateLimiter'
import { createMarketCandlesStore, marketCandlesStoragePolicy } from './marketCandlesStore'
import { marketCandlesProviders } from './marketCandlesProviderPolicy'
import { createPriceCandlesService, type PriceCandlesResult } from './priceCandlesService'
import { createTwelveDataCandlesClient } from './twelveDataCandlesClient'

/**
 * 把「按需取一段 K 线」接到模块表面上的那一层。
 *
 * 只在**有人真问**时才开库、才解析凭据、才发请求：启动不建连接、不注册作业、不轮询——
 * 这是用户 2026-12-12 定的本批硬边界（拉取式缓存）。
 *
 * 凭据与源开关**每次现解析**：读者在设置里关掉源或换掉键之后，下一次提问就该立刻生效，
 * 不需要重启应用。所以服务对象按请求构造（它自己无状态），库与限流器共享同一份。
 */
export type PriceCandlesRange = Readonly<{
  symbol: string
  interval: string
  fromMs: number
  toMs: number
}>

export type PriceCandlesAccess = Readonly<{
  get: (range: PriceCandlesRange) => Promise<PriceCandlesResult>
}>

const provider = marketCandlesProviders['twelve-data-market']!

export function createPriceCandlesAccess(input: Readonly<{
  /** 可以给函数：注册表在启动时不碰 Electron 的 app.getPath，第一次真取数才解析目录。 */
  dataDir: string | (() => string)
  profileStore: Pick<SourceProfileStore, 'resolveProfile'>
  /** 只取 apiKey：凭据记录的其他字段不进这一层，也不进任何日志。 */
  credentialStore: { getByRef: (credentialRef: string) => Promise<Readonly<{ apiKey?: string }> | null> }
  now?: () => number
  /** Test seam：生产走 `intelligenceHttpRequest`（代理 + 出网守卫），用例里换掉这一口。 */
  fetch?: (url: string) => Promise<Readonly<{ status: number; body: unknown }>>
}>): PriceCandlesAccess {
  const now = input.now ?? (() => Date.now())
  let store: ReturnType<typeof createMarketCandlesStore> | undefined
  const storeOf = (): ReturnType<typeof createMarketCandlesStore> =>
    (store ??= createMarketCandlesStore(join(typeof input.dataDir === 'function' ? input.dataDir() : input.dataDir, marketCandlesStoragePolicy.fileName)))

  const client = createTwelveDataCandlesClient({
    now,
    fetch: input.fetch ?? (async (url) => {
      const response = await intelligenceHttpRequest(
        {
          url,
          method: 'GET',
          headers: { Accept: 'application/json', 'User-Agent': INTELLIGENCE_DEFAULT_USER_AGENT },
          timeoutMs: 8_000
        },
        // 一次提问最多打一次：重试会把免费额度与「一次提问一次外呼」的判据一起打掉。
        { retryPolicy: { maxAttempts: 1 }, redactHeaders: ['authorization', 'x-api-key'] }
      )
      let body: unknown
      try {
        body = JSON.parse(response.bodyText) as unknown
      } catch {
        body = undefined
      }
      return { status: response.status, body }
    })
  })

  async function get(range: PriceCandlesRange): Promise<PriceCandlesResult> {
    const profile = await input.profileStore.resolveProfile(provider.providerId)
    if (profile.enabled === false) {
      return {
        state: 'unavailable', symbol: range.symbol, interval: range.interval,
        candles: [], sourceIds: [], failureCode: 'source-disabled'
      }
    }
    const credentialRef = profile.credentialRef ?? provider.credentialRef
    const credential = credentialRef
      ? (await input.credentialStore.getByRef(credentialRef as never))?.apiKey
      : undefined
    const opened = storeOf()
    return createPriceCandlesService({
      store: opened,
      client,
      limiter: createMarketCandlesRateLimiter({ store: opened, now }),
      credential: () => credential,
      now
    }).get(range)
  }

  return { get }
}
