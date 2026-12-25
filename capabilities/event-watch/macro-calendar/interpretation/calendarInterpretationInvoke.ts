import type { InvocationOutcome } from '@platform/ai/agent/capabilities/invocation'
import type { InvocationPort } from '@platform/ai/agent/capabilities/invocation'
import { runInBotLane } from '@platform/ai/agent/frameworks/dsh/dshBotLane'
import { startFreshPartBeforeTask } from '@platform/ai/agent/frameworks/dsh/dshFreshPartBeforeTask'
import type { StructuredModelInvocationErrorCode } from '@platform/ai/invocation/structuredModelInvocationTypes'

import { eventWatchActorDeclaration } from '../../contracts/workLogActorDeclaration'
import type {
  CalendarInterpretationCallIdentity, CalendarInterpretationInvoke, CalendarInterpretationInvokeResult
} from './calendarEventInterpretationGenerator'
import type { CalendarInterpretationIoStore } from './calendarInterpretationIoStore'

/**
 * 解读的**调用点**：从平台模型服务换成 DSH 丑牛（用户 2026-12-15：「解读改走 DSH 丑牛」）。
 *
 * 换的只是「谁写这段正文」：生成器那一侧的去重键、档位闸、单飞、同天最多一次、ready/failed
 * 落库、onReady 推送与殿行一行不改——这一层只把同一条请求发给另一条通道。
 *
 * 四条边界：
 * 1. **不许静默退回产品本地模型**：这个文件是唯一的调用实现，解析不到运行时就是具名失败
 *    （`dsh-runtime-unavailable`），没有 fallback；
 * 2. 幂等键 = 解读身份（事件键 + 数据指纹 + 语言 + 版本）：同一份数据重放不会重复计费/落库；
 * 3. 读者面的失败档仍是平台闭集（`model-unavailable` / `timeout` / `provider-error` …），
 *    DSH 的原码进 `failureDetailCode`——给排查，不直接印给读者；
 * 4. 每次真调用先落一行回执（`mi_calendar_interpretation_io`）：成功只留状态与耗时，
 *    失败留题面原文与具名码。
 * 5. 每次解读任务开始前先换一段干净 part（用户 2026-12-24 定，没有特例）：走平台统一
 *    `startFreshPartBeforeTask`（默认开、环境变量整体回滚、忙时由端口排队、每任务只换一次），
 *    成功后把新 sessionId 带进这次调用与 trace；换段失败不落旧 part、这一条具名失败（2026-12-25）。
 * 6. 整段任务（换段 + 回执 + 调用）包进平台 `runInBotLane`（按丑牛 botId）：与 ask_bot / 频道应答
 *    / wakeBot / 分析作者共用进程级同一把锁，同 bot 忙时后一单等前一单结束再换段，不落旧 part。
 */
export const calendarInterpretationProviderId = 'dsh'

/** 每个解读任务一个独立 runId：前一单换出的 part 绝不复用到下一单。 */
let interpretationTaskSequence = 0

/**
 * 解读一次调用的总超时（业务给，端口不设默认）：一段两三句的正文，不是长篇日报。
 * 90 秒足够覆盖冷启动 + 一次自校正；再长就是卡住，让读者看到「超时，可以重试」比吊着好。
 */
export const calendarInterpretationTimeoutMs = 90_000

/** 具名失败码（写进回执行与日志；`dsh-` 前缀与端口自己的码同一族）。 */
export const calendarInterpretationFailureCodes = Object.freeze({
  /** 解析不到丑牛的 DSH 运行时（DSH 没起、bot 没登记）。**重试无意义**，等配置好了再说。 */
  runtimeUnavailable: 'dsh-runtime-unavailable',
  /** 端口抛错（连调用都没发出去）。 */
  invokeFailed: 'dsh-invoke-failed',
  /** 任务前换干净段的步骤失败（不退回旧 part 的具名结果，用户 2026-12-25）。 */
  freshPartFailed: 'dsh-fresh-part-failed',
  /** 端口把「还在跑」交回来（端口自己的契约说不会，真发生就按超时收尾并说清是哪一档）。 */
  stillRunning: 'dsh-still-running',
  /** 正文解析不出字符串（端口成功但形状不认识）。 */
  outputUnparsable: 'dsh-output-unparsable'
})

export type CalendarInterpretationRuntime = Readonly<{ port: InvocationPort; botId: string }>

