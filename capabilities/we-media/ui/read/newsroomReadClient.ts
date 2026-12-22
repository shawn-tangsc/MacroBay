import type { PostBoardListResult } from '../../contracts/postBoardList'
import type { PostRunSource } from '../../contracts/postRunSource'
import type { CandidateBoardInput, CandidateBoardResult, CandidateDetailResult } from '../../contracts/candidate'
import { createPostBoardListClient } from './postBoardClient'
import { createPostRunSourceClient } from './postRunSourceClient'
import { createCandidateClient } from './candidateClient'
import {
  NEWSROOM_STEPS,
  type NewsroomCurrentStep,
  type NewsroomRunningOrder,
  type NewsroomRuntimeRead
} from '../newsroom/newsroomModel'

export const NEWSROOM_ACTOR_KEYS = Object.freeze([
  'zodiac-snake',
  'publish-writer-canglin',
  'publish-writer-molin',
  'publish-writer-bailin',
  'publish-writer-qinglin',
  'publish-writer-jinlin',
  'publish-writer-yinlin'
] as const)

export type NewsroomReadClient = Readonly<{
  listBoard: () => Promise<PostBoardListResult>
  postDetail: (postId: string) => Promise<PostRunSource | null>
  listRuntime: () => Promise<NewsroomRuntimeRead>
  candidateBoard?: (input?: CandidateBoardInput) => Promise<CandidateBoardResult>
  candidateDetail?: (id: string) => Promise<CandidateDetailResult>
  /**
   * 订阅殿的新增/活动事件（真实事件源是 `window.platform.agentHall.onAppended/onActivity`）；
   * 只当「可能有变化」的信号，载荷不解析；防抖与重读由调用方（useNewsroomReads）做。
   */
  subscribeEvents?: (handler: () => void) => () => void
}>

export type NewsroomHallHost = Readonly<{
  list: (input?: unknown) => Promise<unknown>
  detail: (workKey: string) => Promise<unknown>
}>

function hostOf(): NewsroomHallHost | undefined {
  const scope = globalThis as {
    window?: { platform?: { agentHall?: unknown } }
  }
  const hall = scope.window?.platform?.agentHall
  if (hall === null || typeof hall !== 'object') return undefined
  const record = hall as Record<string, unknown>
  if (typeof record.list !== 'function' || typeof record.detail !== 'function') return undefined
  return hall as NewsroomHallHost
}

function envelopeField(raw: unknown, field: string): unknown {
  const envelope = raw as Record<string, unknown> | null
  if (envelope === null || typeof envelope !== 'object' || envelope.state !== 'available') {
    throw new Error(`agent-hall-unavailable:${String(envelope?.reasonCode ?? 'unknown')}`)
  }
  return envelope[field]
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

function objectOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' ? value as Record<string, unknown> : undefined
}

function currentStepOf(payload: Record<string, unknown>): NewsroomCurrentStep | undefined {
  const raw = objectOf(payload.currentStep)
  if (raw === undefined) return undefined
  const index = raw.index
  const name = textOf(raw.name)
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= NEWSROOM_STEPS.length) return undefined
  if (name === undefined) return undefined
  return Object.freeze({ index, name })
}

function orderOf(workKey: string, occurredAt: string, payload: Record<string, unknown> | undefined, payloadUnavailable: boolean): NewsroomRunningOrder {
  if (payload === undefined) {
    return Object.freeze({ workKey, occurredAt, ...(payloadUnavailable ? { payloadUnavailable: true as const } : {}) })
  }
  const news = objectOf(payload.news)
  const title = news === undefined ? undefined : textOf(news.title)
  const currentStep = currentStepOf(payload)
  return Object.freeze({
    workKey,
    occurredAt,
    ...(title === undefined ? {} : { title }),
    ...(currentStep === undefined ? {} : { currentStep }),
  })
}

