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

import { createDsBotChat, type DsBotChatResult } from './bypassEmbedDsBotChat'
import { readBotsForRoster } from './bypassEmbedDsBotRosterInputs'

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
  /** 受限工具集是否已生效；不传视为「未生效」→ fail-closed。 */
  isRestrictedToolsEnforced?: () => boolean
}

let source: ChannelAnswerSource | null = null
let allowlist: (conversationKey: string) => boolean = () => false

/** 频道线设置「哪些会话可以用旁路」；不设置就是全部拒绝。 */
export function setChannelConversationAllowlist(next: (conversationKey: string) => boolean): void {
  allowlist = next
}

export function getChannelAnswerSource(): ChannelAnswerSource | null {
  return source
}

export function installChannelAnswerSource(deps: ChannelAnswerSourceDeps): ChannelAnswerSource {
  const chat = createDsBotChat({
    ensureChild: deps.ensureChild,
    readBots: async () => readBotsForRoster(deps.dshHome),
    fetchImpl: deps.fetchImpl,
    isConversationAllowed: (key) => allowlist(key),
    // 受限判据：频道 bot 的 preset 必须是那个只读 preset（名字在 bypassEmbedPresets 里定义）。
    restrictedPreset: 'channel-restricted',
    ...(deps.isRestrictedToolsEnforced === undefined ? {} : { isRestrictedToolsEnforced: deps.isRestrictedToolsEnforced })
  })
  source = { sendToDsBot: chat.sendToDsBot }
  return source
}
