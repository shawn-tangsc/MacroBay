/**
 * 壳的殿数据层（B2b）：只经平台通道 `window.platform.agentHall.*` 取数，不认识任何产品。
 *
 * 端口形状：`agentHall.list/detail/activity/statusSummary/completeness/projection` +
 * 事件 `onAppended` / `onActivity`（载荷只有 `{ maxSeq }` / `{ revision }`，行内容一律从读口拉）。
 */
import type { AgentHallProjection } from '@platform/agent-hall/contracts/projection'
import type { AgentHallCopyRequest } from '@platform/agent-hall/contracts/copy'
import type {
  DshDailyUsageDay,
  DshDailyUsageRequest,
  DshDailyUsageUnavailableReason
} from '@platform/ai/agent/contracts/dshDailyUsage'
import type { WorkLogActorStatus } from '@platform/agent-hall/contracts/workLog'
import type { WorkLogActivitySnapshot } from '@platform/agent-hall/read/workLogActivity'
import type {
  WorkLogCompletenessReport,
  WorkLogDetail,
  WorkLogListQueryInput,
  WorkLogPage
} from '@platform/agent-hall/read/workLogShapes'
import type { HallLine, HallStreamPage, HallStreamQuery } from '@platform/agent-hall/runtime/hallStreamLog'

export type AgentHallIpcHost = Readonly<{
  list: (input?: unknown) => Promise<unknown>
  detail: (workKey: string) => Promise<unknown>
  activity: () => Promise<unknown>
  statusSummary: () => Promise<unknown>
  completeness: (input?: unknown) => Promise<unknown>
  projection: () => Promise<unknown>
  stream: (input?: unknown) => Promise<unknown>
  copy: (input?: unknown) => Promise<unknown>
  /** 首页日期标题的 DSH 全天总用量；旧假主机没有这一格时客户端返回 unavailable（不造 0）。 */
  dshDailyUsage?: (input?: unknown) => Promise<unknown>
  onAppended: (handler: (payload: unknown) => void) => () => void
  onActivity: (handler: (payload: unknown) => void) => () => void
  onStream: (handler: (payload: unknown) => void) => () => void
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
    stream: missing,
    copy: missing,
    onAppended: () => () => {},
    onActivity: () => () => {},
    onStream: () => () => {}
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
  /** zsh 内存流水（§9.5）：最近最多 100 条。 */
  stream: () => Promise<readonly HallLine[]>
  /** zsh 落盘日志分页读口：初始最近 100 条，beforeSeq 向前翻、afterSeq 取增量。 */
  streamPage?: (input?: HallStreamQuery) => Promise<HallStreamPage>
  /** 产品文案批量解析（§11.1.2 ⑦）；端口未注册/读不到回全 null，**不印键名**。 */
  copy: (input: Readonly<{ language: 'zh-CN' | 'en-US'; requests: readonly AgentHallCopyRequest[] }>) => Promise<readonly (string | null)[]>
  /**
   * DSH 全天总用量：available 每个请求日都有（无调用为 0）；unavailable 不带数字。
   * 旧假 client 可以没有这一格；真实 client 与 createAgentHallLivePorts 都有。
   */
  dshDailyUsage?: (input: DshDailyUsageRequest) => Promise<AgentHallDshDailyUsageResult>
}>

export type AgentHallDshDailyUsageUnavailableReason =
  | DshDailyUsageUnavailableReason
  | 'daily-usage-bridge-missing'
  | 'daily-usage-bad-response'

export type AgentHallDshDailyUsageResult =
  | Readonly<{ state: 'available'; days: readonly DshDailyUsageDay[] }>
  | Readonly<{ state: 'unavailable'; reasonCode: AgentHallDshDailyUsageUnavailableReason }>

