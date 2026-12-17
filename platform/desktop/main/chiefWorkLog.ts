/**
 * 小道童（`chief`）日常动作接入统一工作记录（§9.10 必补③）。
 *
 * 只记真实调用点上发生的事：派活（`ask_bot` 工具）、拉人进群（`add_group_members`）、
 * 兜底收口（`report_finished` 兜底）、开群（产品 `createGroupWithProbes` 请求主理人执行）。
 * 每个动作一条工作链（`start` → `finish`/`fail`），走公共入口 `recordWork`；
 * 不记录对话正文/素材内容，只记对象、结果、用时与失败原因码。
 */
import { recordWork, type WorkRecordInput } from '@platform/agent-hall'

export const CHIEF_WORK_LOG_ACTOR = 'chief'

export const CHIEF_WORK_LOG_TITLE_KEYS = Object.freeze({
  dispatch: 'pages.intelligence.portal.dashboard.workLog.hall.chiefDispatch',
  openGroup: 'pages.intelligence.portal.dashboard.workLog.hall.chiefOpenGroup',
  addMembers: 'pages.intelligence.portal.dashboard.workLog.hall.chiefAddMembers',
  fallbackFinish: 'pages.intelligence.portal.dashboard.workLog.hall.chiefFallbackFinish'
} as const)

export type ChiefWorkLogKind = keyof typeof CHIEF_WORK_LOG_TITLE_KEYS

export type ChiefWorkLog = Readonly<{
  finish: (payload?: Readonly<Record<string, unknown>>) => void
  fail: (reason: string, payload?: Readonly<Record<string, unknown>>) => void
}>

const NOOP: ChiefWorkLog = Object.freeze({ finish: () => undefined, fail: () => undefined })

function writeQuietly(
  input: WorkRecordInput,
  log?: (event: string, fields: Record<string, unknown>) => void
): boolean {
  try {
    recordWork(input)
    return true
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (!message.includes('work record runtime is not configured')) {
      log?.('chief.work-log.write-failed', { workKey: input.workKey, event: input.event, message })
    }
    return false
  }
}

/**
 * 动作开始时调用：写 `start` 并返回结算函数（终态只写一次）。
 * `workKey` 由调用点用「动作种类 + 业务标识」决定，同一次动作不重复留痕。
 */
export function beginChiefWorkLog(input: Readonly<{
  kind: ChiefWorkLogKind
  workKey: string
  titleParams?: Readonly<Record<string, string | number | boolean | null>>
  payload?: Readonly<Record<string, unknown>>
  log?: (event: string, fields: Record<string, unknown>) => void
}>): ChiefWorkLog {
  const startedAt = new Date().toISOString()
  const base = {
    workKey: input.workKey,
    actorId: CHIEF_WORK_LOG_ACTOR,
    titleKey: CHIEF_WORK_LOG_TITLE_KEYS[input.kind],
    ...(input.titleParams === undefined ? {} : { titleParams: input.titleParams })
  } as const
  const started = writeQuietly({
    ...base,
    event: 'start',
    occurredAt: startedAt,
    ...(input.payload === undefined ? {} : { payload: input.payload })
  }, input.log)
  if (!started) return NOOP
  let settled = false
  const settle = (event: 'finish' | 'fail', payload?: Readonly<Record<string, unknown>>, reason?: string): void => {
    if (settled) return
    settled = true
    const endedAt = new Date().toISOString()
    const seconds = Math.max(0, Math.round((Date.parse(endedAt) - Date.parse(startedAt)) / 10) / 100)
    writeQuietly({
      ...base,
      event,
      occurredAt: endedAt,
      payload: {
        ...(payload ?? {}),
        seconds,
        ...(reason === undefined ? {} : { reason })
      }
    }, input.log)
  }
  return Object.freeze({
    finish: (payload) => settle('finish', payload),
    fail: (reason, payload) => settle('fail', payload, reason)
  })
}
