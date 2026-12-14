import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'

import { workLogEventKinds, zodiacActorKeys, type WorkLogEventKind, type ZodiacActorKey } from '../../../contracts/workLog'
import { WORK_LOG_IPC_METHODS } from '../../../contracts/workLogIpcMethods'
import { currentWorkLogActivity } from '../store/workLogActivity'
import type { WorkLogStore } from '../store/workLogStore'
import { currentPostRunSourceReader, type PostRunSourceReader } from '../askbot/postRunSource'

/**
 * 殿的读口 IPC（**只读两件**）：`workLog.list` 与 `workLog.detail`。
 *
 * 写不出去：这个模块只接 `Pick<WorkLogStore, 'list' | 'detail'>`，`appendWorkLog` 根本不在手里；
 * 预加载那边的 `products.invoke` 是通用桥，能调什么由主进程这张注册表决定。
 *
 * 两个游标都给＝非法请求：**不猜方向**，回 `rejected/cursor-conflict`；读失败回 `unavailable`，
 * 渲染层据此进错误态 + 重试，而不是画成「没有记录」。
 */
export const WORK_LOG_PRODUCT_ID = 'market-intelligence'
export const WORK_LOG_LIST_METHOD = WORK_LOG_IPC_METHODS.list
export const WORK_LOG_DETAIL_METHOD = WORK_LOG_IPC_METHODS.detail
export const WORK_LOG_ACTIVITY_METHOD = WORK_LOG_IPC_METHODS.activity
export const WORK_LOG_STATUS_SUMMARY_METHOD = WORK_LOG_IPC_METHODS.statusSummary
export const CHANNEL_DISPATCH_DUTY_METHOD = WORK_LOG_IPC_METHODS.channelDispatchDuty
export const WORK_LOG_COMPLETENESS_METHOD = WORK_LOG_IPC_METHODS.completeness
export const WORK_LOG_POST_RUN_SOURCE_METHOD = WORK_LOG_IPC_METHODS.postRunSource

/** 值班条读口端口：只读，注入平台 ChannelDispatchRunRepository。 */
export type ChannelDispatchDutyPort = Readonly<{
  summaryForDay(input: { timeZone: string; now?: Date }): Readonly<{ today: number; lastAt: string | null; failed: number }>
}>

export type WorkLogListIpcInput = Readonly<{
  afterSeq?: number | null
  beforeSeq?: number | null
  limit?: number
  actorKeys?: readonly ZodiacActorKey[]
  eventKinds?: readonly WorkLogEventKind[]
  /** 只要「有话说」的行（殿首屏）；判据在读口，见 `workLogListFilter`。 */
  reportableOnly?: boolean
  /** 殿首屏：每只生肖的最近一条必须在首页（读口 `homeSentinels`）。 */
  homeSentinels?: boolean
}>

type ParsedList = { state: 'ok'; input: WorkLogListIpcInput } | { state: 'conflict' } | { state: 'invalid' }

function integerOf(value: unknown): number | undefined | null {
  if (value === undefined || value === null) return null
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined
}

function stringsOf(value: unknown): readonly string[] | undefined {
  if (value === undefined || value === null) return undefined
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) return undefined
  return value as readonly string[]
}

/** 形状校验放在这里：读口不替调用方猜「你大概想查哪一段」。 */
export function parseWorkLogListInput(payload: unknown): ParsedList {
  if (payload === undefined || payload === null) return { state: 'ok', input: {} }
  if (typeof payload !== 'object') return { state: 'invalid' }
  const raw = payload as Record<string, unknown>
  const afterSeq = integerOf(raw.afterSeq)
  const beforeSeq = integerOf(raw.beforeSeq)
  const limit = integerOf(raw.limit)
  if (afterSeq === undefined || beforeSeq === undefined || limit === undefined) return { state: 'invalid' }
  if (raw.reportableOnly !== undefined && typeof raw.reportableOnly !== 'boolean') return { state: 'invalid' }
  if (raw.homeSentinels !== undefined && typeof raw.homeSentinels !== 'boolean') return { state: 'invalid' }
  if (afterSeq !== null && beforeSeq !== null) return { state: 'conflict' }
  const actorKeys = stringsOf(raw.actorKeys)
  const eventKinds = stringsOf(raw.eventKinds)
  if ((raw.actorKeys !== undefined && actorKeys === undefined) || (raw.eventKinds !== undefined && eventKinds === undefined)) return { state: 'invalid' }
  // 只认闭集里的键：认不出就整条拒绝，不替调用方过滤（过滤会让「我查了鼠」变成「我查了空」）。
  if (actorKeys !== undefined && !actorKeys.every((key) => (zodiacActorKeys as readonly string[]).includes(key))) return { state: 'invalid' }
  if (eventKinds !== undefined && !eventKinds.every((kind) => (workLogEventKinds as readonly string[]).includes(kind))) return { state: 'invalid' }
  return {
    state: 'ok',
    input: {
      ...(afterSeq === null ? {} : { afterSeq }),
      ...(beforeSeq === null ? {} : { beforeSeq }),
      ...(limit === null ? {} : { limit }),
      ...(actorKeys === undefined ? {} : { actorKeys: actorKeys as readonly ZodiacActorKey[] }),
      ...(eventKinds === undefined ? {} : { eventKinds: eventKinds as readonly WorkLogEventKind[] }),
      ...(raw.reportableOnly === true ? { reportableOnly: true } : {}),
      ...(raw.homeSentinels === true ? { homeSentinels: true } : {})
    }
  }
}

