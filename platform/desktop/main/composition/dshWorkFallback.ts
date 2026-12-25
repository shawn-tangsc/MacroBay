import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { createDshBotPost } from '@platform/ai/agent/frameworks/dsh/dshDsBotPost'
import { readBotsForRoster } from '@platform/ai/agent/frameworks/dsh/dshDsBotRosterInputs'
import { readGeneratedDshRoles } from '@platform/ai/agent/frameworks/dsh/dshGeneratedRoles'
import { CHIEF_NAME } from '@platform/ai/agent/frameworks/dsh/dshDsBotRoster'
import {
  createWorkResultFallback,
  fallbackIdempotencyKey,
  isWorkResultFallbackEnabled,
  WORK_RESULT_FALLBACK_SCAN_MS,
  type WorkFallbackCandidate
} from '@platform/ai/agent/frameworks/dsh/dshWorkResultFallback'
import { startFreshPartViaPosterResult } from '@platform/ai/agent/frameworks/dsh/dshFreshPartBeforeTask'
import { dshProcessAccess, ensureDshReady } from '@platform/ai/agent/frameworks/dsh/dshProcessAccess'
import { getPlatformFetch } from '../../../network/platformFetch'
import { openSqliteDatabase } from '../../../storage/sqlite/openSqliteDatabase'

/**
 * 派活结果兜底的**装配**（2026-12-10）：开关、检测库、注入端口、幂等账本、巡检节奏。
 *
 * 判据与边界都在 `dshWorkResultFallback`（检测/注入/幂等）里；这里只做三件事：
 *  1. 从旁路配置算出 `coordination.sqlite` 路径，**只读**打开（库读不到就跳过本轮，不影响别的功能）；
 *  2. 把「交办人是谁」按**名字**解析成当前 bot id（不用 work 里存的旧会话 id）；
 *  3. 每 5 秒扫一次（Chief 定的巡检节奏），账本落盘所以重启也不会重复注入。
 *
 * 开关：`MACROBAY_WORK_RESULT_FALLBACK`，**默认 on**（显式写 `off` 才关）；只对戌狗（zodiac-dog）
 * 相关、且交办人是频道那只 bot（= 频道发起）的单子生效。
 * 库内容一律不进日志：日志只记 workId / callId / 目标 id / 长度 / 成败。
 */
export const WORK_RESULT_FALLBACK_ENV = 'MACROBAY_WORK_RESULT_FALLBACK'
const LEDGER_FILE = 'host-fallback-ledger.json'
const TARGET_ROLE_KEY = 'zodiac-dog'

export function startWorkResultFallback(input: {
  userDataPath: string
  log: (event: string, fields: Record<string, unknown>) => void
  env?: Readonly<Record<string, string | undefined>>
  intervalMs?: number
}): () => void {
  const env = input.env ?? globalThis.process.env
  const enabled = isWorkResultFallbackEnabled(env[WORK_RESULT_FALLBACK_ENV])
  if (!enabled) {
    // **关着也要留一行**（2026-12-10 真机：#W18/#W19 在房间里完成、没回到交办人，
    // 而日志里一行都没有——分不清「补投坏了」和「一开始就关着」）。启动时记一次，不重复。
    input.log('host-fallback-disabled', { reason: 'env-off', env: WORK_RESULT_FALLBACK_ENV })
    return () => undefined
  }

  const root = join(input.userDataPath, 'agents', 'dsh')
  const databasePath = join(root, 'dsh-home', 'bot', 'coordination.sqlite')
  const ledgerPath = join(root, LEDGER_FILE)
  const ledger = readLedger(ledgerPath)
  const targetName = readGeneratedDshRoles().find((role) => role.id === TARGET_ROLE_KEY)?.name

  const fallback = createWorkResultFallback({
    enabled: true,
    openDatabase: () => (existsSync(databasePath) ? (openSqliteDatabase(databasePath, { readOnly: true }) as never) : null),
    // 这是别人正在写的库：每轮关掉，别让它攒句柄。
    closeDatabase: (database) => {
      ;(database as unknown as { close: () => void }).close()
    },
    isTarget: (candidate) => {
      const home = dshProcessAccess()?.dshHome
      if (home === undefined || targetName === undefined) return false
      const bots = readBotsForRoster(home)
      const currentDog = bots.find((bot) => bot.name === targetName)?.id
      const currentChannelBot = bots.find((bot) => bot.name === CHIEF_NAME)?.id
      // 两个条件：目标是我们那只戌狗；交办人是频道那只 bot（= 「频道发起」的判据，
      // 不用 im_origin_json——我们的频道不走 ds-bot 的 IM 层，那一栏是空的）。
      return currentDog !== undefined
        && currentChannelBot !== undefined
        && candidate.calleeBotId === currentDog
        && candidate.callerBotId === currentChannelBot
    },
    resolveInjection: (candidate) => resolveWorkFallbackInjection(candidate, input.log),
    ledger: {
      has: (key) => ledger.keys.has(key),
      add: (key) => {
        ledger.keys.add(key)
        writeLedger(ledgerPath, ledger.keys)
      },
      // 文件在但读不懂 → 一条都不注入（否则「读不到」会被当成「没投过」全量重投）。
      readable: ledger.readable
    },
    log: input.log
  })

  let stopped = false
  const timer = setInterval(() => {
    if (stopped) return
    void fallback.scanOnce().catch((error: unknown) => {
      input.log('host-fallback-skipped', { reason: error instanceof Error ? error.message : String(error) })
    })
  }, input.intervalMs ?? WORK_RESULT_FALLBACK_SCAN_MS)
  timer.unref?.()

  return () => {
    stopped = true
    clearInterval(timer)
  }
}

