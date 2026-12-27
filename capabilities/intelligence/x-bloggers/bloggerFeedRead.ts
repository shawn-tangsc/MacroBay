import type {
  IntelligenceSourceDefinition,
  IntelligenceSourceProfile,
  RawRecordStore
} from '@capabilities/data-sources'

import type {
  BloggerFeedQuery,
  BloggerFeedView,
  BloggerPostView
} from '../contracts/bloggerPosts'
import {
  bloggerMetricsPolicy,
  bloggerMetricsPostKey,
  computeBloggerGrowth,
  type BloggerPostMetricsView
} from '../contracts/bloggerMetrics'
import type { BloggerMetricsStore } from '../store/bloggerMetricsStore'
import {
  BLOGGER_FEED_DEFAULT_LIMIT,
  BLOGGER_FEED_MATERIAL_MAX_LIMIT,
  BLOGGER_FEED_WINDOW_MS
} from '../contracts/bloggerPosts'
import {
  bloggerPostKeyOf,
  isBloggerPostKeep,
  type BloggerValueVerdictRecord
} from '../contracts/bloggerValueVerdict'
import { xArticlesAccountsOf } from '../x-articles/xArticlesParser'
import {
  resolveXBloggerWhitelist,
  xBloggerWhitelistDefaultsFromConfig,
  type XBloggerWhitelistReadResult
} from '../contracts/xBloggerWhitelist'
import { bloggerRawPostOf } from './bloggerRawPost'

export type BloggerFeedReaderDeps = Readonly<{
  rawRecordStore: Pick<RawRecordStore, 'listBySourceId' | 'readPayloadBody'>
  resolveDefinition: () => IntelligenceSourceDefinition | undefined
  resolveProfile: () => Promise<IntelligenceSourceProfile | undefined>
  now: () => string
  /**
   * 信息价值判定读口（r55 §十二）：只返回 `keep` 且 `contentSig` 与当前正文一致的帖；
   * `drop`/未判/签名不一致一律不返回。读失败（抛错）→ 整个读口 `unavailable`，绝不退成 empty。
   */
  readValueVerdicts: () => readonly BloggerValueVerdictRecord[]
  /** 计数时间序列库（可选）：读 latest/样本嵌进 feed；未接或读失败 → metricsState:'unavailable'。 */
  metricsStore?: Pick<BloggerMetricsStore, 'latestByPostKeys' | 'samplesForPost'>
  /** 白名单读口（架构设计 §3.3）：error → feed unavailable，不画成 no-whitelist/空；不按当前名单过滤旧帖。 */
  readWhitelist?: () => XBloggerWhitelistReadResult
}>

function clampLimit(value: unknown): number {
  const numeric = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : BLOGGER_FEED_DEFAULT_LIMIT
  return Math.max(1, Math.min(BLOGGER_FEED_MATERIAL_MAX_LIMIT, numeric))
}

/** 游标分页（按 postedAt desc, id desc）：游标就是不透明串，内容是上一页最后一条的 (postedAt, id)。 */
type BloggerFeedCursor = Readonly<{ postedAt: string; id: string }>

function encodeBloggerCursor(cursor: BloggerFeedCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url')
}

function decodeBloggerCursor(value: string): BloggerFeedCursor | undefined {
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as unknown
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined
    const row = parsed as Record<string, unknown>
    if (typeof row.postedAt !== 'string' || typeof row.id !== 'string' || row.id === '') return undefined
    const ms = Date.parse(row.postedAt)
    if (!Number.isFinite(ms)) return undefined
    return { postedAt: new Date(ms).toISOString(), id: row.id }
  } catch {
    return undefined
  }
}

/**
 * 博主帖只读读函数：页面 IPC 与巳蛇工具共用。
 *
 * 数据源是 raw record（sourceId='x-bloggers'，7 天保留）；不建新表、不读 news_sentiment。
 * - **信息价值门槛（r55 §十二）**：先按价值库剔除 `drop`/未判/`contentSig` 不一致的帖，再做
 *   时间/句柄/itemId/分页过滤；读不到正文的帖按未判处理（不展示）；价值库读失败 → `unavailable`
 *   （`blogger-value-store-unavailable`），不画成 empty；
 * - `empty` 的 cause 分开 no-whitelist / source-disabled / no-posts；
 * - 读库抛错 → `unavailable`（不画成 empty）；
 * - 游标分页：按 postedAt desc, id desc，`nextCursor` 只在 available 且还有下一页时给。
 */
