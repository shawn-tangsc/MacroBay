/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * **DSH 进程的访问口**（用户 2026-12-06 10:2x：日报生成卡在频道线那个装配文件上是所有权问题，不是真依赖）。
 *
 * 谁创建进程谁登记一次（`setDshProcessAccess`）；任何需要「让 DSH 干一件事」的消费者
 * （日报生成、自检、频道应答）只调 `ensureDshReady()` / `resolveDshBriefRuntime()`，
 * **完全不 import composition**，也不等某条线先提交。
 *
 * 三条边界：
 * 1. **按需启动**：`ensureDshReady()` 才去问 `start()`（它幂等：ready 直接返回、起中同一 promise）；
 *    不缓存地址（进程重启后端口会变）。
 * 2. **没登记就是没起来**：返回 `undefined`，消费方落 `dsh-unavailable`（系统级通知、同日同码一条），
 *    **不静默退回旧链路**。
 * 3. 进程归壳层所有：这里只读地址，不启动第二个进程、不写配置。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { createDshEnsureRunning, type DshEnsureOutcome, type DshProcessState } from './dshEnsureRunning'
import { createDshHttpTransport } from './dshHttpTransport'
import { createDshInvocationPort, type DshInvocationPort } from './dshInvocationPort'

export type DshProcessAccess = Readonly<{
  /** 幂等：ready 直接返回、起中返回同一个 promise。 */
  start: () => Promise<DshProcessState>
  /** `<userData>/agents/dsh/dsh-home`；用来按名字在 `bot/state.json` 里兜底解析 bot。 */
  dshHome?: string
  fetchImpl: typeof fetch
}>

let access: DshProcessAccess | undefined

/** 壳层创建进程后登记一次；传 undefined 清除（测试用）。 */
export function setDshProcessAccess(next: DshProcessAccess | undefined): void {
  access = next
  ensureRunning = undefined
}

export function dshProcessAccess(): DshProcessAccess | undefined {
  return access
}

let ensureRunning: ReturnType<typeof createDshEnsureRunning> | undefined

/**
 * 拿到「现在能不能用 DSH」的**三态**（冷启动窗口在这里等，等不到落 `not-ready`）。
 * 传输层用这个：`not-ready` 与 `unavailable` 的读者动作不同，不许在上层被压成一个布尔。
 */
export async function ensureDshEndpoint(): Promise<DshEnsureOutcome> {
  if (access === undefined) return { state: 'unavailable', reason: 'process-access-unset' }
  ensureRunning ??= createDshEnsureRunning({ start: access.start })
  return ensureRunning()
}

/** 只要地址的旧形态（没登记或起不来就是 undefined）：给不关心「还没起好」这一档的消费者。 */
export async function ensureDshReady(): Promise<string | undefined> {
  const outcome = await ensureDshEndpoint()
  return outcome.state === 'ready' ? outcome.url : undefined
}

/**
 * 角色键 → 真实 bot id。ds-bot 里 **bot id 就是会话 id**（`session-...`），角色键不是 id。
 *
 * 先查 `agents/dsh/dsbot-roster.json` 的映射，查不到再按名片名在 `dsh-home/bot/state.json` 里找。
 * 两处都没有就返回 undefined，调用方落 `dsh-bot-id-unresolved`（不许拿角色键当 id 发请求）。
 */
/**
 * 反向：给定真实 bot id（`session-…`），回答它是哪个角色键（`zodiac-rooster`）。
 *
 * 只按 roster 映射精确反查，**不按前缀猜**——猜错就是把别人的名字挂到这一版的账上。
 */
export function roleKeyOfDshBotId(botId: string): string | undefined {
  const home = access?.dshHome
  if (home === undefined || botId === '') return undefined
  const roster = readJson(join(home, '..', 'dsbot-roster.json'))
  const bots = (roster as { bots?: unknown } | undefined)?.bots
  if (bots === null || typeof bots !== 'object') return undefined
  for (const [roleKey, mapped] of Object.entries(bots as Record<string, unknown>)) {
    if (mapped === botId) return roleKey
  }
  return undefined
}

export function resolveDshBotId(roleKey: string): string | undefined {
  const home = access?.dshHome
  if (home === undefined) return undefined
  const roster = readJson(join(home, '..', 'dsbot-roster.json'))
  const bots = (roster as { bots?: unknown } | undefined)?.bots
  if (bots !== null && typeof bots === 'object') {
    const mapped = (bots as Record<string, unknown>)[roleKey]
    if (typeof mapped === 'string' && mapped !== '') return mapped
  }
  return undefined
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return undefined
  }
}

/**
 * 日报 runner 的运行时：`{ port, botId }`；DSH 起不来或 bot 解析不到 → undefined（→ `dsh-unavailable`）。
 *
 * 端口每次现建（传输层只知道「问 ensureDshReady 要地址」），所以进程重启换端口也能自己跟上。
 */
export async function resolveDshBriefRuntime(input: Readonly<{ botRoleKey: string; timeoutMs?: number }>): Promise<Readonly<{ port: DshInvocationPort; botId: string }> | undefined> {
  if (access === undefined) return undefined
  const botId = resolveDshBotId(input.botRoleKey)
  if (botId === undefined) return undefined
  const port = createDshInvocationPort({
    transport: createDshHttpTransport({ resolveEndpoint: ensureDshEndpoint, fetchImpl: access.fetchImpl })
  })
  return { port, botId }
}
