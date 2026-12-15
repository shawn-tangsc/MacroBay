/**
 * Owner: platform/ai/agent/frameworks/dsh。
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
type DshFailureCode = 'dsh-bot-id-unresolved' | 'dsh-bot-not-found' | 'dsh-route-not-found' | 'dsh-handshake-headers-too-large' | 'dsh-endpoint-method' | 'dsh-model-quota' | 'dsh-unavailable' | 'dsh-unauthorized' | 'dsh-not-ready' | 'dsh-send-timeout' | 'dsh-read-timeout' | 'dsh-queue-timeout' | 'dsh-run-timeout' | 'dsh-run-not-started' | 'dsh-run-failed' | 'dsh-run-stopped' | 'dsh-empty-output' | 'dsh-output-truncated'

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
  port: Pick<DshInvocationPort, 'invoke'>
  /**
   * **角色键**（如 `zodiac-rabbit`）或真实 bot id。默认卯兔。
   *
   * 注意：ds-bot 里 **bot id 就是会话 id**（`session-...`），角色键直接当 bot id 发请求会 404
   * （真机 2026-12-05：用 `zodiac-rabbit` 去 POST，服务端认不出）。所以调用方要么传真实 id，
   * 要么给 `botLookup` 让这里解析；两者都没有就不发请求，落 `dsh-bot-id-unresolved`。
   */
  botId?: string
  /** 角色键 → 真实 bot id（roster map 优先，其次按名片名在现有 bot 里找）。 */
  botLookup?: (roleKey: string) => string | undefined | Promise<string | undefined>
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
  const runOnce = async (): Promise<DshPortSelfCheckResult> => {
    const startedAt = now()
    let result: DshPortSelfCheckResult
    try {
      const target = await resolveBotId()
      if (!target.ok) {
        // 解析不到就别发请求：拿角色键当 bot id 打过去只会换来 404，看不出真正原因。
        return {
          log: { level: 'warn', marker: 'dsh-port-selfcheck', ok: false, waitSeconds, errorCode: 'dsh-bot-id-unresolved', ms: now() - startedAt },
          escalateSystemNotice: false,
          failureCode: 'dsh-bot-id-unresolved'
        }
      }
      const invoked = await deps.port.invoke({
        botId: target.botId,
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
  const botKey = deps.botId ?? 'zodiac-rabbit'
  const lookup = deps.botLookup
  const resolveBotId = async (): Promise<{ ok: true; botId: string } | { ok: false }> => {
    // 没有解析器就**不发请求**：角色键不是 bot id（bot id 就是会话 id），直接打过去只会换来 404，
    // 那种 404 会把「我们没传对身份」伪装成「服务端找不到」。
    if (lookup === undefined) return { ok: false }
    const resolved = await Promise.resolve(lookup(botKey)).catch(() => undefined)
    return resolved === undefined ? { ok: false } : { ok: true, botId: resolved }
  }
  return async () => {
    // **模块级 once**：闸挂在实例上没用——onReady 每次触发都会新建一个自检实例（真机两条日志，
    // 相隔 0.6 秒，各起一条 run，后一条把前一条停掉）。按 bot 记住第一次的那一跳，之后复用结果。
    const known = selfChecks.get(botKey)
    if (known !== undefined) return known
    const started = runOnce()
    selfChecks.set(botKey, started)
    return started
  }
}

/** 进程级：同一个 bot 的自检只跑一次（实例可以有很多个）。 */
const selfChecks = new Map<string, Promise<DshPortSelfCheckResult>>()

/** 只给用例：清掉进程级记录，让同一份测试文件里的各条互不影响。 */
export function resetDshPortSelfCheckForTests(): void {
  selfChecks.clear()
}

/** 失败时把 DSH 自己说的码与说明带出来（`dshOutcomeOf` 已把它们收进 detail，这里拆开成字段）。 */
function rawErrorOf(outcome: Parameters<typeof failureCodeOf>[0]): Readonly<{ rawErrorCode?: string; rawErrorMessage?: string }> {
  if (outcome.state !== 'failed' || outcome.detail === undefined) return {}
  const separator = outcome.detail.indexOf(': ')
  if (separator < 0) return { rawErrorCode: outcome.detail }
  return { rawErrorCode: outcome.detail.slice(0, separator), rawErrorMessage: outcome.detail.slice(separator + 2) }
}
