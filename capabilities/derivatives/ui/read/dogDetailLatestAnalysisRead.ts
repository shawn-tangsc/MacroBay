/**
 * 戌狗详情页「最近分析结论」读口投影（2026-12-25，规格 v2 §5/§7）。
 *
 * 走现有 `window.platform.agentHall.list({ actorKeys: ['zodiac-dog'], limit: 20, includeUnproductive: true })`
 * 与 `agentHall.detail(workKey)`，不新增 IPC、不轮询、不编样例：
 * - 统一写入口落的新分析行 `event_kind='work'`（不是旧 `ai-action`），所以 list 不按 eventKind 过滤，
 *   在投影里按 `workKey` 以 `run:` 开头或 `detailRef.runId` 存在筛出分析运行行（旧 `ai-action` 行同样兼容）；
 * - 最新一次运行用筛选后的第一条（按时间/seq 新→旧）；状态闭集 queued/running/succeeded/failed/stopped/skipped/refused；
 * - 最近一条可读结论 = 成功且 `detail.analysisBody.paragraphs` 非空的运行；
 * - 最新一次在跑/失败时保留上一条可读结论（带它自己的时刻），并标 running / latestFailed；
 * - 最新一次成功但正文读不到（过期 / 在别的库 / detailUnavailable）与「没有留下结论」分开；
 * - list 或最新一次 detail 读取失败 = 读失败（不折成空）。
 */
export type DogDetailLatestAnalysisStatus =
  | 'queued' | 'running' | 'succeeded' | 'failed' | 'stopped' | 'skipped' | 'refused' | 'unknown'

export type DogDetailLatestAnalysisConclusion = Readonly<{
  /** 当前展示的这条分析记录（打开殿详情抽屉用）；保留上一条时是上一条的 workKey。 */
  workKey: string
  paragraphs: readonly string[]
  triggerReason?: string
  occurredAt: string
  /** 最新一次仍在跑/排队：显示的是上一条结论，状态词标「分析进行中…」。 */
  running: boolean
  /** 最新一次失败/打断/跳过：显示的是上一条结论，状态词标「最近一次运行失败」。 */
  latestFailed: boolean
}>

export type DogDetailLatestAnalysisRead =
  | Readonly<{ state: 'empty' }>
  | Readonly<{ state: 'running' }>
  | Readonly<{ state: 'failed' }>
  | Readonly<{ state: 'error' }>
  | Readonly<{ state: 'unreadable'; bodyState: 'expired' | 'unknown' }>
  | Readonly<{ state: 'no-conclusion' }>
  | Readonly<{ state: 'ready'; conclusion: DogDetailLatestAnalysisConclusion }>

export type DogDetailLatestAnalysisHost = Readonly<{
  list: (input?: unknown) => Promise<unknown>
  detail: (workKey: string) => Promise<unknown>
}>

const ACTOR_KEYS = Object.freeze(['zodiac-dog'])
/** 先多取一些再按分析行筛，避免别的 work 行把最近 5 条分析挤出去。 */
const LIST_LIMIT = 20
const ANALYSIS_RUN_LIMIT = 5

function hostOf(): DogDetailLatestAnalysisHost | undefined {
  const scope = globalThis as { window?: { platform?: { agentHall?: unknown } } }
  const hall = scope.window?.platform?.agentHall
  if (hall === null || typeof hall !== 'object') return undefined
  const record = hall as Record<string, unknown>
  if (typeof record.list !== 'function' || typeof record.detail !== 'function') return undefined
  return {
    list: record.list as DogDetailLatestAnalysisHost['list'],
    detail: record.detail as DogDetailLatestAnalysisHost['detail']
  }
}

function objectOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function statusOf(value: unknown): DogDetailLatestAnalysisStatus {
  if (value === 'queued' || value === 'running' || value === 'succeeded' || value === 'failed'
    || value === 'stopped' || value === 'skipped' || value === 'refused') return value
  if (value === 'recorded') return 'succeeded'
  if (value === 'abandoned') return 'stopped'
  return 'unknown'
}

type RunRow = Readonly<{ workKey: string; status: DogDetailLatestAnalysisStatus; occurredAt: string; seq: number }>

type RawDetail = Readonly<{
  analysisBody?: unknown
  bodyState?: unknown
  detailUnavailable?: unknown
}>

function paragraphsOf(detail: RawDetail): readonly string[] {
  const body = objectOf(detail.analysisBody)
  const paragraphs = body?.paragraphs
  if (!Array.isArray(paragraphs)) return []
  return paragraphs.filter((paragraph): paragraph is string => typeof paragraph === 'string' && paragraph.trim() !== '')
}

function triggerReasonOf(detail: RawDetail): string | undefined {
  const body = objectOf(detail.analysisBody)
  return textOf(body?.triggerReason)
}

async function readDetail(host: DogDetailLatestAnalysisHost, workKey: string): Promise<RawDetail | undefined> {
  try {
    const envelope = objectOf(await host.detail(workKey))
    if (envelope?.state !== 'available') return undefined
    return objectOf(envelope.detail) as RawDetail | undefined
  } catch {
    return undefined
  }
}

