import type { HallDetailView } from '@platform/agent-hall/desktop/detailRegistry'

/**
 * 丑牛（zodiac-ox）三类任务的详情模型：播报 / 网上取证 / 发布解读。
 *
 * 只读 `WorkLogDetail` 已投影的通用字段（items 的 titleParams、payload、detailRef、body），
 * 不碰数据库、不认识产品；读不到就返回 undefined，由注册方退回殿的默认块（不留空槽）。
 */
export type OxHallDetailField = Readonly<{
  key: string
  labelKey: string
  valueKey?: string
  valueText?: string
}>

export type OxHallDetailView = Readonly<{
  kind: 'broadcast' | 'web-backfill' | 'interpretation'
  conclusion?: string
  note?: string
  fields: readonly OxHallDetailField[]
  paragraphs?: readonly string[]
}>

const PREFIX = 'pages.intelligence.portal.dashboard.workLog.hall.'
const KEYS = Object.freeze({
  period: `${PREFIX}oxDetailPeriod`,
  releasedOn: `${PREFIX}oxDetailReleasedOn`,
  note: `${PREFIX}oxDetailNote`,
  lookup: `${PREFIX}oxDetailLookup`,
  measure: `${PREFIX}oxDetailMeasure`,
  result: `${PREFIX}oxDetailResult`,
  source: `${PREFIX}oxDetailSource`,
  value: `${PREFIX}oxDetailValue`,
  actionConsensus: `${PREFIX}oxActionConsensus`,
  actionReleaseTime: `${PREFIX}oxActionReleaseTime`,
  actionOfficialSource: `${PREFIX}oxActionOfficialSource`,
  measureActual: `${PREFIX}oxMeasureActual`,
  measurePrevious: `${PREFIX}oxMeasurePrevious`,
  measureConsensus: `${PREFIX}oxMeasureConsensus`,
  outcomeNotFound: `${PREFIX}oxOutcomeNotFound`,
  outcomeExpired: `${PREFIX}oxOutcomeExpired`,
  outcomeTimeout: `${PREFIX}oxOutcomeTimeout`,
  outcomeNoMeans: `${PREFIX}oxOutcomeNoMeans`,
  outcomeNoPublicPage: `${PREFIX}oxOutcomeNoPublicPage`,
  outcomeFailed: `${PREFIX}oxOutcomeFailed`,
  outcomeRejected: `${PREFIX}oxOutcomeRejected`
} as const)

const actionKeyOf = (action: string | undefined): string | undefined => action === 'consensus' ? KEYS.actionConsensus
  : action === 'release-time' ? KEYS.actionReleaseTime
    : action === 'official-source' ? KEYS.actionOfficialSource : undefined

const measureKeyOf = (measure: string | undefined): string | undefined => measure === 'actual' ? KEYS.measureActual
  : measure === 'previous' ? KEYS.measurePrevious
    : measure === 'consensus' ? KEYS.measureConsensus : undefined

const outcomeKeyOf = (code: string | undefined): string | undefined => code === 'not-found' ? KEYS.outcomeNotFound
  : code === 'expired' ? KEYS.outcomeExpired
    : code === 'timeout' ? KEYS.outcomeTimeout
      : code === 'no-means' ? KEYS.outcomeNoMeans
        : code === 'no-public-page' ? KEYS.outcomeNoPublicPage
          : code === 'failed' ? KEYS.outcomeFailed
            : code === 'rejected' ? KEYS.outcomeRejected : undefined

export function oxHallDetailOf(detail: HallDetailView): OxHallDetailView | undefined {
  const latest = detail.items.at(-1)
  if (latest === undefined) return undefined
  const ref = recordOf(latest.detailRef)
  if (latest.workKey.startsWith('broadcast:') || typeof ref.broadcast === 'string') return broadcastOf(latest)
  if (latest.workKey.startsWith('web-backfill:') || latest.workKey.startsWith('calendar-evidence:')
    || typeof ref.action === 'string' || typeof ref.requestKey === 'string') return backfillOf(latest)
  if (latest.workKey.startsWith('interpretation:') || ref.table === 'mi_macro_calendar_event_interpretation') {
    return interpretationOf(detail)
  }
  return undefined
}

