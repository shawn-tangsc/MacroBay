import type { WorkLogActivitySnapshot } from '../../../service/intelligence/store/workLogActivity'
import type { WorkLogDetail, WorkLogPage } from '../../../service/intelligence/store/workLogStore'
import type { PostRunSource } from '../../../contracts/postRunSource'
import type { WorkLogActorStatus } from '../../../contracts/workLog'
import {
  WORK_LOG_ACTIVITY_METHOD, WORK_LOG_DETAIL_METHOD, WORK_LOG_LIST_METHOD, WORK_LOG_POST_RUN_SOURCE_METHOD,
  WORK_LOG_PRODUCT_ID, WORK_LOG_STATUS_SUMMARY_METHOD
} from '../../../service/intelligence/ipc/registerWorkLogIpc'
import { INTELLIGENCE_WORK_LOG_ACTIVITY_EVENT, INTELLIGENCE_WORK_LOG_APPENDED_EVENT } from '../../../contracts/intelligenceWorkLogEvent'

/**
 * 殿的渲染层端口（**只读**）：`list` / `detail` 走产品 IPC，事件走产品事件通道。
 *
 * 主机没有这条通道时订不上就什么都不订（同一个产品的既有做法）：事件只是叫醒，丢一条最多是
 * 晚一次拉取；拉取失败由读方进错误态，不许画成「没有记录」。
 */
export type ProductsInvoke = (productId: string, method: string, payload?: unknown) => Promise<unknown>
export type ProductEventSubscribe = (productId: string, event: string, listener: (data: unknown) => void) => () => void

function defaultInvoke(): ProductsInvoke {
  const products = typeof window === 'undefined' ? undefined : window.platform?.products
  return (productId, method, payload) => products!.invoke(productId, method, payload)
}

function defaultSubscribe(): ProductEventSubscribe {
  const products = typeof window === 'undefined' ? undefined : window.platform?.products
  return (productId, event, listener) => (typeof products?.onEvent === 'function' ? products.onEvent(productId, event, listener) : () => {})
}

export function createWorkLogClient(
  invoke: ProductsInvoke = defaultInvoke()
): Readonly<{
  list: (input: Readonly<{
    afterSeq?: number; beforeSeq?: number; limit?: number; reportableOnly?: boolean; homeSentinels?: boolean
  }>) => Promise<WorkLogPage>
  detail: (workKey: string) => Promise<WorkLogDetail>
  activity: () => Promise<WorkLogActivitySnapshot>
  statusSummary: () => Promise<readonly WorkLogActorStatus[]>
  /** 发帖记录（只读）：`null` = 帖子库里没有这一单；读失败抛错（调用方据此说「读不到」）。 */
  postRunSource: (requestKey: string) => Promise<PostRunSource | null>
}> {
  function unwrap<T>(raw: unknown, field: string): T {
    const envelope = raw as Record<string, unknown> | null
    if (envelope === null || typeof envelope !== 'object' || envelope.state !== 'available') {
      // 读不到 ≠ 没有记录：抛出去由读方进错误态，调用方不许把它当成空数组。
      throw new Error(`work-log-unavailable:${String((envelope as Record<string, unknown> | null)?.reasonCode ?? 'unknown')}`)
    }
    return envelope[field] as T
  }
  return Object.freeze({
    async list(input) { return unwrap<WorkLogPage>(await invoke(WORK_LOG_PRODUCT_ID, WORK_LOG_LIST_METHOD, input), 'page') },
    async detail(workKey) { return unwrap<WorkLogDetail>(await invoke(WORK_LOG_PRODUCT_ID, WORK_LOG_DETAIL_METHOD, { workKey }), 'detail') },
    async activity() { return unwrap<WorkLogActivitySnapshot>(await invoke(WORK_LOG_PRODUCT_ID, WORK_LOG_ACTIVITY_METHOD, {}), 'snapshot') },
    async statusSummary() { return unwrap<readonly WorkLogActorStatus[]>(await invoke(WORK_LOG_PRODUCT_ID, WORK_LOG_STATUS_SUMMARY_METHOD, {}), 'actors') },
    async postRunSource(requestKey) {
      const envelope = await invoke(WORK_LOG_PRODUCT_ID, WORK_LOG_POST_RUN_SOURCE_METHOD, { requestKey })
      const raw = envelope as Record<string, unknown> | null
      if (raw === null || typeof raw !== 'object' || raw.state !== 'available') {
        throw new Error(`post-run-source-unavailable:${String(raw?.reasonCode ?? 'unknown')}`)
      }
      return (raw.source ?? null) as PostRunSource | null
    }
  })
}

/** 把客户端接成 feed 的端口：两个事件、一个活动读口。 */
export function createWorkLogFeedPorts(
  client: ReturnType<typeof createWorkLogClient>,
  subscribe: ProductEventSubscribe = defaultSubscribe()
): Readonly<{
  list: ReturnType<typeof createWorkLogClient>['list']
  subscribe: (handler: (payload: unknown) => void) => () => void
  subscribeActivity: (handler: (payload: unknown) => void) => () => void
  activity: ReturnType<typeof createWorkLogClient>['activity']
}> {
  return Object.freeze({
    list: client.list,
    subscribe: (handler) => subscribe(WORK_LOG_PRODUCT_ID, INTELLIGENCE_WORK_LOG_APPENDED_EVENT, handler),
    subscribeActivity: (handler) => subscribe(WORK_LOG_PRODUCT_ID, INTELLIGENCE_WORK_LOG_ACTIVITY_EVENT, handler),
    activity: client.activity
  })
}
