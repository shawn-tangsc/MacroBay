import type { DatabaseSync } from 'node:sqlite'

import { workLogPolicy, type WorkLogAiActionStatus, type ZodiacActorKey } from '../../../contracts/workLog'
import type { WorkLogStore } from './workLogStore'
import { currentWorkLogActivity } from './workLogActivity'
import { SESSION_OPEN_SUMMARY_MISSING, sessionOpenWorkLogSummary } from './sessionOpenWorkLogContent'
import { slotForTriggerKey } from '../analysis/analysisSchedulePolicy'
import { slotCatchUpOf } from '../analysis/triggerStatusProjection'
import type { WorkLogBriefingContent } from './workLogBriefingWrite'
import { titleKeyOf } from './workLogActorResolution'
import { readerPeriodLabelOf } from '../macro-calendar/calendarPeriodLabel'
import { nameForMetricKey } from '../macro-calendar/marketCalendarCodeNames'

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
 *
 * 另两格（Chief 2026-12-15 拍板 #2）：`session` 从触发键推，三场闭集；`lateCatchUp` 与时间轴
 * 那一行**同一个判据**（`slotCatchUpOf`，不许在这里另写一套）。`focusRef` 没有生产者也没有
 * 读口，**不编、不写**——空着比造一个假引用好。
 */
export type SessionOpenRowRun = Readonly<{
  runId: string
  triggerKey: string
  queuedAt: string
  /** 读者时区：换算开盘时刻要用它；不给就不写补跑这一格（算不出 ≠ 准时）。 */
  timeZone?: string
}>

