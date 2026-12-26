import { formatCalendarReminderInstant } from './calendarEventReminderCopy'
import {
  calendarInternalAnalysisProviderId,
  calendarInternalAnalysisSourceLabel,
  submitCalendarInternalCandidate,
  type CalendarInternalCandidateInput,
  type CalendarInternalCandidateLog
} from '../application/calendarInternalCandidatePort'

/**
 * 丑牛自家分析产出 → 候选的**唯一拼装处**（技术方案 §9.45.2/§9.45.3）。
 *
 * - 发布后解读：只取 zh-CN ready 的正文原样（不改写、不加送/不送字段），一张观点卡；
 * - 发布前播报：每个自身带可核事实（机构预期或 verified 官网链接）的 item 一条素材卡，
 *   文本只写对象名、期次、发布时刻、机构预期、官网来源——不写方向/实际值/预测；
 * - 幂等键就是 sourceRef：`calendar-interpretation:<eventKey>:<dataKey>:zh-CN`、
 *   `calendar-broadcast:<eventKey>:<scheduledAt>`（同事件同场多档同键，由候选写口幂等收口）。
 */

export type CalendarBroadcastMaterialOfficial =
  | Readonly<{ kind: 'verified'; agency: string; url: string }>
  | Readonly<{ kind: 'pending' }>

export type CalendarBroadcastMaterialItem = Readonly<{
  eventKey: string
  /** 读者看到的对象名（`名字 · 国家`，手动播报也是同一份）。 */
  title: string
  scheduledAt: string
  periodKey?: string
  consensus?: string
  official?: CalendarBroadcastMaterialOfficial
}>

/** 发布后解读（zh-CN ready）→ 一张观点卡输入；正文为空/时刻不可解析就不投（不编）。 */
export function calendarInterpretationViewCandidateOf(input: Readonly<{
  eventKey: string
  dataKey: string
  generatedAt: string
  /** 该发布 scheduledAt；取不到就不传，eventAt 退回 generatedAt。 */
  scheduledAt?: string
  text: string
}>): CalendarInternalCandidateInput | undefined {
  const sourcePublishedAt = Date.parse(input.generatedAt)
  if (!Number.isFinite(sourcePublishedAt) || input.text.trim() === '') return undefined
  const scheduledMs = input.scheduledAt === undefined ? Number.NaN : Date.parse(input.scheduledAt)
  const eventAt = Number.isFinite(scheduledMs) ? scheduledMs : sourcePublishedAt
  const sourceRef = `calendar-interpretation:${input.eventKey}:${input.dataKey}:zh-CN`
  return Object.freeze({
    pool: 'view',
    contentKind: 'text',
    text: input.text,
    sourceKind: 'analysis',
    sourceRef,
    sourceLabel: calendarInternalAnalysisSourceLabel,
    sourcePublishedAt,
    providerKind: 'agent',
    providerId: calendarInternalAnalysisProviderId,
    providerLabel: calendarInternalAnalysisSourceLabel,
    eventAt,
    idempotencyKey: sourceRef
  })
}

/** 资格只看 item 自身：有机构预期，或有 verified 官网链接。 */
export function calendarBroadcastMaterialEligible(item: CalendarBroadcastMaterialItem): boolean {
  const consensus = item.consensus?.trim() ?? ''
  return consensus !== '' || item.official?.kind === 'verified'
}

export function calendarBroadcastMaterialTextOf(
  item: CalendarBroadcastMaterialItem,
  timeZone: string
): string {
  const lines = [item.title]
  const periodKey = item.periodKey?.trim()
  if (periodKey !== undefined && periodKey !== '') lines.push(`期次：${periodKey}`)
  lines.push(`发布时刻：${formatCalendarReminderInstant(item.scheduledAt, 'zh-CN', timeZone)}`)
  const consensus = item.consensus?.trim()
  if (consensus !== undefined && consensus !== '') lines.push(`机构预期：${consensus}`)
  if (item.official?.kind === 'verified') {
    lines.push(`官网来源：${item.official.agency} · ${item.official.url}`)
  }
  return lines.join('\n')
}

/**
 * 一批播报 item → 素材卡输入（不合格的跳过；同一事件同场同键只留一条）。
 * 文本只写对象名、期次、发布时刻、机构预期、官网来源，不带方向/实际值/预测。
 */
export function calendarBroadcastMaterialCandidatesOf(input: Readonly<{
  items: readonly CalendarBroadcastMaterialItem[]
  timeZone: string
  log?: CalendarInternalCandidateLog
}>): readonly CalendarInternalCandidateInput[] {
  const byKey = new Map<string, CalendarInternalCandidateInput>()
  for (const item of input.items) {
    if (!calendarBroadcastMaterialEligible(item)) continue
    const scheduledMs = Date.parse(item.scheduledAt)
    if (!Number.isFinite(scheduledMs)) {
      input.log?.('warn', 'MI_CALENDAR_BROADCAST_MATERIAL_SKIPPED', {
        eventKey: item.eventKey, scheduledAt: item.scheduledAt, reason: 'invalid-scheduled-at'
      })
      continue
    }
    const sourceRef = `calendar-broadcast:${item.eventKey}:${item.scheduledAt}`
    if (byKey.has(sourceRef)) continue
    byKey.set(sourceRef, Object.freeze({
      pool: 'material',
      contentKind: 'text',
      text: calendarBroadcastMaterialTextOf(item, input.timeZone),
      title: item.title,
      sourceKind: 'analysis',
      sourceRef,
      sourceLabel: calendarInternalAnalysisSourceLabel,
      sourcePublishedAt: scheduledMs,
      providerKind: 'agent',
      providerId: calendarInternalAnalysisProviderId,
      providerLabel: calendarInternalAnalysisSourceLabel,
      eventAt: scheduledMs,
      idempotencyKey: sourceRef
    }))
  }
  return Object.freeze([...byKey.values()])
}

/** 播报 item（自动/重试那份，含期次/共识/官网三态）→ 素材 item（带上这一批的发布时刻）。 */
export function calendarBroadcastMaterialItemsOf(
  items: readonly Readonly<{
    eventKey: string
    title: string
    periodKey?: string
    consensus?: string
    official?: CalendarBroadcastMaterialOfficial
  }>[],
  scheduledAt: string
): readonly CalendarBroadcastMaterialItem[] {
  return Object.freeze(items.map((item) => Object.freeze({
    eventKey: item.eventKey,
    title: item.title,
    scheduledAt,
    ...(item.periodKey === undefined ? {} : { periodKey: item.periodKey }),
    ...(item.consensus === undefined ? {} : { consensus: item.consensus }),
    ...(item.official === undefined ? {} : { official: item.official })
  })))
}

/**
 * 播报 delivered 那一拍投素材：逐条带可核事实的 item 各投一张素材卡；
 * 同一事件同场同键由候选写口幂等收口（多档只一条）；失败只记日志。
 */
export async function emitCalendarBroadcastMaterialCandidates(input: Readonly<{
  items: readonly CalendarBroadcastMaterialItem[]
  timeZone: string
  log?: CalendarInternalCandidateLog
}>): Promise<void> {
  for (const candidate of calendarBroadcastMaterialCandidatesOf(input)) {
    await submitCalendarInternalCandidate(candidate, input.log)
  }
}
