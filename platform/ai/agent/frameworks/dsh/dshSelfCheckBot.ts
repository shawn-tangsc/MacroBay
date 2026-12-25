/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * DSH 端口自检的「发到哪」与「多久发一次」（用户 2026-12-07：一串「在吗」烦到了他）。
 *
 * ## 两条要害（不只是吵）
 *
 * 1. **污染用户的聊天**：探针原来发进 `zodiac-rabbit`——那是用户平时和卯兔的对话。
 * 2. **它在给上下文加料**：这些消息落进同一段会话，而我们正在治「串味」——一边嫌上下文脏，
 *    一边往里倒。
 *
 * ## 做法
 *
 * ```
 * 专用 bot   名字固定「自检·系统」，按名字幂等查找/创建；探针只发进它，绝不进用户正在用的 bot。
 * 每天一次   同一自然日最多一次（跨进程持久）；今天已经探过就直接跳过，只落一行 skipped 日志。
 * ```
 *
 * 不删消息：DSH 没有删消息的接口，所以「发进用户会话再删」这条路不存在——只能换收件人。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { startFreshPartBeforeTask, type FreshPartPort } from './dshFreshPartBeforeTask'

export const SELF_CHECK_BOT_NAME = '自检·系统'

type BotRow = { id?: unknown; name?: unknown; hidden?: unknown }

/** 从 bot 存档里按名字读一只（本机文件，不经过网络）：id 与侧栏隐藏位。 */
export function readBotByName(dshHome: string, name: string): { id: string; hidden: boolean } | undefined {
  try {
    const parsed = JSON.parse(readFileSync(join(dshHome, 'bot', 'state.json'), 'utf8')) as { bots?: Record<string, BotRow> }
    for (const bot of Object.values(parsed.bots ?? {})) {
      if (bot.name === name && typeof bot.id === 'string') return { id: bot.id, hidden: bot.hidden === true }
    }
    return undefined
  } catch {
    return undefined
  }
}

/** 从 bot 存档里按名字找 id（本机文件，不经过网络）。 */
export function findBotIdByName(dshHome: string, name: string): string | undefined {
  return readBotByName(dshHome, name)?.id
}

export type HideSelfCheckBotResult = {
  /** 存档里有没有这一只。没有就不发任何请求（它会在第一次自检时被建出来）。 */
  found: boolean
  /** 这次是不是真的改了（已经藏着就不改）。 */
  changed: boolean
  failure?: string
}

/**
 * 把「自检·系统」在侧栏里藏起来（用户 2026-12-13：它只服务探针，不该出现在角色列表里）。
 *
 * 用 DSH 自己的侧栏标记 `set-flags { id, hidden: true }`——与用户手动「隐藏」同一个字段，
 * 不是我们自己发明的屏蔽；藏着之后它照常能被探针投递（隐藏只影响侧栏）。
 */
export async function hideSelfCheckBot(input: {
  dshHome: string
  post: (endpoint: string, payload: Record<string, unknown>) => Promise<Response | null>
}): Promise<HideSelfCheckBotResult> {
  const bot = readBotByName(input.dshHome, SELF_CHECK_BOT_NAME)
  if (bot === undefined) return { found: false, changed: false }
  if (bot.hidden) return { found: true, changed: false }
  const response = await input.post('set-flags', { id: bot.id, hidden: true })
  if (response === null) return { found: true, changed: false, failure: 'no response' }
  if (response.status !== 200) return { found: true, changed: false, failure: `status ${response.status}` }
  return { found: true, changed: true }
}

/** 同一天最多探一次（跨进程）。返回 false = 今天已经探过。 */
export function shouldRunSelfCheckToday(input: { root: string; now?: () => number }): boolean {
  const now = input.now ?? (() => Date.now())
  const day = new Date(now()).toISOString().slice(0, 10)
  const path = join(input.root, 'selfcheck-day.json')
  try {
    if (existsSync(path)) {
      const parsed = JSON.parse(readFileSync(path, 'utf8')) as { day?: unknown }
      if (parsed.day === day) return false
    }
  } catch {
    // 读坏了就当没探过（宁可多探一次，也不要永久不探）
  }
  try {
    mkdirSync(input.root, { recursive: true })
    writeFileSync(path, JSON.stringify({ day }, null, 2), 'utf8')
  } catch {
    return true
  }
  return true
}

export type EnsureSelfCheckBotResult =
  | { ok: true; botId: string; created: boolean }
  | { ok: false; detail: string }

/**
 * 确保「自检·系统」这只 bot 存在（按名字幂等）。
 *
 * `post` 由调用方给（与花名册同一套 `POST /api/bot` 信封）；这里只发 create-bot。
 */