export function createCalendarInterpretationInvoke(deps: Readonly<{
  /** 每次现取（DSH 按需拉起）：拿不到就具名失败，不缓存失败结论。 */
  resolveRuntime: () => Promise<CalendarInterpretationRuntime | undefined>
  /** 业务给的总超时：解读是一段两三句的正文，不是长篇；由装配点一处决定。 */
  timeoutMs: number
  /** 回执行；不接就只留日志（测试与演示装配可以不接）。 */
  io?: CalendarInterpretationIoStore
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
  now?: () => number
}>): CalendarInterpretationInvoke {
  const now = deps.now ?? (() => Date.now())
  const emit = (level: 'info' | 'warn', event: string, fields: Record<string, unknown>): void => {
    if (deps.log === undefined) console.log(JSON.stringify({ marker: event, ...fields }))
    else deps.log(level, event, fields)
  }
  return async (request) => {
    const startedAt = now()
    const identity = request.identity
    const trace = (
      botId: string | undefined, errorCode?: StructuredModelInvocationErrorCode, sessionId?: string
    ) => ({
      taskId: request.taskId,
      providerId: calendarInterpretationProviderId,
      ...(botId === undefined ? {} : { modelId: botId }),
      ...(sessionId === undefined ? {} : { sessionId }),
      durationMs: now() - startedAt,
      ...(errorCode === undefined ? {} : { errorCode })
    })
    const failure = (
      errorCode: StructuredModelInvocationErrorCode, detailCode: string, botId?: string, sessionId?: string
    ): CalendarInterpretationInvokeResult => ({
      ok: false, errorCode, failureDetailCode: detailCode, trace: trace(botId, errorCode, sessionId)
    })

    const runtime = await deps.resolveRuntime().catch(() => undefined)
    if (runtime === undefined) {
      emit('warn', 'MI_CALENDAR_INTERPRETATION_DSH_UNAVAILABLE', {
        eventKey: identity.eventKey, dataKey: identity.dataKey, locale: identity.locale,
        detailCode: calendarInterpretationFailureCodes.runtimeUnavailable
      })
      return failure('model-not-ready', calendarInterpretationFailureCodes.runtimeUnavailable)
    }

    const taskRunId = `calendar-interpretation:${identity.eventKey}:${identity.dataKey}:${identity.locale}:${identity.generation}:${startedAt}:${++interpretationTaskSequence}`
    try {
      /**
       * 整段解读任务按 bot 进进程级车道（用户 2026-12-25）：换段、回执与模型调用都在锁内，
       * 与 ask_bot / 频道应答 / wakeBot / 分析作者共用同一把锁；同一 bot 正在被别的入口叫起时，
       * 这一单等它整段结束再换段，不落旧 part、不撞 busy 降级。
       */
      return await runInBotLane({
        botId: runtime.botId,
        workKey: taskRunId,
        log: (event, fields) => emit('info', event, {
          surface: 'calendar-interpretation', taskId: request.taskId, ...fields
        })
      }, async () => {
        /**
         * 每个解读任务开始前先开一段干净 part（走平台统一实现）：一次解读就是一个任务，没有多问链；
         * 同 bot 忙时排队等当前轮结束；换段失败不落旧 part、这一条具名失败（用户 2026-12-25）；
         * 环境变量 `MACROBAY_FRESH_PART_BEFORE_TASK` / 旧新闻开关显式关闭时整体回滚，不换段。
         * 成功时把新 sessionId 带进这次 invoke，明确落在新 part 上，不靠服务端猜。
         */
        const fresh = await startFreshPartBeforeTask({
          port: runtime.port,
          botId: runtime.botId,
          runId: taskRunId,
          roleId: eventWatchActorDeclaration.actorKey,
          log: (level, _event, fields) => emit(level, 'MI_DSH_FRESH_PART', {
            surface: 'calendar-interpretation', taskId: request.taskId, ...fields
          })
        })
        if (fresh.state === 'failed') {
          // 换段失败不落旧 part（用户 2026-12-25）：这条解读具名失败，不挤进上一单的段。
          emit('warn', 'MI_CALENDAR_INTERPRETATION_DSH_FAILED', {
            eventKey: identity.eventKey, botId: runtime.botId,
            detailCode: calendarInterpretationFailureCodes.freshPartFailed,
            ...(fresh.code === undefined ? {} : { code: fresh.code })
          })
          return failure('provider-error', calendarInterpretationFailureCodes.freshPartFailed, runtime.botId)
        }
        const freshSessionId = fresh.sessionId

        const text = request.messages.map((message) => message.content).join('\n\n')
        // 先落题面：这一行证明「发出去过」，不是事后按结果补写的。
        const row = deps.io?.begin({
          eventKey: identity.eventKey, dataKey: identity.dataKey, locale: identity.locale,
          generation: identity.generation, botId: runtime.botId, providerId: calendarInterpretationProviderId,
          timeoutMs: deps.timeoutMs, prompt: { taskId: request.taskId, idempotencyKey: idempotencyKeyOf(identity), text },
          atMs: startedAt
        })

        let result
        try {
          result = await runtime.port.invoke({
            botId: runtime.botId,
            ...(freshSessionId === undefined ? {} : { sessionId: freshSessionId }),
            idempotencyKey: idempotencyKeyOf(identity),
            text,
            timeoutMs: deps.timeoutMs
          })
        } catch (error) {
          if (row !== undefined) {
            deps.io?.complete({ id: row.id, status: 'failed', failureDetailCode: calendarInterpretationFailureCodes.invokeFailed })
          }
          emit('warn', 'MI_CALENDAR_INTERPRETATION_DSH_FAILED', {
            eventKey: identity.eventKey, botId: runtime.botId,
            detailCode: calendarInterpretationFailureCodes.invokeFailed,
            reason: error instanceof Error ? error.message : 'threw'
          })
          return failure('provider-error', calendarInterpretationFailureCodes.invokeFailed, runtime.botId, freshSessionId)
        }

        if (result.outcome.state !== 'completed') {
          const mapped = failureOf(result.outcome)
          if (row !== undefined) {
            deps.io?.complete({ id: row.id, status: 'failed', failureDetailCode: mapped.detailCode })
          }
          emit('warn', 'MI_CALENDAR_INTERPRETATION_DSH_FAILED', {
            eventKey: identity.eventKey, botId: runtime.botId, runId: result.runId,
            state: result.outcome.state, detailCode: mapped.detailCode,
            ...(result.outcome.state === 'failed' && result.outcome.detail !== undefined
              ? { detail: result.outcome.detail } : {})
          })
          return failure(mapped.errorCode, mapped.detailCode, runtime.botId, freshSessionId)
        }

        let output: Readonly<{ text: string }>
        try {
          output = request.parse(result.outcome.text)
        } catch {
          if (row !== undefined) {
            deps.io?.complete({ id: row.id, status: 'failed', failureDetailCode: calendarInterpretationFailureCodes.outputUnparsable })
          }
          return failure('invalid-json', calendarInterpretationFailureCodes.outputUnparsable, runtime.botId, freshSessionId)
        }
        if (row !== undefined) {
          // 成功不留原文：正文已经在解读表里，这里只回答「谁在哪一刻调了几次」。
          deps.io?.complete({
            id: row.id, status: 'answered',
            output: { text: output.text.slice(0, 2_000) }, retainBodies: false
          })
        }
        return {
          ok: true, output, providerId: calendarInterpretationProviderId, modelId: runtime.botId,
          trace: trace(runtime.botId, undefined, freshSessionId)
        }
      })
    } catch (error) {
      emit('warn', 'MI_CALENDAR_INTERPRETATION_DSH_FAILED', {
        eventKey: identity.eventKey, botId: runtime.botId,
        detailCode: calendarInterpretationFailureCodes.invokeFailed,
        reason: error instanceof Error ? error.message : 'threw'
      })
      return failure('provider-error', calendarInterpretationFailureCodes.invokeFailed, runtime.botId)
    }
  }
}