function broadcastOf(latest: HallDetailView['items'][number]): OxHallDetailView | undefined {
  const payload = recordOf(latest.payload)
  const params = recordOf(latest.titleParams)
  const conclusion = textOf(payload.summary) ?? textOf(latest.summary)
  const note = textOf(payload.detail)
  const fields: OxHallDetailField[] = []
  pushText(fields, 'period', KEYS.period, textOf(params.period) ?? textOf(params.periods))
  pushText(fields, 'releasedOn', KEYS.releasedOn, textOf(params.releasedOn))
  if (conclusion === undefined && note === undefined && fields.length === 0) return undefined
  return Object.freeze({
    kind: 'broadcast' as const,
    ...(conclusion === undefined ? {} : { conclusion }),
    ...(note === undefined ? {} : { note }),
    fields
  })
}

function backfillOf(latest: HallDetailView['items'][number]): OxHallDetailView | undefined {
  const payload = recordOf(latest.payload)
  const ref = recordOf(latest.detailRef)
  const conclusion = textOf(payload.summary) ?? textOf(latest.summary)
  const action = actionOf(latest.workKey, ref)
  const measure = textOf(ref.measure)
  const outcome = outcomeKeyOf(textOf(ref.reasonCode))
  const domain = textOf(ref.domain)
  const value = textOf(ref.value)
  const fields: OxHallDetailField[] = []
  const actionKey = actionKeyOf(action)
  if (actionKey !== undefined) fields.push(Object.freeze({ key: 'action', labelKey: KEYS.lookup, valueKey: actionKey }))
  const measureKey = measureKeyOf(measure)
  if (measureKey !== undefined) fields.push(Object.freeze({ key: 'measure', labelKey: KEYS.measure, valueKey: measureKey }))
  if (outcome !== undefined) fields.push(Object.freeze({ key: 'result', labelKey: KEYS.result, valueKey: outcome }))
  if (domain !== undefined) fields.push(Object.freeze({ key: 'source', labelKey: KEYS.source, valueText: domain }))
  if (value !== undefined) fields.push(Object.freeze({ key: 'value', labelKey: KEYS.value, valueText: value }))
  if (conclusion === undefined && fields.length === 0) return undefined
  return Object.freeze({
    kind: 'web-backfill' as const,
    ...(conclusion === undefined ? {} : { conclusion }),
    fields
  })
}

function interpretationOf(detail: HallDetailView): OxHallDetailView | undefined {
  const body = textOf(detail.body?.text)
  if (body === undefined) return undefined
  const paragraphs = body.split(/\n\s*\n/u).map((part) => part.trim()).filter((part) => part.length > 0)
  if (paragraphs.length === 0) return undefined
  return Object.freeze({ kind: 'interpretation' as const, fields: [], paragraphs })
}

function actionOf(workKey: string, ref: Readonly<Record<string, unknown>>): string | undefined {
  const direct = textOf(ref.action)
  if (direct !== undefined) return direct
  const requestKey = textOf(ref.requestKey)
  if (requestKey !== undefined) return requestKey.split('|')[0]
  if (workKey.startsWith('web-backfill:')) return workKey.split(':')[1]
  if (workKey.startsWith('calendar-evidence:')) return workKey.slice('calendar-evidence:'.length).split('|')[0]
  return undefined
}

function pushText(
  fields: OxHallDetailField[],
  key: string,
  labelKey: string,
  value: string | undefined
): void {
  if (value === undefined) return
  fields.push(Object.freeze({ key, labelKey, valueText: value }))
}

function recordOf(value: unknown): Readonly<Record<string, unknown>> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {}
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}