function sortKey(occurredAt: string): number {
  const parsed = Date.parse(occurredAt)
  return Number.isFinite(parsed) ? parsed : 0
}

/** 从更早的运行里找最近一条「成功且正文可读」的结论（只往前找，不把更老的当最新）。 */
async function previousReadable(
  host: DogDetailLatestAnalysisHost,
  rows: readonly RunRow[]
): Promise<DogDetailLatestAnalysisConclusion | undefined> {
  for (const row of rows) {
    if (row.status !== 'succeeded') continue
    const detail = await readDetail(host, row.workKey)
    if (detail === undefined || detail.detailUnavailable === true) continue
    if (detail.bodyState === 'expired' || detail.bodyState === 'unknown') continue
    const paragraphs = paragraphsOf(detail)
    if (paragraphs.length === 0) continue
    const triggerReason = triggerReasonOf(detail)
    return Object.freeze({
      workKey: row.workKey,
      paragraphs: Object.freeze(paragraphs),
      ...(triggerReason === undefined ? {} : { triggerReason }),
      occurredAt: row.occurredAt,
      running: false,
      latestFailed: false
    })
  }
  return undefined
}

export async function readDogDetailLatestAnalysis(input: Readonly<{
  host?: DogDetailLatestAnalysisHost
}> = {}): Promise<DogDetailLatestAnalysisRead> {
  const host = input.host ?? hostOf()
  if (host === undefined) return Object.freeze({ state: 'error' as const })
  let rows: RunRow[]
  try {
    const envelope = objectOf(await host.list({
      actorKeys: [...ACTOR_KEYS],
      limit: LIST_LIMIT,
      includeUnproductive: true
    }))
    if (envelope?.state !== 'available') return Object.freeze({ state: 'error' as const })
    const page = objectOf(envelope.page)
    const items = Array.isArray(page?.items) ? page.items : undefined
    if (items === undefined) return Object.freeze({ state: 'error' as const })
    rows = items.flatMap((value) => {
      const item = objectOf(value)
      const workKey = textOf(item?.workKey)
      if (item === undefined || workKey === undefined) return []
      // 统一写入口的新行 event_kind='work'，旧行 event_kind='ai-action'：只认「分析运行」这一形状。
      const detailRef = objectOf(item.detailRef)
      const runId = textOf(detailRef?.runId)
      if (!workKey.startsWith('run:') && runId === undefined) return []
      return [{
        workKey,
        status: statusOf(item.status),
        occurredAt: textOf(item.occurredAt) ?? textOf(item.recordedAt) ?? '',
        seq: typeof item.seq === 'number' && Number.isFinite(item.seq) ? item.seq : 0
      }]
    })
    rows.sort((left, right) => sortKey(right.occurredAt) - sortKey(left.occurredAt) || right.seq - left.seq)
    rows = rows.slice(0, ANALYSIS_RUN_LIMIT)
  } catch {
    return Object.freeze({ state: 'error' as const })
  }
  const latest = rows[0]
  if (latest === undefined) return Object.freeze({ state: 'empty' as const })

  if (latest.status === 'queued' || latest.status === 'running') {
    const previous = await previousReadable(host, rows.slice(1))
    if (previous !== undefined) {
      return Object.freeze({ state: 'ready' as const, conclusion: Object.freeze({ ...previous, running: true, latestFailed: false }) })
    }
    return Object.freeze({ state: 'running' as const })
  }

  if (latest.status === 'succeeded') {
    const detail = await readDetail(host, latest.workKey)
    // 详情读不到（IPC 失败 / detailUnavailable）是「读不到」，不写成「没有结论」。
    if (detail === undefined || detail.detailUnavailable === true) return Object.freeze({ state: 'error' as const })
    const paragraphs = paragraphsOf(detail)
    if (paragraphs.length > 0) {
      const triggerReason = triggerReasonOf(detail)
      return Object.freeze({
        state: 'ready' as const,
        conclusion: Object.freeze({
          workKey: latest.workKey,
          paragraphs: Object.freeze(paragraphs),
          ...(triggerReason === undefined ? {} : { triggerReason }),
          occurredAt: latest.occurredAt,
          running: false,
          latestFailed: false
        })
      })
    }
    if (detail.bodyState === 'expired') return Object.freeze({ state: 'unreadable' as const, bodyState: 'expired' as const })
    if (detail.bodyState === 'unknown') return Object.freeze({ state: 'unreadable' as const, bodyState: 'unknown' as const })
    return Object.freeze({ state: 'no-conclusion' as const })
  }

  // 失败 / 打断 / 跳过 / 拒绝（以及未知状态）：有上一条可读结论就保留并标明，否则写失败态。
  const previous = await previousReadable(host, rows.slice(1))
  if (previous !== undefined) {
    return Object.freeze({ state: 'ready' as const, conclusion: Object.freeze({ ...previous, running: false, latestFailed: true }) })
  }
  return Object.freeze({ state: 'failed' as const })
}
