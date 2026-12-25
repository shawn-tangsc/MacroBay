import type { DshFreshPartOutcome } from './dshInvocationPort'
import { freshPartBeforeRunEnabled } from './dshFreshPartExperiment'
import {
  claimFreshPartForRun,
  freshPartSessionOf,
  rememberFreshPartSession,
  type FreshPartClaim
} from './dshNewsRunContext'
import { isContextPreservingIdentity } from '@platform/ai/agent/roles/contextRoles'

/**
 * 任务开始前换一段干净 part 的唯一平台实现（用户 2026-12-24 定：所有智能体任务都这样，没有特例；
 * 2026-12-25 明确：**只有「call 单个智能体、复用长期会话」的入口**走这里；每次新群/新会话的任务
 * 自带宽新会话，不调用这里、不发 `new-part`）。
 *
 * 四条口径：
 * - 同一个 runId 只换一次：多问链的 q1…qN、自审、修复轮共用这一段；
 * - 忙就排队等：端口按同一 bot 串行、宿主报忙时重试到当前轮结束，不拿旧 part 糊弄新任务（用户 2026-12-25）；
 * - 换段失败不落旧段：结果显式分 `started / skipped / failed`，failed 的调用方必须具名失败，
 *   不再拿 `undefined` 当「照常发到旧段」；要回到旧行为只有显式回滚开关；
 * - 具名日志：成功/跳过/失败都记一行 `MI_DSH_FRESH_PART`。
 */
export type FreshPartTaskLog = (level: 'info' | 'warn', event: string, fields: Record<string, unknown>) => void

export type FreshPartPort = Readonly<{
  startFreshPart?: (input: Readonly<{ botId: string; signal?: AbortSignal }>) => Promise<DshFreshPartOutcome>
}>

export type FreshPartTaskResult = Readonly<{
  claim: FreshPartClaim | 'skip-role'
  /**
   * started = 拿到新段；skipped = 按口径不换段（固定角色 / 回滚开关）；
   * failed = 要求换段但没换成 —— **这一单不得落旧 part**（用户 2026-12-25：忙就排队等，
   * 不退回旧段），调用方必须具名失败，不能拿 undefined sessionId 当「照常发」。
   */
  state: 'started' | 'skipped' | 'failed'
  /** skipped / failed 的具名原因码。 */
  code?: string
  /** 换段成功时的新 sessionId（后续第一问要显式发到它）；失败/跳过时缺席。 */
  sessionId?: string
}>

export async function startFreshPartBeforeTask(input: Readonly<{
  port: FreshPartPort | undefined
  botId: string
  runId: string
  /** 固定角色身份（chief / channel-bot 不换段）；拿不到 roleId 时由入口传 botName。 */
  roleId?: string
  botName?: string
  log?: FreshPartTaskLog
  signal?: AbortSignal
}>): Promise<FreshPartTaskResult> {
  if (isContextPreservingIdentity({
    ...(input.roleId === undefined ? {} : { roleId: input.roleId }),
    ...(input.botName === undefined ? {} : { botName: input.botName })
  })) {
    input.log?.('info', 'MI_DSH_FRESH_PART', {
      runId: input.runId,
      botId: input.botId,
      state: 'skipped',
      code: 'context-preserving-role'
    })
    return { claim: 'skip-role', state: 'skipped', code: 'context-preserving-role' }
  }
  // 回滚开关对所有入口一视同仁（用户 2026-12-24/25：环境变量只作整体回滚）。
  if (!freshPartBeforeRunEnabled(globalThis.process.env)) return { claim: 'skip-disabled', state: 'skipped', code: 'disabled' }
  const claim = claimFreshPartForRun(input.runId, input.botId)
  if (claim === 'skip-active') {
    input.log?.('info', 'MI_DSH_FRESH_PART', {
      runId: input.runId,
      botId: input.botId,
      state: 'not-started',
      code: 'another-analysis-active'
    })
    // 另一条 run 正占着这只 bot 的会话：不抢它的段，也不把本单塞进它正在用的段 → 具名失败。
    return { claim, state: 'failed', code: 'another-analysis-active' }
  }
  if (claim === 'skip-claimed') {
    const sessionId = freshPartSessionOf(input.runId, input.botId)
    return sessionId === undefined
      ? { claim, state: 'failed', code: 'fresh-part-not-started' }
      : { claim, state: 'started', sessionId }
  }
  const start = input.port?.startFreshPart
  // 端口没有换段能力：按「没换成」处理，不悄悄退回旧 part。
  if (typeof start !== 'function') return { claim, state: 'failed', code: 'fresh-part-unsupported' }
  try {
    const outcome = await start.call(input.port, {
      botId: input.botId,
      ...(input.signal === undefined ? {} : { signal: input.signal })
    })
    input.log?.('info', 'MI_DSH_FRESH_PART', {
      runId: input.runId,
      botId: input.botId,
      state: outcome.state,
      ...(outcome.state === 'started'
        ? { sessionId: outcome.sessionId }
        : { code: outcome.code, ...(outcome.detail === undefined ? {} : { detail: outcome.detail }) })
    })
    if (outcome.state !== 'started') return { claim, state: 'failed', code: outcome.code }
    rememberFreshPartSession(input.runId, input.botId, outcome.sessionId)
    return { claim, state: 'started', sessionId: outcome.sessionId }
  } catch (error) {
    input.log?.('warn', 'MI_DSH_FRESH_PART', {
      runId: input.runId,
      botId: input.botId,
      state: 'not-started',
      code: 'fresh-part-threw',
      detail: error instanceof Error ? error.message : String(error)
    })
    return { claim, state: 'failed', code: 'fresh-part-threw' }
  }
}

