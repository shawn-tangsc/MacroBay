/**
 * Owner: platform/desktop/main/composition。
 *
 * 迟到回复的装配（2026-12-09）：把频道侧的投递入口交给旁路的 feed 事件源。
 *
 * 为什么单独成文件：`channelsAndJobs.ts` 已到 500 行上限。这里只做「构造 + 注入」两件事，
 * **投递本身仍只走 `ChannelDeliveryService.deliver()`**（唯一出口，内容去重也在那一层）。
 */

import type { ChannelDeliveryResult } from '../../../ai/agent-platform/channels'
import {
  createChannelLateReplyDelivery,
  type ChannelLateReplyDelivery
} from '../../../ai/agent-platform/channels/channelLateReply'
import {
  findChannelConversationByKeyHash,
  hasActiveDispatchForConversation
} from '../../../ai/agent-platform/channels/channelLateReplyLookup'
import { setLateReplySink } from '../bypassEmbed/bypassEmbedDsBotChat'
import { askBotSinkFromDelivery, setAskBotAsyncDeliverySink } from './askBotAsyncDelivery'
import { findChannelDeliveryRecords } from '../../../ai/agent-platform/channels/channelDeliveryRecordLookup'
import { setChannelDeliveryRecordQuery } from '../mcp/channelDeliveryRecordTools'
import { createDshBotPost } from '../bypassEmbed/bypassEmbedDsBotPost'
import { readBotsForRoster } from '../bypassEmbed/bypassEmbedDsBotRosterInputs'
import { readGeneratedBypassRoles } from '../bypassEmbed/bypassEmbedGeneratedRoles'
import {
  createFreshPartExperiment,
  isFreshPartExperimentEnabled,
  FRESH_PART_EXPERIMENT_ROLE_KEY,
  type FreshPartOutcome
} from '../bypassEmbed/bypassEmbedFreshPartExperiment'
import { dshProcessAccess, ensureDshReady } from '../dsh/dshProcessAccess'
import { getPlatformFetch } from '../../../network/platformFetch'

type LateReplyDatabase = Parameters<typeof findChannelConversationByKeyHash>[0]

export function wireChannelLateReplies(input: {
  database: LateReplyDatabase
  deliver: (request: {
    channelId: string
    agentId: string
    conversationId: string
    source: 'agent-notify'
    sourceId: string
    text: string
  }) => Promise<ChannelDeliveryResult>
  log?: (event: string, fields?: Record<string, unknown>) => void
}): ChannelLateReplyDelivery {
  // 一次性实验（默认关）：写完一单、迟到回复真的投到手机之后，给巳蛇开一段干净会话。
  // 只记日志、延时执行、失败不影响投递（细节见 bypassEmbedFreshPartExperiment 头注）。
  const experiment = createFreshPartExperiment({
    enabled: isFreshPartExperimentEnabled(globalThis.process.env),
    botName: readGeneratedBypassRoles().find((role) => role.id === FRESH_PART_EXPERIMENT_ROLE_KEY)?.name,
    findBotId: findBotIdByName,
    startFreshPart: startFreshPartViaBypass,
    log: (event, fields) => input.log?.(event, fields)
  })
  // 投递记录的只读反查（祖师爷在手机上被问「发出去没有」时唯一能回答的来源）：
  // 同一个库、只读查询、不返回正文；读不到与没有是两种结论，交给工具那一层分开说。
  // 两处的 `PreparedDatabase` 是同一份库的形状（这里只用到 `prepare().all()`），类型各写一份是历史原因。
  setChannelDeliveryRecordQuery((query) => findChannelDeliveryRecords(input.database as never, query))

  const delivery = createChannelLateReplyDelivery({
    findConversation: (conversationHash: string) => findChannelConversationByKeyHash(input.database, conversationHash),
    hasActiveDispatch: (conversationId: string) => hasActiveDispatchForConversation(input.database, conversationId),
    deliver: (request) => input.deliver(request),
    onDelivered: (outcome) => experiment.noteDelivered(outcome),
    ...(input.log === undefined ? {} : { log: input.log })
  })
  // 旁路那边拿到这个 sink 后，feed 上「同一个频道会话又产出一轮 bot 文本」就能交到这里。
  setLateReplySink((event) => delivery.deliver(event))
  // `ask_bot` 超过 40 秒那条异步结果也走同一个出口（直投 origin 那条聊天），不另开一份投递。
  // 但它**绕开「有活跃派发就等」那道闸**：那是给 feed 事件防双发用的，而这一单有唯一键
  // `askbot:<requestKey>` 与自己的去重；让它等只会得到「祖师爷回合拖长 → 结果被丢掉」。
  setAskBotAsyncDeliverySink(askBotSinkFromDelivery(delivery))
  return delivery
}

/** 按**名字**找 bot id（不硬编码 session id）：读的是 DSH 自己的 bot 存档。 */
function findBotIdByName(botName: string): string | undefined {
  const home = dshProcessAccess()?.dshHome
  if (home === undefined) return undefined
  return readBotsForRoster(home).find((bot) => bot.name === botName)?.id
}

/**
 * `new-part { manual: true, clean: true }`：新 sessionId、旧 part 留档、不删任何东西。
 * 走的是旁路那条「握手拿票据 + POST /api/bot」的唯一实现，不另造一套。
 */
async function startFreshPartViaBypass(botId: string): Promise<FreshPartOutcome> {
  const url = await ensureDshReady()
  if (url === undefined) return { ok: false, code: 'dsh-unavailable' }
  const poster = await createDshBotPost({ url, fetchImpl: getPlatformFetch() })
  if (!poster.ok) return { ok: false, code: poster.kind, detail: poster.detail }
  const response = await poster.post('new-part', { botId, manual: true, clean: true })
  if (response === null) return { ok: false, code: 'new-part-unreachable' }
  if (!response.ok) return { ok: false, code: `new-part-http-${response.status}` }
  const body = (await response.json().catch(() => null)) as { sessionId?: unknown } | null
  const sessionId = body?.sessionId
  return typeof sessionId === 'string' && sessionId !== ''
    ? { ok: true, sessionId }
    : { ok: false, code: 'new-part-invalid' }
}
