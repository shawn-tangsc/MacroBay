import { startAskBotMcpServer } from '../mcp/askBotMcpServer'
import { createDshBotPost } from '../bypassEmbed/bypassEmbedDsBotPost'
import { provisionAskBotCapability } from '../bypassEmbed/bypassEmbedAskBotCapability'
import { readBotsForRoster } from '../bypassEmbed/bypassEmbedDsBotRosterInputs'
import { CHIEF_NAME } from '../bypassEmbed/bypassEmbedDsBotRoster'
import { dshProcessAccess } from '../dsh/dshProcessAccess'
import { getPlatformFetch } from '../../../network/platformFetch'

/**
 * 动作能力项的接线（2026-12-10 第一笔）：起动作 MCP 服务端（空 catalog）→ 登记能力项 → **只赋给祖师爷**。
 *
 * 单独成文件：`composition/bypassEmbed.ts` 已到体积门禁上限，而这段只做一次接线、不认识进程状态机。
 * 失败只留具名日志——这一笔是实验，不许拖住页面。
 */
export async function provisionAskBotAfterReady(
  url: string,
  log: (event: string, fields?: Record<string, unknown>) => void
): Promise<void> {
  const endpoint = await startAskBotMcpServer()
  const poster = await createDshBotPost({ url, fetchImpl: getPlatformFetch() })
  if (!poster.ok) {
    log('ask-bot-capability-skipped', { reason: poster.kind })
    return
  }
  const home = dshProcessAccess()?.dshHome
  const channelBotId = home === undefined ? undefined : readBotsForRoster(home).find((bot) => bot.name === CHIEF_NAME)?.id
  await provisionAskBotCapability({ post: poster.post, endpoint, channelBotId, log })
}

/** 退出链调用：关监听、清内存里的令牌。 */
export async function stopAskBotCapability(): Promise<void> {
  const { stopAskBotMcpServer } = await import('../mcp/askBotMcpServer')
  await stopAskBotMcpServer()
}
