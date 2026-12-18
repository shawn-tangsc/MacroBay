import type { WorkLogActivitySnapshot } from '../../../service/intelligence/store/workLogActivity'
import type { WorkLogDetail, WorkLogPage } from '../../../service/intelligence/store/workLogStore'
import type { PostRunSource } from '@capabilities/we-media/ui'
import type { WorkLogActorStatus } from '../../../contracts/workLog'
import { WORK_LOG_IPC_METHODS } from '../../../contracts/workLogIpcMethods'
import { WORK_LOG_PRODUCT_ID } from '../../../contracts/workLogIpcMethods'
import { INTELLIGENCE_WORK_LOG_ACTIVITY_EVENT, INTELLIGENCE_WORK_LOG_APPENDED_EVENT } from '../../../contracts/intelligenceWorkLogEvent'

/**
 * 殿的渲染层端口（**只读**，B2）：五个读口改走平台通道 `window.platform.agentHall.*`；
 * 事件走平台 `onAppended` / `onActivity`。发帖记录仍是产品只读口 `intelligence.postRunSource`
 * （帖子库是产品的账，业务详情页自己调）。
 *
 * 主机没有这条通道时订不上就什么都不订：事件只是叫醒，丢一条最多是晚一次拉取；
 * 拉取失败由读方进错误态，不许画成「没有记录」。
 */
export type ProductsInvoke = (productId: string, method: string, payload?: unknown) => Promise<unknown>
export type ProductEventSubscribe = (productId: string, event: string, listener: (data: unknown) => void) => () => void

/** 客户端到宿主的五个读口方法名（平台通道名，注入用）。 */
export const AGENT_HALL_CLIENT_METHODS = Object.freeze({
  list: 'agentHall.list',
  detail: 'agentHall.detail',
  activity: 'agentHall.activity',
  statusSummary: 'agentHall.statusSummary',
  completeness: 'agentHall.completeness'
})

type AgentHallBridge = {
  list?: (input?: unknown) => Promise<unknown>
  detail?: (workKey: string) => Promise<unknown>
  activity?: () => Promise<unknown>
  statusSummary?: () => Promise<unknown>
  completeness?: (input?: unknown) => Promise<unknown>
  onAppended?: (handler: (payload: unknown) => void) => () => void
  onActivity?: (handler: (payload: unknown) => void) => () => void
}

function hallBridge(): AgentHallBridge | undefined {
  return typeof window === 'undefined' ? undefined : (window.platform as unknown as { agentHall?: AgentHallBridge } | undefined)?.agentHall
}

function defaultInvoke(): ProductsInvoke {
  return async (productId, method, payload) => {
    if (method === WORK_LOG_IPC_METHODS.postRunSource) {
      const products = typeof window === 'undefined' ? undefined : window.platform?.products
      return products!.invoke(WORK_LOG_PRODUCT_ID, method, payload)
    }
    const hall = hallBridge()
    if (hall === undefined) throw new Error('agent-hall-bridge-missing')
    if (method === AGENT_HALL_CLIENT_METHODS.list) return hall.list?.(payload)
    if (method === AGENT_HALL_CLIENT_METHODS.detail) return hall.detail?.((payload as { workKey: string }).workKey)
    if (method === AGENT_HALL_CLIENT_METHODS.activity) return hall.activity?.()
    if (method === AGENT_HALL_CLIENT_METHODS.statusSummary) return hall.statusSummary?.()
    if (method === AGENT_HALL_CLIENT_METHODS.completeness) return hall.completeness?.(payload)
    return { state: 'rejected', reasonCode: 'request-invalid' }
  }
}

function defaultSubscribe(): ProductEventSubscribe {
  return (productId, event, listener) => {
    const hall = hallBridge()
    if (event === INTELLIGENCE_WORK_LOG_APPENDED_EVENT) return hall?.onAppended?.(listener) ?? (() => {})
    if (event === INTELLIGENCE_WORK_LOG_ACTIVITY_EVENT) return hall?.onActivity?.(listener) ?? (() => {})
    const products = typeof window === 'undefined' ? undefined : window.platform?.products
    return typeof products?.onEvent === 'function' ? products.onEvent(productId, event, listener) : () => {}
  }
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
      throw new Error(`work-log-unavailable:${String((envelope as Record<string, unknown> | null)?.reasonCode ?? 'unknown')}`)
    }
    return envelope[field] as T
  }
  return Object.freeze({
    async list(input) { return unwrap<WorkLogPage>(await invoke(WORK_LOG_PRODUCT_ID, AGENT_HALL_CLIENT_METHODS.list, input), 'page') },
    async detail(workKey) { return unwrap<WorkLogDetail>(await invoke(WORK_LOG_PRODUCT_ID, AGENT_HALL_CLIENT_METHODS.detail, { workKey }), 'detail') },
    async activity() { return unwrap<WorkLogActivitySnapshot>(await invoke(WORK_LOG_PRODUCT_ID, AGENT_HALL_CLIENT_METHODS.activity, {}), 'snapshot') },
    async statusSummary() { return unwrap<readonly WorkLogActorStatus[]>(await invoke(WORK_LOG_PRODUCT_ID, AGENT_HALL_CLIENT_METHODS.statusSummary, {}), 'actors') },
    async postRunSource(requestKey) {
      const envelope = await invoke(WORK_LOG_PRODUCT_ID, WORK_LOG_IPC_METHODS.postRunSource, { requestKey })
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
