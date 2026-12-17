/**
 * 详情投影端口（架构师 2026-12-17 §11.1.1 ②）：殿读口**不认识产品内容**，只认这个端口。
 *
 * 四条语义（缺一条实现就会走样）：
 * 1. **未注册的槽 = 该字段不出现**（确实没有这个视图），不是「读不到」；
 * 2. **注册了但抛错 = 字段不出现 + `detailUnavailable: true` + 日志**
 *    （`agent-hall.detail-projection-failed`）——界面说「详情没读到」，不许说成「没有详情」；
 * 3. `bodyRetentionDays` **必填**：缺它启动即抛。静默换默认值会改变正文保留期，那是会删数据的差异；
 * 4. 注册是纯内存写、无 I/O，在第一次读之前调用即可（产品 bootstrap 那一层）。
 *
 * 今天实现它的是产品：`rowDetail` = 市场状态/新闻分析那几块，`analysisBody` = 分析正文，
 * `interpretationBody` = 日历解读正文（跨库），`sessionSlotDelayed` = 场次延迟判定。
 * 能力层阶段改由能力包注册自己那一份。
 */
import type { LocalizedText } from '../../product-manifest'

export type WorkLogDetailPointer = Readonly<{
  actorKey: string
  eventKind: string
  detailRef: Readonly<Record<string, unknown>>
  workKey: string
  revision: number
}>

export type WorkLogAnalysisBody = Readonly<{ paragraphs: readonly string[]; triggerReason?: string }>

export type WorkLogDetailProjectionPort = Readonly<{
  /** 行级补充（市场状态详情 / 新闻分析详情）。返回 `undefined` = 这一行确实没有详情。 */
  rowDetail?: (row: WorkLogDetailPointer) => Readonly<Record<string, unknown>> | undefined
  /** 分析正文。返回 `undefined` = 这一行没有正文。 */
  analysisBody?: (detailRef: Readonly<Record<string, unknown>>) => WorkLogAnalysisBody | undefined
  /** 解读正文（跨库读日历库）。返回 `undefined` = 没有。 */
  interpretationBody?: (detailRef: Readonly<Record<string, unknown>>) => string | undefined
  /** 场次是否延后；返回 `undefined` = 认不出这个场次，不猜。 */
  sessionSlotDelayed?: (input: Readonly<{ session: unknown; queuedAt: string; timeZone: string }>) => boolean | undefined
  /** 正文保留天数。**必填**。 */
  bodyRetentionDays: number
}>

/** 诊断事件名（读口写日志用；不进界面）。 */
export const DETAIL_PROJECTION_FAILED_EVENT = 'agent-hall.detail-projection-failed'

let registered: WorkLogDetailProjectionPort | undefined

/**
 * 注册（产品 bootstrap 调一次）。`bodyRetentionDays` 不合法直接抛——启动即失败，不静默降级。
 */
export function registerWorkLogDetailProjection(port: WorkLogDetailProjectionPort): void {
  if (!Number.isFinite(port.bodyRetentionDays) || port.bodyRetentionDays <= 0) {
    throw new Error('work-log-detail-projection: bodyRetentionDays must be a positive number')
  }
  registered = Object.freeze({ ...port })
}

/** 当前端口；没注册就 `undefined`（读侧据此让字段「不出现」，不是「没读到」）。 */
export function workLogDetailProjection(): WorkLogDetailProjectionPort | undefined {
  return registered
}

/** 仅供测试：清空注册（模块级状态，用例之间必须互不污染）。 */
export function resetWorkLogDetailProjectionForTests(): void {
  registered = undefined
}

export type WorkLogDetailSlotResult<T> =
  | Readonly<{ state: 'ok'; value: T }>
  | Readonly<{ state: 'absent' }>
  | Readonly<{ state: 'unavailable'; reason: string }>

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * 取一个详情槽。三种结果**分开**：
 * `absent` = 槽没注册或实现说「确实没有」；`unavailable` = 注册了但抛错（读者可见的「没读到」）。
 */
export function projectWorkLogDetailSlot<T>(
  slot: 'rowDetail' | 'analysisBody' | 'interpretationBody',
  pointer: WorkLogDetailPointer,
  provider?: () => WorkLogDetailProjectionPort | undefined
): WorkLogDetailSlotResult<T> {
  const port = (provider ?? (() => registered))()
  if (port === undefined) return Object.freeze({ state: 'absent' })
  try {
    if (slot === 'rowDetail') {
      const value = port.rowDetail?.(pointer)
      return value === undefined ? Object.freeze({ state: 'absent' }) : Object.freeze({ state: 'ok', value: value as T })
    }
    if (slot === 'analysisBody') {
      const value = port.analysisBody?.(pointer.detailRef)
      return value === undefined ? Object.freeze({ state: 'absent' }) : Object.freeze({ state: 'ok', value: value as T })
    }
    const value = port.interpretationBody?.(pointer.detailRef)
    return value === undefined ? Object.freeze({ state: 'absent' }) : Object.freeze({ state: 'ok', value: value as T })
  } catch (error) {
    return Object.freeze({ state: 'unavailable', reason: reasonOf(error) })
  }
}

/** 场次延迟：`absent` = 没注册或认不出（不猜），`unavailable` = 抛错。 */
export function projectSessionSlotDelayed(
  input: Readonly<{ session: unknown; queuedAt: string; timeZone: string }>,
  provider?: () => WorkLogDetailProjectionPort | undefined
): WorkLogDetailSlotResult<boolean> {
  const port = (provider ?? (() => registered))()
  if (port?.sessionSlotDelayed === undefined) return Object.freeze({ state: 'absent' })
  try {
    const value = port.sessionSlotDelayed(input)
    return value === undefined ? Object.freeze({ state: 'absent' }) : Object.freeze({ state: 'ok', value })
  } catch (error) {
    return Object.freeze({ state: 'unavailable', reason: reasonOf(error) })
  }
}

/** 正文保留天数：没注册时 `undefined`（读侧不编一个默认值）；注册了就一定合法。 */
export function workLogBodyRetentionDays(): number | undefined {
  return registered?.bodyRetentionDays
}

/** 给读口的「详情没读到」那句话留的形状（界面按它说「没读到」而不是「没有」）。 */
export type WorkLogDetailUnavailableCopy = Readonly<{ detailUnavailable: true; reason: LocalizedText }>
