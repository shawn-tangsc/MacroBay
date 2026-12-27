import type { PostBoardListResult } from '../../contracts/postBoardList'
import type { PostRunSource } from '../../contracts/postRunSource'
import type { SendPostResult } from '../../contracts/postSend'
import type { CandidateBoardInput, CandidateBoardResult, CandidateDetailResult } from '../../contracts/candidate'
import type { CandidatePoolDeleteCode, CandidatePoolDeleteResult } from '../../contracts/candidateWrite'
import { createPostBoardListClient } from './postBoardClient'
import { createPostSendClient } from './postSendClient'
import { createPostRunSourceClient } from './postRunSourceClient'
import { createCandidateClient } from './candidateClient'
import { createPostGenDetailClient, type PostGenDetailClient } from './postGenDetailClient'
import { weMediaRoleRows } from '../../agents/roles'
import {
  newsroomFlowOfSchema,
  stepCountOf,
  stepOf,
  type NewsroomCurrentStep,
  type NewsroomRunningOrder,
  type NewsroomRuntimeRead,
  type NewsroomWorkLogEntry,
  type NewsroomWorkLogRead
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

export const NEWSROOM_WORKLOG_LIMIT = 20

/** 当前棒负责人（步骤 who）→ 名册角色 id；显示名统一取名册，不写死文案。 */
const STEP_ROLE_ACTOR_ID: Readonly<Record<'snake' | 'cang' | 'mo', string>> = Object.freeze({
  snake: 'zodiac-snake',
  cang: 'publish-material-canglin',
  mo: 'publish-writer-molin'
})

export type CandidateDirectStartCode = 'started' | 'gone' | 'expired' | 'unusable' | 'failed' | 'not-wired'

export type CandidateDirectStartResult = Readonly<{
  ok: boolean
  code: CandidateDirectStartCode
  detail?: string
}>

export type NewsroomReadClient = Readonly<{
  listBoard: () => Promise<PostBoardListResult>
  /** §9.34 发送动作：按单发送（只对成稿行调用；两宿主共用）。 */
  sendPost?: (postId: string) => Promise<SendPostResult>
  postDetail: (postId: string) => Promise<PostRunSource | null>
  listRuntime: () => Promise<NewsroomRuntimeRead>
  candidateBoard?: (input?: CandidateBoardInput) => Promise<CandidateBoardResult>
  candidateDetail?: (id: string) => Promise<CandidateDetailResult>
  /** 最近工作记录（真实 agentHall.list + copy 解析标题；按时间新→旧，最多 20 条）。 */
  listWorkLogs?: (language: 'zh-CN' | 'en-US') => Promise<NewsroomWorkLogRead>
  /** 帖子详情抽屉：取某单完整生成记录并按界面语言批量解析产品文案。 */
  postGenDetail?: PostGenDetailClient
  /** 候选卡右键「生成帖子」：只调用 preload 的 postGenerationCandidate(candidateId)。 */
  postGenerationCandidate?: (candidateId: string) => Promise<CandidateDirectStartResult>
  /** §9.53 候选卡右键「删除」：只调用 preload 的 deletePostGenerationCandidate(candidateId)。 */
  postGenerationCandidateDelete?: (candidateId: string) => Promise<CandidatePoolDeleteResult>
  /**
   * 订阅殿的新增/活动事件（真实事件源是 `window.platform.agentHall.onAppended/onActivity`）；
   * 只当「可能有变化」的信号，载荷不解析；防抖与重读由调用方（useNewsroomReads）做。
   */
  subscribeEvents?: (handler: () => void) => () => void
}>

export type NewsroomHallHost = Readonly<{
  list: (input?: unknown) => Promise<unknown>
  detail: (workKey: string) => Promise<unknown>
  copy?: (input?: unknown) => Promise<unknown>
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

function schemaOfPayload(payload: Record<string, unknown> | undefined): number | undefined {
  const raw = payload?.schema
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined
}

function currentStepOf(payload: Record<string, unknown>): NewsroomCurrentStep | undefined {
  const raw = objectOf(payload.currentStep)
  if (raw === undefined) return undefined
  const index = raw.index
  const name = textOf(raw.name)
  const flow = newsroomFlowOfSchema(schemaOfPayload(payload))
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= stepCountOf(flow)) return undefined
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
  const schema = schemaOfPayload(payload)
  return Object.freeze({
    workKey,
    occurredAt,
    ...(title === undefined ? {} : { title }),
    ...(currentStep === undefined ? {} : { currentStep }),
    ...(schema === undefined ? {} : { schema })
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

function copyParamsOf(raw: unknown): Readonly<Record<string, string | number>> | undefined {
  const record = objectOf(raw)
  if (record === undefined) return undefined
  const clean: Record<string, string | number> = {}
  for (const [name, value] of Object.entries(record)) {
    if (typeof value === 'string' || typeof value === 'number') clean[name] = value
    else if (typeof value === 'boolean') clean[name] = String(value)
  }
  return Object.keys(clean).length === 0 ? undefined : Object.freeze(clean)
}

type WorkLogRaw = Readonly<{
  seq?: unknown
  workKey?: unknown
  revision?: unknown
  occurredAt?: unknown
  recordedAt?: unknown
  actorKey?: unknown
  status?: unknown
  titleKey?: unknown
  titleParams?: unknown
  summary?: unknown
  payload?: unknown
}>

function workLogTitleFallbackOf(raw: WorkLogRaw): string | undefined {
  const summary = textOf(raw.summary)
  return summary
}

/**
 * 最近工作记录：按 we-media 执行者取 reportableOnly 列表（平台既有规则已排掉 skipped/不可汇报行），
 * titleKey+titleParams 经 `agentHall.copy` 批量解析成可见文字；copy 解不出回落 summary，
 * 再没有就不显示标题（绝不印键名/不编内容）。copy 不可用不影响列表，只是标题走回落。
 */
async function readWorkLog(host: NewsroomHallHost, language: 'zh-CN' | 'en-US'): Promise<NewsroomWorkLogRead> {
  try {
    const page = envelopeField(await host.list({
      actorKeys: [...NEWSROOM_ACTOR_KEYS],
      limit: NEWSROOM_WORKLOG_LIMIT,
      reportableOnly: true
    }), 'page') as { items?: unknown } | undefined
    const items = Array.isArray(page?.items) ? page.items : []
    const allowed = new Set<string>(NEWSROOM_ACTOR_KEYS)
    const rows = items
      .map((entry) => objectOf(entry) as WorkLogRaw | undefined)
      .filter((entry): entry is WorkLogRaw => {
        if (entry === undefined) return false
        const actorKey = textOf(entry.actorKey)
        const status = textOf(entry.status)
        return actorKey !== undefined && allowed.has(actorKey) && status !== undefined && status !== 'skipped' && textOf(entry.workKey) !== undefined
      })
      .map((entry) => ({
        seq: typeof entry.seq === 'number' && Number.isFinite(entry.seq) ? entry.seq : 0,
        workKey: String(entry.workKey),
        revision: typeof entry.revision === 'number' && Number.isFinite(entry.revision) ? entry.revision : 0,
        occurredAt: textOf(entry.occurredAt) ?? textOf(entry.recordedAt) ?? '',
        actorKey: String(entry.actorKey),
        status: String(entry.status),
        titleKey: textOf(entry.titleKey),
        titleParams: copyParamsOf(entry.titleParams),
        summary: workLogTitleFallbackOf(entry),
        payload: objectOf(entry.payload)
      }))
      .sort((left, right) => (Date.parse(right.occurredAt) || 0) - (Date.parse(left.occurredAt) || 0)
        || right.seq - left.seq)
    const deduped = rows.filter((row, index) => rows.findIndex((candidate) =>
      candidate.workKey === row.workKey && candidate.revision === row.revision) === index)
    let texts: readonly (string | null)[] = []
    if (deduped.length > 0 && host.copy !== undefined && deduped.every((row) => row.titleKey !== undefined)) {
      try {
        const copied = await host.copy({
          language,
          requests: deduped.map((row) => Object.freeze({
            key: row.titleKey!,
            ...(row.titleParams === undefined ? {} : { params: row.titleParams })
          }))
        }) as { state?: unknown; texts?: unknown }
        if (copied.state === 'available' && Array.isArray(copied.texts)) {
          texts = copied.texts.map((value) => typeof value === 'string' && value.trim() !== '' ? value : null)
        }
      } catch {
        texts = []
      }
    }
    const entries: NewsroomWorkLogEntry[] = deduped.map((row, index) => {
      const copied = texts[index]
      const title = typeof copied === 'string' && copied.trim() !== '' ? copied : row.summary
      // post-generation 记录：running 行显示当前棒负责人（currentStep index 经步骤表映射到名册显示名，
      // 与班组忙闲同一判据）；终态/无 currentStep 回落 payload.steps 最后一棒实际经手人。
      const isPostgen = row.workKey.startsWith('postgen:') && row.payload?.kind === 'post-generation'
      const steps = isPostgen && Array.isArray(row.payload?.steps) ? row.payload.steps : []
      const runningPostgen = isPostgen && row.status === 'running'
      const currentStep = runningPostgen && row.payload !== undefined ? currentStepOf(row.payload) : undefined
      const flow = newsroomFlowOfSchema(schemaOfPayload(row.payload))
      const currentRole = currentStep === undefined
        ? undefined
        : STEP_ROLE_ACTOR_ID[stepOf(currentStep.index, flow).who]
      const currentExecutor = currentRole === undefined
        ? undefined
        : weMediaRoleRows.find((role) => role.agentId === currentRole)?.title
      const executorUnknown = runningPostgen && currentStep === undefined ? true : undefined
      const lastStep = objectOf(steps.at(-1))
      const executor = executorUnknown === true
        ? undefined
        : (currentExecutor ?? (lastStep === undefined ? undefined : textOf(lastStep.actor)))
      return Object.freeze({
        seq: row.seq,
        workKey: row.workKey,
        occurredAt: row.occurredAt,
        actorKey: row.actorKey,
        ...(executor === undefined ? {} : { executor }),
        ...(executorUnknown === true ? { executorUnknown: true as const } : {}),
        status: row.status,
        ...(title === undefined || title.trim() === '' ? {} : { title })
      })
    })
    return Object.freeze({ state: 'available', items: Object.freeze(entries) })
  } catch {
    return Object.freeze({ state: 'unavailable', reasonCode: 'worklog-unavailable' })
  }
}

export type NewsroomReadDeps = Readonly<{
  board?: Readonly<{ list: () => Promise<PostBoardListResult> }>
  sender?: Readonly<{ send: (postId: string) => Promise<SendPostResult> }>
  postSource?: Readonly<{ postRunSource: (requestKey: string) => Promise<PostRunSource | null> }>
  candidates?: Readonly<{
    board: (input?: CandidateBoardInput) => Promise<CandidateBoardResult>
    detail: (id: string) => Promise<CandidateDetailResult>
  }>
  hall?: NewsroomHallHost
  /** 用例注入：事件源订阅（返回退订）；不传走 window.platform.agentHall 的 onAppended + onActivity。 */
  events?: (handler: () => void) => () => void
  /** 用例注入：帖子详情抽屉读口；不传走 window.platform.agentHall.detail/copy。 */
  postGenDetail?: PostGenDetailClient
  /** 用例注入：候选卡右键直起单入口；不传走 window.platform.dsh.postGenerationCandidate。 */
  postGenerationCandidate?: (candidateId: string) => Promise<CandidateDirectStartResult>
  /** 用例注入：候选卡右键删除入口；不传走 window.platform.dsh.deletePostGenerationCandidate。 */
  postGenerationCandidateDelete?: (candidateId: string) => Promise<CandidatePoolDeleteResult>
}>

const DIRECT_CODES: readonly CandidateDirectStartCode[] = ['started', 'gone', 'expired', 'unusable', 'failed', 'not-wired']
const DELETE_CODES: readonly CandidatePoolDeleteCode[] = ['discarded', 'using', 'gone', 'expired', 'failed', 'not-wired']

function defaultPostGenerationCandidate(candidateId: string): Promise<CandidateDirectStartResult> {
  const scope = globalThis as {
    window?: { platform?: { dsh?: { postGenerationCandidate?: (id: string) => Promise<unknown> } } }
  }
  const bridge = scope.window?.platform?.dsh?.postGenerationCandidate
  if (typeof bridge !== 'function') {
    return Promise.resolve({ ok: false, code: 'not-wired', detail: 'bridge-missing' })
  }
  try {
    return Promise.resolve(bridge(candidateId)).then((raw) => {
      const record = raw !== null && typeof raw === 'object' ? raw as Record<string, unknown> : {}
      const rawCode = typeof record.code === 'string' ? record.code : ''
      const code = DIRECT_CODES.includes(rawCode as CandidateDirectStartCode)
        ? rawCode as CandidateDirectStartCode
        : 'failed'
      return {
        ok: code === 'started',
        code,
        ...(typeof record.detail === 'string' ? { detail: record.detail } : {})
      }
    })
  } catch {
    return Promise.resolve({ ok: false, code: 'failed' })
  }
}

function defaultPostGenerationCandidateDelete(candidateId: string): Promise<CandidatePoolDeleteResult> {
  const scope = globalThis as {
    window?: { platform?: { dsh?: { deletePostGenerationCandidate?: (id: string) => Promise<unknown> } } }
  }
  const bridge = scope.window?.platform?.dsh?.deletePostGenerationCandidate
  if (typeof bridge !== 'function') {
    return Promise.resolve({ ok: false, code: 'not-wired', detail: 'bridge-missing' })
  }
  try {
    return Promise.resolve(bridge(candidateId)).then((raw) => {
      const record = raw !== null && typeof raw === 'object' ? raw as Record<string, unknown> : {}
      const rawCode = typeof record.code === 'string' ? record.code : ''
      const code = DELETE_CODES.includes(rawCode as CandidatePoolDeleteCode)
        ? rawCode as CandidatePoolDeleteCode
        : 'failed'
      return {
        ok: code === 'discarded',
        code,
        ...(typeof record.detail === 'string' ? { detail: record.detail } : {})
      }
    })
  } catch {
    return Promise.resolve({ ok: false, code: 'failed' })
  }
}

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
  const sender = deps.sender ?? createPostSendClient()
  const postSource = deps.postSource ?? createPostRunSourceClient()
  const candidates = deps.candidates ?? createCandidateClient()
  return Object.freeze({
    listBoard: () => board.list(),
    sendPost: (postId) => sender.send(postId),
    postDetail: (postId) => postSource.postRunSource(postId),
    listRuntime: async () => {
      const host = deps.hall ?? hostOf()
      if (host === undefined) return Object.freeze({ state: 'unavailable', reasonCode: 'agent-hall-bridge-missing' })
      return readRunningOrders(host)
    },
    candidateBoard: (input) => candidates.board(input),
    candidateDetail: (id) => candidates.detail(id),
    listWorkLogs: async (language) => {
      const host = deps.hall ?? hostOf()
      if (host === undefined) return Object.freeze({ state: 'unavailable', reasonCode: 'agent-hall-bridge-missing' })
      return readWorkLog(host, language)
    },
    subscribeEvents: deps.events ?? subscribeHallEvents,
    postGenDetail: deps.postGenDetail ?? createPostGenDetailClient(),
    postGenerationCandidate: deps.postGenerationCandidate ?? defaultPostGenerationCandidate,
    postGenerationCandidateDelete: deps.postGenerationCandidateDelete ?? defaultPostGenerationCandidateDelete
  })
}
