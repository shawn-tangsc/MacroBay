import type { DatabaseSync } from 'node:sqlite'

import { workLogPolicy, type WorkLogAiActionStatus, type ZodiacActorKey } from '../../../contracts/workLog'
import type { WorkLogStore } from './workLogStore'
import { currentWorkLogActivity } from './workLogActivity'
import { SESSION_OPEN_SUMMARY_MISSING, sessionOpenWorkLogSummary } from './sessionOpenWorkLogContent'
import type { WorkLogBriefingContent } from './workLogBriefingWrite'
import { titleKeyOf } from './workLogActorResolution'

/**
 * 跨库事后补记那一层的公共件，以及丑牛自己那两种行（W7 上网取证、W8 解读出稿）。
 *
 * 为什么单独一个模块：它们都**不产生业务状态**——业务库那一刻已经提交，这里只往分析库补一行，
 * 永不抛、失败留具名日志。`workLogWritePoints.ts` 收不下了（体积门禁 500 行），
 * 而这几件事本来也不属于任何一个写点的「谁、哪条链、第几行」推导。
 */

/** 写点内部那条 `appendAction` 的入参形状；主文件按它实现，这里按它调用，一处定义。 */
export type AppendActionInput = Readonly<{
  actorKey: ZodiacActorKey
  status: WorkLogAiActionStatus
  workKey: string
  occurredAt: string
  recordedAt: string
  detailRef: Readonly<Record<string, unknown>>
  moduleId?: string | null
  /** 这一行自己的触发键：殿上的「对象 + 摘要」靠它推（盘口要看出「16:00 开盘」）。 */
  triggerKey?: string | null
  /** 调用方自己算好的标题参数与 payload（例如日报的日期/窗口/期号）：给了就**整块替换**推导值。 */
  titleParams?: Readonly<Record<string, string | number>>
  payload?: Readonly<Record<string, unknown>>
  /**
   * 用哪一类标题键（默认 `.aiAction`）。**只有播报那一行传 `.calendarBroadcast`**：
   * 它带 `{object}` 槽位，殿上才读得出「播的是哪一场」；解读与取证仍用 aiAction。
   */
  titleKeySuffix?: string
}>

export type AppendAction = (input: AppendActionInput) => boolean

/** 日报/播报的活动窗口：进入 → 写日志那一行 → 移除（「先写库、再 finish」）。 */
export function withWorkLogActivity<T>(
  target: Readonly<{ actorKey: ZodiacActorKey; workKey: string; step: 'persisting' | 'notifying' }>,
  run: () => T
): T {
  const activity = currentWorkLogActivity()
  activity?.enter({ actorKey: target.actorKey, workKey: target.workKey, step: target.step })

  try {
    return run()
  } finally {
    activity?.finish(target.workKey)
  }
}

/** 这条链在殿上有没有任何一行（跨库补记的幂等判据）。 */
export function hasWorkLogRow(database: DatabaseSync, workKey: string): boolean {
  return database.prepare(`select 1 as present from ${workLogPolicy.table} where work_key=? limit 1`).get(workKey) !== undefined
}

/**
 * 盘口成功行的内容：取到正文前两段就写 `payload.summary`；取不到就**不写这个字段**，
 * 只留一行内部记录（`SESSION_OPEN_SUMMARY_MISSING` 是诊断码，不许上屏——产品裁决 2026-12-11）。
 */
export function sessionOpenRowContent(database: DatabaseSync, runId: string): WorkLogBriefingContent | undefined {
  const summary = sessionOpenSummaryOf(database, runId)
  if (summary !== undefined) return { payload: { summary } }
  try {
    console.warn(JSON.stringify({ marker: 'MI_WORKLOG_SUMMARY_MISSING', runId, reason: SESSION_OPEN_SUMMARY_MISSING }))
  } catch {
    /* 记不上也不影响这一笔 */
  }
  return undefined
}