/** `new-part` 的原始响应：只有 `post(endpoint, payload)` 的入口（兜底补投）用它，同一口径。 */
export type FreshPartPost = (endpoint: string, payload: Record<string, unknown>) => Promise<Response | null>

/**
 * 只有 poster 没有 port 的入口（派活结果兜底补投）走这里：与 `startFreshPartBeforeTask` 同一份
 * 口径（默认换段、回滚开关、失败只记具名日志不阻塞），成功返回新段 sessionId，失败返回 undefined。
 * 不做 runId claim：调用方每次都换一次（每次补投是一次独立任务）。
 */
export async function startFreshPartViaPoster(input: Readonly<{
  post: FreshPartPost
  botId: string
  runId: string
  roleId?: string
  botName?: string
  log?: FreshPartTaskLog
}>): Promise<string | undefined> {
  const outcome = await startFreshPartViaPosterResult(input)
  return outcome.state === 'started' ? outcome.sessionId : undefined
}

/** poster 换段的结构化结果：`busy` 让调用方排队等轮次结束再换，不退回旧 part。 */
export type FreshPartPosterOutcome =
  | Readonly<{ state: 'started'; sessionId: string }>
  | Readonly<{ state: 'skipped'; code: 'context-preserving-role' | 'disabled' }>
  | Readonly<{ state: 'not-started'; code: string; busy?: true }>

/** ds-bot `recoverNewPart` 撞上忙碌/切换中的原话（`parts.js`）：这些不是「换段不支持」，是「排队等」。 */
const FRESH_PART_BUSY_TEXT = Object.freeze([
  'Wait for the current turn to finish before starting a new part',
  'This conversation is already moving to a new part',
  'Could not start a new part right now'
])

const busyNewPartOf = (body: Readonly<{ error?: { message?: unknown } } | null> | undefined): boolean => {
  const message = typeof body?.error?.message === 'string' ? body.error.message : ''
  return FRESH_PART_BUSY_TEXT.some((text) => message.includes(text))
}

