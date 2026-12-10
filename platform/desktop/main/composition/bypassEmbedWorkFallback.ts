import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { createDshBotPost } from '../bypassEmbed/bypassEmbedDsBotPost'
import { readBotsForRoster } from '../bypassEmbed/bypassEmbedDsBotRosterInputs'
import { readGeneratedBypassRoles } from '../bypassEmbed/bypassEmbedGeneratedRoles'
import { CHIEF_NAME } from '../bypassEmbed/bypassEmbedDsBotRoster'
import {
  createWorkResultFallback,
  isWorkResultFallbackEnabled,
  type WorkFallbackCandidate
} from '../bypassEmbed/bypassEmbedWorkResultFallback'
import { dshProcessAccess, ensureDshReady } from '../dsh/dshProcessAccess'
import { getPlatformFetch } from '../../../network/platformFetch'
import { openSqliteDatabase } from '../../../storage/sqlite/openSqliteDatabase'

/**
 * 派活结果兜底的**装配**（2026-12-10）：开关、检测库、注入端口、幂等账本、巡检节奏。
 *
 * 判据与边界都在 `bypassEmbedWorkResultFallback`（检测/注入/幂等）里；这里只做三件事：
 *  1. 从旁路配置算出 `coordination.sqlite` 路径，**只读**打开（库读不到就跳过本轮，不影响别的功能）；
 *  2. 把「交办人是谁」按**名字**解析成当前 bot id（不用 work 里存的旧会话 id）；
 *  3. 每 5 秒扫一次（Chief 定的巡检节奏），账本落盘所以重启也不会重复注入。
 *
 * 开关：`MACROBAY_WORK_RESULT_FALLBACK=on`，默认 off；先只对戌狗（zodiac-dog）相关的单子打开。
 * 库内容一律不进日志：日志只记 workId / callId / 目标 id / 长度 / 成败。
 */
export const WORK_RESULT_FALLBACK_ENV = 'MACROBAY_WORK_RESULT_FALLBACK'
const SCAN_INTERVAL_MS = 5_000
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
  if (!enabled) return () => undefined

  const root = join(input.userDataPath, 'bypass-embed')
  const databasePath = join(root, 'dsh-home', 'bot', 'coordination.sqlite')
  const ledgerPath = join(root, LEDGER_FILE)
  const ledgerKeys = readLedger(ledgerPath)
  const targetName = readGeneratedBypassRoles().find((role) => role.id === TARGET_ROLE_KEY)?.name

  const fallback = createWorkResultFallback({
    enabled: true,
    openDatabase: () => (existsSync(databasePath) ? (openSqliteDatabase(databasePath, { readOnly: true }) as never) : null),
    isTarget: (candidate) => {
      const home = dshProcessAccess()?.dshHome
      if (home === undefined || targetName === undefined) return false
      const currentDog = readBotsForRoster(home).find((bot) => bot.name === targetName)?.id
      // 只认「目标是我们那只戌狗」的单子；旧 id 一律不算（它代表的是已被换掉的会话）。
      return currentDog !== undefined && candidate.calleeBotId === currentDog
    },
    resolveInjection: (candidate) => resolveInjection(candidate),
    ledger: {
      has: (key) => ledgerKeys.has(key),
      add: (key) => {
        ledgerKeys.add(key)
        writeLedger(ledgerPath, ledgerKeys)
      }
    },
    log: input.log
  })

  let stopped = false
  const timer = setInterval(() => {
    if (stopped) return
    void fallback.scanOnce().catch((error: unknown) => {
      input.log('host-fallback-skipped', { reason: error instanceof Error ? error.message : String(error) })
    })
  }, input.intervalMs ?? SCAN_INTERVAL_MS)
  timer.unref?.()

  return () => {
    stopped = true
    clearInterval(timer)
  }
}

/** 交办人（祖师爷）当前的 bot id + 一条发给它的 `/api/bot send`。 */
async function resolveInjection(candidate: WorkFallbackCandidate): Promise<{
  toBotId: string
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
  return {
    toBotId: caller,
    send: async (text, requestId) => {
      // 走旁路既有的唯一写入口（握手 + POST /api/bot），不另造通道。
      const response = await poster.post('send', {
        sessionId: caller,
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

function readLedger(path: string): Set<string> {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { keys?: unknown }
    if (!Array.isArray(parsed.keys)) return new Set()
    return new Set(parsed.keys.filter((key): key is string => typeof key === 'string'))
  } catch {
    return new Set()
  }
}

function writeLedger(path: string, keys: ReadonlySet<string>): void {
  try {
    writeFileSync(path, JSON.stringify({ keys: [...keys] }), 'utf8')
  } catch {
    // 账本写不进去只会让「重启后可能重复补投一次」，不影响本次注入本身；下一轮再写。
  }
}