export function createAgentHallClient(host: AgentHallIpcHost = defaultHost()): AgentHallClient {
  const streamPage = async (input?: HallStreamQuery): Promise<HallStreamPage> => {
    const raw = await host.stream(input)
    const envelope = raw as Record<string, unknown> | null
    if (envelope === null || typeof envelope !== 'object' || envelope.state !== 'available') {
      throw new Error(`agent-hall-unavailable:${String((envelope as Record<string, unknown> | null)?.reasonCode ?? 'unknown')}`)
    }
    return {
      lines: envelope.lines as readonly HallLine[],
      nextBeforeSeq: typeof envelope.nextBeforeSeq === 'number' ? envelope.nextBeforeSeq : null,
      nextAfterSeq: typeof envelope.nextAfterSeq === 'number' ? envelope.nextAfterSeq : null,
      hasMoreBefore: envelope.hasMoreBefore === true,
      hasMoreAfter: envelope.hasMoreAfter === true
    }
  }
  return Object.freeze({
    list: async (input) => unwrap<WorkLogPage>(await host.list(input), 'page'),
    detail: async (workKey) => unwrap<WorkLogDetail>(await host.detail(workKey), 'detail'),
    activity: async () => unwrap<WorkLogActivitySnapshot>(await host.activity(), 'snapshot'),
    statusSummary: async () => unwrap<readonly WorkLogActorStatus[]>(await host.statusSummary(), 'actors'),
    completeness: async (input) => unwrap<WorkLogCompletenessReport>(await host.completeness(input), 'report'),
    projection: async () => unwrap<AgentHallProjection>(await host.projection(), 'projection'),
    stream: async () => (await streamPage()).lines,
    streamPage,
    copy: async (input) => {
      if (input.requests.length === 0) return []
      try {
        const raw = (await host.copy({ language: input.language, requests: input.requests })) as {
          state?: unknown
          texts?: unknown
        } | null
        if (raw === null || typeof raw !== 'object' || raw.state !== 'available' || !Array.isArray(raw.texts)) {
          return input.requests.map(() => null)
        }
        return raw.texts.map((value) => (typeof value === 'string' && value !== '' ? value : null))
      } catch {
        return input.requests.map(() => null)
      }
    },
    dshDailyUsage: async (input) => {
      const invoke = host.dshDailyUsage
      if (invoke === undefined) return { state: 'unavailable', reasonCode: 'daily-usage-bridge-missing' }
      let raw: unknown
      try {
        raw = await invoke(input)
      } catch {
        return { state: 'unavailable', reasonCode: 'daily-usage-bad-response' }
      }
      const envelope = raw as { state?: unknown; days?: unknown; reasonCode?: unknown } | null
      if (envelope === null || typeof envelope !== 'object') {
        return { state: 'unavailable', reasonCode: 'daily-usage-bad-response' }
      }
      if (envelope.state === 'available' && Array.isArray(envelope.days)) {
        return { state: 'available', days: envelope.days as readonly DshDailyUsageDay[] }
      }
      if (envelope.state === 'unavailable' && typeof envelope.reasonCode === 'string' && envelope.reasonCode !== '') {
        return { state: 'unavailable', reasonCode: envelope.reasonCode as DshDailyUsageUnavailableReason }
      }
      return { state: 'unavailable', reasonCode: 'daily-usage-bad-response' }
    }
  })
}

export type AgentHallLivePorts = Readonly<{
  list: AgentHallClient['list']
  detail: AgentHallClient['detail']
  stream: AgentHallClient['stream']
  /** 分页读口；缺省（旧假端口）时首页只显示 `stream()` 的最近 100 条。 */
  streamPage?: AgentHallClient['streamPage']
  copy: AgentHallClient['copy']
  projection: AgentHallClient['projection']
  statusSummary: AgentHallClient['statusSummary']
  subscribeAppended: (handler: (payload: unknown) => void) => () => void
  subscribeStream: (handler: (payload: unknown) => void) => () => void
  /** 活动快照变了（`{ revision }`）；首页用它刷新投影/状态条。缺省不订。 */
  subscribeActivity?: (handler: (payload: unknown) => void) => () => void
  /** 首页日期标题的 DSH 全天总用量；旧假端口缺省时渲染层按 unavailable 处理（不造 0）。 */
  dshDailyUsage?: AgentHallClient['dshDailyUsage']
}>

/** 首页真实模式的一组端口（同一份 platform.agentHall.*；测试可注入假端口）。 */
export function createAgentHallLivePorts(
  client: AgentHallClient = createAgentHallClient(),
  host: AgentHallIpcHost = defaultHost()
): AgentHallLivePorts {
  return Object.freeze({
    list: client.list,
    detail: client.detail,
    stream: client.stream,
    streamPage: client.streamPage,
    copy: client.copy,
    projection: client.projection,
    statusSummary: client.statusSummary,
    subscribeAppended: (handler) => host.onAppended(handler),
    subscribeStream: (handler) => host.onStream(handler),
    subscribeActivity: (handler) => host.onActivity(handler),
    dshDailyUsage: client.dshDailyUsage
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
