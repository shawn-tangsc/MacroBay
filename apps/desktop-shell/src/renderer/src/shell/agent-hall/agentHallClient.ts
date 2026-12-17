/**
 * 壳的殿数据层（B2b）：只经平台通道 `window.platform.agentHall.*` 取数，不认识任何产品。
 *
 * 端口形状：`agentHall.list/detail/activity/statusSummary/completeness/projection` +
 * 事件 `onAppended` / `onActivity`（载荷只有 `{ maxSeq }` / `{ revision }`，行内容一律从读口拉）。
 */
import type { AgentHallProjection } from '@platform/agent-hall/contracts/projection'
import type { WorkLogActorStatus } from '@platform/agent-hall/contracts/workLog'
import type { WorkLogActivitySnapshot } from '@platform/agent-hall/read/workLogActivity'
import type {
  WorkLogCompletenessReport,
  WorkLogDetail,
  WorkLogListQueryInput,
  WorkLogPage
} from '@platform/agent-hall/read/workLogShapes'

export type AgentHallIpcHost = Readonly<{
  list: (input?: unknown) => Promise<unknown>
  detail: (workKey: string) => Promise<unknown>
  activity: () => Promise<unknown>
  statusSummary: () => Promise<unknown>
  completeness: (input?: unknown) => Promise<unknown>
  projection: () => Promise<unknown>
  onAppended: (handler: (payload: unknown) => void) => () => void
  onActivity: (handler: (payload: unknown) => void) => () => void
}>

function defaultHost(): AgentHallIpcHost {
  const hall = (typeof window === 'undefined' ? undefined : window.platform?.agentHall) as unknown as AgentHallIpcHost | undefined
  if (hall !== undefined) return hall
  // 主机没有这条通道：读口一律 unavailable（读方进错误态，不当成空记录）；事件订不上就什么都不订。
  const missing = async (): Promise<unknown> => ({ state: 'unavailable', reasonCode: 'agent-hall-bridge-missing' })
  return {
    list: missing,
    detail: missing,
    activity: missing,
    statusSummary: missing,
    completeness: missing,
    projection: missing,
    onAppended: () => () => {},
    onActivity: () => () => {}
  }
}

function unwrap<T>(raw: unknown, field: string): T {
  const envelope = raw as Record<string, unknown> | null
  if (envelope === null || typeof envelope !== 'object' || envelope.state !== 'available') {
    throw new Error(`agent-hall-unavailable:${String((envelope as Record<string, unknown> | null)?.reasonCode ?? 'unknown')}`)
  }
  return envelope[field] as T
}

export type AgentHallClient = Readonly<{
  list: (input?: WorkLogListQueryInput) => Promise<WorkLogPage>
  detail: (workKey: string) => Promise<WorkLogDetail>
  activity: () => Promise<WorkLogActivitySnapshot>
  statusSummary: () => Promise<readonly WorkLogActorStatus[]>
  completeness: (input?: { cutoff?: string }) => Promise<WorkLogCompletenessReport>
  projection: () => Promise<AgentHallProjection>
}>

export function createAgentHallClient(host: AgentHallIpcHost = defaultHost()): AgentHallClient {
  return Object.freeze({
    list: async (input) => unwrap<WorkLogPage>(await host.list(input), 'page'),
    detail: async (workKey) => unwrap<WorkLogDetail>(await host.detail(workKey), 'detail'),
    activity: async () => unwrap<WorkLogActivitySnapshot>(await host.activity(), 'snapshot'),
    statusSummary: async () => unwrap<readonly WorkLogActorStatus[]>(await host.statusSummary(), 'actors'),
    completeness: async (input) => unwrap<WorkLogCompletenessReport>(await host.completeness(input), 'report'),
    projection: async () => unwrap<AgentHallProjection>(await host.projection(), 'projection')
  })
}

/** 接成 feed 端口（列表 + 两个事件 + 活动读口）。 */
export function createAgentHallFeedPorts(
  client: Pick<AgentHallClient, 'list' | 'activity'>,
  subscribe: Readonly<{
    onAppended: (handler: (payload: unknown) => void) => () => void
    onActivity?: (handler: (payload: unknown) => void) => () => void
  }> = defaultHost()
): Readonly<{
  list: AgentHallClient['list']
  subscribe: (handler: (payload: unknown) => void) => () => void
  subscribeActivity: (handler: (payload: unknown) => void) => () => void
  activity: AgentHallClient['activity']
}> {
  return Object.freeze({
    list: client.list,
    subscribe: (handler) => subscribe.onAppended(handler),
    subscribeActivity: (handler) => subscribe.onActivity?.(handler) ?? (() => {}),
    activity: client.activity
  })
}