export async function ensureSelfCheckBot(input: {
  dshHome: string
  post: (endpoint: string, payload: Record<string, unknown>) => Promise<Response | null>
  model?: string
}): Promise<EnsureSelfCheckBotResult> {
  const existing = findBotIdByName(input.dshHome, SELF_CHECK_BOT_NAME)
  if (existing !== undefined) return { ok: true, botId: existing, created: false }

  const response = await input.post('create-bot', {
    name: SELF_CHECK_BOT_NAME,
    role: '系统自检（勿删）',
    color: 'gray',
    avatar: { shape: 'gumdrop' },
    ...(input.model === undefined ? {} : { model: input.model }),
    // 它只回答一个字，不做任何事——别给它任务、别给它上下文之外的期待。
    instructions: '你是系统自检用的 bot。收到任何消息只回「在」，不要执行任何操作、不要读写文件。'
  })
  if (response === null) return { ok: false, detail: 'no response' }
  if (response.status !== 200) return { ok: false, detail: `status ${response.status}` }
  const body = (await response.json().catch(() => ({}))) as { ok?: unknown; value?: { id?: unknown }; error?: { message?: unknown } }
  if (body.ok !== true) {
    return { ok: false, detail: typeof body.error?.message === 'string' ? body.error.message : 'create-bot refused' }
  }
  const botId = typeof body.value?.id === 'string' ? body.value.id : ''
  if (botId === '') return { ok: false, detail: 'create-bot returned no id' }
  // 新那一只立刻藏起来（用户 2026-12-13）：默认就不占侧栏一行。藏不上不影响探针，也不报错。
  await input.post('set-flags', { id: botId, hidden: true }).catch(() => null)
  return { ok: true, botId, created: true }
}

/**
 * 一天一次的自检点火：日闸 → 确保专用 bot → 用**那只 bot**跑探针 → 落一行 marker 日志。
 * 放在这个模块里而不是组合根：组合根是受保护接缝，接线不能在那里长。
 */
export async function runDailySelfCheck(input: {
  root: string
  dshHome: string
  startProcess: () => Promise<{ status: string; url?: string }>
  fetchImpl: typeof fetch
  createPort: () => { invoke: (payload: {
    botId: string
    idempotencyKey: string
    text: string
    timeoutMs: number
    waitSeconds: number
  }) => Promise<{ outcome: { state: string; text?: string; code?: string }; mode?: 'terminal' | 'queued'; fieldNames?: readonly string[]; runId?: string }>;
    /** 自检也是智能体任务：第一问前换干净 part（用户 2026-12-24）。不传＝按旧 part 探。 */
    startFreshPart?: FreshPartPort['startFreshPart'] }
  log: (level: 'info' | 'warn', event: string, fields?: Record<string, unknown>) => void
  now?: () => number
}): Promise<void> {
  if (!shouldRunSelfCheckToday({ root: input.root, ...(input.now === undefined ? {} : { now: input.now }) })) {
    input.log('info', 'dsh.selfcheck-skipped', { reason: 'already-today' })
    return
  }
  const state = await input.startProcess()
  if (state.status !== 'ready' || state.url === undefined) {
    input.log('warn', 'dsh.selfcheck-skipped', { reason: `process-${state.status}` })
    return
  }
  const origin = new URL(state.url).origin
  // 先握手让网络栈收下会话票据，再同源 POST（与花名册同一套信封）。
  await input.fetchImpl(state.url, { method: 'GET' }).catch(() => undefined)
  const post = async (endpoint: string, payload: Record<string, unknown>): Promise<Response | null> =>
    input.fetchImpl(`${origin}/api/bot`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ endpoint, payload })
    })
  const ensured = await ensureSelfCheckBot({ dshHome: input.dshHome, post })
  if (!ensured.ok) {
    input.log('warn', 'dsh.selfcheck-skipped', { reason: `selfcheck-bot: ${ensured.detail}` })
    return
  }
  if (ensured.created) input.log('info', 'dsh.selfcheck-bot-created', { botId: ensured.botId })
  const startedAt = input.now?.() ?? Date.now()
  const port = input.createPort()
  const fresh = await startFreshPartBeforeTask({
    port,
    botId: ensured.botId,
    runId: `dsh-port-selfcheck:${Math.floor(startedAt / 86_400_000)}`,
    log: (level, event, fields) => input.log(level, event, fields)
  })
  if (fresh.state === 'failed') {
    // 换段失败不落旧 part（用户 2026-12-25）：自检这一轮不打。
    input.log('warn', 'dsh-port-selfcheck', {
      ok: false, mode: 'not-started', fieldNames: [], runId: ensured.botId,
      errorCode: `fresh-part-failed:${fresh.code ?? 'unknown'}`
    })
    return
  }
  const invoked = await port.invoke({
    botId: ensured.botId,
    idempotencyKey: `dsh-port-selfcheck:${Math.floor(startedAt / 60_000)}`,
    text: '在吗？收到回一句「在」。',
    timeoutMs: 90_000,
    waitSeconds: 60
  })
  const ok = invoked.outcome.state === 'completed'
  input.log(ok ? 'info' : 'warn', 'dsh-port-selfcheck', {
    ok,
    mode: invoked.mode,
    fieldNames: invoked.fieldNames,
    runId: invoked.runId,
    ...(ok ? { textLength: invoked.outcome.text?.length ?? 0 } : { errorCode: invoked.outcome.code })
  })
}