/**
 * 交办人（祖师爷）当前的 bot id + 一条发给它的 `/api/bot send`。
 *
 * 交办人是小道童（chief，用户 2026-12-25：固定角色服务用户、保留连续上下文，不换段）；
 * 仍走统一入口 `startFreshPartViaPoster`，由它按角色身份跳过换段并留日志。
 */
export async function resolveWorkFallbackInjection(
  candidate: WorkFallbackCandidate,
  log?: (event: string, fields: Record<string, unknown>) => void
): Promise<{
  toBotId: string
  sessionId: string
  send: (text: string, requestId: string) => Promise<{ ok: true } | { ok: false; code: string }>
} | null> {
  const home = dshProcessAccess()?.dshHome
  if (home === undefined) return null
  const caller = readBotsForRoster(home).find((bot) => bot.name === CHIEF_NAME)?.id
  if (caller === undefined) return null
  const url = await ensureDshReady()
  if (url === undefined) return null
  const poster = await createDshBotPost({ url, fetchImpl: getPlatformFetch() })
  if (!poster.ok) return null
  const fresh = await startFreshPartViaPosterResult({
    post: poster.post,
    botId: caller,
    runId: fallbackIdempotencyKey(candidate),
    // 交办人是小道童（chief）：服务用户、需要连续上下文，按固定角色排除换段。
    botName: CHIEF_NAME,
    ...(log === undefined ? {} : { log: (_level, event, fields) => log(event, fields) })
  })
  // 换段失败不落旧 part（用户 2026-12-25）；固定角色/回滚关闭是 skipped，仍按原会话发。
  if (fresh.state === 'not-started') return null
  const sessionId = fresh.state === 'started' ? fresh.sessionId : caller
  return {
    toBotId: caller,
    sessionId,
    send: async (text, requestId) => {
      // 走旁路既有的唯一写入口（握手 + POST /api/bot），不另造通道。
      const response = await poster.post('send', {
        sessionId,
        text: `【系统补投】${candidateLabel(candidate)}\n${text}`,
        requestId
      })
      if (response === null) return { ok: false, code: 'send-unreachable' }
      return response.ok ? { ok: true } : { ok: false, code: `send-http-${response.status}` }
    }
  }
}

/** 日志与正文里的标签：只用已有事实（workId + 原因），不拼猜测。 */
function candidateLabel(candidate: WorkFallbackCandidate): string {
  return `#${candidate.workId} 的结果之前没有送到交办人（${candidate.reason}），现在补投一次；不需要再派活。`
}

/**
 * 读账本：三种状态必须分开——不存在（第一次跑，可以空集）/ 可读 / 存在但读不懂。
 * 「读不懂」当空集，就会把每一条都重投一遍，那是我们反复治过的那个病。
 */
function readLedger(path: string): { keys: Set<string>; readable: boolean } {
  if (!existsSync(path)) return { keys: new Set(), readable: true }
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { keys?: unknown }
    if (!Array.isArray(parsed.keys)) return { keys: new Set(), readable: false }
    return { keys: new Set(parsed.keys.filter((key): key is string => typeof key === 'string')), readable: true }
  } catch {
    return { keys: new Set(), readable: false }
  }
}

/** 原子写：先写临时文件再 rename，读回校验；写一半崩不会留下截断的 JSON。 */
function writeLedger(path: string, keys: ReadonlySet<string>): void {
  const temporary = `${path}.tmp`
  try {
    writeFileSync(temporary, JSON.stringify({ keys: [...keys] }), 'utf8')
    renameSync(temporary, path)
    const check = JSON.parse(readFileSync(path, 'utf8')) as { keys?: unknown }
    if (!Array.isArray(check.keys)) throw new Error('ledger-readback-mismatch')
  } catch {
    // 账本写不进去只意味着「重启后可能重复补投一次」，不影响本次注入；下一轮再写。
    try {
      rmSync(temporary, { force: true })
    } catch {
      // 临时文件清不掉也不影响主流程。
    }
  }
}
