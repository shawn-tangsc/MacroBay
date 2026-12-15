/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 子进程 ready 时把「自检·系统」在侧栏里藏起来（用户 2026-12-13：这个 bot 默认隐藏）。
 *
 * 为什么单独一个文件：组合根已在上限边缘，接线不长在那里；这里只有「握手 + 一个 POST」。
 * 为什么不用日闸：`runDailySelfCheck` 每天只跑一次，而隐藏是每次启动都该成立的事实；
 * 已经藏着时这里连一条请求都不发（先读本机存档），所以每次启动的代价是零。
 *
 * 隐藏只影响侧栏：探针照旧投进这只 bot，不因为藏着就投不进去。
 */
import { hideSelfCheckBot } from '@platform/ai/agent/frameworks/dsh/dshSelfCheckBot'

import { createDshBotPost } from './bypassEmbedDsBotPost'

export async function hideSelfCheckBotOnReady(input: Readonly<{
  url: string
  dshHome: string
  fetchImpl: typeof fetch
  log: (event: string, fields?: Record<string, unknown>) => void
}>): Promise<void> {
  try {
    const poster = await createDshBotPost({ url: input.url, fetchImpl: input.fetchImpl })
    if (!poster.ok) {
      input.log('selfcheck-hide-skipped', { reason: poster.kind })
      return
    }
    const outcome = await hideSelfCheckBot({ dshHome: input.dshHome, post: poster.post })
    if (!outcome.found) return
    if (outcome.failure !== undefined) {
      input.log('selfcheck-hide-failed', { detail: outcome.failure })
      return
    }
    if (outcome.changed) input.log('selfcheck-hidden', { bot: '自检·系统' })
  } catch (error) {
    // 藏不上不影响自检、也不影响启动：只记一行。
    input.log('selfcheck-hide-failed', { detail: error instanceof Error ? error.message : String(error) })
  }
}
