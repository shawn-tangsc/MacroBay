/**
 * 辰龙工作台「小弟」区的工作记录读口：走平台 `agentHall.list` + `copy`，只读、不轮询、不编样例。
 * 读失败与真正没有记录分开：list 失败/返回不可用 → unavailable；返回空列表 → available 且 rows 为空。
 */
export type DragonWorkbenchWorkLogStatus =
  | 'queued' | 'running' | 'succeeded' | 'failed' | 'stopped' | 'skipped' | 'refused' | 'unknown'

export type DragonWorkbenchWorkLogRow = Readonly<{
  key: string
  occurredAt: string
  status: DragonWorkbenchWorkLogStatus
  title?: string
}>

export type DragonWorkbenchWorkLogRead =
  | Readonly<{ state: 'available'; rows: readonly DragonWorkbenchWorkLogRow[] }>
  | Readonly<{ state: 'unavailable'; reasonCode: string }>

type HallHost = Readonly<{
  list: (input?: unknown) => Promise<unknown>
  copy?: (input?: unknown) => Promise<unknown>
}>

const ACTOR_KEYS = Object.freeze(['zodiac-dragon'])
const LIMIT = 20
const KNOWN: readonly DragonWorkbenchWorkLogStatus[] = ['queued', 'running', 'succeeded', 'failed', 'stopped', 'skipped', 'refused', 'unknown']

function hostOf(): HallHost | undefined {
  const scope = globalThis as { window?: { platform?: { agentHall?: unknown } } }
  const hall = scope.window?.platform?.agentHall
  if (hall === null || typeof hall !== 'object') return undefined
  const record = hall as Record<string, unknown>
  if (typeof record.list !== 'function') return undefined
  return {
    list: record.list as HallHost['list'],
    ...(typeof record.copy === 'function' ? { copy: record.copy as NonNullable<HallHost['copy']> } : {})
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

function statusOf(value: unknown): DragonWorkbenchWorkLogStatus {
  if (typeof value !== 'string') return 'unknown'
  if (value === 'recorded') return 'succeeded'
  if (value === 'abandoned') return 'stopped'
  return (KNOWN as readonly string[]).includes(value) ? value as DragonWorkbenchWorkLogStatus : 'unknown'
}

function copyParamsOf(value: unknown): Record<string, string | number> | undefined {
  const record = objectOf(value)
  if (record === undefined) return undefined
  const out: Record<string, string | number> = {}
  for (const [key, entry] of Object.entries(record)) {
    if (typeof entry === 'string' || typeof entry === 'number') out[key] = entry
  }
  return Object.keys(out).length === 0 ? undefined : out
}

function sortKey(occurredAt: string): number {
  const parsed = Date.parse(occurredAt)
  return Number.isFinite(parsed) ? parsed : 0
}

export async function readDragonWorkbenchWorkLog(
  language: 'zh-CN' | 'en-US',
  host?: HallHost
): Promise<DragonWorkbenchWorkLogRead> {
  const hall = host ?? hostOf()
  if (hall === undefined) return { state: 'unavailable', reasonCode: 'agent-hall-bridge-missing' }
  try {
    const listed = await hall.list({ actorKeys: [...ACTOR_KEYS], reportableOnly: true, limit: LIMIT })
    const envelope = objectOf(listed)
    if (envelope?.state !== 'available') return { state: 'unavailable', reasonCode: 'worklog-unavailable' }
    const page = objectOf(envelope.page)
    const items = Array.isArray(page?.items) ? page.items : undefined
    if (items === undefined) return { state: 'unavailable', reasonCode: 'worklog-unavailable' }

    const raw = items.map((value) => objectOf(value)).filter((entry): entry is Record<string, unknown> => entry !== undefined)
    const rows = raw.map((item, index) => ({
      index,
      key: `${textOf(item.workKey) ?? 'row'}:${String(typeof item.seq === 'number' ? item.seq : index)}`,
      occurredAt: textOf(item.occurredAt) ?? textOf(item.recordedAt) ?? '',
      status: statusOf(item.status),
      titleKey: textOf(item.titleKey),
      titleParams: copyParamsOf(item.titleParams),
      summary: textOf(item.summary)
    }))
    rows.sort((left, right) => sortKey(right.occurredAt) - sortKey(left.occurredAt) || right.index - left.index)
    const limited = rows.slice(0, LIMIT)

    const needCopy = limited.filter((row) => row.titleKey !== undefined)
    let copied: readonly (string | undefined)[] = []
    if (needCopy.length > 0 && hall.copy !== undefined) {
      try {
        const response = await hall.copy({
          language,
          requests: needCopy.map((row) => ({
            key: row.titleKey!,
            ...(row.titleParams === undefined ? {} : { params: row.titleParams })
          }))
        })
        const envelopeCopy = objectOf(response)
        if (envelopeCopy?.state === 'available' && Array.isArray(envelopeCopy.texts)
          && envelopeCopy.texts.length === needCopy.length) {
          copied = envelopeCopy.texts.map((value) => textOf(value))
        }
      } catch {
        copied = []
      }
    }
    const copiedByKey = new Map<string, string | undefined>()
    needCopy.forEach((row, index) => { copiedByKey.set(row.key, copied[index]) })
    const projected: DragonWorkbenchWorkLogRow[] = limited.map((row) => {
      const title = row.titleKey === undefined
        ? row.summary
        : (copiedByKey.get(row.key) ?? row.summary)
      return {
        key: row.key,
        occurredAt: row.occurredAt,
        status: row.status,
        ...(title === undefined ? {} : { title })
      }
    })
    return { state: 'available', rows: projected }
  } catch {
    return { state: 'unavailable', reasonCode: 'worklog-unavailable' }
  }
}
