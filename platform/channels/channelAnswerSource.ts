/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 装配点：把「对旁路 bot 说一句话」的端口做成频道层可取的一个实例。
 *
 * 为什么单独一个模块：频道层（4deeafa0a / 6e297e1f8）只认 `answerSource` 这个接缝，
 * 它不该 import 旁路的内部模块；组合根在这里把 ensureChild（复用 start() 单飞）、
 * bot 存档读取、会话允许列表三样接好，对外只暴露 `sendToDsBot`。
 *
 * **默认 fail-closed**：没有设置允许列表时，任何会话都被拒绝（`not-allowed`）——
 * 频道接的是公网入口，宁可回一句"不处理"，也不让陌生人驱动能跑命令的 bot。
 */

import { createDsBotChat, type DsBotChatResult } from '@platform/ai/agent/frameworks/dsh/bypassEmbedDsBotChat'
import { readBotsForRoster } from '@platform/ai/agent/frameworks/dsh/bypassEmbedDsBotRosterInputs'

export type ChannelAnswerSource = {
  sendToDsBot: (input: {
    conversationKey: string
    text: string
    botId?: string
    requestId?: string
    timeoutMs?: number
  }) => Promise<DsBotChatResult>
}

export type ChannelAnswerSourceDeps = {
  /** 把子进程拉起来并给带 token 的地址（复用 start() 的单飞，不会起第二个进程）。 */
  ensureChild: () => Promise<{ ok: true; url: string } | { ok: false; detail?: string }>
  fetchImpl: typeof fetch
  dshHome: string
  /**
   * 工具限制的诚实声明（闭集，见 bypassEmbedDsBotChat）。
   * 缺省＝未声明 → 端口拒绝（tools-unrestricted）。
   */
  restrictedTools?: 'enforced' | 'accepted-without-restriction'
  /** 具名日志出口（soft-fence 那条要靠它，否则永远 grep 不到）。 */
  log?: (event: string, fields?: Record<string, unknown>) => void
}

let source: ChannelAnswerSource | null = null
/** 本次进程内被频道准入放行过的会话键（默认空＝全拒，fail-closed）。 */
const admitted = new Set<string>()
let allowlist: (conversationKey: string) => boolean = (key) => admitted.has(key)

/** 频道准入：把这个会话键标成「本进程内可用旁路」。 */
export function admitChannelConversation(conversationKey: string): void {
  admitted.add(conversationKey)
}

/**
 * 过渡期应急开关：本地 agent 退役前保留「一次性退回本地」的唯一用途。
 * 上线后删除本常量与 plan 里那一支（**不进界面、不进设置**）。
 */
export const CHANNEL_BRIDGE_KILL_SWITCH = false

/** 频道线设置「哪些会话可以用旁路」；不设置就是全部拒绝。 */
export function setChannelConversationAllowlist(next: (conversationKey: string) => boolean): void {
  allowlist = next
}

export function getChannelAnswerSource(): ChannelAnswerSource | null {
  return source
}

export function installChannelAnswerSource(deps: ChannelAnswerSourceDeps & { afterTurn?: () => void }): ChannelAnswerSource {
  const chat = createDsBotChat({
    ensureChild: deps.ensureChild,
    readBots: async () => readBotsForRoster(deps.dshHome),
    fetchImpl: deps.fetchImpl,
    isConversationAllowed: (key) => allowlist(key),
    // 受限判据：频道 bot 的 preset 必须是那个只读 preset（名字在 bypassEmbedPresets 里定义）。
    restrictedPreset: 'channel-restricted',
    ...(deps.restrictedTools === undefined ? {} : { restrictedTools: deps.restrictedTools }),
    ...(deps.log === undefined ? {} : { log: deps.log })
  })
  source = {
    sendToDsBot: async (input) => {
      const result = await chat.sendToDsBot(input)
      // 频道回合后顺手看一眼死账（≥1 小时一次；没有就什么都不发）。失败不影响这次应答。
      try { deps.afterTurn?.() } catch { /* 叫醒失败不是事实，下一次还有人说话 */ }
      return result
    }
  }
  return source
}

/**
 * 给频道协调器用的 `answerSource`（`{ plan, answer }`）。
 *
 * **plan 不许因为「未准入」返回 null**：那等于把本地 agent 当兜底。未准入由 `sendToDsBot`
 * 回 `not-allowed`（具名失败），读者看到的是原因，不是别人替他答的话。
 */
/**
 * 以「平台事件」身份给交办人（祖师爷）喂一条，并拿回它这一轮写的字（2026-12-10）。
 *
 * 唯一用途：读者当面那单没出稿时，让它**在同一段会话里**再说一句失败。
 * 这一轮不是用户提问：requestId 用 `askbot-failure:<requestKey>`（幂等键也因此分开）；
 * 它产出的文本**不再经过 feed 判路**，由调用方拿着 origin 直投（多聊天不会串）。
 */
export async function sendPlatformEventToCaller(input: {
  conversationKey: string
  text: string
  requestId: string
}): Promise<DsBotChatResult> {
  if (source === null) return { ok: false, kind: 'child-not-running', detail: 'answer source not installed' }
  return await source.sendToDsBot({ conversationKey: input.conversationKey, text: input.text, requestId: input.requestId })
}

export function createChannelAnswerSourceForChannels(input: {
  botName: string
  /** 具名日志出口：回落要留原因（unknown-agent / not-on-roster / no-agent）。 */
  log?: (event: string, fields?: Record<string, unknown>) => void
}): {
  plan: (payload: { channelId: string; agentId: string; conversationHash: string }) => {
    conversationKey: string
    botName: string
    execAllowed: boolean
  } | null
  answer: (payload: {
    channelId: string
    conversationKey: string
    botName?: string
    execAllowed: boolean
    text: string
    requestId: string
  }) => Promise<DsBotChatResult>
} {
  return {
    // 用户 2026-12-06 改口径：**平台不再按 agentId 硬路由**。默认角色（祖师爷）照常应答，
    // 「要不要转给某个角色」由它自己判断（规则写在它的人设里，见 buildChannelBotInstructions）。
    plan: ({ conversationHash }) => {
      if (CHANNEL_BRIDGE_KILL_SWITCH) return null
      admitChannelConversation(conversationHash)
      return { conversationKey: conversationHash, botName: input.botName, execAllowed: true }
    },
    answer: async ({ conversationKey, botName, text, requestId }) => {
      if (source === null) return { ok: false, kind: 'child-not-running', detail: 'answer source not installed' }
      return await source.sendToDsBot({ conversationKey, text, requestId, ...(botName === undefined ? {} : { botName }) })
    }
  }
}
