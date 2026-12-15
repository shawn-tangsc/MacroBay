/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 频道 bot（祖师爷）的**收尾三步**：缺失时创建 → 权限档「仅可查看」→ instructions 刷新。
 * 从 `bypassEmbedDsBotRosterRun.ts` 拆出来（那个文件到 500 行门禁），行为一字未改：
 * 每步的失败语义仍是「单条失败只记 partialFailure，鉴权失败交回调用方整体停手」。
 */

import { createChannelBot, type ChannelBotSpec } from './bypassEmbedDsBotChannelBot.ts'
import { applyChannelBotPermission, CHANNEL_BOT_PERMISSION } from './bypassEmbedDsBotChannelBotPermission.ts'
import { refreshChannelBotInstructions } from './bypassEmbedDsBotChannelBotInstructions.ts'
import type { RosterFailureKind } from './bypassEmbedDsBotRoster.ts'

type ExistingBot = { id: string; name: string; instructions?: string; permission?: string; hidden?: boolean }

export async function setupChannelBot(input: {
  channelBot: ChannelBotSpec | undefined
  missing: boolean
  existing: readonly ExistingBot[]
  createdBotId: string | undefined
  post: (endpoint: string, payload: Record<string, unknown>) => Promise<Response | null>
  log?: (event: string, fields?: Record<string, unknown>) => void
  addCreated: (entry: { id: string; botId: string }) => void
  addPartial: (entry: { id: string; kind: RosterFailureKind; detail: string }) => void
}): Promise<{ authRejected?: string }> {
  const log = input.log
  const channelBot = input.channelBot
  if (channelBot === undefined) return {}

  // 新建出来的 id 在**这一步内部**产生：别指望调用方在调用前就知道（传进来的那个永远是 undefined）。
  let createdThisRun = false
  let createdBotId = input.createdBotId

  // 2.6 建（只在缺失时）
  if (input.missing) {
    const result = await createChannelBot({ spec: channelBot, post: input.post })
    if (result.kind === 'created') {
      input.addCreated({ id: 'channel-bot', botId: result.botId })
      createdThisRun = true
      createdBotId = result.botId
      log?.('bypass.roster.channel-bot', { botId: result.botId, workDir: channelBot.workDir })
    } else if (result.kind === 'workdir-failed') {
      input.addPartial({ id: 'channel-bot', kind: 'workdir-create-failed', detail: result.detail })
      log?.('bypass.roster.channel-bot-failed', { stage: 'workdir', workDir: channelBot.workDir, message: result.detail })
    } else {
      input.addPartial({ id: 'channel-bot', kind: 'create-failed', detail: `${result.stage}: ${result.detail}` })
      log?.('bypass.roster.channel-bot-failed', { stage: result.stage, message: result.detail })
    }
  }

  const known = input.existing.find((bot) => bot.name === channelBot.name)
  const botId = createdBotId ?? known?.id
  if (botId === undefined) return {}

  // 2.7 权限档
  const permission = await applyChannelBotPermission({ botId, current: known?.permission, post: input.post })
  if (permission.kind === 'changed') {
    log?.('bypass.roster.channel-bot-permission', { botId, from: permission.from ?? '(default)', to: CHANNEL_BOT_PERMISSION })
  } else if (permission.kind === 'already') {
    log?.('bypass.roster.channel-bot-permission-skipping', { botId })
  } else {
    input.addPartial({ id: 'channel-bot', kind: 'create-failed', detail: `permission: ${permission.detail}` })
    log?.('bypass.roster.channel-bot-permission-failed', { botId, message: permission.detail })
  }

  // 2.75 instructions 刷新
  const instructions = await refreshChannelBotInstructions({
    botId,
    current: createdThisRun ? channelBot.instructions : (known?.instructions ?? ''),
    next: channelBot.instructions,
    post: input.post,
    ...(log === undefined ? {} : { log }),
    addPartial: (entry) => input.addPartial(entry)
  })
  if (instructions.kind === 'skipped') log?.('bypass.roster.channel-bot-instructions-skipping', { botId })
  if (instructions.kind === 'auth-rejected') return { authRejected: instructions.detail }
  return {}
}