/**
 * 幂等键（业务身份，不是每次随机的）：同一份数据、同一种语言、同一版重放都命中同一个 key，
 * DSH 侧重放返回原来那一跑——不重复计费、不重复落一行。
 */
export function idempotencyKeyOf(identity: CalendarInterpretationCallIdentity): string {
  return `calendar-interpretation:${identity.eventKey}:${identity.dataKey}:${identity.locale}:${identity.generation}`
}

/** 端口四态 → 读者面失败档 + 给排查的具名明细。表外的码一律 `provider-error`，不猜。 */
export function failureOf(outcome: InvocationOutcome): Readonly<{
  errorCode: StructuredModelInvocationErrorCode; detailCode: string
}> {
  switch (outcome.state) {
    case 'timeout': return { errorCode: 'timeout', detailCode: outcome.code }
    case 'unavailable': return { errorCode: 'model-not-ready', detailCode: outcome.code }
    case 'running':
    case 'waiting-human':
      return { errorCode: 'timeout', detailCode: calendarInterpretationFailureCodes.stillRunning }
    case 'completed':
      // 调用方只在非 completed 时进来；真进来了就按失败说清楚，不当成功。
      return { errorCode: 'provider-error', detailCode: 'dsh-unexpected-completed' }
    default: break
  }
  // failed：先看 DSH 自己的码——太早的三个（没跑起来）不是读者该「等一会儿再点」以外的意思。
  const code = outcome.code
  if (code === 'dsh-not-ready' || code === 'dsh-run-not-started') return { errorCode: 'model-not-ready', detailCode: code }
  if (code === 'dsh-send-timeout' || code === 'dsh-read-timeout' || code === 'dsh-queue-timeout') {
    return { errorCode: 'timeout', detailCode: code }
  }
  if (code === 'dsh-model-quota') return { errorCode: 'rate-limited', detailCode: code }
  return { errorCode: 'provider-error', detailCode: code }
}