async function readRunningOrders(host: NewsroomHallHost): Promise<NewsroomRuntimeRead> {
  try {
    const page = envelopeField(await host.list({ actorKeys: [...NEWSROOM_ACTOR_KEYS], limit: 100 }), 'page') as {
      items?: unknown
    } | undefined
    const items = Array.isArray(page?.items) ? page.items : []
    const seen = new Set<string>()
    const running: ReadonlyArray<Record<string, unknown>> = items
      .map((entry) => objectOf(entry))
      .filter((item): item is Record<string, unknown> =>
        item !== undefined && textOf(item.workKey)?.startsWith('postgen:') === true && item.status === 'running')
      .filter((item) => {
        const key = String(item.workKey)
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
    const orders: NewsroomRunningOrder[] = []
    for (const item of running) {
      const workKey = String(item.workKey)
      const occurredAt = textOf(item.occurredAt) ?? textOf(item.recordedAt) ?? ''
      let payload = objectOf(item.payload)
      let payloadUnavailable = false
      if (payload === undefined) {
        try {
          const detail = envelopeField(await host.detail(workKey), 'detail') as { items?: unknown } | undefined
          const detailItems = Array.isArray(detail?.items) ? detail.items : []
          const latest = objectOf(detailItems.at(-1))
          payload = latest === undefined ? undefined : objectOf(latest.payload)
          if (payload === undefined) payloadUnavailable = true
        } catch {
          payloadUnavailable = true
        }
      }
      orders.push(orderOf(workKey, occurredAt, payload, payloadUnavailable))
    }
    orders.sort((a, b) => (Date.parse(b.occurredAt) || 0) - (Date.parse(a.occurredAt) || 0) || a.workKey.localeCompare(b.workKey))
    return Object.freeze({ state: 'available', orders: Object.freeze(orders) })
  } catch {
    return Object.freeze({ state: 'unavailable', reasonCode: 'runtime-unavailable' })
  }
}

export type NewsroomReadDeps = Readonly<{
  board?: Readonly<{ list: () => Promise<PostBoardListResult> }>
  postSource?: Readonly<{ postRunSource: (requestKey: string) => Promise<PostRunSource | null> }>
  candidates?: Readonly<{
    board: (input?: CandidateBoardInput) => Promise<CandidateBoardResult>
    detail: (id: string) => Promise<CandidateDetailResult>
  }>
  hall?: NewsroomHallHost
  /** 用例注入：事件源订阅（返回退订）；不传走 window.platform.agentHall 的 onAppended + onActivity。 */
  events?: (handler: () => void) => () => void
}>

function subscribeHallEvents(handler: () => void): () => void {
  const scope = globalThis as { window?: { platform?: { agentHall?: unknown } } }
  const hall = scope.window?.platform?.agentHall
  if (hall === null || typeof hall !== 'object') return () => undefined
  const record = hall as Record<string, unknown>
  const offs: Array<() => void> = []
  for (const key of ['onAppended', 'onActivity'] as const) {
    const subscribe = record[key]
    if (typeof subscribe !== 'function') continue
    const off = (subscribe as (callback: () => void) => unknown).call(hall, () => handler())
    if (typeof off === 'function') offs.push(off as () => void)
  }
  return () => {
    for (const off of offs) off()
  }
}

/** 新闻编辑部读口（可注入 fake 供用例/宿主）：板块列表、单帖详情、运行中的 postgen 单。 */
export function createNewsroomReadClient(deps: NewsroomReadDeps = {}): NewsroomReadClient {
  const board = deps.board ?? createPostBoardListClient()
  const postSource = deps.postSource ?? createPostRunSourceClient()
  const candidates = deps.candidates ?? createCandidateClient()
  return Object.freeze({
    listBoard: () => board.list(),
    postDetail: (postId) => postSource.postRunSource(postId),
    listRuntime: async () => {
      const host = deps.hall ?? hostOf()
      if (host === undefined) return Object.freeze({ state: 'unavailable', reasonCode: 'agent-hall-bridge-missing' })
      return readRunningOrders(host)
    },
    candidateBoard: (input) => candidates.board(input),
    candidateDetail: (id) => candidates.detail(id),
    subscribeEvents: deps.events ?? subscribeHallEvents
  })
}
