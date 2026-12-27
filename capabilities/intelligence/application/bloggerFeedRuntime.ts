import { join } from 'node:path'

import type { IntelligenceSourceProfile, RawRecordStore } from '@capabilities/data-sources'
import { getIntelligenceSourceDefinition } from '@capabilities/data-sources/browser'

import type { BloggerFeedQuery, BloggerFeedView } from '../contracts/bloggerPosts'
import {
  createMonkeyPostValueStoreOrUndefined,
  monkeyPostValueStorePolicy,
  type MonkeyPostValueStore
} from '../store/monkeyPostValueStore'
import { createBloggerFeedReader } from '../x-bloggers/bloggerFeedRead'
import type { XBloggerWhitelistReadResult } from '../contracts/xBloggerWhitelist'
import {
  BLOGGER_METRICS_FILE_NAME,
  createBloggerMetricsStore,
  type BloggerMetricsStore
} from '../store/bloggerMetricsStore'

/**
 * 博主帖 feed 的运行时构造（页面 IPC、`get_blogger_posts`、巳蛇读口、墨尾 lead 判定共用这一份）：
 * 注入 x-bloggers 源定义/档案与**信息价值判定读口**（r55 §十二）。价值库打不开/读失败时读口抛错，
 * feed 返回 `unavailable`（`blogger-value-store-unavailable`），绝不当成「没有帖」。
 */
export function createBloggerFeedRuntime(input: Readonly<{
  rawRecordStore: Pick<RawRecordStore, 'listBySourceId' | 'readPayloadBody'>
  resolveProfile: () => Promise<IntelligenceSourceProfile | undefined>
  now: () => string
  valueStore: () => MonkeyPostValueStore | undefined
  metricsStore?: Pick<BloggerMetricsStore, 'latestByPostKeys' | 'samplesForPost'>
  readWhitelist?: () => XBloggerWhitelistReadResult
}>): (query?: BloggerFeedQuery) => Promise<BloggerFeedView> {
  return createBloggerFeedReader({
    rawRecordStore: input.rawRecordStore,
    resolveDefinition: () => getIntelligenceSourceDefinition('x-bloggers'),
    resolveProfile: input.resolveProfile,
    now: input.now,
    readValueVerdicts: () => {
      const store = input.valueStore()
      if (store === undefined) throw new Error('blogger-value-store-unavailable')
      return store.listVerdicts()
    },
    ...(input.metricsStore === undefined ? {} : { metricsStore: input.metricsStore }),
    ...(input.readWhitelist === undefined ? {} : { readWhitelist: input.readWhitelist })
  })
}

/**
 * 博主帖运行时块：建价值判定库 + feed 读口（self runtime 只需一行解构）。
 * 价值库打不开时 `valueStore` 为 undefined，feed 读口按 `unavailable` 处理（不把拿不到当没有）。
 */
export function createBloggerRuntime(input: Readonly<{
  dataDir: string
  rawRecordStore: Pick<RawRecordStore, 'listBySourceId' | 'readPayloadBody'>
  resolveProfile: () => Promise<IntelligenceSourceProfile | undefined>
  now: () => string
  log?: (level: 'info' | 'warn' | 'error', message: string, fields?: Readonly<Record<string, unknown>>) => void
  readWhitelist?: () => XBloggerWhitelistReadResult
}>): Readonly<{
  valueStore: MonkeyPostValueStore | undefined
  metricsStore: BloggerMetricsStore | undefined
  readBloggerFeed: (query?: BloggerFeedQuery) => Promise<BloggerFeedView>
}> {
  const valueStore = createMonkeyPostValueStoreOrUndefined(
    join(input.dataDir, monkeyPostValueStorePolicy.fileName),
    input.log
  )
  let metricsStore: BloggerMetricsStore | undefined
  try {
    metricsStore = createBloggerMetricsStore(join(input.dataDir, BLOGGER_METRICS_FILE_NAME))
  } catch (error) {
    input.log?.('warn', 'Blogger metrics storage unavailable', {
      marker: 'mi.x-bloggers.metrics',
      reason: error instanceof Error ? error.message : String(error)
    })
    metricsStore = undefined
  }
  const readBloggerFeed = createBloggerFeedRuntime({
    rawRecordStore: input.rawRecordStore,
    resolveProfile: input.resolveProfile,
    now: input.now,
    valueStore: () => valueStore,
    ...(metricsStore === undefined ? {} : { metricsStore }),
    ...(input.readWhitelist === undefined ? {} : { readWhitelist: input.readWhitelist })
  })
  return { valueStore, metricsStore, readBloggerFeed }
}