/** 这一跑最新那份摘要里的 `sessionNarrative`；读不到/解析不出都返回 undefined。 */
function sessionOpenSummaryOf(database: DatabaseSync, runId: string): string | undefined {
  const row = database.prepare(`select payload_json from ${'mi_analysis_summaries'} where analysis_run_id=? order by version desc limit 1`).get(runId) as { payload_json?: unknown } | undefined
  if (row === undefined || typeof row.payload_json !== 'string') return undefined
  try {
    // 摘要行存的是**整份 AnalysisSummary**：叙述在 `payload.sessionNarrative`，
    // 将来若把它提到顶层也照样认（两处都读，不猜）。
    const record = JSON.parse(row.payload_json) as {
      sessionNarrative?: Record<string, unknown>
      payload?: { sessionNarrative?: Record<string, unknown> }
    }
    return sessionOpenWorkLogSummary(record.payload?.sessionNarrative ?? record.sessionNarrative)
  } catch {
    return undefined
  }
}

/** W7 的入参（主文件按它声明接口，这里按它执行，一处定义）。 */
export type WebBackfillInput = Readonly<{
  action: 'consensus' | 'release-time' | 'official-source'
  objectKey: string
  occurredAt: string
  state: 'done' | 'failed'
  /** 失败时的原因码；`done` 不带。 */
  reasonCode?: string
  domain?: string
  /**
   * 补到值之后「该不该推给读者」的结论（用户 2026-12-11）：`skip` 与 `judge-unavailable`
   * 也照样随行走——不写这一格，殿上就分不出「它判断过」和「它没看」。
   */
  push?: Readonly<{ state: string; decision?: string; reason: string }>
  /**
   * 手动派单时建的群名（没有＝自动派的）。
   * 架构师 2026-12-11 定：群名走两条已有路——队列列 + 这行摘要的自由文本；
   * **不扩 `reasonCode` 闭集、不改 `detailRef` 契约**（`detailRef` 已指向队列行，展开就能读到群名）。
   */
  groupName?: string
  /** 补的是哪一项（`consensus` / `actual` / `previous`）与补到的值：只进指针，供殿里展开。 */
  measure?: string
  value?: string
}>

/**
 * 判断结论那一句（殿行摘要）：**先说结果、再说理由**。
 *
 * 理由原文来自模型（`reason`），这里一个字都不改写——它是事后核对的凭据；
 * 只有「结果」那半截是按固定状态词翻的，因为那是机读的（`state`）。
 */
export function webBackfillPushSummaryOf(push: NonNullable<WebBackfillInput['push']>): string {
  const head = push.state === 'submitted' ? '已推手机'
    : push.state === 'skip' ? '判断跳过'
      : push.state === 'push-failed' ? '推送失败'
        : push.state.startsWith('push-blocked:') ? `未推（硬闸 ${push.state.slice('push-blocked:'.length)}）`
          : '判断不可用 · 未推'
  return `${head} · ${push.reason}`
}

/**
 * W7 那一行的摘要：**两条独立的轴，不合成一个 success 布尔**（架构师 2026-12-11）。
 *
 * - 失败：写「值在群里：<群名>」——读者手按出来的那一单，人可能正在群里等结果；
 * - 补到值：写判断结论（已推手机 / 判断跳过 / 判断不可用 / 被哪条硬闸挡）。
 *
 * 两样同时出现的场合不存在（push 只在写成功那支才有），真出现了就按顺序并列，不丢任何一条。
 */
export function webBackfillSummaryOf(input: WebBackfillInput): string {
  const parts: string[] = []
  if (input.push !== undefined) parts.push(webBackfillPushSummaryOf(input.push))
  if (input.state === 'failed' && input.groupName !== undefined) parts.push(`值在群里：${input.groupName}`)
  return parts.join(' · ')
}

/**
 * W7：上网取证那一行。**只写有结果的尝试**（`no-means` 与「这一拍没轮到」由调用方不调用，
 * 这里再挡一次）；幂等按（work_key, occurredAt）判，不按 revision——同一拍补记两次只留一行。
 */