export function registerWorkLogIpc(
  register: ProductIpcRegistrar,
  workLog: Pick<WorkLogStore, 'list' | 'detail' | 'statusSummary' | 'completeness'>,
  duty?: ChannelDispatchDutyPort,
  /** 发帖记录读口（只读，2026-12-12）：不注入就回 unavailable，抽屉说「读不到」，不画成「没有」。 */
  postRunSource?: PostRunSourceReader
): void {
  register(WORK_LOG_PRODUCT_ID, WORK_LOG_LIST_METHOD, async (payload) => {
    const parsed = parseWorkLogListInput(payload)
    if (parsed.state === 'conflict') return { state: 'rejected', reasonCode: 'cursor-conflict' }
    if (parsed.state === 'invalid') return { state: 'rejected', reasonCode: 'request-invalid' }
    try {
      return { state: 'available', page: workLog.list(parsed.input) }
    } catch {
      return { state: 'unavailable', reasonCode: 'work-log-unreadable' }
    }
  })
  register(WORK_LOG_PRODUCT_ID, WORK_LOG_DETAIL_METHOD, async (payload) => {
    const workKey = typeof payload === 'object' && payload !== null
      ? (payload as Record<string, unknown>).workKey
      : undefined
    if (typeof workKey !== 'string' || workKey === '') return { state: 'rejected', reasonCode: 'request-invalid' }
    try {
      return { state: 'available', detail: workLog.detail(workKey) }
    } catch {
      return { state: 'unavailable', reasonCode: 'work-log-unreadable' }
    }
  })
  // 状态条（每只最近一次 + 折叠后仍 running 的条数）：一条聚合查询，不从 list 拼。
  register(WORK_LOG_PRODUCT_ID, WORK_LOG_STATUS_SUMMARY_METHOD, async () => {
    try {
      return { state: 'available', actors: workLog.statusSummary() }
    } catch {
      return { state: 'unavailable', reasonCode: 'work-log-unreadable' }
    }
  })
  // 活动内存的读口：只有 `{ revision, items }`。没注册内存时答 unavailable——界面说「状态未知」，
  // 不许画成「现在没人干活」。
  register(WORK_LOG_PRODUCT_ID, WORK_LOG_ACTIVITY_METHOD, async () => {
    const activity = currentWorkLogActivity()
    if (activity === undefined) return { state: 'unavailable', reasonCode: 'activity-unavailable' }
    try {
      return { state: 'available', snapshot: activity.snapshot() }
    } catch {
      return { state: 'unavailable', reasonCode: 'activity-unavailable' }
    }
  })
  // 巡检（只读）：读者问「今天谁没记全」时现查；只报事实，不评价。
  register(WORK_LOG_PRODUCT_ID, WORK_LOG_COMPLETENESS_METHOD, async (payload) => {
    const cutoff = typeof (payload as { cutoff?: unknown } | null)?.cutoff === 'string' ? String((payload as { cutoff: string }).cutoff) : undefined
    try {
      return { state: 'available', report: workLog.completeness(cutoff === undefined ? {} : { cutoff }) }
    } catch {
      return { state: 'unavailable', reasonCode: 'completeness-unavailable' }
    }
  })

  // 发帖记录（只读）：殿行指回的那一单在帖子库里的正文／留痕／投递尝试。
  // 与值班条同一条纪律：**方法无条件注册**（基线里有它，少一条就是 method-baseline-mismatch）；
  // 端口没注入回 unavailable，`source: null` 才是「帖子库里没有这一单」。
  register(WORK_LOG_PRODUCT_ID, WORK_LOG_POST_RUN_SOURCE_METHOD, async (payload) => {
    const requestKey = typeof payload === 'object' && payload !== null
      ? (payload as Record<string, unknown>).requestKey
      : undefined
    if (typeof requestKey !== 'string' || requestKey.trim() === '') return { state: 'rejected', reasonCode: 'request-invalid' }
    const readSource = postRunSource ?? currentPostRunSourceReader()
    if (readSource === undefined) return { state: 'unavailable', reasonCode: 'post-run-source-unavailable' }
    try {
      return { state: 'available', source: readSource(requestKey) }
    } catch {
      return { state: 'unavailable', reasonCode: 'post-run-source-unreadable' }
    }
  })

  // 值班条（只读 channel_dispatch_runs）：时区由渲染层按读者设置传进来；读不到回 unavailable，渲染层整条不显示。
  // **方法无条件注册**（2026-12-11）：manifest 基线里有它，少注册一条就是
  // `product-runtime-method-baseline-mismatch`（expected=167 actual=166）——启动即崩。
  // 端口没注入时回 unavailable，渲染层按「整条不显示」处理，不画半截。
  register(WORK_LOG_PRODUCT_ID, CHANNEL_DISPATCH_DUTY_METHOD, async (payload) => {
    const timeZone = typeof (payload as { timeZone?: unknown } | null)?.timeZone === 'string'
      ? String((payload as { timeZone: string }).timeZone)
      : ''
    if (timeZone.trim() === '') return { state: 'unavailable', reasonCode: 'timezone-missing' }
    if (duty === undefined) return { state: 'unavailable', reasonCode: 'dispatch-runs-unavailable' }
    try {
      return { state: 'available', duty: duty.summaryForDay({ timeZone }) }
    } catch {
      return { state: 'unavailable', reasonCode: 'dispatch-runs-unavailable' }
    }
  })

}
