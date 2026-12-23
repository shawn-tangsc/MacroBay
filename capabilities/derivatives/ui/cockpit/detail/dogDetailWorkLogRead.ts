/**
 * 戌狗详情页「工作记录」读口投影（2026-12-24，规格 §2.4）。
 *
 * 走现有 `window.platform.agentHall.list({ actorKeys: ['zodiac-dog'], reportableOnly: true, limit: 20 })`
 * 与 `copy`，不新增 IPC、不轮询、不编样例：
 * - list 失败 / 返回 unavailable → 读失败（不折成空）；
 * - 对象缺 `titleParams.object` 时才用 copy 解析完整标题；copy 失败同样算读失败；
 * - 只保留真实字段：时间、触发类型、对象、摘要、状态；不搬 workKey/seq/tokens/内部状态码上屏。
 */
export type DogDetailWorkLogStatus =
  | 'queued' | 'running' | 'succeeded' | 'failed' | 'stopped' | 'skipped' | 'refused' | 'unknown'

export type DogDetailWorkLogTrigger = 'ai' | 'rule'

export type DogDetailWorkLogRow = Readonly<{
  key: string
  seq: number
  occurredAt: string
  status: DogDetailWorkLogStatus
  trigger?: DogDetailWorkLogTrigger
  object?: string
  summary?: string
}>

export type DogDetailWorkLogRead =
  | Readonly<{ state: 'available'; rows: readonly DogDetailWorkLogRow[] }>
  | Readonly<{ state: 'unavailable'; reasonCode: string }>

export type DogDetailWorkLogHost = Readonly<{
  list: (input?: unknown) => Promise<unknown>
  copy?: (input?: unknown) => Promise<unknown>
}>

export type DogDetailWorkLogReadInput = Readonly<{
  language: 'zh-CN' | 'en-US'
  objectFallback: string
  host?: DogDetailWorkLogHost
}>

const WORKLOG_ACTOR_KEYS = Object.freeze(['zodiac-dog'])
const WORKLOG_LIMIT = 20