export function writeWebBackfillRow(
  deps: Readonly<{ database: DatabaseSync; workLog: WorkLogStore; nextRevision: (workKey: string) => number }>,
  input: WebBackfillInput
): boolean {
  // 丑牛的角色键是 `calendarBroadcast`；`agentRoles` 里它对应的 actorKey 就是 `zodiac-ox`。
  const actorKey = 'zodiac-ox' as const
  const titleKey = titleKeyOf(actorKey, '.webBackfill')
  if (titleKey === undefined) return false
  const workKey = `web-backfill:${input.action}:${input.objectKey}`
  const summary = webBackfillSummaryOf(input)
  const seen = deps.database.prepare(`select 1 as present from ${workLogPolicy.table} where work_key=? and occurred_at=? limit 1`)
    .get(workKey, input.occurredAt) !== undefined
  if (seen) return false
  try {
    deps.workLog.appendWorkLog({
      workKey,
      revision: deps.nextRevision(workKey),
      actorKey,
      occurredAt: input.occurredAt,
      recordedAt: input.occurredAt,
      detailRef: { action: input.action, objectKey: input.objectKey,
        ...(input.reasonCode === undefined ? {} : { reasonCode: input.reasonCode }),
        ...(input.domain === undefined ? {} : { domain: input.domain }),
        ...(input.measure === undefined ? {} : { measure: input.measure }),
        ...(input.value === undefined ? {} : { value: input.value }),
        ...(input.push === undefined ? {} : { push: { state: input.push.state,
          ...(input.push.decision === undefined ? {} : { decision: input.push.decision }) } }) },
      moduleId: 'market-intelligence',
      payload: summary === '' ? {} : { summary },
      eventKind: 'web-backfill',
      status: input.state === 'done' ? 'succeeded' : 'failed',
      titleKey,
      triggerRuleId: null
    })
    return true
  } catch (error) {
    // 与 W4/W5 同一条：取证已经成功，日志写不进去只是日志的事。
    console.warn('MI_WORK_LOG_APPEND_FAILED', { workKey, message: error instanceof Error ? error.message : String(error) })
    return false
  }
}

/** W8 的入参：正文不进日志，只留（表 + 事件键 + dataKey）指针。 */
export type InterpretationInput = Readonly<{
  /** 解读行的身份（与解读表 `event_key` 同一个键）。 */
  eventKey: string
  /** 这一份数据的指纹（解读表 `data_key`）：正文与这一份值一一对应。 */
  dataKey: string
  occurredAt: string
}>

/**
 * W8：解读出稿那一行。丑牛、`ai-action`、成功；**正文一个字都不进日志**——
 * 只留指针，文案在解读表里，复制过来就是第二份真相。
 * 幂等键是（`work_key` 前缀 + `occurred_at`）：同一次出稿重复补记不追加，重试出新稿才另起一行。
 */
export function writeInterpretationRow(
  deps: Readonly<{ database: DatabaseSync; nextRevision: (workKey: string) => number; appendAction: AppendAction }>,
  input: InterpretationInput
): boolean {
  // 丑牛的角色键：与播报、取证同一只（`agentRoles` 里 `zodiac-ox`）。
  const workKey = `interpretation:${input.eventKey}`
  const seen = deps.database.prepare(`select 1 as present from ${workLogPolicy.table} where work_key=? and occurred_at=? limit 1`)
    .get(workKey, input.occurredAt) !== undefined
  if (seen) return false
  try {
    return deps.appendAction({
      actorKey: 'zodiac-ox' as const,
      status: 'succeeded',
      workKey,
      occurredAt: input.occurredAt,
      recordedAt: input.occurredAt,
      detailRef: {
        table: 'mi_macro_calendar_event_interpretation',
        interpretationEventKey: input.eventKey,
        dataKey: input.dataKey
      },
      moduleId: 'market-intelligence'
    })
  } catch (error) {
    // 与 W4/W5 同一条：解读已经出稿，日志写不进去只是日志的事。
    console.warn('MI_WORK_LOG_APPEND_FAILED', {
      workKey, message: error instanceof Error ? error.message : String(error)
    })
    return false
  }
}
