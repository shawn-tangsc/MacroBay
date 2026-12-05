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
  errorCode?: string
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
  now?: () => number
}>): () => Promise<DshPortSelfCheckResult> {
  const now = deps.now ?? (() => Date.now())
  return async () => {
    const startedAt = now()
    let result: DshPortSelfCheckResult
    try {
      const invoked = await deps.port.invoke({
        botId: deps.botId ?? 'zodiac-rabbit',
        idempotencyKey: `dsh-port-selfcheck:${Math.floor(startedAt / 60_000)}`,
        text: deps.text ?? '在吗？收到回一句「在」。',
        timeoutMs: deps.timeoutMs ?? 90_000
      })
      const failureCode = failureCodeOf(invoked.outcome)
      const ms = now() - startedAt
      if (invoked.outcome.state === 'completed') {
        result = {
          log: { level: 'info', marker: 'dsh-port-selfcheck', ok: true, mode: invoked.mode, fieldNames: invoked.fieldNames, textLength: invoked.outcome.text.length, ms },
          escalateSystemNotice: false
        }
      } else {
        result = {
          log: { level: 'warn', marker: 'dsh-port-selfcheck', ok: false, mode: invoked.mode, fieldNames: invoked.fieldNames, ...(failureCode === undefined ? {} : { errorCode: failureCode }), ms },
          escalateSystemNotice: failureCode !== undefined && dshSystemLevelFailureCodes.includes(failureCode),
          ...(failureCode === undefined ? {} : { failureCode })
        }
      }
    } catch (error) {
      // 自检自己炸了也只是一行日志：启动不能被一条诊断拖住。
      result = {
        log: {
          level: 'warn', marker: 'dsh-port-selfcheck', ok: false,
          errorCode: error instanceof Error ? error.name : 'selfcheck-threw', ms: now() - startedAt
        },
        escalateSystemNotice: false
      }
    }
    return result
  }
}