export async function startFreshPartViaPosterResult(input: Readonly<{
  post: FreshPartPost
  botId: string
  runId: string
  roleId?: string
  botName?: string
  log?: FreshPartTaskLog
}>): Promise<FreshPartPosterOutcome> {
  if (isContextPreservingIdentity({
    ...(input.roleId === undefined ? {} : { roleId: input.roleId }),
    ...(input.botName === undefined ? {} : { botName: input.botName })
  })) {
    input.log?.('info', 'MI_DSH_FRESH_PART', {
      runId: input.runId, botId: input.botId, state: 'skipped', code: 'context-preserving-role'
    })
    return { state: 'skipped', code: 'context-preserving-role' }
  }
  if (!freshPartBeforeRunEnabled(globalThis.process.env)) return { state: 'skipped', code: 'disabled' }
  try {
    const response = await input.post('new-part', { botId: input.botId, manual: true, clean: true })
    if (response === null) {
      input.log?.('info', 'MI_DSH_FRESH_PART', {
        runId: input.runId, botId: input.botId, state: 'not-started', code: 'new-part-unreachable'
      })
      return { state: 'not-started', code: 'new-part-unreachable' }
    }
    const body = await response.json().catch(() => null) as
      | {
        ok?: unknown
        sessionId?: unknown
        value?: { sessionId?: unknown }
        code?: unknown
        error?: { code?: unknown; message?: unknown }
      }
      | null
    if (busyNewPartOf(body)) {
      input.log?.('info', 'MI_DSH_FRESH_PART', {
        runId: input.runId, botId: input.botId, state: 'not-started', code: 'new-part-busy'
      })
      return { state: 'not-started', code: 'new-part-busy', busy: true }
    }
    if (!response.ok) {
      input.log?.('info', 'MI_DSH_FRESH_PART', {
        runId: input.runId, botId: input.botId, state: 'not-started', code: `new-part-http-${response.status}`
      })
      return { state: 'not-started', code: `new-part-http-${response.status}` }
    }
    if (body?.ok === false) {
      const code = typeof body.error?.code === 'string' ? body.error.code : (typeof body.code === 'string' ? body.code : 'bot/refused')
      input.log?.('info', 'MI_DSH_FRESH_PART', {
        runId: input.runId, botId: input.botId, state: 'not-started', code: `new-part-refused:${code}`
      })
      return { state: 'not-started', code: `new-part-refused:${code}` }
    }
    const sessionId = typeof body?.sessionId === 'string' && body.sessionId !== ''
      ? body.sessionId
      : typeof body?.value?.sessionId === 'string' && body.value.sessionId !== ''
        ? body.value.sessionId
        : undefined
    if (sessionId === undefined) {
      input.log?.('info', 'MI_DSH_FRESH_PART', {
        runId: input.runId, botId: input.botId, state: 'not-started', code: 'new-part-invalid'
      })
      return { state: 'not-started', code: 'new-part-invalid' }
    }
    input.log?.('info', 'MI_DSH_FRESH_PART', {
      runId: input.runId, botId: input.botId, state: 'started', sessionId
    })
    return { state: 'started', sessionId }
  } catch (error) {
    input.log?.('warn', 'MI_DSH_FRESH_PART', {
      runId: input.runId, botId: input.botId, state: 'not-started', code: 'fresh-part-threw',
      detail: error instanceof Error ? error.message : String(error)
    })
    return { state: 'not-started', code: 'fresh-part-threw' }
  }
}

/** 频道应答入口换段的具名结果：与 poster 同形，`busy` 让调用方排队等轮次结束再换。 */
export type FreshPartHttpOutcome =
  | Readonly<{ state: 'started'; sessionId: string }>
  | Readonly<{ state: 'skipped'; code: 'context-preserving-role' | 'disabled' }>
  | Readonly<{ state: 'not-started'; code: string; busy?: true }>

/**
 * 频道应答入口（只有 fetch + base/cookie，没有 port）换一次干净 part：
 * 成功/跳过/失败都返回具名结构；`busy` 由 `startFreshPartViaHttpWaiting` 排队等。
 */
