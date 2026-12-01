/**
 * 免打扰穿透的**唯一判定**（架构师 2026-11-27 定的形状，Chief 拍板）。
 *
 * 穿透只有两种资格，且互斥（装配期已挡）：
 * - `diagnostic`：读者亲手点的那一下测试（`namespace === 'test'`）；
 * - `critical-fact`：真事件，关键事实（如一级指标偏离预期），发生即说，不看钟点。
 *
 * 额度**按类算、不按事件算**，而且**不是**事件声明上的 `dailyLimit` 字段——那两个语义相反：
 * 声明上的 `dailyLimit` 超了整条不发，这里的穿透额度超了只降成中心。写进事件声明的话，
 * 10 个指标各 10 条就是 100 条，挡不住「半夜连响」。
 * 计数由平台从通知记录里数（只数 `bypassed` 且事件是 `criticalFact` 的行），生产者不许自己数——
 * 同一件事两个计数器，迟早只更新一个。
 *
 * 超预算**不是不发，是降级**：`bypassed: false` 重算档位，中心那条照留。与每日上限的区别要记牢——
 * 每日上限超了整条不发，穿透额度超了只降成中心。
 */
export const criticalFactBypassPolicy = Object.freeze({ perClassDailyLimit: 10 })

export type QuietHoursBypassQualification = 'diagnostic' | 'critical-fact'

export type QuietHoursSuppressedReason = 'bypass-budget-exhausted'

export type QuietHoursBypassDecision = Readonly<{
  bypassed: boolean
  qualification?: QuietHoursBypassQualification
  /** 只在「本该穿、但额度用完」时出现；其余情况不写，免得记录里多出一个没有含义的字段。 */
  suppressedReason?: QuietHoursSuppressedReason
}>

export type QuietHoursBypassInput = Readonly<{
  insideQuietHours: boolean
  approvedBypassQuietHours: boolean
  diagnostic: boolean
  criticalFact: boolean
  /** 只对诊断那支有意义；关键事实是真事件，不许借测试命名空间。 */
  namespace?: string
  /** 今天（UTC 日）已经穿掉的条数，由平台数，不由生产者给。 */
  criticalFactBypassesToday: number
  /** 额度，默认 `criticalFactBypassPolicy.perClassDailyLimit`；只给用例与将来口径调整留口。 */
  dailyLimit?: number
}>

export function decideQuietHoursBypass(input: QuietHoursBypassInput): QuietHoursBypassDecision {
  if (!input.insideQuietHours || !input.approvedBypassQuietHours) return { bypassed: false }
  if (input.diagnostic && input.namespace === 'test') {
    return { bypassed: true, qualification: 'diagnostic' }
  }
  if (!input.criticalFact) return { bypassed: false }
  const limit = input.dailyLimit ?? criticalFactBypassPolicy.perClassDailyLimit
  if (input.criticalFactBypassesToday < limit) {
    return { bypassed: true, qualification: 'critical-fact' }
  }
  return { bypassed: false, suppressedReason: 'bypass-budget-exhausted' }
}

/** UTC 自然日，与 `dailyLimit` 同一套日界（`notificationAggregate.utcDayOf` 的口径）。 */
function utcDayOf(instant: string): string {
  const at = new Date(instant)
  return Number.isNaN(at.getTime()) ? '' : at.toISOString().slice(0, 10)
}

/**
 * 今天已经穿掉多少条（平台数，不从生产者拿）。
 *
 * 只数「确实穿了」的行，并且只数关键事实事件——诊断事件的穿透是读者亲手点的，不该吃掉业务额度。
 */
export function countCriticalFactBypassesToday(
  records: readonly Readonly<{ eventTypeId: string; createdAt: string; quietHours?: { bypassed?: boolean } }>[],
  input: Readonly<{ now: string; isCriticalFact: (eventTypeId: string) => boolean }>
): number {
  const day = utcDayOf(input.now)
  if (day === '') return 0
  let count = 0
  for (const record of records) {
    if (utcDayOf(record.createdAt) !== day) continue
    if (record.quietHours?.bypassed !== true) continue
    if (!input.isCriticalFact(record.eventTypeId)) continue
    count += 1
  }
  return count
}

/**
 * 目录感知的那一层包装：运行时手里是目录（`catalog.get(id)`），这里认「谁算关键事实」。
 *
 * 抽在这里是为了让运行时那两处计划器调用只留一行——`notificationRuntime.ts` 已经在 500 行线上。
 */
export function countCriticalFactBypassesForCatalog(
  records: readonly Readonly<{ eventTypeId: string; createdAt: string; quietHours?: { bypassed?: boolean } }>[],
  input: Readonly<{
    now: string
    catalog: Readonly<{ get: (eventTypeId: string) => Readonly<{ criticalFact?: boolean }> | undefined }> | undefined
  }>
): number {
  return countCriticalFactBypassesToday(records, {
    now: input.now,
    isCriticalFact: (eventTypeId) => input.catalog?.get(eventTypeId)?.criticalFact === true
  })
}