export function sessionOpenRowContent(database: DatabaseSync, run: SessionOpenRowRun): WorkLogBriefingContent | undefined {
  const summary = sessionOpenSummaryOf(database, run.runId)
  const payload: Record<string, unknown> = {}
  if (summary !== undefined) payload.summary = summary
  const slot = slotForTriggerKey(run.triggerKey)
  if (slot !== null) payload.session = slot
  if (run.timeZone !== undefined) {
    const catchUp = slotCatchUpOf(run.triggerKey, run.queuedAt, run.timeZone)
    // 认不出是哪一场、或算不出开盘时刻：这两格**不写**，不拿 false 冒充准时。
    if (catchUp !== undefined) payload.lateCatchUp = catchUp.slotDelayed
  }
  if (summary === undefined) {
    try {
      console.warn(JSON.stringify({ marker: 'MI_WORKLOG_SUMMARY_MISSING', runId: run.runId, reason: SESSION_OPEN_SUMMARY_MISSING }))
    } catch {
      /* 记不上也不影响这一笔 */
    }
  }
  return Object.keys(payload).length === 0 ? undefined : { payload }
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
 * W7 那一行的摘要（用户 2026-12-12 拍板：**不建群了**）：
 *
 * - 补到值：写「值已写入，来自 <域名>」——来源是事实，人看这一句就知道值进库了、从哪来；
 * - 判断结论照旧并列（已推手机 / 判断跳过 / 判断不可用 / 被哪条硬闸挡）；
 * - **不再写「值在群里」**：群这条线已经关掉，`group_name` 一律 NULL，摘要不许再提群。
 */
export function webBackfillSummaryOf(input: WebBackfillInput): string {
  const parts: string[] = []
  /**
   * **先说「这一趟补的是什么、哪一期」**（2026-12-15 真机：殿里一条取证都看不见）。
   * 没有这一句，失败行（只有原因码）和「没试过」在殿上长得一样；有了它，读者一眼看出
   * 「网上共识 · 2026-11 期」这次没补到。期次写法与解读行同一处（`readerPeriodLabelOf`）。
   */
  const period = readerPeriodLabelOf(webBackfillPeriodOf(input.objectKey))
  const what = WEB_BACKFILL_ACTION_WORDS[input.action]
  parts.push(period === undefined ? what : `${what} · ${period} 期`)
  /**
   * **补到的那串值直接上殿**（用户 2026-12-15：「补值要告诉十二生肖殿，我补了什么时间的
   * 什么事件的什么值」）。以前只写「值已写入」，值藏在 `detailRef.value` 里要展开才看得到。
   *
   * 三条口径：值与写进标准表的那一份**同一个串**（不另格式化、不四舍五入）；
   * 测度词用既有闭集（实际 / 前值 / 网上共识），不新造词；没有值就**不写这一节**
   * （不硬凑「实际 」这种空壳）。
   */
  const value = input.value?.trim()
  if (input.state === 'done' && value !== undefined && value !== '') {
    const measure = WEB_BACKFILL_MEASURE_WORDS[input.measure ?? '']
    parts.push(measure === undefined ? value : `${measure} ${value}`)
  }
  if (input.state === 'done' && input.domain !== undefined) parts.push(`来自 ${input.domain}`)
  if (input.push !== undefined) parts.push(webBackfillPushSummaryOf(input.push))
  return parts.join(' · ')
}

/** 补的是什么（三种动作，与写点闭集同一份：动作改了这里就编译不过）。 */
const WEB_BACKFILL_ACTION_WORDS: Readonly<Record<WebBackfillInput['action'], string>> = Object.freeze({
  consensus: '网上共识', 'release-time': '公布时刻', 'official-source': '官网'
})

/** 补的是哪个测度（闭集，与 `detailRef.measure` 同一份：实际 / 前值 / 网上共识）。 */
const WEB_BACKFILL_MEASURE_WORDS: Readonly<Record<string, string>> = Object.freeze({
  actual: '实际', previous: '前值', consensus: '网上共识'
})

/** `国家|码|期次` 里的期次；拆不出来就没有（不猜）。 */
function webBackfillPeriodOf(objectKey: string): string | undefined {
  const parts = objectKey.split('|')
  return parts.length >= 3 ? parts[2] : undefined
}

/**
 * 殿上第二行的对象：**纯指标名，不带国家**（与播报那条口径一致）。
 *
 * 码取自 `objectKey` 的第二段（`签证|码|期次`）；名字走 `nameForMetricKey`——
 * 日历页、播报、解读取名都是它，不在这里另写一份。认不出就**不给对象**：
 * 空对象过不了「可汇报」过滤，那就照实让这行不进殿，也不编一个假名字。
 */
export function webBackfillObjectOf(objectKey: string): string | undefined {
  const parts = objectKey.split('|')
  const code = parts.length >= 2 ? parts[1]?.trim() : undefined
  if (code === undefined || code === '') return undefined
  const named = nameForMetricKey(code)
  return named === undefined ? undefined : named.zhShort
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
  const object = webBackfillObjectOf(input.objectKey)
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
      // 对象与摘要一起给：只有摘要也能过「可汇报」，但殿上第二行要的是**哪一个指标**。
      ...(object === undefined ? {} : { titleParams: { object } }),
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
  /**
   * **殿上第二行的对象**（2026-12-15 真机：解读推送收到了、殿里三行全不见）。
   *
   * 根因是 2026-12-14 那道「可汇报」过滤：它要求有对象/摘要/条数/对账标记，而 W8 只写了
   * `detailRef`，于是整行被筛掉。对象写成读者看得懂的那句（`核心 CPI 年率 · 2026-11 期`），
   * 不用指标码、也不是正文——正文仍只在解读表里，日志只留指针。
   */
  object?: string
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
  /** 对象 = 读者看得懂的那句话；拿不到就是空串（写对象、选标题键两处都靠它判）。 */
  const objectText = input.object?.trim() ?? ''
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
      // 有对象才写：拿不到名字时**不写空对象**——空对象照样被「可汇报」筛掉，还多一份假内容。
      ...(objectText === '' ? {} : { titleParams: { object: objectText } }),
      // **解读行有自己的标题键**（2026-12-15 用户：这行头写着「日程播报」，它是发布解读不是日程播报）。
      // 借 aiAction 时即便殿线改成读 titleKey，也只会显示「事件监听」。
      // 没有对象就不许用带槽位的模板：`{object}` 会原样印在标题里（缺值就是缺值，不印占位）。
      titleKeySuffix: objectText === '' ? '.interpretationNoObject' : '.interpretation',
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