export async function startFreshPartViaHttp(input: Readonly<{
  base: string
  cookie: string | null
  botId: string
  botName?: string
  fetchImpl: typeof fetch
  log?: (event: string, fields: Record<string, unknown>) => void
}>): Promise<FreshPartHttpOutcome> {
  if (isContextPreservingIdentity({
    ...(input.botName === undefined ? {} : { botName: input.botName })
  })) {
    input.log?.('dsh.channel-bridge.fresh-part', {
      botId: input.botId, state: 'skipped', code: 'context-preserving-role'
    })
    return { state: 'skipped', code: 'context-preserving-role' }
  }
  if (!freshPartBeforeRunEnabled(globalThis.process.env)) return { state: 'skipped', code: 'disabled' }
  try {
    const response = await input.fetchImpl(`${input.base}/api/bot`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(input.cookie === null ? {} : { cookie: input.cookie }) },
      body: JSON.stringify({ endpoint: 'new-part', payload: { botId: input.botId, manual: true, clean: true } }),
      signal: AbortSignal.timeout(2_000)
    })
    const body = await response.json().catch(() => null) as
      | { ok?: unknown; sessionId?: unknown; value?: { sessionId?: unknown }; code?: unknown; error?: { code?: unknown; message?: unknown } }
      | null
    if (busyNewPartOf(body)) {
      input.log?.('dsh.channel-bridge.fresh-part', {
        botId: input.botId, state: 'not-started', code: 'new-part-busy'
      })
      return { state: 'not-started', code: 'new-part-busy', busy: true }
    }
    if (!response.ok) {
      input.log?.('dsh.channel-bridge.fresh-part', {
        botId: input.botId, state: 'not-started', code: `new-part-http-${response.status}`
      })
      return { state: 'not-started', code: `new-part-http-${response.status}` }
    }
    if (body?.ok === false) {
      const code = typeof body.error?.code === 'string' ? body.error.code : (typeof body.code === 'string' ? body.code : 'bot/refused')
      input.log?.('dsh.channel-bridge.fresh-part', {
        botId: input.botId, state: 'not-started', code: `new-part-refused:${code}`
      })
      return { state: 'not-started', code: `new-part-refused:${code}` }
    }
    const sessionId = typeof body?.sessionId === 'string' && body.sessionId !== ''
      ? body.sessionId
      : typeof body?.value?.sessionId === 'string' && body.value.sessionId !== ''
        ? body.value.sessionId
        : undefined
    if (sessionId === undefined) {
      input.log?.('dsh.channel-bridge.fresh-part', {
        botId: input.botId, state: 'not-started', code: 'new-part-invalid'
      })
      return { state: 'not-started', code: 'new-part-invalid' }
    }
    input.log?.('dsh.channel-bridge.fresh-part', { botId: input.botId, state: 'started', sessionId })
    return { state: 'started', sessionId }
  } catch (error) {
    input.log?.('dsh.channel-bridge.fresh-part', {
      botId: input.botId, state: 'not-started', code: 'fresh-part-threw',
      detail: error instanceof Error ? error.message : String(error)
    })
    return { state: 'not-started', code: 'fresh-part-threw' }
  }
}

/**
 * 频道应答用：`new-part` 撞上宿主当前轮未结束（busy）就在同一任务里等它结束再试，
 * 到等待上限仍未换成 → 返回 not-started（调用方具名失败、**不向旧 part 发 send**，用户 2026-12-25）。
 * 时间上限与尝试次数上限都看：注入的 `now` 不走时（用例）也不会死循环。
 */
export async function startFreshPartViaHttpWaiting(input: Readonly<{
  base: string
  cookie: string | null
  botId: string
  botName?: string
  fetchImpl: typeof fetch
  log?: (event: string, fields: Record<string, unknown>) => void
  busyWaitMs?: number
  pollMs?: number
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}>): Promise<FreshPartHttpOutcome> {
  const now = input.now ?? (() => Date.now())
  const sleep = input.sleep ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) }))
  const pollMs = input.pollMs ?? 1_000
  const waitMs = input.busyWaitMs ?? 15 * 60_000
  const deadline = now() + waitMs
  const maxAttempts = Math.max(1, Math.ceil(waitMs / pollMs))
  for (let attempt = 1; ; attempt += 1) {
    const outcome = await startFreshPartViaHttp(input)
    if (outcome.state !== 'not-started' || outcome.busy !== true) return outcome
    if (attempt >= maxAttempts || now() >= deadline) return outcome
    if (attempt === 1) {
      input.log?.('dsh.channel-bridge.fresh-part', {
        botId: input.botId, state: 'not-started', code: 'new-part-busy-wait', waitMs, pollMs
      })
    }
    await sleep(pollMs)
  }
}
