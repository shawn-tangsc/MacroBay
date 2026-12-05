/**
 * Owner: platform/desktop/main/dsh。
 *
 * **DSH 端口的启动自检**（用户 2026-12-05 22:0x：「啥意思？要我做吗？」→ 不要他做，让它自己验）。
 *
 * DSH ready 之后，用端口发一条**最小消息**（「在吗」级别，不是整份日报）走完整链路，
 * 把结果打成**一行结构化日志**（`marker=dsh-port-selfcheck`），字段固定：
 * `ok` / `mode`（terminal|queued）/ `fieldNames`（终态快照里出现的键名，**只有键名，不含值**）/
 * `errorCode`（失败时）/ `ms` / `textLength`（成功时只记长度，不把正文写进日志）。
 *
 * 三条硬约束：
 * 1. **失败不许影响启动**：`run()` 永不抛，失败只落日志；
 * 2. **只有系统级原因才升级**：`dsh-model-quota` / `dsh-unavailable` 按 `dshFailureNoticePolicy` 的
 *    系统级走一次（同日同码只一条，去重交给通知层）；其余按任务级，不另发；
 * 3. **日志不带 url/token/preview**：`fieldNames` 只取键名。
 */
import { dshSystemLevelFailureCodes } from './dshInvocationOutcome'
import type { DshInvocationPort } from './dshInvocationPort'

/** 端口/映射层给出的失败码（与 `dshInvocationOutcome` 的闭集一致）。 */
type DshFailureCode = 'dsh-model-quota' | 'dsh-unavailable' | 'dsh-run-timeout' | 'dsh-run-failed' | 'dsh-run-stopped' | 'dsh-empty-output' | 'dsh-output-truncated'

/** 从端口四态里挑出可通知的失败码。 */
function failureCodeOf(outcome: Awaited<ReturnType<DshInvocationPort['invoke']>>['outcome']): DshFailureCode | undefined {
  if (outcome.state === 'failed') return outcome.code
  if (outcome.state === 'timeout') return 'dsh-run-timeout'
  if (outcome.state === 'unavailable') return 'dsh-unavailable'
  return undefined
}

export type DshPortSelfCheckLog = Readonly<{
  level: 'info' | 'warn'
  /** 固定 marker，`app.log` 里 grep 这一行。 */
  marker: 'dsh-port-selfcheck'
  ok: boolean
  mode?: 'terminal' | 'queued'
  fieldNames?: readonly string[]
  /** 我们映射后的闭集码（读者/策略用）。 */
  errorCode?: string
  /** DSH 自己说的原话（排查用，**只有码与短说明**，不含 url/token）。 */
  runId?: string
  rawErrorCode?: string
  rawErrorMessage?: string
  waitSeconds?: number
  textLength?: number
  ms: number
}>

export type DshPortSelfCheckResult = Readonly<{
  log: DshPortSelfCheckLog
  /** 只有系统级原因才为真：调用方据此走「中心＋桌面＋手机」那条，且同日同码只一条。 */
  escalateSystemNotice: boolean
  failureCode?: DshFailureCode
}>

export function createDshPortSelfCheck(deps: Readonly<{
  port: DshInvocationPort
  /** 默认卯兔：日报链要跑的那一个。 */
  botId?: string
  /** 一句话级别，绝不在这里跑日报。 */
  text?: string
  timeoutMs?: number
  /**
   * 让服务端跑完再回（秒）。自检要的是「一跳能不能完成」，所以默认同步等待；
   * 落成异步再轮询只能验到「已经排队」，验不到「能跑完」。
   */
  waitSeconds?: number
  now?: () => number
}>): () => Promise<DshPortSelfCheckResult> {
  const now = deps.now ?? (() => Date.now())
  const waitSeconds = deps.waitSeconds ?? 60
  // **只跑一次**：onReady 真机上会被触发两次（日志里两条 status:ready），两个端口各自发一条
  // 会把前一条 run 停掉（真机两次都是 2 秒内 dsh-run-stopped，相隔 0.6 秒）。第二次直接返回第一次的结果。
  let once: Promise<DshPortSelfCheckResult> | undefined
  const runOnce = async (): Promise<DshPortSelfCheckResult> => {
    const startedAt = now()
    let result: DshPortSelfCheckResult
    try {
      const invoked = await deps.port.invoke({
        botId: deps.botId ?? 'zodiac-rabbit',
        idempotencyKey: `dsh-port-selfcheck:${Math.floor(startedAt / 60_000)}`,
        text: deps.text ?? '在吗？收到回一句「在」。',
        timeoutMs: deps.timeoutMs ?? 90_000,
        waitSeconds
      })
      const failureCode = failureCodeOf(invoked.outcome)
      const ms = now() - startedAt
      if (invoked.outcome.state === 'completed') {
        result = {
          log: { level: 'info', marker: 'dsh-port-selfcheck', ok: true, mode: invoked.mode, fieldNames: invoked.fieldNames, runId: invoked.runId, waitSeconds, textLength: invoked.outcome.text.length, ms },
          escalateSystemNotice: false
        }
      } else {
        result = {
          log: {
            level: 'warn', marker: 'dsh-port-selfcheck', ok: false, mode: invoked.mode, fieldNames: invoked.fieldNames,
            runId: invoked.runId, waitSeconds,
            ...(failureCode === undefined ? {} : { errorCode: failureCode }),
            ...rawErrorOf(invoked.outcome),
            ms
          },
          escalateSystemNotice: failureCode !== undefined && dshSystemLevelFailureCodes.includes(failureCode),
          ...(failureCode === undefined ? {} : { failureCode })
        }
      }
    } catch (error) {
      // 自检自己炸了也只是一行日志：启动不能被一条诊断拖住。
      result = {
        log: {
          level: 'warn', marker: 'dsh-port-selfcheck', ok: false, waitSeconds,
          errorCode: error instanceof Error ? error.name : 'selfcheck-threw', ms: now() - startedAt
        },
        escalateSystemNotice: false
      }
    }
    return result
  }
  return async () => {
    once ??= runOnce()
    return once
  }
}

/** 失败时把 DSH 自己说的码与说明带出来（`dshOutcomeOf` 已把它们收进 detail，这里拆开成字段）。 */
function rawErrorOf(outcome: Parameters<typeof failureCodeOf>[0]): Readonly<{ rawErrorCode?: string; rawErrorMessage?: string }> {
  if (outcome.state !== 'failed' || outcome.detail === undefined) return {}
  const separator = outcome.detail.indexOf(': ')
  if (separator < 0) return { rawErrorCode: outcome.detail }
  return { rawErrorCode: outcome.detail.slice(0, separator), rawErrorMessage: outcome.detail.slice(separator + 2) }
}
