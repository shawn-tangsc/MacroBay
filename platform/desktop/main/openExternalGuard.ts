import type { AppLog } from '../../observability/logging/appLog'

/**
 * 所有「用系统浏览器打开一个网址」的**唯一出口**：一条日志 + 一道去重 + 一道上限。
 *
 * 为什么需要它：2026-12-09 用户报「启动应用后疯狂跳 Chrome 图标，点了也打不开」，
 * 我们没法从进程上判断是不是自己在连环唤起浏览器。所以先把每一次外链打开变成**可查的事实**，
 * 同时把「同一地址连环打开」挡在出口上（这也是止血）。
 *
 * 口径（Chief 2026-12-09 定）：
 *  - 每调用一次都落一行：允许的开 `app.open-external`，被挡的开 `app.open-external-skipped`（带 reason）；
 *  - 日志只带**域名**（含端口），不带 path 与 query —— 外链里可以带一次性凭据；
 *  - 同一个地址（协议 + 主机 + 路径 + 查询，忽略 hash）5 秒内只开一次；
 *  - 同一个地址 10 分钟内最多开 3 次，超出只记日志不再调用。
 *
 * 本模块不 import electron：`open` 是注入的，用例能在无 Electron 环境下跑。
 */
export const OPEN_EXTERNAL_DEDUPE_WINDOW_MS = 5_000
export const OPEN_EXTERNAL_PER_URL_LIMIT = 3
export const OPEN_EXTERNAL_PER_URL_WINDOW_MS = 10 * 60_000

export type OpenExternalSkipReason = 'duplicate' | 'rate-limited' | 'unparsable'

export type GuardedOpenExternal = Readonly<{
  /** `source` 是调用方自己的名字（renderer / update-check / detached-window…），拿不到就不传。 */
  open: (url: string, source?: string) => Promise<void>
}>

export function createGuardedOpenExternal(input: {
  log: AppLog['log']
  open: (url: string) => Promise<unknown> | void
  now?: () => number
}): GuardedOpenExternal {
  const now = input.now ?? (() => Date.now())
  /** 地址键 → 最近若干次真正打开的时刻（只保留窗口内的）。 */
  const opens = new Map<string, number[]>()

  function recent(key: string, at: number): number[] {
    const hits = (opens.get(key) ?? []).filter((hit) => at - hit < OPEN_EXTERNAL_PER_URL_WINDOW_MS)
    if (hits.length === 0) opens.delete(key)
    else opens.set(key, hits)
    return hits
  }

  function prune(at: number): void {
    // 地图不设上限就会变成另一个「只增不减」的表；上限之外只清窗口外的旧键。
    if (opens.size <= 256) return
    for (const key of [...opens.keys()]) if (recent(key, at).length === 0) opens.delete(key)
  }

  async function open(url: string, source?: string): Promise<void> {
    let target: URL
    try {
      target = new URL(url)
    } catch {
      input.log('warn', 'app.open-external-skipped', { reason: 'unparsable', source: source ?? '' })
      return
    }
    const host = target.host
    const at = now()
    // 键与「同 host 同路径」同义：hash 不算（同一页面的锚点不是另一次打开）。
    const key = `${target.protocol}//${target.host}${target.pathname}${target.search}`
    prune(at)
    const hits = recent(key, at)
    const skip = (reason: OpenExternalSkipReason): void => {
      input.log('warn', 'app.open-external-skipped', { host, reason, source: source ?? '' })
    }
    if (hits.length >= OPEN_EXTERNAL_PER_URL_LIMIT) return skip('rate-limited')
    const last = hits[hits.length - 1]
    if (last !== undefined && at - last < OPEN_EXTERNAL_DEDUPE_WINDOW_MS) return skip('duplicate')

    opens.set(key, [...hits, at])
    input.log('info', 'app.open-external', { host, source: source ?? `${target.protocol}//${host}` })
    try {
      await input.open(url)
    } catch (error) {
      input.log('warn', 'app.open-external-failed', {
        host,
        reason: error instanceof Error ? error.message : String(error)
      })
      throw error
    }
  }

  return { open }
}