function hostOf(): DogDetailWorkLogHost | undefined {
  const scope = globalThis as { window?: { platform?: { agentHall?: unknown } } }
  const hall = scope.window?.platform?.agentHall
  if (hall === null || typeof hall !== 'object') return undefined
  const record = hall as Record<string, unknown>
  if (typeof record.list !== 'function') return undefined
  return {
    list: record.list as DogDetailWorkLogHost['list'],
    ...(typeof record.copy === 'function' ? { copy: record.copy as NonNullable<DogDetailWorkLogHost['copy']> } : {})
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

function scalarParamsOf(value: unknown): Record<string, string | number> | undefined {
  const record = objectOf(value)
  if (record === undefined) return undefined
  const out: Record<string, string | number> = {}
  for (const [key, entry] of Object.entries(record)) {
    if (typeof entry === 'string' || typeof entry === 'number') out[key] = entry
  }
  return Object.keys(out).length === 0 ? undefined : out
}

function statusOf(value: unknown): DogDetailWorkLogStatus {
  if (value === 'queued' || value === 'running' || value === 'succeeded' || value === 'failed'
    || value === 'stopped' || value === 'skipped' || value === 'refused') return value
  if (value === 'recorded') return 'succeeded'
  if (value === 'abandoned') return 'stopped'
  return 'unknown'
}

function triggerOf(titleKey: string | undefined, eventKind: string | undefined): DogDetailWorkLogTrigger | undefined {
  if (titleKey?.endsWith('.ruleTrigger')) return 'rule'
  if (titleKey?.endsWith('.aiAction')) return 'ai'
  if (eventKind === 'rule-trigger') return 'rule'
  if (eventKind === 'ai-action') return 'ai'
  return undefined
}

function sortKey(occurredAt: string): number {
  const parsed = Date.parse(occurredAt)
  return Number.isFinite(parsed) ? parsed : 0
}

type RawRow = Readonly<{
  seq: number
  workKey: string
  occurredAt: string
  status: DogDetailWorkLogStatus
  titleKey?: string
  titleParams?: Readonly<Record<string, string | number>>
  eventKind?: string
  object?: string
  summary?: string
}>

export async function readDogDetailWorkLog(input: DogDetailWorkLogReadInput): Promise<DogDetailWorkLogRead> {
  const host = input.host ?? hostOf()
  if (host === undefined) return unavailable('agent-hall-bridge-missing')
  try {
    const listed = await host.list({
      actorKeys: [...WORKLOG_ACTOR_KEYS],
      reportableOnly: true,
      limit: WORKLOG_LIMIT
    })
    const envelope = objectOf(listed)
    if (envelope?.state !== 'available') return unavailable('worklog-unavailable')
    const page = objectOf(envelope.page)
    const items = Array.isArray(page?.items) ? page.items : undefined
    if (items === undefined) return unavailable('worklog-unavailable')

    const rows: RawRow[] = []
    for (const value of items) {
      const item = objectOf(value)
      if (item === undefined) continue
      const workKey = textOf(item.workKey)
      if (workKey === undefined) continue
      const titleParamsRaw = objectOf(item.titleParams)
      const titleParams = scalarParamsOf(titleParamsRaw)
      const objectRaw = titleParamsRaw === undefined ? undefined : textOf(titleParamsRaw.object)
      rows.push({
        seq: typeof item.seq === 'number' && Number.isFinite(item.seq) ? item.seq : 0,
        workKey,
        occurredAt: textOf(item.occurredAt) ?? textOf(item.recordedAt) ?? '',
        status: statusOf(item.status),
        ...(textOf(item.titleKey) === undefined ? {} : { titleKey: textOf(item.titleKey)! }),
        ...(titleParams === undefined ? {} : { titleParams }),
        ...(textOf(item.eventKind) === undefined ? {} : { eventKind: textOf(item.eventKind)! }),
        ...(objectRaw === undefined ? {} : { object: objectRaw }),
        ...(textOf(item.summary) === undefined ? {} : { summary: textOf(item.summary)! })
      })
    }
    rows.sort((left, right) => sortKey(right.occurredAt) - sortKey(left.occurredAt) || right.seq - left.seq)
    const limited = rows.slice(0, WORKLOG_LIMIT)

    const needCopy = limited.filter((row) => row.object === undefined && row.titleKey !== undefined)
    const copied: (string | undefined)[] = []
    if (needCopy.length > 0) {
      if (host.copy === undefined) return unavailable('worklog-unavailable')
      const response = await host.copy({
        language: input.language,
        requests: needCopy.map((row) => ({
          key: row.titleKey!,
          params: {
            ...(row.titleParams ?? {}),
            object: row.titleParams?.object ?? input.objectFallback
          }
        }))
      })
      const envelopeCopy = objectOf(response)
      if (envelopeCopy?.state !== 'available' || !Array.isArray(envelopeCopy.texts)
        || envelopeCopy.texts.length !== needCopy.length) return unavailable('worklog-unavailable')
      for (const value of envelopeCopy.texts) copied.push(textOf(value))
    }

    const copiedByKey = new Map<string, string | undefined>()
    needCopy.forEach((row, index) => {
      copiedByKey.set(`${row.workKey}:${String(row.seq)}`, copied[index])
    })
    const projected: DogDetailWorkLogRow[] = limited.map((row) => {
      const trigger = triggerOf(row.titleKey, row.eventKind)
      const object = row.object ?? copiedByKey.get(`${row.workKey}:${String(row.seq)}`)
      return Object.freeze({
        key: `${row.workKey}:${String(row.seq)}`,
        seq: row.seq,
        occurredAt: row.occurredAt,
        status: row.status,
        ...(trigger === undefined ? {} : { trigger }),
        ...(object === undefined ? {} : { object }),
        ...(row.summary === undefined ? {} : { summary: row.summary })
      })
    })
    return Object.freeze({ state: 'available' as const, rows: Object.freeze(projected) })
  } catch {
    return unavailable('worklog-unavailable')
  }
}

function unavailable(reasonCode: string): DogDetailWorkLogRead {
  return Object.freeze({ state: 'unavailable' as const, reasonCode })
}
