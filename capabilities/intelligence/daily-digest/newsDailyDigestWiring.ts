import { join } from 'node:path'

import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import type { JobRuntime } from '@platform/jobs'

import { createSourceCatalog, currentSourceRegistry } from '@capabilities/data-sources/browser'

import type { IntelligenceSelfRuntime } from '../application/intelligenceSelfRuntimeTypes'
import { createBloggerValueVisibility } from '../blogger-value/bloggerValueVisibility'
import { monkeyHandoffEventKeyOf } from '../contracts/monkeyHandoff'
import type { DailyDigestBriefingReadPort } from '../contracts/newsDailyDigest'
import { EMPTY_NEWS_INTEREST_PROFILE } from '../contracts/newsInterestProfile'
import { readWorthyTopicsAt } from '../square-hot-topics/squareHotTopicsWorthy'
import { readNewsMaterialsOf } from '../store/newsMaterialStore'
import { createNewsDailyDigestStore, newsDailyDigestStorePolicy } from '../store/newsDailyDigestStore'
import { registerNewsDailyDigestJob } from './newsDailyDigestJob'
import type { NewsDailyDigestSources } from './newsDailyDigestRunner'

/**
 * 每日「申猴情报摘要」的运行时接线（r57 P1）。
 *
 * 把自建运行时（新闻库/素材库/兴趣画像/热点 worthy/lead 判定/交接库）、平台读口（卯兔已列新闻清单）、
 * 通知提交口与 job 调度接到一起。只读投影，不重跑模型判断；不新建通道、不直推。
 */
export type NewsDailyDigestRuntimePorts = Pick<
  CapabilityRuntimePorts,
  'dataDir' | 'now' | 'getTimeZone' | 'log' | 'notifications' | 'readPorts' | 'onSettingsCommitted'
>

function sourceNameOf(sourceId: string): string | undefined {
  try {
    return createSourceCatalog(currentSourceRegistry().sourceCatalogEntries).get(sourceId)?.displayName
  } catch {
    return undefined
  }
}

export function registerNewsDailyDigestRuntime(input: Readonly<{
  jobRuntime: JobRuntime
  ports: NewsDailyDigestRuntimePorts
  self: () => IntelligenceSelfRuntime | undefined
}>): Readonly<{ dispose: () => void }> {
  let store: ReturnType<typeof createNewsDailyDigestStore>
  try {
    store = createNewsDailyDigestStore(join(input.ports.dataDir, newsDailyDigestStorePolicy.fileName))
  } catch (error) {
    // 摘要记录库打不开不该拖垮整个情报运行时：留一行具名日志，这一期不注册（下一期/下次启动再试）。
    input.ports.log?.('warn', 'Monkey daily digest store unavailable', {
      marker: 'mi.monkey-daily-digest',
      state: 'failed',
      reason: error instanceof Error ? error.message.slice(0, 160) : 'Error'
    })
    return { dispose: () => undefined }
  }
  const sources: NewsDailyDigestSources = {
    now: input.ports.now,
    getTimeZone: input.ports.getTimeZone,
    readJudgedNews: (query) => {
      const materialStore = input.self()?.newsMaterialStore()
      if (materialStore === undefined) throw new Error('news-material-store-unavailable')
      return materialStore.listJudgedItems(query)
    },
    readMaterials: (itemId) => {
      const materialStore = input.self()?.newsMaterialStore()
      return materialStore === undefined ? undefined : readNewsMaterialsOf(materialStore, itemId)
    },
    sentimentOf: (itemId) => input.self()?.newsStore()?.getNewestSentiment(itemId),
    sourceNameOf,
    readWorthyTopics: (now) => readWorthyTopicsAt(now),
    listLeadJudgments: ({ from, to }) => input.self()?.leadJudgmentStore?.list({ from, to }) ?? [],
    handoffLeadOf: (statusId) => input.self()?.monkeyHandoffStore?.getByEventKey(monkeyHandoffEventKeyOf(`x-post:${statusId}`)),
    isBloggerPostKeep: (statusId) => {
      const self = input.self()
      if (self === undefined) throw new Error('blogger-value-store-unavailable')
      return createBloggerValueVisibility({
        valueStore: self.bloggerValueStore,
        rawRecordStore: self.rawRecordStore
      }).isPostKeep(statusId)
    },
    readInterestProfile: () => input.self()?.readInterestProfile() ?? EMPTY_NEWS_INTEREST_PROFILE,
    readBriefingListedNews: (request) => {
      const port = input.ports.readPorts?.get<DailyDigestBriefingReadPort>('briefing')
      if (port?.queryDailyBriefingListedNewsIds === undefined) return undefined
      try {
        return Promise.resolve(port.queryDailyBriefingListedNewsIds(request))
      } catch {
        return undefined
      }
    },
    store,
    submitNotification: input.ports.notifications.submit,
    ...(input.ports.log === undefined ? {} : { log: input.ports.log })
  }
  return registerNewsDailyDigestJob(input.jobRuntime, {
    sources,
    ...(input.ports.onSettingsCommitted === undefined ? {} : { onSettingsCommitted: input.ports.onSettingsCommitted })
  })
}