export function createBloggerFeedReader(deps: BloggerFeedReaderDeps): (query?: BloggerFeedQuery) => Promise<BloggerFeedView> {
  return async (query: BloggerFeedQuery = {}): Promise<BloggerFeedView> => {
    const generatedAt = deps.now()
    const rawAsOf = typeof query.asOf === 'string' && query.asOf.trim().length > 0 ? query.asOf.trim() : generatedAt
    const asOfMs = Date.parse(rawAsOf)
    if (!Number.isFinite(asOfMs)) {
      return { state: 'unavailable', asOf: rawAsOf, generatedAt, reason: 'invalid-as-of' }
    }
    const asOf = new Date(asOfMs).toISOString()
    const cursorText = typeof query.cursor === 'string' && query.cursor.trim().length > 0 ? query.cursor.trim() : undefined
    const cursor = cursorText === undefined ? undefined : decodeBloggerCursor(cursorText)
    if (cursorText !== undefined && cursor === undefined) {
      return { state: 'unavailable', asOf, generatedAt, reason: 'invalid-cursor' }
    }
    try {
      const definition = deps.resolveDefinition()
      if (definition === undefined) {
        return { state: 'unavailable', asOf, generatedAt, reason: 'x-bloggers-source-not-registered' }
      }
      const fallbackAccounts = xArticlesAccountsOf(definition.adapterConfig)
      let accounts: readonly { restId: string; handle?: string; description?: string; label?: string }[] = fallbackAccounts
      if (deps.readWhitelist !== undefined) {
        const resolved = resolveXBloggerWhitelist({
          read: deps.readWhitelist(),
          defaults: xBloggerWhitelistDefaultsFromConfig(definition.adapterConfig.accounts)
        })
        if (resolved.state === 'error') {
          return { state: 'unavailable', asOf, generatedAt, reason: 'x-blogger-whitelist-unreadable' }
        }
        accounts = resolved.accounts
      }
      if (accounts.length === 0) {
        return { state: 'empty', asOf, generatedAt, cause: 'no-whitelist' }
      }
      const descriptionsByHandle = new Map<string, string>()
      const labelsByHandle = new Map<string, string>()
      for (const account of accounts) {
        const handleKey = typeof account.handle === 'string' ? account.handle.trim().replace(/^@/u, '').toLowerCase() : ''
        const description = typeof account.description === 'string' ? account.description.trim() : ''
        if (handleKey !== '' && description !== '') descriptionsByHandle.set(handleKey, description)
        const label = typeof account.label === 'string' ? account.label.trim() : ''
        if (handleKey !== '' && label !== '') labelsByHandle.set(handleKey, label)
      }
      const profile = await deps.resolveProfile()
      if (profile?.enabled !== true || (definition.readiness ?? 'live') !== 'live') {
        return { state: 'empty', asOf, generatedAt, cause: 'source-disabled' }
      }
      const window = query.window === '24h' ? '24h' : '7d'
      const cutoffMs = asOfMs - BLOGGER_FEED_WINDOW_MS[window]
      const limit = clampLimit(query.limit)
      const wantedHandle = typeof query.handle === 'string' && query.handle.trim().length > 0
        ? query.handle.trim().replace(/^@/, '').toLowerCase()
        : undefined
      const wantedItemId = typeof query.itemId === 'string' && query.itemId.trim().length > 0 ? query.itemId.trim() : undefined

      let verdicts: Map<string, BloggerValueVerdictRecord>
      try {
        verdicts = new Map(deps.readValueVerdicts().map((record) => [record.postKey, record]))
      } catch {
        return { state: 'unavailable', asOf, generatedAt, reason: 'blogger-value-store-unavailable' }
      }

      const records = deps.rawRecordStore.listBySourceId('x-bloggers')
      const items: BloggerPostView[] = []
      for (const record of records) {
        const post = bloggerRawPostOf(record, (entry) => deps.rawRecordStore.readPayloadBody(entry))
        if (post === undefined) continue
        // 读不到正文的帖按未判处理（不展示），不当成「没有文字」放行。
        if (post.textState !== 'available') continue
        const verdict = verdicts.get(bloggerPostKeyOf(post.id))
        if (!isBloggerPostKeep({
          verdict: verdict?.verdict,
          contentSig: verdict?.contentSig,
          currentSig: post.contentSig
        })) continue
        const postedMs = Date.parse(post.postedAt)
        if (!Number.isFinite(postedMs) || postedMs > asOfMs || postedMs < cutoffMs) continue
        if (wantedHandle !== undefined && post.handle.toLowerCase() !== wantedHandle) continue
        if (wantedItemId !== undefined
          && wantedItemId !== post.id
          && wantedItemId !== post.rawRecordId
          && wantedItemId !== `x:post:${post.id}`) continue
        const description = descriptionsByHandle.get(post.handle.toLowerCase())
        const label = labelsByHandle.get(post.handle.toLowerCase())
        items.push({
          id: post.id,
          handle: post.handle,
          ...(post.displayName ? { displayName: post.displayName } : {}),
          ...(description === undefined ? {} : { description }),
          ...(label === undefined ? {} : { label }),
          postedAt: post.postedAt,
          url: post.url,
          text: post.text,
          textState: post.textState,
          ...(post.truncated ? { truncated: true } : {}),
          ...(post.media === undefined ? {} : { media: post.media })
        })
      }
      items.sort((left, right) => right.postedAt.localeCompare(left.postedAt) || right.id.localeCompare(left.id))
      const after = cursor === undefined
        ? items
        : items.filter(item => item.postedAt < cursor.postedAt
          || (item.postedAt === cursor.postedAt && item.id < cursor.id))
      const limited = after.slice(0, limit)
      if (limited.length === 0) return { state: 'empty', asOf, generatedAt, cause: 'no-posts' }
      let metricsState: 'available' | 'unavailable' = 'unavailable'
      let withMetrics: BloggerPostView[] = limited
      if (deps.metricsStore !== undefined) {
        try {
          const latestMap = deps.metricsStore.latestByPostKeys(limited.map((item) => bloggerMetricsPostKey(item.id)))
          withMetrics = limited.map((item) => {
            const postKey = bloggerMetricsPostKey(item.id)
            const row = latestMap.get(postKey)
            if (row === undefined) return item
            const postedMs = Date.parse(item.postedAt)
            const ageMs = asOfMs - postedMs
            const samples = Number.isFinite(postedMs) && ageMs >= 0 && ageMs <= bloggerMetricsPolicy.maxPostAgeMs
              ? deps.metricsStore!.samplesForPost(postKey, {
                  fromIso: new Date(postedMs).toISOString(),
                  toIso: asOf,
                  limit: bloggerMetricsPolicy.maxSeriesSamples
                })
              : []
            const growth = computeBloggerGrowth({ publishedAt: item.postedAt, asOf, samples })
            const metrics: BloggerPostMetricsView = {
              postKey,
              latest: { observedAt: row.observedAt, source: row.source, counts: row.counts },
              growthState: growth.state,
              ...(growth.state === 'available' ? { growth } : {})
            }
            return { ...item, metrics }
          })
          metricsState = 'available'
        } catch {
          metricsState = 'unavailable'
          withMetrics = limited
        }
      }
      const last = limited[limited.length - 1]!
      const hasMore = after.length > limited.length
      return {
        state: 'available',
        asOf,
        generatedAt,
        metricsState,
        items: withMetrics,
        ...(hasMore ? { nextCursor: encodeBloggerCursor({ postedAt: last.postedAt, id: last.id }) } : {})
      }
    } catch (error) {
      return {
        state: 'unavailable',
        asOf,
        generatedAt,
        reason: error instanceof Error ? error.message : String(error)
      }
    }
  }
}
